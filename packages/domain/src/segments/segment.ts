import { Array as Arr, Order, Schema } from "effect";

import { AddressFlagSchema } from "../address-checks/address-checks.ts";
import {
  EventName,
  EventPropertyKey,
  EventPropertyValueSchema,
} from "../contacts/contact-event.ts";
import {
  ContactFieldKey,
  MAX_CONTACT_FIELD_TEXT_LENGTH,
  isValidIsoDate,
  validateContactFieldValue,
} from "../contacts/contact-field.ts";
import type { ContactFieldType } from "../contacts/contact-field.ts";
import { Contact } from "../contacts/contact.ts";
import { EmailFrequencySchema } from "../contacts/email-frequency.ts";
import { RecipientLocaleSchema } from "../i18n/recipient-locales.ts";
import {
  CampaignIdSchema,
  ContactIdSchema,
  ListIdSchema,
  SegmentIdSchema,
  TagIdSchema,
} from "../ids.ts";
import type { CampaignId, ListId, TagId } from "../ids.ts";
import { ConsentLegalBasisSchema } from "../lists/subscription.ts";
import { Count } from "../shared/count.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** Maximum trimmed character length for a Segment's display name. */
export const MAX_SEGMENT_NAME_LENGTH = 100;

/** Maximum total leaf predicates allowed in a single Segment definition. */
export const MAX_SEGMENT_PREDICATES = 25;

/** Maximum relative-days lookback allowed on engagement timestamp predicates. */
export const MAX_SEGMENT_RELATIVE_DAYS = 3650;

const MAX_EMAIL_PREDICATE_LENGTH = 320;

/** A Segment's display name, trimmed and non-empty (1–100 characters). */
export const SegmentName = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a segment name." }),
  Schema.isMaxLength(MAX_SEGMENT_NAME_LENGTH, {
    message: `Use at most ${MAX_SEGMENT_NAME_LENGTH} characters.`,
  }),
  noNulCharacters
);

const SegmentMatchModeSchema = Schema.Literals(["all", "any"]);

export type SegmentMatchMode = typeof SegmentMatchModeSchema.Type;

const EmailPredicateValue = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter an email value to match." }),
  Schema.isMaxLength(MAX_EMAIL_PREDICATE_LENGTH, {
    message: `Use at most ${MAX_EMAIL_PREDICATE_LENGTH} characters.`,
  }),
  noNulCharacters
);

const EmailPredicateOperatorSchema = Schema.Literals([
  "eq",
  "neq",
  "contains",
  "ends_with",
]);

const EmailSegmentPredicateSchema = Schema.Struct({
  kind: Schema.Literal("email"),
  operator: EmailPredicateOperatorSchema,
  value: EmailPredicateValue,
}).annotate({ identifier: "EmailSegmentPredicate" });

const FieldPresenceOperatorSchema = Schema.Literals(["is_set", "is_empty"]);

const FieldComparisonOperatorSchema = Schema.Literals([
  "eq",
  "neq",
  "contains",
  "gt",
  "gte",
  "lt",
  "lte",
]);

const FieldPredicateStringValue = Schema.String.check(
  Schema.isNonEmpty({ message: "Enter a value to match." }),
  Schema.isMaxLength(MAX_CONTACT_FIELD_TEXT_LENGTH, {
    message: `Use at most ${MAX_CONTACT_FIELD_TEXT_LENGTH} characters.`,
  }),
  noNulCharacters
);

const FieldPredicateValueSchema = Schema.Union([
  FieldPredicateStringValue,
  Schema.Finite,
  Schema.Boolean,
]);

const FieldPresenceSegmentPredicateSchema = Schema.Struct({
  fieldKey: Schema.NullOr(ContactFieldKey),
  kind: Schema.Literal("field"),
  operator: FieldPresenceOperatorSchema,
}).annotate({ identifier: "FieldPresenceSegmentPredicate" });

const FieldComparisonSegmentPredicateSchema = Schema.Struct({
  fieldKey: Schema.NullOr(ContactFieldKey),
  kind: Schema.Literal("field"),
  operator: FieldComparisonOperatorSchema,
  value: FieldPredicateValueSchema,
}).annotate({ identifier: "FieldComparisonSegmentPredicate" });

