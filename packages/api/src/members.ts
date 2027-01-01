import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  asMemberOfIgnoringTwoFactor,
  leaveOrganization,
  listMembers,
  removeMember,
  updateMemberRole,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import { asWritableMemberOf } from "./auth/authorize.ts";
import { signedIn } from "./auth/signed-in.ts";

/** An Organization's members and their roles (ADR 0007). */
export const MembersHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "members",
  (handlers) =>
    handlers
      .handle("list", ({ params }) =>
        listMembers.pipe(asMemberOf(params.organizationId, "member"), signedIn)
      )
      .handle("updateRole", ({ params, payload }) =>
        updateMemberRole(params.memberId, payload.role).pipe(
          asWritableMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
      .handle("leave", ({ params }) =>
        leaveOrganization.pipe(
          asMemberOfIgnoringTwoFactor(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("remove", ({ params }) =>
        removeMember(params.memberId).pipe(
          asMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
);
