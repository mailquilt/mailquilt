import { Predicate, Result, Schema } from "effect";

import type {
  ContactFieldType,
  FieldValidationResult,
  TypedContactFieldValue,
} from "../contacts/contact-field.ts";
import {
  isValidIsoDate,
  MAX_CONTACT_FIELD_TEXT_LENGTH,
} from "../contacts/contact-field.ts";
import {
  hasNoNulCharacters,
  NO_NUL_CHARACTERS_MESSAGE,
} from "../shared/no-nul-characters.ts";
import { MAX_TAG_NAME_LENGTH } from "../tags/tag.ts";
import type {
  ContactImportRowDisposition,
  ContactImportSourcePlatform,
} from "./contact-import.ts";
import { parseCsvFieldValue } from "./contact-import.ts";

const EMAIL_HEADER_PATTERN = /^e[-_ ]?mail(?:[-_ ]?address)?$/iu;
const HEADER_SEPARATOR_PATTERN = /[^a-z0-9]+/gu;

const ISO_TIMESTAMP_PREFIX_PATTERN =
  /^(?<date>\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}/u;

const MAILCHIMP_SUBSCRIBED_FILE = /^subscribed_members(?:_.*)?\.csv$/iu;
const MAILCHIMP_UNSUBSCRIBED_FILE = /^unsubscribed_members(?:_.*)?\.csv$/iu;
const MAILCHIMP_CLEANED_FILE = /^cleaned_members(?:_.*)?\.csv$/iu;
const MAILCHIMP_NONSUBSCRIBED_FILE = /^nonsubscribed_members(?:_.*)?\.csv$/iu;

const TRUTHY_CELL_VALUES = new Set([
  "true",
  "1",
  "yes",
  "y",
  "enabled",
  "active",
]);

const FALSY_CELL_VALUES = new Set(["false", "0", "no", "n", "disabled"]);

const EMPTY_SUPPRESSION_CELLS = new Set([
  "",
  "[]",
  "{}",
  "none",
  "null",
  "n/a",
  "-",
  "false",
  "0",
  "no",
  "n",
]);

const TAG_SUPPORTED_PLATFORMS = new Set<ContactImportSourcePlatform>([
  "mailchimp",
  "kit",
  "klaviyo",
  "beehiiv",
  "brevo",
]);

const FORBIDDEN_JSON_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const JsonRecordSchema = Schema.Record(Schema.String, Schema.Unknown);

const decodeJsonRecord = Schema.decodeUnknownResult(JsonRecordSchema);

const DISPOSITION_RANK: Record<ContactImportRowDisposition, number> = {
  complaint: 6,
  hard_bounce: 5,
  non_subscribed: 2,
  opted_out: 4,
  subscribed: 1,
  unsubscribed: 3,
};

/**
 * Merges two row dispositions for the same email address so more restrictive
 * consent or suppression states always win (`complaint` > `hard_bounce` >
 * `opted_out` > `unsubscribed` > `non_subscribed` > `subscribed`).
 */
export const mergeRowDisposition = (
  left: ContactImportRowDisposition,
  right: ContactImportRowDisposition
) => (DISPOSITION_RANK[right] > DISPOSITION_RANK[left] ? right : left);

const trimEdgeUnderscores = (value: string) => {
  let start = 0;
  let end = value.length;

  while (start < end && value[start] === "_") {
    start += 1;
  }

  while (end > start && value[end - 1] === "_") {
    end -= 1;
  }

  return value.slice(start, end);
};

const normalizeImportHeader = (header: string) =>
  trimEdgeUnderscores(
    header.trim().toLowerCase().replaceAll(HEADER_SEPARATOR_PATTERN, "_")
  );

/**
 * Classifies a Mailchimp audience export CSV filename into its row disposition,
 * or returns `null` when the filename is not a known Mailchimp member file.
 */
export const classifyMailchimpFileName = (fileName: string) => {
  const normalized = fileName.replaceAll("\\", "/");
  const basename = normalized.slice(normalized.lastIndexOf("/") + 1).trim();

  if (MAILCHIMP_SUBSCRIBED_FILE.test(basename)) {
    return "subscribed" as const;
  }

  if (MAILCHIMP_UNSUBSCRIBED_FILE.test(basename)) {
    return "unsubscribed" as const;
  }

  if (MAILCHIMP_CLEANED_FILE.test(basename)) {
    return "hard_bounce" as const;
  }

  if (MAILCHIMP_NONSUBSCRIBED_FILE.test(basename)) {
    return "non_subscribed" as const;
  }

  return null;
};

/**
 * Classifies a Sendy export CSV filename into its row disposition when the CSV
 * itself does not contain an explicit status or flag column.
 */
export const classifySendyFileName = (fileName: string | null) => {
  if (fileName === null) {
    return "subscribed" as const;
  }

  const lower = fileName.toLowerCase();

  if (lower.includes("complain") || lower.includes("spam")) {
    return "complaint" as const;
  }

  if (lower.includes("bounce")) {
    return "hard_bounce" as const;
  }

  if (lower.includes("unsub")) {
    return "unsubscribed" as const;
  }

  return "subscribed" as const;
};

interface PlatformColumnRoles {
  readonly attributesColumn: number | null;
  readonly emailColumn: number | null;
  readonly tagsColumn: number | null;
}

/**
 * Detects email, tags, and JSON attributes column indices for a given source
 * platform from its CSV header row.
 */
export const detectPlatformColumnRoles = (
  sourcePlatform: ContactImportSourcePlatform,
  headers: readonly string[]
) => {
  let emailColumn: number | null = null;
  let tagsColumn: number | null = null;
  let fallbackListsColumn: number | null = null;
  let attributesColumn: number | null = null;

  for (const [index, rawHeader] of headers.entries()) {
    const trimmed = rawHeader.trim();
    const normalized = normalizeImportHeader(trimmed);

    if (emailColumn === null && EMAIL_HEADER_PATTERN.test(trimmed)) {
      emailColumn = index;
      continue;
    }

    if (
      tagsColumn === null &&
      TAG_SUPPORTED_PLATFORMS.has(sourcePlatform) &&
      (normalized === "tags" || normalized === "tag")
    ) {
      tagsColumn = index;
      continue;
    }

    if (
      fallbackListsColumn === null &&
      sourcePlatform === "brevo" &&
      normalized === "lists"
    ) {
      fallbackListsColumn = index;
      continue;
    }

    if (
      attributesColumn === null &&
      sourcePlatform === "listmonk" &&
      normalized === "attributes"
    ) {
      attributesColumn = index;
    }
  }

  return {
    attributesColumn,
    emailColumn,
    tagsColumn: tagsColumn ?? fallbackListsColumn,
  } satisfies PlatformColumnRoles;
};

