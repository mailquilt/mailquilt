import {
  CampaignIdSchema,
  EventName,
  isValidIsoDate,
  ListIdSchema,
  MAX_SEGMENT_RELATIVE_DAYS,
  SegmentPredicateSchema,
  TagIdSchema,
} from "@repo/domain";
import type {
  CampaignId,
  CampaignStatus,
  ContactField,
  ContactFieldType,
  List,
  SegmentDefinition,
  SegmentMatchMode,
  SegmentPredicate,
  SegmentRuleItem,
  Tag,
} from "@repo/domain";
import { Option, Predicate, Schema } from "effect";

import type { SearchablePickerOption } from "../../layout/searchable-picker.tsx";

interface SegmentCampaignOption {
  readonly id: CampaignId;
  readonly status: CampaignStatus;
  readonly subject: string;
}

interface SegmentCampaignPickerPagination {
  readonly hasMore: boolean;
  readonly isLoadingMore: boolean;
  readonly loadMoreError: boolean;
  readonly loadedCount: number;
  readonly onLoadMore: () => void;
  readonly totalCount: number;
}

export interface SegmentContextData {
  readonly campaigns: readonly SegmentCampaignOption[];
  readonly campaignsIncomplete?: boolean;
  readonly campaignsPager?: SegmentCampaignPickerPagination;
  readonly deletedCampaignIds?: ReadonlySet<string>;
  readonly failedCampaignIds?: ReadonlySet<string>;
  readonly fields: readonly ContactField[];
  readonly lists: readonly List[];
  readonly tags: readonly Tag[];
}

export type AttributeId =
  | "address_flag"
  | "campaign_activity"
  | "consent_expires_within_days"
  | "contact_date:created_at"
  | "contact_date:subscribed_at"
  | "email"
  | "email_frequency"
  | "event"
  | "legal_basis"
  | "list_subscription"
  | "locale"
  | "tag"
  | "open_pixel_allowed"
  | "click_profiling_allowed"
  | "opted_out"
  | "snoozed"
  | "engagement:sent_count"
  | "engagement:opened_count"
  | "engagement:clicked_count"
  | "engagement:last_sent_at"
  | "engagement:last_opened_at"
  | "engagement:last_clicked_at"
  | "engagement:last_human_opened_at"
  | "engagement:last_human_clicked_at"
  | `field:${string}`;

export type EventPropertyValueType =
  | "boolean"
  | "empty"
  | "null"
  | "number"
  | "string";

export interface DraftRule {
  readonly attribute: AttributeId;
  readonly eventDays?: string;
  readonly eventPropertyEnabled?: boolean;
  readonly eventPropertyKey?: string;
  readonly eventPropertyType?: EventPropertyValueType;
  readonly eventPropertyValue?: string;
  readonly eventWindow?: "any_time" | "within_last";
  readonly id: string;
  readonly operator: string;
  readonly value: string;
}

export interface DraftGroup {
  readonly id: string;
  readonly kind: "group";
  readonly match: SegmentMatchMode;
  readonly rules: readonly DraftRule[];
}

type DraftItem = (DraftRule & { readonly kind: "rule" }) | DraftGroup;

export interface DraftDefinition {
  readonly match: SegmentMatchMode;
  readonly rules: readonly DraftItem[];
}

interface OperatorOption {
  readonly id: string;
  readonly label: string;
}

const decodePredicate = Schema.decodeUnknownOption(SegmentPredicateSchema);

const decodeEventName = Schema.decodeUnknownOption(EventName);

const MAX_EVENT_NAME_LENGTH = 64;

const MAX_EVENT_PROPERTY_KEY_LENGTH = 128;

const RESERVED_EVENT_PROPERTY_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const EVENT_OPERATORS: readonly OperatorOption[] = [
  { id: "occurred", label: "has occurred" },
  { id: "not_occurred", label: "has not occurred" },
];

const CAMPAIGN_ACTIVITY_OPERATORS: readonly OperatorOption[] = [
  { id: "received", label: "received" },
  { id: "not_received", label: "did not receive" },
  { id: "opened", label: "opened" },
  { id: "not_opened", label: "did not open" },
  { id: "clicked", label: "clicked" },
  { id: "not_clicked", label: "did not click" },
];

const CONTACT_DATE_OPERATORS: readonly OperatorOption[] = [
  { id: "within_last_days", label: "within last" },
  { id: "more_than_days_ago", label: "more than" },
  { id: "after", label: "after" },
  { id: "before", label: "before" },
  { id: "on", label: "on" },
];

const PICKABLE_CAMPAIGN_STATUSES = new Set<CampaignStatus>([
  "sent",
  "sending",
  "paused",
  "cancelled",
]);

/** Whether a Campaign status can have delivery/open/click activity in the picker. */
export const isActivityCampaignStatus = (status: CampaignStatus) =>
  PICKABLE_CAMPAIGN_STATUSES.has(status);

const LOCALE_OPERATORS: readonly OperatorOption[] = [
  { id: "is_one_of", label: "is one of" },
  { id: "is_not_one_of", label: "is not one of" },
  { id: "equals", label: "equals" },
  { id: "not_equals", label: "does not equal" },
  { id: "starts_with", label: "starts with" },
  { id: "is_set", label: "is set" },
  { id: "is_unset", label: "is unset" },
];

const EMAIL_OPERATORS: readonly OperatorOption[] = [
  { id: "eq", label: "equals" },
  { id: "neq", label: "does not equal" },
  { id: "contains", label: "contains" },
  { id: "ends_with", label: "ends with" },
];

const LIST_OPERATORS: readonly OperatorOption[] = [
  { id: "subscribed", label: "is subscribed to" },
  { id: "pending", label: "is pending on" },
  { id: "unsubscribed", label: "unsubscribed from" },
  { id: "not_in", label: "is not on" },
];

const TAG_OPERATORS: readonly OperatorOption[] = [
  { id: "has", label: "has tag" },
  { id: "not_has", label: "does not have tag" },
];

const OPTED_OUT_OPERATORS: readonly OperatorOption[] = [
  { id: "eq", label: "is" },
];

const LEGAL_BASIS_OPERATORS: readonly OperatorOption[] = [
  { id: "eq", label: "is" },
  { id: "neq", label: "is not" },
];

const CONSENT_EXPIRY_OPERATORS: readonly OperatorOption[] = [
  { id: "within_days", label: "within next" },
];

const LEGAL_BASIS_DISPLAY_LABELS = new Map<string, string>([
  ["express", "Express"],
  ["implied_inquiry", "Implied inquiry"],
  ["implied_purchase", "Implied purchase"],
  ["legitimate_interest", "Legitimate interest"],
]);

const ADDRESS_FLAG_OPERATORS: readonly OperatorOption[] = [
  { id: "clean", label: "has no flags" },
  { id: "any_flag", label: "has any flag" },
  { id: "has", label: "has flag" },
  { id: "not_has", label: "does not have flag" },
];

const ADDRESS_FLAG_LABELS = new Map<string, string>([
  ["disposable", "Disposable"],
  ["no_mx", "No MX record"],
  ["role", "Role address"],
  ["vendor-invalid", "Invalid (address verifier)"],
  ["vendor-catch-all", "Catch-all (address verifier)"],
  ["vendor-unknown", "Unknown (address verifier)"],
]);

const NUMERIC_OPERATORS: readonly OperatorOption[] = [
  { id: "eq", label: "equals" },
  { id: "neq", label: "does not equal" },
  { id: "gt", label: "is greater than" },
  { id: "gte", label: "is at least" },
  { id: "lt", label: "is less than" },
  { id: "lte", label: "is at most" },
];

const ENGAGEMENT_TIME_OPERATORS: readonly OperatorOption[] = [
  { id: "within_last_days", label: "within last" },
  { id: "more_than_days_ago", label: "more than" },
  { id: "after", label: "after" },
  { id: "before", label: "before" },
  { id: "on", label: "on" },
  { id: "is_set", label: "has ever happened" },
  { id: "is_empty", label: "has never happened" },
];

