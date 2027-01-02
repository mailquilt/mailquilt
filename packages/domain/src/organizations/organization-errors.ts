import { Schema } from "effect";

import { BillingStatusSchema, PlanSchema } from "../billing/billing.ts";
import { OrganizationIdSchema } from "../ids.ts";
import { ApiKeyScopeSchema } from "./api-key.ts";
import { RoleSchema } from "./organization.ts";

/** No active API key with this ID exists in the Organization. */
export class ApiKeyNotFound extends Schema.TaggedError<ApiKeyNotFound>()(
  "ApiKeyNotFound",
  {}
) {}

/** The signed-in member's role in the Organization is too low for this action. */
export class InsufficientRole extends Schema.TaggedError<InsufficientRole>()(
  "InsufficientRole",
  {
    required: RoleSchema,
  }
) {}

/** The API key does not grant the scope required by this endpoint. */
export class InsufficientScope extends Schema.TaggedError<InsufficientScope>()(
  "InsufficientScope",
  {
    required: ApiKeyScopeSchema,
  }
) {}

/** The hosted Billing Account has reached the maximum number of Organizations allowed by its Plan and add-ons. */
export class OrganizationLimitReached extends Schema.TaggedError<OrganizationLimitReached>()(
  "OrganizationLimitReached",
  {
    limit: Schema.Int,
    plan: PlanSchema,
    status: BillingStatusSchema,
  }
) {}

/**
 * The Organization doesn't exist, or the person asking isn't a member of it.
 * The two look the same, so an ID never reveals another tenant.
 */
export class OrganizationNotFound extends Schema.TaggedError<OrganizationNotFound>()(
  "OrganizationNotFound",
  {}
) {}

/**
 * The Organization has been suspended by an instance admin and cannot send
 * email until unsuspended.
 */
export class OrganizationSuspended extends Schema.TaggedError<OrganizationSuspended>()(
  "OrganizationSuspended",
  {}
) {}

/**
 * The Organization requires enrolled two-factor authentication for browser
 * sessions and MCP OAuth grants, and the acting user has not enabled 2FA.
 */
export class OrganizationTwoFactorRequired extends Schema.TaggedError<OrganizationTwoFactorRequired>()(
  "OrganizationTwoFactorRequired",
  {
    detail: Schema.String,
    organizationId: OrganizationIdSchema,
    organizationName: Schema.optionalKey(Schema.String),
  }
) {}

/**
 * Enabling Organization-required two-factor authentication requires the acting
 * owner or admin to enroll 2FA on their own account first to prevent lockout.
 */
export class TwoFactorEnrollmentRequired extends Schema.TaggedError<TwoFactorEnrollmentRequired>()(
  "TwoFactorEnrollmentRequired",
  {
    detail: Schema.String,
  }
) {}

/** The Organization has no postal address yet, and every Campaign must end with one. */
export class PostalAddressRequired extends Schema.TaggedError<PostalAddressRequired>()(
  "PostalAddressRequired",
  {}
) {}

/**
 * On hosted installs, open and click tracking require the Organization to
 * configure its own tracking domain so tracking links never share the hosted
 * service's domain.
 */
export class TrackingDomainRequired extends Schema.TaggedError<TrackingDomainRequired>()(
  "TrackingDomainRequired",
  {}
) {}

/**
 * The requested tracking domain is reserved by this install (`APP_URL` or
 * `PUBLIC_PAGES_URL`) or already assigned to another Organization.
 */
export class TrackingDomainUnavailable extends Schema.TaggedError<TrackingDomainUnavailable>()(
  "TrackingDomainUnavailable",
  {}
) {}

/**
 * Verifying or publishing DNS for a custom public pages domain requires
 * configuring a public pages domain first.
 */
export class PublicPagesDomainRequired extends Schema.TaggedError<PublicPagesDomainRequired>()(
  "PublicPagesDomainRequired",
  {}
) {}

/**
 * The requested public pages domain is reserved by this install (`APP_URL`,
 * `PUBLIC_PAGES_URL`, or CNAME target) or already assigned to another
 * Organization's tracking or public pages domain.
 */
export class PublicPagesDomainUnavailable extends Schema.TaggedError<PublicPagesDomainUnavailable>()(
  "PublicPagesDomainUnavailable",
  {}
) {}

/**
 * The requested public pages domain matches this Organization's own tracking
 * domain. Tracking and public pages must use distinct hostnames.
 */
export class PublicPagesDomainMatchesTrackingDomain extends Schema.TaggedError<PublicPagesDomainMatchesTrackingDomain>()(
  "PublicPagesDomainMatchesTrackingDomain",
  {}
) {}

/** Enabling an Organization's public web archive requires a URL slug. */
export class ArchiveSlugRequired extends Schema.TaggedError<ArchiveSlugRequired>()(
  "ArchiveSlugRequired",
  {}
) {}

/** Another Organization or Campaign already uses the requested archive slug. */
export class ArchiveSlugTaken extends Schema.TaggedError<ArchiveSlugTaken>()(
  "ArchiveSlugTaken",
  {}
) {}

/** Cross-Organization cloning is refused (for example, same Organization or different hosted Billing Accounts). */
export class CrossOrganizationCloneNotAllowed extends Schema.TaggedError<CrossOrganizationCloneNotAllowed>()(
  "CrossOrganizationCloneNotAllowed",
  {
    detail: Schema.String,
    reason: Schema.Literals(["same_organization", "different_billing_account"]),
  }
) {}
