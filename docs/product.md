# Mailquilt product

What Mailquilt is, who it's for, how it makes money, and what it deliberately won't do. Capitalized terms (Contact, List, Campaign…) are defined in [GLOSSARY.md](../GLOSSARY.md). The feature plan is in [ROADMAP.md](../ROADMAP.md).

## Positioning

> **Campaigns, automations, and transactional email in one calm workspace — priced flat, never per contact, sending through your own provider.**

Three pillars:

1. **Modern studio, zero contact tax.** Distraction-free visual and Markdown editing, living brand kits, visual automations, transactional API, and OAuth MCP for AI agents — with flat capacity pricing, unlimited Contacts, unlimited Members, and zero feature gating on the core product. Customers pay their Provider's wholesale rate directly with no per-email markup.
2. **Built so your mail actually lands.** Pre-send DNS and DMARC checks, automatic bounce and complaint circuit-breakers, per-mailbox-provider diagnostics, bot-click protection, and strict per-Organization isolation — without hiring a deliverability engineer.
3. **Zero lock-in, full ownership.** Bring any Provider (native Amazon SES, EU-sovereign Lettermint, Mailgun, Postmark, and SendGrid plus any SMTP relay, with transactional-only guidance for Cloudflare Email, Resend, and Brevo presets), export everything anytime, and keep data in Europe, backed by inspectable AGPL-3.0 source code if you ever want to run inside your own VPC.

Today, Mailquilt sends every Organization's email through the customer's own Provider; see [ADR 0002](adr/0002-customers-bring-their-own-provider.md) (an optional Mailquilt built-in sender is planned later for zero-setup sending).

### Surface positioning (Cloud-first)

Mailquilt Cloud is the default product experience. Open source is an anti-lock-in trust layer and VPC escape hatch — never an exit ramp competing with Cloud signups.

- **Marketing site (`/`, `/pricing`, `/agencies`, product pages, and free utilities) and hosted dashboard (`MAILQUILT_HOSTED=true`):** Lead with product craft (writing studio, visual automations, transactional API, OAuth MCP), deliverability safety nets, and flat pricing — not the license or underlying email plumbing. Use plain, customer-facing language on marketing pages (reserving capitalized glossary nouns for technical docs), never put self-host or GitHub exit links in the homepage hero, above the pricing cards, or in hosted sign-in/sign-up footers, and cross-link the MIT-licensed `@mailquilt/editor` playground (`editor.mailquilt.com/playground`) and free deliverability/clipping/cost utilities back into Mailquilt Cloud. Sell what Cloud removes: managed EU hosting, automated Postgres backups and upgrades, automatic HTTPS for custom Tracking and Public Page domains (`on_demand_tls`), horizontal worker scaling, and a ready-to-sign GDPR DPA.
- **GitHub README, `/self-host`, `/docs/self-hosting/*`, PaaS catalogs (Coolify, Dokploy, Openship, Cloudron, Railway, PikaPods), and EU directories (`european-alternatives.eu`, `euvetted.com`):** Lean into AGPL-3.0, Docker + PostgreSQL simplicity, and the public `ee/` governance pledge to capture developer discovery, internal Cloud champions, and self-hosted `ee/` VPC buyers.
- **Organic search, AI discovery, and editorial discipline:** Publish owned product, trust (`/security`, `/changelog`), interactive utility (`/tools/*`, `/templates`), factual comparison, and high-information-gain first-party technical/benchmark content — never scaled generic AI filler, thin template swaps, self-ranked top-10 listicles, or fake freshness date bumps. Keep schema, `/llms.txt`, `/llms-full.txt`, `/pricing.md`, `/agent-onboarding.md`, and curated third-party directory profiles consistent across Google Search Console, Bing Webmaster Tools (IndexNow), and Brave Search.
- **Interim window before Cloud GA:** Keep the product story Cloud-first (early-access / waitlist primary CTA while pre-GA waves finish), with interactive product exploration (`Try live editor` / cost estimator) as the secondary CTA — then open self-serve 14-day cardless trials when Cloud launches.

## Customers