const FIELD_OPERATORS: Record<ContactFieldType, readonly OperatorOption[]> = {
  boolean: [
    { id: "eq", label: "is" },
    { id: "neq", label: "is not" },
    { id: "is_set", label: "is set" },
    { id: "is_empty", label: "is empty" },
  ],
  date: [
    { id: "eq", label: "is on" },
    { id: "neq", label: "is not on" },
    { id: "gt", label: "is after" },
    { id: "gte", label: "is on or after" },
    { id: "lt", label: "is before" },
    { id: "lte", label: "is on or before" },
    { id: "is_set", label: "is set" },
    { id: "is_empty", label: "is empty" },
  ],
  number: [
    ...NUMERIC_OPERATORS,
    { id: "is_set", label: "is set" },
    { id: "is_empty", label: "is empty" },
  ],
  text: [
    { id: "eq", label: "equals" },
    { id: "neq", label: "does not equal" },
    { id: "contains", label: "contains" },
    { id: "is_set", label: "is set" },
    { id: "is_empty", label: "is empty" },
  ],
};

const BUILTIN_ATTRIBUTE_LABELS = new Map<string, string>([
  ["address_flag", "Address flag"],
  ["campaign_activity", "Campaign activity"],
  ["consent_expires_within_days", "Consent expires"],
  ["contact_date:created_at", "Created at"],
  ["contact_date:subscribed_at", "Subscribed at"],
  ["email", "Email"],
  ["engagement:clicked_count", "Links clicked"],
  ["engagement:last_clicked_at", "Last clicked"],
  ["email_frequency", "Email frequency"],
  ["engagement:last_human_clicked_at", "Last verified human click"],
  ["engagement:last_human_opened_at", "Last non-machine open"],
  ["engagement:last_opened_at", "Last opened"],
  ["engagement:last_sent_at", "Last sent"],
  ["engagement:opened_count", "Emails opened"],
  ["engagement:sent_count", "Emails sent"],
  ["event", "Event"],
  ["legal_basis", "Legal basis"],
  ["list_subscription", "List"],
  ["locale", "Locale"],
  ["click_profiling_allowed", "Click tracking allowed"],
  ["open_pixel_allowed", "Open pixel allowed"],
  ["opted_out", "Opt-out status"],
  ["snoozed", "Marketing snooze"],
  ["tag", "Tag"],
]);

const SUMMARY_OPERATOR_SHORT = new Map<string, string>([
  ["after", ">"],
  ["before", "<"],
  ["contains", "contains"],
  ["ends_with", "ends with"],
  ["eq", "="],
  ["gt", ">"],
  ["gte", "≥"],
  ["is_empty", "is empty"],
  ["is_set", "is set"],
  ["is_unset", "is unset"],
  ["lt", "<"],
  ["lte", "≤"],
  ["neq", "≠"],
  ["on", "on"],
]);

const ENGAGEMENT_COUNT_ATTRIBUTES = new Set<string>([
  "engagement:sent_count",
  "engagement:opened_count",
  "engagement:clicked_count",
]);

const CONTACT_DATE_ATTRIBUTES = new Set<string>([
  "contact_date:created_at",
  "contact_date:subscribed_at",
]);

const ENGAGEMENT_TIME_ATTRIBUTES = new Set<string>([
  "engagement:last_sent_at",
  "engagement:last_opened_at",
  "engagement:last_clicked_at",
  "engagement:last_human_opened_at",
  "engagement:last_human_clicked_at",
]);

const fieldKeyFromAttribute = (attribute: AttributeId) =>
  attribute.startsWith("field:") ? attribute.slice("field:".length) : undefined;

const findField = (attribute: AttributeId, fields: readonly ContactField[]) => {
  const key = fieldKeyFromAttribute(attribute);

  if (key === undefined || key === "") {
    return;
  }

  return fields.find((field) => field.key === key);
};

/** Returns the grouped attribute options for the rule builder's `SearchablePicker`. */
export const buildAttributeOptions = (
  fields: readonly ContactField[],
  selectedAttribute?: AttributeId
) => {
  const options: SearchablePickerOption[] = [
    { group: "Contact", id: "list_subscription", label: "List" },
    { group: "Contact", id: "tag", label: "Tag" },
    { group: "Contact", id: "email", label: "Email" },
    {
      group: "Contact",
      id: "locale",
      label: "Locale",
      searchText: "locale language lang bcp-47",
    },
    { group: "Contact", id: "address_flag", label: "Address flag" },
    { group: "Contact", id: "opted_out", label: "Opt-out status" },
    {
      group: "Contact",
      id: "open_pixel_allowed",
      label: "Open pixel allowed",
      searchText: "open tracking pixel privacy cnil law 25",
    },
    {
      group: "Contact",
      id: "click_profiling_allowed",
      label: "Click tracking allowed",
      searchText: "click tracking profiling privacy cnil law 25",
    },
    { group: "Contact", id: "contact_date:created_at", label: "Created at" },
    {
      group: "Contact",
      id: "contact_date:subscribed_at",
      label: "Subscribed at",
    },
    {
      group: "Engagement",
      id: "campaign_activity",
      label: "Campaign activity",
    },
    {
      group: "Engagement",
      id: "engagement:last_opened_at",
      label: "Last opened",
    },
    {
      group: "Engagement",
      id: "engagement:last_clicked_at",
      label: "Last clicked",
    },
    {
      group: "Engagement",
      id: "engagement:last_human_clicked_at",
      label: "Last verified human click",
      searchText: "verified human click bot sunset nhi",
    },
    {
      group: "Engagement",
      id: "engagement:last_human_opened_at",
      label: "Last non-machine open",
      searchText: "human open non-machine apple mpp sunset",
    },
    { group: "Engagement", id: "engagement:last_sent_at", label: "Last sent" },
    {
      group: "Engagement",
      id: "engagement:opened_count",
      label: "Emails opened",
    },
    {
      group: "Engagement",
      id: "engagement:clicked_count",
      label: "Links clicked",
    },
    { group: "Engagement", id: "engagement:sent_count", label: "Emails sent" },
    { group: "Events", id: "event", label: "Event" },
    {
      group: "Consent",
      id: "legal_basis",
      label: "Legal basis",
      searchText:
        "casl consent express implied purchase inquiry legitimate interest",
    },
    {
      group: "Consent",
      id: "consent_expires_within_days",
      label: "Consent expires",
      searchText: "casl implied consent expiry expiring days reconfirm",
    },
    {
      group: "Preferences",
      id: "snoozed",
      label: "Marketing snooze",
      searchText: "snooze pause snoozed_until temporary break",
    },
    {
      group: "Preferences",
      id: "email_frequency",
      label: "Email frequency",
      searchText: "frequency cadence weekly monthly digest all updates",
    },
  ];

  for (const field of fields) {
    options.push({
      detail: field.key,
      group: "Custom fields",
      id: `field:${field.key}`,
      label: field.name,
      searchText: `${field.name} ${field.key}`,
    });
  }

  const missingKey =
    selectedAttribute === undefined
      ? undefined
      : fieldKeyFromAttribute(selectedAttribute);

  if (missingKey === "") {
    options.push({
      detail: "Needs field",
      group: "Custom fields",
      id: "field:",
      label: "Unassigned field",
    });
  } else if (
    missingKey !== undefined &&
    !fields.some((field) => field.key === missingKey)
  ) {
    options.push({
      detail: "Deleted field",
      group: "Custom fields",
      id: `field:${missingKey}`,
      label: missingKey,
    });
  }

  return options satisfies readonly SearchablePickerOption[];
};

/** Display label for one rule attribute. */
export const labelForAttribute = (
  attribute: AttributeId,
  fields: readonly ContactField[]
) => {
  const field = findField(attribute, fields);

  if (field !== undefined) {
    return field.name;
  }

  const key = fieldKeyFromAttribute(attribute);

  if (key === "") {
    return "Unassigned field";
  }

  if (key !== undefined) {
    return key;
  }

  return BUILTIN_ATTRIBUTE_LABELS.get(attribute) ?? attribute;
};

