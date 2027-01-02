import {
  ALTCHA_FIELD_NAME,
  consumeRateLimit,
  createPublicAltchaChallenge,
  HCAPTCHA_RESPONSE_FIELD,
  HONEYPOT_FIELD_NAME,
  makeSignupPageCache,
  publicSignupPage,
  publicSignupPageCached,
  scrubLogText,
  SignupPageCache,
  submitSignupForm,
  TURNSTILE_RESPONSE_FIELD,
} from "@repo/core";
import type { PublicSignupForm, PublicSignupPage } from "@repo/core";
import {
  DEFAULT_RECIPIENT_LOCALE,
  isValidHttpsRedirectUrl,
  normalizeConsentUtm,
} from "@repo/domain";
import type {
  AddressFlag,
  ConsentUtm,
  EmailTypoSuggestion,
  RecipientLocale,
} from "@repo/domain";
import { Cause, Duration, Effect, Layer, Option, Predicate } from "effect";
import {
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
  UrlParams,
} from "effect/http";

import { AuthConfig } from "../auth/config.ts";
import { clientIpFromHeaderOrPeer } from "../client-ip.ts";
import {
  customDomainNotFoundResponse,
  CustomPublicPagesHost,
} from "../public-pages/custom-domain.ts";
import {
  publicPagesCopy,
  signupBlockedMessageForLocale,
  signupFieldErrorForLocale,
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
  SIGNUP_ALTCHA_SCRIPT_ASSET,
  SIGNUP_ALTCHA_SCRIPT_PATH,
} from "./altcha-script.ts";
import {
  SIGNUP_HCAPTCHA_SCRIPT_ASSET,
  SIGNUP_HCAPTCHA_SCRIPT_PATH,
} from "./hcaptcha-script.ts";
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

const ALTCHA_CHALLENGE_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "no-store",
  "Content-Security-Policy": API_CSP,
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex",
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

const slugParam = HttpRouter.params.pipe(
  Effect.map((params) => params.slug ?? "")
);

const fieldOf = (fields: UrlParams.UrlParams, name: string) =>
  UrlParams.getFirst(fields, name).pipe(Option.getOrElse(() => ""));

const fieldsOf = (fields: UrlParams.UrlParams, name: string) =>
  UrlParams.getAll(fields, name);

const extractCustomFieldValuesFromForm = (fields: UrlParams.UrlParams) => {
  const entries: [string, string][] = [];
  const seen = new Set<string>();

  for (const [key, value] of fields) {
    if (
      Predicate.isString(value) &&
      key.startsWith("field_") &&
      key.length > "field_".length
    ) {
      const fieldKey = key.slice("field_".length).trim().toLowerCase();

      if (fieldKey !== "" && !seen.has(fieldKey)) {
        seen.add(fieldKey);
        entries.push([fieldKey, value]);
      }
    }
  }

  return Object.fromEntries(entries);
};

interface SignupQueryPrefill {
  readonly customFieldValues: Readonly<Record<string, string>> | undefined;
  readonly email: string | undefined;
  readonly hasQuery: boolean;
  readonly utm: ConsentUtm | null;
}

const extractQueryPrefill = (
  request: HttpServerRequest.HttpServerRequest,
  form: PublicSignupForm
) => {
  const parsedUrl = URL.parse(request.url, "http://mailquilt.local");
  const searchParams = parsedUrl?.searchParams;

  if (searchParams === undefined || [...searchParams.keys()].length === 0) {
    return {
      customFieldValues: undefined,
      email: undefined,
      hasQuery: false,
      utm: null,
    } satisfies SignupQueryPrefill;
  }

  const email = searchParams.get("email") ?? undefined;
  const customFieldValues: Record<string, string> = {};

  for (const field of form.fields ?? []) {
    const prefixed = searchParams.get(`field_${field.fieldKey}`);
    const bare = searchParams.get(field.fieldKey);
    const value = prefixed ?? bare;

    if (value !== null) {
      customFieldValues[field.fieldKey] = value;
    }
  }

  const utm =
    form.captureUtm === false
      ? null
      : normalizeConsentUtm({
          campaign: searchParams.get("utm_campaign"),
          content: searchParams.get("utm_content"),
          medium: searchParams.get("utm_medium"),
          referrer:
            searchParams.get("utm_referrer") ??
            searchParams.get("referrer") ??
            request.headers.referer,
          source: searchParams.get("utm_source"),
          term: searchParams.get("utm_term"),
        });

  return {
    customFieldValues:
      Object.keys(customFieldValues).length > 0 ? customFieldValues : undefined,
    email,
    hasQuery: true,
    utm,
  };
};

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

