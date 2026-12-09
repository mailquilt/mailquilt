import {
  Invitation,
  InvitationEmail,
  InvitationIdSchema,
  InvitationPreview,
  Organization,
  RoleSchema,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  InsufficientRoleError,
  InvitationAlreadyExistsError,
  InvitationEmailMismatchError,
  InvitationNotFoundError,
  MemberAlreadyExistsError,
  OrganizationNotFoundError,
  OrganizationSuspendedError,
  RateLimitedError,
  RecentSignInRequiredError,
  SignInRequiredError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const invitationParams = {
  ...organizationParams,
  invitationId: InvitationIdSchema,
};

/**
 * Invitations to join an Organization. An owner lists, creates and revokes
 * invitations for their Organization; creating one sends a signed link
 * through the System Mailer. `preview` returns the Organization name, role
 * and expiry for a valid token without revealing personal data; `accept`
 * adds the signed-in person to the Organization when their email matches.
 */
export class InvitationsApi extends HttpApiGroup.make("invitations")
  .add(
    HttpApiEndpoint.get("list", "/organizations/:organizationId/invitations", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        InsufficientRoleError,
        RateLimitedError,
      ],
      params: organizationParams,
      success: Schema.Array(Invitation),
    })
  )
  .add(
    HttpApiEndpoint.post(
      "create",
      "/organizations/:organizationId/invitations",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationSuspendedError,
          InsufficientRoleError,
          RecentSignInRequiredError,
          MemberAlreadyExistsError,
          InvitationAlreadyExistsError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: Schema.Struct({
          email: InvitationEmail,
          role: RoleSchema,
        }),
        success: Invitation.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "resend",
      "/organizations/:organizationId/invitations/:invitationId/resend",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationSuspendedError,
          InsufficientRoleError,
          RecentSignInRequiredError,
          InvitationNotFoundError,
          MemberAlreadyExistsError,
          RateLimitedError,
        ],
        params: invitationParams,
        success: Invitation.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "revoke",
      "/organizations/:organizationId/invitations/:invitationId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientRoleError,
          InvitationNotFoundError,
          RateLimitedError,
        ],
        params: invitationParams,
        success: HttpApiSchema.NoContent,
      }
    )
  )
  .add(
    HttpApiEndpoint.get("preview", "/invitations/preview", {
      error: InvitationNotFoundError,
      query: Schema.Struct({ token: Schema.NonEmptyString }),
      success: InvitationPreview,
    })
  )
  .add(
    HttpApiEndpoint.post("accept", "/invitations/accept", {
      error: [
        SignInRequiredError,
        InvitationNotFoundError,
        InvitationEmailMismatchError,
        MemberAlreadyExistsError,
        RateLimitedError,
      ],
      payload: Schema.Struct({ token: Schema.NonEmptyString }),
      success: Organization,
    })
  ) {}
