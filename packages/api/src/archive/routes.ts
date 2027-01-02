import {
  consumeRateLimit,
  getPublicArchiveIndex,
  getPublicArchiveIssue,
  PublicPagesUrl,
  scrubLogText,
} from "@repo/core";
import {
  ARCHIVE_PUBLIC_RATE_LIMIT,
  buildArchiveRssXml,
  renderArchivedCampaignContent,
} from "@repo/domain";
import { Cause, DateTime, Duration, Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { AuthConfig } from "../auth/config.ts";
import { clientIpFromHeaderOrPeer } from "../client-ip.ts";
import {
  customDomainNotFoundResponse,
  CustomPublicPagesHost,
} from "../public-pages/custom-domain.ts";
import { publicPageFooter } from "../public-pages/responses.ts";
import { THEME_SCRIPT_HASH } from "../public-pages/shell.ts";
import { API_CSP } from "../security-headers.ts";
import {
  archiveFailedPage,
  archiveIndexPage,
  archiveIssuePage,
  archiveNotFoundPage,
  archiveRateLimitedPage,
} from "./pages.ts";

const ARCHIVE_CACHE_CONTROL = "public, max-age=300";

const ARCHIVE_INDEX_HEADERS = {
  "Cache-Control": ARCHIVE_CACHE_CONTROL,
  "Content-Security-Policy": `default-src 'none'; script-src '${THEME_SCRIPT_HASH}'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' https:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
} as const;

const ARCHIVE_ISSUE_HEADERS = {
  "Cache-Control": ARCHIVE_CACHE_CONTROL,
  "Content-Security-Policy": `default-src 'none'; script-src '${THEME_SCRIPT_HASH}'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' https:; frame-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
} as const;

// WARNING: `Content-Security-Policy: sandbox` (without `allow-same-origin` or `allow-scripts`) isolates untrusted archived email HTML into an opaque origin with zero script, cookie, storage, form, or parent-DOM access even on direct top-level visits on single-domain self-hosted installs (docs/architecture.md, docs/security.md).
const ARCHIVE_SANDBOX_BODY_HEADERS = {
  "Cache-Control": ARCHIVE_CACHE_CONTROL,
  "Content-Security-Policy":
    "sandbox allow-popups allow-popups-to-escape-sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "X-Robots-Tag": "noindex",
} as const;

const ARCHIVE_RSS_HEADERS = {
  "Cache-Control": ARCHIVE_CACHE_CONTROL,
  "Content-Security-Policy": API_CSP,
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
} as const;

const ARCHIVE_ERROR_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": `default-src 'none'; script-src '${THEME_SCRIPT_HASH}'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'`,
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex",
} as const;

const ARCHIVE_BODY_ERROR_HEADERS = {
  ...ARCHIVE_ERROR_HEADERS,
  "Content-Security-Policy": `default-src 'none'; script-src '${THEME_SCRIPT_HASH}'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'self'`,
  "X-Frame-Options": "SAMEORIGIN",
} as const;

const orgSlugParam = HttpRouter.params.pipe(
  Effect.map((params) => params.orgSlug ?? "")
);

const issueSlugParam = HttpRouter.params.pipe(
  Effect.map((params) => params.issueSlug ?? "")
);

const ARCHIVE_RATE_LIMIT_RULE = {
  max: ARCHIVE_PUBLIC_RATE_LIMIT.max,
  window: Duration.minutes(ARCHIVE_PUBLIC_RATE_LIMIT.minutes),
} as const;

const enforceArchiveRateLimit = Effect.gen(function* checkArchiveLimit() {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const authConfig = yield* AuthConfig;

  const ip = Option.getOrElse(
    clientIpFromHeaderOrPeer(request, authConfig.clientIpHeader),
    () => "unknown"
  );

  yield* consumeRateLimit(`archive-public:${ip}`, ARCHIVE_RATE_LIMIT_RULE);
});

const logArchiveFailure = (cause: Cause.Cause<unknown>) =>
  Effect.logError(
    "A public archive request failed",
    scrubLogText(Cause.pretty(cause))
  );

const archiveNotFoundResponse = (
  headers: Readonly<Record<string, string>> = ARCHIVE_ERROR_HEADERS
) =>
  Effect.gen(function* buildNotFound() {
    const footer = yield* publicPageFooter;

    return HttpServerResponse.text(archiveNotFoundPage(footer), {
      contentType: "text/html; charset=utf-8",
      headers,
      status: 404,
    });
  });

