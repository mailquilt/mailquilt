import { Schema } from "effect";

import { AutomationName } from "../automations/automation-definition.ts";
import { ContactEmail } from "../contacts/contact.ts";
import {
  AutomationIdSchema,
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  SunsetPolicyIdSchema,
  SunsetPolicyRunIdSchema,
  TagIdSchema,
} from "../ids.ts";
import { Count } from "../shared/count.ts";

const SUNSET_INACTIVITY_DAYS_MIN = 30;

const SUNSET_INACTIVITY_DAYS_MAX = 730;

/** Default inactivity threshold in days for a new Sunset Policy. */
export const DEFAULT_SUNSET_INACTIVITY_DAYS = 180;

/** Minimum allowed `minEmailsDelivered` threshold for a Sunset Policy. */
export const SUNSET_MIN_EMAILS_DELIVERED_MIN = 1;

/** Maximum allowed `minEmailsDelivered` threshold for a Sunset Policy. */
export const SUNSET_MIN_EMAILS_DELIVERED_MAX = 100;

/** Default minimum emails delivered before a Contact can be sunsetted. */
export const DEFAULT_SUNSET_MIN_EMAILS_DELIVERED = 5;

const SUNSET_WARNING_DAYS_MIN = 1;

const SUNSET_WARNING_DAYS_MAX = 30;

const SUNSET_MAX_EXCLUDED_LISTS = 50;

/** Contact Event name emitted once per inactivity cycle when a Contact enters the win-back window. */
export const SUNSET_WARNING_EVENT_NAME = "mailquilt.sunset_warning";

const SUNSET_ENGAGEMENT_BASES = [
  "verified_human_clicks",
  "human_clicks_or_non_machine_opens",
  "clicks_or_opens_with_mpp_caveat",
] as const;

const EngagementBasisSchema = Schema.Literals(SUNSET_ENGAGEMENT_BASES).annotate(
  { identifier: "EngagementBasis" }
);

export type EngagementBasis = typeof EngagementBasisSchema.Type;

const SUNSET_ACTIONS = [
  "unsubscribe_all_lists",
  "opt_out",
  "tag_only",
] as const;

const SunsetActionSchema = Schema.Literals(SUNSET_ACTIONS).annotate({
  identifier: "SunsetAction",
});

export type SunsetAction = typeof SunsetActionSchema.Type;

const SUNSET_POLICY_RUN_STATUSES = ["running", "completed", "failed"] as const;

const SunsetPolicyRunStatusSchema = Schema.Literals(
  SUNSET_POLICY_RUN_STATUSES
).annotate({ identifier: "SunsetPolicyRunStatus" });

export type SunsetPolicyRunStatus = typeof SunsetPolicyRunStatusSchema.Type;

const SunsetInactivityDays = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(SUNSET_INACTIVITY_DAYS_MIN, {
    message: `Inactivity window must be at least ${SUNSET_INACTIVITY_DAYS_MIN} days.`,
  }),
  Schema.isLessThanOrEqualTo(SUNSET_INACTIVITY_DAYS_MAX, {
    message: `Inactivity window must be at most ${SUNSET_INACTIVITY_DAYS_MAX} days.`,
  })
);

const SunsetMinEmailsDelivered = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(SUNSET_MIN_EMAILS_DELIVERED_MIN, {
    message: `Minimum emails delivered must be at least ${SUNSET_MIN_EMAILS_DELIVERED_MIN}.`,
  }),
  Schema.isLessThanOrEqualTo(SUNSET_MIN_EMAILS_DELIVERED_MAX, {
    message: `Minimum emails delivered must be at most ${SUNSET_MIN_EMAILS_DELIVERED_MAX}.`,
  })
);

const SunsetWarningDaysBefore = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(SUNSET_WARNING_DAYS_MIN, {
    message: `Warning window must be at least ${SUNSET_WARNING_DAYS_MIN} day.`,
  }),
  Schema.isLessThanOrEqualTo(SUNSET_WARNING_DAYS_MAX, {
    message: `Warning window must be at most ${SUNSET_WARNING_DAYS_MAX} days.`,
  })
);

/** Validated deduplicated list of excluded List IDs (at most 50). */
export const SunsetExcludedListIds = Schema.Array(ListIdSchema).check(
  Schema.isMaxLength(SUNSET_MAX_EXCLUDED_LISTS, {
    message: `Select at most ${SUNSET_MAX_EXCLUDED_LISTS} excluded lists.`,
  }),
  Schema.makeFilter((ids) => new Set(ids).size === ids.length, {
    message: "Each excluded list may only be listed once.",
  })
);

/**
 * Computes whether a dry-run match crosses the `>50%` blast-radius confirmation
 * guard and returns the rounded 1-decimal percentage.
 */
export const computeSunsetBlastRadius = (
  matchingCount: number,
  subscribedTotal: number
) => {
  if (subscribedTotal <= 0) {
    return {
      percentage: 0,
      requiresBlastRadiusConfirmation: false,
    };
  }

  const percentage = Math.min(
    100,
    Math.round((matchingCount / subscribedTotal) * 1000) / 10
  );

  return {
    percentage,
    requiresBlastRadiusConfirmation: matchingCount * 2 > subscribedTotal,
  };
};

/**
 * An Organization's Automated Sunset Policy configuration (`sun_…`).
 * When an Organization has not saved a policy yet, `id`, `createdAt`, and
 * `updatedAt` are `null` and `enabled` is `false` with safe defaults.
 */
