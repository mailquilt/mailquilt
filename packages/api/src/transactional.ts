import { MailquiltApi } from "@repo/contract";
import {
  cancelTransactionalMessage,
  getTransactionalMessage,
  listTransactionalMessages,
  replayTransactionalMessage,
  rescheduleTransactionalMessage,
  sendTransactionalBatchRequest,
  sendTransactionalMessageRequest,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
} from "./auth/authorize.ts";

/** An Organization's Transactional Messages, for its members or scoped API keys (ADR 0007, ADR 0025, ADR 0037). */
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
      .handle("sendBatch", ({ params, payload }) =>
        sendTransactionalBatchRequest(payload).pipe(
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
      .handle("reschedule", ({ params, payload }) =>
        rescheduleTransactionalMessage(params.messageId, payload.sendAt).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "transactional:send",
          })
        )
      )
      .handle("cancel", ({ params }) =>
        cancelTransactionalMessage(params.messageId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "transactional:send",
          })
        )
      )
      .handle("replay", ({ params }) =>
        replayTransactionalMessage(params.messageId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "transactional:send",
          })
        )
      )
);
