import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  createIncomingWebhook,
  deleteIncomingWebhook,
  getIncomingWebhook,
  listIncomingWebhooks,
  listIncomingWebhookSamples,
  rotateIncomingWebhookSecret,
  updateIncomingWebhook,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import { signedIn } from "./auth/signed-in.ts";

/**
 * Organization Incoming Webhooks (`whk_…`), managed only over a signed-in
 * admin/owner session (never via an API key).
 */
export const IncomingWebhooksHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "incomingWebhooks",
  (handlers) =>
    handlers
      .handle("list", ({ params }) =>
        listIncomingWebhooks.pipe(
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("get", ({ params }) =>
        getIncomingWebhook(params.webhookId).pipe(
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("create", ({ params, payload }) =>
        createIncomingWebhook(payload).pipe(
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("update", ({ params, payload }) =>
        updateIncomingWebhook(params.webhookId, payload).pipe(
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("rotateSecret", ({ params, payload }) =>
        rotateIncomingWebhookSecret(params.webhookId, payload.secret).pipe(
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("remove", ({ params }) =>
        deleteIncomingWebhook(params.webhookId).pipe(
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("listSamples", ({ params }) =>
        listIncomingWebhookSamples(params.webhookId).pipe(
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
);
