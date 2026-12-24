import { Schema } from "effect";

import { Count } from "../shared/count.ts";
import { CampaignLinkClick } from "./campaign-link-click.ts";

/**
 * Delivery counts for one Campaign, stored separately from raw delivery
 * events so they survive event retention. `sent` counts emails accepted by the
 * sending Provider; `failed` counts recipients whose send failed permanently
 * before acceptance. `bounced` counts distinct recipients whose email bounced
 * (hard or soft, including synchronous SMTP rejections); `hardBounced` and
 * `softBounced` keep each kind separate. `delivered` is derived as
 * `sent - (bounced - syncBounced)`, clamped at 0. `feedbackTracked` is true
 * when the Campaign's sending connection can report asynchronous bounces and
 * complaints (Amazon SES unconditionally, since no persisted SNS verification
 * flag is stored on `SesAccount`; Mailgun, Postmark, and SendGrid only when
 * `webhookConfigured` is `true`; or SMTP with an IMAP bounce mailbox or
 * signed feedback webhook). `opened` and `clicked` count distinct recipients
 * who loaded the tracking pixel or clicked a tracked link.
 * `opensInflatedByPrivacyProtection` is true because Apple Mail Privacy
 * Protection and similar email proxies pre-fetch tracking pixels, inflating
 * reported opens beyond confirmed human opens. `links` lists per-link click
 * counts ordered by `uniqueClicks` descending, then `totalClicks` descending,
 * then `url` ascending.
 */
export class CampaignReport extends Schema.Class<CampaignReport>(
  "CampaignReport"
)({
  sent: Count,
  failed: Count,
  delivered: Count,
  bounced: Count,
  hardBounced: Count,
  softBounced: Count,
  complained: Count,
  unsubscribed: Count,
  opened: Count,
  clicked: Count,
  feedbackTracked: Schema.Boolean,
  opensInflatedByPrivacyProtection: Schema.Boolean,
  links: Schema.Array(CampaignLinkClick),
}) {}
