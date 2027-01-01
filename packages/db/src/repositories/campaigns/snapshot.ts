import type { ApprovalCommitGuard, Campaigns } from "@repo/core";
import {
  CAMPAIGN_DISPATCH_WINDOW_SIZE,
  CAMPAIGN_SNAPSHOT_CHUNK_SIZE,
  currentOrganizationId,
} from "@repo/core";
import type {
  Campaign,
  CampaignAbTestSummary,
  CampaignId,
  CampaignWarmupRamp,
  OrganizationId,
  RecipientLocale,
  WarmupDayBatchPlan,
} from "@repo/domain";
import {
  AbTestAudienceTooSmall,
  AbTestClickTrackingRequired,
  buildWarmupDayBatchPlan,
  CampaignAudienceRequired,
  CampaignNotDraft,
  CampaignNotFound,
  computeAbTestSplit,
  computeSampleSize,
  effectiveWarmupSampleSize,
  minimumRecipientsForAbTest,
  NoSubscribedContacts,
  OrganizationSuspended,
  PostalAddressRequired,
  ProviderConnectionNotFound,
  resolveRecipientLocale,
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
  contacts,
  providerConnections,
  smtpBounceMailboxes,
} from "../../schema.ts";
import {
  connectionSupportsFeedback,
  decodeAbTestSummaryJson,
  decodeLocaleVariantsSummaryJson,
  decodeWarmupRampJson,
  inOrganization,
  loadCampaignRecipientsConfig,
  loadCampaignRecipientsSql,
  lockCampaignListsForSend,
  lockCampaignSegmentsForSend,
  lockOrganizationForSend,
  matchesCheckedSend,
  NO_SCHEDULE,
  requireResolvedCampaignSegments,
} from "./shared.ts";
import type { CampaignLookups } from "./shared.ts";

const SAMPLE_HASH_MODULUS = 10_000;

const SAMPLE_HASH_THRESHOLD = Math.round(
  SAMPLE_HASH_MODULUS * SAMPLE_FIRST_RATE
);

const SAMPLE_FIRST_SATURATION_RECIPIENTS = Math.ceil(
  SAMPLE_FIRST_MAX_SIZE / SAMPLE_FIRST_RATE
);

const AB_HASH_MODULUS = 10_000;

// WARNING: holdout batches start at 1,000,000 during chunked streaming so test batches (starting at 0) always precede holdout batches without a full-table renumber; 1M batches * 100 = 100M test recipients.
const AB_HOLDOUT_BATCH_OFFSET = 1_000_000;

interface SampleSnapshotResult {
  readonly abHoldoutCount?: number;
  readonly abTestCount?: number;
  readonly batchesToEnqueue: number;
  readonly recipients: number;
  readonly sampleSize: number | null;
}

const stampSnapshotResolvedLocales = (options: {
  readonly campaignId: CampaignId;
  readonly db: EffectPgDatabase;
  readonly defaultLocaleRaw: string;
  readonly localeVariantsJson: unknown;
  readonly organization: OrganizationId;
}) =>
  Effect.gen(function* stampLocales() {
    if (options.localeVariantsJson === null) {
      return;
    }

    const summaries = yield* decodeLocaleVariantsSummaryJson(
      options.localeVariantsJson
    ).pipe(Effect.orDie);

    if (summaries.length === 0) {
      return;
    }

    const defaultLocale = resolveRecipientLocale(options.defaultLocaleRaw);

    const allLocales: readonly RecipientLocale[] = [
      defaultLocale,
      ...summaries.map((item) => item.locale),
    ];

    const exactBranches = allLocales.map(
      (code) =>
        sql`when lower(replace(c.locale, '_', '-')) = ${code.toLowerCase()} then ${code}`
    );

    const twoPartPrefixBranches = allLocales.map(
      (code) =>
        sql`when split_part(lower(replace(c.locale, '_', '-')), '-', 2) <> '' and (split_part(lower(replace(c.locale, '_', '-')), '-', 1) || '-' || split_part(lower(replace(c.locale, '_', '-')), '-', 2)) = ${code.toLowerCase()} then ${code}`
    );

    const onePartPrefixBranches = allLocales.map(
      (code) =>
        sql`when split_part(lower(replace(c.locale, '_', '-')), '-', 1) = ${code.toLowerCase()} then ${code}`
    );

    const resolvedExpr = sql`case
      when c.locale is null or btrim(c.locale) = '' then ${defaultLocale}
      ${sql.join(exactBranches, sql` `)}
      ${sql.join(twoPartPrefixBranches, sql` `)}
      ${sql.join(onePartPrefixBranches, sql` `)}
      else ${defaultLocale}
    end`;

    yield* options.db
      .execute(sql`
        update ${campaignRecipients} as cr
        set resolved_locale = (${resolvedExpr})
        from ${contacts} as c
        where cr.organization_id = ${options.organization}
          and cr.campaign_id = ${options.campaignId}
          and cr.resolved_locale is null
          and c.organization_id = cr.organization_id
          and c.id = cr.contact_id
      `)
      .pipe(Effect.orDie);
  });

