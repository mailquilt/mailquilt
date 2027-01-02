import type {
  BillingAccount,
  BillingAccountId,
  BillingAccountOrganizationsHealth,
  BillingFeedbackContext,
  BillingFeedbackReason,
  BillingInterval,
  BillingStatus,
  InstanceBillingAccount,
  InstanceBillingAccountPage,
  InstanceBillingAccountStatusFilter,
  OnboardingGoal,
  Organization,
  OrganizationBillingUsage,
  OrganizationId,
  OrganizationSendQuota,
  Plan,
  PlanVolumeLimitReached,
  PlanVolumeLimitScope,
  ReadOnlyReminderDay,
  TrialExtensionNotEligible,
  UsageAlertThreshold,
  UserId,
  BillingAccountNotFound,
  OrganizationLimitReached,
} from "@repo/domain";
import {
  BillingAccountReadOnly,
  BillingNotConfigured,
  BillingPlanChangeNotAllowed,
  HighVolumeVerificationRequired,
  InsufficientRole,
  OrganizationBilling,
  organizationLimitFor,
  OrganizationNotFound,
  OrganizationTwoFactorRequired,
  planSupportsExtraBurstBlocks,
  planSupportsExtraOrganizations,
  planSupportsExtraVolumeBlocks,
  requiresHighVolumeVerification,
} from "@repo/domain";
import { Cause, Context, DateTime, Duration, Effect, Option } from "effect";

import { CurrentUser, optionalCurrentUserId } from "../account/current-user.ts";
import { TrackingDomainCache } from "../delivery/tracking-domain-cache.ts";
import { ImageCache } from "../images/image-cache.ts";
import { Storage } from "../images/storage.ts";
import type { InstanceAdmin } from "../instance/instance-admin.ts";
import { DeploymentMode, PublicUrl } from "../instance/instance-config.ts";
import {
  sendBillingHighVolumeVerificationEmail,
  sendBillingPaymentFailedEmail,
  sendBillingReadOnlyReminderEmail,
  sendBillingUsageAlertEmail,
  sendOrganizationSoftQuotaAlertEmail,
  SystemMailer,
} from "../instance/system-mailer.ts";
import { SignupPageCache } from "../lists/signup-page-cache.ts";
import { scrubLogText } from "../observability/log-scrub.ts";
import { captureTelemetry } from "../observability/telemetry-port.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { PurgeOrganization } from "../organizations/purge-organization-job.ts";
import { Queue } from "../queue/queue.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";
import { InvalidBillingWebhookPayload } from "./billing-errors.ts";
import type { BillingWebhookEvent } from "./billing-provider.ts";
import { BillingProvider } from "./billing-provider.ts";

/** Maximum age accepted for incoming billing webhook timestamps (strictly shorter than `billing_webhook_events` retention). */
export const BILLING_WEBHOOK_MAX_AGE_DAYS = 7;

/** Detail returned when optimistic concurrency detects a concurrent billing account update. */
export const BILLING_CONCURRENT_UPDATE_DETAIL =
  "This billing account was updated by another request. Refresh and try again.";

/** Maximum allowed future clock skew for incoming billing webhook timestamps. */
export const BILLING_WEBHOOK_MAX_FUTURE_SKEW_MINUTES = 15;

const BILLING_WEBHOOK_MAX_AGE_MS = Duration.toMillis(
  Duration.days(BILLING_WEBHOOK_MAX_AGE_DAYS)
);

const BILLING_WEBHOOK_MAX_FUTURE_SKEW_MS = Duration.toMillis(
  Duration.minutes(BILLING_WEBHOOK_MAX_FUTURE_SKEW_MINUTES)
);

/** Lightweight Plan + status projection for dispatch-lane and guardrail lookups. */
export interface BillingPlanStatus {
  readonly plan: Plan;
  readonly status: BillingStatus;
}

/** Reference to an Organization on a Billing Account that requires 2FA. */
interface TwoFactorEnforcingOrganizationRef {
  readonly id: OrganizationId;
  readonly name: string;
}

/** Internal Billing Account record including provider IDs and current period usage. */
export interface BillingAccountRecord {
  readonly account: BillingAccount;
  readonly ownerEmail: string | null;
  readonly providerCustomerId: string | null;
  readonly providerSubscriptionId: string | null;
  readonly twoFactorEnforcingOrganization?:
    | TwoFactorEnforcingOrganizationRef
    | null
    | undefined;
  readonly usage: OrganizationBillingUsage;
}

/** Send-volume gate mode: `campaign` enforces 100%, `soft_buffer` enforces 110%. */
export type SendVolumeGateMode = "campaign" | "soft_buffer";

/** Owner alert atomically claimed when an Organization crosses its monthly soft send threshold. */
export interface OrganizationSoftQuotaAlert {
  readonly hardSendQuota: number | null;
  readonly organizationName: string;
  readonly ownerEmails: readonly string[];
  readonly sentCount: number;
  readonly softSendQuota: number;
}

/** Owner alert atomically claimed when a Billing Account or Organization crosses 80%, 100%, or its monthly soft send threshold. */
export interface BillingUsageAlert {
  readonly allowance: number;
  readonly organizationName: string | null;
  readonly orgSoftQuotaAlert?: OrganizationSoftQuotaAlert | null | undefined;
  readonly ownerEmails: readonly string[];
  readonly plan: Plan;
  readonly scope: PlanVolumeLimitScope;
  readonly sentCount: number;
  readonly softBufferLimit: number;
  readonly status: BillingStatus;
  readonly threshold: UsageAlertThreshold | "org_soft_quota";
}

/** Owner notification triggered atomically when a billing webhook transitions state. */
type BillingWebhookNotification =
  | {
      readonly _tag: "payment_failed";
      readonly graceEndsAt: DateTime.Utc;
      readonly ownerEmails: readonly string[];
    }
  | {
      readonly _tag: "read_only_day_1";
      readonly deleteAfter: DateTime.Utc;
      readonly ownerEmails: readonly string[];
    };

/** Non-PII metadata emitted when a `trialing` Billing Account converts to `active`. */
interface BillingTrialConversion {
  readonly billingAccountId: BillingAccountId;
  readonly billingInterval: BillingInterval;
  readonly ownerUserId: UserId | null;
  readonly plan: Plan;
}

/** Outcome of atomically applying a verified Merchant of Record webhook event. */
export interface AppliedBillingWebhookResult {
  readonly notification: BillingWebhookNotification | null;
  readonly status: "duplicate" | "ignored" | "processed";
  readonly trialConverted?: BillingTrialConversion | null | undefined;
}

/** An expired `trialing` Billing Account transitioned into `read_only`. */
interface ExpiredTrialAccount {
  readonly billingAccountId: BillingAccountId;
  readonly ownerUserId: UserId | null;
}

