import type { CheckedCampaignSend } from "@repo/core";
import { CampaignChanged } from "@repo/core";
import type {
  CampaignId,
  ListId,
  OrganizationId,
  ProviderConnectionId,
  SegmentDefinition,
  SegmentId,
} from "@repo/domain";
import {
  Campaign,
  CampaignNotDraft,
  CampaignNotFound,
  CampaignWarmupRamp,
  isFeedbackCapableConnection,
  ListIdSchema,
  normalizeSenderName,
  OrganizationSuspended,
  ProviderConnectionNotFound,
  SegmentDefinitionSchema,
  SegmentNotFound,
  UtmConfigSchema,
  warmupCurrentDayLimitFor,
} from "@repo/domain";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Schema } from "effect";

import { makeJsonbCodec } from "../../helpers/jsonb-codec.ts";
import {
  campaignRecipientsSql,
  loadFieldsForSegments,
} from "../../helpers/segment-compiler.ts";
import {
  campaignLists,
  campaignSegments,
  campaigns,
  lists as listsTable,
  organizations,
  providerConnections,
  segments as segmentsTable,
  smtpBounceMailboxes,
} from "../../schema.ts";

const decodeCampaign = Schema.decodeUnknownEffect(Campaign);

const UtmConfigJson = makeJsonbCodec(UtmConfigSchema);

export const decodeUtmConfig = UtmConfigJson.decode;

const decodeSegmentDefinition = Schema.decodeUnknownEffect(
  SegmentDefinitionSchema
);

const warmupRampJsonbCodec = makeJsonbCodec(CampaignWarmupRamp);

export const encodeWarmupRampJson = warmupRampJsonbCodec.encode;

export const decodeWarmupRampJson = warmupRampJsonbCodec.decode;

const decodeStoredWarmupRampSync = Schema.decodeUnknownSync(
  Schema.NullOr(CampaignWarmupRamp)
);

export const requirePositiveInteger = (value: number, label: string) => {
  if (!Number.isInteger(value) || value < 1) {
    return Effect.die(new Error(`${label} must be at least 1`));
  }

  return Effect.void;
};

export const summaryColumns = {
  archiveSlug: campaigns.archiveSlug,
  archivedAt: campaigns.archivedAt,
  createdAt: campaigns.createdAt,
  failed: campaigns.recipientsFailed,
  format: campaigns.format,
  fromEmail: campaigns.fromEmail,
  fromName: campaigns.fromName,
  excludedListIds: sql<
    string[]
  >`array(select list_id from ${campaignLists} where campaign_id = ${campaigns.id} and excluded order by list_id)`,
  excludedSegmentIds: sql<
    string[]
  >`array(select segment_id from ${campaignSegments} where campaign_id = ${campaigns.id} and excluded order by segment_id)`,
  id: campaigns.id,
  listIds: sql<
    string[]
  >`array(select list_id from ${campaignLists} where campaign_id = ${campaigns.id} and not excluded order by list_id)`,
  pauseDetail: campaigns.pauseDetail,
  pauseReason: campaigns.pauseReason,
  preheader: campaigns.preheader,
  providerConnectionId: campaigns.providerConnectionId,
  replyTo: campaigns.replyTo,
  revision: campaigns.revision,
  sampleEvaluateAt: campaigns.sampleEvaluateAt,
  sampleEvaluatedAt: campaigns.sampleEvaluatedAt,
  sampleFirst: campaigns.sampleFirst,
  sampleSize: campaigns.sampleSize,
  scheduledAt: campaigns.scheduledAt,
  scheduleMissed: campaigns.scheduleMissed,
  scheduleTimeZone: campaigns.scheduleTimeZone,
  segmentIds: sql<
    string[]
  >`array(select segment_id from ${campaignSegments} where campaign_id = ${campaigns.id} and not excluded order by segment_id)`,
  sendingStartedAt: campaigns.sendingStartedAt,
  sent: campaigns.recipientsSent,
  sentAt: campaigns.sentAt,
  status: campaigns.status,
  subject: campaigns.subject,
  total: campaigns.recipientsTotal,
  trackClicks: campaigns.trackClicks,
  trackOpens: campaigns.trackOpens,
  publishedToArchive: campaigns.publishedToArchive,
  utmConfig: campaigns.utmConfig,
  warmupDay: campaigns.warmupDay,
  warmupDaySent: campaigns.warmupDaySent,
  warmupNextSliceAt: campaigns.warmupNextSliceAt,
  warmupRampJson: campaigns.warmupRampJson,
};