const abVariantCaseSql = (rnExpr: SQL, variantIds: readonly string[]) => {
  const count = variantIds.length;

  const branches = variantIds.map(
    (variantId, index) =>
      sql`when ((${rnExpr} - 1) % ${count}) = ${index} then ${variantId}`
  );

  return sql`(case ${sql.join(branches, sql` `)} else ${variantIds[0] ?? "A"} end)`;
};

const snapshotAbTestInline = (options: {
  readonly abTest: CampaignAbTestSummary;
  readonly batchSize: number;
  readonly campaignId: CampaignId;
  readonly db: EffectPgDatabase;
  readonly organization: OrganizationId;
  readonly probeCount: number;
  readonly recipientsQuery: SQL;
}) =>
  Effect.gen(function* runAbInlineSnapshot() {
    const {
      abTest,
      batchSize,
      campaignId,
      db,
      organization,
      probeCount,
      recipientsQuery,
    } = options;

    const variantIds = abTest.variants.map((variant) => variant.id);

    const split = computeAbTestSplit(
      probeCount,
      abTest.samplePercent,
      variantIds.length
    );

    if (!split.valid) {
      return yield* new AbTestAudienceTooSmall({
        actualRecipients: probeCount,
        minimumRecipients: split.minimumRecipients,
      });
    }

    const testBatches = Math.ceil(split.testTotal / batchSize);
    const variantExpr = abVariantCaseSql(sql`rn`, variantIds);

    const snapshot = yield* db
      .execute<{
        readonly holdout_count: number;
        readonly last_test_batch: number;
        readonly recipients: number;
        readonly test_count: number;
      }>(sql`
        with ranked as (
          select
            r.id,
            r.email,
            r.email_hash,
            row_number() over (
              order by hashtextextended(r.id || ':' || ${campaignId}, 0), r.id
            ) as rn
          from (${recipientsQuery}) as r
        ),
        snapshot as (
          insert into ${campaignRecipients} (
            organization_id,
            campaign_id,
            contact_id,
            email,
            email_hash,
            batch,
            ab_phase,
            ab_variant_id
          )
          select
            ${organization},
            ${campaignId},
            id,
            email,
            email_hash,
            case
              when rn <= ${split.testTotal}
                then ((rn - 1) / ${batchSize})::int
              else (${testBatches} + ((rn - ${split.testTotal} - 1) / ${batchSize})::int)
            end,
            case
              when rn <= ${split.testTotal} then 'test'
              else 'holdout'
            end,
            case
              when rn <= ${split.testTotal} then ${variantExpr}
              else null
            end
          from ranked
          order by id asc
          returning batch, ab_phase
        )
        select
          count(*)::int as recipients,
          count(*) filter (where ab_phase = 'test')::int as test_count,
          count(*) filter (where ab_phase = 'holdout')::int as holdout_count,
          coalesce(max(batch) filter (where ab_phase = 'test'), -1)::int as last_test_batch
        from snapshot
      `)
      .pipe(Effect.orDie);

    const [row] = snapshot.rows;
    const recipients = row?.recipients ?? 0;
    const testCount = row?.test_count ?? 0;
    const holdoutCount = row?.holdout_count ?? 0;

    if (
      recipients < split.minimumRecipients ||
      testCount < split.testTotal ||
      holdoutCount < 1
    ) {
      return yield* new AbTestAudienceTooSmall({
        actualRecipients: recipients,
        minimumRecipients: split.minimumRecipients,
      });
    }

    return {
      abHoldoutCount: holdoutCount,
      abTestCount: testCount,
      batchesToEnqueue: (row?.last_test_batch ?? -1) + 1,
      recipients,
      sampleSize: null,
    } satisfies SampleSnapshotResult;
  });