const FieldSegmentPredicateSchema = Schema.Union([
  FieldPresenceSegmentPredicateSchema,
  FieldComparisonSegmentPredicateSchema,
]).annotate({ identifier: "FieldSegmentPredicate" });

const TagSegmentPredicateSchema = Schema.Struct({
  kind: Schema.Literal("tag"),
  operator: Schema.Literals(["has", "not_has"]),
  tagId: Schema.NullOr(TagIdSchema),
}).annotate({ identifier: "TagSegmentPredicate" });

const ListSubscriptionSegmentPredicateSchema = Schema.Struct({
  kind: Schema.Literal("list_subscription"),
  listId: Schema.NullOr(ListIdSchema),
  operator: Schema.Literals([
    "subscribed",
    "pending",
    "unsubscribed",
    "not_in",
  ]),
}).annotate({ identifier: "ListSubscriptionSegmentPredicate" });

const OptedOutSegmentPredicateSchema = Schema.Struct({
  kind: Schema.Literal("opted_out"),
  operator: Schema.Literal("eq"),
  value: Schema.Boolean,
}).annotate({ identifier: "OptedOutSegmentPredicate" });

const SnoozedSegmentPredicateSchema = Schema.Struct({
  kind: Schema.Literal("snoozed"),
  operator: Schema.Literal("eq"),
  value: Schema.Boolean,
}).annotate({
  description:
    "Matches Contacts whose temporary marketing pause (`snoozed_until > now()`) is active (`true`) or inactive (`false`).",
  identifier: "SnoozedSegmentPredicate",
});

const EmailFrequencySegmentPredicateSchema = Schema.Struct({
  kind: Schema.Literal("email_frequency"),
  operator: Schema.Literals(["eq", "neq"]),
  value: EmailFrequencySchema,
}).annotate({
  description:
    "Matches Contacts by their preferred marketing email frequency (`all`, `weekly`, or `monthly`).",
  identifier: "EmailFrequencySegmentPredicate",
});

const OpenPixelAllowedSegmentPredicateSchema = Schema.Struct({
  kind: Schema.Literal("open_pixel_allowed"),
  operator: Schema.Literal("eq"),
  value: Schema.Boolean,
}).annotate({
  description:
    "Matches Contacts by effective open-tracking pixel permission after applying the Organization's `trackingPrivacyProfile` default when the Contact's override is `null`.",
  identifier: "OpenPixelAllowedSegmentPredicate",
});

const ClickProfilingAllowedSegmentPredicateSchema = Schema.Struct({
  kind: Schema.Literal("click_profiling_allowed"),
  operator: Schema.Literal("eq"),
  value: Schema.Boolean,
}).annotate({
  description:
    "Matches Contacts by effective click-profiling permission after applying the Organization's `trackingPrivacyProfile` default when the Contact's override is `null`.",
  identifier: "ClickProfilingAllowedSegmentPredicate",
});

const LegalBasisSegmentPredicateSchema = Schema.Struct({
  kind: Schema.Literal("legal_basis"),
  operator: Schema.Literals(["eq", "neq"]),
  value: ConsentLegalBasisSchema,
}).annotate({
  description:
    "Matches Contacts holding an active (non-expired) subscribed Subscription with the given CASL/GDPR legal basis.",
  identifier: "LegalBasisSegmentPredicate",
});

const EngagementCountMetricSchema = Schema.Literals([
  "sent_count",
  "opened_count",
  "clicked_count",
]);

const EngagementTimestampMetricSchema = Schema.Literals([
  "last_sent_at",
  "last_opened_at",
  "last_clicked_at",
  "last_human_opened_at",
  "last_human_clicked_at",
]);

const NumericComparisonOperatorSchema = Schema.Literals([
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
]);

const RelativeDaysValue = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1, {
    message: "Enter at least 1 day.",
  }),
  Schema.isLessThanOrEqualTo(MAX_SEGMENT_RELATIVE_DAYS, {
    message: `Use at most ${MAX_SEGMENT_RELATIVE_DAYS} days.`,
  })
);

const ConsentExpiresWithinDaysSegmentPredicateSchema = Schema.Struct({
  days: RelativeDaysValue,
  kind: Schema.Literal("consent_expires_within_days"),
  operator: Schema.Literal("within_days"),
}).annotate({
  description:
    "Matches Contacts with at least one active subscribed Subscription whose CASL implied consent expires after `now()` and within the next `days` days.",
  identifier: "ConsentExpiresWithinDaysSegmentPredicate",
});

