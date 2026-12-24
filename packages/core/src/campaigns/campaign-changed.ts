import { Data } from "effect";

/**
 * The Campaign's checked sending fields (`fromEmail`, `trackOpens`, or
 * `trackClicks`) changed between `requireCampaignReadyToSend` and the atomic
 * status transition in `Campaigns.startSending` or `Campaigns.schedule`.
 */
export class CampaignChanged extends Data.TaggedError("CampaignChanged") {}