const archiveRateLimitedResponse = (
  retryAfterSeconds: number,
  headers: Readonly<Record<string, string>> = ARCHIVE_ERROR_HEADERS
) =>
  Effect.gen(function* buildRateLimited() {
    const footer = yield* publicPageFooter;

    return HttpServerResponse.text(archiveRateLimitedPage(footer), {
      contentType: "text/html; charset=utf-8",
      headers: {
        ...headers,
        "Retry-After": String(retryAfterSeconds),
      },
      status: 429,
    });
  });

const archivePath = (orgSlug: string) =>
  `/archive/${encodeURIComponent(orgSlug)}`;

const archiveRssPath = (orgSlug: string) => `${archivePath(orgSlug)}/rss.xml`;

const archiveIssuePath = (orgSlug: string, issueSlug: string) =>
  `${archivePath(orgSlug)}/${encodeURIComponent(issueSlug)}`;

const archiveIssueBodyPath = (orgSlug: string, issueSlug: string) =>
  `${archiveIssuePath(orgSlug, issueSlug)}/body`;

const normalizeOrigin = (rawOrigin: string) => {
  let origin = rawOrigin;

  while (origin.endsWith("/")) {
    origin = origin.slice(0, -1);
  }

  return origin;
};

const archiveOriginFor = (
  defaultOrigin: string,
  organizationPublicPagesDomain: string | null | undefined,
  customHost: Option.Option<{ readonly hostname: string }>
) => {
  if (Option.isSome(customHost)) {
    return `https://${customHost.value.hostname}`;
  }

  if (
    organizationPublicPagesDomain !== undefined &&
    organizationPublicPagesDomain !== null &&
    organizationPublicPagesDomain !== ""
  ) {
    return `https://${organizationPublicPagesDomain}`;
  }

  return normalizeOrigin(defaultOrigin);
};

const showArchiveIndex = Effect.gen(function* handleArchiveIndex() {
  const orgSlug = yield* orgSlugParam;
  const footer = yield* publicPageFooter;
  const publicPagesUrl = yield* PublicPagesUrl;
  const customHost = yield* CustomPublicPagesHost;

  return yield* enforceArchiveRateLimit.pipe(
    Effect.andThen(getPublicArchiveIndex(orgSlug)),
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Option.isSome(customHost)
            ? Effect.succeed(customDomainNotFoundResponse)
            : archiveNotFoundResponse(),
        onSome: (data) => {
          if (
            Option.isSome(customHost) &&
            data.organization.id !== customHost.value.organizationId
          ) {
            return Effect.succeed(customDomainNotFoundResponse);
          }

          const origin = archiveOriginFor(
            publicPagesUrl.origin,
            data.organization.publicPagesDomain,
            customHost
          );

          const renderedIssues = data.issues.map((issue) => {
            const rendered = renderArchivedCampaignContent({
              html: issue.html,
              preheader: issue.preheader,
              subject: issue.subject,
            });

            return {
              excerpt: rendered.excerpt,
              href: archiveIssuePath(data.organization.slug, issue.slug),
              publishedAt: DateTime.toDateUtc(issue.sentAt),
              slug: issue.slug,
              subject: rendered.subject,
            };
          });

          const subscribeHref =
            data.organization.signupFormSlug === null
              ? null
              : `/subscribe/${encodeURIComponent(data.organization.signupFormSlug)}`;

          return Effect.succeed(
            HttpServerResponse.text(
              archiveIndexPage({
                canonicalUrl: `${origin}${archivePath(data.organization.slug)}`,
                footer,
                issues: renderedIssues,
                organization: data.organization,
                rssHref: archiveRssPath(data.organization.slug),
                subscribeHref,
              }),
              {
                contentType: "text/html; charset=utf-8",
                headers: ARCHIVE_INDEX_HEADERS,
                status: 200,
              }
            )
          );
        },
      })
    ),
    Effect.catchTag("RateLimited", (limited) =>
      archiveRateLimitedResponse(limited.retryAfterSeconds)
    ),
    Effect.catchCause((cause) =>
      logArchiveFailure(cause).pipe(
        Effect.andThen(
          Effect.succeed(
            HttpServerResponse.text(archiveFailedPage(footer), {
              contentType: "text/html; charset=utf-8",
              headers: ARCHIVE_ERROR_HEADERS,
              status: 500,
            })
          )
        )
      )
    )
  );
});

