import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  createOutboundWebhook,
  deleteOutboundWebhook,
  getOutboundWebhook,
  listFailedJobs,
  listOutboundWebhookDeliveries,
  listOutboundWebhooks,
  listProviderWebhookDeliveries,
  retryFailedJob,
  retryOutboundWebhookDelivery,
  retryProviderWebhookDelivery,
  rotateOutboundWebhookSecret,
  sendTestOutboundWebhook,
  updateOutboundWebhook,
} from "@repo/core";
import { FailedJobsResponse, TEST_EMAIL_LIMIT } from "@repo/domain";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import {
  asWritableMemberOf,
  authorizeOrganization,
  authorizeOrganizationWrite,
} from "./auth/authorize.ts";
import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
import { signedIn } from "./auth/signed-in.ts";

/**
 * Signed Outbound Webhooks (`owh_…`) and deliveries (`owd_…`) for an
 * Organization, accessible to owners/admins or scoped API keys
 * (`webhooks:read` / `webhooks:write`).
 */
export const OutboundWebhooksHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "outboundWebhooks",
  (handlers) =>
    handlers
      .handle("list", ({ params }) =>
        listOutboundWebhooks.pipe(
          authorizeOrganization(params.organizationId, {
            role: "admin",
            scope: "webhooks:read",
          })
        )
      )
      .handle("create", ({ params, payload }) =>
        createOutboundWebhook(payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "admin",
            scope: "webhooks:write",
          })
        )
      )
      .handle("listDeliveries", ({ params, query }) =>
        listOutboundWebhookDeliveries({
          after: query.after,
          before: query.before,
          status: query.status,
          webhookId: query.outboundWebhookId,
        }).pipe(
          authorizeOrganization(params.organizationId, {
            role: "admin",
            scope: "webhooks:read",
          })
        )
      )
      .handle("retryDelivery", ({ params }) =>
        retryOutboundWebhookDelivery(params.outboundDeliveryId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "admin",
            scope: "webhooks:write",
          })
        )
      )
      .handle("get", ({ params }) =>
        getOutboundWebhook(params.outboundWebhookId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "admin",
            scope: "webhooks:read",
          })
        )
      )
      .handle("update", ({ params, payload }) =>
        updateOutboundWebhook(params.outboundWebhookId, payload).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "admin",
            scope: "webhooks:write",
          })
        )
      )
      .handle("remove", ({ params }) =>
        deleteOutboundWebhook(params.outboundWebhookId).pipe(
          authorizeOrganization(params.organizationId, {
            role: "admin",
            scope: "webhooks:write",
          })
        )
      )
      .handle("rotateSecret", ({ params }) =>
        rotateOutboundWebhookSecret(params.outboundWebhookId).pipe(
          authorizeOrganizationWrite(params.organizationId, {
            role: "admin",
            scope: "webhooks:write",
          })
        )
      )
      .handle("test", ({ params }) =>
        sendTestOutboundWebhook(params.outboundWebhookId).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: TEST_EMAIL_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          authorizeOrganizationWrite(params.organizationId, {
            role: "admin",
            scope: "webhooks:write",
          })
        )
      )
);

/**
 * Session-only operational visibility and 1-click safe retry endpoints for
 * Organization owners and admins.
 */
export const OperationsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "operations",
  (handlers) =>
    handlers
      .handle("listIncomingWebhooks", ({ params, query }) =>
        listProviderWebhookDeliveries({
          after: query.after,
          before: query.before,
          provider: query.provider,
          status: query.status,
        }).pipe(asMemberOf(params.organizationId, "admin"), signedIn)
      )
      .handle("retryIncomingWebhook", ({ params }) =>
        retryProviderWebhookDelivery(params.providerDeliveryId).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("listFailedJobs", ({ params }) =>
        listFailedJobs.pipe(
          Effect.map((jobs) => new FailedJobsResponse({ jobs })),
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("retryFailedJob", ({ params, payload }) =>
        retryFailedJob(payload).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
);
