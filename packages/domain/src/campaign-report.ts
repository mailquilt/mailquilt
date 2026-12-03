import { Schema } from "effect";

import { Count } from "./count.ts";

/**
 * Delivery counts for one Campaign, stored separately from raw delivery
 * events so they survive event retention. `bounced` counts distinct
 * recipients whose email bounced (hard or soft); `hardBounced` and
 * `softBounced` keep each kind separate. `delivered` is derived as
 * `sent - bounced`, clamped at 0. Opens and clicks arrive with tracking (#23).
 */
export class CampaignReport extends Schema.Class<CampaignReport>(
  "CampaignReport"
)({
  sent: Count,
  delivered: Count,
  bounced: Count,
  hardBounced: Count,
  softBounced: Count,
  complained: Count,
  unsubscribed: Count,
}) {}
