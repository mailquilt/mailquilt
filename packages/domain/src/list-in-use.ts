import { Schema } from "effect";

import { AutomationName } from "./automation-definition.ts";
import { CampaignSubject } from "./campaign-content.ts";
import {
  AutomationIdSchema,
  CampaignIdSchema,
  SegmentIdSchema,
} from "./ids.ts";
import { SegmentName } from "./segment.ts";

const BlockingCampaignStatusSchema = Schema.Literals([
  "scheduled",
  "preparing",
  "sending",
  "paused",
]);

const BlockingAutomationStatusSchema = Schema.Literals(["active", "paused"]);

/** Active or paused Automation statuses that block deleting a Trigger List. */
export type BlockingAutomationStatus =
  typeof BlockingAutomationStatusSchema.Type;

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

/** An active or paused Automation whose Trigger references a List and blocks deleting it. */
export const ListInUseAutomationSchema = Schema.Struct({
  id: AutomationIdSchema,
  name: AutomationName,
  status: BlockingAutomationStatusSchema,
}).annotate({ identifier: "ListInUseAutomation" });

export type ListInUseAutomation = typeof ListInUseAutomationSchema.Type;

/**
 * The List cannot be deleted because active Campaigns (`scheduled`,
 * `preparing`, `sending`, or `paused`), saved Segments, or active/paused
 * Automations still depend on it.
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class ListInUse extends Schema.TaggedError<ListInUse>()("ListInUse", {
  automations: Schema.Array(ListInUseAutomationSchema),
  campaigns: Schema.Array(ListInUseCampaignSchema),
  segments: Schema.Array(ListInUseSegmentSchema),
}) {}
