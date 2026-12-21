# Mailquilt Public Roadmap

> Four phases, each ending with a clear exit bar. Security ships in the same phase as the feature it protects.

- Canonical roadmap page: https://mailquilt.com/roadmap
- Pricing breakdown: https://mailquilt.com/pricing.md
- Agencies overview: https://mailquilt.com/agencies.md
- Documentation: https://mailquilt.com/docs

## Phase 1 · Shipped (`v0.1.0`) — MVP: Real Campaigns on Your Own Provider

- **Exit bar:** Open-source release (`v0.1.0`) and hosted beta.
- **Organizations & Auth:** Email/password, magic link, Google & GitHub sign-in, optional 2FA, Organizations, Members, roles & invitations, 90-day security event log.
- **Contacts & Lists:** Typed custom fields, CSV import & safe CSV export, Lists, double opt-in & editable confirmation emails, Opt-out & automatic bounce/complaint Suppressions, hosted signup pages & embeddable forms.
- **Templates & Sending:** Visual block editor, MJML & raw HTML Templates, merge tags, automatic plain text & test sends, Amazon SES (IAM roles on hosted, access keys on self-hosted) & SMTP, live DKIM & DMARC send gate, scheduling, pause/resume/cancel.
- **Reporting & API:** Campaign reports with delivery, click, unsubscribe, and bounce/complaint counts plus explicit Apple Mail Privacy Protection open notice, RFC 8058 one-click List-Unsubscribe headers, Public REST API & scoped `mq_` keys, Docker + PostgreSQL self-host image.

## Phase 2 · Shipped (`v0.2.0` – `v0.6.0`) — Replace Sendy, listmonk, Mailchimp & Kit

- **Exit bar:** Paid hosted launch and native multi-provider support (shipped through `v0.6.0`).
- **Migration & Hygiene:** Importers (Mailchimp, Kit, Substack, Sendy, listmonk), built-in syntax/MX/disposable/role checks, sample-first sends & auto-pause on bounce/complaint spikes, optional BYO ZeroBounce, MillionVerifier, and Bouncer verification.
- **Targeting & Events:** Contact & List detail pages, consent logs & GDPR JSON export, Tags, dynamic SQL-evaluated Segments, Events API, signed Incoming Webhooks, Transactional Messages API with 24-hour idempotency, custom Tracking Domains with on-demand TLS.
- **Core Automations:** Visual builder (send, wait, branch, Tag, update & exit steps), triggers (list join, tag added/removed, field changed, event recorded, link clicked, email opened with Apple MPP warning), live Suppression & Opt-out check before every send.
- **Providers & Launch:** Native Amazon SES, Mailgun, Postmark & SendGrid with webhooks, SMTP sync `5xx` bounces / IMAP DSN+ARF+VERP polling / signed feedback webhook, separate Campaigns/Transactional default badges, Cloud Billing (Creem, 14-day trial), DPA & Subprocessors.

## Phase 2b · Building Next — Post-Launch Expansion & Integrations

- **Exit bar:** Driven by hosted and self-hoster feedback.
- Unified per-Contact activity timeline view, optional live-API importers (Mailchimp, Kit, listmonk), Markdown editor, saved blocks, brand kit, starter Template gallery, public web archive with RSS feed, link/spam checks.
- Additional native adapters (Resend, Brevo & more), custom domains for public pages, automatic UTM tagging, resend to non-openers, sender-rule readiness check, bot/scanner filtering, list-growth dashboards.
- Signed outbound webhooks + Zapier, Make, n8n & Activepieces, EmDash/WordPress/Stripe Integrations, generated TypeScript SDK, hCaptcha alternative, org-required 2FA, command palette, keyboard navigation & i18n.

## Phase 3 · Planned — Commerce, Deliverability & Growth

- **Exit bar:** Store revenue attribution & active reputation tools.
- Shopify & WooCommerce sync, abandoned-cart/post-purchase triggers, product blocks & revenue tracking, A/B tests, warm-up schedules, opt-in Provider failover, time-zone sending, draft comments, BYO-key AI writing/translation, MCP server.

## Phase 4 · Planned — Business & Scale

- **Exit bar:** Agency governance & self-host Business license.
- White-label branding, pre-send Campaign approval workflow, combined agency billing, SSO/SAML, SIEM-exportable audit log, commercial self-host Business license, external penetration test.

## Deliberate Non-Goals

- Mailquilt-operated sending infrastructure (you always bring your own Provider Connection).
- Paid subscriptions, referral networks, or ad marketplaces.
- Databases other than PostgreSQL or Workers-only runtimes.
- Deferred past Phase 4: SMS and WhatsApp on your own Provider.
