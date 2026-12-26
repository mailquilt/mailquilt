# Roadmap

Mailquilt ships in four phases. Each phase ends with a demonstrable outcome, written as exit criteria. Capitalized terms are defined in [GLOSSARY.md](GLOSSARY.md). Positioning and pricing are in [docs/product.md](docs/product.md), the technical design in [docs/architecture.md](docs/architecture.md), and the threat model in [docs/security.md](docs/security.md).

| Phase | Goal | Ends with |
| --- | --- | --- |
| **P1: MVP** _(shipped in `v0.1.0`)_ | Send a real Campaign on Docker and Postgres | Open-source release (`v0.1.0`) and a free hosted beta |
| **P2 Core: Replace Sendy, listmonk and Kit** _(shipped in `v0.2.0` – `v0.4.0`)_ | Everything a switcher needs: Contact/List management, Tags, Segments, importers, Events, Transactional Messages, Core Automations, and Cloud billing | Paid hosted launch (`v0.4.0`) |
| **P2b: Post-launch expansion** | Native Provider adapters, SMTP bounce polling, content polish, public archive, outbound webhooks, SDK, and ecosystem plugins | — |
| **P3: Commerce, deliverability and growth** | Shopify and WooCommerce, deliverability tooling, more Integrations | — |
| **P4: Business and scale** | `ee/` features and the self-host Business license | Self-host Business license on sale |

Security work ships in the same phase as the feature it protects. It never waits for a later "hardening" phase.

## Review checkpoints

Every pull request gets a review of its own diff against the release bar in [docs/agents/review.md](docs/agents/review.md). Beyond that, there are only two broad reviews per phase:

- **Design checkpoint (P1 only):** once the first Campaign is sent end to end, one reviewer reads the whole codebase and answers "how well is it written?". At that point every pattern exists once: Organization scoping, ports, errors, IDs, tokens, the test harness. Structural fixes become ADRs and land before the rest of P1 builds on those patterns.
- **Phase end:** one "ready to ship?" review against the release bar. Findings below the bar go to a backlog issue.

---

## P1: MVP

**Exit criteria:** an Organization can import Contacts, design a Template, and send a throttled Campaign through its own SES or SMTP. It sees bounces, unsubscribes and basic statistics. This works on the Docker image, and the Playwright smoke test proves it.

### Foundation (first)

- Monorepo packages: `domain`, `contract`, `core`, `api`, `db`, `providers`, `runtime-node`. Apps: `server`, `dashboard`, `docs`
- **Spikes before building features:**
  - Effect 4 plus Drizzle `effect-postgres` (1.0 rc) on Node with Postgres
  - Kumo in a TanStack Start SPA
  - `@mailquilt/editor` embedded in the dashboard
- One pnpm catalog with exact version pins, and `minimumReleaseAge`
- Postgres schema with prefixed IDs; Organization scoping in every repository
- Delivery events table partitioned by month, with a job that creates partitions ahead of time
- Migrations: on boot behind a Postgres advisory lock; expand-then-contract only
- CI: lint, type-check, tests, `pnpm audit`, CodeQL, secret scanning
- Docker image (non-root, minimal base, SBOM, cosign) published to GHCR; docker-compose file with Postgres
- `/health` endpoint, structured JSON logs, OpenTelemetry export when configured
- `SECURITY.md` with private vulnerability reporting, `CONTRIBUTING.md`, `TRADEMARK.md`, code of conduct, CLA bot

### Accounts and Organizations

- Better Auth: email and password (leaked-password check), magic link, Google, GitHub; email verification
- Better Auth endpoints sit behind an allow list; rate limiting is on in every environment
- Two-factor sign-in (authenticator app plus backup codes), optional
- Organizations, members, invitations, roles (owner, admin, member)
- Re-confirming sign-in for sensitive actions, with an email to owners
- Security event log (90 days)
- Self-host: first-run setup wizard, invite-only by default, instance settings, System Mailer
- Hosted: Turnstile on sign-up and sign-in; super-admin page to suspend an Organization

### Audience

- Contacts with typed custom fields
- CSV import with field mapping, deduplication and an import report; export (escaped against formula injection)
- Lists and Subscriptions; double opt-in per List with an editable confirmation email
- Opt-out ("Unsubscribe from all"), which only the Contact can lift
- Suppressions: automatic from bounces and complaints, manual, imported
- Hosted signup page and embeddable form; Turnstile (or a honeypot on self-host); double opt-in on by default on hosted

