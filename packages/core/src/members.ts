import type {
  LastOwnerRequired,
  Member,
  MemberId,
  MemberNotFound,
  Role,
} from "@repo/domain";
import { Context, Effect } from "effect";

import type { CurrentOrganization } from "./current-organization.ts";

/** Port: an Organization's members and their roles. */
export class Members extends Context.Service<
  Members,
  {
    /** Every member of the Organization, oldest first. */
    readonly list: Effect.Effect<readonly Member[], never, CurrentOrganization>;
    /** Changes a member's role; refuses to demote the last owner. */
    readonly updateRole: (
      memberId: MemberId,
      role: Role
    ) => Effect.Effect<
      Member,
      MemberNotFound | LastOwnerRequired,
      CurrentOrganization
    >;
    /** Removes a member from the Organization; refuses to remove the last owner. */
    readonly remove: (
      memberId: MemberId
    ) => Effect.Effect<
      void,
      MemberNotFound | LastOwnerRequired,
      CurrentOrganization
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
    const members = yield* Members;

    return yield* members.updateRole(memberId, role);
  });

/** Removes a member from the current Organization. */
export const removeMember = (memberId: MemberId) =>
  Effect.gen(function* removeOrganizationMember() {
    const members = yield* Members;

    return yield* members.remove(memberId);
  });