|  | Who | Why they switch |
| --- | --- | --- |
| **Co-primary** | Growing SMBs, indie SaaS, and high-volume senders (10k–10M+ emails/month) | Per-contact pricing at Mailchimp, Klaviyo, Kit, Beehiiv, and Resend spikes as lists grow, and per-email BYO wrappers double-tax sends. Mailquilt costs a flat fee plus wholesale Provider cost |
| **Co-primary** | Agencies running email for 5–50+ clients (especially Mailchimp and EU boutique agencies) | Isolated client Organizations under one login, SES Tenant isolation, zero-seat client proofing, and flat multi-Organization pricing well below Brevo's $499/mo multi-account floor and separate per-client subscriptions |
| **Co-primary** | EU-sovereign and regulated VPC teams (GDPR, DACH, healthcare/HIPAA, fintech) | 100% EU Cloud option (Hetzner + EU relays + self-hosted ALTCHA, zero US scripts) or self-hosted VPC `ee/` inside a customer's own BAA-covered AWS account so PHI/PII never touches Mailquilt servers |
| **Served, production-complete** | Developers sending Transactional Messages | Same API, Templates, and Suppressions — complete enough (attachments, versioning, SMTP relay) that SaaS teams don't need a second email platform, without chasing standalone transactional ads against Resend/Postmark |
| **Not for** | Very small lists (under ~5k Contacts) that fit free tiers elsewhere | Self-hosting is their free option |

## Scope

**In:** Campaigns, Automations, Transactional Messages, Lists, Subscriptions, Tags, Segments, Events, signup forms, preference center, web archive, analytics, deliverability tooling, a public API, incoming and outbound webhooks, remote MCP server and CLI, Integrations (WooCommerce first, then Shopify, Stripe, WordPress, EmDash, n8n), BYO inbound reply ingestion, and agency proofing/governance.

**Out, on purpose:**

- **Mandatory sending lock-in.** Bringing your own sending provider at $0 markup stays permanent ([ADR 0002](adr/0002-customers-bring-their-own-provider.md)); an optional Mailquilt built-in sender is planned later for teams that want zero provider setup.
- **Creator monetization** (paid subscriptions, referral programs, ad networks). Not planned for P1–P4.
- **Databases other than Postgres** ([ADR 0001](adr/0001-postgres-only.md)).
- **Native SMS/WhatsApp carrier operations** (10DLC/telecom compliance). Deferred past P4; Phase 3 supports BYO-SMS via customer-owned Twilio/Vonage/Sinch webhooks in Automations.

## Competitive landscape

Pricing and capabilities across email platforms change often; check current vendor pricing before quoting figures publicly.

| Product | License / model | Sending | Where Mailquilt wins |
| --- | --- | --- | --- |
| Sendy | Proprietary, one-time license | Bring your own (SES and others) | Modern UI, visual automations, multi-provider webhooks, Cloud option, open source |
| Broadcast | Proprietary, one-time license | Bring your own | Cloud option, AGPL open source, agency multi-Organization isolation |
| listmonk | AGPL, free, no cloud | Bring your own SMTP | Visual automations, drag-and-drop editor, Provider-aware bounce/complaint handling, Cloud option |
| useSend | AGPL + cloud | SES only (managed on cloud) | Any Provider (no SES lock-in), visual automations, full marketing suite, flat pricing |
| Plunk | AGPL + cloud | SES only (managed on cloud) | Any Provider, flat pricing at high volume, first-class Suppressions UI/API, execution-scoped automations |
| Keila | AGPL + cloud | Own or bring your own | Visual automations, scales past 250k on Cloud, flat pricing, Agency workflows |
| Notifuse | BSL-1.1 (source-available from v40) + cloud | Bring your own | True OSI AGPL-3.0 core, unlimited Contacts without active-contact caps |
| Dittofeed | MIT core (maintenance mode; Cloud shut down Oct 2026) | Bring your own | Active development, lean Postgres-only stack (no ClickHouse/Temporal ops bloat), live Cloud |
| MailBluster / Mailcoach / Sendune | Proprietary cloud (BYO + per-email fees) | Bring your own | Open source, no per-email double-tax on top of wholesale relays |
| BigMailer / EmailOctopus Connect | Proprietary cloud (BYO + per-contact tiers) | Bring your own | Open source, unlimited Contacts, far lower cost at 100k+ Contacts |
| Mautic | GPL (PHP/MySQL) | Bring your own | Much lighter Docker + Postgres runtime, clean transactional/marketing separation, modern UX |
| Ghost (newsletters) | MIT + Ghost(Pro) | Mailgun only | Any Provider, full automations and transactional API |
| Mailchimp (Bending Spoons), Kit, Beehiiv, MailerLite, Klaviyo, Brevo | Proprietary, per contact or high volume tiers | Own infrastructure | Flat pricing at scale, portable data, EU sovereignty, affordable agency multi-tenancy |
| Audienceful, Loops, Bento, Customer.io | Proprietary, per contact or active-user tiers | Own infrastructure | Flat pricing with unlimited Contacts and seats, zero feature gating, full transactional parity, EU sovereignty, self-hostable VPC option |
| Resend, Sequenzy, Buttondown, Postmark | Proprietary, volume tiers or modular add-ons | Own infrastructure | Unified visual + Markdown Campaigns, DAG Automations, and Transactional API at one flat price without split overage meters or per-feature add-ons |

