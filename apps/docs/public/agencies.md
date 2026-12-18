# Mailquilt for Agencies

> Isolated customer Organizations under simple flat Cloud pricing ($99/month for 5 Organizations + $15/month per additional Organization; $0 during invite-only hosted beta).

- Canonical agencies page: https://mailquilt.com/agencies
- Pricing breakdown: https://mailquilt.com/pricing.md
- Public roadmap: https://mailquilt.com/roadmap.md
- Documentation: https://mailquilt.com/docs

## Multi-Organization Isolation

- **One login, isolated Organizations:** Run customer Organizations from a single account without juggling separate per-Contact subscriptions.
- **Database-level isolation:** Contacts, Lists, Suppressions, Templates, Campaigns, Sending Domains, and Provider Connections stay strictly scoped to a single Organization.
- **Per-Organization sending Providers:** Connect each customer Organization to its own Amazon SES account (IAM role on hosted, access key on self-hosted), Cloudflare Email (beta), or SMTP relay so sending reputation and wholesale bills remain separate.
- **Role-based Member invitations:** Invite team Members or stakeholders as Owner, Admin, or Member with zero per-Member fees.

## Illustrative Agency Economics

- 5 Organizations averaging 25,000 Contacts each (125,000 total Contacts, 500k emails/month at 4 Campaigns/month) via Amazon SES: $99/month Mailquilt Agency base fee + $50/month combined SES wholesale = **$149/month**, compared to ~$1,050/month across 5 separate per-Contact plans.
- 10 Organizations averaging 25,000 Contacts each (250,000 total Contacts, 1M emails/month at 4 Campaigns/month) via Amazon SES: $174/month Mailquilt Agency fee ($99 base + 5 extra Orgs × $15) + $100/month combined SES wholesale = **$274/month**, compared to ~$2,100/month across 10 separate per-Contact plans.
- Above 10M emails/month combined on Cloud, additional capacity steps cleanly at +$150/month per extra 10M emails/month rather than quietly throttling or charging surprise per-email overages.

## Phase 1 (Ready for Hosted Beta) vs. Planned Roadmap

- **Phase 1:** Isolated Organizations under one sign-in, Owner/Admin/Member roles with email invitations, per-Organization Contacts/Lists/Suppressions/Templates/Provider Connections/Sending Domains, CSV export, and zero per-Member fees.
- **Phase 2:** Importers (Mailchimp, Kit, Substack, Sendy, listmonk), Tags, Segments, Events API, and core Automations.
- **Phase 3:** Draft comments for stakeholder review, Shopify & WooCommerce store sync and revenue attribution.
- **Phase 4:** White-label branding, SSO/SAML, pre-send Campaign approval workflow, combined agency billing, and SIEM audit log.
