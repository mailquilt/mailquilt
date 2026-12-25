import type { Campaigns } from "@repo/core";
import {
  CAMPAIGN_DISPATCH_WINDOW_SIZE,
  CAMPAIGN_SNAPSHOT_CHUNK_SIZE,
  currentOrganizationId,
} from "@repo/core";
import type { Campaign, CampaignId, OrganizationId } from "@repo/domain";
import {
  NoSubscribedContacts,
  OrganizationSuspended,
  PostalAddressRequired,
  ProviderConnectionNotFound,
  SAMPLE_FIRST_MAX_SIZE,
  SAMPLE_FIRST_MIN_RECIPIENTS,
  SAMPLE_FIRST_MIN_SIZE,
  SAMPLE_FIRST_RATE,
} from "@repo/domain";
import { and, asc, eq, sql } from "drizzle-orm";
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
  inOrganization,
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

const snapshotRecipientsInChunks = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  campaignId: CampaignId,
  recipientsQuery: SQL,
  batchSize: number,
  initialBatchOffset: number,
  chunkSize: number = CAMPAIGN_SNAPSHOT_CHUNK_SIZE
) =>
  Effect.gen(function* insertChunks() {
    let offset = 0;
    let lastContactId: string | null = null;

    for (;;) {
      const keysetClause: SQL =
        lastContactId === null ? sql`` : sql`where r.id > ${lastContactId}`;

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
              (${initialBatchOffset} + ((${offset} + row_number() over (order by c.id) - 1) / ${batchSize})::int)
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

const snapshotSampleFirstRecipients = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  campaignId: CampaignId,
  recipientsQuery: SQL,
  batchSize: number,
  boundedCount: number
) =>
  Effect.gen(function* insertSampleFirst() {
    if (boundedCount === 0) {
      return {
        batchesToEnqueue: 0,
        recipients: 0,
        sampleSize: null,
      } satisfies SampleSnapshotResult;
    }

    if (boundedCount < SAMPLE_FIRST_MIN_RECIPIENTS) {
      const recipients = yield* snapshotRecipientsInChunks(
        db,
        organization,
        campaignId,
        recipientsQuery,
        batchSize,
        0
      );

      return {
        batchesToEnqueue: Math.ceil(recipients / batchSize),
        recipients,
        sampleSize: null,
      } satisfies SampleSnapshotResult;
    }

    const targetSampleSize = Math.min(
      SAMPLE_FIRST_MAX_SIZE,
      Math.max(
        SAMPLE_FIRST_MIN_SIZE,
        Math.round(boundedCount * SAMPLE_FIRST_RATE)
      )
    );

    const sampleBatches = Math.ceil(targetSampleSize / batchSize);

    if (boundedCount <= SAMPLE_FIRST_SATURATION_RECIPIENTS) {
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
                else (${sampleBatches} + ((rn - ${targetSampleSize} - 1) / ${batchSize})::int)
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
  nextBatch: number
) =>
  Effect.gen(function* insertNonSampleChunk() {
    const keysetClause: SQL =
      cursorContactId === null ? sql`` : sql`where r.id > ${cursorContactId}`;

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
            (${nextBatch} + ((c.rn - 1) / ${batchSize})::int),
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
  nextBatch: number
) =>
  Effect.gen(function* insertSampleChunk() {
    const existingSampleCount = yield* countInsertedSampleRecipients(
      db,
      organization,
      campaignId
    );

    const remainingSampleBudget = Math.max(
      0,
      SAMPLE_FIRST_MAX_SIZE - existingSampleCount
    );

    const keysetClause: SQL =
      cursorContactId === null ? sql`` : sql`where r.id > ${cursorContactId}`;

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
                (${nextBatch} + ((row_number() over (partition by cl.picked_sample order by cl.id asc) - 1) / ${batchSize})::int)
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
  sampleOnly: boolean
) =>
  db
    .selectDistinct({ batch: campaignRecipients.batch })
    .from(campaignRecipients)
    .where(
      and(
        eq(campaignRecipients.organizationId, organization),
        eq(campaignRecipients.campaignId, campaignId),
        eq(campaignRecipients.status, "queued"),
        sampleOnly ? eq(campaignRecipients.isSample, true) : undefined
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
  nextBatch: number
) =>
  Effect.gen(function* adjustSampleSize() {
    const actualSampleCount = yield* countInsertedSampleRecipients(
      db,
      organization,
      campaignId
    );

    if (actualSampleCount < targetSampleSize) {
      const needed = targetSampleSize - actualSampleCount;

      yield* db
        .execute(sql`
          with candidates as (
            select
              contact_id,
              row_number() over (order by contact_id asc) as rn
            from ${campaignRecipients}
            where organization_id = ${organization}
              and campaign_id = ${campaignId}
              and not is_sample
            order by contact_id asc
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

      return nextBatch;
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

      return maxBatch === null ? nextBatch : maxBatch + 1;
    }

    return nextBatch;
  });

const finalizePreparedSnapshot = (options: {
  readonly batchSize: number;
  readonly campaignId: CampaignId;
  readonly db: EffectPgDatabase;
  readonly nextBatch: number;
  readonly organization: OrganizationId;
  readonly sampleFirst: boolean;
  readonly totalRecipients: number;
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
    } else if (sampleFirst) {
      const targetSampleSize = Math.min(
        SAMPLE_FIRST_MAX_SIZE,
        Math.max(
          SAMPLE_FIRST_MIN_SIZE,
          Math.round(totalRecipients * SAMPLE_FIRST_RATE)
        )
      );

      finalNextBatch = yield* adjustSampleRecipientsToTarget(
        db,
        organization,
        campaignId,
        batchSize,
        targetSampleSize,
        nextBatch
      );
      finalSampleSize = targetSampleSize;
    }

    const initialBatches = yield* selectInitialQueuedBatches(
      db,
      organization,
      campaignId,
      windowSize,
      finalSampleSize !== null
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
      })
      .where(inOrganization(organization, campaignId))
      .pipe(Effect.orDie);

    return { initialBatches, started: true };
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
      enqueuePrepare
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

              const recipientsQuery = yield* loadCampaignRecipientsSql(
                db,
                organization,
                id,
                { applyExclusions: true }
              );

              const probeCount = yield* probeRecipientCount(
                db,
                recipientsQuery,
                chunkSize + 1
              );

              if (probeCount === 0) {
                return yield* new NoSubscribedContacts();
              }

              if (probeCount > chunkSize) {
                const initialMainBatch = useSampleFirst
                  ? Math.ceil(SAMPLE_FIRST_MAX_SIZE / batchSize)
                  : 0;

                yield* db
                  .update(campaigns)
                  .set({
                    feedbackTracked: connectionFeedbackCapable,
                    nextDispatchBatch: 0,
                    optOutOnUnsubscribe: started.hasIncludedSegments,
                    recipientsTotal: 0,
                    sampleFirst: useSampleFirst,
                    sampleSize: null,
                    snapshotCursorContactId: null,
                    snapshotNextBatch: initialMainBatch,
                    status: "preparing",
                  })
                  .where(inOrganization(organization, id))
                  .pipe(Effect.orDie);

                if (enqueuePrepare !== undefined) {
                  yield* enqueuePrepare;
                }

                return yield* lookups.one(organization, id).pipe(Effect.orDie);
              }

              const snapshot = useSampleFirst
                ? yield* snapshotSampleFirstRecipients(
                    db,
                    organization,
                    id,
                    recipientsQuery,
                    batchSize,
                    probeCount
                  )
                : yield* snapshotRecipientsInChunks(
                    db,
                    organization,
                    id,
                    recipientsQuery,
                    batchSize,
                    0,
                    chunkSize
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

              const { batchesToEnqueue, recipients, sampleSize } = snapshot;

              if (recipients === 0) {
                return yield* new NoSubscribedContacts();
              }

              const initialWindowCount = Math.min(windowSize, batchesToEnqueue);

              const initialBatches = Array.from(
                { length: initialWindowCount },
                (_, batch) => batch
              );

              yield* db
                .update(campaigns)
                .set({
                  feedbackTracked: connectionFeedbackCapable,
                  nextDispatchBatch: initialWindowCount,
                  optOutOnUnsubscribe: started.hasIncludedSegments,
                  recipientsTotal: recipients,
                  sampleFirst: sampleSize !== null,
                  sampleSize,
                  snapshotCursorContactId: null,
                  snapshotNextBatch: 0,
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

              const recipientsQuery = yield* loadCampaignRecipientsSql(
                db,
                organization,
                id,
                { applyExclusions: true }
              );

              const chunk = locked.sampleFirst
                ? yield* insertSnapshotChunkSampleFirst(
                    db,
                    organization,
                    id,
                    recipientsQuery,
                    batchSize,
                    chunkSize,
                    locked.snapshotCursorContactId,
                    locked.snapshotNextBatch
                  )
                : yield* insertSnapshotChunkNonSample(
                    db,
                    organization,
                    id,
                    recipientsQuery,
                    batchSize,
                    chunkSize,
                    locked.snapshotCursorContactId,
                    locked.snapshotNextBatch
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
