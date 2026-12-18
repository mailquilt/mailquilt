# Changelog

All notable changes to Mailquilt are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and Mailquilt uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-18

First open-source release (Phase 1 MVP): self-host Mailquilt on Docker and PostgreSQL and send real, verified Campaigns through your own sending Provider.

### Added

- **Deployment & operations**
  - Single non-root multi-arch (`linux/amd64`, `linux/arm64`) Alpine Docker image (`ghcr.io/mailquilt/mailquilt`) bundled with the API, dashboard SPA, public pages, and `pg-boss` background workers—no Redis or separate worker container required.
  - Ready-to-run [compose.yaml](compose.yaml) and Coolify stack [compose.coolify.yaml](compose.coolify.yaml) backed by PostgreSQL 18.
  - Automatic expand-then-contract boot migrations behind a PostgreSQL advisory lock, `/health` endpoint, graceful 45-second shutdown, structured JSON logs, optional OpenTelemetry OTLP/HTTP trace and log export, optional S3-compatible object storage (`S3_*`), GitHub release update check (`DISABLE_UPDATE_CHECK=true` to disable), and anonymous server-side usage telemetry (`DISABLE_TELEMETRY=true`, `DO_NOT_TRACK=1`, or Instance Settings toggle to disable; see [docs/telemetry.md](docs/telemetry.md)).
  - Keyless Cosign image signatures, signed per-architecture SPDX SBOM attestations, and `SHA256SUMS` verification bundles on GitHub Releases.

- **Accounts, Organizations & security**
  - One-time first-run setup creating the Instance admin account, invite-only sign-up by default, Instance Settings, and an instance-level System Mailer supporting SMTP, Amazon SES, or Cloudflare Email.
  - Better Auth behind a strict endpoint allow list with email/password (including Have I Been Pwned k-anonymity breach checks and email verification), magic links, password reset, optional Google and GitHub OAuth, session management, and optional TOTP two-factor sign-in with encrypted backup codes.
  - Multi-Organization tenant isolation with `owner`, `admin`, and `member` roles, signed 7-day email invitations (including one-step new-account acceptance and in-app pending invites), 10-minute re-confirmation with owner email alerts on sensitive actions, a 90-day security event log, and hosted mode (`MAILQUILT_HOSTED=true`) with Organization suspension, Turnstile, and separate cookieless public-pages origin (`PUBLIC_PAGES_URL`).
  - Shared PostgreSQL-backed rate limiting across auth, dashboard, public forms, and API keys; AES-256-GCM row-bound credential encryption (`ENCRYPTION_KEYS`) with key rotation; HKDF-derived HMAC-SHA-256 signed links; and DNS-verified outbound SSRF protection.

- **Audience (Contacts, Lists & Suppressions)**
  - Contacts with unique case-insensitive email addresses, up to 100 typed custom fields (`text`, `number`, `date`, `boolean`), substring email search, and typed field filtering.
  - Two-step streaming CSV import (up to 10 MiB, 100 columns, 100,000 rows) with column mapping, deduplication, and skipped-row reports, plus formula-injection-escaped CSV export.
  - Lists and Subscriptions with optional per-List double opt-in and editable confirmation emails, server-rendered hosted signup pages (`/subscribe/:slug`) and embeddable forms (Cloudflare Turnstile or honeypot), Contact Opt-outs, and Organization-wide Suppressions (manual, CSV, hard bounce, 3 soft bounces within 7 days, and spam complaints).

- **Content & Templates**
  - Visual drag-and-drop Template editor (`@mailquilt/editor@1.0.0`), browser-compiled MJML editor, and raw HTML editor with Liquid merge tags (HTML-escaped in HTML bodies), automatic plain-text generation, S3-backed image uploads (PNG/JPEG/GIF/WebP magic-byte checked, SVG blocked), sandboxed desktop/mobile/dark-mode previews, and test sends.

- **Sending, Providers & deliverability**
  - **Amazon SES** Provider Connections with 1-click least-privilege AWS CloudFormation templates (`infra/cloudformation/`), live identity/quota discovery, automatic `MaxSendRate` throttling, and signed Amazon SNS bounce/complaint webhooks.
  - **SMTP** Provider Connections with presets (Postmark, Mailgun, Resend, Brevo, SendGrid, Microsoft 365) and custom relays (`tls`, `starttls`, `none`), plus **Cloudflare Email (beta)**.
  - Sending Domain live DNS verification for DKIM, DMARC, SPF, and custom return paths (blocking sends on failing DKIM or missing DMARC), BIND zone export, and 1-click ephemeral Cloudflare DNS publishing.
  - Multi-List Campaigns with excluded Lists, deduplicated recipient snapshots, IANA time-zone scheduling, pause/resume/cancel, per-connection PostgreSQL rate throttling, required physical postal-address footers, RFC 8058 one-click `List-Unsubscribe` / `List-Unsubscribe-Post` headers, and server-rendered unsubscribe and preference-center pages.

- **Analytics, Public API & docs**
  - Campaign reports with sent, delivered, opens (flagged for Apple Mail Privacy Protection inflation), clicks, hard/soft bounces, complaints, and unsubscribes, backed by monthly partitioned `delivery_events` (`EVENT_RETENTION_MONTHS`, default 13 months) and permanent aggregate totals.
  - Generated OpenAPI 3.1 HTTP API (`GET /api/openapi.json`, 100 operations) with scoped SHA-256 hashed `mq_…` API keys, TypeID identifiers, and cursor pagination.
  - Documentation and marketing site (`apps/docs`) covering Docker Compose, Coolify, Amazon SES, SMTP, Cloudflare Email, Sending Domain DNS, consent/suppressions, and interactive OpenAPI reference.