/** Valid operators for one rule attribute. */
export const operatorOptionsFor = (
  attribute: AttributeId,
  fields: readonly ContactField[]
) => {
  if (attribute === "email") {
    return EMAIL_OPERATORS;
  }

  if (attribute === "locale") {
    return LOCALE_OPERATORS;
  }

  if (attribute === "list_subscription") {
    return LIST_OPERATORS;
  }

  if (attribute === "tag") {
    return TAG_OPERATORS;
  }

  if (
    attribute === "opted_out" ||
    attribute === "snoozed" ||
    attribute === "open_pixel_allowed" ||
    attribute === "click_profiling_allowed"
  ) {
    return OPTED_OUT_OPERATORS;
  }

  if (attribute === "legal_basis" || attribute === "email_frequency") {
    return LEGAL_BASIS_OPERATORS;
  }

  if (attribute === "consent_expires_within_days") {
    return CONSENT_EXPIRY_OPERATORS;
  }

  if (attribute === "address_flag") {
    return ADDRESS_FLAG_OPERATORS;
  }

  if (attribute === "event") {
    return EVENT_OPERATORS;
  }

  if (attribute === "campaign_activity") {
    return CAMPAIGN_ACTIVITY_OPERATORS;
  }

  if (CONTACT_DATE_ATTRIBUTES.has(attribute)) {
    return CONTACT_DATE_OPERATORS;
  }

  if (ENGAGEMENT_COUNT_ATTRIBUTES.has(attribute)) {
    return NUMERIC_OPERATORS;
  }

  if (ENGAGEMENT_TIME_ATTRIBUTES.has(attribute)) {
    return ENGAGEMENT_TIME_OPERATORS;
  }

  const field = findField(attribute, fields);

  return FIELD_OPERATORS[field?.type ?? "text"];
};

/** Display label for one operator given its attribute. */
export const labelForOperator = (
  attribute: AttributeId,
  operator: string,
  fields: readonly ContactField[]
) =>
  operatorOptionsFor(attribute, fields).find((item) => item.id === operator)
    ?.label ?? operator;

const operatorHasNoValue = (operator: string) =>
  operator === "is_set" ||
  operator === "is_unset" ||
  operator === "is_empty" ||
  operator === "any_flag" ||
  operator === "clean";

const DIRECT_VALUE_INPUT_KINDS = new Map<
  string,
  | "address_flag"
  | "campaign"
  | "email_frequency"
  | "event"
  | "legal_basis"
  | "list"
  | "opted_out"
  | "snoozed"
  | "tag"
  | "tracking_allowed"
>([
  ["address_flag", "address_flag"],
  ["campaign_activity", "campaign"],
  ["email_frequency", "email_frequency"],
  ["event", "event"],
  ["legal_basis", "legal_basis"],
  ["list_subscription", "list"],
  ["click_profiling_allowed", "tracking_allowed"],
  ["open_pixel_allowed", "tracking_allowed"],
  ["opted_out", "opted_out"],
  ["snoozed", "snoozed"],
  ["tag", "tag"],
]);

const FIELD_VALUE_INPUT_KINDS: Record<
  ContactFieldType,
  "boolean" | "date" | "number" | "text"
> = {
  boolean: "boolean",
  date: "date",
  number: "number",
  text: "text",
};

/** What kind of value control a rule row needs. */
export const valueInputKind = (
  attribute: AttributeId,
  operator: string,
  fields: readonly ContactField[]
) => {
  if (operatorHasNoValue(operator)) {
    return "none" as const;
  }

  if (attribute === "locale") {
    if (operator === "is_one_of" || operator === "is_not_one_of") {
      return "locale_multi" as const;
    }

    if (operator === "equals" || operator === "not_equals") {
      return "locale_single" as const;
    }

    return "locale_prefix" as const;
  }

  const direct = DIRECT_VALUE_INPUT_KINDS.get(attribute);

  if (direct !== undefined) {
    return direct;
  }

  if (ENGAGEMENT_COUNT_ATTRIBUTES.has(attribute)) {
    return "count" as const;
  }

  if (attribute === "consent_expires_within_days") {
    return "days" as const;
  }

  if (
    CONTACT_DATE_ATTRIBUTES.has(attribute) ||
    ENGAGEMENT_TIME_ATTRIBUTES.has(attribute)
  ) {
    return operator === "within_last_days" || operator === "more_than_days_ago"
      ? ("days" as const)
      : ("date" as const);
  }

  if (attribute.startsWith("field:")) {
    const fieldType = findField(attribute, fields)?.type ?? "text";

    return FIELD_VALUE_INPUT_KINDS[fieldType];
  }

  return "text" as const;
};

let nextRuleUid = 1;

/** Creates a fresh client-side ID for React keys inside the rule builder. */
export const newDraftId = (prefix: "group" | "rule") => {
  nextRuleUid += 1;

  return `${prefix}_${nextRuleUid}`;
};

const STATIC_ATTRIBUTE_DEFAULTS = new Map<
  string,
  { readonly operator: string; readonly value: string }
>([
  ["address_flag", { operator: "clean", value: "" }],
  ["consent_expires_within_days", { operator: "within_days", value: "30" }],
  ["email_frequency", { operator: "eq", value: "weekly" }],
  ["legal_basis", { operator: "eq", value: "implied_purchase" }],
  ["locale", { operator: "is_one_of", value: "" }],
  ["click_profiling_allowed", { operator: "eq", value: "true" }],
  ["open_pixel_allowed", { operator: "eq", value: "true" }],
  ["opted_out", { operator: "eq", value: "false" }],
  ["snoozed", { operator: "eq", value: "true" }],
]);

const defaultOperatorAndValue = (
  attribute: AttributeId,
  context: SegmentContextData
) => {
  const staticDefault = STATIC_ATTRIBUTE_DEFAULTS.get(attribute);

  if (staticDefault !== undefined) {
    return staticDefault;
  }

  const firstOp = operatorOptionsFor(attribute, context.fields)[0]?.id ?? "eq";

  if (attribute === "list_subscription") {
    return { operator: firstOp, value: context.lists[0]?.id ?? "" };
  }

  if (attribute === "tag") {
    return { operator: firstOp, value: context.tags[0]?.id ?? "" };
  }

  if (attribute === "campaign_activity") {
    const firstEligible = context.campaigns.find((campaign) =>
      isActivityCampaignStatus(campaign.status)
    );

    return { operator: "opened", value: firstEligible?.id ?? "" };
  }

  if (
    CONTACT_DATE_ATTRIBUTES.has(attribute) ||
    ENGAGEMENT_TIME_ATTRIBUTES.has(attribute)
  ) {
    return { operator: "within_last_days", value: "30" };
  }

  if (ENGAGEMENT_COUNT_ATTRIBUTES.has(attribute)) {
    return { operator: "gte", value: "1" };
  }

  if (attribute.startsWith("field:")) {
    const fieldType = findField(attribute, context.fields)?.type ?? "text";

    return {
      operator: firstOp,
      value: fieldType === "boolean" ? "true" : "",
    };
  }

  return { operator: "contains", value: "" };
};

/** Builds a sensible default rule when the user clicks "+ Add condition" or switches attributes. */
export const defaultRuleForAttribute = (
  attribute: AttributeId,
  context: SegmentContextData,
  id = newDraftId("rule")
) => {
  if (attribute === "event") {
    return {
      attribute: "event",
      eventDays: "30",
      eventPropertyEnabled: false,
      eventPropertyKey: "",
      eventPropertyType: "string",
      eventPropertyValue: "",
      eventWindow: "any_time",
      id,
      operator: "occurred",
      value: "",
    } satisfies DraftRule;
  }

  const { operator, value } = defaultOperatorAndValue(attribute, context);

  return {
    attribute,
    id,
    operator,
    value,
  } satisfies DraftRule;
};

