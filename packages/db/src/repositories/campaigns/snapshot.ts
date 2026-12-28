import type { ApprovalCommitGuard, Campaigns } from "@repo/core";
import {
  CAMPAIGN_DISPATCH_WINDOW_SIZE,
  CAMPAIGN_SNAPSHOT_CHUNK_SIZE,
  currentOrganizationId,
} from "@repo/core";
import type {
  Campaign,
  CampaignId,
  CampaignWarmupRamp,
  OrganizationId,
  WarmupDayBatchPlan,
} from "@repo/domain";
import {
  buildWarmupDayBatchPlan,
  CampaignAudienceRequired,
  CampaignNotDraft,
  CampaignNotFound,
  computeSampleSize,
  effectiveWarmupSampleSize,
  NoSubscribedContacts,
  OrganizationSuspended,
  PostalAddressRequired,
  ProviderConnectionNotFound,
  SAMPLE_FIRST_MAX_SIZE,
  SAMPLE_FIRST_MIN_RECIPIENTS,
  SAMPLE_FIRST_RATE,
  warmupDayMaxBatch,
} from "@repo/domain";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Option } from "effect";

import {
  billingAccounts,
  campaignRecipients,
  campaignSegments,
  campaigns,
  providerConnections,
  smtpBounceMailboxes,
} from "../../schema.ts";
import {
  connectionSupportsFeedback,
  decodeWarmupRampJson,
  inOrganization,
  loadCampaignRecipientsConfig,
  loadCampaignRecipientsSql,
  lockCampaignListsForSend,
  lockCampaignSegmentsForSend,
  lockOrganizationForSend,
  matchesCheckedSend,
  NO_SCHEDULE,
} from "./shared.ts";
import type { CampaignLookups } from "./shared.ts";

const SAMPLE_HASH_MODULUS = 10_000;

const SAMPLE_HASH_THRESHOLD = Math.round(
  SAMPLE_HASH_MODULUS * SAMPLE_FIRST_RATE
);

const SAMPLE_FIRST_SATURATION_RECIPIENTS = Math.ceil(
  SAMPLE_FIRST_MAX_SIZE / SAMPLE_FIRST_RATE
);

interface SampleSnapshotResult {
  readonly batchesToEnqueue: number;
  readonly recipients: number;
  readonly sampleSize: number | null;
}

interface SnapshotChunkInsertResult {
  readonly fetchedCount: number;
  readonly insertedCount: number;
  readonly lastContactId: string | null;
  readonly nextBatch: number;
}

const requireCampaignRecipientsSql = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  id: CampaignId
) =>
  Effect.gen(function* loadRequiredRecipients() {
    const recipientsConfig = yield* loadCampaignRecipientsConfig(
      db,
      organization,
      id,
      { applyExclusions: true }
    );

    if (
      recipientsConfig.listIds.length === 0 &&
      recipientsConfig.targetSegments.length === 0
    ) {
      return yield* new CampaignAudienceRequired();
    }

    return recipientsConfig.query;
  });

const probeRecipientCount = (
  db: EffectPgDatabase,
  recipientsQuery: SQL,
  limit: number
) =>
  db
    .execute<{ readonly probe_count: number }>(sql`
      select count(*)::int as probe_count
      from (
        select 1
        from (${recipientsQuery}) as r
        limit ${limit}
      ) as probe
    `)
    .pipe(
      Effect.map((result) => result.rows[0]?.probe_count ?? 0),
      Effect.orDie
    );

const warmupBatchCaseSql = (
  ordinalExpr: SQL,
  plan: WarmupDayBatchPlan,
  batchSize: number
) => {
  const branches: SQL[] = [];

  for (const day of plan.days) {
    if (
      day.nonSampleStartOrdinal === null ||
      day.nonSampleEndOrdinal === null
    ) {
      continue;
    }

    branches.push(
      sql`when (${ordinalExpr}) <= ${day.nonSampleEndOrdinal} then (${day.nonSampleStartBatch} + (((${ordinalExpr}) - ${day.nonSampleStartOrdinal}) / ${batchSize})::int)`
    );
  }

  if (branches.length === 0) {
    return sql`(${plan.uncappedStartBatch} + (((${ordinalExpr}) - 1) / ${batchSize})::int)`;
  }

  return sql`(case ${sql.join(branches, sql` `)} else (${plan.uncappedStartBatch} + (((${ordinalExpr}) - ${plan.totalCappedNonSampleRecipients + 1}) / ${batchSize})::int) end)`;
};

const snapshotRecipientsInChunks = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  campaignId: CampaignId,
  recipientsQuery: SQL,
  batchSize: number,
  initialBatchOffset: number,
  chunkSize: number = CAMPAIGN_SNAPSHOT_CHUNK_SIZE,
  warmupPlan: WarmupDayBatchPlan | null = null
) =>
  Effect.gen(function* insertChunks() {
    let offset = 0;
    let lastContactId: string | null = null;

    for (;;) {
      const keysetClause: SQL =
        lastContactId === null ? sql`` : sql`where r.id > ${lastContactId}`;

      const ordinalExpr = sql`(${offset} + row_number() over (order by c.id))`;

      const batchExpr =
        warmupPlan === null
          ? sql`(${initialBatchOffset} + ((${offset} + row_number() over (order by c.id) - 1) / ${batchSize})::int)`
          : warmupBatchCaseSql(ordinalExpr, warmupPlan, batchSize);

      const result = yield* db
        .execute<{
          readonly inserted_count: number;
          readonly last_contact_id: string | null;
        }>(sql`
          with chunk as (
            select r.id, r.email
            from (${recipientsQuery}) as r
            ${keysetClause}
            order by r.id asc
            limit ${chunkSize}
          ),
          inserted as (
            insert into ${campaignRecipients} (organization_id, campaign_id, contact_id, email, batch)
            select
              ${organization},
              ${campaignId},
              c.id,
              c.email,
              ${batchExpr}
            from chunk as c
            returning contact_id
          )
          select
            count(*)::int as inserted_count,
            max(contact_id) as last_contact_id
          from inserted
        `)
        .pipe(Effect.orDie);

      const [row] = result.rows;
      const insertedCount = row?.inserted_count ?? 0;

      offset += insertedCount;
      lastContactId = row?.last_contact_id ?? null;

      if (insertedCount < chunkSize || lastContactId === null) {
        break;
      }
    }

    return offset;
  });

