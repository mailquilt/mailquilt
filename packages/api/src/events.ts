import { MailquiltApi } from "@repo/contract";
import {
  listContactEvents,
  listEventNames,
  recordContactEvent,
  trackSegmentEvent,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import {
  authorizeOrganization,
  authorizeOrganizationWrite,
} from "./auth/authorize.ts";

/** An Organization's Contact Events, for its members or scoped API keys (ADR 0007). */
export const EventsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "events",
  (handlers) =>
    handlers
      .handle("create", ({ params, payload }) => {
        const target =
          payload.contactId === undefined
            ? { email: payload.email ?? "" }
            : { contactId: payload.contactId };

        return recordContactEvent({
          idempotencyKey: payload.idempotencyKey,
          name: payload.name,
          properties: payload.properties,
          source: "api",
          target,
        }).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "events:write",
          })
        );
      })
      .handle("track", ({ params, payload }) =>
        trackSegmentEvent({
          contactId: payload.contactId,
          email: payload.email,
          event: payload.event,
          messageId: payload.messageId,
          properties: payload.properties,
          userId: payload.userId,
        }).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "member",
            scope: "events:write",
          })
        )
      )
      .handle("listNames", ({ params }) =>
        listEventNames.pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "events:read",
          })
        )
      )
      .handle("listForContact", ({ params, query }) =>
        listContactEvents(params.contactId, query).pipe(
          authorizeOrganization(params.organizationId, {
            role: "member",
            scope: "events:read",
          })
        )
      )
);
