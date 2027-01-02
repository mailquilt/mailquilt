import type {
  AcquisitionAttribution,
  AddressCheckSettings,
  BillingAccountId,
  BrandKit,
  InstanceOrganization,
  OnboardingGoal,
  Organization,
  OrganizationId,
  OrganizationTwoFactorPolicy,
  PublicArchiveSettingsInputValue,
  PublicPagesDomainMatchesTrackingDomain,
  PublicPagesDomainUnavailable,
  RecipientLocale,
  Role,
  SidebarCounts,
  SnoozePresetDay,
  TrackingDomainCheck,
  TrackingPrivacyProfile,
  TwoFactorEnrollmentRequired,
  UserId,
  ArchiveSlugTaken,
} from "@repo/domain";
import {
  ArchiveSlugRequired,
  BillingAccountReadOnly,
  buildAcquisitionAttribution,
  hasRole,
  InsufficientRole,
  OrganizationNotFound,
  OrganizationSuspended,
  OrganizationTwoFactorRequired,
  TrackingDomainUnavailable,
} from "@repo/domain";
import { Context, DateTime, Effect, Option } from "effect";
import { HttpClientRequest } from "effect/http";

import { CurrentUser } from "../account/current-user.ts";
import { checkRecentSignIn } from "../account/recent-sign-in.ts";
import {
  BillingAccounts,
  requireBillingAccountWritable,
} from "../billing/billing.ts";
import { TrackingDomainCache } from "../delivery/tracking-domain-cache.ts";
import type { OrganizationTrackingDomainState } from "../delivery/tracking-domain-cache.ts";
import { TrackingDomainConfig } from "../delivery/tracking-domain-config.ts";
import { ImageCache } from "../images/image-cache.ts";
import { Storage } from "../images/storage.ts";
import type { InstanceAdmin } from "../instance/instance-admin.ts";
import {
  DeploymentMode,
  PublicPagesUrl,
  PublicUrl,
} from "../instance/instance-config.ts";
import { sendSecurityAlertEmail } from "../instance/system-mailer.ts";
import { SignupPageCache } from "../lists/signup-page-cache.ts";
import { scrubLogText } from "../observability/log-scrub.ts";
import {
  captureTelemetry,
  whenTelemetryEnabled,
} from "../observability/telemetry-port.ts";
import type { TelemetryEvent } from "../observability/telemetry-port.ts";
import { Queue } from "../queue/queue.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import { CurrentMembership } from "./current-membership.ts";
import {
  CurrentOrganization,
  currentOrganizationId,
} from "./current-organization.ts";
import { PurgeOrganization } from "./purge-organization-job.ts";

/** Member role and Organization guard state loaded together for request authorization. */
export interface OrganizationMemberAccess {
  readonly billingAccountId?: BillingAccountId | null | undefined;
  readonly organizationName?: string | undefined;
  readonly requireTwoFactor?: boolean | undefined;
  readonly role: Role;
  readonly suspended: boolean;
  readonly billingReadOnly?: boolean | undefined;
  readonly twoFactorEnabled?: boolean | undefined;
}

/** An Organization's name and its owners' email addresses, for security alerts. */
export interface OrganizationOwnerAlertTarget {
  readonly organizationName: string;
  readonly ownerEmails: readonly string[];
}

/** Information returned atomically when an Organization is deleted. */
export interface RemovedOrganization extends OrganizationOwnerAlertTarget {
  readonly imageKeys: readonly string[];
}

/** Result of draining one bounded batch slice of a tombstoned Organization (ADR 0050). */
export interface OrganizationPurgeBatchResult {
  readonly done: boolean;
  readonly imageKeys: readonly string[];
}

/** Classification of an incoming request `Host` against `organizations.public_pages_domain`. */
export type PublicPagesDomainHostLookup =
  | { readonly kind: "active"; readonly organizationId: OrganizationId }
  | { readonly kind: "inactive" }
  | { readonly kind: "none" };

/** One configured `public_pages_domain` row for the instance-wide host-routing snapshot. */
export interface PublicPagesDomainSnapshotEntry {
  readonly domain: string;
  readonly lookup: Exclude<
    PublicPagesDomainHostLookup,
    { readonly kind: "none" }
  >;
}

