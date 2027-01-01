import { Effect, Schema } from "effect";

import { ContactEmail } from "../contacts/contact.ts";
import { SuppressionIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import { SuppressionReasonSchema } from "./suppression-reason.ts";

const KEYED_HASH_PREFIX_PATTERN = /^hmac:[0-9a-f]{6}…[0-9a-f]{4}$/u;

/**
 * Truncated, non-reversible display label for an erased keyed-hash
 * Suppression (`hmac:<first 6 hex>…<last 4 hex>`). The full 64-character
 * HMAC-SHA256 digest and the Organization's signing key are never returned.
 */
export const SuppressionKeyedHashPrefix = Schema.String.check(
  Schema.isMinLength(16),
  Schema.isMaxLength(16),
  Schema.makeFilter((value) => KEYED_HASH_PREFIX_PATTERN.test(value), {
    expected: "hmac:<6 hex>…<4 hex>",
  })
);

/** Formats a 64-character hex HMAC-SHA256 digest as a safe display prefix. */
export const formatKeyedHashDisplayPrefix = (emailHash: string) =>
  `hmac:${emailHash.slice(0, 6)}…${emailHash.slice(-4)}`;

/**
 * An Organization-wide block on one email address, compared without regard
 * to case. No Campaign is sent to it, whatever its Subscriptions say.
 *
 * When a Contact is deleted under GDPR, plaintext `email` is cleared to `null`
 * (`erased: true`) and future sends, imports, and signups match the
 * Organization's keyed HMAC-SHA256 hash instead (ADR 0049).
 */
export class Suppression extends Schema.Class<Suppression>("Suppression")({
  id: SuppressionIdSchema,
  email: Schema.NullOr(ContactEmail),
  reason: SuppressionReasonSchema,
  createdAt: Schema.DateTimeUtc,
  erased: Schema.Boolean.pipe(
    Schema.withConstructorDefault(Effect.succeed(false))
  ),
  keyedHashPrefix: Schema.NullOr(SuppressionKeyedHashPrefix).pipe(
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
}) {}

/**
 * One page of an Organization's Suppressions, newest first (ADR 0008).
 * `total` counts every one, and `start` is how many come before this page.
 * `previous` and `next` are the cursors for the pages either side, or null
 * at either end.
 */
export class SuppressionPage extends Schema.Class<SuppressionPage>(
  "SuppressionPage"
)({
  suppressions: Schema.Array(Suppression),
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
  start: Count,
  previous: Schema.NullOr(SuppressionIdSchema),
  next: Schema.NullOr(SuppressionIdSchema),
}) {}

/**
 * The most addresses one request can Suppress. 250 of the longest address
 * (254 characters) still fit in the API's 64 KiB request body as JSON.
 */
export const MAX_SUPPRESSIONS_ADDED_AT_ONCE = 250;

/**
 * What Suppressing a set of addresses did, counting each address once
 * whatever its case. An address already Suppressed keeps its Suppression,
 * and its reason, as it was.
 */
export class SuppressionsAdded extends Schema.Class<SuppressionsAdded>(
  "SuppressionsAdded"
)({
  added: Count,
  alreadySuppressed: Count,
}) {}
