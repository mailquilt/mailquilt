# Mailquilt Public Roadmap

> Four phases, each ending with a clear exit bar. Security ships in the same phase as the feature it protects.

- Canonical roadmap page: https://mailquilt.com/roadmap
- Pricing breakdown: https://mailquilt.com/pricing.md
- Agencies overview: https://mailquilt.com/agencies.md
- Documentation: https://mailquilt.com/docs

## Phase 1 · Built for Hosted Beta — MVP: Real Campaigns on Your Own Provider

- **Exit bar:** Invite-only $0 hosted beta & open-source release.
- **Organizations & Auth:** Email/password, magic link, Google & GitHub sign-in, optional 2FA, Organizations, Members, roles & invitations, 90-day security event log.
- **Contacts & Lists:** Typed custom fields, CSV import & safe CSV export, Lists, double opt-in & editable confirmation emails, Opt-out & automatic Amazon SES bounce/complaint Suppressions, hosted signup pages & embeddable forms.
- **Templates & Sending:** Visual block editor, MJML & raw HTML Templates, merge tags, automatic plain text & test sends, Amazon SES (IAM roles on hosted, access keys on self-hosted), SMTP & Cloudflare Email (beta), live DKIM & DMARC send gate, scheduling, pause/resume/cancel.
- **Reporting & API:** Campaign reports with delivery, click, unsubscribe, and Amazon SES bounce/complaint counts plus explicit Apple Mail Privacy Protection open notice, RFC 8058 one-click List-Unsubscribe headers, Public REST API & scoped `mq_` keys, Docker + PostgreSQL self-host image.

## Phase 2 · Building Next — Replace Sendy, listmonk, Mailchimp & Kit

- **Exit bar:** Paid hosted launch (after core Automations ship).
- Importers (Mailchimp, Kit, Substack, Sendy, listmonk), built-in hygiene checks, sample-first sends & auto-pause on bounce spikes, optional BYO ZeroBounce, MillionVerifier, or Bouncer verification.
- Contact timelines & List detail pages, Tags, dynamic Segments, Events API, incoming webhooks, Transactional Messages API with idempotency keys.
- Visual Automation builder (send, wait, branch, Tag & update steps), SMTP bounce-mailbox polling, native adapters for Resend/Postmark/Mailgun/SendGrid/Brevo, outbound webhooks, TypeScript SDK, paid hosted billing & 14-day trials.

## Phase 3 · Planned — Commerce, Deliverability & Growth

- **Exit bar:** Store revenue attribution & active reputation tools.
- Shopify & WooCommerce sync, abandoned-cart/post-purchase triggers, product blocks & revenue tracking, A/B tests, warm-up schedules, opt-in Provider failover, time-zone sending, draft comments, BYO-key AI writing/translation, MCP server.

## Phase 4 · Planned — Business & Scale

- **Exit bar:** Agency governance & self-host Business license.
- White-label branding, pre-send Campaign approval workflow, combined agency billing, SSO/SAML, SIEM-exportable audit log, commercial self-host Business license, external penetration test.

## Deliberate Non-Goals

- Mailquilt-operated sending infrastructure (you always bring your own Provider Connection).
- Paid subscriptions, referral networks, or ad marketplaces.
- Databases other than PostgreSQL or Workers-only runtimes.
- Deferred past Phase 4: SMS and WhatsApp on your own Provider.
