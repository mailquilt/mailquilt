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

import type { CurrentOrganization } from "./current-organization.ts";
import type { CurrentUser } from "./current-user.ts";
import { checkRecentSignIn } from "./recent-sign-in.ts";
import {
  notifyOrganizationOwners,
  recordSecurityEvent,
} from "./security-events.ts";

/** Port: an Organization's members and their roles. */
export class Members extends Context.Service<
  Members,
  {
    /** Every member of the Organization, oldest first. */
    readonly list: Effect.Effect<readonly Member[], never, CurrentOrganization>;
    /** Changes a member's role; rechecks acting owner under lock and refuses to demote the last owner. */
    readonly updateRole: (
      memberId: MemberId,
      role: Role
    ) => Effect.Effect<
      Member,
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
      void,
      | MemberNotFound
      | LastOwnerRequired
      | OrganizationNotFound
      | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
  }
>()("@repo/core/Members") {}

/** Every member of the current Organization, oldest first. */
export const listMembers = Effect.gen(function* listOrganizationMembers() {
  const members = yield* Members;

  return yield* members.list;
});

/** Changes a member's role in the current Organization. */
export const updateMemberRole = (memberId: MemberId, role: Role) =>
  Effect.gen(function* changeMemberRole() {
    yield* checkRecentSignIn;
    const members = yield* Members;
    const updated = yield* members.updateRole(memberId, role);

    const detail = `Changed role of ${updated.email} to ${updated.role}.`;
    yield* recordSecurityEvent("member_role_changed", detail);
    yield* notifyOrganizationOwners({
      action: "Member role changed",
      detail,
    });

    return updated;
  });

/** Removes a member from the current Organization. */
export const removeMember = (memberId: MemberId) =>
  Effect.gen(function* removeOrganizationMember() {
    yield* checkRecentSignIn;
    const members = yield* Members;

    yield* members.remove(memberId);

    const detail = `Removed member ${memberId}.`;
    yield* recordSecurityEvent("member_removed", detail);
    yield* notifyOrganizationOwners({
      action: "Member removed",
      detail,
    });
  });
