# Mailquilt for Agencies

> Isolated customer Organizations under simple flat Cloud pricing ($149/month for 5 Organizations and a 5M shared email pool + $15/month per additional Organization; 14-day free trial, no credit card required, up to 10,000 emails and 2 Organizations).

- Canonical agencies page: https://mailquilt.com/agencies
- Pricing breakdown: https://mailquilt.com/pricing.md
- Public roadmap: https://mailquilt.com/roadmap.md
- Documentation: https://mailquilt.com/docs

## Multi-Organization Isolation

- **One login, isolated Organizations:** Run customer Organizations from a single account without juggling separate per-Contact subscriptions.
- **Database-level isolation:** Contacts, Lists, Suppressions, Templates, Campaigns, Sending Domains, and Provider Connections stay strictly scoped to a single Organization.
- **Per-Organization sending Providers:** Connect each customer Organization to its own Amazon SES, Mailgun, Postmark, SendGrid, or SMTP Provider Connection so sending reputation and wholesale bills remain separate.
- **Role-based Member invitations:** Invite team Members or stakeholders as Owner, Admin, or Member with zero per-Member fees.

## Illustrative Agency Economics

- 5 Organizations averaging 25,000 Contacts each (125,000 total Contacts, 500k emails/month at 4 Campaigns/month) via Amazon SES: $149/month Mailquilt Agency base fee + $50/month combined SES wholesale = **$199/month**, compared to ~$1,050/month across 5 separate per-Contact plans.
- 10 Organizations averaging 25,000 Contacts each (250,000 total Contacts, 1M emails/month at 4 Campaigns/month) via Amazon SES: $224/month Mailquilt Agency fee ($149 base + 5 extra Orgs × $15) + $100/month combined SES wholesale = **$324/month**, compared to ~$2,100/month across 10 separate per-Contact plans.
- Above 5M emails/month combined on Cloud, add +$25/month per +1M burst pack (self-serve up to 10M/month) or +$150/month per extra +10M block rather than quietly throttling or charging surprise per-email overages.

## Shipped in v0.9.0 vs. Planned Roadmap

- **Shipped (Phases 1 & 2 + Wave 1, v0.1.0 – v0.9.0):** Isolated Organizations under one sign-in, Owner/Admin/Member roles with email invitations, per-Organization Contacts/Lists/Suppressions/Templates/Provider Connections/Sending Domains/Tracking Domains, switcher importers (Mailchimp, Klaviyo, Beehiiv, Brevo, Kit, Substack, Sendy, listmonk), Tags, dynamic Segments (including Campaign-activity and Contact date predicates), Events API, Incoming Webhooks, Automations v2 (`event.*` merge tags, `wait_for_event`, Exit Goals, list and A/B split steps), Transactional Messages, 50 recipient locales (with RTL) and customizable legal footers, Signup Form v2 with self-hosted ALTCHA and `consent_artifacts`, per-ISP deliverability reports, Verified Human CTR, Cloud Billing, DPA & Subprocessors, CSV export, and zero per-Member fees.
- **Phase 2b (Next):** Unified Contact timelines, outbound webhooks, Zapier/Make/n8n/Activepieces, EmDash/WordPress/Stripe Integrations, TypeScript SDK, and public web archive.
- **Phase 3:** Draft comments for stakeholder review, Shopify & WooCommerce store sync and revenue attribution.
- **Phase 4:** White-label branding, SSO/SAML, pre-send Campaign approval workflow, agency-wide governance & consolidated reporting, and SIEM audit log.
