import {
  ApiKey,
  ApiKeyIdSchema,
  ApiKeyName,
  ApiKeyScopes,
  CreatedApiKey,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  ApiKeyNotFoundError,
  BillingAccountReadOnlyError,
  InsufficientRoleError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  RateLimitedError,
  RecentSignInRequiredError,
  SignInRequiredError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const apiKeyParams = {
  ...organizationParams,
  apiKeyId: ApiKeyIdSchema,
};

/**
 * Organization API keys for server-to-server access to the public API.
 * Managed by admins and owners over a signed-in session (never via an API key).
 * Creating a key requires a sign-in within the last 10 minutes, returns its
 * `mq_…` secret token once, records a security event, and alerts all owners.
 */
export class ApiKeysApi extends HttpApiGroup.make("apiKeys")
  .add(
    HttpApiEndpoint.get("list", "/organizations/:organizationId/api-keys", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientRoleError,
        RateLimitedError,
      ],
      params: organizationParams,
      success: Schema.Array(ApiKey),
    })
  )
  .add(
    HttpApiEndpoint.post("create", "/organizations/:organizationId/api-keys", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientRoleError,
        BillingAccountReadOnlyError,
        RecentSignInRequiredError,
        RateLimitedError,
      ],
      params: organizationParams,
      payload: Schema.Struct({
        name: ApiKeyName,
        scopes: ApiKeyScopes,
      }),
      success: CreatedApiKey.pipe(HttpApiSchema.status(201)),
    })
  )
  .add(
    HttpApiEndpoint.delete(
      "revoke",
      "/organizations/:organizationId/api-keys/:apiKeyId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          ApiKeyNotFoundError,
          RateLimitedError,
        ],
        params: apiKeyParams,
        success: HttpApiSchema.NoContent,
      }
    )
  ) {}
