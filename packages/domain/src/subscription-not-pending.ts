import { Schema } from "effect";

/** The Contact does not have a pending double opt-in Subscription to this List. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class SubscriptionNotPending extends Schema.TaggedError<SubscriptionNotPending>()(
  "SubscriptionNotPending",
  {}
) {}
