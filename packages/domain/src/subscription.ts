import { Schema } from "effect";

import { ListIdSchema } from "./ids.ts";

/**
 * Whether a Contact receives Campaigns sent to a List. Only `subscribed`
 * does; `pending` is waiting for double opt-in confirmation.
 */
export const SubscriptionStatusSchema = Schema.Literals([
  "subscribed",
  "pending",
  "unsubscribed",
]);

export type SubscriptionStatus = typeof SubscriptionStatusSchema.Type;

/** How a Contact's consent to a List was recorded. */
export const ConsentSourceSchema = Schema.Literals([
  "double-opt-in",
  "import",
  "member",
  "preferences",
  "signup-form",
]);

export type ConsentSource = typeof ConsentSourceSchema.Type;

/**
 * A Contact's Subscription to one List: its status, how and when consent was
 * recorded (`null` while pending or before consent tracking), and when it
 * began.
 */
export class Subscription extends Schema.Class<Subscription>("Subscription")({
  listId: ListIdSchema,
  status: SubscriptionStatusSchema,
  consentSource: Schema.NullOr(ConsentSourceSchema),
  consentedAt: Schema.NullOr(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
}) {}
