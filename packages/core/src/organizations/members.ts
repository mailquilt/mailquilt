import type {
  InsufficientRole,
  LastOwnerRequired,
  Member,
  MemberId,
  MemberNotFound,
  OrganizationNotFound,
  Role,
} from "@repo/domain";
import { Context, Effect } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { checkRecentSignIn } from "../account/recent-sign-in.ts";
import { sendSecurityAlertEmail } from "../instance/system-mailer.ts";
import type { CurrentOrganization } from "./current-organization.ts";
import { Organizations } from "./organizations.ts";
import {
  recordSecurityEvent,
  withSecurityEventTransaction,
} from "./security-events.ts";

/** Port: an Organization's members and their roles. */
export class Members extends Context.Service<
  Members,
  {
    /** Every member of the Organization, oldest first. */
    readonly list: Effect.Effect<readonly Member[], never, CurrentOrganization>;
    /** Changes a member's role; rechecks acting owner under lock, refuses to demote the last owner, and reports whether the role changed. */
    readonly updateRole: (
      memberId: MemberId,
      role: Role
    ) => Effect.Effect<
      {
        readonly changed: boolean;
        readonly member: Member;
        readonly previousRole: Role;
      },
      | MemberNotFound
      | LastOwnerRequired
      | OrganizationNotFound
      | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Removes a member from the Organization; rechecks acting owner under lock and refuses to remove the last owner. */
    readonly remove: (
      memberId: MemberId
    ) => Effect.Effect<
      { readonly email: string },
      | MemberNotFound
      | LastOwnerRequired
      | OrganizationNotFound
      | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Removes the signed-in user's own membership; refuses if they are the last owner or hosted billing owner. */
    readonly leave?: Effect.Effect<
      { readonly email: string },
      LastOwnerRequired | OrganizationNotFound,
      CurrentOrganization | CurrentUser
    >;
  }
>()("@repo/core/Members") {}

/** Every member of the current Organization, oldest first. */
export const listMembers = Effect.gen(function* listOrganizationMembers() {
  const members = yield* Members;

  return yield* members.list;
});

const sendOwnerAlerts = (input: {
  readonly action: string;
  readonly detail: string;
  readonly organizationName: string;
  readonly ownerEmails: readonly string[];
}) =>
  Effect.gen(function* sendMemberOwnerAlerts() {
    const user = yield* CurrentUser;
    const recipients = new Set<string>();

    for (const email of input.ownerEmails) {
      const normalized = email.trim().toLowerCase();

      if (!recipients.has(normalized)) {
        recipients.add(normalized);
        yield* sendSecurityAlertEmail({
          action: input.action,
          actorEmail: user.email,
          detail: input.detail,
          organizationName: input.organizationName,
          to: email,
        });
      }
    }
  });

/** Changes a member's role in the current Organization. */
export const updateMemberRole = (memberId: MemberId, role: Role) =>
  Effect.gen(function* changeMemberRole() {
    yield* checkRecentSignIn;
    const members = yield* Members;
    const organizations = yield* Organizations;

    const { changed, detail, organizationName, ownerEmails, updated } =
      yield* withSecurityEventTransaction(
        Effect.gen(function* updateRoleAndRecord() {
          const {
            changed: roleChanged,
            member: saved,
            previousRole,
          } = yield* members.updateRole(memberId, role);

          if (!roleChanged) {
            const emptyRecipients: readonly string[] = [];

            return {
              changed: false as const,
              detail: "",
              organizationName: "",
              ownerEmails: emptyRecipients,
              updated: saved,
            };
          }

          const summary = `Changed role of ${saved.email} to ${saved.role}.`;
          yield* recordSecurityEvent("member_role_changed", summary);

          const after = yield* organizations.ownerEmails;

          const recipients =
            previousRole === "owner"
              ? [...after.ownerEmails, saved.email]
              : after.ownerEmails;

          return {
            changed: true as const,
            detail: summary,
            organizationName: after.organizationName,
            ownerEmails: recipients,
            updated: saved,
          };
        })
      );

    if (changed) {
      yield* sendOwnerAlerts({
        action: "Member role changed",
        detail,
        organizationName,
        ownerEmails,
      });
    }

    return updated;
  });

/** Removes a member from the current Organization. */
export const removeMember = (memberId: MemberId) =>
  Effect.gen(function* removeOrganizationMember() {
    yield* checkRecentSignIn;
    const members = yield* Members;
    const organizations = yield* Organizations;

    const { detail, organizationName, ownerEmails } =
      yield* withSecurityEventTransaction(
        Effect.gen(function* removeAndRecord() {
          const before = yield* organizations.ownerEmails;
          const removed = yield* members.remove(memberId);
          const summary = `Removed member ${removed.email}.`;
          yield* recordSecurityEvent("member_removed", summary);

          return {
            detail: summary,
            organizationName: before.organizationName,
            ownerEmails: before.ownerEmails,
          };
        })
      );

    yield* sendOwnerAlerts({
      action: "Member removed",
      detail,
      organizationName,
      ownerEmails,
    });
  });

/**
 * Lets the signed-in member leave the current Organization without requiring
 * recent sign-in or enrolled 2FA, while still refusing to remove the last
 * owner or hosted Billing Account owner.
 */
export const leaveOrganization = Effect.gen(
  function* leaveCurrentOrganization() {
    const members = yield* Members;
    const organizations = yield* Organizations;

    if (members.leave === undefined) {
      return yield* Effect.die(new Error("Members.leave is not implemented"));
    }

    const leaveMember = members.leave;

    const { detail, organizationName, ownerEmails } =
      yield* withSecurityEventTransaction(
        Effect.gen(function* leaveAndRecord() {
          const before = yield* organizations.ownerEmails;
          const removed = yield* leaveMember;
          const summary = `Member ${removed.email} left the organization.`;
          yield* recordSecurityEvent("member_removed", summary);

          return {
            detail: summary,
            organizationName: before.organizationName,
            ownerEmails: before.ownerEmails,
          };
        })
      );

    yield* sendOwnerAlerts({
      action: "Member left organization",
      detail,
      organizationName,
      ownerEmails,
    });
  }
);
