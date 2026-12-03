import { Schema } from "effect";

import { Count } from "./count.ts";

/**
 * One Contact's lifetime engagement summary across Campaigns, stored
 * separately from raw delivery events so it survives event retention.
 * Open and click counts and timestamps arrive with tracking (#23).
 */
export class ContactEngagement extends Schema.Class<ContactEngagement>(
  "ContactEngagement"
)({
  sent: Count,
  bounced: Count,
  complained: Count,
  unsubscribed: Count,
  opened: Count,
  clicked: Count,
  lastSentAt: Schema.NullOr(Schema.DateTimeUtc),
  lastOpenedAt: Schema.NullOr(Schema.DateTimeUtc),
  lastClickedAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}
