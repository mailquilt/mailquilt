import type {
  AutoPausedCampaign,
  CampaignBatchVariantContent,
  Campaigns,
  CredentialCipher,
  RecipientClaim,
  RecipientOutcome,
} from "@repo/core";
import {
  CAMPAIGN_DISPATCH_WINDOW_SIZE,
  currentOrganizationId,
  SEND_BATCH_SIZE,
} from "@repo/core";
import type {
  AbVariantId,
  CampaignId,
  CampaignWarmupRamp,
  ContactId,
  ListId,
  MailboxProvider,
  OrganizationId,
  RecipientLocale,
  SegmentDefinition,
} from "@repo/domain";
import {
  Campaign,
  CampaignAbVariantNotFound,
  CampaignAbWinnerAlreadySelected,
  CampaignIdSchema,
  CampaignNotAbTest,
  CampaignNotFound,
  CampaignNotSending,
  classifyMailboxProvider,
  ContactIdSchema,
  evaluateDeliveryHealth,
  evaluateSampleHealth,
  hasLiquidSyntax,
  normalizeSenderName,
  ProviderConnectionIdSchema,
  resolveRecipientLocale,
  resolveRecipientLocaleVariant,
  SAMPLE_FIRST_WAIT_MINUTES,
  selectAbTestWinner,
  warmupDayMaxBatch,
} from "@repo/domain";
import { and, asc, eq, gt, gte, inArray, lte, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Duration, Effect, Option, Schema } from "effect";
import type { SecureRandom } from "effect/crypto";

import { groupContactFieldValuesByContact } from "../../helpers/contact-field-values.ts";
import { campaignRecipientsSql } from "../../helpers/segment-compiler.ts";
import type { ResolvedSegmentField } from "../../helpers/segment-compiler.ts";
import {
  findSuppressedKeysByEmail,
  getOrCreateOrganizationSuppressionHashKey,
} from "../../helpers/suppression-hash.ts";
import {
  suppressAddressesForFeedbackBatch,
  suppressErasedHashesForFeedbackBatch,
} from "../../helpers/suppression-rules.ts";
import {
  campaignIspTotals,
  campaignLists,
  campaignRecipients,
  campaignSegments,
  campaignTotals,
  campaigns,
  contactEngagement,
  contactFields,
  contactFieldValues,
  contacts,
  lists,
  organizations,
  segments,
  suppressions,
} from "../../schema.ts";
import {
  aggregateAbMetricsFromRecipients,
  decodeAbTestSummaryJson,
  decodeAbVariantContentJson,
  decodeAbVariantId,
  decodeLocaleVariantContentJson,
  decodeLocaleVariantsSummaryJson,
  decodeUtmConfig,
  decodeWarmupRampJson,
  inOrganization,
  loadCampaignRecipientsConfig,
  requireNotSuspended,
} from "./shared.ts";
import type { CampaignLookups } from "./shared.ts";

const decodeCampaignStatus = Schema.decodeUnknownEffect(Campaign.fields.status);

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

  if (acceptedSent === 0) {
    if (hardBounced > 0 && syncBounced > 0) {
      const hardBounceBreach = evaluateSampleHealth({
        complained: 0,
        hardBounced,
        sent: syncBounced,
      });

      if (hardBounceBreach !== null) {
        return hardBounceBreach;
      }
    }

    return evaluateSampleHealth({
      complained: 0,
      hardBounced: 0,
      sent: 0,
    });
  }

  return evaluateSampleHealth({
    complained: totals?.complained ?? 0,
    hardBounced,
    sent: acceptedSent + syncBounced,
  });
};

const MAX_CONSENT_LIST_CACHE_SIZE = 256;

const SEGMENT_TARGET_CACHE_TTL_MS = 5000;

const toOutcomePayloadRows = (outcomes: readonly RecipientOutcome[]) =>
  outcomes.map((outcome) => {
    if ("sent" in outcome) {
      return {
        click_tracking_enabled: outcome.clickTrackingEnabled ?? true,
        contact_id: outcome.contactId,
        failure_detail: null,
        failure_reason: null,
        mailbox_provider: outcome.mailboxProvider ?? null,
        open_tracking_enabled: outcome.openTrackingEnabled ?? true,
        provider_message_id: outcome.sent.messageId,
        status: "sent",
        sync_bounce: null,
      };
    }

    return {
      click_tracking_enabled: outcome.clickTrackingEnabled ?? true,
      contact_id: outcome.contactId,
      failure_detail: outcome.failed.detail,
      failure_reason: outcome.failed.reason,
      mailbox_provider: outcome.mailboxProvider ?? null,
      open_tracking_enabled: outcome.openTrackingEnabled ?? true,
      provider_message_id: null,
      status: "failed",
      sync_bounce: outcome.syncBounce ?? null,
    };
  });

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

interface CachedTargetConfig {
  readonly cachedAtMs: number;
  readonly excludedListIds: readonly ListId[];
  readonly excludedSegments: readonly SegmentDefinition[];
  readonly expiresAtMs: number | null;
  readonly fieldsByKey: ReadonlyMap<string, ResolvedSegmentField>;
  readonly listIds: readonly ListId[];
  readonly targetSegments: readonly SegmentDefinition[];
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

  let provider:
    | "smtp"
    | "ses"
    | "mailgun"
    | "postmark"
    | "sendgrid"
    | "lettermint"
    | null = null;

