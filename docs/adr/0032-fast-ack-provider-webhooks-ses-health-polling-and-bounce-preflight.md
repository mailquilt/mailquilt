# Fast-ack provider webhook queue, SES account health polling, and bounce-loop preflight

Provider delivery-feedback webhooks (Amazon SES via SNS, Postmark, Mailgun, SendGrid, and signed SMTP webhooks) previously executed full database feedback writes—delivery lookups, row locks, aggregate updates, Suppression upserts, auto-pause checks, and owner alert emails—inline on the incoming HTTP request ([ADR 0019](0019-a-provider-webhook-url-carries-a-signed-token-naming-its-connection.md), [ADR 0030](0030-smtp-delivery-feedback-and-metrics.md)). Under load or transient database contention, slow responses risk provider timeouts and dropped events across strict vendor retry policies (SNS's 1-hour HTTP retry window, Postmark's ~72-minute retry window, and upcoming Wave 2 providers such as Brevo that discard events on any `5xx`). Separately, Amazon SES emits no EventBridge or SNS notification when AWS places an account on `PROBATION`, `SHUTDOWN`, or sets `SendingEnabled: false`, and operators wiring SNS manually had no safe in-app way to confirm end-to-end bounce routing before requesting production access.

We adopt three coordinated mechanisms on Postgres and `pg-boss` ([ADR 0014](0014-queued-work-acts-in-the-organization-its-message-names.md), [ADR 0022](0022-mailquilt-runs-on-docker-and-postgres-only.md)):

## 1. Fast-ack durable webhook ingestion and monotonic delivery state

- **Synchronous boundary verification:** Every provider webhook route (`POST /api/webhooks/{ses,postmark,mailgun,sendgrid,smtp}`) still verifies its signed URL token, request body size cap, cryptographic signature/secret/certificate, timestamp skew window, and payload schema synchronously on the HTTP request, returning `403`, `404`, `413`, or `502` immediately on invalid or unverified traffic. On `POST /api/webhooks/postmark`, any non-identity `Content-Encoding` header (`gzip`, `deflate`, `br`, `zstd`, etc.) is rejected before reading the body with `415 Unsupported Media Type` and a safe JSON error body so compressed payloads cannot bypass body-size bounds or fail cryptically during parsing. Amazon SES `SubscriptionConfirmation` stays synchronous so SNS subscriptions confirm immediately.
- **Durable enqueue on `webhook-feedback`:** Once verified, delivery-feedback notifications (bounces, complaints, provider-reported unsubscribes, and Mailgun signature replay claims) are enqueued as a `ProcessProviderFeedback` job onto a dedicated high-priority `webhook-feedback` `pg-boss` queue (with `LISTEN`/`NOTIFY` enabled and bounded per-Organization group concurrency) and the HTTP route answers `200 OK` immediately without blocking on feedback database writes. `QueueWorkersLive` drains in-flight `webhook-feedback` jobs on `SIGTERM` before `SystemMailer` and Postgres pools close (`L-9`).
- **Per-event deduplication and monotonic delivery-state transitions:** Workers process `ProcessProviderFeedback` inside `asQueuedFor(message)` through `DeliveryFeedback` in one Postgres transaction. Event replay IDs are deduplicated in `sns_messages` (`PRIMARY KEY (organization_id, message_id)`). Additionally, per-delivery feedback flags enforce strict monotonic state transitions (`soft-bounce` < `hard-bounce` < `complaint`, matching `SUPPRESSION_REASON_RANK`):
  - A delivery already marked `hard-bounce` or `complaint` ignores late or out-of-order `soft-bounce` replays without writing `soft_bounced_at`, inserting duplicate `delivery_events`, or incrementing `campaign_totals.soft_bounced`.
  - A delivery already marked `complaint` ignores late or out-of-order `hard-bounce` replays.
  - Upward transitions (`soft-bounce` → `hard-bounce`, or bounce → `complaint`) still apply, upgrade Suppressions monotonically, and avoid double-counting `campaign_totals.bounced` or `contact_engagement.bounced_count`.

## 2. Periodic Amazon SES account health polling

