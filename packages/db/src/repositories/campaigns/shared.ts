import type { CheckedCampaignSend } from "@repo/core";
import { CampaignChanged } from "@repo/core";
import type {
  AbVariantId,
  AbVariantTieBreakStats,
  CampaignId,
  ListId,
  OrganizationId,
  ProviderConnectionId,
  SegmentDefinition,
  SegmentId,
} from "@repo/domain";
import {
  AbVariantIdSchema,
  Campaign,
  CampaignAbHoldoutReport,
  CampaignAbTestSummary,
  CampaignAbVariantContent,
  CampaignAbVariantReport,
  CampaignLocaleVariantContent,
  CampaignLocaleVariantSummary,
  CampaignNotDraft,
  CampaignNotFound,
  CampaignWarmupRamp,
  computeVerifiedHumanCtr,
  deriveAbTestPhase,
  findUnresolvedSegmentReference,
  InvalidSegmentDefinition,
  isFeedbackCapableConnection,
  ListIdSchema,
  normalizeSenderName,
  OrganizationSuspended,
  ProviderConnectionNotFound,
  resolveRecipientLocale,
  SegmentDefinitionSchema,
  SegmentNotFound,
  StoredAbSummary,
  UtmConfigSchema,
  warmupCurrentDayLimitFor,
} from "@repo/domain";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Schema } from "effect";

