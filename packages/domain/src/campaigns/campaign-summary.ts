import { Schema } from "effect";

import { CampaignIdSchema, ProviderConnectionIdSchema } from "../ids.ts";
import { MailAddress, Sender } from "../providers/provider-connection.ts";
import { Count } from "../shared/count.ts";
import {
  CampaignStatusSchema,
  CampaignSubject,
  ExcludedListIds,
  ExcludedSegmentIds,
  StoredCampaignListIds,
  StoredCampaignSegmentIds,
} from "./campaign-content.ts";
import {
  CampaignPauseDetail,
  CampaignPauseReasonSchema,
  SampleSize,
} from "./campaign-guardrails.ts";
import { CampaignSchedule } from "./campaign-schedule.ts";

/**
 * A Campaign without its HTML, as a page of Campaigns lists it. `listIds`
 * are the Lists it goes to and `excludedListIds` those it leaves out, each
 * in ID order.
 * `providerConnectionId` is null once that Provider Connection is deleted.
 * `recipients` are the Contacts it goes to, fixed when it starts sending: how
 * many, and how many of them the Provider accepted it for, or refused it for,
 * so far. `schedule` is when it's scheduled to start sending, or was
 * (see `CampaignSchedule`), and null if it never was or its schedule was
 * cancelled. `pauseReason` and `pauseDetail` describe why a paused Campaign
 * stopped; `sampleFirst`, `sampleSize`, `sampleEvaluateAt`, and
 * `sampleEvaluatedAt` track Sample-first sending. `sendingStartedAt` is when
 * it started sending, and `sentAt` when the last of them was done.
 */
export class CampaignSummary extends Schema.Class<CampaignSummary>(
  "CampaignSummary"
)({
  id: CampaignIdSchema,
  subject: CampaignSubject,
  from: Sender,
  replyTo: Schema.NullOr(MailAddress),
  listIds: StoredCampaignListIds,
  excludedListIds: ExcludedListIds,
  segmentIds: StoredCampaignSegmentIds,
  excludedSegmentIds: ExcludedSegmentIds,
  providerConnectionId: Schema.NullOr(ProviderConnectionIdSchema),
  sampleFirst: Schema.Boolean,
  sampleSize: Schema.NullOr(SampleSize),
  sampleEvaluateAt: Schema.NullOr(Schema.DateTimeUtc),
  sampleEvaluatedAt: Schema.NullOr(Schema.DateTimeUtc),
  trackOpens: Schema.Boolean,
  trackClicks: Schema.Boolean,
  status: CampaignStatusSchema,
  pauseReason: Schema.NullOr(CampaignPauseReasonSchema),
  pauseDetail: Schema.NullOr(CampaignPauseDetail),
  recipients: Schema.Struct({ total: Count, sent: Count, failed: Count }),
  schedule: Schema.NullOr(CampaignSchedule),
  createdAt: Schema.DateTimeUtc,
  sendingStartedAt: Schema.NullOr(Schema.DateTimeUtc),
  sentAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}
