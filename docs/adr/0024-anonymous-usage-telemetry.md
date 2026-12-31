# Anonymous server-side usage telemetry

Mailquilt needs aggregate product metrics—active installs, version adoption, provider mix, onboarding drop-off, and feature usage—to prioritize P1/P2 work without guessing. Adding telemetry to an open-source email platform carries two risks: leaking personal data or tenant content, and eroding self-hoster trust through hidden browser tracking or noisy failures in air-gapped environments.

We implement product telemetry behind a `Telemetry` port in `@repo/core` under six rules:

1. **Server-side only, never on public pages or in self-hosted browsers.** No browser analytics SDK (`posthog-js`) is loaded in the dashboard or on any public recipient route (`/unsubscribe`, `/preferences`, `/confirm`, `/subscribe/:slug`, `/t/*`, `/legal/*`, `/abuse`, `/images/*`). Dashboard CSP (`packages/api/src/security-headers.ts`) and cookieless public-page guarantees stay unchanged.
2. **Zero PII or tenant strings by construction.** `Telemetry.capture` accepts only a closed discriminated union of approved event types whose properties are strict literal enums, booleans, small integer counts, or coarse buckets (`0`, `1`, `2-5`, …, `100k+`). Email addresses, names, subjects, HTML/MJML content, domains, hostnames, credentials, API keys, raw provider replies, and IP addresses cannot be passed. Every payload sets `"$geoip_disable": true` and `"$process_person_profile": false`, and the PostHog US Cloud (`https://us.i.posthog.com`) project discards client IP data.
3. **One unified code path across self-hosted and hosted.** Self-hosted installs (`MAILQUILT_HOSTED=false`) identify events only with a random UUIDv4 `telemetry_id` persisted once on the singleton `instance` row and never attach account or billing identifiers. Hosted installs (`MAILQUILT_HOSTED=true`) use the acting Organization's opaque TypeID (`org_…`) as `distinct_id` (falling back to `telemetry_id` for instance-level events) so multi-tenant funnels do not collapse into one install ID, and require an explicit `POSTHOG_API_KEY` so hosted traffic never mixes into the self-hosted PostHog project. Strictly when `MAILQUILT_HOSTED=true`, `makeTelemetryLayer` may also attach opaque non-PII `user_id` and/or `billing_account_id` (`bac_…`) properties so PostHog HogQL queries can join the hosted onboarding and billing funnel without calling `$alias` or enabling person profiles (`$process_person_profile: false`).
4. **Zero hot-path database overhead.** `instance` stores `telemetry_id` (UUIDv4, default `gen_random_uuid()`) and `telemetry_enabled` (boolean, default `true`). The `Telemetry` runtime caches `{ telemetryId, telemetryEnabled }` in an in-memory `Ref` with a 60-second TTL—hydrated at boot and updated immediately after first-run setup—so event emission never runs a Postgres query. Nothing is sent before first-run setup creates the `instance` row.
5. **Trivially disabled and automatically off in dev/CI.** Telemetry is completely disabled (wired to a pure no-op Layer with zero DB reads, timers, or HTTP calls) whenever `DISABLE_TELEMETRY=true`, `DO_NOT_TRACK=1`, `CI=true`, `NODE_ENV=test`, or `MAILQUILT_VERSION` is not a release semver (matching `UpdateChecker`). Environment flags always override `instance.telemetry_enabled`, matching `SYSTEM_MAILER_*`.
6. **Direct HTTP batching, deterministic deduplication, and silent fail-open.** Batches post directly to `${POSTHOG_HOST}/batch/` via Effect's `HttpClient` (zero new npm dependencies), with a bounded 100-event buffer (drop-oldest), 30-second / 20-event flush interval, 5-second request timeout, 2-second scoped shutdown flush (inside Docker's 90-second `stop_grace_period`), and ISO-8601 `timestamp` + envelope `sent_at` for clock-skew correction. Idempotent events (`instance_heartbeat`, `instance_set_up`, `campaign_completed`, `contact_import_completed`) carry deterministic RFC 4122 UUIDv5 keys so retries and multi-replica runs deduplicate in PostHog. All network/timeout/5xx errors are caught and rate-limited at debug level so air-gapped installs never crash, lag, or spam logs. Events are emitted only after database transactions commit.

## Considered Options

- **Opt-in only via an environment variable:** almost no self-hoster enables a hidden env flag, leaving P1/P2 product decisions blind. Transparent opt-out with `DISABLE_TELEMETRY=true`, `DO_NOT_TRACK=1`, documented wire payloads (`docs/telemetry.md`), and a future Instance Settings UI toggle (backed by `instance.telemetry_enabled`) balances real signal with full control.
- **Bundle `posthog-node`:** adds npm dependencies, supply-chain surface, and non-Effect shutdown timers when we only need `/batch/` ingestion and no server-side feature flags. Because callers talk to the `Telemetry` port, swapping implementations later is localized to one module.
- **Persist telemetry events in a Postgres table:** adds write amplification on every user action and requires pruning. A bounded in-memory buffer plus the daily `instance_heartbeat` job in `MAINTENANCE_QUEUE` avoids DB writes while keeping aggregate install health accurate across crashes.
- **Enable PostHog Person Profiles and Group Analytics (`$process_person_profile: true`):** up to 4× more expensive and unnecessary when `distinct_id` is already the install's `telemetry_id` (self-hosted) or opaque `org_…` (hosted).

