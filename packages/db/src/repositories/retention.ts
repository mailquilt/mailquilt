import {
  OPERATIONAL_RETENTION_BATCH_SIZE,
  OPERATIONAL_RETENTION_MAX_CHUNKS,
  OperationalRetention,
} from "@repo/core";
import type { OperationalRetentionPruneResult } from "@repo/core";
import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { DateTime, Effect, Layer } from "effect";

import { Database } from "../database.ts";

type DatabaseService = typeof Database.Service;

const RETENTION_PARENT_WINDOW_SIZE = 500;

interface CampaignLinkClickCursor {
  readonly id: string;
  readonly terminalAt: string;
}

interface CampaignLinkClickCandidateRow {
  readonly id: string;
  readonly organization_id: string;
  readonly terminal_at: string;
}

interface LinkClickMinKey {
  readonly campaignId: string;
  readonly organizationId: string;
}

interface LinkClickChunkRow {
  readonly deleted: number;
  readonly last_campaign_id: string | null;
  readonly last_organization_id: string | null;
}

interface CompletedParentCursor {
  readonly completedAt: string;
  readonly id: string;
  readonly organizationId: string;
}

interface CompletedParentCandidateRow {
  readonly completed_at: string;
  readonly id: string;
  readonly organization_id: string;
}

interface ParentIdChunkRow {
  readonly deleted: number;
  readonly last_parent_id: string | null;
}

