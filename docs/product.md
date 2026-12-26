# Mailquilt product

What Mailquilt is, who it's for, how it makes money, and what it deliberately won't do. Capitalized terms (Contact, List, Campaign…) are defined in [GLOSSARY.md](../GLOSSARY.md). The feature plan is in [ROADMAP.md](../ROADMAP.md).

## Positioning

> **Email marketing with the polish of Kit and Mailchimp, for one flat price, sending through your own provider. Open source: self-host it free, or let us run it.**

Three pillars:

1. **Polish.** The UI and UX match the paid tools. Most open-source email tools lose here.
2. **Freedom.** Any Provider (SES, SMTP, Cloudflare Email, Resend, Postmark…), any host that runs Docker, AGPL source code, data that can always be exported.
3. **Simple flat pricing.** No per-contact pricing, no per-email markup, and no feature gating. Customers pay their Provider's wholesale rate directly, plus a flat app fee sized to infrastructure capacity.

Mailquilt never sends an Organization's email itself; see [ADR 0002](adr/0002-customers-bring-their-own-provider.md).

## Customers

|  | Who | Why they switch |
| --- | --- | --- |
| **Primary** | Small businesses, indie SaaS and creators sending 10k–10M+ emails a month who care about cost | Per-contact pricing at Kit, Mailchimp, Beehiiv, Klaviyo and Resend gets expensive as lists grow, and per-email BYO wrappers double-tax sends. Mailquilt costs a flat fee plus Provider cost |
| **Secondary** | Agencies running email for several clients | One install or account for many Organizations, white-label, flat multi-Organization pricing |
| **Served, not targeted** | Developers sending Transactional Messages | Same API and Templates, but Resend and Postmark own this space |
| **Not for** | Very small lists (under about 5k Contacts) that fit the free tiers elsewhere | Self-hosting is their free option |

## Scope

**In:** Campaigns, Automations, Transactional Messages, Lists, Subscriptions, Tags, Segments, Events, signup forms, preference center, web archive, analytics, deliverability tooling, a public API, incoming and outbound webhooks, Integrations (including Shopify and WooCommerce), an MCP server.

**Out, on purpose:**

- **Managed sending.** We never operate sending infrastructure ([ADR 0002](adr/0002-customers-bring-their-own-provider.md)).
- **Creator monetization** (paid subscriptions, referral programs, ad networks). Not planned for P1–P4. Revisit after the paid launch if creators adopt Mailquilt.
- **Databases other than Postgres** ([ADR 0001](adr/0001-postgres-only.md)).
- **SMS and WhatsApp,** for now. Email comes first; revisit after P4, through a provider the customer brings.

## Competitive landscape

Pricing and capabilities across email platforms change often; check current vendor pricing before quoting figures publicly.

| Product | License / model | Sending | Where Mailquilt wins |
| --- | --- | --- | --- |
| Sendy | Proprietary, one-time license | Bring your own (SES and others) | Modern UI, automations, any Provider, hosted option, open source |
| Broadcast | Proprietary, one-time license | Bring your own | Hosted option, open source, multi-Organization isolation |
| listmonk | AGPL, free, no cloud | Bring your own SMTP | Automations, visual editor, Provider-aware bounce handling, hosted option |
| useSend | AGPL + cloud | SES (managed on cloud) | Any Provider, full marketing suite, flat pricing |
| Plunk | AGPL + cloud | SES (managed on cloud) | Any Provider, flat pricing at high volume, plain-text and suppression features |
| Keila | AGPL + cloud | Own or bring your own | Automations, scales past 250k on cloud, flat pricing |
| Notifuse | BSL (source-available) + cloud | Bring your own | Real AGPL open source, unlimited Contacts without active-contact caps |
| MailBluster / Mailcoach / Sendune | Proprietary cloud (BYO + per-email fees) | Bring your own | Open source, no per-email double-tax on top of SES |
| BigMailer / EmailOctopus Connect | Proprietary cloud (BYO + per-contact tiers) | Bring your own | Open source, unlimited Contacts, far lower cost at 100k+ Contacts |
| Mautic | GPL | Bring your own | Much lighter to run, modern UX |
| Ghost (newsletters) | MIT + Ghost(Pro) | Mailgun only | Any Provider |
| Mailchimp, Kit, Beehiiv, MailerLite, Klaviyo, Brevo | Proprietary, per contact or high volume tiers | Own infrastructure | Flat pricing at scale, portable data |
| Resend Broadcasts, Loops | Proprietary, per contact | Own infrastructure | Flat pricing, self-hostable |

**Where nobody is strong today, and Mailquilt aims to be:**

- Automations in an open-source tool. This is the top request on listmonk, Keila and useSend.
- A real choice of Provider, with bounce and complaint handling built per Provider, Cloudflare Email support, and optional failover.
- Checking a sender against the Gmail, Yahoo and Microsoft rules before every Campaign.
- Importers from Mailchimp, Kit, Substack, Sendy and listmonk.
- Address checks built in, with an optional verification service on the customer's own account, so list cleaning never adds a per-address cost to Mailquilt's price.
- E-commerce email (abandoned carts, post-purchase flows, revenue per Campaign) at a flat price, where Klaviyo and Omnisend charge per contact.

## Pricing (hosted)

All hosted plans run on one horizontally scalable multi-tenant Cloud (high-volume teams wanting VPC isolation can self-host on Docker and PostgreSQL).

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
- Customers pay their Provider directly; email cost never appears on a Mailquilt invoice.
- Billing goes through **Creem** as Merchant of Record (it handles VAT and taxes worldwide), with **Paddle** as the fallback.

## Self-hosting and licensing

