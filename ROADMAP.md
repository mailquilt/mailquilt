# Roadmap

Mailquilt ships in four phases. Each phase ends with a demonstrable outcome, written as exit criteria. Capitalized terms are defined in [GLOSSARY.md](GLOSSARY.md). Positioning and pricing are in [docs/product.md](docs/product.md), the technical design in [docs/architecture.md](docs/architecture.md), and the threat model in [docs/security.md](docs/security.md).

| Phase | Goal | Ends with |
| --- | --- | --- |
| **P1: MVP** _(shipped in `v0.1.0`)_ | Send a real Campaign on Docker and Postgres | Open-source release (`v0.1.0`) |
| **P2 Core: Replace Sendy, listmonk and Kit** _(shipped in `v0.2.0` – `v0.4.0`)_ | Everything a switcher needs: Contact/List management, Tags, Segments, importers, Events, Transactional Messages, Core Automations, and Cloud billing foundations | Full core feature parity (`v0.4.0`) |
| **P2b: Anti-switch-back, studio UX, integrations & Agency readiness** _(Waves 1–3 + Studio → `v1.0.0`)_ | Remove Day-1 blockers, eliminate SES lock-in, ship MCP/CLI, deliver a writing-first Campaign studio & SaaS UX, ship Agency multi-org workflows, and clear EU Cloud & marketing GA gates | **Mailquilt Cloud general availability (`v1.0.0`)** |
| **P3: Commerce, forms, deliverability & inbound** | Visual forms/popups, WooCommerce-first Commerce (then Shopify), Deliverability v2, BYO Inbound Reply Intelligence, and B2B Account Objects | Store revenue attribution, visual lead capture & active reputation protection |
| **P4: Business and scale** | `ee/` governance features, offline license keys, Enterprise VPC & OEM licensing | Self-host `ee/` Business & Agency licenses on sale |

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

- Providers: **SES** (API plus SNS webhooks for bounces and complaints), **SMTP** (send only, with one-click presets including Postmark, Mailgun, Resend, Brevo, SendGrid, Cloudflare Email for transactional sending, and Microsoft 365)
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

**Exit criteria:** someone on Sendy, listmonk, Mailchimp or Kit can import everything, keep sending through their own Provider, and run their newsletter without missing a feature they relied on, including a welcome series and a follow-up triggered by a click. Paid hosted billing foundations are live.

### Build order and minor releases

P2 Core shipped in three incremental minor releases:

- **`v0.2.0` — Audience, Tags, Segments & Switcher Imports** _(shipped 2026-12-19)_
  1. Contact & List management, consent records, per-Contact GDPR export, and Duplicate a Campaign
  2. Tags and Segments (with live SQL evaluation and Segment-targeted Campaigns)
  3. Built-in address checks, platform file-export importers, optional ZeroBounce Integration, Sample-first sending, and automatic Campaign pause
- **`v0.3.0` — Events, Incoming Webhooks, Transactional Messages, Tracking & Core Automations** _(shipped 2026-12-19)_ 4. Per-link click reporting and guided Tracking Domain CNAME verification + automated TLS (hosted Caddy `on_demand_tls`) 5. Events API, Incoming Webhooks, and Transactional Messages API ([ADR 0025](docs/adr/0025-transactional-messages-validate-synchronously-and-deliver-on-a-priority-queue.md)) 6. Core Automations engine and visual vertical flowchart builder ([ADR 0026](docs/adr/0026-automations-run-as-acyclic-immutable-versions-on-postgres-and-pg-boss.md))
- **`v0.4.0` — Cloud Billing Foundations & Fairness** _(shipped 2026-12-20)_ 7. Priority `pg-boss` queues & sliding-window per-Organization fair Campaign dispatch ([ADR 0027](docs/adr/0027-campaigns-dispatch-in-a-bounded-sliding-window-across-priority-queues.md)) 8. Billing Accounts, Creem billing for Starter/Pro/Agency/Scale, monthly send-volume metering, 30-day read-only post-cancellation deletion, and DPA / subprocessor pages ([ADR 0028](docs/adr/0028-hosted-billing-attaches-to-a-billing-account-rather-than-an-organization.md))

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
- **Automatic pause:** pauses any Campaign past 100 sends when complaint or hard-bounce rates cross the guardrail ceiling, recording `pause_reason`, alerting Organization owners via the System Mailer, and allowing manual resume or cancel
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

