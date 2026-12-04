# Mailquilt runs on Docker and Postgres only

Mailquilt drops Cloudflare Workers as a deployment target and runs solely on Docker (Node.js 24) with PostgreSQL and any S3-compatible object store, for both self-hosted and hosted installs.

Keeping Cloudflare Workers alive alongside Node imposed persistent complexity and degraded behaviour across the shared codebase:

- **Transactional outbox and Cron Trigger:** Cloudflare Queues cannot join a Postgres transaction, forcing a `queue_outbox` table and an every-minute Cron Trigger solely to forward queued messages and scheduled Campaigns.
- **Per-request Hyperdrive teardown:** Workers ties sockets and timers to the request that created them, forcing `runtime-cloudflare` to build and tear down Postgres ports on every request rather than sharing one pool.
- **40-email HTTP Provider batch cap:** Campaign batches through SES and Cloudflare Email were capped at 40 recipients (instead of 100) to stay inside Workers Free's 50-subrequest limit.
- **Disabled System Mailer account emails:** outbound sockets on Workers close when the HTTP response finishes, leaving account emails (verification links, invitations, password resets) unsent on Cloudflare.
- **SMTP hostname fallback (`connectByHostName`):** Cloudflare's `connect()` starts TLS only on a socket opened by hostname, forcing an exception to the `OutboundGuard` IP-pinning guarantee.
- **Untested runtime under Vitest 5:** `@cloudflare/vitest-pool-workers` required Vitest 4 while `@effect/vitest` required Vitest 5, leaving the Workers runtime covered only by an extra `wrangler dev` smoke suite.
- **Dormant P1 bounce-address surface:** Workers Email Routing introduced `BOUNCE_DOMAIN` and `usesBounceAddress` for SMTP, which Docker installs could not use in P1.

Dropping Workers removes the second runtime, unifies hosted and self-hosted operations around one container image, and lets P1 ship without Workers-specific workarounds.

## Considered Options

- **Keep both targets (Docker and Cloudflare Workers):** preserves one-click Cloudflare deploys, but doubles runtime adapters, CI smoke suites, and operational docs while carrying the outbox, 40-email batch cap, hostname SMTP fallback, and disabled System Mailer indefinitely.
- **Rewrite the backend in Go, Rust, or Laravel:** avoids JS runtime trade-offs, but discards the shared TypeScript domain/contract schemas, Effect services, and working P1 implementation for a multi-month rewrite before shipping P1.

## Consequences

- `apps/api-worker`, `packages/runtime-cloudflare`, `wrangler.jsonc`, `.dev.vars.example`, and the `smoke-cloudflare` CI job are removed (#262).
- `queue_outbox` is removed; `pg-boss` on Postgres is the sole queue and scheduler (supersedes the Workers parts of [ADR 0014](0014-queued-work-acts-in-the-organization-its-message-names.md) and [ADR 0017](0017-a-scheduled-campaign-starts-from-a-delayed-queue-message.md)).
- Campaign batches are unified to 100 recipients across SMTP, SES, and Cloudflare Email; P1 keeps one `pg-boss` consumer and `MIN_EMAILS_PER_MINUTE = 10` ([ADR 0018](0018-a-provider-connection-keeps-to-its-sending-rate-through-a-send-slot-in-postgres.md)).
- `packages/runtime-node` and `HttpRouter.provideRequest` stay intact: keeping ports as request requirements has negligible overhead on Node and leaves room for alternative JS runtimes later (supersedes the Workers rationale in [ADR 0003](0003-ports-are-provided-per-request.md) and [ADR 0005](0005-better-auth-runs-per-request-on-the-sql-client.md)).
- Outbound SMTP always pins to the `OutboundGuard`-checked IP address; `connectByHostName` is removed (supersedes the Workers exception in [ADR 0010](0010-outbound-connections-go-to-the-address-the-guard-checked.md)).
- Sending Domain DNS checks use Node's resolver exclusively, with optional `DNS_SERVERS` and `DEV_DNS_RECORDS` (supersedes the Workers DNS-over-HTTPS adapter in [ADR 0020](0020-sending-domains-are-checked-through-effects-dns-just-before-a-send.md)).
- The dormant P1 `BOUNCE_DOMAIN` / `usesBounceAddress` surface, compact `bounce` tokens, and `postal-mime` parsing are removed until P2 defines SMTP bounce-mailbox polling (supersedes [ADR 0021](0021-a-bounce-address-carries-a-compact-signed-token-naming-the-email.md) for P1, #263).
- Cloudflare services that work cleanly over standard HTTP or React remain supported on Docker: **Cloudflare Email** (customer BYO Provider over REST), **Cloudflare Turnstile** (hosted captcha), **Cloudflare R2** (via the S3-compatible `Storage` port), and **`@cloudflare/kumo`** (dashboard UI).
- Hosted and self-hosted installs share one Docker + PostgreSQL + S3-compatible storage model; a reverse proxy handles hosted TLS and custom domains instead of assuming Cloudflare for SaaS.