### Content

- `@mailquilt/editor` drag-and-drop editing, plus raw HTML and MJML
- Templates; each Campaign copies its Template's content
- Image uploads through the storage port (size and type limits, no SVG)
- Merge tags with fallbacks, with Contact values escaped
- Plain-text version generated automatically
- Required postal-address footer
- Previews on desktop, mobile and in dark mode, in a sandboxed iframe; test sends

### Sending

- Providers: **SES** (API plus SNS webhooks for bounces and complaints), **SMTP** (send only, with one-click presets including Postmark, Mailgun, Resend, Brevo, SendGrid, Cloudflare Email, and Microsoft 365)
- Several Provider Connections per Organization, with a default for Campaigns and an override per Campaign (the default for Transactional Messages arrives with the Transactional Messages API in P2)
- Provider credentials encrypted at rest and never returned by the API
- Sending Domain DNS checker for SPF, DKIM, DMARC and return path, plus 1-click ephemeral Cloudflare DNS publishing ([ADR 0023](docs/adr/0023-provider-onboarding-uses-least-privilege-discovery-and-ephemeral-dns-writes.md)). A Campaign is blocked on a DKIM failure or missing DMARC record and warned on weaker problems
- Campaigns: several Lists with exclusions and deduplication (Segments as targets arrive with Segments in P2), scheduling with time zones, sending now
- Pause, resume and cancel a Campaign that's mid-send
- Throttling per Provider Connection, reading the SES sending limit automatically
- `List-Unsubscribe` and `List-Unsubscribe-Post` headers (RFC 8058 one-click)
- Unsubscribe link (unsubscribes from the Lists the Campaign targeted), "Unsubscribe from all" and "Manage preferences"
- HMAC-signed tokens in every unsubscribe, preference, confirmation, tracking and Provider webhook link
- Open and click tracking, which requires the Organization's own tracking domain on hosted

### Analytics

- Campaign report: delivered, opens (flagged as inflated by Apple Mail Privacy Protection), clicks, bounces, complaints, unsubscribes

### Platform

- Public REST API generated from the contract, with OpenAPI docs rendered in Blume
- API keys: hashed, `mq_` prefix, scopes, last used, revocation, rate limit per key
- Public pages (unsubscribe, preferences, confirmation, signup) rendered on the server; on hosted, served from a separate domain that never receives cookies
- Landing page and docs in Blume, with setup guides for SES, SMTP and DNS

### Hosted beta

- Terms of Service, Privacy Policy, Acceptable Use Policy; a "report abuse" link on public pages

---

## P2 Core: Replace Sendy, listmonk and Kit (`v0.2.0` – `v0.4.0`)

**Exit criteria:** someone on Sendy, listmonk, Mailchimp or Kit can import everything, keep sending through their own Provider, and run their newsletter without missing a feature they relied on, including a welcome series and a follow-up triggered by a click. Paid hosted billing is live.

### Build order and minor releases

P2 Core ships in three incremental minor releases so self-hosters and hosted beta users get audience, importer, and Automation improvements immediately without waiting for one monolithic release. The paid launch (`v0.4.0`) comes after core Automations (`v0.3.0`), because "replace Kit" doesn't hold without them.

- **`v0.2.0` — Audience, Tags, Segments & Switcher Imports** _(shipped 2026-12-19)_
  1. Contact & List management, consent records, per-Contact GDPR export, and Duplicate a Campaign
  2. Tags and Segments (with live SQL evaluation and Segment-targeted Campaigns)
  3. Built-in address checks, platform file-export importers, optional ZeroBounce Integration, Sample-first sending, and automatic Campaign pause
- **`v0.3.0` — Events, Incoming Webhooks, Transactional Messages, Tracking & Core Automations** _(shipped 2026-12-19)_ 4. Per-link click reporting and guided Tracking Domain CNAME verification + automated TLS (hosted Caddy `on_demand_tls`) 5. Events API, Incoming Webhooks, and Transactional Messages API ([ADR 0025](docs/adr/0025-transactional-messages-validate-synchronously-and-deliver-on-a-priority-queue.md)) 6. Core Automations engine and visual vertical flowchart builder ([ADR 0026](docs/adr/0026-automations-run-as-acyclic-immutable-versions-on-postgres-and-pg-boss.md))
- **`v0.4.0` — Paid Hosted Launch** _(shipped 2026-12-20)_ 7. Priority `pg-boss` queues & sliding-window per-Organization fair Campaign dispatch ([ADR 0027](docs/adr/0027-campaigns-dispatch-in-a-bounded-sliding-window-across-priority-queues.md)) 8. Billing Accounts, Creem billing for Pro/Scale/Agency, monthly send-volume metering, 30-day read-only post-cancellation deletion, and DPA / subprocessor pages ([ADR 0028](docs/adr/0028-hosted-billing-attaches-to-a-billing-account-rather-than-an-organization.md))