### 7. Cloud billing foundations & fairness (`v0.4.0`)

- Four priority `pg-boss` queues (`send-transactional`, `send-automation`, `send-campaign-scale`, `send-campaign`) and sliding-window Campaign batch dispatch (max 4 in-flight batches per Campaign) for Postgres-only tenant fairness and Scale priority ([ADR 0027](docs/adr/0027-campaigns-dispatch-in-a-bounded-sliding-window-across-priority-queues.md))
- Billing Accounts (`bac_…`) and Creem billing behind a `BillingProvider` port for Starter, Pro, Agency, and Scale (with extra Organizations, +1M burst packs, and +10M volume blocks), cardless 14-day trial (10,000-send cap), instance-admin `beta` status, 7-day `past_due` grace period, and 30-day `read_only` export window before automated deletion ([ADR 0028](docs/adr/0028-hosted-billing-attaches-to-a-billing-account-rather-than-an-organization.md))
- Monthly send-volume metering (`billing_usage_periods`), 80%/100% owner alerts, explicit 1-click Creem upgrade / `+1M burst` / `+10M block` flow (no silent charges), soft buffers for in-flight Campaigns and Transactional/Automation sends, and one-time admin verification before bursts past 10M/mo
- Data Processing Agreement (`/legal/dpa`) and public Subprocessor List (`/legal/subprocessors`), mirrored in `apps/docs`

---

## P2b: Anti-switch-back, studio UX, integrations & Agency readiness (`v0.5.0` – `v1.0.0`)

**Exit criteria:** Day-1 deliverability, content, i18n, bot-click, and automation dealbreakers are resolved; zero-sandbox and EU-sovereign providers eliminate SES lock-in; MCP/CLI, transactional parity, a writing-first Campaign studio with full editor integration, SaaS billing sync, human-click A/B testing, and Agency multi-org workflows are live; and EU Cloud sovereignty plus the marketing/SEO/utility site relaunch are complete — unlocking **Mailquilt Cloud general availability (`v1.0.0`)**.

### Shipped in `v0.5.0` – `v0.9.0`

- **`v0.5.0` — Bun 1.5 runtime & dual images** _(shipped 2026-12-20)_: migrated `apps/server` and the workspace toolchain to Bun 1.5 with default JIT and opt-in low-RAM `-aot` multi-arch Docker images ([ADR 0029](docs/adr/0029-mailquilt-runs-on-bun-1-5-aot.md)) plus native Bun S3 and `pg-boss` SQL adapters.
- **`v0.6.0` — Native providers, SMTP bounce feedback & BYO verifiers** _(shipped 2026-12-21)_: native Mailgun, Postmark, and SendGrid adapters with bounce/complaint webhooks; three-channel SMTP delivery feedback (sync `5xx` classification, IMAP DSN/ARF polling with opt-in VERP, and signed `POST /api/webhooks/smtp`, [ADR 0030](docs/adr/0030-smtp-delivery-feedback-and-metrics.md)); MillionVerifier and Bouncer BYO address verification; split self-host and hosted Compose overlays.
- **`v0.7.0` — Five-provider System Mailer, onboarding & starter libraries** _(shipped 2026-12-23)_: five-provider System Mailer parity (SMTP, SES, Mailgun, Postmark, SendGrid); top-level `/billing` and `/transactional` workflows; hosted onboarding lifecycle emails with RFC 8058 one-click unsubscribe and one-time 7-day trial extension before first send; `@mailquilt/templates` starter Template browser, Automation starter blueprints, and Automation dry-run simulator.
- **`v0.8.0` — Horizontal scaling, Redis, PgBouncer & metrics** _(shipped 2026-12-24)_: `MAILQUILT_RUNTIME_MODE` (`all`/`api`/`worker`) split, optional `REDIS_URL` backend (atomic rate limiting, Lua `send_slots`, Pub/Sub cache invalidation), PgBouncer (`DATABASE_DIRECT_URL`, `DATABASE_PREPARE=false`) and `compose.cloud.yaml`, async `preparing` snapshotting for Campaigns over 20,000 recipients, OTLP `/v1/metrics` and Bearer-protected Prometheus `GET /api/internal/metrics`, performance budgets, and bounded retention pruning.
- **`v0.8.1` — Local disk image storage & hardening** _(shipped 2026-12-25)_: zero-config local disk image storage for single-node self-hosting with built-in `sync-local-to-s3` migration ([ADR 0031](docs/adr/0031-local-disk-image-storage-for-single-node-self-hosting.md)), plus post-v0.8.0 security, database, billing, runtime, and dashboard hardening.
- **`v0.9.0` — Wave 1: Anti-switch-back & Day-1 dealbreakers** _(shipped 2026-12-26)_: `2.0%` hard-bounce / `0.08%` complaint auto-pause, per-mailbox-provider deliverability breakdown (`gmail`, `outlook`, `yahoo`, `apple`, `other`), deterministic RFC 2919 `List-Id` headers, SPF bulk warnings, Cloudflare Email transactional-only notices, fast-ack `webhook-feedback` queue + SES `EnforcementStatus` polling + guided bounce-loop preflight + SES readiness audit ([ADR 0032](docs/adr/0032-fast-ack-provider-webhooks-ses-health-polling-and-bounce-preflight.md)), lifted content limits + 102 KiB Gmail clip meter + `preheader` + Apple Intelligence lint, 50 recipient locales with RTL and customizable legal footer (`§ 5 DDG`), Signup Form v2 with self-hosted ALTCHA and immutable `consent_artifacts` ([ADR 0033](docs/adr/0033-signup-form-v2-self-hosted-altcha-and-consent-artifacts.md)), per-event NHI bot-click classifier & Verified Human CTR ([ADR 0034](docs/adr/0034-per-event-nhi-click-classification-and-verified-human-ctr.md)), Automations v2 (`event.*` merge tags, execution-scoped `wait_for_event`, `Exit-on-Event` Goals, `add_to_list`/`remove_from_list`, `ab_split`; [ADR 0035](docs/adr/0035-automations-v2-event-waits-exit-goals-and-steps.md)), Segments v2 (Campaign-activity and Contact date predicates), and updated Cloud pricing tiers with `+1M` burst packs.

