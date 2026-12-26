import {
  HONEYPOT_FIELD_NAME,
  makeSignupPageCache,
  publicSignupPage,
  publicSignupPageCached,
  scrubLogText,
  SignupPageCache,
  submitSignupForm,
  TURNSTILE_RESPONSE_FIELD,
} from "@repo/core";
import type { PublicSignupPage } from "@repo/core";
import { DEFAULT_RECIPIENT_LOCALE } from "@repo/domain";
import type {
  AddressFlag,
  EmailTypoSuggestion,
  RecipientLocale,
} from "@repo/domain";
import { Cause, Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, UrlParams } from "effect/http";
import type { HttpServerResponse } from "effect/http";

import { AuthConfig } from "../auth/config.ts";
import { clientIpFromHeaderOrPeer } from "../client-ip.ts";
import {
  publicPagesCopy,
  signupBlockedMessageForLocale,
} from "../public-pages/i18n.ts";
import {
  precompressText,
  servePrecompressedAsset,
} from "../public-pages/precompressed.ts";
import type { PrecompressedAsset } from "../public-pages/precompressed.ts";
import {
  formFields,
  precompressedErrorPage,
  precompressedSignupHtmlPage,
  publicFooterCacheKey,
  publicPageFooter,
  seeOther,
  signupHtmlPage,
} from "../public-pages/responses.ts";
import type { PublicPageFooter } from "../public-pages/shell.ts";
import { API_CSP } from "../security-headers.ts";
import {
  failedSignupPage,
  notFoundSignupPage,
  rateLimitedSignupPage,
  signupFormPage,
  submittedSignupPage,
} from "./pages.ts";
import {
  SIGNUP_TYPO_SCRIPT_ASSET,
  SIGNUP_TYPO_SCRIPT_PATH,
} from "./typo-script.ts";

const IMMUTABLE_SCRIPT_HEADERS = {
  "Cache-Control": "public, max-age=31536000, immutable",
  "Content-Security-Policy": API_CSP,
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
} as const;

const renderedSignupPages = new WeakMap<
  PublicSignupPage,
  Map<string, PrecompressedAsset>
>();

const pathOf = (slug: string) => `/subscribe/${encodeURIComponent(slug)}`;

const getOrRenderSignupPage = (
  loaded: PublicSignupPage,
  footer: PublicPageFooter
) => {
  const footerKey = publicFooterCacheKey(footer);
  let byFooter = renderedSignupPages.get(loaded);

  if (byFooter === undefined) {
    byFooter = new Map<string, PrecompressedAsset>();
    renderedSignupPages.set(loaded, byFooter);
  }

  const existing = byFooter.get(footerKey);

  if (existing !== undefined) {
    return existing;
  }

  const asset = precompressText(
    signupFormPage({
      action: pathOf(loaded.form.slug),
      challenge: loaded.challenge,
      footer,
      form: loaded.form,
    }),
    "text/html; charset=utf-8"
  );

  byFooter.set(footerKey, asset);

  return asset;
};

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

const notFoundResponse = (
  request: HttpServerRequest.HttpServerRequest,
  footer: PublicPageFooter
) =>
  precompressedErrorPage(
    request,
    "signup-not-found",
    footer,
    () => notFoundSignupPage(footer),
    { signupCsp: true, status: 404 }
  );

const rateLimitedResponse = (
  request: HttpServerRequest.HttpServerRequest,
  footer: PublicPageFooter,
  retryAfterSeconds: number
) =>
  precompressedErrorPage(
    request,
    "signup-rate-limited",
    footer,
    () => rateLimitedSignupPage(footer),
    { retryAfterSeconds, signupCsp: true, status: 429 }
  );

const serveSignupTypoScript = Effect.gen(function* handleSignupTypoScript() {
  const request = yield* HttpServerRequest.HttpServerRequest;

  return servePrecompressedAsset(request, SIGNUP_TYPO_SCRIPT_ASSET, {
    enableNotModified: true,
    headers: IMMUTABLE_SCRIPT_HEADERS,
    includeEtag: true,
    status: 200,
  });
});