/** Counts and expired trial metadata returned by `expireTrialsAndGracePeriods`. */
interface ExpiredBillingAccountsResult {
  readonly expiredGraceCount: number;
  readonly expiredTrials: readonly ExpiredTrialAccount[];
}

/** A read-only owner reminder atomically claimed by daily billing maintenance. */
export interface DueReadOnlyReminder {
  readonly billingAccountId: BillingAccountId;
  readonly day: ReadOnlyReminderDay;
  readonly deleteAfter: DateTime.Utc;
  readonly ownerEmails: readonly string[];
}

/** An expired Organization permanently removed by daily billing maintenance. */
export interface PurgedBillingOrganization {
  readonly billingAccountId: BillingAccountId;
  readonly imageKeys: readonly string[];
  readonly organizationId: OrganizationId;
}

/** State transition returned when an instance admin updates high-volume verification. */
export type HighVolumeVerificationTransition =
  | "approved"
  | "declined"
  | "revoked"
  | "unchanged";

/** Outcome of updating a Billing Account's high-volume verification flag. */
export interface SetHighVolumeVerifiedResult {
  readonly account: InstanceBillingAccount;
  readonly transition: HighVolumeVerificationTransition;
}

/** Cursor and filter options for listing hosted Billing Accounts (ADR 0008). */
export interface InstanceBillingAccountFilter {
  readonly after?: BillingAccountId | undefined;
  readonly before?: BillingAccountId | undefined;
  readonly q?: string | undefined;
  readonly status?: InstanceBillingAccountStatusFilter | undefined;
}

/** Port: hosted Billing Accounts, send-volume metering, and webhook replay deduplication (ADR 0028). */
export class BillingAccounts extends Context.Service<
  BillingAccounts,
  {
    /**
     * Creates a hosted Organization attached to `ownerUserId`'s Billing Account
     * (creating a 14-day `trialing` account if none exists yet), enforcing both
     * `read_only` blocking and the Plan + extra-Organization limit under lock.
     */
    readonly createHostedOrganization: (
      ownerUserId: UserId,
      name: string,
      now: DateTime.Utc,
      onboardingGoal?: OnboardingGoal | null
    ) => Effect.Effect<
      Organization,
      BillingAccountReadOnly | OrganizationLimitReached
    >;
    /**
     * Returns the Billing Account and current-period usage summary linked to
     * `CurrentOrganization`, or `None` when unlinked. For Agency Plans, the
     * per-Organization breakdown is strictly scoped to Organizations belonging
     * to the same Billing Account that `actingUserId` owns or belongs to.
     */
    readonly forCurrentOrganization: (
      now: DateTime.Utc,
      actingUserId: UserId
    ) => Effect.Effect<
      Option.Option<BillingAccountRecord>,
      never,
      CurrentOrganization
    >;
    /**
     * Returns the multi-Organization deliverability health and monthly quota
     * snapshot for `CurrentOrganization`'s Billing Account when `actingUserId`
     * is the Billing Account owner, or `None` otherwise.
     */
    readonly organizationsHealthForCurrentBillingAccount: (
      now: DateTime.Utc,
      actingUserId: UserId
    ) => Effect.Effect<
      Option.Option<BillingAccountOrganizationsHealth>,
      never,
      CurrentOrganization
    >;
    /**
     * Updates an Organization's optional monthly soft/hard send quotas under
     * `billingAccountId`, returning `None` if `targetOrganizationId` does not
     * belong to that Billing Account.
     */
    readonly setOrganizationSendQuota: (input: {
      readonly actingUserTwoFactorEnabled?: boolean | undefined;
      readonly billingAccountId: BillingAccountId;
      readonly monthlyHardSendQuota: number | null;
      readonly monthlySoftSendQuota: number | null;
      readonly now: DateTime.Utc;
      readonly targetOrganizationId: OrganizationId;
    }) => Effect.Effect<
      Option.Option<OrganizationSendQuota>,
      OrganizationTwoFactorRequired
    >;
    /** Returns `true` iff `CurrentOrganization`'s Billing Account is in `read_only`. */
    readonly isCurrentOrganizationReadOnly: Effect.Effect<
      boolean,
      never,
      CurrentOrganization
    >;
    /** Returns `true` iff `organizationId`'s Billing Account is in `read_only`. */
    readonly isOrganizationReadOnly: (
      organizationId: OrganizationId
    ) => Effect.Effect<boolean>;
    /** Returns the Plan and status of `organizationId`'s linked Billing Account, or `None` when unlinked. */
    readonly planStatusForOrganization: (
      organizationId: OrganizationId
    ) => Effect.Effect<Option.Option<BillingPlanStatus>>;
    /**
     * Enforces monthly send-volume allowances for `CurrentOrganization`:
     * - `campaign`: fails with `PlanVolumeLimitReached` once at 100% of
     *   per-Organization (Agency) or combined Billing Account allowance.
     * - `soft_buffer`: grants Transactional Messages, active Automations, and
     *   confirmations a 10% soft buffer (up to 110%), then fails with
     *   `PlanVolumeLimitReached`.
     */
    readonly checkSendVolume: (
      mode: SendVolumeGateMode,
      now: DateTime.Utc,
      actingUserId?: UserId | null,
      intendedCount?: number
    ) => Effect.Effect<void, PlanVolumeLimitReached, CurrentOrganization>;
    /**
     * Atomically increments `billing_usage_periods.sent_count` for
     * `CurrentOrganization`'s active period after a Provider accepts an email,
     * and atomically claims a once-per-period 80% or 100% owner alert when a
     * threshold is crossed.
     */
    readonly recordAcceptedSend: (
      now: DateTime.Utc
    ) => Effect.Effect<
      Option.Option<BillingUsageAlert>,
      never,
      CurrentOrganization
    >;
    /**
     * Atomically increments `billing_usage_periods.sent_count` by `count` for
     * `CurrentOrganization`'s active period after a micro-batch of accepted
     * sends, and atomically claims a once-per-period 80% or 100% owner alert
     * when a threshold is crossed.
     */
    readonly recordAcceptedSends: (
      count: number,
      now: DateTime.Utc
    ) => Effect.Effect<
      Option.Option<BillingUsageAlert>,
      never,
      CurrentOrganization
    >;
    /**
     * Records `high_volume_verification_requested_at` on `CurrentOrganization`'s
     * Billing Account (idempotent if already requested) so instance admins see
     * pending >10M/month verification requests.
     */
    readonly requestHighVolumeVerification: (input: {
      readonly billingAccountId: BillingAccountId;
      readonly now: DateTime.Utc;
      readonly ownerUserId: UserId;
    }) => Effect.Effect<boolean, never, CurrentOrganization>;
    /**
     * Grants a one-time 7-day trial extension to `CurrentOrganization`'s
     * Billing Account under a row lock when eligible (never extended, no sends
     * yet, no subscription, `trialing` or unexpired `read_only`).
     */
    readonly extendTrial: (input: {
      readonly billingAccountId: BillingAccountId;
      readonly now: DateTime.Utc;
      readonly ownerUserId: UserId;
    }) => Effect.Effect<
      Option.Option<BillingAccount>,
      TrialExtensionNotEligible,
      CurrentOrganization
    >;
    /** Persists a Plan, BillingInterval, and add-on update after the provider accepts it. */
    readonly updateSubscriptionPlan: (input: {
      readonly billingAccountId: BillingAccountId;
      readonly billingInterval: BillingInterval;
      readonly expectedPlanState?:
        | {
            readonly billingInterval: BillingInterval;
            readonly extraBurstBlocks: number;
            readonly extraOrganizations: number;
            readonly extraVolumeBlocks: number;
            readonly plan: Plan;
            readonly providerSubscriptionId: string;
            readonly status: BillingStatus;
          }
        | undefined;
      readonly expectedUpdatedAt?: DateTime.Utc | undefined;
      readonly extraBurstBlocks: number;
      readonly extraOrganizations: number;
      readonly extraVolumeBlocks: number;
      readonly now: DateTime.Utc;
      readonly plan: Plan;
    }) => Effect.Effect<
      BillingAccount,
      | BillingAccountNotFound
      | BillingPlanChangeNotAllowed
      | HighVolumeVerificationRequired
    >;
    /**
     * Atomically records `(event.provider, event.eventId)` in
     * `billing_webhook_events` and applies any Billing Account transition inside
     * the same transaction so replayed events are exact no-ops.
     */
    readonly applyWebhookEvent: (
      event: BillingWebhookEvent,
      now: DateTime.Utc
    ) => Effect.Effect<AppliedBillingWebhookResult>;
    /** Lists one cursor-paginated page of hosted Billing Accounts with current-period usage, newest first by ID (ADR 0008). */
    readonly listAll: (
      now: DateTime.Utc,
      filter?: InstanceBillingAccountFilter
    ) => Effect.Effect<InstanceBillingAccountPage, never, InstanceAdmin>;
    /** Instance-admin control to enable or disable comped `beta` status and its optional send limit. */
    readonly setBeta: (
      billingAccountId: BillingAccountId,
      input: {
        readonly betaMonthlyLimit: number | null;
        readonly enabled: boolean;
      },
      now: DateTime.Utc
    ) => Effect.Effect<
      InstanceBillingAccount,
      BillingAccountNotFound,
      InstanceAdmin
    >;
    /** Instance-admin control to toggle `high_volume_verified_at` (>10M/mo gate). */
    readonly setHighVolumeVerified: (
      billingAccountId: BillingAccountId,
      verified: boolean,
      now: DateTime.Utc
    ) => Effect.Effect<
      SetHighVolumeVerifiedResult,
      BillingAccountNotFound,
      InstanceAdmin
    >;
    /**
     * Transitions expired `trialing` (`trial_ends_at <= now`) and expired
     * `past_due` (`grace_ends_at <= now`) accounts into `read_only` (30-day
     * export window) and pauses active Campaigns and Automations across their
     * Organizations.
     */
    readonly expireTrialsAndGracePeriods: (
      now: DateTime.Utc
    ) => Effect.Effect<ExpiredBillingAccountsResult>;
    /**
     * Atomically claims Day 1, Day 23, and Day 29 owner reminder emails due for
     * `read_only` Billing Accounts whose `delete_after > now`.
     */
    readonly claimDueReadOnlyReminders: (
      now: DateTime.Utc
    ) => Effect.Effect<readonly DueReadOnlyReminder[]>;
    /**
     * Tombstones Organizations whose Billing Account is in `read_only` with
     * `delete_after <= now`, optionally running `enqueuePurge` inside each
     * tombstone transaction so asynchronous row reclamation is committed
     * atomically (ADR 0050).
     */
    readonly purgeExpiredOrganizations: (
      now: DateTime.Utc,
      enqueuePurge?: (organizationId: OrganizationId) => Effect.Effect<void>
    ) => Effect.Effect<readonly PurgedBillingOrganization[]>;
    /** Drains any buffered `billing_usage_periods` deltas to Postgres. No-op when unbatched. */
    readonly flushUsage?: Effect.Effect<void>;
    /** Evicts cached billing guard state for `billingAccountId` locally and across replicas. */
    readonly invalidateAccountCache?: (
      billingAccountId: BillingAccountId
    ) => Effect.Effect<void>;
  }
