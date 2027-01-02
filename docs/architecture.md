# Architecture

How Mailquilt is built to run on Docker (Bun 1.5 — JIT default, opt-in AOT) with Postgres and local disk or S3-compatible image storage ([ADR 0022](adr/0022-mailquilt-runs-on-docker-and-postgres-only.md), [ADR 0029](adr/0029-mailquilt-runs-on-bun-1-5-aot.md), [ADR 0031](adr/0031-local-disk-image-storage-for-single-node-self-hosting.md)). Capitalized terms are defined in [GLOSSARY.md](../GLOSSARY.md). Decisions with lasting trade-offs are in [docs/adr](adr/).

This is Mailquilt's current `v0.13.0` architecture across single-node self-hosted installs and horizontally scaled Cloud stacks. Where a part isn't built yet, it says **planned**.

## Deployment

| Component | Docker (Coolify or any container host) |
| --- | --- |
| Entry app | `apps/server` (Bun 1.5 — JIT default on Alpine, or opt-in `-aot` single binary, [ADR 0029](adr/0029-mailquilt-runs-on-bun-1-5-aot.md)); `MAILQUILT_RUNTIME_MODE` selects `all` (default single-process), `api` (HTTP + enqueue-only `pg-boss`), or `worker` (queue workers + rate-limit pruner + minimal `/health` and `/api/internal/metrics` probe server) |
| Database | Postgres (in `compose.yaml`, or managed Postgres); `compose.cloud.yaml` adds transaction-mode PgBouncer (`DATABASE_PREPARE=false`) with `DATABASE_DIRECT_URL` routing boot migrations, `pg-boss` `LISTEN`/`NOTIFY`, reindexing, and partition maintenance directly to Postgres |
| Storage | S3-compatible object storage (AWS S3, Cloudflare R2, MinIO) via `S3_*`, or automatic local disk volume (`/var/lib/mailquilt/storage` / `STORAGE_LOCAL_DIR`) on single-node self-hosted installs ([ADR 0031](adr/0031-local-disk-image-storage-for-single-node-self-hosting.md)) |
| Queue | `pg-boss` on Postgres ([ADR 0014](adr/0014-queued-work-acts-in-the-organization-its-message-names.md)) |
| Scheduler | `pg-boss` jobs with `startAfter` ([ADR 0017](adr/0017-a-scheduled-campaign-starts-from-a-delayed-queue-message.md)) |
| Rate limiting & caching | Postgres counters by default; optional Valkey/Redis backend via `REDIS_URL` (in `compose.cloud.yaml`) for multi-replica atomic rate limiting (`RATE_LIMITER_BACKEND`), Lua `send_slots` pacing (with Postgres fallback), and Pub/Sub cache invalidation for public images, Tracking Domains, and per-Organization suppression hash keys |
| DNS for Sending Domain checks | Node's resolver using the system's name servers, or `DNS_SERVERS` ([ADR 0020](adr/0020-sending-domains-are-checked-through-effects-dns-just-before-a-send.md)) |
| Inbound bounces | SES through SNS webhooks (#19, [ADR 0019](adr/0019-a-provider-webhook-url-carries-a-signed-token-naming-its-connection.md)); Mailgun, Postmark, and SendGrid webhooks; SMTP via sync `5xx` classification, IMAP DSN/ARF polling (`poll-smtp-bounces` / `schedule-smtp-bounce-polls`), and signed `POST /api/webhooks/smtp` ([ADR 0030](adr/0030-smtp-delivery-feedback-and-metrics.md)) |
| Migrations | Run on boot behind a Postgres advisory lock |

`apps/server` serves the JSON API, the public pages, and the dashboard's static files. For single-node self-hosting, [compose.yaml](../compose.yaml) holds only the app (with its local image storage volume) and Postgres; for multi-replica deployments, [compose.cloud.yaml](../compose.cloud.yaml) splits `api` and `worker` services alongside PgBouncer, Valkey, and Postgres.

## Packages

| Package | Holds | Depends on |
| --- | --- | --- |
| `domain` | Schemas, branded and prefixed IDs, domain errors. No input or output | — |
| `contract` | Effect `HttpApi` groups; the single public contract and the source of the OpenAPI spec and the dashboard's typed client | `domain` |
| `core` | Use cases, written only against ports (Effect services) | `domain`, `@mailquilt/core` for visual Template validation, `html-to-text` for a Campaign's plain-text part, and `jpeg-js` + `node:zlib` for uploaded image optimization |
| `api` | `HttpApi` handlers: each endpoint calls a `core` use case. Better Auth behind our allow list ([ADR 0005](adr/0005-better-auth-runs-per-request-on-the-sql-client.md)). One `ApiLive` Layer that every entry app serves | `domain`, `contract`, `core` |
| `db` | Drizzle Postgres schema, migrations, repository implementations | `domain`, ports in `core` |
| `providers` | One adapter per Provider, implementing its Provider port from `core`: SMTP through Nodemailer (with sync `5xx` `SendBounced` classification), a zero-dependency Bun-native RFC 3501 IMAP client (`EXAMINE` and bounded `BODY.PEEK`), SES through `node:crypto` SigV4 signing and Effect's `HttpClient`, and native REST adapters. Use cases reach them through `sendThrough` ([ADR 0015](adr/0015-use-cases-send-through-a-provider-connection-with-one-function.md)). Provider bounces and complaints arrive through verified webhooks or IMAP polling ([ADR 0019](adr/0019-a-provider-webhook-url-carries-a-signed-token-naming-its-connection.md), [ADR 0030](adr/0030-smtp-delivery-feedback-and-metrics.md)) | `domain`, ports in `core` |
| `runtime-node` | Layers for each runtime port (Postgres, `pg-boss`, DNS, S3/local storage, providers) | `domain`, ports in `core`, `db`, `providers` |

Apps only assemble Layers. `apps/server` builds one Postgres pool per process and provides every port as a request requirement of `ApiLive` via `HttpRouter.provideRequest` ([ADR 0003](adr/0003-ports-are-provided-per-request.md), [ADR 0022](adr/0022-mailquilt-runs-on-docker-and-postgres-only.md)). Since `v0.8.0`, Better Auth is hoisted to a server-level `BetterAuthLive` singleton sharing the process `SqlClient` rather than constructed per request (superseding the per-request construction in [ADR 0005](adr/0005-better-auth-runs-per-request-on-the-sql-client.md)).

## Data

- **Postgres only** ([ADR 0001](adr/0001-postgres-only.md)), through Drizzle 1.0's Effect integration (`drizzle-orm/effect-postgres`).
- **IDs:** a type prefix plus a UUIDv7 in the TypeID format, for example `org_01h455vb4pex5vsknk084sn02q` for an Organization and `cmp_…` for a Campaign ([ADR 0006](adr/0006-ids-follow-the-typeid-format.md)). They are part of the public API and never change format.
- **Tenant isolation:** endpoints for one Organization's data name it in the path (`/api/organizations/:organizationId/…`). `asMemberOf` checks membership and the endpoint's required role (`member`, `admin`, or `owner`) on every request and provides `CurrentOrganization`, which every repository method for tenant data requires, so no such query runs without one ([ADR 0007](adr/0007-tenant-endpoints-name-the-organization-in-the-path.md)). The exceptions are unsubscribe (`/unsubscribe`), preferences (`/preferences`), and double opt-in confirmation (`/confirm`), which have no session, and Organization invitation preview, one-step new-account accept, and token accept (`/api/invitations/preview`, `/api/invitations/accept-new-account`, `/api/invitations/accept`), which carry a 7-day signed token naming only the invitation ID (accept requires a signed-in account whose email matches, while accept-new-account binds the new verified account to the invitation's email, refuses existing verified accounts with 409, and immediately consumes the token). Signed-in verified users can also list and accept their own pending invitations in-app (`/api/invitations/pending`, `/api/invitations/pending/:invitationId/accept`). An unsubscribe token names the Organization, Campaign and Contact, and changes only that Contact's Subscriptions to the Campaign's Lists and their Opt-out. A preferences token names the Organization and Contact, and changes only that Contact's existing Subscriptions and their Opt-out. A confirmation token names the Organization, List and Contact, expires after 7 days, and confirms only a pending Subscription ([ADR 0016](adr/0016-links-in-emails-carry-tokens-signed-with-keys-derived-from-encryption-keys.md)). A CI test suite tries to read across Organizations, including through unsubscribe, preferences and confirmation links.
- **Paging:** collections that grow with an Organization's audience, such as Contacts, come a page at a time, newest first, with IDs as the cursors and a total ([ADR 0008](adr/0008-long-collections-are-paged-by-id.md)).
- **Delivery events:** one table partitioned by month. A daily scheduled job creates future partitions and drops monthly partitions older than `EVENT_RETENTION_MONTHS` (13 months by default, or `forever` to keep them all). Drizzle can't declare partitioned tables, so that migration is written by hand.
- **Campaign totals, per-link click summaries, and Contact engagement summaries** (last sent, opened, clicked, and verified-human `last_human_clicked_at` / `last_human_opened_at`; counts) are stored in separate tables (`campaign_totals`, `campaign_link_clicks`, `contact_engagement`) and outlive raw events, backing Automated Sunset Policies without letting Apple MPP or bot opens keep inactive addresses active.
- **Bulk writes are set-based**, never one query per Contact.
- **Migrations are expand-then-contract:** add in one release, remove in a later one.
- **Paired nullable columns and FK indexes:** every paired nullable column set ships with a `CHECK ((a IS NULL) = (b IS NULL))` constraint, and every `ON DELETE CASCADE` or `ON DELETE SET NULL` foreign key ships with a non-partial leading index in the same migration.

## Sending pipeline (outline)

Today a Campaign is sent now, or at a time a member schedules in a time zone they choose, once each, to the Contacts subscribed to any of its Lists (or matching targeted Segments), except anyone on a List or Segment it leaves out, with an Opt-out or with a Suppressed address, in batches through its Provider Connection. Members see how many it reaches before sending. Members add and remove Suppressions by hand; SES's bounces and complaints add them through SNS (#19). Members can pause, resume and cancel it while it sends. Each email through a Provider Connection with a sending rate waits for that connection's next send slot (ADR 0018).

1. **Start:** a Campaign starts now, or is scheduled, only from an address at one of its Organization's Sending Domains, whose DKIM and DMARC records are looked up just before and must pass (ADR 0020). It starts now, or once the message the Scheduler holds for it has come due and been taken: from its time, the message waits for pg-boss's next poll and for the worker to finish any batch it is sending. One that can't start then, because its connection was deleted or no one would get it, becomes a draft again, saying why. A start that fails for another reason, such as Postgres being unreachable, through every retry leaves it scheduled at a time that has passed until a member cancels or moves it (ADR 0017).
2. **Resolve recipients in one set-based query:**
   - Include Contacts subscribed to any targeted List or matching a targeted Segment.
   - Drop excluded Lists and Segments, pending or unsubscribed Subscriptions, Contacts with an Opt-out, and Suppressed addresses.
   - Remove duplicates.
3. **Snapshot** the recipients for the Campaign: Campaigns up to 20,000 recipients snapshot inline into `"sending"`, while Campaigns over 20,000 recipients return `status: "preparing"` and build their snapshot asynchronously in background chunks before transitioning to `"sending"`.
4. **Enqueue** batches across four priority `pg-boss` queues (`send-transactional`, `send-automation`, `send-campaign-scale`, `send-campaign`) using a bounded sliding window of at most 4 in-flight batches per Campaign on the standard lane (12 on the hosted Scale lane) tracked by `campaigns.next_dispatch_batch` (ADR 0027). Separate background queues handle fast-ack provider webhook delivery feedback (`webhook-feedback`, ADR 0032), hourly Amazon SES account health polling (`schedule-ses-health-polls` / `poll-ses-health`, ADR 0032), SMTP bounce polling (`schedule-smtp-bounce-polls` every 2 minutes and `poll-smtp-bounces`), daily Automated Sunset Policy evaluation (`run-sunset-policies` scheduler at `0 4 * * *` UTC fanning out per-Organization jobs onto concurrent `run-sunset-policy-org` workers), scheduled upkeep (`maintenance` for partition management, retention pruning, billing lifecycle, telemetry heartbeat, and index maintenance), SNS/webhook dedupe cleanup (`prune-sns-messages`), and a drain-only legacy `mailquilt` queue for zero-downtime upgrades. Consumers keep to each Provider Connection's sending rate by leasing send slots in Postgres—or via an atomic Redis Lua `send_slots` script with automatic Postgres fallback when `REDIS_URL` is configured (ADR 0018)—claim each recipient, call the Provider adapter, and record the outcome right away, so no one is sent it twice (ADR 0014). An email the Provider puts off goes back in the queue for the batch's next delivery, up to the queue's last: through SMTP, a 4xx reply or a connection that never opened; through SES, a 429, a 503, a throttling error or a request that never connected. An SES 403 or a signing error is a refusal of the credentials, recorded failed, not put off. A batch holds 100 recipients across SMTP and SES (ADR 0022).
5. **Update state:** Verified SES (SNS), Mailgun, Postmark, SendGrid, and signed SMTP webhooks enqueue `ProcessProviderFeedback` onto `webhook-feedback` and answer `200 OK` immediately; workers apply idempotent, strictly monotonic delivery-state transitions (`soft-bounce` < `hard-bounce` < `complaint`), Suppressions, Campaign totals, and Contact engagement in one transaction through `DeliveryFeedback` ([ADR 0019](adr/0019-a-provider-webhook-url-carries-a-signed-token-naming-its-connection.md), [ADR 0030](adr/0030-smtp-delivery-feedback-and-metrics.md), [ADR 0032](adr/0032-fast-ack-provider-webhooks-ses-health-polling-and-bounce-preflight.md)). Sends, bounces, complaints and unsubscribes update Campaign totals and Contact engagement summaries in the same transaction (#22).
6. **Pause, resume and cancel** act on the snapshot (and `cancel` also stops a `preparing` Campaign). A batch stops before its next email once its Campaign isn't sending and does not refill the dispatch window; resume refills up to the lane's dispatch window (4 standard / 12 hosted Scale) of unfinished batches and resets `next_dispatch_batch` cleanly, and cancel leaves them unsent.

**Transactional Messages** skip step 2's Subscription and Opt-out checks. They still respect bounce and complaint Suppressions.

## Dashboard

- TanStack Start in **SPA mode**: static files with no server functions. `apps/server` serves them next to the API, and a browser asking for a page that isn't a file or an API route gets the app shell. Dashboard routes never end in a file extension, because the static server falls back to the shell only for paths without one. API routes live under `/api`, except `/health` ([ADR 0004](adr/0004-api-routes-live-under-api.md)).
- A page that keeps what it shows in the address reads only the search its route decodes; a route redirects an address with a part that doesn't parse to the cleaned one ([ADR 0012](adr/0012-a-page-reads-only-the-search-its-route-decodes.md)).
- TanStack Query for queries and mutations, through the typed client generated from `contract`.
- TanStack Form for forms, validated with the Effect schemas in `domain` through Standard Schema, so the dashboard and the API check the same rules.
- Kumo (Base UI and Tailwind v4) for components; `@mailquilt/editor` (`<mailquilt-editor>` Web Component with `@mailquilt/editor/react` types) for email design.
- **Dashboard UI i18n (`apps/dashboard/src/i18n/`):** Lazy-loaded typed namespace catalogs (`common`, `shell`, `account`, `audience`, `homeAuth`, `sending`, `settings`) across 6 initial locales (`en`, `de`, `fr`, `es`, `it`, `pt`) with synchronous English baseline, per-user `users.ui_locale` persistence (`GET`/`PUT /api/account/ui-locale`), `Intl` locale formatters, runtime `dir` (`ltr`/`rtl`) support, and CI key-parity tests.

## Public pages

- Built: unsubscribe (`/unsubscribe`, `packages/api/src/unsubscribe/`), with the one-click post and the Opt-out (#12), hosted onboarding email unsubscribe (`/onboarding-unsubscribe`, `packages/api/src/onboarding-unsubscribe/`, returns `404` when self-hosted), the preference center (`/preferences`, `packages/api/src/preferences/`) (#13), double opt-in confirmation (`/confirm`, `packages/api/src/confirm/`) (#29), CASL consent re-confirmation (`/reconfirm`, `packages/api/src/reconfirm/`) (#859), public signup forms (`/subscribe/:slug`, `packages/api/src/signup/`) (#30), opt-in public web archive and RSS 2.0 (`/archive/:orgSlug`, `/archive/:orgSlug/:issueSlug`, `/archive/:orgSlug/:issueSlug/body`, `/archive/:orgSlug/rss.xml`, `packages/api/src/archive/`, [ADR 0043](adr/0043-growth-analytics-and-public-web-archive.md)) (#816), zero-seat client proofing and signed live campaign reports (`/proof/:token`, `/report/:token`, `packages/api/src/proofing/`, [ADR 0048](adr/0048-revocable-public-share-tokens-and-client-proofing.md)) (#1024), open-tracking pixels (`/t/o`) and click-tracking redirects (`/t/c`, `packages/api/src/tracking/`) (#23), and hosted abuse/legal pages (`/abuse`, `/legal/*`, `packages/api/src/legal/`) (#38). They share one shell and their response headers (`packages/api/src/public-pages/`).
- Rendered on the server by `apps/server` with React and Kumo (`renderToStaticMarkup`), with no client JavaScript needed; only a theme script, allowed by its hash, picks light or dark. They're written in `.ts` with `createElement` and link the dashboard's own stylesheet, which its build also publishes as `/public-pages.css` (`apps/dashboard/vite.config.ts`), so Kumo and the Mailquilt theme look the same as in the dashboard.
- On hosted, they are served from a separate domain (`PUBLIC_PAGES_URL`) that never receives cookies. Organizations can also verify a dedicated custom `public_pages_domain` (distinct from `tracking_domain`, verified via CNAME and allowlisted on `/api/internal/tls-allow`) to serve `/subscribe/*`, `/preferences`, `/unsubscribe`, `/confirm`, `/reconfirm`, and `/archive/*` under their own hostname with strict host-header tenant isolation (`CustomPublicPagesHost` / `AppOriginIsolationMiddleware` rejecting cross-tenant tokens and app/tracking routes with cookie-free `404`) while keeping instance operator `/abuse` and `/legal/*` footer links pointed at the operator's absolute origin. On a single-domain self-host, archived email bodies (`/archive/:orgSlug/:issueSlug/body`) are served with `Content-Security-Policy: sandbox`.

## Observability

- `/health` for Docker and Coolify health checks (`Dockerfile`, `compose.yaml`, `compose.coolify.yaml`).
- Structured JSON logs by default (`Logger.consoleJson`, keeping `Logger.tracerLogger`). Logs never include email addresses, message content or secrets.
- OpenTelemetry traces (`/v1/traces`), logs (`/v1/logs`), and metrics (`/v1/metrics`) through Effect's OTLP/HTTP JSON exporter, exported only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set (and `OTEL_SDK_DISABLED` is not `true`).
- Internal Prometheus metrics endpoint (`GET /api/internal/metrics`), enabled only when `METRICS_SECRET` is set (authenticated via `Authorization: Bearer <secret>`, returning `404` when unset or accessed on `PUBLIC_PAGES_URL`, and also exposed on the minimal `worker` probe server).
- The update check (`GET /api/instance/update`, instance admin only) fetches GitHub's latest release with no version or instance metadata, caches results in memory for 24 hours (1 hour on failure), and is turned off completely by `DISABLE_UPDATE_CHECK=true`. The dashboard displays an update-notice banner (`UpdateAvailableBanner`) to instance admins when a newer release is available.
- Anonymous server-side usage telemetry ([ADR 0024](adr/0024-anonymous-usage-telemetry.md), [docs/telemetry.md](telemetry.md)) batches non-PII lifecycle milestones and a daily `instance_heartbeat` to PostHog US Cloud (`https://us.i.posthog.com/batch/`) over Effect's `HttpClient` on release builds, with zero browser scripts and zero hot-path DB queries. Turned off completely by `DISABLE_TELEMETRY=true` or `DO_NOT_TRACK=1`/`true`, and automatically off in dev/unversioned/CI/test runs or on hosted installs without `POSTHOG_API_KEY`. Hosted installs configure a separate PostHog project via `POSTHOG_API_KEY` (and optional `POSTHOG_HOST`).

## Testing

| Layer | Tool |
| --- | --- |
| `domain`, `core` | Vitest 5 + `@effect/vitest`, with in-memory Layers and `TestClock` |
| `db` | Vitest + Testcontainers (real Postgres): queries, migrations, partitions, cross-Organization isolation |
| `providers` | Vitest with a fake `HttpClient` Layer and recorded responses; Mailpit as the SMTP server |
| End to end | Playwright: first-run setup → add a Provider Connection, a List and Contacts → send a Campaign → email arrives in Mailpit, against the Docker image |
| Security | CI suites for isolation, signed-token tampering and cross-purpose refusal across all 22 purposes, rate limits, 10-minute re-confirmation, SSRF blocking, Better Auth allow list, and suspension enforcement |

## Versions

- Every dependency version is pinned exactly in one `workspaces.catalog` in `package.json`. Upgrades are separate, deliberate changes.
- Baseline (`v0.13.0`): Effect `4.2.x` (pinned `4.2.1`, with `HttpApi` and SQL modules marked unstable), Drizzle `1.0.0-rc.6`, Better Auth `1.7.x`, TypeScript `7`, Vitest `5`, Bun `1.5.0`.
- `minimumReleaseAge` is 7 days (`bunfig.toml`). Exceptions are listed in `minimumReleaseAgeExcludes`, reviewed one by one. The first is `drizzle-orm` (and `drizzle-kit`), because the Effect integration exists only in its newest release candidates.

## Lessons from the earlier prototypes

The earlier prototypes aren't in this repo.

- They built many layers before one email was sent. Here the P1 smoke test sends a real Campaign early.
- They ran D1 only and committed no migrations.
- They rebuilt the runtime on every request.
- They created recipients with one query per Contact.
- Their bounce tokens were unsigned.
- A Campaign could target only one List.
- Dependency versions were mixed across packages.
