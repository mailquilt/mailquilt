import { Schema } from "effect";

import { CampaignSubject } from "./campaign-content.ts";
import { CampaignIdSchema, SegmentIdSchema } from "./ids.ts";
import { SegmentName } from "./segment.ts";

const BlockingCampaignStatusSchema = Schema.Literals([
  "scheduled",
  "sending",
  "paused",
]);

/** Active Campaign statuses that block deleting a List or Segment they reference. */
export type BlockingCampaignStatus = typeof BlockingCampaignStatusSchema.Type;

/** An active Campaign that currently blocks deleting a List or Segment. */
export const ListInUseCampaignSchema = Schema.Struct({
  id: CampaignIdSchema,
  status: BlockingCampaignStatusSchema,
  subject: CampaignSubject,
}).annotate({ identifier: "ListInUseCampaign" });

export type ListInUseCampaign = typeof ListInUseCampaignSchema.Type;

/** A Segment whose rules reference a List and therefore block deleting it. */
export const ListInUseSegmentSchema = Schema.Struct({
  id: SegmentIdSchema,
  name: SegmentName,
}).annotate({ identifier: "ListInUseSegment" });

export type ListInUseSegment = typeof ListInUseSegmentSchema.Type;

/**
 * The List cannot be deleted because active Campaigns (`scheduled`, `sending`,
 * or `paused`) or saved Segments still depend on it.
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class ListInUse extends Schema.TaggedError<ListInUse>()("ListInUse", {
  campaigns: Schema.Array(ListInUseCampaignSchema),
  segments: Schema.Array(ListInUseSegmentSchema),
}) {}