const PLATFORM_FIELD_ALIASES: Record<
  ContactImportSourcePlatform,
  Readonly<Record<string, readonly string[]>>
> = {
  beehiiv: {
    created: ["subscribed_at", "created_at", "joined_at"],
    created_at: ["subscribed_at", "created_at", "joined_at"],
    first_name: ["first_name", "name"],
    last_name: ["last_name"],
    referring_site: ["referring_site", "referrer"],
    subscription_tier: ["tier", "plan_tier", "plan"],
    tier: ["tier", "plan_tier", "plan"],
    utm_campaign: ["utm_campaign"],
    utm_channel: ["utm_channel"],
    utm_medium: ["utm_medium"],
    utm_source: ["utm_source", "source"],
  },
  brevo: {
    added_time: ["created_at", "subscribed_at", "joined_at"],
    ext_id: ["external_id", "ext_id"],
    first_name: ["first_name", "name"],
    firstname: ["first_name", "name"],
    last_name: ["last_name"],
    lastname: ["last_name"],
    modified_time: ["updated_at"],
    sms: ["phone_number", "phone", "sms"],
    whatsapp: ["whatsapp", "phone_number", "phone"],
  },
  csv: {},
  kit: {
    first_name: ["first_name", "name"],
    last_name: ["last_name"],
  },
  klaviyo: {
    city: ["city"],
    country: ["country"],
    created: ["created_at", "subscribed_at", "joined_at"],
    first_name: ["first_name", "name"],
    klaviyo_id: ["klaviyo_id", "external_id"],
    last_name: ["last_name"],
    organization: ["company", "organization"],
    phone_number: ["phone_number", "phone"],
    region: ["region", "state"],
    source: ["source", "signup_source"],
    timezone: ["timezone", "time_zone"],
    title: ["title", "job_title"],
    updated: ["updated_at"],
    zip: ["zip", "postal_code"],
  },
  listmonk: {
    name: ["name", "full_name", "first_name"],
  },
  mailchimp: {
    address: ["address"],
    first_name: ["first_name"],
    fname: ["first_name"],
    last_name: ["last_name"],
    lname: ["last_name"],
    phone_number: ["phone_number", "phone"],
  },
  sendy: {
    name: ["name", "full_name", "first_name"],
  },
  substack: {
    created_at: ["subscribed_at", "joined_at"],
    plan: ["plan", "plan_tier", "tier"],
    plan_tier: ["plan_tier", "plan", "tier"],
    subscription_created_at: ["subscribed_at", "joined_at"],
    subscription_interval: ["plan_tier", "plan", "tier"],
    type: ["plan_tier", "plan", "tier"],
  },
};

/**
 * Suggests a matching Organization custom field key for a CSV header column,
 * honoring platform-specific header aliases when available.
 */
export const suggestPlatformFieldKey = (
  sourcePlatform: ContactImportSourcePlatform,
  rawHeader: string,
  fieldByLowerKey: ReadonlyMap<string, string>
) => {
  const normalized = normalizeImportHeader(rawHeader);

  if (normalized === "") {
    return null;
  }

  const direct = fieldByLowerKey.get(normalized);

  if (direct !== undefined) {
    return direct;
  }

  const candidates = PLATFORM_FIELD_ALIASES[sourcePlatform][normalized];

  if (candidates !== undefined) {
    for (const candidate of candidates) {
      const matched = fieldByLowerKey.get(candidate);

      if (matched !== undefined) {
        return matched;
      }
    }
  }

  return null;
};

interface PlatformDispositionIndex {
  readonly activeSubscriptionCols: readonly number[];
  readonly blacklistedCols: readonly number[];
  readonly bouncedCols: readonly number[];
  readonly complainedCols: readonly number[];
  readonly consentCols: readonly number[];
  readonly doubleOptInCols: readonly number[];
  readonly emailDisabledCols: readonly number[];
  readonly genericReasonCols: readonly number[];
  readonly listSuppressionsCols: readonly number[];
  readonly neverSubscribedCols: readonly number[];
  readonly optInCols: readonly number[];
  readonly statusCols: readonly number[];
  readonly suppressionReasonCols: readonly number[];
  readonly suppressionsCols: readonly number[];
  readonly unsubscribedCols: readonly number[];
  readonly unsubscribeReasonCols: readonly number[];
}

type DispositionColumnKey = keyof PlatformDispositionIndex;

const DISPOSITION_HEADER_TO_COLUMN = new Map<string, DispositionColumnKey>([
  ["active_subscription", "activeSubscriptionCols"],
  ["blacklisted", "blacklistedCols"],
  ["blacklist_reason", "suppressionReasonCols"],
  ["blocklist_reason", "suppressionReasonCols"],
  ["blocklisted", "blacklistedCols"],
  ["bounced", "bouncedCols"],
  ["complained", "complainedCols"],
  ["complaint", "complainedCols"],
  ["consent", "consentCols"],
  ["contact_status", "statusCols"],
  ["doi", "doubleOptInCols"],
  ["double_opt_in", "doubleOptInCols"],
  ["double_optin", "doubleOptInCols"],
  ["email_blacklisted", "blacklistedCols"],
  ["email_blocklisted", "blacklistedCols"],
  ["email_consent", "consentCols"],
  ["email_disabled", "emailDisabledCols"],
  ["email_marketing_consent", "consentCols"],
  ["email_marketing_list_suppressions", "listSuppressionsCols"],
  ["email_marketing_never_subscribed", "neverSubscribedCols"],
  ["email_marketing_suppressions", "suppressionsCols"],
  ["email_opt_in", "optInCols"],
  ["email_suppressed", "suppressionsCols"],
  ["email_suppressions", "suppressionsCols"],
  ["email_unsubscribed", "unsubscribedCols"],
  ["emails_disabled", "emailDisabledCols"],
  ["hard_bounce", "bouncedCols"],
  ["hard_bounced", "bouncedCols"],
  ["hard_bounces", "bouncedCols"],
  ["list_suppressions", "listSuppressionsCols"],
  ["marked_as_spam", "complainedCols"],
  ["member_status", "statusCols"],
  ["never_subscribed", "neverSubscribedCols"],
  ["opt_in", "optInCols"],
  ["optin", "optInCols"],
  ["reason", "genericReasonCols"],
  ["spam", "complainedCols"],
  ["spam_complaint", "complainedCols"],
  ["spam_complaints", "complainedCols"],
  ["state", "statusCols"],
  ["status", "statusCols"],
  ["subscriber_status", "statusCols"],
  ["subscription_status", "statusCols"],
  ["suppressed", "suppressionsCols"],
  ["suppression_reason", "suppressionReasonCols"],
  ["suppressions", "suppressionsCols"],
  ["unsub_reason", "unsubscribeReasonCols"],
  ["unsubscribe_reason", "unsubscribeReasonCols"],
  ["unsubscribed", "unsubscribedCols"],
]);