const snapshotRankedSampleFirst = (options: {
  readonly batchSize: number;
  readonly campaignId: CampaignId;
  readonly db: EffectPgDatabase;
  readonly organization: OrganizationId;
  readonly recipientsQuery: SQL;
  readonly sampleBatches: number;
  readonly targetSampleSize: number;
  readonly warmupPlan: WarmupDayBatchPlan | null;
}) =>
  Effect.gen(function* runRankedSampleSnapshot() {
    const {
      batchSize,
      campaignId,
      db,
      organization,
      recipientsQuery,
      sampleBatches,
      targetSampleSize,
      warmupPlan,
    } = options;

    const nonSampleBatchExpr =
      warmupPlan === null
        ? sql`(${sampleBatches} + ((rn - ${targetSampleSize} - 1) / ${batchSize})::int)`
        : warmupBatchCaseSql(
            sql`(rn - ${targetSampleSize})`,
            warmupPlan,
            batchSize
          );

    const snapshot = yield* db
      .execute<{
        readonly last_sample_batch: number;
        readonly recipients: number;
        readonly sample_size: number;
      }>(sql`
        with ranked as (
          select
            r.id,
            r.email,
            row_number() over (
              order by hashtextextended(r.id || ':' || ${campaignId}, 0), r.id
            ) as rn
          from (${recipientsQuery}) as r
        ),
        snapshot as (
          insert into ${campaignRecipients} (organization_id, campaign_id, contact_id, email, batch, is_sample)
          select
            ${organization},
            ${campaignId},
            id,
            email,
            case
              when rn <= ${targetSampleSize}
                then ((rn - 1) / ${batchSize})::int
              else ${nonSampleBatchExpr}
            end,
            (rn <= ${targetSampleSize})
          from ranked
          order by id asc
          returning batch, is_sample
        )
        select
          count(*)::int as recipients,
          count(*) filter (where is_sample)::int as sample_size,
          coalesce(max(batch) filter (where is_sample), -1)::int as last_sample_batch
        from snapshot
      `)
      .pipe(Effect.orDie);

    const [row] = snapshot.rows;
    const recipients = row?.recipients ?? 0;
    const actualSampleSize = row?.sample_size ?? 0;

    return {
      batchesToEnqueue:
        actualSampleSize > 0
          ? (row?.last_sample_batch ?? -1) + 1
          : Math.ceil(recipients / batchSize),
      recipients,
      sampleSize: actualSampleSize > 0 ? actualSampleSize : null,
    } satisfies SampleSnapshotResult;
  });

const snapshotSampleFirstRecipients = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  campaignId: CampaignId,
  recipientsQuery: SQL,
  batchSize: number,
  boundedCount: number,
  warmupRamp: CampaignWarmupRamp | null = null
) =>
  Effect.gen(function* insertSampleFirst() {
    if (boundedCount === 0) {
      return {
        batchesToEnqueue: 0,
        recipients: 0,
        sampleSize: null,
      } satisfies SampleSnapshotResult;
    }

    const targetSampleSize = effectiveWarmupSampleSize(
      computeSampleSize(boundedCount),
      warmupRamp
    );

    if (targetSampleSize === null) {
      const warmupPlan =
        warmupRamp === null
          ? null
          : buildWarmupDayBatchPlan(warmupRamp.dailyLimits, batchSize, 0);

      const recipients = yield* snapshotRecipientsInChunks(
        db,
        organization,
        campaignId,
        recipientsQuery,
        batchSize,
        0,
        CAMPAIGN_SNAPSHOT_CHUNK_SIZE,
        warmupPlan
      );

      return {
        batchesToEnqueue: Math.ceil(recipients / batchSize),
        recipients,
        sampleSize: null,
      } satisfies SampleSnapshotResult;
    }

    const sampleBatches = Math.ceil(targetSampleSize / batchSize);

    const warmupPlan =
      warmupRamp === null
        ? null
        : buildWarmupDayBatchPlan(
            warmupRamp.dailyLimits,
            batchSize,
            targetSampleSize
          );

    if (
      boundedCount <= SAMPLE_FIRST_SATURATION_RECIPIENTS ||
      warmupPlan !== null
    ) {
      return yield* snapshotRankedSampleFirst({
        batchSize,
        campaignId,
        db,
        organization,
        recipientsQuery,
        sampleBatches,
        targetSampleSize,
        warmupPlan,
      });
    }

    const recipients = yield* snapshotRecipientsInChunks(
      db,
      organization,
      campaignId,
      recipientsQuery,
      batchSize,
      sampleBatches
    );

    const picked = yield* db
      .execute<{
        readonly last_sample_batch: number;
        readonly sample_size: number;
      }>(sql`
        with top_sample as (
          select contact_id
          from ${campaignRecipients}
          where organization_id = ${organization}
            and campaign_id = ${campaignId}
          order by hashtextextended(contact_id || ':' || ${campaignId}, 0), contact_id
          limit ${targetSampleSize}
        ),
        picked as (
          select
            contact_id,
            row_number() over () as rn
          from top_sample
        ),
        updated as (
          update ${campaignRecipients} as cr
          set
            is_sample = true,
            batch = ((p.rn - 1) / ${batchSize})::int
          from picked as p
          where cr.organization_id = ${organization}
            and cr.campaign_id = ${campaignId}
            and cr.contact_id = p.contact_id
          returning cr.batch
        )
        select
          count(*)::int as sample_size,
          coalesce(max(batch), -1)::int as last_sample_batch
        from updated
      `)
      .pipe(Effect.orDie);

    const actualSampleSize = picked.rows[0]?.sample_size ?? 0;

    return {
      batchesToEnqueue:
        actualSampleSize > 0
          ? (picked.rows[0]?.last_sample_batch ?? -1) + 1
          : Math.ceil(recipients / batchSize),
      recipients,
      sampleSize: actualSampleSize > 0 ? actualSampleSize : null,
    } satisfies SampleSnapshotResult;
  });