interface SnapshotChunkInsertResult {
  readonly fetchedCount: number;
  readonly insertedCount: number;
  readonly insertedTestCount?: number;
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

    yield* requireResolvedCampaignSegments([
      ...recipientsConfig.targetSegments,
      ...recipientsConfig.excludedSegments,
    ]);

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
            select r.id, r.email, r.email_hash
            from (${recipientsQuery}) as r
            ${keysetClause}
            order by r.id asc
            limit ${chunkSize}
          ),
          inserted as (
            insert into ${campaignRecipients} (organization_id, campaign_id, contact_id, email, email_hash, batch)
            select
              ${organization},
              ${campaignId},
              c.id,
              c.email,
              c.email_hash,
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
            r.email_hash,
            row_number() over (
              order by hashtextextended(r.id || ':' || ${campaignId}, 0), r.id
            ) as rn
          from (${recipientsQuery}) as r
        ),
        snapshot as (
          insert into ${campaignRecipients} (organization_id, campaign_id, contact_id, email, email_hash, batch, is_sample)
          select
            ${organization},
            ${campaignId},
            id,
            email,
            email_hash,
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
          select r.id, r.email, r.email_hash
          from (${recipientsQuery}) as r
          ${keysetClause}
          order by r.id asc
          limit ${chunkSize + 1}
        ),
        chunk as (
          select
            f.id,
            f.email,
            f.email_hash,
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
            email_hash,
            batch,
            is_sample
          )
          select
            ${organization},
            ${campaignId},
            c.id,
            c.email,
            c.email_hash,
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
          select r.id, r.email, r.email_hash
          from (${recipientsQuery}) as r
          ${keysetClause}
          order by r.id asc
          limit ${chunkSize + 1}
        ),
        chunk as (
          select
            f.id,
            f.email,
            f.email_hash,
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
            c.email_hash,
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
            cl.email_hash,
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
            email_hash,
            batch,
            is_sample
          )
          select
            ${organization},
            ${campaignId},
            n.id,
            n.email,
            n.email_hash,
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

const loadAbTestSliceState = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  campaignId: CampaignId,
  variantIds: readonly string[]
) =>
  Effect.gen(function* readAbTestSliceState() {
    const { rows } = yield* db
      .execute<{
        readonly ab_variant_id: string | null;
        readonly count: number;
        readonly max_batch: number | null;
      }>(sql`
        select
          ab_variant_id,
          count(*)::int as count,
          max(batch)::int as max_batch
        from ${campaignRecipients}
        where organization_id = ${organization}
          and campaign_id = ${campaignId}
          and ab_phase = 'test'
          and status in ('queued', 'sending')
        group by ab_variant_id
      `)
      .pipe(Effect.orDie);

    const countsByVariant = new Map<string, number>();

    for (const variantId of variantIds) {
      countsByVariant.set(variantId, 0);
    }

    let testCount = 0;
    let maxTestBatch = -1;

    for (const row of rows) {
      if (row.ab_variant_id !== null) {
        countsByVariant.set(row.ab_variant_id, row.count);
      }

      testCount += row.count;

      if (row.max_batch !== null && row.max_batch > maxTestBatch) {
        maxTestBatch = row.max_batch;
      }
    }

    return { countsByVariant, maxTestBatch, testCount };
  });

