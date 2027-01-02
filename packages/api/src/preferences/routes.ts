import { createHash } from "node:crypto";

import {
  consumeRateLimit,
  preferencesPage,
  resumeSnoozeFromPreferences,
  scrubLogText,
  snoozeFromPreferences,
  stopAllFromPreferences,
  subscribeToList,
  unsubscribeFromList,
  updateFrequencyFromPreferences,
  updateTrackingFromPreferences,
} from "@repo/core";
import type {
  InvalidToken,
  Preferences,
  SignedTokens,
  Unsubscribes,
} from "@repo/core";
import { EmailFrequencySchema } from "@repo/domain";
import type { ConsentProof } from "@repo/domain";
import { Cause, Duration, Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, UrlParams } from "effect/http";

import { AuthConfig } from "../auth/config.ts";
import {
  clientIpFromHeaderOrPeer,
  consentProofFromRequest,
} from "../client-ip.ts";
import {
  customDomainNotFoundResponse,
  signedTokenMatchesCustomHost,
} from "../public-pages/custom-domain.ts";
import {
  formFields,
  htmlPage,
  precompressedErrorPage,
  publicPageFooter,
  seeOther,
  tokenParam,
} from "../public-pages/responses.ts";
import {
  brokenPreferencesLinkPage,
  failedPreferencesPage,
  noListsPage,
  preferencesPage as preferencesHtml,
  rateLimitedPreferencesPage,
} from "./pages.ts";
import type { PreferencesNotice, PreferencesStep } from "./pages.ts";

const PREFERENCES_IP_LIMIT = {
  max: 30,
  window: Duration.minutes(1),
} as const;

const PREFERENCES_TOKEN_LIMIT = {
  max: 10,
  window: Duration.minutes(1),
} as const;

const hashTokenKey = (token: string) =>
  createHash("sha256").update(token).digest("hex").slice(0, 24);

const withToken = (path: string, token: string) =>
  `${path}?token=${encodeURIComponent(token)}`;

const STOP_ALL = "/preferences/all";

const SUBSCRIBE = "/preferences/subscribe";

const UNSUBSCRIBE = "/preferences/unsubscribe";

const TRACKING = "/preferences/tracking";

const SNOOZE = "/preferences/snooze";

const RESUME_SNOOZE = "/preferences/resume";

const FREQUENCY = "/preferences/frequency";

const actionsFor = (token: string) => ({
  frequency: withToken(FREQUENCY, token),
  resumeSnooze: withToken(RESUME_SNOOZE, token),
  snooze: withToken(SNOOZE, token),
  stopAll: withToken(STOP_ALL, token),
  subscribe: withToken(SUBSCRIBE, token),
  tracking: withToken(TRACKING, token),
  unsubscribe: withToken(UNSUBSCRIBE, token),
});

const pageOf = (token: string) => withToken("/preferences", token);

const decodeFrequencyOption = Schema.decodeUnknownOption(EmailFrequencySchema);

const NoticeParams = Schema.Struct({
  frequency: Schema.optionalKey(Schema.String),
  resumed: Schema.optionalKey(Schema.String),
  snoozed: Schema.optionalKey(Schema.String),
  stopped: Schema.optionalKey(Schema.String),
  subscribed: Schema.optionalKey(Schema.String),
  tracking: Schema.optionalKey(Schema.String),
  unsubscribed: Schema.optionalKey(Schema.String),
});

const noticeOf = (params: typeof NoticeParams.Type) => {
  if (params.snoozed === "1") {
    return { change: "snoozed" } satisfies PreferencesNotice;
  }

  if (params.resumed === "1") {
    return { change: "snooze_resumed" } satisfies PreferencesNotice;
  }

  if (params.frequency !== undefined) {
    const parsed = decodeFrequencyOption(params.frequency);

    if (Option.isSome(parsed)) {
      return {
        change: "frequency",
        frequency: parsed.value,
      } satisfies PreferencesNotice;
    }
  }

  if (params.tracking === "on") {
    return { change: "tracking_on" } satisfies PreferencesNotice;
  }

  if (params.tracking === "off") {
    return { change: "tracking_off" } satisfies PreferencesNotice;
  }

  if (params.stopped === "1") {
    return { change: "stopped" } satisfies PreferencesNotice;
  }

  if (params.subscribed !== undefined) {
    return {
      change: "subscribed",
      listId: params.subscribed,
    } satisfies PreferencesNotice;
  }

  if (params.unsubscribed !== undefined) {
    return {
      change: "unsubscribed",
      listId: params.unsubscribed,
    } satisfies PreferencesNotice;
  }
};

