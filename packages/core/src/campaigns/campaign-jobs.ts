import { CampaignIdSchema, OrganizationIdSchema } from "@repo/domain";
import { Schema } from "effect";

/**
 * Campaign dispatch queue lane (ADR 0027):
 * - `"scale"` routes Campaign dispatch onto `send-campaign-scale` (hosted Scale Plans).
 * - `"standard"` routes Campaign dispatch onto `send-campaign` (Pro, Agency, and self-hosted).
 */
export const CampaignDispatchLaneSchema = Schema.Literals([
  "standard",
  "scale",
]);

/**
 * Advances a progressive warm-up Campaign to its next daily slice after
 * `sliceAt` (`startAfter`, ADR 0017), dispatching the next day's batches only
 * when the Campaign is still `sending` and waiting on `(expectedDay, sliceAt)`.
 */
export class AdvanceCampaignWarmup extends Schema.TaggedClass<AdvanceCampaignWarmup>()(
  "AdvanceCampaignWarmup",
  {
    organizationId: OrganizationIdSchema,
    campaignId: CampaignIdSchema,
    expectedDay: Schema.Int,
    sliceAt: Schema.DateTimeUtcFromString,
  }
) {}

/**
 * Evaluates a Campaign A/B test after its wait window (`startAfter`, ADR 0017,
 * ADR 0047), selecting the winning variant by Verified Human CTR with
 * deterministic tie-breaking and dispatching the holdout audience only when
 * the Campaign is still `sending` with no winner locked yet.
 */
export class EvaluateCampaignAbTest extends Schema.TaggedClass<EvaluateCampaignAbTest>()(
  "EvaluateCampaignAbTest",
  {
    organizationId: OrganizationIdSchema,
    campaignId: CampaignIdSchema,
    evaluateAt: Schema.DateTimeUtcFromString,
  }
) {}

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
    evaluateAt: Schema.DateTimeUtcFromString,
  }
) {}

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

/** Send one batch of a Campaign's recipients: those still queued in `batch`. */
export class SendCampaignBatch extends Schema.TaggedClass<SendCampaignBatch>()(
  "SendCampaignBatch",
  {
    organizationId: OrganizationIdSchema,
    campaignId: CampaignIdSchema,
    batch: Schema.Int,
    lane: Schema.optionalKey(CampaignDispatchLaneSchema),
  }
) {}

/**
 * Start sending a Campaign scheduled for `at`, if it still is: one whose
 * schedule was cancelled or moved, or that already started, is left alone.
 */
export class StartScheduledCampaign extends Schema.TaggedClass<StartScheduledCampaign>()(
  "StartScheduledCampaign",
  {
    organizationId: OrganizationIdSchema,
    campaignId: CampaignIdSchema,
    at: Schema.DateTimeUtcFromString,
  }
) {}
