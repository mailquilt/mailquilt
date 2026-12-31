# Mailquilt Product Marketing Context

Shared source of truth for marketing copy, landing pages, blog posts, comparison pages, and SEO/AI-discovery work. Loaded by `copywriting`, `seo-audit`, and `ai-seo`. Keep facts aligned with `docs/product.md`, `ROADMAP.md`, and `apps/docs/src/facts.ts`.

## Positioning

- **Core statement:** Campaigns, automations, and transactional email in one calm workspace, priced flat, never per contact, sending through your own provider.
- **Three pillars:**
  1. **Modern studio, flat pricing.** Visual and Markdown editing, brand kits, visual automations, transactional API, and OAuth MCP for AI agents. Unlimited contacts, unlimited teammates, and zero feature gating on the core product.
  2. **Built so your mail lands.** Live DKIM and DMARC send gates, SPF bulk checks, automatic bounce and complaint circuit-breakers (`2.0%` hard bounce / `0.08%` complaint), per-mailbox-provider diagnostics, per-event bot-click filtering (Verified Human CTR), and per-organization isolation.
  3. **Zero lock-in, full ownership.** Connect your own provider (native Amazon SES, EU-sovereign Lettermint, Mailgun, Postmark, SendGrid, or SMTP) at wholesale rates with `0%` sending markup. Export everything anytime. Run on Mailquilt Cloud (EU) or self-host the AGPL-3.0 core on Docker and PostgreSQL.
- **Surface rule (Cloud-first):**
  - On marketing pages (`/`, `/pricing`, `/agencies`, product pages, free utilities) and hosted sign-in/sign-up (`MAILQUILT_HOSTED=true`), lead with product craft, deliverability safety, and flat pricing. Never put self-host or GitHub exit links in the homepage hero, above the pricing cards, or in hosted auth footers.
  - On GitHub, `/self-host`, `/docs/self-hosting/*`, PaaS templates, and EU directories, highlight AGPL-3.0, Docker + PostgreSQL simplicity, and the public `ee/` governance pledge.
  - Cross-link the MIT-licensed `@mailquilt/editor` playground (`editor.mailquilt.com/playground`) and free utilities back to Mailquilt Cloud cleanly.

## Audiences and language

| Audience | Core problem | What they care about |
| --- | --- | --- |
| **Growing SMBs, indie SaaS, and high-volume senders (10k–10M+ emails/mo)** | Per-contact pricing punishes list growth, and split transactional/marketing/automation meters create surprise bills. | One calm tool for campaigns, automations, and transactional email at a flat monthly price plus wholesale relay rates. |
| **Agencies managing 5–50+ clients** | Separate per-client subscriptions destroy margin, and shared sending accounts create cross-client reputation risk. | Isolated client workspaces under one login, per-client domains and suppressions, SES Tenant isolation, zero-seat client proofing, and flat multi-org pricing. |
| **EU-sovereign and regulated VPC teams (GDPR, DACH, fintech, healthcare)** | US-hosted SaaS and third-party tracking scripts fail EU sovereignty and security reviews; plaintext OTP/PHI logs fail audits. | EU-hosted Cloud (Hetzner + EU relays + self-hosted ALTCHA, zero US scripts) or self-hosted VPC deployment inside their own AWS account, plus 0-day transactional body redaction. |
| **Developers sending transactional mail** | Maintaining separate tools and templates for product emails and marketing broadcasts creates drift. | One API, TypeScript SDK, CLI, SMTP relay, OAuth MCP server, template versioning, attachments/CID, and shared suppression lists. |
| **Not for** | Very small lists (under ~5k contacts) happy on free tiers elsewhere. | Self-hosting is the free option; do not invent a hosted free tier. |

### Customer-facing vs. technical vocabulary

- Keep `GLOSSARY.md` terms (`Organization`, `Contact`, `Provider Connection`, `Sending Domain`) in technical docs, API reference, and dashboard labels.
- On public marketing pages and blog posts, prefer plain everyday wording (`client workspace`, `subscriber` or `contact`, `sending provider`, `domain`) when capitalized internal nouns read stiff. Never mix sewing or quilting puns into copy; quilting stays in the visuals (`docs/agents/design.md`).

## Verified facts and numbers

Check `ROADMAP.md` and `apps/docs/src/facts.ts` before quoting capabilities. Never describe planned roadmap features as shipped today.