/** Builds column indices needed to classify each row's consent/suppression status. */
export const buildPlatformDispositionIndex = (headers: readonly string[]) => {
  const columns: Record<DispositionColumnKey, number[]> = {
    activeSubscriptionCols: [],
    blacklistedCols: [],
    bouncedCols: [],
    complainedCols: [],
    consentCols: [],
    doubleOptInCols: [],
    emailDisabledCols: [],
    genericReasonCols: [],
    listSuppressionsCols: [],
    neverSubscribedCols: [],
    optInCols: [],
    statusCols: [],
    suppressionReasonCols: [],
    suppressionsCols: [],
    unsubscribedCols: [],
    unsubscribeReasonCols: [],
  };

  for (const [index, header] of headers.entries()) {
    const key = DISPOSITION_HEADER_TO_COLUMN.get(normalizeImportHeader(header));

    if (key !== undefined) {
      columns[key].push(index);
    }
  }

  return columns satisfies PlatformDispositionIndex;
};

const readNormalizedCell = (cells: readonly string[], columnIndex: number) =>
  columnIndex >= 0 ? (cells[columnIndex] ?? "").trim().toLowerCase() : "";

const resolveMailchimpStatusCell = (status: string) => {
  if (status === "unsubscribed") {
    return "unsubscribed" as const;
  }

  if (status === "cleaned" || status === "bounced") {
    return "hard_bounce" as const;
  }

  if (status === "subscribed") {
    return "subscribed" as const;
  }

  return "non_subscribed" as const;
};

const resolveKitStatusCell = (status: string) => {
  if (
    status === "cancelled" ||
    status === "canceled" ||
    status === "unsubscribed" ||
    status === "inactive"
  ) {
    return "unsubscribed" as const;
  }

  if (
    status === "bounced" ||
    status === "hard_bounced" ||
    status === "hard-bounce" ||
    status === "hard bounce"
  ) {
    return "hard_bounce" as const;
  }

  if (status === "complained" || status === "complaint" || status === "spam") {
    return "complaint" as const;
  }

  if (status === "active" || status === "subscribed") {
    return "subscribed" as const;
  }

  return "non_subscribed" as const;
};

const resolveSendyStatusCell = (status: string) => {
  if (
    status === "complained" ||
    status === "complaint" ||
    status === "marked as spam" ||
    status === "spam"
  ) {
    return "complaint" as const;
  }

  if (status === "bounced" || status === "hard-bounce") {
    return "hard_bounce" as const;
  }

  if (status === "unsubscribed") {
    return "unsubscribed" as const;
  }

  if (status === "subscribed" || status === "active") {
    return "subscribed" as const;
  }

  return null;
};

const hasTruthyCell = (cells: readonly string[], cols: readonly number[]) =>
  cols.some((col) => TRUTHY_CELL_VALUES.has(readNormalizedCell(cells, col)));

const resolveSendyRowDisposition = (
  cells: readonly string[],
  index: PlatformDispositionIndex,
  filename: string | null
) => {
  let disposition: ContactImportRowDisposition = "subscribed";
  let hasSignal = false;

  for (const col of index.statusCols) {
    const resolved = resolveSendyStatusCell(readNormalizedCell(cells, col));

    if (resolved !== null) {
      hasSignal = true;
      disposition = mergeRowDisposition(disposition, resolved);
    }
  }

  if (hasTruthyCell(cells, index.complainedCols)) {
    hasSignal = true;
    disposition = mergeRowDisposition(disposition, "complaint");
  }

  if (hasTruthyCell(cells, index.bouncedCols)) {
    hasSignal = true;
    disposition = mergeRowDisposition(disposition, "hard_bounce");
  }

  if (hasTruthyCell(cells, index.unsubscribedCols)) {
    hasSignal = true;
    disposition = mergeRowDisposition(disposition, "unsubscribed");
  }

  return hasSignal ? disposition : classifySendyFileName(filename);
};

const resolveListmonkStatusCell = (status: string) => {
  if (
    status === "blocklisted" ||
    status === "blocked" ||
    status === "blacklisted"
  ) {
    return "opted_out" as const;
  }

  if (status === "disabled" || status === "unsubscribed") {
    return "unsubscribed" as const;
  }

  if (status === "enabled" || status === "subscribed") {
    return "subscribed" satisfies ContactImportRowDisposition;
  }

  return "non_subscribed" satisfies ContactImportRowDisposition;
};

const isBlankSuppressionCell = (normalized: string) => {
  if (EMPTY_SUPPRESSION_CELLS.has(normalized)) {
    return true;
  }

  if (
    (normalized.startsWith("[") && normalized.endsWith("]")) ||
    (normalized.startsWith("{") && normalized.endsWith("}"))
  ) {
    return normalized.slice(1, -1).trim() === "";
  }

  return false;
};

const isActiveFlagCell = (normalized: string) =>
  !isBlankSuppressionCell(normalized) && !FALSY_CELL_VALUES.has(normalized);

const includesAny = (value: string, needles: readonly string[]) =>
  needles.some((needle) => value.includes(needle));