const serveArchiveRss = Effect.gen(function* handleArchiveRss() {
  const orgSlug = yield* orgSlugParam;
  const publicPagesUrl = yield* PublicPagesUrl;
  const customHost = yield* CustomPublicPagesHost;

  return yield* enforceArchiveRateLimit.pipe(
    Effect.andThen(getPublicArchiveIndex(orgSlug)),
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Option.isSome(customHost)
            ? Effect.succeed(customDomainNotFoundResponse)
            : Effect.succeed(
                HttpServerResponse.empty({
                  headers: {
                    ...ARCHIVE_RSS_HEADERS,
                    "Cache-Control": "no-store",
                  },
                  status: 404,
                })
              ),
        onSome: (data) => {
          if (
            Option.isSome(customHost) &&
            data.organization.id !== customHost.value.organizationId
          ) {
            return Effect.succeed(customDomainNotFoundResponse);
          }

          const origin = archiveOriginFor(
            publicPagesUrl.origin,
            data.organization.publicPagesDomain,
            customHost
          );

          const archiveUrl = `${origin}${archivePath(data.organization.slug)}`;
          const feedUrl = `${origin}${archiveRssPath(data.organization.slug)}`;
          const title = data.organization.title ?? data.organization.name;

          const description =
            data.organization.description ??
            `Recent email issues published by ${data.organization.name}.`;

          const items = data.issues.map((issue) => {
            const rendered = renderArchivedCampaignContent({
              html: issue.html,
              preheader: issue.preheader,
              subject: issue.subject,
            });

            return {
              description: rendered.excerpt,
              link: `${origin}${archiveIssuePath(data.organization.slug, issue.slug)}`,
              publishedAt: DateTime.toDateUtc(issue.sentAt),
              title: rendered.subject,
            };
          });

          const xml = buildArchiveRssXml({
            archiveUrl,
            description,
            feedUrl,
            items,
            language: data.organization.recipientLocale,
            title,
          });

          return Effect.succeed(
            HttpServerResponse.text(xml, {
              contentType: "application/rss+xml; charset=utf-8",
              headers: ARCHIVE_RSS_HEADERS,
              status: 200,
            })
          );
        },
      })
    ),
    Effect.catchTag("RateLimited", (limited) =>
      Effect.succeed(
        HttpServerResponse.empty({
          headers: {
            ...ARCHIVE_RSS_HEADERS,
            "Cache-Control": "no-store",
            "Retry-After": String(limited.retryAfterSeconds),
          },
          status: 429,
        })
      )
    ),
    Effect.catchCause((cause) =>
      logArchiveFailure(cause).pipe(
        Effect.andThen(
          Effect.succeed(
            HttpServerResponse.empty({
              headers: {
                ...ARCHIVE_RSS_HEADERS,
                "Cache-Control": "no-store",
              },
              status: 500,
            })
          )
        )
      )
    )
  );
});