const SegmentIsoDate = Schema.Trim.check(
  Schema.makeFilter(isValidIsoDate, {
    message: "Enter a valid date in YYYY-MM-DD format.",
  })
);

const EngagementCountSegmentPredicateSchema = Schema.Struct({
  kind: Schema.Literal("engagement"),
  metric: EngagementCountMetricSchema,
  operator: NumericComparisonOperatorSchema,
  value: Count,
}).annotate({ identifier: "EngagementCountSegmentPredicate" });

const EngagementRelativeDateSegmentPredicateSchema = Schema.Struct({
  days: RelativeDaysValue,
  kind: Schema.Literal("engagement"),
  metric: EngagementTimestampMetricSchema,
  operator: Schema.Literals(["within_last_days", "more_than_days_ago"]),
}).annotate({ identifier: "EngagementRelativeDateSegmentPredicate" });

const EngagementAbsoluteDateSegmentPredicateSchema = Schema.Struct({
  date: SegmentIsoDate,
  kind: Schema.Literal("engagement"),
  metric: EngagementTimestampMetricSchema,
  operator: Schema.Literals(["before", "after", "on"]),
}).annotate({ identifier: "EngagementAbsoluteDateSegmentPredicate" });

const EngagementPresenceSegmentPredicateSchema = Schema.Struct({
  kind: Schema.Literal("engagement"),
  metric: EngagementTimestampMetricSchema,
  operator: Schema.Literals(["is_set", "is_empty"]),
}).annotate({ identifier: "EngagementPresenceSegmentPredicate" });

const EngagementSegmentPredicateSchema = Schema.Union([
  EngagementCountSegmentPredicateSchema,
  EngagementRelativeDateSegmentPredicateSchema,
  EngagementAbsoluteDateSegmentPredicateSchema,
  EngagementPresenceSegmentPredicateSchema,
]).annotate({ identifier: "EngagementSegmentPredicate" });

const AddressFlagMatchSegmentPredicateSchema = Schema.Struct({
  flag: AddressFlagSchema,
  kind: Schema.Literal("address_flag"),
  operator: Schema.Literals(["has", "not_has"]),
}).annotate({ identifier: "AddressFlagMatchSegmentPredicate" });

const AddressFlagPresenceSegmentPredicateSchema = Schema.Struct({
  kind: Schema.Literal("address_flag"),
  operator: Schema.Literals(["any_flag", "clean"]),
}).annotate({ identifier: "AddressFlagPresenceSegmentPredicate" });

const AddressFlagSegmentPredicateSchema = Schema.Union([
  AddressFlagMatchSegmentPredicateSchema,
  AddressFlagPresenceSegmentPredicateSchema,
]).annotate({ identifier: "AddressFlagSegmentPredicate" });

const EventPropertyMatchSchema = Schema.Struct({
  key: EventPropertyKey,
  value: EventPropertyValueSchema,
}).annotate({ identifier: "EventPropertyMatch" });

const EventSegmentPredicateSchema = Schema.Struct({
  eventName: EventName,
  kind: Schema.Literal("event"),
  operator: Schema.Literals(["occurred", "not_occurred"]),
  property: Schema.optionalKey(EventPropertyMatchSchema),
  withinDays: Schema.optionalKey(RelativeDaysValue),
}).annotate({ identifier: "EventSegmentPredicate" });

const CampaignActivityOperatorSchema = Schema.Literals([
  "received",
  "not_received",
  "opened",
  "not_opened",
  "clicked",
  "not_clicked",
]);

const CampaignActivitySegmentPredicateSchema = Schema.Struct({
  campaignId: Schema.NullOr(CampaignIdSchema),
  kind: Schema.Literal("campaign_activity"),
  operator: CampaignActivityOperatorSchema,
}).annotate({
  description:
    "Matches per-recipient delivery, open, or click activity for a specific Campaign (`status = 'sent'`). `not_opened` and `not_clicked` scope to Contacts who received the Campaign; once a Campaign is deleted or its per-recipient rows are pruned after `EVENT_RETENTION_MONTHS`, all operators (including `not_received`) match 0 Contacts.",
  identifier: "CampaignActivitySegmentPredicate",
});

const ContactDateFieldSchema = Schema.Literals(["created_at", "subscribed_at"]);

