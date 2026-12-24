import type {
  AutoPausedCampaign,
  CheckedCampaignSend,
  RecipientClaim,
  RecipientOutcome,
} from "@repo/core";
import {
  CAMPAIGN_DISPATCH_WINDOW_SIZE,
  CAMPAIGN_RECIPIENT_PRUNE_BATCH_SIZE,
  CAMPAIGN_RECIPIENT_PRUNE_MAX_CHUNKS,
  CAMPAIGN_SNAPSHOT_CHUNK_SIZE,
  CampaignChanged,
  Campaigns,
  CampaignSnapshotConfig,
  currentOrganizationId,
} from "@repo/core";
import type {
  CampaignDeliveryIssueType,
  CampaignDraft,
  CampaignId,
  ContactId,
  ListId,
  OrganizationId,
  ProviderConnectionId,
  SegmentDefinition,
  SegmentId,
} from "@repo/domain";
import {
  Campaign,
  CampaignDeliveryIssuePage,
  CampaignIdSchema,
  CampaignNotDraft,
  CampaignNotFound,
  CampaignNotSending,
  CampaignOverview,
  CampaignPage,
  CampaignReport,
  ContactIdSchema,
  duplicateCampaignSubject,
  evaluateDeliveryHealth,
  evaluateSampleHealth,
  isFeedbackCapableConnection,
  ListIdSchema,
  newCampaignId,
  normalizeSenderName,
  NoSubscribedContacts,
  OrganizationSuspended,
  PostalAddressRequired,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
  SAMPLE_FIRST_MAX_SIZE,
  SAMPLE_FIRST_MIN_RECIPIENTS,
  SAMPLE_FIRST_MIN_SIZE,
  SAMPLE_FIRST_RATE,
  SegmentDefinitionSchema,
  SegmentNotFound,
} from "@repo/domain";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { groupContactFieldValuesByContact } from "../helpers/contact-field-values.ts";
import {
  newestFirstPage,
  withRepeatableReadReadOnly,
} from "../helpers/newest-first-page.ts";
import { requireLists } from "../helpers/require-lists.ts";
import {
  campaignRecipientsSql,
  loadFieldsForSegments,
} from "../helpers/segment-compiler.ts";
import { suppressAddressForFeedback } from "../helpers/suppression-rules.ts";
import {
  billingAccounts,
  campaignLinkClicks,
  campaignLists,
  campaignRecipients,
  campaignSegments,
  campaignTotals,
  campaigns,
  contactEngagement,
  contactFields,
  contactFieldValues,
  contacts,
  lists as listsTable,
  organizations,
  providerConnections,
  segments as segmentsTable,
  smtpBounceMailboxes,
  suppressions,
} from "../schema.ts";

const decodeCampaign = Schema.decodeUnknownEffect(Campaign);

const decodeCampaignStatus = Schema.decodeUnknownEffect(Campaign.fields.status);

const decodePage = Schema.decodeUnknownEffect(CampaignPage);

const decodeOverview = Schema.decodeUnknownEffect(CampaignOverview);

const decodeReport = Schema.decodeUnknownEffect(CampaignReport);

const decodeDeliveryIssuePage = Schema.decodeUnknownEffect(
  CampaignDeliveryIssuePage
);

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
  readonly id: string;
  readonly terminal_at: string;
}

