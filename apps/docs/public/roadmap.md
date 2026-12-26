# Mailquilt Public Roadmap

> Four phases, each ending with a clear exit bar. Security ships in the same phase as the feature it protects.

- Canonical roadmap page: https://mailquilt.com/roadmap
- Pricing breakdown: https://mailquilt.com/pricing.md
- Agencies overview: https://mailquilt.com/agencies.md
- Documentation: https://mailquilt.com/docs

## Phase 1 · Shipped (`v0.1.0`) — MVP: Real Campaigns on Your Own Provider

- **Exit bar:** Open-source release (`v0.1.0`).
- **Organizations & Auth:** Email/password, magic link, Google & GitHub sign-in, optional 2FA, Organizations, Members, roles & invitations, 90-day security event log.
- **Contacts & Lists:** Typed custom fields, CSV import & safe CSV export, Lists, double opt-in & editable confirmation emails, Opt-out & automatic bounce/complaint Suppressions, hosted signup pages & embeddable forms.
- **Templates & Sending:** Visual block editor, MJML & raw HTML Templates, merge tags, automatic plain text & test sends, Amazon SES (IAM roles on hosted, access keys on self-hosted) & SMTP, live DKIM & DMARC send gate, scheduling, pause/resume/cancel.
- **Reporting & API:** Campaign reports with delivery, click, unsubscribe, and bounce/complaint counts plus explicit Apple Mail Privacy Protection open notice, RFC 8058 one-click List-Unsubscribe headers, Public REST API & scoped `mq_` keys, Docker + PostgreSQL self-host image.

## Phase 2 · Shipped (`v0.2.0` – `v0.8.1`) — Replace Sendy, listmonk, Mailchimp & Kit

- **Exit bar:** Core feature parity and native multi-provider support (shipped through `v0.8.1`).
- **Migration & Hygiene:** Importers (Mailchimp, Kit, Substack, Sendy, listmonk), built-in syntax/MX/disposable/role checks, sample-first sends & auto-pause on bounce/complaint spikes, optional BYO ZeroBounce, MillionVerifier, and Bouncer verification.
- **Targeting & Events:** Contact & List detail pages, consent logs & GDPR JSON export, Tags, dynamic SQL-evaluated Segments, Events API, signed Incoming Webhooks, Transactional Messages API with 24-hour idempotency, custom Tracking Domains with on-demand TLS.
- **Core Automations:** Visual builder (send, wait, branch, Tag, update & exit steps), triggers (list join, tag added/removed, field changed, event recorded, link click & email open with Apple MPP warning), live Suppression & Opt-out check before every send.
- **Providers & Foundations:** Native Amazon SES, Mailgun, Postmark & SendGrid with webhooks, SMTP sync `5xx` bounces / IMAP DSN+ARF+VERP polling / signed feedback webhook, separate Campaigns/Transactional defaults, Cloud Billing foundations (Creem, 14-day trial), DPA & Subprocessors.

## Phase 2b · Building Next (`v0.9.0` – `v1.0.0`) — Anti-Switch-Back, Integrations & Agency Readiness

- **Exit bar:** Mailquilt Cloud general availability (`v1.0.0`).
- **Wave 1 — Anti-switch-back (`v0.9.0`):** `2%` hard-bounce / `0.08%` complaint auto-pause, per-mailbox-provider deliverability breakdown (Gmail/Outlook/Yahoo/Apple), `List-Id` headers, SPF + DKIM bulk gate, queue-backed fast-ack webhook ingestion, SES `EnforcementStatus` polling & bounce-loop preflight, lifted content limits + 102 KiB Gmail clip meter + preheader + Apple Intelligence lint, recipient-facing i18n/RTL & German `§ 5 DDG` Impressum, Signup Form v2 with self-hosted ALTCHA & immutable `consent_artifacts`, per-event NHI bot-click classifier, Automation `event.*` merge tags + execution-scoped Wait-for-Event + Exit Goals + Campaign/date Segment predicates.
- **Wave 2 — EU Providers, AI/Dev Wedge & Transactional Parity (`v0.10.0`):** Native EU-sovereign & zero-sandbox adapters (Lettermint, Scaleway TEM, Sweego, Resend, Brevo), progressive multi-day domain/IP warm-up send ramps, signed Outbound Webhooks + Contact timeline + webhook/failed-job inspection & retry UI, composite remote OAuth MCP server (`/mcp`), `mailquilt` CLI & `@mailquilt/sdk`, Transactional attachments/CC/BCC/headers/scheduling, zero-day body redaction (OTPs/HIPAA PHI) & drop-in SMTP relay, Template Draft/Published versioning + safe Liquid conditionals/loops + auto image compression + public web archive with RSS, 1-click Coolify/Dokploy/Cloudron/PikaPods templates, Klaviyo/Beehiiv/Brevo & HTML template importers, and Mailchimp/Dittofeed/Pinpoint migration guides.
- **Wave 3 — Agency Readiness, Global Privacy & Cloud Launch Gate (`v1.0.0`):** AWS SES Tenant Isolation, unified Multi-Org Health Dashboard, zero-seat client proofing/approval & live report links, cross-org cloning, multilingual Template/Campaign variants & 1-click Org transfer, Quebec/CNIL default-off tracking, CASL expiry, India DPDPA Rule 3/4/6 readiness (`≥ 1 year` log retention), Preference Center Snooze, automated sunset cleanup, hosted Cloud trial anti-abuse guardrails, and EU Cloud sovereignty (Hetzner Object Storage + self-hosted ALTCHA).

## Phase 3 · Planned — Commerce, Deliverability & Inbound

- **Exit bar:** Store revenue attribution, Deliverability v2, and reply-aware Automations.
- **Commerce (WooCommerce first, then Shopify):** HPOS-native WooCommerce plugin (then Shopify), browse/cart/checkout/order triggers, unique single-use dynamic coupon pools, live product catalog blocks, honest click-only + native holdout revenue attribution, and BYO-SMS Automation webhooks (Twilio/Vonage/Sinch).
- **Deliverability v2, Inbound & B2B:** Google Postmaster Tools v2 API, Microsoft SNDS/JMRP attribution headers, BIMI + free Apple Business Connect guide, A/B tests (verified-human-click winner), opt-in Provider failover, recipient time-zone sending, frequency caps, BYO Inbound Email & `exit_on_reply` Automations, and B2B Account / Company Objects.

## Phase 4 · Planned — Business & Scale

- **Exit bar:** Commercial `ee/` licenses (Business, Agency, Enterprise VPC) and separate OEM AGPL licensing on sale with offline license keys.
- End-to-end white-labeling, SSO (SAML 2.0 / OIDC) & SCIM, immutable SIEM-exportable audit log, granular RBAC, multi-step approval workflows, agency rebilling exports, offline signed `ee/` license keys with graceful degradation, external penetration test, and ISO 27001 / SOC 2 Type II sequenced behind Cloud ARR.

## Deliberate Non-Goals

- Mailquilt-operated sending infrastructure (you always bring your own Provider Connection).
- Paid subscriptions, referral networks, or ad marketplaces.
- Databases other than PostgreSQL or Workers-only runtimes.
- Deferred past Phase 4: native first-party SMS and WhatsApp carrier operations beyond Phase 3's BYO-SMS webhook step.
