import { Schema } from "effect";

import { CampaignDeliveryIssue } from "./campaign-delivery-issue.ts";
import { Count } from "./count.ts";
import { ContactIdSchema } from "./ids.ts";

/** One page of a Campaign's delivery issues, ordered by `contactId` descending (ADR 0008). */
export class CampaignDeliveryIssuePage extends Schema.Class<CampaignDeliveryIssuePage>(
  "CampaignDeliveryIssuePage"
)({
  issues: Schema.Array(CampaignDeliveryIssue),
  next: Schema.NullOr(ContactIdSchema),
  previous: Schema.NullOr(ContactIdSchema),
  start: Count,
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
}) {}