const COMPLAINT_REASON_TOKENS = ["spam", "complain", "abuse", "fbl"] as const;

const BOUNCE_REASON_TOKENS = [
  "bounce",
  "invalid_email",
  "invalid email",
  "undeliverable",
  "mailbox_not_found",
  "mailbox not found",
] as const;

const OPT_OUT_REASON_TOKENS = [
  "user_suppressed",
  "user suppressed",
  "manual",
  "opted_out",
  "opted out",
  "opt_out",
  "blocklist",
  "blacklist",
  "global_suppression",
  "admin",
] as const;

const KLAVIYO_CONSENT_OPT_OUT_TOKENS = [
  "suppress",
  "opted_out",
  "opted out",
  "opt_out",
  "block",
  "blacklist",
] as const;

const KLAVIYO_CONSENT_UNSUB_EXACT = new Set([
  "cancelled",
  "canceled",
  "inactive",
]);

const classifyGlobalSuppressionCell = (normalized: string) => {
  if (isBlankSuppressionCell(normalized)) {
    return null;
  }

  if (includesAny(normalized, COMPLAINT_REASON_TOKENS)) {
    return "complaint" as const;
  }

  if (includesAny(normalized, BOUNCE_REASON_TOKENS)) {
    return "hard_bounce" as const;
  }

  return "opted_out" as const;
};

const classifyListSuppressionCell = (normalized: string) => {
  if (isBlankSuppressionCell(normalized)) {
    return null;
  }

  if (includesAny(normalized, COMPLAINT_REASON_TOKENS)) {
    return "complaint" as const;
  }

  if (includesAny(normalized, BOUNCE_REASON_TOKENS)) {
    return "hard_bounce" as const;
  }

  if (includesAny(normalized, OPT_OUT_REASON_TOKENS)) {
    return "opted_out" as const;
  }

  if (normalized.includes("unsub")) {
    return "unsubscribed" as const;
  }

  return "opted_out" as const;
};

const classifyUnsubscribeReasonCell = (normalized: string) => {
  if (isBlankSuppressionCell(normalized)) {
    return null;
  }

  if (includesAny(normalized, COMPLAINT_REASON_TOKENS)) {
    return "complaint" as const;
  }

  if (
    includesAny(normalized, BOUNCE_REASON_TOKENS) ||
    normalized.includes("invalid")
  ) {
    return "hard_bounce" as const;
  }

  return "unsubscribed" as const;
};

const classifySuppressionFileName = (fileName: string | null) => {
  if (fileName === null) {
    return "subscribed" as const;
  }

  const lower = fileName.toLowerCase();

  if (includesAny(lower, ["complain", "spam"])) {
    return "complaint" as const;
  }

  if (includesAny(lower, ["bounce", "invalid"])) {
    return "hard_bounce" as const;
  }

  if (includesAny(lower, ["suppress", "blacklist", "blocklist"])) {
    return "opted_out" as const;
  }

  if (includesAny(lower, ["unsub", "inactive"])) {
    return "unsubscribed" as const;
  }

  return "subscribed" as const;
};

const stripEdgeQuotes = (value: string) => {
  let start = 0;
  let end = value.length;

  while (start < end && (value[start] === '"' || value[start] === "'")) {
    start += 1;
  }

  while (end > start && (value[end - 1] === '"' || value[end - 1] === "'")) {
    end -= 1;
  }

  return value.slice(start, end).trim();
};

const extractLegacyConsentTokens = (bracketed: string) => {
  const inner = bracketed.slice(1, -1).trim();

  if (inner === "") {
    return [];
  }

  const tokens: string[] = [];

  for (const part of inner.split(",")) {
    const cleaned = stripEdgeQuotes(part.trim());

    if (cleaned !== "") {
      tokens.push(cleaned);
    }
  }

  return tokens;
};

const resolveKlaviyoConsentToken = (value: string, allowActive: boolean) => {
  if (
    value === "subscribed" ||
    value === "email" ||
    (allowActive && value === "active")
  ) {
    return "subscribed" as const;
  }

  if (includesAny(value, ["spam", "complain", "abuse"])) {
    return "complaint" as const;
  }

  if (value.includes("bounce") || value === "invalid") {
    return "hard_bounce" as const;
  }

  if (includesAny(value, KLAVIYO_CONSENT_OPT_OUT_TOKENS)) {
    return "opted_out" as const;
  }

  if (value.includes("unsub") || KLAVIYO_CONSENT_UNSUB_EXACT.has(value)) {
    return "unsubscribed" as const;
  }

  return "non_subscribed" as const;
};

const resolveLegacyKlaviyoConsentArray = (
  bracketed: string,
  allowActive: boolean
) => {
  const tokens = extractLegacyConsentTokens(bracketed);
  let hasPositive = false;
  let restrictive: ContactImportRowDisposition | null = null;

  for (const token of tokens) {
    if (token === "email" || token === "subscribed") {
      hasPositive = true;
      continue;
    }

    const tokenDisposition = resolveKlaviyoConsentToken(token, allowActive);

    if (tokenDisposition !== "non_subscribed") {
      restrictive =
        restrictive === null
          ? tokenDisposition
          : mergeRowDisposition(restrictive, tokenDisposition);
    }
  }

  if (restrictive !== null) {
    return hasPositive
      ? mergeRowDisposition("subscribed", restrictive)
      : restrictive;
  }

  return hasPositive ? ("subscribed" as const) : ("non_subscribed" as const);
};

const resolveKlaviyoConsentValue = (value: string, allowActive: boolean) => {
  if (value === "") {
    return "non_subscribed" as const;
  }

  if (value.startsWith("[") && value.endsWith("]")) {
    return resolveLegacyKlaviyoConsentArray(value, allowActive);
  }

  return resolveKlaviyoConsentToken(value, allowActive);
};

const mergeClassifiedCols = (
  base: ContactImportRowDisposition,
  cells: readonly string[],
  cols: readonly number[],
  classify: (normalized: string) => ContactImportRowDisposition | null
) => {
  let disposition = base;

  for (const col of cols) {
    const classified = classify(readNormalizedCell(cells, col));

    if (classified !== null) {
      disposition = mergeRowDisposition(disposition, classified);
    }
  }

  return disposition;
};

