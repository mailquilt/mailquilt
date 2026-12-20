import { Member, MemberIdSchema, RoleSchema } from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  InsufficientRoleError,
  LastOwnerRequiredError,
  MemberNotFoundError,
  OrganizationNotFoundError,
  RateLimitedError,
  RecentSignInRequiredError,
  SignInRequiredError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

const memberParams = { ...organizationParams, memberId: MemberIdSchema };

/**
 * An Organization's members and their roles. Any member can list the team;
 * only an owner can change roles or remove members, and an Organization must
 * always keep at least one owner (`LastOwnerRequired`, 409).
 */
export class MembersApi extends HttpApiGroup.make("members")
  .add(
    HttpApiEndpoint.get("list", "/organizations/:organizationId/members", {
      error: [SignInRequiredError, OrganizationNotFoundError, RateLimitedError],
      params: organizationParams,
      success: Schema.Array(Member),
    })
  )
  .add(
    HttpApiEndpoint.put(
      "updateRole",
      "/organizations/:organizationId/members/:memberId/role",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RecentSignInRequiredError,
          MemberNotFoundError,
          LastOwnerRequiredError,
          RateLimitedError,
        ],
        params: memberParams,
        payload: Schema.Struct({ role: RoleSchema }),
        success: Member,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "remove",
      "/organizations/:organizationId/members/:memberId",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RecentSignInRequiredError,
          MemberNotFoundError,
          LastOwnerRequiredError,
          RateLimitedError,
        ],
        params: memberParams,
        success: HttpApiSchema.NoContent,
      }
    )
  ) {}
