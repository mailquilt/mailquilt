import { Schema } from "effect";

import { TemplateIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import {
  IanaTimeZoneSchema,
  MAX_GROWTH_ANALYTICS_RANGE_DAYS,
  UtcDateStringSchema,
} from "./growth-analytics.ts";

const TransactionalAnalyticsWindowDaysSchema = Schema.Int.check(
  Schema.isBetween({
    maximum: MAX_GROWTH_ANALYTICS_RANGE_DAYS,
    minimum: 1,
  })
);

/** One calendar day (in the response's `timeZone`) of live transactional send and delivery-issue metrics. */
export class TransactionalDailyBucket extends Schema.Class<TransactionalDailyBucket>(
  "TransactionalDailyBucket"
)({
  date: UtcDateStringSchema,
  delivered: Count,
  failed: Count,
  hardBounced: Count,
  rollingAverage7d: Schema.Finite,
  sent: Count,
}) {}

/** Live transactional send volume and delivery outcomes grouped by Template (`templateId: null` for inline sends). */
export class TransactionalTemplateBreakdown extends Schema.Class<TransactionalTemplateBreakdown>(
  "TransactionalTemplateBreakdown"
)({
  delivered: Count,
  failed: Count,
  hardBounced: Count,
  sent: Count,
  templateId: Schema.NullOr(TemplateIdSchema),
  templateName: Schema.NullOr(Schema.String),
}) {}

class TransactionalAnalyticsSummary extends Schema.Class<TransactionalAnalyticsSummary>(
  "TransactionalAnalyticsSummary"
)({
  averagePerDay: Schema.Finite,
  delivered: Count,
  deliveryRate: Schema.Finite,
  failed: Count,
  hardBounced: Count,
  sent: Count,
  zeroIssueDays: Count,
}) {}

/** Organization-scoped live transactional send volume, delivery issues, and top template analytics payload. */
export class TransactionalAnalytics extends Schema.Class<TransactionalAnalytics>(
  "TransactionalAnalytics"
)({
  daily: Schema.Array(TransactionalDailyBucket),
  from: UtcDateStringSchema,
  summary: TransactionalAnalyticsSummary,
  timeZone: IanaTimeZoneSchema,
  to: UtcDateStringSchema,
  topTemplates: Schema.Array(TransactionalTemplateBreakdown),
  windowDays: TransactionalAnalyticsWindowDaysSchema,
}) {}