const campaignColumns = {
  ...summaryColumns,
  document: campaigns.document,
  html: campaigns.html,
  markdown: campaigns.markdown,
};

interface SummaryRow {
  readonly id: string;
  readonly subject: string;
  readonly preheader: string | null;
  readonly format: string;
  readonly fromName: string | null;
  readonly fromEmail: string | null;
  readonly replyTo: string | null;
  readonly revision: number;
  readonly listIds: readonly string[];
  readonly excludedListIds: readonly string[];
  readonly segmentIds: readonly string[];
  readonly excludedSegmentIds: readonly string[];
  readonly providerConnectionId: string | null;
  readonly sampleFirst: boolean;
  readonly sampleSize: number | null;
  readonly sampleEvaluateAt: Date | null;
  readonly sampleEvaluatedAt: Date | null;
  readonly status: string;
  readonly pauseReason: string | null;
  readonly pauseDetail: string | null;
  readonly total: number;
  readonly sent: number;
  readonly failed: number;
  readonly createdAt: Date;
  readonly scheduledAt: Date | null;
  readonly scheduleTimeZone: string | null;
  readonly scheduleMissed: string | null;
  readonly sendingStartedAt: Date | null;
  readonly sentAt: Date | null;
  readonly trackOpens: boolean;
  readonly trackClicks: boolean;
  readonly utmConfig: unknown;
  readonly warmupRampJson: unknown;
  readonly warmupDay: number | null;
  readonly warmupDaySent: number;
  readonly warmupNextSliceAt: Date | null;
  readonly publishedToArchive: boolean;
  readonly archiveSlug: string | null;
  readonly archivedAt: Date | null;
}

export const optionalDate = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

export const toSummary = (row: SummaryRow) => {
  const warmupRamp =
    row.warmupRampJson === null || row.warmupRampJson === undefined
      ? null
      : decodeStoredWarmupRampSync(row.warmupRampJson);

  return {
    archiveSlug: row.archiveSlug,
    archivedAt: optionalDate(row.archivedAt),
    createdAt: DateTime.fromDateUnsafe(row.createdAt),
    format: row.format,
    from:
      row.fromEmail === null
        ? null
        : { email: row.fromEmail, name: normalizeSenderName(row.fromName) },
    excludedListIds: row.excludedListIds,
    excludedSegmentIds: row.excludedSegmentIds,
    id: row.id,
    listIds: row.listIds,
    pauseDetail: row.pauseDetail,
    pauseReason: row.pauseReason,
    preheader: row.preheader,
    providerConnectionId: row.providerConnectionId,
    publishedToArchive: row.publishedToArchive,
    recipients: { failed: row.failed, sent: row.sent, total: row.total },
    replyTo: row.replyTo,
    revision: row.revision,
    sampleEvaluateAt: optionalDate(row.sampleEvaluateAt),
    sampleEvaluatedAt: optionalDate(row.sampleEvaluatedAt),
    sampleFirst: row.sampleFirst,
    sampleSize: row.sampleSize,
    schedule:
      row.scheduledAt === null
        ? null
        : {
            at: DateTime.fromDateUnsafe(row.scheduledAt),
            missed: row.scheduleMissed,
            timeZone: row.scheduleTimeZone,
          },
    segmentIds: row.segmentIds,
    sendingStartedAt: optionalDate(row.sendingStartedAt),
    sentAt: optionalDate(row.sentAt),
    status: row.status,
    subject: row.subject,
    trackClicks: row.trackClicks,
    trackOpens: row.trackOpens,
    utmConfig: row.utmConfig === null ? null : row.utmConfig,
    warmupCurrentDayLimit: warmupCurrentDayLimitFor(warmupRamp, row.warmupDay),
    warmupDay: row.warmupDay,
    warmupDaySentCount: row.warmupDaySent,
    warmupNextSliceAt: optionalDate(row.warmupNextSliceAt),
    warmupRamp,
  };
};

const toCampaign = (
  row: SummaryRow & {
    readonly document: unknown;
    readonly html: string;
    readonly markdown: string | null;
  }
) => ({
  ...toSummary(row),
  document: row.document === null ? null : row.document,
  html: row.html,
  markdown: row.markdown,
});

