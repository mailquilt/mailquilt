import { createHash } from "node:crypto";

import {
  consumeRateLimit,
  reconfirmationPage,
  reconfirmSubscription,
  scrubLogText,
} from "@repo/core";
import { Cause, Duration, Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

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
  publicPageFooter,
  tokenParam,
} from "../public-pages/responses.ts";
import {
  failedReconfirmPage,
  rateLimitedReconfirmPage,
  reconfirmConsentPage,
  reconfirmedConsentPage,
  unavailableReconfirmLinkPage,
} from "./pages.ts";

const RECONFIRM_IP_LIMIT = {
  max: 30,
  window: Duration.minutes(1),
} as const;

const RECONFIRM_TOKEN_LIMIT = {
  max: 10,
  window: Duration.minutes(1),
} as const;

const hashTokenKey = (token: string) =>
  createHash("sha256").update(token).digest("hex").slice(0, 24);

const enforceReconfirmRateLimit = (
  request: HttpServerRequest.HttpServerRequest,
  clientIpHeader: Option.Option<string>,
  token: string
) =>
  Effect.gen(function* checkReconfirmRateLimits() {
    const ip = Option.getOrNull(
      clientIpFromHeaderOrPeer(request, clientIpHeader)
    );

    if (ip !== null) {
      yield* consumeRateLimit(`reconfirm:ip:${ip}`, RECONFIRM_IP_LIMIT);
    }

    if (token !== "") {
      yield* consumeRateLimit(
        `reconfirm:token:${hashTokenKey(token)}`,
        RECONFIRM_TOKEN_LIMIT
      );
    }
  });

const pathOf = (token: string) =>
  `/reconfirm?token=${encodeURIComponent(token)}`;

const logFailure = (cause: Cause.Cause<unknown>) =>
  Effect.logError(
    "A re-confirmation link failed",
    scrubLogText(Cause.pretty(cause))
  );

const showPage = Effect.gen(function* showReconfirmPage() {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const authConfig = yield* AuthConfig;
  const token = yield* tokenParam;
  const footer = yield* publicPageFooter;

  if (!(yield* signedTokenMatchesCustomHost("reconfirmation", token))) {
    return customDomainNotFoundResponse;
  }

  return yield* enforceReconfirmRateLimit(
    request,
    authConfig.clientIpHeader,
    token
  ).pipe(
    Effect.andThen(reconfirmationPage(token)),
    Effect.map((reconfirmation) =>
      htmlPage(reconfirmConsentPage(reconfirmation, pathOf(token), footer))
    ),
    Effect.catchTag("RateLimited", ({ retryAfterSeconds }) =>
      Effect.succeed(
        HttpServerResponse.setHeader(
          htmlPage(rateLimitedReconfirmPage(footer), 429),
          "Retry-After",
          String(retryAfterSeconds)
        )
      )
    ),
    Effect.catchTag("InvalidToken", () =>
      Effect.succeed(htmlPage(unavailableReconfirmLinkPage(footer), 410))
    ),
    Effect.catchDefect((defect) =>
      logFailure(Cause.die(defect)).pipe(
        Effect.as(
          htmlPage(failedReconfirmPage("load", pathOf(token), footer), 500)
        )
      )
    )
  );
});

const confirm = Effect.gen(function* submitReconfirmation() {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const authConfig = yield* AuthConfig;
  const token = yield* tokenParam;
  const footer = yield* publicPageFooter;
  const proof = consentProofFromRequest(request, authConfig.clientIpHeader);

  if (!(yield* signedTokenMatchesCustomHost("reconfirmation", token))) {
    return customDomainNotFoundResponse;
  }

  return yield* enforceReconfirmRateLimit(
    request,
    authConfig.clientIpHeader,
    token
  ).pipe(
    Effect.andThen(reconfirmSubscription(token, proof)),
    Effect.map((reconfirmation) =>
      htmlPage(reconfirmedConsentPage(reconfirmation, footer))
    ),
    Effect.catchTag("RateLimited", ({ retryAfterSeconds }) =>
      Effect.succeed(
        HttpServerResponse.setHeader(
          htmlPage(rateLimitedReconfirmPage(footer), 429),
          "Retry-After",
          String(retryAfterSeconds)
        )
      )
    ),
    Effect.catchTag("InvalidToken", () =>
      Effect.succeed(htmlPage(unavailableReconfirmLinkPage(footer), 410))
    ),
    Effect.catchDefect((defect) =>
      logFailure(Cause.die(defect)).pipe(
        Effect.as(
          htmlPage(failedReconfirmPage("confirm", pathOf(token), footer), 500)
        )
      )
    )
  );
});

/**
 * Cookieless CASL implied-to-express re-confirmation routes (`GET /reconfirm`
 * and `POST /reconfirm`). Opening the link changes nothing; invalid, expired,
 * opted-out, or already-used tokens return HTTP 410 Gone.
 */
export const ReconfirmRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/reconfirm", showPage),
  HttpRouter.add("POST", "/reconfirm", confirm)
);
