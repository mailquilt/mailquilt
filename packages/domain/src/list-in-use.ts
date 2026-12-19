import { Schema } from "effect";

import { CampaignSubject } from "./campaign-content.ts";
import { CampaignIdSchema } from "./ids.ts";

const BlockingCampaignStatusSchema = Schema.Literals([
  "scheduled",
  "sending",
  "paused",
]);

/** Active Campaign statuses that block deleting a List they reference. */
export type BlockingCampaignStatus = typeof BlockingCampaignStatusSchema.Type;

/** An active Campaign that currently blocks deleting a List. */
export const ListInUseCampaignSchema = Schema.Struct({
  id: CampaignIdSchema,
  status: BlockingCampaignStatusSchema,
  subject: CampaignSubject,
}).annotate({ identifier: "ListInUseCampaign" });

export type ListInUseCampaign = typeof ListInUseCampaignSchema.Type;

/**
 * The List cannot be deleted because active resources still depend on it
 * (currently `scheduled`, `sending`, or `paused` Campaigns).
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class ListInUse extends Schema.TaggedError<ListInUse>()("ListInUse", {
  campaigns: Schema.Array(ListInUseCampaignSchema),
}) {}