### 1. Contact and List management, GDPR & Campaign duplication (`v0.2.0`)

- A page per Contact: edit the email address (rejecting duplicates with 409, keeping Subscriptions/Tags/Opt-out intact), view every Subscription with its status, add to a new List or unsubscribe an active/pending Subscription (never overriding `unsubscribed` or Opt-out), and delete
- Deleting a Contact who has an Opt-out or any `unsubscribed` Subscription leaves a non-removable `unsubscribed` Suppression on the address (so re-adding them can't email them again) and anonymizes `campaign_recipients.email` to `null` while keeping `campaign_totals` and ID-only `delivery_events` intact
- A page per List: rename, counts, its Contacts, and hard delete (refusing with 409 `ListInUse` when referenced by any `scheduled`/`sending`/`paused` Campaign, Segment, or Automation; cascading `campaign_lists` on drafts and past Campaigns)
- Row actions on the Contacts and Lists tables
- Append-only consent records (`contact_consent_events`) and per-Contact GDPR JSON data export
- Duplicate any Campaign into a clean draft

### 2. Tags and Segments (`v0.2.0`)

- Flat Organization-scoped Tags (`tag_…`, case-insensitive unique, up to 500 per Organization and 50 per Contact), bulk tagging, and `tags:read` / `tags:write` API scopes
- Segments (`seg_…`) with a two-level `all`/`any` rule tree (max 25 predicates) compiled to one parameterized SQL query (live evaluation, no materialized cache), supporting email, custom fields, Tags, List Subscriptions, Opt-out, address-check flags, and engagement summary (plus Events in `v0.3.0`), and `segments:read` / `segments:write` scopes
- Segments usable as Campaign targets and exclusions (up to 10 each alongside 20 Lists); every Campaign recipient must have at least one `subscribed` Subscription, and clicking Unsubscribe on a Segment-only Campaign records an Opt-out

### 3. Importers, address checks & deliverability safety nets (`v0.2.0`)

- **File-export importers** (CSV + Mailchimp multi-CSV ZIP) from Mailchimp, Kit, Substack, Sendy and listmonk on top of the staged import pipeline, keeping Subscription status, Tags, custom fields, Opt-outs and Suppressions (optional live-API pulls deferred to P2b)
- **Address checks in our own code**, run on signup forms, imports and the API. Each check is set per Organization (`admin`+ role) to Block, Flag or Off. Flag stores `address_flags` directly on Contacts so Segments filter them cleanly:
  - Syntax: always on
  - Typo suggestion on signup forms (`gmial.com` → "did you mean gmail.com?"): never changes an address silently
  - The domain accepts mail (mail-server lookup through the DNS port, cached per domain during import batches): Block by default
  - Throwaway domains, from a bundled open list refreshed with each release: Block on forms, Flag on imports by default
  - Role addresses (`info@`, `sales@`): Flag by default
  - Never probing a recipient's mail server to test a mailbox. It needs port 25, gets the server's IP blocklisted, and big providers and catch-all domains answer yes to everything
- **Sample first:** Campaign toggle (defaulted ON for newly imported Lists, gated to feedback-capable Providers such as SES) sending a 5% slice (clamped 100–1,000, skipped under 200 recipients) and checking bounces/complaints 30 minutes later before sending the remaining 95%
- **Automatic pause:** pauses any Campaign past 100 sends when complaint rate reaches ≥ 0.2% or hard-bounce rate reaches ≥ 5%, recording `pause_reason`, alerting Organization owners via the System Mailer, and allowing manual resume or cancel
- **Address verification Integration** (optional, the customer's own account, on hosted and self-hosted). The customer pays the vendor directly; Mailquilt never resells credits:
  - Starts with ZeroBounce, behind one port so each further vendor is one adapter
  - Key stored like a Provider Connection: encrypted, write-only, calls through the outbound guard
  - Toggles: use it on imports, signup forms or both; check only addresses never sent to; reuse a result for 90 days (stored on Contacts)
  - Shows how many addresses an import will check before it runs
  - On signup forms, a slow or failing vendor never blocks the signup; the address is checked afterwards
  - The screen says addresses go to the chosen vendor, which is the customer's subprocessor, not Mailquilt's

### 4. Per-link click reporting & Tracking Domain verification (`v0.3.0`)

- Per-link click reporting: record clicked `url` on `delivery_events`, maintain permanent `campaign_link_clicks` (total & unique clicks) + recipient-link dedupe tables, and expose per-link clicks on Campaign reports
- Guided Tracking Domain CNAME verification (`TRACKING_CNAME_TARGET`), 1-click ephemeral Cloudflare DNS CNAME publishing ([ADR 0023](docs/adr/0023-provider-onboarding-uses-least-privilege-discovery-and-ephemeral-dns-writes.md)), verified-domain enforcement on hosted tracking, and secret-gated `/api/internal/tls-allow` endpoint for Caddy `on_demand_tls` on Hetzner

### 5. Events, Incoming Webhooks and Transactional Messages (`v0.3.0`)

- **Events API (`evt_…`):** an app reports what a Contact did (`signed_up`, `order_placed`, etc.) by `contactId` or `email` (auto-creating unknown Contacts with zero List Subscriptions), with optional 24h `idempotencyKey`, bounded JSON properties (max 32 keys, 4 KiB) in monthly-partitioned `contact_events` (`EVENT_RETENTION_MONTHS`), `events:read`/`events:write` scopes, and Segment Event predicates
- **Incoming Webhooks (`whk_…`):** signed endpoints with HMAC-SHA256 presets (Typeform, Tally, Cal.com, Calendly, custom) plus shared-secret header fallback, 24h 5-payload sample capture buffer, and visual JSON-path mapping to Contact upserts, Lists, Tags, or Events with no custom code
- **Transactional Messages API (`trx_…`):** validates synchronously and delivers via the high-priority `send-transactional` queue (`202 Accepted`, optional 24h `Idempotency-Key`), 15-min cached Sending Domain DNS checks, dedicated `defaultForTransactional` Provider Connection, bounce/complaint-only Suppression blocking, SES bounce/complaint feedback matching, and `transactional:send`/`transactional:read` scopes ([ADR 0025](docs/adr/0025-transactional-messages-validate-synchronously-and-deliver-on-a-priority-queue.md))

### 6. Core Automations (`v0.3.0`)

- Acyclic tree/DAG Automations (`aut_…`) with immutable published versions (`auv_…`), structured vertical flowchart visual builder, and `draft`/`active`/`paused`/`archived` states (pausing halts both new Triggers and waiting Runs) ([ADR 0026](docs/adr/0026-automations-run-as-acyclic-immutable-versions-on-postgres-and-pg-boss.md))
- **Triggers:** joined a List, Tag added or removed, field changed, an Event (from the API or an Incoming Webhook), clicked a link (any link or a chosen one), opened — with configurable re-entry (`once` default, `when_not_active`, `always` capped at 10 active concurrent Runs) and a 5-hop cross-Automation loop guard
- **Opens are unreliable as a trigger:** Apple Mail opens every email automatically. The builder warns authors, recommends clicks, and offers "opened, excluding automatic opens" backed by a best-effort `likely_machine_open` heuristic
- **Steps:** send (holding its own content copy and using 15-min cached Sending Domain checks), wait (a duration or until a time via `pg-boss` `startAfter`), branch on a condition (clicked, opened, has a Tag, field value), add or remove a Tag, update a field, exit
- Every Send Step checks consent at send time (Opt-out, Suppression, List Subscription or Event-onboarding zero-Subscription rule), includes `List-Unsubscribe` headers and the postal-address footer, records `automation_deliveries` for SES bounce/click/open tracking, and enforces a unique `(run_id, step_id)` constraint so a Contact never gets the same Send Step twice in one Automation Run
- Counts per Step (`entered`, `waiting`, `sent`, `exited`)

### 7. Paid launch & Cloud fairness (`v0.4.0`)

- Four priority `pg-boss` queues (`send-transactional`, `send-automation`, `send-campaign-scale`, `send-campaign`) and sliding-window Campaign batch dispatch (max 4 in-flight batches per Campaign) for Postgres-only tenant fairness and Scale priority ([ADR 0027](docs/adr/0027-campaigns-dispatch-in-a-bounded-sliding-window-across-priority-queues.md))
- Billing Accounts (`bac_…`) and Creem billing behind a `BillingProvider` port for Starter, Pro, Agency, and Scale (with extra Organizations, +1M burst packs, and +10M volume blocks), cardless 14-day trial (10,000-send cap), instance-admin `beta` status, 7-day `past_due` grace period, and 30-day `read_only` export window before automated deletion ([ADR 0028](docs/adr/0028-hosted-billing-attaches-to-a-billing-account-rather-than-an-organization.md))
- Monthly send-volume metering (`billing_usage_periods`), 80%/100% owner alerts, explicit 1-click Creem upgrade / `+10M block` flow (no silent charges), soft buffers for in-flight Campaigns and Transactional/Automation sends, and one-time admin verification before bursts past 10M/mo
- Data Processing Agreement (`/legal/dpa`) and public Subprocessor List (`/legal/subprocessors`), mirrored in `apps/docs`

---

## P2b: Post-launch expansion

Shipped incrementally after Paid Hosted Launch (`v0.4.0`), in priority order driven by hosted and self-hoster feedback.

### Shipped in `v0.5.0` – `v0.8.1`

- **`v0.5.0` — Bun 1.5 runtime & dual images** _(shipped 2026-12-20)_: migrated `apps/server` and the workspace toolchain to Bun 1.5 with default JIT and opt-in low-RAM `-aot` multi-arch Docker images ([ADR 0029](docs/adr/0029-mailquilt-runs-on-bun-1-5-aot.md)) plus native Bun S3 and `pg-boss` SQL adapters.
- **`v0.6.0` — Native providers, SMTP bounce feedback & BYO verifiers** _(shipped 2026-12-21)_: native Mailgun, Postmark, and SendGrid adapters with bounce/complaint webhooks; three-channel SMTP delivery feedback (sync `5xx` classification, IMAP DSN/ARF polling with opt-in VERP, and signed `POST /api/webhooks/smtp`, [ADR 0030](docs/adr/0030-smtp-delivery-feedback-and-metrics.md)); MillionVerifier and Bouncer BYO address verification; split self-host and hosted Compose overlays.
- **`v0.7.0` — Five-provider System Mailer, onboarding & starter libraries** _(shipped 2026-12-23)_: five-provider System Mailer parity (SMTP, SES, Mailgun, Postmark, SendGrid); top-level `/billing` and `/transactional` workflows; hosted onboarding lifecycle emails with RFC 8058 one-click unsubscribe and one-time 7-day trial extension before first send; `@mailquilt/templates` starter Template browser, Automation starter blueprints, and Automation dry-run simulator.
- **`v0.8.0` — Horizontal scaling, Redis, PgBouncer & metrics** _(shipped 2026-12-24)_: `MAILQUILT_RUNTIME_MODE` (`all`/`api`/`worker`) split, optional `REDIS_URL` backend (atomic rate limiting, Lua `send_slots`, Pub/Sub cache invalidation), PgBouncer (`DATABASE_DIRECT_URL`, `DATABASE_PREPARE=false`) and `compose.cloud.yaml`, async `preparing` snapshotting for Campaigns over 20,000 recipients, OTLP `/v1/metrics` and Bearer-protected Prometheus `GET /api/internal/metrics`, performance budgets, and bounded retention pruning.
- **`v0.8.1` — Local disk image storage & hardening** _(shipped 2026-12-25)_: zero-config local disk image storage for single-node self-hosting with built-in `sync-local-to-s3` migration ([ADR 0031](docs/adr/0031-local-disk-image-storage-for-single-node-self-hosting.md)), plus post-v0.8.0 security, database, billing, runtime, and dashboard hardening.

### Up next in P2b

**Audience**

- Timeline per Contact (every email, open, click, List change and Event)
- Optional live-API importers for Mailchimp, Kit and listmonk
- Additional BYO address verification vendors _(ZeroBounce shipped in `v0.2.0`; MillionVerifier and Bouncer shipped in `v0.6.0`)_

**Content**

- Markdown editor
- Saved blocks; brand kit (logo, colors, fonts)
- Starter Template gallery & Automation blueprints _(shipped in `v0.7.0`: `@mailquilt/templates` split-pane browser for starter Templates and Automation blueprints, plus Automation dry-run simulator)_
- Link checker; size and spam checks
- Public web archive with an RSS feed (rendered on the server so search engines can index it)

**Sending**

- Native Provider adapters with bounce and complaint webhooks: Mailgun, Postmark, and SendGrid _(shipped in `v0.6.0`)_; Resend, Brevo, and more
- Bounce-mailbox polling for plain SMTP _(shipped in `v0.6.0`: sync `5xx` bounce classification, IMAP DSN/ARF polling with opt-in VERP, and signed `POST /api/webhooks/smtp`; [ADR 0030](docs/adr/0030-smtp-delivery-feedback-and-metrics.md))_
- Custom domains for public pages (beyond Tracking Domains)
- Readiness check against the Gmail, Yahoo and Microsoft sender rules before sending
- Automatic UTM tagging; resend to non-openers

**Analytics**

- Filtering out opens and clicks from bots and security scanners
- List growth and engagement dashboards

**Integrations**

- Outbound webhooks: signed, with retries, through the outbound guard that blocks internal networks
- Apps for Zapier, Make, n8n and Activepieces (open source), built on the Events API, Incoming Webhooks and outbound webhooks
- **First native Integrations:**
  - **EmDash** plugin: signup forms, and send a new post as a Campaign
  - **WordPress** plugin: the same
  - **Stripe:** customer sync and purchase Events

**Platform**

- Generated TypeScript SDK (`@mailquilt/sdk`)
- hCaptcha as an alternative to Turnstile
- Organization setting to require two-factor sign-in
- Command palette, keyboard navigation, i18n
- Backup and upgrade guides
- "Mailquilt vs X" comparison pages

---

## P3: Commerce, deliverability and growth

**Exit criteria:** a Shopify or WooCommerce store sends abandoned-cart and post-purchase Automations and sees the revenue each Campaign and Automation brought in, and Mailquilt actively protects deliverability.

### Commerce (first)

Shop owners pay Klaviyo and Omnisend per contact for this, so it fits the one-flat-price pitch. It builds on core Automations from P2.

- **Shopify** and **WooCommerce** Integrations: connect a store, sync customers and orders, consent kept in step with the store
- Automation triggers for cart abandoned, order placed, order fulfilled, first purchase and repeat purchase
- Product blocks in the editor, filled from the store's catalogue
- Revenue per Campaign and per Automation

### Automations, continued

- Date triggers (birthday, anniversary)
- Goals that end an Automation early, and a webhook step
- RSS-to-email

### Sending and deliverability

- A/B tests on subject and content, with an automatic winner
- Warm-up schedules
- Opt-in failover between Provider Connections, only on Provider-level failures and never re-sending to an accepted recipient
- Sending in each recipient's time zone
- Cap on how often a Contact is emailed across Campaigns and Automations
- Automatic cleanup of long-inactive Contacts
- Engagement score per Contact
- Gmail Postmaster Tools data; blocklist monitoring

### Content and growth

- Conditional content
- Popups and landing pages
- Polls and feedback buttons inside emails, with answers saved to the Contact
- Comments on drafts for teams and agencies
- AI writing help (subject lines, rewriting, translation) using an AI key the customer brings, never gated. This builds on the editor's own AI and HTML-import work when it lands

### Integrations

- Websites and CMS: Ghost, Webflow, Framer
- SaaS and auth: Clerk, Supabase, a Better Auth plugin
- Payments: Paddle, Lemon Squeezy, Polar, Creem, Gumroad
- CRM: HubSpot, Pipedrive, Attio
- Analytics: PostHog, Plausible, Google Analytics
- MCP server so AI agents can use Mailquilt

---

## P4: Business and scale

**Exit criteria:** the self-host Business license is on sale and its features work on the Docker image.

- `ee/` (commercial license): white-label, SSO/SAML, full audit log (every change, exportable to a SIEM), advanced roles, approval workflow before sending, and agency-wide governance on top of Billing Accounts ([ADR 0028](docs/adr/0028-hosted-billing-attaches-to-a-billing-account-rather-than-an-organization.md))
- License keys checked through the Merchant of Record, with a generous offline grace period
- Paid external penetration test, once revenue allows

---

## Not planned

- Mailquilt-operated sending ([ADR 0002](docs/adr/0002-customers-bring-their-own-provider.md))
- Paid subscriptions, referral programs, ad network
- D1 or any database other than Postgres ([ADR 0001](docs/adr/0001-postgres-only.md))
- Cloudflare Workers deployment ([ADR 0022](docs/adr/0022-mailquilt-runs-on-docker-and-postgres-only.md))

## Later

Not in P1–P4. Revisit once everything above is handled.

- SMS and WhatsApp, through a provider the customer brings (such as Twilio)
