import { Schema } from "effect";

import { RecipientLocaleSchema } from "../i18n/recipient-locales.ts";
import { ConsentArtifactIdSchema, ListIdSchema } from "../ids.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import { ContactFieldTypeSchema } from "./contact-field.ts";

/** Maximum stored length for any single UTM or referrer attribution value. */
export const MAX_CONSENT_UTM_VALUE_LENGTH = 200;

const ASCII_CONTROL_MAX = 0x1f;
const ASCII_DELETE = 0x7f;
const WHITESPACE_PATTERN = /\s+/gu;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/u;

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

const normalizeUtmValue = (raw: string | null | undefined) => {
  if (raw === undefined || raw === null) {
    return;
  }

  const cleaned = stripControlCharacters(raw)
    .replaceAll(WHITESPACE_PATTERN, " ")
    .trim();

  if (cleaned === "") {
    return;
  }

  const truncated = truncateCleanly(cleaned, MAX_CONSENT_UTM_VALUE_LENGTH);

  return truncated === "" ? undefined : truncated;
};

const ConsentUtmValue = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(MAX_CONSENT_UTM_VALUE_LENGTH),
  noNulCharacters
);

/**
 * Bounded attribution metadata captured on a public signup submission when
 * `captureUtm` is enabled on the List's signup form.
 */
export const ConsentUtmSchema = Schema.Struct({
  campaign: Schema.optionalKey(ConsentUtmValue),
  content: Schema.optionalKey(ConsentUtmValue),
  medium: Schema.optionalKey(ConsentUtmValue),
  referrer: Schema.optionalKey(ConsentUtmValue),
  source: Schema.optionalKey(ConsentUtmValue),
  term: Schema.optionalKey(ConsentUtmValue),
});

export type ConsentUtm = typeof ConsentUtmSchema.Type;

interface MutableConsentUtm {
  campaign?: string;
  content?: string;
  medium?: string;
  referrer?: string;
  source?: string;
  term?: string;
}

/**
 * Normalizes raw UTM and referrer strings into a bounded `ConsentUtm` record,
 * returning `null` when no non-empty attribution value is present.
 */
export const normalizeConsentUtm = (raw: {
  readonly campaign?: string | null | undefined;
  readonly content?: string | null | undefined;
  readonly medium?: string | null | undefined;
  readonly referrer?: string | null | undefined;
  readonly source?: string | null | undefined;
  readonly term?: string | null | undefined;
}) => {
  const source = normalizeUtmValue(raw.source);
  const medium = normalizeUtmValue(raw.medium);
  const campaign = normalizeUtmValue(raw.campaign);
  const term = normalizeUtmValue(raw.term);
  const content = normalizeUtmValue(raw.content);
  const referrer = normalizeUtmValue(raw.referrer);

  const result: MutableConsentUtm = {};

  if (campaign !== undefined) {
    result.campaign = campaign;
  }

  if (content !== undefined) {
    result.content = content;
  }

  if (medium !== undefined) {
    result.medium = medium;
  }

  if (referrer !== undefined) {
    result.referrer = referrer;
  }

  if (source !== undefined) {
    result.source = source;
  }

  if (term !== undefined) {
    result.term = term;
  }

  return Object.keys(result).length === 0 ? null : result;
};

const ConsentArtifactKindSchema = Schema.Literals([
  "signup_form",
  "double_opt_in",
  "reconfirm",
]);

const ConsentArtifactSha256 = Schema.String.check(
  Schema.isPattern(SHA256_HEX_PATTERN, {
    message: "Expected a 64-character lowercase SHA-256 hex digest.",
  })
);

const ConsentArtifactCollectedFieldSchema = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  required: Schema.Boolean,
  type: Schema.Union([Schema.Literal("email"), ContactFieldTypeSchema]),
});

export type ConsentArtifactCollectedField =
  typeof ConsentArtifactCollectedFieldSchema.Type;

const ConsentArtifactAdditionalListSchema = Schema.Struct({
  id: ListIdSchema,
  name: Schema.String,
});

const ConsentArtifactConfirmationEmailSchema = Schema.Struct({
  body: Schema.String,
  buttonLabel: Schema.String,
  subject: Schema.String,
});