const countInsertedSampleRecipients = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  campaignId: CampaignId
) =>
  db
    .execute<{ readonly sample_count: number }>(sql`
      select count(*)::int as sample_count
      from ${campaignRecipients}
      where organization_id = ${organization}
        and campaign_id = ${campaignId}
        and is_sample
    `)
    .pipe(
      Effect.map((result) => result.rows[0]?.sample_count ?? 0),
      Effect.orDie
    );

const insertSnapshotChunkNonSample = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  campaignId: CampaignId,
  recipientsQuery: SQL,
  batchSize: number,
  chunkSize: number,
  cursorContactId: string | null,
  nextBatch: number,
  existingNonSampleCount: number,
  warmupPlan: WarmupDayBatchPlan | null
) =>
  Effect.gen(function* insertNonSampleChunk() {
    const keysetClause: SQL =
      cursorContactId === null ? sql`` : sql`where r.id > ${cursorContactId}`;

    const batchExpr =
      warmupPlan === null
        ? sql`(${nextBatch} + ((c.rn - 1) / ${batchSize})::int)`
        : warmupBatchCaseSql(
            sql`(${existingNonSampleCount} + c.rn)`,
            warmupPlan,
            batchSize
          );

    const result = yield* db
      .execute<{
        readonly fetched_count: number;
        readonly inserted_count: number;
        readonly last_contact_id: string | null;
        readonly max_batch: number | null;
      }>(sql`
        with fetched as (
          select r.id, r.email
          from (${recipientsQuery}) as r
          ${keysetClause}
          order by r.id asc
          limit ${chunkSize + 1}
        ),
        chunk as (
          select
            f.id,
            f.email,
            row_number() over (order by f.id asc) as rn
          from fetched as f
          order by f.id asc
          limit ${chunkSize}
        ),
        inserted as (
          insert into ${campaignRecipients} (
            organization_id,
            campaign_id,
            contact_id,
            email,
            batch,
            is_sample
          )
          select
            ${organization},
            ${campaignId},
            c.id,
            c.email,
            ${batchExpr},
            false
          from chunk as c
          on conflict (campaign_id, contact_id) do nothing
          returning batch
        )
        select
          (select count(*)::int from fetched) as fetched_count,
          (select max(id) from chunk) as last_contact_id,
          (select count(*)::int from inserted) as inserted_count,
          (select max(batch)::int from inserted) as max_batch
      `)
      .pipe(Effect.orDie);

    const [row] = result.rows;
    const maxBatch = row?.max_batch ?? null;

    return {
      fetchedCount: row?.fetched_count ?? 0,
      insertedCount: row?.inserted_count ?? 0,
      lastContactId: row?.last_contact_id ?? null,
      nextBatch: maxBatch === null ? nextBatch : maxBatch + 1,
    } satisfies SnapshotChunkInsertResult;
  });

const insertSnapshotChunkSampleFirst = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  campaignId: CampaignId,
  recipientsQuery: SQL,
  batchSize: number,
  chunkSize: number,
  cursorContactId: string | null,
  nextBatch: number,
  existingTotalCount: number,
  warmupRamp: CampaignWarmupRamp | null
) =>
  Effect.gen(function* insertSampleChunk() {
    const existingSampleCount = yield* countInsertedSampleRecipients(
      db,
      organization,
      campaignId
    );

    const sampleCap =
      effectiveWarmupSampleSize(SAMPLE_FIRST_MAX_SIZE, warmupRamp) ??
      SAMPLE_FIRST_MAX_SIZE;

    const remainingSampleBudget = Math.max(0, sampleCap - existingSampleCount);

    const existingNonSampleCount = Math.max(
      0,
      existingTotalCount - existingSampleCount
    );

    const warmupPlan =
      warmupRamp === null
        ? null
        : buildWarmupDayBatchPlan(warmupRamp.dailyLimits, batchSize, sampleCap);

    const keysetClause: SQL =
      cursorContactId === null ? sql`` : sql`where r.id > ${cursorContactId}`;

    const nonSampleBatchExpr =
      warmupPlan === null
        ? sql`(${nextBatch} + ((row_number() over (partition by cl.picked_sample order by cl.id asc) - 1) / ${batchSize})::int)`
        : warmupBatchCaseSql(
            sql`(${existingNonSampleCount} + row_number() over (partition by cl.picked_sample order by cl.id asc))`,
            warmupPlan,
            batchSize
          );

    const result = yield* db
      .execute<{
        readonly fetched_count: number;
        readonly inserted_count: number;
        readonly last_contact_id: string | null;
        readonly max_main_batch: number | null;
      }>(sql`
        with fetched as (
          select r.id, r.email
          from (${recipientsQuery}) as r
          ${keysetClause}
          order by r.id asc
          limit ${chunkSize + 1}
        ),
        chunk as (
          select
            f.id,
            f.email,
            (
              ((hashtextextended(${campaignId} || ':' || f.id, 0) % ${SAMPLE_HASH_MODULUS}) + ${SAMPLE_HASH_MODULUS}) % ${SAMPLE_HASH_MODULUS}
            ) < ${SAMPLE_HASH_THRESHOLD} as hash_hit
          from fetched as f
          order by f.id asc
          limit ${chunkSize}
        ),
        classified as (
          select
            c.id,
            c.email,
            (
              c.hash_hit
              and ${remainingSampleBudget} > 0
              and sum(case when c.hash_hit then 1 else 0 end) over (order by c.id asc) <= ${remainingSampleBudget}
            ) as picked_sample
          from chunk as c
        ),
        numbered as (
          select
            cl.id,
            cl.email,
            cl.picked_sample,
            case
              when cl.picked_sample then
                ((${existingSampleCount} + row_number() over (partition by cl.picked_sample order by cl.id asc) - 1) / ${batchSize})::int
              else
                ${nonSampleBatchExpr}
            end as batch
          from classified as cl
        ),
        inserted as (
          insert into ${campaignRecipients} (
            organization_id,
            campaign_id,
            contact_id,
            email,
            batch,
            is_sample
          )
          select
            ${organization},
            ${campaignId},
            n.id,
            n.email,
            n.batch,
            n.picked_sample
          from numbered as n
          on conflict (campaign_id, contact_id) do nothing
          returning is_sample, batch
        )
        select
          (select count(*)::int from fetched) as fetched_count,
          (select max(id) from chunk) as last_contact_id,
          (select count(*)::int from inserted) as inserted_count,
          (select max(batch) filter (where not is_sample)::int from inserted) as max_main_batch
      `)
      .pipe(Effect.orDie);

    const [row] = result.rows;
    const maxMainBatch = row?.max_main_batch ?? null;

    return {
      fetchedCount: row?.fetched_count ?? 0,
      insertedCount: row?.inserted_count ?? 0,
      lastContactId: row?.last_contact_id ?? null,
      nextBatch: maxMainBatch === null ? nextBatch : maxMainBatch + 1,
    } satisfies SnapshotChunkInsertResult;
  });