>()("@repo/core/BillingAccounts") {}

const IMAGE_DELETE_CONCURRENCY = 8;

const requireBillingAccountOwner = (record: BillingAccountRecord) =>
  record.account.isBillingAccountOwner
    ? Effect.void
    : Effect.fail(new InsufficientRole({ required: "owner" }));

const requireBillingAccountTwoFactor = (
  record: BillingAccountRecord,
  user: { readonly twoFactorEnabled?: boolean | undefined }
) => {
  const enforcing = record.twoFactorEnforcingOrganization;

  if (
    enforcing !== null &&
    enforcing !== undefined &&
    user.twoFactorEnabled !== true
  ) {
    return Effect.fail(
      new OrganizationTwoFactorRequired({
        detail:
          "This billing account includes an organization that requires two-factor authentication. Set up 2FA on your account to continue.",
        organizationId: enforcing.id,
        organizationName: enforcing.name,
      })
    );
  }

  return Effect.void;
};

const validatePlanAndAddOns = (input: {
  readonly extraBurstBlocks: number;
  readonly extraOrganizations: number;
  readonly extraVolumeBlocks: number;
  readonly highVolumeVerifiedAt: DateTime.Utc | null;
  readonly organizationCount: number;
  readonly plan: Plan;
}) =>
  Effect.gen(function* checkPlanRules() {
    if (
      input.extraOrganizations > 0 &&
      !planSupportsExtraOrganizations(input.plan)
    ) {
      return yield* new BillingPlanChangeNotAllowed({
        detail:
          "Extra organizations are only available on Pro, Scale, and Agency plans.",
      });
    }

    if (
      input.extraBurstBlocks > 0 &&
      !planSupportsExtraBurstBlocks(input.plan)
    ) {
      return yield* new BillingPlanChangeNotAllowed({
        detail:
          "Extra +1M/mo burst packs are only available on Pro and Agency plans.",
      });
    }

    if (
      input.extraVolumeBlocks > 0 &&
      !planSupportsExtraVolumeBlocks(input.plan)
    ) {
      return yield* new BillingPlanChangeNotAllowed({
        detail:
          "Extra 10M/mo volume blocks are only available on the Scale and Agency plans.",
      });
    }

    if (
      requiresHighVolumeVerification({
        extraBurstBlocks: input.extraBurstBlocks,
        extraVolumeBlocks: input.extraVolumeBlocks,
        plan: input.plan,
      }) &&
      input.highVolumeVerifiedAt === null
    ) {
      return yield* new HighVolumeVerificationRequired({
        detail:
          "Purchasing volume capacity above 10M emails/month requires one-time high-volume account verification by an instance admin.",
      });
    }

    const newLimit = organizationLimitFor(input.plan, input.extraOrganizations);

    if (input.organizationCount > newLimit) {
      return yield* new BillingPlanChangeNotAllowed({
        detail: `This billing account currently has ${input.organizationCount} organizations, which exceeds the ${newLimit}-organization limit for the chosen plan.`,
      });
    }
  });