### Cloud pricing (no free hosted tier; no lifetime deals)

- **Trial:** 14-day free trial, no credit card required, up to 10,000 emails and 2 Organizations, plus a one-time 7-day extension before first send.
- **Starter:** `$19/mo` (`$190/yr`, 2 months free) — 1 Organization, unlimited Contacts and Members, up to `100,000` emails/month, every core feature included.
- **Pro:** `$49/mo` (`$490/yr`) — 2 Organizations (`+$15/mo` each extra), unlimited Contacts and Members, up to `1M` emails/month, optional `+1M` burst packs (`+$25/mo` each, self-serve up to 10M/mo).
- **Agency:** `$149/mo` (`$1,490/yr`) — 5 isolated Organizations (`+$15/mo` each extra), unlimited Contacts and Members, `5M` emails/month shared pool (`+$25/mo` per `+1M` burst or `+$150/mo` per `+10M` block).
- **Scale:** `$249/mo` (`$2,490/yr`) — 3 Organizations (`+$15/mo` each extra), unlimited Contacts and Members, up to `10M` emails/month, priority send throughput, then `+$150/mo` per additional `10M` emails/month (`20M`: `$399`, `50M`: `$849`, `100M`: `$1,599`).
- **Self-hosted core:** `$0` under AGPL-3.0 on Docker + PostgreSQL with no license key and no send caps.
- **Planned commercial `ee/` licenses (Phase 4):** Business `$599/yr` (up to 3 Orgs), Agency `$1,499/yr` (up to 15 Orgs, `+$75/yr` extra), Enterprise VPC `$4,999+/yr`, Commercial OEM `$10,000+/yr`. Offline signed keys with graceful degradation.

### Shipped vs. planned snapshot

- **Shipped (`v0.1.0` – `v0.11.0`):**
  - Writing-first visual Campaign Studio (`simple` writing sheet + autosave + Settings drawer), living Brand Kit guardrails, synced visual blocks, optional BYO-key AI writing, create-first onboarding, Command Palette (`Cmd/Ctrl+K`), Contact quick-inspect drawer, native 1-click Stripe billing sync with SaaS blueprints, and Campaign A/B testing with Verified-Human-Click auto-winner (`ADR 0047`).
  - Native Amazon SES (CloudFormation/IAM/STS + SNS), EU-sovereign Lettermint (Broadcast + Transactional routes), Mailgun, Postmark, SendGrid, and SMTP (with transactional-only guidance for Cloudflare Email, Resend, and Brevo presets).
  - Live DKIM/DMARC send gate, SPF bulk checks, `List-Id` headers, Sample-first sending, `2.0%` hard-bounce / `0.08%` complaint auto-pause, per-mailbox-provider deliverability breakdown (Gmail, Outlook, Yahoo, Apple, Other), SES health polling and bounce-loop preflight, progressive multi-day warm-up ramps, and per-event NHI bot-click filtering (Verified Human CTR).
  - Visual (`@mailquilt/editor`), Markdown, MJML, and HTML Templates; Template Draft/Published versioning and rollback; Brand Kit; Saved Reusable Blocks; Preflight Checker; Auto UTM tagging; 256 KiB HTML limit and 102 KiB post-tracking Gmail clip meter; Apple Intelligence opening lint; 50 recipient locales (4 RTL) and customizable legal footer (`§ 5 DDG`).
  - Signup Form v2 (custom fields, redirects, UTMs, self-hosted ALTCHA, immutable `consent_artifacts`), Tags, dynamic SQL Segments v2, Events API, Incoming and signed Outbound Webhooks + delivery/failed-job retry UI, Contact Activity Timeline, Growth analytics, Public Web Archive + RSS.
  - Automations v2 (acyclic DAG, `event.*` merge tags, `wait_for_event`, `Exit-on-Event` Goals, list steps, `ab_split`, blueprints, dry-run simulator).
  - Transactional Messages API (attachments/CID, CC/BCC, custom headers, batch, scheduling/rescheduling, replay, sandbox, configurable `0–365 day` body retention including immediate redact-on-delivery) and drop-in SMTP relay.
  - Remote OAuth 2.1 CIMD MCP server (`/mcp`) with mandatory human approval gates, single-binary `mailquilt` CLI, `@mailquilt/sdk`, Agent Skills, 9-platform Contact importers (plus live API pull for Mailchimp, Kit, and listmonk), and HTML/MJML template migration importer.
  - Data policy: 13-month raw event retention on Cloud (configurable on self-hosted), 30-day read-only export window after cancellation.