const mergeFlagSignals = (
  base: ContactImportRowDisposition,
  cells: readonly string[],
  index: PlatformDispositionIndex
) => {
  let disposition = base;

  if (
    index.complainedCols.some((col) =>
      isActiveFlagCell(readNormalizedCell(cells, col))
    )
  ) {
    disposition = mergeRowDisposition(disposition, "complaint");
  }

  if (
    index.bouncedCols.some((col) =>
      isActiveFlagCell(readNormalizedCell(cells, col))
    )
  ) {
    disposition = mergeRowDisposition(disposition, "hard_bounce");
  }

  if (
    index.unsubscribedCols.some((col) =>
      isActiveFlagCell(readNormalizedCell(cells, col))
    )
  ) {
    disposition = mergeRowDisposition(disposition, "unsubscribed");
  }

  return disposition;
};

const hasExplicitKlaviyoCols = (index: PlatformDispositionIndex) =>
  index.consentCols.length > 0 ||
  index.statusCols.length > 0 ||
  index.suppressionsCols.length > 0 ||
  index.listSuppressionsCols.length > 0 ||
  index.neverSubscribedCols.length > 0 ||
  index.complainedCols.length > 0 ||
  index.bouncedCols.length > 0 ||
  index.unsubscribedCols.length > 0;

const resolveKlaviyoBaseDisposition = (
  cells: readonly string[],
  index: PlatformDispositionIndex,
  filename: string | null,
  hasExplicitCols: boolean
) => {
  if (index.consentCols.length > 0 || index.statusCols.length > 0) {
    let disposition: ContactImportRowDisposition = "subscribed";

    for (const col of index.consentCols) {
      disposition = mergeRowDisposition(
        disposition,
        resolveKlaviyoConsentValue(readNormalizedCell(cells, col), false)
      );
    }

    for (const col of index.statusCols) {
      disposition = mergeRowDisposition(
        disposition,
        resolveKlaviyoConsentValue(readNormalizedCell(cells, col), true)
      );
    }

    return disposition;
  }

  if (hasExplicitCols) {
    return "subscribed" as const;
  }

  if (
    index.suppressionReasonCols.length > 0 ||
    index.genericReasonCols.length > 0
  ) {
    return mergeClassifiedCols(
      "opted_out",
      cells,
      [...index.suppressionReasonCols, ...index.genericReasonCols],
      classifyGlobalSuppressionCell
    );
  }

  return classifySuppressionFileName(filename);
};

const resolveKlaviyoRowDisposition = (
  cells: readonly string[],
  index: PlatformDispositionIndex,
  filename: string | null
) => {
  const hasExplicitCols = hasExplicitKlaviyoCols(index);

  let disposition: ContactImportRowDisposition = resolveKlaviyoBaseDisposition(
    cells,
    index,
    filename,
    hasExplicitCols
  );

  if (
    index.neverSubscribedCols.some((col) =>
      isActiveFlagCell(readNormalizedCell(cells, col))
    )
  ) {
    disposition = mergeRowDisposition(disposition, "non_subscribed");
  }

  disposition = mergeClassifiedCols(
    disposition,
    cells,
    index.suppressionsCols,
    classifyGlobalSuppressionCell
  );

  disposition = mergeClassifiedCols(
    disposition,
    cells,
    index.listSuppressionsCols,
    classifyListSuppressionCell
  );

  if (hasExplicitCols) {
    disposition = mergeClassifiedCols(
      disposition,
      cells,
      index.suppressionReasonCols,
      classifyGlobalSuppressionCell
    );
  }

  disposition = mergeClassifiedCols(
    disposition,
    cells,
    index.unsubscribeReasonCols,
    classifyUnsubscribeReasonCell
  );

  return mergeFlagSignals(disposition, cells, index);
};

const BEEHIIV_STATUS_MAP = new Map<string, ContactImportRowDisposition>([
  ["active", "subscribed"],
  ["blacklisted", "opted_out"],
  ["blocked", "opted_out"],
  ["bounced", "hard_bounce"],
  ["canceled", "unsubscribed"],
  ["cancelled", "unsubscribed"],
  ["complained", "complaint"],
  ["complaint", "complaint"],
  ["hard bounce", "hard_bounce"],
  ["hard-bounce", "hard_bounce"],
  ["hard_bounce", "hard_bounce"],
  ["hard_bounced", "hard_bounce"],
  ["inactive", "unsubscribed"],
  ["invalid", "hard_bounce"],
  ["marked as spam", "complaint"],
  ["marked_as_spam", "complaint"],
  ["opted out", "opted_out"],
  ["opted_out", "opted_out"],
  ["rejected", "hard_bounce"],
  ["spam", "complaint"],
  ["spam_complaint", "complaint"],
  ["suppressed", "opted_out"],
  ["undeliverable", "hard_bounce"],
  ["unsubscribe", "unsubscribed"],
  ["unsubscribed", "unsubscribed"],
]);

const resolveBeehiivStatusCell = (status: string) =>
  BEEHIIV_STATUS_MAP.get(status) ?? ("non_subscribed" as const);

const resolveBeehiivRowDisposition = (
  cells: readonly string[],
  index: PlatformDispositionIndex,
  filename: string | null
) => {
  let disposition: ContactImportRowDisposition;

  if (index.statusCols.length > 0) {
    disposition = "subscribed";

    for (const col of index.statusCols) {
      disposition = mergeRowDisposition(
        disposition,
        resolveBeehiivStatusCell(readNormalizedCell(cells, col))
      );
    }
  } else if (
    index.unsubscribeReasonCols.length === 0 &&
    index.suppressionsCols.length === 0 &&
    index.listSuppressionsCols.length === 0 &&
    index.complainedCols.length === 0 &&
    index.bouncedCols.length === 0 &&
    index.unsubscribedCols.length === 0
  ) {
    disposition =
      index.suppressionReasonCols.length > 0 ||
      index.genericReasonCols.length > 0
        ? mergeClassifiedCols(
            "opted_out",
            cells,
            [...index.suppressionReasonCols, ...index.genericReasonCols],
            classifyGlobalSuppressionCell
          )
        : classifySuppressionFileName(filename);
  } else {
    disposition = "subscribed";
  }

  disposition = mergeClassifiedCols(
    disposition,
    cells,
    index.suppressionsCols,
    classifyGlobalSuppressionCell
  );

  disposition = mergeClassifiedCols(
    disposition,
    cells,
    index.listSuppressionsCols,
    classifyListSuppressionCell
  );

  disposition = mergeClassifiedCols(
    disposition,
    cells,
    index.suppressionReasonCols,
    classifyGlobalSuppressionCell
  );

  disposition = mergeClassifiedCols(
    disposition,
    cells,
    index.unsubscribeReasonCols,
    classifyUnsubscribeReasonCell
  );

  return mergeFlagSignals(disposition, cells, index);
};

