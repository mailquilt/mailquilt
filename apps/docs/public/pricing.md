# Mailquilt Pricing

> Flat-price email marketing on your own Provider. No per-Contact tiers, no feature gates, and no markup on sending volume.

- Canonical pricing page: https://mailquilt.com/pricing
- Agencies overview: https://mailquilt.com/agencies
- Public roadmap: https://mailquilt.com/roadmap
- Documentation: https://mailquilt.com/docs
- Source repository (AGPL-3.0): https://github.com/mailquilt/mailquilt

## Current Status

Mailquilt is preparing an **invite-only hosted beta at $0/month**. Paid hosted plans launch only after Phase 2 core Automations ship, with advance notice and a 14-day free trial. Planned prices below are indicative placeholders.

## Planned Hosted Plans

| Plan | Planned Monthly | Planned Annual (2 months free) | Scope | Included Features |
| --- | --- | --- | --- | --- |
| **Pro** | ~$29/mo | ~$24/mo (~$290/yr) | 1 Organization | Unlimited Contacts, Lists, Campaigns & Members; Visual, MJML & raw HTML Templates; Amazon SES (IAM role on hosted, access key on self-hosted), Cloudflare Email (beta) & SMTP; live DKIM & DMARC send gate, return-path warnings & Suppressions; hosted signup pages, embeddable forms & REST API |
| **Agency** | ~$99/mo | ~$83/mo (~$990/yr) | Unlimited isolated Organizations | Everything in Pro across unlimited Organizations; per-Organization Provider Connections, Sending Domains, Contacts, Lists & Suppressions; role-based Member invitations (Owner, Admin, Member); white-label & pre-send approval workflow planned in Phase 4 |

- **Provider billing:** Email sending cost is paid directly to your connected Provider (Amazon SES at $0.10 per 1,000 emails, Cloudflare Email (beta), or your SMTP relay) and never appears on a Mailquilt invoice.
- **Fair use:** Above ~5M emails/month on hosted, Mailquilt contacts you to coordinate infrastructure sizing rather than quietly throttling or charging surprise overages.
- **No lifetime deals:** Hosted PostgreSQL storage, queue workers, and ongoing deliverability engineering have recurring costs.

## Example Monthly Cost Comparison (Weekly Sending, 4 Campaigns/Month via Amazon SES)

| Organization Contacts | Monthly Emails | Mailquilt Pro (~$29) + Amazon SES | Typical Per-Contact Platform | Estimated Annual Savings |
| --- | --- | --- | --- | --- |
| 10,000 | 40,000 | ~$33/mo ($4/mo in $0 beta) | ~$110/mo | ~$924/yr |
| 50,000 | 200,000 | ~$49/mo ($20/mo in $0 beta) | ~$320/mo | ~$3,252/yr |
| 100,000 | 400,000 | ~$69/mo ($40/mo in $0 beta) | ~$550/mo | ~$5,772/yr |
| 250,000 | 1,000,000 | ~$129/mo ($100/mo in $0 beta) | ~$1,150/mo | ~$12,252/yr |
| 500,000 | 2,000,000 | ~$229/mo ($200/mo in $0 beta) | ~$2,100/mo | ~$22,452/yr |

## Data Retention & Portability Policy

- **13 months raw event retention:** Per-Contact delivery, open, click, and bounce events are retained for 13 months (per-Contact timelines ship in Phase 2). Aggregate Campaign totals and Contact engagement summaries stay accessible while your plan is active.
- **30 days read-only export after cancelling:** Cancelling leaves your Organization read-only for 30 days with full data export before permanent deletion.
- **Self-hostable safety net:** The entire AGPL-3.0 core runs on Docker and PostgreSQL with no license key required. An optional commercial self-host Business license (white-label, SSO/SAML, full audit log) is planned in Phase 4.