export const inOrganization = (organization: OrganizationId, id: CampaignId) =>
  and(eq(campaigns.organizationId, organization), eq(campaigns.id, id));

export const matchesCheckedSend = (checked: CheckedCampaignSend) =>
  and(
    eq(campaigns.fromEmail, checked.fromEmail),
    eq(campaigns.trackOpens, checked.trackOpens),
    eq(campaigns.trackClicks, checked.trackClicks)
  );

export const connectionSupportsFeedback = (connection: {
  readonly hasBounceMailbox: boolean;
  readonly provider: string;
  readonly providerWebhookConfigured: boolean;
  readonly smtpWebhookConfigured: boolean;
}) => {
  if (connection.provider === "smtp") {
    return isFeedbackCapableConnection({
      bounceMailbox: connection.hasBounceMailbox ? {} : null,
      provider: "smtp",
      webhookConfigured: connection.smtpWebhookConfigured,
    });
  }

  if (connection.provider === "ses") {
    return isFeedbackCapableConnection({ provider: "ses" });
  }

  if (connection.provider === "mailgun") {
    return isFeedbackCapableConnection({
      mailgun: { webhookConfigured: connection.providerWebhookConfigured },
      provider: "mailgun",
    });
  }

  if (connection.provider === "postmark") {
    return isFeedbackCapableConnection({
      postmark: { webhookConfigured: connection.providerWebhookConfigured },
      provider: "postmark",
    });
  }

  if (connection.provider === "sendgrid") {
    return isFeedbackCapableConnection({
      provider: "sendgrid",
      sendgrid: { webhookConfigured: connection.providerWebhookConfigured },
    });
  }

  if (connection.provider === "lettermint") {
    return isFeedbackCapableConnection({
      lettermint: { webhookConfigured: connection.providerWebhookConfigured },
      provider: "lettermint",
    });
  }

  return false;
};

export const requireSegments = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  ids: readonly SegmentId[],
  options?: { readonly lock?: boolean }
) =>
  Effect.gen(function* verifySegments() {
    const unique = [...new Set(ids)].toSorted();

    if (unique.length === 0) {
      return new Map<string, SegmentDefinition>();
    }

    const base = db
      .select({
        definition: segmentsTable.definition,
        id: segmentsTable.id,
      })
      .from(segmentsTable)
      .where(
        and(
          eq(segmentsTable.organizationId, organization),
          inArray(segmentsTable.id, unique)
        )
      )
      .orderBy(asc(segmentsTable.id));

    const rows = yield* (
      options?.lock === true ? base.for("key share") : base
    ).pipe(Effect.orDie);

    if (rows.length !== unique.length) {
      return yield* new SegmentNotFound();
    }

    const byId = new Map<string, SegmentDefinition>();

    for (const row of rows) {
      byId.set(
        row.id,
        yield* decodeSegmentDefinition(row.definition).pipe(Effect.orDie)
      );
    }

    return byId;
  });

export const loadCampaignRecipientsConfig = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  campaignId: CampaignId,
  options: { readonly applyExclusions: boolean }
) =>
  Effect.gen(function* buildCampaignRecipientsQuery() {
    const listLinks = yield* db
      .select({
        excluded: campaignLists.excluded,
        listId: campaignLists.listId,
      })
      .from(campaignLists)
      .where(
        and(
          eq(campaignLists.organizationId, organization),
          eq(campaignLists.campaignId, campaignId),
          options.applyExclusions
            ? undefined
            : eq(campaignLists.excluded, false)
        )
      )
      .pipe(Effect.orDie);

    const segmentLinks = yield* db
      .select({
        definition: segmentsTable.definition,
        excluded: campaignSegments.excluded,
      })
      .from(campaignSegments)
      .innerJoin(
        segmentsTable,
        and(
          eq(segmentsTable.organizationId, campaignSegments.organizationId),
          eq(segmentsTable.id, campaignSegments.segmentId)
        )
      )
      .where(
        and(
          eq(campaignSegments.organizationId, organization),
          eq(campaignSegments.campaignId, campaignId),
          options.applyExclusions
            ? undefined
            : eq(campaignSegments.excluded, false)
        )
      )
      .pipe(Effect.orDie);

    const listIds: ListId[] = [];
    const excludedListIds: ListId[] = [];

    for (const link of listLinks) {
      const id = ListIdSchema.make(link.listId);

      if (link.excluded) {
        excludedListIds.push(id);
      } else {
        listIds.push(id);
      }
    }

    const targetSegments: SegmentDefinition[] = [];
    const excludedSegments: SegmentDefinition[] = [];

    for (const link of segmentLinks) {
      const definition = yield* decodeSegmentDefinition(link.definition).pipe(
        Effect.orDie
      );

      if (link.excluded) {
        excludedSegments.push(definition);
      } else {
        targetSegments.push(definition);
      }
    }

    const fieldsByKey = yield* loadFieldsForSegments(db, organization, [
      ...targetSegments,
      ...excludedSegments,
    ]);

    return {
      listIds,
      query: campaignRecipientsSql({
        applyExclusions: options.applyExclusions,
        excludedListIds,
        excludedSegments,
        fieldsByKey,
        listIds,
        organizationId: organization,
        targetSegments,
      }),
      targetSegments,
    };
  });

