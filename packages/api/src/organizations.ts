import { MailquiltApi } from "@repo/contract";
import {
  asMemberOf,
  completeTrackingDomainConnect,
  createOrganization,
  deleteOrganization,
  getAddressCheckSettings,
  getConsentManagerSecretStatus,
  getOrganization,
  getOrganizationTwoFactorPolicy,
  getPublicPagesDomainStatus,
  getSidebarCounts,
  getTrackingDomainConnect,
  listOrganizations,
  publishPublicPagesDomainToCloudflare,
  publishTrackingDomainToCloudflare,
  removePublicPagesDomain,
  requireBillingAccountWritable,
  rotateConsentManagerSecret,
  startTrackingDomainConnect,
  updateAddressCheckSettings,
  updateBrandKit,
  updateOnboardingGoal,
  updateOrganizationName,
  updateOrganizationTwoFactorPolicy,
  updatePostalAddress,
  updatePreferenceCenterSettings,
  updatePublicArchiveSettings,
  updatePublicPagesDomain,
  updateRecipientSettings,
  updateTrackingDomain,
  updateTrackingPrivacyProfile,
  updateTransactionalSettings,
  verifyPublicPagesDomain,
  verifyTrackingDomain,
} from "@repo/core";
import { CLOUDFLARE_DNS_PUSH_LIMIT, DOMAIN_CONNECT_LIMIT } from "@repo/domain";
import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { asWritableMemberOf } from "./auth/authorize.ts";
import { attachRateLimitHeaders } from "./auth/rate-limit-headers.ts";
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
        signedIn(
          createOrganization(
            payload.name,
            payload.onboardingGoal,
            payload.acquisitionAttribution
          )
        )
      )
      .handle("get", ({ params }) =>
        getOrganization.pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("sidebarCounts", ({ params }) =>
        getSidebarCounts.pipe(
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
      .handle("updateOnboardingGoal", ({ params, payload }) =>
        updateOnboardingGoal(payload.onboardingGoal).pipe(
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
      .handle("updateRecipientSettings", ({ params, payload }) =>
        updateRecipientSettings(payload).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("updateTransactionalSettings", ({ params, payload }) =>
        updateTransactionalSettings(payload).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("updatePreferenceCenterSettings", ({ params, payload }) =>
        updatePreferenceCenterSettings(payload).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("updateBrandKit", ({ params, payload }) =>
        updateBrandKit(payload.brandKit).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("updateArchiveSettings", ({ params, payload }) => {
        if (payload.enabled) {
          return updatePublicArchiveSettings(payload).pipe(
            asWritableMemberOf(params.organizationId, "admin"),
            signedIn
          );
        }

        return Effect.gen(function* disablePublicArchive() {
          const existing = yield* getOrganization;

          const normalizedSlug =
            payload.slug === null ? null : payload.slug.toLowerCase();

          const mutatesMetadata =
            normalizedSlug !== existing.publicArchiveSlug ||
            payload.title !== existing.publicArchiveTitle ||
            payload.description !== existing.publicArchiveDescription;

          if (mutatesMetadata) {
            yield* requireBillingAccountWritable;
          }

          return yield* updatePublicArchiveSettings(payload);
        }).pipe(asMemberOf(params.organizationId, "admin"), signedIn);
      })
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
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: CLOUDFLARE_DNS_PUSH_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("getTrackingDomainConnect", ({ params }) =>
        getTrackingDomainConnect.pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: DOMAIN_CONNECT_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("startTrackingDomainConnect", ({ params }) =>
        startTrackingDomainConnect.pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: DOMAIN_CONNECT_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("completeTrackingDomainConnect", ({ params, payload }) =>
        completeTrackingDomainConnect(payload.state).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: DOMAIN_CONNECT_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("getPublicPagesDomain", ({ params }) =>
        getPublicPagesDomainStatus.pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("updatePublicPagesDomain", ({ params, payload }) => {
        if (payload.publicPagesDomain === null) {
          return updatePublicPagesDomain(null).pipe(
            asMemberOf(params.organizationId, "admin"),
            signedIn
          );
        }

        return updatePublicPagesDomain(payload.publicPagesDomain).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        );
      })
      .handle("removePublicPagesDomain", ({ params }) =>
        removePublicPagesDomain.pipe(
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("verifyPublicPagesDomain", ({ params }) =>
        verifyPublicPagesDomain.pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("publishPublicPagesDomainCloudflareDns", ({ params, payload }) =>
        publishPublicPagesDomainToCloudflare(payload).pipe(
          Effect.tapErrorTag("RateLimited", ({ retryAfterSeconds }) =>
            attachRateLimitHeaders({
              limit: CLOUDFLARE_DNS_PUSH_LIMIT.max,
              remaining: 0,
              resetSeconds: retryAfterSeconds,
              retryAfterSeconds,
            })
          ),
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
      .handle("getTwoFactorPolicy", ({ params }) =>
        getOrganizationTwoFactorPolicy.pipe(
          asMemberOf(params.organizationId, "member"),
          signedIn
        )
      )
      .handle("updateTwoFactorPolicy", ({ params, payload }) =>
        updateOrganizationTwoFactorPolicy(payload.requireTwoFactor).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("updateTrackingPrivacyProfile", ({ params, payload }) =>
        updateTrackingPrivacyProfile(payload.trackingPrivacyProfile).pipe(
          asWritableMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("getConsentManagerSecret", ({ params }) =>
        getConsentManagerSecretStatus.pipe(
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("rotateConsentManagerSecret", ({ params }) =>
        rotateConsentManagerSecret.pipe(
          asMemberOf(params.organizationId, "admin"),
          signedIn
        )
      )
      .handle("delete", ({ params }) =>
        deleteOrganization.pipe(
          asMemberOf(params.organizationId, "owner"),
          signedIn
        )
      )
);
