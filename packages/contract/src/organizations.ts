import {
  AddressCheckSettingsSchema,
  DomainName,
  Organization,
  OrganizationName,
  PostalAddress,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  InsufficientRoleError,
  OrganizationNotFoundError,
  RateLimitedError,
  RecentSignInRequiredError,
  SignInRequiredError,
  TrackingDomainUnavailableError,
} from "./errors.ts";
import { organizationParams } from "./params.ts";

/**
 * The Organizations the signed-in person belongs to. Endpoints for one
 * Organization's data name it in the path, under
 * `/organizations/:organizationId`, and answer only its members (ADR 0007).
 */
export class OrganizationsApi extends HttpApiGroup.make("organizations")
  .add(
    HttpApiEndpoint.get("list", "/organizations", {
      error: [SignInRequiredError, RateLimitedError],
      success: Schema.Array(Organization),
    })
  )
  .add(
    HttpApiEndpoint.post("create", "/organizations", {
      error: [SignInRequiredError, RateLimitedError],
      payload: Schema.Struct({ name: OrganizationName }),
      success: Organization.pipe(HttpApiSchema.status(201)),
    })
  )
  .add(
    HttpApiEndpoint.get("get", "/organizations/:organizationId", {
      error: [SignInRequiredError, OrganizationNotFoundError, RateLimitedError],
      params: organizationParams,
      success: Organization,
    })
  )
  .add(
    HttpApiEndpoint.put(
      "updatePostalAddress",
      "/organizations/:organizationId/postal-address",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientRoleError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: Schema.Struct({ postalAddress: PostalAddress }),
        success: Organization,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "updateTrackingDomain",
      "/organizations/:organizationId/tracking-domain",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientRoleError,
          TrackingDomainUnavailableError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: Schema.Struct({ trackingDomain: Schema.NullOr(DomainName) }),
        success: Organization,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "getAddressCheckSettings",
      "/organizations/:organizationId/settings/address-checks",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: AddressCheckSettingsSchema,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "updateAddressCheckSettings",
      "/organizations/:organizationId/settings/address-checks",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          InsufficientRoleError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: AddressCheckSettingsSchema,
        success: AddressCheckSettingsSchema,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete("delete", "/organizations/:organizationId", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        InsufficientRoleError,
        RecentSignInRequiredError,
        RateLimitedError,
      ],
      params: organizationParams,
      success: HttpApiSchema.NoContent,
    })
  ) {}