/** Port: Organizations and who belongs to them. */
export class Organizations extends Context.Service<
  Organizations,
  {
    /** Creates an Organization with `owner` as its first member. */
    readonly create: (
      owner: UserId,
      name: string,
      onboardingGoal?: OnboardingGoal | null
    ) => Effect.Effect<Organization>;
    /** Every Organization `user` belongs to, oldest membership first. */
    readonly listFor: (user: UserId) => Effect.Effect<readonly Organization[]>;
    /** `user`'s role in the Organization, if they are a member. */
    readonly roleOf: (
      user: UserId,
      organization: OrganizationId
    ) => Effect.Effect<Option.Option<Role>>;
    /**
     * Loads `user`'s role, suspension state, and optionally hosted billing
     * read-only state for `organization` in one joined query.
     */
    readonly accessOf?:
      | ((
          user: UserId,
          organization: OrganizationId,
          options?: { readonly checkBillingReadOnly?: boolean | undefined }
        ) => Effect.Effect<Option.Option<OrganizationMemberAccess>>)
      | undefined;
    /** Renames the current Organization, rechecking acting admin/owner under lock. */
    readonly updateName: (
      name: string
    ) => Effect.Effect<
      Organization,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Sets or clears the current Organization's onboarding goal, rechecking acting admin/owner under lock. */
    readonly updateOnboardingGoal: (
      onboardingGoal: OnboardingGoal | null
    ) => Effect.Effect<
      Organization,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Saves the postal address every Campaign of the Organization ends with, rechecking acting admin/owner under lock. */
    readonly updatePostalAddress: (
      postalAddress: string
    ) => Effect.Effect<
      Organization,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Saves the recipient-facing locale, optional legal footer, privacy notice URL, and grievance officer contact for the current Organization, rechecking acting admin/owner under lock. */
    readonly updateRecipientSettings?: (settings: {
      readonly grievanceOfficerContact?: string | null | undefined;
      readonly legalFooter: string | null;
      readonly privacyNoticeUrl?: string | null | undefined;
      readonly recipientLocale: RecipientLocale;
    }) => Effect.Effect<
      Organization,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Saves the default Transactional Message body retention window (`0–365` days) for the current Organization, rechecking acting admin/owner under lock. */
    readonly updateTransactionalSettings?: (settings: {
      readonly bodyRetentionDays: number;
    }) => Effect.Effect<
      Organization,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Saves the Preference Center settings (Snooze presets, frequency selector visibility, brand logo visibility) for the current Organization, rechecking acting admin/owner under lock. */
    readonly updatePreferenceCenterSettings?: (settings: {
      readonly preferenceCenterShowBrandLogo: boolean;
      readonly preferenceCenterShowFrequency: boolean;
      readonly snoozePresetsDays: readonly [
        SnoozePresetDay,
        ...SnoozePresetDay[],
      ];
    }) => Effect.Effect<
      Organization,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Saves or clears the current Organization's Brand Kit, rechecking acting admin/owner under lock. */
    readonly updateBrandKit?: (
      brandKit: BrandKit | null
    ) => Effect.Effect<
      Organization,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Reads the current Organization's name and Brand Kit without requiring user membership. */
    readonly brandKitState?: Effect.Effect<
      Option.Option<{
        readonly brandKit: BrandKit | null;
        readonly name: string;
      }>,
      never,
      CurrentOrganization
    >;
    /** Saves the opt-in public web archive settings for the current Organization, rechecking acting admin/owner under lock. */
    readonly updatePublicArchiveSettings?: (
      settings: PublicArchiveSettingsInputValue
    ) => Effect.Effect<
      Organization,
      | OrganizationNotFound
      | InsufficientRole
      | ArchiveSlugRequired
      | ArchiveSlugTaken,
      CurrentOrganization | CurrentUser
    >;
    /** Sets or clears the custom hostname used for open and click tracking links, clearing verification state when changed and rechecking acting admin/owner under lock. */
    readonly updateTrackingDomain: (
      trackingDomain: string | null
    ) => Effect.Effect<
      Organization,
      OrganizationNotFound | InsufficientRole | TrackingDomainUnavailable,
      CurrentOrganization | CurrentUser
    >;
    /** Sets or clears the custom hostname used for public pages, enforcing uniqueness across both `tracking_domain` and `public_pages_domain` and clearing verification state when changed. */
    readonly updatePublicPagesDomain?: (
      publicPagesDomain: string | null
    ) => Effect.Effect<
      Organization,
      | OrganizationNotFound
      | InsufficientRole
      | PublicPagesDomainUnavailable
      | PublicPagesDomainMatchesTrackingDomain,
      CurrentOrganization | CurrentUser
    >;
    /**
     * Persists a live Public Pages Domain CNAME check result if the Organization's
     * `public_pages_domain` still matches `expectedDomain`, rechecking acting
     * admin/owner under lock.
     */
    readonly savePublicPagesDomainCheck?: (
      expectedDomain: string,
      check: typeof TrackingDomainCheck.Type
    ) => Effect.Effect<
      Organization,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /**
     * The current Organization's configured public pages domain and verification
     * timestamp, or `Option.none()` if the Organization no longer exists.
     */
    readonly publicPagesDomain?: Effect.Effect<
      Option.Option<OrganizationTrackingDomainState>,
      never,
      CurrentOrganization
    >;
    /**
     * Fast indexed lookup returning the active (non-suspended), verified
     * Organization ID owning `hostname` as its `public_pages_domain`.
     */
    readonly findActiveOrganizationByPublicPagesDomain?: (
      hostname: string
    ) => Effect.Effect<Option.Option<OrganizationId>>;
    /**
     * Classifies `hostname` against `organizations.public_pages_domain`:
     * `"active"` when verified and non-suspended, `"inactive"` when configured
     * but unverified or suspended, or `"none"` when unconfigured.
     */
    readonly lookupPublicPagesDomainHost?: (
      hostname: string
    ) => Effect.Effect<PublicPagesDomainHostLookup>;
    /**
     * Loads up to `limit` configured `public_pages_domain` rows (active and
     * inactive) for the instance-wide host-routing snapshot cache.
     */
    readonly listPublicPagesDomains?:
      | ((
          limit: number
        ) => Effect.Effect<readonly PublicPagesDomainSnapshotEntry[]>)
      | undefined;
    /**
     * Persists a live Tracking Domain CNAME check result if the Organization's
     * `tracking_domain` still matches `expectedDomain`, rechecking acting
     * admin/owner under lock.
     */
    readonly saveTrackingDomainCheck: (
      expectedDomain: string,
      check: typeof TrackingDomainCheck.Type
    ) => Effect.Effect<
      Organization,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /**
     * Returns `true` iff `hostname` matches an active (non-suspended)
     * Organization's verified `tracking_domain`. Used exclusively by the
     * internal TLS allow endpoint without exposing tenant data.
     */
    readonly isVerifiedTrackingDomainAllowed: (
      hostname: string
    ) => Effect.Effect<boolean>;
    /**
     * Loads up to `limit` active (non-suspended) Organizations' verified
     * `tracking_domain` hostnames for the TLS-allow snapshot cache.
     */
    readonly listVerifiedTrackingDomains?:
      | ((limit: number) => Effect.Effect<readonly string[]>)
      | undefined;
    /** Reads the current Organization's built-in email address check policy. */
    readonly addressCheckSettings: Effect.Effect<
      AddressCheckSettings,
      OrganizationNotFound,
      CurrentOrganization
    >;
    /** Updates the current Organization's built-in email address check policy, rechecking acting admin/owner under lock. */
    readonly updateAddressCheckSettings: (
      settings: AddressCheckSettings
    ) => Effect.Effect<
      AddressCheckSettings,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /** Reads the current Organization's 2FA policy and member enrollment counts. */
    readonly twoFactorPolicy?: Effect.Effect<
      OrganizationTwoFactorPolicy,
      OrganizationNotFound,
      CurrentOrganization
    >;
    /** Updates the current Organization's 2FA requirement policy, enforcing caller 2FA enrollment when enabling. */
    readonly updateTwoFactorPolicy?: (
      requireTwoFactor: boolean
    ) => Effect.Effect<
      {
        readonly changed: boolean;
        readonly policy: OrganizationTwoFactorPolicy;
      },
      OrganizationNotFound | InsufficientRole | TwoFactorEnrollmentRequired,
      CurrentOrganization | CurrentUser
    >;
    /** Updates the current Organization's default tracking privacy profile. */
    readonly updateTrackingPrivacyProfile?: (
      profile: TrackingPrivacyProfile
    ) => Effect.Effect<
      Organization,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /**
     * The current Organization's configured tracking domain and verification
     * timestamp, or `Option.none()` if the Organization no longer exists.
     */
    readonly trackingDomain: Effect.Effect<
      Option.Option<OrganizationTrackingDomainState>,
      never,
      CurrentOrganization
    >;
    /** Whether the current Organization is currently suspended by an instance admin. */
    readonly isSuspended: Effect.Effect<boolean, never, CurrentOrganization>;
    /** Every Organization on this install, newest first, for instance-admin oversight. */
    readonly listAll: Effect.Effect<
      readonly InstanceOrganization[],
      never,
      InstanceAdmin
    >;
    /** Suspends an Organization so it cannot send email until unsuspended, reporting whether it transitioned into suspended state. */
    readonly suspend: (
      organizationId: OrganizationId,
      reason: string
    ) => Effect.Effect<
      {
        readonly changed: boolean;
        readonly organization: InstanceOrganization;
      },
      OrganizationNotFound,
      InstanceAdmin
    >;
    /** Lifts an Organization's suspension so it can send email again, reporting whether it was suspended before the update. */
    readonly unsuspend: (organizationId: OrganizationId) => Effect.Effect<
      {
        readonly changed: boolean;
        readonly organization: InstanceOrganization;
      },
      OrganizationNotFound,
      InstanceAdmin
    >;
    /** The Organization this request acts in, with the signed-in person's role. */
    readonly current: Effect.Effect<
      Organization,
      OrganizationNotFound,
      CurrentOrganization | CurrentMembership
    >;
    /** Aggregated badge counts for the Organization's navigation sidebar, capped at `PAGE_TOTAL_CAP` on large tables. */
    readonly sidebarCounts: Effect.Effect<
      SidebarCounts,
      never,
      CurrentOrganization
    >;
    /** The current Organization's name and the email addresses of all its owners. */
    readonly ownerEmails: Effect.Effect<
      OrganizationOwnerAlertTarget,
      never,
      CurrentOrganization
    >;
    /** Every Organization `user` belongs to, with its name and owners' email addresses. */
    readonly ownerAlertTargetsForUser: (
      user: UserId
    ) => Effect.Effect<readonly OrganizationOwnerAlertTarget[]>;
    /**
     * Tombstones the current Organization so it becomes immediately invisible
     * and releases its hosted billing slot and unique domains/slugs, rechecking
     * that the acting user is still an owner under lock (ADR 0050).
     */
    readonly remove: Effect.Effect<
      RemovedOrganization,
      OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /**
     * Same as `remove`, running `enqueuePurge` inside the same tombstone
     * transaction so background child-row reclamation is committed atomically
     * with the tombstone (ADR 0050).
     */
    readonly removeAndEnqueue?:
      | ((
          enqueuePurge: Effect.Effect<void>
        ) => Effect.Effect<
          RemovedOrganization,
          OrganizationNotFound | InsufficientRole,
          CurrentOrganization | CurrentUser
        >)
      | undefined;
    /**
     * Drains up to `maxChunks` bounded delete batches for a tombstoned
     * Organization in independent transactions, returning deleted image storage
     * keys and whether the Organization row itself has been removed (ADR 0050).
     */
    readonly purgeTombstonedBatch?:
      | ((
          organizationId: OrganizationId,
          options?: {
            readonly deleteStorageKeys?:
              | ((keys: readonly string[]) => Effect.Effect<void>)
              | undefined;
            readonly maxChunks?: number | undefined;
          }
        ) => Effect.Effect<OrganizationPurgeBatchResult>)
      | undefined;
    /**
     * Keyset-paginated list of tombstoned Organization IDs still awaiting
     * background reclamation, ordered ascending by `id` (ADR 0050).
     */
    readonly listTombstonedOrganizationIds?:
      | ((options?: {
          readonly after?: OrganizationId | undefined;
          readonly limit?: number | undefined;
        }) => Effect.Effect<readonly OrganizationId[]>)
      | undefined;
  }