### Wave 2 — EU/zero-sandbox providers, developer/AI wedge & transactional parity (`v0.10.0`)

- **Native EU-sovereign dual-stream Provider & warm-up:** first-class adapter with separate Broadcast and Transactional routes plus signed bounce/complaint webhooks for **Lettermint** (100% EU, ISO 27001), transactional-only guidance on Cloudflare Email, Resend, and Brevo SMTP presets, plus **progressive multi-day domain/IP warm-up send ramps** so migrated lists never burn fresh domains in week one
- **Events, timelines & ecosystem:** unified **per-Contact activity timeline**, **signed Outbound Webhooks** (with retries through the outbound guard), a **Webhook Delivery & Failed-Job Inspection / 1-Click Retry UI** (for incoming/outbound webhooks and stalled batches), Segment-compatible `/identify` + `/track` aliases, optional live-API importers (Mailchimp, Kit, listmonk), **Zapier, Make, n8n, and Activepieces** connectors, and **EmDash, WordPress, and Stripe** Integrations
- **Developer & AI distribution (moved up from P3):**
  - **Remote OAuth (CIMD) MCP Server (`/mcp`, stateless Streamable HTTP)** with progressive discovery, composite tools (`diagnose_delivery`, `preflight_campaign`), read-only defaults, and mandatory human approval gates before bulk sends or workflow activation (not a 1:1 200-endpoint wrapper)
  - Official single-binary **`mailquilt` CLI** (`templates push/pull` GitOps with optimistic locking, local `webhooks listen`, `agent-context`), **`mailquilt-skills`**, and generated TypeScript SDK (**`@mailquilt/sdk`**)
- **Transactional production parity & content depth:**
  - **Transactional:** binary attachments + inline CID images, `cc`/`bcc`, custom headers (`In-Reply-To`, `References`, `X-Entity-Ref-ID` anti-threading), batch and scheduled transactional sends (update/cancel), **configurable `0–365 day` message-body retention & immediate redact-on-delivery** (wiping plaintext `html`/`text` after provider handoff for OTPs, password resets, and HIPAA PHI), Sandbox/dry-run mode + 1-click failed-send replay, and a **drop-in SMTP Relay endpoint**
  - **Templates & content:** **Draft vs. Published template versioning** with rollback and required-variable validation, **safe bounded Liquid-subset conditionals, repeating loops (`{% for item in items %}`), and date/currency formatters**, **automatic image compression and resizing on upload** (cutting SES `$0.12/GB` payload bloat and mobile load times), Markdown editor, saved blocks, brand kit, link/size/spam checker, automatic UTM tagging, list growth & engagement dashboards, and a server-rendered **public web archive with RSS**