## Consequences

- `instance` gains two non-null expand-only columns (`telemetry_id`, `telemetry_enabled`). No new tables or indexes are created.
- `packages/runtime-node`'s daily maintenance job (`0 3 * * *`) appends one strictly fail-open `sendTelemetryHeartbeat` step that executes a single read-only aggregate query and never fails or retries the maintenance job.
- `docs/telemetry.md` becomes the public source of truth for every event, property, and opt-out control; `README.md`, `ROADMAP.md`, `docs/product.md`, `docs/architecture.md`, `docs/security.md`, `compose.yaml`, and `compose.coolify.yaml` document the behavior transparently.
- A follow-up UI PR can expose `instance.telemetry_enabled` on First-Run Setup and Instance Settings (after the design mockup gate in `docs/agents/design.md`) with zero schema changes.

## Amendment: Hosted onboarding activation events and HogQL funnel identifiers

Personless PostHog events (`$process_person_profile: false`) cannot use `$alias`, which previously prevented joining hosted onboarding drop-off across signup, email verification, organization creation, content activation, checkout, and trial conversion.

- **Hosted-only opaque funnel IDs:** `TelemetryCaptureInput` accepts optional typed `userId` (`UserId`) and `billingAccountId` (`BillingAccountId`). `makeTelemetryLayer` attaches `user_id` and/or `billing_account_id` to event properties **strictly when `MAILQUILT_HOSTED=true`**. On self-hosted installs (`MAILQUILT_HOSTED=false`), neither property is ever serialized—even if passed by a caller. `$process_person_profile: false`, `$geoip_disable: true`, and existing `distinct_id` rules (`org_…` for org events, `telemetry_id` for instance events) remain unchanged, and `$alias` is never called.
- **Additional non-PII lifecycle events:**
  - `email_verified` (`{}`): emitted once when email verification flips `email_verified` from `false` to `true`, deduplicated per user ID.
  - `onboarding_goal_set` (`{ goal: "migrate_list" | "start_newsletter" | "client_brands" | "transactional_api" }`): defined in the closed `TelemetryEvent` union for onboarding goal selection.
  - `template_updated` (`{ format }`): emitted when a Template is updated alongside `template_created`.
  - `transactional_message_sent` (`{ provider }`): emitted as an activation milestone after a Transactional Message is recorded `sent`, deduplicated per Organization (`first-transactional:${organizationId}`) so high-volume bursts never flood the telemetry buffer.
  - `automation_activated` (`{ via: "publish" | "resume" }`): emitted when an Automation transitions into `active` (publishing a non-active Automation or resuming a paused one).
  - `billing_checkout_started` (`{ plan, billing_interval }`): emitted when hosted checkout session creation succeeds.
  - `billing_trial_converted` (`{ plan, billing_interval }`): emitted when a verified webhook transitions a `trialing` Billing Account to `active`, deduplicated per `bac_…` ID.
  - `billing_trial_expired` (`{}`): emitted by daily billing maintenance for each `trialing` Billing Account transitioned to `read_only`, deduplicated per `bac_…` ID.

## Amendment: Hosted-only attribution and voluntary billing feedback

Hosted Cloud (`MAILQUILT_HOSTED=true`) needs first-touch acquisition attribution and optional trial-expiry / pre-cancel owner feedback without adding Postgres tables or building an internal `/instance` analytics view.

- **Strict hosted-only guard:** `makeTelemetryLayer` silently drops `billing_account_attributed` and `billing_feedback_submitted` whenever `hosted === false`, and omits any optional `undefined` properties before serializing to PostHog.
- **Events:**
  - `billing_account_attributed` (`{ channel, landing_path?, referrer_host?, utm_source?, utm_medium?, utm_campaign?, self_reported_source? }`): emitted once when a hosted user creates their first Organization with attribution metadata, deduplicated by `billing-attributed:${billingAccountId}`. The temporary `billing_accounts.acquisition_attribution` Postgres column is dropped.
  - `billing_feedback_submitted` (`{ context: "trial_expired" | "pre_cancel", reason_code, note? }`): emitted by `POST /api/organizations/:organizationId/billing/feedback` (hosted-only, Billing Account owner, allowed in `read_only` trial-expiry state, rate-limited per Billing Account). Voluntary free-text notes are capped at 500 characters and forwarded directly to PostHog without regex scrubbing; the UI asks owners not to include passwords or personal details.
