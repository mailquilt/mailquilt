import { createHash } from "node:crypto";

import {
  consumeRateLimit,
  scrubLogText,
  snoozeFromUnsubscribe,
  stopAllEmail,
  unsubscribe,
  unsubscribePage,
} from "@repo/core";
import type { InvalidToken, SignedTokens, Unsubscribes } from "@repo/core";
import { isContactSnoozed } from "@repo/domain";
import type { ConsentProof } from "@repo/domain";
import { Cause, Duration, Effect, Layer, Option, Schema } from "effect";
import {
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
  UrlParams,
} from "effect/http";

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
  htmlPage as page,
  precompressedErrorPage,
  publicPageFooter,
  seeOther,
  tokenParam,
} from "../public-pages/responses.ts";
import { PAGE_FIELD } from "../public-pages/shell.ts";
import { TOKEN_SAFE_NOT_FOUND_HEADERS } from "../security-headers.ts";
import {
  brokenLinkPage,
  confirmOptOutPage,
  confirmPage,
  failedPage,
  noActiveListsPage,
  rateLimitedPage,
  snoozedPage,
  stoppedAllPage,
  unsubscribedPage,
} from "./pages.ts";
import type { FailedStep } from "./pages.ts";

const UNSUBSCRIBE_IP_LIMIT = {
  max: 30,
  window: Duration.minutes(1),
} as const;

const UNSUBSCRIBE_TOKEN_LIMIT = {
  max: 10,
  window: Duration.minutes(1),
} as const;

const hashTokenKey = (token: string) =>
  createHash("sha256").update(token).digest("hex").slice(0, 24);

const pathOf = (token: string) =>
  `/unsubscribe?token=${encodeURIComponent(token)}`;

const stopAllPathOf = (token: string) =>
  `/unsubscribe/all?token=${encodeURIComponent(token)}`;

const snoozePathOf = (token: string) =>
  `/unsubscribe/snooze?token=${encodeURIComponent(token)}`;

const snoozedQueryParam = HttpServerRequest.schemaSearchParams(
  Schema.Struct({ snoozed: Schema.optionalKey(Schema.String) })
).pipe(
  Effect.map(({ snoozed }) => snoozed === "1"),
  Effect.orElseSucceed(() => false)
);

const snoozeDaysField = formFields.pipe(
  Effect.map((fields) => {
    const raw = UrlParams.getFirst(fields, "days").pipe(
      Option.getOrElse(() => "30")
    );

    return Math.trunc(Number(raw));
  })
);

const logFailure = (cause: Cause.Cause<unknown>) =>
  Effect.logError(
    "An unsubscribe link failed",
    scrubLogText(Cause.pretty(cause))
  );

const isOneClick = formFields.pipe(
  Effect.map(
    (fields) =>
      !Option.contains(
        UrlParams.getFirst(fields, PAGE_FIELD.name),
        PAGE_FIELD.value
      )
  )
);

const showPage = Effect.gen(function* showUnsubscribePage() {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const token = yield* tokenParam;
  const justSnoozed = yield* snoozedQueryParam;
  const footer = yield* publicPageFooter;

  if (!(yield* signedTokenMatchesCustomHost("unsubscribe", token))) {
    return customDomainNotFoundResponse;
  }

  return yield* unsubscribePage(token).pipe(
    Effect.map((unsubscription) => {
      const pageOpts = {
        brandLogoUrl: unsubscription.brandLogoUrl,
        operatorBaseUrl: footer.operatorBaseUrl,
      };

      if (unsubscription.optedOut) {
        return page(stoppedAllPage(unsubscription, footer), 200, pageOpts);
      }

      if (
        justSnoozed &&
        unsubscription.snoozedUntil !== undefined &&
        unsubscription.snoozedUntil !== null &&
        isContactSnoozed({ snoozedUntil: unsubscription.snoozedUntil })
      ) {
        return page(
          snoozedPage(unsubscription, unsubscription.snoozedUntil, footer),
          200,
          pageOpts
        );
      }

      if (unsubscription.optOutOnUnsubscribe) {
        return page(
          confirmOptOutPage(
            unsubscription,
            pathOf(token),
            footer,
            snoozePathOf(token)
          ),
          200,
          pageOpts
        );
      }

      if (unsubscription.subscribed) {
        return page(
          confirmPage(
            unsubscription,
            pathOf(token),
            stopAllPathOf(token),
            footer,
            snoozePathOf(token)
          ),
          200,
          pageOpts
        );
      }

      return unsubscription.listNames.length === 0
        ? page(
            noActiveListsPage(unsubscription, stopAllPathOf(token), footer),
            200,
            pageOpts
          )
        : page(
            unsubscribedPage(unsubscription, stopAllPathOf(token), footer),
            200,
            pageOpts
          );
    }),
    Effect.catchTag("InvalidToken", () =>
      Effect.succeed(
        precompressedErrorPage(
          request,
          "unsubscribe-broken-link",
          footer,
          () => brokenLinkPage(footer),
          { status: 404 }
        )
      )
    ),
    Effect.catchDefect((defect) =>
      logFailure(Cause.die(defect)).pipe(
        Effect.as(page(failedPage("load", pathOf(token), footer), 500))
      )
    )
  );
});

const oneClickText = (text: string, status = 200, retryAfterSeconds?: number) =>
  HttpServerResponse.text(text, {
    headers:
      retryAfterSeconds === undefined
        ? TOKEN_SAFE_NOT_FOUND_HEADERS
        : {
            ...TOKEN_SAFE_NOT_FOUND_HEADERS,
            "Retry-After": String(retryAfterSeconds),
          },
    status,
  });

