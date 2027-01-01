import { createHash } from "node:crypto";

import {
  consumeRateLimit,
  preferencesPage,
  scrubLogText,
  stopAllFromPreferences,
  subscribeToList,
  unsubscribeFromList,
  updateTrackingFromPreferences,
} from "@repo/core";
import type {
  InvalidToken,
  Preferences,
  SignedTokens,
  Unsubscribes,
} from "@repo/core";
import type { ConsentProof } from "@repo/domain";
import { Cause, Duration, Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, UrlParams } from "effect/http";

import { AuthConfig } from "../auth/config.ts";
import {
  clientIpFromHeaderOrPeer,
  consentProofFromRequest,
} from "../client-ip.ts";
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

const actionsFor = (token: string) => ({
  stopAll: withToken(STOP_ALL, token),
  subscribe: withToken(SUBSCRIBE, token),
  tracking: withToken(TRACKING, token),
  unsubscribe: withToken(UNSUBSCRIBE, token),
});

const pageOf = (token: string) => withToken("/preferences", token);

const NoticeParams = Schema.Struct({
  stopped: Schema.optionalKey(Schema.String),
  subscribed: Schema.optionalKey(Schema.String),
  tracking: Schema.optionalKey(Schema.String),
  unsubscribed: Schema.optionalKey(Schema.String),
});

const noticeOf = (params: typeof NoticeParams.Type) => {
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

  return yield* preferencesPage(token).pipe(
    Effect.map((preferences) => {
      const actions = actionsFor(token);

      return htmlPage(
        preferences.lists.length === 0
          ? noListsPage(preferences, actions, notice, footer)
          : preferencesHtml(preferences, actions, notice, footer)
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

    const ip = Option.getOrNull(
      clientIpFromHeaderOrPeer(request, authConfig.clientIpHeader)
    );

    const limitCheck = Effect.gen(function* checkPreferencesRateLimits() {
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

    return yield* limitCheck.pipe(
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
 * buttons make. Opening the link changes nothing. Each List's button posts
 * at once and comes back to the page, saying what changed, so the page works
 * without JavaScript. The token in the query string is the only credential
 * (ADR 0016), as on the unsubscribe page.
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
    TRACKING,
    Effect.gen(function* changeTrackingPreference() {
      const token = yield* tokenParam;
      const allow = yield* allowTrackingField;
      const request = yield* HttpServerRequest.HttpServerRequest;
      const authConfig = yield* AuthConfig;
      const footer = yield* publicPageFooter;
      const proof = consentProofFromRequest(request, authConfig.clientIpHeader);

      const ip = Option.getOrNull(
        clientIpFromHeaderOrPeer(request, authConfig.clientIpHeader)
      );

      const limitCheck = Effect.gen(function* checkTrackingRateLimits() {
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

      return yield* limitCheck.pipe(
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