  if (
    finished.provider === "smtp" ||
    finished.provider === "ses" ||
    finished.provider === "mailgun" ||
    finished.provider === "postmark" ||
    finished.provider === "sendgrid" ||
    finished.provider === "lettermint"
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

const maybeScheduleNextWarmupSlice = (options: {
  readonly baseNow: DateTime.Utc;
  readonly campaignId: CampaignId;
  readonly checkCurrentDayUnsettled: boolean;
  readonly dayMaxBatch: number;
  readonly db: EffectPgDatabase;
  readonly markSampleEvaluated?: boolean;
  readonly organization: OrganizationId;
  readonly scheduleWarmupSlice: (
    expectedDay: number,
    at: DateTime.Utc
  ) => Effect.Effect<void>;
  readonly warmupDay: number;
  readonly warmupRamp: CampaignWarmupRamp;
}) =>
  Effect.gen(function* scheduleNextWarmupSlice() {
    const {
      baseNow,
      campaignId,
      checkCurrentDayUnsettled,
      dayMaxBatch,
      db,
      markSampleEvaluated,
      organization,
      scheduleWarmupSlice,
      warmupDay,
      warmupRamp,
    } = options;

    if (checkCurrentDayUnsettled) {
      const [currentDayUnsettled] = yield* db
        .select({ batch: campaignRecipients.batch })
        .from(campaignRecipients)
        .where(
          and(
            eq(campaignRecipients.organizationId, organization),
            eq(campaignRecipients.campaignId, campaignId),
            lte(campaignRecipients.batch, dayMaxBatch),
            inArray(campaignRecipients.status, ["queued", "sending"])
          )
        )
        .limit(1)
        .pipe(Effect.orDie);

      if (currentDayUnsettled !== undefined) {
        return false;
      }
    }

    const [futureRemaining] = yield* db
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

    if (futureRemaining === undefined) {
      return false;
    }

    const nextSliceAt = DateTime.addDuration(
      baseNow,
      Duration.hours(warmupRamp.intervalHours)
    );

    const updateValues =
      markSampleEvaluated === true
        ? {
            sampleEvaluatedAt: sql`now()`,
            updatedAt: sql`now()`,
            warmupNextSliceAt: DateTime.toDateUtc(nextSliceAt),
          }
        : {
            updatedAt: sql`now()`,
            warmupNextSliceAt: DateTime.toDateUtc(nextSliceAt),
          };

    yield* db
      .update(campaigns)
      .set(updateValues)
      .where(inOrganization(organization, campaignId))
      .pipe(Effect.orDie);

    yield* scheduleWarmupSlice(warmupDay, nextSliceAt);

    return true;
  });

const isWaitingOnSampleEvaluation = (
  campaign:
    | {
        readonly sampleEvaluateAt: Date | null;
        readonly sampleEvaluatedAt: Date | null;
        readonly sampleSize: number | null;
        readonly status: string;
      }
    | undefined,
  evaluateAt: DateTime.Utc
): campaign is {
  readonly sampleEvaluateAt: Date;
  readonly sampleEvaluatedAt: null;
  readonly sampleSize: number;
  readonly status: "sending";
} =>
  campaign !== undefined &&
  campaign.status === "sending" &&
  campaign.sampleSize !== null &&
  campaign.sampleEvaluateAt !== null &&
  campaign.sampleEvaluatedAt === null &&
  campaign.sampleEvaluateAt.getTime() === DateTime.toEpochMillis(evaluateAt);

const resolveLockedWarmupDayCap = (options: {
  readonly sampleOnly: boolean;
  readonly sampleSize: number | null;
  readonly warmupDay: number | null;
  readonly warmupRampJson: Schema.Json | null;
}) =>
  Effect.gen(function* computeDayCap() {
    if (
      options.sampleOnly ||
      options.warmupDay === null ||
      options.warmupRampJson === null
    ) {
      return { dayMaxBatch: null, warmupRamp: null };
    }

    const warmupRamp = yield* decodeWarmupRampJson(options.warmupRampJson).pipe(
      Effect.orDie
    );

    const dayMaxBatch = warmupDayMaxBatch(
      warmupRamp,
      options.warmupDay,
      SEND_BATCH_SIZE,
      options.sampleSize ?? 0
    );

    return { dayMaxBatch, warmupRamp };
  });

const isWaitingOnSampleOrWarmupHold = (locked: {
  readonly sampleEvaluateAt: Date | null;
  readonly sampleEvaluatedAt: Date | null;
  readonly sampleSize: number | null;
  readonly warmupNextSliceAt: Date | null;
}) =>
  locked.warmupNextSliceAt !== null ||
  (locked.sampleSize !== null &&
    locked.sampleEvaluatedAt === null &&
    locked.sampleEvaluateAt !== null);

/**
 * Returns `true` when any Campaign content field uses Liquid syntax and a
 * dispatch batch must load `contact_field_values`.
 */
export const campaignNeedsContactFields = (campaign: {
  readonly html: string;
  readonly preheader: string | null;
  readonly subject: string;
}) =>
  hasLiquidSyntax(campaign.html) ||
  hasLiquidSyntax(campaign.subject) ||
  (campaign.preheader !== null && hasLiquidSyntax(campaign.preheader));

/**
 * Resolves the delivery locale for one queued Campaign recipient without
 * overriding an explicit single-locale `defaultLocale` (such as `"en"`) with
 * the Organization's default recipient locale.
 */
export const resolveQueuedRecipientLocale = (
  availableLocales: readonly RecipientLocale[],
  defaultLocale: RecipientLocale,
  storedResolvedLocale: string | null,
  contactLocale: string | null
) => {
  if (availableLocales.length === 0) {
    return defaultLocale;
  }

  if (storedResolvedLocale !== null) {
    return resolveRecipientLocale(storedResolvedLocale);
  }

  return resolveRecipientLocaleVariant(
    contactLocale,
    defaultLocale,
    availableLocales
  ).locale;
};

const loadBatchLocaleVariants = (campaign: {
  readonly html: string;
  readonly localeVariantContentJson: typeof campaigns.$inferSelect.localeVariantContentJson;
  readonly localeVariantsJson: typeof campaigns.$inferSelect.localeVariantsJson;
}) =>
  Effect.gen(function* resolveLocaleVariants() {
    if (campaign.localeVariantsJson === null) {
      return;
    }

    const summaries = yield* decodeLocaleVariantsSummaryJson(
      campaign.localeVariantsJson
    ).pipe(Effect.orDie);

    if (summaries.length === 0) {
      return;
    }

    const contents =
      campaign.localeVariantContentJson === null
        ? []
        : yield* decodeLocaleVariantContentJson(
            campaign.localeVariantContentJson
          ).pipe(Effect.orDie);

    const htmlByLocale = new Map<RecipientLocale, string>();

    for (const content of contents) {
      htmlByLocale.set(content.locale, content.html);
    }

    const variants = new Map<RecipientLocale, CampaignBatchVariantContent>();

    for (const summary of summaries) {
      variants.set(summary.locale, {
        html: htmlByLocale.get(summary.locale) ?? campaign.html,
        preheader: summary.preheader,
        subject: summary.subject,
      });
    }

    return variants;
  });

const loadBatchAbVariants = (campaign: {
  readonly abTestJson: typeof campaigns.$inferSelect.abTestJson;
  readonly abVariantContentJson: typeof campaigns.$inferSelect.abVariantContentJson;
  readonly html: string;
}) =>
  Effect.gen(function* resolveAbVariants() {
    if (campaign.abTestJson === null) {
      return;
    }

    const abTest = yield* decodeAbTestSummaryJson(campaign.abTestJson).pipe(
      Effect.orDie
    );

    const extraContents =
      campaign.abVariantContentJson === null
        ? []
        : yield* decodeAbVariantContentJson(campaign.abVariantContentJson).pipe(
            Effect.orDie
          );

    const htmlByVariant = new Map<AbVariantId, string>();

    for (const extra of extraContents) {
      htmlByVariant.set(extra.id, extra.html);
    }

    const variants = new Map<AbVariantId, CampaignBatchVariantContent>();

    for (const variant of abTest.variants) {
      variants.set(variant.id, {
        html:
          abTest.axis === "content" && variant.id !== "A"
            ? (htmlByVariant.get(variant.id) ?? campaign.html)
            : campaign.html,
        preheader: variant.preheader,
        subject: variant.subject,
      });
    }

    return variants;
  });

const isWaitingOnAbEvaluation = (locked: {
  readonly abEvaluateAt: Date | null;
  readonly abTestJson: typeof campaigns.$inferSelect.abTestJson;
  readonly abWinnerVariantId: string | null;
}) =>
  locked.abTestJson !== null &&
  locked.abWinnerVariantId === null &&
  locked.abEvaluateAt !== null;

export const makeCampaignDispatchMethods = (deps: {
  readonly cipher: CredentialCipher["Service"];
  readonly db: EffectPgDatabase;
  readonly lookups: CampaignLookups;
  readonly random: SecureRandom.SecureRandom["Service"];
}) => {
  const { cipher, db, lookups, random } = deps;

  // WARNING: once a Campaign is `sending`, its `campaign_lists` and `campaign_segments` rows can never be modified (`update` requires `draft`); list-only Campaigns cache indefinitely while Segment Campaigns cache for 5s so live Segment edits still propagate while eliminating 3 metadata SELECTs + AST recompile per micro-batch.
  const sendingTargetCache = new Map<string, CachedTargetConfig>();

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

  const applyFallbackHashSuppressionChecks = (
    organization: OrganizationId,
    fallbackCheckRows: readonly {
      readonly contactId: ContactId;
      readonly email: string;
    }[],
    results: Map<ContactId, RecipientClaim>
  ) =>
    Effect.gen(function* checkHashedSuppressions() {
      const matched = yield* findSuppressedKeysByEmail(
        db,
        cipher,
        organization,
        fallbackCheckRows.map((entry) => ({
          email: entry.email,
          key: entry.contactId,
        }))
      );

      for (const cid of matched) {
        results.set(cid, "left");
      }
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

      let targetConfig: CachedTargetConfig;
      let cacheEntryToStore: CachedTargetConfig | null = null;

      // WARNING: the check before each micro-batch is about consent, and its failure says so; who a Campaign leaves out is fixed when it starts sending, so a Contact added to an excluded List or matching an excluded Segment partway through still gets it.
      if (cacheHit) {
        targetConfig = cached;
      } else {
        const loaded = yield* loadCampaignRecipientsConfig(
          db,
          organization,
          id,
          { applyExclusions: false }
        );

        targetConfig = {
          cachedAtMs: atMs,
          excludedListIds: loaded.excludedListIds,
          excludedSegments: loaded.excludedSegments,
          expiresAtMs:
            loaded.targetSegments.length === 0
              ? null
              : atMs + SEGMENT_TARGET_CACHE_TTL_MS,
          fieldsByKey: loaded.fieldsByKey,
          listIds: loaded.listIds,
          targetSegments: loaded.targetSegments,
        };
        cacheEntryToStore = targetConfig;
      }

      const consentQuery = campaignRecipientsSql({
        applyExclusions: false,
        candidateContactIds: sortedIds,
        excludedListIds: targetConfig.excludedListIds,
        excludedSegments: targetConfig.excludedSegments,
        fieldsByKey: targetConfig.fieldsByKey,
        listIds: targetConfig.listIds,
        organizationId: organization,
        targetSegments: targetConfig.targetSegments,
      });

      const sortedIdsParam = sql`${sql.param([...sortedIds])}::text[]`;

      // WARNING: locking `campaign_recipients` rows in deterministic `contact_id` order prevents deadlocks across concurrent deliveries of the same batch; the `update` waits for any in-flight claim to commit and finds it no longer queued, guaranteeing at-most-once delivery (ADR 0014). Using `coalesce(cr.organization_id, '')` and `status is not distinct from 'queued'` forces `campaign_recipients_pkey (campaign_id, contact_id)` over the partial active-batch index on unanalyzed tables while preserving Read Committed EvalPlanQual chain traversal when a concurrent Contact deletion updates `email = null` on the same row.
      const { rows } = yield* db.execute<{
        readonly claimed: boolean;
        readonly claimedEmail: string | null;
        readonly consents: boolean;
        readonly contactId: string;
        readonly needsHashCheck: boolean;
        readonly sending: boolean;
      }>(sql`
with campaign as (
select (c.status = 'sending' and o.suspended_at is null) as sending,
(c.ab_test_json is not null and c.ab_winner_variant_id is null) as ab_holdout_locked
from ${campaigns} c join ${organizations} o on o.id = c.organization_id
where c.id = ${id} and coalesce(c.organization_id, '') = ${organization}),
requested as (select req.contact_id from unnest(${sortedIdsParam}) as req(contact_id)),
lock_order as (
select cr.contact_id from ${campaignRecipients} cr
where cr.campaign_id = ${id} and cr.contact_id = any(${sortedIdsParam})
and coalesce(cr.organization_id, '') = ${organization} and cr.status is not distinct from 'queued'
and coalesce((select sending from campaign), false)
and (not coalesce((select ab_holdout_locked from campaign), false) or cr.ab_phase = 'test')
order by cr.contact_id asc for update of cr),
claimed as (
update ${campaignRecipients} as cr
set status = 'sending', claimed_at = ${DateTime.formatIso(at)}::timestamptz
from lock_order lo
where cr.campaign_id = ${id} and cr.contact_id = lo.contact_id and cr.contact_id = any(${sortedIdsParam})
and coalesce(cr.organization_id, '') = ${organization} and cr.status is not distinct from 'queued'
returning cr.contact_id, cr.email, cr.email_hash),
consenting as (select r.id as contact_id from (${consentQuery}) as r where r.id in (select contact_id from claimed))
select req.contact_id as "contactId",
coalesce((select sending from campaign), false) as sending,
(c.contact_id is not null) as claimed,
c.email as "claimedEmail",
(c.contact_id is not null and c.email is not null and c.email_hash is null and (ct.email_hash is null or lower(ct.email) is distinct from lower(c.email))) as "needsHashCheck",
(exists (select 1 from consenting cn where cn.contact_id = req.contact_id) and (c.email is null or (
not exists (select 1 from ${suppressions} s where s.organization_id = ${organization} and lower(s.email) = lower(c.email))
and (c.email_hash is null or not exists (select 1 from ${suppressions} s where s.organization_id = ${organization} and s.email_hash is not null and s.email_hash = c.email_hash))
and (c.email_hash is not null or ct.email_hash is null or lower(ct.email) is distinct from lower(c.email) or not exists (select 1 from ${suppressions} s where s.organization_id = ${organization} and s.email_hash is not null and s.email_hash = ct.email_hash))))) as consents
from requested req
left join claimed c on c.contact_id = req.contact_id
left join ${contacts} ct on ct.id = c.contact_id and coalesce(ct.organization_id, '') = ${organization}`);

      const isSending = rows[0]?.sending === true;

      if (isSending && cacheEntryToStore !== null) {
        if (sendingTargetCache.size >= MAX_CONSENT_LIST_CACHE_SIZE) {
          sendingTargetCache.clear();
        }

        sendingTargetCache.set(cacheKey, cacheEntryToStore);
      }

      const results = new Map<ContactId, RecipientClaim>();

      const fallbackCheckRows: {
        readonly contactId: ContactId;
        readonly email: string;
      }[] = [];

      for (const row of rows) {
        const cid = ContactIdSchema.make(row.contactId);

        if (!row.sending) {
          results.set(cid, "stopped");
        } else if (row.claimed) {
          if (row.consents) {
            results.set(cid, "consents");

            if (row.needsHashCheck && row.claimedEmail !== null) {
              fallbackCheckRows.push({
                contactId: cid,
                email: row.claimedEmail,
              });
            }
          } else {
            results.set(cid, "left");
          }
        } else {
          results.set(cid, "taken");
        }
      }

      yield* applyFallbackHashSuppressionChecks(
        organization,
        fallbackCheckRows,
        results
      );

      return results;
    });

  const applyRecordedSyncBounceSuppressions = (input: {
    readonly erasedSyncBounces: readonly {
      readonly emailHash: string;
      readonly syncBounce: "hard-bounce" | "soft-bounce";
    }[];
    readonly orgKey: Uint8Array | null;
    readonly organization: OrganizationId;
    readonly syncBounces: readonly RecordedSyncBounceRow[];
  }) =>
    Effect.gen(function* applySyncBounceSuppressions() {
      const hasHardBounce =
        input.syncBounces.some(
          (bounce) => bounce.syncBounce === "hard-bounce"
        ) ||
        input.erasedSyncBounces.some(
          (bounce) => bounce.syncBounce === "hard-bounce"
        );

      yield* suppressAddressesForFeedbackBatch(
        db,
        input.orgKey ??
          (yield* Effect.die(new Error("Missing suppression orgKey"))),
        random,
        input.organization,
        input.syncBounces.map((bounce) => ({
          email: bounce.email,
          kind: bounce.syncBounce,
        }))
      );

      yield* suppressErasedHashesForFeedbackBatch(
        db,
        random,
        input.organization,
        input.erasedSyncBounces.map((bounce) => ({
          emailHash: bounce.emailHash,
          kind: bounce.syncBounce,
        }))
      );

      return hasHardBounce;
    });

  const recordOutcomesBatchInOrg = (
    organization: OrganizationId,
    id: CampaignId,
    outcomes: readonly RecipientOutcome[]
  ) => {
    if (outcomes.length === 0) {
      return Effect.succeed({
        autoPaused: Option.none<AutoPausedCampaign>(),
        recordedSent: 0,
      });
    }

    const sortedOutcomes = sortOutcomesByContactId(outcomes);

    const hasSyncBounce = sortedOutcomes.some(
      (outcome) => "failed" in outcome && outcome.syncBounce !== undefined
    );

    const outcomeContactIds = [
      ...new Set(sortedOutcomes.map((outcome) => outcome.contactId)),
    ];

    const outcomeContactIdsParam = sql`${sql.param(outcomeContactIds)}::text[]`;

    const engagementContactIds = [
      ...new Set(
        sortedOutcomes
          .filter(
            (outcome) => "sent" in outcome || outcome.syncBounce !== undefined
          )
          .map((outcome) => outcome.contactId)
      ),
    ];

    const inlineIspTotals = sortedOutcomes.every(
      (outcome) =>
        outcome.mailboxProvider !== undefined ||
        (!("sent" in outcome) && outcome.syncBounce === undefined)
    );

    const outcomePayloadJson = JSON.stringify(
      toOutcomePayloadRows(sortedOutcomes)
    );

    // WARNING: lock order matches `ContactsLive.remove`, `DeliveryFeedbackLive.recordBatchInTx`, and `TrackingEventsLive.recordBatch` (`contacts` FOR KEY SHARE ascending -> `campaign_recipients` -> `campaign_totals` -> `campaign_isp_totals` ascending -> `contact_engagement` ascending -> `campaigns`), preventing AB-BA 40P01 deadlocks across concurrent batches, feedback, tracking, and deletes.
    const lockContactsForEngagement =
      engagementContactIds.length === 0
        ? Effect.void
        : db
            .execute(sql`
              select c.id
              from ${contacts} as c
              inner join jsonb_array_elements_text(${JSON.stringify(engagementContactIds)}::jsonb) as k(id)
                on c.id = k.id
              where c.organization_id = ${organization}
              order by c.id asc
              for key share of c
            `)
            .pipe(Effect.asVoid);

    const inlineIspTotalsCte = inlineIspTotals
      ? sql`,
    isp_deltas as (
      select
        case
          when r.email is null then 'other'
          else r.mailbox_provider
        end as mailbox_provider,
        (count(*) filter (where r.status = 'sent'))::int as sent,
        (count(*) filter (where r.sync_bounce is not null))::int as bounced,
        (count(*) filter (where r.sync_bounce is not null))::int as sync_bounced,
        (count(*) filter (where r.sync_bounce = 'hard-bounce'))::int as hard_bounced,
        (count(*) filter (where r.sync_bounce = 'soft-bounce'))::int as soft_bounced
      from recorded r
      where r.status = 'sent' or r.sync_bounce is not null
      group by 1
    ),
    isp_totals as (
      insert into ${campaignIspTotals} (
        organization_id,
        campaign_id,
        mailbox_provider,
        sent,
        bounced,
        sync_bounced,
        hard_bounced,
        soft_bounced
      )
      select
        ${organization},
        ${id},
        mailbox_provider,
        sent,
        bounced,
        sync_bounced,
        hard_bounced,
        soft_bounced
      from isp_deltas
      order by mailbox_provider asc
      on conflict (organization_id, campaign_id, mailbox_provider) do update
        set sent = ${campaignIspTotals}.sent + excluded.sent,
          bounced = ${campaignIspTotals}.bounced + excluded.bounced,
          sync_bounced = ${campaignIspTotals}.sync_bounced + excluded.sync_bounced,
          hard_bounced = ${campaignIspTotals}.hard_bounced + excluded.hard_bounced,
          soft_bounced = ${campaignIspTotals}.soft_bounced + excluded.soft_bounced,
          updated_at = now()
    )`
      : sql``;

    const ispOutcomesSelect = inlineIspTotals
      ? sql`'[]'::jsonb`
      : sql`(
        select coalesce(
          jsonb_agg(
            jsonb_build_object(
              'email', r.email,
              'status', r.status,
              'syncBounce', r.sync_bounce
            )
            order by r.contact_id asc
          ) filter (where r.status = 'sent' or r.sync_bounce is not null),
          '[]'::jsonb
        )
        from recorded r
      )`;

    const executeBulkWrite = db.execute<{
      readonly complained: number | null;
      readonly delta_sent: number;
      readonly erased_sync_bounces: readonly {
        readonly emailHash: string;
        readonly syncBounce: "hard-bounce" | "soft-bounce";
      }[];
      readonly hard_bounced: number | null;
      readonly isp_outcomes: readonly {
        readonly email: string | null;
        readonly status: string;
        readonly syncBounce: "hard-bounce" | "soft-bounce" | null;
      }[];
      readonly sent: number | null;
      readonly sync_bounced: number | null;
      readonly sync_bounces: readonly RecordedSyncBounceRow[];
    }>(sql`
    with outcome as (
      select
        o.contact_id,
        o.status,
        o.provider_message_id,
        o.failure_reason,
        o.failure_detail,
        o.sync_bounce,
        o.mailbox_provider,
        coalesce(o.open_tracking_enabled, true) as open_tracking_enabled,
        coalesce(o.click_tracking_enabled, true) as click_tracking_enabled
      from jsonb_to_recordset(${outcomePayloadJson}::jsonb) as o(
        contact_id text,
        status text,
        provider_message_id text,
        failure_reason text,
        failure_detail text,
        sync_bounce text,
        mailbox_provider text,
        open_tracking_enabled boolean,
        click_tracking_enabled boolean
      )
    ),
    recorded as (
      update ${campaignRecipients} as r
      set status = outcome.status,
        provider_message_id = outcome.provider_message_id,
        failure_reason = outcome.failure_reason,
        failure_detail = outcome.failure_detail,
        open_tracking_enabled = outcome.open_tracking_enabled,
        click_tracking_enabled = outcome.click_tracking_enabled,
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
      where r.campaign_id = ${id}
        and r.contact_id = outcome.contact_id
        and r.contact_id = any(${outcomeContactIdsParam})
        and coalesce(r.organization_id, '') = ${organization}
        and r.status is not distinct from 'sending'
      returning
        r.organization_id,
        r.campaign_id,
        r.contact_id,
        r.email,
        r.email_hash,
        r.status,
        r.provider_message_id,
        r.processed_at,
        r.open_tracking_enabled,
        r.click_tracking_enabled,
        outcome.sync_bounce,
        outcome.mailbox_provider
    ),
    campaign_tracking as (select track_opens, track_clicks from ${campaigns} where id = ${id} and coalesce(organization_id, '') = ${organization}),
    events as (
      insert into delivery_events (organization_id, campaign_id, contact_id, kind, provider_message_id)
      select organization_id, campaign_id, contact_id,
        case when status = 'sent' then 'sent' when sync_bounce = 'hard-bounce' then 'bounced' else 'soft-bounced' end,
        provider_message_id
      from recorded where status = 'sent' or sync_bounce is not null),
    deltas as (
      select (count(*) filter (where r.status = 'sent'))::int as delta_sent,
        (count(*) filter (where r.status = 'failed'))::int as delta_failed,
        (count(*) filter (where r.sync_bounce is not null))::int as delta_sync_bounced,
        (count(*) filter (where r.sync_bounce = 'hard-bounce'))::int as delta_hard_bounced,
        (count(*) filter (where r.sync_bounce = 'soft-bounce'))::int as delta_soft_bounced,
        (count(*) filter (where r.status = 'sent' and case when coalesce((select track_clicks from campaign_tracking), false) then r.click_tracking_enabled when coalesce((select track_opens from campaign_tracking), false) then r.open_tracking_enabled else true end))::int as delta_tracked_delivered,
        (count(*) filter (where r.status = 'sent' and ((coalesce((select track_opens from campaign_tracking), false) and not r.open_tracking_enabled) or (coalesce((select track_clicks from campaign_tracking), false) and not r.click_tracking_enabled))))::int as delta_untracked_delivered,
        count(*)::int as total_recorded
      from recorded r),
    totals as (
      insert into ${campaignTotals} (organization_id, campaign_id, sent, bounced, sync_bounced, hard_bounced, soft_bounced, tracked_delivered, untracked_delivered)
      select ${organization}, ${id}, delta_sent, delta_sync_bounced, delta_sync_bounced, delta_hard_bounced, delta_soft_bounced, delta_tracked_delivered, delta_untracked_delivered
      from deltas where delta_sent > 0 or delta_sync_bounced > 0
      on conflict (campaign_id) do update
        set sent = ${campaignTotals}.sent + excluded.sent, bounced = ${campaignTotals}.bounced + excluded.bounced,
          sync_bounced = ${campaignTotals}.sync_bounced + excluded.sync_bounced, hard_bounced = ${campaignTotals}.hard_bounced + excluded.hard_bounced,
          soft_bounced = ${campaignTotals}.soft_bounced + excluded.soft_bounced,
          tracked_delivered = ${campaignTotals}.tracked_delivered + excluded.tracked_delivered,
          untracked_delivered = ${campaignTotals}.untracked_delivered + excluded.untracked_delivered, updated_at = now()
      returning sent, sync_bounced, hard_bounced, complained)${inlineIspTotalsCte},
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
        on c.id = r.contact_id
        and c.id = any(${outcomeContactIdsParam})
        and coalesce(c.organization_id, '') = r.organization_id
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
        warmup_day_sent = case
          when warmup_day is not null then warmup_day_sent + (select delta_sent from deltas)
          else warmup_day_sent
        end,
        updated_at = now()
      where id = ${id}
        and coalesce(organization_id, '') = ${organization}
        and (select total_recorded from deltas) > 0
        and (select count(*) from totals) >= 0
    )
    select
      coalesce((select delta_sent from deltas), 0)::int as delta_sent,
      t.sent,
      t.sync_bounced,
      t.hard_bounced,
      t.complained,
      ${ispOutcomesSelect} as isp_outcomes,
      (
        select coalesce(
          jsonb_agg(
            jsonb_build_object('email', r.email, 'syncBounce', r.sync_bounce)
            order by r.contact_id asc
          ) filter (where r.sync_bounce is not null and r.email is not null),
          '[]'::jsonb
        )
        from recorded r
      ) as sync_bounces,
      (
        select coalesce(
          jsonb_agg(
            jsonb_build_object('emailHash', r.email_hash, 'syncBounce', r.sync_bounce)
            order by r.contact_id asc
          ) filter (where r.sync_bounce is not null and r.email is null and r.email_hash is not null),
          '[]'::jsonb
        )
        from recorded r
      ) as erased_sync_bounces
    from (select 1) as anchor
    left join totals t on true
  `);

    return Effect.gen(function* recordBatchOuter() {
      const orgKey = hasSyncBounce
        ? yield* getOrCreateOrganizationSuppressionHashKey(
            db,
            cipher,
            random,
            organization
          )
        : null;

      return yield* db.transaction(() =>
        Effect.gen(function* recordBatchInTx() {
          yield* lockContactsForEngagement;

          const { rows } = yield* executeBulkWrite;
          const [row] = rows;
          const recordedSent = row?.delta_sent ?? 0;
          const totals = toTotalsRow(row);

          const ispOutcomes = row?.isp_outcomes ?? [];

          if (ispOutcomes.length > 0) {
            const ispDeltas = new Map<
              MailboxProvider,
              {
                bounced: number;
                hard_bounced: number;
                mailbox_provider: MailboxProvider;
                sent: number;
                soft_bounced: number;
                sync_bounced: number;
              }
            >();

            for (const item of ispOutcomes) {
              const provider = classifyMailboxProvider(item.email);
              let entry = ispDeltas.get(provider);

              if (entry === undefined) {
                entry = {
                  bounced: 0,
                  hard_bounced: 0,
                  mailbox_provider: provider,
                  sent: 0,
                  soft_bounced: 0,
                  sync_bounced: 0,
                };
                ispDeltas.set(provider, entry);
              }

              if (item.status === "sent") {
                entry.sent += 1;
              }

              if (item.syncBounce === "hard-bounce") {
                entry.bounced += 1;
                entry.sync_bounced += 1;
                entry.hard_bounced += 1;
              } else if (item.syncBounce === "soft-bounce") {
                entry.bounced += 1;
                entry.sync_bounced += 1;
                entry.soft_bounced += 1;
              }
            }

            const sortedIspDeltas = [...ispDeltas.values()].toSorted((a, b) =>
              a.mailbox_provider < b.mailbox_provider ? -1 : 1
            );

            yield* db.execute(sql`
            insert into ${campaignIspTotals} (
              organization_id,
              campaign_id,
              mailbox_provider,
              sent,
              bounced,
              sync_bounced,
              hard_bounced,
              soft_bounced
            )
            select
              ${organization},
              ${id},
              u.mailbox_provider,
              u.sent,
              u.bounced,
              u.sync_bounced,
              u.hard_bounced,
              u.soft_bounced
            from jsonb_to_recordset(${JSON.stringify(sortedIspDeltas)}::jsonb) as u(
              mailbox_provider text,
              sent int,
              bounced int,
              sync_bounced int,
              hard_bounced int,
              soft_bounced int
            )
            order by u.mailbox_provider asc
            on conflict (organization_id, campaign_id, mailbox_provider) do update
              set sent = ${campaignIspTotals}.sent + excluded.sent,
                bounced = ${campaignIspTotals}.bounced + excluded.bounced,
                sync_bounced = ${campaignIspTotals}.sync_bounced + excluded.sync_bounced,
                hard_bounced = ${campaignIspTotals}.hard_bounced + excluded.hard_bounced,
                soft_bounced = ${campaignIspTotals}.soft_bounced + excluded.soft_bounced,
                updated_at = now()
          `);
          }

          const hasHardBounce = hasSyncBounce
            ? yield* applyRecordedSyncBounceSuppressions({
                erasedSyncBounces: row?.erased_sync_bounces ?? [],
                orgKey,
                organization,
                syncBounces: row?.sync_bounces ?? [],
              })
            : false;

          if (
            totals === undefined ||
            (!hasHardBounce &&
              totals.hard_bounced === 0 &&
              totals.complained === 0)
          ) {
            return {
              autoPaused: Option.none<AutoPausedCampaign>(),
              recordedSent,
            };
          }

          return {
            autoPaused: yield* tryAutoPauseCampaign(organization, id, totals),
            recordedSent,
          };
        })
      );
    });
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
    queuedBatch: (id, batch) =>
      Effect.gen(function* queuedBatch() {
        const organization = yield* currentOrganizationId;

        const [campaign] = yield* db
          .select({
            abTestJson: campaigns.abTestJson,
            abVariantContentJson: campaigns.abVariantContentJson,
            abWinnerVariantId: campaigns.abWinnerVariantId,
            defaultLocale: campaigns.defaultLocale,
            fromEmail: campaigns.fromEmail,
            fromName: campaigns.fromName,
            html: campaigns.html,
            legalFooter: organizations.legalFooter,
            localeVariantContentJson: campaigns.localeVariantContentJson,
            localeVariantsJson: campaigns.localeVariantsJson,
            organizationName: organizations.name,
            postalAddress: organizations.postalAddress,
            preheader: campaigns.preheader,
            providerConnectionId: campaigns.providerConnectionId,
            publicPagesDomain: organizations.publicPagesDomain,
            publicPagesDomainVerifiedAt:
              organizations.publicPagesDomainVerifiedAt,
            replyTo: campaigns.replyTo,
            status: campaigns.status,
            subject: campaigns.subject,
            trackClicks: campaigns.trackClicks,
            trackingDomain: organizations.trackingDomain,
            trackingDomainVerifiedAt: organizations.trackingDomainVerifiedAt,
            trackingPrivacyProfile: organizations.trackingPrivacyProfile,
            trackOpens: campaigns.trackOpens,
            utmConfig: campaigns.utmConfig,
          })
          .from(campaigns)
          .innerJoin(
            organizations,
            eq(organizations.id, campaigns.organizationId)
          )
          .where(inOrganization(organization, id));

        if (campaign === undefined || campaign.fromEmail === null) {
          return Option.none();
        }

        const status = yield* decodeCampaignStatus(campaign.status);

        const includedLists = yield* db
          .select({
            listId: campaignLists.listId,
            name: lists.name,
          })
          .from(campaignLists)
          .innerJoin(
            lists,
            and(
              eq(lists.organizationId, campaignLists.organizationId),
              eq(lists.id, campaignLists.listId)
            )
          )
          .where(
            and(
              eq(campaignLists.organizationId, organization),
              eq(campaignLists.campaignId, id),
              eq(campaignLists.excluded, false)
            )
          )
          .orderBy(asc(campaignLists.listId))
          .limit(2);

        let listIdScope: string | null = null;
        let listIdName: string | null = campaign.organizationName;

        const [primaryList] = includedLists;

        if (primaryList === undefined) {
          const includedSegments = yield* db
            .select({
              name: segments.name,
              segmentId: campaignSegments.segmentId,
            })
            .from(campaignSegments)
            .innerJoin(
              segments,
              and(
                eq(segments.organizationId, campaignSegments.organizationId),
                eq(segments.id, campaignSegments.segmentId)
              )
            )
            .where(
              and(
                eq(campaignSegments.organizationId, organization),
                eq(campaignSegments.campaignId, id),
                eq(campaignSegments.excluded, false)
              )
            )
            .orderBy(asc(campaignSegments.segmentId))
            .limit(2);

          const [primarySegment] = includedSegments;

          if (primarySegment !== undefined) {
            listIdScope = primarySegment.segmentId;
            listIdName =
              includedSegments.length === 1
                ? primarySegment.name
                : campaign.organizationName;
          }
        } else {
          listIdScope = primaryList.listId;
          listIdName =
            includedLists.length === 1
              ? primaryList.name
              : campaign.organizationName;
        }

        const utmConfig =
          campaign.utmConfig === null
            ? null
            : yield* decodeUtmConfig(campaign.utmConfig).pipe(Effect.orDie);

        const winnerVariantId = decodeAbVariantId(campaign.abWinnerVariantId);
        const abVariants = yield* loadBatchAbVariants(campaign);
        const localeVariants = yield* loadBatchLocaleVariants(campaign);
        const defaultLocale = resolveRecipientLocale(campaign.defaultLocale);

        const baseBatch = {
          abVariants,
          defaultLocale,
          from: {
            email: campaign.fromEmail,
            name: normalizeSenderName(campaign.fromName),
          },
          html: campaign.html,
          legalFooter: campaign.legalFooter,
          listIdName,
          listIdScope,
          localeVariants,
          organizationName: campaign.organizationName,
          postalAddress: campaign.postalAddress,
          preheader: campaign.preheader,
          providerConnectionId:
            campaign.providerConnectionId === null
              ? null
              : ProviderConnectionIdSchema.make(campaign.providerConnectionId),
          publicPagesDomain: campaign.publicPagesDomain,
          publicPagesDomainVerifiedAt:
            campaign.publicPagesDomainVerifiedAt === null
              ? null
              : DateTime.fromDateUnsafe(campaign.publicPagesDomainVerifiedAt),
          recipientLocale: defaultLocale,
          replyTo: campaign.replyTo,
          status,
          subject: campaign.subject,
          trackClicks: campaign.trackClicks,
          trackingDomain: campaign.trackingDomain,
          trackingDomainVerifiedAt:
            campaign.trackingDomainVerifiedAt === null
              ? null
              : DateTime.fromDateUnsafe(campaign.trackingDomainVerifiedAt),
          trackingPrivacyProfile:
            campaign.trackingPrivacyProfile === "strict_default_off"
              ? ("strict_default_off" as const)
              : ("standard" as const),
          trackOpens: campaign.trackOpens,
          utmConfig,
        };

        if (status !== "sending") {
          return Option.some({
            ...baseBatch,
            recipients: [],
          });
        }

        const rawRecipients = yield* db
          .select({
            abPhase: campaignRecipients.abPhase,
            abVariantId: campaignRecipients.abVariantId,
            clickProfilingAllowed: contacts.clickProfilingAllowed,
            contactId: campaignRecipients.contactId,
            contactLocale: contacts.locale,
            email: campaignRecipients.email,
            openPixelAllowed: contacts.openPixelAllowed,
            resolvedLocale: campaignRecipients.resolvedLocale,
          })
          .from(campaignRecipients)
          .leftJoin(
            contacts,
            and(
              eq(contacts.organizationId, campaignRecipients.organizationId),
              eq(contacts.id, campaignRecipients.contactId)
            )
          )
          .where(
            and(
              eq(campaignRecipients.organizationId, organization),
              eq(campaignRecipients.campaignId, id),
              eq(campaignRecipients.batch, batch),
              eq(campaignRecipients.status, "queued")
            )
          )
          .orderBy(asc(campaignRecipients.contactId));

        const recipients = rawRecipients.filter(
          (recipient) =>
            !(
              campaign.abTestJson !== null &&
              winnerVariantId === null &&
              recipient.abPhase === "holdout"
            )
        );

        const anyVariantNeedsContactFields =
          (abVariants !== undefined &&
            [...abVariants.values()].some((variant) =>
              campaignNeedsContactFields(variant)
            )) ||
          (localeVariants !== undefined &&
            [...localeVariants.values()].some((variant) =>
              campaignNeedsContactFields(variant)
            ));

        const needsContactFields =
          recipients.length > 0 &&
          (campaignNeedsContactFields(campaign) ||
            anyVariantNeedsContactFields);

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

        const availableLocales =
          localeVariants === undefined ? [] : [...localeVariants.keys()];

        return Option.some({
          ...baseBatch,
          recipients: recipients.map((recipient) => ({
            abVariantId:
              recipient.abPhase === "holdout"
                ? winnerVariantId
                : decodeAbVariantId(recipient.abVariantId),
            clickProfilingAllowed: recipient.clickProfilingAllowed ?? null,
            contactId: ContactIdSchema.make(recipient.contactId),
            email: recipient.email,
            fields: fieldsByContact.get(recipient.contactId) ?? {},
            openPixelAllowed: recipient.openPixelAllowed ?? null,
            resolvedLocale: resolveQueuedRecipientLocale(
              availableLocales,
              defaultLocale,
              recipient.resolvedLocale,
              recipient.contactLocale
            ),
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

        const result = yield* recordOutcomesBatchInOrg(organization, id, [
          outcome,
        ]);

        return result.autoPaused;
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
      enqueueNextBatch,
      now,
      scheduleWarmupSlice,
      scheduleAbEvaluation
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

        const [finished] = yield* lookups.finishIfDone(organization, id);

        // WARNING: a recipient another delivery put back in the queue after this one read the batch is unfinished too; counting only claims would let this delivery succeed and leave them queued with no delivery left to send them. Checking `sample_size` here avoids opening a sample-evaluation transaction on non-sample Campaigns.
        const { rows } = yield* db.execute<{
          readonly pendingAbEval: boolean;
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
          ) as "pendingSampleEval",
          exists (
            select 1 from ${campaigns}
            where organization_id = ${organization}
              and id = ${id}
              and status = 'sending'
              and ab_test_json is not null
              and ab_winner_variant_id is null
              and ab_evaluate_at is null
          ) as "pendingAbEval"
      `);

        const unsettled = rows[0]?.unsettled === true;
        const pendingSampleEval = rows[0]?.pendingSampleEval === true;
        const pendingAbEval = rows[0]?.pendingAbEval === true;

        // WARNING: schedule the A/B test evaluation window atomically with setting `ab_evaluate_at` once all test-slice rows settle so concurrent test batches schedule `EvaluateCampaignAbTest` at most once (ADR 0017, ADR 0047).
        if (
          finished === undefined &&
          pendingAbEval &&
          scheduleAbEvaluation !== undefined
        ) {
          yield* db.transaction(() =>
            Effect.gen(function* maybeScheduleAbEval() {
              const [lockedAb] = yield* db
                .select({
                  abEvaluateAt: campaigns.abEvaluateAt,
                  abTestJson: campaigns.abTestJson,
                  abWinnerVariantId: campaigns.abWinnerVariantId,
                  status: campaigns.status,
                })
                .from(campaigns)
                .where(inOrganization(organization, id))
                .for("no key update");

              if (
                lockedAb === undefined ||
                lockedAb.status !== "sending" ||
                lockedAb.abTestJson === null ||
                lockedAb.abWinnerVariantId !== null ||
                lockedAb.abEvaluateAt !== null
              ) {
                return;
              }

              const [unsettledTest] = yield* db
                .select({ contactId: campaignRecipients.contactId })
                .from(campaignRecipients)
                .where(
                  and(
                    eq(campaignRecipients.organizationId, organization),
                    eq(campaignRecipients.campaignId, id),
                    eq(campaignRecipients.abPhase, "test"),
                    inArray(campaignRecipients.status, ["queued", "sending"])
                  )
                )
                .limit(1);

              if (unsettledTest !== undefined) {
                return;
              }

              const abTest = yield* decodeAbTestSummaryJson(
                lockedAb.abTestJson
              ).pipe(Effect.orDie);

              if (abTest.winningMetric !== "verified_human_ctr") {
                return;
              }

              const baseNow =
                now ??
                DateTime.subtractDuration(
                  sampleEvaluateAt,
                  Duration.minutes(SAMPLE_FIRST_WAIT_MINUTES)
                );

              const abEvalAt = DateTime.addDuration(
                baseNow,
                Duration.hours(abTest.evaluationWindowHours)
              );

              yield* db
                .update(campaigns)
                .set({
                  abEvaluateAt: DateTime.toDateUtc(abEvalAt),
                  updatedAt: sql`now()`,
                })
                .where(inOrganization(organization, id));

              yield* scheduleAbEvaluation(abEvalAt);
            })
          );
        }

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

        // WARNING: refill the sliding dispatch window atomically under row lock only once this batch has settled and while the Campaign is still `sending` (ADR 0027). When a progressive warm-up day finishes all batches up to its daily cap, schedule the next day's slice once inside this same lock.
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
                  abEvaluateAt: campaigns.abEvaluateAt,
                  abTestJson: campaigns.abTestJson,
                  abWinnerVariantId: campaigns.abWinnerVariantId,
                  nextDispatchBatch: campaigns.nextDispatchBatch,
                  sampleEvaluateAt: campaigns.sampleEvaluateAt,
                  sampleEvaluatedAt: campaigns.sampleEvaluatedAt,
                  sampleSize: campaigns.sampleSize,
                  status: campaigns.status,
                  warmupDay: campaigns.warmupDay,
                  warmupNextSliceAt: campaigns.warmupNextSliceAt,
                  warmupRampJson: campaigns.warmupRampJson,
                })
                .from(campaigns)
                .where(inOrganization(organization, id))
                .for("no key update");

              if (
                locked === undefined ||
                locked.status !== "sending" ||
                isWaitingOnSampleOrWarmupHold(locked) ||
                isWaitingOnAbEvaluation(locked)
              ) {
                return;
              }

              const abTestOnly =
                locked.abTestJson !== null && locked.abWinnerVariantId === null;

              const sampleOnly =
                locked.sampleSize !== null && locked.sampleEvaluatedAt === null;

              const { dayMaxBatch, warmupRamp } =
                yield* resolveLockedWarmupDayCap({
                  sampleOnly,
                  sampleSize: locked.sampleSize,
                  warmupDay: locked.warmupDay,
                  warmupRampJson:
                    locked.warmupRampJson === null
                      ? null
                      : Schema.decodeUnknownSync(Schema.Json)(
                          locked.warmupRampJson
                        ),
                });

              const [next] = yield* db
                .select({ batch: campaignRecipients.batch })
                .from(campaignRecipients)
                .where(
                  and(
                    eq(campaignRecipients.organizationId, organization),
                    eq(campaignRecipients.campaignId, id),
                    gte(campaignRecipients.batch, locked.nextDispatchBatch),
                    inArray(campaignRecipients.status, ["queued", "sending"]),
                    abTestOnly
                      ? eq(campaignRecipients.abPhase, "test")
                      : undefined,
                    sampleOnly
                      ? eq(campaignRecipients.isSample, true)
                      : undefined,
                    dayMaxBatch === null
                      ? undefined
                      : lte(campaignRecipients.batch, dayMaxBatch)
                  )
                )
                .orderBy(asc(campaignRecipients.batch))
                .limit(1);

              if (next !== undefined) {
                yield* db
                  .update(campaigns)
                  .set({
                    nextDispatchBatch: next.batch + 1,
                    updatedAt: sql`now()`,
                  })
                  .where(inOrganization(organization, id));

                yield* enqueueNextBatch(next.batch);

                return;
              }

              if (
                warmupRamp !== null &&
                locked.warmupDay !== null &&
                dayMaxBatch !== null &&
                scheduleWarmupSlice !== undefined
              ) {
                const baseNow =
                  now ??
                  DateTime.subtractDuration(
                    sampleEvaluateAt,
                    Duration.minutes(SAMPLE_FIRST_WAIT_MINUTES)
                  );

                yield* maybeScheduleNextWarmupSlice({
                  baseNow,
                  campaignId: id,
                  checkCurrentDayUnsettled: true,
                  dayMaxBatch,
                  db,
                  organization,
                  scheduleWarmupSlice,
                  warmupDay: locked.warmupDay,
                  warmupRamp,
                });
              }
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
      dispatchWindowSize,
      now,
      scheduleWarmupSlice,
      pauseInsteadOfDispatch
    ) =>
      Effect.gen(function* evaluateCampaignSample() {
        const organization = yield* currentOrganizationId;

        const outcome = yield* db
          .transaction(() =>
            Effect.gen(function* evaluateCampaignSampleTx() {
              const windowSize =
                dispatchWindowSize ?? CAMPAIGN_DISPATCH_WINDOW_SIZE;

              const [org] = yield* db
                .select({ suspendedAt: organizations.suspendedAt })
                .from(organizations)
                .where(eq(organizations.id, organization))
                .for("share")
                .pipe(Effect.orDie);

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
                  warmupDay: campaigns.warmupDay,
                  warmupRampJson: campaigns.warmupRampJson,
                })
                .from(campaigns)
                .where(inOrganization(organization, id))
                .for("no key update")
                .pipe(Effect.orDie);

              if (!isWaitingOnSampleEvaluation(campaign, evaluateAt)) {
                return {
                  autoPaused: Option.none<AutoPausedCampaign>(),
                  finished: false,
                };
              }

              if (pauseInsteadOfDispatch === true) {
                if (
                  campaign.recipientsSent + campaign.recipientsFailed <
                  campaign.recipientsTotal
                ) {
                  yield* db
                    .update(campaigns)
                    .set({
                      pauseDetail: null,
                      pauseReason: "manual",
                      status: "paused",
                      updatedAt: sql`now()`,
                    })
                    .where(inOrganization(organization, id))
                    .pipe(Effect.orDie);
                }

                return {
                  autoPaused: Option.none<AutoPausedCampaign>(),
                  finished: false,
                };
              }

              if (org !== undefined && org.suspendedAt !== null) {
                return {
                  autoPaused: Option.none<AutoPausedCampaign>(),
                  finished: false,
                };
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

                return {
                  autoPaused: Option.some<AutoPausedCampaign>({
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
                  }),
                  finished: false,
                };
              }

              const { dayMaxBatch, warmupRamp } =
                yield* resolveLockedWarmupDayCap({
                  sampleOnly: false,
                  sampleSize: campaign.sampleSize,
                  warmupDay: campaign.warmupDay,
                  warmupRampJson:
                    campaign.warmupRampJson === null
                      ? null
                      : Schema.decodeUnknownSync(Schema.Json)(
                          campaign.warmupRampJson
                        ),
                });

              const remaining = yield* db
                .selectDistinct({ batch: campaignRecipients.batch })
                .from(campaignRecipients)
                .where(
                  and(
                    eq(campaignRecipients.organizationId, organization),
                    eq(campaignRecipients.campaignId, id),
                    inArray(campaignRecipients.status, ["queued", "sending"]),
                    dayMaxBatch === null
                      ? undefined
                      : lte(campaignRecipients.batch, dayMaxBatch)
                  )
                )
                .orderBy(asc(campaignRecipients.batch))
                .limit(windowSize)
                .pipe(Effect.orDie);

              const batches = remaining.map((row) => row.batch);
              const lastBatch = batches.at(-1);

              if (
                batches.length === 0 &&
                warmupRamp !== null &&
                campaign.warmupDay !== null &&
                dayMaxBatch !== null &&
                scheduleWarmupSlice !== undefined
              ) {
                const scheduledNext = yield* maybeScheduleNextWarmupSlice({
                  baseNow: now ?? evaluateAt,
                  campaignId: id,
                  checkCurrentDayUnsettled: false,
                  dayMaxBatch,
                  db,
                  markSampleEvaluated: true,
                  organization,
                  scheduleWarmupSlice,
                  warmupDay: campaign.warmupDay,
                  warmupRamp,
                });

                if (scheduledNext) {
                  return {
                    autoPaused: Option.none<AutoPausedCampaign>(),
                    finished: false,
                  };
                }
              }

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

              if (batches.length === 0) {
                const finishedRows = yield* lookups
                  .finishIfDone(organization, id, { deferListStamp: true })
                  .pipe(Effect.orDie);

                return {
                  autoPaused: Option.none<AutoPausedCampaign>(),
                  finished: finishedRows.length > 0,
                };
              }

              yield* enqueueRemainder(batches);

              return {
                autoPaused: Option.none<AutoPausedCampaign>(),
                finished: false,
              };
            })
          )
          .pipe(Effect.orDie);

        if (outcome.finished) {
          yield* lookups
            .stampListsLastSentAt(organization, id)
            .pipe(Effect.orDie);
        }

        return outcome.autoPaused;
      }),

    advanceWarmupDay: (
      id,
      expectedDay,
      sliceAt,
      enqueueNextDayBatches,
      dispatchWindowSize,
      pauseInsteadOfDispatch
    ) =>
      Effect.gen(function* advanceWarmup() {
        const organization = yield* currentOrganizationId;

        const outcome = yield* db
          .transaction(() =>
            Effect.gen(function* advanceWarmupTx() {
              const windowSize =
                dispatchWindowSize ?? CAMPAIGN_DISPATCH_WINDOW_SIZE;

              const [org] = yield* db
                .select({ suspendedAt: organizations.suspendedAt })
                .from(organizations)
                .where(eq(organizations.id, organization))
                .for("share")
                .pipe(Effect.orDie);

              const [campaign] = yield* db
                .select({
                  id: campaigns.id,
                  nextDispatchBatch: campaigns.nextDispatchBatch,
                  recipientsFailed: campaigns.recipientsFailed,
                  recipientsSent: campaigns.recipientsSent,
                  recipientsTotal: campaigns.recipientsTotal,
                  sampleSize: campaigns.sampleSize,
                  status: campaigns.status,
                  warmupDay: campaigns.warmupDay,
                  warmupNextSliceAt: campaigns.warmupNextSliceAt,
                  warmupRampJson: campaigns.warmupRampJson,
                })
                .from(campaigns)
                .where(inOrganization(organization, id))
                .for("no key update")
                .pipe(Effect.orDie);

              if (
                campaign === undefined ||
                campaign.status !== "sending" ||
                campaign.warmupRampJson === null ||
                campaign.warmupDay !== expectedDay ||
                campaign.warmupNextSliceAt === null ||
                campaign.warmupNextSliceAt.getTime() !==
                  DateTime.toEpochMillis(sliceAt)
              ) {
                return { finished: false };
              }

              if (pauseInsteadOfDispatch === true) {
                if (
                  campaign.recipientsSent + campaign.recipientsFailed <
                  campaign.recipientsTotal
                ) {
                  yield* db
                    .update(campaigns)
                    .set({
                      pauseDetail: null,
                      pauseReason: "manual",
                      status: "paused",
                      updatedAt: sql`now()`,
                    })
                    .where(inOrganization(organization, id))
                    .pipe(Effect.orDie);
                }

                return { finished: false };
              }

              if (org !== undefined && org.suspendedAt !== null) {
                return { finished: false };
              }

              const warmupRamp = yield* decodeWarmupRampJson(
                campaign.warmupRampJson
              ).pipe(Effect.orDie);

              const maxTargetDay = warmupRamp.dailyLimits.length + 1;
              let targetDay = expectedDay + 1;
              let batches: number[] = [];

              while (targetDay <= maxTargetDay) {
                const targetMaxBatch = warmupDayMaxBatch(
                  warmupRamp,
                  targetDay,
                  SEND_BATCH_SIZE,
                  campaign.sampleSize ?? 0
                );

                const found = yield* db
                  .selectDistinct({ batch: campaignRecipients.batch })
                  .from(campaignRecipients)
                  .where(
                    and(
                      eq(campaignRecipients.organizationId, organization),
                      eq(campaignRecipients.campaignId, id),
                      inArray(campaignRecipients.status, ["queued", "sending"]),
                      targetMaxBatch === null
                        ? undefined
                        : lte(campaignRecipients.batch, targetMaxBatch)
                    )
                  )
                  .orderBy(asc(campaignRecipients.batch))
                  .limit(windowSize)
                  .pipe(Effect.orDie);

                batches = found.map((row) => row.batch);

                if (batches.length > 0 || targetMaxBatch === null) {
                  break;
                }

                targetDay += 1;
              }

              const lastBatch = batches.at(-1);

              yield* db
                .update(campaigns)
                .set({
                  nextDispatchBatch:
                    lastBatch === undefined
                      ? campaign.nextDispatchBatch
                      : lastBatch + 1,
                  updatedAt: sql`now()`,
                  warmupDay: targetDay,
                  warmupDaySent: 0,
                  warmupNextSliceAt: null,
                })
                .where(inOrganization(organization, id))
                .pipe(Effect.orDie);

              if (batches.length === 0) {
                const finishedRows = yield* lookups
                  .finishIfDone(organization, id, { deferListStamp: true })
                  .pipe(Effect.orDie);

                return { finished: finishedRows.length > 0 };
              }

              yield* enqueueNextDayBatches(batches);

              return { finished: false };
            })
          )
          .pipe(Effect.orDie);

        if (outcome.finished) {
          yield* lookups
            .stampListsLastSentAt(organization, id)
            .pipe(Effect.orDie);
        }
      }),

    evaluateAbTest: (
      id,
      evaluateAt,
      enqueueHoldoutBatches,
      dispatchWindowSize,
      pauseInsteadOfDispatch
    ) =>
      Effect.gen(function* evaluateAb() {
        const organization = yield* currentOrganizationId;

        const outcome = yield* db
          .transaction(() =>
            Effect.gen(function* evaluateAbTx() {
              const windowSize =
                dispatchWindowSize ?? CAMPAIGN_DISPATCH_WINDOW_SIZE;

              const [org] = yield* db
                .select({ suspendedAt: organizations.suspendedAt })
                .from(organizations)
                .where(eq(organizations.id, organization))
                .for("share")
                .pipe(Effect.orDie);

              const [campaign] = yield* db
                .select({
                  abEvaluateAt: campaigns.abEvaluateAt,
                  abHoldoutCount: campaigns.abHoldoutCount,
                  abTestJson: campaigns.abTestJson,
                  abWinnerVariantId: campaigns.abWinnerVariantId,
                  id: campaigns.id,
                  nextDispatchBatch: campaigns.nextDispatchBatch,
                  recipientsFailed: campaigns.recipientsFailed,
                  recipientsSent: campaigns.recipientsSent,
                  recipientsTotal: campaigns.recipientsTotal,
                  status: campaigns.status,
                })
                .from(campaigns)
                .where(inOrganization(organization, id))
                .for("no key update")
                .pipe(Effect.orDie);

              if (
                campaign === undefined ||
                campaign.status !== "sending" ||
                campaign.abTestJson === null ||
                campaign.abWinnerVariantId !== null ||
                campaign.abEvaluateAt === null ||
                campaign.abEvaluateAt.getTime() !==
                  DateTime.toEpochMillis(evaluateAt)
              ) {
                return { finished: false };
              }

              if (pauseInsteadOfDispatch === true) {
                if (
                  campaign.recipientsSent + campaign.recipientsFailed <
                  campaign.recipientsTotal
                ) {
                  yield* db
                    .update(campaigns)
                    .set({
                      pauseDetail: null,
                      pauseReason: "manual",
                      status: "paused",
                      updatedAt: sql`now()`,
                    })
                    .where(inOrganization(organization, id))
                    .pipe(Effect.orDie);
                }

                return { finished: false };
              }

              if (org !== undefined && org.suspendedAt !== null) {
                return { finished: false };
              }

              const abTest = yield* decodeAbTestSummaryJson(
                campaign.abTestJson
              ).pipe(Effect.orDie);

              const metrics = yield* aggregateAbMetricsFromRecipients(
                db,
                organization,
                id,
                abTest,
                campaign.abHoldoutCount
              );

              const winner = selectAbTestWinner(metrics.tieBreakStats);

              const unfinished = yield* db
                .selectDistinct({ batch: campaignRecipients.batch })
                .from(campaignRecipients)
                .where(
                  and(
                    eq(campaignRecipients.organizationId, organization),
                    eq(campaignRecipients.campaignId, id),
                    gte(campaignRecipients.batch, campaign.nextDispatchBatch),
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
                  abWinnerSelectedAt: sql`now()`,
                  abWinnerSelectedBy: "auto",
                  abWinnerVariantId: winner,
                  nextDispatchBatch:
                    lastBatch === undefined
                      ? campaign.nextDispatchBatch
                      : lastBatch + 1,
                  updatedAt: sql`now()`,
                })
                .where(inOrganization(organization, id))
                .pipe(Effect.orDie);

              if (batches.length === 0) {
                const finishedRows = yield* lookups
                  .finishIfDone(organization, id, { deferListStamp: true })
                  .pipe(Effect.orDie);

                return { finished: finishedRows.length > 0 };
              }

              yield* enqueueHoldoutBatches(batches);

              return { finished: false };
            })
          )
          .pipe(Effect.orDie);

        if (outcome.finished) {
          yield* lookups
            .stampListsLastSentAt(organization, id)
            .pipe(Effect.orDie);
        }
      }),

    pickAbWinner: (id, variantId, enqueueBatches, dispatchWindowSize) =>
      Effect.gen(function* pickWinner() {
        const organization = yield* currentOrganizationId;

        const outcome = yield* db
          .transaction(() =>
            Effect.gen(function* pickWinnerTx() {
              const windowSize =
                dispatchWindowSize ?? CAMPAIGN_DISPATCH_WINDOW_SIZE;

              yield* requireNotSuspended(db, organization);

              const [locked] = yield* db
                .select({
                  abTestJson: campaigns.abTestJson,
                  abWinnerVariantId: campaigns.abWinnerVariantId,
                  id: campaigns.id,
                  nextDispatchBatch: campaigns.nextDispatchBatch,
                  status: campaigns.status,
                })
                .from(campaigns)
                .where(inOrganization(organization, id))
                .for("no key update")
                .pipe(Effect.orDie);

              if (locked === undefined) {
                return yield* new CampaignNotFound();
              }

              if (locked.abTestJson === null) {
                return yield* new CampaignNotAbTest();
              }

              if (locked.status !== "sending") {
                return yield* new CampaignNotSending();
              }

              if (locked.abWinnerVariantId !== null) {
                return yield* new CampaignAbWinnerAlreadySelected();
              }

              const abTest = yield* decodeAbTestSummaryJson(
                locked.abTestJson
              ).pipe(Effect.orDie);

              if (
                !abTest.variants.some((variant) => variant.id === variantId)
              ) {
                return yield* new CampaignAbVariantNotFound();
              }

              const unfinished = yield* db
                .selectDistinct({ batch: campaignRecipients.batch })
                .from(campaignRecipients)
                .where(
                  and(
                    eq(campaignRecipients.organizationId, organization),
                    eq(campaignRecipients.campaignId, id),
                    gte(campaignRecipients.batch, locked.nextDispatchBatch),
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
                  abWinnerSelectedBy: "manual",
                  abWinnerVariantId: variantId,
                  nextDispatchBatch:
                    lastBatch === undefined
                      ? locked.nextDispatchBatch
                      : lastBatch + 1,
                  updatedAt: sql`now()`,
                })
                .where(inOrganization(organization, id))
                .pipe(Effect.orDie);

              let finishedCampaign = false;

              if (batches.length === 0) {
                const finishedRows = yield* lookups
                  .finishIfDone(organization, id, { deferListStamp: true })
                  .pipe(Effect.orDie);

                finishedCampaign = finishedRows.length > 0;
              } else {
                yield* enqueueBatches(batches);
              }

              return {
                campaign: yield* lookups
                  .one(organization, id)
                  .pipe(Effect.orDie),
                finished: finishedCampaign,
              };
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
  } satisfies Pick<
    Campaigns["Service"],
    | "advanceWarmupDay"
    | "claim"
    | "claimBatch"
    | "evaluateAbTest"
    | "evaluateSample"
    | "pickAbWinner"
    | "putBack"
    | "putBackBatch"
    | "queuedBatch"
    | "recordOutcome"
    | "recordOutcomesBatch"
    | "settleBatch"
  >;
};
