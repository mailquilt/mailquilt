import { Schema } from "effect";

import { ContactEmail } from "../contacts/contact.ts";
import { SuppressionIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import { SuppressionReasonSchema } from "./suppression-reason.ts";

/**
 * An Organization-wide block on one email address, compared without regard
 * to case. No Campaign is sent to it, whatever its Subscriptions say.
 */
export class Suppression extends Schema.Class<Suppression>("Suppression")({
  id: SuppressionIdSchema,
  email: ContactEmail,
  reason: SuppressionReasonSchema,
  createdAt: Schema.DateTimeUtc,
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
