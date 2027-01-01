import type {
  AccountAlreadyExists,
  InsufficientRole,
  Invitation,
  InvitationAlreadyExists,
  InvitationEmailMismatch,
  InvitationId,
  InvitationPreview,
  MemberAlreadyExists,
  Organization,
  OrganizationNotFound,
  PendingInvitation,
  Role,
  UserId,
} from "@repo/domain";
import {
  CaptchaFailed,
  INVITATION_LIFETIME_DAYS,
  INVITATION_SEND_LIMIT,
  INVITATION_SIGN_UP_LIMIT,
  InvitationIdSchema,
  InvitationNotFound,
  PasswordCompromised,
} from "@repo/domain";
import { Context, DateTime, Duration, Effect, Option, Schema } from "effect";

import { Captcha } from "../account/captcha.ts";
import { CurrentUser } from "../account/current-user.ts";
import { PasswordBreachChecker } from "../account/password-breach-check.ts";
import { checkRecentSignIn } from "../account/recent-sign-in.ts";
import { DeploymentMode, PublicUrl } from "../instance/instance-config.ts";
import { sendInvitationEmail } from "../instance/system-mailer.ts";
import { captureTelemetry } from "../observability/telemetry-port.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import { currentOrganizationId } from "./current-organization.ts";
import type { CurrentOrganization } from "./current-organization.ts";
import { requireOrganizationNotSuspended } from "./organizations.ts";
import {
  notifyOrganizationOwners,
  recordSecurityEvent,
  withSecurityEventTransaction,
} from "./security-events.ts";

const decodeInvitationId = Schema.decodeUnknownEffect(InvitationIdSchema);

const INVITATION_SEND_RULE = {
  max: INVITATION_SEND_LIMIT.max,
  window: Duration.minutes(INVITATION_SEND_LIMIT.minutes),
};

const INVITATION_SIGN_UP_RULE = {
  max: INVITATION_SIGN_UP_LIMIT.max,
  window: Duration.minutes(INVITATION_SIGN_UP_LIMIT.minutes),
};

/** Port: invitations to join an Organization. */
export class Invitations extends Context.Service<
  Invitations,
  {
    /** Pending (unaccepted, unrevoked, unexpired) invitations for the Organization, newest first. */
    readonly list: Effect.Effect<
      readonly Invitation[],
      never,
      CurrentOrganization
    >;
    /** Creates a pending invitation; rechecks acting owner under lock and refuses if the email is already a member or has an active invitation. */
    readonly create: (input: {
      readonly email: string;
      readonly role: Role;
      readonly invitedBy: UserId;
      readonly expiresAt: DateTime.Utc;
    }) => Effect.Effect<
      {
        readonly invitation: Invitation;
        readonly organizationName: string;
      },
      | MemberAlreadyExists
      | InvitationAlreadyExists
      | OrganizationNotFound
      | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Atomically revokes a pending invitation and creates a replacement with a fresh expiry, rechecking acting owner under lock. */
    readonly resend: (input: {
      readonly invitationId: InvitationId;
      readonly invitedBy: UserId;
      readonly expiresAt: DateTime.Utc;
    }) => Effect.Effect<
      {
        readonly invitation: Invitation;
        readonly organizationName: string;
      },
      | InvitationNotFound
      | MemberAlreadyExists
      | OrganizationNotFound
      | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Revokes a pending invitation in the Organization, rechecking acting owner under lock. */
    readonly revoke: (
      invitationId: InvitationId
    ) => Effect.Effect<
      { readonly email: string },
      InvitationNotFound | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Public summary of a pending, unexpired invitation. */
    readonly preview: (
      invitationId: InvitationId
    ) => Effect.Effect<InvitationPreview, InvitationNotFound>;
    /** Accepts a pending, unexpired invitation for `userId`, checking their email matches. */
    readonly accept: (
      invitationId: InvitationId,
      userId: UserId
    ) => Effect.Effect<
      Organization,
      InvitationNotFound | InvitationEmailMismatch | MemberAlreadyExists
    >;
    /** Checks that an invitation is pending and its email is claimable by a new account (before HIBP or password hashing). */
    readonly verifyForNewAccount: (
      invitationId: InvitationId
    ) => Effect.Effect<void, InvitationNotFound | AccountAlreadyExists>;
    /** Atomically creates a verified account for the invited email, joins the Organization, and marks the invitation accepted. */
    readonly acceptWithNewAccount: (input: {
      readonly invitationId: InvitationId;
      readonly name: string;
      readonly passwordHash: string;
    }) => Effect.Effect<
      {
        readonly email: string;
        readonly organization: Organization;
        readonly userId: UserId;
      },
      InvitationNotFound | AccountAlreadyExists
    >;
    /** Pending, unexpired invitations addressed to `userId`'s verified email for Organizations they haven't joined yet. */
    readonly listPendingForUser: (
      userId: UserId
    ) => Effect.Effect<readonly PendingInvitation[]>;
    /** Accepts a pending, unexpired invitation addressed to `userId`'s verified email. */
    readonly acceptPendingForUser: (
      invitationId: InvitationId,
      userId: UserId
    ) => Effect.Effect<Organization, InvitationNotFound | MemberAlreadyExists>;
    /** Whether `email` has at least one pending, unexpired invitation to any Organization. */
    readonly hasPendingForEmail: (email: string) => Effect.Effect<boolean>;
  }
