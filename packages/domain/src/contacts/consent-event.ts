import { Effect, Schema } from "effect";

import { ConsentArtifactIdSchema, ListIdSchema } from "../ids.ts";
import { ListName } from "../lists/list.ts";
import { TrackingConsentEventMetadataSchema } from "../organizations/tracking-privacy.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import { ConsentUtmSchema } from "./consent-artifact.ts";
import type { ConsentUtm } from "./consent-artifact.ts";
import { EmailFrequencySchema } from "./email-frequency.ts";

/** Maximum stored length for a recorded client IP address on a consent event. */
export const MAX_CONSENT_IP_LENGTH = 64;

/** Maximum stored length for a scrubbed User-Agent string on a consent event. */
export const MAX_CONSENT_USER_AGENT_LENGTH = 256;

const MAX_CONSENT_MANAGER_ID_LENGTH = 128;

const MAX_CONSENT_EXTERNAL_REF_LENGTH = 256;

/** Identifier for an external Consent Manager system (DPDPA Rule 4). */
export const ConsentManagerId = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a consent manager ID." }),
  Schema.isMaxLength(MAX_CONSENT_MANAGER_ID_LENGTH, {
    message: `Use at most ${MAX_CONSENT_MANAGER_ID_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Opaque reference linking a Mailquilt consent event to a Consent Manager record (DPDPA Rule 4). */
export const ConsentExternalRef = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter an external reference." }),
  Schema.isMaxLength(MAX_CONSENT_EXTERNAL_REF_LENGTH, {
    message: `Use at most ${MAX_CONSENT_EXTERNAL_REF_LENGTH} characters.`,
  }),
  noNulCharacters
);

const ASCII_CONTROL_MAX = 0x1f;
const ASCII_DELETE = 0x7f;
const WHITESPACE_PATTERN = /\s+/gu;

const URL_CREDENTIALS_PATTERN =
  /(?<![a-z0-9+.-])(?<scheme>[a-z][a-z0-9+.-]{0,31}:\/\/)[^/\s?#"<>\\[\]{}`]+@/giu;

const BEARER_TOKEN_PATTERN = /\bBearer\s+[^\s;)]+/giu;
const API_KEY_PATTERN = /\bmq_[A-Za-z0-9_-]+/gu;
const TOKEN_QUERY_PATTERN = /(?<param>[?&;]token=)[^&#;\s"')]+/giu;

const EMAIL_ADDRESS_PATTERN =
  /(?<![A-Z0-9._-])[A-Z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[A-Z0-9-]{1,63}\.)+[A-Z]{2,63}\b/giu;

const stripControlCharacters = (value: string) => {
  let result = "";

  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;

    result +=
      code <= ASCII_CONTROL_MAX || code === ASCII_DELETE ? " " : character;
  }

  return result;
};

const truncateCleanly = (value: string, maxLength: number) => {
  if (value.length <= maxLength) {
    return value;
  }

  let result = "";

  for (const character of value) {
    if (result.length + character.length > maxLength) {
      break;
    }

    result += character;
  }

  return result.trimEnd();
};

/**
 * Normalizes a trusted client IP address for storage on a recipient-initiated
 * consent event, stripping control characters and capping length. Returns
 * `null` when absent or blank.
 */
export const normalizeConsentIp = (raw: string | null | undefined) => {
  if (raw === undefined || raw === null) {
    return null;
  }

  const cleaned = stripControlCharacters(raw)
    .replaceAll(WHITESPACE_PATTERN, " ")
    .trim();

  if (cleaned === "") {
    return null;
  }

  const truncated = truncateCleanly(cleaned, MAX_CONSENT_IP_LENGTH);

  return truncated === "" ? null : truncated;
};

/**
 * Scrubs and truncates a recipient's HTTP `User-Agent` header for storage on a
 * public consent event: strips control characters, collapses whitespace,
 * redacts embedded credentials, tokens, API keys, and email addresses, and
 * truncates cleanly to `MAX_CONSENT_USER_AGENT_LENGTH`.
 */