/** Default starting rule when opening `/segments/new`. */
export const initialDraftDefinition = (context: SegmentContextData) => {
  let startAttribute: AttributeId = "email";

  if (context.lists.length > 0) {
    startAttribute = "list_subscription";
  } else if (context.tags.length > 0) {
    startAttribute = "tag";
  }

  return {
    match: "all",
    rules: [
      {
        ...defaultRuleForAttribute(startAttribute, context),
        kind: "rule",
      },
    ],
  } satisfies DraftDefinition;
};

const eventPropertyDraftFromValue = (
  value: string | number | boolean | null
) => {
  if (value === null) {
    return {
      eventPropertyType: "null" as const,
      eventPropertyValue: "null",
    };
  }

  if (Predicate.isBoolean(value)) {
    return {
      eventPropertyType: "boolean" as const,
      eventPropertyValue: value ? "true" : "false",
    };
  }

  if (Predicate.isNumber(value)) {
    return {
      eventPropertyType: "number" as const,
      eventPropertyValue: String(value),
    };
  }

  if (value === "") {
    return {
      eventPropertyType: "empty" as const,
      eventPropertyValue: "",
    };
  }

  return {
    eventPropertyType: "string" as const,
    eventPropertyValue: value,
  };
};

const parseTypedEventPropertyValue = (
  type: EventPropertyValueType,
  raw: string
) => {
  if (type === "null") {
    return null;
  }

  if (type === "empty") {
    return "";
  }

  if (type === "boolean") {
    return raw === "true";
  }

  if (type === "number") {
    const trimmed = raw.trim();
    const parsedNumber = Number(trimmed);

    if (trimmed === "" || !Number.isFinite(parsedNumber)) {
      return;
    }

    return parsedNumber;
  }

  return raw;
};

const engagementPredicateToDraftRule = (
  predicate: Extract<SegmentPredicate, { readonly kind: "engagement" }>,
  id: string
) => {
  const attribute: AttributeId = `engagement:${predicate.metric}`;

  if ("value" in predicate) {
    return {
      attribute,
      id,
      operator: predicate.operator,
      value: String(predicate.value),
    } satisfies DraftRule;
  }

  if ("days" in predicate) {
    return {
      attribute,
      id,
      operator: predicate.operator,
      value: String(predicate.days),
    } satisfies DraftRule;
  }

  if ("date" in predicate) {
    return {
      attribute,
      id,
      operator: predicate.operator,
      value: predicate.date,
    } satisfies DraftRule;
  }

  return {
    attribute,
    id,
    operator: predicate.operator,
    value: "",
  } satisfies DraftRule;
};

const eventPredicateToDraftRule = (
  predicate: Extract<SegmentPredicate, { readonly kind: "event" }>,
  id: string
) => {
  const propertyDraft =
    predicate.property === undefined
      ? { eventPropertyType: "string" as const, eventPropertyValue: "" }
      : eventPropertyDraftFromValue(predicate.property.value);

  return {
    attribute: "event",
    eventDays:
      predicate.withinDays === undefined ? "30" : String(predicate.withinDays),
    eventPropertyEnabled: predicate.property !== undefined,
    eventPropertyKey: predicate.property?.key ?? "",
    eventPropertyType: propertyDraft.eventPropertyType,
    eventPropertyValue: propertyDraft.eventPropertyValue,
    eventWindow:
      predicate.withinDays === undefined ? "any_time" : "within_last",
    id,
    operator: predicate.operator,
    value: predicate.eventName,
  } satisfies DraftRule;
};

const localePredicateToDraftRule = (
  predicate: Extract<SegmentPredicate, { readonly kind: "locale" }>,
  id: string
) => {
  let value = "";

  if (
    predicate.operator === "is_one_of" ||
    predicate.operator === "is_not_one_of"
  ) {
    value = predicate.values.join(",");
  } else if (
    predicate.operator === "equals" ||
    predicate.operator === "not_equals" ||
    predicate.operator === "starts_with"
  ) {
    ({ value } = predicate);
  }

  return {
    attribute: "locale",
    id,
    operator: predicate.operator,
    value,
  } satisfies DraftRule;
};

const booleanConsentPredicateToDraftRule = (
  predicate: Extract<
    SegmentPredicate,
    {
      readonly kind:
        | "click_profiling_allowed"
        | "open_pixel_allowed"
        | "opted_out"
        | "snoozed";
    }
  >,
  id: string
) =>
  ({
    attribute: predicate.kind,
    id,
    operator: "eq",
    value: predicate.value ? "true" : "false",
  }) satisfies DraftRule;

type PredicateToDraftRegistry = {
  readonly [K in SegmentPredicate["kind"]]: (
    predicate: Extract<SegmentPredicate, { readonly kind: K }>,
    id: string
  ) => DraftRule;
};

const PREDICATE_TO_DRAFT: PredicateToDraftRegistry = {
  address_flag: (predicate, id) => ({
    attribute: "address_flag",
    id,
    operator: predicate.operator,
    value: "flag" in predicate ? predicate.flag : "",
  }),
  campaign_activity: (predicate, id) => ({
    attribute: "campaign_activity",
    id,
    operator: predicate.operator,
    value: predicate.campaignId ?? "",
  }),
  click_profiling_allowed: (predicate, id) =>
    booleanConsentPredicateToDraftRule(predicate, id),
  consent_expires_within_days: (predicate, id) => ({
    attribute: "consent_expires_within_days",
    id,
    operator: predicate.operator,
    value: String(predicate.days),
  }),
  contact_date: (predicate, id) => ({
    attribute: `contact_date:${predicate.field}`,
    id,
    operator: predicate.operator,
    value: "days" in predicate ? String(predicate.days) : predicate.date,
  }),
  email: (predicate, id) => ({
    attribute: "email",
    id,
    operator: predicate.operator,
    value: predicate.value,
  }),
  email_frequency: (predicate, id) => ({
    attribute: "email_frequency",
    id,
    operator: predicate.operator,
    value: predicate.value,
  }),
  engagement: engagementPredicateToDraftRule,
  event: eventPredicateToDraftRule,
  field: (predicate, id) => ({
    attribute: `field:${predicate.fieldKey ?? ""}`,
    id,
    operator: predicate.operator,
    value: "value" in predicate ? String(predicate.value) : "",
  }),
  legal_basis: (predicate, id) => ({
    attribute: "legal_basis",
    id,
    operator: predicate.operator,
    value: predicate.value,
  }),
  list_subscription: (predicate, id) => ({
    attribute: "list_subscription",
    id,
    operator: predicate.operator,
    value: predicate.listId ?? "",
  }),
  locale: localePredicateToDraftRule,
  open_pixel_allowed: (predicate, id) =>
    booleanConsentPredicateToDraftRule(predicate, id),
  opted_out: (predicate, id) =>
    booleanConsentPredicateToDraftRule(predicate, id),
  snoozed: (predicate, id) => booleanConsentPredicateToDraftRule(predicate, id),
  tag: (predicate, id) => ({
    attribute: "tag",
    id,
    operator: predicate.operator,
    value: predicate.tagId ?? "",
  }),
};

const predicateToDraftRule = <K extends SegmentPredicate["kind"]>(
  predicate: Extract<SegmentPredicate, { readonly kind: K }>
) => {
  const id = newDraftId("rule");
  const handler = PREDICATE_TO_DRAFT[predicate.kind];

  return handler(predicate, id);
};

/** Converts a saved `SegmentDefinition` into editable rule-builder state. */
export const definitionToDraft = (definition: SegmentDefinition) =>
  ({
    match: definition.match,
    rules: definition.rules.map((item) => {
      if (item.kind === "group") {
        return {
          id: newDraftId("group"),
          kind: "group",
          match: item.match,
          rules: item.rules.map((predicate) => predicateToDraftRule(predicate)),
        } satisfies DraftItem;
      }

      return {
        ...predicateToDraftRule(item),
        kind: "rule",
      } satisfies DraftItem;
    }),
  }) satisfies DraftDefinition;