const insertSnapshotChunkAbTest = (options: {
  readonly abTest: CampaignAbTestSummary;
  readonly batchSize: number;
  readonly campaignId: CampaignId;
  readonly chunkSize: number;
  readonly cursorContactId: string | null;
  readonly db: EffectPgDatabase;
  readonly existingTestCount: number;
  readonly existingTotalCount: number;
  readonly nextBatch: number;
  readonly organization: OrganizationId;
  readonly recipientsQuery: SQL;
}) =>
  Effect.gen(function* insertAbTestChunk() {
    const {
      abTest,
      batchSize,
      campaignId,
      chunkSize,
      cursorContactId,
      db,
      existingTestCount,
      existingTotalCount,
      nextBatch,
      organization,
      recipientsQuery,
    } = options;

    const variantIds = abTest.variants.map((variant) => variant.id);

    const existingHoldoutCount = Math.max(
      0,
      existingTotalCount - existingTestCount
    );

    const abHashThreshold = abTest.samplePercent * 100;

    const keysetClause: SQL =
      cursorContactId === null ? sql`` : sql`where r.id > ${cursorContactId}`;

    const variantExpr = abVariantCaseSql(
      sql`(${existingTestCount} + n.part_rn)`,
      variantIds
    );

    const result = yield* db
      .execute<{
        readonly fetched_count: number;
        readonly inserted_count: number;
        readonly inserted_test_count: number;
        readonly last_contact_id: string | null;
        readonly max_test_batch: number | null;
      }>(sql`
        with fetched as (
          select r.id, r.email, r.email_hash
          from (${recipientsQuery}) as r
          ${keysetClause}
          order by r.id asc
          limit ${chunkSize + 1}
        ),
        chunk as (
          select
            f.id,
            f.email,
            f.email_hash,
            (
              (
                ((hashtextextended(f.id || ':' || ${campaignId}, 0) % ${AB_HASH_MODULUS}) + ${AB_HASH_MODULUS}) % ${AB_HASH_MODULUS}
              ) < ${abHashThreshold}
            ) as picked_test
          from fetched as f
          order by f.id asc
          limit ${chunkSize}
        ),
        numbered as (
          select
            c.id,
            c.email,
            c.email_hash,
            c.picked_test,
            row_number() over (partition by c.picked_test order by c.id asc) as part_rn
          from chunk as c
        ),
        inserted as (
          insert into ${campaignRecipients} (
            organization_id,
            campaign_id,
            contact_id,
            email,
            email_hash,
            batch,
            ab_phase,
            ab_variant_id
          )
          select
            ${organization},
            ${campaignId},
            n.id,
            n.email,
            n.email_hash,
            case
              when n.picked_test then
                ((${existingTestCount} + n.part_rn - 1) / ${batchSize})::int
              else
                (${AB_HOLDOUT_BATCH_OFFSET} + ((${existingHoldoutCount} + n.part_rn - 1) / ${batchSize})::int)
            end,
            case when n.picked_test then 'test' else 'holdout' end,
            case when n.picked_test then ${variantExpr} else null end
          from numbered as n
          on conflict (campaign_id, contact_id) do nothing
          returning ab_phase, batch
        )
        select
          (select count(*)::int from fetched) as fetched_count,
          (select max(id) from chunk) as last_contact_id,
          (select count(*)::int from inserted) as inserted_count,
          (select count(*) filter (where ab_phase = 'test')::int from inserted) as inserted_test_count,
          (select max(batch) filter (where ab_phase = 'test')::int from inserted) as max_test_batch
      `)
      .pipe(Effect.orDie);

    const [row] = result.rows;
    const maxTestBatch = row?.max_test_batch ?? null;

    return {
      fetchedCount: row?.fetched_count ?? 0,
      insertedCount: row?.inserted_count ?? 0,
      insertedTestCount: row?.inserted_test_count ?? 0,
      lastContactId: row?.last_contact_id ?? null,
      nextBatch: maxTestBatch === null ? nextBatch : maxTestBatch + 1,
    } satisfies SnapshotChunkInsertResult;
  });

