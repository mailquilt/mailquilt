import { AbuseContact, DeploymentMode, PublicPagesUrl } from "@repo/core";
import { absolutizePublicAssetUrl, isSafeBrandLogoUrl } from "@repo/domain";
import type { SignupFormSpamProtection } from "@repo/domain";
import { ByteSize, Effect, Option, Schema } from "effect";
import {
  HttpIncomingMessage,
  HttpServerRequest,
  HttpServerResponse,
  UrlParams,
} from "effect/http";

import { CustomPublicPagesHost } from "./custom-domain.ts";
import {
  makePrecompressedHtmlCache,
  servePrecompressedAsset,
} from "./precompressed.ts";
import type { PrecompressedAsset } from "./precompressed.ts";
import { PublicPagesStylesheet, THEME_SCRIPT_HASH } from "./shell.ts";
import type { PublicPageFooter } from "./shell.ts";

const MAX_FORM_BODY_SIZE = ByteSize.kibibytes(16);

const MAX_MEMOIZED_ERROR_PAGES = 64;

const memoizedErrorPages = makePrecompressedHtmlCache(MAX_MEMOIZED_ERROR_PAGES);

const SIGNUP_PAGE_CACHE_CONTROL =
  "public, max-age=60, stale-while-revalidate=300";

// WARNING: the token is in the address, so no page may send a Referer, be cached or be indexed; nothing on it loads from elsewhere.
const PAGE_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": `default-src 'none'; script-src '${THEME_SCRIPT_HASH}'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex",
};

const LEGAL_PAGE_HEADERS = {
  "Cache-Control": "public, max-age=300",
  "Content-Security-Policy": PAGE_HEADERS["Content-Security-Policy"],
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

const SIGNUP_CSP = `default-src 'none'; script-src 'self' '${THEME_SCRIPT_HASH}'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;

const TURNSTILE_CSP = `default-src 'none'; script-src 'self' '${THEME_SCRIPT_HASH}' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self'; frame-src https://challenges.cloudflare.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;

const HCAPTCHA_CSP = `default-src 'none'; script-src 'self' '${THEME_SCRIPT_HASH}' https://hcaptcha.com https://js.hcaptcha.com https://*.hcaptcha.com; style-src 'self' 'unsafe-inline' https://hcaptcha.com https://*.hcaptcha.com; font-src 'self'; img-src 'self'; connect-src 'self' https://hcaptcha.com https://*.hcaptcha.com; frame-src https://hcaptcha.com https://*.hcaptcha.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;

/**
 * Resolves the strict Content Security Policy for a public signup page based
 * on its active challenge mode. `altcha` and `none` emit zero third-party
 * captcha domains.
 */
export const signupCspFor = (mode: SignupFormSpamProtection | "honeypot") => {
  if (mode === "hcaptcha") {
    return HCAPTCHA_CSP;
  }

  if (mode === "turnstile") {
    return TURNSTILE_CSP;
  }

  return SIGNUP_CSP;
};

/** Deterministic cache key fragment for a `PublicPageFooter`. */
export const publicFooterCacheKey = (footer: PublicPageFooter) =>
  `${footer.hosted ? "1" : "0"}|${footer.showAbuseLink ? "1" : "0"}|${footer.stylesheet ?? ""}|${footer.operatorBaseUrl ?? ""}`;

const pageHeadersFor = (
  brandLogoUrl?: string | null,
  operatorBaseUrl?: string | undefined
) => {
  if (
    brandLogoUrl === undefined ||
    brandLogoUrl === null ||
    !isSafeBrandLogoUrl(brandLogoUrl)
  ) {
    return PAGE_HEADERS;
  }

  const resolvedLogoUrl = absolutizePublicAssetUrl(
    brandLogoUrl,
    operatorBaseUrl
  );

  if (resolvedLogoUrl === null) {
    return PAGE_HEADERS;
  }

  const parsed = URL.parse(resolvedLogoUrl);

  if (
    parsed === null ||
    (parsed.protocol !== "https:" &&
      !(brandLogoUrl.startsWith("/images/") && parsed.protocol === "http:"))
  ) {
    return PAGE_HEADERS;
  }

  return {
    ...PAGE_HEADERS,
    "Content-Security-Policy": `default-src 'none'; script-src '${THEME_SCRIPT_HASH}'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' ${parsed.origin}; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  };
};

/** A public page's HTML, with the headers every one of them carries. */
export const htmlPage = (
  html: string,
  status = 200,
  options?: {
    readonly brandLogoUrl?: string | null | undefined;
    readonly operatorBaseUrl?: string | undefined;
  }
) =>
  HttpServerResponse.text(html, {
    contentType: "text/html; charset=utf-8",
    headers: pageHeadersFor(options?.brandLogoUrl, options?.operatorBaseUrl),
    status,
  });

/**
 * Serves a pre-rendered, precompressed static public error page (`brokenLink`,
 * `notFound`, `rateLimited`), keeping strict `no-store`, `no-referrer`, and
 * `noindex` headers.
 */
