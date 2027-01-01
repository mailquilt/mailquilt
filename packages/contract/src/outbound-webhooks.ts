import {
  CreatedOutboundWebhook,
  CreateOutboundWebhookInput,
  OutboundWebhook,
  OutboundWebhookDelivery,
  OutboundWebhookDeliveryIdSchema,
  OutboundWebhookDeliveryPage,
  OutboundWebhookDeliveryStatusSchema,
  OutboundWebhookIdSchema,
  UpdateOutboundWebhookInput,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  InsufficientRoleError,
  InsufficientScopeError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  OutboundWebhookDeliveryNotFoundError,
  OutboundWebhookDeliveryNotRetryableError,
  OutboundWebhookLimitReachedError,
  OutboundWebhookNotFoundError,
  OutboundWebhookUrlBlockedError,
  RateLimitedError,
  SignInRequiredError,
} from "./errors.ts";
import { organizationParams, singleCursorFilter } from "./params.ts";

/** Query parameters for listing Outbound Webhook deliveries (ADR 0008). */
export const OutboundWebhookDeliveriesQuery = Schema.Struct({
  after: Schema.optionalKey(OutboundWebhookDeliveryIdSchema),
  before: Schema.optionalKey(OutboundWebhookDeliveryIdSchema),
  outboundWebhookId: Schema.optionalKey(OutboundWebhookIdSchema),
  status: Schema.optionalKey(OutboundWebhookDeliveryStatusSchema),
}).check(singleCursorFilter);

const outboundWebhookParams = {
  ...organizationParams,
  outboundWebhookId: OutboundWebhookIdSchema,
};

const outboundDeliveryParams = {
  ...organizationParams,
  outboundDeliveryId: OutboundWebhookDeliveryIdSchema,
};

/**
 * Signed Outbound Webhooks (`owh_…`) and delivery attempts (`owd_…`) for an
 * Organization. Managed by owners and admins over a session or by scoped API
 * keys (`webhooks:read` / `webhooks:write`).
 */
export class OutboundWebhooksApi extends HttpApiGroup.make("outboundWebhooks")
  .add(
    HttpApiEndpoint.get(
      "list",
      "/organizations/:organizationId/outbound-webhooks",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          InsufficientScopeError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: Schema.Array(OutboundWebhook),
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "create",
      "/organizations/:organizationId/outbound-webhooks",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          OutboundWebhookLimitReachedError,
          OutboundWebhookUrlBlockedError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: CreateOutboundWebhookInput,
        success: CreatedOutboundWebhook.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "listDeliveries",
      "/organizations/:organizationId/outbound-webhooks/deliveries",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          InsufficientScopeError,
          RateLimitedError,
        ],
        params: organizationParams,
        query: OutboundWebhookDeliveriesQuery,
        success: OutboundWebhookDeliveryPage,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "retryDelivery",
      "/organizations/:organizationId/outbound-webhooks/deliveries/:outboundDeliveryId/retry",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          OutboundWebhookDeliveryNotFoundError,
          OutboundWebhookDeliveryNotRetryableError,
          RateLimitedError,
        ],
        params: outboundDeliveryParams,
        success: OutboundWebhookDelivery,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "get",
      "/organizations/:organizationId/outbound-webhooks/:outboundWebhookId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          InsufficientScopeError,
          OutboundWebhookNotFoundError,
          RateLimitedError,
        ],
        params: outboundWebhookParams,
        success: OutboundWebhook,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "update",
      "/organizations/:organizationId/outbound-webhooks/:outboundWebhookId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          OutboundWebhookNotFoundError,
          OutboundWebhookUrlBlockedError,
          RateLimitedError,
        ],
        params: outboundWebhookParams,
        payload: UpdateOutboundWebhookInput,
        success: OutboundWebhook,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "remove",
      "/organizations/:organizationId/outbound-webhooks/:outboundWebhookId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          InsufficientScopeError,
          OutboundWebhookNotFoundError,
          RateLimitedError,
        ],
        params: outboundWebhookParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "rotateSecret",
      "/organizations/:organizationId/outbound-webhooks/:outboundWebhookId/rotate-secret",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          OutboundWebhookNotFoundError,
          RateLimitedError,
        ],
        params: outboundWebhookParams,
        success: CreatedOutboundWebhook,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "test",
      "/organizations/:organizationId/outbound-webhooks/:outboundWebhookId/test",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          OutboundWebhookNotFoundError,
          RateLimitedError,
        ],
        params: outboundWebhookParams,
        success: OutboundWebhookDelivery.pipe(HttpApiSchema.status(201)),
      }
    )
  ) {}
