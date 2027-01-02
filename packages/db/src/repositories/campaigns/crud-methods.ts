import type {
  CampaignDeliveryIssueFilter,
  CampaignFilter,
  Campaigns,
  CredentialCipher,
} from "@repo/core";
import {
  CAMPAIGN_DISPATCH_WINDOW_SIZE,
  CampaignChanged,
  currentOrganizationId,
  optionalCurrentUserId,
  SEND_BATCH_SIZE,
} from "@repo/core";
import type {
  CampaignDeliveryIssueType,
  CampaignDraft,
  CampaignId,
  CampaignWarmupRamp,
  OrganizationId,
} from "@repo/domain";
import {
  AB_TEST_DEFAULT_EVALUATION_HOURS,
  AB_TEST_DEFAULT_SAMPLE_PERCENT,
  AbTestAudienceTooSmall,
  ArchiveSlugTaken,
  CampaignAbHoldoutReport,
  CampaignAbReport,
  CampaignAbTestSummary,
  CampaignAbVariantContent,
  CampaignAbVariantReport,
  CampaignAbVariantSummary,
  CampaignAudienceRequired,
  CampaignDeliveryIssuePage,
  CampaignLocaleVariantContent,
  CampaignLocaleVariantSummary,
  CampaignNotDraft,
  CampaignNotFound,
  CampaignNotSending,
  CampaignOverview,
  CampaignPage,
  CampaignReport,
  CampaignRevisionConflict,
  DEFAULT_RECIPIENT_LOCALE,
  deriveAbTestPhase,
  deriveCampaignArchiveSlug,
  duplicateCampaignSubject,
  minimumRecipientsForAbTest,
  newCampaignId,
  normalizeSenderName,
  normalizeUtmConfig,
  NoSubscribedContacts,
  OrganizationSuspended,
  PostalAddressRequired,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
  resolveWarmupRamp,
  SAMPLE_FIRST_WAIT_MINUTES,
  selectAbTestWinner,
  warmupDayMaxBatch,
} from "@repo/domain";
import type { SQL } from "drizzle-orm";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Duration, Effect, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { escapeLikePattern } from "../../helpers/like-pattern.ts";
import {
  newestFirstPage,
  withRepeatableReadReadOnly,
} from "../../helpers/newest-first-page.ts";
import { isUniqueConstraintViolation } from "../../helpers/pg-errors.ts";
import { requireLists } from "../../helpers/require-lists.ts";
import {
  campaignRecipientSummarySql,
  loadFieldsForSegments,
} from "../../helpers/segment-compiler.ts";
import { findSuppressedKeysByEmail } from "../../helpers/suppression-hash.ts";
import {
  campaignIspTotals,
  campaignLinkClicks,
  campaignLists,
  campaignRecipients,
  campaignSegments,
  campaignTotals,
  campaigns,
  contacts,
  lists as listsTable,
  proofingVersions,
  providerConnections,
  publicShareLinks,
  segments as segmentsTable,
  smtpBounceMailboxes,
  suppressions,
} from "../../schema.ts";
import {
  computeCampaignProofingSnapshot,
  syncDraftProofingInTx,
} from "../proofing.ts";
import {
  aggregateAbMetricsFromRecipients,
  connectionSupportsFeedback,
  decodeAbSummaryJson,
  decodeAbTestSummaryJson,
  decodeAbVariantId,
  decodeWarmupRampJson,
  encodeAbSummaryJson,
  encodeAbTestSummaryJson,
  encodeAbVariantContentJson,
  encodeLocaleVariantContentJson,
  encodeLocaleVariantsSummaryJson,
  encodeWarmupRampJson,
  inOrganization,
  loadCampaignRecipientsConfig,
  lockOrganizationForSend,
  matchesCheckedSend,
  NO_SCHEDULE,
  optionalDate,
  requireConnection,
  requireNotSuspended,
  requireResolvedCampaignSegments,
  requireSegments,
  snapshotAbSummaryForCampaign,
  summaryColumns,
  toSummary,
} from "./shared.ts";
import type { CampaignLookups } from "./shared.ts";

const MAX_DUPLICATE_ATTEMPTS = 3;

const sameIdSet = (
  lockedIds: readonly string[],
  currentIds: readonly string[]
) => {
  if (lockedIds.length !== currentIds.length) {
    return false;
  }

  const lockedSet = new Set(lockedIds);

  return currentIds.every((item) => lockedSet.has(item));
};

const decodePage = Schema.decodeUnknownEffect(CampaignPage);

const decodeOverview = Schema.decodeUnknownEffect(CampaignOverview);

const decodeReport = Schema.decodeUnknownEffect(CampaignReport);

const decodeDeliveryIssuePage = Schema.decodeUnknownEffect(
  CampaignDeliveryIssuePage
);

const searchPredicate = (search: string | undefined) => {
  if (search === undefined) {
    return;
  }

  const pattern = `%${escapeLikePattern(search)}%`;

  return sql`lower(${campaigns.subject}) like lower(${pattern}) escape '\\'`;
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

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

const parseBigIntCount = (value: bigint | number | string) => {
  const parsed = BigInt(value);

  return parsed >= 0n && parsed <= MAX_SAFE_BIGINT
    ? Number(parsed)
    : Number.NaN;
};

const toUtcDateTime = (value: Date | string) =>
  DateTime.fromDateUnsafe(value instanceof Date ? value : new Date(value));

const findNextWarmupDayBatches = (options: {
  readonly campaignId: CampaignId;
  readonly db: EffectPgDatabase;
  readonly organization: OrganizationId;
  readonly sampleSize: number;
  readonly startDay: number;
  readonly warmupRamp: CampaignWarmupRamp;
  readonly windowSize: number;
}) =>
  Effect.gen(function* scanWarmupDays() {
    const {
      campaignId,
      db,
      organization,
      sampleSize,
      startDay,
      warmupRamp,
      windowSize,
    } = options;

    const maxTargetDay = warmupRamp.dailyLimits.length + 1;
    let targetDay = startDay;
    let nextDayBatches: number[] = [];

    while (targetDay <= maxTargetDay) {
      const targetMaxBatch = warmupDayMaxBatch(
        warmupRamp,
        targetDay,
        SEND_BATCH_SIZE,
        sampleSize
      );

      const found = yield* db
        .selectDistinct({ batch: campaignRecipients.batch })
        .from(campaignRecipients)
        .where(
          and(
            eq(campaignRecipients.organizationId, organization),
            eq(campaignRecipients.campaignId, campaignId),
            inArray(campaignRecipients.status, ["queued", "sending"]),
            targetMaxBatch === null
              ? undefined
              : lte(campaignRecipients.batch, targetMaxBatch)
          )
        )
        .orderBy(asc(campaignRecipients.batch))
        .limit(windowSize)
        .pipe(Effect.orDie);

      nextDayBatches = found.map((row) => row.batch);

      if (nextDayBatches.length > 0 || targetMaxBatch === null) {
        break;
      }

      targetDay += 1;
    }

    return { batches: nextDayBatches, targetDay };
  });

const resumeFromWarmupHold = (options: {
  readonly campaignId: CampaignId;
  readonly db: EffectPgDatabase;
  readonly enqueue: (batches: readonly number[]) => Effect.Effect<void>;
  readonly locked: {
    readonly autoPauseOverriddenAt: Date | null;
    readonly nextDispatchBatch: number;
    readonly sampleEvaluatedAt: Date | null;
    readonly sampleSize: number | null;
    readonly warmupDay: number;
    readonly warmupNextSliceAt: Date;
    readonly warmupNextSliceDue: boolean;
  };
  readonly lookups: CampaignLookups;
  readonly now: DateTime.Utc;
  readonly organization: OrganizationId;
  readonly plan: ReturnType<typeof resumePlanFor>;
  readonly scheduleWarmupSlice:
    | ((expectedDay: number, at: DateTime.Utc) => Effect.Effect<void>)
    | undefined;
  readonly warmupRamp: CampaignWarmupRamp;
  readonly windowSize: number;
}) =>
  Effect.gen(function* resumeWarmupHold() {
    const {
      campaignId,
      db,
      enqueue,
      locked,
      lookups,
      now,
      organization,
      plan,
      scheduleWarmupSlice,
      warmupRamp,
      windowSize,
    } = options;

    if (
      locked.warmupNextSliceAt.getTime() > DateTime.toEpochMillis(now) &&
      !locked.warmupNextSliceDue
    ) {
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
        .where(inOrganization(organization, campaignId))
        .pipe(Effect.orDie);

      yield* enqueue([]);

      if (scheduleWarmupSlice !== undefined) {
        yield* scheduleWarmupSlice(
          locked.warmupDay,
          DateTime.fromDateUnsafe(locked.warmupNextSliceAt)
        );
      }

      return {
        campaign: yield* lookups
          .one(organization, campaignId)
          .pipe(Effect.orDie),
        finished: false,
      };
    }

    const { batches: nextDayBatches, targetDay } =
      yield* findNextWarmupDayBatches({
        campaignId,
        db,
        organization,
        sampleSize: locked.sampleSize ?? 0,
        startDay: locked.warmupDay + 1,
        warmupRamp,
        windowSize,
      });

    const lastNextDayBatch = nextDayBatches.at(-1);

    yield* db
      .update(campaigns)
      .set({
        autoPauseOverriddenAt: plan.wasAutoPaused
          ? sql`now()`
          : locked.autoPauseOverriddenAt,
        nextDispatchBatch:
          lastNextDayBatch === undefined
            ? locked.nextDispatchBatch
            : lastNextDayBatch + 1,
        pauseDetail: null,
        pauseReason: null,
        sampleEvaluatedAt: plan.shouldMarkSampleEvaluated
          ? sql`now()`
          : locked.sampleEvaluatedAt,
        status: "sending",
        updatedAt: sql`now()`,
        warmupDay: targetDay,
        warmupDaySent: 0,
        warmupNextSliceAt: null,
      })
      .where(inOrganization(organization, campaignId))
      .pipe(Effect.orDie);

    let finishedCampaign = false;

    if (nextDayBatches.length === 0) {
      const finished = yield* lookups
        .finishIfDone(organization, campaignId, { deferListStamp: true })
        .pipe(Effect.orDie);

      finishedCampaign = finished.length > 0;
    }

    yield* enqueue(nextDayBatches);

    return {
      campaign: yield* lookups.one(organization, campaignId).pipe(Effect.orDie),
      finished: finishedCampaign,
    };
  });

const resumeFromSampleHold = (options: {
  readonly campaignId: CampaignId;
  readonly db: EffectPgDatabase;
  readonly enqueue: (batches: readonly number[]) => Effect.Effect<void>;
  readonly locked: {
    readonly autoPauseOverriddenAt: Date | null;
    readonly sampleEvaluateAt: Date;
  };
  readonly lookups: CampaignLookups;
  readonly organization: OrganizationId;
  readonly plan: ReturnType<typeof resumePlanFor>;
  readonly scheduleSampleEvaluation: (at: DateTime.Utc) => Effect.Effect<void>;
}) =>
  Effect.gen(function* resumeSampleHold() {
    const {
      campaignId,
      db,
      enqueue,
      locked,
      lookups,
      organization,
      plan,
      scheduleSampleEvaluation,
    } = options;

    yield* db
      .update(campaigns)
      .set({
        autoPauseOverriddenAt: plan.wasAutoPaused
          ? sql`now()`
          : locked.autoPauseOverriddenAt,
        pauseDetail: null,
        pauseReason: null,
        status: "sending",
        updatedAt: sql`now()`,
      })
      .where(inOrganization(organization, campaignId))
      .pipe(Effect.orDie);

    yield* enqueue([]);
    yield* scheduleSampleEvaluation(
      DateTime.fromDateUnsafe(locked.sampleEvaluateAt)
    );

    return {
      campaign: yield* lookups.one(organization, campaignId).pipe(Effect.orDie),
      finished: false,
    };
  });

const resumeDayExhaustedToNextWarmupSlice = (options: {
  readonly campaignId: CampaignId;
  readonly dayMaxBatch: number;
  readonly db: EffectPgDatabase;
  readonly enqueue: (batches: readonly number[]) => Effect.Effect<void>;
  readonly locked: {
    readonly autoPauseOverriddenAt: Date | null;
    readonly sampleEvaluatedAt: Date | null;
    readonly warmupDay: number;
  };
  readonly lookups: CampaignLookups;
  readonly now: DateTime.Utc;
  readonly organization: OrganizationId;
  readonly plan: ReturnType<typeof resumePlanFor>;
  readonly scheduleWarmupSlice:
    | ((expectedDay: number, at: DateTime.Utc) => Effect.Effect<void>)
    | undefined;
  readonly warmupRamp: CampaignWarmupRamp;
}) =>
  Effect.gen(function* maybeScheduleNextSliceOnResume() {
    const {
      campaignId,
      dayMaxBatch,
      db,
      enqueue,
      locked,
      lookups,
      now,
      organization,
      plan,
      scheduleWarmupSlice,
      warmupRamp,
    } = options;

    const [laterRemaining] = yield* db
      .select({ batch: campaignRecipients.batch })
      .from(campaignRecipients)
      .where(
        and(
          eq(campaignRecipients.organizationId, organization),
          eq(campaignRecipients.campaignId, campaignId),
          gt(campaignRecipients.batch, dayMaxBatch),
          inArray(campaignRecipients.status, ["queued", "sending"])
        )
      )
      .limit(1)
      .pipe(Effect.orDie);

    if (laterRemaining === undefined) {
      return Option.none<{
        readonly campaign: Effect.Success<ReturnType<CampaignLookups["one"]>>;
        readonly finished: boolean;
      }>();
    }

    const nextSliceAt = DateTime.addDuration(
      now,
      Duration.hours(warmupRamp.intervalHours)
    );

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
        warmupNextSliceAt: DateTime.toDateUtc(nextSliceAt),
      })
      .where(inOrganization(organization, campaignId))
      .pipe(Effect.orDie);

    yield* enqueue([]);

    if (scheduleWarmupSlice !== undefined) {
      yield* scheduleWarmupSlice(locked.warmupDay, nextSliceAt);
    }

    return Option.some({
      campaign: yield* lookups.one(organization, campaignId).pipe(Effect.orDie),
      finished: false,
    });
  });

