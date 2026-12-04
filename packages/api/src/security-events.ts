import { MailquiltApi } from "@repo/contract";
import { asMemberOf, listSecurityEvents } from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import { signedIn } from "./auth/signed-in.ts";

/** An Organization's 90-day security event log, visible only to its owners (ADR 0007). */
export const SecurityEventsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "securityEvents",
  (handlers) =>
    handlers.handle("list", ({ params, query }) =>
      listSecurityEvents(query).pipe(
        asMemberOf(params.organizationId, "owner"),
        signedIn
      )
    )
);
