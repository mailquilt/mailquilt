# Mailquilt Pricing

> Mailquilt puts campaigns, visual automations, and transactional email in one EU-hosted workspace for SaaS teams, newsletters, and agencies. Every plan is priced flat by send volume on your own provider (Amazon SES, Lettermint, Postmark, Mailgun, SendGrid, or SMTP), with unlimited subscribers and zero sending markup.

- Canonical pricing page: https://mailquilt.com/pricing
- Product pages: [Campaigns](https://mailquilt.com/campaigns), [Automations](https://mailquilt.com/automations), [Transactional API](https://mailquilt.com/transactional), [Deliverability](https://mailquilt.com/deliverability), [AI Agents](https://mailquilt.com/ai-agents), [Providers](https://mailquilt.com/providers), [Integrations](https://mailquilt.com/integrations), [Self-Host](https://mailquilt.com/self-host)
- Free tools: [Email Cost Calculator](https://mailquilt.com/tools/email-cost-calculator), [Gmail 102 KB Clip Checker](https://mailquilt.com/tools/gmail-clip-checker), [DNS Deliverability Checker](https://mailquilt.com/tools/dns-deliverability-check)
- Company & trust: [About](https://mailquilt.com/about), [Security](https://mailquilt.com/security), [Changelog](https://mailquilt.com/changelog)
- Agencies overview: https://mailquilt.com/agencies
- Public roadmap: https://mailquilt.com/roadmap
- Documentation: https://mailquilt.com/docs
- Platform comparisons: https://mailquilt.com/compare
- Machine-readable site index: https://mailquilt.com/llms.txt
- OpenAPI 3.1 specification: https://mailquilt.com/specs/openapi.json
- Source repository (AGPL-3.0): https://github.com/mailquilt/mailquilt

## Current Status

Mailquilt **v0.14.0** is live. Hosted Cloud plans start with a **14-day free trial** (no credit card required, up to 10,000 emails and 2 Organizations, with a one-time 7-day extension available before your first send). Self-hosting the AGPL-3.0 core on Docker and PostgreSQL is free with no license key and no send limits.

## Hosted Cloud Plans

| Plan | Monthly | Annual (2 months free) | Scope & Capacity | Included Features |
| --- | --- | --- | --- | --- |
| **Starter** | **$19/mo** | **$190/yr** (~$16/mo) | 1 Organization · Up to **100k emails/month** | Unlimited Contacts, Lists, Campaigns & Members; Visual, Markdown, MJML & raw HTML Templates; Amazon SES, Lettermint, Mailgun, Postmark, SendGrid & SMTP; live DKIM & DMARC send gate, return-path warnings & Suppressions; Tags, Segments, Automations, Events API, Incoming & Outbound Webhooks, Transactional Messages, SMTP relay, MCP server, CLI, SDK, hosted signup pages & REST API |
| **Pro** | **$49/mo** (+$15/extra Org, +$25/1M burst) | **$490/yr** (~$41/mo; +$150/yr Org, +$250/yr 1M burst) | **2 isolated Organizations included** · Up to **1M emails/month** + optional **+1M burst packs** | Everything in Starter plus 2 isolated Organizations and self-serve +1M burst packs up to 10M/month |
| **Agency** | **$149/mo** (+$15/extra Org, +$25/1M burst, +$150/10M block) | **$1,490/yr** (~$124/mo; +$150/yr Org, +$250/yr 1M burst, +$1,500/yr 10M block) | **5 isolated Organizations included** · **5M emails/month shared pool** (no forced per-Org cap; optional per-Org quotas available) | Everything in Pro across isolated Organizations; AWS SES Tenant Isolation, Unified Multi-Org Health Dashboard & per-Org quotas, zero-seat client proofing & signed live campaign reports, cross-org cloning with locked brand regions, multilingual variants, self-serve Org ownership transfer, and role-based Member invitations (Owner, Admin, Member); white-label portals & formal multi-step governance approval workflows planned for `v1.4.0` |
| **Scale** | **$249/mo** (+$15/extra Org, +$150/10M block) | **$2,490/yr** (~$208/mo; +$150/yr Org, +$1,500/yr per extra 10M) | **3 isolated Organizations included** · Up to **10M emails/month** included, scaling to **100M+/month** in 10M blocks | Everything in Pro on Mailquilt Cloud with priority sending throughput and predictable 10M capacity blocks (20M: $399/mo · 50M: $849/mo · 100M: $1,599/mo) |

## Cloud vs. Self-Hosted

| Area | Mailquilt Cloud | Self-Hosted (Docker + PostgreSQL) |
| --- | --- | --- |
| **Hosting** | Managed EU hosting | Your own Linux server, VPS, or VPC |
| **Pricing & send limits** | Starter $19/mo (100k), Pro $49/mo (1M, 2 Orgs), Agency $149/mo (5M pool, 5 Orgs), Scale $249/mo (10M, 3 Orgs); 14-day trial | **$0** (no Mailquilt send caps or contact limits) |
| **Updates & migrations** | Applied automatically by Mailquilt | Pull the Docker image; migrations run on boot |
| **Backups** | Managed PostgreSQL backups | Managed by your infrastructure (`pg_dump` / volume snapshots) |
| **Tracking domain TLS** | Required; automated via Caddy `on_demand_tls` | Optional; configure your own reverse proxy or Caddy allow-list |
| **Billing & agency multi-org** | Creem subscriptions, metering & multi-org Billing Accounts | Bypassed (`MAILQUILT_HOSTED=false`); unlimited Organizations |
| **License** | Managed service | AGPL-3.0 (optional commercial Business license planned for `v1.4.0`) |

- **Provider billing:** Bring your own Provider (Amazon SES à-la-carte at $0.10 per 1,000 emails or SES Essentials at $0.16 per 1,000, Lettermint, Mailgun, Postmark, SendGrid, or your SMTP relay) and pay your Provider directly with 0% Mailquilt markup. An optional built-in Mailquilt sender is planned after `v1.4.0` for teams that would rather skip external provider setup.
- **No surprise overages:** Starter upgrades cleanly to Pro ($49); Pro and Agency add predictable **+1M burst packs** (+$25/mo each, self-serve up to 10M/month); above 10M emails/month adds predictable **+10M capacity blocks** (+$150/mo each, with a quick one-time account check past 10M/mo). Accounts receive advance alerts at 80% and 100%. Already-sending Campaigns finish cleanly past 100%, and a **10% soft buffer** lets Transactional Messages, active Automation sends, and double opt-in confirmations finish cleanly while new and scheduled Campaigns wait at 100%.
- **No lifetime deals:** Hosted PostgreSQL storage, queue workers, and ongoing deliverability engineering have recurring costs.

## Example Monthly Cost Comparison (Weekly Sending, 4 Campaigns/Month via Amazon SES)

| Organization Contacts | Monthly Emails | Mailquilt Cloud Plan + Amazon SES | Typical Per-Contact Platform | Estimated Annual Savings |
| --- | --- | --- | --- | --- |
| 10,000 | 40,000 | $23/mo (Starter $19 + $4 SES) | ~$110/mo | ~$1,044/yr |
| 50,000 | 200,000 | $69/mo (Pro $49 + $20 SES) | ~$320/mo | ~$3,012/yr |
| 100,000 | 400,000 | $89/mo (Pro $49 + $40 SES) | ~$550/mo | ~$5,532/yr |
| 250,000 | 1,000,000 | $149/mo (Pro $49 + $100 SES) | ~$1,150/mo | ~$12,012/yr |
| 500,000 | 2,000,000 | $274/mo (Pro $49 + 1M burst $25 + $200 SES) | ~$2,100/mo | ~$21,912/yr |

## Data Retention & Portability Policy

- **13 months raw event retention:** Per-Contact delivery, open, click, and bounce events are retained for 13 months on Cloud (configurable on self-hosted installs, including `forever`). Aggregate Campaign totals and Contact engagement summaries stay accessible while your plan is active.
- **30 days read-only export after canceling:** Canceling leaves your Organization read-only for 30 days with full data export before permanent deletion.
- **Self-hostable safety net & planned `v1.4.0` `ee/` licensing:** The entire AGPL-3.0 core runs on Docker and PostgreSQL 18 with no license key required, suited to high-volume or regulated teams who want to run inside their own AWS VPC. Optional commercial self-host `ee/` licenses (white-label, SSO SAML 2.0 / OIDC & SCIM, immutable SIEM-exportable audit log, granular RBAC, approval workflows) are planned for `v1.4.0` with offline signed keys and graceful degradation (zero phone-home; core sending never stops on expiry): **$599/yr Business** (up to 3 Orgs), **$1,499/yr Agency** (up to 15 Orgs + $75/yr per extra Org), **Enterprise VPC starting at $4,999/yr** (including internal AGPL waiver), and custom **Commercial OEM / SaaS redistribution licensing starting at $10,000/yr**.