- `SesProvider` reads `EnforcementStatus` (`HEALTHY`, `PROBATION`, `SHUTDOWN`), `SendingEnabled`, and `ProductionAccessEnabled` from SESv2 `GET /v2/email/account`.
- `provider_connections` persists `ses_enforcement_status`, `ses_sending_enabled`, `ses_health_checked_at`, and `ses_health_alerted_status` (expand-only, nullable for non-SES connections and narrow send-only IAM credentials).
- An hourly `pg-boss` cron job (`schedule-ses-health-polls`, `0 * * * *`) dispatches bounded `PollSesAccountHealth` jobs onto `poll-ses-health` (keyed per connection via `singletonKey`) for active SES connections in non-suspended, writable Organizations. Narrow send-only credentials that receive `AccessDeniedException` degrade gracefully without errors or false alerts.
- When an account transitions into a degraded state (`PROBATION`, `SHUTDOWN`, or `SendingEnabled === false`), Mailquilt sends a single alert email to Organization owners via `SystemMailer` and stamps `ses_health_alerted_status` so subsequent hourly polls never spam owners while the state remains unchanged. Recovering to `HEALTHY` with `SendingEnabled === true` clears `ses_health_alerted_status` so any future degradation alerts again.

## 3. Guided bounce-loop simulator preflight

- An authenticated admin/owner endpoint (`POST /api/organizations/:organizationId/provider-connections/:providerConnectionId/ses-bounce-preflight`, session-only, rate-limited) sends a signed probe email through the SES connection to AWS's mailbox simulator `bounce@simulator.amazonses.com` (which AWS accepts even in Sandbox mode) and records `ses_bounce_preflight_status = 'pending'`, `ses_bounce_preflight_message_id`, and `ses_bounce_preflight_started_at` on `provider_connections` (or `'failed'` if SES refuses submission).
- When AWS delivers the resulting SNS hard-bounce notification through `/api/webhooks/ses` → `webhook-feedback` → `DeliveryFeedback`, `DeliveryFeedback` matches `ses_bounce_preflight_message_id`, atomically transitions `ses_bounce_preflight_status` to `'passed'`, stamps `ses_bounce_preflight_confirmed_at` (and `settings.snsConfirmedAt` if previously unset), and intentionally does **not** create a Contact row, modify Campaign metrics, or leave a permanent unremovable `hard-bounce` Suppression for `bounce@simulator.amazonses.com`.

## Considered Options

- **Keep inline DB writes on provider webhooks and rely on provider retries:** fails whenever a provider refuses `5xx` retries (such as Brevo) or exhausts short retry windows during maintenance or traffic spikes.
- **Enqueue raw unverified webhook bodies and verify signatures in the worker:** breaks `403`/`404` synchronous rejection semantics, lets unauthenticated callers flood `pg-boss`, and requires persisting raw secret headers/payloads in Postgres.
- **Insert `bounce@simulator.amazonses.com` into `suppressions` during preflight:** proves suppression writes, but bounce Suppressions are intentionally non-removable (`SuppressionNotRemovable`, 409), so every operator who runs the preflight would permanently see a simulator address stuck in their Suppression list.
- **Poll SES `GetAccount` on dashboard page load instead of on a schedule:** misses silent AWS `PROBATION`/`SHUTDOWN` transitions when no admin has the dashboard open.

## Consequences

- Provider webhooks return `200 OK` after one `pg-boss` insert rather than multi-table feedback transactions, reducing tail latency and preventing vendor retry exhaustion.
- `DeliveryFeedback` state transitions are strictly monotonic across duplicate and out-of-order replays.
- SES connections expose `enforcementStatus`, `sendingEnabled`, `healthCheckedAt`, and `bouncePreflight` (`status`, `startedAt`, `confirmedAt`) in `@repo/domain`, OpenAPI, and the dashboard, enabling the Providers health banners, Bounces preflight check, and SES Production-Access Readiness Audit.
- AWS SES accounts on `PROBATION` or `SHUTDOWN`, or with `SendingEnabled: false`, trigger one owner email per degradation transition without spamming on hourly ticks.