>()("@repo/core/Organizations") {}

/** Fails with `OrganizationSuspended` when the current Organization is suspended. */
export const requireOrganizationNotSuspended = Effect.gen(
  function* checkOrganizationNotSuspended() {
    const currentOrg = yield* CurrentOrganization;

    if (currentOrg.suspended !== undefined) {
      if (currentOrg.suspended) {
        return yield* new OrganizationSuspended();
      }

      return;
    }

    const organizations = yield* Organizations;

    if (yield* organizations.isSuspended) {
      return yield* new OrganizationSuspended();
    }
  }
);

type AttributionTelemetryProperties = Extract<
  TelemetryEvent,
  { readonly event: "billing_account_attributed" }
>["properties"];

const attributionTelemetryProperties = (
  attribution: AcquisitionAttribution
) => {
  let properties: AttributionTelemetryProperties = {
    channel: attribution.channel,
  };

  if (attribution.landingPath !== null && attribution.landingPath !== "") {
    properties = { ...properties, landing_path: attribution.landingPath };
  }

  if (attribution.referrerHost !== null && attribution.referrerHost !== "") {
    properties = { ...properties, referrer_host: attribution.referrerHost };
  }

  if (attribution.utmSource !== null && attribution.utmSource !== "") {
    properties = { ...properties, utm_source: attribution.utmSource };
  }

  if (attribution.utmMedium !== null && attribution.utmMedium !== "") {
    properties = { ...properties, utm_medium: attribution.utmMedium };
  }

  if (attribution.utmCampaign !== null && attribution.utmCampaign !== "") {
    properties = { ...properties, utm_campaign: attribution.utmCampaign };
  }

  if (
    attribution.selfReportedSource !== null &&
    attribution.selfReportedSource !== ""
  ) {
    properties = {
      ...properties,
      self_reported_source: attribution.selfReportedSource,
    };
  }

  return properties;
};