- **Self-hosted packaging & migration guides:** official 1-click templates for **Coolify, Dokploy, Cloudron, Railway, and PikaPods**; **Klaviyo, Beehiiv, and Brevo** contact/suppression importers plus an **HTML/MJML template migration importer**; migration guides/importers for **Mailchimp (post-Bending Spoons)**, **Dittofeed Cloud**, and **AWS Pinpoint**; `llms.txt`, `/pricing.md`, and "Mailquilt vs X" comparison pages

### Studio & SaaS UX (`v0.11.0`)

- **Writing-first Campaign Studio:** add native visual document (`BlocksDocument`) authoring to Campaigns alongside Markdown and HTML, embedding `<mailquilt-editor>` directly into Campaign creation and editing (defaulting to the distraction-free `simple` writing sheet with 1-click switching to full `studio`, Markdown, or HTML, inline Subject + Preheader bar, and automatic draft autosave), while moving Audience, From, Delivery/Warm-up, UTM, and Preflight controls into a calm Settings drawer / Review & Send flow
- **Full `@mailquilt/editor` capability integration:** auto-apply Organization Brand Kit defaults to new visual Templates and Campaigns and wire `<mailquilt-editor>`'s `brand` Check Mode guardrails (with 1-click undoable fixes), `savedRows` / `saveRow` / `updateSyncedRow` synced visual blocks, `personas` / `sendTest` / `compatibility` / `checkLinks` in Check Mode, and an optional **BYO-API-key AI writing assistant** (OpenAI, Anthropic, or Gemini) wired to the editor's `ai` inline-diff review
- **60-second onboarding, calm navigation & Command Palette:** let brand-new Organizations author and live-preview a branded starter email before configuring Providers or DNS (gating Provider/DNS readiness at send time and surfacing fast-start zero-sandbox providers alongside Amazon SES), ship the **`Cmd/Ctrl+K` Command Palette & keyboard navigation**, streamline daily sidebar ergonomics, and add slide-over quick-inspect drawers for Contacts
- **Native 1-click Stripe & SaaS billing sync:** first-class native billing integration (starting with Stripe, extensible to Creem, Paddle, and Polar) syncing customers, trial/plan/MRR custom fields, and lifecycle Events (`trial_started`, `subscription_created`, `payment_failed`, `subscription_canceled`) alongside ready-to-activate SaaS Automation blueprints (Trial onboarding, Failed-payment dunning, Churn win-back)
- **Campaign A/B testing (Verified Human Clicks):** split-test subject lines, preheaders, and content variants on a configurable test slice with automatic winner selection powered by Verified Human CTR (immune to Apple MPP opens and security-scanner bots)

### Wave 3 — Agency (`v0.12.0`), Privacy (`v0.13.0`), Retention & i18n (`v0.14.0`) & Cloud GA (`v1.0.0`)

