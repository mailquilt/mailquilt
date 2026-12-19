import { Schema } from "effect";

import { CampaignLinkClick } from "./campaign-link-click.ts";
import { Count } from "./count.ts";

/**
 * Delivery counts for one Campaign, stored separately from raw delivery
 * events so they survive event retention. `bounced` counts distinct
 * recipients whose email bounced (hard or soft); `hardBounced` and
 * `softBounced` keep each kind separate. `delivered` is derived as
 * `sent - bounced`, clamped at 0. `opened` and `clicked` count distinct
 * recipients who loaded the tracking pixel or clicked a tracked link.
 * `opensInflatedByPrivacyProtection` is true because Apple Mail Privacy
 * Protection and similar email proxies pre-fetch tracking pixels, inflating
 * reported opens beyond confirmed human opens. `links` lists per-link click
 * counts ordered by `uniqueClicks` descending, then `totalClicks` descending,
 * then `url` ascending.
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
  opened: Count,
  clicked: Count,
  opensInflatedByPrivacyProtection: Schema.Boolean,
  links: Schema.Array(CampaignLinkClick),
}) {}