const resumeEmptySampleBatches = (options: {
  readonly campaignId: CampaignId;
  readonly db: EffectPgDatabase;
  readonly enqueue: (batches: readonly number[]) => Effect.Effect<void>;
  readonly lookups: CampaignLookups;
  readonly now: DateTime.Utc;
  readonly organization: OrganizationId;
  readonly scheduleSampleEvaluation: (at: DateTime.Utc) => Effect.Effect<void>;
}) =>
  Effect.gen(function* scheduleSampleAfterEmptyResume() {
    const {
      campaignId,
      db,
      enqueue,
      lookups,
      now,
      organization,
      scheduleSampleEvaluation,
    } = options;

    yield* db
      .update(campaigns)
      .set({
        pauseDetail: null,
        pauseReason: null,
        status: "sending",
        updatedAt: sql`now()`,
      })
      .where(inOrganization(organization, campaignId))
      .pipe(Effect.orDie);

    const finished = yield* lookups
      .finishIfDone(organization, campaignId, { deferListStamp: true })
      .pipe(Effect.orDie);

    if (finished.length === 0) {
      const evaluateAt = DateTime.addDuration(
        now,
        Duration.minutes(SAMPLE_FIRST_WAIT_MINUTES)
      );

      yield* db
        .update(campaigns)
        .set({
          sampleEvaluateAt: DateTime.toDateUtc(evaluateAt),
          updatedAt: sql`now()`,
        })
        .where(inOrganization(organization, campaignId))
        .pipe(Effect.orDie);

      yield* scheduleSampleEvaluation(evaluateAt);
    }

    yield* enqueue([]);

    return {
      campaign: yield* lookups.one(organization, campaignId).pipe(Effect.orDie),
      finished: finished.length > 0,
    };
  });

const resumeMidDayBatches = (options: {
  readonly campaignId: CampaignId;
  readonly db: EffectPgDatabase;
  readonly enqueue: (batches: readonly number[]) => Effect.Effect<void>;
  readonly locked: {
    readonly autoPauseOverriddenAt: Date | null;
    readonly nextDispatchBatch: number;
    readonly sampleEvaluatedAt: Date | null;
    readonly sampleSize: number | null;
    readonly warmupDay: number | null;
  };
  readonly lookups: CampaignLookups;
  readonly now: DateTime.Utc;
  readonly organization: OrganizationId;
  readonly plan: ReturnType<typeof resumePlanFor>;
  readonly scheduleSampleEvaluation: (at: DateTime.Utc) => Effect.Effect<void>;
  readonly scheduleWarmupSlice:
    | ((expectedDay: number, at: DateTime.Utc) => Effect.Effect<void>)
    | undefined;
  readonly warmupRamp: CampaignWarmupRamp | null;
  readonly windowSize: number;
}) =>
  Effect.gen(function* resumeActiveDay() {
    const {
      campaignId,
      db,
      enqueue,
      locked,
      lookups,
      now,
      organization,
      plan,
      scheduleSampleEvaluation,
      scheduleWarmupSlice,
      warmupRamp,
      windowSize,
    } = options;

    const dayMaxBatch =
      !plan.stillSendingSample &&
      warmupRamp !== null &&
      locked.warmupDay !== null
        ? warmupDayMaxBatch(
            warmupRamp,
            locked.warmupDay,
            SEND_BATCH_SIZE,
            locked.sampleSize ?? 0
          )
        : null;

    const unfinished = yield* db
      .selectDistinct({ batch: campaignRecipients.batch })
      .from(campaignRecipients)
      .where(
        and(
          eq(campaignRecipients.organizationId, organization),
          eq(campaignRecipients.campaignId, campaignId),
          inArray(campaignRecipients.status, ["queued", "sending"]),
          plan.stillSendingSample
            ? eq(campaignRecipients.isSample, true)
            : undefined,
          dayMaxBatch === null
            ? undefined
            : lte(campaignRecipients.batch, dayMaxBatch)
        )
      )
      .orderBy(asc(campaignRecipients.batch))
      .limit(windowSize)
      .pipe(Effect.orDie);

    const batches = unfinished.map((row) => row.batch);
    const lastBatch = batches.at(-1);

    if (plan.stillSendingSample && batches.length === 0) {
      return yield* resumeEmptySampleBatches({
        campaignId,
        db,
        enqueue,
        lookups,
        now,
        organization,
        scheduleSampleEvaluation,
      });
    }

    if (
      !plan.stillSendingSample &&
      batches.length === 0 &&
      warmupRamp !== null &&
      locked.warmupDay !== null &&
      dayMaxBatch !== null
    ) {
      const scheduledNext = yield* resumeDayExhaustedToNextWarmupSlice({
        campaignId,
        dayMaxBatch,
        db,
        enqueue,
        locked: {
          autoPauseOverriddenAt: locked.autoPauseOverriddenAt,
          sampleEvaluatedAt: locked.sampleEvaluatedAt,
          warmupDay: locked.warmupDay,
        },
        lookups,
        now,
        organization,
        plan,
        scheduleWarmupSlice,
        warmupRamp,
      });

      if (Option.isSome(scheduledNext)) {
        return scheduledNext.value;
      }
    }

    yield* db
      .update(campaigns)
      .set({
        autoPauseOverriddenAt: plan.wasAutoPaused
          ? sql`now()`
          : locked.autoPauseOverriddenAt,
        nextDispatchBatch:
          lastBatch === undefined ? locked.nextDispatchBatch : lastBatch + 1,
        pauseDetail: null,
        pauseReason: null,
        sampleEvaluatedAt: plan.shouldMarkSampleEvaluated
          ? sql`now()`
          : locked.sampleEvaluatedAt,
        status: "sending",
        updatedAt: sql`now()`,
      })
      .where(inOrganization(organization, campaignId))
      .pipe(Effect.orDie);

    let finishedCampaign = false;

    if (batches.length === 0 && !plan.stillSendingSample) {
      const finished = yield* lookups
        .finishIfDone(organization, campaignId, { deferListStamp: true })
        .pipe(Effect.orDie);

      finishedCampaign = finished.length > 0;
    }

    yield* enqueue(batches);

    return {
      campaign: yield* lookups.one(organization, campaignId).pipe(Effect.orDie),
      finished: finishedCampaign,
    };
  });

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

  const sampleHoldElapsed =
    !wasAutoPaused &&
    samplePending &&
    locked.sampleEvaluateAt !== null &&
    locked.sampleEvaluateAt.getTime() <= nowMs;

  const shouldMarkSampleEvaluated = samplePending && wasAutoPaused;

  return {
    sampleHoldElapsed,
    shouldMarkSampleEvaluated,
    stillSendingSample,
    stillWaitingOnSampleHold,
    wasAutoPaused,
  };
};

const localeColumnsForDraft = (
  hasAbTest: boolean,
  localeEncoded: {
    readonly localeVariantContentJson: Schema.Json | null;
    readonly localeVariantsJson: Schema.Json | null;
  }
) => ({
  localeVariantContentJson: hasAbTest
    ? null
    : localeEncoded.localeVariantContentJson,
  localeVariantsJson: hasAbTest ? null : localeEncoded.localeVariantsJson,
});

