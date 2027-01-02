import { LinkButton } from "@cloudflare/kumo/components/button";
import type { PublicArchiveOrganization } from "@repo/core";
import {
  DEFAULT_RECIPIENT_LOCALE,
  escapeHtml,
  textDirectionOf,
} from "@repo/domain";
import type { RecipientLocale } from "@repo/domain";
import { createElement as h } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Block, THEME_SCRIPT } from "../public-pages/shell.ts";
import type { PublicPageFooter } from "../public-pages/shell.ts";

const DEFAULT_STYLESHEET = "/public-pages.css";

const formatArchiveDate = (date: Date, locale: RecipientLocale) =>
  new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    year: "numeric",
  }).format(date);

const archiveDocument = ({
  body,
  canonicalUrl,
  description,
  footer,
  locale = DEFAULT_RECIPIENT_LOCALE,
  ogType,
  publishedTime,
  robots = "index, follow",
  rssHref,
  title,
}: {
  readonly body: ReactNode;
  readonly canonicalUrl?: string | undefined;
  readonly description?: string | undefined;
  readonly footer: PublicPageFooter;
  readonly locale?: RecipientLocale | undefined;
  readonly ogType?: "article" | "website" | undefined;
  readonly publishedTime?: string | undefined;
  readonly robots?: string | undefined;
  readonly rssHref?: string | undefined;
  readonly title: string;
}) => {
  const dir = textDirectionOf(locale);
  const stylesheet = footer.stylesheet ?? DEFAULT_STYLESHEET;

  const headParts = [
    `<!doctype html><html lang="${escapeHtml(locale)}" dir="${dir}" data-theme="mailquilt"><head><meta charset="utf-8">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta name="robots" content="${escapeHtml(robots)}">`,
    renderToStaticMarkup(h("title", null, title)),
  ];

  if (canonicalUrl !== undefined && canonicalUrl.length > 0) {
    headParts.push(`<link rel="canonical" href="${escapeHtml(canonicalUrl)}">`);
  }

  if (description !== undefined && description.length > 0) {
    headParts.push(
      `<meta name="description" content="${escapeHtml(description)}">`
    );
  }

  if (ogType !== undefined) {
    headParts.push(
      `<meta property="og:type" content="${escapeHtml(ogType)}">`,
      `<meta property="og:title" content="${escapeHtml(title)}">`
    );

    if (canonicalUrl !== undefined && canonicalUrl.length > 0) {
      headParts.push(
        `<meta property="og:url" content="${escapeHtml(canonicalUrl)}">`
      );
    }

    if (description !== undefined && description.length > 0) {
      headParts.push(
        `<meta property="og:description" content="${escapeHtml(description)}">`
      );
    }

    if (publishedTime !== undefined && publishedTime.length > 0) {
      headParts.push(
        `<meta property="article:published_time" content="${escapeHtml(publishedTime)}">`
      );
    }
  }

  if (rssHref !== undefined) {
    headParts.push(
      `<link rel="alternate" type="application/rss+xml" title="${escapeHtml(title)} RSS" href="${escapeHtml(rssHref)}">`
    );
  }

  headParts.push(
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
    `<script>${THEME_SCRIPT}</script>`,
    `<link rel="stylesheet" href="${escapeHtml(stylesheet)}"></head>`
  );

  const operatorBaseUrl = footer.operatorBaseUrl ?? "";

  const operatorHref = (path: string) =>
    operatorBaseUrl === "" ? path : `${operatorBaseUrl}${path}`;

  const footerNode = h(
    "footer",
    { className: "mq-public-footer", dir: "ltr", lang: "en" },
    h(
      "span",
      null,
      "Published with ",
      h(
        "a",
        {
          href: "https://mailquilt.com?utm_source=mailquilt_archive&utm_medium=public_page",
          rel: "noopener noreferrer",
          target: "_blank",
        },
        "Mailquilt"
      )
    ),
    footer.showAbuseLink
      ? h("a", { href: operatorHref("/abuse") }, "Report abuse")
      : null,
    h("a", { href: operatorHref("/legal/terms") }, "Terms"),
    h("a", { href: operatorHref("/legal/privacy") }, "Privacy"),
    h("a", { href: operatorHref("/legal/acceptable-use") }, "Acceptable use"),
    footer.hosted ? h("a", { href: operatorHref("/legal/dpa") }, "DPA") : null,
    footer.hosted
      ? h("a", { href: operatorHref("/legal/subprocessors") }, "Subprocessors")
      : null
  );

  return `${headParts.join("")}${renderToStaticMarkup(
    h("body", null, body, footerNode)
  )}</html>`;
};

/** Rendered entry shown on an Organization's public archive index page. */
export interface RenderedArchiveIssueSummary {
  readonly excerpt: string;
  readonly href: string;
  readonly publishedAt: Date;
  readonly slug: string;
  readonly subject: string;
}