- **Agency Multi-Org Suite (`v0.12.0`):**
  - **AWS SES Tenant Isolation** (`TenantName` / `X-SES-TENANT`, per-tenant suppressions, and EventBridge `SendingStatusAggregate`) so one client list never jeopardizes sibling client Orgs
  - **Unified Multi-Org Health Dashboard** across a Billing Account (bounce/complaint rates, DNS/DMARC status, paused campaigns, configurable per-Org send caps)
  - **Zero-Seat Client Proofing & Sign-Off Links** (passwordless preview, canvas-anchored `comments` wired through `<mailquilt-editor>`, numbered versions, immutable timestamped sign-off invalidated on edit) and **Shareable Live Campaign Report Links**
  - **Cross-Org Blueprint & Template Cloning** (cloned Automations default to Draft; locked header/footer/legal brand regions enforced via `<mailquilt-editor>` `canLock` / `canUnlock` and server validation), **first-class Multilingual Template & Campaign Variants** (one Campaign auto-selecting each Contact's locale), and **1-Click Org Ownership Transfer**
- **Global privacy & statutory compliance (`v0.13.0`):**
  - **Per-contact default-off tracking** (`open_pixel_allowed` / `click_profiling_allowed` for Quebec Law 25 § 8.1 and French CNIL), **CASL implied-consent expiry timers** (2y purchase / 6m inquiry), **configurable `≥ 1 year` security/processing log retention** (India DPDPA Rule 6 ahead of May 13, 2027) + extensible **DPDPA Rule 4 Consent Manager** withdrawal webhook, **keyed-hash opt-out retention** across GDPR deletion, and **downstream BYO-provider suppression sync**
  - Organization setting to require 2FA and hCaptcha option alongside self-hosted ALTCHA
- **Preference retention, custom public domains & dashboard i18n (`v0.14.0`):**
  - **Preference Center retention:** **Snooze ("Pause emails for 30 days")**, topic/frequency controls, **1-click Link Triggers**, **Lead Magnet delivery** on DOI confirmation, **custom domains for public pages**, and **Automated Sunset / Inactive Cleanup** (protects senders from Gmail Manage Subscriptions spam spikes)
  - Dashboard UI internationalization (`apps/dashboard`) and backup/upgrade guides
- **Cloud GA launch gate, marketing site, SEO & free utilities (`v1.0.0`):**
  - **Cloud-first positioning & hosted UI refresh:** refresh `/`, `/pricing`, and hosted `AuthLayout` (zero open-source/GitHub exit ramps on hosted Cloud surfaces, natural customer language, fresh light/dark dashboard screenshots across Writing Studio, Automations, Verified Human Deliverability, Transactional + MCP, and Agency Multi-Org, tabbed developer code block, 3-path ICP router, `editor.mailquilt.com` cross-links, multi-column footer, multi-provider cost calculator, accurate multi-`Offer` JSON-LD pricing schema, updated `/llms.txt`, and `/agent-onboarding.md`)
  - **Owned product, trust & comparison pages:** add `/transactional`, `/automations`, `/deliverability`, `/mcp`, `/eu`, `/self-host`, `/templates` (public `@mailquilt/templates` gallery), `/changelog` (with RSS), `/security`, and `/about`, plus factual comparison pages for Audienceful, Loops, Resend, Bento, Buttondown, Sequenzy, Customer.io, Postmark, and Brevo alongside existing comparisons
  - **Free interactive tools & search indexation:** launch `/tools/dns-check` (SPF/DKIM/DMARC & bulk-sender readiness), `/tools/gmail-clip-checker` (102 KiB clip + Apple Intelligence preview lint), and `/tools/email-cost-calculator`, add IndexNow deployment pings (Bing/Copilot/ChatGPT Search) alongside Google Search Console & Brave Search verification, and add optional self-reported signup attribution on hosted Cloud
  - **Hosted Cloud trial anti-abuse & EU Cloud sovereignty:** per-form list-bombing velocity circuit-breakers, trial link/image reputation checks, super-admin abuse triage signals, EU Cloud infrastructure cutover (**Hetzner Object Storage** EU S3, **PostHog EU** or disabled on Cloud, self-hosted ALTCHA), curated EU/open-source/MCP/PaaS directory submissions (`european-alternatives.eu`, `euvetted.com`, `AlternativeTo`, `G2`, `Capterra`, `awesome-selfhosted`, MCP registries), original first-party research articles on `/blog`, and YouTube walkthroughs

---

## P3: Forms, Commerce, Deliverability v2 & Inbound (`v1.1.0` – `v1.3.0`)

**Exit criteria:** teams design visual forms and popups natively (`v1.1.0`), a WooCommerce or Shopify store sends abandoned-cart and post-purchase Automations with unique dynamic coupons and honest revenue attribution (`v1.2.0`), and Mailquilt actively monitors deliverability across Gmail/Microsoft/BIMI while BYO inbound replies power reply-aware Automations (`v1.3.0`).

### Visual forms, popups & native connectors (`v1.1.0`)

- Visual **Form, Popup, Slide-In & Landing Page designer** on top of Signup Form v2; polls and feedback buttons inside emails (answers saved to Contact) _(BYO-key AI writing/translation moved earlier to `v0.11.0`)_
- Native 1-click Integrations with dedicated `/integrations/*` pages: Websites & CMS (Webflow, Framer, WordPress, Ghost), Auth/SaaS (Clerk, Supabase, Better Auth plugin), Payments (Creem, Paddle, Lemon Squeezy, Polar, Gumroad — extending `v0.11.0` Stripe sync), CRM (HubSpot, Pipedrive, Attio), Analytics (PostHog, Plausible, Google Analytics)

### Commerce — WooCommerce first, then Shopify (`v1.2.0`)

- **WooCommerce (HPOS-native plugin) first**, targeting scaling stores outgrowing FluentCRM/WP-Cron, followed by **Shopify**: connect a store, sync customers, products, and orders, and keep consent in step with the store
- Automation triggers for browse abandoned, cart abandoned, checkout abandoned, order placed, order fulfilled, first purchase, and repeat purchase (with persistent multi-item cart-restore links)
- **Unique single-use dynamic coupon pools** (auto-replenished per store API, expiry/min-spend rules, auto-apply checkout URLs)
- Live **product catalogue blocks** in the editor (pricing, images, in-stock guards)
- **Honest Click-Only + Native Holdout Control-Group Revenue Attribution** per Campaign and Automation (never inflated by Apple MPP fake opens)
- **BYO-SMS Automation webhook step** (customer-owned Twilio, Vonage, or Sinch credentials) for unified Email + SMS journeys without Mailquilt absorbing 10DLC telecom compliance

### Deliverability v2, BYO Inbound & B2B (`v1.3.0`)

- **Google Postmaster Tools v2 API** (`getComplianceStatus` + `DeliverabilityStatusVerdict`, guarding against `USER_FEEDBACK_LOW` and the `0.00%` spam-folder illusion)
- **Microsoft SNDS / JMRP 2026 support:** opaque campaign/delivery attribution IDs in custom headers / `Message-ID` for stripped JMRP ARF reports
- **BIMI (VMC/CMC) DNS + SVG Tiny PS validator** alongside a free **Apple Business Connect ("Branded Mail")** setup guide
- **Opt-in Provider failover** (Provider-level failures only; never double-sending accepted recipients), **recipient time-zone sending**, **cross-Campaign/Automation frequency capping**, **engagement scoring**, and **blocklist monitoring** _(Campaign A/B testing moved earlier to `v0.11.0`)_
- **BYO Inbound Email & Reply Intelligence (100% ADR 0002 compliant):** ingest inbound webhooks from Cloudflare Email Routing Workers, SES Inbound, Postmark Inbound, Mailgun Routes, and Lettermint Inbound preserving `Message-ID`, `In-Reply-To`, `References`, and signed attachment URLs — unlocking **`exit_on_reply` Automations**, **Reply-Rate tracking**, and **Inbound JSON Webhooks**
- **First-class B2B Accounts / Company Objects:** optional `accounts` + many-to-many `contact_accounts` roles with account-level triggers and `{{ account.* }}` merge context
- Date triggers (birthday, anniversary), generic webhook Action step, and RSS-to-email

---

## P4: Business and scale (`v1.4.0`)

**Exit criteria:** commercial `ee/` licenses (Business, Agency, Enterprise VPC) and separate OEM AGPL buyout licensing are on sale and verified on the Docker image with offline license keys.

- **`ee/` (commercial license, offline signed keys with graceful degradation — zero phone-home, core sending never stops on expiry):** end-to-end white-label (custom agency domain, branded login, tracking, and public pages), SSO (SAML 2.0 / OIDC) & SCIM provisioning, immutable SIEM-exportable audit log, granular RBAC, formal multi-step approval workflow, agency billing/rebilling exports, and Enterprise VPC / Commercial OEM AGPL exemption licensing
- Paid external penetration test, automated SAST/AI-code security hardening, and ISO 27001 / SOC 2 Type II certification sequenced once Cloud ARR justifies audit spend (~$250k–$400k ARR)

---

## Not planned

- Mailquilt-operated sending ([ADR 0002](docs/adr/0002-customers-bring-their-own-provider.md))
- Paid subscriptions, referral programs, ad network
- D1 or any database other than Postgres ([ADR 0001](docs/adr/0001-postgres-only.md))
- Cloudflare Workers deployment ([ADR 0022](docs/adr/0022-mailquilt-runs-on-docker-and-postgres-only.md))

## Later

Not in P1–P4. Revisit once everything above is handled.

- Native first-party SMS and WhatsApp channel management beyond Phase 3's BYO-SMS webhook step
- Optional Mailquilt-managed sending alongside permanent $0-markup BYO (revisit [ADR 0002](docs/adr/0002-customers-bring-their-own-provider.md) only after P1–P4 based on live Cloud onboarding telemetry, using prepaid credits and strict per-tenant isolation)