- **Upcoming (`v0.12.0` – `v1.4.0`):**
  - `v0.12.0`: Agency Multi-Org Suite (AWS SES Tenant Isolation, Multi-Org Health Dashboard, zero-seat canvas client proofing and live report links, cross-org cloning with locked brand regions, multilingual variants, 1-click Org transfer).
  - `v0.13.0`: Global Privacy & Statutory Compliance (Quebec/CNIL default-off tracking, CASL expiry, India DPDPA Rule 3/4/6 readiness with `>= 1 year` log retention, keyed-hash opt-outs + downstream provider sync, Org 2FA, hCaptcha).
  - `v0.14.0`: Preference Center Snooze and topic/frequency controls, 1-click Link Triggers and Lead Magnet delivery, automated sunset, custom domains for public pages, and dashboard UI i18n.
  - `v1.0.0` (Cloud GA): Cloud-first marketing/SEO/comparison/free-tools relaunch, IndexNow, trial anti-abuse guardrails, and 100% EU Cloud cutover (Hetzner Object Storage + self-hosted ALTCHA).
  - `v1.1.0`: Visual forms/popups/slide-ins, landing pages, in-email polls, and native CMS/Auth/Payment/CRM/Analytics connectors.
  - `v1.2.0`: WooCommerce (HPOS-first) and Shopify Commerce with dynamic coupon pools, product blocks, click-only + holdout attribution, and BYO-SMS webhooks.
  - `v1.3.0`: Google Postmaster Tools v2, Microsoft JMRP headers, BIMI/Apple Branded Mail, opt-in failover/timezone/frequency caps, BYO Inbound (`exit_on_reply`), and B2B Account Objects.
  - `v1.4.0`: Commercial `ee/` governance, SSO/SAML/SCIM, white-label, SIEM audit logs, offline keys.

## Voice, tone, and writing sample

Write plainly like an engineer-founder explaining how the system works to a sharp peer. Concrete numbers and mechanisms beat adjectives.

**Voice samples (match this cadence):**
- "12,480 Contacts. One Campaign. $1.25 to send it. Sent through your own Amazon SES at $0.10 per 1,000 emails. Mailquilt never charges per Contact."
- "Mailquilt requires DKIM and DMARC to pass before a Campaign can send, warns on custom return-path or SPF issues, and adds missing Cloudflare records with a one-time token it never stores."
- "Cancel anytime without losing access overnight. Your Organization stays read-only for 30 days with full data export before permanent deletion."
- "Apple Mail opens every email automatically. The builder warns authors, recommends clicks, and filters non-human scanner clicks per event."

**Tone boundaries:**
- Describe what Mailquilt does for users in its own voice. Never write public copy, code comments, docs, or issues framing Mailquilt as copying, chasing, or trying to beat another product.
- On comparison pages, state facts plainly, date third-party pricing, and include an honest "When to choose [other tool] instead" section.
- Never fabricate customer quotes, logos, review scores, uptime SLAs, or certifications. Flag missing proof inline as `[NEED: ...]` with the exact evidence that would unlock the claim.
- Never drop a condition from a fact (for example, always clarify Amazon SES à-la-carte `$0.10/1k` vs. Essentials `$0.16/1k`, and note that BYO sending costs are billed directly by the customer's provider).

## Learnings

- **Lead with the full product, not just email plumbing.** Headlines framed strictly around "your Provider's price" or "Amazon SES" under-sell Automations, Transactional API, deliverability guardrails, and MCP, and turn away non-AWS teams before they see the product.
- **Avoid scaled SEO filler and self-ranked top-10 listicles.** Google's Scaled Content Abuse / Quality Rater Guidelines (4.6.5/4.6.6) demote thin programmatic swaps, AI Overviews absorb generic informational queries, and self-promotional listicles underperform owned product pages, interactive utilities, honest 1-to-1 comparisons, and original first-party research.
- **Keep facts identical across every surface.** Drift between `index.astro`, `pricing.astro`, `schema.ts`, `blume.config.ts` (`llms.txt`), `public/*.md`, and comparison docs causes search engines and AI assistants to repeat outdated limits or pricing.