const selectInitialQueuedBatches = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  campaignId: CampaignId,
  windowSize: number,
  sampleOnly: boolean,
  maxBatch: number | null = null
) =>
  db
    .selectDistinct({ batch: campaignRecipients.batch })
    .from(campaignRecipients)
    .where(
      and(
        eq(campaignRecipients.organizationId, organization),
        eq(campaignRecipients.campaignId, campaignId),
        eq(campaignRecipients.status, "queued"),
        sampleOnly ? eq(campaignRecipients.isSample, true) : undefined,
        maxBatch === null ? undefined : lte(campaignRecipients.batch, maxBatch)
      )
    )
    .orderBy(asc(campaignRecipients.batch))
    .limit(windowSize)
    .pipe(
      Effect.map((rows) => rows.map((row) => row.batch)),
      Effect.orDie
    );

const adjustSampleRecipientsToTarget = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  campaignId: CampaignId,
  batchSize: number,
  targetSampleSize: number,
  nextBatch: number,
  pickFromTail: boolean
) =>
  Effect.gen(function* adjustSampleSize() {
    const actualSampleCount = yield* countInsertedSampleRecipients(
      db,
      organization,
      campaignId
    );

    if (actualSampleCount < targetSampleSize) {
      const needed = targetSampleSize - actualSampleCount;

      const orderClause = pickFromTail
        ? sql`order by batch desc, contact_id desc`
        : sql`order by contact_id asc`;

      yield* db
        .execute(sql`
          with candidates as (
            select
              contact_id,
              row_number() over (${orderClause}) as rn
            from ${campaignRecipients}
            where organization_id = ${organization}
              and campaign_id = ${campaignId}
              and not is_sample
            ${orderClause}
            limit ${needed}
          )
          update ${campaignRecipients} as cr
          set
            is_sample = true,
            batch = ((${actualSampleCount} + c.rn - 1) / ${batchSize})::int
          from candidates as c
          where cr.organization_id = ${organization}
            and cr.campaign_id = ${campaignId}
            and cr.contact_id = c.contact_id
        `)
        .pipe(Effect.orDie);

      return { actualSampleCount, nextBatch };
    }

    if (actualSampleCount > targetSampleSize) {
      const excess = actualSampleCount - targetSampleSize;

      const trimmed = yield* db
        .execute<{ readonly max_batch: number | null }>(sql`
          with candidates as (
            select
              contact_id,
              row_number() over (order by batch desc, contact_id desc) as rn
            from ${campaignRecipients}
            where organization_id = ${organization}
              and campaign_id = ${campaignId}
              and is_sample
            order by batch desc, contact_id desc
            limit ${excess}
          ),
          updated as (
            update ${campaignRecipients} as cr
            set
              is_sample = false,
              batch = (${nextBatch} + ((c.rn - 1) / ${batchSize})::int)
            from candidates as c
            where cr.organization_id = ${organization}
              and cr.campaign_id = ${campaignId}
              and cr.contact_id = c.contact_id
            returning cr.batch
          )
          select max(batch)::int as max_batch from updated
        `)
        .pipe(Effect.orDie);

      const maxBatch = trimmed.rows[0]?.max_batch ?? null;

      return {
        actualSampleCount,
        nextBatch: maxBatch === null ? nextBatch : maxBatch + 1,
      };
    }

    return { actualSampleCount, nextBatch };
  });