/**
 * Returns `true` iff `MAILQUILT_HOSTED=true` and `CurrentOrganization`'s
 * Billing Account is in `read_only`. Always `false` on self-hosted installs.
 */
export const isOrganizationBillingReadOnly = Effect.gen(
  function* checkCurrentOrgBillingReadOnly() {
    const mode = yield* Effect.serviceOption(DeploymentMode);

    if (Option.isNone(mode) || !mode.value.hosted) {
      return false;
    }

    const billingAccounts = yield* Effect.serviceOption(BillingAccounts);

    if (Option.isNone(billingAccounts)) {
      return yield* Effect.die(
        new Error(
          "BillingAccounts service is required when MAILQUILT_HOSTED=true"
        )
      );
    }

    const currentOrg = yield* CurrentOrganization;

    if (currentOrg.billingReadOnly !== undefined) {
      return currentOrg.billingReadOnly;
    }

    return yield* billingAccounts.value.isCurrentOrganizationReadOnly;
  }
);

/**
 * Returns `true` iff `MAILQUILT_HOSTED=true` and `organizationId`'s
 * Billing Account is in `read_only`. Always `false` on self-hosted installs.
 */
export const isOrganizationIdBillingReadOnly = (
  organizationId: OrganizationId
) =>
  Effect.gen(function* checkOrgIdBillingReadOnly() {
    const mode = yield* Effect.serviceOption(DeploymentMode);

    if (Option.isNone(mode) || !mode.value.hosted) {
      return false;
    }

    const billingAccounts = yield* Effect.serviceOption(BillingAccounts);

    if (Option.isNone(billingAccounts)) {
      return yield* Effect.die(
        new Error(
          "BillingAccounts service is required when MAILQUILT_HOSTED=true"
        )
      );
    }

    return yield* billingAccounts.value.isOrganizationReadOnly(organizationId);
  });

/**
 * Fails with `BillingAccountReadOnly` when `MAILQUILT_HOSTED=true` and
 * `CurrentOrganization`'s Billing Account is in `read_only`. Completely inert
 * when `MAILQUILT_HOSTED=false`.
 */
export const requireBillingAccountWritable = Effect.gen(
  function* checkBillingWritable() {
    if (yield* isOrganizationBillingReadOnly) {
      return yield* new BillingAccountReadOnly();
    }
  }
);

const checkHostedSendVolume = (mode: SendVolumeGateMode, intendedCount = 0) =>
  Effect.gen(function* enforceHostedSendVolume() {
    const deployment = yield* Effect.serviceOption(DeploymentMode);

    if (Option.isNone(deployment) || !deployment.value.hosted) {
      return;
    }

    const billingAccounts = yield* Effect.serviceOption(BillingAccounts);

    if (Option.isNone(billingAccounts)) {
      return yield* Effect.die(
        new Error(
          "BillingAccounts service is required when MAILQUILT_HOSTED=true"
        )
      );
    }

    const now = yield* DateTime.now;
    const actingUserId = Option.getOrNull(yield* optionalCurrentUserId);

    yield* billingAccounts.value.checkSendVolume(
      mode,
      now,
      actingUserId,
      intendedCount
    );
  });

/**
 * Blocks starting or scheduling a new Campaign once the hosted Billing Account
 * (or Agency Organization) reaches 100% of its monthly send allowance.
 * Completely inert (zero DB queries) when `MAILQUILT_HOSTED=false`.
 */
export const requireCampaignVolumeAvailable = checkHostedSendVolume("campaign");

/**
 * Enforces the 110% soft buffer (and any per-Organization monthly hard send
 * quota) for a planned send of `intendedCount` recipients on hosted installs.
 * Completely inert (zero DB queries) when `MAILQUILT_HOSTED=false`.
 */
export const requireSoftBufferVolumeAvailableFor = (intendedCount = 0) =>
  checkHostedSendVolume("soft_buffer", intendedCount);

/**
 * Enforces the 110% soft buffer for Transactional Messages, active Automation
 * Send Steps, and double opt-in confirmations on hosted installs. Completely
 * inert (zero DB queries) when `MAILQUILT_HOSTED=false`.
 */
export const requireSoftBufferVolumeAvailable =
  requireSoftBufferVolumeAvailableFor();

/**
 * Atomically increments monthly accepted send volume by `count` for
 * `CurrentOrganization` after a Provider accepts a micro-batch of emails, and
 * dispatches any newly claimed 80% or 100% owner alert email via the System
 * Mailer. Completely inert (zero DB writes, zero queries, zero emails) when
 * `MAILQUILT_HOSTED=false` or `count <= 0`.
 */
export const recordHostedAcceptedSends = (count: number) =>
  Effect.gen(function* recordAcceptedHostedSends() {
    if (count <= 0) {
      return;
    }

    const deployment = yield* Effect.serviceOption(DeploymentMode);

    if (Option.isNone(deployment) || !deployment.value.hosted) {
      return;
    }

    const billingAccounts = yield* Effect.serviceOption(BillingAccounts);

    if (Option.isNone(billingAccounts)) {
      return yield* Effect.die(
        new Error(
          "BillingAccounts service is required when MAILQUILT_HOSTED=true"
        )
      );
    }

    const now = yield* DateTime.now;

    const claimedAlert = yield* billingAccounts.value.recordAcceptedSends(
      count,
      now
    );

    if (Option.isNone(claimedAlert)) {
      return;
    }

    const mailer = yield* Effect.serviceOption(SystemMailer);

    if (Option.isNone(mailer)) {
      return;
    }

    const alert = claimedAlert.value;

    if (alert.threshold === "org_soft_quota") {
      const soft = alert.orgSoftQuotaAlert;

      if (soft !== null && soft !== undefined) {
        for (const to of soft.ownerEmails) {
          yield* sendOrganizationSoftQuotaAlertEmail({
            hardSendQuota: soft.hardSendQuota,
            organizationName: soft.organizationName,
            sentCount: soft.sentCount,
            softSendQuota: soft.softSendQuota,
            to,
          }).pipe(Effect.provideService(SystemMailer, mailer.value));
        }
      }

      return;
    }

    for (const to of alert.ownerEmails) {
      yield* sendBillingUsageAlertEmail({
        allowance: alert.allowance,
        organizationName: alert.organizationName,
        plan: alert.plan,
        scope: alert.scope,
        sentCount: alert.sentCount,
        softBufferLimit: alert.softBufferLimit,
        status: alert.status,
        threshold: alert.threshold,
        to,
      }).pipe(Effect.provideService(SystemMailer, mailer.value));
    }

    if (
      alert.orgSoftQuotaAlert !== null &&
      alert.orgSoftQuotaAlert !== undefined
    ) {
      const soft = alert.orgSoftQuotaAlert;

      for (const to of soft.ownerEmails) {
        yield* sendOrganizationSoftQuotaAlertEmail({
          hardSendQuota: soft.hardSendQuota,
          organizationName: soft.organizationName,
          sentCount: soft.sentCount,
          softSendQuota: soft.softSendQuota,
          to,
        }).pipe(Effect.provideService(SystemMailer, mailer.value));
      }
    }
  });