const showPage = Effect.gen(function* showSignupPage() {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const slug = yield* slugParam;
  const submitted = yield* submittedParam;
  const footer = yield* publicPageFooter;

  const loadPage = submitted
    ? publicSignupPage(slug)
    : publicSignupPageCached(slug);

  return yield* loadPage.pipe(
    Effect.map((loaded) => {
      if (submitted) {
        return signupHtmlPage(submittedSignupPage(loaded.form, footer), {
          turnstile: false,
        });
      }

      const asset = getOrRenderSignupPage(loaded, footer);

      return precompressedSignupHtmlPage(request, asset, {
        turnstile: loaded.challenge.kind === "turnstile",
      });
    }),
    Effect.catchTag("SignupFormNotFound", () =>
      Effect.succeed(notFoundResponse(request, footer))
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
  request: HttpServerRequest.HttpServerRequest,
  slug: string,
  email: string,
  errorFor: (locale: RecipientLocale) => {
    readonly emailError?: string | undefined;
    readonly formError?: string | undefined;
  },
  footer: PublicPageFooter,
  loadedPage?: PublicSignupPage
) => {
  const render = ({ challenge, form }: PublicSignupPage) => {
    const locale = form.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
    const options = errorFor(locale);

    return signupHtmlPage(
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
  };

  if (loadedPage !== undefined) {
    return Effect.succeed(render(loadedPage));
  }

  return publicSignupPage(slug).pipe(
    Effect.map(render),
    Effect.catchTag("SignupFormNotFound", () =>
      Effect.succeed(notFoundResponse(request, footer))
    )
  );
};

const renderTypoSuggestion = (
  request: HttpServerRequest.HttpServerRequest,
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
      Effect.succeed(notFoundResponse(request, footer))
    )
  );
};

const signupBlockedMessage = (reason: AddressFlag, locale: RecipientLocale) =>
  signupBlockedMessageForLocale(reason, locale);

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
        rateLimitedResponse(request, footer, limited.retryAfterSeconds)
      )
    ),
    Effect.catchTag("SignupFormNotFound", () =>
      Effect.succeed(notFoundResponse(request, footer))
    ),
    Effect.catchTag("InvalidSignupEmail", () =>
      renderFormError(
        request,
        slug,
        email,
        (locale) => ({
          emailError: publicPagesCopy(locale).signup.invalidEmailError,
        }),
        footer,
        loadedPage
      )
    ),
    Effect.catchTag("SignupEmailTypo", ({ suggestion }) =>
      renderTypoSuggestion(request, slug, email, suggestion, footer, loadedPage)
    ),
    Effect.catchTag("AddressBlocked", (blocked) =>
      renderFormError(
        request,
        slug,
        email,
        (locale) => ({
          emailError: signupBlockedMessage(blocked.reason, locale),
        }),
        footer,
        loadedPage
      )
    ),
    Effect.catchTag("CaptchaFailed", () =>
      renderFormError(
        request,
        slug,
        email,
        (locale) => ({
          formError: publicPagesCopy(locale).signup.captchaFailedError,
        }),
        footer,
        loadedPage
      )
    ),
    Effect.catchDefect((defect) =>
      logFailure(Cause.die(defect)).pipe(
        Effect.as(
          signupHtmlPage(
            failedSignupPage(
              pathOf(slug),
              footer,
              loadedPage?.form.recipientLocale
            ),
            {
              status: 500,
              turnstile: false,
            }
          )
        )
      )
    )
  );
});

/**
 * Route-scoped middleware that provides a shared bounded `SignupPageCache` per
 * router instance unless a caller already supplied one in request context.
 */
export const DefaultSignupPageCacheMiddleware = HttpRouter.middleware(
  Effect.sync(() => {
    const cache = makeSignupPageCache();

    return <E, R>(
      httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
    ) =>
      Effect.serviceOption(SignupPageCache).pipe(
        Effect.flatMap((existing) =>
          Option.isSome(existing)
            ? httpEffect
            : httpEffect.pipe(Effect.provideService(SignupPageCache, cache))
        )
      );
  })
).layer;

/**
 * Public hosted signup page, form submission endpoint (`/subscribe/:slug`), and
 * content-hashed precompressed typo-hint helper script. Unauthenticated by
 * design: acts only on Lists whose signup form a member explicitly enabled,
 * protected by the active `Captcha` port (Turnstile or honeypot) and a
 * 10/minute/IP rate limit.
 */
export const SignupRoutes = Layer.mergeAll(
  HttpRouter.add("GET", SIGNUP_TYPO_SCRIPT_PATH, serveSignupTypoScript),
  HttpRouter.add("GET", "/subscribe/:slug", showPage),
  HttpRouter.add("POST", "/subscribe/:slug", submit)
);