import {
  makeJsonbCodec,
  makeKnownLocaleJsonbArrayCodec,
} from "../../helpers/jsonb-codec.ts";
import {
  campaignRecipientsSql,
  loadFieldsForSegments,
} from "../../helpers/segment-compiler.ts";
import {
  campaignLists,
  campaignRecipients,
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

const abTestSummaryCodec = makeJsonbCodec(CampaignAbTestSummary);

export const encodeAbTestSummaryJson = abTestSummaryCodec.encode;

export const decodeAbTestSummaryJson = abTestSummaryCodec.decode;

const decodeStoredAbTestSummarySync = Schema.decodeUnknownSync(
  Schema.NullOr(CampaignAbTestSummary)
);

const abVariantContentCodec = makeJsonbCodec(
  Schema.Array(CampaignAbVariantContent)
);

export const encodeAbVariantContentJson = abVariantContentCodec.encode;

export const decodeAbVariantContentJson = abVariantContentCodec.decode;

const decodeStoredAbVariantContentSync = Schema.decodeUnknownSync(
  Schema.NullOr(Schema.Array(CampaignAbVariantContent))
);

const abSummaryCodec = makeJsonbCodec(StoredAbSummary);

export const encodeAbSummaryJson = abSummaryCodec.encode;

export const decodeAbSummaryJson = abSummaryCodec.decode;

const localeVariantsSummaryCodec = makeKnownLocaleJsonbArrayCodec(
  CampaignLocaleVariantSummary
);

export const encodeLocaleVariantsSummaryJson =
  localeVariantsSummaryCodec.encode;

export const decodeLocaleVariantsSummaryJson =
  localeVariantsSummaryCodec.decode;

export const decodeStoredLocaleVariantsSummarySync =
  localeVariantsSummaryCodec.decodeSync;

const localeVariantContentCodec = makeKnownLocaleJsonbArrayCodec(
  CampaignLocaleVariantContent
);

export const encodeLocaleVariantContentJson = localeVariantContentCodec.encode;

export const decodeLocaleVariantContentJson = localeVariantContentCodec.decode;

export const decodeStoredLocaleVariantContentSync =
  localeVariantContentCodec.decodeSync;

export const decodeAbVariantId = Schema.decodeUnknownSync(
  Schema.NullOr(AbVariantIdSchema)
);

interface RawAbSliceMetricsRow {
  readonly ab_phase: string | null;
  readonly ab_variant_id: string | null;
  readonly bounced: number;
  readonly complained: number;
  readonly delivered: number;
  readonly failed: number;
  readonly hard_bounced: number;
  readonly human_clicked: number;
  readonly raw_clicked: number;
  readonly sent: number;
  readonly soft_bounced: number;
  readonly sync_bounced: number;
  readonly total: number;
  readonly unsubscribed: number;
}

const ZERO_AB_SLICE_METRICS: Omit<
  RawAbSliceMetricsRow,
  "ab_phase" | "ab_variant_id"
> = {
  bounced: 0,
  complained: 0,
  delivered: 0,
  failed: 0,
  hard_bounced: 0,
  human_clicked: 0,
  raw_clicked: 0,
  sent: 0,
  soft_bounced: 0,
  sync_bounced: 0,
  total: 0,
  unsubscribed: 0,
};

const toAbVariantReport = (
  variant: CampaignAbTestSummary["variants"][number],
  metrics: Omit<RawAbSliceMetricsRow, "ab_phase" | "ab_variant_id">
) =>
  new CampaignAbVariantReport({
    bounced: metrics.bounced,
    complained: metrics.complained,
    delivered: metrics.delivered,
    failed: metrics.failed,
    hardBounced: metrics.hard_bounced,
    humanClicked: metrics.human_clicked,
    rawClicked: metrics.raw_clicked,
    sent: metrics.sent,
    softBounced: metrics.soft_bounced,
    subject: variant.subject,
    unsubscribed: metrics.unsubscribed,
    variantId: variant.id,
    verifiedHumanCtr: computeVerifiedHumanCtr(
      metrics.human_clicked,
      metrics.delivered
    ),
  });

const toAbTieBreakStats = (
  variantId: AbVariantId,
  metrics: Omit<RawAbSliceMetricsRow, "ab_phase" | "ab_variant_id">
) =>
  ({
    bounced: metrics.bounced,
    complained: metrics.complained,
    delivered: metrics.delivered,
    humanClicked: metrics.human_clicked,
    sent: metrics.sent,
    syncBounced: metrics.sync_bounced,
    variantId,
  }) satisfies AbVariantTieBreakStats;

const toAbHoldoutReport = (
  metrics: Omit<RawAbSliceMetricsRow, "ab_phase" | "ab_variant_id">,
  total: number
) =>
  new CampaignAbHoldoutReport({
    bounced: metrics.bounced,
    complained: metrics.complained,
    delivered: metrics.delivered,
    failed: metrics.failed,
    hardBounced: metrics.hard_bounced,
    humanClicked: metrics.human_clicked,
    rawClicked: metrics.raw_clicked,
    sent: metrics.sent,
    softBounced: metrics.soft_bounced,
    total,
    unsubscribed: metrics.unsubscribed,
    verifiedHumanCtr: computeVerifiedHumanCtr(
      metrics.human_clicked,
      metrics.delivered
    ),
  });

/**
 * Aggregates live per-variant and holdout delivery/engagement metrics directly
 * from `campaign_recipients` in one set-based query.
 */
export const aggregateAbMetricsFromRecipients = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  campaignId: CampaignId,
  abTest: CampaignAbTestSummary,
  configuredHoldoutCount: number
) =>
  Effect.gen(function* queryAbSliceMetrics() {
    const { rows } = yield* db
      .execute<RawAbSliceMetricsRow>(sql`
        select
          ab_phase,
          ab_variant_id,
          count(*)::int as total,
          count(*) filter (where status = 'sent')::int as sent,
          count(*) filter (where status = 'failed')::int as failed,
          count(*) filter (where status = 'sent' and hard_bounced_at is null and soft_bounced_at is null)::int as delivered,
          count(*) filter (where hard_bounced_at is not null or soft_bounced_at is not null)::int as bounced,
          count(*) filter (where status = 'failed' and (hard_bounced_at is not null or soft_bounced_at is not null))::int as sync_bounced,
          count(*) filter (where hard_bounced_at is not null)::int as hard_bounced,
          count(*) filter (where soft_bounced_at is not null)::int as soft_bounced,
          count(*) filter (where complained_at is not null)::int as complained,
          count(*) filter (where unsubscribed_at is not null)::int as unsubscribed,
          count(*) filter (where clicked_at is not null)::int as raw_clicked,
          count(*) filter (where human_clicked_at is not null)::int as human_clicked
        from ${campaignRecipients}
        where organization_id = ${organization}
          and campaign_id = ${campaignId}
          and ab_phase is not null
        group by ab_phase, ab_variant_id
      `)
      .pipe(Effect.orDie);

    const byVariant = new Map<string, RawAbSliceMetricsRow>();
    let holdoutRow: RawAbSliceMetricsRow | undefined;

    for (const row of rows) {
      if (row.ab_phase === "test" && row.ab_variant_id !== null) {
        byVariant.set(row.ab_variant_id, row);
      } else if (row.ab_phase === "holdout") {
        holdoutRow = row;
      }
    }

    const variants = abTest.variants.map((variant) =>
      toAbVariantReport(
        variant,
        byVariant.get(variant.id) ?? ZERO_AB_SLICE_METRICS
      )
    );

    const tieBreakStats = abTest.variants.map((variant) =>
      toAbTieBreakStats(
        variant.id,
        byVariant.get(variant.id) ?? ZERO_AB_SLICE_METRICS
      )
    );

    const holdout = toAbHoldoutReport(
      holdoutRow ?? ZERO_AB_SLICE_METRICS,
      holdoutRow?.total ?? configuredHoldoutCount
    );

    return {
      hasRecipientRows: rows.length > 0,
      holdout,
      summary: new StoredAbSummary({ holdout, variants }),
      tieBreakStats,
      variants,
    };
  });