interface PruneChunkRow {
  readonly deleted: number;
  readonly last_campaign_id: string | null;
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
        max(campaign_id) as last_campaign_id
      from removed
    `)
    .pipe(
      Effect.map((result) => result.rows),
      Effect.orDie
    );
};

const requirePositiveInteger = (value: number, label: string) => {
  if (!Number.isInteger(value) || value < 1) {
    return Effect.die(new Error(`${label} must be at least 1`));
  }

  return Effect.void;
};

const issuePredicateFor = (type: CampaignDeliveryIssueType) => {
  if (type === "hard-bounce") {
    return isNotNull(campaignRecipients.hardBouncedAt);
  }

  if (type === "soft-bounce") {
    return isNotNull(campaignRecipients.softBouncedAt);
  }

  if (type === "complaint") {
    return isNotNull(campaignRecipients.complainedAt);
  }

  return eq(campaignRecipients.status, "failed");
};

const issueRecordedAt = (
  type: CampaignDeliveryIssueType,
  row: {
    readonly complainedAt: Date | null;
    readonly hardBouncedAt: Date | null;
    readonly processedAt: Date | null;
    readonly softBouncedAt: Date | null;
  }
) => {
  if (type === "hard-bounce") {
    return optionalDate(row.hardBouncedAt);
  }

  if (type === "soft-bounce") {
    return optionalDate(row.softBouncedAt);
  }

  if (type === "complaint") {
    return optionalDate(row.complainedAt);
  }

  return optionalDate(row.processedAt);
};

const issueReason = (
  type: CampaignDeliveryIssueType,
  row: {
    readonly failureDetail: string | null;
    readonly failureReason: string | null;
  }
) => {
  if (type === "failed") {
    return row.failureDetail ?? row.failureReason;
  }

  return row.failureDetail;
};

const decodeSegmentDefinition = Schema.decodeUnknownEffect(
  SegmentDefinitionSchema
);

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

const parseBigIntCount = (value: bigint | number | string) => {
  const parsed = BigInt(value);

  return parsed >= 0n && parsed <= MAX_SAFE_BIGINT
    ? Number(parsed)
    : Number.NaN;
};

const toUtcDateTime = (value: Date | string) =>
  DateTime.fromDateUnsafe(value instanceof Date ? value : new Date(value));

const resumePlanFor = (
  locked: {
    readonly pauseReason: string | null;
    readonly sampleEvaluateAt: Date | null;
    readonly sampleEvaluatedAt: Date | null;
    readonly sampleSize: number | null;
  },
  now: DateTime.Utc
) => {
  const wasAutoPaused =
    locked.pauseReason === "complaint-rate" ||
    locked.pauseReason === "hard-bounce-rate" ||
    locked.pauseReason === "sample-failed";

  const nowMs = DateTime.toEpochMillis(now);

  const samplePending =
    locked.sampleSize !== null && locked.sampleEvaluatedAt === null;

  const stillWaitingOnSampleHold =
    !wasAutoPaused &&
    samplePending &&
    locked.sampleEvaluateAt !== null &&
    locked.sampleEvaluateAt.getTime() > nowMs;

  const stillSendingSample =
    !wasAutoPaused && samplePending && locked.sampleEvaluateAt === null;

  const shouldMarkSampleEvaluated =
    samplePending && !stillWaitingOnSampleHold && !stillSendingSample;

  return {
    shouldMarkSampleEvaluated,
    stillSendingSample,
    stillWaitingOnSampleHold,
    wasAutoPaused,
  };
};

const summaryColumns = {
  createdAt: campaigns.createdAt,
  failed: campaigns.recipientsFailed,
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
  providerConnectionId: campaigns.providerConnectionId,
  replyTo: campaigns.replyTo,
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
};

const campaignColumns = { ...summaryColumns, html: campaigns.html };

interface SummaryRow {
  readonly id: string;
  readonly subject: string;
  readonly fromName: string | null;
  readonly fromEmail: string;
  readonly replyTo: string | null;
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
}

const optionalDate = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

const toSummary = (row: SummaryRow) => ({
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  from: { email: row.fromEmail, name: normalizeSenderName(row.fromName) },
  excludedListIds: row.excludedListIds,
  excludedSegmentIds: row.excludedSegmentIds,
  id: row.id,
  listIds: row.listIds,
  pauseDetail: row.pauseDetail,
  pauseReason: row.pauseReason,
  providerConnectionId: row.providerConnectionId,
  recipients: { failed: row.failed, sent: row.sent, total: row.total },
  replyTo: row.replyTo,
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
});

const toCampaign = (row: SummaryRow & { readonly html: string }) => ({
  ...toSummary(row),
  html: row.html,
});

const inOrganization = (organization: OrganizationId, id: CampaignId) =>
  and(eq(campaigns.organizationId, organization), eq(campaigns.id, id));

const matchesCheckedSend = (checked: CheckedCampaignSend) =>
  and(
    eq(campaigns.fromEmail, checked.fromEmail),
    eq(campaigns.trackOpens, checked.trackOpens),
    eq(campaigns.trackClicks, checked.trackClicks)
  );

const sampleHealthOf = (
  totals:
    | {
        readonly complained: number;
        readonly hardBounced: number;
        readonly sent: number;
        readonly syncBounced: number;
      }
    | undefined
) => {
  const acceptedSent = totals?.sent ?? 0;
  const hardBounced = totals?.hardBounced ?? 0;
  const syncBounced = totals?.syncBounced ?? 0;

  return evaluateSampleHealth({
    complained: totals?.complained ?? 0,
    hardBounced,
    sent:
      acceptedSent === 0 && hardBounced === 0 ? 0 : acceptedSent + syncBounced,
  });
};

const connectionSupportsFeedback = (connection: {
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

  return false;
};

const draftColumns = (
  draft: typeof CampaignDraft.Type,
  feedbackCapable: boolean
) => ({
  fromEmail: draft.from.email,
  fromName: normalizeSenderName(draft.from.name),
  html: draft.html,
  providerConnectionId: draft.providerConnectionId,
  replyTo: draft.replyTo ?? null,
  sampleFirst: feedbackCapable ? (draft.sampleFirst ?? false) : false,
  subject: draft.subject,
  trackClicks: draft.trackClicks ?? false,
  trackOpens: draft.trackOpens ?? false,
});

const listRows = (
  organization: OrganizationId,
  id: CampaignId,
  draft: typeof CampaignDraft.Type
) =>
  [
    ...(draft.listIds ?? []).map((listId) => ({
      campaignId: id,
      excluded: false,
      listId,
      organizationId: organization,
    })),
    ...(draft.excludedListIds ?? []).map((listId) => ({
      campaignId: id,
      excluded: true,
      listId,
      organizationId: organization,
    })),
  ].toSorted((a, b) => {
    if (a.listId < b.listId) {
      return -1;
    }

    if (a.listId > b.listId) {
      return 1;
    }

    return 0;
  });

const segmentRows = (
  organization: OrganizationId,
  id: CampaignId,
  draft: typeof CampaignDraft.Type
) =>
  [
    ...(draft.segmentIds ?? []).map((segmentId) => ({
      campaignId: id,
      excluded: false,
      organizationId: organization,
      segmentId,
    })),
    ...(draft.excludedSegmentIds ?? []).map((segmentId) => ({
      campaignId: id,
      excluded: true,
      organizationId: organization,
      segmentId,
    })),
  ].toSorted((a, b) => {
    if (a.segmentId < b.segmentId) {
      return -1;
    }

    if (a.segmentId > b.segmentId) {
      return 1;
    }

    return 0;
  });

const requireSegments = (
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

const MAX_CONSENT_LIST_CACHE_SIZE = 256;

const SEGMENT_TARGET_CACHE_TTL_MS = 5000;

const loadCampaignRecipientsConfig = (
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

const loadCampaignRecipientsSql = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  campaignId: CampaignId,
  options: { readonly applyExclusions: boolean }
) =>
  loadCampaignRecipientsConfig(db, organization, campaignId, options).pipe(
    Effect.map((loaded) => loaded.query)
  );

const requireConnection = (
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

const requireNotSuspended = (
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

const lockCampaignListsForSend = (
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

const lockCampaignSegmentsForSend = (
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

const lockOrganizationForSend = (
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

const NO_SCHEDULE = {
  scheduledAt: null,
  scheduleMissed: null,
  scheduleTimeZone: null,
} as const;

const outcomeValues = (outcomes: readonly RecipientOutcome[]) =>
  sql.join(
    outcomes.map((outcome) => {
      if ("sent" in outcome) {
        return sql`(${outcome.contactId}::text, 'sent'::text, ${outcome.sent.messageId}::text, null::text, null::text, null::text)`;
      }

      return sql`(${outcome.contactId}::text, 'failed'::text, null::text, ${outcome.failed.reason}::text, ${outcome.failed.detail}::text, ${outcome.syncBounce ?? null}::text)`;
    }),
    sql`, `
  );

const sortOutcomesByContactId = (outcomes: readonly RecipientOutcome[]) =>
  outcomes.toSorted((a, b) => {
    if (a.contactId < b.contactId) {
      return -1;
    }

    if (a.contactId > b.contactId) {
      return 1;
    }

    return 0;
  });

const sortContactIds = (contactIds: readonly ContactId[]) =>
  [...new Set(contactIds)].toSorted((a, b) => {
    if (a < b) {
      return -1;
    }

    if (a > b) {
      return 1;
    }

    return 0;
  });

interface RecordedSyncBounceRow {
  readonly email: string;
  readonly syncBounce: "hard-bounce" | "soft-bounce";
}

interface CachedTargetQuery {
  readonly cachedAtMs: number;
  readonly expiresAtMs: number | null;
  readonly query: SQL;
}

const toTotalsRow = (
  row:
    | {
        readonly complained: number | null;
        readonly hard_bounced: number | null;
        readonly sent: number | null;
        readonly sync_bounced: number | null;
      }
    | undefined
) => {
  if (
    row === undefined ||
    row.sent === null ||
    row.sync_bounced === null ||
    row.hard_bounced === null ||
    row.complained === null
  ) {
    return;
  }

  return {
    complained: row.complained,
    hard_bounced: row.hard_bounced,
    sent: row.sent,
    sync_bounced: row.sync_bounced,
  };
};

const toCompletedSummary = (
  finished:
    | {
        readonly provider: string | null;
        readonly recipientsFailed: number;
        readonly recipientsSent: number;
        readonly sendingStartedAt: Date | null;
        readonly sentAt: Date | null;
      }
    | undefined
) => {
  if (finished === undefined) {
    return;
  }

  let provider: "smtp" | "ses" | "mailgun" | "postmark" | "sendgrid" | null =
    null;

  if (
    finished.provider === "smtp" ||
    finished.provider === "ses" ||
    finished.provider === "mailgun" ||
    finished.provider === "postmark" ||
    finished.provider === "sendgrid"
  ) {
    ({ provider } = finished);
  }

  return {
    durationMs:
      finished.sendingStartedAt !== null && finished.sentAt !== null
        ? Math.max(
            0,
            finished.sentAt.getTime() - finished.sendingStartedAt.getTime()
          )
        : 0,
    failed: finished.recipientsFailed,
    provider,
    sent: finished.recipientsSent,
  };
};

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

const makeCampaignsLive = (config?: { readonly snapshotChunkSize?: number }) =>
  Layer.effect(
    Campaigns,
    Effect.gen(function* campaignsRepository() {
      const db = yield* Database;
      const random = yield* SecureRandom.SecureRandom;

      const resolveSnapshotChunkSize = Effect.gen(function* resolveChunkSize() {
        const fromService = yield* Effect.serviceOption(CampaignSnapshotConfig);

        const resolved =
          config?.snapshotChunkSize ??
          (Option.isSome(fromService)
            ? fromService.value.chunkSize
            : CAMPAIGN_SNAPSHOT_CHUNK_SIZE);

        yield* requirePositiveInteger(resolved, "campaign snapshot chunkSize");

        return resolved;
      });

      // WARNING: once a Campaign is `sending`, its `campaign_lists` and `campaign_segments` rows can never be modified (`update` requires `draft`); list-only Campaigns cache indefinitely while Segment Campaigns cache for 5s so live Segment edits still propagate while eliminating 3 metadata SELECTs + AST recompile per micro-batch.
      const sendingTargetCache = new Map<string, CachedTargetQuery>();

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

      const notDraftOrMissing = (
        organization: OrganizationId,
        id: CampaignId
      ) => refusedOrMissing(organization, id, new CampaignNotDraft());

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

      // WARNING: run after the outcomes it counts commit, never in their transaction, or it would miss another batch's outcomes committing at the same time, and the Campaign would stay sending.
      const finishIfDone = (organization: OrganizationId, id: CampaignId) =>
        Effect.gen(function* finishCampaign() {
          const rows = yield* db
            .update(campaigns)
            .set({
              pauseDetail: null,
              pauseReason: null,
              sentAt: sql`now()`,
              status: "sent",
              updatedAt: sql`now()`,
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

          if (rows.length > 0) {
            yield* db.execute(sql`
            update ${listsTable}
            set last_sent_at = greatest(coalesce(last_sent_at, now()), now()),
              updated_at = now()
            where organization_id = ${organization}
              and id in (
                select list_id from ${campaignLists}
                where organization_id = ${organization}
                  and campaign_id = ${id}
                  and not excluded
              )
          `);
          }

          return rows;
        });

      // WARNING: moving to the status it's already in answers with the Campaign, so a second click, or two members at once, aren't refused. One whose every email was recorded is done though not yet marked sent, so it's marked sent and refused rather than paused or cancelled.
      const moveSending = (
        organization: OrganizationId,
        id: CampaignId,
        from: readonly string[],
        to: "paused" | "cancelled"
      ) =>
        Effect.gen(function* moveSendingCampaign() {
          const moved = yield* db
            .transaction(() =>
              Effect.gen(function* moveInsideTransaction() {
                const setValues =
                  to === "paused"
                    ? {
                        pauseDetail: sql`case when ${campaigns.status} = 'paused' then ${campaigns.pauseDetail} else null end`,
                        pauseReason: sql`case when ${campaigns.status} = 'paused' then ${campaigns.pauseReason} else 'manual' end`,
                        status: to,
                        updatedAt: sql`now()`,
                      }
                    : {
                        snapshotCursorContactId: null,
                        status: to,
                        updatedAt: sql`now()`,
                      };

                const [updated] = yield* db
                  .update(campaigns)
                  .set(setValues)
                  .where(
                    and(
                      inOrganization(organization, id),
                      or(
                        to === "cancelled"
                          ? inArray(campaigns.status, [
                              "cancelled",
                              "preparing",
                            ])
                          : sql`false`,
                        and(
                          inArray(campaigns.status, from),
                          sql`${campaigns.recipientsSent} + ${campaigns.recipientsFailed} < ${campaigns.recipientsTotal}`
                        )
                      )
                    )
                  )
                  .returning({ id: campaigns.id })
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return Option.none();
                }

                return Option.some(
                  yield* one(organization, id).pipe(Effect.orDie)
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          if (Option.isNone(moved)) {
            yield* finishIfDone(organization, id).pipe(Effect.orDie);

            return yield* refusedOrMissing(
              organization,
              id,
              new CampaignNotSending()
            );
          }

          return moved.value;
        });

      const tryAutoPauseCampaign = (
        organization: OrganizationId,
        id: CampaignId,
        totals:
          | {
              readonly complained: number;
              readonly hard_bounced: number;
              readonly sent: number;
              readonly sync_bounced: number;
            }
          | undefined
      ) =>
        Effect.gen(function* evaluateAndPause() {
          if (totals === undefined) {
            return Option.none<AutoPausedCampaign>();
          }

          const breach = evaluateDeliveryHealth({
            complained: totals.complained,
            enforceMinSent: true,
            hardBounced: totals.hard_bounced,
            sent: totals.sent + totals.sync_bounced,
          });

          if (breach === null) {
            return Option.none<AutoPausedCampaign>();
          }

          // WARNING: the conditional update locks the Campaign row so concurrent feedback events can transition `sending` -> `paused` at most once and never send duplicate owner alerts. Campaigns currently in a 30-minute sample hold (`sample_evaluate_at is not null and sample_evaluated_at is null`) have no in-flight sends and are evaluated with `sample-failed` by `EvaluateCampaignSample`.
          const { rows: pausedRows } = yield* db.execute<{
            readonly id: string;
            readonly recipients_failed: number;
            readonly recipients_sent: number;
            readonly recipients_total: number;
            readonly subject: string;
          }>(sql`
          update campaigns
          set status = 'paused',
            pause_reason = ${breach.reason},
            pause_detail = ${breach.detail},
            updated_at = now()
          where organization_id = ${organization}
            and id = ${id}
            and status = 'sending'
            and auto_pause_overridden_at is null
            and (sample_evaluate_at is null or sample_evaluated_at is not null)
            and recipients_sent + recipients_failed < recipients_total
          returning id, subject, recipients_total, recipients_sent, recipients_failed
        `);

          const [paused] = pausedRows;

          if (paused === undefined) {
            return Option.none<AutoPausedCampaign>();
          }

          return Option.some<AutoPausedCampaign>({
            campaignId: CampaignIdSchema.make(paused.id),
            campaignSubject: paused.subject,
            detail: breach.detail,
            reason: breach.reason,
            remaining: Math.max(
              0,
              paused.recipients_total -
                paused.recipients_sent -
                paused.recipients_failed
            ),
          });
        });

      const claimBatchInOrg = (
        organization: OrganizationId,
        id: CampaignId,
        contactIds: readonly ContactId[],
        at: DateTime.Utc
      ) =>
        Effect.gen(function* claimBatchInternal() {
          const sortedIds = sortContactIds(contactIds);

          if (sortedIds.length === 0) {
            return new Map<ContactId, RecipientClaim>();
          }

          const cacheKey = `${organization}:${id}`;
          const atMs = DateTime.toEpochMillis(at);
          const cached = sendingTargetCache.get(cacheKey);

          const cacheHit =
            cached !== undefined &&
            (cached.expiresAtMs === null ||
              (atMs >= cached.cachedAtMs && atMs < cached.expiresAtMs));

          let consentQuery: SQL;
          let cacheEntryToStore: CachedTargetQuery | null = null;

          // WARNING: the check before each micro-batch is about consent, and its failure says so; who a Campaign leaves out is fixed when it starts sending, so a Contact added to an excluded List or matching an excluded Segment partway through still gets it.
          if (cacheHit) {
            consentQuery = cached.query;
          } else {
            const loaded = yield* loadCampaignRecipientsConfig(
              db,
              organization,
              id,
              { applyExclusions: false }
            );

            consentQuery = loaded.query;
            cacheEntryToStore = {
              cachedAtMs: atMs,
              expiresAtMs:
                loaded.targetSegments.length === 0
                  ? null
                  : atMs + SEGMENT_TARGET_CACHE_TTL_MS,
              query: loaded.query,
            };
          }

          const requestedValues = sql.join(
            sortedIds.map((contactId) => sql`(${contactId}::text)`),
            sql`, `
          );

          // WARNING: locking `campaign_recipients` rows in deterministic `contact_id` order prevents deadlocks across concurrent deliveries of the same batch; the `update` waits for any in-flight claim to commit and finds it no longer queued, guaranteeing at-most-once delivery (ADR 0014).
          const { rows } = yield* db.execute<{
            readonly claimed: boolean;
            readonly consents: boolean;
            readonly contactId: string;
            readonly sending: boolean;
          }>(sql`
          with campaign as (
            select exists (
              select 1 from ${campaigns} c
              join ${organizations} o on o.id = c.organization_id
              where c.organization_id = ${organization}
                and c.id = ${id}
                and c.status = 'sending'
                and o.suspended_at is null
            ) as sending
          ),
          requested (contact_id) as (
            values ${requestedValues}
          ),
          lock_order as (
            select cr.contact_id
            from ${campaignRecipients} cr
            join requested req on req.contact_id = cr.contact_id
            where cr.organization_id = ${organization}
              and cr.campaign_id = ${id}
              and cr.status = 'queued'
              and (select sending from campaign)
            order by cr.contact_id asc
            for update of cr
          ),
          claimed as (
            update ${campaignRecipients} as cr
            set status = 'sending',
              claimed_at = ${DateTime.formatIso(at)}::timestamptz
            from lock_order lo
            where cr.organization_id = ${organization}
              and cr.campaign_id = ${id}
              and cr.contact_id = lo.contact_id
              and cr.status = 'queued'
            returning cr.contact_id
          ),
          consenting as (
            select r.id as contact_id
            from (${consentQuery}) as r
            where r.id in (select contact_id from claimed)
          )
          select
            req.contact_id as "contactId",
            (select sending from campaign) as sending,
            exists (select 1 from claimed c where c.contact_id = req.contact_id) as claimed,
            exists (select 1 from consenting cn where cn.contact_id = req.contact_id) as consents
          from requested req
        `);

          const isSending = rows[0]?.sending === true;

          if (isSending && cacheEntryToStore !== null) {
            if (sendingTargetCache.size >= MAX_CONSENT_LIST_CACHE_SIZE) {
              sendingTargetCache.clear();
            }

            sendingTargetCache.set(cacheKey, cacheEntryToStore);
          }

          const results = new Map<ContactId, RecipientClaim>();

          for (const row of rows) {
            const cid = ContactIdSchema.make(row.contactId);

            if (!row.sending) {
              results.set(cid, "stopped");
            } else if (row.claimed) {
              results.set(cid, row.consents ? "consents" : "left");
            } else {
              results.set(cid, "taken");
            }
          }

          return results;
        });

      const recordOutcomesBatchInOrg = (
        organization: OrganizationId,
        id: CampaignId,
        outcomes: readonly RecipientOutcome[]
      ) => {
        if (outcomes.length === 0) {
          return Effect.succeed(Option.none<AutoPausedCampaign>());
        }

        const sortedOutcomes = sortOutcomesByContactId(outcomes);

        const hasSyncBounce = sortedOutcomes.some(
          (outcome) => "failed" in outcome && outcome.syncBounce !== undefined
        );

        // WARNING: lock order matches `DeliveryFeedbackLive.recordFor` (`campaign_recipients` -> `campaign_totals` -> `campaigns`) via CTE data dependencies (`updated_campaign` reads `totals`, which reads `recorded`), preventing AB-BA 40P01 deadlocks across concurrent batches.
        const executeBulkWrite = db.execute<{
          readonly complained: number | null;
          readonly hard_bounced: number | null;
          readonly sent: number | null;
          readonly sync_bounced: number | null;
          readonly sync_bounces: readonly RecordedSyncBounceRow[];
        }>(sql`
        with outcome (contact_id, status, provider_message_id, failure_reason, failure_detail, sync_bounce) as (
          values ${outcomeValues(sortedOutcomes)}
        ),
        recorded as (
          update ${campaignRecipients} as r
          set status = outcome.status,
            provider_message_id = outcome.provider_message_id,
            failure_reason = outcome.failure_reason,
            failure_detail = outcome.failure_detail,
            processed_at = now(),
            hard_bounced_at = case
              when outcome.sync_bounce = 'hard-bounce' then now()
              else r.hard_bounced_at
            end,
            soft_bounced_at = case
              when outcome.sync_bounce = 'soft-bounce' then now()
              else r.soft_bounced_at
            end
          from outcome
          where r.organization_id = ${organization}
            and r.campaign_id = ${id}
            and r.contact_id = outcome.contact_id
            and r.status = 'sending'
          returning
            r.organization_id,
            r.campaign_id,
            r.contact_id,
            r.email,
            r.status,
            r.provider_message_id,
            r.processed_at,
            outcome.sync_bounce
        ),
        events as (
          insert into delivery_events (organization_id, campaign_id, contact_id, kind, provider_message_id)
          select
            organization_id,
            campaign_id,
            contact_id,
            case
              when status = 'sent' then 'sent'
              when sync_bounce = 'hard-bounce' then 'bounced'
              else 'soft-bounced'
            end,
            provider_message_id
          from recorded
          where status = 'sent' or sync_bounce is not null
        ),
        deltas as (
          select
            (count(*) filter (where status = 'sent'))::int as delta_sent,
            (count(*) filter (where status = 'failed'))::int as delta_failed,
            (count(*) filter (where sync_bounce is not null))::int as delta_sync_bounced,
            (count(*) filter (where sync_bounce = 'hard-bounce'))::int as delta_hard_bounced,
            (count(*) filter (where sync_bounce = 'soft-bounce'))::int as delta_soft_bounced,
            count(*)::int as total_recorded
          from recorded
        ),
        totals as (
          insert into ${campaignTotals} (
            organization_id,
            campaign_id,
            sent,
            bounced,
            sync_bounced,
            hard_bounced,
            soft_bounced
          )
          select
            ${organization},
            ${id},
            delta_sent,
            delta_sync_bounced,
            delta_sync_bounced,
            delta_hard_bounced,
            delta_soft_bounced
          from deltas
          where delta_sent > 0 or delta_sync_bounced > 0
          on conflict (campaign_id) do update
            set sent = ${campaignTotals}.sent + excluded.sent,
              bounced = ${campaignTotals}.bounced + excluded.bounced,
              sync_bounced = ${campaignTotals}.sync_bounced + excluded.sync_bounced,
              hard_bounced = ${campaignTotals}.hard_bounced + excluded.hard_bounced,
              soft_bounced = ${campaignTotals}.soft_bounced + excluded.soft_bounced,
              updated_at = now()
          returning sent, sync_bounced, hard_bounced, complained
        ),
        engagement as (
          insert into ${contactEngagement} (
            organization_id,
            contact_id,
            sent_count,
            bounced_count,
            last_sent_at
          )
          select
            r.organization_id,
            r.contact_id,
            case when r.status = 'sent' then 1 else 0 end,
            case when r.sync_bounce is not null then 1 else 0 end,
            case when r.status = 'sent' then r.processed_at else null end
          from recorded as r
          join ${contacts} as c
            on c.organization_id = r.organization_id
            and c.id = r.contact_id
          where r.status = 'sent' or r.sync_bounce is not null
          order by r.contact_id asc
          on conflict (contact_id) do update
            set sent_count = ${contactEngagement}.sent_count + excluded.sent_count,
              bounced_count = ${contactEngagement}.bounced_count + excluded.bounced_count,
              last_sent_at = case
                when excluded.last_sent_at is null then ${contactEngagement}.last_sent_at
                else greatest(
                  coalesce(${contactEngagement}.last_sent_at, excluded.last_sent_at),
                  excluded.last_sent_at
                )
              end,
              updated_at = now()
        ),
        updated_campaign as (
          update ${campaigns}
          set recipients_sent = recipients_sent + (select delta_sent from deltas),
            recipients_failed = recipients_failed + (select delta_failed from deltas),
            updated_at = now()
          where organization_id = ${organization}
            and id = ${id}
            and (select total_recorded from deltas) > 0
            and (select count(*) from totals) >= 0
        )
        select
          t.sent,
          t.sync_bounced,
          t.hard_bounced,
          t.complained,
          (
            select coalesce(
              jsonb_agg(
                jsonb_build_object('email', r.email, 'syncBounce', r.sync_bounce)
                order by r.contact_id asc
              ) filter (where r.sync_bounce is not null and r.email is not null),
              '[]'::jsonb
            )
            from recorded r
          ) as sync_bounces
        from (select 1) as anchor
        left join totals t on true
      `);

        if (!hasSyncBounce) {
          return Effect.gen(function* recordNonBounceBatch() {
            const { rows } = yield* executeBulkWrite;
            const totals = toTotalsRow(rows[0]);

            if (
              totals === undefined ||
              (totals.hard_bounced === 0 && totals.complained === 0)
            ) {
              return Option.none<AutoPausedCampaign>();
            }

            return yield* tryAutoPauseCampaign(organization, id, totals);
          });
        }

        return db.transaction(() =>
          Effect.gen(function* recordBatchWithSyncBounces() {
            const { rows } = yield* executeBulkWrite;
            const [row] = rows;
            const syncBounces = row?.sync_bounces ?? [];
            let hasHardBounce = false;

            for (const bounce of syncBounces) {
              if (bounce.syncBounce === "hard-bounce") {
                hasHardBounce = true;
              }

              yield* suppressAddressForFeedback(
                db,
                random,
                organization,
                bounce.email,
                bounce.syncBounce
              );
            }

            const totals = toTotalsRow(row);

            if (
              totals === undefined ||
              (!hasHardBounce &&
                totals.hard_bounced === 0 &&
                totals.complained === 0)
            ) {
              return Option.none<AutoPausedCampaign>();
            }

            return yield* tryAutoPauseCampaign(organization, id, totals);
          })
        );
      };

      const putBackBatchInOrg = (
        organization: OrganizationId,
        id: CampaignId,
        contactIds: readonly ContactId[]
      ) => {
        const sortedIds = sortContactIds(contactIds);

        if (sortedIds.length === 0) {
          return Effect.void;
        }

        return db
          .update(campaignRecipients)
          .set({
            claimedAt: null,
            status: "queued",
          })
          .where(
            and(
              eq(campaignRecipients.organizationId, organization),
              eq(campaignRecipients.campaignId, id),
              inArray(campaignRecipients.contactId, sortedIds),
              eq(campaignRecipients.status, "sending")
            )
          )
          .pipe(Effect.asVoid);
      };

      return {
        create: (draft) =>
          Effect.gen(function* createCampaign() {
            const organization = yield* currentOrganizationId;

            const id = yield* newCampaignId.pipe(
              Effect.provideService(SecureRandom.SecureRandom, random)
            );

            return yield* db
              .transaction(() =>
                Effect.gen(function* insertCampaign() {
                  yield* requireLists(
                    db,
                    organization,
                    [
                      ...(draft.listIds ?? []),
                      ...(draft.excludedListIds ?? []),
                    ],
                    { lock: true }
                  );
                  yield* requireSegments(
                    db,
                    organization,
                    [
                      ...(draft.segmentIds ?? []),
                      ...(draft.excludedSegmentIds ?? []),
                    ],
                    { lock: true }
                  );

                  const connection =
                    draft.providerConnectionId === null
                      ? null
                      : yield* requireConnection(
                          db,
                          organization,
                          draft.providerConnectionId
                        );

                  yield* db
                    .insert(campaigns)
                    .values({
                      ...draftColumns(
                        draft,
                        connection !== null &&
                          connectionSupportsFeedback(connection)
                      ),
                      id,
                      organizationId: organization,
                    })
                    .pipe(Effect.orDie);

                  const listsToInsert = listRows(organization, id, draft);

                  if (listsToInsert.length > 0) {
                    yield* db
                      .insert(campaignLists)
                      .values(listsToInsert)
                      .pipe(Effect.orDie);
                  }

                  const segmentsToInsert = segmentRows(organization, id, draft);

                  if (segmentsToInsert.length > 0) {
                    yield* db
                      .insert(campaignSegments)
                      .values(segmentsToInsert)
                      .pipe(Effect.orDie);
                  }

                  return yield* one(organization, id).pipe(Effect.orDie);
                })
              )
              .pipe(Effect.catchTag("SqlError", Effect.die));
          }),

        delete: (id) =>
          Effect.gen(function* deleteDraft() {
            const organization = yield* currentOrganizationId;

            const [deleted] = yield* db
              .delete(campaigns)
              .where(
                and(
                  inOrganization(organization, id),
                  eq(campaigns.status, "draft")
                )
              )
              .returning({ id: campaigns.id })
              .pipe(Effect.orDie);

            if (deleted === undefined) {
              return yield* notDraftOrMissing(organization, id);
            }
          }),

        duplicate: (id) =>
          Effect.gen(function* duplicateCampaign() {
            const organization = yield* currentOrganizationId;

            const copyId = yield* newCampaignId.pipe(
              Effect.provideService(SecureRandom.SecureRandom, random)
            );

            return yield* db
              .transaction(() =>
                Effect.gen(function* copyCampaign() {
                  // WARNING: lock `provider_connections` before `campaigns` to match `update` and `deleteProviderConnection` lock ordering and prevent deadlocks.
                  const [hint] = yield* db
                    .select({
                      providerConnectionId: campaigns.providerConnectionId,
                    })
                    .from(campaigns)
                    .where(inOrganization(organization, id))
                    .pipe(Effect.orDie);

                  if (hint === undefined) {
                    return yield* new CampaignNotFound();
                  }

                  let lockedConnectionId: string | null = null;

                  if (hint.providerConnectionId !== null) {
                    const [connection] = yield* db
                      .select({ id: providerConnections.id })
                      .from(providerConnections)
                      .where(
                        and(
                          eq(providerConnections.organizationId, organization),
                          eq(providerConnections.id, hint.providerConnectionId)
                        )
                      )
                      .for("key share")
                      .pipe(Effect.orDie);

                    lockedConnectionId = connection?.id ?? null;
                  }

                  const [source] = yield* db
                    .select({
                      fromEmail: campaigns.fromEmail,
                      fromName: campaigns.fromName,
                      html: campaigns.html,
                      providerConnectionId: campaigns.providerConnectionId,
                      replyTo: campaigns.replyTo,
                      sampleFirst: campaigns.sampleFirst,
                      subject: campaigns.subject,
                      trackClicks: campaigns.trackClicks,
                      trackOpens: campaigns.trackOpens,
                    })
                    .from(campaigns)
                    .where(inOrganization(organization, id))
                    .for("share")
                    .pipe(Effect.orDie);

                  if (source === undefined) {
                    return yield* new CampaignNotFound();
                  }

                  let providerConnectionId: string | null = null;

                  if (source.providerConnectionId === null) {
                    providerConnectionId = null;
                  } else if (
                    source.providerConnectionId === hint.providerConnectionId
                  ) {
                    providerConnectionId = lockedConnectionId;
                  } else {
                    const [connection] = yield* db
                      .select({ id: providerConnections.id })
                      .from(providerConnections)
                      .where(
                        and(
                          eq(providerConnections.organizationId, organization),
                          eq(
                            providerConnections.id,
                            source.providerConnectionId
                          )
                        )
                      )
                      .pipe(Effect.orDie);

                    providerConnectionId = connection?.id ?? null;
                  }

                  yield* db
                    .insert(campaigns)
                    .values({
                      ...NO_SCHEDULE,
                      autoPauseOverriddenAt: null,
                      fromEmail: source.fromEmail,
                      fromName: source.fromName,
                      html: source.html,
                      id: copyId,
                      organizationId: organization,
                      pauseDetail: null,
                      pauseReason: null,
                      providerConnectionId,
                      recipientsFailed: 0,
                      recipientsSent: 0,
                      recipientsTotal: 0,
                      replyTo: source.replyTo,
                      sampleEvaluateAt: null,
                      sampleEvaluatedAt: null,
                      sampleFirst: source.sampleFirst,
                      sampleSize: null,
                      sendingStartedAt: null,
                      sentAt: null,
                      snapshotCursorContactId: null,
                      snapshotNextBatch: 0,
                      status: "draft",
                      subject: duplicateCampaignSubject(source.subject),
                      trackClicks: source.trackClicks,
                      trackOpens: source.trackOpens,
                    })
                    .pipe(Effect.orDie);

                  yield* db
                    .execute(sql`
                    insert into ${campaignLists} (organization_id, campaign_id, list_id, excluded)
                    select ${organization}, ${copyId}, list_id, excluded
                    from ${campaignLists}
                    where organization_id = ${organization}
                      and campaign_id = ${id}
                    order by list_id
                  `)
                    .pipe(Effect.orDie);

                  yield* db
                    .execute(sql`
                    insert into ${campaignSegments} (organization_id, campaign_id, segment_id, excluded)
                    select ${organization}, ${copyId}, segment_id, excluded
                    from ${campaignSegments}
                    where organization_id = ${organization}
                      and campaign_id = ${id}
                    order by segment_id
                  `)
                    .pipe(Effect.orDie);

                  return yield* one(organization, copyId).pipe(Effect.orDie);
                })
              )
              .pipe(Effect.catchTag("SqlError", Effect.die));
          }),

        countRecipients: (audience) =>
          Effect.gen(function* countRecipients() {
            const organization = yield* currentOrganizationId;
            const listIds = audience.listIds ?? [];
            const excludedListIds = audience.excludedListIds ?? [];
            const segmentIds = audience.segmentIds ?? [];
            const excludedSegmentIds = audience.excludedSegmentIds ?? [];

            yield* requireLists(db, organization, [
              ...listIds,
              ...excludedListIds,
            ]);

            const segmentsById = yield* requireSegments(db, organization, [
              ...segmentIds,
              ...excludedSegmentIds,
            ]);

            const targetSegments = segmentIds.flatMap((id) => {
              const definition = segmentsById.get(id);

              return definition === undefined ? [] : [definition];
            });

            const excludedSegments = excludedSegmentIds.flatMap((id) => {
              const definition = segmentsById.get(id);

              return definition === undefined ? [] : [definition];
            });

            const fieldsByKey = yield* loadFieldsForSegments(db, organization, [
              ...targetSegments,
              ...excludedSegments,
            ]);

            const recipientsQuery = campaignRecipientsSql({
              applyExclusions: true,
              excludedListIds,
              excludedSegments,
              fieldsByKey,
              listIds,
              organizationId: organization,
              targetSegments,
            });

            const { rows } = yield* db
              .execute<{ readonly recipients: number }>(sql`
              select count(*)::int as recipients
              from (${recipientsQuery}) as r
            `)
              .pipe(Effect.orDie);

            return rows[0]?.recipients ?? 0;
          }),

        get: (id) =>
          Effect.gen(function* getCampaign() {
            const organization = yield* currentOrganizationId;

            return yield* one(organization, id);
          }),

        report: (id) =>
          Effect.gen(function* campaignReport() {
            const organization = yield* currentOrganizationId;

            const [row] = yield* db
              .select({
                bounced: campaignTotals.bounced,
                clicked: campaignTotals.clicked,
                complained: campaignTotals.complained,
                connectionProvider: providerConnections.provider,
                feedbackTracked: campaigns.feedbackTracked,
                hardBounced: campaignTotals.hardBounced,
                hasBounceMailbox: sql<boolean>`${smtpBounceMailboxes.providerConnectionId} is not null`,
                opened: campaignTotals.opened,
                providerWebhookConfigured: sql<boolean>`coalesce(${providerConnections.settings}->>'webhookConfigured' = 'true', false)`,
                recipientsFailed: campaigns.recipientsFailed,
                sent: campaignTotals.sent,
                smtpWebhookConfigured: sql<boolean>`coalesce(${providerConnections.smtpWebhookSecret} is not null, false)`,
                softBounced: campaignTotals.softBounced,
                syncBounced: campaignTotals.syncBounced,
                unsubscribed: campaignTotals.unsubscribed,
              })
              .from(campaigns)
              .leftJoin(
                campaignTotals,
                and(
                  eq(campaignTotals.organizationId, campaigns.organizationId),
                  eq(campaignTotals.campaignId, campaigns.id)
                )
              )
              .leftJoin(
                providerConnections,
                and(
                  eq(
                    providerConnections.organizationId,
                    campaigns.organizationId
                  ),
                  eq(providerConnections.id, campaigns.providerConnectionId)
                )
              )
              .leftJoin(
                smtpBounceMailboxes,
                and(
                  eq(
                    smtpBounceMailboxes.organizationId,
                    campaigns.organizationId
                  ),
                  eq(
                    smtpBounceMailboxes.providerConnectionId,
                    campaigns.providerConnectionId
                  )
                )
              )
              .where(inOrganization(organization, id))
              .pipe(Effect.orDie);

            if (row === undefined) {
              return yield* new CampaignNotFound();
            }

            const links = yield* db
              .select({
                totalClicks: campaignLinkClicks.totalClicks,
                uniqueClicks: campaignLinkClicks.uniqueClicks,
                url: campaignLinkClicks.url,
              })
              .from(campaignLinkClicks)
              .where(
                and(
                  eq(campaignLinkClicks.organizationId, organization),
                  eq(campaignLinkClicks.campaignId, id)
                )
              )
              .orderBy(
                desc(campaignLinkClicks.uniqueClicks),
                desc(campaignLinkClicks.totalClicks),
                asc(campaignLinkClicks.url)
              )
              .pipe(Effect.orDie);

            const sent = row.sent ?? 0;
            const bounced = row.bounced ?? 0;
            const syncBounced = row.syncBounced ?? 0;
            const complained = row.complained ?? 0;
            const asyncBounced = Math.max(0, bounced - syncBounced);

            const currentConnectionCapable =
              row.connectionProvider !== null &&
              connectionSupportsFeedback({
                hasBounceMailbox: row.hasBounceMailbox,
                provider: row.connectionProvider,
                providerWebhookConfigured: row.providerWebhookConfigured,
                smtpWebhookConfigured: row.smtpWebhookConfigured,
              });

            const feedbackTracked =
              (row.feedbackTracked ?? currentConnectionCapable) ||
              bounced > syncBounced ||
              complained > 0;

            return yield* decodeReport({
              bounced,
              clicked: row.clicked ?? 0,
              complained,
              delivered: Math.max(0, sent - asyncBounced),
              failed: row.recipientsFailed,
              feedbackTracked,
              hardBounced: row.hardBounced ?? 0,
              links,
              opened: row.opened ?? 0,
              opensInflatedByPrivacyProtection: true,
              sent,
              softBounced: row.softBounced ?? 0,
              unsubscribed: row.unsubscribed ?? 0,
            }).pipe(Effect.orDie);
          }),

        deliveryIssues: (id, filter) =>
          withRepeatableReadReadOnly(db, () =>
            Effect.gen(function* campaignDeliveryIssues() {
              const organization = yield* currentOrganizationId;

              const [found] = yield* db
                .select({ id: campaigns.id })
                .from(campaigns)
                .where(inOrganization(organization, id))
                .pipe(Effect.orDie);

              if (found === undefined) {
                return yield* new CampaignNotFound();
              }

              const { items, ...page } = yield* newestFirstPage(db, {
                cursor: filter,
                id: campaignRecipients.contactId,
                matching: and(
                  eq(campaignRecipients.campaignId, id),
                  issuePredicateFor(filter.type)
                ),
                rows: (where, order, limit) =>
                  db
                    .select({
                      complainedAt: campaignRecipients.complainedAt,
                      email: sql<
                        string | null
                      >`coalesce(${campaignRecipients.email}, ${contacts.email})`,
                      failureDetail: campaignRecipients.failureDetail,
                      failureReason: campaignRecipients.failureReason,
                      hardBouncedAt: campaignRecipients.hardBouncedAt,
                      id: campaignRecipients.contactId,
                      processedAt: campaignRecipients.processedAt,
                      softBouncedAt: campaignRecipients.softBouncedAt,
                      suppressed: sql<boolean>`exists (
                          select 1 from ${suppressions}
                          where ${suppressions.organizationId} = ${campaignRecipients.organizationId}
                            and lower(${suppressions.email}) = lower(coalesce(${campaignRecipients.email}, ${contacts.email}))
                        )`,
                    })
                    .from(campaignRecipients)
                    .leftJoin(
                      contacts,
                      and(
                        eq(
                          contacts.organizationId,
                          campaignRecipients.organizationId
                        ),
                        eq(contacts.id, campaignRecipients.contactId)
                      )
                    )
                    .where(where)
                    .orderBy(order)
                    .limit(limit),
                scope: eq(campaignRecipients.organizationId, organization),
                table: campaignRecipients,
              });

              return yield* decodeDeliveryIssuePage({
                ...page,
                issues: items.map((item) => ({
                  contactId: item.id,
                  email: item.email,
                  reason: issueReason(filter.type, item),
                  recordedAt: issueRecordedAt(filter.type, item),
                  suppressed: item.suppressed,
                  type: filter.type,
                })),
              }).pipe(Effect.orDie);
            })
          ).pipe(Effect.catchTag("SqlError", Effect.die)),

        overview: () =>
          Effect.gen(function* campaignOverview() {
            const organization = yield* currentOrganizationId;

            const { rows } = yield* db
              .execute<{
                readonly deliveredCampaigns: number | string;
                readonly deliveredSent: number | string;
                readonly deliveredTotal: number | string;
                readonly drafts: number | string;
                readonly hasActiveCampaign: boolean;
                readonly nextScheduledAt: Date | string | null;
                readonly nextScheduledId: string | null;
                readonly nextScheduledMissed: string | null;
                readonly nextScheduledSubject: string | null;
                readonly nextScheduledTimeZone: string | null;
                readonly total: number | string;
              }>(sql`
              with totals as (
                select
                  count(*) as total,
                  count(*) filter (where status = 'draft') as drafts,
                  coalesce(bool_or(status not in ('draft', 'cancelled')), false) as has_active_campaign,
                  count(*) filter (where status in ('sent', 'sending', 'paused', 'cancelled')) as delivered_campaigns,
                  coalesce(sum(recipients_sent) filter (where status in ('sent', 'sending', 'paused', 'cancelled')), 0) as delivered_sent,
                  coalesce(sum(recipients_total) filter (where status in ('sent', 'sending', 'paused', 'cancelled')), 0) as delivered_total
                from ${campaigns}
                where organization_id = ${organization}
              ),
              next_scheduled as (
                select
                  id,
                  subject,
                  scheduled_at,
                  schedule_time_zone,
                  schedule_missed
                from ${campaigns}
                where organization_id = ${organization}
                  and status = 'scheduled'
                  and scheduled_at is not null
                order by scheduled_at asc, id asc
                limit 1
              )
              select
                t.total as "total",
                t.drafts as "drafts",
                t.has_active_campaign as "hasActiveCampaign",
                t.delivered_campaigns as "deliveredCampaigns",
                t.delivered_sent as "deliveredSent",
                t.delivered_total as "deliveredTotal",
                n.id as "nextScheduledId",
                n.subject as "nextScheduledSubject",
                n.scheduled_at as "nextScheduledAt",
                n.schedule_time_zone as "nextScheduledTimeZone",
                n.schedule_missed as "nextScheduledMissed"
              from totals t
              left join next_scheduled n on true
            `)
              .pipe(Effect.orDie);

            const [row] = rows;

            const nextScheduled =
              row?.nextScheduledId !== null &&
              row?.nextScheduledId !== undefined &&
              row.nextScheduledAt !== null &&
              row.nextScheduledSubject !== null &&
              row.nextScheduledTimeZone !== null
                ? {
                    id: row.nextScheduledId,
                    schedule: {
                      at: toUtcDateTime(row.nextScheduledAt),
                      missed: row.nextScheduledMissed,
                      timeZone: row.nextScheduledTimeZone,
                    },
                    subject: row.nextScheduledSubject,
                  }
                : null;

            return yield* decodeOverview({
              delivered: {
                campaigns: parseBigIntCount(row?.deliveredCampaigns ?? 0),
                sent: parseBigIntCount(row?.deliveredSent ?? 0),
                total: parseBigIntCount(row?.deliveredTotal ?? 0),
              },
              drafts: parseBigIntCount(row?.drafts ?? 0),
              hasActiveCampaign: row?.hasActiveCampaign === true,
              nextScheduled,
              total: parseBigIntCount(row?.total ?? 0),
            }).pipe(Effect.orDie);
          }),

        page: (filter) =>
          withRepeatableReadReadOnly(db, () =>
            Effect.gen(function* campaignPage() {
              const organization = yield* currentOrganizationId;

              const { items, ...page } = yield* newestFirstPage(db, {
                cursor: filter,
                id: campaigns.id,
                scope: eq(campaigns.organizationId, organization),
                rows: (where, order, limit) =>
                  db
                    .select(summaryColumns)
                    .from(campaigns)
                    .where(where)
                    .orderBy(order)
                    .limit(limit),
                table: campaigns,
              });

              return yield* decodePage({
                ...page,
                campaigns: items.map(toSummary),
              }).pipe(Effect.orDie);
            })
          ).pipe(Effect.catchTag("SqlError", Effect.die)),

        pause: (id) =>
          Effect.gen(function* pause() {
            const organization = yield* currentOrganizationId;

            return yield* moveSending(
              organization,
              id,
              ["sending", "paused"],
              "paused"
            );
          }),

        cancel: (id) =>
          Effect.gen(function* cancel() {
            const organization = yield* currentOrganizationId;

            return yield* moveSending(
              organization,
              id,
              ["sending", "paused", "cancelled"],
              "cancelled"
            );
          }),

        resume: (id, now, enqueue, dispatchWindowSize) =>
          db
            .transaction(() =>
              Effect.gen(function* resume() {
                const organization = yield* currentOrganizationId;

                const windowSize =
                  dispatchWindowSize ?? CAMPAIGN_DISPATCH_WINDOW_SIZE;

                yield* requireNotSuspended(db, organization);

                const [locked] = yield* db
                  .select({
                    autoPauseOverriddenAt: campaigns.autoPauseOverriddenAt,
                    id: campaigns.id,
                    nextDispatchBatch: campaigns.nextDispatchBatch,
                    pauseReason: campaigns.pauseReason,
                    sampleEvaluateAt: campaigns.sampleEvaluateAt,
                    sampleEvaluatedAt: campaigns.sampleEvaluatedAt,
                    sampleSize: campaigns.sampleSize,
                    status: campaigns.status,
                  })
                  .from(campaigns)
                  .where(inOrganization(organization, id))
                  .for("update")
                  .pipe(Effect.orDie);

                if (locked === undefined) {
                  return yield* new CampaignNotFound();
                }

                if (locked.status === "sending") {
                  return yield* one(organization, id).pipe(Effect.orDie);
                }

                if (locked.status !== "paused") {
                  return yield* new CampaignNotSending();
                }

                const plan = resumePlanFor(locked, now);

                if (plan.stillWaitingOnSampleHold) {
                  yield* db
                    .update(campaigns)
                    .set({
                      autoPauseOverriddenAt: plan.wasAutoPaused
                        ? sql`now()`
                        : locked.autoPauseOverriddenAt,
                      pauseDetail: null,
                      pauseReason: null,
                      sampleEvaluatedAt: plan.shouldMarkSampleEvaluated
                        ? sql`now()`
                        : locked.sampleEvaluatedAt,
                      status: "sending",
                      updatedAt: sql`now()`,
                    })
                    .where(inOrganization(organization, id))
                    .pipe(Effect.orDie);

                  yield* enqueue([]);

                  return yield* one(organization, id).pipe(Effect.orDie);
                }

                const unfinished = yield* db
                  .selectDistinct({ batch: campaignRecipients.batch })
                  .from(campaignRecipients)
                  .where(
                    and(
                      eq(campaignRecipients.organizationId, organization),
                      eq(campaignRecipients.campaignId, id),
                      inArray(campaignRecipients.status, ["queued", "sending"]),
                      plan.stillSendingSample
                        ? eq(campaignRecipients.isSample, true)
                        : undefined
                    )
                  )
                  .orderBy(asc(campaignRecipients.batch))
                  .limit(windowSize)
                  .pipe(Effect.orDie);

                const batches = unfinished.map((row) => row.batch);
                const lastBatch = batches.at(-1);

                yield* db
                  .update(campaigns)
                  .set({
                    autoPauseOverriddenAt: plan.wasAutoPaused
                      ? sql`now()`
                      : locked.autoPauseOverriddenAt,
                    nextDispatchBatch:
                      lastBatch === undefined
                        ? locked.nextDispatchBatch
                        : lastBatch + 1,
                    pauseDetail: null,
                    pauseReason: null,
                    sampleEvaluatedAt: plan.shouldMarkSampleEvaluated
                      ? sql`now()`
                      : locked.sampleEvaluatedAt,
                    status: "sending",
                    updatedAt: sql`now()`,
                  })
                  .where(inOrganization(organization, id))
                  .pipe(Effect.orDie);

                if (batches.length === 0 && !plan.stillSendingSample) {
                  yield* finishIfDone(organization, id).pipe(Effect.orDie);
                }

                yield* enqueue(batches);

                return yield* one(organization, id).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die)),

        queuedBatch: (id, batch) =>
          Effect.gen(function* queuedBatch() {
            const organization = yield* currentOrganizationId;

            const [campaign] = yield* db
              .select({
                fromEmail: campaigns.fromEmail,
                fromName: campaigns.fromName,
                html: campaigns.html,
                organizationName: organizations.name,
                postalAddress: organizations.postalAddress,
                providerConnectionId: campaigns.providerConnectionId,
                replyTo: campaigns.replyTo,
                status: campaigns.status,
                subject: campaigns.subject,
                trackClicks: campaigns.trackClicks,
                trackingDomain: organizations.trackingDomain,
                trackingDomainVerifiedAt:
                  organizations.trackingDomainVerifiedAt,
                trackOpens: campaigns.trackOpens,
              })
              .from(campaigns)
              .innerJoin(
                organizations,
                eq(organizations.id, campaigns.organizationId)
              )
              .where(inOrganization(organization, id));

            if (campaign === undefined) {
              return Option.none();
            }

            const status = yield* decodeCampaignStatus(campaign.status);

            const baseBatch = {
              from: {
                email: campaign.fromEmail,
                name: normalizeSenderName(campaign.fromName),
              },
              html: campaign.html,
              organizationName: campaign.organizationName,
              postalAddress: campaign.postalAddress,
              providerConnectionId:
                campaign.providerConnectionId === null
                  ? null
                  : ProviderConnectionIdSchema.make(
                      campaign.providerConnectionId
                    ),
              replyTo: campaign.replyTo,
              status,
              subject: campaign.subject,
              trackClicks: campaign.trackClicks,
              trackingDomain: campaign.trackingDomain,
              trackingDomainVerifiedAt:
                campaign.trackingDomainVerifiedAt === null
                  ? null
                  : DateTime.fromDateUnsafe(campaign.trackingDomainVerifiedAt),
              trackOpens: campaign.trackOpens,
            };

            if (status !== "sending") {
              return Option.some({
                ...baseBatch,
                recipients: [],
              });
            }

            const recipients = yield* db
              .select({
                contactId: campaignRecipients.contactId,
                email: campaignRecipients.email,
              })
              .from(campaignRecipients)
              .where(
                and(
                  eq(campaignRecipients.organizationId, organization),
                  eq(campaignRecipients.campaignId, id),
                  eq(campaignRecipients.batch, batch),
                  eq(campaignRecipients.status, "queued")
                )
              )
              .orderBy(asc(campaignRecipients.contactId));

            const needsContactFields =
              recipients.length > 0 &&
              (campaign.html.includes("{{") || campaign.subject.includes("{{"));

            const fieldsByContact = needsContactFields
              ? groupContactFieldValuesByContact(
                  yield* db
                    .select({
                      contactId: contactFieldValues.contactId,
                      key: contactFields.key,
                      type: contactFields.type,
                      valueBoolean: contactFieldValues.valueBoolean,
                      valueDate: contactFieldValues.valueDate,
                      valueNumber: contactFieldValues.valueNumber,
                      valueText: contactFieldValues.valueText,
                    })
                    .from(contactFieldValues)
                    .innerJoin(
                      contactFields,
                      and(
                        eq(
                          contactFields.organizationId,
                          contactFieldValues.organizationId
                        ),
                        eq(contactFields.id, contactFieldValues.fieldId)
                      )
                    )
                    .where(
                      and(
                        eq(contactFieldValues.organizationId, organization),
                        inArray(
                          contactFieldValues.contactId,
                          recipients.map((recipient) => recipient.contactId)
                        )
                      )
                    )
                )
              : new Map<string, Record<string, never>>();

            return Option.some({
              ...baseBatch,
              recipients: recipients.map((recipient) => ({
                contactId: ContactIdSchema.make(recipient.contactId),
                email: recipient.email,
                fields: fieldsByContact.get(recipient.contactId) ?? {},
              })),
            });
          }).pipe(Effect.orDie),

        claim: (id, contactId, at) =>
          Effect.gen(function* claim() {
            const organization = yield* currentOrganizationId;

            const results = yield* claimBatchInOrg(
              organization,
              id,
              [contactId],
              at
            );

            return results.get(contactId) ?? ("stopped" as const);
          }).pipe(Effect.orDie),

        claimBatch: (id, contactIds, at) =>
          Effect.gen(function* claimBatch() {
            const organization = yield* currentOrganizationId;

            return yield* claimBatchInOrg(organization, id, contactIds, at);
          }).pipe(Effect.orDie),

        recordOutcome: (id, outcome) =>
          Effect.gen(function* recordSingleOutcome() {
            const organization = yield* currentOrganizationId;

            return yield* recordOutcomesBatchInOrg(organization, id, [outcome]);
          }).pipe(Effect.orDie),

        recordOutcomesBatch: (id, outcomes) =>
          Effect.gen(function* recordBatchOutcomes() {
            const organization = yield* currentOrganizationId;

            return yield* recordOutcomesBatchInOrg(organization, id, outcomes);
          }).pipe(Effect.orDie),

        putBack: (id, contactId) =>
          Effect.gen(function* putBack() {
            const organization = yield* currentOrganizationId;

            yield* putBackBatchInOrg(organization, id, [contactId]);
          }).pipe(Effect.orDie),

        putBackBatch: (id, contactIds) =>
          Effect.gen(function* putBackBatch() {
            const organization = yield* currentOrganizationId;

            yield* putBackBatchInOrg(organization, id, contactIds);
          }).pipe(Effect.orDie),

        settleBatch: (
          id,
          batch,
          claimedBefore,
          cutOff,
          sampleEvaluateAt,
          scheduleSampleEvaluation,
          enqueueNextBatch
        ) =>
          Effect.gen(function* settleBatch() {
            const organization = yield* currentOrganizationId;

            yield* db.execute(sql`
            with cut_off as (
              update ${campaignRecipients}
              set status = 'failed',
                failure_reason = ${cutOff.reason},
                failure_detail = ${cutOff.detail},
                processed_at = now()
              where organization_id = ${organization}
                and campaign_id = ${id}
                and batch = ${batch}
                and status = 'sending'
                and claimed_at < ${DateTime.formatIso(claimedBefore)}::timestamptz
              returning 1
            )
            update ${campaigns}
            set recipients_failed = recipients_failed + (select count(*) from cut_off),
              updated_at = now()
            where organization_id = ${organization} and id = ${id}
              and exists (select 1 from cut_off)
          `);

            const [finished] = yield* finishIfDone(organization, id);

            // WARNING: a recipient another delivery put back in the queue after this one read the batch is unfinished too; counting only claims would let this delivery succeed and leave them queued with no delivery left to send them. Checking `sample_size` here avoids opening a sample-evaluation transaction on non-sample Campaigns.
            const { rows } = yield* db.execute<{
              readonly pendingSampleEval: boolean;
              readonly unsettled: boolean;
            }>(sql`
            select
              exists (
                select 1 from ${campaignRecipients}
                where organization_id = ${organization}
                  and campaign_id = ${id}
                  and batch = ${batch}
                  and status in ('queued', 'sending')
              ) as "unsettled",
              exists (
                select 1 from ${campaigns}
                where organization_id = ${organization}
                  and id = ${id}
                  and status = 'sending'
                  and sample_size is not null
                  and sample_evaluate_at is null
                  and sample_evaluated_at is null
              ) as "pendingSampleEval"
          `);

            const unsettled = rows[0]?.unsettled === true;
            const pendingSampleEval = rows[0]?.pendingSampleEval === true;

            // WARNING: schedule the 30-minute sample health check atomically with setting `sample_evaluate_at` so concurrent sample batches schedule `EvaluateCampaignSample` at most once (ADR 0017).
            if (finished === undefined && pendingSampleEval) {
              yield* db.transaction(() =>
                Effect.gen(function* maybeScheduleSampleEval() {
                  const { rows: scheduledRows } = yield* db.execute<{
                    readonly id: string;
                  }>(sql`
                  update ${campaigns}
                  set sample_evaluate_at = ${DateTime.formatIso(sampleEvaluateAt)}::timestamptz,
                    updated_at = now()
                  where organization_id = ${organization}
                    and id = ${id}
                    and status = 'sending'
                    and sample_size is not null
                    and sample_evaluate_at is null
                    and sample_evaluated_at is null
                    and not exists (
                      select 1 from ${campaignRecipients}
                      where organization_id = ${organization}
                        and campaign_id = ${id}
                        and is_sample
                        and status in ('queued', 'sending')
                    )
                  returning id
                `);

                  if (scheduledRows.length > 0) {
                    yield* scheduleSampleEvaluation(sampleEvaluateAt);
                  }
                })
              );
            }

            // WARNING: refill the sliding dispatch window atomically under row lock only once this batch has settled and while the Campaign is still `sending` (ADR 0027).
            if (
              enqueueNextBatch !== undefined &&
              finished === undefined &&
              !unsettled
            ) {
              yield* db.transaction(() =>
                Effect.gen(function* refillDispatchWindow() {
                  const [org] = yield* db
                    .select({ suspendedAt: organizations.suspendedAt })
                    .from(organizations)
                    .where(eq(organizations.id, organization))
                    .for("share");

                  if (org !== undefined && org.suspendedAt !== null) {
                    return;
                  }

                  const [locked] = yield* db
                    .select({
                      nextDispatchBatch: campaigns.nextDispatchBatch,
                      sampleEvaluateAt: campaigns.sampleEvaluateAt,
                      sampleEvaluatedAt: campaigns.sampleEvaluatedAt,
                      sampleSize: campaigns.sampleSize,
                      status: campaigns.status,
                    })
                    .from(campaigns)
                    .where(inOrganization(organization, id))
                    .for("update");

                  if (locked === undefined || locked.status !== "sending") {
                    return;
                  }

                  const waitingOnSampleHold =
                    locked.sampleSize !== null &&
                    locked.sampleEvaluatedAt === null &&
                    locked.sampleEvaluateAt !== null;

                  if (waitingOnSampleHold) {
                    return;
                  }

                  const sampleOnly =
                    locked.sampleSize !== null &&
                    locked.sampleEvaluatedAt === null;

                  const [next] = yield* db
                    .select({ batch: campaignRecipients.batch })
                    .from(campaignRecipients)
                    .where(
                      and(
                        eq(campaignRecipients.organizationId, organization),
                        eq(campaignRecipients.campaignId, id),
                        gte(campaignRecipients.batch, locked.nextDispatchBatch),
                        inArray(campaignRecipients.status, [
                          "queued",
                          "sending",
                        ]),
                        sampleOnly
                          ? eq(campaignRecipients.isSample, true)
                          : undefined
                      )
                    )
                    .orderBy(asc(campaignRecipients.batch))
                    .limit(1);

                  if (next === undefined) {
                    return;
                  }

                  yield* db
                    .update(campaigns)
                    .set({
                      nextDispatchBatch: next.batch + 1,
                      updatedAt: sql`now()`,
                    })
                    .where(inOrganization(organization, id));

                  yield* enqueueNextBatch(next.batch);
                })
              );
            }

            return {
              completed: toCompletedSummary(finished),
              unsettled,
            };
          }).pipe(Effect.orDie),

        evaluateSample: (
          id,
          evaluateAt,
          enqueueRemainder,
          dispatchWindowSize
        ) =>
          db
            .transaction(() =>
              Effect.gen(function* evaluateCampaignSampleTx() {
                const organization = yield* currentOrganizationId;

                const windowSize =
                  dispatchWindowSize ?? CAMPAIGN_DISPATCH_WINDOW_SIZE;

                const [org] = yield* db
                  .select({ suspendedAt: organizations.suspendedAt })
                  .from(organizations)
                  .where(eq(organizations.id, organization))
                  .for("share")
                  .pipe(Effect.orDie);

                if (org !== undefined && org.suspendedAt !== null) {
                  return Option.none<AutoPausedCampaign>();
                }

                const [campaign] = yield* db
                  .select({
                    id: campaigns.id,
                    recipientsFailed: campaigns.recipientsFailed,
                    recipientsSent: campaigns.recipientsSent,
                    recipientsTotal: campaigns.recipientsTotal,
                    sampleEvaluateAt: campaigns.sampleEvaluateAt,
                    sampleEvaluatedAt: campaigns.sampleEvaluatedAt,
                    sampleSize: campaigns.sampleSize,
                    status: campaigns.status,
                    subject: campaigns.subject,
                  })
                  .from(campaigns)
                  .where(inOrganization(organization, id))
                  .for("update")
                  .pipe(Effect.orDie);

                if (
                  campaign === undefined ||
                  campaign.status !== "sending" ||
                  campaign.sampleSize === null ||
                  campaign.sampleEvaluateAt === null ||
                  campaign.sampleEvaluatedAt !== null ||
                  campaign.sampleEvaluateAt.getTime() !==
                    DateTime.toEpochMillis(evaluateAt)
                ) {
                  return Option.none<AutoPausedCampaign>();
                }

                const [totals] = yield* db
                  .select({
                    complained: campaignTotals.complained,
                    hardBounced: campaignTotals.hardBounced,
                    sent: campaignTotals.sent,
                    syncBounced: campaignTotals.syncBounced,
                  })
                  .from(campaignTotals)
                  .where(
                    and(
                      eq(campaignTotals.organizationId, organization),
                      eq(campaignTotals.campaignId, id)
                    )
                  )
                  .pipe(Effect.orDie);

                const breach = sampleHealthOf(totals);

                if (breach !== null) {
                  yield* db
                    .update(campaigns)
                    .set({
                      pauseDetail: breach.detail,
                      pauseReason: breach.reason,
                      sampleEvaluatedAt: sql`now()`,
                      status: "paused",
                      updatedAt: sql`now()`,
                    })
                    .where(inOrganization(organization, id))
                    .pipe(Effect.orDie);

                  return Option.some<AutoPausedCampaign>({
                    campaignId: CampaignIdSchema.make(campaign.id),
                    campaignSubject: campaign.subject,
                    detail: breach.detail,
                    reason: breach.reason,
                    remaining: Math.max(
                      0,
                      campaign.recipientsTotal -
                        campaign.recipientsSent -
                        campaign.recipientsFailed
                    ),
                  });
                }

                const remaining = yield* db
                  .selectDistinct({ batch: campaignRecipients.batch })
                  .from(campaignRecipients)
                  .where(
                    and(
                      eq(campaignRecipients.organizationId, organization),
                      eq(campaignRecipients.campaignId, id),
                      inArray(campaignRecipients.status, ["queued", "sending"])
                    )
                  )
                  .orderBy(asc(campaignRecipients.batch))
                  .limit(windowSize)
                  .pipe(Effect.orDie);

                const batches = remaining.map((row) => row.batch);
                const lastBatch = batches.at(-1);

                const evaluatedUpdate =
                  lastBatch === undefined
                    ? {
                        sampleEvaluatedAt: sql`now()`,
                        updatedAt: sql`now()`,
                      }
                    : {
                        nextDispatchBatch: lastBatch + 1,
                        sampleEvaluatedAt: sql`now()`,
                        updatedAt: sql`now()`,
                      };

                yield* db
                  .update(campaigns)
                  .set(evaluatedUpdate)
                  .where(inOrganization(organization, id))
                  .pipe(Effect.orDie);

                yield* batches.length === 0
                  ? finishIfDone(organization, id).pipe(Effect.orDie)
                  : enqueueRemainder(batches);

                return Option.none<AutoPausedCampaign>();
              })
            )
            .pipe(Effect.orDie),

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
                      providerConnectionId: campaigns.providerConnectionId,
                      sampleFirst: campaigns.sampleFirst,
                    })
                    .pipe(Effect.orDie);

                  if (started === undefined) {
                    return yield* changedNotDraftOrMissing(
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

                    return yield* one(organization, id).pipe(Effect.orDie);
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

                  const initialWindowCount = Math.min(
                    windowSize,
                    batchesToEnqueue
                  );

                  const initialBatches = Array.from(
                    { length: initialWindowCount },
                    (_, batch) => batch
                  );

                  yield* db
                    .update(campaigns)
                    .set({
                      feedbackTracked: connectionFeedbackCapable,
                      nextDispatchBatch: initialWindowCount,
                      recipientsTotal: recipients,
                      sampleFirst: useSampleFirst,
                      sampleSize,
                      snapshotCursorContactId: null,
                      snapshotNextBatch: 0,
                    })
                    .where(inOrganization(organization, id))
                    .pipe(Effect.orDie);

                  yield* enqueue(initialBatches);

                  return yield* one(organization, id).pipe(Effect.orDie);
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
                      snapshotCursorContactId:
                        campaigns.snapshotCursorContactId,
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
                    chunk.fetchedCount > chunkSize &&
                    chunk.lastContactId !== null;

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
                    yield* one(organization, id).pipe(Effect.orDie)
                  );
                })
              )
              .pipe(Effect.catchTag("SqlError", Effect.die));
          }),

        schedule: (id, at, timeZone, checked, schedule) =>
          db
            .transaction(() =>
              Effect.gen(function* scheduleCampaign() {
                const organization = yield* currentOrganizationId;
                const org = yield* lockOrganizationForSend(db, organization);

                yield* lockCampaignListsForSend(db, organization, id);
                yield* lockCampaignSegmentsForSend(db, organization, id);

                const [scheduled] = yield* db
                  .update(campaigns)
                  .set({
                    scheduledAt: DateTime.toDateUtc(at),
                    scheduleMissed: null,
                    scheduleTimeZone: timeZone,
                    status: "scheduled",
                    updatedAt: sql`now()`,
                  })
                  .where(
                    and(
                      inOrganization(organization, id),
                      inArray(campaigns.status, ["draft", "scheduled"]),
                      matchesCheckedSend(checked)
                    )
                  )
                  .returning({
                    providerConnectionId: campaigns.providerConnectionId,
                  })
                  .pipe(Effect.orDie);

                if (scheduled === undefined) {
                  return yield* changedNotDraftOrMissing(
                    organization,
                    id,
                    (row) =>
                      row.status === "draft" || row.status === "scheduled"
                  );
                }

                if (scheduled.providerConnectionId === null) {
                  return yield* new ProviderConnectionNotFound();
                }

                if (org !== undefined && org.suspendedAt !== null) {
                  return yield* new OrganizationSuspended();
                }

                if (org === undefined || org.postalAddress === null) {
                  return yield* new PostalAddressRequired();
                }

                const recipientsQuery = yield* loadCampaignRecipientsSql(
                  db,
                  organization,
                  id,
                  { applyExclusions: true }
                );

                const { rows } = yield* db
                  .execute<{ readonly anyone: boolean }>(sql`
                  select exists (${recipientsQuery}) as anyone
                `)
                  .pipe(Effect.orDie);

                if (rows[0]?.anyone !== true) {
                  return yield* new NoSubscribedContacts();
                }

                yield* schedule;

                return yield* one(organization, id).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die)),

        cancelSchedule: (id) =>
          db
            .transaction(() =>
              Effect.gen(function* cancelSchedule() {
                const organization = yield* currentOrganizationId;

                const [cancelled] = yield* db
                  .update(campaigns)
                  .set({
                    ...NO_SCHEDULE,
                    status: "draft",
                    updatedAt: sql`now()`,
                  })
                  .where(
                    and(
                      inOrganization(organization, id),
                      inArray(campaigns.status, ["draft", "scheduled"])
                    )
                  )
                  .returning({ id: campaigns.id })
                  .pipe(Effect.orDie);

                if (cancelled === undefined) {
                  return yield* notDraftOrMissing(organization, id);
                }

                return yield* one(organization, id).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die)),

        missSchedule: (id, at, reason) =>
          Effect.gen(function* missSchedule() {
            const organization = yield* currentOrganizationId;

            yield* db
              .update(campaigns)
              .set({
                scheduleMissed: reason,
                status: "draft",
                updatedAt: sql`now()`,
              })
              .where(
                and(
                  inOrganization(organization, id),
                  eq(campaigns.status, "scheduled"),
                  eq(campaigns.scheduledAt, DateTime.toDateUtc(at))
                )
              );
          }).pipe(Effect.orDie),

        update: (id, draft) =>
          db
            .transaction(() =>
              Effect.gen(function* replaceDraft() {
                const organization = yield* currentOrganizationId;

                yield* requireLists(
                  db,
                  organization,
                  [...(draft.listIds ?? []), ...(draft.excludedListIds ?? [])],
                  { lock: true }
                );
                yield* requireSegments(
                  db,
                  organization,
                  [
                    ...(draft.segmentIds ?? []),
                    ...(draft.excludedSegmentIds ?? []),
                  ],
                  { lock: true }
                );

                const connection =
                  draft.providerConnectionId === null
                    ? null
                    : yield* requireConnection(
                        db,
                        organization,
                        draft.providerConnectionId
                      );

                const [row] = yield* db
                  .update(campaigns)
                  .set({
                    ...draftColumns(
                      draft,
                      connection !== null &&
                        connectionSupportsFeedback(connection)
                    ),
                    updatedAt: sql`now()`,
                  })
                  .where(
                    and(
                      inOrganization(organization, id),
                      eq(campaigns.status, "draft")
                    )
                  )
                  .returning({ id: campaigns.id })
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* notDraftOrMissing(organization, id);
                }

                yield* db
                  .delete(campaignLists)
                  .where(
                    and(
                      eq(campaignLists.organizationId, organization),
                      eq(campaignLists.campaignId, id)
                    )
                  )
                  .pipe(Effect.orDie);

                const listsToInsert = listRows(organization, id, draft);

                if (listsToInsert.length > 0) {
                  yield* db
                    .insert(campaignLists)
                    .values(listsToInsert)
                    .pipe(Effect.orDie);
                }

                yield* db
                  .delete(campaignSegments)
                  .where(
                    and(
                      eq(campaignSegments.organizationId, organization),
                      eq(campaignSegments.campaignId, id)
                    )
                  )
                  .pipe(Effect.orDie);

                const segmentsToInsert = segmentRows(organization, id, draft);

                if (segmentsToInsert.length > 0) {
                  yield* db
                    .insert(campaignSegments)
                    .values(segmentsToInsert)
                    .pipe(Effect.orDie);
                }

                return yield* one(organization, id).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die)),

        pruneExpiredRecipients: (before, options) =>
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

              const windowCampaignIds = campaignRows.map((row) => row.id);
              const lastWindowRow = campaignRows.at(-1);
              let minCampaignId: string | null = null;

              for (;;) {
                if (chunksExecuted >= maxChunks) {
                  yield* markPrunedCampaigns(db, windowCampaignIds);

                  return { deleted: totalDeleted, reachedLimit: true };
                }

                const rows: readonly PruneChunkRow[] =
                  yield* deleteExpiredRecipientChunk(
                    db,
                    windowCampaignIds,
                    minCampaignId,
                    chunkSize
                  );

                const deleted = rows[0]?.deleted ?? 0;
                const lastCampaignId = rows[0]?.last_campaign_id ?? null;

                totalDeleted += deleted;

                if (deleted > 0) {
                  chunksExecuted += 1;
                }

                if (deleted < chunkSize || lastCampaignId === null) {
                  break;
                }

                minCampaignId = lastCampaignId;
              }

              yield* markPrunedCampaigns(db, windowCampaignIds);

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
      };
    })
  );

/**
 * An Organization's Campaigns in Postgres, with the Contacts each one goes
 * to and its delivery events. Every query is scoped to the
 * `CurrentOrganization`. A failed query is a defect.
 */
export const CampaignsLive = makeCampaignsLive();
