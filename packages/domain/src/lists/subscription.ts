import { Schema } from "effect";

import { ListIdSchema } from "../ids.ts";
import { ListName } from "./list.ts";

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

const ConsentSourceSchema = Schema.Literals([
  "api",
  "automation",
  "double-opt-in",
  "import",
  "incoming-webhook",
  "member",
  "preferences",
  "signup-form",
]);

/**
 * A Contact's Subscription to one List: the List's ID and name, its status,
 * how and when consent was recorded (`null` while pending or before consent
 * tracking), when it began, and when its status last changed.
 */
export class Subscription extends Schema.Class<Subscription>("Subscription")({
  listId: ListIdSchema,
  listName: ListName,
  status: SubscriptionStatusSchema,
  consentSource: Schema.NullOr(ConsentSourceSchema),
  consentedAt: Schema.NullOr(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}) {}
