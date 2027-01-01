import {
  AddressVerificationIntegration,
  AiCompleteInput,
  AiCompleteResponse,
  AiWritingIntegrationStatus,
  ConnectAddressVerificationInput,
  SaveAiWritingIntegrationInput,
  TestAiWritingIntegrationInput,
  TestAiWritingIntegrationResult,
  UpdateAddressVerificationInput,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  AddressVerificationUnavailableError,
  AiWritingNotConfiguredError,
  AiWritingUnavailableError,
  AiWritingUrlBlockedError,
  BillingAccountReadOnlyError,
  CredentialsRequiredError,
  InsufficientRoleError,
  IntegrationNotFoundError,
  InvalidIntegrationApiKeyError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  RateLimitedError,
  SignInRequiredError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

/**
 * Customer-owned third-party Integrations for an Organization, including
 * address verification (ZeroBounce, MillionVerifier, Bouncer) and the optional
 * AI writing assistant (OpenRouter, OpenAI-compatible/Gateway, OpenAI, Gemini,
 * Anthropic). All endpoints are session-only: members may read status and
 * invoke AI completions when enabled; admins and owners manage credentials and
 * settings. API keys are strictly write-only and never returned.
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
          OrganizationTwoFactorRequiredError,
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
          OrganizationTwoFactorRequiredError,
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
          OrganizationTwoFactorRequiredError,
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
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          IntegrationNotFoundError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "getAiWriting",
      "/organizations/:organizationId/integrations/ai-writing",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: AiWritingIntegrationStatus,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "saveAiWriting",
      "/organizations/:organizationId/integrations/ai-writing",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          CredentialsRequiredError,
          InvalidIntegrationApiKeyError,
          AiWritingUrlBlockedError,
          AiWritingUnavailableError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: SaveAiWritingIntegrationInput,
        success: AiWritingIntegrationStatus,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "testAiWriting",
      "/organizations/:organizationId/integrations/ai-writing/test",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          CredentialsRequiredError,
          AiWritingNotConfiguredError,
          InvalidIntegrationApiKeyError,
          AiWritingUrlBlockedError,
          AiWritingUnavailableError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: TestAiWritingIntegrationInput,
        success: TestAiWritingIntegrationResult,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "removeAiWriting",
      "/organizations/:organizationId/integrations/ai-writing",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          AiWritingNotConfiguredError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "completeAiWriting",
      "/organizations/:organizationId/ai/complete",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          BillingAccountReadOnlyError,
          AiWritingNotConfiguredError,
          InvalidIntegrationApiKeyError,
          AiWritingUrlBlockedError,
          AiWritingUnavailableError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: AiCompleteInput,
        success: AiCompleteResponse,
      }
    )
  ) {}