>()("@repo/core/Invitations") {}

const verifyInvitationToken = (token: string) =>
  Effect.gen(function* verifyToken() {
    const tokens = yield* SignedTokens;

    const payload = yield* tokens
      .verify("invitation", token)
      .pipe(Effect.mapError(() => new InvitationNotFound()));

    return yield* decodeInvitationId(payload).pipe(
      Effect.mapError(() => new InvitationNotFound())
    );
  });

/** Pending invitations for the current Organization, newest first. */
export const listInvitations = Effect.gen(
  function* listOrganizationInvitations() {
    const invitations = yield* Invitations;

    return yield* invitations.list;
  }
);

/** Invites a person by email with `role` and sends their link through the System Mailer. */
export const inviteMember = (email: string, role: Role) =>
  Effect.gen(function* inviteOrganizationMember() {
    yield* requireOrganizationNotSuspended;
    yield* checkRecentSignIn;
    const user = yield* CurrentUser;
    yield* consumeRateLimit(`invitation:user:${user.id}`, INVITATION_SEND_RULE);
    const invitations = yield* Invitations;
    const tokens = yield* SignedTokens;
    const publicUrl = yield* PublicUrl;
    const now = yield* DateTime.now;
    const expiresAt = DateTime.add(now, { days: INVITATION_LIFETIME_DAYS });

    const { detail, invitation, organizationName } =
      yield* withSecurityEventTransaction(
        Effect.gen(function* createAndRecordInvitation() {
          const created = yield* invitations.create({
            email,
            expiresAt,
            invitedBy: user.id,
            role,
          });

          const summary = `Invited ${created.invitation.email} with role ${created.invitation.role}.`;
          yield* recordSecurityEvent("member_invited", summary);

          return {
            detail: summary,
            invitation: created.invitation,
            organizationName: created.organizationName,
          };
        })
      );

    const token = yield* tokens.sign("invitation", invitation.id, {
      expiresAt: invitation.expiresAt,
    });

    const url = `${publicUrl.origin}/invitations/accept?token=${encodeURIComponent(token)}`;

    yield* sendInvitationEmail({
      organizationName,
      role: invitation.role,
      to: invitation.email,
      url,
    });

    yield* notifyOrganizationOwners({
      action: "Member invited",
      detail,
    });

    const organizationId = yield* currentOrganizationId;

    yield* captureTelemetry({
      event: "member_invited",
      organizationId,
      properties: { role: invitation.role },
    });

    return invitation;
  });

/** Atomically replaces a pending invitation with a fresh link and sends it through the System Mailer. */
export const resendInvitation = (invitationId: InvitationId) =>
  Effect.gen(function* resendOrganizationInvitation() {
    yield* requireOrganizationNotSuspended;
    yield* checkRecentSignIn;
    const user = yield* CurrentUser;
    yield* consumeRateLimit(`invitation:user:${user.id}`, INVITATION_SEND_RULE);
    const invitations = yield* Invitations;
    const tokens = yield* SignedTokens;
    const publicUrl = yield* PublicUrl;
    const now = yield* DateTime.now;
    const expiresAt = DateTime.add(now, { days: INVITATION_LIFETIME_DAYS });

    const { detail, invitation, organizationName } =
      yield* withSecurityEventTransaction(
        Effect.gen(function* resendAndRecordInvitation() {
          const replaced = yield* invitations.resend({
            expiresAt,
            invitationId,
            invitedBy: user.id,
          });

          const summary = `Resent invitation to ${replaced.invitation.email} with role ${replaced.invitation.role}.`;
          yield* recordSecurityEvent("member_invited", summary);

          return {
            detail: summary,
            invitation: replaced.invitation,
            organizationName: replaced.organizationName,
          };
        })
      );

    const token = yield* tokens.sign("invitation", invitation.id, {
      expiresAt: invitation.expiresAt,
    });

    const url = `${publicUrl.origin}/invitations/accept?token=${encodeURIComponent(token)}`;

    yield* sendInvitationEmail({
      organizationName,
      role: invitation.role,
      to: invitation.email,
      url,
    });

    yield* notifyOrganizationOwners({
      action: "Member invited",
      detail,
    });

    return invitation;
  });

