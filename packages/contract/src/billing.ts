import {
  BillingAccountOrganizationsHealth,
  BillingCheckoutSession,
  BillingPortalSession,
  CreateBillingCheckoutInput,
  OrganizationBilling,
  OrganizationIdSchema,
  OrganizationSendQuota,
  SetOrganizationSendQuotaInput,
  SubmitBillingFeedbackPayload,
  UpdateBillingPlanInput,
} from "@repo/domain";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingNotConfiguredError,
  BillingPlanChangeNotAllowedError,
  BillingProviderUnavailableError,
  HighVolumeVerificationRequiredError,
  InsufficientRoleError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  RateLimitedError,
  SignInRequiredError,
  TrialExtensionNotEligibleError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

/**
 * Hosted Billing Account view and management endpoints scoped to an
 * Organization's path (ADR 0007, ADR 0028). Session-only: members may read
 * billing status, while owners manage checkout, portal sessions, and Plan
 * upgrades. Self-hosted installs return `hosted: false, billingAccount: null`
 * on read and refuse mutations with `503 BillingNotConfigured`.
 */
export class BillingApi extends HttpApiGroup.make("billing")
  .add(
    HttpApiEndpoint.get("get", "/organizations/:organizationId/billing", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        RateLimitedError,
      ],
      params: organizationParams,
      success: OrganizationBilling,
    })
  )
  .add(
    HttpApiEndpoint.post(
      "createCheckout",
      "/organizations/:organizationId/billing/checkout",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingNotConfiguredError,
          BillingPlanChangeNotAllowedError,
          BillingProviderUnavailableError,
          HighVolumeVerificationRequiredError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: CreateBillingCheckoutInput,
        success: BillingCheckoutSession,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "createPortal",
      "/organizations/:organizationId/billing/portal",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingNotConfiguredError,
          BillingPlanChangeNotAllowedError,
          BillingProviderUnavailableError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: BillingPortalSession,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "updatePlan",
      "/organizations/:organizationId/billing/plan",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingNotConfiguredError,
          BillingPlanChangeNotAllowedError,
          BillingProviderUnavailableError,
          HighVolumeVerificationRequiredError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: UpdateBillingPlanInput,
        success: OrganizationBilling,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "requestHighVolumeVerification",
      "/organizations/:organizationId/billing/high-volume-verification-request",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingNotConfiguredError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: OrganizationBilling,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "extendTrial",
      "/organizations/:organizationId/billing/extend-trial",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingNotConfiguredError,
          TrialExtensionNotEligibleError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: OrganizationBilling,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "submitFeedback",
      "/organizations/:organizationId/billing/feedback",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingNotConfiguredError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: SubmitBillingFeedbackPayload,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "organizationsHealth",
      "/organizations/:organizationId/billing/organizations-health",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingNotConfiguredError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: BillingAccountOrganizationsHealth,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "setOrganizationQuota",
      "/organizations/:organizationId/billing/organizations/:targetOrganizationId/quota",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingNotConfiguredError,
          RateLimitedError,
        ],
        params: {
          organizationId: OrganizationIdSchema,
          targetOrganizationId: OrganizationIdSchema,
        },
        payload: SetOrganizationSendQuotaInput,
        success: OrganizationSendQuota,
      }
    )
  ) {}