/**
 * Atomically increments monthly accepted send volume by 1 for
 * `CurrentOrganization` after a Provider accepts an email, and dispatches any
 * newly claimed 80% or 100% owner alert email via the System Mailer.
 * Completely inert (zero DB writes, zero queries, zero emails) when
 * `MAILQUILT_HOSTED=false`.
 */
export const recordHostedAcceptedSend = recordHostedAcceptedSends(1);

/** Returns billing state and current-period usage summary for `CurrentOrganization` (`null` on self-hosted). */
export const getOrganizationBilling = Effect.gen(
  function* readOrganizationBilling() {
    const { hosted } = yield* DeploymentMode;
    const provider = yield* BillingProvider;

    if (!hosted) {
      return new OrganizationBilling({
        billingAccount: null,
        billingConfigured: false,
        hosted: false,
        usage: null,
      });
    }

    const billingAccounts = yield* BillingAccounts;
    const user = yield* CurrentUser;
    const now = yield* DateTime.now;
    const record = yield* billingAccounts.forCurrentOrganization(now, user.id);

    if (Option.isSome(record)) {
      yield* requireBillingAccountTwoFactor(record.value, user);
    }

    return new OrganizationBilling({
      billingAccount: Option.match(record, {
        onNone: () => null,
        onSome: (found) => found.account,
      }),
      billingConfigured: provider.configured,
      hosted: true,
      usage: Option.match(record, {
        onNone: () => null,
        onSome: (found) => found.usage,
      }),
    });
  }
);

/**
 * Returns the Billing-Account-wide multi-Organization deliverability health
 * and monthly send-quota snapshot (hosted-only, strictly Billing Account owner).
 */
export const getBillingAccountOrganizationsHealth = Effect.gen(
  function* readBillingAccountOrganizationsHealth() {
    const { hosted } = yield* DeploymentMode;

    if (!hosted) {
      return yield* new BillingNotConfigured();
    }

    const billingAccounts = yield* BillingAccounts;
    const user = yield* CurrentUser;
    const now = yield* DateTime.now;
    const record = yield* billingAccounts.forCurrentOrganization(now, user.id);

    if (Option.isNone(record)) {
      return yield* new OrganizationNotFound();
    }

    yield* requireBillingAccountOwner(record.value);
    yield* requireBillingAccountTwoFactor(record.value, user);

    const health =
      yield* billingAccounts.organizationsHealthForCurrentBillingAccount(
        now,
        user.id
      );

    if (Option.isNone(health)) {
      return yield* new OrganizationNotFound();
    }

    return health.value;
  }
);

/**
 * Updates an Organization's optional monthly soft alert threshold and hard send
 * cap within the caller's hosted Billing Account (Billing Account owner only).
 */
export const setOrganizationSendQuota = (
  targetOrganizationId: OrganizationId,
  input: {
    readonly monthlyHardSendQuota: number | null;
    readonly monthlySoftSendQuota: number | null;
  }
) =>
  Effect.gen(function* updateOrgSendQuota() {
    const { hosted } = yield* DeploymentMode;

    if (!hosted) {
      return yield* new BillingNotConfigured();
    }

    const billingAccounts = yield* BillingAccounts;
    const user = yield* CurrentUser;
    const now = yield* DateTime.now;
    const record = yield* billingAccounts.forCurrentOrganization(now, user.id);

    if (Option.isNone(record)) {
      return yield* new OrganizationNotFound();
    }

    yield* requireBillingAccountOwner(record.value);
    yield* requireBillingAccountTwoFactor(record.value, user);

    const updated = yield* billingAccounts.setOrganizationSendQuota({
      actingUserTwoFactorEnabled: user.twoFactorEnabled === true,
      billingAccountId: record.value.account.id,
      monthlyHardSendQuota: input.monthlyHardSendQuota,
      monthlySoftSendQuota: input.monthlySoftSendQuota,
      now,
      targetOrganizationId,
    });

    if (Option.isNone(updated)) {
      return yield* new OrganizationNotFound();
    }

    return updated.value;
  });

/** Creates a hosted Plan checkout session for `CurrentOrganization`'s Billing Account. */
export const createBillingCheckout = (input: {
  readonly billingInterval: BillingInterval;
  readonly extraBurstBlocks?: number | undefined;
  readonly extraOrganizations?: number | undefined;
  readonly extraVolumeBlocks?: number | undefined;
  readonly plan: Plan;
}) =>
  Effect.gen(function* startBillingCheckout() {
    const { hosted } = yield* DeploymentMode;
    const provider = yield* BillingProvider;

    if (!(hosted && provider.configured)) {
      return yield* new BillingNotConfigured();
    }

    const user = yield* CurrentUser;
    const publicUrl = yield* PublicUrl;
    const billingAccounts = yield* BillingAccounts;
    const now = yield* DateTime.now;

    const record = yield* billingAccounts.forCurrentOrganization(now, user.id);

    if (Option.isNone(record)) {
      return yield* new OrganizationNotFound();
    }

    yield* requireBillingAccountOwner(record.value);
    yield* requireBillingAccountTwoFactor(record.value, user);

    const extraBurstBlocks = input.extraBurstBlocks ?? 0;
    const extraOrganizations = input.extraOrganizations ?? 0;
    const extraVolumeBlocks = input.extraVolumeBlocks ?? 0;
    const { account, providerSubscriptionId } = record.value;

    if (
      providerSubscriptionId !== null &&
      (account.status === "active" || account.status === "past_due")
    ) {
      return yield* new BillingPlanChangeNotAllowed({
        detail:
          "This billing account already has an active subscription. Use Change plan, Add-ons, or the billing portal to modify it.",
      });
    }

    if (
      extraOrganizations > 0 ||
      extraBurstBlocks > 0 ||
      extraVolumeBlocks > 0
    ) {
      return yield* new BillingPlanChangeNotAllowed({
        detail:
          "Add-ons are billed after checkout through a plan update. Complete checkout for your base plan first, then add extra organizations, +1M burst packs, or +10M volume blocks under Add-ons.",
      });
    }

    if (!planSupportsExtraOrganizations(input.plan)) {
      yield* validatePlanAndAddOns({
        extraBurstBlocks: 0,
        extraOrganizations: 0,
        extraVolumeBlocks: 0,
        highVolumeVerifiedAt: account.highVolumeVerifiedAt,
        organizationCount: account.organizationCount,
        plan: input.plan,
      });
    }

    const successUrl = `${publicUrl.origin}/billing?checkout=success`;
    const currentOrg = yield* Effect.serviceOption(CurrentOrganization);

    const session = yield* provider.createCheckoutSession({
      billingAccountId: account.id,
      billingInterval: input.billingInterval,
      customerEmail: record.value.ownerEmail ?? user.email,
      plan: input.plan,
      successUrl,
    });

    yield* captureTelemetry({
      billingAccountId: account.id,
      event: "billing_checkout_started",
      organizationId: Option.isSome(currentOrg)
        ? currentOrg.value.id
        : undefined,
      properties: {
        billing_interval: input.billingInterval,
        plan: input.plan,
      },
      userId: user.id,
    });

    return session;
  });

