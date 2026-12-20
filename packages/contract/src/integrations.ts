import {
  AddressVerificationIntegration,
  ConnectAddressVerificationInput,
  UpdateAddressVerificationInput,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  AddressVerificationUnavailableError,
  BillingAccountReadOnlyError,
  InsufficientRoleError,
  IntegrationNotFoundError,
  InvalidIntegrationApiKeyError,
  OrganizationNotFoundError,
  RateLimitedError,
  SignInRequiredError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

/**
 * Customer-owned third-party Integrations for an Organization, starting with
 * BYO address verification (ZeroBounce, MillionVerifier, Bouncer). All
 * endpoints are session-only: members may read status and policies; admins and
 * owners manage credentials and settings. API keys are strictly write-only and
 * never returned.
 */
export class IntegrationsApi extends HttpApiGroup.make("integrations")
  .add(
    HttpApiEndpoint.get(
      "getAddressVerification",
      "/organizations/:organizationId/integrations/address-verification",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: Schema.NullOr(AddressVerificationIntegration),
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "connectAddressVerification",
      "/organizations/:organizationId/integrations/address-verification",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          InvalidIntegrationApiKeyError,
          AddressVerificationUnavailableError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: ConnectAddressVerificationInput,
        success: AddressVerificationIntegration,
      }
    )
  )
  .add(
    HttpApiEndpoint.patch(
      "updateAddressVerification",
      "/organizations/:organizationId/integrations/address-verification",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          IntegrationNotFoundError,
          InvalidIntegrationApiKeyError,
          AddressVerificationUnavailableError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: UpdateAddressVerificationInput,
        success: AddressVerificationIntegration,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "disconnectAddressVerification",
      "/organizations/:organizationId/integrations/address-verification",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          IntegrationNotFoundError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: HttpApiSchema.NoContent,
      }
    )
  ) {}
