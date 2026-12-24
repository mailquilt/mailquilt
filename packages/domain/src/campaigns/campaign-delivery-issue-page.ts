import { Schema } from "effect";

import { ContactIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import { CampaignDeliveryIssue } from "./campaign-delivery-issue.ts";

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