const draftColumns = (
  draft: typeof CampaignDraft.Type,
  feedbackCapable: boolean,
  warmupRampJson: Schema.Json | null,
  abEncoded: {
    readonly abTestJson: Schema.Json | null;
    readonly abVariantContentJson: Schema.Json | null;
  },
  localeEncoded: {
    readonly localeVariantContentJson: Schema.Json | null;
    readonly localeVariantsJson: Schema.Json | null;
  }
) => {
  const from = draft.from ?? null;
  const hasAbTest = abEncoded.abTestJson !== null;

  return {
    abTestJson: abEncoded.abTestJson,
    abVariantContentJson: abEncoded.abVariantContentJson,
    defaultLocale: draft.defaultLocale ?? DEFAULT_RECIPIENT_LOCALE,
    document: draft.format === "visual" ? (draft.document ?? null) : null,
    format: draft.format ?? "html",
    fromEmail: from === null ? null : from.email,
    fromName: from === null ? null : normalizeSenderName(from.name),
    html: draft.html ?? "",
    ...localeColumnsForDraft(hasAbTest, localeEncoded),
    markdown: draft.format === "markdown" ? (draft.markdown ?? null) : null,
    preheader: draft.preheader ?? null,
    providerConnectionId: draft.providerConnectionId,
    replyTo: draft.replyTo ?? null,
    sampleFirst:
      !hasAbTest && feedbackCapable ? (draft.sampleFirst ?? false) : false,
    subject: draft.subject,
    trackClicks: draft.trackClicks ?? false,
    trackOpens: draft.trackOpens ?? false,
    utmConfig: normalizeUtmConfig(draft.utmConfig),
    warmupRampJson: hasAbTest ? null : warmupRampJson,
  };
};

const encodeDraftLocaleVariants = (draft: typeof CampaignDraft.Type) =>
  Effect.gen(function* encodeLocaleDraft() {
    const variants = draft.localeVariants ?? [];

    if (variants.length === 0) {
      return { localeVariantContentJson: null, localeVariantsJson: null };
    }

    const summaries = variants.map(
      (variant) =>
        new CampaignLocaleVariantSummary({
          locale: variant.locale,
          preheader: variant.preheader ?? null,
          subject: variant.subject,
        })
    );

    const contents = variants.map(
      (variant) =>
        new CampaignLocaleVariantContent({
          html: variant.html ?? "",
          locale: variant.locale,
          markdown:
            draft.format === "markdown" ? (variant.markdown ?? null) : null,
        })
    );

    const localeVariantsJson = yield* encodeLocaleVariantsSummaryJson(
      summaries
    ).pipe(Effect.orDie);

    const localeVariantContentJson = yield* encodeLocaleVariantContentJson(
      contents
    ).pipe(Effect.orDie);

    return { localeVariantContentJson, localeVariantsJson };
  });

const encodeDraftAbTest = (draft: typeof CampaignDraft.Type) =>
  Effect.gen(function* encodeAbDraft() {
    if (draft.abTest === undefined || draft.abTest === null) {
      return { abTestJson: null, abVariantContentJson: null };
    }

    const input = draft.abTest;

    const summary = new CampaignAbTestSummary({
      axis: input.axis,
      evaluationWindowHours:
        input.evaluationWindowHours ?? AB_TEST_DEFAULT_EVALUATION_HOURS,
      samplePercent: input.samplePercent ?? AB_TEST_DEFAULT_SAMPLE_PERCENT,
      variants: input.variants.map(
        (variant) =>
          new CampaignAbVariantSummary({
            id: variant.id,
            preheader: variant.preheader ?? null,
            subject: variant.subject,
          })
      ),
      winningMetric: input.winningMetric ?? "verified_human_ctr",
    });

    const abTestJson = yield* encodeAbTestSummaryJson(summary).pipe(
      Effect.orDie
    );

    if (input.axis !== "content") {
      return { abTestJson, abVariantContentJson: null };
    }

    const extraContents = input.variants
      .filter((variant) => variant.id !== "A")
      .map(
        (variant) =>
          new CampaignAbVariantContent({
            document:
              variant.format === "visual" ? (variant.document ?? null) : null,
            format: variant.format ?? "html",
            html: variant.html ?? "",
            id: variant.id,
            markdown:
              variant.format === "markdown" ? (variant.markdown ?? null) : null,
          })
      );

    const abVariantContentJson = yield* encodeAbVariantContentJson(
      extraContents
    ).pipe(Effect.orDie);

    return { abTestJson, abVariantContentJson };
  });

const encodeDraftWarmupRamp = (draft: typeof CampaignDraft.Type) =>
  draft.warmupRamp === undefined || draft.warmupRamp === null
    ? Effect.succeed(null)
    : encodeWarmupRampJson(resolveWarmupRamp(draft.warmupRamp)).pipe(
        Effect.orDie
      );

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

const buildDuplicatedAbTestJson = (
  abTestJson: typeof campaigns.$inferSelect.abTestJson,
  duplicatedSubject: string
) =>
  Effect.gen(function* cloneAbTestJson() {
    if (abTestJson === null) {
      return null;
    }

    const decodedAb = yield* decodeAbTestSummaryJson(abTestJson).pipe(
      Effect.orDie
    );

    const updatedAb = new CampaignAbTestSummary({
      ...decodedAb,
      variants: decodedAb.variants.map((variant) =>
        variant.id === "A"
          ? new CampaignAbVariantSummary({
              ...variant,
              subject: duplicatedSubject,
            })
          : variant
      ),
    });

    return yield* encodeAbTestSummaryJson(updatedAb).pipe(Effect.orDie);
  });

const loadTrackingDeliveryCounts = (
  db: EffectPgDatabase,
  input: {
    readonly campaignId: CampaignId;
    readonly delivered: number;
    readonly organization: OrganizationId;
    readonly recipientsPrunedAt: Date | null;
    readonly recipientsPruningStartedAt: Date | null;
    readonly trackClicks: boolean;
    readonly trackedDelivered: number;
    readonly trackOpens: boolean;
    readonly untrackedDelivered: number;
  }
) =>
  Effect.gen(function* countTrackingDeliveryStats() {
    if (input.delivered <= 0 || !(input.trackOpens || input.trackClicks)) {
      return {
        trackedDeliveredCount: input.delivered,
        untrackedDeliveredCount: 0,
      };
    }

    const recipientsPruned =
      input.recipientsPrunedAt !== null ||
      input.recipientsPruningStartedAt !== null;

    if (
      input.trackedDelivered + input.untrackedDelivered >= input.delivered ||
      (recipientsPruned &&
        input.trackedDelivered + input.untrackedDelivered > 0)
    ) {
      return {
        trackedDeliveredCount: Math.min(
          input.delivered,
          input.trackedDelivered
        ),
        untrackedDeliveredCount: Math.min(
          input.delivered,
          input.untrackedDelivered
        ),
      };
    }

    if (recipientsPruned) {
      return {
        trackedDeliveredCount: input.delivered,
        untrackedDeliveredCount: 0,
      };
    }

    const { rows } = yield* db
      .execute<{
        readonly click_untracked_delivered: number;
        readonly untracked_delivered: number;
      }>(sql`
select count(*) filter (where status = 'sent' and hard_bounced_at is null and soft_bounced_at is null and ((${input.trackOpens} and not open_tracking_enabled) or (${input.trackClicks} and not click_tracking_enabled)))::int as untracked_delivered,
count(*) filter (where status = 'sent' and hard_bounced_at is null and soft_bounced_at is null and (${input.trackClicks} and not click_tracking_enabled))::int as click_untracked_delivered
from campaign_recipients where organization_id = ${input.organization} and campaign_id = ${input.campaignId}`)
      .pipe(Effect.orDie);

    const untrackedDeliveredCount = Math.min(
      input.delivered,
      rows[0]?.untracked_delivered ?? 0
    );

    const clickUntrackedDelivered = Math.min(
      input.delivered,
      rows[0]?.click_untracked_delivered ?? 0
    );

    const trackedDeliveredCount = Math.max(
      0,
      input.delivered -
        (input.trackClicks ? clickUntrackedDelivered : untrackedDeliveredCount)
    );

    return {
      trackedDeliveredCount,
      untrackedDeliveredCount,
    };
  });

const abSummaryMatchesCampaignTotals = (
  stored: {
    readonly holdout: CampaignAbHoldoutReport;
    readonly variants: readonly CampaignAbVariantReport[];
  },
  totals: {
    readonly bounced: number;
    readonly clicked: number;
    readonly complained: number;
    readonly hardBounced: number;
    readonly humanClicked: number;
    readonly recipientsFailed: number;
    readonly sent: number;
    readonly softBounced: number;
    readonly unsubscribed: number;
  }
) => {
  const slices = [...stored.variants, stored.holdout];
  let sent = 0;
  let failed = 0;
  let bounced = 0;
  let hardBounced = 0;
  let softBounced = 0;
  let complained = 0;
  let unsubscribed = 0;
  let rawClicked = 0;
  let humanClicked = 0;

  for (const slice of slices) {
    sent += slice.sent;
    failed += slice.failed;
    bounced += slice.bounced;
    hardBounced += slice.hardBounced;
    softBounced += slice.softBounced;
    complained += slice.complained;
    unsubscribed += slice.unsubscribed;
    rawClicked += slice.rawClicked;
    humanClicked += slice.humanClicked;
  }

  return (
    sent === totals.sent &&
    failed === totals.recipientsFailed &&
    bounced === totals.bounced &&
    hardBounced === totals.hardBounced &&
    softBounced === totals.softBounced &&
    complained === totals.complained &&
    unsubscribed === totals.unsubscribed &&
    rawClicked === totals.clicked &&
    humanClicked === totals.humanClicked
  );
};

const emptyAbReportSlices = (
  abTest: CampaignAbTestSummary,
  abHoldoutCount: number
) => ({
  holdout: new CampaignAbHoldoutReport({
    bounced: 0,
    complained: 0,
    delivered: 0,
    failed: 0,
    hardBounced: 0,
    humanClicked: 0,
    rawClicked: 0,
    sent: 0,
    softBounced: 0,
    total: abHoldoutCount,
    unsubscribed: 0,
    verifiedHumanCtr: 0,
  }),
  variants: abTest.variants.map(
    (variant) =>
      new CampaignAbVariantReport({
        bounced: 0,
        complained: 0,
        delivered: 0,
        failed: 0,
        hardBounced: 0,
        humanClicked: 0,
        rawClicked: 0,
        sent: 0,
        softBounced: 0,
        subject: variant.subject,
        unsubscribed: 0,
        variantId: variant.id,
        verifiedHumanCtr: 0,
      })
  ),
});

const persistTerminalAbSummary = (options: {
  readonly db: EffectPgDatabase;
  readonly id: CampaignId;
  readonly onlyIfNull: boolean;
  readonly organization: OrganizationId;
  readonly summary: Parameters<typeof encodeAbSummaryJson>[0];
}) =>
  Effect.gen(function* saveAbSummary() {
    const encoded = yield* encodeAbSummaryJson(options.summary).pipe(
      Effect.orDie
    );

    yield* options.db
      .update(campaigns)
      .set({ abSummaryJson: encoded })
      .where(
        and(
          inOrganization(options.organization, options.id),
          inArray(campaigns.status, ["sent", "cancelled"]),
          options.onlyIfNull ? isNull(campaigns.abSummaryJson) : undefined,
          isNull(campaigns.recipientsPruningStartedAt),
          isNull(campaigns.recipientsPrunedAt)
        )
      )
      .pipe(Effect.orDie);
  });