/** Creates a Merchant of Record customer portal URL for `CurrentOrganization`'s Billing Account. */
export const createBillingPortal = Effect.gen(function* openBillingPortal() {
  const { hosted } = yield* DeploymentMode;
  const provider = yield* BillingProvider;

  if (!(hosted && provider.configured)) {
    return yield* new BillingNotConfigured();
  }

  const billingAccounts = yield* BillingAccounts;
  const user = yield* CurrentUser;
  const now = yield* DateTime.now;
  const record = yield* billingAccounts.forCurrentOrganization(now, user.id);

  if (Option.isNone(record)) {
    return yield* new OrganizationNotFound();
  }

  yield* requireBillingAccountOwner(record.value);
  yield* requireBillingAccountTwoFactor(record.value, user);

  const { providerCustomerId } = record.value;

  if (providerCustomerId === null) {
    return yield* new BillingPlanChangeNotAllowed({
      detail:
        "This billing account does not have an active billing customer record yet. Complete checkout first.",
    });
  }

  return yield* provider.createPortalSession({ providerCustomerId });
});

/** Updates an active hosted subscription's Plan, interval, or add-on quantities. */
export const updateBillingPlan = (input: {
  readonly billingInterval: BillingInterval;
  readonly expectedUpdatedAt?: DateTime.Utc | undefined;
  readonly extraBurstBlocks?: number | undefined;
  readonly extraOrganizations: number;
  readonly extraVolumeBlocks: number;
  readonly plan: Plan;
}) =>
  Effect.gen(function* changeBillingPlan() {
    const { hosted } = yield* DeploymentMode;
    const provider = yield* BillingProvider;

    if (!(hosted && provider.configured)) {
      return yield* new BillingNotConfigured();
    }

    const billingAccounts = yield* BillingAccounts;
    const user = yield* CurrentUser;
    const now = yield* DateTime.now;
    const record = yield* billingAccounts.forCurrentOrganization(now, user.id);

    if (Option.isNone(record)) {
      return yield* new OrganizationNotFound();
    }

    yield* requireBillingAccountOwner(record.value);
    yield* requireBillingAccountTwoFactor(record.value, user);

    const { account, providerSubscriptionId } = record.value;

    if (
      input.expectedUpdatedAt !== undefined &&
      DateTime.toEpochMillis(account.updatedAt) !==
        DateTime.toEpochMillis(input.expectedUpdatedAt)
    ) {
      return yield* new BillingPlanChangeNotAllowed({
        detail: BILLING_CONCURRENT_UPDATE_DETAIL,
      });
    }

    if (
      providerSubscriptionId === null ||
      (account.status !== "active" && account.status !== "past_due")
    ) {
      return yield* new BillingPlanChangeNotAllowed({
        detail:
          "Start a paid subscription through checkout before modifying plan add-ons.",
      });
    }

    const extraBurstBlocks = input.extraBurstBlocks ?? 0;

    yield* validatePlanAndAddOns({
      extraBurstBlocks,
      extraOrganizations: input.extraOrganizations,
      extraVolumeBlocks: input.extraVolumeBlocks,
      highVolumeVerifiedAt: account.highVolumeVerifiedAt,
      organizationCount: account.organizationCount,
      plan: input.plan,
    });

    const previous = {
      billingAccountId: account.id,
      billingInterval: account.billingInterval,
      extraBurstBlocks: account.extraBurstBlocks,
      extraOrganizations: account.extraOrganizations,
      extraVolumeBlocks: account.extraVolumeBlocks,
      plan: account.plan,
      providerSubscriptionId,
    };

    const planChanged =
      previous.plan !== input.plan ||
      previous.billingInterval !== input.billingInterval ||
      previous.extraOrganizations !== input.extraOrganizations ||
      previous.extraBurstBlocks !== extraBurstBlocks ||
      previous.extraVolumeBlocks !== input.extraVolumeBlocks;

    yield* provider.updateSubscription({
      billingAccountId: account.id,
      billingInterval: input.billingInterval,
      extraBurstBlocks,
      extraOrganizations: input.extraOrganizations,
      extraVolumeBlocks: input.extraVolumeBlocks,
      plan: input.plan,
      providerSubscriptionId,
    });

    const updatedAt = yield* DateTime.now;

    yield* billingAccounts
      .updateSubscriptionPlan({
        billingAccountId: account.id,
        billingInterval: input.billingInterval,
        expectedPlanState: {
          billingInterval: account.billingInterval,
          extraBurstBlocks: account.extraBurstBlocks,
          extraOrganizations: account.extraOrganizations,
          extraVolumeBlocks: account.extraVolumeBlocks,
          plan: account.plan,
          providerSubscriptionId,
          status: account.status,
        },
        expectedUpdatedAt: account.updatedAt,
        extraBurstBlocks,
        extraOrganizations: input.extraOrganizations,
        extraVolumeBlocks: input.extraVolumeBlocks,
        now: updatedAt,
        plan: input.plan,
      })
      .pipe(
        Effect.onError((cause) => {
          const failure = Cause.findErrorOption(cause);

          const isConcurrentUpdate =
            Option.isSome(failure) &&
            failure.value._tag === "BillingPlanChangeNotAllowed" &&
            failure.value.detail === BILLING_CONCURRENT_UPDATE_DETAIL;

          return !planChanged ||
            Cause.hasInterruptsOnly(cause) ||
            isConcurrentUpdate
            ? Effect.void
            : provider.updateSubscription(previous).pipe(
                Effect.catch((revertError) =>
                  Effect.logWarning(
                    "Failed to revert remote billing subscription after local validation failure",
                    {
                      billingAccountId: account.id,
                      reason: revertError._tag,
                    }
                  )
                )
              );
        }),
        Effect.catchTag("BillingAccountNotFound", () =>
          Effect.fail(new OrganizationNotFound())
        )
      );

    const signupCache = yield* Effect.serviceOption(SignupPageCache);

    if (Option.isSome(signupCache)) {
      signupCache.value.clear();
    }

    return yield* getOrganizationBilling;
  });