const ContactDateRelativeSegmentPredicateSchema = Schema.Struct({
  days: RelativeDaysValue,
  field: ContactDateFieldSchema,
  kind: Schema.Literal("contact_date"),
  operator: Schema.Literals(["within_last_days", "more_than_days_ago"]),
}).annotate({
  description:
    "Matches a Contact's `created_at` timestamp or earliest active subscription date (`subscribed_at`, computed per Contact as `MIN(COALESCE(consented_at, created_at))` across active `subscribed` Subscriptions) against a relative day window.",
  identifier: "ContactDateRelativeSegmentPredicate",
});

const ContactDateAbsoluteSegmentPredicateSchema = Schema.Struct({
  date: SegmentIsoDate,
  field: ContactDateFieldSchema,
  kind: Schema.Literal("contact_date"),
  operator: Schema.Literals(["before", "after", "on"]),
}).annotate({
  description:
    "Matches a Contact's `created_at` timestamp or earliest active subscription date (`subscribed_at`, computed per Contact as `MIN(COALESCE(consented_at, created_at))` across active `subscribed` Subscriptions) against a UTC calendar date (`YYYY-MM-DD`).",
  identifier: "ContactDateAbsoluteSegmentPredicate",
});

const ContactDateSegmentPredicateSchema = Schema.Union([
  ContactDateRelativeSegmentPredicateSchema,
  ContactDateAbsoluteSegmentPredicateSchema,
]).annotate({
  description:
    "Matches a Contact's `created_at` timestamp or earliest active subscription date (`subscribed_at`, computed per Contact as `MIN(COALESCE(consented_at, created_at))` across active `subscribed` Subscriptions, so multi-List Contacts fall into one non-overlapping signup cohort).",
  identifier: "ContactDateSegmentPredicate",
});

const MAX_LOCALE_PREFIX_LENGTH = 35;

const LOCALE_PREFIX_PATTERN = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{1,8})*$/u;

const LocalePrefixValue = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a language prefix like de or fr." }),
  Schema.isMaxLength(MAX_LOCALE_PREFIX_LENGTH, {
    message: `Use at most ${MAX_LOCALE_PREFIX_LENGTH} characters.`,
  }),
  Schema.isPattern(LOCALE_PREFIX_PATTERN, {
    message:
      "Enter a valid BCP-47 language prefix (for example de, fr, or zh-CN).",
  }),
  noNulCharacters
);

const LocaleSingleSegmentPredicateSchema = Schema.Struct({
  kind: Schema.Literal("locale"),
  operator: Schema.Literals(["equals", "not_equals"]),
  value: RecipientLocaleSchema,
}).annotate({ identifier: "LocaleSingleSegmentPredicate" });

const LocaleListSegmentPredicateSchema = Schema.Struct({
  kind: Schema.Literal("locale"),
  operator: Schema.Literals(["is_one_of", "is_not_one_of"]),
  values: Schema.NonEmptyArray(RecipientLocaleSchema).check(
    Schema.isMaxLength(50, {
      message: "Choose at most 50 locales.",
    }),
    Schema.isUnique({ message: "Choose each locale once." })
  ),
}).annotate({ identifier: "LocaleListSegmentPredicate" });

const LocalePrefixSegmentPredicateSchema = Schema.Struct({
  kind: Schema.Literal("locale"),
  operator: Schema.Literal("starts_with"),
  value: LocalePrefixValue,
}).annotate({ identifier: "LocalePrefixSegmentPredicate" });

const LocalePresenceSegmentPredicateSchema = Schema.Struct({
  kind: Schema.Literal("locale"),
  operator: Schema.Literals(["is_set", "is_unset"]),
}).annotate({ identifier: "LocalePresenceSegmentPredicate" });

const LocaleSegmentPredicateSchema = Schema.Union([
  LocaleSingleSegmentPredicateSchema,
  LocaleListSegmentPredicateSchema,
  LocalePrefixSegmentPredicateSchema,
  LocalePresenceSegmentPredicateSchema,
]).annotate({
  description:
    "Matches a Contact's preferred BCP-47 `locale` by exact value, multi-locale list, language prefix (such as `fr` matching `fr` and `fr-CA`), or presence.",
  identifier: "LocaleSegmentPredicate",
});

/**
 * One leaf predicate in a Segment rule tree. Structured as a discriminated
 * union on `kind` so every predicate compiles through one registry.
 */