/**
 * Snapshots per-variant A/B metrics into `campaigns.ab_summary_json` while
 * recipient rows are intact (`recipients_pruning_started_at IS NULL` and
 * `recipients_pruned_at IS NULL`). Pass `{ overwrite: true }` to refresh an
 * existing cached summary after late clicks, bounces, or unsubscribes — never
 * once pruning has started.
 */
export const snapshotAbSummaryForCampaign = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  campaignId: CampaignId,
  options?: { readonly overwrite?: boolean }
) =>
  Effect.gen(function* persistAbSummary() {
    const overwrite = options?.overwrite === true;

    const [row] = yield* db
      .select({
        abHoldoutCount: campaigns.abHoldoutCount,
        abSummaryJson: campaigns.abSummaryJson,
        abTestJson: campaigns.abTestJson,
        recipientsPrunedAt: campaigns.recipientsPrunedAt,
        recipientsPruningStartedAt: campaigns.recipientsPruningStartedAt,
      })
      .from(campaigns)
      .where(inOrganization(organization, campaignId))
      .pipe(Effect.orDie);

    if (
      row === undefined ||
      row.abTestJson === null ||
      row.recipientsPruningStartedAt !== null ||
      row.recipientsPrunedAt !== null ||
      (!overwrite && row.abSummaryJson !== null)
    ) {
      return;
    }

    const abTest = yield* decodeAbTestSummaryJson(row.abTestJson).pipe(
      Effect.orDie
    );

    const metrics = yield* aggregateAbMetricsFromRecipients(
      db,
      organization,
      campaignId,
      abTest,
      row.abHoldoutCount
    );

    if (!metrics.hasRecipientRows) {
      return;
    }

    const encoded = yield* encodeAbSummaryJson(metrics.summary).pipe(
      Effect.orDie
    );

    yield* db
      .update(campaigns)
      .set({ abSummaryJson: encoded })
      .where(
        and(
          inOrganization(organization, campaignId),
          isNull(campaigns.recipientsPruningStartedAt),
          isNull(campaigns.recipientsPrunedAt),
          overwrite ? undefined : isNull(campaigns.abSummaryJson)
        )
      )
      .pipe(Effect.orDie);
  });

export const requirePositiveInteger = (value: number, label: string) => {
  if (!Number.isInteger(value) || value < 1) {
    return Effect.die(new Error(`${label} must be at least 1`));
  }

  return Effect.void;
};

export const summaryColumns = {
  abEvaluateAt: campaigns.abEvaluateAt,
  abHoldoutCount: campaigns.abHoldoutCount,
  abTestCount: campaigns.abTestCount,
  abTestJson: campaigns.abTestJson,
  abWinnerSelectedAt: campaigns.abWinnerSelectedAt,
  abWinnerSelectedBy: campaigns.abWinnerSelectedBy,
  abWinnerVariantId: campaigns.abWinnerVariantId,
  archiveSlug: campaigns.archiveSlug,
  archivedAt: campaigns.archivedAt,
  createdAt: campaigns.createdAt,
  defaultLocale: campaigns.defaultLocale,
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
  localeVariantsJson: campaigns.localeVariantsJson,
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
  abVariantContentJson: campaigns.abVariantContentJson,
  document: campaigns.document,
  html: campaigns.html,
  localeVariantContentJson: campaigns.localeVariantContentJson,
  markdown: campaigns.markdown,
};

interface SummaryRow {
  readonly abEvaluateAt: Date | null;
  readonly abHoldoutCount: number;
  readonly abTestCount: number;
  readonly abTestJson: unknown;
  readonly abWinnerSelectedAt: Date | null;
  readonly abWinnerSelectedBy: string | null;
  readonly abWinnerVariantId: string | null;
  readonly id: string;
  readonly subject: string;
  readonly preheader: string | null;
  readonly defaultLocale: string;
  readonly localeVariantsJson: unknown;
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

  const abTest =
    row.abTestJson === null || row.abTestJson === undefined
      ? null
      : decodeStoredAbTestSummarySync(row.abTestJson);

  const localeVariants =
    row.localeVariantsJson === null || row.localeVariantsJson === undefined
      ? []
      : decodeStoredLocaleVariantsSummarySync(row.localeVariantsJson);

  const winnerVariantId = decodeAbVariantId(row.abWinnerVariantId);

  const hasAbRuntimeState =
    abTest !== null &&
    (row.abTestCount > 0 ||
      row.status === "preparing" ||
      row.status === "sending" ||
      row.status === "paused" ||
      row.status === "sent" ||
      row.status === "cancelled");

