# Mailquilt Pricing

> Simple flat Cloud pricing on your own Provider. Unlimited Contacts, zero feature gates, and zero markup on sending volume.

- Canonical pricing page: https://mailquilt.com/pricing
- Agencies overview: https://mailquilt.com/agencies
- Public roadmap: https://mailquilt.com/roadmap
- Documentation: https://mailquilt.com/docs
- Source repository (AGPL-3.0): https://github.com/mailquilt/mailquilt

## Current Status

Mailquilt **v0.8.1** is live. Hosted Cloud plans start with a **14-day free trial** (no credit card required, up to 10,000 emails and 2 Organizations, with a one-time 7-day extension available before your first send), and existing invite-only beta accounts stay at **$0/month** while enabled. Self-hosting the AGPL-3.0 core on Docker and PostgreSQL is free with no license key and no send limits.

## Hosted Cloud Plans

| Plan | Monthly | Annual (2 months free) | Scope & Capacity | Included Features |
| --- | --- | --- | --- | --- |
| **Pro** | **$39/mo** | **$390/yr** (~$33/mo) | 1 Organization · Up to **1M emails/month** | Unlimited Contacts, Lists, Campaigns & Members; Visual, MJML & raw HTML Templates; Amazon SES, Mailgun, Postmark, SendGrid & SMTP; live DKIM & DMARC send gate, return-path warnings & Suppressions; Tags, Segments, Automations, Events API, Incoming Webhooks, Transactional Messages, hosted signup pages & REST API |
| **Scale** | **$149/mo** (+$150/mo per extra 10M) | **$1,490/yr** (~$124/mo; +$1,500/yr per extra 10M) | 1 Organization · Up to **10M emails/month** included, scaling to **100M+/month** in 10M blocks | Everything in Pro on Mailquilt Cloud with priority sending throughput and predictable 10M capacity blocks (20M: $299/mo · 50M: $749/mo · 100M: $1,499/mo) |
| **Agency** | **$99/mo** + **$15/mo** per extra Org | **$990/yr** (~$83/mo) + **$150/yr** per extra Org | **5 isolated Organizations included** (+$15/mo each additional) · Up to 1M emails/mo per Org (up to 10M/mo combined, then +$150/mo per extra 10M) | Everything in Pro per Organization; per-Organization Provider Connections, Sending Domains, Contacts, Lists & Suppressions; role-based Member invitations (Owner, Admin, Member); white-label & pre-send approval workflow planned in Phase 4 |

## Cloud vs. Self-Hosted

| Area | Mailquilt Cloud | Self-Hosted (Docker + PostgreSQL) |
| --- | --- | --- |
| **Hosting** | Managed EU hosting (Hetzner Cloud + Cloudflare R2) | Your own Linux server, VPS, or VPC |
| **Pricing & send limits** | Pro $39/mo (1M), Scale $149/mo (10M, +$150/10M), Agency $99/mo (5 Orgs + $15/extra); 14-day trial | **$0** — no Mailquilt send caps or contact limits |
| **Updates & migrations** | Applied automatically by Mailquilt | Pull the Docker image; migrations run on boot |
| **Backups** | Managed PostgreSQL backups | Managed by your infrastructure (`pg_dump` / volume snapshots) |
| **Tracking domain TLS** | Required; automated via Caddy `on_demand_tls` | Optional; configure your own reverse proxy or Caddy allow-list |
| **Billing & agency multi-org** | Creem subscriptions, metering & multi-org Agency billing | Bypassed (`MAILQUILT_HOSTED=false`); unlimited Organizations |
| **License** | Managed service | AGPL-3.0 (optional commercial Business license in Phase 4) |

- **Provider billing:** Email sending cost is paid directly to your connected Provider (Amazon SES at $0.10 per 1,000 emails, Mailgun, Postmark, SendGrid, or your SMTP relay) and never appears on a Mailquilt invoice.
- **No surprise overages:** Crossing 1M emails/month moves cleanly from Pro ($39) to Scale ($149); above 10M emails/month adds predictable 10M capacity blocks (+$150/mo each, with a quick account check on first burst past 10M/mo).
- **No lifetime deals:** Hosted PostgreSQL storage, queue workers, and ongoing deliverability engineering have recurring costs.

## Example Monthly Cost Comparison (Weekly Sending, 4 Campaigns/Month via Amazon SES)

| Organization Contacts | Monthly Emails | Mailquilt Cloud Plan + Amazon SES | Typical Per-Contact Platform | Estimated Annual Savings |
| --- | --- | --- | --- | --- |
| 10,000 | 40,000 | $43/mo (Pro $39 + $4 SES) | ~$110/mo | ~$804/yr |
| 50,000 | 200,000 | $59/mo (Pro $39 + $20 SES) | ~$320/mo | ~$3,132/yr |
| 100,000 | 400,000 | $79/mo (Pro $39 + $40 SES) | ~$550/mo | ~$5,652/yr |
| 250,000 | 1,000,000 | $139/mo (Pro $39 + $100 SES) | ~$1,150/mo | ~$12,132/yr |
| 500,000 | 2,000,000 | $349/mo (Scale $149 + $200 SES) | ~$2,100/mo | ~$21,012/yr |

## Data Retention & Portability Policy

- **13 months raw event retention:** Per-Contact delivery, open, click, and bounce events are retained for 13 months. Aggregate Campaign totals and Contact engagement summaries stay accessible while your plan is active.
- **30 days read-only export after cancelling:** Cancelling leaves your Organization read-only for 30 days with full data export before permanent deletion.
- **Self-hostable safety net:** The entire AGPL-3.0 core runs on Docker and PostgreSQL with no license key required — ideal for high-volume teams who want to run inside their own AWS VPC. Optional commercial self-host licenses (white-label, SSO/SAML, full audit log) are planned in Phase 4 ($299/yr Business, $999/yr Agency, $1,999–$4,999/yr Enterprise VPC with SLA).