/** Creates an Organization owned by the signed-in person. */
export const createOrganization = (
  name: string,
  onboardingGoal?: OnboardingGoal | null,
  acquisitionAttribution?: AcquisitionAttribution | null
) =>
  Effect.gen(function* createOwnedOrganization() {
    const user = yield* CurrentUser;
    const organizations = yield* Organizations;
    const { hosted } = yield* DeploymentMode;
    const normalizedGoal = onboardingGoal ?? null;

    const normalizedAttribution =
      acquisitionAttribution === null || acquisitionAttribution === undefined
        ? null
        : buildAcquisitionAttribution(acquisitionAttribution);

    const created = hosted
      ? yield* Effect.gen(function* createHostedOrg() {
          const billingAccounts = yield* BillingAccounts;
          const now = yield* DateTime.now;

          return yield* billingAccounts.createHostedOrganization(
            user.id,
            name,
            now,
            normalizedGoal
          );
        })
      : yield* organizations.create(user.id, name, normalizedGoal);

    yield* whenTelemetryEnabled(
      Effect.gen(function* recordOrganizationCreated() {
        const owned = yield* organizations.listFor(user.id);
        let billingAccountId: BillingAccountId | undefined;

        if (hosted) {
          const billingAccounts = yield* BillingAccounts;
          const now = yield* DateTime.now;

          const record = yield* billingAccounts
            .forCurrentOrganization(now, user.id)
            .pipe(
              Effect.provideService(CurrentOrganization, { id: created.id }),
              catchNonInterruptCause(() => Effect.succeed(Option.none()))
            );

          if (Option.isSome(record)) {
            billingAccountId = record.value.account.id;
          }
        }

        yield* captureTelemetry({
          billingAccountId,
          event: "organization_created",
          organizationId: created.id,
          properties: { is_first_org: owned.length <= 1 },
          userId: hosted ? user.id : undefined,
        });

        if (normalizedGoal !== null) {
          yield* captureTelemetry({
            billingAccountId,
            event: "onboarding_goal_set",
            organizationId: created.id,
            properties: { goal: normalizedGoal },
            userId: hosted ? user.id : undefined,
          });
        }

        if (
          hosted &&
          normalizedAttribution !== null &&
          owned.length <= 1 &&
          billingAccountId !== undefined
        ) {
          yield* captureTelemetry({
            billingAccountId,
            dedupKey: `billing-attributed:${billingAccountId}`,
            event: "billing_account_attributed",
            organizationId: created.id,
            properties: attributionTelemetryProperties(normalizedAttribution),
            userId: user.id,
          });
        }
      })
    );

    return created;
  });

/** Every Organization the signed-in person belongs to. */
export const listOrganizations = Effect.gen(function* listOwnOrganizations() {
  const user = yield* CurrentUser;
  const organizations = yield* Organizations;

  return yield* organizations.listFor(user.id);
});

/** The Organization this request acts in. */
export const getOrganization = Effect.gen(function* currentOrganization() {
  const organizations = yield* Organizations;

  return yield* organizations.current;
});

/** Navigation sidebar resource counts for the current Organization. */
export const getSidebarCounts = Effect.gen(
  function* currentOrganizationSidebarCounts() {
    const organizations = yield* Organizations;

    return yield* organizations.sidebarCounts;
  }
);

/** Builds the standard 403 `OrganizationTwoFactorRequired` error for a 2FA-enforcing Organization. */
export const organizationTwoFactorRequiredError = (
  organizationId: OrganizationId,
  organizationName?: string | undefined
) => {
  const detail =
    "This organization requires two-factor authentication. Set up 2FA on your account to continue.";

  return organizationName === undefined
    ? new OrganizationTwoFactorRequired({
        detail,
        organizationId,
      })
    : new OrganizationTwoFactorRequired({
        detail,
        organizationId,
        organizationName,
      });
};

const twoFactorRequiredError = organizationTwoFactorRequiredError;

