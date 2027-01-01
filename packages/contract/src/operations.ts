import {
  FailedJobsResponse,
  ProviderWebhookDelivery,
  ProviderWebhookDeliveryIdSchema,
  ProviderWebhookDeliveryPage,
  ProviderWebhookDeliveryStatusSchema,
  ProviderWebhookProviderSchema,
  RetryFailedJobInput,
  RetryFailedJobResult,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  CampaignNotFoundError,
  CampaignNotSendingError,
  DnsLookupFailedError,
  FailedJobNotRetryableError,
  InsufficientRoleError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  OrganizationSuspendedError,
  OutboundWebhookDeliveryNotFoundError,
  OutboundWebhookDeliveryNotRetryableError,
  PlanVolumeLimitReachedError,
  ProviderConnectionNotFoundError,
  ProviderWebhookDeliveryNotFoundError,
  RateLimitedError,
  RecipientSuppressedError,
  SendingDomainNotReadyError,
  SendingDomainRequiredError,
  SignInRequiredError,
  TemplateNotFoundError,
  TrackingDomainRequiredError,
  TransactionalBodyRedactedError,
  TransactionalMessageNotFailedError,
  TransactionalMessageNotFoundError,
} from "./errors.ts";
import { organizationParams, singleCursorFilter } from "./params.ts";

/** Query parameters for listing incoming Provider Webhooks (ADR 0008). */
export const IncomingWebhooksQuery = Schema.Struct({
  after: Schema.optionalKey(ProviderWebhookDeliveryIdSchema),
  before: Schema.optionalKey(ProviderWebhookDeliveryIdSchema),
  provider: Schema.optionalKey(ProviderWebhookProviderSchema),
  status: Schema.optionalKey(ProviderWebhookDeliveryStatusSchema),
}).check(singleCursorFilter);

const providerDeliveryParams = {
  ...organizationParams,
  providerDeliveryId: ProviderWebhookDeliveryIdSchema,
};

/**
 * Organization operational inspection and 1-click safe retry endpoints for
 * incoming Provider Webhooks (`pwd_…`) and failed/stalled background jobs.
 * Session-only for Organization owners and admins.
 */
export class OperationsApi extends HttpApiGroup.make("operations")
  .add(
    HttpApiEndpoint.get(
      "listIncomingWebhooks",
      "/organizations/:organizationId/operations/incoming-webhooks",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          RateLimitedError,
        ],
        params: organizationParams,
        query: IncomingWebhooksQuery,
        success: ProviderWebhookDeliveryPage,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "retryIncomingWebhook",
      "/organizations/:organizationId/operations/incoming-webhooks/:providerDeliveryId/retry",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          ProviderWebhookDeliveryNotFoundError,
          FailedJobNotRetryableError,
          RateLimitedError,
        ],
        params: providerDeliveryParams,
        success: ProviderWebhookDelivery,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "listFailedJobs",
      "/organizations/:organizationId/operations/failed-jobs",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: FailedJobsResponse,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "retryFailedJob",
      "/organizations/:organizationId/operations/failed-jobs/retry",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          OrganizationSuspendedError,
          PlanVolumeLimitReachedError,
          CampaignNotFoundError,
          CampaignNotSendingError,
          SendingDomainRequiredError,
          SendingDomainNotReadyError,
          DnsLookupFailedError,
          ProviderConnectionNotFoundError,
          TemplateNotFoundError,
          TrackingDomainRequiredError,
          RecipientSuppressedError,
          TransactionalMessageNotFoundError,
          TransactionalMessageNotFailedError,
          TransactionalBodyRedactedError,
          OutboundWebhookDeliveryNotFoundError,
          OutboundWebhookDeliveryNotRetryableError,
          ProviderWebhookDeliveryNotFoundError,
          FailedJobNotRetryableError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: RetryFailedJobInput,
        success: RetryFailedJobResult,
      }
    )
  ) {}
