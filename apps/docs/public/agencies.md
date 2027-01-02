# Mailquilt for Agencies

> Isolated customer Organizations under flat send-volume Cloud pricing ($149/month for 5 Organizations and a 5M shared email pool + $15/month per additional Organization; 14-day free trial, no credit card required, up to 10,000 emails and 2 Organizations).

- Canonical agencies page: https://mailquilt.com/agencies
- Product pages: [Campaigns](https://mailquilt.com/campaigns), [Automations](https://mailquilt.com/automations), [Transactional API](https://mailquilt.com/transactional), [Deliverability](https://mailquilt.com/deliverability), [AI Agents](https://mailquilt.com/ai-agents), [Providers](https://mailquilt.com/providers), [Integrations](https://mailquilt.com/integrations), [Self-Host](https://mailquilt.com/self-host)
- Free tools: [Email Cost Calculator](https://mailquilt.com/tools/email-cost-calculator), [Gmail 102 KB Clip Checker](https://mailquilt.com/tools/gmail-clip-checker), [DNS Deliverability Checker](https://mailquilt.com/tools/dns-deliverability-check)
- Company & trust: [About](https://mailquilt.com/about), [Security](https://mailquilt.com/security), [Changelog](https://mailquilt.com/changelog)
- Pricing breakdown: https://mailquilt.com/pricing.md
- Public roadmap: https://mailquilt.com/roadmap.md
- Platform comparisons: https://mailquilt.com/compare
- Machine-readable site index: https://mailquilt.com/llms.txt
- Documentation: https://mailquilt.com/docs

## Multi-Organization Isolation

- **One login, isolated Organizations:** Run customer Organizations from a single account without juggling separate per-Contact subscriptions.
- **Database-level isolation:** Contacts, Lists, Suppressions, Templates, Campaigns, Sending Domains, and Provider Connections stay strictly scoped to a single Organization.
- **Per-Organization sending Providers & AWS SES Tenant Isolation:** Connect each customer Organization to its own Amazon SES (with SESv2 `TenantName` isolation and per-tenant suppressions), Lettermint, Mailgun, Postmark, SendGrid, or SMTP Provider Connection so sending reputation and wholesale bills remain separate.
- **Unified Multi-Org Health & agency workflows (shipped in v0.12.0):** Monitor bounce/complaint rates, DNS/DMARC status, and per-Org monthly send quotas across all clients from one table, share zero-seat client proofing and signed live campaign report links, clone blueprints/templates with locked brand regions, send multilingual variants across 50 locales, and transfer Organization ownership cleanly.
- **Role-based Member invitations:** Invite team Members or stakeholders as Owner, Admin, or Member with zero per-Member fees.

## Illustrative Agency Economics

- 5 Organizations averaging 25,000 Contacts each (125,000 total Contacts, 500k emails/month at 4 Campaigns/month) via Amazon SES à-la-carte ($0.10/1k billed directly by AWS; SES Essentials is $0.16/1k): $149/month Mailquilt Agency base fee + $50/month combined SES wholesale = **$199/month**, compared to ~$1,050/month across 5 separate per-Contact plans.
- 10 Organizations averaging 25,000 Contacts each (250,000 total Contacts, 1M emails/month at 4 Campaigns/month) via Amazon SES à-la-carte ($0.10/1k; SES Essentials is $0.16/1k): $224/month Mailquilt Agency fee ($149 base + 5 extra Orgs × $15) + $100/month combined SES wholesale = **$324/month**, compared to ~$2,100/month across 10 separate per-Contact plans.
- Above 5M emails/month combined on Cloud, add +$25/month per +1M burst pack (self-serve up to 10M/month) or +$150/month per extra +10M block rather than quietly throttling or charging surprise per-email overages.

## Shipped in v0.14.0 vs. Planned Roadmap

Shipped through `v0.14.0`:

- **Multi-Organization isolation & agency workflows (`v0.12.0`):** Isolated Organizations under one sign-in, Owner/Admin/Member roles with email invitations, zero per-Member fees, AWS SES Tenant Isolation (SESv2 `TenantName`, per-tenant suppressions), Unified Multi-Org Health Dashboard and per-Org send quotas, zero-seat canvas Client Proofing and timestamped sign-off links (invalidated on edit), shareable signed Live Campaign Report links, cross-org Blueprint/Template/Segment/Automation cloning with locked brand regions, first-class Multilingual Template and Campaign Variants (50 locales, RTL isolation), and self-serve Org ownership transfer.
- **Retention, Custom Public Domains & Dashboard i18n (`v0.14.0`):** Preference Center Snooze, Public Topics and email frequency controls, unified UTM-safe Automation Link Triggers, Automated Sunset Policies on verified-human engagement, dedicated custom Public Pages Domains with Caddy `on_demand_tls` and strict tenant isolation, and 6-locale dashboard UI (`en`/`de`/`fr`/`es`/`it`/`pt`).
- **Global Privacy & Compliance (`v0.13.0`):** Quebec Law 25/CNIL default-off tracking, CASL implied-consent expiry and cookieless `/reconfirm`, India DPDPA readiness with 365-day default logs and Consent Manager withdrawal webhook, GDPR keyed-hash Suppressions and downstream SES/Mailgun/Postmark/SendGrid suppression sync, Organization-required 2FA, and hCaptcha alongside ALTCHA and Turnstile.
- **Studio, A/B testing & Stripe sync (`v0.11.0`):** Writing-first Campaign Studio with autosave, living Brand Kit checks, optional bring-your-own-key AI writing, `Cmd/Ctrl+K` Command Palette, Campaign A/B testing with Verified-Human-Click auto-winner, and native 1-click Stripe billing sync with SaaS lifecycle blueprints.
- **Core platform (`v0.1.0` – `v0.10.0`):** Per-Organization Contacts/Lists/Suppressions/Templates/Provider Connections/Sending Domains/Tracking Domains (with Domain Connect 1-click DNS), switcher CSV/live-API/HTML importers (Mailchimp, Klaviyo, Beehiiv, Brevo, Kit, Substack, Sendy, listmonk), unified Contact Activity Timeline, Tags, dynamic Segments v2, Events API (`/identify` & `/track`), signed Incoming and Outbound Webhooks with delivery/failed-job retry UI, Automations v2 (`event.*` merge tags, `wait_for_event`, Exit Goals, list and A/B split steps, Markdown send steps), Transactional Messages (attachments/CID, batch, scheduling, replay, 0-day body redaction, analytics, SMTP relay), Template versioning, Saved Blocks, Growth Analytics, Public Web Archive with RSS, remote OAuth MCP server (`/mcp`), `mailquilt` CLI, `@mailquilt/sdk`, 50 recipient locales (with RTL) and customizable legal footers, Signup Form v2 with self-hosted ALTCHA and `consent_artifacts`, per-ISP deliverability reports, progressive warm-up ramps, Verified Human CTR, Cloud Billing, DPA & Subprocessors, and CSV export.

Planned milestones:

- **`v1.0.0` (Next, Cloud GA):** Public template gallery, trial anti-abuse guardrails, 1–2 week GA soak, and full EU Cloud GA.
- **`v1.1.0` – `v1.3.0`:** Visual form/popup builder and native connectors (`v1.1.0`), WooCommerce and Shopify store sync and revenue attribution (`v1.2.0`), Deliverability v2, bring-your-own Inbound replies, and B2B Account Objects (`v1.3.0`).
- **`v1.4.0`:** White-label branding, SSO/SAML, formal multi-step internal governance approval workflows, agency-wide governance and consolidated reporting, and SIEM audit log.