/**
 * Records an owner's request for one-time >10M/month high-volume account
 * verification so instance admins see pending requests in `/instance`.
 */
export const requestHighVolumeVerification = Effect.gen(
  function* requestHighVolumeReview() {
    const { hosted } = yield* DeploymentMode;

    if (!hosted) {
      return yield* new BillingNotConfigured();
    }

    const billingAccounts = yield* BillingAccounts;
    const user = yield* CurrentUser;
    const now = yield* DateTime.now;
    const record = yield* billingAccounts.forCurrentOrganization(now, user.id);

    if (Option.isNone(record)) {
      return yield* new OrganizationNotFound();
    }

    yield* requireBillingAccountOwner(record.value);
    yield* requireBillingAccountTwoFactor(record.value, user);

    const recorded = yield* billingAccounts.requestHighVolumeVerification({
      billingAccountId: record.value.account.id,
      now,
      ownerUserId: user.id,
    });

    if (!recorded) {
      return yield* new OrganizationNotFound();
    }

    return yield* getOrganizationBilling;
  }
);

/**
 * Grants a one-time 7-day extension to `CurrentOrganization`'s hosted trial
 * when eligible (owner only, hosted only).
 */
export const extendOrganizationTrial = Effect.gen(
  function* extendCurrentTrial() {
    const { hosted } = yield* DeploymentMode;

    if (!hosted) {
      return yield* new BillingNotConfigured();
    }

    const billingAccounts = yield* BillingAccounts;
    const user = yield* CurrentUser;
    const now = yield* DateTime.now;
    const record = yield* billingAccounts.forCurrentOrganization(now, user.id);

    if (Option.isNone(record)) {
      return yield* new OrganizationNotFound();
    }

    yield* requireBillingAccountOwner(record.value);
    yield* requireBillingAccountTwoFactor(record.value, user);

    const extended = yield* billingAccounts.extendTrial({
      billingAccountId: record.value.account.id,
      now,
      ownerUserId: user.id,
    });

    if (Option.isNone(extended)) {
      return yield* new OrganizationNotFound();
    }

    const account = extended.value;
    const currentOrg = yield* Effect.serviceOption(CurrentOrganization);
    const signupCache = yield* Effect.serviceOption(SignupPageCache);

    if (Option.isSome(signupCache)) {
      signupCache.value.clear();
    }

    yield* captureTelemetry({
      billingAccountId: account.id,
      dedupKey: account.id,
      event: "billing_trial_extended",
      organizationId: Option.isSome(currentOrg)
        ? currentOrg.value.id
        : undefined,
      properties: {},
      userId: user.id,
    });

    return yield* getOrganizationBilling;
  }
);

/** Per-Billing-Account rate limit for hosted trial/cancellation feedback submissions. */
export const BILLING_FEEDBACK_RATE_LIMIT = {
  max: 10,
  window: Duration.hours(1),
} as const;

/**
 * Records voluntary trial-expiry or pre-cancellation feedback from a hosted
 * Billing Account owner straight to PostHog telemetry (fail-open when
 * telemetry is disabled in dev/test).
 */
export const submitBillingFeedback = (input: {
  readonly context: BillingFeedbackContext;
  readonly note?: string | null | undefined;
  readonly reasonCode: BillingFeedbackReason;
}) =>
  Effect.gen(function* recordBillingFeedback() {
    const { hosted } = yield* DeploymentMode;

    if (!hosted) {
      return yield* new BillingNotConfigured();
    }

    const billingAccounts = yield* BillingAccounts;
    const user = yield* CurrentUser;
    const now = yield* DateTime.now;
    const record = yield* billingAccounts.forCurrentOrganization(now, user.id);

    if (Option.isNone(record)) {
      return yield* new OrganizationNotFound();
    }

    yield* requireBillingAccountOwner(record.value);
    yield* requireBillingAccountTwoFactor(record.value, user);

    const { account } = record.value;

    yield* consumeRateLimit(
      `billing-feedback:account:${account.id}`,
      BILLING_FEEDBACK_RATE_LIMIT
    );

    const currentOrg = yield* Effect.serviceOption(CurrentOrganization);
    const trimmedNote = input.note?.trim() ?? "";

    const properties =
      trimmedNote === ""
        ? {
            context: input.context,
            reason_code: input.reasonCode,
          }
        : {
            context: input.context,
            note: trimmedNote,
            reason_code: input.reasonCode,
          };

    yield* captureTelemetry({
      billingAccountId: account.id,
      event: "billing_feedback_submitted",
      organizationId: Option.isSome(currentOrg)
        ? currentOrg.value.id
        : undefined,
      properties,
      userId: user.id,
    });
  });

/**
 * Verifies, atomically deduplicates, and applies an incoming Merchant of Record
 * webhook event, then dispatches any owner alert emails via the System Mailer.
 */
export const receiveBillingWebhook = (
  rawBody: string,
  signatureHeader: string | undefined
) =>
  Effect.gen(function* ingestBillingWebhook() {
    const { hosted } = yield* DeploymentMode;
    const provider = yield* BillingProvider;

    if (!(hosted && provider.configured)) {
      return yield* new BillingNotConfigured();
    }

    yield* provider.verifyWebhookSignature(rawBody, signatureHeader);
    const event = yield* provider.parseWebhookEvent(rawBody);
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    const occurredAtMs = DateTime.toEpochMillis(event.occurredAt);

    if (
      nowMs - occurredAtMs > BILLING_WEBHOOK_MAX_AGE_MS ||
      occurredAtMs - nowMs > BILLING_WEBHOOK_MAX_FUTURE_SKEW_MS
    ) {
      return yield* new InvalidBillingWebhookPayload({
        detail:
          "Billing webhook event timestamp is outside the accepted freshness window.",
      });
    }

    const billingAccounts = yield* BillingAccounts;

    const applied = yield* billingAccounts.applyWebhookEvent(event, now);

    if (applied.status === "processed") {
      const signupCache = yield* Effect.serviceOption(SignupPageCache);

      if (Option.isSome(signupCache)) {
        signupCache.value.clear();
      }
    }

    if (
      applied.trialConverted !== null &&
      applied.trialConverted !== undefined
    ) {
      const converted = applied.trialConverted;

      yield* captureTelemetry({
        billingAccountId: converted.billingAccountId,
        dedupKey: converted.billingAccountId,
        event: "billing_trial_converted",
        properties: {
          billing_interval: converted.billingInterval,
          plan: converted.plan,
        },
        userId: converted.ownerUserId ?? undefined,
      });
    }

    if (applied.notification !== null) {
      if (applied.notification._tag === "payment_failed") {
        for (const to of applied.notification.ownerEmails) {
          yield* sendBillingPaymentFailedEmail({
            graceEndsAt: applied.notification.graceEndsAt,
            to,
          });
        }
      } else {
        for (const to of applied.notification.ownerEmails) {
          yield* sendBillingReadOnlyReminderEmail({
            day: 1,
            deleteAfter: applied.notification.deleteAfter,
            to,
          });
        }
      }
    }

    return applied.status;
  });

