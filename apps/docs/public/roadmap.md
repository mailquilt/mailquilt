# Mailquilt Public Roadmap

> Four phases, each ending with a clear exit bar. Security ships in the same phase as the feature it protects.

- Canonical roadmap page: https://mailquilt.com/roadmap
- Pricing breakdown: https://mailquilt.com/pricing.md
- Agencies overview: https://mailquilt.com/agencies.md
- Machine-readable site index: https://mailquilt.com/llms.txt
- Migration guides: https://mailquilt.com/docs/migrating
- Platform comparisons: https://mailquilt.com/docs/compare
- Documentation: https://mailquilt.com/docs

## Phase 1 · Shipped (`v0.1.0`) — MVP: Real Campaigns on Your Own Provider

- **Exit bar:** Open-source release (`v0.1.0`).
- **Organizations & Auth:** Email/password, magic link, Google & GitHub sign-in, optional 2FA, Organizations, Members, roles & invitations, 90-day security event log.
- **Contacts & Lists:** Typed custom fields, CSV import & safe CSV export, Lists, double opt-in & editable confirmation emails, Opt-out & automatic bounce/complaint Suppressions, hosted signup pages & embeddable forms.
- **Templates & Sending:** Visual block editor, MJML & raw HTML Templates, merge tags, automatic plain text & test sends, Amazon SES (IAM roles on hosted, access keys on self-hosted) & SMTP, live DKIM & DMARC send gate, scheduling, pause/resume/cancel.
- **Reporting & API:** Campaign reports with delivery, click, unsubscribe, and bounce/complaint counts plus explicit Apple Mail Privacy Protection open notice, RFC 8058 one-click List-Unsubscribe headers, Public REST API & scoped `mq_` keys, Docker + PostgreSQL self-host image.

## Phase 2 & Wave 1 · Shipped (`v0.2.0` – `v0.9.0`) — Replace Sendy, listmonk, Mailchimp & Kit

- **Exit bar:** Core feature parity, native multi-provider support, horizontal scaling, and Wave 1 anti-switch-back dealbreakers (shipped through `v0.9.0`).
- **Migration & Deliverability:** Importers (Mailchimp, Kit, Substack, Sendy, listmonk), built-in syntax/MX/disposable/role checks, BYO ZeroBounce/MillionVerifier/Bouncer verification, Sample-first & `2.0%` / `0.08%` auto-pause, per-mailbox-provider breakdown (Gmail/Outlook/Yahoo/Apple), `List-Id` headers, SPF + DKIM bulk warnings, queue-backed fast-ack webhooks, SES `EnforcementStatus` polling & bounce-loop preflight.
- **Content, Global i18n & Consent:** Lifted content caps (256 KiB HTML / 512 KiB source / 900 KiB combined) + 102 KiB Gmail clip meter + `preheader` + Apple Intelligence lint, 50 recipient locales (including 4 RTL locales) & customizable legal footer (`§ 5 DDG`), Signup Form v2 with custom fields, self-hosted ALTCHA & immutable `consent_artifacts`, and per-event NHI bot-click classifier with Verified Human CTR.
- **Targeting, Events & Automations v2:** Contact & List detail pages, GDPR JSON export, Tags, dynamic SQL-evaluated Segments (including Campaign-activity and Contact date predicates), Events API, signed Incoming Webhooks, Transactional Messages API, custom Tracking Domains with on-demand TLS, and Automations v2 (`event.*` merge tags, execution-scoped `wait_for_event`, Exit-on-Event Goals, `add_to_list`/`remove_from_list`, `ab_split`, starter blueprints, dry-run simulator).
- **Providers, Runtime & Cloud Billing:** Native Amazon SES, Mailgun, Postmark & SendGrid with webhooks, SMTP sync `5xx` bounces / IMAP DSN+ARF+VERP polling / signed feedback webhook, 5-provider System Mailer parity, separate Campaigns/Transactional defaults, Bun 1.5 JIT & opt-in `-aot` images, zero-config local disk image storage (`sync-local-to-s3`), horizontal `api`/`worker` split with optional Redis/PgBouncer and OTLP/Prometheus metrics, async large-Campaign snapshotting (>20k), Cloud Billing (Starter/Pro/Agency/Scale + `+1M` burst packs, Creem, 14-day trial with 7-day extension), DPA & Subprocessors.

## Phase 2b · Building Next (`v0.10.0` – `v1.0.0`) — Studio UX, Integrations, Transactional Parity & Agency Readiness

