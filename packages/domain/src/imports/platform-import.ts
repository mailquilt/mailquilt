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
      (sourcePlatform === "mailchimp" || sourcePlatform === "kit") &&
      (normalized === "tags" || normalized === "tag")
    ) {
      tagsColumn = index;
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
    tagsColumn,
  } satisfies PlatformColumnRoles;
};

const PLATFORM_FIELD_ALIASES: Record<
  ContactImportSourcePlatform,
  Readonly<Record<string, readonly string[]>>
> = {
  csv: {},
  kit: {
    first_name: ["first_name", "name"],
    last_name: ["last_name"],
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
  readonly activeSubscriptionCol: number;
  readonly bouncedCol: number;
  readonly complainedCol: number;
  readonly emailDisabledCol: number;
  readonly statusCol: number;
  readonly unsubscribedCol: number;
}

/** Builds column indices needed to classify each row's consent/suppression status. */
export const buildPlatformDispositionIndex = (headers: readonly string[]) => {
  let activeSubscriptionCol = -1;
  let bouncedCol = -1;
  let complainedCol = -1;
  let emailDisabledCol = -1;
  let statusCol = -1;
  let unsubscribedCol = -1;

  for (const [index, header] of headers.entries()) {
    const normalized = normalizeImportHeader(header);

    if (
      statusCol === -1 &&
      (normalized === "status" ||
        normalized === "state" ||
        normalized === "member_status")
    ) {
      statusCol = index;
    } else if (
      emailDisabledCol === -1 &&
      (normalized === "email_disabled" || normalized === "emails_disabled")
    ) {
      emailDisabledCol = index;
    } else if (
      activeSubscriptionCol === -1 &&
      normalized === "active_subscription"
    ) {
      activeSubscriptionCol = index;
    } else if (
      complainedCol === -1 &&
      (normalized === "complained" ||
        normalized === "complaint" ||
        normalized === "marked_as_spam")
    ) {
      complainedCol = index;
    } else if (bouncedCol === -1 && normalized === "bounced") {
      bouncedCol = index;
    } else if (unsubscribedCol === -1 && normalized === "unsubscribed") {
      unsubscribedCol = index;
    }
  }

  return {
    activeSubscriptionCol,
    bouncedCol,
    complainedCol,
    emailDisabledCol,
    statusCol,
    unsubscribedCol,
  } satisfies PlatformDispositionIndex;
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

  if (
    status === "non-subscribed" ||
    status === "nonsubscribed" ||
    status === "transactional" ||
    status === "pending" ||
    status === "archived"
  ) {
    return "non_subscribed" as const;
  }

  return "subscribed" as const;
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

  if (
    status === "non-subscribed" ||
    status === "non_subscribed" ||
    status === "unconfirmed"
  ) {
    return "non_subscribed" as const;
  }

  return "subscribed" as const;
};

const resolveSendyRowDisposition = (
  cells: readonly string[],
  index: PlatformDispositionIndex,
  filename: string | null
) => {
  const status = readNormalizedCell(cells, index.statusCol);

  if (status !== "") {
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
  }

  if (TRUTHY_CELL_VALUES.has(readNormalizedCell(cells, index.complainedCol))) {
    return "complaint" as const;
  }

  if (TRUTHY_CELL_VALUES.has(readNormalizedCell(cells, index.bouncedCol))) {
    return "hard_bounce" as const;
  }

  if (
    TRUTHY_CELL_VALUES.has(readNormalizedCell(cells, index.unsubscribedCol))
  ) {
    return "unsubscribed" as const;
  }

  return classifySendyFileName(filename);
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

  if (
    status === "unconfirmed" ||
    status === "non-subscribed" ||
    status === "non_subscribed"
  ) {
    return "non_subscribed" as const;
  }

  return "subscribed" satisfies ContactImportRowDisposition;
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

    const status = readNormalizedCell(cells, index.statusCol);

    return status === "" ? "subscribed" : resolveMailchimpStatusCell(status);
  }

  if (sourcePlatform === "kit") {
    return resolveKitStatusCell(readNormalizedCell(cells, index.statusCol));
  }

  if (sourcePlatform === "substack") {
    if (index.emailDisabledCol >= 0) {
      const disabled = readNormalizedCell(cells, index.emailDisabledCol);

      return TRUTHY_CELL_VALUES.has(disabled) ? "unsubscribed" : "subscribed";
    }

    if (index.activeSubscriptionCol >= 0) {
      const active = readNormalizedCell(cells, index.activeSubscriptionCol);

      return FALSY_CELL_VALUES.has(active) ? "unsubscribed" : "subscribed";
    }

    return "subscribed" satisfies ContactImportRowDisposition;
  }

  if (sourcePlatform === "sendy") {
    return resolveSendyRowDisposition(cells, index, filename);
  }

  return resolveListmonkStatusCell(readNormalizedCell(cells, index.statusCol));
};

/**
 * Parses a Mailchimp quoted tag list (`"VIP","Press"`) or Kit comma-separated
 * tag cell (`vip, press`) into normalized, case-insensitively deduplicated Tag
 * names that fit within `MAX_TAG_NAME_LENGTH` and contain no NUL characters.
 */
export const parsePlatformTagsCell = (rawCell: string) => {
  const trimmed = rawCell.trim();

  if (trimmed === "") {
    return [];
  }

  const tokens: string[] = [];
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