const sqlTextArray = (values: readonly string[]) =>
  sql`array[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `
  )}]::text[]`;

const requirePositiveInteger = (value: number, label: string) => {
  if (!Number.isInteger(value) || value < 1) {
    return Effect.die(new Error(`${label} must be at least 1`));
  }

  return Effect.void;
};

const pruneTableInBoundedChunks = (
  executeChunk: () => Effect.Effect<number>,
  chunkSize: number,
  maxChunks: number
) =>
  Effect.gen(function* drainOperationalTable() {
    let totalDeleted = 0;

    for (let chunk = 0; chunk < maxChunks; chunk += 1) {
      const deleted = yield* executeChunk();

      totalDeleted += deleted;

      if (deleted < chunkSize) {
        return { deleted: totalDeleted, reachedLimit: false };
      }
    }

    return { deleted: totalDeleted, reachedLimit: true };
  });

const findExpiredLinkClickCampaignWindow = (
  db: DatabaseService,
  cutoff: string,
  cursor: CampaignLinkClickCursor | null
) => {
  const cursorClause =
    cursor === null
      ? sql``
      : sql`and (coalesce(c.sent_at, c.updated_at), c.id) > (${cursor.terminalAt}::timestamptz, ${cursor.id}::text)`;

  return db
    .execute<CampaignLinkClickCandidateRow>(sql`
      select
        c.id,
        c.organization_id,
        coalesce(c.sent_at, c.updated_at)::text as terminal_at
      from campaigns as c
      where c.status in ('sent', 'cancelled')
        and c.link_clicks_pruned_at is null
        and coalesce(c.sent_at, c.updated_at) < ${cutoff}::timestamptz
        ${cursorClause}
      order by coalesce(c.sent_at, c.updated_at) asc, c.id asc
      limit ${RETENTION_PARENT_WINDOW_SIZE}
    `)
    .pipe(
      Effect.map((result) => result.rows),
      Effect.orDie
    );
};

const deleteCampaignLinkClickChunk = (
  db: DatabaseService,
  organizationIds: readonly string[],
  campaignIds: readonly string[],
  minKey: LinkClickMinKey | null,
  chunkSize: number
) => {
  const minKeyClause =
    minKey === null
      ? sql``
      : sql`and (organization_id, campaign_id) >= (${minKey.organizationId}::text, ${minKey.campaignId}::text)`;

  return db
    .execute<LinkClickChunkRow>(sql`
      with doomed as (
        select
          organization_id,
          campaign_id,
          contact_id,
          url_hash
        from campaign_recipient_link_clicks
        where organization_id = any(${sqlTextArray(organizationIds)})
          and campaign_id = any(${sqlTextArray(campaignIds)})
          ${minKeyClause}
        order by organization_id asc, campaign_id asc, contact_id asc, url_hash asc
        limit ${chunkSize}
        for update skip locked
      ),
      removed as (
        delete from campaign_recipient_link_clicks as crlc
        using doomed as d
        where crlc.organization_id = d.organization_id
          and crlc.campaign_id = d.campaign_id
          and crlc.contact_id = d.contact_id
          and crlc.url_hash = d.url_hash
        returning crlc.organization_id, crlc.campaign_id
      ),
      last_removed as (
        select organization_id, campaign_id
        from removed
        order by organization_id desc, campaign_id desc
        limit 1
      )
      select
        (select count(*)::int from removed) as deleted,
        (select organization_id from last_removed) as last_organization_id,
        (select campaign_id from last_removed) as last_campaign_id
    `)
    .pipe(
      Effect.map((result) => result.rows),
      Effect.orDie
    );
};

const markPrunedCampaignLinkClicks = (
  db: DatabaseService,
  campaignIds: readonly string[]
) =>
  campaignIds.length === 0
    ? Effect.void
    : db
        .execute(sql`
          update campaigns as c
          set link_clicks_pruned_at = now()
          where c.id = any(${sqlTextArray(campaignIds)})
            and c.status in ('sent', 'cancelled')
            and c.link_clicks_pruned_at is null
            and not exists (
              select 1
              from campaign_recipient_link_clicks as crlc
              where crlc.organization_id = c.organization_id
                and crlc.campaign_id = c.id
            )
        `)
        .pipe(Effect.asVoid, Effect.orDie);

const pruneExpiredCampaignLinkClicks = (
  db: DatabaseService,
  cutoff: string,
  chunkSize: number,
  maxChunks: number
) =>
  Effect.gen(function* drainCampaignLinkClicks() {
    let totalDeleted = 0;
    let chunksExecuted = 0;
    let cursor: CampaignLinkClickCursor | null = null;

    for (;;) {
      const campaignRows: readonly CampaignLinkClickCandidateRow[] =
        yield* findExpiredLinkClickCampaignWindow(db, cutoff, cursor);

      if (campaignRows.length === 0) {
        return { deleted: totalDeleted, reachedLimit: false };
      }

      const windowCampaignIds = campaignRows.map((row) => row.id);

      const windowOrgIds = [
        ...new Set(campaignRows.map((row) => row.organization_id)),
      ];

      const lastWindowRow = campaignRows.at(-1);
      let minKey: LinkClickMinKey | null = null;

      for (;;) {
        if (chunksExecuted >= maxChunks) {
          yield* markPrunedCampaignLinkClicks(db, windowCampaignIds);

          return { deleted: totalDeleted, reachedLimit: true };
        }

        const rows: readonly LinkClickChunkRow[] =
          yield* deleteCampaignLinkClickChunk(
            db,
            windowOrgIds,
            windowCampaignIds,
            minKey,
            chunkSize
          );

        const deleted = rows[0]?.deleted ?? 0;
        const lastOrgId = rows[0]?.last_organization_id ?? null;
        const lastCampaignId = rows[0]?.last_campaign_id ?? null;

        totalDeleted += deleted;

        if (deleted > 0) {
          chunksExecuted += 1;
        }

        if (
          deleted < chunkSize ||
          lastOrgId === null ||
          lastCampaignId === null
        ) {
          break;
        }

        minKey = {
          campaignId: lastCampaignId,
          organizationId: lastOrgId,
        };
      }

      yield* markPrunedCampaignLinkClicks(db, windowCampaignIds);

      if (
        campaignRows.length < RETENTION_PARENT_WINDOW_SIZE ||
        lastWindowRow === undefined
      ) {
        return { deleted: totalDeleted, reachedLimit: false };
      }

      cursor = {
        id: lastWindowRow.id,
        terminalAt: lastWindowRow.terminal_at,
      };
    }
  });

const findExpiredAutomationRunWindow = (
  db: DatabaseService,
  cutoff: string,
  cursor: CompletedParentCursor | null
) => {
  const cursorClause =
    cursor === null
      ? sql``
      : sql`and (ar.completed_at, ar.organization_id, ar.id) > (${cursor.completedAt}::timestamptz, ${cursor.organizationId}::text, ${cursor.id}::text)`;

  return db
    .execute<CompletedParentCandidateRow>(sql`
      select
        ar.id,
        ar.organization_id,
        ar.completed_at::text as completed_at
      from automation_runs as ar
      where ar.status in ('completed', 'exited', 'failed')
        and ar.history_pruned_at is null
        and ar.completed_at < ${cutoff}::timestamptz
        ${cursorClause}
      order by ar.completed_at asc, ar.organization_id asc, ar.id asc
      limit ${RETENTION_PARENT_WINDOW_SIZE}
    `)
    .pipe(
      Effect.map((result) => result.rows),
      Effect.orDie
    );
};

const deleteAutomationDeliveriesChunk = (
  db: DatabaseService,
  runIds: readonly string[],
  minRunId: string | null,
  chunkSize: number
) => {
  const minRunClause =
    minRunId === null ? sql`` : sql`and run_id >= ${minRunId}`;

  return db
    .execute<ParentIdChunkRow>(sql`
      with doomed as (
        select run_id, step_id
        from automation_deliveries
        where run_id = any(${sqlTextArray(runIds)})
          ${minRunClause}
        order by run_id asc, step_id asc
        limit ${chunkSize}
        for update skip locked
      ),
      removed as (
        delete from automation_deliveries as ad
        using doomed as d
        where ad.run_id = d.run_id
          and ad.step_id = d.step_id
        returning ad.run_id
      )
      select
        count(*)::int as deleted,
        max(run_id) as last_parent_id
      from removed
    `)
    .pipe(
      Effect.map((result) => result.rows),
      Effect.orDie
    );
};

const deleteAutomationRunStepsChunk = (
  db: DatabaseService,
  runIds: readonly string[],
  minRunId: string | null,
  chunkSize: number
) => {
  const minRunClause =
    minRunId === null ? sql`` : sql`and run_id >= ${minRunId}`;

  return db
    .execute<ParentIdChunkRow>(sql`
      with doomed as (
        select run_id, step_id
        from automation_run_steps
        where run_id = any(${sqlTextArray(runIds)})
          ${minRunClause}
        order by run_id asc, step_id asc
        limit ${chunkSize}
        for update skip locked
      ),
      removed as (
        delete from automation_run_steps as ars
        using doomed as d
        where ars.run_id = d.run_id
          and ars.step_id = d.step_id
        returning ars.run_id
      )
      select
        count(*)::int as deleted,
        max(run_id) as last_parent_id
      from removed
    `)
    .pipe(
      Effect.map((result) => result.rows),
      Effect.orDie
    );
};

const markPrunedAutomationRuns = (
  db: DatabaseService,
  runIds: readonly string[]
) =>
  runIds.length === 0
    ? Effect.void
    : db
        .execute(sql`
          update automation_runs as ar
          set history_pruned_at = now()
          where ar.id = any(${sqlTextArray(runIds)})
            and ar.status in ('completed', 'exited', 'failed')
            and ar.history_pruned_at is null
            and not exists (
              select 1
              from automation_deliveries as ad
              where ad.organization_id = ar.organization_id
                and ad.run_id = ar.id
            )
            and not exists (
              select 1
              from automation_run_steps as ars
              where ars.organization_id = ar.organization_id
                and ars.run_id = ar.id
            )
        `)
        .pipe(Effect.asVoid, Effect.orDie);

const drainParentWindowChildTable = (
  deleteChunk: (
    minParentId: string | null
  ) => Effect.Effect<readonly ParentIdChunkRow[]>,
  chunkSize: number,
  maxChunks: number,
  startingChunks: number
) =>
  Effect.gen(function* drainChildChunks() {
    let deletedTotal = 0;
    let chunksExecuted = startingChunks;
    let minParentId: string | null = null;

    for (;;) {
      if (chunksExecuted >= maxChunks) {
        return {
          chunksExecuted,
          deleted: deletedTotal,
          reachedLimit: true,
        };
      }

      const rows: readonly ParentIdChunkRow[] = yield* deleteChunk(minParentId);
      const deleted = rows[0]?.deleted ?? 0;
      const lastParentId = rows[0]?.last_parent_id ?? null;

      deletedTotal += deleted;

      if (deleted > 0) {
        chunksExecuted += 1;
      }

      if (deleted < chunkSize || lastParentId === null) {
        return {
          chunksExecuted,
          deleted: deletedTotal,
          reachedLimit: false,
        };
      }

      minParentId = lastParentId;
    }
  });

const pruneExpiredAutomationHistory = (
  db: DatabaseService,
  cutoff: string,
  chunkSize: number,
  maxChunks: number
) =>
  Effect.gen(function* drainAutomationHistory() {
    let deliveriesDeleted = 0;
    let stepsDeleted = 0;
    let deliveriesChunks = 0;
    let stepsChunks = 0;
    let cursor: CompletedParentCursor | null = null;

    for (;;) {
      const runRows: readonly CompletedParentCandidateRow[] =
        yield* findExpiredAutomationRunWindow(db, cutoff, cursor);

      if (runRows.length === 0) {
        return {
          automationDeliveries: deliveriesDeleted,
          automationRunSteps: stepsDeleted,
          reachedLimit: false,
        };
      }

      const windowRunIds = runRows.map((row) => row.id);
      const lastWindowRow = runRows.at(-1);

      const deliveriesPass = yield* drainParentWindowChildTable(
        (minRunId) =>
          deleteAutomationDeliveriesChunk(
            db,
            windowRunIds,
            minRunId,
            chunkSize
          ),
        chunkSize,
        maxChunks,
        deliveriesChunks
      );

      deliveriesDeleted += deliveriesPass.deleted;
      deliveriesChunks = deliveriesPass.chunksExecuted;

      const stepsPass = yield* drainParentWindowChildTable(
        (minRunId) =>
          deleteAutomationRunStepsChunk(db, windowRunIds, minRunId, chunkSize),
        chunkSize,
        maxChunks,
        stepsChunks
      );

      stepsDeleted += stepsPass.deleted;
      stepsChunks = stepsPass.chunksExecuted;

      yield* markPrunedAutomationRuns(db, windowRunIds);

      if (deliveriesPass.reachedLimit || stepsPass.reachedLimit) {
        return {
          automationDeliveries: deliveriesDeleted,
          automationRunSteps: stepsDeleted,
          reachedLimit: true,
        };
      }

      if (
        runRows.length < RETENTION_PARENT_WINDOW_SIZE ||
        lastWindowRow === undefined
      ) {
        return {
          automationDeliveries: deliveriesDeleted,
          automationRunSteps: stepsDeleted,
          reachedLimit: false,
        };
      }

      cursor = {
        completedAt: lastWindowRow.completed_at,
        id: lastWindowRow.id,
        organizationId: lastWindowRow.organization_id,
      };
    }
  });

const findExpiredContactImportWindow = (
  db: DatabaseService,
  cutoff: string,
  cursor: CompletedParentCursor | null
) => {
  const cursorClause =
    cursor === null
      ? sql``
      : sql`and (ci.completed_at, ci.organization_id, ci.id) > (${cursor.completedAt}::timestamptz, ${cursor.organizationId}::text, ${cursor.id}::text)`;

  return db
    .execute<CompletedParentCandidateRow>(sql`
      select
        ci.id,
        ci.organization_id,
        ci.completed_at::text as completed_at
      from contact_imports as ci
      where ci.status in ('completed', 'failed')
        and ci.skipped_rows_pruned_at is null
        and ci.completed_at < ${cutoff}::timestamptz
        ${cursorClause}
      order by ci.completed_at asc, ci.organization_id asc, ci.id asc
      limit ${RETENTION_PARENT_WINDOW_SIZE}
    `)
    .pipe(
      Effect.map((result) => result.rows),
      Effect.orDie
    );
};

const deleteImportSkippedRowsChunk = (
  db: DatabaseService,
  importIds: readonly string[],
  minImportId: string | null,
  chunkSize: number
) => {
  const minImportClause =
    minImportId === null ? sql`` : sql`and import_id >= ${minImportId}`;

  return db
    .execute<ParentIdChunkRow>(sql`
      with doomed as (
        select import_id, row_number
        from contact_import_skipped_rows
        where import_id = any(${sqlTextArray(importIds)})
          ${minImportClause}
        order by import_id asc, row_number asc
        limit ${chunkSize}
        for update skip locked
      ),
      removed as (
        delete from contact_import_skipped_rows as sr
        using doomed as d
        where sr.import_id = d.import_id
          and sr.row_number = d.row_number
        returning sr.import_id
      )
      select
        count(*)::int as deleted,
        max(import_id) as last_parent_id
      from removed
    `)
    .pipe(
      Effect.map((result) => result.rows),
      Effect.orDie
    );
};

const markPrunedContactImports = (
  db: DatabaseService,
  importIds: readonly string[]
) =>
  importIds.length === 0
    ? Effect.void
    : db
        .execute(sql`
          update contact_imports as ci
          set skipped_rows_pruned_at = now()
          where ci.id = any(${sqlTextArray(importIds)})
            and ci.status in ('completed', 'failed')
            and ci.skipped_rows_pruned_at is null
            and not exists (
              select 1
              from contact_import_skipped_rows as sr
              where sr.import_id = ci.id
                and sr.organization_id = ci.organization_id
            )
        `)
        .pipe(Effect.asVoid, Effect.orDie);

const pruneExpiredImportSkippedRows = (
  db: DatabaseService,
  cutoff: string,
  chunkSize: number,
  maxChunks: number
) =>
  Effect.gen(function* drainImportSkippedRows() {
    let totalDeleted = 0;
    let chunksExecuted = 0;
    let cursor: CompletedParentCursor | null = null;

    for (;;) {
      const importRows: readonly CompletedParentCandidateRow[] =
        yield* findExpiredContactImportWindow(db, cutoff, cursor);

      if (importRows.length === 0) {
        return { deleted: totalDeleted, reachedLimit: false };
      }

      const windowImportIds = importRows.map((row) => row.id);
      const lastWindowRow = importRows.at(-1);

      const pass = yield* drainParentWindowChildTable(
        (minImportId) =>
          deleteImportSkippedRowsChunk(
            db,
            windowImportIds,
            minImportId,
            chunkSize
          ),
        chunkSize,
        maxChunks,
        chunksExecuted
      );

      totalDeleted += pass.deleted;
      ({ chunksExecuted } = pass);

      yield* markPrunedContactImports(db, windowImportIds);

      if (pass.reachedLimit) {
        return { deleted: totalDeleted, reachedLimit: true };
      }

      if (
        importRows.length < RETENTION_PARENT_WINDOW_SIZE ||
        lastWindowRow === undefined
      ) {
        return { deleted: totalDeleted, reachedLimit: false };
      }

      cursor = {
        completedAt: lastWindowRow.completed_at,
        id: lastWindowRow.id,
        organizationId: lastWindowRow.organization_id,
      };
    }
  });

const resolveConfirmationCutoff = (
  confirmationRetentionCutoff: DateTime.Utc | undefined,
  fixedRetentionCutoff: DateTime.Utc
) => DateTime.formatIso(confirmationRetentionCutoff ?? fixedRetentionCutoff);

const recordExpiredConsentEvents = (
  executeDeleteChunk: (query: SQL) => Effect.Effect<number>,
  nowIso: string,
  chunkSize: number,
  maxChunks: number
) =>
  pruneTableInBoundedChunks(
    () =>
      executeDeleteChunk(sql`
        with candidates as (
          select
            s.id,
            s.organization_id,
            s.contact_id,
            s.list_id,
            s.consent_expires_at
          from subscriptions s
          where s.status = 'subscribed'
            and s.consent_expires_at is not null
            and s.consent_expired_recorded_at is null
            and s.consent_expires_at <= ${nowIso}::timestamptz
          order by s.consent_expires_at asc, s.id asc
          limit ${chunkSize}
          for update of s skip locked
        ),
        marked as (
          update subscriptions s
          set consent_expired_recorded_at = ${nowIso}::timestamptz
          from candidates c
          where s.id = c.id
          returning
            s.organization_id,
            s.contact_id,
            s.list_id
        ),
        inserted as (
          insert into contact_consent_events (
            organization_id,
            contact_id,
            list_id,
            action,
            source,
            ip_address,
            user_agent,
            occurred_at
          )
          select
            m.organization_id,
            m.contact_id,
            m.list_id,
            'consent_expired',
            'system',
            null,
            null,
            ${nowIso}::timestamptz
          from marked m
          returning 1
        )
        select count(*)::int as deleted from inserted
      `),
    chunkSize,
    maxChunks
  );

/**
 * Bounded `FOR UPDATE SKIP LOCKED` operational table retention pruner in
 * Postgres. Deletes expired rows in fixed-size chunks with a per-table chunk
 * cap so daily maintenance drains backlogs across days without stalling
 * transactions or hitting `statement_timeout`.
 */
export const OperationalRetentionLive = Layer.effect(
  OperationalRetention,
  Effect.gen(function* operationalRetentionRepository() {
    const db = yield* Database;

    const executeDeleteChunk = (query: SQL) =>
      db.execute<{ readonly deleted: number }>(query).pipe(
        Effect.map(({ rows }) => rows[0]?.deleted ?? 0),
        Effect.orDie
      );

    return {
      prune: (input) =>
        Effect.gen(function* pruneOperationalTables() {
          const chunkSize = input.chunkSize ?? OPERATIONAL_RETENTION_BATCH_SIZE;

          const maxChunks =
            input.maxChunksPerTable ?? OPERATIONAL_RETENTION_MAX_CHUNKS;

          yield* requirePositiveInteger(
            chunkSize,
            "operational retention chunkSize"
          );
          yield* requirePositiveInteger(
            maxChunks,
            "operational retention maxChunksPerTable"
          );

          const eventCutoff =
            input.eventRetentionCutoff === null
              ? null
              : DateTime.formatIso(input.eventRetentionCutoff);

          const fixedCutoff = DateTime.formatIso(input.fixedRetentionCutoff);

          const confirmationCutoff = resolveConfirmationCutoff(
            input.confirmationRetentionCutoff,
            input.fixedRetentionCutoff
          );

          const nowIso = DateTime.formatIso(input.now);

          let reachedLimit = false;

          let transactionalMessagesDeleted = 0;
          let campaignRecipientLinkClicksDeleted = 0;
          let automationDeliveriesDeleted = 0;
          let automationRunStepsDeleted = 0;

          if (eventCutoff !== null) {
            const transactionalResult = yield* pruneTableInBoundedChunks(
              () =>
                executeDeleteChunk(sql`
                  with doomed as (
                    select id
                    from transactional_messages
                    where status in ('sent', 'failed', 'cancelled', 'sandbox')
                      and created_at < ${eventCutoff}::timestamptz
                    order by created_at asc, id asc
                    limit ${chunkSize}
                    for update skip locked
                  ),
                  removed as (
                    delete from transactional_messages
                    where id in (select id from doomed)
                    returning 1
                  )
                  select count(*)::int as deleted from removed
                `),
              chunkSize,
              maxChunks
            );

            transactionalMessagesDeleted = transactionalResult.deleted;
            reachedLimit ||= transactionalResult.reachedLimit;

            const linkClicksResult = yield* pruneExpiredCampaignLinkClicks(
              db,
              eventCutoff,
              chunkSize,
              maxChunks
            );

            campaignRecipientLinkClicksDeleted = linkClicksResult.deleted;
            reachedLimit ||= linkClicksResult.reachedLimit;

            const automationHistoryResult =
              yield* pruneExpiredAutomationHistory(
                db,
                eventCutoff,
                chunkSize,
                maxChunks
              );

            automationDeliveriesDeleted =
              automationHistoryResult.automationDeliveries;
            automationRunStepsDeleted =
              automationHistoryResult.automationRunSteps;
            reachedLimit ||= automationHistoryResult.reachedLimit;
          }

          const confirmationResult = yield* pruneTableInBoundedChunks(
            () =>
              executeDeleteChunk(sql`
                with doomed as (
                  select organization_id, provider_message_id
                  from confirmation_deliveries
                  where created_at < ${confirmationCutoff}::timestamptz
                  order by created_at asc, organization_id asc, provider_message_id asc
                  limit ${chunkSize}
                  for update skip locked
                ),
                removed as (
                  delete from confirmation_deliveries as cd
                  using doomed as d
                  where cd.organization_id = d.organization_id
                    and cd.provider_message_id = d.provider_message_id
                  returning 1
                )
                select count(*)::int as deleted from removed
              `),
            chunkSize,
            maxChunks
          );

          reachedLimit ||= confirmationResult.reachedLimit;

          const confirmationClaimsResult = yield* pruneTableInBoundedChunks(
            () =>
              executeDeleteChunk(sql`
                with doomed as (
                  select organization_id, claim_id
                  from confirmation_delivery_claims
                  where created_at < ${confirmationCutoff}::timestamptz
                  order by created_at asc, organization_id asc, claim_id asc
                  limit ${chunkSize}
                  for update skip locked
                ),
                removed as (
                  delete from confirmation_delivery_claims as cdc
                  using doomed as d
                  where cdc.organization_id = d.organization_id
                    and cdc.claim_id = d.claim_id
                  returning 1
                )
                select count(*)::int as deleted from removed
              `),
            chunkSize,
            maxChunks
          );

          reachedLimit ||= confirmationClaimsResult.reachedLimit;

          const skippedRowsResult = yield* pruneExpiredImportSkippedRows(
            db,
            fixedCutoff,
            chunkSize,
            maxChunks
          );

          reachedLimit ||= skippedRowsResult.reachedLimit;

          const billingWebhooksResult = yield* pruneTableInBoundedChunks(
            () =>
              executeDeleteChunk(sql`
                with doomed as (
                  select provider, event_id
                  from billing_webhook_events
                  where processed_at < ${fixedCutoff}::timestamptz
                  order by processed_at asc, provider asc, event_id asc
                  limit ${chunkSize}
                  for update skip locked
                ),
                removed as (
                  delete from billing_webhook_events as bwe
                  using doomed as d
                  where bwe.provider = d.provider
                    and bwe.event_id = d.event_id
                  returning 1
                )
                select count(*)::int as deleted from removed
              `),
            chunkSize,
            maxChunks
          );

          reachedLimit ||= billingWebhooksResult.reachedLimit;

          const outboundDeliveriesResult = yield* pruneTableInBoundedChunks(
            () =>
              executeDeleteChunk(sql`
                with doomed as (
                  select id
                  from outbound_webhook_deliveries
                  where status in ('delivered', 'failed')
                    and created_at < ${fixedCutoff}::timestamptz
                  order by created_at asc, id asc
                  limit ${chunkSize}
                  for update skip locked
                ),
                removed as (
                  delete from outbound_webhook_deliveries
                  where id in (select id from doomed)
                  returning 1
                )
                select count(*)::int as deleted from removed
              `),
            chunkSize,
            maxChunks
          );

          reachedLimit ||= outboundDeliveriesResult.reachedLimit;

          const providerWebhookDeliveriesResult =
            yield* pruneTableInBoundedChunks(
              () =>
                executeDeleteChunk(sql`
                  with doomed as (
                    select id
                    from provider_webhook_deliveries
                    where received_at < ${fixedCutoff}::timestamptz
                    order by received_at asc, id asc
                    limit ${chunkSize}
                    for update skip locked
                  ),
                  removed as (
                    delete from provider_webhook_deliveries
                    where id in (select id from doomed)
                    returning 1
                  )
                  select count(*)::int as deleted from removed
                `),
              chunkSize,
              maxChunks
            );

          reachedLimit ||= providerWebhookDeliveriesResult.reachedLimit;

          const sessionsResult = yield* pruneTableInBoundedChunks(
            () =>
              executeDeleteChunk(sql`
                with doomed as (
                  select id
                  from sessions
                  where expires_at < ${nowIso}::timestamptz
                  order by expires_at asc, id asc
                  limit ${chunkSize}
                  for update skip locked
                ),
                removed as (
                  delete from sessions
                  where id in (select id from doomed)
                  returning 1
                )
                select count(*)::int as deleted from removed
              `),
            chunkSize,
            maxChunks
          );

          reachedLimit ||= sessionsResult.reachedLimit;

          const verificationsResult = yield* pruneTableInBoundedChunks(
            () =>
              executeDeleteChunk(sql`
                with doomed as (
                  select id
                  from verifications
                  where expires_at < ${nowIso}::timestamptz
                  order by expires_at asc, id asc
                  limit ${chunkSize}
                  for update skip locked
                ),
                removed as (
                  delete from verifications
                  where id in (select id from doomed)
                  returning 1
                )
                select count(*)::int as deleted from removed
              `),
            chunkSize,
            maxChunks
          );

          reachedLimit ||= verificationsResult.reachedLimit;

          const altchaChallengesResult = yield* pruneTableInBoundedChunks(
            () =>
              executeDeleteChunk(sql`
                with doomed as (
                  select challenge_hash
                  from altcha_consumed_challenges
                  where expires_at < ${nowIso}::timestamptz
                  order by expires_at asc, challenge_hash asc
                  limit ${chunkSize}
                  for update skip locked
                ),
                removed as (
                  delete from altcha_consumed_challenges
                  where challenge_hash in (select challenge_hash from doomed)
                  returning 1
                )
                select count(*)::int as deleted from removed
              `),
            chunkSize,
            maxChunks
          );

          reachedLimit ||= altchaChallengesResult.reachedLimit;

          const mcpAndConsent = yield* Effect.gen(
            function* pruneMcpAndConsent() {
              const codes = yield* pruneTableInBoundedChunks(
                () =>
                  executeDeleteChunk(sql`
                    with doomed as (
                      select id
                      from mcp_oauth_codes
                      where expires_at < ${nowIso}::timestamptz
                      order by expires_at asc, id asc
                      limit ${chunkSize}
                      for update skip locked
                    ),
                    removed as (
                      delete from mcp_oauth_codes
                      where id in (select id from doomed)
                      returning 1
                    )
                    select count(*)::int as deleted from removed
                  `),
                chunkSize,
                maxChunks
              );

              const tokens = yield* pruneTableInBoundedChunks(
                () =>
                  executeDeleteChunk(sql`
                    with doomed as (
                      select id
                      from mcp_oauth_tokens
                      where refresh_token_expires_at < ${nowIso}::timestamptz
                        or (revoked_at is not null and revoked_at < ${fixedCutoff}::timestamptz)
                      order by refresh_token_expires_at asc, id asc
                      limit ${chunkSize}
                      for update skip locked
                    ),
                    removed as (
                      delete from mcp_oauth_tokens
                      where id in (select id from doomed)
                      returning 1
                    )
                    select count(*)::int as deleted from removed
                  `),
                chunkSize,
                maxChunks
              );

              const approvals = yield* pruneTableInBoundedChunks(
                () =>
                  executeDeleteChunk(sql`
                    with doomed as (
                      select id
                      from mcp_approval_requests
                      where expires_at < ${fixedCutoff}::timestamptz
                      order by expires_at asc, id asc
                      limit ${chunkSize}
                      for update skip locked
                    ),
                    removed as (
                      delete from mcp_approval_requests
                      where id in (select id from doomed)
                      returning 1
                    )
                    select count(*)::int as deleted from removed
                  `),
                chunkSize,
                maxChunks
              );

              // WARNING: records one idempotent `consent_expired` audit event per expired implied Subscription without altering `status`, so Contact Detail retains list history and shows the Expired badge + Upgrade action while SQL eligibility gates automatically exclude the Contact from marketing sends.
              const consentExpired = yield* recordExpiredConsentEvents(
                executeDeleteChunk,
                nowIso,
                chunkSize,
                maxChunks
              );

              return {
                approvals: approvals.deleted,
                codes: codes.deleted,
                consentExpired: consentExpired.deleted,
                reachedLimit:
                  codes.reachedLimit ||
                  tokens.reachedLimit ||
                  approvals.reachedLimit ||
                  consentExpired.reachedLimit,
                tokens: tokens.deleted,
              };
            }
          );

          reachedLimit ||= mcpAndConsent.reachedLimit;

          return {
            automationDeliveries: automationDeliveriesDeleted,
            automationRunSteps: automationRunStepsDeleted,
            billingWebhookEvents: billingWebhooksResult.deleted,
            campaignRecipientLinkClicks: campaignRecipientLinkClicksDeleted,
            confirmationDeliveries: confirmationResult.deleted,
            consentExpiredEvents: mcpAndConsent.consentExpired,
            contactImportSkippedRows: skippedRowsResult.deleted,
            mcpApprovalRequests: mcpAndConsent.approvals,
            mcpOAuthCodes: mcpAndConsent.codes,
            mcpOAuthTokens: mcpAndConsent.tokens,
            reachedLimit,
            sessions: sessionsResult.deleted,
            transactionalMessages: transactionalMessagesDeleted,
            verifications: verificationsResult.deleted,
          } satisfies OperationalRetentionPruneResult;
        }),
    };
  })
);
