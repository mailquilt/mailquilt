import {
  HONEYPOT_FIELD_NAME,
  publicSignupPage,
  submitSignupForm,
  TURNSTILE_RESPONSE_FIELD,
} from "@repo/core";
import { Cause, Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, UrlParams } from "effect/http";

import { AuthConfig } from "../auth/config.ts";
import { clientIpFromHeaderOrPeer } from "../client-ip.ts";
import {
  formFields,
  seeOther,
  signupHtmlPage,
} from "../public-pages/responses.ts";
import {
  failedSignupPage,
  notFoundSignupPage,
  rateLimitedSignupPage,
  signupFormPage,
  submittedSignupPage,
} from "./pages.ts";

const pathOf = (slug: string) => `/subscribe/${encodeURIComponent(slug)}`;

const submittedParam = HttpServerRequest.schemaSearchParams(
  Schema.Struct({
    submitted: Schema.optionalKey(Schema.String),
  })
).pipe(
  Effect.map(({ submitted }) => submitted === "1"),
  Effect.orElseSucceed(() => false)
);

const slugParam = HttpRouter.params.pipe(
  Effect.map((params) => params.slug ?? "")
);

const fieldOf = (fields: UrlParams.UrlParams, name: string) =>
  UrlParams.getFirst(fields, name).pipe(Option.getOrElse(() => ""));

const URL_CREDENTIALS_PATTERN =
  /(?<scheme>[a-z][a-z0-9+.-]*:\/\/)(?:[^/\s@]+)@/giu;

const BEARER_TOKEN_PATTERN = /\bBearer\s+\S+/giu;

const API_KEY_PATTERN = /\bmq_[A-Za-z0-9_-]+/gu;

const AWS_CREDENTIAL_PATTERN = /\bCredential=[^\s,/"]+/giu;

const TOKEN_QUERY_PATTERN = /(?<param>[?&]token=)[^&\s"']+/giu;

const EMAIL_ADDRESS_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;

const scrubLogText = (text: string) =>
  text
    .replaceAll(URL_CREDENTIALS_PATTERN, "$<scheme>[redacted]@")
    .replaceAll(BEARER_TOKEN_PATTERN, "Bearer [redacted]")
    .replaceAll(API_KEY_PATTERN, "[redacted]")
    .replaceAll(AWS_CREDENTIAL_PATTERN, "Credential=[redacted]")
    .replaceAll(TOKEN_QUERY_PATTERN, "$<param>[redacted]")
    .replaceAll(EMAIL_ADDRESS_PATTERN, "[redacted-email]");

const logFailure = (cause: Cause.Cause<unknown>) =>
  Effect.logError(
    "A signup page request failed",
    scrubLogText(Cause.pretty(cause))
  );

const showPage = Effect.gen(function* showSignupPage() {
  const slug = yield* slugParam;
  const submitted = yield* submittedParam;

  return yield* publicSignupPage(slug).pipe(
    Effect.map(({ challenge, form }) => {
      if (submitted) {
        return signupHtmlPage(submittedSignupPage(form), { turnstile: false });
      }

      return signupHtmlPage(
        signupFormPage({
          action: pathOf(form.slug),
          challenge,
          form,
        }),
        { turnstile: challenge.kind === "turnstile" }
      );
    }),
    Effect.catchTag("SignupFormNotFound", () =>
      Effect.succeed(
        signupHtmlPage(notFoundSignupPage(), { status: 404, turnstile: false })
      )
    ),
    Effect.catchDefect((defect) =>
      logFailure(Cause.die(defect)).pipe(
        Effect.as(
          signupHtmlPage(failedSignupPage(pathOf(slug)), {
            status: 500,
            turnstile: false,
          })
        )
      )
    )
  );
});

const renderFormError = (slug: string, email: string, error: string) =>
  publicSignupPage(slug).pipe(
    Effect.map(({ challenge, form }) =>
      signupHtmlPage(
        signupFormPage({
          action: pathOf(form.slug),
          challenge,
          email,
          error,
          form,
        }),
        { status: 400, turnstile: challenge.kind === "turnstile" }
      )
    ),
    Effect.catchTag("SignupFormNotFound", () =>
      Effect.succeed(
        signupHtmlPage(notFoundSignupPage(), { status: 404, turnstile: false })
      )
    )
  );

const submit = Effect.gen(function* handleSignupSubmit() {
  const slug = yield* slugParam;
  const request = yield* HttpServerRequest.HttpServerRequest;
  const authConfig = yield* AuthConfig;
  const fields = yield* formFields;

  const email = fieldOf(fields, "email");
  const captchaToken = fieldOf(fields, TURNSTILE_RESPONSE_FIELD);
  const honeypot = fieldOf(fields, HONEYPOT_FIELD_NAME);

  const remoteIp = Option.getOrNull(
    clientIpFromHeaderOrPeer(request, authConfig.clientIpHeader)
  );

  return yield* submitSignupForm({
    captchaToken,
    email,
    honeypot,
    remoteIp,
    slug,
  }).pipe(
    Effect.map((result) => seeOther(`${pathOf(result.slug)}?submitted=1`)),
    Effect.catchTag("RateLimited", (limited) =>
      Effect.succeed(
        signupHtmlPage(rateLimitedSignupPage(), {
          retryAfterSeconds: limited.retryAfterSeconds,
          status: 429,
          turnstile: false,
        })
      )
    ),
    Effect.catchTag("SignupFormNotFound", () =>
      Effect.succeed(
        signupHtmlPage(notFoundSignupPage(), { status: 404, turnstile: false })
      )
    ),
    Effect.catchTag("InvalidSignupEmail", () =>
      renderFormError(
        slug,
        email,
        "Enter an email address like name@example.com."
      )
    ),
    Effect.catchTag("CaptchaFailed", () =>
      renderFormError(
        slug,
        email,
        "We couldn’t verify your submission. Please try again."
      )
    ),
    Effect.catchDefect((defect) =>
      logFailure(Cause.die(defect)).pipe(
        Effect.as(
          signupHtmlPage(failedSignupPage(pathOf(slug)), {
            status: 500,
            turnstile: false,
          })
        )
      )
    )
  );
});

/**
 * Public hosted signup page and form submission endpoint (`/subscribe/:slug`).
 * Unauthenticated by design: acts only on Lists whose signup form a member
 * explicitly enabled, protected by the active `Captcha` port (Turnstile or
 * honeypot) and a 10/minute/IP rate limit.
 */
export const SignupRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/subscribe/:slug", showPage),
  HttpRouter.add("POST", "/subscribe/:slug", submit)
);