/** Counts total leaf rules inside an editable draft. */
export const countDraftRules = (draft: DraftDefinition) => {
  let total = 0;

  for (const item of draft.rules) {
    total += item.kind === "group" ? item.rules.length : 1;
  }

  return total;
};

type CompiledRule =
  | { readonly ok: true; readonly predicate: SegmentPredicate }
  | { readonly error: string; readonly ok: false };

type CandidatePredicateInput =
  | {
      readonly flag?: string;
      readonly kind: "address_flag";
      readonly operator: string;
    }
  | {
      readonly campaignId: string;
      readonly kind: "campaign_activity";
      readonly operator: string;
    }
  | {
      readonly date?: string;
      readonly days?: number;
      readonly field: string;
      readonly kind: "contact_date";
      readonly operator: string;
    }
  | {
      readonly kind: "email";
      readonly operator: string;
      readonly value: string;
    }
  | {
      readonly kind: "locale";
      readonly operator: string;
      readonly value?: string;
      readonly values?: readonly string[];
    }
  | {
      readonly eventName: string;
      readonly kind: "event";
      readonly operator: string;
      readonly property?: {
        readonly key: string;
        readonly value: string | number | boolean | null;
      };
      readonly withinDays?: number;
    }
  | {
      readonly kind: "email_frequency";
      readonly operator: string;
      readonly value: string;
    }
  | {
      readonly kind: "legal_basis";
      readonly operator: string;
      readonly value: string;
    }
  | {
      readonly days: number;
      readonly kind: "consent_expires_within_days";
      readonly operator: string;
    }
  | {
      readonly kind: "list_subscription";
      readonly listId: string;
      readonly operator: string;
    }
  | {
      readonly kind: "tag";
      readonly operator: string;
      readonly tagId: string;
    }
  | {
      readonly fieldKey: string;
      readonly kind: "field";
      readonly operator: string;
      readonly value?: string | number | boolean;
    }
  | {
      readonly date?: string;
      readonly days?: number;
      readonly kind: "engagement";
      readonly metric: string;
      readonly operator: string;
      readonly value?: number;
    };

const parseCandidatePredicate = (
  candidate: CandidatePredicateInput,
  fallbackError: string
) => {
  const parsed = decodePredicate(candidate);

  return Option.isSome(parsed)
    ? ({ ok: true, predicate: parsed.value } satisfies CompiledRule)
    : ({ error: fallbackError, ok: false } satisfies CompiledRule);
};

const compileContactDateRule = (rule: DraftRule) => {
  const field = rule.attribute.slice("contact_date:".length);

  if (
    rule.operator === "within_last_days" ||
    rule.operator === "more_than_days_ago"
  ) {
    const days = Number(rule.value.trim());

    if (
      rule.value.trim() === "" ||
      !Number.isInteger(days) ||
      days < 1 ||
      days > MAX_SEGMENT_RELATIVE_DAYS
    ) {
      return {
        error: `Enter between 1 and ${MAX_SEGMENT_RELATIVE_DAYS} days.`,
        ok: false,
      } satisfies CompiledRule;
    }

    return parseCandidatePredicate(
      {
        days,
        field,
        kind: "contact_date",
        operator: rule.operator,
      },
      "Check the relative days condition."
    );
  }

  const trimmedDate = rule.value.trim();

  if (!isValidIsoDate(trimmedDate)) {
    return { error: "Choose a valid date.", ok: false } satisfies CompiledRule;
  }

  return parseCandidatePredicate(
    {
      date: trimmedDate,
      field,
      kind: "contact_date",
      operator: rule.operator,
    },
    "Check the date condition."
  );
};

const compileEngagementRule = (rule: DraftRule) => {
  const metric = rule.attribute.slice("engagement:".length);

  if (ENGAGEMENT_COUNT_ATTRIBUTES.has(rule.attribute)) {
    const parsed = Number(rule.value.trim());

    if (rule.value.trim() === "" || !Number.isInteger(parsed) || parsed < 0) {
      return {
        error: "Enter a whole number (0 or more) for the engagement count.",
        ok: false,
      } satisfies CompiledRule;
    }

    return parseCandidatePredicate(
      {
        kind: "engagement",
        metric,
        operator: rule.operator,
        value: parsed,
      },
      "Check the engagement count condition."
    );
  }

  if (operatorHasNoValue(rule.operator)) {
    return parseCandidatePredicate(
      {
        kind: "engagement",
        metric,
        operator: rule.operator,
      },
      "Check the engagement condition."
    );
  }

  if (
    rule.operator === "within_last_days" ||
    rule.operator === "more_than_days_ago"
  ) {
    const days = Number(rule.value.trim());

    if (
      rule.value.trim() === "" ||
      !Number.isInteger(days) ||
      days < 1 ||
      days > MAX_SEGMENT_RELATIVE_DAYS
    ) {
      return {
        error: `Enter between 1 and ${MAX_SEGMENT_RELATIVE_DAYS} days.`,
        ok: false,
      } satisfies CompiledRule;
    }

    return parseCandidatePredicate(
      {
        days,
        kind: "engagement",
        metric,
        operator: rule.operator,
      },
      "Check the relative days condition."
    );
  }

  const trimmedDate = rule.value.trim();

  if (!isValidIsoDate(trimmedDate)) {
    return { error: "Choose a valid date.", ok: false } satisfies CompiledRule;
  }

  return parseCandidatePredicate(
    {
      date: trimmedDate,
      kind: "engagement",
      metric,
      operator: rule.operator,
    },
    "Check the date condition."
  );
};

const compileFieldRule = (rule: DraftRule, context: SegmentContextData) => {
  const fieldKey = fieldKeyFromAttribute(rule.attribute);

  if (fieldKey === undefined) {
    return {
      error: "Choose an attribute for each rule.",
      ok: false,
    } satisfies CompiledRule;
  }

  if (fieldKey === "") {
    return {
      error: "Choose a custom field for this condition.",
      ok: false,
    } satisfies CompiledRule;
  }

  const field = context.fields.find((candidate) => candidate.key === fieldKey);

  if (field === undefined) {
    return {
      error: `Custom field "${fieldKey}" no longer exists. Replace or remove this condition.`,
      ok: false,
    } satisfies CompiledRule;
  }

  if (operatorHasNoValue(rule.operator)) {
    return parseCandidatePredicate(
      {
        fieldKey,
        kind: "field",
        operator: rule.operator,
      },
      `Check the condition for ${field.name}.`
    );
  }

  if (field.type === "boolean") {
    return parseCandidatePredicate(
      {
        fieldKey,
        kind: "field",
        operator: rule.operator,
        value: rule.value === "true",
      },
      `Check the boolean condition for ${field.name}.`
    );
  }

  if (field.type === "number") {
    const trimmed = rule.value.trim();
    const numeric = Number(trimmed);

    if (trimmed === "" || !Number.isFinite(numeric)) {
      return {
        error: `Enter a number for ${field.name}.`,
        ok: false,
      } satisfies CompiledRule;
    }

    return parseCandidatePredicate(
      {
        fieldKey,
        kind: "field",
        operator: rule.operator,
        value: numeric,
      },
      `Check the number condition for ${field.name}.`
    );
  }

  if (field.type === "date") {
    const trimmed = rule.value.trim();

    if (!isValidIsoDate(trimmed)) {
      return {
        error: `Choose a valid date for ${field.name}.`,
        ok: false,
      } satisfies CompiledRule;
    }

    return parseCandidatePredicate(
      {
        fieldKey,
        kind: "field",
        operator: rule.operator,
        value: trimmed,
      },
      `Check the date condition for ${field.name}.`
    );
  }

  if (rule.value === "") {
    return {
      error: `Enter a value for ${field.name}.`,
      ok: false,
    } satisfies CompiledRule;
  }

  return parseCandidatePredicate(
    {
      fieldKey,
      kind: "field",
      operator: rule.operator,
      value: rule.value,
    },
    `Check the value for ${field.name}.`
  );
};