const serveSignupAltchaScript = Effect.gen(
  function* handleSignupAltchaScript() {
    const request = yield* HttpServerRequest.HttpServerRequest;

    return servePrecompressedAsset(request, SIGNUP_ALTCHA_SCRIPT_ASSET, {
      enableNotModified: true,
      headers: IMMUTABLE_SCRIPT_HEADERS,
      includeEtag: true,
      status: 200,
    });
  }
);

const serveSignupHCaptchaScript = Effect.gen(
  function* handleSignupHCaptchaScript() {
    const request = yield* HttpServerRequest.HttpServerRequest;

    return servePrecompressedAsset(request, SIGNUP_HCAPTCHA_SCRIPT_ASSET, {
      enableNotModified: true,
      headers: IMMUTABLE_SCRIPT_HEADERS,
      includeEtag: true,
      status: 200,
    });
  }
);

const serveAltchaChallenge = Effect.gen(function* handleAltchaChallenge() {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const slug = yield* slugParam;
  const authConfig = yield* AuthConfig;
  const customHost = yield* CustomPublicPagesHost;

  const remoteIp = Option.getOrNull(
    clientIpFromHeaderOrPeer(request, authConfig.clientIpHeader)
  );

  return yield* createPublicAltchaChallenge(slug, remoteIp, {
    expectedOrganizationId: Option.isSome(customHost)
      ? customHost.value.organizationId
      : undefined,
    hostKey: Option.isSome(customHost) ? customHost.value.hostname : undefined,
  }).pipe(
    Effect.map((challenge) =>
      HttpServerResponse.text(JSON.stringify(challenge), {
        contentType: "application/json; charset=utf-8",
        headers: ALTCHA_CHALLENGE_HEADERS,
        status: 200,
      })
    ),
    Effect.catchTag("RateLimited", (limited) =>
      Effect.succeed(
        HttpServerResponse.text(
          JSON.stringify({
            _tag: "RateLimited",
            retryAfterSeconds: limited.retryAfterSeconds,
          }),
          {
            contentType: "application/json; charset=utf-8",
            headers: {
              ...ALTCHA_CHALLENGE_HEADERS,
              "Retry-After": String(limited.retryAfterSeconds),
            },
            status: 429,
          }
        )
      )
    ),
    Effect.catchTag("SignupFormNotFound", () =>
      Effect.succeed(
        HttpServerResponse.empty({
          headers: ALTCHA_CHALLENGE_HEADERS,
          status: 404,
        })
      )
    ),
    Effect.catchDefect((defect) =>
      logFailure(Cause.die(defect)).pipe(
        Effect.as(
          HttpServerResponse.empty({
            headers: ALTCHA_CHALLENGE_HEADERS,
            status: 500,
          })
        )
      )
    )
  );
});

const challengeCspMode = (challenge: PublicSignupPage["challenge"]) => {
  if (challenge.kind === "hcaptcha") {
    return "hcaptcha" as const;
  }

  if (challenge.kind === "turnstile") {
    return "turnstile" as const;
  }

  return "none" as const;
};

const SIGNUP_PAGE_MISS_RATE_LIMIT = {
  max: 60,
  window: Duration.minutes(1),
} as const;