- **Exit bar:** Mailquilt Cloud general availability (`v1.0.0`) — Wave 1 shipped in `v0.9.0`; Wave 2 (`v0.10.0`), Studio & SaaS UX (`v0.11.0`), and Wave 3 (`v0.12.0` – `v1.0.0`) lead into Cloud GA.
- **Wave 2 — EU Provider, AI/Dev Wedge & Transactional Parity (`v0.10.0`):** Native EU-sovereign dual-stream **Lettermint** adapter (plus transactional-only guidance for Cloudflare Email, Resend, and Brevo SMTP presets), progressive multi-day domain/IP warm-up send ramps, signed Outbound Webhooks + Contact timeline + webhook/failed-job inspection & retry UI, Segment-compatible `/identify` + `/track` aliases, optional live-API importers, Zapier/Make/n8n/Activepieces & EmDash/WordPress/Stripe connectors, composite remote OAuth MCP server (`/mcp`), `mailquilt` CLI & `@mailquilt/sdk`, Transactional attachments/CC/BCC/headers/scheduling, zero-day body redaction (OTPs/HIPAA PHI) & drop-in SMTP relay, Template Draft/Published versioning + safe Liquid conditionals/loops + Markdown editor + Saved Blocks + Brand Kit + Preflight Checker + Auto UTM + auto image compression + public web archive with RSS, 1-click Coolify/Dokploy/Cloudron/Railway/PikaPods templates, Klaviyo/Beehiiv/Brevo & HTML template importers, and Mailchimp/Dittofeed/Pinpoint migration guides, `llms.txt`, `/pricing.md`, and "Mailquilt vs X" comparisons.
- **Studio & SaaS UX (`v0.11.0`):** Writing-first Campaign Studio with native visual document editing (`<mailquilt-editor>` `simple` writing sheet + `studio` / Markdown / HTML), automatic draft autosave, and calm Settings drawer / Review & Send flow; full `@mailquilt/editor` capability wiring (living Brand Kit theme & Check Mode guardrails, synced visual rows, personas/compatibility/test-sends, and optional BYO-key AI writing with inline diffs); 60-second create-and-preview-first onboarding, Command Palette (`Cmd/Ctrl+K`), calm daily navigation, and Contact quick-inspect drawers; native 1-click Stripe/SaaS billing sync with lifecycle Automation blueprints; and Campaign A/B testing with Verified-Human-Click auto-winner.
- **Wave 3 — Agency (`v0.12.0`), Privacy (`v0.13.0`), Retention & i18n (`v0.14.0`) & Cloud Launch Gate (`v1.0.0`):** AWS SES Tenant Isolation, unified Multi-Org Health Dashboard, zero-seat client proofing/approval (with canvas comments) & live report links, cross-org cloning with locked brand regions, multilingual Template/Campaign variants & 1-click Org transfer (`v0.12.0`); Quebec/CNIL default-off tracking, CASL expiry, India DPDPA Rule 3/4/6 readiness (`≥ 1 year` log retention), keyed-hash suppressions & Org 2FA/hCaptcha (`v0.13.0`); Preference Center Snooze, Link Triggers, Lead Magnets, automated sunset cleanup, custom public domains & dashboard i18n (`v0.14.0`); Cloud-first site & hosted-auth refresh, dedicated product/trust/changelog/template-gallery pages, expanded comparison pages, free interactive DNS/clipping/cost utilities, IndexNow indexing, hosted Cloud trial anti-abuse guardrails, and EU Cloud sovereignty (Hetzner Object Storage + self-hosted ALTCHA) (`v1.0.0`).

## Phase 3 · Planned (`v1.1.0` – `v1.3.0`) — Forms, Commerce, Deliverability v2 & Inbound

- **Exit bar:** Visual form/popup capture (`v1.1.0`), store revenue attribution (`v1.2.0`), Deliverability v2 & reply-aware Automations (`v1.3.0`).
- **Visual Forms & Native Connectors (`v1.1.0`):** Visual Form, Popup, Slide-In & Landing Page designer on top of Signup Form v2, in-email polls, and native CMS/Auth/Payment/CRM/Analytics connectors.
- **Commerce (`v1.2.0` — WooCommerce first, then Shopify):** HPOS-native WooCommerce plugin (then Shopify), browse/cart/checkout/order triggers, unique single-use dynamic coupon pools, live product catalog blocks, honest click-only + native holdout revenue attribution, and BYO-SMS Automation webhooks (Twilio/Vonage/Sinch).
- **Deliverability v2, Inbound & B2B (`v1.3.0`):** Google Postmaster Tools v2 API, Microsoft SNDS/JMRP attribution headers, BIMI + free Apple Business Connect guide, opt-in Provider failover, recipient time-zone sending, frequency caps, BYO Inbound Email & `exit_on_reply` Automations, and B2B Account / Company Objects.

## Phase 4 · Planned (`v1.4.0`) — Business & Scale

- **Exit bar:** Commercial `ee/` licenses (Business, Agency, Enterprise VPC) and separate OEM AGPL licensing on sale with offline license keys.
- End-to-end white-labeling, SSO (SAML 2.0 / OIDC) & SCIM, immutable SIEM-exportable audit log, granular RBAC, multi-step approval workflows, agency rebilling exports, offline signed `ee/` license keys with graceful degradation, external penetration test, and ISO 27001 / SOC 2 Type II sequenced behind Cloud ARR.

## Deliberate Non-Goals

- Mailquilt-operated sending infrastructure (you always bring your own Provider Connection).
- Paid subscriptions, referral networks, or ad marketplaces.
- Databases other than PostgreSQL or Workers-only runtimes.
- Deferred past Phase 4: native first-party SMS and WhatsApp carrier operations beyond Phase 3's BYO-SMS webhook step.
