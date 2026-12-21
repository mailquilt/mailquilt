import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  createOrganization,
  deleteOrganization,
  getAddressCheckSettings,
  getOrganization,
  listOrganizations,
  publishTrackingDomainToCloudflare,
  updateAddressCheckSettings,
  updateOrganizationName,
  updatePostalAddress,
  updateTrackingDomain,
  verifyTrackingDomain,
} from "@repo/core";
import { HttpApiBuilder } from "effect/http-api";

import { asWritableMemberOf } from "./auth/authorize.ts";
import { signedIn } from "./auth/signed-in.ts";

/**
 * Endpoints for one Organization's data run `asMemberOf` its ID from the
 * path, which is the only way to get the `CurrentOrganization` their
 * repositories require (ADR 0007).
 */
export const OrganizationsHandlers = HttpApiBuilder.group(
  MailquiltApi,
  "organizations",
  (handlers) =>
    handlers
      .handle("list", () => signedIn(listOrganizations))
      .handle("create", ({ payload }) =>
        signedIn(createOrganization(payload.name))
      )
      .handle("get", ({ params }) =>
        getOrganization.pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("updateName", ({ params, payload }) =>
        updateOrganizationName(payload.name).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("updatePostalAddress", ({ params, payload }) =>
        updatePostalAddress(payload.postalAddress).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("updateTrackingDomain", ({ params, payload }) =>
        updateTrackingDomain(payload.trackingDomain).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("verifyTrackingDomain", ({ params }) =>
        verifyTrackingDomain.pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("publishTrackingDomainCloudflareDns", ({ params, payload }) =>
        publishTrackingDomainToCloudflare(payload).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("getAddressCheckSettings", ({ params }) =>
        getAddressCheckSettings.pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("updateAddressCheckSettings", ({ params, payload }) =>
        updateAddressCheckSettings(payload).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("delete", ({ params }) =>
        deleteOrganization.pipe(
          asWritableMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
);
