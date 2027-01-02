# Mailquilt Product Marketing Context

Shared source of truth for positioning, marketing copy, landing pages, blog posts, comparison pages, and SEO/AI-discovery work. Loaded alongside `positioning-receipts`, `writing-receipts`, and `seo-receipts`. Keep facts aligned with `docs/product.md`, `ROADMAP.md`, and `apps/docs/src/facts.ts`.

## Positioning Blueprint (Canonical 13-Field Canvas)

Single source of truth for Website, Docs, README, Comparison Pages, External Directories (G2, TrustRadius, AlternativeTo, European Alternatives, GitHub), and Agent Prompts. Keep all surfaces aligned verbatim on entity definitions, category framing, and exclusions to prevent positioning drift.

1. **Competitive alternatives (status quo first, no ghosts):**
   - *Per-contact incumbents:* Mailchimp, Klaviyo, Kit, MailerLite, Beehiiv, Constant Contact (bills jump as lists grow).
   - *Volume incumbents with clunky UI or forced tracking:* Brevo.
   - *Split-stack status quo:* Maintaining one tool for newsletters and marketing plus Resend, Postmark, or raw Amazon SES for transactional email, with duplicated templates and drifting suppression lists.
   - *DIY / legacy self-hosted:* Sendy (dated UI, SES-only), listmonk (no visual drip automations), Mautic (heavy PHP/ops footprint), or homegrown SES scripts.
   - *Doing nothing:* Deleting cold subscribers just to stay under a contact tier, or keeping `$300–$1,000+/mo` ESP bills out of migration and deliverability fear.
2. **Defensible unique attributes (pass the Logo-Swap Test):**
   - Flat monthly send-volume tiers with unlimited subscribers, unlimited teammates, and zero feature gating. Every plan sends through your own provider (Amazon SES, EU-sovereign Lettermint, Postmark, Mailgun, SendGrid, or SMTP) at wholesale rates with `0%` sending markup.
   - Unified Campaigns, visual DAG Automations, and Transactional API/SMTP that share one template store, Brand Kit, and suppression list.
   - Code-enforced deliverability brakes: live DKIM/DMARC send gates, SPF bulk warnings, sample-first sends, `2.0%` hard-bounce / `0.08%` complaint auto-pause, progressive warm-up ramps, per-ISP diagnostics, Verified Human CTR (NHI bot-click filtering), and `102 KiB` post-tracking Gmail clip meter.
   - EU-hosted Cloud (signed DPA, zero third-party ad or analytics scripts, self-hosted ALTCHA available on public signup forms, `0`-day transactional body redaction; full EU storage and auth cutover planned for `v1.0.0`) paired with an AGPL-3.0 two-container (app + PostgreSQL 18, no Redis) self-hostable escape hatch and 30-day post-cancel read-only export.
   - Agency multi-org isolation under one login: separate contacts, domains, suppressions, and provider connections per client workspace, AWS SES Tenant Isolation, unified Multi-Org Health & per-Org send quotas, zero-seat canvas Client Proofing & signed live report links, cross-org cloning with locked brand regions, multilingual variants, and self-serve Org ownership transfer.
   - Remote OAuth 2.1 CIMD MCP server (`/mcp`) with cryptographic human browser approval before sending campaigns or activating automations.
3. **Differentiated value & mechanism (three pillars):**
   - **Predictable bills as lists grow:** Separating software from postage removes the per-subscriber penalty. At `100,000` subscribers emailed weekly (`4` campaigns/month, `400,000` emails), Mailquilt Pro (`$49/mo`) plus Amazon SES à-la-carte (`$40/mo` at `$0.10/1k`, billed directly by AWS; SES Essentials is `$0.16/1k`) totals `$89/mo`, compared with Mailquilt's `~$550/mo` typical per-contact benchmark (`~$800/mo` on Mailchimp and `~$1,380/mo` on Klaviyo). Mailquilt sends 80% and 100% usage alerts, never auto-charges overages without owner confirmation, lets already-sending campaigns finish cleanly, and includes a 10% soft buffer (`110%`) so transactional emails, active automations, and double opt-in confirmations finish cleanly while new and scheduled campaigns pause at 100%.
   - **One workspace, zero drift:** Broadcasts, Stripe-triggered lifecycle journeys, and OTP/receipt transactional emails share one template library, Brand Kit, and suppression list. Teams cut duplicate tools and avoid accidental sends to opted-out contacts.
   - **Built so your mail lands, with zero lock-in:** Mail leaves from your own provider account behind automated DNS gates and bounce circuit-breakers. Your sending reputation, subscriber data, and consent history stay portable forever.
