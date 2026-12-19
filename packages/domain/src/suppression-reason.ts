import { Schema } from "effect";

/**
 * Why an email address is Suppressed in an Organization: a hard bounce,
 * three soft bounces within 7 days, a spam complaint, deleting an
 * unsubscribed or opted-out Contact (`unsubscribed`), or a manual action by
 * a member (`manual`). Only `manual` Suppressions can be removed.
 */
export const SuppressionReasonSchema = Schema.Literals([
  "hard-bounce",
  "soft-bounce",
  "complaint",
  "unsubscribed",
  "manual",
]);

export type SuppressionReason = typeof SuppressionReasonSchema.Type;
