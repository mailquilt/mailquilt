import {
  HONEYPOT_FIELD_NAME,
  publicSignupPage,
  scrubLogText,
  submitSignupForm,
  TURNSTILE_RESPONSE_FIELD,
} from "@repo/core";
import type { PublicSignupPage } from "@repo/core";
import { addressBlockedSignupMessage } from "@repo/domain";
import type { AddressFlag, EmailTypoSuggestion } from "@repo/domain";
import { Cause, Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, UrlParams } from "effect/http";

import { AuthConfig } from "../auth/config.ts";
import { clientIpFromHeaderOrPeer } from "../client-ip.ts";
import {
  formFields,
  publicPageFooter,
  seeOther,
  signupHtmlPage,
} from "../public-pages/responses.ts";
import type { PublicPageFooter } from "../public-pages/shell.ts";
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

const logFailure = (cause: Cause.Cause<unknown>) =>
  Effect.logError(
    "A signup page request failed",
    scrubLogText(Cause.pretty(cause))
  );

const showPage = Effect.gen(function* showSignupPage() {
  const slug = yield* slugParam;
  const submitted = yield* submittedParam;
  const footer = yield* publicPageFooter;

  return yield* publicSignupPage(slug).pipe(
    Effect.map(({ challenge, form }) => {
      if (submitted) {
        return signupHtmlPage(submittedSignupPage(form, footer), {
          turnstile: false,
        });
      }

      return signupHtmlPage(
        signupFormPage({
          action: pathOf(form.slug),
          challenge,
          footer,
          form,
        }),
        { turnstile: challenge.kind === "turnstile" }
      );
    }),
    Effect.catchTag("SignupFormNotFound", () =>
      Effect.succeed(
        signupHtmlPage(notFoundSignupPage(footer), {
          status: 404,
          turnstile: false,
        })
      )
    ),
    Effect.catchDefect((defect) =>
      logFailure(Cause.die(defect)).pipe(
        Effect.as(
          signupHtmlPage(failedSignupPage(pathOf(slug), footer), {
            status: 500,
            turnstile: false,
          })
        )
      )
    )
  );
});

const renderFormError = (
  slug: string,
  email: string,
  options: {
    readonly emailError?: string | undefined;
    readonly formError?: string | undefined;
  },
  footer: PublicPageFooter,
  loadedPage?: PublicSignupPage
) => {
  const render = ({ challenge, form }: PublicSignupPage) =>
    signupHtmlPage(
      signupFormPage({
        action: pathOf(form.slug),
        challenge,
        email,
        error: options.emailError,
        footer,
        form,
        formError: options.formError,
      }),
      { status: 400, turnstile: challenge.kind === "turnstile" }
    );

  if (loadedPage !== undefined) {
    return Effect.succeed(render(loadedPage));
  }

  return publicSignupPage(slug).pipe(
    Effect.map(render),
    Effect.catchTag("SignupFormNotFound", () =>
      Effect.succeed(
        signupHtmlPage(notFoundSignupPage(footer), {
          status: 404,
          turnstile: false,
        })
      )
    )
  );
};

const renderTypoSuggestion = (
  slug: string,
  email: string,
  typoSuggestion: EmailTypoSuggestion,
  footer: PublicPageFooter,
  loadedPage?: PublicSignupPage
) => {
  const render = ({ challenge, form }: PublicSignupPage) =>
    signupHtmlPage(
      signupFormPage({
        action: pathOf(form.slug),
        challenge,
        email,
        footer,
        form,
        typoSuggestion,
      }),
      { status: 200, turnstile: challenge.kind === "turnstile" }
    );

  if (loadedPage !== undefined) {
    return Effect.succeed(render(loadedPage));
  }

  return publicSignupPage(slug).pipe(
    Effect.map(render),
    Effect.catchTag("SignupFormNotFound", () =>
      Effect.succeed(
        signupHtmlPage(notFoundSignupPage(footer), {
          status: 404,
          turnstile: false,
        })
      )
    )
  );
};

const signupBlockedMessage = (reason: AddressFlag) =>
  reason === "role"
    ? "Shared or team email addresses (like info@ or support@) aren’t accepted. Please use a personal email address."
    : addressBlockedSignupMessage(reason);

const submit = Effect.gen(function* handleSignupSubmit() {
  const slug = yield* slugParam;
  const request = yield* HttpServerRequest.HttpServerRequest;
  const authConfig = yield* AuthConfig;
  const footer = yield* publicPageFooter;
  const fields = yield* formFields;

  const rawEmail = fieldOf(fields, "email");
  const emailAction = fieldOf(fields, "email_action");
  const suggestedEmail = fieldOf(fields, "suggested_email");

  const email =
    emailAction === "use_suggested" && suggestedEmail.trim() !== ""
      ? suggestedEmail
      : rawEmail;

  const keepEmail =
    emailAction === "keep" ? email : fieldOf(fields, "keep_email");

  const captchaToken = fieldOf(fields, TURNSTILE_RESPONSE_FIELD);
  const honeypot = fieldOf(fields, HONEYPOT_FIELD_NAME);

  const remoteIp = Option.getOrNull(
    clientIpFromHeaderOrPeer(request, authConfig.clientIpHeader)
  );

  let loadedPage: PublicSignupPage | undefined;

  return yield* submitSignupForm(
    {
      captchaToken,
      email,
      honeypot,
      keepEmail: keepEmail === "" ? undefined : keepEmail,
      remoteIp,
      slug,
      userAgent: request.headers["user-agent"],
    },
    {
      onPageLoaded: (loaded) => {
        loadedPage = loaded;
      },
    }
  ).pipe(
    Effect.map((result) => seeOther(`${pathOf(result.slug)}?submitted=1`)),
    Effect.catchTag("RateLimited", (limited) =>
      Effect.succeed(
        signupHtmlPage(rateLimitedSignupPage(footer), {
          retryAfterSeconds: limited.retryAfterSeconds,
          status: 429,
          turnstile: false,
        })
      )
    ),
    Effect.catchTag("SignupFormNotFound", () =>
      Effect.succeed(
        signupHtmlPage(notFoundSignupPage(footer), {
          status: 404,
          turnstile: false,
        })
      )
    ),
    Effect.catchTag("InvalidSignupEmail", () =>
      renderFormError(
        slug,
        email,
        { emailError: "Enter an email address like name@example.com." },
        footer,
        loadedPage
      )
    ),
    Effect.catchTag("SignupEmailTypo", ({ suggestion }) =>
      renderTypoSuggestion(slug, email, suggestion, footer, loadedPage)
    ),
    Effect.catchTag("AddressBlocked", (blocked) =>
      renderFormError(
        slug,
        email,
        { emailError: signupBlockedMessage(blocked.reason) },
        footer,
        loadedPage
      )
    ),
    Effect.catchTag("CaptchaFailed", () =>
      renderFormError(
        slug,
        email,
        { formError: "We couldn’t verify your submission. Please try again." },
        footer,
        loadedPage
      )
    ),
    Effect.catchDefect((defect) =>
      logFailure(Cause.die(defect)).pipe(
        Effect.as(
          signupHtmlPage(failedSignupPage(pathOf(slug), footer), {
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
