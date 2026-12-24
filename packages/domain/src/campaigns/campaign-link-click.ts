import { Schema } from "effect";

import { Count } from "../shared/count.ts";

/**
 * Click counts for one destination URL inside a Campaign, stored separately
 * from raw delivery events so they survive event retention. `totalClicks`
 * counts every click on the link, while `uniqueClicks` counts distinct
 * recipients who clicked it at least once.
 */
export class CampaignLinkClick extends Schema.Class<CampaignLinkClick>(
  "CampaignLinkClick"
)({
  totalClicks: Count,
  uniqueClicks: Count,
  url: Schema.NonEmptyString,
}) {}