const resolveAbReportSlices = (options: {
  readonly abTest: CampaignAbTestSummary;
  readonly canReadLiveRecipients: boolean;
  readonly db: EffectPgDatabase;
  readonly id: CampaignId;
  readonly isTerminal: boolean;
  readonly organization: OrganizationId;
  readonly reportTotals: {
    readonly bounced: number;
    readonly clicked: number;
    readonly complained: number;
    readonly hardBounced: number;
    readonly humanClicked: number;
    readonly recipientsFailed: number;
    readonly sent: number;
    readonly softBounced: number;
    readonly unsubscribed: number;
  };
  readonly row: {
    readonly abHoldoutCount: number;
    readonly abSummaryJson: unknown;
    readonly recipientsFailed: number;
    readonly recipientsSent: number;
    readonly status: string;
  };
}) =>
  Effect.gen(function* loadAbSlices() {
    const {
      abTest,
      canReadLiveRecipients,
      db,
      id,
      isTerminal,
      organization,
      reportTotals,
      row,
    } = options;

    if (row.abSummaryJson !== null) {
      const stored = yield* decodeAbSummaryJson(row.abSummaryJson).pipe(
        Effect.orDie
      );

      // WARNING: serve cached `ab_summary_json` with zero `campaign_recipients` scan whenever pruning has started/completed or totals match; only re-aggregate and refresh when late clicks/bounces/unsubscribes changed `campaign_totals` on an unpruned terminal campaign.
      if (
        !canReadLiveRecipients ||
        !isTerminal ||
        abSummaryMatchesCampaignTotals(stored, reportTotals)
      ) {
        return { holdout: stored.holdout, variants: stored.variants };
      }

      const live = yield* aggregateAbMetricsFromRecipients(
        db,
        organization,
        id,
        abTest,
        row.abHoldoutCount
      );

      if (!live.hasRecipientRows) {
        return { holdout: stored.holdout, variants: stored.variants };
      }

      yield* persistTerminalAbSummary({
        db,
        id,
        onlyIfNull: false,
        organization,
        summary: live.summary,
      });

      return { holdout: live.holdout, variants: live.variants };
    }

    if (!canReadLiveRecipients) {
      return emptyAbReportSlices(abTest, row.abHoldoutCount);
    }

    const isPreSendStatus =
      row.status === "draft" ||
      row.status === "scheduled" ||
      row.status === "preparing";

    if (
      !isTerminal &&
      row.recipientsSent === 0 &&
      row.recipientsFailed === 0 &&
      isPreSendStatus
    ) {
      return emptyAbReportSlices(abTest, row.abHoldoutCount);
    }

    const live = yield* aggregateAbMetricsFromRecipients(
      db,
      organization,
      id,
      abTest,
      row.abHoldoutCount
    );

    if (isTerminal && live.hasRecipientRows) {
      yield* persistTerminalAbSummary({
        db,
        id,
        onlyIfNull: true,
        organization,
        summary: live.summary,
      });
    }

    return { holdout: live.holdout, variants: live.variants };
  });

const buildCampaignAbReport = (options: {
  readonly db: EffectPgDatabase;
  readonly id: CampaignId;
  readonly organization: OrganizationId;
  readonly row: {
    readonly abEvaluateAt: Date | null;
    readonly abHoldoutCount: number;
    readonly abSummaryJson: unknown;
    readonly abTestCount: number;
    readonly abTestJson: unknown;
    readonly abWinnerSelectedAt: Date | null;
    readonly abWinnerSelectedBy: string | null;
    readonly abWinnerVariantId: string | null;
    readonly bounced: number | null;
    readonly clicked: number | null;
    readonly complained: number | null;
    readonly hardBounced: number | null;
    readonly humanClicked: number | null;
    readonly recipientsFailed: number;
    readonly recipientsPrunedAt: Date | null;
    readonly recipientsPruningStartedAt: Date | null;
    readonly recipientsSent: number;
    readonly sent: number | null;
    readonly softBounced: number | null;
    readonly status: string;
    readonly unsubscribed: number | null;
  };
}) =>
  Effect.gen(function* resolveAbReport() {
    const { db, id, organization, row } = options;

    if (row.abTestJson === null) {
      return null;
    }

    const abTest = yield* decodeAbTestSummaryJson(row.abTestJson).pipe(
      Effect.orDie
    );

    const winnerVariantId = decodeAbVariantId(row.abWinnerVariantId);

    const canReadLiveRecipients =
      row.recipientsPruningStartedAt === null &&
      row.recipientsPrunedAt === null;

    const isTerminal = row.status === "sent" || row.status === "cancelled";

    const reportTotals = {
      bounced: row.bounced ?? 0,
      clicked: row.clicked ?? 0,
      complained: row.complained ?? 0,
      hardBounced: row.hardBounced ?? 0,
      humanClicked: row.humanClicked ?? 0,
      recipientsFailed: row.recipientsFailed,
      sent: row.sent ?? 0,
      softBounced: row.softBounced ?? 0,
      unsubscribed: row.unsubscribed ?? 0,
    };

    const { holdout: holdoutReport, variants: variantReports } =
      yield* resolveAbReportSlices({
        abTest,
        canReadLiveRecipients,
        db,
        id,
        isTerminal,
        organization,
        reportTotals,
        row,
      });

    return new CampaignAbReport({
      axis: abTest.axis,
      evaluationAt: optionalDate(row.abEvaluateAt),
      evaluationWindowHours: abTest.evaluationWindowHours,
      holdout: holdoutReport,
      phase: deriveAbTestPhase({
        evaluationAt: row.abEvaluateAt,
        recipientsFailed: row.recipientsFailed,
        recipientsSent: row.recipientsSent,
        status: row.status,
        testCount: row.abTestCount,
        winnerVariantId,
      }),
      samplePercent: abTest.samplePercent,
      testCount: row.abTestCount,
      variants: variantReports,
      winnerSelectedAt: optionalDate(row.abWinnerSelectedAt),
      winnerSelectedBy:
        row.abWinnerSelectedBy === "auto" || row.abWinnerSelectedBy === "manual"
          ? row.abWinnerSelectedBy
          : null,
      winnerVariantId,
      winningMetric: abTest.winningMetric,
    });
  });

const verifyScheduleRecipientAvailability = (options: {
  readonly abTestJson: unknown;
  readonly db: EffectPgDatabase;
  readonly recipientsQuery: SQL;
}) =>
  Effect.gen(function* checkScheduleAudience() {
    if (options.abTestJson === null) {
      const { rows } = yield* options.db
        .execute<{ readonly anyone: boolean }>(sql`
          select exists (${options.recipientsQuery}) as anyone
        `)
        .pipe(Effect.orDie);

      if (rows[0]?.anyone !== true) {
        return yield* new NoSubscribedContacts();
      }

      return;
    }

    const abTest = yield* decodeAbTestSummaryJson(options.abTestJson).pipe(
      Effect.orDie
    );

    const minimumRecipients = minimumRecipientsForAbTest(
      abTest.samplePercent,
      abTest.variants.length
    );

    const { rows: probeRows } = yield* options.db
      .execute<{ readonly probe_count: number }>(sql`
        select count(*)::int as probe_count
        from (
          select 1
          from (${options.recipientsQuery}) as r
          limit ${minimumRecipients}
        ) as probe
      `)
      .pipe(Effect.orDie);

    const actualRecipients = probeRows[0]?.probe_count ?? 0;

    if (actualRecipients === 0) {
      return yield* new NoSubscribedContacts();
    }

    if (actualRecipients < minimumRecipients) {
      return yield* new AbTestAudienceTooSmall({
        actualRecipients,
        minimumRecipients,
      });
    }
  });