const validateEventNameField = (raw: string) => {
  const trimmed = raw.trim();

  if (trimmed === "") {
    return "Enter an event name.";
  }

  if (trimmed.length > MAX_EVENT_NAME_LENGTH) {
    return `Event names must be ${MAX_EVENT_NAME_LENGTH} characters or fewer.`;
  }

  if (Option.isNone(decodeEventName(trimmed))) {
    return "Event names use lowercase letters, numbers, dots, underscores, or hyphens.";
  }
};

const validateEventDaysField = (rule: DraftRule) => {
  if (rule.eventWindow !== "within_last") {
    return;
  }

  const rawDays = (rule.eventDays ?? "").trim();
  const parsedDays = Number(rawDays);

  if (
    rawDays === "" ||
    !Number.isInteger(parsedDays) ||
    parsedDays < 1 ||
    parsedDays > MAX_SEGMENT_RELATIVE_DAYS
  ) {
    return `Enter between 1 and ${MAX_SEGMENT_RELATIVE_DAYS} days.`;
  }
};

const validateEventPropertyKeyField = (rule: DraftRule) => {
  if (!rule.eventPropertyEnabled) {
    return;
  }

  const key = (rule.eventPropertyKey ?? "").trim();

  if (key === "") {
    return "Enter a property name, or remove the property filter.";
  }

  if (key.length > MAX_EVENT_PROPERTY_KEY_LENGTH) {
    return `Property names must be ${MAX_EVENT_PROPERTY_KEY_LENGTH} characters or fewer.`;
  }

  if (key.includes("\0")) {
    return "Property names cannot contain null characters.";
  }

  if (RESERVED_EVENT_PROPERTY_KEYS.has(key)) {
    return "That property name is reserved.";
  }
};

const validateEventPropertyValueField = (rule: DraftRule) => {
  if (!rule.eventPropertyEnabled) {
    return;
  }

  const type = rule.eventPropertyType ?? "string";
  const raw = rule.eventPropertyValue ?? "";

  if (type === "null" || type === "empty" || type === "boolean") {
    return;
  }

  if (type === "number") {
    const trimmed = raw.trim();

    if (trimmed === "" || !Number.isFinite(Number(trimmed))) {
      return "Enter a valid number for the property filter.";
    }

    return;
  }

  if (raw.includes("\0")) {
    return "Property values cannot contain null characters.";
  }

  if (raw.trim() === "") {
    return "Enter a value for the property filter, or remove the property filter.";
  }
};

/** Per-field validation messages for an `event` draft rule. */
export const validateEventRule = (rule: DraftRule) => ({
  days: validateEventDaysField(rule),
  eventName: validateEventNameField(rule.value),
  propertyKey: validateEventPropertyKeyField(rule),
  propertyValue: validateEventPropertyValueField(rule),
});

const firstEventRuleError = (errors: ReturnType<typeof validateEventRule>) =>
  errors.eventName ?? errors.days ?? errors.propertyKey ?? errors.propertyValue;

/** Reports whether any event rule in the draft currently has validation errors. */
export const hasInvalidEventRule = (draft: DraftDefinition) => {
  for (const item of draft.rules) {
    if (item.kind === "group") {
      for (const rule of item.rules) {
        if (
          rule.attribute === "event" &&
          firstEventRuleError(validateEventRule(rule)) !== undefined
        ) {
          return true;
        }
      }
    } else if (
      item.attribute === "event" &&
      firstEventRuleError(validateEventRule(item)) !== undefined
    ) {
      return true;
    }
  }

  return false;
};

const compileEventRule = (rule: DraftRule) => {
  const errors = validateEventRule(rule);
  const firstError = firstEventRuleError(errors);

  if (firstError !== undefined) {
    return { error: firstError, ok: false } satisfies CompiledRule;
  }

  const withinDays =
    rule.eventWindow === "within_last"
      ? Number((rule.eventDays ?? "").trim())
      : undefined;

  const parsedPropertyValue = rule.eventPropertyEnabled
    ? parseTypedEventPropertyValue(
        rule.eventPropertyType ?? "string",
        rule.eventPropertyValue ?? ""
      )
    : undefined;

  const property =
    rule.eventPropertyEnabled && parsedPropertyValue !== undefined
      ? {
          key: (rule.eventPropertyKey ?? "").trim(),
          value: parsedPropertyValue,
        }
      : undefined;

  const eventName = rule.value.trim();

  if (property !== undefined && withinDays !== undefined) {
    return parseCandidatePredicate(
      {
        eventName,
        kind: "event",
        operator: rule.operator,
        property,
        withinDays,
      },
      "Check the event condition."
    );
  }

  if (property !== undefined) {
    return parseCandidatePredicate(
      {
        eventName,
        kind: "event",
        operator: rule.operator,
        property,
      },
      "Check the event condition."
    );
  }

  if (withinDays !== undefined) {
    return parseCandidatePredicate(
      {
        eventName,
        kind: "event",
        operator: rule.operator,
        withinDays,
      },
      "Check the event condition."
    );
  }

  return parseCandidatePredicate(
    {
      eventName,
      kind: "event",
      operator: rule.operator,
    },
    "Check the event condition."
  );
};

const compileCampaignActivityRule = (
  rule: DraftRule,
  context: SegmentContextData
) => {
  if (rule.value === "") {
    return {
      error: "Choose a campaign for the campaign activity condition.",
      ok: false,
    } satisfies CompiledRule;
  }

  const isKnownFailed = context.failedCampaignIds?.has(rule.value) === true;

  const isKnownDeleted =
    !isKnownFailed && context.deletedCampaignIds?.has(rule.value) === true;

  const isMissingFromCompleteList =
    !isKnownFailed &&
    context.campaignsIncomplete !== true &&
    !context.campaigns.some((campaign) => campaign.id === rule.value);

  if (isKnownDeleted || isMissingFromCompleteList) {
    return {
      error:
        "This campaign no longer exists. Replace or remove this condition.",
      ok: false,
    } satisfies CompiledRule;
  }

  return parseCandidatePredicate(
    {
      campaignId: CampaignIdSchema.make(rule.value),
      kind: "campaign_activity",
      operator: rule.operator,
    },
    "Check the campaign activity condition."
  );
};

const compileAddressFlagRule = (rule: DraftRule) => {
  if (rule.operator === "any_flag" || rule.operator === "clean") {
    return parseCandidatePredicate(
      {
        kind: "address_flag",
        operator: rule.operator,
      },
      "Check the address flag condition."
    );
  }

  if (rule.value === "") {
    return {
      error: "Choose an address flag.",
      ok: false,
    } satisfies CompiledRule;
  }

  return parseCandidatePredicate(
    {
      flag: rule.value,
      kind: "address_flag",
      operator: rule.operator,
    },
    "Check the address flag condition."
  );
};

const compileLocaleRule = (rule: DraftRule) => {
  if (rule.operator === "is_set" || rule.operator === "is_unset") {
    return parseCandidatePredicate(
      {
        kind: "locale",
        operator: rule.operator,
      },
      "Check the locale condition."
    );
  }

  if (rule.operator === "is_one_of" || rule.operator === "is_not_one_of") {
    const values = rule.value
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item !== "");

    if (values.length === 0) {
      return {
        error: "Choose at least one locale.",
        ok: false,
      } satisfies CompiledRule;
    }

    return parseCandidatePredicate(
      {
        kind: "locale",
        operator: rule.operator,
        values,
      },
      "Choose valid languages for the locale condition."
    );
  }

  const trimmed = rule.value.trim();

  if (trimmed === "") {
    return {
      error:
        rule.operator === "starts_with"
          ? "Enter a language prefix (for example de or fr)."
          : "Choose a locale for the locale condition.",
      ok: false,
    } satisfies CompiledRule;
  }

  return parseCandidatePredicate(
    {
      kind: "locale",
      operator: rule.operator,
      value: trimmed,
    },
    "Check the locale condition."
  );
};

