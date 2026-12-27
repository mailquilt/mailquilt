import { createHash } from "node:crypto";

import {
  consumeRateLimit,
  DeploymentMode,
  OnboardingEmails,
  optOutOnboardingEmails,
  scrubLogText,
  verifyOnboardingUnsubscribeToken,
} from "@repo/core";
import { Cause, Duration, Effect, Layer, Option } from "effect";
import {
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
  UrlParams,
} from "effect/http";

import { AuthConfig } from "../auth/config.ts";
import { clientIpFromHeaderOrPeer } from "../client-ip.ts";
import {
  formFields,
  htmlPage as htmlResponse,
  precompressedErrorPage,
  publicPageFooter,
  seeOther,
  tokenParam,
} from "../public-pages/responses.ts";
import { PAGE_FIELD } from "../public-pages/shell.ts";
import { TOKEN_SAFE_NOT_FOUND_HEADERS } from "../security-headers.ts";
import {
  onboardingBrokenLinkPage,
  onboardingConfirmUnsubscribePage,
  onboardingFailedPage,
  onboardingRateLimitedPage,
  onboardingUnsubscribedPage,
} from "./pages.ts";

const ONBOARDING_UNSUBSCRIBE_IP_LIMIT = {
  max: 30,
  window: Duration.minutes(1),
} as const;

const ONBOARDING_UNSUBSCRIBE_TOKEN_LIMIT = {
  max: 10,
  window: Duration.minutes(1),
} as const;

const hashTokenKey = (token: string) =>
  createHash("sha256").update(token).digest("hex").slice(0, 24);

const enforceOnboardingUnsubscribeRateLimit = (
  request: HttpServerRequest.HttpServerRequest,
  clientIpHeader: Option.Option<string>,
  token: string
) =>
  Effect.gen(function* checkOnboardingUnsubscribeRateLimits() {
    const ip = Option.getOrNull(
      clientIpFromHeaderOrPeer(request, clientIpHeader)
    );

    if (ip !== null) {
      yield* consumeRateLimit(
        `onboarding-unsubscribe:ip:${ip}`,
        ONBOARDING_UNSUBSCRIBE_IP_LIMIT
      );
    }

    if (token !== "") {
      yield* consumeRateLimit(
        `onboarding-unsubscribe:token:${hashTokenKey(token)}`,
        ONBOARDING_UNSUBSCRIBE_TOKEN_LIMIT
      );
    }
  });

const pathOf = (token: string) =>
  `/onboarding-unsubscribe?token=${encodeURIComponent(token)}`;

const logFailure = (cause: Cause.Cause<unknown>) =>
  Effect.logError(
    "An onboarding unsubscribe link failed",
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

const oneClickText = (
  text: string,
  status = 200,
  extraHeaders?: Readonly<Record<string, string>>
) =>
  HttpServerResponse.text(text, {
    headers: {
      ...TOKEN_SAFE_NOT_FOUND_HEADERS,
      ...extraHeaders,
    },
    status,
  });

const notFoundResponse = () =>
  HttpServerResponse.empty({
    headers: TOKEN_SAFE_NOT_FOUND_HEADERS,
    status: 404,
  });

const showPage = Effect.gen(function* showOnboardingUnsubscribePage() {
  const { hosted } = yield* DeploymentMode;

  if (!hosted) {
    return notFoundResponse();
  }

  const request = yield* HttpServerRequest.HttpServerRequest;
  const authConfig = yield* AuthConfig;
  const token = yield* tokenParam;
  const footer = yield* publicPageFooter;
  const onboardingEmails = yield* OnboardingEmails;

  return yield* enforceOnboardingUnsubscribeRateLimit(
    request,
    authConfig.clientIpHeader,
    token
  ).pipe(
    Effect.andThen(verifyOnboardingUnsubscribeToken(token)),
    Effect.flatMap((userId) => onboardingEmails.getPreference(userId)),
    Effect.map(
      Option.match({
        onNone: () =>
          precompressedErrorPage(
            request,
            "onboarding-unsubscribe-broken-link",
            footer,
            () => onboardingBrokenLinkPage(footer),
            { status: 404 }
          ),
        onSome: (enabled) =>
          enabled
            ? htmlResponse(
                onboardingConfirmUnsubscribePage(pathOf(token), footer)
              )
            : htmlResponse(onboardingUnsubscribedPage(footer)),
      })
    ),
    Effect.catchTag("RateLimited", ({ retryAfterSeconds }) =>
      Effect.succeed(
        precompressedErrorPage(
          request,
          "onboarding-unsubscribe-rate-limited",
          footer,
          () => onboardingRateLimitedPage(footer),
          { retryAfterSeconds, status: 429 }
        )
      )
    ),
    Effect.catchTag("InvalidToken", () =>
      Effect.succeed(
        precompressedErrorPage(
          request,
          "onboarding-unsubscribe-broken-link",
          footer,
          () => onboardingBrokenLinkPage(footer),
          { status: 404 }
        )
      )
    ),
    Effect.catchDefect((defect) =>
      logFailure(Cause.die(defect)).pipe(
        Effect.as(
          htmlResponse(onboardingFailedPage("load", pathOf(token), footer), 500)
        )
      )
    )
  );
});

const submitOptOut = Effect.gen(function* submitOnboardingOptOut() {
  const { hosted } = yield* DeploymentMode;

  if (!hosted) {
    return notFoundResponse();
  }

  const request = yield* HttpServerRequest.HttpServerRequest;
  const authConfig = yield* AuthConfig;
  const token = yield* tokenParam;
  const oneClick = yield* isOneClick;
  const footer = yield* publicPageFooter;

  return yield* enforceOnboardingUnsubscribeRateLimit(
    request,
    authConfig.clientIpHeader,
    token
  ).pipe(
    Effect.andThen(optOutOnboardingEmails(token)),
    Effect.as(
      oneClick ? oneClickText("Unsubscribed.") : seeOther(pathOf(token))
    ),
    Effect.catchTag("RateLimited", ({ retryAfterSeconds }) =>
      Effect.succeed(
        oneClick
          ? oneClickText("Too many requests. Try again in a moment.", 429, {
              "Retry-After": String(retryAfterSeconds),
            })
          : precompressedErrorPage(
              request,
              "onboarding-unsubscribe-rate-limited",
              footer,
              () => onboardingRateLimitedPage(footer),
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
              "onboarding-unsubscribe-broken-link",
              footer,
              () => onboardingBrokenLinkPage(footer),
              { status: 404 }
            )
      )
    ),
    Effect.catchDefect((defect) =>
      logFailure(Cause.die(defect)).pipe(
        Effect.as(
          oneClick
            ? oneClickText("Unsubscribing didn’t work.", 500)
            : htmlResponse(
                onboardingFailedPage("unsubscribe", pathOf(token), footer),
                500
              )
        )
      )
    )
  );
});

/**
 * Cookieless RFC 8058 unsubscribe endpoint for hosted onboarding lifecycle
 * emails, served on `PUBLIC_PAGES_URL` (ADR 0016). `GET` renders a confirmation
 * page without mutating state so link scanners cannot opt users out; `POST`
 * handles both RFC 8058 one-click clients and the confirmation form.
 */
export const OnboardingUnsubscribeRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/onboarding-unsubscribe", showPage),
  HttpRouter.add("POST", "/onboarding-unsubscribe", submitOptOut)
);