const noticeParam = HttpServerRequest.schemaSearchParams(NoticeParams).pipe(
  Effect.map(noticeOf),
  Effect.option,
  Effect.map(Option.getOrUndefined)
);

const logFailure = (cause: Cause.Cause<unknown>) =>
  Effect.logError(
    "A preferences link failed",
    scrubLogText(Cause.pretty(cause))
  );

const showPage = Effect.gen(function* showPreferencesPage() {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const token = yield* tokenParam;
  const notice = yield* noticeParam;
  const footer = yield* publicPageFooter;

  if (!(yield* signedTokenMatchesCustomHost("preferences", token))) {
    return customDomainNotFoundResponse;
  }

  return yield* preferencesPage(token).pipe(
    Effect.map((preferences) => {
      const actions = actionsFor(token);

      return htmlPage(
        preferences.lists.length === 0
          ? noListsPage(preferences, actions, notice, footer)
          : preferencesHtml(preferences, actions, notice, footer),
        200,
        {
          brandLogoUrl: preferences.brandLogoUrl,
          operatorBaseUrl: footer.operatorBaseUrl,
        }
      );
    }),
    Effect.catchTag("InvalidToken", () =>
      Effect.succeed(
        precompressedErrorPage(
          request,
          "preferences-broken-link",
          footer,
          () => brokenPreferencesLinkPage(footer),
          { status: 404 }
        )
      )
    ),
    Effect.catchDefect((defect) =>
      logFailure(Cause.die(defect)).pipe(
        Effect.as(
          htmlPage(
            failedPreferencesPage("load", pageOf(token), "", footer),
            500
          )
        )
      )
    )
  );
});

const listField = formFields.pipe(
  Effect.map((fields) =>
    UrlParams.getFirst(fields, "list").pipe(Option.getOrElse(() => ""))
  )
);

const allowTrackingField = formFields.pipe(
  Effect.map(
    (fields) =>
      UrlParams.getFirst(fields, "allow").pipe(Option.getOrElse(() => "0")) ===
      "1"
  )
);

const daysField = formFields.pipe(
  Effect.map((fields) => {
    const raw = UrlParams.getFirst(fields, "days").pipe(
      Option.getOrElse(() => "")
    );

    return Math.trunc(Number(raw));
  })
);

const frequencyField = formFields.pipe(
  Effect.map((fields) =>
    UrlParams.getFirst(fields, "frequency").pipe(Option.getOrElse(() => ""))
  )
);

const enforcePreferencesLimits = (
  request: HttpServerRequest.HttpServerRequest,
  clientIpHeader: Option.Option<string>,
  token: string
) =>
  Effect.gen(function* checkPreferencesRateLimits() {
    const ip = Option.getOrNull(
      clientIpFromHeaderOrPeer(request, clientIpHeader)
    );

    if (ip !== null) {
      yield* consumeRateLimit(`preferences:ip:${ip}`, PREFERENCES_IP_LIMIT);
    }

    if (token !== "") {
      yield* consumeRateLimit(
        `preferences:token:${hashTokenKey(token)}`,
        PREFERENCES_TOKEN_LIMIT
      );
    }
  });

const act = (step: {
  readonly failed: PreferencesStep;
  readonly path: string;
  readonly run: (
    token: string,
    list: string,
    proof: ConsentProof
  ) => Effect.Effect<
    void,
    InvalidToken,
    SignedTokens | Preferences | Unsubscribes
  >;
  readonly done: (token: string, list: string) => string;
}) =>
  Effect.gen(function* changePreferences() {
    const token = yield* tokenParam;
    const list = yield* listField;
    const request = yield* HttpServerRequest.HttpServerRequest;
    const authConfig = yield* AuthConfig;
    const footer = yield* publicPageFooter;
    const proof = consentProofFromRequest(request, authConfig.clientIpHeader);

    if (!(yield* signedTokenMatchesCustomHost("preferences", token))) {
      return customDomainNotFoundResponse;
    }

    return yield* enforcePreferencesLimits(
      request,
      authConfig.clientIpHeader,
      token
    ).pipe(
      Effect.andThen(step.run(token, list, proof)),
      Effect.as(seeOther(step.done(token, list))),
      Effect.catchTag("RateLimited", ({ retryAfterSeconds }) =>
        Effect.succeed(
          precompressedErrorPage(
            request,
            "preferences-rate-limited",
            footer,
            () => rateLimitedPreferencesPage(footer),
            { retryAfterSeconds, status: 429 }
          )
        )
      ),
      Effect.catchTag("InvalidToken", () =>
        Effect.succeed(
          precompressedErrorPage(
            request,
            "preferences-broken-link",
            footer,
            () => brokenPreferencesLinkPage(footer),
            { status: 404 }
          )
        )
      ),
      Effect.catchDefect((defect) =>
        logFailure(Cause.die(defect)).pipe(
          Effect.as(
            htmlPage(
              failedPreferencesPage(
                step.failed,
                withToken(step.path, token),
                list,
                footer
              ),
              500
            )
          )
        )
      )
    );
  });

