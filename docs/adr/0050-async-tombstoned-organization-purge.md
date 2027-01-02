# Organization deletion tombstones synchronously and purges tenant rows asynchronously in independently committed batches

Deleting an Organization removes every tenant-scoped row across more than forty tables (including high-volume tables such as `delivery_events`, `campaign_recipients`, `contact_events`, `contacts`, `subscriptions`, and `contact_consent_events`) and deletes uploaded images from object storage.

Previously, `OrganizationsLive.remove` (`DELETE /api/organizations/:organizationId`) and `BillingAccountsLive.purgeExpiredOrganizations` ran every 5,000-row child-table delete batch inside one open Postgres transaction while holding `FOR UPDATE` on `organizations` (and `billing_accounts` during expired-org purges). Although each individual `DELETE` stayed below the 30-second `statement_timeout`, deleting a large Organization held a single open transaction for the entire multi-table purge—pinning Postgres's global `xmin` horizon (stalling `AUTOVACUUM` database-wide), risking Bun's 120-second HTTP `idleTimeout`, and rolling back the entire purge on any transient error.

We now separate **tombstoning** from **row purging**:

- `organizations.deleting_at` (`timestamptz`, nullable) marks an Organization as deleted and queued for asynchronous purge, indexed by the partial index `organizations_deleting_at_idx` (`(deleting_at, id) WHERE deleting_at IS NOT NULL`).
- `organizations_deleting_state_check` enforces in SQL that any tombstoned Organization (`deleting_at IS NOT NULL`) must simultaneously have `suspended_at IS NOT NULL`, `billing_account_id IS NULL`, `tracking_domain IS NULL`, `public_pages_domain IS NULL`, `public_archive_enabled = false`, and `public_archive_slug IS NULL`.
- On `DELETE /api/organizations/:organizationId` (`OrganizationsLive.remove`) and 30-day expired-plan purge (`BillingAccountsLive.purgeExpiredOrganizations`), one short atomic transaction:
  1. Verifies authorization (`requireActingRole(..., "owner", "update")`) or billing expiry under lock (`billing_accounts` `FOR NO KEY UPDATE`, then `organizations` `FOR UPDATE`).
  2. Clears globally unique slots (`billing_account_id`, `tracking_domain`, `public_pages_domain`, `public_archive_slug`, and `lists.signup_form_slug` / `signup_form_enabled`), stamps `deleting_at = now()` and `suspended_at = coalesce(suspended_at, now())`, cancels/pauses active Campaigns and Automations, and enqueues `PurgeOrganization({ organizationId })` on `pg-boss` in the same transaction (ADR 0014, ADR 0022).
- Every Organization membership, API key, MCP OAuth, session, image, and instance-admin lookup filters `deleting_at IS NULL` so a tombstoned Organization disappears immediately and returns `OrganizationNotFound` (`404`), while its hosted billing seat, custom domains, archive slug, and signup-form slugs are immediately reusable.
- The `PurgeOrganization` background worker runs `deleteOrganizationRowsBatch` in **independently committed** 5,000-row transactions per table (bounded per delivery to `MAX_ORG_PURGE_CHUNKS_PER_RUN` chunks, re-enqueueing with `singletonKey: organizationId` if more rows remain). Uploaded image keys returned from committed `images` batches are deleted from `Storage` best-effort after commit. Once all child tables are empty, a final short transaction executes `DELETE FROM organizations WHERE id = $1 AND deleting_at IS NOT NULL` (cascading `members` so `members_ensure_organization_has_owner` sees the Organization removed).
- Daily `maintenance` re-enqueues `PurgeOrganization` for any `organizations` row with `deleting_at IS NOT NULL` as a crash/job-loss backstop.

## Considered Options

- **Keep all 5,000-row batches inside one `db.transaction`:** Preserves single-transaction rollback on failure, but pins Postgres's global `xmin` horizon across the entire purge and risks HTTP request timeouts on large Organizations.
- **Database `ON DELETE CASCADE` from `DELETE FROM organizations`:** Runs as one unbounded statement that hits the 30-second `statement_timeout` and holds long locks across all child tables.

## Consequences

- **Zero global `xmin` pinning & predictable HTTP latency:** `DELETE /api/organizations/:organizationId` completes in milliseconds regardless of audience size, and background purges commit every 5,000 rows so `AUTOVACUUM` can reclaim dead tuples continuously.
- **Crash-safe and idempotent:** Every purge step deletes strictly by `organization_id` on rows whose parent carries `deleting_at IS NOT NULL`; retrying or re-running `PurgeOrganization` after a worker crash resumes from remaining rows cleanly.
- **Rolling-deploy safe:** Adding nullable `deleting_at` with `NOT VALID` → `VALIDATE CONSTRAINT` and `CREATE INDEX CONCURRENTLY` is strictly expand-only.