4. **Target segment (situational ICP: primary focus + secondary doors):**
   - **Primary homepage focus:** Growing SaaS teams, product builders, and newsletters (`20k–500k+` contacts) hitting a concrete switching trigger: a per-contact tier jump, split-stack maintenance pain (such as Mailchimp/Kit plus Resend/Postmark), or outgrowing listmonk/Sendy.
   - **Dedicated secondary doors:**
     - **Email agencies (`5–50+` clients)** escaping per-client subscriptions, shared-account reputation blast radius, and painful client proofing/handoff (`/agencies`).
     - **EU-sovereign & regulated teams (GDPR, DACH, fintech, healthcare)** failing US-hosted SaaS/cookie reviews or needing `0`-day OTP/PHI body redaction (`/security`, `/docs/legal/dpa`, `/self-host`).
   - **Buying committee roles:** Champion (Founder, Head of Growth, Senior Engineer, Agency Lead) buys workflow value; Hidden Buyers (CFO/Finance, CISO/DPO/Legal, Client Owner) hold veto power and need self-serve TCO, spend-cap, OWASP ASVS L2, DPA, and portability proof.
5. **Explicit Anti-ICP (publish candidly on `/`, `/pricing`, and `/compare/*`):**
   - Lists under `~5,000` contacts happy on a `$0` hosted free tier elsewhere (self-hosting is Mailquilt's free option; there is no hosted free tier).
   - E-commerce stores needing deep native Shopify/WooCommerce cart-recovery and revenue attribution **today** (planned for `v1.2.0`; use Klaviyo or Omnisend until then).
   - Non-technical marketers wanting built-in visual popups and landing pages today (planned for `v1.1.0`), or teams requiring zero-DNS managed email delivery today without connecting a sending provider (Mailquilt is BYO-provider today under ADR 0002, with an optional built-in Mailquilt sender planned later; use Kit or MailerLite until then).
6. **Market category frame:**
   - **Sub-category focus (default play):** *Flat-price, bring-your-own-provider email platform* anchored to existing **Email Marketing** and **Transactional Email** budget lines.
   - **Trend overlays:** EU-sovereign privacy, AGPL-3.0 portability, and human-approved AI agent workflows (MCP).
7. **Core tension / named enemy (competitor-neutral approach framing):**
   - **The Per-Subscriber Tax & Split-Stack Trap:** Legacy email platforms charge recurring rent on stored database rows, penalizing list growth and healthy hygiene while splitting marketing and transactional mail into separate tools with conflicting suppressions and locked-in shared IPs.
8. **Proof bank (by stakeholder):**
   - *Champion:* Live `@mailquilt/editor` playground (`editor.mailquilt.com/playground`), reproducible `1,111 emails/sec` send benchmark (single-node Apple Silicon against PostgreSQL 18 and local Mailpit) and `114×` contacts query speedup post, public AGPL-3.0 codebase, `311`-operation OpenAPI 3.1 spec (`240` paths), and `16` dated competitor comparisons.
   - *CFO / Economic Buyer:* Interactive itemized receipt calculator, 80%/100% usage alerts, zero auto-billed overages, 10% soft buffer on transactional/automations/confirmations, Creem global VAT/MoR invoicing, and 30-day post-cancel export window.
   - *CISO / DPO / IT:* `/security` (OWASP ASVS L2 checklist, row-bound AES-256-GCM secrets, SSRF IP pinning, Cosign-signed images, `0`-day transactional body redaction), signed SPDX SBOM attestations (`docs/security.md`, `README.md`, GitHub Releases), public `/docs/legal/dpa` & `/docs/legal/subprocessors`, and Docker + PostgreSQL 18 VPC self-hosting.
   - *Agency / Client Proof:* Isolated client workspaces (`$149/mo` for 5 workspaces, `+$15/mo` extra), AWS SES tenant isolation, unified Multi-Org Health & per-Org quotas, zero-seat client proofing, signed live campaign reports, cross-org cloning with locked brand regions, multilingual variants, and self-serve Org ownership transfer.
   - *Peer proof:* `[NEED: 3–5 named customer/agency migration stories with verified before/after bill and deliverability numbers]`.
9. **Pricing & packaging signal:**
   - Starter `$19/mo` (`100k`), Pro `$49/mo` (`1M`), Agency `$149/mo` (`5` workspaces / `5M`), Scale `$249/mo` (`10M`), `$0` AGPL self-host, 14-day cardless trial (`10k` emails, `2` workspaces, +7-day extension before first send). Signals serious volume senders and agencies, predictable caps, and zero contact or seat taxes.
   - **ARPU–CAC channel fit:** At `$19–$49/mo` ARPU, Starter/Pro cannot fund paid ads or outbound reps; growth must compound through zero/low-CAC channels (high-intent comparison & migration search, open-source/GitHub/PaaS catalogs, `@mailquilt/editor` playground, free `/tools/*` utilities, original research, and PLG attribution loops on public archives/proofing links). Agency (`$149–$500+/mo`) and Enterprise VPC (`$4,999+/yr`) can support targeted founder outreach.
10. **Top 5 Category Entry Points (CEPs: pair 1 flagship guide/asset per CEP):**
    1. *"Our Mailchimp, Klaviyo, or Kit bill just jumped again because our list grew."*
    2. *"We're maintaining separate tools for newsletters and transactional emails, and suppressions are drifting."*
    3. *"Our EU DPO or enterprise prospect flagged our US-hosted email tool."*
    4. *"Managing 5–50 client email accounts is eating our agency margin and one client's bounces risk the rest."*
    5. *"We want BYO Amazon SES / Lettermint economics without Sendy's dated UI or listmonk's missing automations."*
11. **Vocabulary governance (Use / Avoid):**
    - **Use on public marketing/blog surfaces:** `workspace`, `subscriber` or `contact`, `sending provider`, `flat volume pricing`, `deliverability brakes`, `verified human clicks`, `bring your own provider`, `open-source core`.
    - **Keep for technical docs, API, and dashboard labels (`GLOSSARY.md`):** `Organization`, `Contact`, `Provider Connection`, `Sending Domain`.
    - **Avoid everywhere:** `AI-powered`, `seamless`, `robust`, `enterprise-grade`, `blazing fast`, `next-gen`, `all-in-one platform` (without naming campaigns, automations, and transactional email), `SOC 2 certified`, `HIPAA certified`, and sewing/quilting puns (quilting stays strictly in visuals).
    - **EU wording boundary (`docs/agents/design-decisions.md`):** Public marketing pages say `"Hosted in the EU"` / `"European Union"` with zero hosting vendor, country, or city names; specific vendors and regions live strictly on `/docs/legal/dpa` and `/docs/legal/subprocessors`.
12. **Canonical Entity Summaries (place in the opening 100 words; zero em dashes — spread across kicker, H1, crisp `<= 35`-word hero lede, and opening section, never stuffed into `<p class="lede">` alone):**
    - **Cloud-first commercial surfaces (`/`, `/pricing`, `/agencies`, product pages):**
      > "Mailquilt puts campaigns, visual automations, and transactional email in one EU-hosted workspace for SaaS teams, newsletters, and agencies. Every plan is priced flat by send volume on your own sending provider (Amazon SES, Lettermint, Postmark, Mailgun, SendGrid, or SMTP), with unlimited subscribers and zero sending markup."
    - **Open-source, docs, `/about`, `README.md`, and third-party directory profiles (G2, TrustRadius, AlternativeTo, GitHub):**
      > "Mailquilt is an open-source, flat-price email platform for SaaS teams, newsletters, and agencies that puts campaigns, visual automations, and transactional email in one workspace. Run it on EU-hosted Mailquilt Cloud or self-host the AGPL-3.0 core on Docker and PostgreSQL 18, sending through your own provider with zero per-subscriber fees."
13. **One-sentence machine & human fact sheet:**
    > `Model: EU Cloud SaaS + AGPL-3.0 Self-Hosted (Docker + PostgreSQL 18, no Redis) | Pricing: $19–$249/mo flat volume tiers ($0 self-hosted), 0% sending markup, unlimited subscribers & teammates | Replaces: Per-contact ESPs (Mailchimp, Klaviyo, Kit, MailerLite), split marketing+transactional stacks, DIY listmonk/Sendy | Key Proof: 1,111 emails/sec local benchmark, OWASP ASVS L2 controls, Cosign-signed images, 16 dated comparisons | Not For: <5k lists wanting a $0 hosted free tier, or stores needing native Shopify cart recovery today.`

### Brand Architecture & Surface Rules

| Product / Surface | Architecture Model (3-Question Test) | Domain & Naming Rule |
| --- | --- | --- |
| **Mailquilt Cloud** (Campaigns, Automations, Transactional, Deliverability, Agencies, AI MCP) | **Branded House** (same buyer, promise, motion) | Unified on `mailquilt.com`. Lead with product craft, deliverability safety, and flat volume pricing. Never put self-host or GitHub exit links in the homepage hero, above the pricing cards, or in hosted auth footers (`MAILQUILT_HOSTED=true`). |
| **`@mailquilt/editor`** (MIT visual email builder + playground) | **Endorsed Brand** (different buyer: app developers embedding an editor) | `editor.mailquilt.com` ("by Mailquilt"). Cross-link playground cleanly back to Mailquilt Cloud. |
| **Self-Hosted AGPL-3.0 Core & planned `ee/` commercial licenses** | **Sub-Brand / Deployment Tier** (same promise, ops/enterprise procurement motion) | Lives on `/self-host`, `/docs/self-hosting/*`, GitHub, and PaaS catalogs. Highlight AGPL-3.0, two-container Docker + PostgreSQL 18 simplicity (no Redis), and offline signed `ee/` governance keys. |

## Audiences and language

| Audience | Core problem | What they care about |
| --- | --- | --- |
| **Growing SaaS teams, newsletters & high-volume senders (10k–10M+ emails/mo)** | Per-contact pricing punishes list growth, and split transactional/marketing/automation meters create surprise bills and drifting suppressions. | One calm tool for campaigns, automations, and transactional email at a flat monthly price plus wholesale relay rates. |
| **Agencies managing 5–50+ clients** | Separate per-client subscriptions destroy margin, shared sending accounts create cross-client reputation risk, and client approvals/handoffs waste retainer hours. | Isolated client workspaces under one login, separate domains/suppressions/providers, flat multi-org pricing, plus `v0.12.0` SES Tenant isolation, Multi-Org Health & quotas, zero-seat client proofing & live reports, cross-org cloning with locked brand regions, and self-serve Org transfer. |
| **EU-sovereign and regulated VPC teams (GDPR, DACH, fintech, healthcare)** | US-hosted SaaS and third-party tracking scripts fail EU sovereignty and security reviews; plaintext OTP/PHI logs fail audits. | EU-hosted Cloud (signed DPA, zero third-party ad/analytics scripts, self-hosted ALTCHA available on public signup forms; full EU storage and auth cutover in `v1.0.0`) or self-hosted VPC deployment inside their own cloud, plus 0-day transactional body redaction. |
| **Developers sending transactional mail** | Maintaining separate tools and templates for product emails and marketing broadcasts creates drift. | One API, TypeScript SDK, CLI, SMTP relay, OAuth MCP server, template versioning, attachments/CID, sandbox mode, and shared suppression lists. |
| **Not for** | Very small lists (under ~5k contacts) happy on free tiers elsewhere; stores needing native Shopify cart recovery today; teams wanting built-in popups/landing pages today. | Self-hosting is the free option; do not invent a hosted free tier, and refer out honestly when an unshipped feature is required today. |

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

- **Shipped (`v0.1.0` – `v0.14.0`):**
  - Retention, Custom Public Domains & Dashboard i18n (`v0.14.0`): Preference Center Snooze (configurable presets + 30-day `/unsubscribe` pause), opt-in Public Topics and email frequency controls (`all`/`weekly`/`monthly`), unified UTM-safe Automation Link Triggers (in-editor picker & starter blueprint), Automated Sunset Policies backed by verified-human engagement tracking with dry-run previews and daily per-Org fan-out worker, dedicated custom Public Pages Domains with Caddy `on_demand_tls` allowlisting and strict host-header tenant isolation, and 6-locale dashboard UI internationalization (`en`, `de`, `fr`, `es`, `it`, `pt`) (`311` OpenAPI operations across `240` paths).
  - Global Privacy & Statutory Compliance (`v0.13.0`): Per-Contact default-off tracking (Quebec Law 25 § 8.1 & French CNIL), CASL implied-consent expiry (24m purchase / 6m inquiry) with automatic exclusion & cookieless `/reconfirm`, India DPDPA Rules 2025 readiness (365-day default security/consent logs, notice/grievance disclosures, HMAC/API-key Consent Manager withdrawal webhook), GDPR-erased keyed HMAC-SHA256 Suppressions (`ADR 0049`) with automatic `ENCRYPTION_KEYS` boot re-sealing & durable downstream BYO-provider Suppression sync (SES, Mailgun, Postmark, SendGrid), Org-required 2FA policy enforcement, and hCaptcha spam protection alongside ALTCHA & Turnstile.
  - Agency Multi-Org Suite (`v0.12.0`): AWS SES Tenant Isolation (SESv2 `TenantName`, per-tenant suppressions), Unified Multi-Org Health Dashboard & per-Org monthly send quotas, Zero-Seat Canvas Client Proofing & timestamped sign-off links (invalidated on edit), Shareable Signed Live Campaign Report Links, Cross-Org Blueprint/Template/Segment/Automation Cloning with Locked Brand Regions, first-class Multilingual Template & Campaign Variants (50-locale catalog, RTL `<bdi>` isolation), and Self-Serve Org Ownership Transfer.
  - Writing-first visual Campaign Studio (`simple` writing sheet + autosave + Settings drawer), living Brand Kit guardrails, synced visual blocks, optional BYO-key AI writing, create-first onboarding, Command Palette (`Cmd/Ctrl+K`), Contact quick-inspect drawer, native 1-click Stripe billing sync with SaaS blueprints, and Campaign A/B testing with Verified-Human-Click auto-winner (`ADR 0047`).
  - Native Amazon SES (CloudFormation/IAM/STS + SNS), EU-sovereign Lettermint (Broadcast + Transactional routes), Mailgun, Postmark, SendGrid, and SMTP (with transactional-only guidance for Cloudflare Email, Resend, and Brevo presets).
  - Live DKIM/DMARC send gate, SPF bulk checks, `List-Id` headers, Sample-first sending, `2.0%` hard-bounce / `0.08%` complaint auto-pause, per-mailbox-provider deliverability breakdown (Gmail, Outlook, Yahoo, Apple, Other), SES health polling and bounce-loop preflight, progressive multi-day warm-up ramps, and per-event NHI bot-click filtering (Verified Human CTR).
  - Visual (`@mailquilt/editor`), Markdown, MJML, and HTML Templates; Template Draft/Published versioning and rollback; Brand Kit; Saved Reusable Blocks; Preflight Checker; Auto UTM tagging; 256 KiB HTML limit and 102 KiB post-tracking Gmail clip meter; Apple Intelligence opening lint; 50 recipient locales (4 RTL) and customizable legal footer (`§ 5 DDG`).
  - Signup Form v2 (custom fields, redirects, UTMs, self-hosted ALTCHA, immutable `consent_artifacts`), Tags, dynamic SQL Segments v2, Events API, Incoming and signed Outbound Webhooks + delivery/failed-job retry UI, Contact Activity Timeline, Growth analytics, Public Web Archive + RSS.
  - Automations v2 (acyclic DAG, `event.*` merge tags, `wait_for_event`, `Exit-on-Event` Goals, list steps, `ab_split`, blueprints, dry-run simulator).
  - Transactional Messages API (attachments/CID, CC/BCC, custom headers, batch, scheduling/rescheduling, replay, sandbox, configurable `0–365 day` body retention including immediate redact-on-delivery) and drop-in SMTP relay.
  - Remote OAuth 2.1 CIMD MCP server (`/mcp`) with mandatory human approval gates, single-binary `mailquilt` CLI, `@mailquilt/sdk`, Agent Skills, 8-platform Contact importers (+ generic CSV, plus live API pull for Mailchimp, Kit, and listmonk), and HTML/MJML template migration importer.
  - Data policy: 13-month raw event retention on Cloud (configurable on self-hosted), 30-day read-only export window after cancellation.
- **Upcoming (`v1.0.0` – `v1.4.0`):**
  - `v1.0.0` (Cloud GA): Public template gallery, trial anti-abuse guardrails, 1–2 week GA soak, and 100% EU Cloud cutover (Hetzner Object Storage + self-hosted ALTCHA).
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
- **Keep facts identical across every surface.** Drift between `index.astro`, `pricing.astro`, `schema.ts`, `blume.config.ts`, `public/*.md`, `README.md`, `GLOSSARY.md`, external directories (G2, TrustRadius, AlternativeTo, European Alternatives), and comparison docs causes buyers and AI assistants to repeat outdated limits or pricing.
- **Clarity alone is not enough: pair mechanism with a named status-quo enemy and real UI proof.** Buyers often understand what a B2B tool does and still leave indifferent unless copy names the daily pain it removes, dismantles the status-quo approach, shows real product screens, and disqualifies poor fits upfront to prevent self-serve regret.
- **Off-site entity consensus beats `/llms.txt` and body-copy GEO hacks.** Treat `/llms.txt` as low-effort parity hygiene (not a growth channel), never stuff stats into body prose for AI crawlers, and invest instead in opening-100-word canonical entity definitions, original primary research, verified customer reviews, YouTube demos, and synchronized third-party directory profiles.
