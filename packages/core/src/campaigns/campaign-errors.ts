import { Data } from "effect";

/**
 * The Provider put off some of a batch's emails (`SendDeferred`), and they
 * were put back in the queue. The queue delivers the batch again later, to
 * try them.
 */
export class BatchDeferred extends Data.TaggedError("BatchDeferred") {}

/**
 * A delivery of a batch found some of its recipients claimed by a delivery
 * that may still be sending to them, or back in the queue, put there by
 * another delivery after this one read the batch, so the batch isn't
 * settled yet. The
 * queue delivers it again later. A delivery that comes before those claims
 * are recorded or have expired (two minutes) fails the same way, so the
 * batch, and its Campaign, can stay unsettled across several retries.
 */
export class BatchStillSending extends Data.TaggedError("BatchStillSending") {}

/**
 * The Campaign's checked sending fields (`fromEmail`, `trackOpens`, or
 * `trackClicks`) changed between `requireCampaignReadyToSend` and the atomic
 * status transition in `Campaigns.startSending` or `Campaigns.schedule`.
 */
export class CampaignChanged extends Data.TaggedError("CampaignChanged") {}
