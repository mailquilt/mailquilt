import { MailquiltApi } from "@repo/contract";
import {
  addSuppressions,
  listSuppressions,
  removeSuppression,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
} from "./auth/authorize.ts";

/** An Organization's Suppressions, for its members or scoped API keys (ADR 0007). */
export const SuppressionsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "suppressions",
  (handlers) =>
    handlers
      .handle("list", ({ params, query }) =>
        listSuppressions(query).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "suppressions:read",
          })
        )
      )
      .handle("add", ({ params, payload }) =>
        addSuppressions(payload.emails).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "suppressions:write",
          })
        )
      )
      .handle("remove", ({ params }) =>
        removeSuppression(params.suppressionId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "suppressions:write",
          })
        )
      )
);