const BREVO_STATUS_MAP = new Map<string, ContactImportRowDisposition>([
  ["active", "subscribed"],
  ["admin", "opted_out"],
  ["blacklisted", "opted_out"],
  ["blocked", "opted_out"],
  ["blocklisted", "opted_out"],
  ["bounced", "hard_bounce"],
  ["complained", "complaint"],
  ["complaint", "complaint"],
  ["enabled", "subscribed"],
  ["hard bounce", "hard_bounce"],
  ["hard-bounce", "hard_bounce"],
  ["hard_bounce", "hard_bounce"],
  ["hardbounce", "hard_bounce"],
  ["inactive", "unsubscribed"],
  ["invalid", "hard_bounce"],
  ["marked as spam", "complaint"],
  ["marked_as_spam", "complaint"],
  ["opt_out", "opted_out"],
  ["opted out", "opted_out"],
  ["opted_out", "opted_out"],
  ["spam", "complaint"],
  ["spam_complaint", "complaint"],
  ["subscribed", "subscribed"],
  ["suppressed", "opted_out"],
  ["unsubscribe", "unsubscribed"],
  ["unsubscribed", "unsubscribed"],
]);

const resolveBrevoStatusCell = (status: string) =>
  BREVO_STATUS_MAP.get(status) ?? ("non_subscribed" as const);

const classifyBrevoBlacklistCell = (normalized: string) => {
  if (isBlankSuppressionCell(normalized) || FALSY_CELL_VALUES.has(normalized)) {
    return null;
  }

  if (includesAny(normalized, COMPLAINT_REASON_TOKENS)) {
    return "complaint" as const;
  }

  if (
    includesAny(normalized, BOUNCE_REASON_TOKENS) ||
    normalized.includes("invalid")
  ) {
    return "hard_bounce" as const;
  }

  return "opted_out" as const;
};

const hasExplicitBrevoContactCols = (index: PlatformDispositionIndex) =>
  index.statusCols.length > 0 ||
  index.blacklistedCols.length > 0 ||
  index.optInCols.length > 0 ||
  index.doubleOptInCols.length > 0 ||
  index.suppressionsCols.length > 0 ||
  index.listSuppressionsCols.length > 0 ||
  index.unsubscribeReasonCols.length > 0 ||
  index.complainedCols.length > 0 ||
  index.bouncedCols.length > 0 ||
  index.unsubscribedCols.length > 0;

const resolveBrevoBaseDisposition = (
  cells: readonly string[],
  index: PlatformDispositionIndex,
  filename: string | null,
  hasExplicitContactCols: boolean
) => {
  if (index.statusCols.length > 0) {
    let disposition: ContactImportRowDisposition = "subscribed";

    for (const col of index.statusCols) {
      disposition = mergeRowDisposition(
        disposition,
        resolveBrevoStatusCell(readNormalizedCell(cells, col))
      );
    }

    return disposition;
  }

  if (hasExplicitContactCols) {
    return "subscribed" as const;
  }

  if (
    index.suppressionReasonCols.length > 0 ||
    index.genericReasonCols.length > 0
  ) {
    return mergeClassifiedCols(
      "opted_out",
      cells,
      [...index.suppressionReasonCols, ...index.genericReasonCols],
      classifyGlobalSuppressionCell
    );
  }

  return classifySuppressionFileName(filename);
};

const resolveBrevoRowDisposition = (
  cells: readonly string[],
  index: PlatformDispositionIndex,
  filename: string | null
) => {
  const hasExplicitContactCols = hasExplicitBrevoContactCols(index);

  let disposition: ContactImportRowDisposition = resolveBrevoBaseDisposition(
    cells,
    index,
    filename,
    hasExplicitContactCols
  );

  disposition = mergeClassifiedCols(
    disposition,
    cells,
    index.blacklistedCols,
    classifyBrevoBlacklistCell
  );

  disposition = mergeClassifiedCols(
    disposition,
    cells,
    index.suppressionsCols,
    classifyGlobalSuppressionCell
  );

  disposition = mergeClassifiedCols(
    disposition,
    cells,
    index.listSuppressionsCols,
    classifyListSuppressionCell
  );

  if (hasExplicitContactCols) {
    disposition = mergeClassifiedCols(
      disposition,
      cells,
      index.suppressionReasonCols,
      classifyGlobalSuppressionCell
    );
  }

  disposition = mergeClassifiedCols(
    disposition,
    cells,
    index.unsubscribeReasonCols,
    classifyUnsubscribeReasonCell
  );

  for (const col of index.optInCols) {
    const optIn = readNormalizedCell(cells, col);

    if (optIn !== "" && !TRUTHY_CELL_VALUES.has(optIn)) {
      disposition = mergeRowDisposition(
        disposition,
        optIn.includes("unsub") ? "unsubscribed" : "non_subscribed"
      );
    }
  }

  for (const col of index.doubleOptInCols) {
    const doi = readNormalizedCell(cells, col);

    if (doi === "pending" || doi === "unconfirmed") {
      disposition = mergeRowDisposition(disposition, "non_subscribed");
    }
  }

  return mergeFlagSignals(disposition, cells, index);
};

const mergeStatusCols = (
  cells: readonly string[],
  cols: readonly number[],
  resolve: (status: string) => ContactImportRowDisposition,
  skipBlank: boolean
) => {
  let disposition: ContactImportRowDisposition = "subscribed";

  for (const col of cols) {
    const status = readNormalizedCell(cells, col);

    if (skipBlank && status === "") {
      continue;
    }

    disposition = mergeRowDisposition(disposition, resolve(status));
  }

  return disposition;
};

