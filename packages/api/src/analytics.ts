import { MailquiltApi } from "@repo/contract";
import { getGrowthAnalytics } from "@repo/core";
import { parseGrowthAnalyticsWindow } from "@repo/domain";
import { HttpApiBuilder } from "effect/http-api";

import { authorizeOrganization, requireListScopes } from "./auth/authorize.ts";

/** Organization-scoped audience growth and engagement analytics endpoints. */
export const AnalyticsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "analytics",
  (handlers) =>
    handlers.handle("growth", ({ params, query }) =>
      getGrowthAnalytics({
        days: parseGrowthAnalyticsWindow(query.days),
        listId: query.listId,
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
);
