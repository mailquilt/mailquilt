import {
  Invitation,
  InvitationEmail,
  InvitationIdSchema,
  InvitationPreview,
  NewPassword,
  Organization,
  PendingInvitation,
  PersonName,
  RoleSchema,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  AccountAlreadyExistsError,
  BillingAccountReadOnlyError,
  CaptchaFailedError,
  InsufficientRoleError,
  InvitationAlreadyExistsError,
  InvitationEmailMismatchError,
  InvitationNotFoundError,
  MemberAlreadyExistsError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  OrganizationSuspendedError,
  PasswordCompromisedError,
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
 * Invitations to join an Organization. An owner lists, creates, resends and
 * revokes invitations for their Organization; creating or resending one sends
 * a signed link through the System Mailer. `preview` returns the Organization
 * name, role and expiry for a valid token without revealing personal data;
 * `acceptNewAccount` atomically creates a verified account bound to the
 * invitation's email, joins the Organization and issues a session; `accept`
 * adds a signed-in person whose email matches; and `listPending` /
 * `acceptPending` let a signed-in verified person view and accept their own
 * pending invitations in-app.
 */
export class InvitationsApi extends HttpApiGroup.make("invitations")
  .add(
    HttpApiEndpoint.get("list", "/organizations/:organizationId/invitations", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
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
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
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
          OrganizationTwoFactorRequiredError,
          OrganizationSuspendedError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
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
          OrganizationTwoFactorRequiredError,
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
      error: [InvitationNotFoundError, RateLimitedError],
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
  )
  .add(
    HttpApiEndpoint.post(
      "acceptNewAccount",
      "/invitations/accept-new-account",
      {
        error: [
          InvitationNotFoundError,
          AccountAlreadyExistsError,
          PasswordCompromisedError,
          CaptchaFailedError,
          RateLimitedError,
        ],
        payload: Schema.Struct({
          captchaToken: Schema.optionalKey(Schema.String),
          name: PersonName,
          password: Schema.RedactedFromValue(NewPassword),
          token: Schema.NonEmptyString,
          turnstileToken: Schema.optionalKey(Schema.String),
        }),
        success: Organization.pipe(HttpApiSchema.status(201)),
      }
    )
  )
  .add(
    HttpApiEndpoint.get("listPending", "/invitations/pending", {
      error: [SignInRequiredError, RateLimitedError],
      success: Schema.Array(PendingInvitation),
    })
  )
  .add(
    HttpApiEndpoint.post(
      "acceptPending",
      "/invitations/pending/:invitationId/accept",
      {
        error: [
          SignInRequiredError,
          InvitationNotFoundError,
          MemberAlreadyExistsError,
          RateLimitedError,
        ],
        params: { invitationId: InvitationIdSchema },
        success: Organization,
      }
    )
  ) {}