export const loadCampaignRecipientsSql = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  campaignId: CampaignId,
  options: { readonly applyExclusions: boolean }
) =>
  loadCampaignRecipientsConfig(db, organization, campaignId, options).pipe(
    Effect.map((loaded) => loaded.query)
  );

export const requireConnection = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  id: ProviderConnectionId
) =>
  db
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
        eq(providerConnections.id, id)
      )
    )
    .for("key share")
    .pipe(
      Effect.orDie,
      Effect.flatMap(([row]) =>
        row === undefined
          ? Effect.fail(new ProviderConnectionNotFound())
          : Effect.succeed(row)
      )
    );

export const requireNotSuspended = (
  db: EffectPgDatabase,
  organization: OrganizationId
) =>
  db
    .select({ suspendedAt: organizations.suspendedAt })
    .from(organizations)
    .where(eq(organizations.id, organization))
    .for("share")
    .pipe(
      Effect.orDie,
      Effect.flatMap(([row]) =>
        row !== undefined && row.suspendedAt !== null
          ? Effect.fail(new OrganizationSuspended())
          : Effect.void
      )
    );

export const lockCampaignListsForSend = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  campaignId: CampaignId
) =>
  db
    .select({ id: listsTable.id })
    .from(listsTable)
    .innerJoin(
      campaignLists,
      and(
        eq(campaignLists.organizationId, listsTable.organizationId),
        eq(campaignLists.listId, listsTable.id)
      )
    )
    .where(
      and(
        eq(campaignLists.organizationId, organization),
        eq(campaignLists.campaignId, campaignId)
      )
    )
    .orderBy(asc(listsTable.id))
    .for("key share")
    .pipe(Effect.orDie, Effect.asVoid);

export const lockCampaignSegmentsForSend = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  campaignId: CampaignId
) =>
  db
    .select({ id: segmentsTable.id })
    .from(segmentsTable)
    .innerJoin(
      campaignSegments,
      and(
        eq(campaignSegments.organizationId, segmentsTable.organizationId),
        eq(campaignSegments.segmentId, segmentsTable.id)
      )
    )
    .where(
      and(
        eq(campaignSegments.organizationId, organization),
        eq(campaignSegments.campaignId, campaignId)
      )
    )
    .orderBy(asc(segmentsTable.id))
    .for("key share")
    .pipe(Effect.orDie, Effect.asVoid);

export const lockOrganizationForSend = (
  db: EffectPgDatabase,
  organization: OrganizationId
) =>
  db
    .select({
      billingAccountId: organizations.billingAccountId,
      postalAddress: organizations.postalAddress,
      suspendedAt: organizations.suspendedAt,
    })
    .from(organizations)
    .where(eq(organizations.id, organization))
    .for("share")
    .pipe(
      Effect.orDie,
      Effect.map(([row]) => row)
    );

export const NO_SCHEDULE = {
  scheduledAt: null,
  scheduleMissed: null,
  scheduleTimeZone: null,
} as const;