/** Server-rendered HTML for `GET /archive/:orgSlug`. */
export const archiveIndexPage = ({
  canonicalUrl,
  footer,
  issues,
  organization,
  rssHref,
  subscribeHref,
}: {
  readonly canonicalUrl?: string | undefined;
  readonly footer: PublicPageFooter;
  readonly issues: readonly RenderedArchiveIssueSummary[];
  readonly organization: PublicArchiveOrganization;
  readonly rssHref: string;
  readonly subscribeHref: string | null;
}) => {
  const archiveTitle = organization.title ?? organization.name;

  return archiveDocument({
    body: h(
      "main",
      { className: "mq-archive" },
      h(
        "header",
        { className: "mq-archive-header" },
        h(
          "div",
          { className: "mq-archive-brand" },
          h(Block, { className: "mq-archive-block", kind: "full" }),
          h("p", { className: "mq-archive-org" }, organization.name)
        ),
        h("h1", { className: "mq-archive-title" }, archiveTitle),
        organization.description === null
          ? null
          : h("p", { className: "mq-archive-desc" }, organization.description),
        h(
          "div",
          { className: "mq-archive-actions" },
          subscribeHref === null
            ? null
            : h(
                LinkButton,
                { href: subscribeHref, variant: "primary" },
                "Subscribe"
              ),
          h(LinkButton, { href: rssHref, variant: "secondary" }, "RSS feed")
        )
      ),
      issues.length === 0
        ? h(
            "section",
            { className: "mq-archive-empty" },
            h("p", null, "No issues have been published to this archive yet.")
          )
        : h(
            "ol",
            { className: "mq-archive-list" },
            ...issues.map((issue) =>
              h(
                "li",
                { className: "mq-archive-item", key: issue.slug },
                h(
                  "article",
                  null,
                  h(
                    "time",
                    {
                      className: "mq-archive-date",
                      dateTime: issue.publishedAt.toISOString(),
                    },
                    formatArchiveDate(
                      issue.publishedAt,
                      organization.recipientLocale
                    )
                  ),
                  h(
                    "h2",
                    { className: "mq-archive-item-title" },
                    h("a", { href: issue.href }, issue.subject)
                  ),
                  issue.excerpt.length === 0
                    ? null
                    : h("p", { className: "mq-archive-excerpt" }, issue.excerpt)
                )
              )
            )
          )
    ),
    canonicalUrl,
    description: organization.description ?? undefined,
    footer,
    locale: organization.recipientLocale,
    ogType: "website",
    rssHref,
    title: archiveTitle,
  });
};

/** Server-rendered HTML reader shell for `GET /archive/:orgSlug/:issueSlug`. */
export const archiveIssuePage = ({
  bodyFrameHref,
  canonicalUrl,
  description,
  footer,
  indexHref,
  organization,
  publishedAt,
  rssHref,
  subject,
  subscribeHref,
}: {
  readonly bodyFrameHref: string;
  readonly canonicalUrl?: string | undefined;
  readonly description?: string | undefined;
  readonly footer: PublicPageFooter;
  readonly indexHref: string;
  readonly organization: PublicArchiveOrganization;
  readonly publishedAt: Date;
  readonly rssHref: string;
  readonly subject: string;
  readonly subscribeHref: string | null;
}) => {
  const archiveTitle = organization.title ?? organization.name;

  return archiveDocument({
    body: h(
      "main",
      { className: "mq-archive mq-archive-issue" },
      h(
        "nav",
        { "aria-label": "Archive navigation", className: "mq-archive-nav" },
        h(
          "a",
          { className: "mq-archive-back", href: indexHref },
          `All issues in ${archiveTitle}`
        ),
        h(
          "div",
          { className: "mq-archive-nav-links" },
          subscribeHref === null
            ? null
            : h(
                LinkButton,
                { href: subscribeHref, size: "sm", variant: "primary" },
                "Subscribe"
              ),
          h(
            LinkButton,
            { href: rssHref, size: "sm", variant: "secondary" },
            "RSS"
          )
        )
      ),
      h(
        "header",
        { className: "mq-archive-issue-head" },
        h(
          "time",
          {
            className: "mq-archive-date",
            dateTime: publishedAt.toISOString(),
          },
          formatArchiveDate(publishedAt, organization.recipientLocale)
        ),
        h("h1", { className: "mq-archive-title" }, subject)
      ),
      h(
        "section",
        {
          "aria-label": "Archived email content",
          className: "mq-archive-frame-wrap",
        },
        h("iframe", {
          className: "mq-archive-frame",
          referrerPolicy: "no-referrer",
          sandbox: "allow-popups allow-popups-to-escape-sandbox",
          src: bodyFrameHref,
          title: subject,
        })
      )
    ),
    canonicalUrl,
    description,
    footer,
    locale: organization.recipientLocale,
    ogType: "article",
    publishedTime: publishedAt.toISOString(),
    rssHref,
    title: `${subject} - ${archiveTitle}`,
  });
};

/** 404 page returned for any missing, private, disabled, or unpublished archive URL. */
export const archiveNotFoundPage = (footer: PublicPageFooter) =>
  archiveDocument({
    body: h(
      "main",
      { className: "mq-public" },
      h(Block, { kind: "empty" }),
      h("h1", null, "Archive page not found"),
      h(
        "p",
        null,
        "This public archive or issue doesn’t exist or isn’t publicly available."
      )
    ),
    footer,
    robots: "noindex",
    title: "Archive page not found",
  });

/** 429 page returned when a client exceeds the `/archive/*` IP rate limit. */
export const archiveRateLimitedPage = (footer: PublicPageFooter) =>
  archiveDocument({
    body: h(
      "main",
      { className: "mq-public" },
      h(Block, { kind: "empty" }),
      h("h1", null, "Too many requests"),
      h("p", null, "Wait a moment before loading more archive pages.")
    ),
    footer,
    robots: "noindex",
    title: "Too many requests",
  });

/** 500 page returned when loading a public archive page fails unexpectedly. */
export const archiveFailedPage = (footer: PublicPageFooter) =>
  archiveDocument({
    body: h(
      "main",
      { className: "mq-public" },
      h(Block, { kind: "empty" }),
      h("h1", null, "This page didn’t load"),
      h("p", null, "Try again in a moment.")
    ),
    footer,
    robots: "noindex",
    title: "This page didn’t load",
  });
