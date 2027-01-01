import { Schema } from "effect";

import { Count } from "../shared/count.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import { ConsentExternalRef, ConsentManagerId } from "./consent-event.ts";
import { ContactEmail } from "./contact.ts";

/** Prefix used on Organization Consent Manager webhook signing secrets. */
export const CONSENT_MANAGER_SECRET_PREFIX = "cmsec_";

/** Replay window (seconds) for Consent Manager HMAC-SHA256 webhook timestamps. */
export const CONSENT_MANAGER_REPLAY_WINDOW_SECONDS = 300;

/** Maximum accepted request body size (bytes) for Consent Manager withdrawal webhooks. */
export const MAX_CONSENT_MANAGER_WITHDRAWAL_BODY_BYTES = 64 * 1024;

/** Request header carrying the HMAC-SHA256 signature (`v1=<hex>` or `<hex>`). */
export const CONSENT_MANAGER_SIGNATURE_HEADER = "x-mailquilt-signature";

/** Request header carrying the Unix timestamp (seconds) covered by the signature. */
export const CONSENT_MANAGER_TIMESTAMP_HEADER = "x-mailquilt-timestamp";

const MAX_WITHDRAWAL_ID_LENGTH = 128;
const MAX_WITHDRAWAL_REASON_LENGTH = 500;

/**
 * Validated request body for `POST /api/organizations/:organizationId/consent/withdrawals`.
 * Callers must identify the subject via `consentManagerId` + `externalRef`,
 * `email`, or both.
 */
export const ConsentManagerWithdrawalRequest = Schema.Struct({
  consentManagerId: Schema.optionalKey(ConsentManagerId),
  email: Schema.optionalKey(ContactEmail),
  externalRef: Schema.optionalKey(ConsentExternalRef),
  occurredAt: Schema.optionalKey(Schema.DateTimeUtc),
  reason: Schema.optionalKey(
    Schema.Trim.check(
      Schema.isNonEmpty({ message: "Reason cannot be empty." }),
      Schema.isMaxLength(MAX_WITHDRAWAL_REASON_LENGTH, {
        message: `Use at most ${MAX_WITHDRAWAL_REASON_LENGTH} characters.`,
      }),
      noNulCharacters
    )
  ),
  withdrawalId: Schema.optionalKey(
    Schema.Trim.check(
      Schema.isNonEmpty({ message: "Withdrawal ID cannot be empty." }),
      Schema.isMaxLength(MAX_WITHDRAWAL_ID_LENGTH, {
        message: `Use at most ${MAX_WITHDRAWAL_ID_LENGTH} characters.`,
      }),
      noNulCharacters
    )
  ),
}).check(
  Schema.makeFilter(
    (payload) =>
      (payload.consentManagerId === undefined) ===
      (payload.externalRef === undefined),
    {
      message: "Provide both consentManagerId and externalRef together.",
    }
  ),
  Schema.makeFilter(
    (payload) =>
      payload.email !== undefined ||
      (payload.consentManagerId !== undefined &&
        payload.externalRef !== undefined),
    {
      message: "Provide either consentManagerId with externalRef, or email.",
    }
  )
);

export type ConsentManagerWithdrawalRequestValue =
  typeof ConsentManagerWithdrawalRequest.Type;

/** Structured idempotent receipt returned from the Consent Manager withdrawal endpoint. */
export class ConsentManagerWithdrawalReceipt extends Schema.Class<ConsentManagerWithdrawalReceipt>(
  "ConsentManagerWithdrawalReceipt"
)({
  consentManagerId: Schema.NullOr(ConsentManagerId),
  externalRef: Schema.NullOr(ConsentExternalRef),
  matchedCount: Count,
  receiptId: Schema.String,
  status: Schema.Literals(["withdrawn", "already_withdrawn", "not_found"]),
  withdrawnAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}