const compileConsentBasisRule = (rule: DraftRule) => {
  if (rule.attribute === "legal_basis") {
    return parseCandidatePredicate(
      {
        kind: "legal_basis",
        operator: rule.operator,
        value: rule.value,
      },
      "Choose a legal basis."
    );
  }

  if (rule.attribute === "consent_expires_within_days") {
    const parsedDays = Number(rule.value.trim());

    if (!Number.isInteger(parsedDays) || parsedDays < 1) {
      return {
        error: "Enter at least 1 day.",
        ok: false,
      } satisfies CompiledRule;
    }

    return parseCandidatePredicate(
      {
        days: parsedDays,
        kind: "consent_expires_within_days",
        operator: "within_days",
      },
      `Use between 1 and ${MAX_SEGMENT_RELATIVE_DAYS} days.`
    );
  }
};

const compilePreferenceRule = (rule: DraftRule) => {
  if (rule.attribute === "snoozed") {
    return {
      ok: true,
      predicate: {
        kind: "snoozed",
        operator: "eq",
        value: rule.value === "true",
      },
    } satisfies CompiledRule;
  }

  if (rule.attribute === "email_frequency") {
    return parseCandidatePredicate(
      {
        kind: "email_frequency",
        operator: rule.operator,
        value: rule.value,
      },
      "Choose an email frequency."
    );
  }
};

/** Compiles a single editable draft rule into a `SegmentPredicate` or returns a validation message. */
export const compileDraftRule = (
  rule: DraftRule,
  context: SegmentContextData
) => {
  if (rule.attribute === "email") {
    const trimmed = rule.value.trim();

    if (trimmed === "") {
      return {
        error: "Enter an email value to match.",
        ok: false,
      } satisfies CompiledRule;
    }

    return parseCandidatePredicate(
      {
        kind: "email",
        operator: rule.operator,
        value: trimmed,
      },
      "Check the email condition."
    );
  }

  if (rule.attribute === "locale") {
    return compileLocaleRule(rule);
  }

  if (rule.attribute === "list_subscription") {
    if (rule.value === "") {
      return {
        error: "Choose a list for the list condition.",
        ok: false,
      } satisfies CompiledRule;
    }

    if (!context.lists.some((list) => list.id === rule.value)) {
      return {
        error: "This list no longer exists. Replace or remove this condition.",
        ok: false,
      } satisfies CompiledRule;
    }

    return parseCandidatePredicate(
      {
        kind: "list_subscription",
        listId: ListIdSchema.make(rule.value),
        operator: rule.operator,
      },
      "Check the list condition."
    );
  }

  if (rule.attribute === "tag") {
    if (rule.value === "") {
      return {
        error: "Choose a tag for the tag condition.",
        ok: false,
      } satisfies CompiledRule;
    }

    if (!context.tags.some((tag) => tag.id === rule.value)) {
      return {
        error: "This tag no longer exists. Replace or remove this condition.",
        ok: false,
      } satisfies CompiledRule;
    }

    return parseCandidatePredicate(
      {
        kind: "tag",
        operator: rule.operator,
        tagId: TagIdSchema.make(rule.value),
      },
      "Check the tag condition."
    );
  }

  if (rule.attribute === "opted_out") {
    return {
      ok: true,
      predicate: {
        kind: "opted_out",
        operator: "eq",
        value: rule.value === "true",
      },
    } satisfies CompiledRule;
  }

  const preferenceCompiled = compilePreferenceRule(rule);

  if (preferenceCompiled !== undefined) {
    return preferenceCompiled;
  }

  if (rule.attribute === "open_pixel_allowed") {
    return {
      ok: true,
      predicate: {
        kind: "open_pixel_allowed",
        operator: "eq",
        value: rule.value === "true",
      },
    } satisfies CompiledRule;
  }

  if (rule.attribute === "click_profiling_allowed") {
    return {
      ok: true,
      predicate: {
        kind: "click_profiling_allowed",
        operator: "eq",
        value: rule.value === "true",
      },
    } satisfies CompiledRule;
  }

  const consentCompiled = compileConsentBasisRule(rule);

  if (consentCompiled !== undefined) {
    return consentCompiled;
  }

  if (rule.attribute === "address_flag") {
    return compileAddressFlagRule(rule);
  }

  if (rule.attribute === "campaign_activity") {
    return compileCampaignActivityRule(rule, context);
  }

  if (CONTACT_DATE_ATTRIBUTES.has(rule.attribute)) {
    return compileContactDateRule(rule);
  }

  if (rule.attribute === "event") {
    return compileEventRule(rule);
  }

  if (rule.attribute.startsWith("engagement:")) {
    return compileEngagementRule(rule);
  }

  return compileFieldRule(rule, context);
};

/** Compiles an editable rule-builder draft into a valid `SegmentDefinition` or returns the first validation issue. */
export const compileDraftDefinition = (
  draft: DraftDefinition,
  context: SegmentContextData
) => {
  const items: SegmentRuleItem[] = [];

  for (const item of draft.rules) {
    if (item.kind === "group") {
      const predicates: SegmentPredicate[] = [];

      for (const rule of item.rules) {
        const compiled = compileDraftRule(rule, context);

        if (!compiled.ok) {
          return { error: compiled.error, ok: false as const };
        }

        predicates.push(compiled.predicate);
      }

      const [first, ...rest] = predicates;

      if (first === undefined) {
        return {
          error: "Add at least one condition to every group.",
          ok: false as const,
        };
      }

      items.push({
        kind: "group",
        match: item.match,
        rules: [first, ...rest],
      });
    } else {
      const compiled = compileDraftRule(item, context);

      if (!compiled.ok) {
        return { error: compiled.error, ok: false as const };
      }

      items.push(compiled.predicate);
    }
  }

  const [firstItem, ...restItems] = items;

  if (firstItem === undefined) {
    return { error: "Add at least one condition.", ok: false as const };
  }

  const definition: SegmentDefinition = {
    match: draft.match,
    rules: [firstItem, ...restItems],
  };

  return { definition, ok: true as const };
};

const summarizeListPredicate = (
  predicate: Extract<SegmentPredicate, { readonly kind: "list_subscription" }>,
  lists: readonly List[]
) => {
  const listName =
    predicate.listId === null
      ? "an unassigned list"
      : (lists.find((list) => list.id === predicate.listId)?.name ??
        "a deleted list");

  if (predicate.operator === "subscribed") {
    return `List ${listName}`;
  }

  if (predicate.operator === "pending") {
    return `Pending on ${listName}`;
  }

  if (predicate.operator === "unsubscribed") {
    return `Unsubscribed from ${listName}`;
  }

  return `Not on ${listName}`;
};

const summarizeEngagementPredicate = (
  predicate: Extract<SegmentPredicate, { readonly kind: "engagement" }>
) => {
  const metricLabel =
    BUILTIN_ATTRIBUTE_LABELS.get(`engagement:${predicate.metric}`) ??
    predicate.metric;

  if ("value" in predicate) {
    return `${metricLabel} ${SUMMARY_OPERATOR_SHORT.get(predicate.operator) ?? predicate.operator} ${predicate.value}`;
  }

  if ("days" in predicate) {
    return predicate.operator === "within_last_days"
      ? `${metricLabel} within ${predicate.days}d`
      : `${metricLabel} > ${predicate.days}d ago`;
  }

  if ("date" in predicate) {
    return `${metricLabel} ${SUMMARY_OPERATOR_SHORT.get(predicate.operator) ?? predicate.operator} ${predicate.date}`;
  }

  return predicate.operator === "is_set"
    ? `${metricLabel} recorded`
    : `Never ${metricLabel.replace(/^Last /u, "").toLowerCase()}`;
};

const summarizeAddressFlagPredicate = (
  predicate: Extract<SegmentPredicate, { readonly kind: "address_flag" }>
) => {
  if (!("flag" in predicate)) {
    return predicate.operator === "clean"
      ? "Address flag has no flags"
      : "Address flag has any flag";
  }

  const flagLabel = (
    ADDRESS_FLAG_LABELS.get(predicate.flag) ?? predicate.flag
  ).toLowerCase();

  return predicate.operator === "has"
    ? `Address flag has ${flagLabel}`
    : `Without ${flagLabel} flag`;
};