/** Lists one cursor-paginated page of hosted Billing Accounts with current-period usage, for instance-admin oversight (ADR 0008). */
export const listAllBillingAccounts = (filter?: InstanceBillingAccountFilter) =>
  Effect.gen(function* listInstanceBillingAccounts() {
    const billingAccounts = yield* BillingAccounts;
    const now = yield* DateTime.now;

    return yield* billingAccounts.listAll(now, filter);
  });

/** Sets or clears comped `beta` status and optional monthly send cap on a Billing Account. */
export const setBillingAccountBeta = (
  billingAccountId: BillingAccountId,
  input: {
    readonly betaMonthlyLimit: number | null;
    readonly enabled: boolean;
  }
) =>
  Effect.gen(function* toggleBillingAccountBeta() {
    const billingAccounts = yield* BillingAccounts;
    const now = yield* DateTime.now;

    const updated = yield* billingAccounts.setBeta(
      billingAccountId,
      input,
      now
    );

    const signupCache = yield* Effect.serviceOption(SignupPageCache);

    if (Option.isSome(signupCache)) {
      signupCache.value.clear();
    }

    return updated;
  });

/** Toggles `high_volume_verified_at` (>10M/mo gate) on a Billing Account and emails the owner on transition. */
export const setBillingAccountHighVolumeVerification = (
  billingAccountId: BillingAccountId,
  verified: boolean
) =>
  Effect.gen(function* toggleHighVolumeVerification() {
    const billingAccounts = yield* BillingAccounts;
    const now = yield* DateTime.now;

    const { account, transition } =
      yield* billingAccounts.setHighVolumeVerified(
        billingAccountId,
        verified,
        now
      );

    if (transition !== "unchanged" && account.ownerEmail !== null) {
      const mailer = yield* Effect.serviceOption(SystemMailer);

      if (Option.isSome(mailer)) {
        yield* sendBillingHighVolumeVerificationEmail({
          outcome: transition,
          to: account.ownerEmail,
        }).pipe(Effect.provideService(SystemMailer, mailer.value));
      }
    }

    return account;
  });

/**
 * Daily hosted billing lifecycle maintenance job (ADR 0028). Completely inert
 * when `MAILQUILT_HOSTED=false`.
 *
 * 1. Transitions expired `trialing` (14d) and `past_due` (7d) accounts into
 *    `read_only` (30d export window) and pauses active sends.
 * 2. Sends idempotent Day 1, Day 23, and Day 29 owner export/deletion reminder
 *    emails for `read_only` accounts before `delete_after`.
 * 3. Permanently deletes Organizations (and their uploaded S3 images) once
 *    their `read_only` Billing Account passes `delete_after`.
 */
export const maintainBillingLifecycle = Effect.gen(
  function* runBillingMaintenance() {
    const { hosted } = yield* DeploymentMode;

    if (!hosted) {
      return {
        expiredTransitioned: 0,
        purgedOrganizations: 0,
        remindersSent: 0,
      };
    }

    const billingAccounts = yield* BillingAccounts;
    const storage = yield* Storage;
    const now = yield* DateTime.now;

    const expired = yield* billingAccounts.expireTrialsAndGracePeriods(now);

    const signupCache = yield* Effect.serviceOption(SignupPageCache);

    if (
      Option.isSome(signupCache) &&
      (expired.expiredTrials.length > 0 || expired.expiredGraceCount > 0)
    ) {
      signupCache.value.clear();
    }

    for (const trial of expired.expiredTrials) {
      yield* captureTelemetry({
        billingAccountId: trial.billingAccountId,
        dedupKey: trial.billingAccountId,
        event: "billing_trial_expired",
        properties: {},
        userId: trial.ownerUserId ?? undefined,
      });
    }

    const reminders = yield* billingAccounts.claimDueReadOnlyReminders(now);

    for (const reminder of reminders) {
      for (const to of reminder.ownerEmails) {
        yield* sendBillingReadOnlyReminderEmail({
          day: reminder.day,
          deleteAfter: reminder.deleteAfter,
          to,
        });
      }
    }

    const queue = yield* Effect.serviceOption(Queue);

    const enqueuePurge = Option.isSome(queue)
      ? (organizationId: OrganizationId) =>
          queue.value.enqueue([new PurgeOrganization({ organizationId })])
      : undefined;

    const purged: PurgedBillingOrganization[] = [];
    const seenPurgedOrgIds = new Set<OrganizationId>();
    const expiredPurgeBatchLimit = 100;

    for (;;) {
      const batch = yield* billingAccounts.purgeExpiredOrganizations(
        now,
        enqueuePurge
      );

      let added = 0;

      for (const item of batch) {
        if (!seenPurgedOrgIds.has(item.organizationId)) {
          seenPurgedOrgIds.add(item.organizationId);
          purged.push(item);
          added += 1;
        }
      }

      if (batch.length < expiredPurgeBatchLimit || added === 0) {
        break;
      }
    }

    const trackingDomainCache =
      yield* Effect.serviceOption(TrackingDomainCache);

    const imageCache = yield* Effect.serviceOption(ImageCache);

    for (const organization of purged) {
      if (Option.isSome(trackingDomainCache)) {
        trackingDomainCache.value.invalidateOrganization(
          organization.organizationId
        );
      }

      if (Option.isSome(imageCache)) {
        imageCache.value.evictOrganization(organization.organizationId);
      }

      if (Option.isSome(signupCache)) {
        signupCache.value.invalidateOrganization(organization.organizationId);
      }

      yield* Effect.forEach(
        organization.imageKeys,
        (key) =>
          storage.delete(key).pipe(
            Effect.catchTag("StorageError", (error) =>
              Effect.logWarning(
                "Failed to delete expired organization image from storage",
                {
                  detail: scrubLogText(error.detail),
                  reason: error.reason,
                }
              )
            )
          ),
        { concurrency: IMAGE_DELETE_CONCURRENCY, discard: true }
      );
    }

    return {
      expiredTransitioned:
        expired.expiredTrials.length + expired.expiredGraceCount,
      purgedOrganizations: purged.length,
      remindersSent: reminders.length,
    };
  }
);
