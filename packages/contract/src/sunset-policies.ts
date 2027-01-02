import {
  CreatedSunsetWinBackAutomation,
  SunsetDryRunPreview,
  SunsetPolicy,
  SunsetPolicyConfigInput,
  SunsetPolicyState,
  UpdateSunsetPolicyInput,
} from "@repo/domain";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  InsufficientRoleError,
  InsufficientScopeError,
  ListNotFoundError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  RateLimitedError,
  SignInRequiredError,
  SunsetBlastRadiusConfirmationRequiredError,
  SunsetTagRequiredError,
  TagNotFoundError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

/**
 * Per-Organization Automated Sunset Policy (`sun_…`), live dry-run preview,
 * run audit history (`snr_…`), and 1-click win-back Automation starter.
 * Managed by Organization owners and admins over a session or by scoped API
 * keys (`contacts:read` / `contacts:write` / `automations:write`).
 */
export class SunsetPoliciesApi extends HttpApiGroup.make("sunsetPolicies")
  .add(
    HttpApiEndpoint.get("get", "/organizations/:organizationId/sunset-policy", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientRoleError,
        InsufficientScopeError,
        RateLimitedError,
      ],
      params: organizationParams,
      success: SunsetPolicyState,
    })
  )
  .add(
    HttpApiEndpoint.put(
      "update",
      "/organizations/:organizationId/sunset-policy",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          TagNotFoundError,
          ListNotFoundError,
          SunsetTagRequiredError,
          SunsetBlastRadiusConfirmationRequiredError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: UpdateSunsetPolicyInput,
        success: SunsetPolicy,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "preview",
      "/organizations/:organizationId/sunset-policy/preview",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          InsufficientScopeError,
          TagNotFoundError,
          ListNotFoundError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: SunsetPolicyConfigInput,
        success: SunsetDryRunPreview,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "createWinBackAutomation",
      "/organizations/:organizationId/sunset-policy/win-back-automation",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          InsufficientScopeError,
          BillingAccountReadOnlyError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: CreatedSunsetWinBackAutomation.pipe(HttpApiSchema.status(201)),
      }
    )
  ) {}
