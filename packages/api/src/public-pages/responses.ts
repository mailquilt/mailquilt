import { AbuseContact, DeploymentMode } from "@repo/core";
import { ByteSize, Effect, Option, Schema } from "effect";
import {
  HttpIncomingMessage,
  HttpServerRequest,
  HttpServerResponse,
  UrlParams,
} from "effect/http";

import { SIGNUP_TYPO_SCRIPT_HASH } from "../signup/typo-script.ts";
import { PublicPagesStylesheet, THEME_SCRIPT_HASH } from "./shell.ts";
import type { PublicPageFooter } from "./shell.ts";

const MAX_FORM_BODY_SIZE = ByteSize.kibibytes(4);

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

const SIGNUP_CSP = `default-src 'none'; script-src '${THEME_SCRIPT_HASH}' '${SIGNUP_TYPO_SCRIPT_HASH}'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;

const TURNSTILE_CSP = `default-src 'none'; script-src '${THEME_SCRIPT_HASH}' '${SIGNUP_TYPO_SCRIPT_HASH}' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; frame-src https://challenges.cloudflare.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;

/** A public page's HTML, with the headers every one of them carries. */
export const htmlPage = (html: string, status = 200) =>
  HttpServerResponse.text(html, {
    contentType: "text/html; charset=utf-8",
    headers: PAGE_HEADERS,
    status,
  });

/** A cookieless public legal or abuse-reporting page's HTML. */
export const legalHtmlPage = (html: string, status = 200) =>
  HttpServerResponse.text(html, {
    contentType: "text/html; charset=utf-8",
    headers: LEGAL_PAGE_HEADERS,
    status,
  });

/** A public signup page's HTML, allowing Cloudflare Turnstile only when active. */
export const signupHtmlPage = (
  html: string,
  options: {
    readonly status?: number;
    readonly turnstile: boolean;
    readonly retryAfterSeconds?: number;
  }
) => {
  const response = HttpServerResponse.text(html, {
    contentType: "text/html; charset=utf-8",
    headers: {
      ...PAGE_HEADERS,
      "Content-Security-Policy": options.turnstile ? TURNSTILE_CSP : SIGNUP_CSP,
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

/** Reads deployment mode, abuse-contact presence, and stylesheet path for public pages. */
export const publicPageFooter = Effect.gen(function* readPublicPageFooter() {
  const { hosted } = yield* DeploymentMode;
  const { email } = yield* AbuseContact;
  const stylesheet = yield* PublicPagesStylesheet;

  return {
    hosted,
    showAbuseLink: Option.isSome(email),
    stylesheet,
  } satisfies PublicPageFooter;
});

/** A posted form's fields, read up to 4 KiB; none when it can't be read. */
export const formFields = HttpServerRequest.HttpServerRequest.pipe(
  Effect.flatMap((request) => request.urlParamsBody),
  Effect.orElseSucceed(() => UrlParams.empty),
  Effect.provideService(HttpIncomingMessage.MaxBodySize, MAX_FORM_BODY_SIZE)
);