const showPage = Effect.gen(function* showSignupPage() {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const slug = yield* slugParam;
  const authConfig = yield* AuthConfig;
  const footer = yield* publicPageFooter;
  const customHost = yield* CustomPublicPagesHost;
  const parsedUrl = URL.parse(request.url, "http://mailquilt.local");
  const submitted = parsedUrl?.searchParams.get("submitted") === "1";

  const hostKey = Option.isSome(customHost)
    ? customHost.value.hostname
    : undefined;

  const cache = yield* Effect.serviceOption(SignupPageCache);

  const cached =
    Option.isSome(cache) && cache.value.getCached !== undefined
      ? yield* cache.value.getCached(slug, hostKey)
      : Option.none<Option.Option<PublicSignupPage>>();

  if (Option.isSome(cached) && Option.isNone(cached.value)) {
    return Option.isSome(customHost)
      ? customDomainNotFoundResponse
      : notFoundResponse(request, footer);
  }

  const loadPage =
    Option.isSome(cached) && Option.isSome(cached.value)
      ? Effect.succeed(cached.value.value)
      : Effect.gen(function* rateLimitAndLoadSignupPage() {
          const ip = Option.getOrElse(
            clientIpFromHeaderOrPeer(request, authConfig.clientIpHeader),
            () => "unknown"
          );

          yield* consumeRateLimit(
            `signup-page:ip:${ip}`,
            SIGNUP_PAGE_MISS_RATE_LIMIT
          );

          return yield* publicSignupPageCached(slug, hostKey);
        });

  return yield* loadPage.pipe(
    Effect.map((loaded) => {
      if (
        Option.isSome(customHost) &&
        loaded.form.organizationId !== customHost.value.organizationId
      ) {
        return customDomainNotFoundResponse;
      }

      if (submitted) {
        return signupHtmlPage(submittedSignupPage(loaded.form, footer), {
          captchaMode: "none",
        });
      }

      const prefill = extractQueryPrefill(request, loaded.form);

      if (prefill.hasQuery) {
        return signupHtmlPage(
          signupFormPage({
            action: pathOf(loaded.form.slug),
            challenge: loaded.challenge,
            customFieldValues: prefill.customFieldValues,
            email: prefill.email,
            footer,
            form: loaded.form,
            utm: prefill.utm,
          }),
          {
            captchaMode: challengeCspMode(loaded.challenge),
            status: 200,
          }
        );
      }

      const asset = getOrRenderSignupPage(loaded, footer);

      return precompressedSignupHtmlPage(request, asset, {
        captchaMode: challengeCspMode(loaded.challenge),
      });
    }),
    Effect.catchTag("RateLimited", (limited) =>
      Effect.succeed(
        rateLimitedResponse(request, footer, limited.retryAfterSeconds)
      )
    ),
    Effect.catchTag("SignupFormNotFound", () =>
      Effect.succeed(
        Option.isSome(customHost)
          ? customDomainNotFoundResponse
          : notFoundResponse(request, footer)
      )
    ),
    Effect.catchDefect((defect) =>
      logFailure(Cause.die(defect)).pipe(
        Effect.as(
          signupHtmlPage(failedSignupPage(pathOf(slug), footer), {
            captchaMode: "none",
            status: 500,
          })
        )
      )
    )
  );
});

interface SubmittedFormState {
  readonly customFieldValues: Readonly<Record<string, string>>;
  readonly email: string;
  readonly selectedAdditionalListIds: readonly string[];
  readonly trackingOptIn: boolean;
  readonly utm: ConsentUtm | null;
}

