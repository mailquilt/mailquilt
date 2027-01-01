import { Member, MemberIdSchema, RoleSchema } from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  BillingAccountReadOnlyError,
  InsufficientRoleError,
  LastOwnerRequiredError,
  MemberNotFoundError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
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
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        RateLimitedError,
      ],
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
          OrganizationTwoFactorRequiredError,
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
      "leave",
      "/organizations/:organizationId/members/me",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          LastOwnerRequiredError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: HttpApiSchema.NoContent,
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
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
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