const finalizePreparedSnapshot = (options: {
  readonly batchSize: number;
  readonly campaignId: CampaignId;
  readonly db: EffectPgDatabase;
  readonly nextBatch: number;
  readonly organization: OrganizationId;
  readonly sampleFirst: boolean;
  readonly totalRecipients: number;
  readonly warmupRamp: CampaignWarmupRamp | null;
  readonly windowSize: number;
}) =>
  Effect.gen(function* finalizePrepared() {
    const {
      batchSize,
      campaignId,
      db,
      nextBatch,
      organization,
      sampleFirst,
      totalRecipients,
      warmupRamp,
      windowSize,
    } = options;

    if (totalRecipients === 0) {
      yield* db
        .update(campaigns)
        .set({
          nextDispatchBatch: 0,
          recipientsTotal: 0,
          sampleFirst: false,
          sampleSize: null,
          snapshotCursorContactId: null,
          snapshotNextBatch: 0,
          status: "cancelled",
          updatedAt: sql`now()`,
          warmupDay: null,
          warmupDaySent: 0,
          warmupNextSliceAt: null,
        })
        .where(inOrganization(organization, campaignId))
        .pipe(Effect.orDie);

      const emptyBatches: readonly number[] = [];

      return { initialBatches: emptyBatches, started: false };
    }

    let useSampleFirst = sampleFirst;
    let finalSampleSize: number | null = null;
    let finalNextBatch = nextBatch;

    if (sampleFirst && totalRecipients < SAMPLE_FIRST_MIN_RECIPIENTS) {
      useSampleFirst = false;

      if (warmupRamp === null) {
        yield* db
          .update(campaignRecipients)
          .set({ isSample: false })
          .where(
            and(
              eq(campaignRecipients.organizationId, organization),
              eq(campaignRecipients.campaignId, campaignId),
              eq(campaignRecipients.isSample, true)
            )
          )
          .pipe(Effect.orDie);
      } else {
        const plan = buildWarmupDayBatchPlan(
          warmupRamp.dailyLimits,
          batchSize,
          0
        );

        const batchExpr = warmupBatchCaseSql(sql`r.rn`, plan, batchSize);

        yield* db
          .execute(sql`
            with ranked as (
              select
                contact_id,
                row_number() over (order by contact_id asc) as rn
              from ${campaignRecipients}
              where organization_id = ${organization}
                and campaign_id = ${campaignId}
            )
            update ${campaignRecipients} as cr
            set
              is_sample = false,
              batch = ${batchExpr}
            from ranked as r
            where cr.organization_id = ${organization}
              and cr.campaign_id = ${campaignId}
              and cr.contact_id = r.contact_id
          `)
          .pipe(Effect.orDie);
      }
    } else if (sampleFirst) {
      const targetSampleSize = effectiveWarmupSampleSize(
        computeSampleSize(totalRecipients),
        warmupRamp
      );

      if (targetSampleSize !== null) {
        const adjusted = yield* adjustSampleRecipientsToTarget(
          db,
          organization,
          campaignId,
          batchSize,
          targetSampleSize,
          nextBatch,
          warmupRamp !== null
        );

        finalNextBatch = adjusted.nextBatch;
        finalSampleSize = targetSampleSize;

        if (warmupRamp !== null) {
          const sampleCap =
            effectiveWarmupSampleSize(SAMPLE_FIRST_MAX_SIZE, warmupRamp) ??
            SAMPLE_FIRST_MAX_SIZE;

          if (
            targetSampleSize !== sampleCap ||
            adjusted.actualSampleCount > targetSampleSize
          ) {
            const plan = buildWarmupDayBatchPlan(
              warmupRamp.dailyLimits,
              batchSize,
              targetSampleSize
            );

            const batchExpr = warmupBatchCaseSql(sql`r.rn`, plan, batchSize);

            const rebucketed = yield* db
              .execute<{ readonly max_batch: number | null }>(sql`
                with ranked as (
                  select
                    contact_id,
                    row_number() over (order by contact_id asc) as rn
                  from ${campaignRecipients}
                  where organization_id = ${organization}
                    and campaign_id = ${campaignId}
                    and not is_sample
                ),
                updated as (
                  update ${campaignRecipients} as cr
                  set batch = ${batchExpr}
                  from ranked as r
                  where cr.organization_id = ${organization}
                    and cr.campaign_id = ${campaignId}
                    and cr.contact_id = r.contact_id
                  returning cr.batch
                )
                select max(batch)::int as max_batch from updated
              `)
              .pipe(Effect.orDie);

            const maxBatch = rebucketed.rows[0]?.max_batch ?? null;

            finalNextBatch =
              maxBatch === null ? plan.sampleBatches : maxBatch + 1;
          }
        }
      }
    }

    const day1MaxBatch =
      warmupRamp === null
        ? null
        : warmupDayMaxBatch(warmupRamp, 1, batchSize, finalSampleSize ?? 0);

    const initialBatches = yield* selectInitialQueuedBatches(
      db,
      organization,
      campaignId,
      windowSize,
      finalSampleSize !== null,
      finalSampleSize === null ? day1MaxBatch : null
    );

    const lastBatch = initialBatches.at(-1);

    yield* db
      .update(campaigns)
      .set({
        nextDispatchBatch: lastBatch === undefined ? 0 : lastBatch + 1,
        recipientsTotal: totalRecipients,
        sampleFirst: useSampleFirst,
        sampleSize: finalSampleSize,
        snapshotCursorContactId: null,
        snapshotNextBatch: finalNextBatch,
        status: "sending",
        updatedAt: sql`now()`,
        warmupDay: warmupRamp === null ? null : 1,
        warmupDaySent: 0,
        warmupNextSliceAt: null,
      })
      .where(inOrganization(organization, campaignId))
      .pipe(Effect.orDie);

    return { initialBatches, started: true };
  });