const act = (step: {
  readonly run: (
    token: string,
    options: { readonly oneClick: boolean; readonly proof: ConsentProof }
  ) => Effect.Effect<void, InvalidToken, SignedTokens | Unsubscribes>;
  readonly path: (token: string) => string;
  readonly failed: FailedStep;
}) =>
  Effect.gen(function* unsubscribeStep() {
    const token = yield* tokenParam;
    const oneClick = yield* isOneClick;
    const request = yield* HttpServerRequest.HttpServerRequest;
    const authConfig = yield* AuthConfig;
    const footer = yield* publicPageFooter;
    const proof = consentProofFromRequest(request, authConfig.clientIpHeader);

    if (!(yield* signedTokenMatchesCustomHost("unsubscribe", token))) {
      return customDomainNotFoundResponse;
    }

    const ip = Option.getOrNull(
      clientIpFromHeaderOrPeer(request, authConfig.clientIpHeader)
    );

    const limitCheck = Effect.gen(function* checkUnsubscribeRateLimits() {
      if (ip !== null) {
        yield* consumeRateLimit(`unsubscribe:ip:${ip}`, UNSUBSCRIBE_IP_LIMIT);
      }

      if (token !== "") {
        yield* consumeRateLimit(
          `unsubscribe:token:${hashTokenKey(token)}`,
          UNSUBSCRIBE_TOKEN_LIMIT
        );
      }
    });

    return yield* limitCheck.pipe(
      Effect.andThen(step.run(token, { oneClick, proof })),
      Effect.as(
        oneClick ? oneClickText("Unsubscribed.") : seeOther(pathOf(token))
      ),
      Effect.catchTag("RateLimited", ({ retryAfterSeconds }) =>
        Effect.succeed(
          oneClick
            ? oneClickText(
                "Too many requests. Try again in a moment.",
                429,
                retryAfterSeconds
              )
            : precompressedErrorPage(
                request,
                "unsubscribe-rate-limited",
                footer,
                () => rateLimitedPage(footer),
                { retryAfterSeconds, status: 429 }
              )
        )
      ),
      Effect.catchTag("InvalidToken", () =>
        Effect.succeed(
          oneClick
            ? oneClickText("This unsubscribe link doesn’t work.", 404)
            : precompressedErrorPage(
                request,
                "unsubscribe-broken-link",
                footer,
                () => brokenLinkPage(footer),
                { status: 404 }
              )
        )
      ),
      Effect.catchDefect((defect) =>
        logFailure(Cause.die(defect)).pipe(
          Effect.as(
            oneClick
              ? oneClickText("Unsubscribing didn’t work.", 500)
              : page(failedPage(step.failed, step.path(token), footer), 500)
          )
        )
      )
    );
  });

/**
 * The unsubscribe page a Campaign's link opens, and the posts it and a mail
 * app's one-click unsubscribe make. Opening the link changes nothing: the
 * page asks first, so a mail scanner that opens links unsubscribes nobody.
 * The token in the query string is the only credential (ADR 0016); it
 * isn't a path parameter because the router caps those at 100 characters.
 */
export const UnsubscribeRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/unsubscribe", showPage),
  HttpRouter.add(
    "POST",
    "/unsubscribe",
    act({ failed: "unsubscribe", path: pathOf, run: unsubscribe })
  ),
  HttpRouter.add(
    "POST",
    "/unsubscribe/all",
    act({ failed: "stop marketing", path: stopAllPathOf, run: stopAllEmail })
  ),
  HttpRouter.add(
    "POST",
    "/unsubscribe/snooze",
    Effect.gen(function* submitUnsubscribeSnooze() {
      const token = yield* tokenParam;
      const days = yield* snoozeDaysField;
      const request = yield* HttpServerRequest.HttpServerRequest;
      const authConfig = yield* AuthConfig;
      const footer = yield* publicPageFooter;
      const proof = consentProofFromRequest(request, authConfig.clientIpHeader);

      if (!(yield* signedTokenMatchesCustomHost("unsubscribe", token))) {
        return customDomainNotFoundResponse;
      }

      const ip = Option.getOrNull(
        clientIpFromHeaderOrPeer(request, authConfig.clientIpHeader)
      );

      const limitCheck = Effect.gen(function* checkSnoozeRateLimits() {
        if (ip !== null) {
          yield* consumeRateLimit(`unsubscribe:ip:${ip}`, UNSUBSCRIBE_IP_LIMIT);
        }

        if (token !== "") {
          yield* consumeRateLimit(
            `unsubscribe:token:${hashTokenKey(token)}`,
            UNSUBSCRIBE_TOKEN_LIMIT
          );
        }
      });

      return yield* limitCheck.pipe(
        Effect.andThen(snoozeFromUnsubscribe(token, days, proof)),
        Effect.as(seeOther(`${pathOf(token)}&snoozed=1`)),
        Effect.catchTag("RateLimited", ({ retryAfterSeconds }) =>
          Effect.succeed(
            precompressedErrorPage(
              request,
              "unsubscribe-rate-limited",
              footer,
              () => rateLimitedPage(footer),
              { retryAfterSeconds, status: 429 }
            )
          )
        ),
        Effect.catchTag("InvalidToken", () =>
          Effect.succeed(
            precompressedErrorPage(
              request,
              "unsubscribe-broken-link",
              footer,
              () => brokenLinkPage(footer),
              { status: 404 }
            )
          )
        ),
        Effect.catchDefect((defect) =>
          logFailure(Cause.die(defect)).pipe(
            Effect.as(page(failedPage("load", pathOf(token), footer), 500))
          )
        )
      );
    })
  )
);