const makeAsMemberOf =
  (enforceTwoFactor: boolean) =>
  <MinRole extends Role>(
    organizationId: OrganizationId,
    minimumRole: MinRole
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) => {
    const checked = Effect.gen(function* asMember() {
      const user = yield* CurrentUser;
      const prefetched = user.organizationAccess;

      if (
        prefetched !== undefined &&
        prefetched.organizationId === organizationId
      ) {
        if (prefetched.role === null) {
          return yield* new OrganizationNotFound();
        }

        if (
          enforceTwoFactor &&
          prefetched.requireTwoFactor === true &&
          user.twoFactorEnabled !== true
        ) {
          return yield* twoFactorRequiredError(
            organizationId,
            prefetched.organizationName
          );
        }

        if (
          minimumRole !== "member" &&
          !hasRole(prefetched.role, minimumRole)
        ) {
          return yield* new InsufficientRole({ required: minimumRole });
        }

        return yield* effect.pipe(
          Effect.provideService(CurrentOrganization, {
            billingReadOnly: prefetched.billingReadOnly,
            id: organizationId,
            requireTwoFactor: prefetched.requireTwoFactor,
            suspended: prefetched.suspended,
          }),
          Effect.provideService(CurrentMembership, {
            actor: "member",
            role: prefetched.role,
          })
        );
      }

      const organizations = yield* Organizations;

      if (organizations.accessOf !== undefined) {
        const access = yield* organizations.accessOf(user.id, organizationId, {
          checkBillingReadOnly: false,
        });

        if (Option.isNone(access)) {
          return yield* new OrganizationNotFound();
        }

        const enrolled = access.value.twoFactorEnabled ?? user.twoFactorEnabled;

        if (
          enforceTwoFactor &&
          access.value.requireTwoFactor === true &&
          enrolled !== true
        ) {
          return yield* twoFactorRequiredError(
            organizationId,
            access.value.organizationName
          );
        }

        if (
          minimumRole !== "member" &&
          !hasRole(access.value.role, minimumRole)
        ) {
          return yield* new InsufficientRole({ required: minimumRole });
        }

        return yield* effect.pipe(
          Effect.provideService(CurrentOrganization, {
            id: organizationId,
            requireTwoFactor: access.value.requireTwoFactor,
            suspended: access.value.suspended,
          }),
          Effect.provideService(CurrentMembership, {
            actor: "member",
            role: access.value.role,
          })
        );
      }

      const role = yield* organizations.roleOf(user.id, organizationId);

      if (Option.isNone(role)) {
        return yield* new OrganizationNotFound();
      }

      if (minimumRole !== "member" && !hasRole(role.value, minimumRole)) {
        return yield* new InsufficientRole({ required: minimumRole });
      }

      return yield* effect.pipe(
        Effect.provideService(CurrentOrganization, { id: organizationId }),
        Effect.provideService(CurrentMembership, {
          actor: "member",
          role: role.value,
        })
      );
    });

    return checked;
  };

/**
 * Runs `effect` in the Organization `organizationId`, if the signed-in person
 * is a member of it with at least `minimumRole`. Non-members fail with
 * `OrganizationNotFound` (404, ADR 0007) so an ID never reveals another
 * tenant; unenrolled members in a 2FA-enforcing Organization fail with
 * `OrganizationTwoFactorRequired` (403); members below `minimumRole` fail with
 * `InsufficientRole` (403).
 * This is the only place a request gets `CurrentOrganization` from.
 */
