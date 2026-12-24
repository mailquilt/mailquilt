import { Schema } from "effect";

import { ListInUseCampaignSchema } from "../lists/list-errors.ts";

/**
 * A Segment definition failed semantic validation (for example, referencing an
 * unknown custom field key or pairing an incompatible operator/value with a
 * custom field's type).
 */
export class InvalidSegmentDefinition extends Schema.TaggedError<InvalidSegmentDefinition>()(
  "InvalidSegmentDefinition",
  {
    detail: Schema.String,
  }
) {}

/**
 * The Segment cannot be deleted because active Campaigns (`scheduled`,
 * `preparing`, `sending`, or `paused`) still target or exclude it.
 */
export class SegmentInUse extends Schema.TaggedError<SegmentInUse>()(
  "SegmentInUse",
  {
    campaigns: Schema.Array(ListInUseCampaignSchema),
  }
) {}

/** No Segment with this ID exists in the Organization. */
export class SegmentNotFound extends Schema.TaggedError<SegmentNotFound>()(
  "SegmentNotFound",
  {}
) {}