/**
 * Determines the consent or suppression disposition of a single CSV row for a
 * source platform export.
 */
export const resolvePlatformRowDisposition = (
  sourcePlatform: ContactImportSourcePlatform,
  index: PlatformDispositionIndex,
  cells: readonly string[],
  fileDisposition: ContactImportRowDisposition | null,
  filename: string | null
) => {
  if (sourcePlatform === "csv") {
    return "subscribed" satisfies ContactImportRowDisposition;
  }

  if (sourcePlatform === "mailchimp") {
    if (fileDisposition !== null) {
      return fileDisposition;
    }

    const fromName =
      filename === null ? null : classifyMailchimpFileName(filename);

    if (fromName !== null) {
      return fromName;
    }

    return mergeStatusCols(
      cells,
      index.statusCols,
      resolveMailchimpStatusCell,
      false
    );
  }

  if (sourcePlatform === "klaviyo") {
    return resolveKlaviyoRowDisposition(cells, index, filename);
  }

  if (sourcePlatform === "beehiiv") {
    return resolveBeehiivRowDisposition(cells, index, filename);
  }

  if (sourcePlatform === "brevo") {
    return resolveBrevoRowDisposition(cells, index, filename);
  }

  if (sourcePlatform === "kit") {
    return mergeStatusCols(
      cells,
      index.statusCols,
      resolveKitStatusCell,
      false
    );
  }

  if (sourcePlatform === "substack") {
    if (index.emailDisabledCols.length > 0) {
      return hasTruthyCell(cells, index.emailDisabledCols)
        ? "unsubscribed"
        : "subscribed";
    }

    if (index.activeSubscriptionCols.length > 0) {
      const hasFalsy = index.activeSubscriptionCols.some((col) =>
        FALSY_CELL_VALUES.has(readNormalizedCell(cells, col))
      );

      return hasFalsy ? "unsubscribed" : "subscribed";
    }

    return "subscribed" satisfies ContactImportRowDisposition;
  }

  if (sourcePlatform === "sendy") {
    return resolveSendyRowDisposition(cells, index, filename);
  }

  return mergeStatusCols(
    cells,
    index.statusCols,
    resolveListmonkStatusCell,
    false
  );
};

const skipWhitespace = (value: string, start: number) => {
  let cursor = start;

  while (
    cursor < value.length &&
    (value[cursor] === " " ||
      value[cursor] === "\t" ||
      value[cursor] === "\n" ||
      value[cursor] === "\r")
  ) {
    cursor += 1;
  }

  return cursor;
};

const readQuotedArrayToken = (inner: string, start: number) => {
  const quote = inner[start];

  if (quote !== "'" && quote !== '"') {
    return null;
  }

  let cursor = start + 1;
  let value = "";

  while (cursor < inner.length) {
    const char = inner[cursor];

    if (char === "\\" && cursor + 1 < inner.length) {
      value += inner[cursor + 1] ?? "";
      cursor += 2;
      continue;
    }

    if (char === quote) {
      return { nextIndex: cursor + 1, value };
    }

    value += char ?? "";
    cursor += 1;
  }

  return null;
};

const tryParseQuotedArrayTags = (trimmed: string) => {
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) {
    return null;
  }

  const inner = trimmed.slice(1, -1).trim();

  if (inner === "") {
    return [];
  }

  const tokens: string[] = [];
  let cursor = 0;

  while (cursor < inner.length) {
    cursor = skipWhitespace(inner, cursor);
    const parsedToken = readQuotedArrayToken(inner, cursor);

    if (parsedToken === null) {
      return null;
    }

    tokens.push(parsedToken.value);
    cursor = skipWhitespace(inner, parsedToken.nextIndex);

    if (cursor < inner.length) {
      if (inner[cursor] !== ",") {
        return null;
      }

      cursor = skipWhitespace(inner, cursor + 1);

      if (cursor === inner.length) {
        return null;
      }
    }
  }

  return tokens;
};

const tryParseJsonArrayTags = (trimmed: string) => {
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) {
    return null;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return tryParseQuotedArrayTags(trimmed);
  }

  if (!Array.isArray(parsed)) {
    return null;
  }

  const tokens: string[] = [];

  for (const item of parsed) {
    if (Predicate.isString(item) || Predicate.isNumber(item)) {
      tokens.push(String(item));
    }
  }

  return tokens;
};

/**
 * Parses a platform tag or list cell — Mailchimp quoted tag lists
 * (`"VIP","Press"`), Kit/Beehiiv/Brevo comma-separated lists (`vip, press`), or
 * JSON string arrays (`["VIP","Press"]`) — into normalized, case-insensitively
 * deduplicated Tag names that fit within `MAX_TAG_NAME_LENGTH` and contain no
 * NUL characters.
 */
export const parsePlatformTagsCell = (rawCell: string) => {
  const trimmed = rawCell.trim();

  if (trimmed === "") {
    return [];
  }

  const jsonArrayTokens = tryParseJsonArrayTags(trimmed);
  const tokens: string[] = [];

  if (jsonArrayTokens === null) {
    let current = "";
    let inQuotes = false;

    for (let index = 0; index < trimmed.length; index += 1) {
      const char = trimmed[index];

      if (inQuotes) {
        if (char === '"') {
          if (trimmed[index + 1] === '"') {
            current += '"';
            index += 1;
          } else {
            inQuotes = false;
          }
        } else if (char !== undefined) {
          current += char;
        }

        continue;
      }

      if (char === '"' && current.trim() === "") {
        current = "";
        inQuotes = true;
        continue;
      }

      if (char === ",") {
        tokens.push(current);
        current = "";
        continue;
      }

      if (char !== undefined) {
        current += char;
      }
    }

    tokens.push(current);
  } else {
    tokens.push(...jsonArrayTokens);
  }

  const seenLower = new Set<string>();
  const result: string[] = [];

  for (const token of tokens) {
    const name = token.trim();

    if (
      name.length === 0 ||
      name.length > MAX_TAG_NAME_LENGTH ||
      !hasNoNulCharacters(name)
    ) {
      continue;
    }

    const lower = name.toLowerCase();

    if (!seenLower.has(lower)) {
      seenLower.add(lower);
      result.push(name);
    }
  }

  return result satisfies readonly string[];
};

