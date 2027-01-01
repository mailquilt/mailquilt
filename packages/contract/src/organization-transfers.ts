import {
  InitiateOrganizationTransferInput,
  Organization,
  OrganizationTransfer,
  OrganizationTransferIdSchema,
  OrganizationTransferPreview,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  BillingNotConfiguredError,
  InsufficientRoleError,
  OrganizationLimitReachedError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  OrganizationSuspendedError,
  OrganizationTransferAlreadyPendingError,
  OrganizationTransferNotEligibleError,
  OrganizationTransferNotFoundError,
  OrganizationTransferTargetUnavailableError,
  RateLimitedError,
  RecentSignInRequiredError,
  SignInRequiredError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const transferParams = {
  ...organizationParams,
  transferId: OrganizationTransferIdSchema,
};

/**
 * Hosted Organization ownership transfers across Billing Accounts.
 * Source Billing Account owners initiate, inspect, and cancel pending
 * transfers; receiving Billing Account owners preview and accept transfers
 * using the 7-day signed token link delivered via the System Mailer.
 */
export class OrganizationTransfersApi extends HttpApiGroup.make(
  "organizationTransfers"
)
  .add(
    HttpApiEndpoint.get(
      "getPending",
      "/organizations/:organizationId/ownership-transfer",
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
        success: Schema.NullOr(OrganizationTransfer),
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "create",
      "/organizations/:organizationId/ownership-transfer",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          BillingNotConfiguredError,
          RecentSignInRequiredError,
          OrganizationTransferAlreadyPendingError,
          OrganizationTransferNotEligibleError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: InitiateOrganizationTransferInput,
        success: OrganizationTransfer.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "cancel",
      "/organizations/:organizationId/ownership-transfer/:transferId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingNotConfiguredError,
          OrganizationTransferNotFoundError,
          RateLimitedError,
        ],
        params: transferParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.get("preview", "/transfers/preview", {
      error: [
        SignInRequiredError,
        BillingNotConfiguredError,
        OrganizationTransferNotFoundError,
        RateLimitedError,
      ],
      query: Schema.Struct({ token: Schema.NonEmptyString }),
      success: OrganizationTransferPreview,
    })
  )
  .add(
    HttpApiEndpoint.post("accept", "/transfers/accept", {
      error: [
        SignInRequiredError,
        BillingNotConfiguredError,
        OrganizationTransferNotFoundError,
        OrganizationLimitReachedError,
        OrganizationTransferTargetUnavailableError,
        RateLimitedError,
      ],
      payload: Schema.Struct({ token: Schema.NonEmptyString }),
      success: Organization,
    })
  ) {}