/** Versioned canonical snapshot frozen inside `consent_artifacts.payload` (ADR 0033). */
export const ConsentArtifactPayloadSchema = Schema.Struct({
  additionalLists: Schema.Array(ConsentArtifactAdditionalListSchema),
  collectedFields: Schema.Array(ConsentArtifactCollectedFieldSchema),
  confirmationEmail: Schema.NullOr(ConsentArtifactConfirmationEmailSchema),
  consentText: Schema.NullOr(Schema.String),
  grievanceOfficerContact: Schema.optionalKey(Schema.NullOr(Schema.String)),
  kind: ConsentArtifactKindSchema,
  legalFooter: Schema.NullOr(Schema.String),
  listId: ListIdSchema,
  listName: Schema.String,
  locale: RecipientLocaleSchema,
  privacyNoticeUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
  trackingOptIn: Schema.optionalKey(Schema.Boolean),
  version: Schema.Literal(1),
});

export type ConsentArtifactPayload = typeof ConsentArtifactPayloadSchema.Type;

/**
 * Immutable, content-addressed consent proof snapshot (`art_…`), deduplicated
 * per Organization by `(organization_id, sha256)` and included in per-Contact
 * GDPR data exports.
 */
export class ConsentArtifact extends Schema.Class<ConsentArtifact>(
  "ConsentArtifact"
)({
  createdAt: Schema.DateTimeUtc,
  id: ConsentArtifactIdSchema,
  kind: ConsentArtifactKindSchema,
  payload: ConsentArtifactPayloadSchema,
  sha256: ConsentArtifactSha256,
}) {}

/**
 * Serializes a `ConsentArtifactPayload` to deterministic canonical JSON with
 * alphabetically ordered keys at every nesting level so identical snapshots
 * produce an identical SHA-256 digest across runtimes.
 */
export const canonicalizeConsentArtifactPayload = (
  payload: ConsentArtifactPayload
) => {
  const confirmationEmail =
    payload.confirmationEmail === null
      ? null
      : {
          body: payload.confirmationEmail.body,
          buttonLabel: payload.confirmationEmail.buttonLabel,
          subject: payload.confirmationEmail.subject,
        };

  const additionalLists = payload.additionalLists.map((item) => ({
    id: item.id,
    name: item.name,
  }));

  const collectedFields = payload.collectedFields.map((field) => ({
    key: field.key,
    label: field.label,
    required: field.required,
    type: field.type,
  }));

  const hasGrievance =
    payload.grievanceOfficerContact !== undefined &&
    payload.grievanceOfficerContact !== null;

  const hasPrivacy =
    payload.privacyNoticeUrl !== undefined && payload.privacyNoticeUrl !== null;

  interface CanonicalArtifactPayload {
    readonly additionalLists: typeof additionalLists;
    readonly collectedFields: typeof collectedFields;
    readonly confirmationEmail: typeof confirmationEmail;
    readonly consentText: string | null;
    grievanceOfficerContact?: string;
    readonly kind: ConsentArtifactPayload["kind"];
    readonly legalFooter: string | null;
    readonly listId: ConsentArtifactPayload["listId"];
    readonly listName: string;
    readonly locale: ConsentArtifactPayload["locale"];
    privacyNoticeUrl?: string;
    trackingOptIn?: boolean;
    readonly version: 1;
  }

  const parts: CanonicalArtifactPayload = {
    additionalLists,
    collectedFields,
    confirmationEmail,
    consentText: payload.consentText,
    kind: payload.kind,
    legalFooter: payload.legalFooter,
    listId: payload.listId,
    listName: payload.listName,
    locale: payload.locale,
    version: payload.version,
  };

  if (hasGrievance && payload.grievanceOfficerContact !== null) {
    parts.grievanceOfficerContact = payload.grievanceOfficerContact;
  }

  if (hasPrivacy && payload.privacyNoticeUrl !== null) {
    parts.privacyNoticeUrl = payload.privacyNoticeUrl;
  }

  if (payload.trackingOptIn !== undefined) {
    parts.trackingOptIn = payload.trackingOptIn;
  }

  return JSON.stringify({
    additionalLists: parts.additionalLists,
    collectedFields: parts.collectedFields,
    confirmationEmail: parts.confirmationEmail,
    consentText: parts.consentText,
    grievanceOfficerContact: parts.grievanceOfficerContact,
    kind: parts.kind,
    legalFooter: parts.legalFooter,
    listId: parts.listId,
    listName: parts.listName,
    locale: parts.locale,
    privacyNoticeUrl: parts.privacyNoticeUrl,
    trackingOptIn: parts.trackingOptIn,
    version: parts.version,
  });
};
