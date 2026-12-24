import { Schema } from "effect";

import { ListInUseCampaignSchema } from "./list-in-use.ts";

/**
 * The Segment cannot be deleted because active Campaigns (`scheduled`,
 * `preparing`, `sending`, or `paused`) still target or exclude it.
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class SegmentInUse extends Schema.TaggedError<SegmentInUse>()(
  "SegmentInUse",
  {
    campaigns: Schema.Array(ListInUseCampaignSchema),
  }
) {}
