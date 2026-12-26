import { Schema } from "effect";

import { CampaignSubject } from "../campaigns/campaign-content.ts";
import { CampaignIdSchema, ListIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";

const GROWTH_ANALYTICS_WINDOWS = [7, 30, 90] as const;

const GrowthAnalyticsWindowSchema = Schema.Literals(GROWTH_ANALYTICS_WINDOWS);

export type GrowthAnalyticsWindow = typeof GrowthAnalyticsWindowSchema.Type;

/** Query string representation of `GrowthAnalyticsWindow` (`"7" | "30" | "90"`). */
export const GrowthAnalyticsWindowParamSchema = Schema.Literals([
  "7",
  "30",
  "90",
]);

export type GrowthAnalyticsWindowParam =
  typeof GrowthAnalyticsWindowParamSchema.Type;

const UTC_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

const UtcDateStringSchema = Schema.String.check(
  Schema.isPattern(UTC_DATE_PATTERN, {
    message: "Date must be in YYYY-MM-DD format.",
  })
);

/** One UTC day of audience growth and churn metrics. */
export class GrowthDailyBucket extends Schema.Class<GrowthDailyBucket>(
  "GrowthDailyBucket"
)({
  bounced: Count,
  complained: Count,
  date: UtcDateStringSchema,
  netGrowth: Schema.Int,
  newContacts: Count,
  optedOut: Count,
  unsubscribed: Count,
}) {}

/** One UTC day of email delivery and engagement metrics. */
export class EngagementDailyBucket extends Schema.Class<EngagementDailyBucket>(
  "EngagementDailyBucket"
)({
  botClicked: Count,
  bounced: Count,
  date: UtcDateStringSchema,
  humanClicked: Count,
  opened: Count,
  sent: Count,
}) {}

class TopCampaignPerformance extends Schema.Class<TopCampaignPerformance>(
  "TopCampaignPerformance"
)({
  humanClickRate: Schema.Finite,
  id: CampaignIdSchema,
  name: CampaignSubject,
  openRate: Schema.Finite,
  sentAt: Schema.NullOr(Schema.DateTimeUtc),
  sentCount: Count,
}) {}

class GrowthAnalyticsSummary extends Schema.Class<GrowthAnalyticsSummary>(
  "GrowthAnalyticsSummary"
)({
  activeSubscribedContacts: Count,
  bounced: Count,
  complained: Count,
  growthRate: Schema.Finite,
  netDelta: Schema.Int,
  newContacts: Count,
  optedOut: Count,
  totalBotClicked: Count,
  totalHumanClicked: Count,
  totalOpened: Count,
  totalSent: Count,
  unsubscribed: Count,
  verifiedHumanCtr: Schema.Finite,
}) {}

/** Organization-scoped audience growth and engagement analytics payload. */
export class GrowthAnalytics extends Schema.Class<GrowthAnalytics>(
  "GrowthAnalytics"
)({
  engagementSeries: Schema.Array(EngagementDailyBucket),
  growthSeries: Schema.Array(GrowthDailyBucket),
  listId: Schema.NullOr(ListIdSchema),
  summary: GrowthAnalyticsSummary,
  topCampaigns: Schema.Array(TopCampaignPerformance),
  windowDays: GrowthAnalyticsWindowSchema,
}) {}

/** Parses a `GrowthAnalyticsWindowParam` (`"7" | "30" | "90"`) into its numeric day count. */
export const parseGrowthAnalyticsWindow = (
  value: GrowthAnalyticsWindowParam | undefined
) => {
  if (value === "7") {
    return 7 as const;
  }

  if (value === "90") {
    return 90 as const;
  }

  return 30 as const;
};