**Where nobody is strong today, and Mailquilt aims to be:**

- Full visual Automations + Transactional API + Campaigns in one lean, permanently AGPL-3.0 Docker + Postgres stack.
- Zero SES lock-in: native bounce and complaint handling across AWS SES (with STS roles and SES Tenants), EU-sovereign **Lettermint** (Broadcast + Transactional streams), Postmark, Mailgun, SendGrid, SMTP (with Cloudflare Email, Resend, and Brevo presets clearly flagged for transactional streams), and optional failover.
- Anti-switch-back deliverability guardrails: live SPF + DKIM + DMARC pre-send checks, `2%` hard-bounce / `0.08%` complaint auto-pause, per-event bot-click filtering, and bounce-loop simulator preflights.
- Agency-first multi-Organization isolation: SES Tenant isolation, zero-seat client proofing/approval links, cross-org cloning, and flat per-Org pricing.
- E-commerce email (WooCommerce-first, then Shopify) with unique dynamic coupons and honest click-only + holdout revenue attribution at one flat price.

## Pricing (hosted)

All hosted plans run on one horizontally scalable multi-tenant Cloud (high-volume or regulated teams wanting VPC isolation can self-host on Docker and PostgreSQL).

| Plan | Price | Annual (2 months free) | Includes |
| --- | --- | --- | --- |
| **Starter** | **$19/mo** | **$190/yr** (~$16/mo) | **1 Organization**, unlimited Contacts & Members, up to **100,000 emails/month**, every core feature |
| **Pro** | **$49/mo** | **$490/yr** (~$41/mo) | **2 Organizations** (+$15/mo each extra), unlimited Contacts & Members, up to **1M emails/month**, optional **+1M burst packs** (+$25/mo each) |
| **Agency** | **$149/mo** | **$1,490/yr** (~$124/mo) | **5 isolated Organizations** (+$15/mo each extra), unlimited Contacts & Members, **5M emails/month shared pool** (+$25/mo per +1M burst or +$150/mo per +10M block), white-label in Phase 4 |
| **Scale** | **$249/mo** | **$2,490/yr** (~$208/mo) | **3 Organizations** (+$15/mo each extra), unlimited Contacts & Members, up to **10M emails/month**, priority send throughput, then **+$150/mo per additional 10M emails/month** (20M: $399 · 50M: $849 · 100M: $1,599) |

- Annual billing gets 2 months free (`10 × monthly`).
- 14-day cardless trial (up to 10,000 emails and 2 Organizations, plus a one-time 7-day extension before first send). No free hosted tier, because self-hosting is the free tier.
- **No lifetime deals.** Every hosted send keeps costing compute and storage.
- **No surprise overages:** Starter upgrades cleanly to Pro; Pro and Agency add predictable **+1M burst packs** (+$25/mo each, self-serve up to 10M/mo); above **10M/mo** requires a one-time high-volume account check and scales cleanly in **+10M blocks** (+$150/mo each).
- No core feature is ever gated by plan.
- With your own provider, customers pay their Provider directly and email cost never appears on a Mailquilt invoice.
- Billing goes through **Creem** as Merchant of Record (it handles VAT and taxes worldwide), with **Paddle** as the fallback.

## Self-hosting and licensing

