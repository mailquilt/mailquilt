import { Schema } from "effect";

import { CampaignIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import { CampaignSummary } from "./campaign-summary.ts";

/**
 * One page of an Organization's Campaigns, newest first (ADR 0008), shaped
 * like a page of Contacts.
 */
export class CampaignPage extends Schema.Class<CampaignPage>("CampaignPage")({
  campaigns: Schema.Array(CampaignSummary),
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
  start: Count,
  previous: Schema.NullOr(CampaignIdSchema),
  next: Schema.NullOr(CampaignIdSchema),
}) {}
