import { Schema } from "effect";

import { CampaignIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import { CampaignSubject } from "./campaign-content.ts";
import { CampaignSchedule } from "./campaign-schedule.ts";

/**
 * Organization-wide Campaign summary for the Home overview and onboarding
 * progress, aggregated across every Campaign in the Organization rather than
 * page 1 alone. `delivered` counts Campaigns in `sent`, `sending`, `paused`,
 * and `cancelled` statuses with their summed `sent` and `total` recipients.
 * `hasActiveCampaign` is true once the Organization has at least one Campaign
 * outside `draft` and `cancelled`. `nextScheduled` is the earliest scheduled
 * Campaign, or `null` when none are scheduled.
 */
export class CampaignOverview extends Schema.Class<CampaignOverview>(
  "CampaignOverview"
)({
  delivered: Schema.Struct({
    campaigns: Count,
    sent: Count,
    total: Count,
  }),
  drafts: Count,
  hasActiveCampaign: Schema.Boolean,
  nextScheduled: Schema.NullOr(
    Schema.Struct({
      id: CampaignIdSchema,
      schedule: CampaignSchedule,
      subject: CampaignSubject,
    })
  ),
  total: Count,
}) {}