const resumeAbTestCampaign = (options: {
  readonly db: EffectPgDatabase;
  readonly enqueue: (batches: readonly number[]) => Effect.Effect<void>;
  readonly id: CampaignId;
  readonly locked: {
    readonly abEvaluateAt: Date | null;
    readonly abHoldoutCount: number;
    readonly abTestJson: unknown;
    readonly abWinnerVariantId: string | null;
    readonly autoPauseOverriddenAt: Date | null;
    readonly nextDispatchBatch: number;
  };
  readonly lookups: CampaignLookups;
  readonly now: DateTime.Utc;
  readonly organization: OrganizationId;
  readonly scheduleAbEvaluation:
    | ((at: DateTime.Utc) => Effect.Effect<void>)
    | undefined;
  readonly wasAutoPaused: boolean;
  readonly windowSize: number;
}) =>
  Effect.gen(function* resumeAbCampaign() {
    const {
      db,
      enqueue,
      id,
      locked,
      lookups,
      now,
      organization,
      scheduleAbEvaluation,
      wasAutoPaused,
      windowSize,
    } = options;

    const abTest = yield* decodeAbTestSummaryJson(locked.abTestJson).pipe(
      Effect.orDie
    );

    if (locked.abWinnerVariantId !== null) {
      const unfinished = yield* db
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

      const batches = unfinished.map((row) => row.batch);
      const lastBatch = batches.at(-1);

      yield* db
        .update(campaigns)
        .set({
          autoPauseOverriddenAt: wasAutoPaused
            ? sql`now()`
            : locked.autoPauseOverriddenAt,
          nextDispatchBatch:
            lastBatch === undefined ? locked.nextDispatchBatch : lastBatch + 1,
          pauseDetail: null,
          pauseReason: null,
          status: "sending",
          updatedAt: sql`now()`,
        })
        .where(inOrganization(organization, id))
        .pipe(Effect.orDie);

      let finishedCampaign = false;

      if (batches.length === 0) {
        const finished = yield* lookups
          .finishIfDone(organization, id, { deferListStamp: true })
          .pipe(Effect.orDie);

        finishedCampaign = finished.length > 0;
      }

      yield* enqueue(batches);

      return {
        campaign: yield* lookups.one(organization, id).pipe(Effect.orDie),
        finished: finishedCampaign,
      };
    }

    if (locked.abEvaluateAt !== null) {
      if (locked.abEvaluateAt.getTime() > DateTime.toEpochMillis(now)) {
        yield* db
          .update(campaigns)
          .set({
            autoPauseOverriddenAt: wasAutoPaused
              ? sql`now()`
              : locked.autoPauseOverriddenAt,
            pauseDetail: null,
            pauseReason: null,
            status: "sending",
            updatedAt: sql`now()`,
          })
          .where(inOrganization(organization, id))
          .pipe(Effect.orDie);

        yield* enqueue([]);

        if (scheduleAbEvaluation !== undefined) {
          yield* scheduleAbEvaluation(
            DateTime.fromDateUnsafe(locked.abEvaluateAt)
          );
        }

        return {
          campaign: yield* lookups.one(organization, id).pipe(Effect.orDie),
          finished: false,
        };
      }

      const metrics = yield* aggregateAbMetricsFromRecipients(
        db,
        organization,
        id,
        abTest,
        locked.abHoldoutCount
      );

      const winner = selectAbTestWinner(metrics.tieBreakStats);

      const unfinished = yield* db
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

      const batches = unfinished.map((row) => row.batch);
      const lastBatch = batches.at(-1);

      yield* db
        .update(campaigns)
        .set({
          abEvaluateAt: null,
          abWinnerSelectedAt: sql`now()`,
          abWinnerSelectedBy: "auto",
          abWinnerVariantId: winner,
          autoPauseOverriddenAt: wasAutoPaused
            ? sql`now()`
            : locked.autoPauseOverriddenAt,
          nextDispatchBatch:
            lastBatch === undefined ? locked.nextDispatchBatch : lastBatch + 1,
          pauseDetail: null,
          pauseReason: null,
          status: "sending",
          updatedAt: sql`now()`,
        })
        .where(inOrganization(organization, id))
        .pipe(Effect.orDie);

      let finishedCampaign = false;

      if (batches.length === 0) {
        const finished = yield* lookups
          .finishIfDone(organization, id, { deferListStamp: true })
          .pipe(Effect.orDie);

        finishedCampaign = finished.length > 0;
      }

      yield* enqueue(batches);

      return {
        campaign: yield* lookups.one(organization, id).pipe(Effect.orDie),
        finished: finishedCampaign,
      };
    }

    const unfinishedTest = yield* db
      .selectDistinct({ batch: campaignRecipients.batch })
      .from(campaignRecipients)
      .where(
        and(
          eq(campaignRecipients.organizationId, organization),
          eq(campaignRecipients.campaignId, id),
          eq(campaignRecipients.abPhase, "test"),
          inArray(campaignRecipients.status, ["queued", "sending"])
        )
      )
      .orderBy(asc(campaignRecipients.batch))
      .limit(windowSize)
      .pipe(Effect.orDie);

    const testBatches = unfinishedTest.map((row) => row.batch);
    const lastTestBatch = testBatches.at(-1);

    if (testBatches.length > 0) {
      yield* db
        .update(campaigns)
        .set({
          autoPauseOverriddenAt: wasAutoPaused
            ? sql`now()`
            : locked.autoPauseOverriddenAt,
          nextDispatchBatch:
            lastTestBatch === undefined
              ? locked.nextDispatchBatch
              : lastTestBatch + 1,
          pauseDetail: null,
          pauseReason: null,
          status: "sending",
          updatedAt: sql`now()`,
        })
        .where(inOrganization(organization, id))
        .pipe(Effect.orDie);

      yield* enqueue(testBatches);

      return {
        campaign: yield* lookups.one(organization, id).pipe(Effect.orDie),
        finished: false,
      };
    }

    const nextEvalAt =
      abTest.winningMetric === "verified_human_ctr"
        ? DateTime.addDuration(
            now,
            Duration.hours(abTest.evaluationWindowHours)
          )
        : null;

    yield* db
      .update(campaigns)
      .set({
        abEvaluateAt:
          nextEvalAt === null ? null : DateTime.toDateUtc(nextEvalAt),
        autoPauseOverriddenAt: wasAutoPaused
          ? sql`now()`
          : locked.autoPauseOverriddenAt,
        pauseDetail: null,
        pauseReason: null,
        status: "sending",
        updatedAt: sql`now()`,
      })
      .where(inOrganization(organization, id))
      .pipe(Effect.orDie);

    yield* enqueue([]);

    if (nextEvalAt !== null && scheduleAbEvaluation !== undefined) {
      yield* scheduleAbEvaluation(nextEvalAt);
    }

    return {
      campaign: yield* lookups.one(organization, id).pipe(Effect.orDie),
      finished: false,
    };
  });