const resolveInlineInitialBatches = (options: {
  readonly batchesToEnqueue: number;
  readonly batchSize: number;
  readonly campaignId: CampaignId;
  readonly db: EffectPgDatabase;
  readonly organization: OrganizationId;
  readonly sampleSize: number | null;
  readonly warmupRamp: CampaignWarmupRamp | null;
  readonly windowSize: number;
}) => {
  const {
    batchesToEnqueue,
    batchSize,
    campaignId,
    db,
    organization,
    sampleSize,
    warmupRamp,
    windowSize,
  } = options;

  if (warmupRamp !== null && sampleSize === null) {
    const day1MaxBatch = warmupDayMaxBatch(warmupRamp, 1, batchSize, 0);

    return selectInitialQueuedBatches(
      db,
      organization,
      campaignId,
      windowSize,
      false,
      day1MaxBatch
    );
  }

  const initialWindowCount = Math.min(windowSize, batchesToEnqueue);

  return Effect.succeed(
    Array.from({ length: initialWindowCount }, (_, batch) => batch)
  );
};

const runInlineSnapshot = (options: {
  readonly batchSize: number;
  readonly campaignId: CampaignId;
  readonly chunkSize: number;
  readonly db: EffectPgDatabase;
  readonly organization: OrganizationId;
  readonly probeCount: number;
  readonly recipientsQuery: SQL;
  readonly useSampleFirst: boolean;
  readonly warmupRamp: CampaignWarmupRamp | null;
}) => {
  const {
    batchSize,
    campaignId,
    chunkSize,
    db,
    organization,
    probeCount,
    recipientsQuery,
    useSampleFirst,
    warmupRamp,
  } = options;

  if (useSampleFirst) {
    return snapshotSampleFirstRecipients(
      db,
      organization,
      campaignId,
      recipientsQuery,
      batchSize,
      probeCount,
      warmupRamp
    );
  }

  const plainWarmupPlan =
    warmupRamp === null
      ? null
      : buildWarmupDayBatchPlan(warmupRamp.dailyLimits, batchSize, 0);

  return snapshotRecipientsInChunks(
    db,
    organization,
    campaignId,
    recipientsQuery,
    batchSize,
    0,
    chunkSize,
    plainWarmupPlan
  ).pipe(
    Effect.map(
      (count) =>
        ({
          batchesToEnqueue: Math.ceil(count / batchSize),
          recipients: count,
          sampleSize: null,
        }) satisfies SampleSnapshotResult
    )
  );
};

const transitionToAsyncPreparing = (options: {
  readonly batchSize: number;
  readonly campaignId: CampaignId;
  readonly connectionFeedbackCapable: boolean;
  readonly db: EffectPgDatabase;
  readonly enqueuePrepare: Effect.Effect<void> | undefined;
  readonly hasIncludedSegments: boolean;
  readonly lookups: CampaignLookups;
  readonly organization: OrganizationId;
  readonly useSampleFirst: boolean;
  readonly warmupRamp: CampaignWarmupRamp | null;
}) =>
  Effect.gen(function* beginAsyncPreparing() {
    const {
      batchSize,
      campaignId,
      connectionFeedbackCapable,
      db,
      enqueuePrepare,
      hasIncludedSegments,
      lookups,
      organization,
      useSampleFirst,
      warmupRamp,
    } = options;

    const sampleCap =
      effectiveWarmupSampleSize(SAMPLE_FIRST_MAX_SIZE, warmupRamp) ??
      SAMPLE_FIRST_MAX_SIZE;

    const initialMainBatch = useSampleFirst
      ? Math.ceil(sampleCap / batchSize)
      : 0;

    yield* db
      .update(campaigns)
      .set({
        feedbackTracked: connectionFeedbackCapable,
        nextDispatchBatch: 0,
        optOutOnUnsubscribe: hasIncludedSegments,
        recipientsTotal: 0,
        sampleFirst: useSampleFirst,
        sampleSize: null,
        snapshotCursorContactId: null,
        snapshotNextBatch: initialMainBatch,
        status: "preparing",
        warmupDay: null,
        warmupDaySent: 0,
        warmupNextSliceAt: null,
      })
      .where(inOrganization(organization, campaignId))
      .pipe(Effect.orDie);

    if (enqueuePrepare !== undefined) {
      yield* enqueuePrepare;
    }

    return yield* lookups.one(organization, campaignId).pipe(Effect.orDie);
  });

const lockAndVerifyCampaignApproval = <E>(
  db: EffectPgDatabase,
  lookups: CampaignLookups,
  organization: OrganizationId,
  id: CampaignId,
  scheduledAt: DateTime.Utc | undefined,
  approval: Pick<ApprovalCommitGuard<Campaign, E>, "verifyDigest">
) =>
  Effect.gen(function* verifyLockedCampaignApproval() {
    const sendNow = scheduledAt === undefined;

    const [lockedRow] = yield* db
      .select({
        scheduledAt: campaigns.scheduledAt,
        status: campaigns.status,
      })
      .from(campaigns)
      .where(inOrganization(organization, id))
      .for("update")
      .pipe(Effect.orDie);

    if (lockedRow === undefined) {
      return yield* new CampaignNotFound();
    }

    const matchesState = sendNow
      ? lockedRow.status === "draft"
      : lockedRow.status === "scheduled" &&
        lockedRow.scheduledAt !== null &&
        lockedRow.scheduledAt.getTime() === DateTime.toEpochMillis(scheduledAt);

    if (!matchesState) {
      return yield* new CampaignNotDraft();
    }

    const lockedCampaign = yield* lookups
      .one(organization, id)
      .pipe(Effect.orDie);

    yield* approval.verifyDigest(lockedCampaign);
  });