const CAMPAIGN_ACTIVITY_SUMMARY_VERB: Record<
  Extract<SegmentPredicate, { readonly kind: "campaign_activity" }>["operator"],
  string
> = {
  clicked: "Clicked",
  not_clicked: "Did not click",
  not_opened: "Did not open",
  not_received: "Did not receive",
  opened: "Opened",
  received: "Received",
};

const summarizeCampaignActivityPredicate = (
  predicate: Extract<SegmentPredicate, { readonly kind: "campaign_activity" }>,
  context: SegmentContextData
) => {
  if (predicate.campaignId === null) {
    return `${CAMPAIGN_ACTIVITY_SUMMARY_VERB[predicate.operator]} an unassigned campaign`;
  }

  const campaign = context.campaigns.find(
    (candidate) => candidate.id === predicate.campaignId
  );

  const isKnownFailed =
    context.failedCampaignIds?.has(predicate.campaignId) === true;

  const fallbackLabel =
    (context.campaignsIncomplete === true || isKnownFailed) &&
    context.deletedCampaignIds?.has(predicate.campaignId) !== true
      ? predicate.campaignId
      : "a deleted campaign";

  const label = campaign?.subject ?? fallbackLabel;

  return `${CAMPAIGN_ACTIVITY_SUMMARY_VERB[predicate.operator]} ${label}`;
};

const summarizeContactDatePredicate = (
  predicate: Extract<SegmentPredicate, { readonly kind: "contact_date" }>
) => {
  const label = predicate.field === "created_at" ? "Created" : "Subscribed";

  if ("days" in predicate) {
    return predicate.operator === "within_last_days"
      ? `${label} within ${predicate.days}d`
      : `${label} > ${predicate.days}d ago`;
  }

  return `${label} ${SUMMARY_OPERATOR_SHORT.get(predicate.operator) ?? predicate.operator} ${predicate.date}`;
};

const summarizeEventPredicate = (
  predicate: Extract<SegmentPredicate, { readonly kind: "event" }>
) => {
  const verb = predicate.operator === "occurred" ? "occurred" : "did not occur";

  const windowPart =
    predicate.withinDays === undefined
      ? ""
      : ` within last ${predicate.withinDays}d`;

  const propertyPart =
    predicate.property === undefined
      ? ""
      : ` (${predicate.property.key} = ${String(predicate.property.value)})`;

  return `Event ${predicate.eventName} ${verb}${windowPart}${propertyPart}`;
};

const summarizeTagPredicate = (
  predicate: Extract<SegmentPredicate, { readonly kind: "tag" }>,
  tags: SegmentContextData["tags"]
) => {
  const tagName =
    predicate.tagId === null
      ? "an unassigned tag"
      : (tags.find((tag) => tag.id === predicate.tagId)?.name ??
        "a deleted tag");

  return predicate.operator === "has"
    ? `Tag ${tagName}`
    : `Without tag ${tagName}`;
};

const summarizeFieldPredicate = (
  predicate: Extract<SegmentPredicate, { readonly kind: "field" }>,
  fields: SegmentContextData["fields"]
) => {
  const fieldName =
    predicate.fieldKey === null
      ? "Unassigned field"
      : (fields.find((field) => field.key === predicate.fieldKey)?.name ??
        predicate.fieldKey);

  const op =
    SUMMARY_OPERATOR_SHORT.get(predicate.operator) ?? predicate.operator;

  return "value" in predicate
    ? `${fieldName} ${op} ${String(predicate.value)}`
    : `${fieldName} ${op}`;
};

const summarizeLocalePredicate = (
  predicate: Extract<SegmentPredicate, { readonly kind: "locale" }>
) => {
  if (predicate.operator === "is_set") {
    return "Locale is set";
  }

  if (predicate.operator === "is_unset") {
    return "Locale is unset";
  }

  if (predicate.operator === "is_one_of") {
    return `Locale in ${predicate.values.join(", ")}`;
  }

  if (predicate.operator === "is_not_one_of") {
    return `Locale not in ${predicate.values.join(", ")}`;
  }

  if (predicate.operator === "starts_with") {
    return `Locale starts with ${predicate.value}`;
  }

  if (predicate.operator === "not_equals") {
    return `Locale ≠ ${predicate.value}`;
  }

  return `Locale = ${predicate.operator === "equals" ? predicate.value : ""}`;
};

const summarizeConsentBasisPredicate = (predicate: SegmentPredicate) => {
  if (predicate.kind === "legal_basis") {
    const basisLabel =
      LEGAL_BASIS_DISPLAY_LABELS.get(predicate.value) ?? predicate.value;

    return predicate.operator === "eq"
      ? `Legal basis is ${basisLabel}`
      : `Legal basis is not ${basisLabel}`;
  }

  if (predicate.kind === "consent_expires_within_days") {
    const dayLabel = predicate.days === 1 ? "day" : "days";

    return `Consent expires within next ${predicate.days} ${dayLabel}`;
  }
};

type PredicateSummarizerRegistry = {
  readonly [K in SegmentPredicate["kind"]]: (
    predicate: Extract<SegmentPredicate, { readonly kind: K }>,
    context: SegmentContextData
  ) => string;
};

const EMAIL_FREQUENCY_SUMMARY_LABELS = {
  all: "All updates",
  monthly: "Monthly highlights",
  weekly: "Weekly digest",
} as const;

const PREDICATE_SUMMARIZERS: PredicateSummarizerRegistry = {
  address_flag: (predicate) => summarizeAddressFlagPredicate(predicate),
  campaign_activity: summarizeCampaignActivityPredicate,
  click_profiling_allowed: (predicate) =>
    predicate.value ? "Click tracking allowed" : "Click tracking blocked",
  consent_expires_within_days: (predicate) =>
    summarizeConsentBasisPredicate(predicate) ?? "",
  contact_date: (predicate) => summarizeContactDatePredicate(predicate),
  email: (predicate) =>
    `Email ${SUMMARY_OPERATOR_SHORT.get(predicate.operator) ?? predicate.operator} ${predicate.value}`,
  email_frequency: (predicate) => {
    const label = EMAIL_FREQUENCY_SUMMARY_LABELS[predicate.value];

    return predicate.operator === "eq"
      ? `Email frequency is ${label}`
      : `Email frequency is not ${label}`;
  },
  engagement: (predicate) => summarizeEngagementPredicate(predicate),
  event: (predicate) => summarizeEventPredicate(predicate),
  field: (predicate, context) =>
    summarizeFieldPredicate(predicate, context.fields),
  legal_basis: (predicate) => summarizeConsentBasisPredicate(predicate) ?? "",
  list_subscription: (predicate, context) =>
    summarizeListPredicate(predicate, context.lists),
  locale: (predicate) => summarizeLocalePredicate(predicate),
  open_pixel_allowed: (predicate) =>
    predicate.value ? "Open pixel allowed" : "Open pixel blocked",
  opted_out: (predicate) => (predicate.value ? "Opted out" : "Not opted out"),
  snoozed: (predicate) =>
    predicate.value ? "Snoozed (paused)" : "Not snoozed",
  tag: (predicate, context) => summarizeTagPredicate(predicate, context.tags),
};

const summarizePredicate = <K extends SegmentPredicate["kind"]>(
  predicate: Extract<SegmentPredicate, { readonly kind: K }>,
  context: SegmentContextData
) => PREDICATE_SUMMARIZERS[predicate.kind](predicate, context);

/** Generates a concise, plain-text summary of a Segment's rules for the `/segments` index. */
export const summarizeSegmentDefinition = (
  definition: SegmentDefinition,
  context: SegmentContextData
) => {
  const joiner = definition.match === "any" ? " or " : ", ";

  return definition.rules
    .map((item) => {
      if (item.kind === "group") {
        const subJoiner = item.match === "any" ? " or " : " and ";

        return item.rules
          .map((predicate) => summarizePredicate(predicate, context))
          .join(subJoiner);
      }

      return summarizePredicate(item, context);
    })
    .join(joiner);
};