const showArchiveIssue = Effect.gen(function* handleArchiveIssue() {
  const orgSlug = yield* orgSlugParam;
  const issueSlug = yield* issueSlugParam;
  const footer = yield* publicPageFooter;
  const publicPagesUrl = yield* PublicPagesUrl;
  const customHost = yield* CustomPublicPagesHost;

  if (issueSlug === "rss.xml") {
    return yield* serveArchiveRss;
  }

  return yield* enforceArchiveRateLimit.pipe(
    Effect.andThen(getPublicArchiveIssue(orgSlug, issueSlug)),
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Option.isSome(customHost)
            ? Effect.succeed(customDomainNotFoundResponse)
            : archiveNotFoundResponse(),
        onSome: (data) => {
          if (
            Option.isSome(customHost) &&
            data.organization.id !== customHost.value.organizationId
          ) {
            return Effect.succeed(customDomainNotFoundResponse);
          }

          const origin = archiveOriginFor(
            publicPagesUrl.origin,
            data.organization.publicPagesDomain,
            customHost
          );

          const rendered = renderArchivedCampaignContent({
            html: data.issue.html,
            preheader: data.issue.preheader,
            publicPagesOrigin: publicPagesUrl.origin,
            subject: data.issue.subject,
          });

          const subscribeHref =
            data.organization.signupFormSlug === null
              ? null
              : `/subscribe/${encodeURIComponent(data.organization.signupFormSlug)}`;

          return Effect.succeed(
            HttpServerResponse.text(
              archiveIssuePage({
                bodyFrameHref: archiveIssueBodyPath(
                  data.organization.slug,
                  data.issue.slug
                ),
                canonicalUrl: `${origin}${archiveIssuePath(
                  data.organization.slug,
                  data.issue.slug
                )}`,
                description:
                  rendered.excerpt.length > 0 ? rendered.excerpt : undefined,
                footer,
                indexHref: archivePath(data.organization.slug),
                organization: data.organization,
                publishedAt: DateTime.toDateUtc(data.issue.sentAt),
                rssHref: archiveRssPath(data.organization.slug),
                subject: rendered.subject,
                subscribeHref,
              }),
              {
                contentType: "text/html; charset=utf-8",
                headers: ARCHIVE_ISSUE_HEADERS,
                status: 200,
              }
            )
          );
        },
      })
    ),
    Effect.catchTag("RateLimited", (limited) =>
      archiveRateLimitedResponse(limited.retryAfterSeconds)
    ),
    Effect.catchCause((cause) =>
      logArchiveFailure(cause).pipe(
        Effect.andThen(
          Effect.succeed(
            HttpServerResponse.text(archiveFailedPage(footer), {
              contentType: "text/html; charset=utf-8",
              headers: ARCHIVE_ERROR_HEADERS,
              status: 500,
            })
          )
        )
      )
    )
  );
});

const serveArchiveIssueBody = Effect.gen(function* handleArchiveIssueBody() {
  const orgSlug = yield* orgSlugParam;
  const issueSlug = yield* issueSlugParam;
  const publicPagesUrl = yield* PublicPagesUrl;
  const customHost = yield* CustomPublicPagesHost;

  return yield* enforceArchiveRateLimit.pipe(
    Effect.andThen(getPublicArchiveIssue(orgSlug, issueSlug)),
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Option.isSome(customHost)
            ? Effect.succeed(customDomainNotFoundResponse)
            : archiveNotFoundResponse(ARCHIVE_BODY_ERROR_HEADERS),
        onSome: (data) => {
          if (
            Option.isSome(customHost) &&
            data.organization.id !== customHost.value.organizationId
          ) {
            return Effect.succeed(customDomainNotFoundResponse);
          }

          const rendered = renderArchivedCampaignContent({
            html: data.issue.html,
            preheader: data.issue.preheader,
            publicPagesOrigin: publicPagesUrl.origin,
            subject: data.issue.subject,
          });

          return Effect.succeed(
            HttpServerResponse.text(rendered.html, {
              contentType: "text/html; charset=utf-8",
              headers: ARCHIVE_SANDBOX_BODY_HEADERS,
              status: 200,
            })
          );
        },
      })
    ),
    Effect.catchTag("RateLimited", (limited) =>
      archiveRateLimitedResponse(
        limited.retryAfterSeconds,
        ARCHIVE_BODY_ERROR_HEADERS
      )
    ),
    Effect.catchCause((cause) =>
      logArchiveFailure(cause).pipe(
        Effect.andThen(
          Effect.succeed(
            HttpServerResponse.empty({
              headers: ARCHIVE_BODY_ERROR_HEADERS,
              status: 500,
            })
          )
        )
      )
    )
  );
});

/**
 * Server-rendered public web archive (`/archive/:orgSlug`,
 * `/archive/:orgSlug/:issueSlug`, sandboxed email body
 * `/archive/:orgSlug/:issueSlug/body`, and RSS 2.0 feed
 * `/archive/:orgSlug/rss.xml`).
 */
export const ArchiveRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/archive/:orgSlug", showArchiveIndex),
  HttpRouter.add("GET", "/archive/:orgSlug/rss.xml", serveArchiveRss),
  HttpRouter.add(
    "GET",
    "/archive/:orgSlug/:issueSlug/body",
    serveArchiveIssueBody
  ),
  HttpRouter.add("GET", "/archive/:orgSlug/:issueSlug", showArchiveIssue)
);