export const makeCampaignSnapshotMethods = (deps: {
  readonly db: EffectPgDatabase;
  readonly lookups: CampaignLookups;
  readonly resolveSnapshotChunkSize: Effect.Effect<number>;
}) => {
  const { db, lookups, resolveSnapshotChunkSize } = deps;

  return {
    startSending: (
      id,
      batchSize,
      checked,
      enqueue,
      scheduledAt,
      dispatchWindowSize,
      enqueuePrepare,
      approval
    ) =>
      Effect.gen(function* runStartSending() {
        const chunkSize = yield* resolveSnapshotChunkSize;

        return yield* db
          .transaction(() =>
            Effect.gen(function* startSending() {
              const organization = yield* currentOrganizationId;

              const windowSize =
                dispatchWindowSize ?? CAMPAIGN_DISPATCH_WINDOW_SIZE;

              const sendNow = scheduledAt === undefined;

              // WARNING: lock the Organization row FOR SHARE and the Campaign's Lists and Segments FOR KEY SHARE before updating the Campaign so concurrent `OrganizationsLive.suspend`, `ListsLive.remove`, and `SegmentsLive.remove` serialize cleanly without deadlocks.
              const org = yield* lockOrganizationForSend(db, organization);

              yield* lockCampaignListsForSend(db, organization, id);
              yield* lockCampaignSegmentsForSend(db, organization, id);

              if (approval !== undefined) {
                yield* lockAndVerifyCampaignApproval(
                  db,
                  lookups,
                  organization,
                  id,
                  scheduledAt,
                  approval
                );
              }

              const sending = {
                sendingStartedAt: sql`now()`,
                status: "sending",
                updatedAt: sql`now()`,
              };

              const [started] = yield* db
                .update(campaigns)
                .set(sendNow ? { ...NO_SCHEDULE, ...sending } : sending)
                .where(
                  and(
                    inOrganization(organization, id),
                    sendNow
                      ? eq(campaigns.status, "draft")
                      : and(
                          eq(campaigns.status, "scheduled"),
                          eq(
                            campaigns.scheduledAt,
                            DateTime.toDateUtc(scheduledAt)
                          )
                        ),
                    matchesCheckedSend(checked)
                  )
                )
                .returning({
                  hasIncludedSegments: sql<boolean>`exists (
                    select 1 from ${campaignSegments}
                    where ${campaignSegments.organizationId} = ${organization}
                      and ${campaignSegments.campaignId} = ${id}
                      and not ${campaignSegments.excluded}
                  )`,
                  providerConnectionId: campaigns.providerConnectionId,
                  sampleFirst: campaigns.sampleFirst,
                  warmupRampJson: campaigns.warmupRampJson,
                })
                .pipe(Effect.orDie);

              if (started === undefined) {
                return yield* lookups.changedNotDraftOrMissing(
                  organization,
                  id,
                  (row) =>
                    sendNow
                      ? row.status === "draft"
                      : row.status === "scheduled" &&
                        row.scheduledAt !== null &&
                        row.scheduledAt.getTime() ===
                          DateTime.toEpochMillis(scheduledAt)
                );
              }

              if (started.providerConnectionId === null) {
                return yield* new ProviderConnectionNotFound();
              }

              const [connection] = yield* db
                .select({
                  hasBounceMailbox: sql<boolean>`exists (
                  select 1 from ${smtpBounceMailboxes}
                  where ${smtpBounceMailboxes.organizationId} = ${providerConnections.organizationId}
                    and ${smtpBounceMailboxes.providerConnectionId} = ${providerConnections.id}
                )`,
                  id: providerConnections.id,
                  provider: providerConnections.provider,
                  providerWebhookConfigured: sql<boolean>`coalesce(${providerConnections.settings}->>'webhookConfigured' = 'true', false)`,
                  smtpWebhookConfigured: sql<boolean>`${providerConnections.smtpWebhookSecret} is not null`,
                })
                .from(providerConnections)
                .where(
                  and(
                    eq(providerConnections.organizationId, organization),
                    eq(providerConnections.id, started.providerConnectionId)
                  )
                )
                .for("key share")
                .pipe(Effect.orDie);

              if (connection === undefined) {
                return yield* new ProviderConnectionNotFound();
              }

              if (org !== undefined && org.suspendedAt !== null) {
                return yield* new OrganizationSuspended();
              }

              if (org === undefined || org.postalAddress === null) {
                return yield* new PostalAddressRequired();
              }

              const connectionFeedbackCapable =
                connectionSupportsFeedback(connection);

              const useSampleFirst =
                started.sampleFirst && connectionFeedbackCapable;

              const warmupRamp: CampaignWarmupRamp | null =
                started.warmupRampJson === null
                  ? null
                  : yield* decodeWarmupRampJson(started.warmupRampJson).pipe(
                      Effect.orDie
                    );

              const recipientsQuery = yield* requireCampaignRecipientsSql(
                db,
                organization,
                id
              );

              const probeCount = yield* probeRecipientCount(
                db,
                recipientsQuery,
                chunkSize + 1
              );

              if (probeCount === 0) {
                return yield* new NoSubscribedContacts();
              }

              if (approval !== undefined) {
                yield* approval.claim;
              }

              if (probeCount > chunkSize) {
                return yield* transitionToAsyncPreparing({
                  batchSize,
                  campaignId: id,
                  connectionFeedbackCapable,
                  db,
                  enqueuePrepare,
                  hasIncludedSegments: started.hasIncludedSegments,
                  lookups,
                  organization,
                  useSampleFirst,
                  warmupRamp,
                });
              }

              const snapshot = yield* runInlineSnapshot({
                batchSize,
                campaignId: id,
                chunkSize,
                db,
                organization,
                probeCount,
                recipientsQuery,
                useSampleFirst,
                warmupRamp,
              });

              const { batchesToEnqueue, recipients, sampleSize } = snapshot;

              if (recipients === 0) {
                return yield* new NoSubscribedContacts();
              }

              const initialBatches = yield* resolveInlineInitialBatches({
                batchesToEnqueue,
                batchSize,
                campaignId: id,
                db,
                organization,
                sampleSize,
                warmupRamp,
                windowSize,
              });

              const lastInitialBatch = initialBatches.at(-1);

              yield* db
                .update(campaigns)
                .set({
                  feedbackTracked: connectionFeedbackCapable,
                  nextDispatchBatch:
                    lastInitialBatch === undefined ? 0 : lastInitialBatch + 1,
                  optOutOnUnsubscribe: started.hasIncludedSegments,
                  recipientsTotal: recipients,
                  sampleFirst: sampleSize !== null,
                  sampleSize,
                  snapshotCursorContactId: null,
                  snapshotNextBatch: 0,
                  warmupDay: warmupRamp === null ? null : 1,
                  warmupDaySent: 0,
                  warmupNextSliceAt: null,
                })
                .where(inOrganization(organization, id))
                .pipe(Effect.orDie);

              yield* enqueue(initialBatches);

              return yield* lookups.one(organization, id).pipe(Effect.orDie);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));
      }),

    prepareSnapshotChunk: (
      id,
      batchSize,
      enqueueContinue,
      enqueueInitialBatches,
      dispatchWindowSize
    ) =>
      Effect.gen(function* runPrepareChunk() {
        const chunkSize = yield* resolveSnapshotChunkSize;

        return yield* db
          .transaction(() =>
            Effect.gen(function* prepareChunkTx() {
              const organization = yield* currentOrganizationId;

              const windowSize =
                dispatchWindowSize ?? CAMPAIGN_DISPATCH_WINDOW_SIZE;

              const org = yield* lockOrganizationForSend(db, organization);

              if (org === undefined) {
                return Option.none<Campaign>();
              }

              const [locked] = yield* db
                .select({
                  id: campaigns.id,
                  recipientsTotal: campaigns.recipientsTotal,
                  sampleFirst: campaigns.sampleFirst,
                  snapshotCursorContactId: campaigns.snapshotCursorContactId,
                  snapshotNextBatch: campaigns.snapshotNextBatch,
                  status: campaigns.status,
                  warmupRampJson: campaigns.warmupRampJson,
                })
                .from(campaigns)
                .where(inOrganization(organization, id))
                .for("update")
                .pipe(Effect.orDie);

              if (locked === undefined || locked.status !== "preparing") {
                return Option.none<Campaign>();
              }

              let billingReadOnly = false;

              if (org.billingAccountId !== null) {
                const [account] = yield* db
                  .select({ status: billingAccounts.status })
                  .from(billingAccounts)
                  .where(eq(billingAccounts.id, org.billingAccountId))
                  .limit(1)
                  .pipe(Effect.orDie);

                billingReadOnly = account?.status === "read_only";
              }

              if (org.suspendedAt !== null || billingReadOnly) {
                yield* db
                  .update(campaigns)
                  .set({
                    snapshotCursorContactId: null,
                    status: "cancelled",
                    updatedAt: sql`now()`,
                  })
                  .where(
                    and(
                      inOrganization(organization, id),
                      eq(campaigns.status, "preparing")
                    )
                  )
                  .pipe(Effect.orDie);

                return Option.none<Campaign>();
              }

              const warmupRamp: CampaignWarmupRamp | null =
                locked.warmupRampJson === null
                  ? null
                  : yield* decodeWarmupRampJson(locked.warmupRampJson).pipe(
                      Effect.orDie
                    );

              const recipientsQuery = yield* loadCampaignRecipientsSql(
                db,
                organization,
                id,
                { applyExclusions: true }
              );

              const nonSampleWarmupPlan =
                !locked.sampleFirst && warmupRamp !== null
                  ? buildWarmupDayBatchPlan(
                      warmupRamp.dailyLimits,
                      batchSize,
                      0
                    )
                  : null;

              const chunk = locked.sampleFirst
                ? yield* insertSnapshotChunkSampleFirst(
                    db,
                    organization,
                    id,
                    recipientsQuery,
                    batchSize,
                    chunkSize,
                    locked.snapshotCursorContactId,
                    locked.snapshotNextBatch,
                    locked.recipientsTotal,
                    warmupRamp
                  )
                : yield* insertSnapshotChunkNonSample(
                    db,
                    organization,
                    id,
                    recipientsQuery,
                    batchSize,
                    chunkSize,
                    locked.snapshotCursorContactId,
                    locked.snapshotNextBatch,
                    locked.recipientsTotal,
                    nonSampleWarmupPlan
                  );

              const totalRecipients =
                locked.recipientsTotal + chunk.insertedCount;

              const hasMore =
                chunk.fetchedCount > chunkSize && chunk.lastContactId !== null;

              if (hasMore) {
                yield* db
                  .update(campaigns)
                  .set({
                    recipientsTotal: totalRecipients,
                    snapshotCursorContactId: chunk.lastContactId,
                    snapshotNextBatch: chunk.nextBatch,
                    updatedAt: sql`now()`,
                  })
                  .where(inOrganization(organization, id))
                  .pipe(Effect.orDie);

                yield* enqueueContinue;

                return Option.none<Campaign>();
              }

              const finalized = yield* finalizePreparedSnapshot({
                batchSize,
                campaignId: id,
                db,
                nextBatch: chunk.nextBatch,
                organization,
                sampleFirst: locked.sampleFirst,
                totalRecipients,
                warmupRamp,
                windowSize,
              });

              if (!finalized.started) {
                return Option.none<Campaign>();
              }

              yield* enqueueInitialBatches(finalized.initialBatches);

              return Option.some(
                yield* lookups.one(organization, id).pipe(Effect.orDie)
              );
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));
      }),
  } satisfies Pick<
    Campaigns["Service"],
    "prepareSnapshotChunk" | "startSending"
  >;
};