const renderFormError = (
  request: HttpServerRequest.HttpServerRequest,
  slug: string,
  state: SubmittedFormState,
  errorFor: (locale: RecipientLocale) => {
    readonly customFieldErrors?: Readonly<Record<string, string>> | undefined;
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
        customFieldErrors: options.customFieldErrors,
        customFieldValues: state.customFieldValues,
        email: state.email,
        error: options.emailError,
        footer,
        form,
        formError: options.formError,
        selectedAdditionalListIds: state.selectedAdditionalListIds,
        trackingOptIn: state.trackingOptIn,
        utm: state.utm,
      }),
      { captchaMode: challengeCspMode(challenge), status: 400 }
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
  state: SubmittedFormState,
  typoSuggestion: EmailTypoSuggestion,
  footer: PublicPageFooter,
  loadedPage?: PublicSignupPage
) => {
  const render = ({ challenge, form }: PublicSignupPage) =>
    signupHtmlPage(
      signupFormPage({
        action: pathOf(form.slug),
        challenge,
        customFieldValues: state.customFieldValues,
        email: state.email,
        footer,
        form,
        selectedAdditionalListIds: state.selectedAdditionalListIds,
        trackingOptIn: state.trackingOptIn,
        typoSuggestion,
        utm: state.utm,
      }),
      { captchaMode: challengeCspMode(challenge), status: 200 }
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
  const customHost = yield* CustomPublicPagesHost;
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
  const hcaptchaToken = fieldOf(fields, HCAPTCHA_RESPONSE_FIELD);
  const altchaPayload = fieldOf(fields, ALTCHA_FIELD_NAME);
  const honeypot = fieldOf(fields, HONEYPOT_FIELD_NAME);
  const customFieldValues = extractCustomFieldValuesFromForm(fields);
  const selectedAdditionalListIds = fieldsOf(fields, "additional_list_ids");
  const rawLocale = fieldOf(fields, "locale").trim();

  const rawTrackingOptIn = fieldOf(fields, "tracking_opt_in")
    .trim()
    .toLowerCase();

  const trackingOptIn =
    rawTrackingOptIn === "true" ||
    rawTrackingOptIn === "on" ||
    rawTrackingOptIn === "1";

  const rawUtm = {
    campaign: fieldOf(fields, "utm_campaign"),
    content: fieldOf(fields, "utm_content"),
    medium: fieldOf(fields, "utm_medium"),
    referrer:
      fieldOf(fields, "utm_referrer") ||
      fieldOf(fields, "referrer") ||
      request.headers.referer,
    source: fieldOf(fields, "utm_source"),
    term: fieldOf(fields, "utm_term"),
  };

  const normalizedUtm = normalizeConsentUtm(rawUtm);

  const formState: SubmittedFormState = {
    customFieldValues,
    email,
    selectedAdditionalListIds,
    trackingOptIn,
    utm: normalizedUtm,
  };

  const remoteIp = Option.getOrNull(
    clientIpFromHeaderOrPeer(request, authConfig.clientIpHeader)
  );

  let loadedPage: PublicSignupPage | undefined;

  return yield* submitSignupForm(
    {
      additionalListIds: selectedAdditionalListIds,
      altchaPayload,
      captchaToken,
      customFieldValues,
      email,
      expectedOrganizationId: Option.isSome(customHost)
        ? customHost.value.organizationId
        : undefined,
      hcaptchaToken,
      honeypot,
      keepEmail: keepEmail === "" ? undefined : keepEmail,
      locale: rawLocale === "" ? undefined : rawLocale,
      remoteIp,
      slug,
      trackingOptIn,
      userAgent: request.headers["user-agent"],
      utm: rawUtm,
    },
    {
      onPageLoaded: (loaded) => {
        loadedPage = loaded;
      },
    }
  ).pipe(
    Effect.map((result) => {
      if (
        result.redirectUrl !== null &&
        isValidHttpsRedirectUrl(result.redirectUrl)
      ) {
        return seeOther(result.redirectUrl);
      }

      return seeOther(`${pathOf(result.slug)}?submitted=1`);
    }),
    Effect.catchTag("RateLimited", (limited) =>
      Effect.succeed(
        rateLimitedResponse(request, footer, limited.retryAfterSeconds)
      )
    ),
    Effect.catchTag("SignupFormNotFound", () =>
      Effect.succeed(
        Option.isSome(customHost)
          ? customDomainNotFoundResponse
          : notFoundResponse(request, footer)
      )
    ),
    Effect.catchTag("InvalidSignupEmail", () =>
      renderFormError(
        request,
        slug,
        formState,
        (locale) => ({
          emailError: publicPagesCopy(locale).signup.invalidEmailError,
        }),
        footer,
        loadedPage
      )
    ),
    Effect.catchTag("InvalidSignupFields", ({ fieldErrors }) =>
      renderFormError(
        request,
        slug,
        formState,
        (locale) => ({
          customFieldErrors: Object.fromEntries(
            Object.entries(fieldErrors).map(([key, kind]) => [
              key,
              signupFieldErrorForLocale(kind, locale),
            ])
          ),
        }),
        footer,
        loadedPage
      )
    ),
    Effect.catchTag("SignupEmailTypo", ({ suggestion }) =>
      renderTypoSuggestion(
        request,
        slug,
        formState,
        suggestion,
        footer,
        loadedPage
      )
    ),
    Effect.catchTag("AddressBlocked", (blocked) =>
      renderFormError(
        request,
        slug,
        formState,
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
        formState,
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
              captchaMode: "none",
              status: 500,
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
 * Public hosted signup page, form submission endpoint (`/subscribe/:slug`),
 * ALTCHA proof-of-work challenge endpoint (`/subscribe/:slug/challenge`), and
 * content-hashed precompressed typo-hint and ALTCHA solver scripts.
 * Unauthenticated by design: acts only on Lists whose signup form a member
 * explicitly enabled, protected by ALTCHA/Turnstile/honeypot and IP rate limits.
 */
export const SignupRoutes = Layer.mergeAll(
  HttpRouter.add("GET", SIGNUP_TYPO_SCRIPT_PATH, serveSignupTypoScript),
  HttpRouter.add("GET", SIGNUP_ALTCHA_SCRIPT_PATH, serveSignupAltchaScript),
  HttpRouter.add("GET", SIGNUP_HCAPTCHA_SCRIPT_PATH, serveSignupHCaptchaScript),
  HttpRouter.add("GET", "/subscribe/:slug/challenge", serveAltchaChallenge),
  HttpRouter.add("GET", "/subscribe/:slug", showPage),
  HttpRouter.add("POST", "/subscribe/:slug", submit)
);
