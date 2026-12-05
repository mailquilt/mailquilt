# Roadmap

Mailquilt ships in four phases. Each phase ends with a demonstrable outcome, written as exit criteria. Capitalized terms are defined in [GLOSSARY.md](GLOSSARY.md). Positioning and pricing are in [docs/product.md](docs/product.md), the technical design in [docs/architecture.md](docs/architecture.md), and the threat model in [docs/security.md](docs/security.md).

| Phase | Goal | Ends with |
| --- | --- | --- |
| **P1: MVP** | Send a real Campaign on Docker and Postgres | Open-source release and a free hosted beta |
| **P2: Replace Sendy, listmonk and Kit** | Everything a switcher needs: importers, Tags, Segments and core Automations | Paid hosted launch, after core Automations |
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
- `SECURITY.md` with private vulnerability reporting, `CONTRIBUTING.md`, code of conduct, CLA bot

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

- Providers: **SES** (API plus SNS webhooks for bounces and complaints), **SMTP** (send only), **Cloudflare Email** (labelled beta)
- Several Provider Connections per Organization, with a default for Campaigns and an override per Campaign (the default for Transactional Messages arrives with the Transactional Messages API in P2)
- Provider credentials encrypted at rest and never returned by the API
- Sending Domain DNS checker for SPF, DKIM, DMARC and return path. A Campaign is blocked on a DKIM failure or missing DMARC record and warned on weaker problems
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

## P2: Replace Sendy, listmonk and Kit

**Exit criteria:** someone on Sendy, listmonk, Mailchimp or Kit can import everything, keep sending through their own Provider, and run their newsletter without missing a feature they relied on, including a welcome series and a follow-up triggered by a click. Paid hosted billing is live.

### Build order

The paid launch comes after core Automations, because "replace Kit" doesn't hold without them. Automations depend on Tags, Events and single-recipient sending, so those come first.

1. Contact and List management
2. Importers and address checks
3. Tags and Segments
4. Events API, incoming webhooks and Transactional Messages
5. Core Automations
6. Paid launch
7. Everything else in P2

### 1. Contact and List management

- A page per Contact: edit the email address, every Subscription with its status, add to a List or unsubscribe, delete
- A page per List: rename, delete, counts, its Contacts
- Row actions on the Contacts and Lists tables
- Deleting a Contact who unsubscribed or has an Opt-out leaves a Suppression on the address, so re-adding them can't email them again

### 2. Importers and address checks

- **Importers** from Mailchimp, Kit, Substack, Sendy and listmonk, keeping Subscription status, Opt-outs and Suppressions
- **Address checks in our own code**, run on signup forms, imports and the API. Each check is set per Organization to Block, Flag or Off. Flag marks the Contact so a Segment can find it:
  - Syntax: always on
  - Typo suggestion on signup forms (`gmial.com` → "did you mean gmail.com?"): never changes an address silently
  - The domain accepts mail (mail-server lookup through the DNS port): Block by default
  - Throwaway domains, from a bundled open list refreshed with each release: Block on forms, Flag on imports by default
  - Role addresses (`info@`, `sales@`): Flag by default
  - Never probing a recipient's mail server to test a mailbox. It needs port 25, gets the server's IP blocklisted, and big providers and catch-all domains answer yes to everything
- **Sample first:** a Campaign to a newly imported List sends to a small slice first and measures bounces before sending the rest
- Automatic pause when complaints approach 0.3% or bounces spike
- **Address verification Integration** (optional, the customer's own account, on hosted and self-hosted). The customer pays the vendor directly; Mailquilt never resells credits:
  - Starts with ZeroBounce, behind one port so each further vendor is one adapter
  - Key stored like a Provider Connection: encrypted, write-only, calls through the outbound guard
  - Toggles: use it on imports, signup forms or both; check only addresses never sent to; reuse a result for 90 days
  - Shows how many addresses an import will check before it runs
  - On signup forms, a slow or failing vendor never blocks the signup; the address is checked afterwards
  - The screen says addresses go to the chosen vendor, which is the customer's subprocessor, not Mailquilt's

### 3. Tags and Segments

- Tags on Contacts
- Segments (rule builder), usable as Campaign targets

### 4. Events, incoming webhooks and Transactional Messages

- **Events API:** an app reports what a Contact did ("signed up", "order placed"), which Automations and Segments can use
- **Incoming webhooks:** any tool that can send a webhook (Typeform, Tally, Calendly, Cal.com…) creates or updates Contacts or records Events, with a field mapping and a signed secret, no custom code
- **Transactional Messages API** with Templates and idempotency keys

### 5. Core Automations

- Visual builder
- **Triggers:** joined a List, Tag added or removed, field changed, an Event (from the API or an incoming webhook), clicked a link (any link or a chosen one), opened
- **Opens are unreliable as a trigger:** Apple Mail opens every email automatically. The builder says so, recommends clicks, and offers "opened, excluding automatic opens" as a best-effort option
- **Steps:** send, wait (a duration or until a time), branch on a condition (clicked, opened, has a Tag, field value), add or remove a Tag, update a field, exit
- Every send step checks the Contact's Subscription, Opt-out and Suppression at the moment it sends, and a Contact never gets the same send step twice in one run through an Automation
- Counts per step (entered, waiting, sent, exited)

### 6. Paid launch

- Creem billing for Pro and Agency, trials, failed-payment handling
- Data processing agreement (DPA) and subprocessor list
- 30-day read-only period after cancellation, then deletion
- `TRADEMARK.md`

### 7. Everything else in P2

**Audience**

- Timeline per Contact (every email, open, click, List change and Event)
- Consent records; GDPR data export and deletion per Contact

**Content**

- Markdown editor
- Saved blocks; brand kit (logo, colors, fonts)
- Starter Template gallery
- Link checker; size and spam checks
- Public web archive with an RSS feed (rendered on the server so search engines can index it)

**Sending**

- Native Provider adapters with bounce and complaint webhooks: Resend, Postmark, Mailgun, SendGrid, Brevo and more
- Bounce-mailbox polling for plain SMTP
- Custom tracking domain setup; custom domains for public pages (reverse proxy with automated TLS on hosted)
- One-click DNS setup when the domain is on Cloudflare
- Readiness check against the Gmail, Yahoo and Microsoft sender rules before sending
- Automatic UTM tagging; resend to non-openers; duplicate a Campaign

**Analytics**

- Click report per link
- Filtering out opens and clicks from bots and security scanners
- List growth and engagement dashboards

**Integrations**

- Outbound webhooks: signed, with retries, through the outbound guard that blocks internal networks
- Apps for Zapier, Make, n8n and Activepieces (open source), built on the Events API, incoming and outbound webhooks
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

- `ee/` (commercial license): white-label, SSO/SAML, full audit log (every change, exportable to a SIEM), advanced roles, approval workflow before sending
- License keys checked through the Merchant of Record, with a generous offline grace period
- Combined billing across an agency's Organizations
- Paid external penetration test, once revenue allows

---

## Not planned

- Mailquilt-operated sending ([ADR 0002](docs/adr/0002-customers-bring-their-own-provider.md))
- Paid subscriptions, referral programs, ad network
- D1 or any database other than Postgres ([ADR 0001](docs/adr/0001-postgres-only.md))
- Cloudflare Workers deployment ([ADR 0022](docs/adr/0022-mailquilt-runs-on-docker-and-postgres-only.md))
- Usage telemetry from self-hosted installs

## Later

Not in P1–P4. Revisit once everything above is handled.

- SMS and WhatsApp, through a provider the customer brings (such as Twilio)