- **Core: AGPL-3.0.** Anyone may use, modify and self-host it, including commercially. Anyone who modifies it and offers it to others over a network must share their changes under AGPL.
- **Self-hosting the full core needs no license key.**
- **`ee/` folder: commercial license (P4).** It covers white-label, SSO/SAML, the full audit log, advanced roles, the approval workflow, and priority support.
  - Business license: **$599 a year per instance** (up to 3 Organizations), **$1,499 a year for agencies** (up to 15 Organizations, +$75/yr per extra Organization), **Enterprise VPC starting at $4,999 a year** (internal deployment, `ee/`, priority support SLA, and internal AGPL waiver), or separate **Commercial OEM / SaaS redistribution licensing** (custom pricing starting at $10,000 a year for vendors embedding Mailquilt into their own commercial product). Annual, because updates and support cost money every year.
  - Keys are issued as offline signed license keys through the Merchant of Record with graceful degradation (no phone-home required, and core sending never stops if a key expires).
- **CLA:** contributors keep their copyright but grant Mailquilt the right to relicense their contributions. It's enforced by the CLA Assistant bot on every pull request, and it keeps an AGPL exemption available to sell later.
- **Trademark:** no registration for now. `TRADEMARK.md` ships at launch (forks must rename; the name and logo aren't covered by AGPL). Filing in India (classes 9 and 42, about ₹9,000) is optional once hosted earns money. Other countries only if revenue there justifies it.

## Data policy

The policy P1 ships with.

| Data | Kept |
| --- | --- |
| Contacts, Lists, Templates, Campaigns, Campaign statistics, each Contact's engagement summary | As long as the plan is paid |
| Raw delivery events per recipient (delivered, opened, clicked…) | 13 months, then deleted. Self-hosters set their own window, including "forever" |
| Everything, after a hosted plan is cancelled | 30 days, read-only with export, then permanently deleted |
| Security event log | 90 days |

- Events reference Contacts by ID, never by email address.
- Release builds send minimal, anonymous, server-side usage telemetry to PostHog US Cloud (no PII, no browser scripts, no IP addresses, no public-page tracking), turned off completely by `DISABLE_TELEMETRY=true` or `DO_NOT_TRACK=1` (see [docs/telemetry.md](telemetry.md) and [ADR 0024](adr/0024-anonymous-usage-telemetry.md)). The update check is turned off by `DISABLE_UPDATE_CHECK=true`. OpenTelemetry export happens only to an endpoint the admin configures.
- **Paid launch:** a GDPR data processing agreement (DPA) and a public subprocessor list.
- **Hosted beta onward:** Terms of Service, Privacy Policy and an Acceptable Use Policy.

## Launch sequence

1. **End of P1 (`v0.1.0`, shipped 2026-12-18):** open-source release, plus a **free hosted beta** deployed on Hetzner Cloud in parallel with P2 engineering.
2. **P2 Core (`v0.2.0` – `v0.4.0`, shipped 2026-12-20):** incremental minor releases culminating in the **paid hosted launch (`v0.4.0`)**, once Mailquilt can genuinely replace Sendy, listmonk or Kit: Contact/List management, Tags, Segments, file-export importers, address checks, and deliverability guardrails (`v0.2.0`, shipped 2026-12-19), per-link click reporting, guided Tracking Domains, Events, Incoming Webhooks, Transactional Messages, and Core Automations (`v0.3.0`, shipped 2026-12-19), and priority sending queues, fair Campaign dispatch, Creem billing via Billing Accounts, monthly send-volume metering, and GDPR legal pages (`v0.4.0`, shipped 2026-12-20).
3. **P2b:** post-launch expansion—Bun 1.5 runtime and dual JIT/AOT Docker images (`v0.5.0`, shipped 2026-12-20), native Mailgun/Postmark/SendGrid providers, three-channel SMTP bounce/complaint feedback, and MillionVerifier/Bouncer address verification (`v0.6.0`, shipped 2026-12-21), 5-provider System Mailer parity, hosted onboarding/lifecycle emails, starter Template and Automation blueprint browsers, top-level `/billing` and `/transactional` workflows, and unified dashboard UX (`v0.7.0`, shipped 2026-12-23), horizontal scaling (`api`/`worker` runtime split, optional Redis backend, PgBouncer & `compose.cloud.yaml`), async `preparing` snapshotting for large Campaigns, OTLP/Prometheus metrics, bounded retention pruning, and broad Postgres/delivery performance work (`v0.8.0`, shipped 2026-12-24), zero-config local disk image storage with S3 sync and broad security/reliability/UX hardening (`v0.8.1`, shipped 2026-12-25), followed by remaining native Provider adapters, content polish, public archive, outbound webhooks, SDK, and ecosystem plugins.
4. **P3:** Commerce (Shopify and WooCommerce), deliverability tooling and more Integrations.
5. **P4:** `ee/` features and the self-host Business license.

## Hosted infrastructure

- **Mailquilt Cloud runs on Hetzner Cloud** using Docker (Bun 1.5), PostgreSQL, Cloudflare R2 for object storage, and Caddy with `on_demand_tls` gated by Mailquilt's internal `/api/internal/tls-allow` endpoint for verified Organization Tracking Domains ([ADR 0022](adr/0022-mailquilt-runs-on-docker-and-postgres-only.md), [ADR 0029](adr/0029-mailquilt-runs-on-bun-1-5-aot.md)).
- **Automation and billing vocabulary** (`Automation`, `Trigger`, `Step`, `Automation Run`, `Event`, `Incoming Webhook`, `Tracking Domain`, `Billing Account`, `Plan`) is settled in [GLOSSARY.md](../GLOSSARY.md) and [ADRs 0025–0028](adr/).
