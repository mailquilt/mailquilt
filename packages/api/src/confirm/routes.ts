import { createHash } from "node:crypto";

import {
  confirmationPage,
  confirmSubscription,
  consumeRateLimit,
  scrubLogText,
} from "@repo/core";
import { Cause, Duration, Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServerRequest } from "effect/http";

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
  htmlPage,
  precompressedErrorPage,
  publicPageFooter,
  seeOther,
  tokenParam,
} from "../public-pages/responses.ts";
import {
  brokenConfirmationLinkPage,
  confirmedPage,
  confirmSubscriptionPage,
  failedConfirmationPage,
  rateLimitedConfirmationPage,
  unsubscribedConfirmationPage,
} from "./pages.ts";

const CONFIRM_IP_LIMIT = {
  max: 30,
  window: Duration.minutes(1),
} as const;

const CONFIRM_TOKEN_LIMIT = {
  max: 10,
  window: Duration.minutes(1),
} as const;

const hashTokenKey = (token: string) =>
  createHash("sha256").update(token).digest("hex").slice(0, 24);

const enforceConfirmRateLimit = (
  request: HttpServerRequest.HttpServerRequest,
  clientIpHeader: Option.Option<string>,
  token: string
) =>
  Effect.gen(function* checkConfirmRateLimits() {
    const ip = Option.getOrNull(
      clientIpFromHeaderOrPeer(request, clientIpHeader)
    );

    if (ip !== null) {
      yield* consumeRateLimit(`confirm:ip:${ip}`, CONFIRM_IP_LIMIT);
    }

    if (token !== "") {
      yield* consumeRateLimit(
        `confirm:token:${hashTokenKey(token)}`,
        CONFIRM_TOKEN_LIMIT
      );
    }
  });

const pathOf = (token: string) => `/confirm?token=${encodeURIComponent(token)}`;

const logFailure = (cause: Cause.Cause<unknown>) =>
  Effect.logError(
    "A confirmation link failed",
    scrubLogText(Cause.pretty(cause))
  );

const showPage = Effect.gen(function* showConfirmationPage() {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const authConfig = yield* AuthConfig;
  const token = yield* tokenParam;
  const footer = yield* publicPageFooter;

  if (!(yield* signedTokenMatchesCustomHost("confirmation", token))) {
    return customDomainNotFoundResponse;
  }

  return yield* enforceConfirmRateLimit(
    request,
    authConfig.clientIpHeader,
    token
  ).pipe(
    Effect.andThen(confirmationPage(token)),
    Effect.map((confirmation) => {
      const pageOpts = {
        brandLogoUrl: confirmation.brandLogoUrl,
        operatorBaseUrl: footer.operatorBaseUrl,
      };

      if (
        confirmation.status === "subscribed" &&
        confirmation.pendingUpgrade !== true
      ) {
        return htmlPage(confirmedPage(confirmation, footer), 200, pageOpts);
      }

      if (confirmation.status === "unsubscribed") {
        return htmlPage(
          unsubscribedConfirmationPage(confirmation, footer),
          200,
          pageOpts
        );
      }

      return htmlPage(
        confirmSubscriptionPage(confirmation, pathOf(token), footer),
        200,
        pageOpts
      );
    }),
    Effect.catchTag("RateLimited", ({ retryAfterSeconds }) =>
      Effect.succeed(
        precompressedErrorPage(
          request,
          "confirm-rate-limited",
          footer,
          () => rateLimitedConfirmationPage(footer),
          { retryAfterSeconds, status: 429 }
        )
      )
    ),
    Effect.catchTag("InvalidToken", () =>
      Effect.succeed(
        precompressedErrorPage(
          request,
          "confirm-broken-link",
          footer,
          () => brokenConfirmationLinkPage(footer),
          { status: 404 }
        )
      )
    ),
    Effect.catchDefect((defect) =>
      logFailure(Cause.die(defect)).pipe(
        Effect.as(
          htmlPage(failedConfirmationPage("load", pathOf(token), footer), 500)
        )
      )
    )
  );
});

const confirm = Effect.gen(function* submitConfirmation() {
  const token = yield* tokenParam;
  const request = yield* HttpServerRequest.HttpServerRequest;
  const authConfig = yield* AuthConfig;
  const footer = yield* publicPageFooter;
  const proof = consentProofFromRequest(request, authConfig.clientIpHeader);

  if (!(yield* signedTokenMatchesCustomHost("confirmation", token))) {
    return customDomainNotFoundResponse;
  }

  return yield* enforceConfirmRateLimit(
    request,
    authConfig.clientIpHeader,
    token
  ).pipe(
    Effect.andThen(confirmSubscription(token, proof)),
    Effect.as(seeOther(pathOf(token))),
    Effect.catchTag("RateLimited", ({ retryAfterSeconds }) =>
      Effect.succeed(
        precompressedErrorPage(
          request,
          "confirm-rate-limited",
          footer,
          () => rateLimitedConfirmationPage(footer),
          { retryAfterSeconds, status: 429 }
        )
      )
    ),
    Effect.catchTag("InvalidToken", () =>
      Effect.succeed(
        precompressedErrorPage(
          request,
          "confirm-broken-link",
          footer,
          () => brokenConfirmationLinkPage(footer),
          { status: 404 }
        )
      )
    ),
    Effect.catchDefect((defect) =>
      logFailure(Cause.die(defect)).pipe(
        Effect.as(
          htmlPage(
            failedConfirmationPage("confirm", pathOf(token), footer),
            500
          )
        )
      )
    )
  );
});

/**
 * The double opt-in confirmation page a confirmation email links to, and the
 * post its button makes. Opening the link changes nothing, so a mail scanner
 * that opens links confirms nobody. The token in the query string is the only
 * credential (ADR 0016), expiring after 7 days.
 */
export const ConfirmRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/confirm", showPage),
  HttpRouter.add("POST", "/confirm", confirm)
);