const afterChange =
  (change: "subscribed" | "unsubscribed") => (token: string, list: string) =>
    `${pageOf(token)}&${change}=${encodeURIComponent(list)}`;

/**
 * The preferences page a Campaign's footer links to, and the posts its
 * buttons make. Opening the link changes nothing. Each control posts natively
 * and redirects back via `303 See Other`, so the page works 100% without
 * JavaScript. The token in the query string is the only credential (ADR 0016).
 */
export const PreferencesRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/preferences", showPage),
  HttpRouter.add(
    "POST",
    SUBSCRIBE,
    act({
      done: afterChange("subscribed"),
      failed: "subscribe",
      path: SUBSCRIBE,
      run: subscribeToList,
    })
  ),
  HttpRouter.add(
    "POST",
    UNSUBSCRIBE,
    act({
      done: afterChange("unsubscribed"),
      failed: "unsubscribe",
      path: UNSUBSCRIBE,
      run: unsubscribeFromList,
    })
  ),
  HttpRouter.add(
    "POST",
    STOP_ALL,
    act({
      done: (token) => `${pageOf(token)}&stopped=1`,
      failed: "stop marketing",
      path: STOP_ALL,
      run: (token, _list, proof) => stopAllFromPreferences(token, proof),
    })
  ),
  HttpRouter.add(
    "POST",
    SNOOZE,
    Effect.gen(function* submitPreferencesSnooze() {
      const token = yield* tokenParam;
      const days = yield* daysField;
      const request = yield* HttpServerRequest.HttpServerRequest;
      const authConfig = yield* AuthConfig;
      const footer = yield* publicPageFooter;
      const proof = consentProofFromRequest(request, authConfig.clientIpHeader);

      if (!(yield* signedTokenMatchesCustomHost("preferences", token))) {
        return customDomainNotFoundResponse;
      }

      return yield* enforcePreferencesLimits(
        request,
        authConfig.clientIpHeader,
        token
      ).pipe(
        Effect.andThen(snoozeFromPreferences(token, days, proof)),
        Effect.as(seeOther(`${pageOf(token)}&snoozed=1`)),
        Effect.catchTag("RateLimited", ({ retryAfterSeconds }) =>
          Effect.succeed(
            precompressedErrorPage(
              request,
              "preferences-rate-limited",
              footer,
              () => rateLimitedPreferencesPage(footer),
              { retryAfterSeconds, status: 429 }
            )
          )
        ),
        Effect.catchTag("InvalidToken", () =>
          Effect.succeed(
            precompressedErrorPage(
              request,
              "preferences-broken-link",
              footer,
              () => brokenPreferencesLinkPage(footer),
              { status: 404 }
            )
          )
        ),
        Effect.catchDefect((defect) =>
          logFailure(Cause.die(defect)).pipe(
            Effect.as(
              htmlPage(
                failedPreferencesPage("load", pageOf(token), "", footer),
                500
              )
            )
          )
        )
      );
    })
  ),
  HttpRouter.add(
    "POST",
    RESUME_SNOOZE,
    Effect.gen(function* submitPreferencesResumeSnooze() {
      const token = yield* tokenParam;
      const request = yield* HttpServerRequest.HttpServerRequest;
      const authConfig = yield* AuthConfig;
      const footer = yield* publicPageFooter;
      const proof = consentProofFromRequest(request, authConfig.clientIpHeader);

      if (!(yield* signedTokenMatchesCustomHost("preferences", token))) {
        return customDomainNotFoundResponse;
      }

      return yield* enforcePreferencesLimits(
        request,
        authConfig.clientIpHeader,
        token
      ).pipe(
        Effect.andThen(resumeSnoozeFromPreferences(token, proof)),
        Effect.as(seeOther(`${pageOf(token)}&resumed=1`)),
        Effect.catchTag("RateLimited", ({ retryAfterSeconds }) =>
          Effect.succeed(
            precompressedErrorPage(
              request,
              "preferences-rate-limited",
              footer,
              () => rateLimitedPreferencesPage(footer),
              { retryAfterSeconds, status: 429 }
            )
          )
        ),
        Effect.catchTag("InvalidToken", () =>
          Effect.succeed(
            precompressedErrorPage(
              request,
              "preferences-broken-link",
              footer,
              () => brokenPreferencesLinkPage(footer),
              { status: 404 }
            )
          )
        ),
        Effect.catchDefect((defect) =>
          logFailure(Cause.die(defect)).pipe(
            Effect.as(
              htmlPage(
                failedPreferencesPage("load", pageOf(token), "", footer),
                500
              )
            )
          )
        )
      );
    })
  ),
  HttpRouter.add(
    "POST",
    FREQUENCY,
    Effect.gen(function* submitPreferencesFrequency() {
      const token = yield* tokenParam;
      const frequency = yield* frequencyField;
      const request = yield* HttpServerRequest.HttpServerRequest;
      const authConfig = yield* AuthConfig;
      const footer = yield* publicPageFooter;
      const proof = consentProofFromRequest(request, authConfig.clientIpHeader);

      if (!(yield* signedTokenMatchesCustomHost("preferences", token))) {
        return customDomainNotFoundResponse;
      }

      return yield* enforcePreferencesLimits(
        request,
        authConfig.clientIpHeader,
        token
      ).pipe(
        Effect.andThen(updateFrequencyFromPreferences(token, frequency, proof)),
        Effect.as(
          seeOther(
            `${pageOf(token)}&frequency=${encodeURIComponent(frequency)}`
          )
        ),
        Effect.catchTag("RateLimited", ({ retryAfterSeconds }) =>
          Effect.succeed(
            precompressedErrorPage(
              request,
              "preferences-rate-limited",
              footer,
              () => rateLimitedPreferencesPage(footer),
              { retryAfterSeconds, status: 429 }
            )
          )
        ),
        Effect.catchTag("InvalidToken", () =>
          Effect.succeed(
            precompressedErrorPage(
              request,
              "preferences-broken-link",
              footer,
              () => brokenPreferencesLinkPage(footer),
              { status: 404 }
            )
          )
        ),
        Effect.catchDefect((defect) =>
          logFailure(Cause.die(defect)).pipe(
            Effect.as(
              htmlPage(
                failedPreferencesPage("load", pageOf(token), "", footer),
                500
              )
            )
          )
        )
      );
    })
  ),
  HttpRouter.add(
    "POST",
    TRACKING,
    Effect.gen(function* changeTrackingPreference() {
      const token = yield* tokenParam;
      const allow = yield* allowTrackingField;
      const request = yield* HttpServerRequest.HttpServerRequest;
      const authConfig = yield* AuthConfig;
      const footer = yield* publicPageFooter;
      const proof = consentProofFromRequest(request, authConfig.clientIpHeader);

      if (!(yield* signedTokenMatchesCustomHost("preferences", token))) {
        return customDomainNotFoundResponse;
      }

      return yield* enforcePreferencesLimits(
        request,
        authConfig.clientIpHeader,
        token
      ).pipe(
        Effect.andThen(updateTrackingFromPreferences(token, allow, proof)),
        Effect.as(
          seeOther(`${pageOf(token)}&tracking=${allow ? "on" : "off"}`)
        ),
        Effect.catchTag("RateLimited", ({ retryAfterSeconds }) =>
          Effect.succeed(
            precompressedErrorPage(
              request,
              "preferences-rate-limited",
              footer,
              () => rateLimitedPreferencesPage(footer),
              { retryAfterSeconds, status: 429 }
            )
          )
        ),
        Effect.catchTag("InvalidToken", () =>
          Effect.succeed(
            precompressedErrorPage(
              request,
              "preferences-broken-link",
              footer,
              () => brokenPreferencesLinkPage(footer),
              { status: 404 }
            )
          )
        ),
        Effect.catchDefect((defect) =>
          logFailure(Cause.die(defect)).pipe(
            Effect.as(
              htmlPage(
                failedPreferencesPage("load", pageOf(token), "", footer),
                500
              )
            )
          )
        )
      );
    })
  )
);
