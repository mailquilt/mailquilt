import {
  GrowthAnalytics,
  GrowthAnalyticsWindowParamSchema,
  IanaTimeZoneSchema,
  ListIdSchema,
  TransactionalAnalytics,
  UtcDateStringSchema,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

import {
  InsufficientScopeError,
  InvalidGrowthAnalyticsRangeError,
  ListNotFoundError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  RateLimitedError,
  SignInRequiredError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const GrowthAnalyticsQuery = Schema.Struct({
  days: Schema.optionalKey(GrowthAnalyticsWindowParamSchema),
  from: Schema.optionalKey(UtcDateStringSchema),
  listId: Schema.optionalKey(ListIdSchema),
  to: Schema.optionalKey(UtcDateStringSchema),
  tz: Schema.optionalKey(IanaTimeZoneSchema),
});

const TransactionalAnalyticsQuery = Schema.Struct({
  days: Schema.optionalKey(GrowthAnalyticsWindowParamSchema),
  from: Schema.optionalKey(UtcDateStringSchema),
  to: Schema.optionalKey(UtcDateStringSchema),
  tz: Schema.optionalKey(IanaTimeZoneSchema),
});

/**
 * Organization-scoped subscriber growth, email engagement, and live
 * transactional analytics endpoints (ADR 0043).
 */
export class AnalyticsApi extends HttpApiGroup.make("analytics")
  .add(
    HttpApiEndpoint.get(
      "growth",
      "/organizations/:organizationId/analytics/growth",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          InvalidGrowthAnalyticsRangeError,
          ListNotFoundError,
          RateLimitedError,
        ],
        params: organizationParams,
        query: GrowthAnalyticsQuery,
        success: GrowthAnalytics,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "transactional",
      "/organizations/:organizationId/analytics/transactional",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientScopeError,
          InvalidGrowthAnalyticsRangeError,
          RateLimitedError,
        ],
        params: organizationParams,
        query: TransactionalAnalyticsQuery,
        success: TransactionalAnalytics,
      }
    )
  ) {}
