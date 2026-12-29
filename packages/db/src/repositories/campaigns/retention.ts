import type { Campaigns, PruneExpiredRecipientsOptions } from "@repo/core";
import {
  CAMPAIGN_RECIPIENT_PRUNE_BATCH_SIZE,
  CAMPAIGN_RECIPIENT_PRUNE_MAX_CHUNKS,
} from "@repo/core";
import { CampaignIdSchema, OrganizationIdSchema } from "@repo/domain";
import { sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect } from "effect";

import {
  requirePositiveInteger,
  snapshotAbSummaryForCampaign,
} from "./shared.ts";

const EXPIRED_CAMPAIGN_WINDOW_SIZE = 500;

const sqlTextArray = (values: readonly string[]) =>
  sql`array[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `
  )}]::text[]`;

interface ExpiredCampaignCursor {
  readonly id: string;
  readonly terminalAt: string;
}

interface ExpiredCampaignRow {
  readonly ab_summary_missing: boolean;
  readonly id: string;
  readonly organization_id: string;
  readonly terminal_at: string;
}

interface PruneChunkRow {
  readonly deleted: number;
  readonly first_campaign_id: string | null;
  readonly has_earlier_rows: boolean;
}

const findExpiredTerminalCampaignWindow = (
  db: EffectPgDatabase,
  cutoff: string,
  cursor: ExpiredCampaignCursor | null
) => {
  const cursorClause =
    cursor === null
      ? sql``
      : sql`and (coalesce(c.sent_at, c.updated_at), c.id) > (${cursor.terminalAt}::timestamptz, ${cursor.id}::text)`;

  return db
    .execute<ExpiredCampaignRow>(sql`
      select
        c.id,
        c.organization_id,
        (c.ab_test_json is not null and c.ab_summary_json is null) as ab_summary_missing,
        coalesce(c.sent_at, c.updated_at)::text as terminal_at
      from campaigns as c
      where c.status in ('sent', 'cancelled')
        and c.recipients_pruned_at is null
        and coalesce(c.sent_at, c.updated_at) < ${cutoff}::timestamptz
        ${cursorClause}
      order by coalesce(c.sent_at, c.updated_at) asc, c.id asc
      limit ${EXPIRED_CAMPAIGN_WINDOW_SIZE}
    `)
    .pipe(
      Effect.map((result) => result.rows),
      Effect.orDie
    );
};

const markPruningStarted = (
  db: EffectPgDatabase,
  campaignIds: readonly string[]
) =>
  campaignIds.length === 0
    ? Effect.void
    : db
        .execute(sql`
          update campaigns as c
          set recipients_pruning_started_at = now()
          where c.id = any(${sqlTextArray(campaignIds)})
            and c.status in ('sent', 'cancelled')
            and c.recipients_pruned_at is null
            and c.recipients_pruning_started_at is null
            and exists (
              select 1
              from campaign_recipients as r
              where r.campaign_id = c.id
            )
        `)
        .pipe(Effect.asVoid, Effect.orDie);

const markPrunedCampaigns = (
  db: EffectPgDatabase,
  campaignIds: readonly string[]
) =>
  campaignIds.length === 0
    ? Effect.void
    : db
        .execute(sql`
          update campaigns as c
          set recipients_pruned_at = now()
          where c.id = any(${sqlTextArray(campaignIds)})
            and c.status in ('sent', 'cancelled')
            and c.recipients_pruned_at is null
            and not exists (
              select 1
              from campaign_recipients as r
              where r.campaign_id = c.id
            )
        `)
        .pipe(Effect.asVoid, Effect.orDie);

const deleteExpiredRecipientChunk = (
  db: EffectPgDatabase,
  campaignIds: readonly string[],
  minCampaignId: string | null,
  chunkSize: number
) => {
  const minCampaignClause =
    minCampaignId === null ? sql`` : sql`and campaign_id >= ${minCampaignId}`;

  return db
    .execute<PruneChunkRow>(sql`
      with doomed as (
        select campaign_id, contact_id
        from campaign_recipients
        where campaign_id = any(${sqlTextArray(campaignIds)})
          ${minCampaignClause}
        order by campaign_id asc, contact_id asc
        limit ${chunkSize}
        for update skip locked
      ),
      removed as (
        delete from campaign_recipients as r
        using doomed as d
        where r.campaign_id = d.campaign_id
          and r.contact_id = d.contact_id
        returning r.campaign_id
      )
      select
        count(*)::int as deleted,
        min(campaign_id) as first_campaign_id,
        exists (
          select 1
          from campaign_recipients as r
          where r.campaign_id = any(${sqlTextArray(campaignIds)})
            ${minCampaignClause}
            and r.campaign_id < (select min(campaign_id) from removed)
        ) as has_earlier_rows
      from removed
    `)
    .pipe(
      Effect.map((result) => result.rows),
      Effect.orDie
    );
};

const snapshotMissingAbSummaries = (
  db: EffectPgDatabase,
  campaignRows: readonly ExpiredCampaignRow[]
) =>
  Effect.gen(function* persistWindowAbSummaries() {
    for (const row of campaignRows) {
      if (row.ab_summary_missing) {
        yield* snapshotAbSummaryForCampaign(
          db,
          OrganizationIdSchema.make(row.organization_id),
          CampaignIdSchema.make(row.id)
        );
      }
    }
  });

const pruneCampaignWindowChunks = (options: {
  readonly chunkSize: number;
  readonly db: EffectPgDatabase;
  readonly initialChunksExecuted: number;
  readonly maxChunks: number;
  readonly windowCampaignIds: readonly string[];
}) =>
  Effect.gen(function* pruneWindow() {
    const { chunkSize, db, maxChunks, windowCampaignIds } = options;
    let chunksExecuted = options.initialChunksExecuted;
    let deletedTotal = 0;
    let minCampaignId: string | null = null;
    let markedPruningStarted = false;

    for (;;) {
      if (chunksExecuted >= maxChunks) {
        yield* markPrunedCampaigns(db, windowCampaignIds);

        return { chunksExecuted, deletedTotal, reachedLimit: true };
      }

      if (!markedPruningStarted) {
        yield* markPruningStarted(db, windowCampaignIds);
        markedPruningStarted = true;
      }

      const rows: readonly PruneChunkRow[] = yield* deleteExpiredRecipientChunk(
        db,
        windowCampaignIds,
        minCampaignId,
        chunkSize
      );

      const deleted = rows[0]?.deleted ?? 0;
      const firstCampaignId = rows[0]?.first_campaign_id ?? null;
      const hasEarlierRows = rows[0]?.has_earlier_rows === true;

      deletedTotal += deleted;

      if (deleted > 0) {
        chunksExecuted += 1;
      }

      if (deleted < chunkSize || firstCampaignId === null) {
        yield* markPrunedCampaigns(db, windowCampaignIds);

        return { chunksExecuted, deletedTotal, reachedLimit: false };
      }

      if (!hasEarlierRows) {
        minCampaignId = firstCampaignId;
      }
    }
  });

export const makeCampaignRetentionMethods = (db: EffectPgDatabase) =>
  ({
    pruneExpiredRecipients: (
      before: DateTime.Utc,
      options?: PruneExpiredRecipientsOptions
    ) =>
      Effect.gen(function* pruneExpiredRecipients() {
        const chunkSize =
          options?.chunkSize ?? CAMPAIGN_RECIPIENT_PRUNE_BATCH_SIZE;

        const maxChunks =
          options?.maxChunks ?? CAMPAIGN_RECIPIENT_PRUNE_MAX_CHUNKS;

        yield* requirePositiveInteger(
          chunkSize,
          "campaign recipient prune chunkSize"
        );
        yield* requirePositiveInteger(
          maxChunks,
          "campaign recipient prune maxChunks"
        );

        const cutoff = DateTime.formatIso(before);
        let totalDeleted = 0;
        let chunksExecuted = 0;
        let cursor: ExpiredCampaignCursor | null = null;

        for (;;) {
          const campaignRows: readonly ExpiredCampaignRow[] =
            yield* findExpiredTerminalCampaignWindow(db, cutoff, cursor);

          if (campaignRows.length === 0) {
            return { deleted: totalDeleted, reachedLimit: false };
          }

          yield* snapshotMissingAbSummaries(db, campaignRows);

          const windowCampaignIds = campaignRows.map((row) => row.id);
          const lastWindowRow = campaignRows.at(-1);

          const windowOutcome = yield* pruneCampaignWindowChunks({
            chunkSize,
            db,
            initialChunksExecuted: chunksExecuted,
            maxChunks,
            windowCampaignIds,
          });

          totalDeleted += windowOutcome.deletedTotal;
          ({ chunksExecuted } = windowOutcome);

          if (windowOutcome.reachedLimit) {
            return { deleted: totalDeleted, reachedLimit: true };
          }

          if (
            campaignRows.length < EXPIRED_CAMPAIGN_WINDOW_SIZE ||
            lastWindowRow === undefined
          ) {
            return { deleted: totalDeleted, reachedLimit: false };
          }

          cursor = {
            id: lastWindowRow.id,
            terminalAt: lastWindowRow.terminal_at,
          };
        }
      }),
  }) satisfies Pick<Campaigns["Service"], "pruneExpiredRecipients">;