export const makeCampaignLookups = (db: EffectPgDatabase) => {
  const one = (organization: OrganizationId, id: CampaignId) =>
    db
      .select(campaignColumns)
      .from(campaigns)
      .where(inOrganization(organization, id))
      .pipe(
        Effect.orDie,
        Effect.flatMap(([row]) =>
          row === undefined
            ? Effect.fail(new CampaignNotFound())
            : decodeCampaign(toCampaign(row)).pipe(Effect.orDie)
        )
      );

  const refusedOrMissing = <E>(
    organization: OrganizationId,
    id: CampaignId,
    refusal: E
  ) =>
    db
      .select({ id: campaigns.id })
      .from(campaigns)
      .where(inOrganization(organization, id))
      .pipe(
        Effect.orDie,
        Effect.flatMap(([row]) =>
          Effect.fail(row === undefined ? new CampaignNotFound() : refusal)
        )
      );

  const notDraftOrMissing = (organization: OrganizationId, id: CampaignId) =>
    refusedOrMissing(organization, id, new CampaignNotDraft());

  const changedNotDraftOrMissing = (
    organization: OrganizationId,
    id: CampaignId,
    matchesExpectedState: (row: {
      readonly scheduledAt: Date | null;
      readonly status: string;
    }) => boolean
  ) =>
    Effect.gen(function* inspectChangedOrMissing() {
      const [row] = yield* db
        .select({
          scheduledAt: campaigns.scheduledAt,
          status: campaigns.status,
        })
        .from(campaigns)
        .where(inOrganization(organization, id))
        .pipe(Effect.orDie);

      if (row === undefined) {
        return yield* new CampaignNotFound();
      }

      if (matchesExpectedState(row)) {
        return yield* new CampaignChanged();
      }

      return yield* new CampaignNotDraft();
    });

  const stampListsLastSentAt = (organization: OrganizationId, id: CampaignId) =>
    db.execute(sql`
      with target_lists as (
        select l.id
        from ${listsTable} l
        join ${campaignLists} cl
          on cl.organization_id = l.organization_id
          and cl.list_id = l.id
        where cl.organization_id = ${organization}
          and cl.campaign_id = ${id}
          and not cl.excluded
        order by l.id asc
        for no key update of l
      )
      update ${listsTable} l
      set last_sent_at = greatest(coalesce(l.last_sent_at, now()), now()),
        updated_at = now()
      from target_lists t
      where l.organization_id = ${organization}
        and l.id = t.id
    `);

  // WARNING: run after the outcomes it counts commit, never in their transaction, or it would miss another batch's outcomes committing at the same time, and the Campaign would stay sending. Pass `deferListStamp: true` when already holding `campaigns FOR UPDATE` and call `stampListsLastSentAt` after commit to preserve `lists -> campaigns` lock ordering.
  const finishIfDone = (
    organization: OrganizationId,
    id: CampaignId,
    options?: { readonly deferListStamp?: boolean }
  ) =>
    Effect.gen(function* finishCampaign() {
      const rows = yield* db
        .update(campaigns)
        .set({
          archivedAt: sql`case when ${campaigns.publishedToArchive} then coalesce(${campaigns.archivedAt}, now()) else ${campaigns.archivedAt} end`,
          pauseDetail: null,
          pauseReason: null,
          sentAt: sql`now()`,
          status: "sent",
          updatedAt: sql`now()`,
          warmupNextSliceAt: null,
        })
        .where(
          and(
            inOrganization(organization, id),
            inArray(campaigns.status, ["sending", "paused"]),
            sql`${campaigns.recipientsSent} + ${campaigns.recipientsFailed} >= ${campaigns.recipientsTotal}`
          )
        )
        .returning({
          provider: sql<string | null>`(
          select pc.provider
          from ${providerConnections} pc
          where pc.organization_id = ${campaigns.organizationId}
            and pc.id = ${campaigns.providerConnectionId}
        )`,
          recipientsFailed: campaigns.recipientsFailed,
          recipientsSent: campaigns.recipientsSent,
          sendingStartedAt: campaigns.sendingStartedAt,
          sentAt: campaigns.sentAt,
        });

      if (rows.length > 0 && options?.deferListStamp !== true) {
        yield* stampListsLastSentAt(organization, id);
      }

      return rows;
    });

  return {
    changedNotDraftOrMissing,
    finishIfDone,
    notDraftOrMissing,
    one,
    refusedOrMissing,
    stampListsLastSentAt,
  };
};

export type CampaignLookups = ReturnType<typeof makeCampaignLookups>;