export const asMemberOf =
  <MinRole extends Role>(
    organizationId: OrganizationId,
    minimumRole: MinRole
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    // SAFETY: `InsufficientRole` is only yielded when `minimumRole !== "member"`, so the `"member"` branch never produces it.
    makeAsMemberOf(true)(organizationId, minimumRole)(effect) as Effect.Effect<
      A,
      | E
      | OrganizationNotFound
      | OrganizationTwoFactorRequired
      | (MinRole extends "member" ? never : InsufficientRole),
      | Exclude<R, CurrentOrganization | CurrentMembership>
      | CurrentUser
      | Organizations
    >;

/**
 * Same as `asMemberOf`, but exempt from Organization-required 2FA enforcement.
 * Reserved exclusively for self-leave so an unenrolled member can leave a
 * 2FA-enforcing Organization without being forced to enroll.
 */
export const asMemberOfIgnoringTwoFactor =
  <MinRole extends Role>(
    organizationId: OrganizationId,
    minimumRole: MinRole
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    // SAFETY: `InsufficientRole` is only yielded when `minimumRole !== "member"`, so the `"member"` branch never produces it.
    makeAsMemberOf(false)(organizationId, minimumRole)(effect) as Effect.Effect<
      A,
      | E
      | OrganizationNotFound
      | (MinRole extends "member" ? never : InsufficientRole),
      | Exclude<R, CurrentOrganization | CurrentMembership>
      | CurrentUser
      | Organizations
    >;

const enforceMemberAccess = (input: {
  readonly billingReadOnly: boolean | undefined;
  readonly enrolled: boolean | undefined;
  readonly hosted: boolean;
  readonly minimumRole: Role;
  readonly organizationId: OrganizationId;
  readonly organizationName: string | undefined;
  readonly requireTwoFactor: boolean | undefined;
  readonly role: Role | null;
}) =>
  Effect.gen(function* checkMemberAccess() {
    if (input.role === null) {
      return yield* new OrganizationNotFound();
    }

    if (input.requireTwoFactor === true && input.enrolled !== true) {
      return yield* twoFactorRequiredError(
        input.organizationId,
        input.organizationName
      );
    }

    if (
      input.minimumRole !== "member" &&
      !hasRole(input.role, input.minimumRole)
    ) {
      return yield* new InsufficientRole({ required: input.minimumRole });
    }

    if (input.hosted && input.billingReadOnly === true) {
      return yield* new BillingAccountReadOnly();
    }

    return input.role;
  });

/**
 * Same as `asMemberOf`, plus refuses writes with `403 BillingAccountReadOnly`
 * when `MAILQUILT_HOSTED=true` and the Organization's Billing Account is in
 * `read_only` (or above its plan's Organization limit). When `Organizations`
 * implements `accessOf`, checks membership, role, suspension, 2FA policy, and
 * hosted billing read-only status in a single joined SQL query.
 */
export const asWritableMemberOf =
  <MinRole extends Role>(
    organizationId: OrganizationId,
    minimumRole: MinRole
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) => {
    const checked = Effect.gen(function* asWritableMember() {
      const organizations = yield* Organizations;

      if (organizations.accessOf === undefined) {
        return yield* requireBillingAccountWritable.pipe(
          Effect.andThen(effect),
          asMemberOf(organizationId, minimumRole)
        );
      }

      const mode = yield* Effect.serviceOption(DeploymentMode);
      const hosted = Option.isSome(mode) && mode.value.hosted;

      if (hosted) {
        const billingAccounts = yield* Effect.serviceOption(BillingAccounts);

        if (Option.isNone(billingAccounts)) {
          return yield* Effect.die(
            new Error(
              "BillingAccounts service is required when MAILQUILT_HOSTED=true"
            )
          );
        }
      }

      const user = yield* CurrentUser;
      const prefetched = user.organizationAccess;

      if (
        prefetched !== undefined &&
        prefetched.organizationId === organizationId &&
        (!hosted || prefetched.billingReadOnly !== undefined)
      ) {
        const role = yield* enforceMemberAccess({
          billingReadOnly: prefetched.billingReadOnly,
          enrolled: user.twoFactorEnabled,
          hosted,
          minimumRole,
          organizationId,
          organizationName: prefetched.organizationName,
          requireTwoFactor: prefetched.requireTwoFactor,
          role: prefetched.role,
        });

        return yield* effect.pipe(
          Effect.provideService(CurrentOrganization, {
            billingReadOnly: prefetched.billingReadOnly,
            id: organizationId,
            requireTwoFactor: prefetched.requireTwoFactor,
            suspended: prefetched.suspended,
          }),
          Effect.provideService(CurrentMembership, {
            actor: "member",
            role,
          })
        );
      }

      const access = yield* organizations.accessOf(user.id, organizationId, {
        checkBillingReadOnly: hosted,
      });

      if (Option.isNone(access)) {
        return yield* new OrganizationNotFound();
      }

      const role = yield* enforceMemberAccess({
        billingReadOnly: access.value.billingReadOnly,
        enrolled: access.value.twoFactorEnabled ?? user.twoFactorEnabled,
        hosted,
        minimumRole,
        organizationId,
        organizationName: access.value.organizationName,
        requireTwoFactor: access.value.requireTwoFactor,
        role: access.value.role,
      });

      return yield* effect.pipe(
        Effect.provideService(CurrentOrganization, {
          billingReadOnly: access.value.billingReadOnly,
          id: organizationId,
          requireTwoFactor: access.value.requireTwoFactor,
          suspended: access.value.suspended,
        }),
        Effect.provideService(CurrentMembership, {
          actor: "member",
          role,
        })
      );
    });

    // SAFETY: `InsufficientRole` is only yielded when `minimumRole !== "member"`, so the `"member"` branch never produces it.
    return checked as Effect.Effect<
      A,
      | E
      | BillingAccountReadOnly
      | OrganizationNotFound
      | OrganizationTwoFactorRequired
      | (MinRole extends "member" ? never : InsufficientRole),
      | Exclude<R, CurrentOrganization | CurrentMembership>
      | CurrentUser
      | Organizations
    >;
  };

/** Renames the current Organization (admin or owner). */
export const updateOrganizationName = (name: string) =>
  Effect.gen(function* renameOrganization() {
    const organizations = yield* Organizations;
    const organizationId = yield* currentOrganizationId;
    const updated = yield* organizations.updateName(name);
    const signupCache = yield* Effect.serviceOption(SignupPageCache);

    if (Option.isSome(signupCache)) {
      signupCache.value.invalidateOrganization(organizationId);
    }

    return updated;
  });

/** Sets or clears the current Organization's optional onboarding goal (admin or owner). */
export const updateOnboardingGoal = (onboardingGoal: OnboardingGoal | null) =>
  Effect.gen(function* saveOnboardingGoal() {
    const organizations = yield* Organizations;
    const organizationId = yield* currentOrganizationId;
    const user = yield* CurrentUser;
    const { hosted } = yield* DeploymentMode;

    const before = yield* whenTelemetryEnabled(
      organizations.current.pipe(Effect.option)
    );

    const updated = yield* organizations.updateOnboardingGoal(onboardingGoal);

    const changed =
      Option.isSome(before) &&
      (Option.isNone(before.value) ||
        before.value.value.onboardingGoal !== onboardingGoal);

    if (onboardingGoal !== null && changed) {
      yield* whenTelemetryEnabled(
        Effect.gen(function* recordOnboardingGoalSet() {
          let billingAccountId: BillingAccountId | undefined;

          if (hosted) {
            const billingAccounts = yield* BillingAccounts;
            const now = yield* DateTime.now;

            const record = yield* billingAccounts
              .forCurrentOrganization(now, user.id)
              .pipe(
                catchNonInterruptCause(() => Effect.succeed(Option.none()))
              );

            if (Option.isSome(record)) {
              billingAccountId = record.value.account.id;
            }
          }

          yield* captureTelemetry({
            billingAccountId,
            event: "onboarding_goal_set",
            organizationId,
            properties: { goal: onboardingGoal },
            userId: hosted ? user.id : undefined,
          });
        })
      );
    }

    return updated;
  });

/** Saves the postal address every Campaign of the Organization ends with. */
export const updatePostalAddress = (postalAddress: string) =>
  Effect.gen(function* updateOrganizationPostalAddress() {
    const organizations = yield* Organizations;
    const organizationId = yield* currentOrganizationId;

    const before = yield* whenTelemetryEnabled(
      organizations.current.pipe(Effect.option)
    );

    const updated = yield* organizations.updatePostalAddress(postalAddress);

    if (
      Option.isSome(before) &&
      (Option.isNone(before.value) || before.value.value.postalAddress === null)
    ) {
      yield* captureTelemetry({
        event: "organization_postal_address_set",
        organizationId,
        properties: {},
      });
    }

    return updated;
  });

/** Saves the Organization's recipient-facing locale, optional legal footer, privacy notice URL, and grievance officer contact (admin or owner). */
export const updateRecipientSettings = (settings: {
  readonly grievanceOfficerContact?: string | null | undefined;
  readonly legalFooter: string | null;
  readonly privacyNoticeUrl?: string | null | undefined;
  readonly recipientLocale: RecipientLocale;
}) =>
  Effect.gen(function* saveRecipientSettings() {
    const organizations = yield* Organizations;
    const organizationId = yield* currentOrganizationId;

    if (organizations.updateRecipientSettings === undefined) {
      return yield* Effect.die(
        new Error("Organizations.updateRecipientSettings is not implemented")
      );
    }

    const updated = yield* organizations.updateRecipientSettings(settings);
    const signupCache = yield* Effect.serviceOption(SignupPageCache);

    if (Option.isSome(signupCache)) {
      signupCache.value.invalidateOrganization(organizationId);
    }

    return updated;
  });

/** Saves the Organization's default Transactional Message body retention window (`0–365` days, admin or owner). */
export const updateTransactionalSettings = (settings: {
  readonly bodyRetentionDays: number;
}) =>
  Effect.gen(function* saveTransactionalSettings() {
    const organizations = yield* Organizations;

    if (organizations.updateTransactionalSettings === undefined) {
      return yield* Effect.die(
        new Error(
          "Organizations.updateTransactionalSettings is not implemented"
        )
      );
    }

    return yield* organizations.updateTransactionalSettings(settings);
  });

/** Saves the Organization's Preference Center settings (Snooze presets, frequency selector, brand logo; admin or owner). */
export const updatePreferenceCenterSettings = (settings: {
  readonly preferenceCenterShowBrandLogo: boolean;
  readonly preferenceCenterShowFrequency: boolean;
  readonly snoozePresetsDays: readonly [SnoozePresetDay, ...SnoozePresetDay[]];
}) =>
  Effect.gen(function* savePreferenceCenterSettings() {
    const organizations = yield* Organizations;

    if (organizations.updatePreferenceCenterSettings === undefined) {
      return yield* Effect.die(
        new Error(
          "Organizations.updatePreferenceCenterSettings is not implemented"
        )
      );
    }

    return yield* organizations.updatePreferenceCenterSettings(settings);
  });

/** Saves or clears the Organization's Brand Kit (admin or owner). */
export const updateBrandKit = (brandKit: BrandKit | null) =>
  Effect.gen(function* saveBrandKit() {
    const organizations = yield* Organizations;

    if (organizations.updateBrandKit === undefined) {
      return yield* Effect.die(
        new Error("Organizations.updateBrandKit is not implemented")
      );
    }

    return yield* organizations.updateBrandKit(brandKit);
  });

/** Saves the Organization's opt-in public web archive settings (admin or owner). */
export const updatePublicArchiveSettings = (
  settings: PublicArchiveSettingsInputValue
) =>
  Effect.gen(function* savePublicArchiveSettings() {
    if (settings.enabled && settings.slug === null) {
      return yield* new ArchiveSlugRequired();
    }

    const organizations = yield* Organizations;

    if (organizations.updatePublicArchiveSettings === undefined) {
      return yield* Effect.die(
        new Error(
          "Organizations.updatePublicArchiveSettings is not implemented"
        )
      );
    }

    return yield* organizations.updatePublicArchiveSettings(settings);
  });

const hostnameFromOrigin = (origin: string) =>
  Option.match(HttpClientRequest.toUrl(HttpClientRequest.get(origin)), {
    onNone: () => null,
    onSome: (url) => url.hostname.toLowerCase(),
  });

/** Sets or clears the custom hostname used for open and click tracking links. */
export const updateTrackingDomain = (trackingDomain: string | null) =>
  Effect.gen(function* updateOrganizationTrackingDomain() {
    let normalized: string | null = null;

    if (trackingDomain !== null) {
      normalized = trackingDomain.toLowerCase();
      const publicUrl = yield* PublicUrl;
      const publicPagesUrl = yield* PublicPagesUrl;
      const trackingDomainConfig = yield* TrackingDomainConfig;
      const appHostname = hostnameFromOrigin(publicUrl.origin);
      const publicPagesHostname = hostnameFromOrigin(publicPagesUrl.origin);

      if (
        normalized === appHostname ||
        normalized === publicPagesHostname ||
        normalized === trackingDomainConfig.cnameTarget
      ) {
        return yield* new TrackingDomainUnavailable();
      }
    }

    const organizations = yield* Organizations;
    const organizationId = yield* currentOrganizationId;
    const updated = yield* organizations.updateTrackingDomain(normalized);
    const cache = yield* Effect.serviceOption(TrackingDomainCache);

    if (Option.isSome(cache)) {
      cache.value.invalidateOrganization(organizationId);
    }

    yield* captureTelemetry({
      event: "organization_tracking_domain_set",
      organizationId,
      properties: { enabled: normalized !== null },
    });

    return updated;
  });

/** Reads the current Organization's built-in address check policy. */
export const getAddressCheckSettings = Effect.gen(
  function* readAddressCheckSettings() {
    const organizations = yield* Organizations;

    return yield* organizations.addressCheckSettings;
  }
);

/** Updates the current Organization's built-in address check policy (admin or owner). */
export const updateAddressCheckSettings = (settings: AddressCheckSettings) =>
  Effect.gen(function* saveAddressCheckSettings() {
    const organizations = yield* Organizations;

    return yield* organizations.updateAddressCheckSettings(settings);
  });

const ORGANIZATION_IMAGE_DELETE_CONCURRENCY = 8;

const TOMBSTONED_ORGANIZATION_DISPATCH_PAGE_SIZE = 100;

const evictOrganizationCaches = (organizationId: OrganizationId) =>
  Effect.gen(function* evictCaches() {
    const cache = yield* Effect.serviceOption(TrackingDomainCache);

    if (Option.isSome(cache)) {
      cache.value.invalidateOrganization(organizationId);
    }

    const imageCache = yield* Effect.serviceOption(ImageCache);

    if (Option.isSome(imageCache)) {
      imageCache.value.evictOrganization(organizationId);
    }

    const signupCache = yield* Effect.serviceOption(SignupPageCache);

    if (Option.isSome(signupCache)) {
      signupCache.value.invalidateOrganization(organizationId);
    }
  });

const deleteOrganizationStorageImages = (
  storage: Storage["Service"],
  imageKeys: readonly string[]
) =>
  Effect.forEach(
    imageKeys,
    (key) =>
      storage.delete(key).pipe(
        Effect.catchTag("StorageError", (failure) =>
          Effect.logWarning(
            "Failed to delete organization image from storage",
            {
              detail: scrubLogText(failure.detail),
              reason: failure.reason,
            }
          )
        )
      ),
    { concurrency: ORGANIZATION_IMAGE_DELETE_CONCURRENCY, discard: true }
  );

/**
 * Tombstones the current Organization so it is immediately invisible and its
 * billing slot and unique domains/slugs are released, atomically enqueues
 * asynchronous row reclamation (`PurgeOrganization`, ADR 0050), alerts all
 * owners via the System Mailer, and deletes any synchronously returned image
 * keys from `Storage` on a best-effort basis. Owner-only and requires a sign-in
 * within the last 10 minutes.
 */
export const deleteOrganization = Effect.gen(
  function* deleteCurrentOrganization() {
    yield* checkRecentSignIn;
    const user = yield* CurrentUser;
    const organizationId = yield* currentOrganizationId;
    const organizations = yield* Organizations;
    const storage = yield* Storage;
    const queue = yield* Effect.serviceOption(Queue);

    const enqueuePurge = Option.isSome(queue)
      ? queue.value.enqueue([new PurgeOrganization({ organizationId })])
      : Effect.void;

    const { imageKeys, organizationName, ownerEmails } =
      Object.hasOwn(organizations, "removeAndEnqueue") &&
      organizations.removeAndEnqueue !== undefined
        ? yield* organizations.removeAndEnqueue(enqueuePurge)
        : yield* organizations.remove;

    yield* evictOrganizationCaches(organizationId);

    yield* captureTelemetry({
      event: "organization_deleted",
      organizationId,
      properties: {},
    });

    for (const to of ownerEmails) {
      yield* sendSecurityAlertEmail({
        action: "Organization deleted",
        actorEmail: user.email,
        detail: `The organization "${organizationName}" and all of its data were permanently deleted.`,
        organizationName,
        to,
      });
    }

    yield* deleteOrganizationStorageImages(storage, imageKeys);
  }
);

/**
 * Executes one bounded background reclamation pass for a tombstoned
 * Organization, deleting any reclaimed image objects from `Storage` and
 * re-enqueueing `PurgeOrganization` if more child rows remain (ADR 0050).
 */
export const purgeTombstonedOrganization = (organizationId: OrganizationId) =>
  Effect.gen(function* runOrganizationPurgeSlice() {
    const organizations = yield* Organizations;

    if (
      !Object.hasOwn(organizations, "purgeTombstonedBatch") ||
      organizations.purgeTombstonedBatch === undefined
    ) {
      return { done: true, imageKeysDeleted: 0 };
    }

    const storage = yield* Effect.serviceOption(Storage);
    let deletedBeforeCommit = false;

    const deleteStorageKeys = Option.isSome(storage)
      ? (keys: readonly string[]) =>
          deleteOrganizationStorageImages(storage.value, keys).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                deletedBeforeCommit = true;
              })
            )
          )
      : undefined;

    const result = yield* organizations.purgeTombstonedBatch(organizationId, {
      deleteStorageKeys,
    });

    if (
      !deletedBeforeCommit &&
      Option.isSome(storage) &&
      result.imageKeys.length > 0
    ) {
      yield* deleteOrganizationStorageImages(storage.value, result.imageKeys);
    }

    yield* evictOrganizationCaches(organizationId);

    if (!result.done) {
      const queue = yield* Effect.serviceOption(Queue);

      if (Option.isSome(queue)) {
        yield* queue.value.enqueue([new PurgeOrganization({ organizationId })]);
      }
    }

    return {
      done: result.done,
      imageKeysDeleted: result.imageKeys.length,
    };
  });