  const abState = hasAbRuntimeState
    ? {
        evaluationAt: optionalDate(row.abEvaluateAt),
        holdoutCount: row.abHoldoutCount,
        phase: deriveAbTestPhase({
          evaluationAt: row.abEvaluateAt,
          recipientsFailed: row.failed,
          recipientsSent: row.sent,
          status: row.status,
          testCount: row.abTestCount,
          winnerVariantId,
        }),
        testCount: row.abTestCount,
        winnerSelectedAt: optionalDate(row.abWinnerSelectedAt),
        winnerSelectedBy: row.abWinnerSelectedBy,
        winnerVariantId,
      }
    : null;

  return {
    abState,
    abTest,
    archiveSlug: row.archiveSlug,
    archivedAt: optionalDate(row.archivedAt),
    createdAt: DateTime.fromDateUnsafe(row.createdAt),
    defaultLocale: resolveRecipientLocale(row.defaultLocale),
    format: row.format,
    from:
      row.fromEmail === null
        ? null
        : { email: row.fromEmail, name: normalizeSenderName(row.fromName) },
    excludedListIds: row.excludedListIds,
    excludedSegmentIds: row.excludedSegmentIds,
    id: row.id,
    listIds: row.listIds,
    localeVariants,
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
    readonly abVariantContentJson: unknown;
    readonly document: unknown;
    readonly html: string;
    readonly localeVariantContentJson: unknown;
    readonly markdown: string | null;
  }
) => {
  const summary = toSummary(row);

  const variantContentList =
    row.abVariantContentJson === null || row.abVariantContentJson === undefined
      ? null
      : decodeStoredAbVariantContentSync(row.abVariantContentJson);

  const contentById = new Map<AbVariantId, CampaignAbVariantContent>();

  if (variantContentList !== null) {
    for (const item of variantContentList) {
      contentById.set(item.id, item);
    }
  }

  const abTest =
    summary.abTest === null
      ? null
      : {
          ...summary.abTest,
          variants: summary.abTest.variants.map((variant) => {
            if (summary.abTest?.axis !== "content") {
              return {
                document: null,
                format: null,
                html: null,
                id: variant.id,
                markdown: null,
                preheader: variant.preheader,
                subject: variant.subject,
              };
            }

            if (variant.id === "A") {
              return {
                document: row.document === null ? null : row.document,
                format: row.format,
                html: row.html,
                id: variant.id,
                markdown: row.markdown,
                preheader: variant.preheader,
                subject: variant.subject,
              };
            }

            const body = contentById.get(variant.id);

            return {
              document: body?.document ?? null,
              format: body?.format ?? "html",
              html: body?.html ?? row.html,
              id: variant.id,
              markdown: body?.markdown ?? null,
              preheader: variant.preheader,
              subject: variant.subject,
            };
          }),
        };

  const localeContentList =
    row.localeVariantContentJson === null ||
    row.localeVariantContentJson === undefined
      ? []
      : decodeStoredLocaleVariantContentSync(row.localeVariantContentJson);

  const localeContentByCode = new Map(
    localeContentList.map((item) => [item.locale, item])
  );

  const fullLocaleVariants = summary.localeVariants.map((variant) => {
    const body = localeContentByCode.get(variant.locale);

    return {
      html: body?.html ?? row.html,
      locale: variant.locale,
      markdown: body?.markdown ?? null,
      preheader: variant.preheader,
      subject: variant.subject,
    };
  });

  return {
    ...summary,
    abTest,
    document: row.document === null ? null : row.document,
    html: row.html,
    localeVariants: fullLocaleVariants,
    markdown: row.markdown,
  };
};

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
      excludedListIds,
      excludedSegments,
      fieldsByKey,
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

/** Rejects sending or scheduling a Campaign whose included or excluded Segments still have unresolved cloned references. */
export const requireResolvedCampaignSegments = (
  definitions: readonly SegmentDefinition[]
) =>
  Effect.gen(function* verifyResolvedCampaignSegments() {
    for (const definition of definitions) {
      const unresolved = findUnresolvedSegmentReference(definition);

      if (unresolved !== null) {
        return yield* new InvalidSegmentDefinition({ detail: unresolved });
      }
    }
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
    .for("key share", { of: listsTable })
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
    .for("key share", { of: segmentsTable })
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
          abEvaluateAt: null,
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
          abTestJson: campaigns.abTestJson,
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

      const [finished] = rows;

      if (finished !== undefined && finished.abTestJson !== null) {
        yield* snapshotAbSummaryForCampaign(db, organization, id, {
          overwrite: true,
        });
      }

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
