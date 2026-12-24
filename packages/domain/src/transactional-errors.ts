import { Schema } from "effect";

/**
 * Suppression reasons that block Transactional Messages. Manual and
 * deleted-unsubscribed Suppressions do not block Transactional Messages
 * (ADR 0025).
 */
export const TransactionalSuppressionReasonSchema = Schema.Literals([
  "hard-bounce",
  "soft-bounce",
  "complaint",
]);

export type TransactionalSuppressionReason =
  typeof TransactionalSuppressionReasonSchema.Type;

/**
 * The recipient address is Suppressed because of a prior hard bounce,
 * repeated soft bounces, or spam complaint, so Mailquilt refuses to send
 * the Transactional Message (ADR 0025).
 */
export class RecipientSuppressed extends Schema.TaggedError<RecipientSuppressed>()(
  "RecipientSuppressed",
  {
    reason: TransactionalSuppressionReasonSchema,
  }
) {}

/** No Transactional Message with this ID exists in this Organization. */
export class TransactionalMessageNotFound extends Schema.TaggedError<TransactionalMessageNotFound>()(
  "TransactionalMessageNotFound",
  {}
) {}