- **Core: AGPL-3.0.** Anyone may use, modify and self-host it, including commercially. Anyone who modifies it and offers it to others over a network must share their changes under AGPL.
- **Self-hosting the full core needs no license key.**
- **Public feature-placement pledge:** Core email capabilities (unlimited Contacts, unlimited sends, visual/MJML/HTML editor, Campaigns, Segments, Automations, Transactional API, multi-Provider adapters, Suppressions, compliance consent ledgers, MCP server, and CLI) remain permanently AGPL-3.0 and will never be retroactively moved behind a paywall. Commercial licensing applies strictly to organizational governance, enterprise identity/compliance, multi-client white-labeling, and legal AGPL exemptions.
- **`ee/` folder: commercial license (P4).** Covers end-to-end white-labeling, SSO (SAML 2.0 / OIDC) and SCIM, immutable SIEM-exportable audit logs, granular RBAC, formal multi-step approval workflows, agency billing/rebilling exports, and priority support.
  - Business license: **$599 a year per instance** (up to 3 Organizations), **$1,499 a year for agencies** (up to 15 Organizations, +$75/yr per extra Organization), **Enterprise VPC starting at $4,999 a year** (internal deployment, `ee/`, priority support SLA, and internal AGPL waiver), or separate **Commercial OEM / SaaS redistribution licensing** (custom pricing starting at $10,000 a year for vendors embedding Mailquilt into their own commercial product). Annual, because updates and support cost money every year.
  - Keys are issued as offline signed license keys through the Merchant of Record with graceful degradation (no phone-home required, and core sending never stops if a key expires).
