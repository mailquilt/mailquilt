import {
  DeploymentMode,
  OnboardingEmails,
  optOutOnboardingEmails,
  scrubLogText,
  verifyOnboardingUnsubscribeToken,
} from "@repo/core";
import { Cause, Effect, Layer, Option } from "effect";
import {
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
  UrlParams,
} from "effect/http";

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
  onboardingUnsubscribedPage,
} from "./pages.ts";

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

const oneClickText = (text: string, status = 200) =>
  HttpServerResponse.text(text, {
    headers: TOKEN_SAFE_NOT_FOUND_HEADERS,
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
  const token = yield* tokenParam;
  const footer = yield* publicPageFooter;
  const onboardingEmails = yield* OnboardingEmails;

  return yield* verifyOnboardingUnsubscribeToken(token).pipe(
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
  const token = yield* tokenParam;
  const oneClick = yield* isOneClick;
  const footer = yield* publicPageFooter;

  return yield* optOutOnboardingEmails(token).pipe(
    Effect.as(
      oneClick ? oneClickText("Unsubscribed.") : seeOther(pathOf(token))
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
