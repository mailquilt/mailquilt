# Campaign A/B testing with Verified-Human-Click auto-winner

Email senders frequently want to test two subject lines, preheaders, or email body variants on a small slice of an audience before delivering the winning version to the remaining holdout. Relying on raw open rates to pick a winner is broken by Apple Mail Privacy Protection (MPP) pre-fetches, and relying on raw click counts is skewed by corporate security link scanners.

We add optional **Campaign A/B testing** (`abTest`) directly onto Campaigns under eight rules:

1. **Typed A/B test configuration (`@repo/domain`).** A Campaign draft accepts an optional `abTest` configuration with:
   - `axis: "subject_preheader" | "content"`.
   - `variants`: 2 to 3 variants ordered strictly `["A", "B"]` (extensible to `["A", "B", "C"]` in domain/DB/backend while v1 UI exposes `A` and `B`).
     - Variant `A` stays synchronized with the Campaign's primary top-level `subject` and `preheader` (and for `axis: "content"`, its `format`, `document`, `markdown`, and `html`), so existing list views, search, archives, and summaries continue working without special cases.
     - For `axis: "subject_preheader"`, variants carry `id`, `subject`, and nullable `preheader`, and share the Campaign's top-level body.
     - For `axis: "content"`, every variant carries its own `format` (`"visual" | "html" | "markdown"`), `document`, `markdown`, and `html`, validated with the exact same `CampaignDraft` content/format/size budgets (`256 KiB` HTML, `512 KiB` Markdown, `900 KiB` visual document + HTML).
   - `samplePercent`: integer `10..50` (default `20`), split evenly across all variants (e.g. `20%` across `A`/`B` sends `10%` to `A`, `10%` to `B`, and reserves `80%` as holdout).
   - `evaluationWindowHours`: integer `1..24` (default `4`).
   - `winningMetric`: `"verified_human_ctr" | "manual"` (default `"verified_human_ctr"`).
   - **Minimum recipient threshold:** `AB_TEST_MIN_RECIPIENTS = 20` (and `computeAbTestSplit` requires at least `1` recipient per variant plus at least `1` holdout recipient). Attempting to send or schedule an A/B Campaign whose resolved audience falls below the threshold fails cleanly with `AbTestAudienceTooSmall` (`400`) without transitioning out of `draft` (or records `ab-test-audience-too-small` if a scheduled Campaign's audience shrinks before its scheduled instant).

2. **Mutual exclusion with `sampleFirst` and `warmupRamp` in v1, while live auto-pause stays 100% active.**
   - `abTest` cannot be combined with `sampleFirst: true` or `warmupRamp !== null` in v1 — enforced in `CampaignDraft` / `CampaignUpdateDraft` schema validation, Postgres `CHECK (ab_test_json IS NULL OR (NOT sample_first AND warmup_ramp_json IS NULL))`, and Campaign Studio settings UI.
   - Live deliverability auto-pause guardrails (`>= 2.0%` hard-bounce rate or `>= 0.08%` complaint rate once `sent >= 100`) remain 100% active across the test phase, the evaluation wait window, and the holdout phase.

3. **Click-tracking invariant for automatic winners.**
   - `winningMetric: "verified_human_ctr"` strictly requires `trackClicks: true` (and on hosted installs, a verified custom Tracking Domain per `TrackingDomainRequired`), enforced in `CampaignDraft` / `CampaignUpdateDraft` schema validation, send/schedule preflight (`AbTestClickTrackingRequired`), and Campaign Studio inline conflict resolution (`Enable click tracking` or `Pick winner manually`).
   - `winningMetric: "manual"` works regardless of `trackClicks`.

4. **Deterministic, deduplicated snapshot partitioning with zero bulk updates on winner selection.**
   - `campaigns` gains `ab_test_json` (lightweight config + variant subjects/preheaders, included in `summaryColumns`), `ab_variant_content_json` (non-primary variant bodies for `content` axis, excluded from `summaryColumns` so list queries never fetch TOASTed documents), `ab_test_count`, `ab_holdout_count`, `ab_evaluate_at`, `ab_winner_variant_id`, `ab_winner_selected_by`, `ab_winner_selected_at`, and `ab_summary_json` (durable per-variant metrics snapshot preserved across recipient retention pruning).
   - `campaign_recipients` gains nullable `ab_phase` (`'test' | 'holdout'`) and nullable `ab_variant_id` (`'A' | 'B' | 'C'`), paired by `CHECK ((ab_phase = 'test' AND ab_variant_id IS NOT NULL) OR (ab_phase = 'holdout' AND ab_variant_id IS NULL) OR (ab_phase IS NULL AND ab_variant_id IS NULL))`, plus a `CONCURRENTLY` partial index on `(organization_id, campaign_id)` where `ab_phase = 'test' AND status IN ('queued', 'sending')`.
   - At snapshot time (both inline `<= 20,000` and async chunked `preparing` `> 20,000`), eligible deduplicated Contacts are ordered deterministically by `hashtextextended(contact_id || ':' || campaign_id, 0), contact_id`:
     - The first `perVariant * variantCount` rows are partitioned evenly across variants `A`, `B`, ... with `ab_phase = 'test'`, `ab_variant_id = 'A' | 'B' | ...`, placed in contiguous test batches `0 .. testMaxBatch`.
     - All remaining rows are assigned `ab_phase = 'holdout'`, `ab_variant_id = null`, placed in contiguous holdout batches `testMaxBatch + 1 .. maxBatch`.
   - Every Contact appears at most once in `campaign_recipients` (enforced by primary key `(campaign_id, contact_id)`), and test recipients are never re-targeted during holdout.
   - Holdout rows keep `ab_variant_id = NULL` and read `campaigns.ab_winner_variant_id` at send time, making winner lock an **O(1) single-row `campaigns` update** with zero bulk `UPDATE` on `campaign_recipients`.

5. **Database-enforced holdout barrier and per-variant rendering.**
   - While `ab_test_json IS NOT NULL` and `ab_winner_variant_id IS NULL`:
     - `startSending` / `finalizePreparedSnapshot` enqueues only `ab_phase = 'test'` batches.
     - `settleBatch` refills only `ab_phase = 'test'` batches.
     - `claimBatch` and `queuedBatch` refuse to claim or return `ab_phase = 'holdout'` rows (`NoHoldoutWithoutWinner`).
   - During `sendCampaignBatch`, templates are compiled once per distinct variant present in the batch (`A`, `B`, `C`), and each recipient is rendered with their assigned variant's `subject`, `preheader`, and (for `content` axis) `html`.

6. **Idempotent evaluation job, deterministic tie-breaking, and race-safe manual winner selection.**
   - When the last test-slice batch settles (`not exists` any `ab_phase = 'test'` recipient in `queued`/`sending`) and `ab_winner_variant_id IS NULL`:
     - If `winningMetric === "verified_human_ctr"`, `settleBatch` atomically sets `ab_evaluate_at = now + evaluationWindowHours` (guarded by `ab_evaluate_at IS NULL AND ab_winner_variant_id IS NULL`) and schedules `EvaluateCampaignAbTest(organizationId, campaignId, evaluateAt)` via `Scheduler` (`pg-boss` `startAfter` with `singletonKey`).
     - If `winningMetric === "manual"`, no evaluation job is scheduled; the Campaign remains `sending` (`phase: "awaiting_winner"`) until a member picks a winner.
   - `EvaluateCampaignAbTest` runs inside a `campaigns FOR UPDATE` transaction:
     - Exits cleanly as a no-op unless `status === "sending"`, `ab_test_json IS NOT NULL`, `ab_winner_variant_id IS NULL`, and `ab_evaluate_at === message.evaluateAt`.
     - If the Organization is suspended, billing is `read_only`, or monthly send volume is exhausted, pauses the Campaign cleanly without dispatching holdout.
     - Aggregates per-variant test metrics from `campaign_recipients` (`ab_phase = 'test'`) and selects a single winner using exact integer comparisons (no floating-point drift):
       1. Highest Verified Human CTR (`humanClicked / delivered`, strictly excluding bot and review clicks via `human_clicked_at IS NOT NULL`; `0` delivered yields `0` CTR).
       2. Highest Verified Human Click count (`humanClicked`).
       3. Lowest combined bounce + complaint rate (`(hardBounced + softBounced + complained) / (sent + syncBounced)`).
       4. Deterministic variant order (`A` before `B` before `C`).
     - Atomically records `ab_winner_variant_id`, `ab_winner_selected_by = 'auto'`, `ab_winner_selected_at = now()`, selects the first sliding window of unfinished holdout batches, advances `next_dispatch_batch`, and enqueues them in the same transaction.
   - Manual winner selection (`POST /api/organizations/:organizationId/campaigns/:campaignId/ab-winner`, `member`+ role, `campaigns:write` scope, `BillingAccountReadOnlyError`-gated):
     - Acquires `campaigns FOR UPDATE`, requires `status === "sending"`, `ab_test_json IS NOT NULL`, valid `variantId` in `abTest.variants`, and `ab_winner_variant_id IS NULL` (returning `CampaignAbWinnerAlreadySelected` `409` if already locked, `CampaignNotAbTest` `400` if not an A/B Campaign, `CampaignNotSending` `409` if paused/cancelled/draft/sent).
     - Locks `ab_winner_variant_id`, `ab_winner_selected_by = 'manual'`, `ab_winner_selected_at = now()`, and enqueues the next sliding window of unfinished batches (preserving any remaining in-flight/queued test batches if picked early, followed seamlessly by holdout batches). Any already-scheduled `EvaluateCampaignAbTest` job sees `ab_winner_variant_id IS NOT NULL` and exits as a no-op.

7. **Clean pause, auto-pause, resume, cancel, and duplicate semantics.**
   - **Pause / Auto-pause:** Transitions `status` to `'paused'` and preserves `ab_evaluate_at` and `ab_winner_variant_id`. Scheduled `EvaluateCampaignAbTest` jobs and manual `ab-winner` calls refuse to dispatch holdout while paused (`NoHoldoutWhenHalted`).
   - **Resume:** Under `FOR UPDATE`, transitions `paused` -> `sending` (recording `auto_pause_overridden_at` if auto-paused):
     - If `ab_winner_variant_id !== null`: refills up to `windowSize` unfinished batches (`test` or `holdout`) or finishes the Campaign if none remain.
     - Else if `ab_evaluate_at !== null`: if `ab_evaluate_at > now`, re-schedules `EvaluateCampaignAbTest` for `ab_evaluate_at`; if `ab_evaluate_at <= now` (the wait window already elapsed while paused), immediately aggregates test metrics, locks the winning variant (`ab_winner_selected_by = 'auto'`), clears `ab_evaluate_at`, and dispatches the initial holdout window inline in the same transaction (matching ADR 0040's `resumeFromWarmupHold`).
     - Else if unfinished `ab_phase = 'test'` rows exist: enqueues up to `windowSize` unfinished test batches.
     - Else (all test rows settled while paused before `ab_evaluate_at` was stamped): stamps `ab_evaluate_at = now + evaluationWindowHours` and schedules `EvaluateCampaignAbTest` for `verified_human_ctr`, or stays in `awaiting_winner` for `manual`.
   - **Cancel:** Transitions `status` to `'cancelled'` and clears `ab_evaluate_at = null`; unsent test and holdout rows are never sent.
   - **Duplicate:** Copies `ab_test_json` and `ab_variant_content_json` onto the new `draft` (updating top-level `subject` and Variant `A`'s `subject` with `duplicateCampaignSubject`) and resets all run-state columns (`ab_test_count = 0`, `ab_holdout_count = 0`, `ab_evaluate_at = null`, `ab_winner_* = null`, `ab_summary_json = null`).

8. **Durable reporting across retention pruning.**
   - `GET /api/organizations/:organizationId/campaigns/:campaignId/report` returns optional `abTest` containing per-variant `delivered`, `sent`, `failed`, `verifiedHumanClicks`, `verifiedHumanCtr`, `rawClicks`, `unsubscribes`, `bounces`, `hardBounces`, `softBounces`, `complaints`, plus `holdout` metrics and winner/evaluation metadata.
   - Live metrics aggregate directly from `campaign_recipients` while rows exist, and `pruneExpiredRecipients` snapshots the finalized metrics once into `campaigns.ab_summary_json` (when `ab_summary_json IS NULL`) immediately before deleting the first chunk of `campaign_recipients`, capturing every post-send click, unsubscribe, and async bounce accumulated over the retention window without ever overwriting the snapshot during multi-chunk pruning.

## Considered Options

- **Add new `CampaignStatus` values (`"ab_testing"`, `"ab_awaiting_winner"`):** breaks existing status switch statements, filters, metrics, and SDK consumers expecting `"sending"` for active in-flight Campaigns (matching the settled precedent in ADR 0040). Keeping `CampaignStatus` unchanged and surfacing `abState.phase` preserves 100% backward compatibility.
- **Update `campaign_recipients.ab_variant_id = winnerVariantId` across all holdout rows when locking a winner:** forces an O(N) bulk write inside a `campaigns FOR UPDATE` transaction for large audiences. Leaving `ab_variant_id = NULL` on `ab_phase = 'holdout'` rows and reading `campaigns.ab_winner_variant_id` makes winner lock O(1) while guaranteeing no holdout row can render without a winner.
- **Store full variant HTML/document payloads inside `ab_test_json`:** would bloat `GET /campaigns` list queries by pulling TOASTed visual documents into `summaryColumns`. Splitting non-primary variant bodies into `ab_variant_content_json` keeps list queries lightweight.
- **Evaluate winners by open rate:** Apple Mail Privacy Protection pre-fetches make open-rate winners noisy and misleading; Verified Human CTR (ADR 0034) excludes both MPP opens and security-scanner clicks.

## Consequences

- `campaigns` gains `ab_test_json`, `ab_variant_content_json`, `ab_test_count`, `ab_holdout_count`, `ab_evaluate_at`, `ab_winner_variant_id`, `ab_winner_selected_by`, `ab_winner_selected_at`, and `ab_summary_json`; `campaign_recipients` gains `ab_phase` and `ab_variant_id`, via an expand-only zero-downtime `L-10` migration (`-- mailquilt:no-transaction`, `NOT VALID` + `VALIDATE CONSTRAINT`, `CREATE INDEX CONCURRENTLY IF NOT EXISTS`).
- `QueueMessageSchema` gains `EvaluateCampaignAbTest`, routed to `send-campaign-scale` / `send-campaign` by Organization dispatch lane.
- `CampaignsApi` gains `POST /organizations/:organizationId/campaigns/:campaignId/ab-winner`, `CampaignSummary` gains `abTest` + `abState`, `Campaign` exposes full `abTest` variant bodies, and `CampaignReport` gains `abTest`.
- Non-A/B Campaigns remain 100% unchanged (`abTest: null`, `abState: null`, `report.abTest: null`).