/**
 * Parses and validates a non-empty CSV cell string for a platform import,
 * additionally accepting ISO-8601 timestamps (`YYYY-MM-DDTHH:MM...`) for `date`
 * custom fields on platform exports (such as Substack's `created_at`).
 */
export const parsePlatformFieldValue = (
  type: ContactFieldType,
  rawValue: string,
  sourcePlatform: ContactImportSourcePlatform
) => {
  if (sourcePlatform !== "csv" && type === "date") {
    const trimmed = rawValue.trim();
    const match = ISO_TIMESTAMP_PREFIX_PATTERN.exec(trimmed);
    const extractedDate = match?.groups?.date;

    if (extractedDate !== undefined && isValidIsoDate(extractedDate)) {
      return {
        ok: true,
        value: { type: "date", value: extractedDate },
      } satisfies FieldValidationResult<TypedContactFieldValue>;
    }
  }

  return parseCsvFieldValue(type, rawValue);
};

type JsonScalar = boolean | number | string;

const JsonScalarSchema = Schema.Union([
  Schema.String,
  Schema.Number,
  Schema.Boolean,
]);

const decodeJsonScalar = Schema.decodeUnknownResult(JsonScalarSchema);

const parseJsonScalarAttribute = (
  type: ContactFieldType,
  scalar: JsonScalar
) => {
  if (type === "text") {
    const asText = String(scalar).trim();

    if (!hasNoNulCharacters(asText)) {
      return {
        detail: NO_NUL_CHARACTERS_MESSAGE,
        ok: false,
      } satisfies FieldValidationResult<never>;
    }

    if (asText.length > MAX_CONTACT_FIELD_TEXT_LENGTH) {
      return {
        detail: `Text value must be at most ${MAX_CONTACT_FIELD_TEXT_LENGTH} characters.`,
        ok: false,
      } satisfies FieldValidationResult<never>;
    }

    return {
      ok: true,
      value: { type: "text", value: asText },
    } satisfies FieldValidationResult<TypedContactFieldValue>;
  }

  if (type === "number") {
    if (Predicate.isNumber(scalar)) {
      if (!Number.isFinite(scalar)) {
        return {
          detail: "Expected a finite number.",
          ok: false,
        } satisfies FieldValidationResult<never>;
      }

      return {
        ok: true,
        value: { type: "number", value: scalar },
      } satisfies FieldValidationResult<TypedContactFieldValue>;
    }

    if (Predicate.isString(scalar)) {
      return parseCsvFieldValue("number", scalar);
    }

    return {
      detail: "Expected a finite number.",
      ok: false,
    } satisfies FieldValidationResult<never>;
  }

  if (type === "boolean") {
    if (Predicate.isBoolean(scalar)) {
      return {
        ok: true,
        value: { type: "boolean", value: scalar },
      } satisfies FieldValidationResult<TypedContactFieldValue>;
    }

    return parseCsvFieldValue("boolean", String(scalar));
  }

  if (Predicate.isString(scalar)) {
    return parsePlatformFieldValue("date", scalar, "listmonk");
  }

  return {
    detail: "Expected a valid date in YYYY-MM-DD format.",
    ok: false,
  } satisfies FieldValidationResult<never>;
};

type ListmonkAttributesResult =
  | {
      readonly fields: ReadonlyMap<string, TypedContactFieldValue>;
      readonly ok: true;
    }
  | {
      readonly detail: string;
      readonly ok: false;
    };

/**
 * Parses a listmonk JSON `attributes` cell into typed Contact custom field
 * values matching the Organization's defined fields. Unknown keys are ignored;
 * malformed JSON or non-object values fail with a row-level skip reason.
 */
export const parseListmonkAttributesCell = (
  rawCell: string,
  fieldTypesByKey: ReadonlyMap<string, ContactFieldType>
) => {
  const trimmed = rawCell.trim();

  if (trimmed === "" || trimmed === "{}" || trimmed === "null") {
    return { fields: new Map(), ok: true } satisfies ListmonkAttributesResult;
  }

  let parsedRaw: unknown;

  try {
    parsedRaw = JSON.parse(trimmed);
  } catch {
    return {
      detail: 'Invalid JSON in listmonk "attributes" column.',
      ok: false,
    } satisfies ListmonkAttributesResult;
  }

  const recordResult = decodeJsonRecord(parsedRaw);

  if (Result.isFailure(recordResult)) {
    return {
      detail: 'Expected a JSON object in listmonk "attributes" column.',
      ok: false,
    } satisfies ListmonkAttributesResult;
  }

  const lowerKeyMap = new Map<string, string>();

  for (const key of fieldTypesByKey.keys()) {
    lowerKeyMap.set(key.toLowerCase(), key);
  }

  const fields = new Map<string, TypedContactFieldValue>();

  for (const [rawKey, rawValue] of Object.entries(recordResult.success)) {
    if (
      FORBIDDEN_JSON_KEYS.has(rawKey) ||
      rawValue === null ||
      rawValue === undefined
    ) {
      continue;
    }

    if (Predicate.isString(rawValue) && rawValue.trim() === "") {
      continue;
    }

    const matchedKey = fieldTypesByKey.has(rawKey)
      ? rawKey
      : lowerKeyMap.get(normalizeImportHeader(rawKey));

    if (matchedKey === undefined) {
      continue;
    }

    const fieldType = fieldTypesByKey.get(matchedKey);

    if (fieldType === undefined) {
      continue;
    }

    const scalarResult = decodeJsonScalar(rawValue);

    if (Result.isFailure(scalarResult)) {
      return {
        detail: `Invalid value for attribute "${matchedKey}": Expected a scalar value.`,
        ok: false,
      } satisfies ListmonkAttributesResult;
    }

    const validated = parseJsonScalarAttribute(fieldType, scalarResult.success);

    if (!validated.ok) {
      return {
        detail: `Invalid value for attribute "${matchedKey}": ${validated.detail}`,
        ok: false,
      } satisfies ListmonkAttributesResult;
    }

    fields.set(matchedKey, validated.value);
  }

  return { fields, ok: true } satisfies ListmonkAttributesResult;
};