export const makeCampaignCrudMethods = (deps: {
  readonly cipher: CredentialCipher["Service"];
  readonly db: EffectPgDatabase;
  readonly lookups: CampaignLookups;
  readonly random: SecureRandom.SecureRandom["Service"];
}) => {
  const { cipher, db, lookups, random } = deps;

  // WARNING: moving to the status it's already in answers with the Campaign, so a second click, or two members at once, aren't refused. One whose every email was recorded is done though not yet marked sent, so it's marked sent and refused rather than paused or cancelled.
  const moveSending = (
    organization: OrganizationId,
    id: CampaignId,
    from: readonly string[],
    to: "paused" | "cancelled",
    onPaused?: () => Effect.Effect<void>
  ) =>
    Effect.gen(function* moveSendingCampaign() {
      const moved = yield* db
        .transaction(() =>
          Effect.gen(function* moveInsideTransaction() {
            let previousStatus: string | undefined;

            if (to === "paused" && onPaused !== undefined) {
              const [existing] = yield* db
                .select({ status: campaigns.status })
                .from(campaigns)
                .where(inOrganization(organization, id))
                .for("no key update")
                .pipe(Effect.orDie);

              previousStatus = existing?.status;
            }

            const setValues =
              to === "paused"
                ? {
                    pauseDetail: sql`case when ${campaigns.status} = 'paused' then ${campaigns.pauseDetail} else null end`,
                    pauseReason: sql`case when ${campaigns.status} = 'paused' then ${campaigns.pauseReason} else 'manual' end`,
                    status: to,
                    updatedAt: sql`now()`,
                  }
                : {
                    abEvaluateAt: null,
                    snapshotCursorContactId: null,
                    status: to,
                    updatedAt: sql`now()`,
                    warmupNextSliceAt: null,
                  };

            const [updated] = yield* db
              .update(campaigns)
              .set(setValues)
              .where(
                and(
                  inOrganization(organization, id),
                  or(
                    to === "cancelled"
                      ? inArray(campaigns.status, ["cancelled", "preparing"])
                      : sql`false`,
                    and(
                      inArray(campaigns.status, from),
                      sql`${campaigns.recipientsSent} + ${campaigns.recipientsFailed} < ${campaigns.recipientsTotal}`
                    )
                  )
                )
              )
              .returning({
                abTestJson: campaigns.abTestJson,
                id: campaigns.id,
              })
              .pipe(Effect.orDie);

            if (updated === undefined) {
              return Option.none();
            }

            if (to === "cancelled" && updated.abTestJson !== null) {
              yield* snapshotAbSummaryForCampaign(db, organization, id, {
                overwrite: true,
              });
            }

            const campaign = yield* lookups
              .one(organization, id)
              .pipe(Effect.orDie);

            return Option.some({
              campaign,
              changed:
                previousStatus !== undefined && previousStatus !== "paused",
            });
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die));

      if (Option.isNone(moved)) {
        yield* lookups.finishIfDone(organization, id).pipe(Effect.orDie);

        return yield* lookups.refusedOrMissing(
          organization,
          id,
          new CampaignNotSending()
        );
      }

      if (moved.value.changed && onPaused !== undefined) {
        yield* onPaused();
      }

      return moved.value.campaign;
    });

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

              const warmupRampJson = yield* encodeDraftWarmupRamp(draft);
              const abEncoded = yield* encodeDraftAbTest(draft);
              const localeEncoded = yield* encodeDraftLocaleVariants(draft);

              yield* db
                .insert(campaigns)
                .values({
                  ...draftColumns(
                    draft,
                    connection !== null &&
                      connectionSupportsFeedback(connection),
                    warmupRampJson,
                    abEncoded,
                    localeEncoded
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

              return yield* lookups.one(organization, id).pipe(Effect.orDie);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));
      }),

    delete: (id) =>
      Effect.gen(function* deleteDraft() {
        const organization = yield* currentOrganizationId;

        return yield* db
          .transaction(() =>
            Effect.gen(function* deleteDraftTx() {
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
                return yield* lookups.notDraftOrMissing(organization, id);
              }

              yield* db
                .delete(publicShareLinks)
                .where(
                  and(
                    eq(publicShareLinks.organizationId, organization),
                    eq(publicShareLinks.targetKind, "campaign"),
                    eq(publicShareLinks.targetId, id)
                  )
                )
                .pipe(Effect.orDie);

              yield* db
                .delete(proofingVersions)
                .where(
                  and(
                    eq(proofingVersions.organizationId, organization),
                    eq(proofingVersions.targetKind, "campaign"),
                    eq(proofingVersions.targetId, id)
                  )
                )
                .pipe(Effect.orDie);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));
      }),

    duplicate: (id) =>
      Effect.gen(function* duplicateCampaign() {
        const organization = yield* currentOrganizationId;

        const copyId = yield* newCampaignId.pipe(
          Effect.provideService(SecureRandom.SecureRandom, random)
        );

        interface DuplicateHint {
          readonly listIds: string[];
          readonly providerConnectionId: string | null;
          readonly segmentIds: string[];
        }

        const tryDuplicate = (hint: DuplicateHint | undefined) =>
          db
            .transaction(() =>
              Effect.gen(function* copyCampaign() {
                // WARNING: lock `lists -> segments -> provider_connections -> campaigns` to match `create` and `update` lock ordering and prevent deadlocks.
                let nextHint: DuplicateHint;

                if (hint === undefined) {
                  const [sourceHint] = yield* db
                    .select({
                      providerConnectionId: campaigns.providerConnectionId,
                    })
                    .from(campaigns)
                    .where(inOrganization(organization, id))
                    .pipe(Effect.orDie);

                  if (sourceHint === undefined) {
                    return yield* new CampaignNotFound();
                  }

                  const hintLists = yield* db
                    .select({ listId: campaignLists.listId })
                    .from(campaignLists)
                    .where(
                      and(
                        eq(campaignLists.organizationId, organization),
                        eq(campaignLists.campaignId, id)
                      )
                    )
                    .orderBy(asc(campaignLists.listId))
                    .pipe(Effect.orDie);

                  const hintSegments = yield* db
                    .select({ segmentId: campaignSegments.segmentId })
                    .from(campaignSegments)
                    .where(
                      and(
                        eq(campaignSegments.organizationId, organization),
                        eq(campaignSegments.campaignId, id)
                      )
                    )
                    .orderBy(asc(campaignSegments.segmentId))
                    .pipe(Effect.orDie);

                  nextHint = {
                    listIds: hintLists.map((row) => row.listId),
                    providerConnectionId: sourceHint.providerConnectionId,
                    segmentIds: hintSegments.map((row) => row.segmentId),
                  };
                } else {
                  nextHint = hint;
                }

                const lockedLists =
                  nextHint.listIds.length === 0
                    ? []
                    : yield* db
                        .select({ id: listsTable.id })
                        .from(listsTable)
                        .where(
                          and(
                            eq(listsTable.organizationId, organization),
                            inArray(listsTable.id, nextHint.listIds)
                          )
                        )
                        .orderBy(asc(listsTable.id))
                        .for("key share")
                        .pipe(Effect.orDie);

                const lockedSegments =
                  nextHint.segmentIds.length === 0
                    ? []
                    : yield* db
                        .select({ id: segmentsTable.id })
                        .from(segmentsTable)
                        .where(
                          and(
                            eq(segmentsTable.organizationId, organization),
                            inArray(segmentsTable.id, nextHint.segmentIds)
                          )
                        )
                        .orderBy(asc(segmentsTable.id))
                        .for("key share")
                        .pipe(Effect.orDie);

                let lockedConnection: Option.Option<
                  Effect.Success<ReturnType<typeof requireConnection>>
                > = Option.none();

                if (nextHint.providerConnectionId !== null) {
                  lockedConnection = yield* requireConnection(
                    db,
                    organization,
                    ProviderConnectionIdSchema.make(
                      nextHint.providerConnectionId
                    )
                  ).pipe(Effect.option);
                }

                const [source] = yield* db
                  .select({
                    abTestJson: campaigns.abTestJson,
                    abVariantContentJson: campaigns.abVariantContentJson,
                    defaultLocale: campaigns.defaultLocale,
                    document: campaigns.document,
                    format: campaigns.format,
                    fromEmail: campaigns.fromEmail,
                    fromName: campaigns.fromName,
                    html: campaigns.html,
                    localeVariantContentJson:
                      campaigns.localeVariantContentJson,
                    localeVariantsJson: campaigns.localeVariantsJson,
                    markdown: campaigns.markdown,
                    preheader: campaigns.preheader,
                    providerConnectionId: campaigns.providerConnectionId,
                    replyTo: campaigns.replyTo,
                    sampleFirst: campaigns.sampleFirst,
                    subject: campaigns.subject,
                    trackClicks: campaigns.trackClicks,
                    trackOpens: campaigns.trackOpens,
                    utmConfig: campaigns.utmConfig,
                    warmupRampJson: campaigns.warmupRampJson,
                  })
                  .from(campaigns)
                  .where(inOrganization(organization, id))
                  .for("share")
                  .pipe(Effect.orDie);

                if (source === undefined) {
                  return yield* new CampaignNotFound();
                }

                const currentLists = yield* db
                  .select({
                    excluded: campaignLists.excluded,
                    listId: campaignLists.listId,
                  })
                  .from(campaignLists)
                  .where(
                    and(
                      eq(campaignLists.organizationId, organization),
                      eq(campaignLists.campaignId, id)
                    )
                  )
                  .orderBy(asc(campaignLists.listId))
                  .pipe(Effect.orDie);

                const currentSegments = yield* db
                  .select({
                    excluded: campaignSegments.excluded,
                    segmentId: campaignSegments.segmentId,
                  })
                  .from(campaignSegments)
                  .where(
                    and(
                      eq(campaignSegments.organizationId, organization),
                      eq(campaignSegments.campaignId, id)
                    )
                  )
                  .orderBy(asc(campaignSegments.segmentId))
                  .pipe(Effect.orDie);

                const currentListIds = currentLists.map((row) => row.listId);

                const currentSegmentIds = currentSegments.map(
                  (row) => row.segmentId
                );

                const connectionChanged =
                  source.providerConnectionId !== null &&
                  source.providerConnectionId !== nextHint.providerConnectionId;

                const listsChanged = !sameIdSet(
                  lockedLists.map((row) => row.id),
                  currentListIds
                );

                const segmentsChanged = !sameIdSet(
                  lockedSegments.map((row) => row.id),
                  currentSegmentIds
                );

                if (connectionChanged || listsChanged || segmentsChanged) {
                  return {
                    _tag: "retry" as const,
                    hint: {
                      listIds: currentListIds,
                      providerConnectionId: source.providerConnectionId,
                      segmentIds: currentSegmentIds,
                    },
                  };
                }

                const resolvedConnection =
                  source.providerConnectionId === null
                    ? null
                    : Option.getOrNull(lockedConnection);

                const providerConnectionId = resolvedConnection?.id ?? null;

                const feedbackCapable =
                  resolvedConnection !== null &&
                  connectionSupportsFeedback(resolvedConnection);

                const duplicatedSubject = duplicateCampaignSubject(
                  source.subject
                );

                const duplicatedAbTestJson = yield* buildDuplicatedAbTestJson(
                  source.abTestJson,
                  duplicatedSubject
                );

                yield* db
                  .insert(campaigns)
                  .values({
                    ...NO_SCHEDULE,
                    abEvaluateAt: null,
                    abHoldoutCount: 0,
                    abSummaryJson: null,
                    abTestCount: 0,
                    abTestJson: duplicatedAbTestJson,
                    abVariantContentJson: source.abVariantContentJson,
                    abWinnerSelectedAt: null,
                    abWinnerSelectedBy: null,
                    abWinnerVariantId: null,
                    autoPauseOverriddenAt: null,
                    defaultLocale: source.defaultLocale,
                    document: source.document,
                    format: source.format,
                    fromEmail: source.fromEmail,
                    fromName: source.fromName,
                    html: source.html,
                    id: copyId,
                    localeVariantContentJson: source.localeVariantContentJson,
                    localeVariantsJson: source.localeVariantsJson,
                    markdown: source.markdown,
                    optOutOnUnsubscribe: false,
                    organizationId: organization,
                    pauseDetail: null,
                    pauseReason: null,
                    preheader: source.preheader,
                    providerConnectionId,
                    recipientsFailed: 0,
                    recipientsSent: 0,
                    recipientsTotal: 0,
                    replyTo: source.replyTo,
                    sampleEvaluateAt: null,
                    sampleEvaluatedAt: null,
                    sampleFirst:
                      source.abTestJson === null && feedbackCapable
                        ? source.sampleFirst
                        : false,
                    sampleSize: null,
                    sendingStartedAt: null,
                    sentAt: null,
                    snapshotCursorContactId: null,
                    snapshotNextBatch: 0,
                    status: "draft",
                    subject: duplicatedSubject,
                    trackClicks: source.trackClicks,
                    trackOpens: source.trackOpens,
                    utmConfig: source.utmConfig,
                    warmupDay: null,
                    warmupDaySent: 0,
                    warmupNextSliceAt: null,
                    warmupRampJson:
                      source.abTestJson === null ? source.warmupRampJson : null,
                  })
                  .pipe(Effect.orDie);

                if (currentLists.length > 0) {
                  yield* db
                    .insert(campaignLists)
                    .values(
                      currentLists.map((row) => ({
                        campaignId: copyId,
                        excluded: row.excluded,
                        listId: row.listId,
                        organizationId: organization,
                      }))
                    )
                    .pipe(Effect.orDie);
                }

                if (currentSegments.length > 0) {
                  yield* db
                    .insert(campaignSegments)
                    .values(
                      currentSegments.map((row) => ({
                        campaignId: copyId,
                        excluded: row.excluded,
                        organizationId: organization,
                        segmentId: row.segmentId,
                      }))
                    )
                    .pipe(Effect.orDie);
                }

                return {
                  _tag: "copied" as const,
                  campaign: yield* lookups
                    .one(organization, copyId)
                    .pipe(Effect.orDie),
                };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

        let hint: DuplicateHint | undefined;

        for (let attempt = 0; attempt < MAX_DUPLICATE_ATTEMPTS; attempt += 1) {
          const outcome = yield* tryDuplicate(hint);

          if (outcome._tag === "copied") {
            return outcome.campaign;
          }

          ({ hint } = outcome);
        }

        return yield* Effect.die(
          new Error("Campaign changed repeatedly while duplicating")
        );
      }),

    countRecipients: (audience) =>
      Effect.gen(function* countRecipients() {
        const organization = yield* currentOrganizationId;
        const listIds = audience.listIds ?? [];
        const excludedListIds = audience.excludedListIds ?? [];
        const segmentIds = audience.segmentIds ?? [];
        const excludedSegmentIds = audience.excludedSegmentIds ?? [];

        yield* requireLists(db, organization, [...listIds, ...excludedListIds]);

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

        const summaryQuery = campaignRecipientSummarySql({
          applyExclusions: true,
          emailFrequency: audience.emailFrequency,
          excludedListIds,
          excludedSegments,
          fieldsByKey,
          listIds,
          organizationId: organization,
          targetSegments,
        });

        const { rows } = yield* db
          .execute<{
            readonly recipients: number;
            readonly snoozed_excluded: number;
          }>(summaryQuery)
          .pipe(Effect.orDie);

        return rows[0]?.recipients ?? 0;
      }),

    countRecipientSummary: (audience) =>
      Effect.gen(function* countRecipientSummary() {
        const organization = yield* currentOrganizationId;
        const listIds = audience.listIds ?? [];
        const excludedListIds = audience.excludedListIds ?? [];
        const segmentIds = audience.segmentIds ?? [];
        const excludedSegmentIds = audience.excludedSegmentIds ?? [];

        yield* requireLists(db, organization, [...listIds, ...excludedListIds]);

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

        const summaryQuery = campaignRecipientSummarySql({
          applyExclusions: true,
          emailFrequency: audience.emailFrequency,
          excludedListIds,
          excludedSegments,
          fieldsByKey,
          listIds,
          organizationId: organization,
          targetSegments,
        });

        const { rows } = yield* db
          .execute<{
            readonly recipients: number;
            readonly snoozed_excluded: number;
          }>(summaryQuery)
          .pipe(Effect.orDie);

        return {
          recipients: rows[0]?.recipients ?? 0,
          snoozedExcluded: rows[0]?.snoozed_excluded ?? 0,
        };
      }),

    get: (id) =>
      Effect.gen(function* getCampaign() {
        const organization = yield* currentOrganizationId;

        return yield* lookups.one(organization, id);
      }),

    report: (id) =>
      Effect.gen(function* campaignReport() {
        const organization = yield* currentOrganizationId;

        const [row] = yield* db
          .select({
            abEvaluateAt: campaigns.abEvaluateAt,
            abHoldoutCount: campaigns.abHoldoutCount,
            abSummaryJson: campaigns.abSummaryJson,
            abTestCount: campaigns.abTestCount,
            abTestJson: campaigns.abTestJson,
            abWinnerSelectedAt: campaigns.abWinnerSelectedAt,
            abWinnerSelectedBy: campaigns.abWinnerSelectedBy,
            abWinnerVariantId: campaigns.abWinnerVariantId,
            botClicks: campaignTotals.botClicks,
            bounced: campaignTotals.bounced,
            clicked: campaignTotals.clicked,
            complained: campaignTotals.complained,
            connectionProvider: providerConnections.provider,
            feedbackTracked: campaigns.feedbackTracked,
            hardBounced: campaignTotals.hardBounced,
            hasBounceMailbox: sql<boolean>`${smtpBounceMailboxes.providerConnectionId} is not null`,
            humanClicked: campaignTotals.humanClicked,
            opened: campaignTotals.opened,
            providerWebhookConfigured: sql<boolean>`coalesce(${providerConnections.settings}->>'webhookConfigured' = 'true', false)`,
            recipientsFailed: campaigns.recipientsFailed,
            recipientsPrunedAt: campaigns.recipientsPrunedAt,
            recipientsPruningStartedAt: campaigns.recipientsPruningStartedAt,
            recipientsSent: campaigns.recipientsSent,
            reviewClicks: campaignTotals.reviewClicks,
            sent: campaignTotals.sent,
            smtpWebhookConfigured: sql<boolean>`coalesce(${providerConnections.smtpWebhookSecret} is not null, false)`,
            softBounced: campaignTotals.softBounced,
            status: campaigns.status,
            syncBounced: campaignTotals.syncBounced,
            trackClicks: campaigns.trackClicks,
            trackedDelivered: campaignTotals.trackedDelivered,
            trackOpens: campaigns.trackOpens,
            unsubscribed: campaignTotals.unsubscribed,
            untrackedDelivered: campaignTotals.untrackedDelivered,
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
              eq(providerConnections.organizationId, campaigns.organizationId),
              eq(providerConnections.id, campaigns.providerConnectionId)
            )
          )
          .leftJoin(
            smtpBounceMailboxes,
            and(
              eq(smtpBounceMailboxes.organizationId, campaigns.organizationId),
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
            botClicks: campaignLinkClicks.botClicks,
            humanClicks: campaignLinkClicks.humanClicks,
            reviewClicks: campaignLinkClicks.reviewClicks,
            totalClicks: campaignLinkClicks.totalClicks,
            uniqueClicks: campaignLinkClicks.uniqueClicks,
            uniqueHumanClicks: campaignLinkClicks.uniqueHumanClicks,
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
            desc(campaignLinkClicks.uniqueHumanClicks),
            desc(campaignLinkClicks.uniqueClicks),
            desc(campaignLinkClicks.totalClicks),
            asc(campaignLinkClicks.url)
          )
          .pipe(Effect.orDie);

        const ispRows = yield* db
          .select({
            bounced: campaignIspTotals.bounced,
            clicked: campaignIspTotals.clicked,
            complained: campaignIspTotals.complained,
            hardBounced: campaignIspTotals.hardBounced,
            provider: campaignIspTotals.mailboxProvider,
            sent: campaignIspTotals.sent,
            softBounced: campaignIspTotals.softBounced,
            syncBounced: campaignIspTotals.syncBounced,
          })
          .from(campaignIspTotals)
          .where(
            and(
              eq(campaignIspTotals.organizationId, organization),
              eq(campaignIspTotals.campaignId, id)
            )
          )
          .orderBy(
            desc(campaignIspTotals.sent),
            asc(campaignIspTotals.mailboxProvider)
          )
          .pipe(Effect.orDie);

        const ispBreakdown = ispRows.map((isp) => {
          const ispAsyncBounced = Math.max(0, isp.bounced - isp.syncBounced);

          return {
            bounced: isp.bounced,
            clicked: isp.clicked,
            complained: isp.complained,
            delivered: Math.max(0, isp.sent - ispAsyncBounced),
            hardBounced: isp.hardBounced,
            provider: isp.provider,
            sent: isp.sent,
            softBounced: isp.softBounced,
          };
        });

        const sent = row.sent ?? 0;
        const bounced = row.bounced ?? 0;
        const syncBounced = row.syncBounced ?? 0;
        const complained = row.complained ?? 0;
        const asyncBounced = Math.max(0, bounced - syncBounced);
        const delivered = Math.max(0, sent - asyncBounced);

        const { trackedDeliveredCount, untrackedDeliveredCount } =
          yield* loadTrackingDeliveryCounts(db, {
            campaignId: id,
            delivered,
            organization,
            recipientsPrunedAt: row.recipientsPrunedAt,
            recipientsPruningStartedAt: row.recipientsPruningStartedAt,
            trackClicks: row.trackClicks,
            trackedDelivered: row.trackedDelivered ?? 0,
            trackOpens: row.trackOpens,
            untrackedDelivered: row.untrackedDelivered ?? 0,
          });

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

        const abTestReport = yield* buildCampaignAbReport({
          db,
          id,
          organization,
          row,
        });

        return yield* decodeReport({
          abTest: abTestReport,
          botClicks: row.botClicks ?? 0,
          bounced,
          clicked: row.clicked ?? 0,
          complained,
          delivered,
          failed: row.recipientsFailed,
          feedbackTracked,
          hardBounced: row.hardBounced ?? 0,
          humanClicked: row.humanClicked ?? 0,
          ispBreakdown,
          links,
          opened: row.opened ?? 0,
          opensInflatedByPrivacyProtection: true,
          reviewClicks: row.reviewClicks ?? 0,
          sent,
          softBounced: row.softBounced ?? 0,
          trackedDeliveredCount,
          unsubscribed: row.unsubscribed ?? 0,
          untrackedDeliveredCount,
        }).pipe(Effect.orDie);
      }),

    deliveryIssues: (id: CampaignId, filter: CampaignDeliveryIssueFilter) =>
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
                  needsHashCheck: sql<boolean>`(${campaignRecipients.emailHash} is null and ${campaignRecipients.email} is not null and (${contacts.emailHash} is null or lower(${contacts.email}) is distinct from lower(${campaignRecipients.email})))`,
                  processedAt: campaignRecipients.processedAt,
                  softBouncedAt: campaignRecipients.softBouncedAt,
                  suppressed: sql<boolean>`(exists (select 1 from ${suppressions} where ${suppressions.organizationId} = ${campaignRecipients.organizationId} and lower(${suppressions.email}) = lower(coalesce(${campaignRecipients.email}, ${contacts.email}))) or (${campaignRecipients.emailHash} is not null and exists (select 1 from ${suppressions} where ${suppressions.organizationId} = ${campaignRecipients.organizationId} and ${suppressions.emailHash} is not null and ${suppressions.emailHash} = ${campaignRecipients.emailHash})) or (${campaignRecipients.emailHash} is null and ${contacts.emailHash} is not null and lower(${contacts.email}) = lower(coalesce(${campaignRecipients.email}, ${contacts.email})) and exists (select 1 from ${suppressions} where ${suppressions.organizationId} = ${campaignRecipients.organizationId} and ${suppressions.emailHash} is not null and ${suppressions.emailHash} = ${contacts.emailHash})))`,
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

          const fallbackCheckEntries: {
            readonly email: string;
            readonly key: string;
          }[] = [];

          for (const item of items) {
            if (
              !item.suppressed &&
              item.needsHashCheck &&
              item.email !== null
            ) {
              fallbackCheckEntries.push({ email: item.email, key: item.id });
            }
          }

          const fallbackSuppressedIds = yield* findSuppressedKeysByEmail(
            db,
            cipher,
            organization,
            fallbackCheckEntries
          );

          return yield* decodeDeliveryIssuePage({
            ...page,
            issues: items.map((item) => ({
              contactId: item.id,
              email: item.email,
              reason: issueReason(filter.type, item),
              recordedAt: issueRecordedAt(filter.type, item),
              suppressed: item.suppressed || fallbackSuppressedIds.has(item.id),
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

    page: (filter: CampaignFilter) =>
      withRepeatableReadReadOnly(db, () =>
        Effect.gen(function* campaignPage() {
          const organization = yield* currentOrganizationId;

          const { items, ...page } = yield* newestFirstPage(db, {
            cursor: filter,
            id: campaigns.id,
            matching: searchPredicate(filter.search),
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

    pause: (id, onPaused) =>
      Effect.gen(function* pause() {
        const organization = yield* currentOrganizationId;

        return yield* moveSending(
          organization,
          id,
          ["sending", "paused"],
          "paused",
          onPaused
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

    resume: (
      id,
      now,
      enqueue,
      dispatchWindowSize,
      scheduleSampleEvaluation,
      scheduleWarmupSlice,
      scheduleAbEvaluation
    ) =>
      Effect.gen(function* resumeCampaign() {
        const organization = yield* currentOrganizationId;

        const outcome = yield* db
          .transaction(() =>
            Effect.gen(function* resume() {
              const windowSize =
                dispatchWindowSize ?? CAMPAIGN_DISPATCH_WINDOW_SIZE;

              yield* requireNotSuspended(db, organization);

              const [locked] = yield* db
                .select({
                  abEvaluateAt: campaigns.abEvaluateAt,
                  abHoldoutCount: campaigns.abHoldoutCount,
                  abTestCount: campaigns.abTestCount,
                  abTestJson: campaigns.abTestJson,
                  abWinnerVariantId: campaigns.abWinnerVariantId,
                  autoPauseOverriddenAt: campaigns.autoPauseOverriddenAt,
                  id: campaigns.id,
                  nextDispatchBatch: campaigns.nextDispatchBatch,
                  pauseReason: campaigns.pauseReason,
                  sampleEvaluateAt: campaigns.sampleEvaluateAt,
                  sampleEvaluatedAt: campaigns.sampleEvaluatedAt,
                  sampleSize: campaigns.sampleSize,
                  status: campaigns.status,
                  warmupDay: campaigns.warmupDay,
                  warmupNextSliceAt: campaigns.warmupNextSliceAt,
                  warmupNextSliceDue: sql<boolean>`coalesce(${campaigns.warmupNextSliceAt} <= now(), false)`,
                  warmupRampJson: campaigns.warmupRampJson,
                })
                .from(campaigns)
                .where(inOrganization(organization, id))
                .for("no key update")
                .pipe(Effect.orDie);

              if (locked === undefined) {
                return yield* new CampaignNotFound();
              }

              if (locked.status === "sending") {
                return {
                  campaign: yield* lookups
                    .one(organization, id)
                    .pipe(Effect.orDie),
                  finished: false,
                };
              }

              if (locked.status !== "paused") {
                return yield* new CampaignNotSending();
              }

              const plan = resumePlanFor(locked, now);

              if (locked.abTestJson !== null) {
                return yield* resumeAbTestCampaign({
                  db,
                  enqueue,
                  id,
                  locked,
                  lookups,
                  now,
                  organization,
                  scheduleAbEvaluation,
                  wasAutoPaused: plan.wasAutoPaused,
                  windowSize,
                });
              }

              if (
                (plan.stillWaitingOnSampleHold || plan.sampleHoldElapsed) &&
                locked.sampleEvaluateAt !== null
              ) {
                return yield* resumeFromSampleHold({
                  campaignId: id,
                  db,
                  enqueue,
                  locked: {
                    autoPauseOverriddenAt: locked.autoPauseOverriddenAt,
                    sampleEvaluateAt: locked.sampleEvaluateAt,
                  },
                  lookups,
                  organization,
                  plan,
                  scheduleSampleEvaluation,
                });
              }

              const warmupRamp: CampaignWarmupRamp | null =
                locked.warmupRampJson === null
                  ? null
                  : yield* decodeWarmupRampJson(locked.warmupRampJson).pipe(
                      Effect.orDie
                    );

              if (
                warmupRamp !== null &&
                locked.warmupDay !== null &&
                locked.warmupNextSliceAt !== null
              ) {
                return yield* resumeFromWarmupHold({
                  campaignId: id,
                  db,
                  enqueue,
                  locked: {
                    autoPauseOverriddenAt: locked.autoPauseOverriddenAt,
                    nextDispatchBatch: locked.nextDispatchBatch,
                    sampleEvaluatedAt: locked.sampleEvaluatedAt,
                    sampleSize: locked.sampleSize,
                    warmupDay: locked.warmupDay,
                    warmupNextSliceAt: locked.warmupNextSliceAt,
                    warmupNextSliceDue: locked.warmupNextSliceDue,
                  },
                  lookups,
                  now,
                  organization,
                  plan,
                  scheduleWarmupSlice,
                  warmupRamp,
                  windowSize,
                });
              }

              return yield* resumeMidDayBatches({
                campaignId: id,
                db,
                enqueue,
                locked,
                lookups,
                now,
                organization,
                plan,
                scheduleSampleEvaluation,
                scheduleWarmupSlice,
                warmupRamp,
                windowSize,
              });
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));

        if (outcome.finished) {
          yield* lookups
            .stampListsLastSentAt(organization, id)
            .pipe(Effect.orDie);
        }

        return outcome.campaign;
      }),

    schedule: (id, at, timeZone, checked, schedule, approval) =>
      db
        .transaction(() =>
          Effect.gen(function* scheduleCampaign() {
            const organization = yield* currentOrganizationId;
            const org = yield* lockOrganizationForSend(db, organization);

            const lockedListRows = yield* db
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
                  eq(campaignLists.campaignId, id)
                )
              )
              .orderBy(asc(listsTable.id))
              .for("key share", { of: listsTable })
              .pipe(Effect.orDie);

            const lockedSegmentRows = yield* db
              .select({ id: segmentsTable.id })
              .from(segmentsTable)
              .innerJoin(
                campaignSegments,
                and(
                  eq(
                    campaignSegments.organizationId,
                    segmentsTable.organizationId
                  ),
                  eq(campaignSegments.segmentId, segmentsTable.id)
                )
              )
              .where(
                and(
                  eq(campaignSegments.organizationId, organization),
                  eq(campaignSegments.campaignId, id)
                )
              )
              .orderBy(asc(segmentsTable.id))
              .for("key share", { of: segmentsTable })
              .pipe(Effect.orDie);

            const lockedListIds = lockedListRows.map((row) => row.id);
            const lockedSegmentIds = lockedSegmentRows.map((row) => row.id);

            if (approval !== undefined) {
              const [lockedRow] = yield* db
                .select({ status: campaigns.status })
                .from(campaigns)
                .where(inOrganization(organization, id))
                .for("no key update")
                .pipe(Effect.orDie);

              if (lockedRow === undefined) {
                return yield* new CampaignNotFound();
              }

              if (
                lockedRow.status !== "draft" &&
                lockedRow.status !== "scheduled"
              ) {
                return yield* new CampaignNotDraft();
              }

              const lockedCampaign = yield* lookups
                .one(organization, id)
                .pipe(Effect.orDie);

              yield* approval.verifyDigest(lockedCampaign);
            }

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
                abTestJson: campaigns.abTestJson,
                providerConnectionId: campaigns.providerConnectionId,
              })
              .pipe(Effect.orDie);

            if (scheduled === undefined) {
              return yield* lookups.changedNotDraftOrMissing(
                organization,
                id,
                (row) => row.status === "draft" || row.status === "scheduled"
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

            const currentListRows = yield* db
              .select({ listId: campaignLists.listId })
              .from(campaignLists)
              .where(
                and(
                  eq(campaignLists.organizationId, organization),
                  eq(campaignLists.campaignId, id)
                )
              )
              .pipe(Effect.orDie);

            const currentSegmentRows = yield* db
              .select({ segmentId: campaignSegments.segmentId })
              .from(campaignSegments)
              .where(
                and(
                  eq(campaignSegments.organizationId, organization),
                  eq(campaignSegments.campaignId, id)
                )
              )
              .pipe(Effect.orDie);

            if (
              !sameIdSet(
                lockedListIds,
                currentListRows.map((row) => row.listId)
              ) ||
              !sameIdSet(
                lockedSegmentIds,
                currentSegmentRows.map((row) => row.segmentId)
              )
            ) {
              return yield* new CampaignChanged();
            }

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

            yield* verifyScheduleRecipientAvailability({
              abTestJson: scheduled.abTestJson,
              db,
              recipientsQuery: recipientsConfig.query,
            });

            if (approval !== undefined) {
              yield* approval.claim;
            }

            yield* schedule;

            return yield* lookups.one(organization, id).pipe(Effect.orDie);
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
              return yield* lookups.notDraftOrMissing(organization, id);
            }

            return yield* lookups.one(organization, id).pipe(Effect.orDie);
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

    localeAudienceCounts: (id) =>
      Effect.gen(function* countAudienceByLocale() {
        const organization = yield* currentOrganizationId;

        const [exists] = yield* db
          .select({ id: campaigns.id })
          .from(campaigns)
          .where(inOrganization(organization, id))
          .limit(1)
          .pipe(Effect.orDie);

        if (exists === undefined) {
          return yield* new CampaignNotFound();
        }

        const config = yield* loadCampaignRecipientsConfig(
          db,
          organization,
          id,
          { applyExclusions: true }
        );

        if (config.listIds.length === 0 && config.targetSegments.length === 0) {
          const empty: readonly {
            readonly count: number;
            readonly locale: string | null;
          }[] = [];

          return empty;
        }

        const result = yield* db
          .execute<{
            readonly count: number;
            readonly locale: string | null;
          }>(sql`
            select
              c.locale as locale,
              count(*)::int as count
            from (${config.query}) as r
            inner join ${contacts} as c
              on c.organization_id = ${organization}
             and c.id = r.id
            group by c.locale
          `)
          .pipe(Effect.orDie);

        return result.rows;
      }),

    update: (id, draft, expectedRevision) =>
      db
        .transaction((tx) =>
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

            const warmupRampJson = yield* encodeDraftWarmupRamp(draft);
            const abEncoded = yield* encodeDraftAbTest(draft);
            const localeEncoded = yield* encodeDraftLocaleVariants(draft);

            const [row] = yield* db
              .update(campaigns)
              .set({
                ...draftColumns(
                  draft,
                  connection !== null && connectionSupportsFeedback(connection),
                  warmupRampJson,
                  abEncoded,
                  localeEncoded
                ),
                revision: sql`${campaigns.revision} + 1`,
                updatedAt: sql`now()`,
              })
              .where(
                and(
                  inOrganization(organization, id),
                  eq(campaigns.status, "draft"),
                  expectedRevision === undefined
                    ? undefined
                    : eq(campaigns.revision, expectedRevision)
                )
              )
              .returning({ id: campaigns.id })
              .pipe(Effect.orDie);

            if (row === undefined) {
              const [existing] = yield* db
                .select({
                  revision: campaigns.revision,
                  status: campaigns.status,
                })
                .from(campaigns)
                .where(inOrganization(organization, id))
                .pipe(Effect.orDie);

              if (existing === undefined) {
                return yield* new CampaignNotFound();
              }

              if (existing.status !== "draft") {
                return yield* new CampaignNotDraft();
              }

              if (
                expectedRevision !== undefined &&
                existing.revision !== expectedRevision
              ) {
                return yield* new CampaignRevisionConflict({
                  currentRevision: existing.revision,
                  expectedRevision,
                });
              }

              return yield* new CampaignNotDraft();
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

            const updated = yield* lookups
              .one(organization, id)
              .pipe(Effect.orDie);

            const editedByUserId = Option.getOrNull(
              yield* optionalCurrentUserId
            );

            yield* syncDraftProofingInTx(tx, {
              editedByUserId,
              organizationId: organization,
              reason: "edited",
              snapshot: computeCampaignProofingSnapshot(updated),
              targetId: updated.id,
              targetKind: "campaign",
            }).pipe(Effect.provideService(SecureRandom.SecureRandom, random));

            return updated;
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die)),

    updateArchive: (id, input) =>
      db
        .transaction(() =>
          Effect.gen(function* saveCampaignArchive() {
            const organization = yield* currentOrganizationId;

            const [existing] = yield* db
              .select({
                archiveSlug: campaigns.archiveSlug,
                archivedAt: campaigns.archivedAt,
                id: campaigns.id,
                status: campaigns.status,
                subject: campaigns.subject,
              })
              .from(campaigns)
              .where(inOrganization(organization, id))
              .for("no key update")
              .pipe(Effect.orDie);

            if (existing === undefined) {
              return yield* new CampaignNotFound();
            }

            let nextSlug: string | null;

            if (input.archiveSlug !== undefined) {
              if (input.archiveSlug === null) {
                nextSlug = input.publishedToArchive
                  ? deriveCampaignArchiveSlug(existing.subject, existing.id)
                  : null;
              } else {
                nextSlug = input.archiveSlug.toLowerCase();
              }
            } else if (existing.archiveSlug !== null) {
              nextSlug = existing.archiveSlug;
            } else if (input.publishedToArchive) {
              nextSlug = deriveCampaignArchiveSlug(
                existing.subject,
                existing.id
              );
            } else {
              nextSlug = null;
            }

            let nextArchivedAt: Date | ReturnType<typeof sql> | null = null;

            if (input.publishedToArchive && existing.status === "sent") {
              nextArchivedAt = existing.archivedAt ?? sql`now()`;
            }

            yield* db
              .update(campaigns)
              .set({
                archiveSlug: nextSlug,
                archivedAt: nextArchivedAt,
                publishedToArchive: input.publishedToArchive,
                updatedAt: sql`now()`,
              })
              .where(inOrganization(organization, id))
              .pipe(
                Effect.catch((error) =>
                  isUniqueConstraintViolation(
                    error,
                    "campaigns_org_archive_slug_key"
                  )
                    ? Effect.fail(new ArchiveSlugTaken())
                    : Effect.die(error)
                )
              );

            return yield* lookups.one(organization, id).pipe(Effect.orDie);
          })
        )
        .pipe(Effect.catchTag("SqlError", Effect.die)),
  } satisfies Pick<
    Campaigns["Service"],
    | "cancel"
    | "cancelSchedule"
    | "countRecipients"
    | "countRecipientSummary"
    | "create"
    | "delete"
    | "deliveryIssues"
    | "duplicate"
    | "get"
    | "localeAudienceCounts"
    | "missSchedule"
    | "overview"
    | "page"
    | "pause"
    | "report"
    | "resume"
    | "schedule"
    | "update"
    | "updateArchive"
  >;
};
