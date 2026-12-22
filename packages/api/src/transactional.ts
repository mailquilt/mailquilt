import { MailquiltApi } from "@repo/contract";
import {
  getTransactionalMessage,
  listTransactionalMessages,
  sendTransactionalMessageRequest,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
} from "./auth/authorize.ts";

/** An Organization's Transactional Messages, for its members or scoped API keys (ADR 0007, ADR 0025). */
export const TransactionalHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "transactional",
  (handlers) =>
    handlers
      .handle("send", ({ headers, params, payload }) =>
        sendTransactionalMessageRequest(
          payload,
          headers["idempotency-key"]
        ).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "transactional:send",
          })
        )
      )
      .handle("list", ({ params, query }) =>
        listTransactionalMessages(query).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "transactional:read",
          })
        )
      )
      .handle("get", ({ params }) =>
        getTransactionalMessage(params.messageId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "transactional:read",
          })
        )
      )
);