/** Revokes a pending invitation in the current Organization. */
export const revokeInvitation = (invitationId: InvitationId) =>
  Effect.gen(function* revokeOrganizationInvitation() {
    const invitations = yield* Invitations;

    yield* withSecurityEventTransaction(
      Effect.gen(function* revokeAndRecordInvitation() {
        const revoked = yield* invitations.revoke(invitationId);
        yield* recordSecurityEvent(
          "invitation_revoked",
          `Revoked invitation to ${revoked.email}.`
        );
      })
    );
  });

/** Public summary of a pending invitation from its signed token. */
export const previewInvitation = (token: string) =>
  Effect.gen(function* previewInvitationByToken() {
    const invitationId = yield* verifyInvitationToken(token);
    const invitations = yield* Invitations;

    return yield* invitations.preview(invitationId);
  });

/** Accepts a pending invitation for the signed-in user. */
export const acceptInvitation = (token: string) =>
  Effect.gen(function* acceptInvitationByToken() {
    const user = yield* CurrentUser;
    const invitationId = yield* verifyInvitationToken(token);
    const invitations = yield* Invitations;

    const organization = yield* invitations.accept(invitationId, user.id);

    yield* captureTelemetry({
      event: "member_joined",
      organizationId: organization.id,
      properties: { role: organization.role },
    });

    return organization;
  });

/** Validates rate limit, hosted captcha, invitation token, pending status, and password breach status before hashing. */
export const verifyInvitationForSignUp = (input: {
  readonly clientIp: string | null;
  readonly password: string;
  readonly token: string;
  readonly turnstileToken: string;
}) =>
  Effect.gen(function* verifyForSignUp() {
    const ipKey = input.clientIp?.trim() || "unknown";

    yield* consumeRateLimit(
      `invitation:accept-new-account:ip:${ipKey}`,
      INVITATION_SIGN_UP_RULE
    );

    const { hosted } = yield* DeploymentMode;

    if (hosted) {
      const captcha = yield* Captcha;
      const publicUrl = yield* PublicUrl;

      const verified = yield* captcha.verify({
        expectedHostname: new URL(publicUrl.origin).hostname,
        honeypot: "",
        remoteIp: input.clientIp,
        token: input.turnstileToken,
      });

      if (!verified) {
        return yield* new CaptchaFailed();
      }
    }

    const invitationId = yield* verifyInvitationToken(input.token);
    const invitations = yield* Invitations;

    yield* invitations.verifyForNewAccount(invitationId);

    const breachChecker = yield* PasswordBreachChecker;

    if (yield* breachChecker.isCompromised(input.password)) {
      return yield* new PasswordCompromised();
    }

    return invitationId;
  });

/** Creates a verified account bound to the invitation's email and joins its Organization atomically. */
export const acceptInvitationWithNewAccount = (input: {
  readonly invitationId: InvitationId;
  readonly name: string;
  readonly passwordHash: string;
}) =>
  Effect.gen(function* acceptWithNewAccount() {
    const invitations = yield* Invitations;

    const accepted = yield* invitations.acceptWithNewAccount(input);
    const deployment = yield* Effect.serviceOption(DeploymentMode);
    const hosted = Option.isSome(deployment) && deployment.value.hosted;

    yield* captureTelemetry({
      event: "account_signed_up",
      properties: {
        auth_method: "password",
        via_invitation: true,
      },
      userId: hosted ? accepted.userId : undefined,
    });

    yield* captureTelemetry({
      event: "member_joined",
      organizationId: accepted.organization.id,
      properties: { role: accepted.organization.role },
    });

    return accepted;
  });

/** Pending invitations addressed to the signed-in user's verified email. */
export const listPendingInvitations = Effect.gen(
  function* listUserPendingInvitations() {
    const user = yield* CurrentUser;
    const invitations = yield* Invitations;

    return yield* invitations.listPendingForUser(user.id);
  }
);

/** Accepts one of the signed-in user's pending invitations by ID. */
export const acceptPendingInvitation = (invitationId: InvitationId) =>
  Effect.gen(function* acceptUserPendingInvitation() {
    const user = yield* CurrentUser;
    const invitations = yield* Invitations;

    const organization = yield* invitations.acceptPendingForUser(
      invitationId,
      user.id
    );

    yield* captureTelemetry({
      event: "member_joined",
      organizationId: organization.id,
      properties: { role: organization.role },
    });

    return organization;
  });

/** Whether `email` has a pending, unexpired invitation (allows sign-up on invite-only installs). */
export const hasPendingInvitationForEmail = (email: string) =>
  Effect.gen(function* checkPendingInvitation() {
    const invitations = yield* Invitations;

    return yield* invitations.hasPendingForEmail(email);
  });
