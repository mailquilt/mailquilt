import { MailquiltApi } from "@repo/contract";
import { getGrowthAnalytics, getTransactionalAnalytics } from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import { authorizeOrganization, requireListScopes } from "./auth/authorize.ts";

/** Organization-scoped audience growth, engagement, and transactional analytics endpoints. */
export const AnalyticsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "analytics",
  (handlers) =>
    handlers
      .handle("growth", ({ params, query }) =>
        getGrowthAnalytics({
          days: query.days,
          from: query.from,
          listId: query.listId,
          to: query.to,
          tz: query.tz,
        }).pipe(
          authorizeOrganization(params.organizationId, {
            extraScopes: [
              "contacts:read",
              ...requireListScopes("read", { listId: query.listId }),
            ],
            role: "member",
            scope: "campaigns:read",
          })
        )
      )
      .handle("transactional", ({ params, query }) =>
        getTransactionalAnalytics({
          days: query.days,
          from: query.from,
          to: query.to,
          tz: query.tz,
        }).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "transactional:read",
          })
        )
      )
);
