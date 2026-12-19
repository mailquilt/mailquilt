import { Schema } from "effect";

import { Contact } from "./contact.ts";
import { Count } from "./count.ts";
import { ContactIdSchema } from "./ids.ts";

/**
 * One page of Contacts matching a Segment, newest first (ADR 0008), alongside
 * both the total matched count and the subset who are currently emailable
 * (at least one subscribed Subscription, no Opt-out, and no Suppression).
 */
export class SegmentContactPage extends Schema.Class<SegmentContactPage>(
  "SegmentContactPage"
)({
  contacts: Schema.Array(Contact),
  emailable: Count,
  next: Schema.NullOr(ContactIdSchema),
  previous: Schema.NullOr(ContactIdSchema),
  start: Count,
  total: Count,
}) {}
