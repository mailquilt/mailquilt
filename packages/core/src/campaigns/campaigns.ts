import { loadBlocksDocument } from "@mailquilt/core";
import type {
  AbTestAudienceTooSmall,
  AbVariantId,
  ArchiveSlugTaken,
  BrandKit,
  Campaign,
  CampaignAbVariantNotFound,
  CampaignArchiveUpdateInputValue,
  CampaignDeliveryIssuePage,
  CampaignDeliveryIssueType,
  CampaignDraft,
  CampaignId,
  CampaignLocaleVariantInputValue,
  CampaignNotFound,
  CampaignOverview,
  CampaignPage,
  CampaignPreflightRequest,
  CampaignPreviewRequest,
  CampaignRecipientCountQuery,
  CampaignReport,
  CampaignStatus,
  CampaignTestSendRequest,
  CampaignUpdateDraft,
  ContactFields,
  ContactId,
  ListNotFound,
  MailboxProvider,
  MissedScheduleReason,
  NoSubscribedContacts,
  OrganizationId,
  OrganizationSuspended,
  PickAbWinnerInput,
  PostalAddressRequired,
  ProviderConnectionId,
  RecipientLocale,
  ScheduleRequest,
  SegmentNotFound,
  SendFailureReason,
  Sender,
  TemplateDocumentValue,
  TemplateFormat,
  TrackingPrivacyProfile,
  UtmConfig,
} from "@repo/domain";
import {
  AB_TEST_DEFAULT_EVALUATION_HOURS,
  AB_TEST_DEFAULT_SAMPLE_PERCENT,
  AbTestClickTrackingRequired,
  analyzeEmailPreflight,
  applyUtmParametersToHtml,
  CampaignAbLocaleConflict,
  CampaignAbWinnerAlreadySelected,
  CampaignAudienceRequired,
  campaignHtmlBytes,
  CampaignNotAbTest,
  CampaignNotDraft,
  CampaignNotSending,
  CampaignPreview,
  CampaignRevisionConflict,
  CampaignSenderRequired,
  classifyMailboxProvider,
  countLockedRegions,
  DEFAULT_RECIPIENT_LOCALE,
  EmailPreflightReport,
  estimateDeliveredEmailSize,
  findUnresolvedSegmentReference,
  hasValidLocaleVariantKeys,
  InvalidSegmentDefinition,
  InvalidTemplateContent,
  LocalePreflightBreakdownEntry,
  LocalePreflightReadinessEntry,
  LockedRegionModificationNotAllowed,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_LOCALE_VARIANTS,
  MAX_TEMPLATE_CONTENT_BYTES,
  normalizePreheaderText,
  normalizeUtmConfig,
  postalAddressLine,
  ProviderConnectionNotFound,
  renderMarkdownEmailHtml,
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  resolveEffectiveTrackingConsent,
  resolveRecipientLocaleVariant,
  SAMPLE_FIRST_WAIT_MINUTES,
  ScheduleInPast,
  scheduledInstant,
  SendFailed,
  TemplateDocument,
  templateDocumentBytes,
  TEST_EMAIL_LIMIT,
  TestEmailSent,
  TrackingDomainRequired,
  validateLockedRegions,
  withFooterHtml,
  withFooterText,
  withPreheaderHtml,
} from "@repo/domain";
import {
  Cause,
  Context,
  DateTime,
  Duration,
  Effect,
  Option,
  Ref,
  Schema,
  Semaphore,
} from "effect";
import type { Types } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { verifySignupAddress } from "../address-checks/integrations.ts";
import { advanceAutomationRun } from "../automations/automations.ts";
import {
  isOrganizationBillingReadOnly,
  recordHostedAcceptedSends,
  requireCampaignVolumeAvailable,
  requireSoftBufferVolumeAvailable,
} from "../billing/billing.ts";
import { processContactImport } from "../contacts/contact-imports.ts";
import { Contacts } from "../contacts/contacts.ts";
import { Segments } from "../contacts/segments.ts";
import {
  isEmailCurrentlySuppressed,
  syncSesTenantSuppressions,
} from "../contacts/suppressions.ts";
import { notifyOwnersCampaignAutoPaused } from "../delivery/delivery-feedback.ts";
import type { AutoPausedCampaign } from "../delivery/delivery-feedback.ts";
import {
  EventRetention,
  eventRetentionCutoff,
} from "../delivery/event-retention.ts";
import { processProviderFeedback } from "../delivery/provider-feedback-job.ts";
import {
  DeploymentMode,
  PublicPagesUrl,
  PublicUrl,
} from "../instance/instance-config.ts";
import { sendConfirmationEmail } from "../lists/confirmations.ts";
import { preferencesUrl } from "../lists/preferences-link.ts";
import type { ApprovalCommitGuard } from "../mcp/mcp-ports.ts";
import { scrubLogText } from "../observability/log-scrub.ts";
import {
  bucketCount,
  bucketDurationMs,
  bucketLeadTimeMs,
  captureTelemetry,
  whenTelemetryEnabled,
} from "../observability/telemetry-port.ts";
import type { TelemetryProvider } from "../observability/telemetry-port.ts";
import {
  canBypassContentLocks,
  CurrentMembership,
} from "../organizations/current-membership.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import {
  Organizations,
  purgeTombstonedOrganization,
  requireOrganizationNotSuspended,
} from "../organizations/organizations.ts";
import {
  resolvePublicPagesOrigin,
  verifiedPublicPagesDomainOf,
} from "../organizations/public-pages-domain.ts";
import {
  deliverOutboundWebhook,
  enqueueOutboundWebhookEvent,
  OutboundWebhooks,
} from "../outbound-webhooks/outbound-webhooks.ts";
import { notifyCampaignDraftEdited } from "../proofing/proofing-port.ts";
import type { LettermintProvider } from "../providers/lettermint/lettermint-provider.ts";
import type { MailgunProvider } from "../providers/mailgun/mailgun-provider.ts";
import type { PostmarkProvider } from "../providers/postmark/postmark-provider.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import type {
  BatchSendItemResult,
  OutgoingEmail,
  SentEmail,
} from "../providers/provider-port.ts";
import {
  CREDENTIAL_RELOAD_WAIT_THRESHOLD,
  sendBatchThrough,
  sendingRateOf,
  sendThrough,
  supportsBatchSend,
} from "../providers/provider.ts";
import type { ProviderConnectionWithCredentials } from "../providers/provider.ts";
import type {
  RejectedRecipient,
  SendBounced,
  SyncBounceKind,
  SendDeferred,
} from "../providers/send-errors.ts";
import type { SendGridProvider } from "../providers/sendgrid/sendgrid-provider.ts";
import { pollSesAccountHealth } from "../providers/ses/ses-health.ts";
import type { SesProvider } from "../providers/ses/ses-provider.ts";
import { pollSmtpBounceMailbox } from "../providers/smtp/smtp-bounce-mailboxes.ts";
import {
  signSmtpFeedbackToken,
  SMTP_FEEDBACK_HEADER,
} from "../providers/smtp/smtp-feedback-token.ts";
import type { SmtpProvider } from "../providers/smtp/smtp-provider.ts";
import { buildSmtpBounceEnvelope } from "../providers/smtp/smtp-verp.ts";
import {
  enqueueProviderSuppressionSync,
  syncProviderSuppression,
} from "../providers/suppression-sync-service.ts";
import { asQueuedFor, Queue, QUEUE_RETRIES } from "../queue/queue.ts";
import type { QueueMessage } from "../queue/queue.ts";
import { Scheduler } from "../queue/scheduler.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";
import { requireReadySendingDomain } from "../sending-domains/sending-domains.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import { plainTextOf } from "../shared/plain-text.ts";
import {
  runSunsetPolicyForOrganization,
  SunsetPolicies,
} from "../sunset/sunset-policies.ts";
import { renderVisualDocument } from "../templates/synced-row.ts";
import { deliverTransactionalMessage } from "../transactional/transactional-messages.ts";
import { resolveCampaignDispatchLane } from "./campaign-dispatch-lane.ts";
import type { CampaignDispatchLane } from "./campaign-dispatch-lane.ts";
import {
  BatchDeferred,
  BatchStillSending,
  CampaignChanged,
} from "./campaign-errors.ts";
import {
  AdvanceCampaignWarmup,
  EvaluateCampaignAbTest,
  EvaluateCampaignSample,
  PrepareCampaignSnapshot,
  SendCampaignBatch,
  StartScheduledCampaign,
} from "./campaign-jobs.ts";
import {
  compileCampaignTemplate,
  renderCompiledCampaignEmail,
} from "./campaign-render.ts";
import { marketingHeaders, unsubscribeUrl } from "./unsubscribe.ts";

/** How many of a Campaign's recipients one queue message sends to. */
export const SEND_BATCH_SIZE = 100;

/** Maximum number of in-flight batch jobs kept queued per Campaign (ADR 0027). */
export const CAMPAIGN_DISPATCH_WINDOW_SIZE = 4;

/** Maximum number of in-flight batch jobs kept queued per hosted Scale-lane Campaign (ADR 0027). */
export const CAMPAIGN_SCALE_DISPATCH_WINDOW_SIZE = 12;

const campaignDispatchWindowSizeFor = (lane: CampaignDispatchLane) =>
  lane === "scale"
    ? CAMPAIGN_SCALE_DISPATCH_WINDOW_SIZE
    : CAMPAIGN_DISPATCH_WINDOW_SIZE;

/** How many expired `campaign_recipients` rows one maintenance chunk deletes. */
export const CAMPAIGN_RECIPIENT_PRUNE_BATCH_SIZE = 5000;

/** Maximum chunks deleted per daily maintenance run (200 × 5,000 = 1,000,000 rows). */
export const CAMPAIGN_RECIPIENT_PRUNE_MAX_CHUNKS = 200;

/** Optional chunking overrides for `Campaigns.pruneExpiredRecipients`. */
export interface PruneExpiredRecipientsOptions {
  readonly chunkSize?: number | undefined;
  readonly maxChunks?: number | undefined;
}

/** Outcome of one bounded daily `campaign_recipients` retention pass. */
export interface PrunedCampaignRecipientsResult {
  readonly deleted: number;
  readonly reachedLimit: boolean;
}

/** Which page of Campaigns to list (ADR 0008). */
export interface CampaignFilter {
  readonly after?: CampaignId | undefined;
  readonly before?: CampaignId | undefined;
  readonly search?: string | undefined;
}

/** Which category and page of Campaign delivery issues to list (ADR 0008). */
export interface CampaignDeliveryIssueFilter {
  readonly after?: ContactId;
  readonly before?: ContactId;
  readonly type: CampaignDeliveryIssueType;
}

interface QueuedRecipient {
  readonly abVariantId?: AbVariantId | null | undefined;
  readonly clickProfilingAllowed: boolean | null;
  readonly contactId: ContactId;
  readonly email: string | null;
  readonly fields: ContactFields;
  readonly openPixelAllowed: boolean | null;
  readonly resolvedLocale?: RecipientLocale | null | undefined;
}

interface DeliverableRecipient extends QueuedRecipient {
  readonly email: string;
}

export interface CampaignBatchVariantContent {
  readonly html: string;
  readonly preheader: string | null;
  readonly subject: string;
}

/** What one queue message sends: the Campaign's content, status, and its recipients in that batch still queued. */
export interface CampaignBatch {
  readonly abVariants?:
    | ReadonlyMap<AbVariantId, CampaignBatchVariantContent>
    | undefined;
  readonly defaultLocale?: RecipientLocale | undefined;
  readonly localeVariants?:
    | ReadonlyMap<RecipientLocale, CampaignBatchVariantContent>
    | undefined;
  readonly status: CampaignStatus;
  readonly subject: string;
  readonly preheader: string | null;
  readonly from: typeof Sender.Type;
  readonly replyTo: string | null;
  readonly html: string;
  readonly listIdName?: string | null | undefined;
  readonly listIdScope?: string | null | undefined;
  readonly organizationName: string;
  /** `null` only for a Campaign that started sending before Organizations had one. */
  readonly postalAddress: string | null;
  readonly legalFooter?: string | null | undefined;
  readonly recipientLocale?: RecipientLocale | undefined;
  readonly publicPagesDomain?: string | null | undefined;
  readonly publicPagesDomainVerifiedAt?: DateTime.Utc | null | undefined;
  readonly trackingDomain: string | null;
  readonly trackingDomainVerifiedAt: DateTime.Utc | null;
  readonly trackingPrivacyProfile?: TrackingPrivacyProfile | undefined;
  readonly trackOpens: boolean;
  readonly trackClicks: boolean;
  readonly utmConfig?: UtmConfig | null | undefined;
  readonly providerConnectionId: ProviderConnectionId | null;
  readonly recipients: readonly QueuedRecipient[];
}

/** Whether a delivery of a batch claimed a recipient, and whether they still consent (see `Campaigns.claim`). */
export type RecipientClaim = "consents" | "left" | "stopped" | "taken";

/** What the Provider did with the Campaign for one recipient. */
export type RecipientOutcome =
  | {
      readonly clickTrackingEnabled?: boolean | undefined;
      readonly contactId: ContactId;
      readonly mailboxProvider?: MailboxProvider | undefined;
      readonly openTrackingEnabled?: boolean | undefined;
      readonly sent: {
        readonly messageId: string;
        readonly rejectedRecipients?: readonly RejectedRecipient[];
      };
    }
  | {
      readonly clickTrackingEnabled?: boolean | undefined;
      readonly contactId: ContactId;
      readonly failed: SendFailed;
      readonly mailboxProvider?: MailboxProvider | undefined;
      readonly openTrackingEnabled?: boolean | undefined;
      readonly syncBounce?: SyncBounceKind;
    };

/**
 * The Campaign fields verified by `requireCampaignReadyToSend` before
 * `startSending` or `schedule` commits, compared atomically in the status
 * transition so no database lock is held during DNS lookups.
 */
export interface CheckedCampaignSend {
  readonly fromEmail: string;
  readonly trackOpens: boolean;
  readonly trackClicks: boolean;
}

