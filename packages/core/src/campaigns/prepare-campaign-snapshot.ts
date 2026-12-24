import { CampaignIdSchema, OrganizationIdSchema } from "@repo/domain";
import { Schema } from "effect";

import { CampaignDispatchLaneSchema } from "./campaign-dispatch-lane.ts";

/**
 * Snapshots the next keyset chunk of a large Campaign's recipients while it is
 * in `preparing`, committing each chunk independently and transitioning to
 * `sending` with the initial sliding window once complete.
 */
export class PrepareCampaignSnapshot extends Schema.TaggedClass<PrepareCampaignSnapshot>()(
  "PrepareCampaignSnapshot",
  {
    organizationId: OrganizationIdSchema,
    campaignId: CampaignIdSchema,
    lane: Schema.optionalKey(CampaignDispatchLaneSchema),
  }
) {}