export const SegmentPredicateSchema = Schema.Union([
  AddressFlagSegmentPredicateSchema,
  CampaignActivitySegmentPredicateSchema,
  ConsentExpiresWithinDaysSegmentPredicateSchema,
  ContactDateSegmentPredicateSchema,
  EmailSegmentPredicateSchema,
  EventSegmentPredicateSchema,
  FieldSegmentPredicateSchema,
  LegalBasisSegmentPredicateSchema,
  LocaleSegmentPredicateSchema,
  TagSegmentPredicateSchema,
  ListSubscriptionSegmentPredicateSchema,
  OptedOutSegmentPredicateSchema,
  SnoozedSegmentPredicateSchema,
  EmailFrequencySegmentPredicateSchema,
  OpenPixelAllowedSegmentPredicateSchema,
  ClickProfilingAllowedSegmentPredicateSchema,
  EngagementSegmentPredicateSchema,
]).annotate({ identifier: "SegmentPredicate" });

export type SegmentPredicate = typeof SegmentPredicateSchema.Type;

const SegmentRuleGroupSchema = Schema.Struct({
  kind: Schema.Literal("group"),
  match: SegmentMatchModeSchema,
  rules: Schema.NonEmptyArray(SegmentPredicateSchema),
}).annotate({ identifier: "SegmentRuleGroup" });

export type SegmentRuleGroup = typeof SegmentRuleGroupSchema.Type;

const SegmentRuleItemSchema = Schema.Union([
  SegmentPredicateSchema,
  SegmentRuleGroupSchema,
]).annotate({ identifier: "SegmentRuleItem" });

export type SegmentRuleItem = typeof SegmentRuleItemSchema.Type;

/** Counts the total number of leaf predicates across a Segment definition. */
export const countSegmentPredicates = (definition: {
  readonly rules: readonly SegmentRuleItem[];
}) => {
  let total = 0;

  for (const item of definition.rules) {
    total += item.kind === "group" ? item.rules.length : 1;
  }

  return total;
};

const SegmentDefinitionRawSchema = Schema.Struct({
  match: SegmentMatchModeSchema,
  rules: Schema.NonEmptyArray(SegmentRuleItemSchema),
})
  .check(
    Schema.makeFilter(
      (definition) =>
        countSegmentPredicates(definition) <= MAX_SEGMENT_PREDICATES,
      {
        message: `Use at most ${MAX_SEGMENT_PREDICATES} rules in a segment.`,
      }
    )
  )
  .annotate({ identifier: "SegmentDefinition" });

export interface SegmentDefinition {
  readonly match: SegmentMatchMode;
  readonly rules: readonly [SegmentRuleItem, ...SegmentRuleItem[]];
}

/**
 * A two-level Segment rule tree: a root `all`/`any` group containing leaf
 * predicates and optional depth-2 `all`/`any` sub-groups, with 1–25 leaf
 * predicates total.
 */
export const SegmentDefinitionSchema: Schema.Codec<
  SegmentDefinition,
  Schema.Json
> = SegmentDefinitionRawSchema;

/** Input payload for creating or updating a Segment. */
export const SegmentDraft = Schema.Struct({
  definition: SegmentDefinitionSchema,
  name: SegmentName,
}).annotate({ identifier: "SegmentDraft" });

/** Input payload for previewing unsaved Segment rules live. */
export const SegmentPreviewRequest = Schema.Struct({
  definition: SegmentDefinitionSchema,
}).annotate({ identifier: "SegmentPreviewRequest" });

/** A saved Segment (`seg_…`) evaluated live whenever browsed or targeted by a Campaign. */
export class Segment extends Schema.Class<Segment>("Segment")({
  createdAt: Schema.DateTimeUtc,
  definition: SegmentDefinitionSchema,
  id: SegmentIdSchema,
  name: SegmentName,
  updatedAt: Schema.DateTimeUtc,
}) {}

