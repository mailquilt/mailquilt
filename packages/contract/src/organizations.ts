import {
  AcquisitionAttributionSchema,
  AddressCheckSettingsSchema,
  BrandKitSchema,
  CloudflareDnsApiToken,
  ConsentManagerSecretRotated,
  ConsentManagerSecretStatus,
  DomainConnectDiscovery,
  DomainConnectStartResult,
  DomainConnectStateToken,
  DomainName,
  GrievanceOfficerContact,
  LegalFooter,
  OnboardingGoalSchema,
  Organization,
  OrganizationName,
  OrganizationTwoFactorPolicy,
  PostalAddress,
  PreferenceCenterSettingsInput,
  PrivacyNoticeUrl,
  PublicArchiveSettingsInput,
  PublicPagesDomainCloudflareDnsResult,
  PublicPagesDomainName,
  PublicPagesDomainStatus,
  RecipientLocaleSchema,
  SidebarCounts,
  TrackingDomainCloudflareDnsResult,
  TrackingDomainConnectCompleteResult,
  TrackingPrivacyProfileSchema,
  TransactionalBodyRetentionDays,
} from "@repo/domain";
import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import {
  ArchiveSlugRequiredError,
  ArchiveSlugTakenError,
  BillingAccountReadOnlyError,
  DnsLookupFailedError,
  DomainConnectStateInvalidError,
  DomainConnectUnavailableError,
  InsufficientRoleError,
  OrganizationLimitReachedError,
  OrganizationNotFoundError,
  OrganizationTwoFactorRequiredError,
  PublicPagesDomainMatchesTrackingDomainError,
  PublicPagesDomainRequiredError,
  PublicPagesDomainUnavailableError,
  RateLimitedError,
  RecentSignInRequiredError,
  SendFailedError,
  SignInRequiredError,
  TrackingDomainRequiredError,
  TrackingDomainUnavailableError,
  TwoFactorEnrollmentRequiredError,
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
      error: [
        SignInRequiredError,
        BillingAccountReadOnlyError,
        OrganizationLimitReachedError,
        RateLimitedError,
      ],
      payload: Schema.Struct({
        acquisitionAttribution: Schema.optionalKey(
          Schema.NullOr(AcquisitionAttributionSchema)
        ),
        name: OrganizationName,
        onboardingGoal: Schema.optionalKey(Schema.NullOr(OnboardingGoalSchema)),
      }),
      success: Organization.pipe(HttpApiSchema.status(201)),
    })
  )
  .add(
    HttpApiEndpoint.get("get", "/organizations/:organizationId", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        RateLimitedError,
      ],
      params: organizationParams,
      success: Organization,
    })
  )
  .add(
    HttpApiEndpoint.get(
      "sidebarCounts",
      "/organizations/:organizationId/sidebar-counts",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: SidebarCounts,
      }
    )
  )
  .add(
    HttpApiEndpoint.put("updateName", "/organizations/:organizationId/name", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientRoleError,
        BillingAccountReadOnlyError,
        RateLimitedError,
      ],
      params: organizationParams,
      payload: Schema.Struct({ name: OrganizationName }),
      success: Organization,
    })
  )
  .add(
    HttpApiEndpoint.put(
      "updateOnboardingGoal",
      "/organizations/:organizationId/onboarding-goal",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: Schema.Struct({
          onboardingGoal: Schema.NullOr(OnboardingGoalSchema),
        }),
        success: Organization,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "updatePostalAddress",
      "/organizations/:organizationId/postal-address",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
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
      "updateRecipientSettings",
      "/organizations/:organizationId/recipient-settings",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: Schema.Struct({
          grievanceOfficerContact: Schema.optionalKey(
            Schema.NullOr(GrievanceOfficerContact)
          ),
          legalFooter: Schema.NullOr(LegalFooter),
          privacyNoticeUrl: Schema.optionalKey(Schema.NullOr(PrivacyNoticeUrl)),
          recipientLocale: RecipientLocaleSchema,
        }),
        success: Organization,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "updateTransactionalSettings",
      "/organizations/:organizationId/transactional-settings",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: Schema.Struct({
          bodyRetentionDays: TransactionalBodyRetentionDays,
        }),
        success: Organization,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "updatePreferenceCenterSettings",
      "/organizations/:organizationId/preference-center",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: PreferenceCenterSettingsInput,
        success: Organization,
      }
    )
  )
  .add(
    HttpApiEndpoint.patch(
      "updateBrandKit",
      "/organizations/:organizationId/brand-kit",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: Schema.Struct({
          brandKit: Schema.NullOr(BrandKitSchema),
        }),
        success: Organization,
      }
    )
  )
  .add(
    HttpApiEndpoint.patch(
      "updateArchiveSettings",
      "/organizations/:organizationId/archive-settings",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          ArchiveSlugRequiredError,
          ArchiveSlugTakenError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: PublicArchiveSettingsInput,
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
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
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
    HttpApiEndpoint.post(
      "verifyTrackingDomain",
      "/organizations/:organizationId/tracking-domain/verify",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          TrackingDomainRequiredError,
          DnsLookupFailedError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: Organization,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "publishTrackingDomainCloudflareDns",
      "/organizations/:organizationId/tracking-domain/cloudflare-dns",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          TrackingDomainRequiredError,
          SendFailedError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: Schema.Struct({
          apiToken: CloudflareDnsApiToken,
          mode: Schema.Literals(["preview", "apply"]),
        }),
        success: TrackingDomainCloudflareDnsResult,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "getTrackingDomainConnect",
      "/organizations/:organizationId/tracking-domain/domain-connect",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          TrackingDomainRequiredError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: DomainConnectDiscovery,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "startTrackingDomainConnect",
      "/organizations/:organizationId/tracking-domain/domain-connect/start",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          TrackingDomainRequiredError,
          DomainConnectUnavailableError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: DomainConnectStartResult,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "completeTrackingDomainConnect",
      "/organizations/:organizationId/tracking-domain/domain-connect/complete",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          TrackingDomainRequiredError,
          DomainConnectStateInvalidError,
          DnsLookupFailedError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: Schema.Struct({
          state: DomainConnectStateToken,
        }),
        success: TrackingDomainConnectCompleteResult,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "getPublicPagesDomain",
      "/organizations/:organizationId/public-pages-domain",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: PublicPagesDomainStatus,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "updatePublicPagesDomain",
      "/organizations/:organizationId/public-pages-domain",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          PublicPagesDomainUnavailableError,
          PublicPagesDomainMatchesTrackingDomainError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: Schema.Struct({
          publicPagesDomain: Schema.NullOr(PublicPagesDomainName),
        }),
        success: Organization,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete(
      "removePublicPagesDomain",
      "/organizations/:organizationId/public-pages-domain",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: Organization,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "verifyPublicPagesDomain",
      "/organizations/:organizationId/public-pages-domain/verify",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          PublicPagesDomainRequiredError,
          DnsLookupFailedError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: Organization,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "publishPublicPagesDomainCloudflareDns",
      "/organizations/:organizationId/public-pages-domain/cloudflare-dns",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          PublicPagesDomainRequiredError,
          SendFailedError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: Schema.Struct({
          apiToken: CloudflareDnsApiToken,
          mode: Schema.Literals(["preview", "apply"]),
        }),
        success: PublicPagesDomainCloudflareDnsResult,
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
          OrganizationTwoFactorRequiredError,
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
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: AddressCheckSettingsSchema,
        success: AddressCheckSettingsSchema,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "getTwoFactorPolicy",
      "/organizations/:organizationId/security-policy",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: OrganizationTwoFactorPolicy,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "updateTwoFactorPolicy",
      "/organizations/:organizationId/security-policy",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RecentSignInRequiredError,
          TwoFactorEnrollmentRequiredError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: Schema.Struct({
          requireTwoFactor: Schema.Boolean,
        }),
        success: OrganizationTwoFactorPolicy,
      }
    )
  )
  .add(
    HttpApiEndpoint.put(
      "updateTrackingPrivacyProfile",
      "/organizations/:organizationId/tracking-privacy",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          BillingAccountReadOnlyError,
          RateLimitedError,
        ],
        params: organizationParams,
        payload: Schema.Struct({
          trackingPrivacyProfile: TrackingPrivacyProfileSchema,
        }),
        success: Organization,
      }
    )
  )
  .add(
    HttpApiEndpoint.get(
      "getConsentManagerSecret",
      "/organizations/:organizationId/consent-manager/secret",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: ConsentManagerSecretStatus,
      }
    )
  )
  .add(
    HttpApiEndpoint.post(
      "rotateConsentManagerSecret",
      "/organizations/:organizationId/consent-manager/secret/rotate",
      {
        error: [
          SignInRequiredError,
          OrganizationNotFoundError,
          OrganizationTwoFactorRequiredError,
          InsufficientRoleError,
          RecentSignInRequiredError,
          RateLimitedError,
        ],
        params: organizationParams,
        success: ConsentManagerSecretRotated,
      }
    )
  )
  .add(
    HttpApiEndpoint.delete("delete", "/organizations/:organizationId", {
      error: [
        SignInRequiredError,
        OrganizationNotFoundError,
        OrganizationTwoFactorRequiredError,
        InsufficientRoleError,
        RecentSignInRequiredError,
        RateLimitedError,
      ],
      params: organizationParams,
      success: HttpApiSchema.NoContent,
    })
  ) {}
