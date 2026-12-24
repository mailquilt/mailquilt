import { Schema } from "effect";

import { Contact } from "../contacts/contact.ts";
import { ContactIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";

/**
 * One page of Contacts matching a Segment, newest first (ADR 0008), alongside
 * both the total matched count and the subset who are currently emailable
 * (at least one subscribed Subscription, no Opt-out, and no Suppression). Both
 * `total` and `emailable` are bounded to `PAGE_TOTAL_CAP` (10,000) when
 * `totalCapped` is `true` so large segments evaluate in a single bounded pass.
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
  totalCapped: Schema.optionalKey(Schema.Boolean),
}) {}
