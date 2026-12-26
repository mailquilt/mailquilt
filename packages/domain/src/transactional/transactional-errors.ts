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

/**
 * The Transactional Message is not currently in `scheduled` status, so its
 * schedule cannot be changed or cancelled.
 */
export class TransactionalMessageNotScheduled extends Schema.TaggedError<TransactionalMessageNotScheduled>()(
  "TransactionalMessageNotScheduled",
  {}
) {}

/**
 * Only a `failed` Transactional Message can be replayed.
 */
export class TransactionalMessageNotFailed extends Schema.TaggedError<TransactionalMessageNotFailed>()(
  "TransactionalMessageNotFailed",
  {}
) {}

/**
 * The failed Transactional Message's rendered body and attachments have already
 * been redacted (`0`-day redact-on-delivery or expired retention window), so
 * it cannot be replayed.
 */
export class TransactionalBodyRedacted extends Schema.TaggedError<TransactionalBodyRedacted>()(
  "TransactionalBodyRedacted",
  {}
) {}

/**
 * The requested `sendAt` timestamp exceeds the maximum allowed scheduling
 * horizon for Transactional Messages (30 days ahead).
 */
export class TransactionalScheduleTooFar extends Schema.TaggedError<TransactionalScheduleTooFar>()(
  "TransactionalScheduleTooFar",
  {
    maxDays: Schema.Number,
  }
) {}
