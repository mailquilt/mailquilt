import { Schema } from "effect";

/** The Campaign was already sent, or is being sent, so it can't be changed or sent again. */
export class CampaignNotDraft extends Schema.TaggedError<CampaignNotDraft>()(
  "CampaignNotDraft",
  {}
) {}

/** The Campaign draft's optimistic revision counter no longer matches the caller's `expectedRevision`. */
export class CampaignRevisionConflict extends Schema.TaggedError<CampaignRevisionConflict>()(
  "CampaignRevisionConflict",
  {
    currentRevision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
    expectedRevision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  }
) {}

/** Sending or scheduling a Campaign requires a configured `from` email address. */
export class CampaignSenderRequired extends Schema.TaggedError<CampaignSenderRequired>()(
  "CampaignSenderRequired",
  {}
) {}

/** Sending or scheduling a Campaign requires at least one targeted List or Segment. */
export class CampaignAudienceRequired extends Schema.TaggedError<CampaignAudienceRequired>()(
  "CampaignAudienceRequired",
  {}
) {}

/** The Campaign doesn't exist in this Organization. */
export class CampaignNotFound extends Schema.TaggedError<CampaignNotFound>()(
  "CampaignNotFound",
  {}
) {}

/**
 * The Campaign isn't sending, so it can't be paused, resumed or cancelled:
 * it hasn't started, it was sent, or, to pause or resume it, it was
 * cancelled.
 */
export class CampaignNotSending extends Schema.TaggedError<CampaignNotSending>()(
  "CampaignNotSending",
  {}
) {}

/** The Campaign's List has no Contact with a subscribed Subscription, no Opt-out and an address that isn't Suppressed, so there's no one to send it to. */
export class NoSubscribedContacts extends Schema.TaggedError<NoSubscribedContacts>()(
  "NoSubscribedContacts",
  {}
) {}

/** The time a member chose to send a Campaign at has already passed. */
export class ScheduleInPast extends Schema.TaggedError<ScheduleInPast>()(
  "ScheduleInPast",
  {}
) {}
