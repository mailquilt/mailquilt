# Mailquilt Public Roadmap

> Four phases, each ending with a clear exit bar. Security ships in the same phase as the feature it protects.

- Canonical roadmap page: https://mailquilt.com/roadmap
- Product pages: [Campaigns](https://mailquilt.com/campaigns), [Automations](https://mailquilt.com/automations), [Transactional API](https://mailquilt.com/transactional), [Deliverability](https://mailquilt.com/deliverability), [AI Agents](https://mailquilt.com/ai-agents), [Providers](https://mailquilt.com/providers), [Integrations](https://mailquilt.com/integrations), [Self-Host](https://mailquilt.com/self-host)
- Free tools: [Email Cost Calculator](https://mailquilt.com/tools/email-cost-calculator), [Gmail 102 KB Clip Checker](https://mailquilt.com/tools/gmail-clip-checker), [DNS Deliverability Checker](https://mailquilt.com/tools/dns-deliverability-check)
- Company & trust: [About](https://mailquilt.com/about), [Security](https://mailquilt.com/security), [Changelog](https://mailquilt.com/changelog)
- Pricing breakdown: https://mailquilt.com/pricing.md
- Agencies overview: https://mailquilt.com/agencies.md
- Machine-readable site index: https://mailquilt.com/llms.txt
- Migration guides: https://mailquilt.com/docs/migrating
- Platform comparisons: https://mailquilt.com/compare
- Documentation: https://mailquilt.com/docs

## Phase 1 · Shipped (`v0.1.0`): MVP, Real Campaigns on Your Own Provider

- **Exit bar:** Open-source release (`v0.1.0`).
- **Organizations & Auth:** Email/password, magic link, Google & GitHub sign-in, optional 2FA, Organizations, Members, roles & invitations, 90-day security event log.
- **Contacts & Lists:** Typed custom fields, CSV import & safe CSV export, Lists, double opt-in & editable confirmation emails, Opt-out & automatic bounce/complaint Suppressions, hosted signup pages & embeddable forms.
- **Templates & Sending:** Visual block editor, MJML & raw HTML Templates, merge tags, automatic plain text & test sends, Amazon SES (IAM roles on hosted, access keys on self-hosted) & SMTP, live DKIM & DMARC send gate, scheduling, pause/resume/cancel.
- **Reporting & API:** Campaign reports with delivery, click, unsubscribe, and bounce/complaint counts plus explicit Apple Mail Privacy Protection open notice, RFC 8058 one-click List-Unsubscribe headers, Public REST API & scoped `mq_` keys, Docker + PostgreSQL self-host image.

## Phase 2 & Waves 1–2 + Studio, Agency, Privacy & Retention · Shipped (`v0.2.0` – `v0.14.0`): Replace Sendy, listmonk, Mailchimp & Kit

- **Exit bar:** Core feature parity, native multi-provider support, horizontal scaling, Wave 1 anti-switch-back dealbreakers, Wave 2 EU provider/AI/developer/transactional parity, Studio & SaaS UX, the Agency Multi-Org Suite, Wave 3 Global Privacy & Statutory Compliance, and Retention, Custom Public Domains & Dashboard i18n (shipped through `v0.14.0`).
- **Retention, Custom Public Domains & Dashboard i18n (`v0.14.0`):** Preference Center Snooze (configurable presets + 30-day pause on `/unsubscribe`), opt-in Public Topics on Lists and email frequency controls (`all`/`weekly`/`monthly`), unified UTM-safe Automation Link Triggers (in-editor picker & starter blueprint), Automated Sunset Policies backed by verified-human engagement tracking with dry-run previews and a daily per-Org worker, dedicated custom Public Pages Domains with Caddy `on_demand_tls` allowlisting and strict host-header tenant isolation, and 6-locale Dashboard UI internationalization (`en`, `de`, `fr`, `es`, `it`, `pt`).
- **Global Privacy & Statutory Compliance (`v0.13.0`):** Per-Contact default-off tracking (Quebec Law 25 § 8.1 & French CNIL), CASL implied-consent expiry timers (24m purchase / 6m inquiry) with automatic exclusion & cookieless `/reconfirm`, India DPDPA Rules 2025 readiness (365-day default security/consent log retention, notice/grievance disclosures, HMAC/API-key Consent Manager withdrawal webhook), GDPR-erased keyed HMAC-SHA256 Suppression retention ([ADR 0049](https://github.com/mailquilt/mailquilt/blob/main/docs/adr/0049-keyed-hash-suppressions.md)) with automatic `ENCRYPTION_KEYS` boot re-sealing, durable downstream provider Suppression sync (Amazon SES, Mailgun, Postmark, SendGrid), Organization-required 2FA policy enforcement, and hCaptcha spam protection alongside self-hosted ALTCHA & Turnstile.
- **Agency Multi-Org Suite (`v0.12.0`):** AWS SES Tenant Isolation (SESv2 `TenantName`, per-tenant suppressions), unified Multi-Org Health Dashboard & per-Org send quotas, zero-seat client proofing/approval (with canvas comments, invalidated on edit) & shareable signed live campaign report links, cross-org cloning with locked brand regions, first-class Multilingual Template & Campaign Variants (50 locales, RTL `<bdi>` isolation), and self-serve Org ownership transfer.
- **Studio, A/B Testing & Stripe Sync (`v0.11.0`):** Writing-first Campaign Studio with native visual document editing (`<mailquilt-editor>` `simple` writing sheet + `studio` / Markdown / HTML), automatic draft autosave, and calm Settings drawer / Review & Send flow; full `@mailquilt/editor` capability wiring (living Brand Kit theme & Check Mode guardrails, synced visual rows, personas/compatibility/test-sends, and optional bring-your-own-key AI writing with inline diffs); 60-second create-and-preview-first onboarding, Command Palette (`Cmd/Ctrl+K`), calm daily navigation, and Contact quick-inspect drawers; native 1-click Stripe/SaaS billing sync with lifecycle Automation blueprints; and Campaign A/B testing with Verified-Human-Click auto-winner.
- **Migration & Deliverability:** Importers (Mailchimp, Klaviyo, Beehiiv, Brevo, Kit, Substack, Sendy, listmonk, live-API pull, HTML/MJML template migration), built-in syntax/MX/disposable/role checks, bring-your-own ZeroBounce/MillionVerifier/Bouncer verification, progressive multi-day warm-up send ramps, Domain Connect 1-click DNS setup, Sample-first & `2.0%` / `0.08%` auto-pause, per-mailbox-provider breakdown (Gmail/Outlook/Yahoo/Apple), `List-Id` headers, SPF + DKIM bulk warnings, queue-backed fast-ack webhooks, SES `EnforcementStatus` polling & bounce-loop preflight.
- **Content, Global i18n & Consent:** Visual, Markdown, MJML, and raw HTML Templates with Draft/Published versioning and rollback, safe bounded Liquid loops and conditionals, Saved Reusable Blocks, Brand Kit, Preflight Checker, Auto UTM tagging, automatic image compression/resizing, lifted content caps (256 KiB HTML / 512 KiB source / 900 KiB combined) + 102 KiB Gmail clip meter + `preheader` + Apple Intelligence lint, 50 recipient locales (including 4 RTL locales) & customizable legal footer (`§ 5 DDG`), Signup Form v2 with custom fields, self-hosted ALTCHA & immutable `consent_artifacts`, per-event NHI bot-click classifier with Verified Human CTR, Growth Analytics, and sandboxed Public Web Archive with RSS 2.0.
- **Targeting, Events, API & Automations v2:** Contact & List detail pages, unified Contact Activity Timeline, GDPR JSON export, streamed CSV exports, Tags, dynamic SQL-evaluated Segments v2, Events API with Segment-compatible `/identify` and `/track` aliases, signed Incoming and Outbound Webhooks with delivery/failed-job retry UI, Transactional Messages API (attachments/CID, CC/BCC, custom headers, batch, scheduling/rescheduling, replay, sandbox, 0-day body redaction, analytics) plus opt-in drop-in SMTP relay, remote OAuth 2.1 CIMD MCP server (`/mcp`) with human approval gates, standalone `mailquilt` CLI, MIT-licensed `@mailquilt/sdk` and Agent Skills, custom Tracking Domains with on-demand TLS, and Automations v2 (`event.*` merge tags, execution-scoped `wait_for_event`, Exit-on-Event Goals, `add_to_list`/`remove_from_list`, `ab_split`, Markdown send steps, starter blueprints, dry-run simulator).
- **Providers, Runtime & Cloud Billing:** Native Amazon SES, EU-sovereign dual-stream Lettermint, Mailgun, Postmark & SendGrid with webhooks, SMTP sync `5xx` bounces / IMAP DSN+ARF+VERP polling / signed feedback webhook, 6-provider System Mailer parity, separate Campaigns/Transactional defaults, Bun 1.5 JIT & opt-in `-aot` images, official 1-click Coolify/Dokploy/Openship/Cloudron/Railway/PikaPods templates, zero-config local disk image storage (`sync-local-to-s3`), horizontal `api`/`worker` split with optional Redis/PgBouncer and OTLP/Prometheus metrics, async large-Campaign snapshotting (>20k), Cloud Billing (Starter/Pro/Agency/Scale + `+1M` burst packs, Creem, 14-day trial with 7-day extension), DPA & Subprocessors.

## Phase 2b · Building Next (`v1.0.0`): EU Cloud GA Launch Gate

- **Exit bar:** Mailquilt Cloud general availability (`v1.0.0`). Waves 1–3, Studio UX, Agency Multi-Org, Global Privacy, and Retention & i18n shipped through `v0.14.0`; the final pre-GA milestone is `v1.0.0` (Cloud GA).
- **Cloud Launch Gate (`v1.0.0`):** Public template gallery (`/templates`, `/eu`, `/agent-onboarding.md`), hosted Cloud trial anti-abuse guardrails, 1–2 week `v1.0.0-rc.1` soak, and full EU Cloud sovereignty (EU object storage + self-hosted ALTCHA).

## Phase 3 · Planned (`v1.1.0` – `v1.3.0`): Forms, Commerce, Deliverability v2 & Inbound

- **Exit bar:** Visual form/popup capture (`v1.1.0`), store revenue attribution (`v1.2.0`), Deliverability v2 & reply-aware Automations (`v1.3.0`).
- **Visual Forms & Native Connectors (`v1.1.0`):** Visual Form, Popup, Slide-In & Landing Page designer on top of Signup Form v2, in-email polls, and native CMS/Auth/Payment/CRM/Analytics connectors.
- **Commerce (`v1.2.0`, WooCommerce first, then Shopify):** HPOS-native WooCommerce plugin (then Shopify), browse/cart/checkout/order triggers, unique single-use dynamic coupon pools, live product catalog blocks, honest click-only + native holdout revenue attribution, and bring-your-own SMS Automation webhooks (Twilio/Vonage/Sinch).
- **Deliverability v2, Inbound & B2B (`v1.3.0`):** Google Postmaster Tools v2 API, Microsoft SNDS/JMRP attribution headers, BIMI + free Apple Business Connect guide, opt-in Provider failover, recipient time-zone sending, frequency caps, bring-your-own Inbound Email & `exit_on_reply` Automations, and B2B Account / Company Objects.

## Phase 4 · Planned (`v1.4.0`): Business & Scale

- **Exit bar:** Commercial `ee/` licenses (Business, Agency, Enterprise VPC) and separate OEM AGPL licensing on sale with offline license keys.
- End-to-end white-labeling, SSO (SAML 2.0 / OIDC) & SCIM, immutable SIEM-exportable audit log, granular RBAC, multi-step approval workflows, agency rebilling exports, offline signed `ee/` license keys with graceful degradation, external penetration test, and ISO 27001 / SOC 2 Type II sequenced behind Cloud ARR.

## Deliberate Non-Goals

- Mandatory sending lock-in (bringing your own Provider Connection at $0 markup stays permanent; an optional built-in Mailquilt sender is planned for zero-setup sending).
- Paid subscriptions, referral networks, or ad marketplaces.
- Databases other than PostgreSQL or Workers-only runtimes.
- Deferred past `v1.4.0`: native first-party SMS and WhatsApp carrier operations beyond `v1.2.0`'s bring-your-own SMS webhook step.