export const scrubConsentUserAgent = (raw: string | null | undefined) => {
  if (raw === undefined || raw === null) {
    return null;
  }

  const cleaned = stripControlCharacters(raw)
    .replaceAll(WHITESPACE_PATTERN, " ")
    .trim();

  if (cleaned === "") {
    return null;
  }

  const redacted = cleaned
    .replaceAll(URL_CREDENTIALS_PATTERN, "$<scheme>[redacted]@")
    .replaceAll(BEARER_TOKEN_PATTERN, "Bearer [redacted]")
    .replaceAll(API_KEY_PATTERN, "[redacted]")
    .replaceAll(TOKEN_QUERY_PATTERN, "$<param>[redacted]")
    .replaceAll(EMAIL_ADDRESS_PATTERN, "[redacted-email]");

  const truncated = truncateCleanly(redacted, MAX_CONSENT_USER_AGENT_LENGTH);

  return truncated === "" ? null : truncated;
};

/**
 * Recorded recipient request metadata for a public consent action. Internal
 * actions (member, API key, CSV import) always record `null` for both fields.
 */
export interface ConsentProof {
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
  readonly utm?: ConsentUtm | null | undefined;
}

/** Empty proof used for internal member, API, and import consent writes. */
export const EMPTY_CONSENT_PROOF: ConsentProof = {
  ipAddress: null,
  userAgent: null,
};

/** Consent event action literal schema. */
export const ConsentEventActionSchema = Schema.Literals([
  "subscribed",
  "confirmed",
  "reconfirmed",
  "consent_expired",
  "unsubscribed",
  "opted_out",
  "opt_out_lifted",
  "tracking_consent_updated",
  "consent_manager_linked",
  "sunset_warned",
  "sunset_tagged",
  "snoozed",
  "snooze_resumed",
  "frequency_updated",
]);

export type ConsentEventAction = typeof ConsentEventActionSchema.Type;

/** Consent event origin literal schema. */
export const ConsentEventSourceSchema = Schema.Literals([
  "signup-form",
  "double-opt-in",
  "reconfirm-link",
  "import",
  "member",
  "preferences",
  "unsubscribe-link",
  "one-click",
  "api",
  "incoming-webhook",
  "automation",
  "consent-manager",
  "system",
  "sunset",
]);

export type ConsentEventSource = typeof ConsentEventSourceSchema.Type;

/** Positive integer sequence ID shared by append-only audit event tables. */
export const AuditEventId = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

const ConsentIpAddress = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(MAX_CONSENT_IP_LENGTH),
  noNulCharacters
);

const ConsentUserAgent = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(MAX_CONSENT_USER_AGENT_LENGTH),
  noNulCharacters
);

const ConsentWithdrawalEventMetadataSchema = Schema.Struct({
  reason: Schema.optionalKey(Schema.String),
  withdrawalId: Schema.optionalKey(Schema.String),
});

const SnoozeConsentEventMetadataSchema = Schema.Struct({
  days: Schema.optionalKey(Schema.Int),
  previousSnoozedUntil: Schema.optionalKey(Schema.NullOr(Schema.String)),
  snoozedUntil: Schema.NullOr(Schema.String),
});

const FrequencyConsentEventMetadataSchema = Schema.Struct({
  emailFrequency: EmailFrequencySchema,
  previousEmailFrequency: Schema.optionalKey(EmailFrequencySchema),
});

/** Union of structured metadata payloads stored in `contact_consent_events.metadata`. */
export const ConsentEventMetadataSchema = Schema.Union([
  TrackingConsentEventMetadataSchema,
  FrequencyConsentEventMetadataSchema,
  SnoozeConsentEventMetadataSchema,
  ConsentWithdrawalEventMetadataSchema,
]);

/**
 * One append-only consent audit entry recorded for a Contact. `listId` and
 * `listName` are `null` for Organization-wide Opt-out actions or when the
 * referenced List has since been deleted. `ipAddress` and `userAgent` are
 * captured only on recipient-initiated public actions.
 */
export class ConsentEvent extends Schema.Class<ConsentEvent>("ConsentEvent")({
  action: ConsentEventActionSchema,
  consentArtifactId: Schema.NullOr(ConsentArtifactIdSchema),
  consentManagerId: Schema.NullOr(ConsentManagerId).pipe(
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
  externalRef: Schema.NullOr(ConsentExternalRef).pipe(
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
  id: AuditEventId,
  ipAddress: Schema.NullOr(ConsentIpAddress),
  listId: Schema.NullOr(ListIdSchema),
  listName: Schema.NullOr(ListName),
  metadata: Schema.NullOr(ConsentEventMetadataSchema),
  occurredAt: Schema.DateTimeUtc,
  source: ConsentEventSourceSchema,
  userAgent: Schema.NullOr(ConsentUserAgent),
  utm: Schema.NullOr(ConsentUtmSchema),
}) {}