/** Collects every Campaign ID, List ID, Tag ID, and custom field key referenced in a Segment definition. */
export const collectSegmentReferences = (definition: SegmentDefinition) => {
  const campaignIds = new Set<CampaignId>();
  const listIds = new Set<ListId>();
  const tagIds = new Set<TagId>();
  const fieldKeys = new Set<string>();

  const visitPredicate = (predicate: SegmentPredicate) => {
    if (predicate.kind === "campaign_activity") {
      if (predicate.campaignId !== null) {
        campaignIds.add(predicate.campaignId);
      }
    } else if (predicate.kind === "list_subscription") {
      if (predicate.listId !== null) {
        listIds.add(predicate.listId);
      }
    } else if (predicate.kind === "tag") {
      if (predicate.tagId !== null) {
        tagIds.add(predicate.tagId);
      }
    } else if (predicate.kind === "field" && predicate.fieldKey !== null) {
      fieldKeys.add(predicate.fieldKey);
    }
  };

  for (const item of definition.rules) {
    if (item.kind === "group") {
      for (const predicate of item.rules) {
        visitPredicate(predicate);
      }
    } else {
      visitPredicate(item);
    }
  }

  return {
    campaignIds: Arr.sort([...campaignIds], Order.String),
    fieldKeys: Arr.sort([...fieldKeys], Order.String),
    listIds: Arr.sort([...listIds], Order.String),
    tagIds: Arr.sort([...tagIds], Order.String),
  };
};

const findUnresolvedPredicateReference = (predicate: SegmentPredicate) => {
  if (predicate.kind === "list_subscription" && predicate.listId === null) {
    return "Choose a list for every list subscription rule.";
  }

  if (predicate.kind === "tag" && predicate.tagId === null) {
    return "Choose a tag for every tag rule.";
  }

  if (predicate.kind === "field" && predicate.fieldKey === null) {
    return "Choose a custom field for every field rule.";
  }

  if (predicate.kind === "campaign_activity" && predicate.campaignId === null) {
    return "Choose a campaign for every campaign activity rule.";
  }

  return null;
};

/**
 * Returns a human-readable validation message if any rule in `definition`
 * carries an unresolved `null` reference (for example after cross-Organization
 * cloning), or `null` when every reference is assigned.
 */
export const findUnresolvedSegmentReference = (
  definition: SegmentDefinition
) => {
  for (const item of definition.rules) {
    if (item.kind === "group") {
      for (const predicate of item.rules) {
        const problem = findUnresolvedPredicateReference(predicate);

        if (problem !== null) {
          return problem;
        }
      }
    } else {
      const problem = findUnresolvedPredicateReference(item);

      if (problem !== null) {
        return problem;
      }
    }
  }

  return null;
};

const RANGE_FIELD_OPERATORS = new Set(["gt", "gte", "lt", "lte"]);

/**
 * Validates that a `field` Segment predicate uses an operator and value
 * compatible with the custom field's defined type.
 */
export const validateSegmentFieldPredicate = (
  fieldType: ContactFieldType,
  predicate: typeof FieldSegmentPredicateSchema.Type
) => {
  if (!("value" in predicate)) {
    return { ok: true as const };
  }

  if (predicate.operator === "contains" && fieldType !== "text") {
    return {
      detail: `The contains operator is only supported for text fields (field "${predicate.fieldKey}" is ${fieldType}).`,
      ok: false as const,
    };
  }

  if (
    RANGE_FIELD_OPERATORS.has(predicate.operator) &&
    fieldType !== "number" &&
    fieldType !== "date"
  ) {
    return {
      detail: `The ${predicate.operator} operator is only supported for number and date fields (field "${predicate.fieldKey}" is ${fieldType}).`,
      ok: false as const,
    };
  }

  const checked = validateContactFieldValue(fieldType, predicate.value);

  if (!checked.ok) {
    return {
      detail: `Field "${predicate.fieldKey}": ${checked.detail}`,
      ok: false as const,
    };
  }

  return { ok: true as const };
};

/**
 * One page of Contacts matching a Segment, newest first (ADR 0008), alongside
 * both the total matched count and the subset who are currently emailable
 * (at least one subscribed Subscription, no Opt-out, and no Suppression). Both
 * `total` and `emailable` are bounded to `PAGE_TOTAL_CAP` (10,000) when
 * `totalCapped` is `true` so large segments evaluate in a single bounded pass.
 */
export class SegmentContactPage extends Schema.Class<SegmentContactPage>(
  "SegmentContactPage"
)({
  contacts: Schema.Array(Contact),
  emailable: Count,
  next: Schema.NullOr(ContactIdSchema),
  previous: Schema.NullOr(ContactIdSchema),
  start: Count,
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
}) {}