/**
 * Daily fail-safe sweeper that pages every tombstoned Organization still
 * awaiting physical reclamation and enqueues one `PurgeOrganization` job per
 * Organization (ADR 0050).
 */
export const dispatchTombstonedOrganizationPurges = Effect.gen(
  function* fanOutTombstonedOrganizationPurges() {
    const organizations = yield* Organizations;

    if (
      !Object.hasOwn(organizations, "listTombstonedOrganizationIds") ||
      organizations.listTombstonedOrganizationIds === undefined
    ) {
      return { organizationsDispatched: 0 };
    }

    const queue = yield* Queue;
    const seen = new Set<OrganizationId>();
    let after: OrganizationId | undefined;
    let organizationsDispatched = 0;

    for (;;) {
      const page = yield* organizations.listTombstonedOrganizationIds({
        after,
        limit: TOMBSTONED_ORGANIZATION_DISPATCH_PAGE_SIZE,
      });

      if (page.length === 0) {
        break;
      }

      const fresh: OrganizationId[] = [];

      for (const organizationId of page) {
        if (!seen.has(organizationId)) {
          seen.add(organizationId);
          fresh.push(organizationId);
        }
      }

      if (fresh.length === 0) {
        break;
      }

      yield* queue.enqueue(
        fresh.map((organizationId) => new PurgeOrganization({ organizationId }))
      );
      organizationsDispatched += fresh.length;

      if (page.length < TOMBSTONED_ORGANIZATION_DISPATCH_PAGE_SIZE) {
        break;
      }

      after = page.at(-1);
    }

    return { organizationsDispatched };
  }
);

/** Updates the current Organization's default tracking privacy profile (Owner/Admin only). */
export const updateTrackingPrivacyProfile = (profile: TrackingPrivacyProfile) =>
  Effect.gen(function* saveTrackingPrivacyProfile() {
    const organizations = yield* Organizations;

    if (organizations.updateTrackingPrivacyProfile === undefined) {
      return yield* Effect.die(
        new Error(
          "Organizations.updateTrackingPrivacyProfile is not implemented"
        )
      );
    }

    return yield* organizations.updateTrackingPrivacyProfile(profile);
  });