export class SunsetPolicy extends Schema.Class<SunsetPolicy>("SunsetPolicy")({
  action: SunsetActionSchema,
  createdAt: Schema.NullOr(Schema.DateTimeUtc),
  enabled: Schema.Boolean,
  engagementBasis: EngagementBasisSchema,
  excludedListIds: SunsetExcludedListIds,
  id: Schema.NullOr(SunsetPolicyIdSchema),
  inactivityDays: SunsetInactivityDays,
  lastRunAt: Schema.NullOr(Schema.DateTimeUtc),
  minEmailsDelivered: SunsetMinEmailsDelivered,
  organizationId: OrganizationIdSchema,
  tagId: Schema.NullOr(TagIdSchema),
  updatedAt: Schema.NullOr(Schema.DateTimeUtc),
  warningDaysBefore: Schema.NullOr(SunsetWarningDaysBefore),
}) {}

/** One recorded daily Sunset Policy run (`snr_…`). */
export class SunsetPolicyRun extends Schema.Class<SunsetPolicyRun>(
  "SunsetPolicyRun"
)({
  errorDetail: Schema.NullOr(Schema.String),
  evaluatedCount: Count,
  finishedAt: Schema.NullOr(Schema.DateTimeUtc),
  id: SunsetPolicyRunIdSchema,
  skippedSnoozedCount: Count,
  startedAt: Schema.DateTimeUtc,
  status: SunsetPolicyRunStatusSchema,
  sunsettedCount: Count,
  warnedCount: Count,
}) {}

const SunsetDryRunSampleContact = Schema.Struct({
  email: ContactEmail,
  id: ContactIdSchema,
  lastEngagedAt: Schema.NullOr(Schema.DateTimeUtc),
  sentCount: Count,
  sunsetEligibleAt: Schema.NullOr(Schema.DateTimeUtc),
  warnedAt: Schema.NullOr(Schema.DateTimeUtc),
}).annotate({ identifier: "SunsetDryRunSampleContact" });

/** Live dry-run impact preview for a Sunset Policy configuration. */
export class SunsetDryRunPreview extends Schema.Class<SunsetDryRunPreview>(
  "SunsetDryRunPreview"
)({
  inWinBackWindow: Count,
  matchingCount: Count,
  percentage: Schema.Finite,
  requiresBlastRadiusConfirmation: Schema.Boolean,
  sampleContacts: Schema.Array(SunsetDryRunSampleContact),
  skippedSnoozed: Count,
  subscribedTotal: Count,
}) {}

/** Combined Sunset Policy configuration and bounded recent run history. */
export class SunsetPolicyState extends Schema.Class<SunsetPolicyState>(
  "SunsetPolicyState"
)({
  policy: SunsetPolicy,
  recentRuns: Schema.Array(SunsetPolicyRun),
}) {}

/** Rule configuration input used for live dry-run previews. */
export const SunsetPolicyConfigInput = Schema.Struct({
  action: SunsetActionSchema,
  engagementBasis: EngagementBasisSchema,
  excludedListIds: SunsetExcludedListIds,
  inactivityDays: SunsetInactivityDays,
  minEmailsDelivered: SunsetMinEmailsDelivered,
  tagId: Schema.NullOr(TagIdSchema),
  warningDaysBefore: Schema.NullOr(SunsetWarningDaysBefore),
}).annotate({ identifier: "SunsetPolicyConfigInput" });

export type SunsetPolicyConfigInputValue = typeof SunsetPolicyConfigInput.Type;

/** Input payload for upserting an Organization's Sunset Policy. */
export const UpdateSunsetPolicyInput = Schema.Struct({
  action: SunsetActionSchema,
  confirmBlastRadius: Schema.optionalKey(Schema.Boolean),
  enabled: Schema.Boolean,
  engagementBasis: EngagementBasisSchema,
  excludedListIds: SunsetExcludedListIds,
  inactivityDays: SunsetInactivityDays,
  minEmailsDelivered: SunsetMinEmailsDelivered,
  tagId: Schema.NullOr(TagIdSchema),
  warningDaysBefore: Schema.NullOr(SunsetWarningDaysBefore),
}).annotate({ identifier: "UpdateSunsetPolicyInput" });

export type UpdateSunsetPolicyInputValue = typeof UpdateSunsetPolicyInput.Type;

/** Response returned after 1-click creation of a starter win-back Automation. */
export class CreatedSunsetWinBackAutomation extends Schema.Class<CreatedSunsetWinBackAutomation>(
  "CreatedSunsetWinBackAutomation"
)({
  automationId: AutomationIdSchema,
  name: AutomationName,
}) {}

/** Builds the unsaved default Sunset Policy view for an Organization. */
export const defaultSunsetPolicy = (
  organizationId: typeof OrganizationIdSchema.Type
) =>
  new SunsetPolicy({
    action: "unsubscribe_all_lists",
    createdAt: null,
    enabled: false,
    engagementBasis: "verified_human_clicks",
    excludedListIds: [],
    id: null,
    inactivityDays: DEFAULT_SUNSET_INACTIVITY_DAYS,
    lastRunAt: null,
    minEmailsDelivered: DEFAULT_SUNSET_MIN_EMAILS_DELIVERED,
    organizationId,
    tagId: null,
    updatedAt: null,
    warningDaysBefore: null,
  });
