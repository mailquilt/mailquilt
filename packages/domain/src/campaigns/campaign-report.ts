import { Schema } from "effect";

import { ContactIdSchema } from "../ids.ts";
import { MailAddress } from "../providers/provider-connection.ts";
import { Count } from "../shared/count.ts";
import { CampaignAbReport } from "./campaign-ab-test.ts";
import { MailboxProviderSchema } from "./mailbox-provider.ts";

/**
 * Per-mailbox-provider delivery counts for one Campaign, stored durably in
 * `campaign_isp_totals` so single-ISP bounce or complaint spikes stay visible
 * even after raw delivery events expire.
 */
export class CampaignIspBreakdown extends Schema.Class<CampaignIspBreakdown>(
  "CampaignIspBreakdown"
)({
  provider: MailboxProviderSchema,
  sent: Count,
  delivered: Count,
  bounced: Count,
  hardBounced: Count,
  softBounced: Count,
  complained: Count,
  clicked: Count,
}) {}

/**
 * Click counts for one destination URL inside a Campaign, stored separately
 * from raw delivery events so they survive event retention. `totalClicks` and
 * `uniqueClicks` report raw clicks across all classifications, while
 * `humanClicks` and `uniqueHumanClicks` count verified human clicks only
 * (ADR 0034). `botClicks` and `reviewClicks` count non-human and review-tier
 * click events on this link.
 */
export class CampaignLinkClick extends Schema.Class<CampaignLinkClick>(
  "CampaignLinkClick"
)({
  totalClicks: Count,
  uniqueClicks: Count,
  humanClicks: Count,
  uniqueHumanClicks: Count,
  botClicks: Count,
  reviewClicks: Count,
  url: Schema.NonEmptyString,
}) {}

/** Categories of per-recipient delivery issues returned by the drill-down endpoint. */
export const CampaignDeliveryIssueTypeSchema = Schema.Literals([
  "hard-bounce",
  "soft-bounce",
  "complaint",
  "failed",
]);

export type CampaignDeliveryIssueType =
  typeof CampaignDeliveryIssueTypeSchema.Type;

/**
 * One recipient affected by a delivery issue (`hard-bounce`, `soft-bounce`,
 * `complaint`, or `failed`) for a Campaign. `email` is `null` if the Contact
 * was deleted and anonymized. `reason` carries `failureDetail ?? failureReason`
 * for `failed` rows and `failureDetail` (if present) for bounce or complaint
 * rows. `suppressed` indicates whether the recipient's address currently has an
 * active Suppression in the Organization.
 */
export class CampaignDeliveryIssue extends Schema.Class<CampaignDeliveryIssue>(
  "CampaignDeliveryIssue"
)({
  contactId: ContactIdSchema,
  email: Schema.NullOr(MailAddress),
  type: CampaignDeliveryIssueTypeSchema,
  reason: Schema.NullOr(Schema.String),
  suppressed: Schema.Boolean,
  recordedAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}

/** One page of a Campaign's delivery issues, ordered by `contactId` descending (ADR 0008). */
export class CampaignDeliveryIssuePage extends Schema.Class<CampaignDeliveryIssuePage>(
  "CampaignDeliveryIssuePage"
)({
  issues: Schema.Array(CampaignDeliveryIssue),
  next: Schema.NullOr(ContactIdSchema),
  previous: Schema.NullOr(ContactIdSchema),
  start: Count,
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
}) {}

/**
 * Delivery counts for one Campaign, stored separately from raw delivery
 * events so they survive event retention. `sent` counts emails accepted by the
 * sending Provider; `failed` counts recipients whose send failed permanently
 * before acceptance. `bounced` counts distinct recipients whose email bounced
 * (hard or soft, including synchronous SMTP rejections); `hardBounced` and
 * `softBounced` keep each kind separate. `delivered` is derived as
 * `sent - (bounced - syncBounced)`, clamped at 0. `feedbackTracked` is true
 * when the Campaign's sending connection can report asynchronous bounces and
 * complaints (Amazon SES unconditionally, even though
 * `SesAccount.snsConfirmedAt` tracks SNS subscription confirmation; Mailgun,
 * Postmark, SendGrid, and Lettermint only when `webhookConfigured` is `true`;
 * or SMTP when either an IMAP bounce mailbox or a signed feedback webhook is
 * configured). `opened` and `clicked` count distinct recipients
 * who loaded the tracking pixel or clicked a tracked link (raw).
 * `humanClicked` counts distinct recipients with at least one verified human
 * click (ADR 0034), while `botClicks` and `reviewClicks` count total
 * non-human and review-tier click events across the Campaign.
 * `opensInflatedByPrivacyProtection` is true because Apple Mail Privacy
 * Protection and similar email proxies pre-fetch tracking pixels, inflating
 * reported opens beyond confirmed human opens. `links` lists per-link click
 * counts ordered by `uniqueHumanClicks` descending, then `uniqueClicks`
 * descending, then `totalClicks` descending, then `url` ascending.
 * `ispBreakdown` lists per-mailbox-provider (`gmail`, `outlook`, `yahoo`,
 * `apple`, `other`) delivery, bounce, complaint, and click counts ordered by
 * `sent` descending so single-ISP deliverability spikes stay visible.
 */
export class CampaignReport extends Schema.Class<CampaignReport>(
  "CampaignReport"
)({
  sent: Count,
  failed: Count,
  delivered: Count,
  /** Delivered recipients eligible for tracking in this Campaign (click-tracked deliveries when `trackClicks` is enabled so split per-channel consent never skews CTR). */
  trackedDeliveredCount: Count,
  /** Delivered recipients whose open or click tracking was withheld for privacy (Quebec Law 25 / CNIL default-off or explicit opt-out). */
  untrackedDeliveredCount: Count,
  bounced: Count,
  hardBounced: Count,
  softBounced: Count,
  complained: Count,
  unsubscribed: Count,
  opened: Count,
  clicked: Count,
  humanClicked: Count,
  botClicks: Count,
  reviewClicks: Count,
  feedbackTracked: Schema.Boolean,
  opensInflatedByPrivacyProtection: Schema.Boolean,
  links: Schema.Array(CampaignLinkClick),
  ispBreakdown: Schema.Array(CampaignIspBreakdown),
  abTest: Schema.NullOr(CampaignAbReport),
}) {}
