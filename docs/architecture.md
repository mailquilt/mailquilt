# Architecture

How Mailquilt is built so the same code runs fully on Cloudflare or anywhere Docker runs. Capitalized terms are defined in [GLOSSARY.md](../GLOSSARY.md). Decisions with lasting trade-offs are in [docs/adr](adr/).

This is the design P1 builds toward. Where a part isn't built yet, it says **planned** and names the issue that builds it.

## Deployment targets

|  | Cloudflare | Docker (Coolify or any host) |
| --- | --- | --- |
| Entry app | `apps/api-worker` | `apps/server` (one Node process) |
| Database | Postgres through Hyperdrive, or a serverless Postgres such as Neon | Postgres in the compose file |
| Storage (planned, #25) | R2 | Any S3-compatible store (R2, S3, MinIO) |
| Queue | Cloudflare Queues, fed from an outbox table ([ADR 0014](adr/0014-queued-work-acts-in-the-organization-its-message-names.md)) | pg-boss on Postgres |
| Scheduler | Outbox rows forwarded by the every-minute Cron Trigger once due ([ADR 0017](adr/0017-a-scheduled-campaign-starts-from-a-delayed-queue-message.md)) | pg-boss jobs with `startAfter` |
| Rate limiting | Postgres counters | Postgres counters; a Redis adapter only if several replicas or measured load need it |
| DNS for Sending Domain checks | Cloudflare's DNS-over-HTTPS resolver ([ADR 0020](adr/0020-sending-domains-are-checked-through-effects-dns-just-before-a-send.md)) | The system's name servers, or `DNS_SERVERS` |
| Inbound bounces | SES through SNS webhooks (#19); bounce addresses at `BOUNCE_DOMAIN`, read by the Email Workers handler ([ADR 0021](adr/0021-a-bounce-address-carries-a-compact-signed-token-naming-the-email.md)) | SES through SNS webhooks (#19); bounce-mailbox polling (P2) |
| Migrations | Run in the deploy step | Run on boot behind a Postgres advisory lock |

Each entry app serves the JSON API, the public pages, and the dashboard's static files. The compose file holds only the app and Postgres.

## Packages

| Package | Holds | Depends on |
| --- | --- | --- |
| `domain` | Schemas, branded and prefixed IDs, domain errors. No input or output | — |
| `contract` | Effect `HttpApi` groups; the single public contract and the source of the OpenAPI spec and the dashboard's typed client | `domain` |
| `core` | Use cases, written only against ports (Effect services) | `domain`, and `html-to-text` for a Campaign's plain-text part |
| `api` | `HttpApi` handlers: each endpoint calls a `core` use case. Better Auth behind our allow list ([ADR 0005](adr/0005-better-auth-runs-per-request-on-the-sql-client.md)). One `ApiLive` Layer that every entry app serves | `domain`, `contract`, `core` |
| `db` | Drizzle Postgres schema, migrations, repository implementations | `domain`, ports in `core` |
| `providers` | One adapter per Provider, implementing its Provider port from `core`: SMTP through Nodemailer, SES through `aws4fetch` and `fetch`, Cloudflare Email (beta) through its REST API and `fetch`. Use cases reach them through `sendThrough` ([ADR 0015](adr/0015-use-cases-send-through-a-provider-connection-with-one-function.md)). SES's bounces and complaints are read from SNS, with SNS's signature checked ([ADR 0019](adr/0019-a-provider-webhook-url-carries-a-signed-token-naming-its-connection.md)), and bounces to a bounce address with `postal-mime` (ADR 0021) | `domain`, ports in `core` |
| `runtime-cloudflare` | Layers for each port on Cloudflare | `domain`, ports in `core`, `db`, `providers` |
| `runtime-node` | Layers for each port on Node | ports in `core`, `db`, `providers` |

Apps only assemble Layers. On Workers, the runtime is built once per isolate, not per request. The earlier prototype rebuilt every service on every request. Ports are request requirements of `ApiLive`: Node shares one Postgres pool across requests, and Workers opens Postgres per request through Hyperdrive ([ADR 0003](adr/0003-ports-are-provided-per-request.md)). Better Auth is built per request on the same `SqlClient` ([ADR 0005](adr/0005-better-auth-runs-per-request-on-the-sql-client.md)).

## Data

- **Postgres only** ([ADR 0001](adr/0001-postgres-only.md)), through Drizzle 1.0's Effect integration (`drizzle-orm/effect-postgres`).
- **IDs:** a type prefix plus a UUIDv7 in the TypeID format, for example `org_01h455vb4pex5vsknk084sn02q` for an Organization and `cmp_…` for a Campaign ([ADR 0006](adr/0006-ids-follow-the-typeid-format.md)). They are part of the public API and never change format.
- **Tenant isolation:** endpoints for one Organization's data name it in the path (`/api/organizations/:organizationId/…`). `asMemberOf` checks membership and the endpoint's required role (`member`, `admin`, or `owner`) on every request and provides `CurrentOrganization`, which every repository method for tenant data requires, so no such query runs without one ([ADR 0007](adr/0007-tenant-endpoints-name-the-organization-in-the-path.md)). The exceptions are unsubscribe (`/unsubscribe`), preferences (`/preferences`), and double opt-in confirmation (`/confirm`), which have no session, and Organization invitation preview/accept (`/api/invitations/preview`, `/api/invitations/accept`), which carry a 7-day signed token naming only the invitation ID (accept also requires a signed-in account whose email matches). An unsubscribe token names the Organization, Campaign and Contact, and changes only that Contact's Subscriptions to the Campaign's Lists and their Opt-out. A preferences token names the Organization and Contact, and changes only that Contact's existing Subscriptions and their Opt-out. A confirmation token names the Organization, List and Contact, expires after 7 days, and confirms only a pending Subscription ([ADR 0016](adr/0016-links-in-emails-carry-tokens-signed-with-keys-derived-from-encryption-keys.md)). A CI test suite tries to read across Organizations, including through unsubscribe, preferences and confirmation links.
- **Paging:** collections that grow with an Organization's audience, such as Contacts, come a page at a time, newest first, with IDs as the cursors and a total ([ADR 0008](adr/0008-long-collections-are-paged-by-id.md)).
- **Delivery events:** one table partitioned by month. A daily scheduled job creates future partitions and drops monthly partitions older than `EVENT_RETENTION_MONTHS` (13 months by default, or `forever` to keep them all). Drizzle can't declare partitioned tables, so that migration is written by hand.
- **Campaign totals and Contact engagement summaries** (last sent, opened and clicked; counts) are stored in separate tables (`campaign_totals`, `contact_engagement`) and outlive raw events.
- **Bulk writes are set-based**, never one query per Contact.
- **Migrations are expand-then-contract:** add in one release, remove in a later one.

## Sending pipeline (outline)

Today a Campaign is sent now, or at a time a member schedules in a time zone they choose, once each, to the Contacts subscribed to any of its Lists, except anyone on a List it leaves out, with an Opt-out or with a Suppressed address, in batches through its Provider Connection. Members see how many it reaches before sending. Members add and remove Suppressions by hand; SES's bounces and complaints add them through SNS (#19), and so do bounces to an SMTP connection's bounce address on Cloudflare (#21). Members can pause, resume and cancel it while it sends. Each email through a Provider Connection with a sending rate waits for that connection's next send slot (ADR 0018). Segments are planned.

1. **Start:** a Campaign starts now, or is scheduled, only from an address at one of its Organization's Sending Domains, whose DKIM and DMARC records are looked up just before and must pass (ADR 0020). It starts now, or once the message the Scheduler holds for it has come due and been taken: from its time, the message waits for the worker on Node to finish any batch it is sending, and on Workers for the next forward of the outbox (the Cron Trigger every minute, or sooner at the end of any request that queued a message) and any batches already in the queue. One that can't start then, because its connection was deleted or no one would get it, becomes a draft again, saying why. A start that fails for another reason, such as Postgres being unreachable, through every retry leaves it scheduled at a time that has passed until a member cancels or moves it (ADR 0017).
2. **Resolve recipients in one set-based query:**
   - Include Contacts subscribed to any targeted List or matching a targeted Segment.
   - Drop excluded Lists and Segments, pending or unsubscribed Subscriptions, Contacts with an Opt-out, and Suppressed addresses.
   - Remove duplicates.
3. **Snapshot** the recipients for the Campaign.
4. **Enqueue** batches. Consumers keep to each Provider Connection's sending rate by taking its next send slot in Postgres before each email (ADR 0018), claim each recipient, call the Provider adapter, and record the outcome right away, so no one is sent it twice (ADR 0014). An email the Provider puts off goes back in the queue for the batch's next delivery, up to the queue's last: through SMTP, a 4xx reply or a connection that never opened; through SES, a 429, a 503, a throttling error or a request that never connected; through Cloudflare Email, a 429, a 503 or a request that never connected. An SES 403 or a signing error, or a Cloudflare 401, 403 or 404 (except a Free plan's refusal of an unverified recipient), is a refusal of the credentials, recorded failed, not put off. A batch holds 100 recipients, or 40 through SES or Cloudflare Email, so its requests fit a Workers Free invocation.
5. **Update state:** SES's bounces and complaints, through SNS, record delivery events and Suppress addresses (ADR 0019), and so do bounces to an SMTP connection's bounce address, which the Worker receives through Email Routing (ADR 0021). Sends, bounces, complaints and unsubscribes update Campaign totals and Contact engagement summaries in the same transaction (#22).
6. **Pause, resume and cancel** act on the snapshot. A batch stops before its next email once its Campaign isn't sending; resume queues again every batch with anyone left, and cancel leaves them unsent.

**Transactional Messages** skip step 2's Subscription and Opt-out checks. They still respect bounce and complaint Suppressions.

## Dashboard

- TanStack Start in **SPA mode**: static files with no server functions. Both entry apps serve them next to the API, and a browser asking for a page that isn't a file or an API route gets the app shell. Dashboard routes never end in a file extension, because Node falls back to the shell only for paths without one. API routes live under `/api`, except `/health` ([ADR 0004](adr/0004-api-routes-live-under-api.md)).
- A page that keeps what it shows in the address reads only the search its route decodes; a route redirects an address with a part that doesn't parse to the cleaned one ([ADR 0012](adr/0012-a-page-reads-only-the-search-its-route-decodes.md)).
- TanStack Query for queries and mutations, through the typed client generated from `contract`.
- TanStack Form for forms, validated with the Effect schemas in `domain` through Standard Schema, so the dashboard and the API check the same rules.
- Kumo (Base UI and Tailwind v4) for components; `@mailquilt/editor` (through `@mailquilt/react`) for email design (planned, #24).

## Public pages

- Built: unsubscribe (`/unsubscribe`, `packages/api/src/unsubscribe/`), with the one-click post and the Opt-out (#12), the preference center (`/preferences`, `packages/api/src/preferences/`) (#13), and double opt-in confirmation (`/confirm`, `packages/api/src/confirm/`) (#29). They share one shell and their response headers (`packages/api/src/public-pages/`).
- Planned: signup form, web archive, tracking pixel and click redirects (#23, #30, #38).
- Rendered on the server by the entry app with React and Kumo (`renderToStaticMarkup`), with no client JavaScript needed; only a theme script, allowed by its hash, picks light or dark. They're written in `.ts` with `createElement`, not JSX, because the Node server runs its TypeScript with Node's type stripping, which can't read JSX. They link the dashboard's own stylesheet, which its build also publishes as `/public-pages.css` (`apps/dashboard/vite.config.ts`), so Kumo and the Mailquilt theme look the same as in the dashboard.
- On Cloudflare each public path is listed in `run_worker_first` (ADR 0004).
- On hosted, they are served from a separate domain that never receives cookies. On a single-domain self-host, archive pages are served with `Content-Security-Policy: sandbox`.

## Observability

- `/health` for Docker and Coolify health checks (`Dockerfile`, `compose.yaml`, `compose.coolify.yaml`).
- Structured JSON logs by default on both Node and Cloudflare (`Logger.consoleJson`, keeping `Logger.tracerLogger`). Logs never include email addresses, message content or secrets.
- OpenTelemetry traces (`/v1/traces`) and logs (`/v1/logs`) through Effect's OTLP/HTTP JSON exporter, exported only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set (and `OTEL_SDK_DISABLED` is not `true`). On Workers, buffered spans and logs flush in `ctx.waitUntil` (and before queue, email and scheduled handlers resolve).
- No usage telemetry. The only call home is the update check (`GET /api/instance/update`, instance admin only), which fetches GitHub's latest release with no version or instance metadata, caches results in memory for 24 hours (1 hour on failure), and is turned off completely by `DISABLE_UPDATE_CHECK=true`. The dashboard update-notice banner follows after mockup review.

## Testing

| Layer | Tool |
| --- | --- |
| `domain`, `core` | Vitest 5 + `@effect/vitest`, with in-memory Layers and `TestClock` |
| `db` | Vitest + Testcontainers (real Postgres): queries, migrations, partitions, cross-Organization isolation |
| `providers` | Vitest with a fake `HttpClient` Layer and recorded responses; Mailpit as the SMTP server |
| End to end | Playwright: first-run setup → add a Provider Connection, a List and Contacts → send a Campaign → email arrives in Mailpit, against both the Docker image and `wrangler dev` |
| Security | CI suites for isolation, rate limits, SSRF blocking, and Better Auth endpoints outside the allow list; token tampering comes with the first signed token (#12) |

`@cloudflare/vitest-pool-workers` 0.23 requires Vitest 4, while `@effect/vitest` 4.1.4 requires Vitest 5. Until the Workers pool supports Vitest 5, the Cloudflare runtime is covered by the end-to-end run against `wrangler dev`.

## Versions

- Every dependency version is pinned exactly in one pnpm catalog. Upgrades are separate, deliberate changes.
- Baseline (2026-11-21): Effect 4.1.x (`HttpApi` and SQL modules are marked unstable), Drizzle `1.0.0-rc.6`, Better Auth 1.7.x, TypeScript 7, Vitest 5.
- `minimumReleaseAge` is 7 days. Exceptions are listed in `minimumReleaseAgeExclude`, reviewed one by one. The first is `drizzle-orm` (and `drizzle-kit`), because the Effect integration exists only in its newest release candidates.

## Lessons from the earlier prototypes

The earlier prototypes aren't in this repo.

- They built many layers before one email was sent. Here the P1 smoke test sends a real Campaign early.
- They ran D1 only and committed no migrations.
- They rebuilt the runtime on every request.
- They created recipients with one query per Contact.
- Their bounce tokens were unsigned.
- A Campaign could target only one List.
- Dependency versions were mixed across packages.