- **CLA:** contributors keep their copyright but grant Mailquilt the right to relicense their contributions. It's enforced by the CLA Assistant bot on every pull request, and it keeps an AGPL exemption available to sell later.
- **Trademark:** no registration for now. `TRADEMARK.md` ships at launch (forks must rename; the name and logo aren't covered by AGPL). Filing in India (classes 9 and 42, about ₹9,000) is optional once hosted earns money. Other countries only if revenue there justifies it.

## Data policy

| Data | Kept |
| --- | --- |
| Contacts, Lists, Templates, Campaigns, Campaign statistics, each Contact's engagement summary | As long as the plan is paid |
| Raw delivery events per recipient (delivered, opened, clicked…) | 13 months, then deleted. Self-hosters set their own window, including "forever" |
| Transactional message bodies (`html` / `text`) | Configurable `0–365 day` retention per Organization, including `0`-day immediate redact-on-delivery for OTPs and PHI ([ADR 0037](adr/0037-transactional-parity-and-zero-day-body-redaction.md)) |
| Everything, after a hosted plan is cancelled | 30 days, read-only with export, then permanently deleted |
| Security event log | Configurable via `SECURITY_LOG_RETENTION_DAYS` (`90`–`3650`, default `365` days to satisfy India DPDPA Rule 6 minimum one-year retention for both `security_events` and `confirmation_deliveries` consent processing logs) |

- Events reference Contacts by ID, never by email address.
- Release builds send minimal, anonymous, server-side usage telemetry (no PII, no browser scripts, no IP addresses, no public-page tracking), turned off completely by `DISABLE_TELEMETRY=true` or `DO_NOT_TRACK=1` (see [docs/telemetry.md](telemetry.md) and [ADR 0024](adr/0024-anonymous-usage-telemetry.md)). Prior to Cloud GA, hosted EU Cloud moves telemetry to EU infrastructure (or disables it) to keep the hosted data path 100% EU-resident. The update check is turned off by `DISABLE_UPDATE_CHECK=true`. OpenTelemetry export happens only to an endpoint the admin configures.
- **Paid launch:** a GDPR data processing agreement (DPA) and a public subprocessor list.
- **Hosted beta onward:** Terms of Service, Privacy Policy and an Acceptable Use Policy.

## Launch sequence

1. **End of P1 (`v0.1.0`, shipped 2026-12-18):** open-source release, plus early Docker + PostgreSQL deployment.
2. **P2 Core (`v0.2.0` – `v0.4.0`, shipped 2026-12-20):** incremental minor releases covering Contact/List management, Tags, Segments, file-export importers, address checks, deliverability guardrails (`v0.2.0`), per-link click reporting, guided Tracking Domains, Events, Incoming Webhooks, Transactional Messages, Core Automations (`v0.3.0`), and priority sending queues, fair Campaign dispatch, Creem Billing Accounts, monthly send-volume metering, and GDPR legal pages (`v0.4.0`).
3. **P2b (`v0.5.0` – `v1.0.0`, Cloud GA gate):**
   - `v0.5.0`–`v0.8.1`: Bun 1.5 runtime (`v0.5.0`), native Mailgun/Postmark/SendGrid adapters and three-channel SMTP bounce feedback (`v0.6.0`), 5-provider System Mailer parity, starter libraries, and unified dashboard UX (`v0.7.0`), horizontal scaling, Redis/PgBouncer, async large-Campaign snapshotting, and OTLP/Prometheus metrics (`v0.8.0`), and zero-config local disk image storage with broad hardening (`v0.8.1`).
   - **Wave 1 (`v0.9.0`, shipped 2026-12-26):** anti-switch-back deliverability guardrails, fast-ack webhooks and SES health/preflight, lifted content caps and Gmail clip meter, 50 recipient locales/RTL, Signup Form v2 with self-hosted ALTCHA and `consent_artifacts`, per-event NHI bot-click filtering, and Automations/Segments v2.
   - **Wave 2 (`v0.10.0`, shipped 2026-12-28):** EU-sovereign Lettermint provider, progressive warm-up ramps, Domain Connect 1-click DNS, remote OAuth MCP + CLI + SDK + Agent Skills, transactional parity with 0-day body redaction and SMTP relay, Markdown/Brand Kit/Saved Blocks/Template versioning/Liquid engine, Outbound Webhooks + retry UI, public web archive, growth and transactional analytics, and 1-click PaaS templates.
   - **Studio & SaaS UX (`v0.11.0`, shipped 2026-12-30):** writing-first visual Campaign studio with autosave, full `@mailquilt/editor` capability wiring, create-first onboarding and Command Palette, native 1-click Stripe sync, Verified-Human-Click Campaign A/B testing, and official Openship self-hosting.
   - **Agency Multi-Org (`v0.12.0`, shipped 2027-01-01):** AWS SES Tenant Isolation, unified Multi-Org Health Dashboard & per-Org quotas, zero-seat canvas client proofing & signed live campaign reports, cross-org cloning with locked brand regions, multilingual Template & Campaign variants, and self-serve Org ownership transfer.
   - **Global Privacy & Compliance (`v0.13.0`, shipped 2027-01-02):** Quebec Law 25/CNIL default-off tracking, CASL implied-consent expiry and cookieless `/reconfirm`, India DPDPA Rules 2025 readiness with 365-day default logs and Consent Manager withdrawal webhook, GDPR keyed-hash Suppressions and downstream provider suppression sync, Org-required 2FA, and hCaptcha.
   - **Retention, Custom Public Domains & Dashboard i18n (`v0.14.0`, shipped 2027-01-02):** Preference Center Snooze, Public Topics and frequency controls, unified UTM-safe Automation Link Triggers, Automated Sunset Policies on verified-human engagement, custom Public Pages Domains with strict tenant isolation, and 6-locale dashboard UI i18n.
   - **Cloud GA Launch Gate (`v1.0.0`, next):** trial anti-abuse, template gallery, and 100% EU Cloud cutover.
4. **P3 (`v1.1.0` – `v1.3.0`):** Visual forms/popups & native connectors (`v1.1.0`), WooCommerce-first Commerce then Shopify (`v1.2.0`), and Deliverability v2, bring-your-own Inbound Reply Intelligence & B2B Account Objects (`v1.3.0`).
5. **P4 (`v1.4.0`):** `ee/` commercial governance, offline license keys, Enterprise VPC, and OEM licensing.

## Hosted infrastructure

- **Mailquilt Cloud runs on Hetzner Cloud (EU)** using Docker (Bun 1.5), PostgreSQL, and Caddy with `on_demand_tls` gated by Mailquilt's internal `/api/internal/tls-allow` endpoint for verified Organization Tracking Domains ([ADR 0022](adr/0022-mailquilt-runs-on-docker-and-postgres-only.md), [ADR 0029](adr/0029-mailquilt-runs-on-bun-1-5-aot.md)).
- **EU sovereignty target before Cloud GA:** Replace Cloudflare R2 with **Hetzner Object Storage** (EU S3) and default public signup forms to **self-hosted ALTCHA** (zero US third-party scripts) so Mailquilt Cloud qualifies for strict EU-hosted vetting (`european-alternatives.eu`, `euvetted.com`).
- **Automation and billing vocabulary** (`Automation`, `Trigger`, `Step`, `Automation Run`, `Event`, `Incoming Webhook`, `Tracking Domain`, `Billing Account`, `Plan`) is settled in [GLOSSARY.md](../GLOSSARY.md) and [ADRs 0025–0028](adr/).