/** Port: the Campaigns of the Organization the work acts in. */
export class Campaigns extends Context.Service<
  Campaigns,
  {
    /**
     * How many Contacts a Campaign to `lists` would be sent to now, worked
     * out the same way `startSending` fixes them. Fails if the Organization
     * doesn't have one of the Lists.
     */
    readonly countRecipients: (
      lists: typeof CampaignRecipientCountQuery.Type
    ) => Effect.Effect<
      number,
      ListNotFound | SegmentNotFound,
      CurrentOrganization
    >;
    /**
     * Counts both eligible recipients and otherwise-eligible Contacts currently
     * excluded by an active Contact Snooze (`snoozed_until > now()`).
     */
    readonly countRecipientSummary?: (
      lists: typeof CampaignRecipientCountQuery.Type
    ) => Effect.Effect<
      { readonly recipients: number; readonly snoozedExcluded: number },
      ListNotFound | SegmentNotFound,
      CurrentOrganization
    >;
    /** Creates a draft. Fails if the Organization doesn't have its Lists, Segments, or Provider Connection. */
    readonly create: (
      draft: typeof CampaignDraft.Type
    ) => Effect.Effect<
      Campaign,
      ListNotFound | SegmentNotFound | ProviderConnectionNotFound,
      CurrentOrganization
    >;
    /** Replaces a draft's content, optionally enforcing `expectedRevision`. A Campaign that started sending can't change. */
    readonly update: (
      id: CampaignId,
      draft: typeof CampaignDraft.Type,
      expectedRevision?: number
    ) => Effect.Effect<
      Campaign,
      | CampaignNotFound
      | CampaignNotDraft
      | CampaignRevisionConflict
      | ListNotFound
      | SegmentNotFound
      | ProviderConnectionNotFound,
      CurrentOrganization
    >;
    /** Deletes a draft Campaign. Non-draft Campaigns can't be deleted. */
    readonly delete: (
      id: CampaignId
    ) => Effect.Effect<
      void,
      CampaignNotFound | CampaignNotDraft,
      CurrentOrganization
    >;
    /**
     * Copies any Campaign (regardless of status) into a new independent `draft`
     * in one transaction, appending `" (copy)"` to its subject within the
     * schema max length, clearing a deleted Provider Connection to `null`,
     * copying targeted and excluded Lists, and resetting schedule and delivery
     * fields.
     */
    readonly duplicate: (
      id: CampaignId
    ) => Effect.Effect<Campaign, CampaignNotFound, CurrentOrganization>;
    readonly get: (
      id: CampaignId
    ) => Effect.Effect<Campaign, CampaignNotFound, CurrentOrganization>;
    /** Delivery counts for one Campaign, stored separately from raw delivery events. */
    readonly report: (
      id: CampaignId
    ) => Effect.Effect<CampaignReport, CampaignNotFound, CurrentOrganization>;
    /** One page of recipients affected by a delivery issue for one Campaign. */
    readonly deliveryIssues: (
      id: CampaignId,
      filter: CampaignDeliveryIssueFilter
    ) => Effect.Effect<
      CampaignDeliveryIssuePage,
      CampaignNotFound,
      CurrentOrganization
    >;
    /** One page of Campaigns, newest first. */
    readonly page: (
      filter: CampaignFilter
    ) => Effect.Effect<CampaignPage, never, CurrentOrganization>;
    /** Organization-wide Campaign summary for the Home overview and onboarding progress. */
    readonly overview: () => Effect.Effect<
      CampaignOverview,
      never,
      CurrentOrganization
    >;
    /** Counts eligible recipients grouped by `contacts.locale` for preflight breakdown. */
    readonly localeAudienceCounts?: (
      id: CampaignId
    ) => Effect.Effect<
      readonly { readonly count: number; readonly locale: string | null }[],
      CampaignNotFound,
      CurrentOrganization
    >;
    /** Toggles public web archive publication and optional custom issue slug for a Campaign. */
    readonly updateArchive?: (
      id: CampaignId,
      input: CampaignArchiveUpdateInputValue
    ) => Effect.Effect<
      Campaign,
      CampaignNotFound | ArchiveSlugTaken,
      CurrentOrganization
    >;
    /**
     * Moves a draft to `sending`, or with `scheduledAt`, a Campaign
     * scheduled for that instant, only if `fromEmail`, `trackOpens`, and
     * `trackClicks` still match `checked`, and in the same transaction fixes
     * who it goes to: every Contact with a subscribed Subscription to any of
     * its Lists, none to a List it leaves out, no Opt-out and an address that
     * isn't Suppressed, once each, in one query, split into batches of
     * `batchSize`. `enqueue` is given the initial bounded window of batch
     * numbers (at most `CAMPAIGN_DISPATCH_WINDOW_SIZE`, ADR 0027) and runs
     * inside that transaction, so if it fails nothing changes. Fails with
     * `CampaignChanged` if the Campaign is still in the expected status but
     * one of its `checked` fields changed concurrently, or fails, changing
     * nothing, if the Campaign isn't a draft (or isn't scheduled for
     * `scheduledAt`), has no Provider Connection, its Organization has no
     * postal address, or there's no one to send it to. An address can be
     * changed but never removed, so it's still there when the batches go out.
     * A draft sent now loses any schedule it missed.
     */
    readonly startSending: <E = never>(
      id: CampaignId,
      batchSize: number,
      checked: CheckedCampaignSend,
      enqueue: (batches: readonly number[]) => Effect.Effect<void>,
      scheduledAt?: DateTime.Utc,
      dispatchWindowSize?: number,
      enqueuePrepare?: Effect.Effect<void>,
      approval?: ApprovalCommitGuard<Campaign, E>
    ) => Effect.Effect<
      Campaign,
      | AbTestAudienceTooSmall
      | AbTestClickTrackingRequired
      | CampaignAudienceRequired
      | CampaignChanged
      | CampaignNotFound
      | CampaignNotDraft
      | InvalidSegmentDefinition
      | OrganizationSuspended
      | ProviderConnectionNotFound
      | PostalAddressRequired
      | NoSubscribedContacts
      | E,
      CurrentOrganization
    >;
    /**
     * Snapshots one independent keyset chunk (up to `CAMPAIGN_SNAPSHOT_CHUNK_SIZE`
     * recipients) of a `preparing` Campaign, committing `recipients_total` and
     * cursor progress atomically. Enqueues `enqueueContinue` if more rows remain,
     * or flips `preparing` -> `sending` and calls `enqueueInitialBatches` once
     * snapshotting finishes. Returns `Some(campaign)` only on the single atomic
     * transition to `sending`.
     */
    readonly prepareSnapshotChunk: (
      id: CampaignId,
      batchSize: number,
      enqueueContinue: Effect.Effect<void>,
      enqueueInitialBatches: (
        batches: readonly number[]
      ) => Effect.Effect<void>,
      dispatchWindowSize?: number
    ) => Effect.Effect<Option.Option<Campaign>, never, CurrentOrganization>;
    /**
     * Makes a draft, or a scheduled Campaign, `scheduled` for `at` in
     * `timeZone`, only if `fromEmail`, `trackOpens`, and `trackClicks` still
     * match `checked`, after the checks `startSending` makes, in one
     * transaction that `schedule` joins, so if it fails nothing changes. Fails
     * with `CampaignChanged` if the Campaign is still a draft or scheduled but
     * one of its `checked` fields changed concurrently.
     */
    readonly schedule: <E = never>(
      id: CampaignId,
      at: DateTime.Utc,
      timeZone: string,
      checked: CheckedCampaignSend,
      schedule: Effect.Effect<void>,
      approval?: ApprovalCommitGuard<Campaign, E>
    ) => Effect.Effect<
      Campaign,
      | AbTestAudienceTooSmall
      | AbTestClickTrackingRequired
      | CampaignAudienceRequired
      | CampaignChanged
      | CampaignNotFound
      | CampaignNotDraft
      | InvalidSegmentDefinition
      | OrganizationSuspended
      | ProviderConnectionNotFound
      | PostalAddressRequired
      | NoSubscribedContacts
      | E,
      CurrentOrganization
    >;
    /** Makes a draft or scheduled Campaign a draft with no schedule. */
    readonly cancelSchedule: (
      id: CampaignId
    ) => Effect.Effect<
      Campaign,
      CampaignNotFound | CampaignNotDraft,
      CurrentOrganization
    >;
    /**
     * Makes a Campaign still scheduled for `at` a draft again, keeping its
     * schedule with why it was missed. Anything else is left as it is.
     */
    readonly missSchedule: (
      id: CampaignId,
      at: DateTime.Utc,
      reason: MissedScheduleReason
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /** Makes a sending Campaign `paused`; one already paused stays so. */
    readonly pause: (
      id: CampaignId,
      onPaused?: () => Effect.Effect<void>
    ) => Effect.Effect<
      Campaign,
      CampaignNotFound | CampaignNotSending,
      CurrentOrganization
    >;
    /**
     * Makes a paused Campaign `sending` again, and in the same transaction
     * gives `enqueue` every batch with a recipient still queued or claimed,
     * so if it fails nothing changes; with none, the Campaign is `sent`. One
     * already sending stays so, and nothing is queued.
     */
    readonly resume: (
      id: CampaignId,
      now: DateTime.Utc,
      enqueue: (batches: readonly number[]) => Effect.Effect<void>,
      dispatchWindowSize: number | undefined,
      scheduleSampleEvaluation: (at: DateTime.Utc) => Effect.Effect<void>,
      scheduleWarmupSlice?: (
        expectedDay: number,
        at: DateTime.Utc
      ) => Effect.Effect<void>,
      scheduleAbEvaluation?: (at: DateTime.Utc) => Effect.Effect<void>
    ) => Effect.Effect<
      Campaign,
      CampaignNotFound | CampaignNotSending | OrganizationSuspended,
      CurrentOrganization
    >;
    /** Makes a sending or paused Campaign `cancelled`; one already cancelled stays so. */
    readonly cancel: (
      id: CampaignId
    ) => Effect.Effect<
      Campaign,
      CampaignNotFound | CampaignNotSending,
      CurrentOrganization
    >;
    /** The Campaign's content and the recipients in `batch` still queued, or none if it doesn't exist. */
    readonly queuedBatch: (
      id: CampaignId,
      batch: number
    ) => Effect.Effect<
      Option.Option<CampaignBatch>,
      never,
      CurrentOrganization
    >;
    /**
     * Claims a recipient still queued for one delivery of its batch, at `at`,
     * so no other delivery sends to them: `"stopped"` if the Campaign isn't
     * sending, because it was paused or cancelled, and `"taken"` if they
     * aren't queued, because another delivery claimed them or they were
     * already recorded.
     * A claimed recipient `"consents"` while they're still subscribed to one
     * of the Lists the Campaign goes to, have no Opt-out and their address
     * isn't Suppressed, and has `"left"` otherwise. The Lists it leaves out
     * were applied when it started sending.
     */
    readonly claim: (
      id: CampaignId,
      contactId: ContactId,
      at: DateTime.Utc
    ) => Effect.Effect<RecipientClaim, never, CurrentOrganization>;
    /**
     * Claims up to `N` queued recipients and checks fresh consent, opt-out,
     * and suppression state for all of them in a single SQL statement.
     */
    readonly claimBatch: (
      id: CampaignId,
      contactIds: readonly ContactId[],
      at: DateTime.Utc
    ) => Effect.Effect<
      ReadonlyMap<ContactId, RecipientClaim>,
      never,
      CurrentOrganization
    >;
    /**
     * Records what happened to a recipient this delivery claimed, adds it to
     * the Campaign's counts and, for an email the Provider accepted, writes a
     * `sent` delivery event, in one statement. Returns `Some(autoPaused)` only
     * when a synchronous hard bounce atomically crossed the auto-pause
     * threshold.
     */
    readonly recordOutcome: (
      id: CampaignId,
      outcome: RecipientOutcome
    ) => Effect.Effect<
      Option.Option<AutoPausedCampaign>,
      never,
      CurrentOrganization
    >;
    /**
     * Records a completed micro-batch of recipient outcomes atomically in one
     * transaction, preserving `campaign_recipients` -> `campaign_totals` ->
     * `campaigns` lock ordering to prevent deadlocks with `DeliveryFeedback`.
     * Returns the newly recorded accepted send count alongside any triggered
     * auto-pause so callers never double-bill stale or cut-off rows.
     */
    readonly recordOutcomesBatch: (
      id: CampaignId,
      outcomes: readonly RecipientOutcome[]
    ) => Effect.Effect<
      {
        readonly autoPaused: Option.Option<AutoPausedCampaign>;
        readonly recordedSent: number;
      },
      never,
      CurrentOrganization
    >;
    /**
     * Puts a recipient this delivery claimed back in the queue, for the
     * batch's next delivery to try.
     */
    readonly putBack: (
      id: CampaignId,
      contactId: ContactId
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Puts a micro-batch of claimed recipients back in the queue in one
     * statement, for the batch's next delivery to try.
     */
    readonly putBackBatch: (
      id: CampaignId,
      contactIds: readonly ContactId[]
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Once a delivery of `batch` has tried everyone it could claim: records
     * as `cutOff` every recipient in it claimed before `claimedBefore` and
     * never recorded, whose delivery must have stopped, then, in a statement
     * of its own, marks the Campaign, sending or paused, `sent` once none of
     * its recipients are queued or claimed. When `enqueueNextBatch` is given
     * and the batch is settled while the Campaign is still `sending`,
     * atomically claims the next undispatched batch under row lock and
     * enqueues it in the same transaction (ADR 0027). Says whether any in the
     * batch are still unsettled: claimed by a delivery that may still be
     * sending to them, or queued, such as put back by another delivery after
     * this one read the batch.
     */
    readonly settleBatch: (
      id: CampaignId,
      batch: number,
      claimedBefore: DateTime.Utc,
      cutOff: SendFailed,
      sampleEvaluateAt: DateTime.Utc,
      scheduleSampleEvaluation: (at: DateTime.Utc) => Effect.Effect<void>,
      enqueueNextBatch?: (batch: number) => Effect.Effect<void>,
      now?: DateTime.Utc,
      scheduleWarmupSlice?: (
        expectedDay: number,
        at: DateTime.Utc
      ) => Effect.Effect<void>,
      scheduleAbEvaluation?: (at: DateTime.Utc) => Effect.Effect<void>
    ) => Effect.Effect<
      {
        readonly completed?: CompletedCampaignSummary | undefined;
        readonly unsettled: boolean;
      },
      never,
      CurrentOrganization
    >;
    /**
     * Evaluates a Sample-first Campaign after its 30-minute hold if it is
     * still `sending` and waiting on `evaluateAt`: dispatches the remaining
     * batches via `enqueueRemainder` when healthy, schedules the next warm-up
     * slice if the sample filled Day 1's cap, or atomically transitions
     * to `paused` (`sample-failed`) and returns the alert summary.
     */
    readonly evaluateSample: (
      id: CampaignId,
      evaluateAt: DateTime.Utc,
      enqueueRemainder: (batches: readonly number[]) => Effect.Effect<void>,
      dispatchWindowSize?: number,
      now?: DateTime.Utc,
      scheduleWarmupSlice?: (
        expectedDay: number,
        at: DateTime.Utc
      ) => Effect.Effect<void>,
      pauseInsteadOfDispatch?: boolean
    ) => Effect.Effect<
      Option.Option<AutoPausedCampaign>,
      never,
      CurrentOrganization
    >;
    /**
     * Advances a progressive warm-up Campaign from `expectedDay` to
     * `expectedDay + 1` once `sliceAt` is reached, dispatching the next day's
     * initial batch window under row lock. No-op when the Campaign is paused,
     * cancelled, completed, or already advanced past `(expectedDay, sliceAt)`.
     */
    readonly advanceWarmupDay: (
      id: CampaignId,
      expectedDay: number,
      sliceAt: DateTime.Utc,
      enqueueNextDayBatches: (
        batches: readonly number[]
      ) => Effect.Effect<void>,
      dispatchWindowSize?: number,
      pauseInsteadOfDispatch?: boolean
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Evaluates an A/B test Campaign after its wait window if it is still
     * `sending` with no winner selected and matching `evaluateAt`, picking the
     * winning variant by Verified Human CTR and enqueuing holdout batches.
     */
    readonly evaluateAbTest?: (
      id: CampaignId,
      evaluateAt: DateTime.Utc,
      enqueueHoldoutBatches: (
        batches: readonly number[]
      ) => Effect.Effect<void>,
      dispatchWindowSize?: number,
      pauseInsteadOfDispatch?: boolean
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Manually locks `variantId` as the immutable winning variant for a sending
     * A/B test Campaign and enqueues its holdout (and any remaining) batches.
     */
    readonly pickAbWinner?: (
      id: CampaignId,
      variantId: AbVariantId,
      enqueueBatches: (batches: readonly number[]) => Effect.Effect<void>,
      dispatchWindowSize?: number
    ) => Effect.Effect<
      Campaign,
      | CampaignNotFound
      | CampaignNotSending
      | CampaignNotAbTest
      | CampaignAbWinnerAlreadySelected
      | CampaignAbVariantNotFound
      | OrganizationSuspended,
      CurrentOrganization
    >;
    /**
     * Prunes per-recipient delivery rows in `campaign_recipients` belonging to
     * terminal (`sent` or `cancelled`) Campaigns finished strictly before
     * `before`, in bounded `FOR UPDATE SKIP LOCKED` chunks across all
     * Organizations while keeping `campaigns`, `campaign_totals`,
     * `campaign_link_clicks`, `contact_engagement`, `contacts`, and
     * `suppressions` intact.
     */
    readonly pruneExpiredRecipients: (
      before: DateTime.Utc,
      options?: PruneExpiredRecipientsOptions
    ) => Effect.Effect<PrunedCampaignRecipientsResult>;
  }
>()("@repo/core/Campaigns") {}

/** Summary returned by `settleBatch` only on the single atomic update that marks a Campaign `sent`. */
export interface CompletedCampaignSummary {
  readonly durationMs: number;
  readonly failed: number;
  readonly provider: TelemetryProvider | null;
  readonly sent: number;
}

const mapMissedScheduleReason = (reason: MissedScheduleReason) => {
  if (reason === "no-provider-connection") {
    return "provider_deleted" as const;
  }

  if (
    reason === "no-subscribed-contacts" ||
    reason === "ab-test-audience-too-small"
  ) {
    return "no_recipients" as const;
  }

  if (reason === "no-sending-domain" || reason === "sending-domain-not-ready") {
    return "domain_not_ready" as const;
  }

  if (reason === "organization-suspended") {
    return "organization_suspended" as const;
  }

  if (reason === "billing-read-only") {
    return "billing_read_only" as const;
  }

  if (reason === "plan-volume-limit-reached") {
    return "plan_volume_limit_reached" as const;
  }

  return "other" as const;
};

/** How many Contacts a Campaign to `lists` would be sent to now, plus how many otherwise-eligible Contacts are currently snoozed. */
export const countRecipients = (
  lists: typeof CampaignRecipientCountQuery.Type
) =>
  Effect.gen(function* countCampaignRecipients() {
    const campaigns = yield* Campaigns;

    if (
      Object.hasOwn(campaigns, "countRecipientSummary") &&
      campaigns.countRecipientSummary !== undefined
    ) {
      return yield* campaigns.countRecipientSummary(lists);
    }

    return {
      recipients: yield* campaigns.countRecipients(lists),
      snoozedExcluded: 0,
    };
  });

const requireTrackingDomainIfHosted = (
  trackOpens: boolean,
  trackClicks: boolean
) =>
  Effect.gen(function* checkTrackingDomain() {
    if (!trackOpens && !trackClicks) {
      return;
    }

    const { hosted } = yield* DeploymentMode;

    if (!hosted) {
      return;
    }

    const organizations = yield* Organizations;
    const trackingState = yield* organizations.trackingDomain;

    if (
      Option.isNone(trackingState) ||
      trackingState.value.domain === null ||
      trackingState.value.verifiedAt === null
    ) {
      return yield* new TrackingDomainRequired();
    }
  });

const MAX_SEND_CHECK_ATTEMPTS = 3;

const requireCampaignSender = (campaign: Pick<Campaign, "from">) =>
  campaign.from === null
    ? Effect.fail(new CampaignSenderRequired())
    : Effect.succeed(campaign.from);

const requireCampaignDeliveryReady = (
  campaign: Pick<Campaign, "from" | "trackClicks" | "trackOpens">
) =>
  Effect.gen(function* checkCampaignDeliveryReady() {
    const from = yield* requireCampaignSender(campaign);

    yield* requireOrganizationNotSuspended;
    yield* requireTrackingDomainIfHosted(
      campaign.trackOpens,
      campaign.trackClicks
    );
    yield* requireReadySendingDomain(from.email);

    return {
      fromEmail: from.email,
      trackClicks: campaign.trackClicks,
      trackOpens: campaign.trackOpens,
    } satisfies CheckedCampaignSend;
  });

const requireCampaignReadyToSend = (
  campaign: Pick<
    Campaign,
    | "abTest"
    | "excludedSegmentIds"
    | "from"
    | "listIds"
    | "localeVariants"
    | "segmentIds"
    | "trackClicks"
    | "trackOpens"
  >
) =>
  Effect.gen(function* checkCampaignReadyToSend() {
    if (campaign.abTest !== null && campaign.localeVariants.length > 0) {
      return yield* new CampaignAbLocaleConflict();
    }

    if (campaign.listIds.length === 0 && campaign.segmentIds.length === 0) {
      return yield* new CampaignAudienceRequired();
    }

    const referencedSegmentIds = [
      ...new Set([...campaign.segmentIds, ...campaign.excludedSegmentIds]),
    ];

    if (referencedSegmentIds.length > 0) {
      const segments = yield* Effect.serviceOption(Segments);

      if (Option.isSome(segments)) {
        for (const segmentId of referencedSegmentIds) {
          const segmentOption = yield* segments.value
            .get(segmentId)
            .pipe(Effect.option);

          if (Option.isSome(segmentOption)) {
            const unresolved = findUnresolvedSegmentReference(
              segmentOption.value.definition
            );

            if (unresolved !== null) {
              return yield* new InvalidSegmentDefinition({
                detail: unresolved,
              });
            }
          }
        }
      }
    }

    if (
      campaign.abTest !== null &&
      campaign.abTest.winningMetric === "verified_human_ctr" &&
      !campaign.trackClicks
    ) {
      return yield* new AbTestClickTrackingRequired();
    }

    return yield* requireCampaignDeliveryReady(campaign);
  });

interface CampaignBrandKitState {
  readonly brandKit: BrandKit | null;
  readonly name: string | null;
}

const EMPTY_BRAND_KIT_STATE: CampaignBrandKitState = {
  brandKit: null,
  name: null,
};

const loadOptionalCampaignBrandKit = Effect.gen(
  function* readOptionalCampaignBrandKit() {
    const organizations = yield* Effect.serviceOption(Organizations);

    if (
      Option.isNone(organizations) ||
      organizations.value.brandKitState === undefined
    ) {
      return EMPTY_BRAND_KIT_STATE;
    }

    const state = yield* organizations.value.brandKitState;

    return Option.match(state, {
      onNone: () => EMPTY_BRAND_KIT_STATE,
      onSome: (value) => value,
    });
  }
);

const loadOptionalOrganizationRecipientLocale = Effect.gen(
  function* readOptionalOrganizationRecipientLocale() {
    const organizations = yield* Effect.serviceOption(Organizations);
    const currentOrg = yield* Effect.serviceOption(CurrentOrganization);
    const membership = yield* Effect.serviceOption(CurrentMembership);

    if (
      Option.isNone(organizations) ||
      Option.isNone(currentOrg) ||
      Option.isNone(membership)
    ) {
      return DEFAULT_RECIPIENT_LOCALE;
    }

    const currentEffect = yield* Effect.try(
      () => organizations.value.current
    ).pipe(Effect.option);

    if (Option.isNone(currentEffect) || currentEffect.value === undefined) {
      return DEFAULT_RECIPIENT_LOCALE;
    }

    const org = yield* currentEffect.value.pipe(
      Effect.provideService(CurrentOrganization, currentOrg.value),
      Effect.provideService(CurrentMembership, membership.value),
      Effect.option,
      Effect.catchDefect(() => Effect.succeed(Option.none()))
    );

    return Option.match(org, {
      onNone: () => DEFAULT_RECIPIENT_LOCALE,
      onSome: (value) => value.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE,
    });
  }
);

const loadOptionalPublicPagesOrigin = Effect.map(
  Effect.serviceOption(PublicPagesUrl),
  Option.match({
    onNone: () => null,
    onSome: (url) => url.origin,
  })
);

const decodeCampaignDocument = Schema.decodeUnknownOption(TemplateDocument);

const ensureCampaignHtmlWithinLimit = (html: string) =>
  campaignHtmlBytes(html) > MAX_CAMPAIGN_HTML_BYTES
    ? Effect.fail(
        new InvalidTemplateContent({
          detail:
            "The rendered Markdown HTML is too large to save. Keep it under 256 KB.",
        })
      )
    : Effect.succeed(html);

const prepareVisualCampaignDraft = (
  draft: typeof CampaignDraft.Type,
  utmConfig: UtmConfig | null
) =>
  Effect.gen(function* normalizeVisualDraft() {
    if (draft.document === undefined || draft.document === null) {
      return yield* new InvalidTemplateContent({
        detail: "Visual campaigns require a Mailquilt editor document.",
      });
    }

    const loaded = loadBlocksDocument(draft.document);

    if (!loaded.ok) {
      return yield* new InvalidTemplateContent({
        detail: `Invalid Mailquilt editor document: ${loaded.reason}`,
      });
    }

    const decoded = decodeCampaignDocument(loaded.document);

    if (Option.isNone(decoded)) {
      return yield* new InvalidTemplateContent({
        detail: "Invalid Mailquilt editor document.",
      });
    }

    const document: TemplateDocumentValue = decoded.value;
    const html = draft.html ?? "";

    if (html === "") {
      return yield* new InvalidTemplateContent({
        detail: "Rendered email HTML cannot be empty.",
      });
    }

    if (campaignHtmlBytes(html) > MAX_CAMPAIGN_HTML_BYTES) {
      return yield* new InvalidTemplateContent({
        detail: "The HTML is too large to save. Keep it under 256 KB.",
      });
    }

    if (
      templateDocumentBytes(document) + campaignHtmlBytes(html) >
      MAX_TEMPLATE_CONTENT_BYTES
    ) {
      return yield* new InvalidTemplateContent({
        detail:
          "The visual campaign content is too large to save. Keep the combined document and HTML under 900 KB.",
      });
    }

    return {
      ...draft,
      document,
      format: "visual" as const,
      html,
      markdown: null,
      utmConfig,
    } satisfies typeof CampaignDraft.Type;
  });

const prepareVisualAbVariant = (
  variant: NonNullable<typeof CampaignDraft.Type.abTest>["variants"][number]
) =>
  Effect.gen(function* normalizeVisualVariant() {
    if (variant.document === undefined || variant.document === null) {
      return yield* new InvalidTemplateContent({
        detail: "Visual campaigns require a Mailquilt editor document.",
      });
    }

    const loaded = loadBlocksDocument(variant.document);

    if (!loaded.ok) {
      return yield* new InvalidTemplateContent({
        detail: `Invalid Mailquilt editor document: ${loaded.reason}`,
      });
    }

    const decoded = decodeCampaignDocument(loaded.document);

    if (Option.isNone(decoded)) {
      return yield* new InvalidTemplateContent({
        detail: "Invalid Mailquilt editor document.",
      });
    }

    const document: TemplateDocumentValue = decoded.value;
    const html = variant.html ?? "";

    if (html === "") {
      return yield* new InvalidTemplateContent({
        detail: "Rendered email HTML cannot be empty.",
      });
    }

    if (campaignHtmlBytes(html) > MAX_CAMPAIGN_HTML_BYTES) {
      return yield* new InvalidTemplateContent({
        detail: "The HTML is too large to save. Keep it under 256 KB.",
      });
    }

    if (
      templateDocumentBytes(document) + campaignHtmlBytes(html) >
      MAX_TEMPLATE_CONTENT_BYTES
    ) {
      return yield* new InvalidTemplateContent({
        detail:
          "The visual campaign content is too large to save. Keep the combined document and HTML under 900 KB.",
      });
    }

    return {
      document,
      format: "visual" as const,
      html,
      id: variant.id,
      markdown: null,
      preheader: variant.preheader ?? null,
      subject: variant.subject,
    };
  });

const prepareContentAbVariant = <R>(
  variant: NonNullable<typeof CampaignDraft.Type.abTest>["variants"][number],
  getBrand: Effect.Effect<CampaignBrandKitState, never, R>
) =>
  Effect.gen(function* normalizeContentVariant() {
    const format = variant.format ?? "html";

    if (format === "visual") {
      return yield* prepareVisualAbVariant(variant);
    }

    if (
      format === "markdown" &&
      variant.markdown !== undefined &&
      variant.markdown !== null
    ) {
      const brand = yield* getBrand;
      const publicPagesOrigin = yield* loadOptionalPublicPagesOrigin;

      const html = yield* ensureCampaignHtmlWithinLimit(
        renderMarkdownEmailHtml(variant.markdown, {
          brandKit: brand.brandKit,
          organizationName: brand.name,
          publicPagesOrigin,
        })
      );

      return {
        document: null,
        format: "markdown" as const,
        html,
        id: variant.id,
        markdown: variant.markdown,
        preheader: variant.preheader ?? null,
        subject: variant.subject,
      };
    }

    const html = variant.html ?? "";

    if (html === "") {
      return yield* new InvalidTemplateContent({
        detail: "Rendered email HTML cannot be empty.",
      });
    }

    if (campaignHtmlBytes(html) > MAX_CAMPAIGN_HTML_BYTES) {
      return yield* new InvalidTemplateContent({
        detail: "The HTML is too large to save. Keep it under 256 KB.",
      });
    }

    return {
      document: null,
      format: "html" as const,
      html,
      id: variant.id,
      markdown: null,
      preheader: variant.preheader ?? null,
      subject: variant.subject,
    };
  });

const prepareAbTestDraft = <R>(
  draft: typeof CampaignDraft.Type,
  brandLoader: Effect.Effect<CampaignBrandKitState, never, R>
) =>
  Effect.gen(function* normalizeAbTest() {
    if (draft.abTest === undefined || draft.abTest === null) {
      return {
        abTest: draft.abTest,
        topContent: null,
        topPreheader: undefined,
        topSubject: undefined,
      };
    }

    const input = draft.abTest;
    const samplePercent = input.samplePercent ?? AB_TEST_DEFAULT_SAMPLE_PERCENT;

    const evaluationWindowHours =
      input.evaluationWindowHours ?? AB_TEST_DEFAULT_EVALUATION_HOURS;

    const winningMetric = input.winningMetric ?? "verified_human_ctr";

    if (input.axis === "subject_preheader") {
      const variants = input.variants.map((variant) => ({
        id: variant.id,
        preheader: variant.preheader ?? null,
        subject: variant.subject,
      }));

      const [variantA] = variants;

      return {
        abTest: {
          axis: "subject_preheader" as const,
          evaluationWindowHours,
          samplePercent,
          variants,
          winningMetric,
        },
        topContent: null,
        topPreheader: variantA?.preheader ?? null,
        topSubject: variantA?.subject,
      };
    }

    let cachedBrand: CampaignBrandKitState | undefined;

    const getBrand = Effect.gen(function* loadOnce() {
      if (cachedBrand === undefined) {
        cachedBrand = yield* brandLoader;
      }

      return cachedBrand;
    });

    const preparedVariants: {
      readonly document: TemplateDocumentValue | null;
      readonly format: "visual" | "html" | "markdown";
      readonly html: string;
      readonly id: AbVariantId;
      readonly markdown: string | null;
      readonly preheader: string | null;
      readonly subject: string;
    }[] = [];

    for (const variant of input.variants) {
      preparedVariants.push(yield* prepareContentAbVariant(variant, getBrand));
    }

    const [variantA] = preparedVariants;

    return {
      abTest: {
        axis: "content" as const,
        evaluationWindowHours,
        samplePercent,
        variants: preparedVariants,
        winningMetric,
      },
      topContent:
        variantA === undefined
          ? null
          : {
              document: variantA.document,
              format: variantA.format,
              html: variantA.html,
              markdown: variantA.markdown,
            },
      topPreheader: variantA?.preheader ?? null,
      topSubject: variantA?.subject,
    };
  });

const prepareLocaleVariantsDraft = (
  draft: typeof CampaignDraft.Type,
  format: "visual" | "html" | "markdown",
  defaultLocale: RecipientLocale
) =>
  Effect.gen(function* normalizeLocaleVariants() {
    const rawVariants = draft.localeVariants;

    if (rawVariants === undefined || rawVariants.length === 0) {
      return;
    }

    if (!hasValidLocaleVariantKeys(defaultLocale, rawVariants)) {
      return yield* new InvalidTemplateContent({
        detail: `Include at most ${MAX_LOCALE_VARIANTS} unique non-default locale variants.`,
      });
    }

    let brand: CampaignBrandKitState | undefined;
    let publicPagesOrigin: string | null = null;
    let loadedPublicPagesOrigin = false;
    const prepared: CampaignLocaleVariantInputValue[] = [];

    for (const variant of rawVariants) {
      if (format === "markdown") {
        if (variant.markdown === undefined || variant.markdown === null) {
          return yield* new InvalidTemplateContent({
            detail: `Locale "${variant.locale}" requires Markdown source.`,
          });
        }

        brand ??= yield* loadOptionalCampaignBrandKit;

        if (!loadedPublicPagesOrigin) {
          publicPagesOrigin = yield* loadOptionalPublicPagesOrigin;
          loadedPublicPagesOrigin = true;
        }

        const html = yield* ensureCampaignHtmlWithinLimit(
          renderMarkdownEmailHtml(variant.markdown, {
            brandKit: brand.brandKit,
            organizationName: brand.name,
            publicPagesOrigin,
          })
        );

        prepared.push({
          html,
          locale: variant.locale,
          markdown: variant.markdown,
          preheader: variant.preheader ?? null,
          subject: variant.subject,
        });
      } else {
        const html = yield* ensureCampaignHtmlWithinLimit(variant.html ?? "");

        if (html === "") {
          return yield* new InvalidTemplateContent({
            detail: `Locale "${variant.locale}" HTML cannot be empty.`,
          });
        }

        prepared.push({
          html,
          locale: variant.locale,
          markdown: null,
          preheader: variant.preheader ?? null,
          subject: variant.subject,
        });
      }
    }

    return prepared;
  });

const prepareCampaignDraft = (draft: typeof CampaignDraft.Type) =>
  Effect.gen(function* normalizeCampaignDraft() {
    const hasLocaleVariants =
      draft.localeVariants !== undefined && draft.localeVariants.length > 0;

    if (
      draft.abTest !== undefined &&
      draft.abTest !== null &&
      hasLocaleVariants
    ) {
      return yield* new CampaignAbLocaleConflict();
    }

    const abPrepared = yield* prepareAbTestDraft(
      draft,
      loadOptionalCampaignBrandKit
    );

    const utmConfig = normalizeUtmConfig(draft.utmConfig);

    const defaultLocale =
      draft.defaultLocale ??
      (hasLocaleVariants
        ? DEFAULT_RECIPIENT_LOCALE
        : yield* loadOptionalOrganizationRecipientLocale);

    if (abPrepared.topContent !== null) {
      const result: typeof CampaignDraft.Type = {
        ...draft,
        defaultLocale,
        document: abPrepared.topContent.document,
        format: abPrepared.topContent.format,
        html: abPrepared.topContent.html,
        markdown: abPrepared.topContent.markdown,
        preheader: abPrepared.topPreheader,
        subject: abPrepared.topSubject ?? draft.subject,
        utmConfig,
      };

      if (abPrepared.abTest !== undefined) {
        return { ...result, abTest: abPrepared.abTest };
      }

      return result;
    }

    const format = draft.format ?? "html";

    const preparedLocaleVariants = yield* prepareLocaleVariantsDraft(
      draft,
      format,
      defaultLocale
    );

    let syncedDraft: typeof CampaignDraft.Type = {
      ...draft,
      defaultLocale,
      subject: abPrepared.topSubject ?? draft.subject,
    };

    if (preparedLocaleVariants !== undefined) {
      syncedDraft = { ...syncedDraft, localeVariants: preparedLocaleVariants };
    }

    if (abPrepared.abTest !== undefined) {
      syncedDraft = { ...syncedDraft, abTest: abPrepared.abTest };
    }

    if (abPrepared.topPreheader !== undefined) {
      syncedDraft = { ...syncedDraft, preheader: abPrepared.topPreheader };
    }

    if (format === "visual") {
      return yield* prepareVisualCampaignDraft(syncedDraft, utmConfig);
    }

    if (
      format === "markdown" &&
      syncedDraft.markdown !== null &&
      syncedDraft.markdown !== undefined
    ) {
      const brand = yield* loadOptionalCampaignBrandKit;
      const publicPagesOrigin = yield* loadOptionalPublicPagesOrigin;

      const html = yield* ensureCampaignHtmlWithinLimit(
        renderMarkdownEmailHtml(syncedDraft.markdown, {
          brandKit: brand.brandKit,
          organizationName: brand.name,
          publicPagesOrigin,
        })
      );

      return {
        ...syncedDraft,
        document: null,
        format: "markdown" as const,
        html,
        markdown: syncedDraft.markdown,
        utmConfig,
      } satisfies typeof CampaignDraft.Type;
    }

    return {
      ...syncedDraft,
      document: null,
      format: "html" as const,
      markdown: null,
      utmConfig,
    } satisfies typeof CampaignDraft.Type;
  });

/** Creates a draft Campaign, recording whether it started from a Template for telemetry. */
export const createCampaignWithOrigin = (
  draft: typeof CampaignDraft.Type,
  origin: {
    readonly fromTemplate: boolean;
    readonly templateFormat: TemplateFormat | "none";
  }
) =>
  Effect.gen(function* createOrganizationCampaign() {
    yield* requireTrackingDomainIfHosted(
      draft.trackOpens ?? false,
      draft.trackClicks ?? false
    );
    const prepared = yield* prepareCampaignDraft(draft);
    const campaigns = yield* Campaigns;
    const { id: organizationId } = yield* CurrentOrganization;
    const created = yield* campaigns.create(prepared);

    yield* captureTelemetry({
      event: "campaign_created",
      organizationId,
      properties: {
        from_template: origin.fromTemplate,
        template_format: origin.templateFormat,
      },
    });

    return created;
  });

/** Creates a draft Campaign in the Organization this request acts in. */
export const createCampaign = (draft: typeof CampaignDraft.Type) =>
  createCampaignWithOrigin(draft, {
    fromTemplate: false,
    templateFormat: "none",
  });

const campaignLockedBaselineDocument = (
  existing: Campaign,
  storedVariants: readonly NonNullable<Campaign["abTest"]>["variants"][number][]
) => {
  if (countLockedRegions(existing.document) > 0) {
    return existing.document;
  }

  return (
    storedVariants.find((variant) => countLockedRegions(variant.document) > 0)
      ?.document ?? null
  );
};

const storedDocumentForVariant = (
  existing: Campaign,
  storedVariants: readonly NonNullable<
    Campaign["abTest"]
  >["variants"][number][],
  variantId: AbVariantId
) => {
  const storedVariant = storedVariants.find(
    (candidate) => candidate.id === variantId
  );

  if (
    storedVariant?.document !== undefined &&
    storedVariant.document !== null &&
    countLockedRegions(storedVariant.document) > 0
  ) {
    return storedVariant.document;
  }

  const fallbackLocked = campaignLockedBaselineDocument(
    existing,
    storedVariants
  );

  if (fallbackLocked !== null) {
    return fallbackLocked;
  }

  return (
    storedVariant?.document ?? (variantId === "A" ? existing.document : null)
  );
};

const validateCampaignLockedRegions = (
  existing: Campaign,
  prepared: typeof CampaignDraft.Type
) =>
  Effect.gen(function* verifyCampaignLocks() {
    const mainCheck = validateLockedRegions(
      existing.document,
      prepared.document ?? null
    );

    if (!mainCheck.ok) {
      return yield* new LockedRegionModificationNotAllowed({
        detail: mainCheck.detail,
        lockedRows: [...mainCheck.lockedRows],
      });
    }

    const storedVariants =
      existing.abTest?.axis === "content" ? existing.abTest.variants : [];

    const incomingVariants =
      prepared.abTest?.axis === "content" ? prepared.abTest.variants : [];

    if (incomingVariants.length === 0) {
      const variantABaseline = storedDocumentForVariant(
        existing,
        storedVariants,
        "A"
      );

      const singleCheck = validateLockedRegions(
        variantABaseline,
        prepared.document ?? null
      );

      if (!singleCheck.ok) {
        return yield* new LockedRegionModificationNotAllowed({
          detail: singleCheck.detail,
          lockedRows: [...singleCheck.lockedRows],
        });
      }

      return;
    }

    for (const incomingVariant of incomingVariants) {
      const variantCheck = validateLockedRegions(
        storedDocumentForVariant(existing, storedVariants, incomingVariant.id),
        incomingVariant.document ?? null
      );

      if (!variantCheck.ok) {
        return yield* new LockedRegionModificationNotAllowed({
          detail: variantCheck.detail,
          lockedRows: [...variantCheck.lockedRows],
        });
      }
    }
  });

const renderLockedSingleVisualCampaign = (
  prepared: typeof CampaignDraft.Type,
  document: NonNullable<(typeof CampaignDraft.Type)["document"]>
) =>
  Effect.gen(function* renderLockedSingle() {
    const rendered = yield* renderVisualDocument(document, {
      includeText: false,
    });

    const updated: typeof CampaignDraft.Type = {
      ...prepared,
      html: rendered.html,
    };

    if (prepared.localeVariants === undefined) {
      return updated;
    }

    const renderedLocaleVariants: CampaignLocaleVariantInputValue[] = [];

    for (const variant of prepared.localeVariants) {
      const variantRendered = yield* renderVisualDocument(document, {
        includeText: false,
        locale: variant.locale,
      });

      renderedLocaleVariants.push({
        ...variant,
        html: variantRendered.html,
      });
    }

    return {
      ...updated,
      localeVariants: renderedLocaleVariants,
    } satisfies typeof CampaignDraft.Type;
  });

const renderLockedCampaignVisualHtml = (
  existing: Campaign,
  prepared: typeof CampaignDraft.Type
) =>
  Effect.gen(function* compileLockedCampaignHtml() {
    const storedVariants =
      existing.abTest?.axis === "content" ? existing.abTest.variants : [];

    if (prepared.abTest?.axis === "content") {
      const renderedVariants: (typeof prepared.abTest.variants)[number][] = [];

      for (const variant of prepared.abTest.variants) {
        const storedDoc = storedDocumentForVariant(
          existing,
          storedVariants,
          variant.id
        );

        if (
          countLockedRegions(storedDoc) > 0 &&
          variant.format === "visual" &&
          variant.document !== undefined &&
          variant.document !== null
        ) {
          const rendered = yield* renderVisualDocument(variant.document, {
            includeText: false,
          });

          renderedVariants.push({ ...variant, html: rendered.html });
        } else {
          renderedVariants.push(variant);
        }
      }

      const [variantA] = renderedVariants;
      const nextHtml = variantA?.html ?? prepared.html;

      const updated: typeof CampaignDraft.Type = {
        ...prepared,
        abTest: {
          ...prepared.abTest,
          variants: renderedVariants,
        },
      };

      return nextHtml !== null && nextHtml !== undefined
        ? ({ ...updated, html: nextHtml } satisfies typeof CampaignDraft.Type)
        : updated;
    }

    if (
      countLockedRegions(
        campaignLockedBaselineDocument(existing, storedVariants)
      ) > 0 &&
      prepared.format === "visual" &&
      prepared.document !== undefined &&
      prepared.document !== null
    ) {
      return yield* renderLockedSingleVisualCampaign(
        prepared,
        prepared.document
      );
    }

    return prepared;
  });

const enforceCampaignLockedRegions = (
  existing: Campaign,
  prepared: typeof CampaignDraft.Type
) =>
  validateCampaignLockedRegions(existing, prepared).pipe(
    Effect.andThen(renderLockedCampaignVisualHtml(existing, prepared))
  );

/** Replaces a draft Campaign's content, optionally enforcing `expectedRevision`. */
export const updateCampaign = (
  id: CampaignId,
  draft: typeof CampaignUpdateDraft.Type
) =>
  Effect.gen(function* updateOrganizationCampaign() {
    yield* requireTrackingDomainIfHosted(
      draft.trackOpens ?? false,
      draft.trackClicks ?? false
    );
    const { expectedRevision, ...draftFields } = draft;
    let prepared = yield* prepareCampaignDraft(draftFields);
    const campaigns = yield* Campaigns;
    const canBypass = yield* canBypassContentLocks;
    let effectiveExpectedRevision = expectedRevision;

    if (!canBypass) {
      const existing = yield* campaigns.get(id);

      if (existing.status === "draft") {
        if (
          expectedRevision !== undefined &&
          existing.revision !== expectedRevision
        ) {
          return yield* new CampaignRevisionConflict({
            currentRevision: existing.revision,
            expectedRevision,
          });
        }

        effectiveExpectedRevision = expectedRevision ?? existing.revision;
        prepared = yield* enforceCampaignLockedRegions(existing, prepared);
      }
    }

    const updated = yield* campaigns.update(
      id,
      prepared,
      effectiveExpectedRevision
    );

    yield* notifyCampaignDraftEdited(updated, "edited");

    return updated;
  });

/** Deletes a draft Campaign in the Organization this request acts in. */
export const deleteCampaign = (id: CampaignId) =>
  Effect.gen(function* deleteOrganizationCampaign() {
    const campaigns = yield* Campaigns;

    return yield* campaigns.delete(id);
  });

/** Duplicates any Campaign in the Organization into a fresh independent draft. */
export const duplicateCampaign = (id: CampaignId) =>
  Effect.gen(function* duplicateOrganizationCampaign() {
    const campaigns = yield* Campaigns;
    const { id: organizationId } = yield* CurrentOrganization;
    const created = yield* campaigns.duplicate(id);

    yield* captureTelemetry({
      event: "campaign_created",
      organizationId,
      properties: {
        from_template: false,
        template_format: "none",
      },
    });

    return created;
  });

/** One Campaign in the Organization. */
export const getCampaign = (id: CampaignId) =>
  Effect.gen(function* getOrganizationCampaign() {
    const campaigns = yield* Campaigns;

    return yield* campaigns.get(id);
  });

/** One Campaign's delivery report, from stored Campaign totals. */
export const getCampaignReport = (id: CampaignId) =>
  Effect.gen(function* getOrganizationCampaignReport() {
    const campaigns = yield* Campaigns;

    return yield* campaigns.report(id);
  });

/** One page of recipients affected by a delivery issue for a Campaign. */
export const getCampaignDeliveryIssues = (
  id: CampaignId,
  filter: CampaignDeliveryIssueFilter
) =>
  Effect.gen(function* getOrganizationCampaignDeliveryIssues() {
    const campaigns = yield* Campaigns;

    return yield* campaigns.deliveryIssues(id, filter);
  });

/** One page of the Organization's Campaigns, newest first. */
export const listCampaigns = (filter: CampaignFilter) =>
  Effect.gen(function* listOrganizationCampaigns() {
    const campaigns = yield* Campaigns;

    return yield* campaigns.page(filter);
  });

/** Organization-wide Campaign summary for the Home overview and onboarding progress. */
export const getCampaignOverview = () =>
  Effect.gen(function* getOrganizationCampaignOverview() {
    const campaigns = yield* Campaigns;

    return yield* campaigns.overview();
  });

const PREVIEW_DEFAULT_EMAIL = "preview@example.com";

const TEST_EMAIL_RULE = {
  max: TEST_EMAIL_LIMIT.max,
  window: Duration.minutes(TEST_EMAIL_LIMIT.minutes),
};

const resolvePreviewContext = (
  request: {
    readonly contactId?: ContactId;
    readonly email?: string;
    readonly fields?: ContactFields;
  },
  defaultEmail: string
) =>
  Effect.gen(function* resolveContext() {
    if (request.contactId === undefined) {
      const contactLocale: RecipientLocale | null = null;

      return {
        contactLocale,
        email: request.email ?? defaultEmail,
        fields: request.fields ?? {},
      };
    }

    const contacts = yield* Contacts;
    const contact = yield* contacts.get(request.contactId);

    return {
      contactLocale: contact.locale,
      email: request.email ?? contact.email,
      fields: {
        ...contact.fields,
        ...request.fields,
      },
    };
  });

const resolveOptionalInternalOrigins = (organization: {
  readonly publicPagesDomain?: string | null | undefined;
  readonly publicPagesDomainVerifiedAt?: unknown;
  readonly trackingDomain?: string | null | undefined;
  readonly trackingDomainVerifiedAt?: unknown;
}) =>
  Effect.gen(function* buildPreviewInternalOrigins() {
    const publicUrl = yield* Effect.serviceOption(PublicUrl);
    const publicPagesUrl = yield* Effect.serviceOption(PublicPagesUrl);
    const origins = new Set<string>();

    if (Option.isSome(publicUrl)) {
      origins.add(publicUrl.value.origin);
    }

    if (Option.isSome(publicPagesUrl)) {
      origins.add(publicPagesUrl.value.origin);
    }

    if (
      organization.trackingDomain !== undefined &&
      organization.trackingDomain !== null &&
      organization.trackingDomainVerifiedAt !== undefined &&
      organization.trackingDomainVerifiedAt !== null
    ) {
      origins.add(`https://${organization.trackingDomain}`);
    }

    if (
      organization.publicPagesDomain !== undefined &&
      organization.publicPagesDomain !== null &&
      organization.publicPagesDomainVerifiedAt !== undefined &&
      organization.publicPagesDomainVerifiedAt !== null
    ) {
      origins.add(`https://${organization.publicPagesDomain}`);
    }

    return origins.size > 0 ? origins : undefined;
  });

const renderPreviewParts = (
  subjectTemplate: string,
  preheaderTemplate: string | null,
  htmlTemplate: string,
  context: {
    readonly email: string;
    readonly fields: ContactFields;
  },
  organization: {
    readonly legalFooter: string | null;
    readonly name: string;
    readonly postalAddress: string | null;
    readonly recipientLocale: RecipientLocale;
  },
  utmConfig?: UtmConfig | null,
  footerLocale?: RecipientLocale,
  internalOrigins?: ReadonlySet<string>
) => {
  const subject = renderMergeTagsSubject(subjectTemplate, context);

  const preheader =
    preheaderTemplate === null
      ? null
      : normalizePreheaderText(
          renderMergeTagsSubject(preheaderTemplate, context)
        );

  const mergedHtml = renderMergeTagsHtml(htmlTemplate, context);

  const bodyHtml = applyUtmParametersToHtml(
    mergedHtml,
    utmConfig,
    internalOrigins === undefined ? undefined : { internalOrigins }
  );

  const bodyText = plainTextOf(bodyHtml);

  const addressLine =
    organization.postalAddress === null
      ? null
      : postalAddressLine(organization.name, organization.postalAddress);

  const footer = {
    addressLine,
    legalFooter: organization.legalFooter,
    locale: footerLocale ?? organization.recipientLocale,
    preferencesUrl: null,
    unsubscribeUrl: null,
  };

  return {
    html: withPreheaderHtml(withFooterHtml(bodyHtml, footer), preheader),
    preheader,
    subject,
    text: withFooterText(bodyText, footer),
  };
};

const resolveCampaignVariantContent = (
  campaign: Pick<
    Campaign,
    | "abTest"
    | "defaultLocale"
    | "html"
    | "localeVariants"
    | "preheader"
    | "subject"
  >,
  variantId: AbVariantId | undefined,
  locale: RecipientLocale | undefined,
  contactLocale?: RecipientLocale | null
) => {
  if (variantId !== undefined && campaign.abTest !== null) {
    const found = campaign.abTest.variants.find(
      (variant) => variant.id === variantId
    );

    if (found !== undefined) {
      return {
        html: found.html ?? campaign.html,
        locale: campaign.defaultLocale,
        preheader: found.preheader,
        subject: found.subject,
      };
    }
  }

  const availableLocales = campaign.localeVariants.map((v) => v.locale);
  const hasVariants = availableLocales.length > 0;

  let resolvedLocale: RecipientLocale;

  if (locale !== undefined) {
    resolvedLocale = hasVariants
      ? resolveRecipientLocaleVariant(
          locale,
          campaign.defaultLocale,
          availableLocales
        ).locale
      : locale;
  } else if (
    hasVariants &&
    contactLocale !== undefined &&
    contactLocale !== null
  ) {
    resolvedLocale = resolveRecipientLocaleVariant(
      contactLocale,
      campaign.defaultLocale,
      availableLocales
    ).locale;
  } else {
    resolvedLocale = campaign.defaultLocale;
  }

  const matchedLocaleVariant = campaign.localeVariants.find(
    (variant) => variant.locale === resolvedLocale
  );

  if (matchedLocaleVariant !== undefined) {
    return {
      html: matchedLocaleVariant.html,
      locale: matchedLocaleVariant.locale,
      preheader: matchedLocaleVariant.preheader,
      subject: matchedLocaleVariant.subject,
    };
  }

  return {
    html: campaign.html,
    locale: resolvedLocale,
    preheader: campaign.preheader,
    subject: campaign.subject,
  };
};

const resolvePreviewHtml = (
  request: {
    readonly html?: string | undefined;
    readonly markdown?: string | null | undefined;
  },
  fallbackHtml: string,
  organization: {
    readonly brandKit: BrandKit | null;
    readonly name: string;
  }
) => {
  if (request.html !== undefined) {
    return Effect.succeed(request.html);
  }

  if (request.markdown !== undefined && request.markdown !== null) {
    const { markdown } = request;

    return loadOptionalPublicPagesOrigin.pipe(
      Effect.flatMap((publicPagesOrigin) =>
        ensureCampaignHtmlWithinLimit(
          renderMarkdownEmailHtml(markdown, {
            brandKit: organization.brandKit,
            organizationName: organization.name,
            publicPagesOrigin,
          })
        )
      )
    );
  }

  return Effect.succeed(fallbackHtml);
};

/**
 * Renders a Campaign preview with merge tags substituted (HTML-escaped in
 * `html`, raw in `text`, CR/LF-stripped in `subject` and `preheader`) and the
 * Campaign preheader and footer applied. Accepts optional sample/Contact data
 * and unsaved draft overrides.
 */
export const previewCampaign = (
  id: CampaignId,
  request: typeof CampaignPreviewRequest.Type
) =>
  Effect.gen(function* previewOrganizationCampaign() {
    const campaigns = yield* Campaigns;
    const organizations = yield* Organizations;

    const campaign = yield* campaigns.get(id);
    const organization = yield* organizations.current;

    const context = yield* resolvePreviewContext(
      request,
      PREVIEW_DEFAULT_EMAIL
    );

    const variantBase = resolveCampaignVariantContent(
      campaign,
      request.variantId,
      request.locale,
      context.contactLocale
    );

    const previewInternalOrigins =
      yield* resolveOptionalInternalOrigins(organization);

    const rendered = renderPreviewParts(
      request.subject ?? variantBase.subject,
      request.preheader === undefined
        ? variantBase.preheader
        : request.preheader,
      yield* resolvePreviewHtml(request, variantBase.html, organization),
      context,
      organization,
      campaign.utmConfig,
      variantBase.locale,
      previewInternalOrigins
    );

    return new CampaignPreview(rendered);
  });

const buildPreflightLocaleBreakdown = (
  defaultLocale: RecipientLocale,
  variantLocales: readonly RecipientLocale[],
  audienceBuckets: readonly {
    readonly count: number;
    readonly locale: string | null;
  }[]
) => {
  const orderedLocales: readonly RecipientLocale[] = [
    defaultLocale,
    ...variantLocales,
  ];

  const stats = new Map<
    RecipientLocale,
    {
      exactCount: number;
      fallbackCount: number;
      prefixCount: number;
      samplePrefixLocale: string | null;
      totalCount: number;
    }
  >(
    orderedLocales.map((locale) => [
      locale,
      {
        exactCount: 0,
        fallbackCount: 0,
        prefixCount: 0,
        samplePrefixLocale: null,
        totalCount: 0,
      },
    ])
  );

  for (const bucket of audienceBuckets) {
    const resolved = resolveRecipientLocaleVariant(
      bucket.locale,
      defaultLocale,
      variantLocales
    );

    const entry = stats.get(resolved.locale);

    if (entry === undefined) {
      continue;
    }

    entry.totalCount += bucket.count;

    if (resolved.matchKind === "exact") {
      entry.exactCount += bucket.count;
    } else if (resolved.matchKind === "prefix") {
      entry.prefixCount += bucket.count;

      if (entry.samplePrefixLocale === null && bucket.locale !== null) {
        entry.samplePrefixLocale = bucket.locale;
      }
    } else {
      entry.fallbackCount += bucket.count;
    }
  }

  return orderedLocales.map((locale) => {
    const entry = stats.get(locale);

    return new LocalePreflightBreakdownEntry({
      exactCount: entry?.exactCount ?? 0,
      fallbackCount: entry?.fallbackCount ?? 0,
      isDefault: locale === defaultLocale,
      locale,
      prefixCount: entry?.prefixCount ?? 0,
      samplePrefixLocale: entry?.samplePrefixLocale ?? null,
      totalCount: entry?.totalCount ?? 0,
    });
  });
};

/**
 * Runs deterministic, zero-external-fetch preflight checks (Gmail 102 KiB clip
 * size, link audit, image audit, spam heuristics, and Liquid syntax) against a
 * Campaign or unsaved draft overrides.
 */
export const preflightCampaign = (
  id: CampaignId,
  request: typeof CampaignPreflightRequest.Type
) =>
  Effect.gen(function* runCampaignPreflight() {
    const campaigns = yield* Campaigns;
    const organizations = yield* Organizations;
    const publicPages = yield* Effect.serviceOption(PublicPagesUrl);

    const campaign = yield* campaigns.get(id);
    const organization = yield* organizations.current;

    const variantBase = resolveCampaignVariantContent(
      campaign,
      request.variantId,
      request.locale
    );

    const html = yield* resolvePreviewHtml(
      request,
      variantBase.html,
      organization
    );

    const addressLine =
      organization.postalAddress === null
        ? null
        : postalAddressLine(organization.name, organization.postalAddress);

    const publicPagesOrigin = Option.isSome(publicPages)
      ? resolvePublicPagesOrigin(publicPages.value.origin, organization)
      : null;

    const trackingDomain =
      organization.trackingDomainVerifiedAt === null
        ? null
        : organization.trackingDomain;

    const trackClicks = request.trackClicks ?? campaign.trackClicks;
    const trackOpens = request.trackOpens ?? campaign.trackOpens;

    const report = analyzeEmailPreflight({
      addressLine,
      hasSystemUnsubscribeFooter: true,
      html,
      legalFooter: organization.legalFooter,
      locale: variantBase.locale,
      preheader:
        request.preheader === undefined
          ? variantBase.preheader
          : request.preheader,
      publicPagesOrigin,
      subject: request.subject ?? variantBase.subject,
      trackClicks,
      trackingDomain,
      trackOpens,
    });

    const snoozedExcluded =
      Object.hasOwn(campaigns, "countRecipientSummary") &&
      campaigns.countRecipientSummary !== undefined &&
      (campaign.listIds.length > 0 || campaign.segmentIds.length > 0)
        ? yield* campaigns
            .countRecipientSummary({
              excludedListIds: campaign.excludedListIds,
              excludedSegmentIds: campaign.excludedSegmentIds,
              listIds: campaign.listIds,
              segmentIds: campaign.segmentIds,
            })
            .pipe(
              Effect.map((summary) => summary.snoozedExcluded),
              Effect.orElseSucceed(() => 0)
            )
        : 0;

    if (campaign.localeVariants.length === 0) {
      return new EmailPreflightReport({
        ...report,
        snoozedExcluded,
      });
    }

    const audienceBuckets =
      campaigns.localeAudienceCounts === undefined
        ? []
        : yield* campaigns.localeAudienceCounts(id);

    const localeBreakdown = buildPreflightLocaleBreakdown(
      campaign.defaultLocale,
      campaign.localeVariants.map((variant) => variant.locale),
      audienceBuckets
    );

    const localeChecks: LocalePreflightReadinessEntry[] = [];

    const checkEntries: readonly {
      readonly html: string;
      readonly isDefault: boolean;
      readonly locale: RecipientLocale;
      readonly preheader: string | null;
      readonly subject: string;
    }[] = [
      {
        html: campaign.html,
        isDefault: true,
        locale: campaign.defaultLocale,
        preheader: campaign.preheader,
        subject: campaign.subject,
      },
      ...campaign.localeVariants.map((variant) => ({
        html: variant.html,
        isDefault: false,
        locale: variant.locale,
        preheader: variant.preheader,
        subject: variant.subject,
      })),
    ];

    for (const entry of checkEntries) {
      const size = estimateDeliveredEmailSize({
        addressLine,
        html: entry.html,
        legalFooter: organization.legalFooter,
        locale: entry.locale,
        preheader: entry.preheader,
        publicPagesOrigin,
        trackClicks,
        trackingDomain,
        trackOpens,
      });

      localeChecks.push(
        new LocalePreflightReadinessEntry({
          clipStatus: size.status,
          estimatedDeliveredBytes: size.totalBytes,
          hasSubject: entry.subject.trim().length > 0,
          htmlBytes: size.htmlBytes,
          isDefault: entry.isDefault,
          locale: entry.locale,
        })
      );
    }

    return new EmailPreflightReport({
      ...report,
      localeBreakdown,
      localeChecks,
      snoozedExcluded,
    });
  });

/**
 * Sends a test copy of a Campaign through the Campaign's configured Provider
 * Connection, defaulting `to` to the signed-in member's email address
 * (`CurrentUser.email`) when omitted. Enforces rate limits and Sending Domain
 * readiness without mutating Campaign status, recipients, or delivery totals.
 */
export const sendCampaignTest = (
  id: CampaignId,
  request: typeof CampaignTestSendRequest.Type
) =>
  Effect.gen(function* sendOrganizationCampaignTest() {
    yield* requireOrganizationNotSuspended;
    const user = yield* CurrentUser;

    yield* consumeRateLimit(`test-email:user:${user.id}`, TEST_EMAIL_RULE);

    const campaigns = yield* Campaigns;
    const connections = yield* ProviderConnections;
    const organizations = yield* Organizations;

    const recipient = request.to ?? user.email;
    const campaign = yield* campaigns.get(id);
    const context = yield* resolvePreviewContext(request, recipient);
    const from = yield* requireCampaignSender(campaign);

    yield* requireReadySendingDomain(from.email);

    if (campaign.providerConnectionId === null) {
      return yield* new ProviderConnectionNotFound();
    }

    const opened = yield* connections
      .withCredentials(campaign.providerConnectionId)
      .pipe(
        Effect.catchTag("CredentialsUnreadable", () =>
          Effect.fail(UNREADABLE_CREDENTIALS)
        )
      );

    const organization = yield* organizations.current;

    const variantBase = resolveCampaignVariantContent(
      campaign,
      request.variantId,
      request.locale,
      context.contactLocale
    );

    const testInternalOrigins =
      yield* resolveOptionalInternalOrigins(organization);

    const rendered = renderPreviewParts(
      request.subject ?? variantBase.subject,
      request.preheader === undefined
        ? variantBase.preheader
        : request.preheader,
      yield* resolvePreviewHtml(request, variantBase.html, organization),
      context,
      organization,
      campaign.utmConfig,
      variantBase.locale,
      testInternalOrigins
    );

    const subject = rendered.subject.startsWith("[Test]")
      ? rendered.subject
      : `[Test] ${rendered.subject}`;

    const email: Types.Mutable<OutgoingEmail> = {
      from,
      html: rendered.html,
      stream: "broadcast",
      subject,
      text: rendered.text,
      to: recipient,
    };

    if (campaign.replyTo !== null) {
      email.replyTo = campaign.replyTo;
    }

    const sent = yield* sendThrough(opened, email).pipe(
      Effect.tapError(() =>
        captureTelemetry({
          event: "campaign_test_sent",
          organizationId: organization.id,
          properties: {
            provider: opened.provider,
            succeeded: false,
          },
        })
      ),
      Effect.catchTags({
        SendBounced: ({ failed }) => Effect.fail(failed),
        SendDeferred: ({ failed }) => Effect.fail(failed),
      })
    );

    yield* captureTelemetry({
      event: "campaign_test_sent",
      organizationId: organization.id,
      properties: {
        provider: opened.provider,
        succeeded: true,
      },
    });

    return new TestEmailSent({ messageId: sent.messageId });
  });

const batchMessages = (
  organizationId: OrganizationId,
  campaignId: CampaignId,
  batches: readonly number[],
  lane: CampaignDispatchLane
) =>
  batches.map(
    (batch) =>
      new SendCampaignBatch({ batch, campaignId, lane, organizationId })
  );

/**
 * Schedules a draft or scheduled Campaign at an already-resolved UTC instant
 * and IANA time zone (used by MCP approvals so exact approved instants are
 * preserved without minute truncation or DST re-disambiguation).
 */
export const scheduleCampaignAtInstant = <E = never>(
  id: CampaignId,
  at: DateTime.Utc,
  timeZone: string,
  approval?: ApprovalCommitGuard<Campaign, E>
) =>
  Effect.gen(function* scheduleOrganizationCampaignAtInstant() {
    const campaigns = yield* Campaigns;
    const scheduler = yield* Scheduler;
    const organization = yield* CurrentOrganization;
    const now = yield* DateTime.now;

    if (!DateTime.isGreaterThan(at, now)) {
      return yield* new ScheduleInPast();
    }

    const maxAttempts = approval === undefined ? MAX_SEND_CHECK_ATTEMPTS : 1;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const campaign = yield* campaigns.get(id);

      if (campaign.status !== "draft" && campaign.status !== "scheduled") {
        return yield* new CampaignNotDraft();
      }

      if (approval !== undefined) {
        yield* approval.verifyDigest(campaign);
      }

      yield* requireCampaignVolumeAvailable;
      const checkedSend = yield* requireCampaignReadyToSend(campaign);

      const scheduled = yield* campaigns
        .schedule(
          id,
          at,
          timeZone,
          checkedSend,
          scheduler.schedule(
            new StartScheduledCampaign({
              at,
              campaignId: id,
              organizationId: organization.id,
            }),
            at
          ),
          approval
        )
        .pipe(
          Effect.map(Option.some),
          Effect.catchTag("CampaignChanged", () =>
            approval === undefined
              ? Effect.succeed(Option.none())
              : approval.onTargetChanged
          )
        );

      if (Option.isSome(scheduled)) {
        const scheduledCampaign = scheduled.value;

        yield* whenTelemetryEnabled(
          Effect.gen(function* recordCampaignScheduled() {
            const leadTimeMs = Math.max(
              0,
              DateTime.toEpochMillis(at) - DateTime.toEpochMillis(now)
            );

            const recipientCount = yield* campaigns
              .countRecipients({
                excludedListIds: scheduledCampaign.excludedListIds,
                excludedSegmentIds: scheduledCampaign.excludedSegmentIds,
                listIds: scheduledCampaign.listIds,
                segmentIds: scheduledCampaign.segmentIds,
              })
              .pipe(Effect.orElseSucceed(() => 0));

            yield* captureTelemetry({
              event: "campaign_scheduled",
              organizationId: organization.id,
              properties: {
                lead_time_bucket: bucketLeadTimeMs(leadTimeMs),
                recipient_bucket: bucketCount(recipientCount),
              },
            });
          })
        );

        return scheduledCampaign;
      }
    }

    return yield* new CampaignNotDraft();
  });

/**
 * Schedules a draft Campaign to start at a given time, or moves a scheduled
 * one. Fails with the same errors as `sendCampaign` now, sending domain
 * included, so a member learns now what would stop it.
 */
export const scheduleCampaign = <E = never>(
  id: CampaignId,
  request: typeof ScheduleRequest.Type,
  approval?: ApprovalCommitGuard<Campaign, E>
) =>
  Effect.gen(function* scheduleOrganizationCampaign() {
    const at = yield* scheduledInstant(request).pipe(
      Effect.fromOption,
      Effect.orDie
    );

    return yield* scheduleCampaignAtInstant(id, at, request.timeZone, approval);
  });

/**
 * Sends a draft Campaign now: checks its Sending Domain's DNS, then fixes
 * who it goes to and queues one message per batch of them, so the request
 * answers at once and the emails go out in the background.
 */
export const sendCampaign = <E = never>(
  id: CampaignId,
  approval?: ApprovalCommitGuard<Campaign, E>
) =>
  Effect.gen(function* sendOrganizationCampaign() {
    const campaigns = yield* Campaigns;
    const queue = yield* Queue;
    const organization = yield* CurrentOrganization;
    const lane = yield* resolveCampaignDispatchLane(organization.id);
    const dispatchWindowSize = campaignDispatchWindowSizeFor(lane);
    const maxAttempts = approval === undefined ? MAX_SEND_CHECK_ATTEMPTS : 1;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const campaign = yield* campaigns.get(id);

      if (campaign.status !== "draft") {
        return yield* new CampaignNotDraft();
      }

      if (approval !== undefined) {
        yield* approval.verifyDigest(campaign);
      }

      yield* requireCampaignVolumeAvailable;
      const checkedSend = yield* requireCampaignReadyToSend(campaign);

      const started = yield* campaigns
        .startSending(
          id,
          SEND_BATCH_SIZE,
          checkedSend,
          (batches) =>
            queue.enqueue(batchMessages(organization.id, id, batches, lane)),
          undefined,
          dispatchWindowSize,
          Effect.suspend(() =>
            queue.enqueue([
              new PrepareCampaignSnapshot({
                campaignId: id,
                lane,
                organizationId: organization.id,
              }),
            ])
          ),
          approval
        )
        .pipe(
          Effect.map(Option.some),
          Effect.catchTag("CampaignChanged", () =>
            approval === undefined
              ? Effect.succeed(Option.none())
              : approval.onTargetChanged
          )
        );

      if (Option.isSome(started)) {
        const startedCampaign = started.value;

        if (startedCampaign.status === "sending") {
          yield* whenTelemetryEnabled(
            Effect.gen(function* recordCampaignStarted() {
              const connections =
                yield* Effect.serviceOption(ProviderConnections);

              const provider = Option.isSome(connections)
                ? (yield* connections.value.all).find(
                    (item) => item.id === startedCampaign.providerConnectionId
                  )?.provider
                : undefined;

              if (provider !== undefined) {
                yield* captureTelemetry({
                  event: "campaign_started",
                  organizationId: organization.id,
                  properties: {
                    excluded_list_count: startedCampaign.excludedListIds.length,
                    mode: "immediate",
                    provider,
                    recipient_bucket: bucketCount(
                      startedCampaign.recipients.total
                    ),
                    target_list_count: startedCampaign.listIds.length,
                    tracking_enabled:
                      startedCampaign.trackOpens || startedCampaign.trackClicks,
                  },
                });
              }
            })
          );
        }

        return startedCampaign;
      }
    }

    return yield* new CampaignNotDraft();
  });

/** Makes a scheduled Campaign a draft again. */
export const cancelCampaignSchedule = (id: CampaignId) =>
  Effect.gen(function* cancelOrganizationCampaignSchedule() {
    const campaigns = yield* Campaigns;

    return yield* campaigns.cancelSchedule(id);
  });

/** Holds a sending Campaign's emails not yet sent, until it's resumed. */
export const pauseCampaign = (id: CampaignId) =>
  Effect.gen(function* pauseOrganizationCampaign() {
    const campaigns = yield* Campaigns;
    const { id: organizationId } = yield* CurrentOrganization;
    let transitioned = false;

    const paused = yield* campaigns.pause(id, () =>
      Effect.sync(() => {
        transitioned = true;
      })
    );

    if (transitioned) {
      yield* captureTelemetry({
        event: "campaign_interrupted",
        organizationId,
        properties: { action: "paused" },
      });

      yield* enqueueOutboundWebhookEvent("campaign.paused", {
        campaignId: paused.id,
        reason: "manual",
        subject: paused.subject,
      });
    }

    return paused;
  });

/** Sends a paused Campaign's emails not yet sent, queuing again each batch that has any. */
export const resumeCampaign = (id: CampaignId) =>
  Effect.gen(function* resumeOrganizationCampaign() {
    const campaigns = yield* Campaigns;
    const queue = yield* Queue;
    const scheduler = yield* Scheduler;
    const organization = yield* CurrentOrganization;
    const campaign = yield* campaigns.get(id);

    if (campaign.status === "sending") {
      return campaign;
    }

    if (campaign.status !== "paused") {
      return yield* new CampaignNotSending();
    }

    yield* requireCampaignDeliveryReady(campaign).pipe(
      Effect.catchTag("CampaignSenderRequired", (error) => Effect.die(error))
    );

    yield* requireCampaignVolumeAvailable;

    const now = yield* DateTime.now;

    const lane = yield* resolveCampaignDispatchLane(organization.id);
    const dispatchWindowSize = campaignDispatchWindowSizeFor(lane);

    const resumed = yield* campaigns.resume(
      id,
      now,
      (batches) =>
        queue.enqueue(batchMessages(organization.id, id, batches, lane)),
      dispatchWindowSize,
      (at) => {
        const message = new EvaluateCampaignSample({
          campaignId: id,
          evaluateAt: at,
          organizationId: organization.id,
        });

        return DateTime.isGreaterThan(at, now)
          ? scheduler.schedule(message, at)
          : queue.enqueue([message]);
      },
      (expectedDay, at) => {
        const message = new AdvanceCampaignWarmup({
          campaignId: id,
          expectedDay,
          organizationId: organization.id,
          sliceAt: at,
        });

        return DateTime.isGreaterThan(at, now)
          ? scheduler.schedule(message, at)
          : queue.enqueue([message]);
      },
      (at) => {
        const message = new EvaluateCampaignAbTest({
          campaignId: id,
          evaluateAt: at,
          organizationId: organization.id,
        });

        return DateTime.isGreaterThan(at, now)
          ? scheduler.schedule(message, at)
          : queue.enqueue([message]);
      }
    );

    yield* captureTelemetry({
      event: "campaign_interrupted",
      organizationId: organization.id,
      properties: { action: "resumed" },
    });

    return resumed;
  });

/** Stops a sending or paused Campaign for good: the emails it hadn't sent never are. */
export const cancelCampaign = (id: CampaignId) =>
  Effect.gen(function* cancelOrganizationCampaign() {
    const campaigns = yield* Campaigns;
    const { id: organizationId } = yield* CurrentOrganization;
    const cancelled = yield* campaigns.cancel(id);

    yield* captureTelemetry({
      event: "campaign_interrupted",
      organizationId,
      properties: { action: "cancelled" },
    });

    return cancelled;
  });

/** Manually locks the winning variant of a running A/B Campaign and releases holdout dispatch. */
export const pickCampaignAbWinner = (
  id: CampaignId,
  input: typeof PickAbWinnerInput.Type
) =>
  Effect.gen(function* pickOrganizationCampaignAbWinner() {
    yield* requireOrganizationNotSuspended;
    const campaigns = yield* Campaigns;

    if (campaigns.pickAbWinner === undefined) {
      return yield* Effect.die(
        new Error("Campaigns.pickAbWinner port is not implemented")
      );
    }

    const campaign = yield* campaigns.get(id);

    if (campaign.abTest === null) {
      return yield* new CampaignNotAbTest();
    }

    if (campaign.status !== "sending") {
      return yield* new CampaignNotSending();
    }

    if (
      campaign.abState !== null &&
      campaign.abState.winnerVariantId !== null
    ) {
      return yield* new CampaignAbWinnerAlreadySelected();
    }

    yield* requireCampaignVolumeAvailable;

    const queue = yield* Queue;
    const organization = yield* CurrentOrganization;
    const lane = yield* resolveCampaignDispatchLane(organization.id);
    const dispatchWindowSize = campaignDispatchWindowSizeFor(lane);

    return yield* campaigns.pickAbWinner(
      id,
      input.variantId,
      (batches) =>
        queue.enqueue(batchMessages(organization.id, id, batches, lane)),
      dispatchWindowSize
    );
  });

const startScheduledCampaign = (message: StartScheduledCampaign) =>
  Effect.gen(function* startScheduled() {
    const campaigns = yield* Campaigns;
    const queue = yield* Queue;
    const lane = yield* resolveCampaignDispatchLane(message.organizationId);
    const dispatchWindowSize = campaignDispatchWindowSizeFor(lane);

    const missed = (reason: MissedScheduleReason) => () =>
      campaigns.missSchedule(message.campaignId, message.at, reason).pipe(
        Effect.andThen(
          captureTelemetry({
            event: "campaign_schedule_missed",
            organizationId: message.organizationId,
            properties: { reason: mapMissedScheduleReason(reason) },
          })
        )
      );

    for (let attempt = 0; attempt < MAX_SEND_CHECK_ATTEMPTS; attempt += 1) {
      const campaign = yield* campaigns
        .get(message.campaignId)
        .pipe(Effect.option);

      if (
        Option.isNone(campaign) ||
        campaign.value.status !== "scheduled" ||
        campaign.value.schedule === null ||
        DateTime.toEpochMillis(campaign.value.schedule.at) !==
          DateTime.toEpochMillis(message.at)
      ) {
        return;
      }

      if (yield* isOrganizationBillingReadOnly) {
        yield* missed("billing-read-only")();

        return;
      }

      const withinVolumeLimit = yield* requireCampaignVolumeAvailable.pipe(
        Effect.as(true),
        Effect.catchTag("PlanVolumeLimitReached", () => Effect.succeed(false))
      );

      if (!withinVolumeLimit) {
        yield* missed("plan-volume-limit-reached")();

        return;
      }

      const checkedSend = yield* requireCampaignReadyToSend(
        campaign.value
      ).pipe(
        Effect.map(Option.some),
        Effect.catchTags({
          AbTestClickTrackingRequired: () =>
            missed("tracking-domain-required")().pipe(Effect.as(Option.none())),
          CampaignAudienceRequired: () =>
            missed("no-subscribed-contacts")().pipe(Effect.as(Option.none())),
          CampaignSenderRequired: () =>
            missed("no-sending-domain")().pipe(Effect.as(Option.none())),
          InvalidSegmentDefinition: () =>
            missed("no-subscribed-contacts")().pipe(Effect.as(Option.none())),
          OrganizationSuspended: () =>
            missed("organization-suspended")().pipe(Effect.as(Option.none())),
          SendingDomainNotReady: () =>
            missed("sending-domain-not-ready")().pipe(Effect.as(Option.none())),
          SendingDomainRequired: () =>
            missed("no-sending-domain")().pipe(Effect.as(Option.none())),
          TrackingDomainRequired: () =>
            missed("tracking-domain-required")().pipe(Effect.as(Option.none())),
        }),
        // WARNING: a lookup that failed, such as a DNS timeout, is a defect here, so the queue delivers the message again rather than the Campaign missing its time.
        Effect.orDie
      );

      if (Option.isNone(checkedSend)) {
        return;
      }

      const outcome = yield* campaigns
        .startSending(
          message.campaignId,
          SEND_BATCH_SIZE,
          checkedSend.value,
          (batches) =>
            queue.enqueue(
              batchMessages(
                message.organizationId,
                message.campaignId,
                batches,
                lane
              )
            ),
          message.at,
          dispatchWindowSize,
          Effect.suspend(() =>
            queue.enqueue([
              new PrepareCampaignSnapshot({
                campaignId: message.campaignId,
                lane,
                organizationId: message.organizationId,
              }),
            ])
          )
        )
        .pipe(
          Effect.map((started) => ({ _tag: "started" as const, started })),
          Effect.catchTags({
            AbTestAudienceTooSmall: () =>
              missed("ab-test-audience-too-small")().pipe(
                Effect.as({ _tag: "done" as const })
              ),
            AbTestClickTrackingRequired: () =>
              missed("tracking-domain-required")().pipe(
                Effect.as({ _tag: "done" as const })
              ),
            CampaignAudienceRequired: () =>
              missed("no-subscribed-contacts")().pipe(
                Effect.as({ _tag: "done" as const })
              ),
            CampaignChanged: () => Effect.succeed({ _tag: "retry" as const }),
            CampaignNotDraft: () => Effect.succeed({ _tag: "done" as const }),
            CampaignNotFound: () => Effect.succeed({ _tag: "done" as const }),
            InvalidSegmentDefinition: () =>
              missed("no-subscribed-contacts")().pipe(
                Effect.as({ _tag: "done" as const })
              ),
            NoSubscribedContacts: () =>
              missed("no-subscribed-contacts")().pipe(
                Effect.as({ _tag: "done" as const })
              ),
            OrganizationSuspended: () =>
              missed("organization-suspended")().pipe(
                Effect.as({ _tag: "done" as const })
              ),
            ProviderConnectionNotFound: () =>
              missed("no-provider-connection")().pipe(
                Effect.as({ _tag: "done" as const })
              ),
          }),
          // WARNING: scheduling needs a postal address, and one can't be removed, so its absence now is a defect.
          Effect.orDie
        );

      if (outcome._tag === "started") {
        const startedCampaign = outcome.started;

        if (startedCampaign.status === "sending") {
          yield* whenTelemetryEnabled(
            Effect.gen(function* recordScheduledCampaignStarted() {
              const connections = yield* ProviderConnections;

              const provider = (yield* connections.all).find(
                (item) => item.id === startedCampaign.providerConnectionId
              )?.provider;

              if (provider !== undefined) {
                yield* captureTelemetry({
                  event: "campaign_started",
                  organizationId: message.organizationId,
                  properties: {
                    excluded_list_count: startedCampaign.excludedListIds.length,
                    mode: "scheduled",
                    provider,
                    recipient_bucket: bucketCount(
                      startedCampaign.recipients.total
                    ),
                    target_list_count: startedCampaign.listIds.length,
                    tracking_enabled:
                      startedCampaign.trackOpens || startedCampaign.trackClicks,
                  },
                });
              }
            })
          );
        }

        return;
      }

      if (outcome._tag === "done") {
        return;
      }
    }

    return yield* Effect.die(new CampaignChanged());
  }).pipe(asQueuedFor(message));

const SERVER_FAILURES = new Set<SendFailureReason>([
  "auth",
  "blocked",
  "host-not-found",
  "tls",
  "unavailable",
  "unreachable",
]);

const NO_LONGER_CONSENTS = new SendFailed({
  detail:
    "They unsubscribed, stopped marketing email or were suppressed before it was sent to them.",
  reason: "failed",
});

const NO_CONNECTION = new SendFailed({
  detail: "The Campaign's provider connection was deleted.",
  reason: "failed",
});

const UNREADABLE_CREDENTIALS = new SendFailed({
  detail:
    "The Campaign's provider connection credentials couldn't be read. Re-enter them in Provider settings.",
  reason: "failed",
});

type LoadedConnection =
  | {
      readonly _tag: "ready";
      readonly opened: ProviderConnectionWithCredentials;
    }
  | { readonly _tag: "unavailable"; readonly failure: SendFailed };

const MINUTE_MS = 60_000;

const HTTP_MICRO_BATCH_SIZE = 25;

const SMTP_MICRO_BATCH_SIZE = 4;

const POSTMARK_FAST_BATCH_SIZE = 50;

const POSTMARK_THROTTLED_BATCH_SIZE = 25;

const POSTMARK_FAST_INTERVAL_MS = 100;

const SLOW_SEND_INTERVAL_MS = 500;

const postmarkBatchSizeFor = (interval: Option.Option<Duration.Duration>) =>
  Option.isNone(interval) ||
  Duration.toMillis(interval.value) <= POSTMARK_FAST_INTERVAL_MS
    ? POSTMARK_FAST_BATCH_SIZE
    : POSTMARK_THROTTLED_BATCH_SIZE;

const microBatchSizeFor = (
  loaded: LoadedConnection,
  interval: Option.Option<Duration.Duration>
) => {
  if (
    Option.isSome(interval) &&
    Duration.toMillis(interval.value) >= SLOW_SEND_INTERVAL_MS
  ) {
    return 1;
  }

  if (loaded._tag === "ready" && loaded.opened.provider === "smtp") {
    return SMTP_MICRO_BATCH_SIZE;
  }

  return HTTP_MICRO_BATCH_SIZE;
};

type MicroBatchDeliveryResult =
  | {
      readonly _tag: "outcome";
      readonly outcome: RecipientOutcome;
    }
  | {
      readonly _tag: "put_back";
      readonly contactId: ContactId;
    };

const partitionChunkClaims = (
  chunk: readonly QueuedRecipient[],
  claims: ReadonlyMap<ContactId, RecipientClaim>
) => {
  const outcomes: RecipientOutcome[] = [];

  const deliverables: {
    readonly index: number;
    readonly recipient: DeliverableRecipient;
  }[] = [];

  for (let index = 0; index < chunk.length; index += 1) {
    const recipient = chunk[index];

    if (recipient === undefined) {
      continue;
    }

    const claim = claims.get(recipient.contactId) ?? "taken";

    if (claim === "stopped") {
      return { deliverables, outcomes, stopped: true };
    }

    if (claim === "taken") {
      continue;
    }

    if (claim === "left" || recipient.email === null) {
      outcomes.push({
        contactId: recipient.contactId,
        failed: NO_LONGER_CONSENTS,
      });
      continue;
    }

    deliverables.push({
      index,
      recipient: {
        abVariantId: recipient.abVariantId,
        clickProfilingAllowed: recipient.clickProfilingAllowed,
        contactId: recipient.contactId,
        email: recipient.email,
        fields: recipient.fields,
        openPixelAllowed: recipient.openPixelAllowed,
        resolvedLocale: recipient.resolvedLocale,
      },
    });
  }

  return { deliverables, outcomes, stopped: false };
};

const collectDeliveryResults = (
  results: readonly MicroBatchDeliveryResult[],
  outcomes: RecipientOutcome[]
) => {
  const putBackIds: ContactId[] = [];

  for (const result of results) {
    if (result._tag === "put_back") {
      putBackIds.push(result.contactId);
    } else {
      outcomes.push(result.outcome);
    }
  }

  return { putBackIds };
};

const mapDeliveryFailure = (
  contactId: ContactId,
  error: SendFailed | SendDeferred | SendBounced
) => {
  if (error._tag === "SendDeferred") {
    return {
      _tag: "put_back",
      contactId,
    } satisfies MicroBatchDeliveryResult;
  }

  if (error._tag === "SendBounced") {
    return {
      _tag: "outcome",
      outcome: {
        contactId,
        failed: error.failed,
        syncBounce: error.kind,
      },
    } satisfies MicroBatchDeliveryResult;
  }

  return {
    _tag: "outcome",
    outcome: {
      contactId,
      failed: error,
    },
  } satisfies MicroBatchDeliveryResult;
};

// WARNING: a claim older than this is taken to be a delivery that stopped, and its recipient is recorded as failed, so it must outlast any one email's send (60 seconds over SMTP) and the write after it; one that expires too soon only mislabels a recipient, never sends twice.
const CLAIM_EXPIRES_AFTER = Duration.minutes(2);

const CUT_OFF = new SendFailed({
  detail:
    "Sending to them was cut off, so it may or may not have reached them. It isn't sent again, so no one gets it twice.",
  reason: "failed",
});

const canTrackBatch = (hosted: boolean, batch: CampaignBatch) =>
  !hosted ||
  (batch.trackingDomain !== null && batch.trackingDomainVerifiedAt !== null);

const loadCampaignConnection = (
  connections: typeof ProviderConnections.Service,
  id: ProviderConnectionId | null
) =>
  id === null
    ? Effect.succeed<LoadedConnection>({
        _tag: "unavailable",
        failure: NO_CONNECTION,
      })
    : connections.withCredentials(id).pipe(
        Effect.map(
          (opened) => ({ _tag: "ready", opened }) satisfies LoadedConnection
        ),
        Effect.catchTags({
          CredentialsUnreadable: () =>
            Effect.logWarning(
              "Provider connection credentials couldn't be read; failing campaign batch"
            ).pipe(
              Effect.as<LoadedConnection>({
                _tag: "unavailable",
                failure: UNREADABLE_CREDENTIALS,
              })
            ),
          ProviderConnectionNotFound: () =>
            Effect.succeed<LoadedConnection>({
              _tag: "unavailable",
              failure: NO_CONNECTION,
            }),
        })
      );

const settleCampaignBatchWithRefill = (
  message: SendCampaignBatch,
  allowRefill: boolean
) =>
  Effect.gen(function* settleBatch() {
    const campaigns = yield* Campaigns;
    const queue = yield* Queue;
    const scheduler = yield* Scheduler;
    const now = yield* DateTime.now;

    const evaluateAt = DateTime.addDuration(
      now,
      Duration.minutes(SAMPLE_FIRST_WAIT_MINUTES)
    );

    const lane = allowRefill
      ? yield* resolveCampaignDispatchLane(message.organizationId, message.lane)
      : undefined;

    const enqueueNextBatch =
      lane === undefined
        ? undefined
        : (nextBatch: number) =>
            queue.enqueue(
              batchMessages(
                message.organizationId,
                message.campaignId,
                [nextBatch],
                lane
              )
            );

    const { completed, unsettled } = yield* campaigns.settleBatch(
      message.campaignId,
      message.batch,
      DateTime.subtractDuration(now, CLAIM_EXPIRES_AFTER),
      CUT_OFF,
      evaluateAt,
      (at) =>
        scheduler.schedule(
          new EvaluateCampaignSample({
            campaignId: message.campaignId,
            evaluateAt: at,
            organizationId: message.organizationId,
          }),
          at
        ),
      enqueueNextBatch,
      now,
      (expectedDay, at) =>
        scheduler.schedule(
          new AdvanceCampaignWarmup({
            campaignId: message.campaignId,
            expectedDay,
            organizationId: message.organizationId,
            sliceAt: at,
          }),
          at
        ),
      (at) =>
        scheduler.schedule(
          new EvaluateCampaignAbTest({
            campaignId: message.campaignId,
            evaluateAt: at,
            organizationId: message.organizationId,
          }),
          at
        )
    );

    if (completed !== undefined) {
      if (completed.provider !== null) {
        yield* captureTelemetry({
          dedupKey: message.campaignId,
          event: "campaign_completed",
          organizationId: message.organizationId,
          properties: {
            duration_bucket: bucketDurationMs(completed.durationMs),
            failed_bucket: bucketCount(completed.failed),
            had_failures: completed.failed > 0,
            provider: completed.provider,
            sent_bucket: bucketCount(completed.sent),
          },
        });
      }

      yield* enqueueOutboundWebhookEvent("campaign.completed", {
        campaignId: message.campaignId,
        failed: completed.failed,
        sent: completed.sent,
      });
    }

    return unsettled;
  });

const compileBatchTemplate = (
  organizationId: OrganizationId,
  campaignId: CampaignId,
  canTrack: boolean,
  batch: {
    readonly html: string;
    readonly preheader: string | null;
    readonly publicPagesDomain?: string | null | undefined;
    readonly publicPagesDomainVerifiedAt?: DateTime.Utc | null | undefined;
    readonly subject: string;
    readonly trackClicks: boolean;
    readonly trackingDomain: string | null;
    readonly trackOpens: boolean;
    readonly utmConfig?: UtmConfig | null | undefined;
  }
) =>
  compileCampaignTemplate({
    cacheKey: `campaign:${organizationId}:${campaignId}`,
    canTrack,
    html: batch.html,
    preheader: batch.preheader,
    publicPagesDomain: verifiedPublicPagesDomainOf(batch),
    subject: batch.subject,
    trackClicks: batch.trackClicks,
    trackingDomain: batch.trackingDomain,
    trackOpens: batch.trackOpens,
    utmConfig: batch.utmConfig ?? null,
  });

const compileBatchVariantTemplates = (
  organizationId: OrganizationId,
  campaignId: CampaignId,
  canTrack: boolean,
  batch: CampaignBatch
) =>
  Effect.gen(function* compileVariants() {
    const compiled = new Map<
      AbVariantId,
      Effect.Success<ReturnType<typeof compileCampaignTemplate>>
    >();

    if (batch.abVariants === undefined || batch.abVariants.size === 0) {
      return compiled;
    }

    const neededVariants = new Set<AbVariantId>();

    for (const recipient of batch.recipients) {
      if (
        recipient.abVariantId !== undefined &&
        recipient.abVariantId !== null
      ) {
        neededVariants.add(recipient.abVariantId);
      }
    }

    for (const variantId of neededVariants) {
      const variantContent = batch.abVariants.get(variantId);

      if (variantContent !== undefined) {
        const variantTemplate = yield* compileCampaignTemplate({
          cacheKey: `campaign:${organizationId}:${campaignId}:${variantId}`,
          canTrack,
          html: variantContent.html,
          preheader: variantContent.preheader,
          publicPagesDomain: verifiedPublicPagesDomainOf(batch),
          subject: variantContent.subject,
          trackClicks: batch.trackClicks,
          trackingDomain: batch.trackingDomain,
          trackOpens: batch.trackOpens,
          utmConfig: batch.utmConfig ?? null,
        });

        compiled.set(variantId, variantTemplate);
      }
    }

    return compiled;
  });

const compileBatchLocaleTemplates = (
  organizationId: OrganizationId,
  campaignId: CampaignId,
  canTrack: boolean,
  batch: CampaignBatch
) =>
  Effect.gen(function* compileLocaleVariants() {
    const compiled = new Map<
      RecipientLocale,
      Effect.Success<ReturnType<typeof compileCampaignTemplate>>
    >();

    if (batch.localeVariants === undefined || batch.localeVariants.size === 0) {
      return compiled;
    }

    const neededLocales = new Set<RecipientLocale>();

    for (const recipient of batch.recipients) {
      if (
        recipient.resolvedLocale !== undefined &&
        recipient.resolvedLocale !== null &&
        batch.localeVariants.has(recipient.resolvedLocale)
      ) {
        neededLocales.add(recipient.resolvedLocale);
      }
    }

    for (const locale of neededLocales) {
      const variantContent = batch.localeVariants.get(locale);

      if (variantContent !== undefined) {
        const localeTemplate = yield* compileCampaignTemplate({
          cacheKey: `campaign:${organizationId}:${campaignId}:locale:${locale}`,
          canTrack,
          html: variantContent.html,
          preheader: variantContent.preheader,
          publicPagesDomain: verifiedPublicPagesDomainOf(batch),
          subject: variantContent.subject,
          trackClicks: batch.trackClicks,
          trackingDomain: batch.trackingDomain,
          trackOpens: batch.trackOpens,
          utmConfig: batch.utmConfig ?? null,
        });

        compiled.set(locale, localeTemplate);
      }
    }

    return compiled;
  });

const isOrganizationHardQuotaReached = requireSoftBufferVolumeAvailable.pipe(
  Effect.as(false),
  Effect.catchTag("PlanVolumeLimitReached", (failure) =>
    Effect.succeed(
      failure.scope === "organization" &&
        failure.limit !== null &&
        failure.limit === failure.allowance
    )
  )
);

const CAMPAIGN_BOUNCE_WEBHOOK_EVENTS = ["email.bounced"] as const;

const enqueueCampaignSyncBounceSuppressions = (
  organizationId: OrganizationId,
  outcomes: readonly RecipientOutcome[],
  recipientEmailByContactId: ReadonlyMap<ContactId, string | null>
) =>
  Effect.gen(function* enqueueSyncBounceSuppressions() {
    const hardBounceEmails: string[] = [];

    for (const outcome of outcomes) {
      if ("failed" in outcome) {
        if (outcome.syncBounce === "hard-bounce") {
          const email = recipientEmailByContactId.get(outcome.contactId);

          if (email !== undefined && email !== null && email.trim() !== "") {
            hardBounceEmails.push(email);
          }
        }
      } else {
        for (const rejected of outcome.sent.rejectedRecipients ?? []) {
          if (
            rejected.bounceKind === "hard-bounce" &&
            rejected.email.trim() !== ""
          ) {
            hardBounceEmails.push(rejected.email);
          }
        }
      }
    }

    if (hardBounceEmails.length === 0) {
      return;
    }

    yield* enqueueProviderSuppressionSync(
      organizationId,
      "hard-bounce",
      hardBounceEmails
    );
  });

const emitCampaignSyncBounceWebhooks = (
  campaignId: CampaignId,
  outcomes: readonly RecipientOutcome[],
  recipientEmailByContactId: ReadonlyMap<ContactId, string | null>
) =>
  Effect.gen(function* emitSyncBounceWebhooks() {
    const syncBounces: {
      readonly contactId: ContactId;
      readonly kind: SyncBounceKind;
    }[] = [];

    for (const outcome of outcomes) {
      if ("failed" in outcome && outcome.syncBounce !== undefined) {
        syncBounces.push({
          contactId: outcome.contactId,
          kind: outcome.syncBounce,
        });
      }
    }

    if (syncBounces.length === 0) {
      return;
    }

    const webhooksOpt = yield* Effect.serviceOption(OutboundWebhooks);

    if (Option.isNone(webhooksOpt)) {
      return;
    }

    if (webhooksOpt.value.activeSubscribedEvents !== undefined) {
      const activeEvents = yield* webhooksOpt.value.activeSubscribedEvents(
        CAMPAIGN_BOUNCE_WEBHOOK_EVENTS
      );

      if (!activeEvents.has("email.bounced")) {
        return;
      }
    }

    for (const bounce of syncBounces) {
      yield* enqueueOutboundWebhookEvent("email.bounced", {
        campaignId,
        contactId: bounce.contactId,
        kind: bounce.kind,
        recipient: recipientEmailByContactId.get(bounce.contactId) ?? null,
        source: "campaign",
      });
    }
  }).pipe(
    catchNonInterruptCause((cause) =>
      Effect.logWarning(
        "Failed to enqueue outbound webhooks for campaign synchronous bounces",
        {
          campaignId,
          cause: scrubLogText(Cause.pretty(cause)),
        }
      )
    )
  );

const shouldPauseBatchForOrgState = Effect.gen(
  function* checkBatchOrgPauseState() {
    const organizations = yield* Organizations;

    return (
      (yield* organizations.isSuspended) ||
      (yield* isOrganizationBillingReadOnly) ||
      (yield* isOrganizationHardQuotaReached)
    );
  }
);

const sendCampaignBatch = (message: SendCampaignBatch, attempt: number) =>
  Effect.gen(function* sendBatch() {
    if (yield* shouldPauseBatchForOrgState) {
      const campaigns = yield* Campaigns;

      yield* campaigns.pause(message.campaignId).pipe(
        Effect.catchTags({
          CampaignNotFound: () => Effect.void,
          CampaignNotSending: () => Effect.void,
        })
      );

      return;
    }

    const campaigns = yield* Campaigns;
    const connections = yield* ProviderConnections;

    const settle = (allowRefill: boolean) =>
      settleCampaignBatchWithRefill(message, allowRefill);

    const found = yield* campaigns.queuedBatch(
      message.campaignId,
      message.batch
    );

    if (Option.isNone(found)) {
      return;
    }

    const batch = found.value;

    if (batch.status !== "sending") {
      if (batch.status === "paused") {
        yield* settle(false);
      }

      return;
    }

    if (batch.recipients.length === 0) {
      if (yield* settle(true)) {
        return yield* new BatchStillSending();
      }

      return;
    }

    const { hosted } = yield* DeploymentMode;
    const canTrack = canTrackBatch(hosted, batch);

    const compiledTemplate = yield* compileBatchTemplate(
      message.organizationId,
      message.campaignId,
      canTrack,
      batch
    );

    const compiledVariantTemplates = yield* compileBatchVariantTemplates(
      message.organizationId,
      message.campaignId,
      canTrack,
      batch
    );

    const compiledLocaleTemplates = yield* compileBatchLocaleTemplates(
      message.organizationId,
      message.campaignId,
      canTrack,
      batch
    );

    const addressLine =
      batch.postalAddress === null
        ? null
        : postalAddressLine(batch.organizationName, batch.postalAddress);

    const loadConnection = (id: ProviderConnectionId | null) =>
      loadCampaignConnection(connections, id);

    const loaded = yield* loadConnection(batch.providerConnectionId);

    const activeConnection = yield* Ref.make(
      loaded._tag === "ready"
        ? Option.some(loaded.opened)
        : Option.none<ProviderConnectionWithCredentials>()
    );

    const rate =
      loaded._tag === "ready"
        ? yield* sendingRateOf(loaded.opened)
        : Option.none<number>();

    const interval = rate.pipe(
      Option.map((perMinute) => Duration.millis(MINUTE_MS / perMinute))
    );

    const chunkSize = microBatchSizeFor(loaded, interval);

    // WARNING: the queue drops a batch after its last delivery, so an email put off then would never be sent or recorded, and the Campaign would never finish; it's recorded failed instead.
    const lastDelivery = attempt > QUEUE_RETRIES;

    const serverFailure = yield* Ref.make(
      loaded._tag === "unavailable"
        ? Option.some(loaded.failure)
        : Option.none<SendFailed>()
    );

    const serverPutOff = yield* Ref.make(false);
    const anyPutOff = yield* Ref.make(false);
    const stopped = yield* Ref.make(false);

    // WARNING: the slot lease is acquired and awaited before the micro-batch is claimed, so however long the wait, claims are never old enough for another delivery to take them as cut off.
    const reserveChunkSlots = <R = never>(
      count: number,
      onBeforeSleep?: () => Effect.Effect<void, never, R>
    ) =>
      Effect.gen(function* reserveSlotsForChunk() {
        if (Option.isNone(interval) || batch.providerConnectionId === null) {
          return null;
        }

        const now = yield* DateTime.now;
        let firstSlot: DateTime.Utc | null = null;

        if (count <= 1) {
          const slot = yield* connections.takeSendSlot(
            batch.providerConnectionId,
            interval.value,
            now
          );

          if (Option.isNone(slot)) {
            yield* Ref.set(activeConnection, Option.none());
            yield* Ref.set(serverFailure, Option.some(NO_CONNECTION));

            return null;
          }

          firstSlot = slot.value;
        } else {
          const leased = yield* connections.takeSendSlots(
            batch.providerConnectionId,
            interval.value,
            count,
            now
          );

          if (Option.isNone(leased)) {
            yield* Ref.set(activeConnection, Option.none());
            yield* Ref.set(serverFailure, Option.some(NO_CONNECTION));

            return null;
          }

          ({ firstSlot } = leased.value);
        }

        const reserved = yield* DateTime.now;

        if (DateTime.isGreaterThan(firstSlot, reserved)) {
          const waitDuration = DateTime.distance(reserved, firstSlot);

          if (onBeforeSleep !== undefined) {
            yield* onBeforeSleep();
          }

          if (yield* Ref.get(stopped)) {
            return null;
          }

          yield* Effect.sleep(waitDuration);

          if (yield* shouldPauseBatchForOrgState) {
            yield* Ref.set(stopped, true);
            yield* campaigns.pause(message.campaignId).pipe(
              Effect.catchTags({
                CampaignNotFound: () => Effect.void,
                CampaignNotSending: () => Effect.void,
              })
            );

            return null;
          }

          if (
            Duration.isGreaterThanOrEqualTo(
              waitDuration,
              CREDENTIAL_RELOAD_WAIT_THRESHOLD
            )
          ) {
            const refreshed = yield* loadConnection(batch.providerConnectionId);

            if (refreshed._tag === "unavailable") {
              yield* Ref.set(activeConnection, Option.none());
              yield* Ref.set(serverFailure, Option.some(refreshed.failure));

              return null;
            }

            yield* Ref.set(activeConnection, Option.some(refreshed.opened));
          }
        }

        return firstSlot;
      });

    const buildOutgoingEmail = (
      recipient: DeliverableRecipient,
      currentConnection: Option.Option<ProviderConnectionWithCredentials>
    ) =>
      Effect.gen(function* buildRecipientEmail() {
        const defaultPublicOrigin = (yield* PublicPagesUrl).origin;

        const recipientPublicOrigin = resolvePublicPagesOrigin(
          defaultPublicOrigin,
          batch
        );

        const unsubscribe = yield* unsubscribeUrl(
          {
            campaignId: message.campaignId,
            contactId: recipient.contactId,
            organizationId: message.organizationId,
          },
          recipientPublicOrigin
        );

        const preferences = yield* preferencesUrl(
          {
            contactId: recipient.contactId,
            organizationId: message.organizationId,
          },
          recipientPublicOrigin
        );

        let templateForRecipient = compiledTemplate;

        if (
          recipient.abVariantId !== undefined &&
          recipient.abVariantId !== null
        ) {
          templateForRecipient =
            compiledVariantTemplates.get(recipient.abVariantId) ??
            compiledTemplate;
        } else if (
          recipient.resolvedLocale !== undefined &&
          recipient.resolvedLocale !== null
        ) {
          templateForRecipient =
            compiledLocaleTemplates.get(recipient.resolvedLocale) ??
            compiledTemplate;
        }

        const effectiveLocale =
          recipient.resolvedLocale ??
          batch.defaultLocale ??
          batch.recipientLocale;

        const effectiveTracking = resolveEffectiveTrackingConsent({
          clickProfilingAllowed: recipient.clickProfilingAllowed,
          openPixelAllowed: recipient.openPixelAllowed,
          trackingPrivacyProfile: batch.trackingPrivacyProfile,
        });

        const rendered = yield* renderCompiledCampaignEmail(
          templateForRecipient,
          {
            addressLine,
            campaignId: message.campaignId,
            clickAllowed: effectiveTracking.clickAllowed,
            contactId: recipient.contactId,
            email: recipient.email,
            fields: recipient.fields,
            legalFooter: batch.legalFooter,
            locale: effectiveLocale,
            openAllowed: effectiveTracking.openAllowed,
            organizationId: message.organizationId,
            preferencesUrl: preferences,
            unsubscribeUrl: unsubscribe,
          }
        );

        const baseHeaders = marketingHeaders({
          displayName: batch.listIdName ?? batch.organizationName,
          fromEmail: batch.from.email,
          organizationId: message.organizationId,
          scopeId: batch.listIdScope ?? null,
          unsubscribeUrl: unsubscribe,
        });

        const headers =
          Option.isSome(currentConnection) &&
          currentConnection.value.provider === "smtp"
            ? {
                ...baseHeaders,
                [SMTP_FEEDBACK_HEADER]: yield* signSmtpFeedbackToken(
                  message.organizationId,
                  {
                    campaignId: message.campaignId,
                    contactId: recipient.contactId,
                    kind: "campaign",
                  }
                ),
              }
            : baseHeaders;

        const email: Types.Mutable<OutgoingEmail> = {
          from: batch.from,
          headers,
          html: rendered.html,
          stream: "broadcast",
          subject: rendered.subject,
          text: rendered.text,
          to: recipient.email,
        };

        if (batch.replyTo !== null) {
          email.replyTo = batch.replyTo;
        }

        if (
          Option.isSome(currentConnection) &&
          currentConnection.value.provider === "smtp"
        ) {
          const envelopeFrom = yield* buildSmtpBounceEnvelope(
            message.organizationId,
            currentConnection.value.connection,
            {
              campaignId: message.campaignId,
              contactId: recipient.contactId,
              kind: "campaign",
            }
          );

          if (envelopeFrom !== undefined) {
            email.envelopeFrom = envelopeFrom;
          }
        }

        return email satisfies OutgoingEmail;
      });

    const recordDeliveryErrorState = (
      notSent: SendFailed | SendDeferred | SendBounced
    ) =>
      Effect.gen(function* updateErrorState() {
        if (notSent._tag === "SendBounced") {
          return notSent;
        }

        if (notSent._tag === "SendDeferred") {
          if (lastDelivery) {
            if (notSent.everyEmail) {
              yield* Ref.set(serverFailure, Option.some(notSent.failed));
            }

            if (SERVER_FAILURES.has(notSent.failed.reason)) {
              yield* Ref.set(serverFailure, Option.some(notSent.failed));
            }

            return notSent.failed;
          }

          if (
            notSent.everyEmail ||
            SERVER_FAILURES.has(notSent.failed.reason)
          ) {
            yield* Ref.set(serverPutOff, true);
          }

          return notSent;
        }

        if (SERVER_FAILURES.has(notSent.reason)) {
          yield* Ref.set(serverFailure, Option.some(notSent));
        }

        return notSent;
      });

    const sendTo = (recipient: DeliverableRecipient) =>
      Effect.gen(function* sendToRecipient() {
        const currentConnection = yield* Ref.get(activeConnection);
        const email = yield* buildOutgoingEmail(recipient, currentConnection);

        const sent: Effect.Effect<
          SentEmail,
          SendFailed | SendDeferred | SendBounced,
          | SmtpProvider
          | SesProvider
          | MailgunProvider
          | PostmarkProvider
          | SendGridProvider
          | LettermintProvider
        > = Option.match(currentConnection, {
          onNone: () => Effect.fail(NO_CONNECTION),
          onSome: (opened) => sendThrough(opened, email),
        });

        return yield* sent;
      });

    const recordDeliveryErrorAndFail = (
      notSent: SendFailed | SendDeferred | SendBounced
    ) => recordDeliveryErrorState(notSent).pipe(Effect.flatMap(Effect.fail));

    const sendUnlessServerFailed = (recipient: DeliverableRecipient) =>
      Effect.flatMap(Ref.get(serverFailure), (earlier) =>
        Option.match(earlier, {
          onNone: () =>
            sendTo(recipient).pipe(Effect.catch(recordDeliveryErrorAndFail)),
          onSome: Effect.fail,
        })
      );

    const sleepUntilSlot = (firstSlot: DateTime.Utc | null, index: number) =>
      Effect.gen(function* waitUntilAssignedSlot() {
        if (
          firstSlot === null ||
          Option.isNone(interval) ||
          index <= 0 ||
          (yield* Ref.get(stopped)) ||
          Option.isSome(yield* Ref.get(serverFailure)) ||
          (yield* Ref.get(serverPutOff))
        ) {
          return;
        }

        const slotAt = DateTime.addDuration(
          firstSlot,
          Duration.millis(Duration.toMillis(interval.value) * index)
        );

        const currentTime = yield* DateTime.now;

        if (DateTime.isGreaterThan(slotAt, currentTime)) {
          yield* Effect.sleep(DateTime.distance(currentTime, slotAt));
        }
      });

    const deliverOneInChunk =
      (firstSlot: DateTime.Utc | null) =>
      ({
        index,
        recipient,
      }: {
        readonly index: number;
        readonly recipient: DeliverableRecipient;
      }) =>
        Effect.gen(function* runOneInChunk() {
          yield* sleepUntilSlot(firstSlot, index);

          if ((yield* Ref.get(stopped)) || (yield* Ref.get(serverPutOff))) {
            return {
              _tag: "put_back",
              contactId: recipient.contactId,
            } satisfies MicroBatchDeliveryResult;
          }

          return yield* sendUnlessServerFailed(recipient).pipe(
            Effect.match({
              onFailure: (error) =>
                mapDeliveryFailure(recipient.contactId, error),
              onSuccess: (sent) =>
                ({
                  _tag: "outcome",
                  outcome: {
                    contactId: recipient.contactId,
                    sent,
                  },
                }) satisfies MicroBatchDeliveryResult,
            })
          );
        });

    const recipientEmailByContactId = new Map<ContactId, string | null>(
      batch.recipients.map((recipient) => [
        recipient.contactId,
        recipient.email,
      ])
    );

    const recipientTrackingByContactId = new Map(
      batch.recipients.map((recipient) => [
        recipient.contactId,
        resolveEffectiveTrackingConsent({
          clickProfilingAllowed: recipient.clickProfilingAllowed,
          openPixelAllowed: recipient.openPixelAllowed,
          trackingPrivacyProfile: batch.trackingPrivacyProfile,
        }),
      ])
    );

    const persistChunkOutcomes = (
      outcomes: readonly RecipientOutcome[],
      putBackIds: readonly ContactId[]
    ) =>
      Effect.gen(function* persistOutcomes() {
        if (putBackIds.length > 0) {
          yield* campaigns.putBackBatch(message.campaignId, putBackIds);
          yield* Ref.set(anyPutOff, true);
        }

        if (outcomes.length > 0) {
          const enrichedOutcomes = outcomes.map((outcome) => {
            const effectiveTracking = recipientTrackingByContactId.get(
              outcome.contactId
            );

            const clickApplied =
              canTrack &&
              batch.trackClicks &&
              (effectiveTracking?.clickAllowed ?? true);

            const openApplied =
              canTrack &&
              batch.trackOpens &&
              (effectiveTracking?.openAllowed ?? true);

            return {
              ...outcome,
              clickTrackingEnabled:
                outcome.clickTrackingEnabled ?? clickApplied,
              mailboxProvider:
                outcome.mailboxProvider ??
                classifyMailboxProvider(
                  recipientEmailByContactId.get(outcome.contactId)
                ),
              openTrackingEnabled: outcome.openTrackingEnabled ?? openApplied,
            };
          });

          const { autoPaused, recordedSent } =
            yield* campaigns.recordOutcomesBatch(
              message.campaignId,
              enrichedOutcomes
            );

          yield* emitCampaignSyncBounceWebhooks(
            message.campaignId,
            outcomes,
            recipientEmailByContactId
          );

          yield* enqueueCampaignSyncBounceSuppressions(
            message.organizationId,
            outcomes,
            recipientEmailByContactId
          );

          if (recordedSent > 0) {
            yield* recordHostedAcceptedSends(recordedSent).pipe(
              catchNonInterruptCause((cause) =>
                Effect.logWarning(
                  "Failed to record hosted send usage after campaign outcomes committed",
                  {
                    acceptedCount: recordedSent,
                    campaignId: message.campaignId,
                    cause: scrubLogText(Cause.pretty(cause)),
                    organizationId: message.organizationId,
                  }
                )
              )
            );

            if (yield* isOrganizationHardQuotaReached) {
              yield* Ref.set(stopped, true);
              yield* campaigns.pause(message.campaignId).pipe(
                Effect.catchTags({
                  CampaignNotFound: () => Effect.void,
                  CampaignNotSending: () => Effect.void,
                })
              );
            }
          }

          if (Option.isSome(autoPaused)) {
            yield* Ref.set(stopped, true);
            yield* notifyOwnersCampaignAutoPaused(autoPaused.value);
          }
        }
      });

    const processChunk = (chunk: readonly QueuedRecipient[]) =>
      Effect.gen(function* runMicroBatchChunk() {
        const firstSlot = Option.isNone(yield* Ref.get(serverFailure))
          ? yield* reserveChunkSlots(chunk.length)
          : null;

        if (yield* Ref.get(stopped)) {
          return;
        }

        const claims = yield* campaigns.claimBatch(
          message.campaignId,
          chunk.map((recipient) => recipient.contactId),
          yield* DateTime.now
        );

        const partitioned = partitionChunkClaims(chunk, claims);

        if (partitioned.stopped) {
          yield* Ref.set(stopped, true);

          return;
        }

        const deliveryResults = yield* Effect.forEach(
          partitioned.deliverables,
          deliverOneInChunk(firstSlot),
          { concurrency: Math.min(chunkSize, Math.max(1, chunk.length)) }
        );

        const { putBackIds } = collectDeliveryResults(
          deliveryResults,
          partitioned.outcomes
        );

        yield* persistChunkOutcomes(partitioned.outcomes, putBackIds);
      });

    const deliverNativeBatch = (
      opened: ProviderConnectionWithCredentials,
      deliverables: readonly {
        readonly index: number;
        readonly recipient: DeliverableRecipient;
      }[]
    ) =>
      Effect.gen(function* sendNativeBatchChunk() {
        const emails: OutgoingEmail[] = [];

        for (const entry of deliverables) {
          emails.push(
            yield* buildOutgoingEmail(entry.recipient, Option.some(opened))
          );
        }

        const batchOutcome:
          | {
              readonly _tag: "ok";
              readonly items: readonly BatchSendItemResult<SendBounced>[];
            }
          | {
              readonly _tag: "err";
              readonly error: SendFailed | SendDeferred | SendBounced;
            } = yield* sendBatchThrough(opened, emails).pipe(
          Effect.match({
            onFailure: (failure) => ({ _tag: "err" as const, error: failure }),
            onSuccess: (items) => ({ _tag: "ok" as const, items }),
          })
        );

        if (batchOutcome._tag === "err") {
          const effectiveError = yield* recordDeliveryErrorState(
            batchOutcome.error
          );

          return deliverables.map(({ recipient }) =>
            mapDeliveryFailure(recipient.contactId, effectiveError)
          );
        }

        const results: MicroBatchDeliveryResult[] = [];

        for (let index = 0; index < deliverables.length; index += 1) {
          const entry = deliverables[index];
          const item = batchOutcome.items[index];

          if (entry === undefined) {
            continue;
          }

          if (item === undefined) {
            results.push({
              _tag: "outcome",
              outcome: {
                contactId: entry.recipient.contactId,
                failed: new SendFailed({
                  detail:
                    "Provider omitted this recipient from batch response.",
                  reason: "failed",
                }),
              },
            });
            continue;
          }

          if (item._tag === "sent") {
            results.push({
              _tag: "outcome",
              outcome: {
                contactId: entry.recipient.contactId,
                sent: item.sent,
              },
            });
            continue;
          }

          const effectiveError = yield* recordDeliveryErrorState(item.error);

          results.push(
            mapDeliveryFailure(entry.recipient.contactId, effectiveError)
          );
        }

        return results;
      });

    const processNativeBatchChunk = (chunk: readonly QueuedRecipient[]) =>
      Effect.gen(function* runNativeBatchChunk() {
        if (Option.isNone(yield* Ref.get(serverFailure))) {
          yield* reserveChunkSlots(chunk.length);
        }

        if (yield* Ref.get(stopped)) {
          return;
        }

        const claims = yield* campaigns.claimBatch(
          message.campaignId,
          chunk.map((recipient) => recipient.contactId),
          yield* DateTime.now
        );

        const partitioned = partitionChunkClaims(chunk, claims);

        if (partitioned.stopped) {
          yield* Ref.set(stopped, true);

          return;
        }

        if (partitioned.deliverables.length === 0) {
          yield* persistChunkOutcomes(partitioned.outcomes, []);

          return;
        }

        const earlierFailure = yield* Ref.get(serverFailure);
        const currentConnection = yield* Ref.get(activeConnection);

        let deliveryResults: readonly MicroBatchDeliveryResult[];

        if (Option.isSome(earlierFailure)) {
          deliveryResults = partitioned.deliverables.map(({ recipient }) => ({
            _tag: "outcome" as const,
            outcome: {
              contactId: recipient.contactId,
              failed: earlierFailure.value,
            },
          }));
        } else if (Option.isNone(currentConnection)) {
          deliveryResults = partitioned.deliverables.map(({ recipient }) => ({
            _tag: "outcome" as const,
            outcome: {
              contactId: recipient.contactId,
              failed: NO_CONNECTION,
            },
          }));
        } else if (partitioned.deliverables.length === 1) {
          const [onlyDeliverable] = partitioned.deliverables;

          deliveryResults =
            onlyDeliverable === undefined
              ? []
              : [yield* deliverOneInChunk(null)(onlyDeliverable)];
        } else {
          deliveryResults = yield* deliverNativeBatch(
            currentConnection.value,
            partitioned.deliverables
          );
        }

        const { putBackIds } = collectDeliveryResults(
          deliveryResults,
          partitioned.outcomes
        );

        yield* persistChunkOutcomes(partitioned.outcomes, putBackIds);
      });

    const processStreamingPool = (recipients: readonly QueuedRecipient[]) =>
      Effect.gen(function* runStreamingPool() {
        const workerCount = Math.min(chunkSize, recipients.length);
        const claimLock = Semaphore.makeUnsafe(1);
        const flushLock = Semaphore.makeUnsafe(1);
        let nextUnclaimedIndex = 0;

        const readyQueue: {
          readonly firstSlot: DateTime.Utc | null;
          readonly index: number;
          readonly recipient: DeliverableRecipient;
        }[] = [];

        const pendingOutcomes: RecipientOutcome[] = [];
        const pendingPutBacks: ContactId[] = [];
        let waitingForSlots = false;

        const flushPending = (force: boolean) =>
          flushLock.withPermits(1)(
            Effect.uninterruptible(
              Effect.gen(function* flushBufferedResults() {
                const putBacksToFlush =
                  pendingPutBacks.length > 0 ? pendingPutBacks.splice(0) : [];

                const outcomesToFlush =
                  pendingOutcomes.length > 0 &&
                  (force || pendingOutcomes.length >= chunkSize)
                    ? pendingOutcomes.splice(0)
                    : [];

                if (
                  putBacksToFlush.length === 0 &&
                  outcomesToFlush.length === 0
                ) {
                  return;
                }

                yield* persistChunkOutcomes(outcomesToFlush, putBacksToFlush);
              })
            )
          );

        const drainReadyToPutBack = () => {
          while (readyQueue.length > 0) {
            const abandoned = readyQueue.shift();

            if (abandoned !== undefined) {
              pendingPutBacks.push(abandoned.recipient.contactId);
            }
          }
        };

        const flushBeforeSlotSleep = () =>
          Effect.gen(function* flushBeforeWait() {
            waitingForSlots = true;
            yield* flushPending(true);
          });

        const clearWaitingForSlots = Effect.sync(() => {
          waitingForSlots = false;
        });

        const pullNextDeliverable = claimLock.withPermits(1)(
          Effect.gen(function* claimNextDeliverable() {
            while (true) {
              if (readyQueue.length > 0) {
                if (
                  (yield* Ref.get(stopped)) ||
                  (yield* Ref.get(serverPutOff))
                ) {
                  drainReadyToPutBack();

                  return null;
                }

                return readyQueue.shift() ?? null;
              }

              if (
                (yield* Ref.get(stopped)) ||
                (yield* Ref.get(serverPutOff)) ||
                nextUnclaimedIndex >= recipients.length
              ) {
                return null;
              }

              const slice = recipients.slice(
                nextUnclaimedIndex,
                nextUnclaimedIndex + chunkSize
              );

              nextUnclaimedIndex += slice.length;

              const firstSlot = Option.isNone(yield* Ref.get(serverFailure))
                ? yield* reserveChunkSlots(
                    slice.length,
                    flushBeforeSlotSleep
                  ).pipe(Effect.ensuring(clearWaitingForSlots))
                : null;

              if ((yield* Ref.get(stopped)) || (yield* Ref.get(serverPutOff))) {
                return null;
              }

              const claims = yield* campaigns.claimBatch(
                message.campaignId,
                slice.map((recipient) => recipient.contactId),
                yield* DateTime.now
              );

              const partitioned = partitionChunkClaims(slice, claims);

              if (partitioned.stopped) {
                yield* Ref.set(stopped, true);

                return null;
              }

              if (partitioned.outcomes.length > 0) {
                pendingOutcomes.push(...partitioned.outcomes);
              }

              for (const item of partitioned.deliverables) {
                readyQueue.push({
                  firstSlot,
                  index: item.index,
                  recipient: item.recipient,
                });
              }
            }
          })
        );

        const worker = Effect.gen(function* streamingWorkerLoop() {
          while (true) {
            const next = yield* pullNextDeliverable;

            if (next === null) {
              break;
            }

            const result = yield* deliverOneInChunk(next.firstSlot)({
              index: next.index,
              recipient: next.recipient,
            });

            if (result._tag === "put_back") {
              pendingPutBacks.push(result.contactId);
            } else {
              pendingOutcomes.push(result.outcome);
            }

            const shouldForceFlush = waitingForSlots;

            if (
              shouldForceFlush ||
              pendingPutBacks.length >= chunkSize ||
              pendingOutcomes.length >= chunkSize
            ) {
              yield* flushPending(shouldForceFlush);
            }
          }
        });

        const finalizePool = Effect.suspend(() => {
          drainReadyToPutBack();

          return flushPending(true);
        });

        const bestEffortFinalizeRemaining = Effect.suspend(() => {
          drainReadyToPutBack();

          if (pendingPutBacks.length === 0 && pendingOutcomes.length === 0) {
            return Effect.void;
          }

          return flushPending(true).pipe(
            catchNonInterruptCause((cause) =>
              Effect.logWarning(
                "Failed to flush buffered campaign outcomes during streaming pool shutdown",
                {
                  campaignId: message.campaignId,
                  cause: scrubLogText(Cause.pretty(cause)),
                  organizationId: message.organizationId,
                }
              )
            )
          );
        });

        yield* Effect.forEach(
          Array.from({ length: workerCount }, (_, index) => index),
          () => worker,
          { concurrency: workerCount }
        ).pipe(
          Effect.andThen(finalizePool),
          Effect.ensuring(bestEffortFinalizeRemaining)
        );
      });

    const deliverRemainingRecipients = (
      remainingRecipients: readonly QueuedRecipient[]
    ) =>
      Effect.gen(function* runRemainingRecipients() {
        if (
          remainingRecipients.length === 0 ||
          (yield* Ref.get(serverPutOff)) ||
          (yield* Ref.get(stopped))
        ) {
          return;
        }

        const currentAfterProbe = yield* Ref.get(activeConnection);

        const useNativeBatch =
          chunkSize > 1 &&
          Option.isSome(currentAfterProbe) &&
          (yield* supportsBatchSend(currentAfterProbe.value));

        if (useNativeBatch) {
          const nativeBatchSize = postmarkBatchSizeFor(interval);

          for (
            let index = 0;
            index < remainingRecipients.length;
            index += nativeBatchSize
          ) {
            if ((yield* Ref.get(serverPutOff)) || (yield* Ref.get(stopped))) {
              break;
            }

            yield* processNativeBatchChunk(
              remainingRecipients.slice(index, index + nativeBatchSize)
            );
          }

          return;
        }

        if (chunkSize <= 1) {
          for (const recipient of remainingRecipients) {
            if ((yield* Ref.get(serverPutOff)) || (yield* Ref.get(stopped))) {
              break;
            }

            yield* processChunk([recipient]);
          }

          return;
        }

        yield* processStreamingPool(remainingRecipients);
      });

    // WARNING: batch 0 slow-starts with a 1-recipient probe before fanning out so dead/throttled servers, bad credentials, and immediate pauses/cancels fail fast without claiming a full window; later batches fan out immediately while preserving ADR 0014 `claimBatch` before send and ADR 0018 slot pacing.
    const shouldProbeFirst =
      message.batch === 0 && chunkSize > 1 && batch.recipients.length > 1;

    if (shouldProbeFirst) {
      yield* processChunk(batch.recipients.slice(0, 1));
    }

    yield* deliverRemainingRecipients(
      shouldProbeFirst ? batch.recipients.slice(1) : batch.recipients
    );

    const allowRefill =
      !(yield* Ref.get(stopped)) && !(yield* Ref.get(anyPutOff));

    const unsettled = yield* settle(allowRefill);

    // WARNING: a paused or cancelled Campaign's batch is done for now; resuming queues again every batch with anyone left, so asking the queue to deliver it again would only spend its retries.
    if (yield* Ref.get(stopped)) {
      return;
    }

    if (yield* Ref.get(anyPutOff)) {
      return yield* new BatchDeferred();
    }

    if (unsettled) {
      return yield* new BatchStillSending();
    }
  }).pipe(asQueuedFor(message));

const prepareCampaignSnapshot = (message: PrepareCampaignSnapshot) =>
  Effect.gen(function* prepareSnapshot() {
    const campaigns = yield* Campaigns;
    const queue = yield* Queue;

    const lane = yield* resolveCampaignDispatchLane(
      message.organizationId,
      message.lane
    );

    const dispatchWindowSize = campaignDispatchWindowSizeFor(lane);
    const hardQuotaReached = yield* isOrganizationHardQuotaReached;

    const started = yield* campaigns.prepareSnapshotChunk(
      message.campaignId,
      SEND_BATCH_SIZE,
      queue.enqueue([
        new PrepareCampaignSnapshot({
          campaignId: message.campaignId,
          lane,
          organizationId: message.organizationId,
        }),
      ]),
      (batches) =>
        hardQuotaReached
          ? Effect.void
          : queue.enqueue(
              batchMessages(
                message.organizationId,
                message.campaignId,
                batches,
                lane
              )
            ),
      dispatchWindowSize
    );

    if (Option.isSome(started)) {
      const startedCampaign = started.value;

      if (hardQuotaReached || (yield* isOrganizationHardQuotaReached)) {
        yield* campaigns.pause(message.campaignId).pipe(
          Effect.catchTags({
            CampaignNotFound: () => Effect.void,
            CampaignNotSending: () => Effect.void,
          })
        );

        return;
      }

      yield* whenTelemetryEnabled(
        Effect.gen(function* recordPreparedCampaignStarted() {
          const connections = yield* Effect.serviceOption(ProviderConnections);

          const provider = Option.isSome(connections)
            ? (yield* connections.value.all).find(
                (item) => item.id === startedCampaign.providerConnectionId
              )?.provider
            : undefined;

          if (provider !== undefined) {
            yield* captureTelemetry({
              event: "campaign_started",
              organizationId: message.organizationId,
              properties: {
                excluded_list_count: startedCampaign.excludedListIds.length,
                mode:
                  startedCampaign.schedule === null ? "immediate" : "scheduled",
                provider,
                recipient_bucket: bucketCount(startedCampaign.recipients.total),
                target_list_count: startedCampaign.listIds.length,
                tracking_enabled:
                  startedCampaign.trackOpens || startedCampaign.trackClicks,
              },
            });
          }
        })
      );
    }
  }).pipe(asQueuedFor(message));

const evaluateCampaignSample = (message: EvaluateCampaignSample) =>
  Effect.gen(function* evaluateSample() {
    const organizations = yield* Organizations;
    const campaigns = yield* Campaigns;

    const blockedByOrgState =
      (yield* organizations.isSuspended) ||
      (yield* isOrganizationBillingReadOnly);

    const withinVolumeLimit = blockedByOrgState
      ? false
      : yield* requireCampaignVolumeAvailable.pipe(
          Effect.as(true),
          Effect.catchTag("PlanVolumeLimitReached", () => Effect.succeed(false))
        );

    const pauseInsteadOfDispatch = blockedByOrgState || !withinVolumeLimit;

    if (pauseInsteadOfDispatch) {
      yield* campaigns.evaluateSample(
        message.campaignId,
        message.evaluateAt,
        () => Effect.void,
        undefined,
        undefined,
        undefined,
        true
      );

      return;
    }

    const connections = yield* ProviderConnections;
    const queue = yield* Queue;
    const scheduler = yield* Scheduler;
    const now = yield* DateTime.now;
    const lane = yield* resolveCampaignDispatchLane(message.organizationId);
    const dispatchWindowSize = campaignDispatchWindowSizeFor(lane);

    const campaign = yield* campaigns
      .get(message.campaignId)
      .pipe(Effect.option);

    const waitingOnSampleHold =
      Option.isSome(campaign) &&
      campaign.value.status === "sending" &&
      campaign.value.sampleSize !== null &&
      campaign.value.sampleEvaluateAt !== null &&
      campaign.value.sampleEvaluatedAt === null &&
      DateTime.toEpochMillis(campaign.value.sampleEvaluateAt) ===
        DateTime.toEpochMillis(message.evaluateAt);

    if (!waitingOnSampleHold) {
      return;
    }

    if (campaign.value.providerConnectionId !== null) {
      const connection = yield* connections
        .get(campaign.value.providerConnectionId)
        .pipe(Effect.option);

      if (
        Option.isSome(connection) &&
        connection.value.provider === "smtp" &&
        connection.value.bounceMailbox !== null
      ) {
        yield* pollSmtpBounceMailbox(connection.value.id).pipe(
          catchNonInterruptCause((cause) =>
            Effect.logWarning(
              "Pre-sample IMAP bounce mailbox poll failed; continuing evaluation",
              { cause: scrubLogText(Cause.pretty(cause)) }
            )
          )
        );
      }
    }

    const autoPaused = yield* campaigns.evaluateSample(
      message.campaignId,
      message.evaluateAt,
      (batches) =>
        queue.enqueue(
          batchMessages(
            message.organizationId,
            message.campaignId,
            batches,
            lane
          )
        ),
      dispatchWindowSize,
      now,
      (expectedDay, at) =>
        scheduler.schedule(
          new AdvanceCampaignWarmup({
            campaignId: message.campaignId,
            expectedDay,
            organizationId: message.organizationId,
            sliceAt: at,
          }),
          at
        ),
      false
    );

    if (Option.isSome(autoPaused)) {
      yield* notifyOwnersCampaignAutoPaused(autoPaused.value);
    }
  }).pipe(asQueuedFor(message));

const evaluateCampaignAbTest = (message: EvaluateCampaignAbTest) =>
  Effect.gen(function* evaluateAbTest() {
    const organizations = yield* Organizations;
    const campaigns = yield* Campaigns;

    if (campaigns.evaluateAbTest === undefined) {
      return;
    }

    const blockedByOrgState =
      (yield* organizations.isSuspended) ||
      (yield* isOrganizationBillingReadOnly);

    const withinVolumeLimit = blockedByOrgState
      ? false
      : yield* requireCampaignVolumeAvailable.pipe(
          Effect.as(true),
          Effect.catchTag("PlanVolumeLimitReached", () => Effect.succeed(false))
        );

    const pauseInsteadOfDispatch = blockedByOrgState || !withinVolumeLimit;

    if (pauseInsteadOfDispatch) {
      yield* campaigns.evaluateAbTest(
        message.campaignId,
        message.evaluateAt,
        () => Effect.void,
        undefined,
        true
      );

      return;
    }

    const queue = yield* Queue;
    const lane = yield* resolveCampaignDispatchLane(message.organizationId);
    const dispatchWindowSize = campaignDispatchWindowSizeFor(lane);

    yield* campaigns.evaluateAbTest(
      message.campaignId,
      message.evaluateAt,
      (batches) =>
        queue.enqueue(
          batchMessages(
            message.organizationId,
            message.campaignId,
            batches,
            lane
          )
        ),
      dispatchWindowSize,
      false
    );
  }).pipe(asQueuedFor(message));

const advanceCampaignWarmup = (message: AdvanceCampaignWarmup) =>
  Effect.gen(function* advanceWarmup() {
    const organizations = yield* Organizations;
    const campaigns = yield* Campaigns;

    const blockedByOrgState =
      (yield* organizations.isSuspended) ||
      (yield* isOrganizationBillingReadOnly);

    const withinVolumeLimit = blockedByOrgState
      ? false
      : yield* requireCampaignVolumeAvailable.pipe(
          Effect.as(true),
          Effect.catchTag("PlanVolumeLimitReached", () => Effect.succeed(false))
        );

    const pauseInsteadOfDispatch = blockedByOrgState || !withinVolumeLimit;

    if (pauseInsteadOfDispatch) {
      yield* campaigns.advanceWarmupDay(
        message.campaignId,
        message.expectedDay,
        message.sliceAt,
        () => Effect.void,
        undefined,
        true
      );

      return;
    }

    const queue = yield* Queue;
    const lane = yield* resolveCampaignDispatchLane(message.organizationId);
    const dispatchWindowSize = campaignDispatchWindowSizeFor(lane);

    yield* campaigns.advanceWarmupDay(
      message.campaignId,
      message.expectedDay,
      message.sliceAt,
      (batches) =>
        queue.enqueue(
          batchMessages(
            message.organizationId,
            message.campaignId,
            batches,
            lane
          )
        ),
      dispatchWindowSize,
      false
    );
  }).pipe(asQueuedFor(message));

const isEmailCurrentlyOptedOut = (emailAddress: string) =>
  Effect.gen(function* checkEmailStillOptedOut() {
    const contactsOpt = yield* Effect.serviceOption(Contacts);

    if (
      Option.isNone(contactsOpt) ||
      contactsOpt.value.findIdByEmail === undefined
    ) {
      return true;
    }

    const contactId = yield* contactsOpt.value.findIdByEmail(emailAddress);

    if (contactId === null) {
      return false;
    }

    const contact = yield* contactsOpt.value.get(contactId).pipe(Effect.option);

    if (Option.isNone(contact)) {
      return false;
    }

    return contact.value.optedOutAt !== null;
  });

/**
 * Does the work one queue message asks for (`EvaluateCampaignSample`,
 * `ProcessContactImport`, `SendCampaignBatch`, `SendConfirmationEmail`, or
 * `StartScheduledCampaign`):
 *
 * - `ProcessContactImport`: processes staged Contact CSV import rows in
 *   batches, updating progress atomically per batch and re-enqueueing when
 *   more rows remain.
 * - `SendCampaignBatch`: sends to the recipients in the batch that are still
 *   queued, one email each, through the Campaign's Provider Connection, and
 *   records what happened to each, until the Campaign is paused or cancelled.
 *   A Provider refusing one recipient doesn't stop the others; once its server
 *   can't be reached or refuses the connection, the rest of the batch is
 *   recorded with that failure without trying them. Each recipient is claimed
 *   before their email and recorded right after it, so however often a batch
 *   is delivered, no one is sent it twice (ADR 0014); a delivery that finds
 *   someone claimed by another that may still be sending fails with
 *   `BatchStillSending`, to be delivered again. An email the Provider puts off
 *   goes back in the queue, and the delivery fails with `BatchDeferred`, to
 *   be delivered again, except on the queue's last delivery of the batch
 *   (`attempt`, counting from 1, is more than `QUEUE_RETRIES`), where it's
 *   recorded failed.
 * - `SendConfirmationEmail`: sends one double opt-in confirmation email
 *   through the List's or Organization's Provider Connection (never the System
 *   Mailer), skipping Subscriptions that are no longer pending, opted-out
 *   Contacts, and Suppressed addresses, and retrying deferred sends up to
 *   `QUEUE_RETRIES`.
 * - `StartScheduledCampaign`: starts sending a due scheduled Campaign if it's
 *   still scheduled for that time, as sending it now would; if it can't, it
 *   becomes a draft again, saying why.
 */
export const handleQueueMessage = (message: QueueMessage, attempt: number) =>
  Effect.gen(function* handleMessage() {
    if (message._tag === "AdvanceAutomationRun") {
      return yield* advanceAutomationRun(message, attempt);
    }

    if (message._tag === "AdvanceCampaignWarmup") {
      return yield* advanceCampaignWarmup(message);
    }

    if (message._tag === "DeliverOutboundWebhook") {
      return yield* deliverOutboundWebhook(message, attempt);
    }

    if (message._tag === "EvaluateCampaignAbTest") {
      return yield* evaluateCampaignAbTest(message);
    }

    if (message._tag === "EvaluateCampaignSample") {
      return yield* evaluateCampaignSample(message);
    }

    if (message._tag === "PollSesAccountHealth") {
      return yield* pollSesAccountHealth(message.providerConnectionId).pipe(
        asQueuedFor(message)
      );
    }

    if (message._tag === "PollSmtpBounceMailbox") {
      return yield* pollSmtpBounceMailbox(message.providerConnectionId, {
        chainedPollCount: message.chainedPollCount,
      }).pipe(Effect.asVoid, asQueuedFor(message));
    }

    if (message._tag === "PrepareCampaignSnapshot") {
      return yield* prepareCampaignSnapshot(message);
    }

    if (message._tag === "ProcessContactImport") {
      return yield* processContactImport(message, attempt);
    }

    if (message._tag === "ProcessProviderFeedback") {
      return yield* processProviderFeedback(message, attempt).pipe(
        asQueuedFor(message)
      );
    }

    if (message._tag === "PurgeOrganization") {
      return yield* purgeTombstonedOrganization(message.organizationId).pipe(
        Effect.asVoid
      );
    }

    if (message._tag === "RunSunsetPolicyForOrganization") {
      const policiesOpt = yield* Effect.serviceOption(SunsetPolicies);

      if (Option.isNone(policiesOpt)) {
        return;
      }

      return yield* runSunsetPolicyForOrganization(message.organizationId).pipe(
        Effect.provideService(SunsetPolicies, policiesOpt.value),
        Effect.asVoid
      );
    }

    if (message._tag === "SendCampaignBatch") {
      return yield* sendCampaignBatch(message, attempt);
    }

    if (message._tag === "SendConfirmationEmail") {
      return yield* sendConfirmationEmail(message, attempt);
    }

    if (message._tag === "SendTransactionalMessage") {
      return yield* deliverTransactionalMessage(message, attempt);
    }

    if (message._tag === "SyncProviderSuppression") {
      return yield* syncProviderSuppression(message, attempt, {
        isStillOptedOut: isEmailCurrentlyOptedOut,
        isStillSuppressed: isEmailCurrentlySuppressed,
      }).pipe(asQueuedFor(message));
    }

    if (message._tag === "SyncSesTenantSuppressions") {
      return yield* syncSesTenantSuppressions(message).pipe(
        asQueuedFor(message)
      );
    }

    if (message._tag === "VerifySignupAddress") {
      return yield* verifySignupAddress(message);
    }

    return yield* startScheduledCampaign(message);
  });

/** Toggles a Campaign's public web archive publishing flag and optional issue slug. */
export const updateCampaignArchive = (
  id: CampaignId,
  input: CampaignArchiveUpdateInputValue
) =>
  Effect.gen(function* saveCampaignArchive() {
    const campaigns = yield* Campaigns;

    if (campaigns.updateArchive === undefined) {
      return yield* Effect.die(
        new Error("Campaigns.updateArchive is not implemented")
      );
    }

    return yield* campaigns.updateArchive(id, input);
  });

/**
 * Daily retention cleanup: prunes per-recipient `campaign_recipients` rows
 * belonging to terminal (`sent` or `cancelled`) Campaigns finished strictly
 * before the UTC month cutoff of `EVENT_RETENTION_MONTHS`, skipping completely
 * when retention is `"forever"`. Aggregate counts (`campaign_totals`,
 * `campaign_link_clicks`, `contact_engagement`) and the `campaigns` rows
 * themselves remain intact.
 */
export const pruneExpiredCampaignRecipients = Effect.gen(
  function* pruneExpiredRecipients() {
    const { window } = yield* EventRetention;

    if (window === "forever") {
      return 0;
    }

    const campaigns = yield* Campaigns;
    const now = yield* DateTime.now;
    const cutoff = eventRetentionCutoff(now, window);
    const result = yield* campaigns.pruneExpiredRecipients(cutoff);

    if (result.reachedLimit) {
      yield* Effect.logWarning(
        `Pruned ${result.deleted} expired campaign recipient rows before reaching the per-run maintenance chunk cap; remaining backlog will continue on the next daily run`
      ).pipe(
        Effect.annotateLogs({
          cutoff: DateTime.formatIso(cutoff),
          deleted: result.deleted,
          retentionMonths: window,
        })
      );
    } else if (result.deleted > 0) {
      yield* Effect.logInfo(
        `Pruned ${result.deleted} expired campaign recipient row${result.deleted === 1 ? "" : "s"} older than ${window} month${window === 1 ? "" : "s"}`
      ).pipe(
        Effect.annotateLogs({
          cutoff: DateTime.formatIso(cutoff),
          deleted: result.deleted,
          retentionMonths: window,
        })
      );
    }

    return result.deleted;
  }
);