const finalizeAbTestPrepared = (options: {
  readonly abTest: CampaignAbTestSummary;
  readonly batchSize: number;
  readonly campaignId: CampaignId;
  readonly db: EffectPgDatabase;
  readonly nextBatch: number;
  readonly organization: OrganizationId;
  readonly totalRecipients: number;
  readonly windowSize: number;
}) =>
  Effect.gen(function* partitionAbPrepared() {
    const {
      abTest,
      batchSize,
      campaignId,
      db,
      nextBatch,
      organization,
      totalRecipients,
      windowSize,
    } = options;

    const variantIds = abTest.variants.map((variant) => variant.id);

    const split = computeAbTestSplit(
      totalRecipients,
      abTest.samplePercent,
      variantIds.length
    );

    if (!split.valid) {
      yield* db
        .update(campaigns)
        .set({
          abEvaluateAt: null,
          abHoldoutCount: 0,
          abTestCount: 0,
          nextDispatchBatch: 0,
          recipientsTotal: totalRecipients,
          snapshotCursorContactId: null,
          snapshotNextBatch: 0,
          status: "cancelled",
          updatedAt: sql`now()`,
        })
        .where(inOrganization(organization, campaignId))
        .pipe(Effect.orDie);

      const emptyBatches: readonly number[] = [];

      return { initialBatches: emptyBatches, started: false };
    }

    const sliceState = yield* loadAbTestSliceState(
      db,
      organization,
      campaignId,
      variantIds
    );

    let { testCount } = sliceState;
    let holdoutCount = Math.max(0, totalRecipients - testCount);

    let trimHoldoutNextBatch =
      AB_HOLDOUT_BATCH_OFFSET + Math.ceil(holdoutCount / batchSize);

    let topUpTestNextBatch = Math.max(nextBatch, sliceState.maxTestBatch + 1);

    for (const variantId of variantIds) {
      const currentCount = sliceState.countsByVariant.get(variantId) ?? 0;

      if (currentCount > split.perVariant) {
        const excess = currentCount - split.perVariant;

        yield* db
          .execute(sql`
            with candidates as (
              select
                contact_id,
                row_number() over (order by batch desc, contact_id desc) as rn
              from ${campaignRecipients}
              where organization_id = ${organization}
                and campaign_id = ${campaignId}
                and ab_phase = 'test'
                and status in ('queued', 'sending')
                and ab_variant_id = ${variantId}
              order by batch desc, contact_id desc
              limit ${excess}
            )
            update ${campaignRecipients} as cr
            set
              ab_phase = 'holdout',
              ab_variant_id = null,
              batch = (${trimHoldoutNextBatch} + ((c.rn - 1) / ${batchSize})::int)
            from candidates as c
            where cr.organization_id = ${organization}
              and cr.campaign_id = ${campaignId}
              and cr.contact_id = c.contact_id
          `)
          .pipe(Effect.orDie);

        trimHoldoutNextBatch += Math.ceil(excess / batchSize);
        testCount -= excess;
        holdoutCount += excess;
      }
    }

    for (const variantId of variantIds) {
      const currentCount = sliceState.countsByVariant.get(variantId) ?? 0;

      if (currentCount < split.perVariant) {
        const needed = split.perVariant - currentCount;

        yield* db
          .execute(sql`
            with candidates as (
              select
                contact_id,
                row_number() over (order by contact_id asc) as rn
              from ${campaignRecipients}
              where organization_id = ${organization}
                and campaign_id = ${campaignId}
                and ab_phase = 'holdout'
              order by contact_id asc
              limit ${needed}
            )
            update ${campaignRecipients} as cr
            set
              ab_phase = 'test',
              ab_variant_id = ${variantId},
              batch = (${topUpTestNextBatch} + ((c.rn - 1) / ${batchSize})::int)
            from candidates as c
            where cr.organization_id = ${organization}
              and cr.campaign_id = ${campaignId}
              and cr.contact_id = c.contact_id
          `)
          .pipe(Effect.orDie);

        topUpTestNextBatch += Math.ceil(needed / batchSize);
        testCount += needed;
        holdoutCount -= needed;
      }
    }

    const initialBatches = yield* db
      .selectDistinct({ batch: campaignRecipients.batch })
      .from(campaignRecipients)
      .where(
        and(
          eq(campaignRecipients.organizationId, organization),
          eq(campaignRecipients.campaignId, campaignId),
          eq(campaignRecipients.status, "queued"),
          eq(campaignRecipients.abPhase, "test")
        )
      )
      .orderBy(asc(campaignRecipients.batch))
      .limit(windowSize)
      .pipe(
        Effect.map((rows) => rows.map((row) => row.batch)),
        Effect.orDie
      );

    const lastBatch = initialBatches.at(-1);

    yield* db
      .update(campaigns)
      .set({
        abEvaluateAt: null,
        abHoldoutCount: holdoutCount,
        abSummaryJson: null,
        abTestCount: testCount,
        abWinnerSelectedAt: null,
        abWinnerSelectedBy: null,
        abWinnerVariantId: null,
        nextDispatchBatch: lastBatch === undefined ? 0 : lastBatch + 1,
        recipientsTotal: totalRecipients,
        sampleFirst: false,
        sampleSize: null,
        snapshotCursorContactId: null,
        snapshotNextBatch: topUpTestNextBatch,
        status: "sending",
        updatedAt: sql`now()`,
        warmupDay: null,
        warmupDaySent: 0,
        warmupNextSliceAt: null,
      })
      .where(inOrganization(organization, campaignId))
      .pipe(Effect.orDie);

    return { initialBatches, started: true };
  });