export const precompressedErrorPage = (
  request: HttpServerRequest.HttpServerRequest,
  pageName: string,
  footer: PublicPageFooter,
  render: () => string,
  options: {
    readonly retryAfterSeconds?: number;
    readonly signupCsp?: boolean;
    readonly status: number;
  }
) => {
  const asset = memoizedErrorPages.getOrRender(
    `${pageName}|${publicFooterCacheKey(footer)}`,
    render
  );

  const headers: Record<string, string> = options.signupCsp
    ? {
        ...PAGE_HEADERS,
        "Content-Security-Policy": SIGNUP_CSP,
      }
    : { ...PAGE_HEADERS };

  if (options.retryAfterSeconds !== undefined) {
    headers["Retry-After"] = String(options.retryAfterSeconds);
  }

  return servePrecompressedAsset(request, asset, {
    enableNotModified: false,
    headers,
    includeEtag: false,
    status: options.status,
  });
};

/** Serves a precompressed cookieless public legal or abuse-reporting page with `ETag` and `304`. */
export const precompressedLegalHtmlPage = (
  request: HttpServerRequest.HttpServerRequest,
  asset: PrecompressedAsset,
  status = 200
) =>
  servePrecompressedAsset(request, asset, {
    enableNotModified: status === 200,
    headers: LEGAL_PAGE_HEADERS,
    includeEtag: status === 200,
    status,
  });

/** Serves a precompressed unsubmitted public signup page (`GET /subscribe/:slug`) with public SWR caching and `ETag`. */
export const precompressedSignupHtmlPage = (
  request: HttpServerRequest.HttpServerRequest,
  asset: PrecompressedAsset,
  options: { readonly captchaMode: SignupFormSpamProtection | "honeypot" }
) =>
  servePrecompressedAsset(request, asset, {
    enableNotModified: true,
    headers: {
      ...PAGE_HEADERS,
      "Cache-Control": SIGNUP_PAGE_CACHE_CONTROL,
      "Content-Security-Policy": signupCspFor(options.captchaMode),
    },
    includeEtag: true,
    status: 200,
  });

/** A public signup page's HTML, allowing Turnstile or hCaptcha strictly when active on that page. */
export const signupHtmlPage = (
  html: string,
  options: {
    readonly captchaMode: SignupFormSpamProtection | "honeypot";
    readonly retryAfterSeconds?: number;
    readonly status?: number;
  }
) => {
  const response = HttpServerResponse.text(html, {
    contentType: "text/html; charset=utf-8",
    headers: {
      ...PAGE_HEADERS,
      "Content-Security-Policy": signupCspFor(options.captchaMode),
      "X-Content-Type-Options": "nosniff",
    },
    status: options.status ?? 200,
  });

  return options.retryAfterSeconds === undefined
    ? response
    : HttpServerResponse.setHeader(
        response,
        "Retry-After",
        String(options.retryAfterSeconds)
      );
};

/** After a form's post, back to a page by `GET`, so a reload doesn't post again. */
export const seeOther = (path: string) =>
  HttpServerResponse.redirect(path, { headers: PAGE_HEADERS, status: 303 });

/** The link's token from the query string, or nothing, which no check accepts. */
export const tokenParam = HttpServerRequest.schemaSearchParams(
  Schema.Struct({ token: Schema.String })
).pipe(
  Effect.map(({ token }) => token),
  Effect.orElseSucceed(() => "")
);

const trimTrailingSlashes = (origin: string) => {
  let result = origin;

  while (result.endsWith("/")) {
    result = result.slice(0, -1);
  }

  return result;
};

/** Reads deployment mode, abuse-contact presence, stylesheet path, and custom-domain operator base URL for public pages. */
export const publicPageFooter = Effect.gen(function* readPublicPageFooter() {
  const { hosted } = yield* DeploymentMode;
  const { email } = yield* AbuseContact;
  const stylesheet = yield* PublicPagesStylesheet;
  const customHost = yield* CustomPublicPagesHost;
  let operatorBaseUrl: string | undefined;

  if (Option.isSome(customHost)) {
    const publicPagesUrl = yield* Effect.serviceOption(PublicPagesUrl);

    if (Option.isSome(publicPagesUrl)) {
      operatorBaseUrl = trimTrailingSlashes(publicPagesUrl.value.origin);
    }
  }

  return {
    hosted,
    operatorBaseUrl,
    showAbuseLink: Option.isSome(email),
    stylesheet,
  } satisfies PublicPageFooter;
});

/** A posted form's fields, read up to 16 KiB; none when it can't be read. */
export const formFields = HttpServerRequest.HttpServerRequest.pipe(
  Effect.flatMap((request) => request.urlParamsBody),
  Effect.orElseSucceed(() => UrlParams.empty),
  Effect.provideService(HttpIncomingMessage.MaxBodySize, MAX_FORM_BODY_SIZE)
);
