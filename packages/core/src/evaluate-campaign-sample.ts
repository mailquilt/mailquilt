import { CampaignIdSchema, OrganizationIdSchema } from "@repo/domain";
import { Schema } from "effect";

/**
 * Evaluates a Sample-first Campaign's delivery health after its 30-minute
 * wait (`startAfter`, ADR 0017), dispatching remaining batches if healthy or
 * pausing with `sample-failed` and alerting Organization owners.
 */
export class EvaluateCampaignSample extends Schema.TaggedClass<EvaluateCampaignSample>()(
  "EvaluateCampaignSample",
  {
    organizationId: OrganizationIdSchema,
    campaignId: CampaignIdSchema,
    evaluateAt: Schema.DateTimeUtc,
  }
) {}
