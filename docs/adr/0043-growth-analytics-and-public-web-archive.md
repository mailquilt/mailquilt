# ADR 0043: List-Growth & Engagement Analytics and Sandboxed Public Web Archive with RSS

- **Status:** Accepted
- **Date:** 2026-12-26
- **Issue:** #816 (Sub-Wave 2.4-GROWTH-ARCHIVE)

## Context

Mailquilt operators need two related capabilities to grow and publish their audience:

1. **List-growth & engagement analytics** across rolling `7`, `30`, and `90` day windows—optionally scoped to a single List—tracking daily subscriber additions, unsubscribes, opt-outs, bounce/complaint suppressions, net growth, opens, verified human clicks versus filtered bot/NHI clicks (ADR 0034), and top recent sent Campaigns.
2. **An opt-in server-rendered public web archive with an RSS 2.0 feed** (`/archive/:orgSlug`, `/archive/:orgSlug/:issueSlug`, `/archive/:orgSlug/:issueSlug/body`, `/archive/:orgSlug/rss.xml`) so Organizations can publish selected sent newsletters online without installing a third-party CMS or exposing dashboard cookies on single-domain self-hosted installs.

Both features must ship with **zero new runtime dependencies** (keeping `apps/server/dist/main.mjs` safely inside its `7.00 MiB` budget) and zero cross-tenant data leakage.

## Decision

### 1. Bounded Organization-Scoped Growth & Engagement Analytics

- Expose `GET /api/organizations/:organizationId/analytics/growth?days=30&listId=...` accepting `days` in `{7, 30, 90}` (default `30`) and optional `listId` (validated against `organizationId`, failing with `404 ListNotFound` on foreign or missing Lists).
- Authorize via session (`member`+) or API key requiring `campaigns:read` + `contacts:read` (plus conditional `lists:read` when `listId` is provided).
- Run bounded, indexed SQL aggregations scoped strictly by `organization_id` and `>= window_start` over `generate_series` UTC calendar days against `contacts`, `subscriptions`, `suppressions`, partition-pruned `delivery_events`, and `campaigns`/`campaign_totals`, backed by zero-downtime concurrent indexes (`contacts_org_created_at_idx`, `contacts_org_opted_out_at_idx`, `subscriptions_org_list_created_at_idx`, `subscriptions_org_unsubscribed_updated_at_idx`, `suppressions_org_created_at_idx`, and `campaigns_org_sent_at_idx`).
- Render charts in `apps/dashboard` using pure responsive SVG/CSS with Mailquilt design tokens (no external charting libraries).

### 2. Opt-In Server-Rendered Public Web Archive & RSS 2.0

- **Strictly opt-in (disabled by default):**
  - `organizations` adds `public_archive_enabled` (`false` default), nullable globally unique lowercase `public_archive_slug` (`^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$`, rejecting reserved route slugs such as `api`, `admin`, `auth`, `setup`, `health`, `mcp`, `archive`, `public`, `static`, `assets`), `public_archive_title` (`<= 120`), and `public_archive_description` (`<= 300`). Configured via session-only admin/owner `PATCH /api/organizations/:organizationId/archive-settings` (`asWritableMemberOf` + `BillingAccountReadOnlyError`).
  - `campaigns` adds `published_to_archive` (`false` default), per-Organization unique lowercase `archive_slug`, and `archived_at`. Toggled via `PATCH /api/organizations/:organizationId/campaigns/:campaignId/archive` (`campaigns:write` / `member`+, `asWritableMemberOf` + `BillingAccountReadOnlyError`). Drafts marked published stamp `archived_at` automatically upon reaching `status = 'sent'`.
  - Only **sent** Campaigns with `published_to_archive = true` belonging to a non-suspended Organization with `public_archive_enabled = true` are served publicly. Drafts, paused/cancelled/unpublished Campaigns, disabled archives, and suspended Organizations all return identical `404 Not Found` responses so private existence is never leaked.
- **Single-domain XSS & session isolation (`Content-Security-Policy: sandbox`):**
  - `GET /archive/:orgSlug` serves a strictly HTML-escaped server-rendered index (`default-src 'none'; script-src '<theme-script-hash>'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' https:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`) linking to up to 50 recent issues, `/archive/:orgSlug/rss.xml`, and (when present) the Organization's enabled public signup form.
  - `GET /archive/:orgSlug/:issueSlug` renders a reader shell embedding the email body inside `<iframe sandbox="allow-popups allow-popups-to-escape-sandbox" src="/archive/:orgSlug/:issueSlug/body">`.
  - `GET /archive/:orgSlug/:issueSlug/body` responds with **`Content-Security-Policy: sandbox allow-popups allow-popups-to-escape-sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`** (strictly without `allow-same-origin` or `allow-scripts`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, and `Referrer-Policy: no-referrer`. Even on a single-domain self-hosted install sharing the dashboard origin (or when `/body` is opened directly in a top-level tab), the browser places the archived email in a unique opaque origin where scripts, external stylesheets/fonts, cookies, `localStorage`, forms, and parent DOM access are completely blocked while inline email styles, HTTPS/data images, and external newsletter links still work safely.
  - As defense in depth, `renderArchivedCampaignContent` renders merge tags against a blank public subscriber context (never exposing subscriber PII), strips `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, `<base>`, `<link>`, `<svg>`, `<math>`, `<animate>`, `<set>`, `<foreignobject>`, `<meta http-equiv="refresh">`, `on*` event attributes, HTML5 comment smuggling (`<!-->`, `<!--->`, `--!>`), and backtick/entity-obfuscated `javascript:`/`vbscript:`/`data:` (non-raster) URLs, rewrites safe external links with `target="_blank" rel="noopener noreferrer"`, and strips/neutralizes `/t/o`, `/t/c`, `/unsubscribe`, `/onboarding-unsubscribe`, `/preferences`, and `/confirm` recipient tokens (including protocol-relative URLs).
- **RSS 2.0 (`GET /archive/:orgSlug/rss.xml`):**
  - Returns `application/rss+xml; charset=utf-8` with `Cache-Control: public, max-age=300`, strictly XML-escaped (`&`, `<`, `>`, `"`, `'`) with XML 1.0 illegal control characters and unpaired surrogates stripped, bounded to the latest 50 published issues.
- **Rate limiting & host isolation:**
  - All `/archive/*` routes enforce `120 requests/minute per IP` via `RateLimiter` (`archive-public:<ip>`), are registered in `PUBLIC_PAGES_ONLY_PREFIXES` (serving on `PUBLIC_PAGES_URL` when a separate public domain is configured), and are excluded from dashboard SPA fallback in `NON_DASHBOARD_PREFIXES`.

## Consequences

- Operators get zero-dependency subscriber growth, NHI-filtered engagement trends, and a public newsletter archive + RSS feed in one cohesive release.
- Single-domain self-hosters remain protected against stored XSS in archived email HTML via HTTP `Content-Security-Policy: sandbox` plus server-side HTML scrubbing.
- Every Organization repository projection (`organizations.ts`, `invitations.ts`, `billing-accounts/account-methods.ts`) includes the four `publicArchive*` columns to preserve strict `Organization` schema decoding.
