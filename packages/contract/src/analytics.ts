import {
  GrowthAnalytics,
  GrowthAnalyticsWindowParamSchema,
  ListIdSchema,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

import {
  InsufficientScopeError,
  ListNotFoundError,
  OrganizationNotFoundError,
  RateLimitedError,
  SignInRequiredError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const GrowthAnalyticsQuery = Schema.Struct({
  days: Schema.optionalKey(GrowthAnalyticsWindowParamSchema),
  listId: Schema.optionalKey(ListIdSchema),
});

/**
 * Organization-scoped subscriber growth and email engagement analytics
 * endpoints (ADR 0043).
 */
export class AnalyticsApi extends HttpApiGroup.make("analytics").add(
  HttpApiEndpoint.get(
    "growth",
    "/organizations/:organizationId/analytics/growth",
    {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        InsufficientScopeError,
        ListNotFoundError,
        RateLimitedError,
      ],
      params: organizationParams,
      query: GrowthAnalyticsQuery,
      success: GrowthAnalytics,
    }
  )
) {}
