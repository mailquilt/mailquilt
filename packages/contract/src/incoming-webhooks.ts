import {
  CreateIncomingWebhookInput,
  IncomingWebhook,
  IncomingWebhookDelivery,
  IncomingWebhookIdSchema,
  IncomingWebhookSample,
  RotateIncomingWebhookSecretInput,
  UpdateIncomingWebhookInput,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  IncomingWebhookMappingRequiredError,
  IncomingWebhookNotFoundError,
  InsufficientRoleError,
  ListNotFoundError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  RateLimitedError,
  SignInRequiredError,
  TagNotFoundError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const webhookParams = {
  ...organizationParams,
  webhookId: IncomingWebhookIdSchema,
};

/**
 * Organization Incoming Webhooks (`whk_…`), managed by admins and owners over
 * a signed-in session (never via an API key). Signing secrets are sealed at
 * rest and write-only.
 */
export class IncomingWebhooksApi extends HttpApiGroup.make("incomingWebhooks")
  .add(
    HttpApiEndpoint.get(
      "list",
      "/organizations/:organizationId/incoming-webhooks",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: Schema.Array(IncomingWebhook),
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "get",
      "/organizations/:organizationId/incoming-webhooks/:webhookId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          IncomingWebhookNotFoundError,
          RateLimitedError,
        ],
        params: webhookParams,
        success: IncomingWebhook,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "create",
      "/organizations/:organizationId/incoming-webhooks",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          IncomingWebhookMappingRequiredError,
          ListNotFoundError,
          TagNotFoundError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: CreateIncomingWebhookInput,
        success: IncomingWebhook.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "update",
      "/organizations/:organizationId/incoming-webhooks/:webhookId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          IncomingWebhookNotFoundError,
          IncomingWebhookMappingRequiredError,
          ListNotFoundError,
          TagNotFoundError,
          RateLimitedError,
        ],
        params: webhookParams,
        payload: UpdateIncomingWebhookInput,
        success: IncomingWebhook,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "rotateSecret",
      "/organizations/:organizationId/incoming-webhooks/:webhookId/rotate-secret",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          IncomingWebhookNotFoundError,
          RateLimitedError,
        ],
        params: webhookParams,
        payload: RotateIncomingWebhookSecretInput,
        success: IncomingWebhook,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "remove",
      "/organizations/:organizationId/incoming-webhooks/:webhookId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          IncomingWebhookNotFoundError,
          RateLimitedError,
        ],
        params: webhookParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "listSamples",
      "/organizations/:organizationId/incoming-webhooks/:webhookId/samples",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          IncomingWebhookNotFoundError,
          RateLimitedError,
        ],
        params: webhookParams,
        success: Schema.Array(IncomingWebhookSample),
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "listDeliveries",
      "/organizations/:organizationId/incoming-webhooks/:webhookId/deliveries",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          IncomingWebhookNotFoundError,
          RateLimitedError,
        ],
        params: webhookParams,
        success: Schema.Array(IncomingWebhookDelivery),
      }
    )
  ) {}