const finalizePreparedSnapshot = (options: {
  readonly abTest: CampaignAbTestSummary | null;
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
      abTest,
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
          abEvaluateAt: null,
          abHoldoutCount: 0,
          abTestCount: 0,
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

    if (abTest !== null) {
      return yield* finalizeAbTestPrepared({
        abTest,
        batchSize,
        campaignId,
        db,
        nextBatch,
        organization,
        totalRecipients,
        windowSize,
      });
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
  readonly abTest: CampaignAbTestSummary | null;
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
    abTest,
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

  if (abTest !== null) {
    return snapshotAbTestInline({
      abTest,
      batchSize,
      campaignId,
      db,
      organization,
      probeCount,
      recipientsQuery,
    });
  }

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
        abHoldoutCount: 0,
        abTestCount: 0,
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

const validateStartAbTestConfig = (options: {
  readonly abTestJson: unknown;
  readonly trackClicks: boolean;
}) =>
  Effect.gen(function* checkAbStart() {
    if (options.abTestJson === null) {
      return null;
    }

    const abTest = yield* decodeAbTestSummaryJson(options.abTestJson).pipe(
      Effect.orDie
    );

    if (abTest.winningMetric === "verified_human_ctr" && !options.trackClicks) {
      return yield* new AbTestClickTrackingRequired();
    }

    return abTest;
  });

const probeLimitForStart = (
  abTest: CampaignAbTestSummary | null,
  chunkSize: number
) =>
  abTest === null
    ? chunkSize + 1
    : Math.max(
        chunkSize + 1,
        minimumRecipientsForAbTest(abTest.samplePercent, abTest.variants.length)
      );

const ensureAbAudienceSize = (
  abTest: CampaignAbTestSummary | null,
  probeCount: number
) => {
  if (abTest === null) {
    return Effect.void;
  }

  const minimumRecipients = minimumRecipientsForAbTest(
    abTest.samplePercent,
    abTest.variants.length
  );

  if (probeCount < minimumRecipients) {
    return Effect.fail(
      new AbTestAudienceTooSmall({
        actualRecipients: probeCount,
        minimumRecipients,
      })
    );
  }

  return Effect.void;
};

const resolveStartDeliveryOptions = (options: {
  readonly abTest: CampaignAbTestSummary | null;
  readonly connectionFeedbackCapable: boolean;
  readonly sampleFirst: boolean;
  readonly warmupRampJson: unknown;
}) =>
  Effect.gen(function* resolveDelivery() {
    const useSampleFirst =
      options.abTest === null &&
      options.sampleFirst &&
      options.connectionFeedbackCapable;

    const warmupRamp: CampaignWarmupRamp | null =
      options.abTest !== null || options.warmupRampJson === null
        ? null
        : yield* decodeWarmupRampJson(options.warmupRampJson).pipe(
            Effect.orDie
          );

    return { useSampleFirst, warmupRamp };
  });

const requireLockedStartConnection = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  providerConnectionId: typeof campaigns.$inferSelect.providerConnectionId
) =>
  Effect.gen(function* loadStartConnection() {
    if (providerConnectionId === null) {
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
          eq(providerConnections.id, providerConnectionId)
        )
      )
      .for("key share")
      .pipe(Effect.orDie);

    if (connection === undefined) {
      return yield* new ProviderConnectionNotFound();
    }

    return connection;
  });

const isBillingAccountReadOnly = (
  db: EffectPgDatabase,
  billingAccountId: string | null
) =>
  Effect.gen(function* checkBillingReadOnly() {
    if (billingAccountId === null) {
      return false;
    }

    const [account] = yield* db
      .select({ status: billingAccounts.status })
      .from(billingAccounts)
      .where(eq(billingAccounts.id, billingAccountId))
      .limit(1)
      .pipe(Effect.orDie);

    return account?.status === "read_only";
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
                  abTestJson: campaigns.abTestJson,
                  defaultLocale: campaigns.defaultLocale,
                  hasIncludedSegments: sql<boolean>`exists (
                    select 1 from ${campaignSegments}
                    where ${campaignSegments.organizationId} = ${organization}
                      and ${campaignSegments.campaignId} = ${id}
                      and not ${campaignSegments.excluded}
                  )`,
                  localeVariantsJson: campaigns.localeVariantsJson,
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

              const connection = yield* requireLockedStartConnection(
                db,
                organization,
                started.providerConnectionId
              );

              if (org !== undefined && org.suspendedAt !== null) {
                return yield* new OrganizationSuspended();
              }

              if (org === undefined || org.postalAddress === null) {
                return yield* new PostalAddressRequired();
              }

              const connectionFeedbackCapable =
                connectionSupportsFeedback(connection);

              const abTest = yield* validateStartAbTestConfig({
                abTestJson: started.abTestJson,
                trackClicks: checked.trackClicks,
              });

              const { useSampleFirst, warmupRamp } =
                yield* resolveStartDeliveryOptions({
                  abTest,
                  connectionFeedbackCapable,
                  sampleFirst: started.sampleFirst,
                  warmupRampJson: started.warmupRampJson,
                });

              const recipientsQuery = yield* requireCampaignRecipientsSql(
                db,
                organization,
                id
              );

              const probeCount = yield* probeRecipientCount(
                db,
                recipientsQuery,
                probeLimitForStart(abTest, chunkSize)
              );

              if (probeCount === 0) {
                return yield* new NoSubscribedContacts();
              }

              yield* ensureAbAudienceSize(abTest, probeCount);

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
                abTest,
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

              yield* stampSnapshotResolvedLocales({
                campaignId: id,
                db,
                defaultLocaleRaw: started.defaultLocale,
                localeVariantsJson: started.localeVariantsJson,
                organization,
              });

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
                  abEvaluateAt: null,
                  abHoldoutCount:
                    "abHoldoutCount" in snapshot
                      ? (snapshot.abHoldoutCount ?? 0)
                      : 0,
                  abSummaryJson: null,
                  abTestCount:
                    "abTestCount" in snapshot ? (snapshot.abTestCount ?? 0) : 0,
                  abWinnerSelectedAt: null,
                  abWinnerSelectedBy: null,
                  abWinnerVariantId: null,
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
                  abTestCount: campaigns.abTestCount,
                  abTestJson: campaigns.abTestJson,
                  defaultLocale: campaigns.defaultLocale,
                  id: campaigns.id,
                  localeVariantsJson: campaigns.localeVariantsJson,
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

              const billingReadOnly = yield* isBillingAccountReadOnly(
                db,
                org.billingAccountId
              );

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

              const abTest: CampaignAbTestSummary | null =
                locked.abTestJson === null
                  ? null
                  : yield* decodeAbTestSummaryJson(locked.abTestJson).pipe(
                      Effect.orDie
                    );

              const warmupRamp: CampaignWarmupRamp | null =
                abTest !== null || locked.warmupRampJson === null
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

              let chunk: SnapshotChunkInsertResult;
              let totalAbTestCount = 0;

              if (abTest !== null) {
                const abChunk = yield* insertSnapshotChunkAbTest({
                  abTest,
                  batchSize,
                  campaignId: id,
                  chunkSize,
                  cursorContactId: locked.snapshotCursorContactId,
                  db,
                  existingTestCount: locked.abTestCount,
                  existingTotalCount: locked.recipientsTotal,
                  nextBatch: locked.snapshotNextBatch,
                  organization,
                  recipientsQuery,
                });

                chunk = abChunk;
                totalAbTestCount =
                  locked.abTestCount + abChunk.insertedTestCount;
              } else if (locked.sampleFirst) {
                chunk = yield* insertSnapshotChunkSampleFirst(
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
                );
              } else {
                chunk = yield* insertSnapshotChunkNonSample(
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
              }

              if (chunk.insertedCount > 0) {
                yield* stampSnapshotResolvedLocales({
                  campaignId: id,
                  db,
                  defaultLocaleRaw: locked.defaultLocale,
                  localeVariantsJson: locked.localeVariantsJson,
                  organization,
                });
              }

              const totalRecipients =
                locked.recipientsTotal + chunk.insertedCount;

              const hasMore =
                chunk.fetchedCount > chunkSize && chunk.lastContactId !== null;

              if (hasMore) {
                yield* db
                  .update(campaigns)
                  .set({
                    abTestCount: totalAbTestCount,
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
                abTest,
                batchSize,
                campaignId: id,
                db,
                nextBatch: chunk.nextBatch,
                organization,
                sampleFirst: abTest === null && locked.sampleFirst,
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
