import { Effect, Option, Schema } from "effect";
import { HttpClientRequest } from "effect/http";

import {
  LegalFooter,
  RecipientLocaleSchema,
} from "../i18n/recipient-locales.ts";
import { OrganizationIdSchema } from "../ids.ts";
import {
  DnsHostSchema,
  DomainName,
} from "../sending-domains/sending-domain.ts";
import { Count } from "../shared/count.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import { BrandKitSchema } from "./brand-kit.ts";
import {
  PublicArchiveDescription,
  PublicArchiveSlug,
  PublicArchiveTitle,
} from "./public-archive.ts";
import { TrackingPrivacyProfileSchema } from "./tracking-privacy.ts";

const MAX_NAME_LENGTH = 100;

/** Allowed Snooze duration presets (in days) selectable by Organizations for the Preference Center. */
export const ALLOWED_SNOOZE_PRESET_DAYS = [7, 14, 30, 60, 90] as const;

/** Default Snooze duration presets (in days) shown on the Preference Center. */
export const DEFAULT_SNOOZE_PRESETS_DAYS: readonly [
  SnoozePresetDay,
  ...SnoozePresetDay[],
] = [7, 30, 60];

/** Single allowed Snooze preset duration in days. */
export const SnoozePresetDaySchema = Schema.Literals(
  ALLOWED_SNOOZE_PRESET_DAYS
);

export type SnoozePresetDay = typeof SnoozePresetDaySchema.Type;

/** Validated Organization Snooze preset list (1–5 unique allowed day counts). */
export const SnoozePresetsDaysSchema = Schema.NonEmptyArray(
  SnoozePresetDaySchema
).check(
  Schema.isMaxLength(ALLOWED_SNOOZE_PRESET_DAYS.length, {
    message: `Choose at most ${ALLOWED_SNOOZE_PRESET_DAYS.length} snooze presets.`,
  }),
  Schema.isUnique({ message: "Choose each snooze duration once." })
);

/** Input payload for updating an Organization's Preference Center settings. */
export const PreferenceCenterSettingsInput = Schema.Struct({
  preferenceCenterShowBrandLogo: Schema.Boolean,
  preferenceCenterShowFrequency: Schema.Boolean,
  snoozePresetsDays: SnoozePresetsDaysSchema,
});

/** What people call the Organization. Spaces around it are trimmed. */
export const OrganizationName = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a name for your organization." }),
  Schema.isMaxLength(MAX_NAME_LENGTH, {
    message: `Use at most ${MAX_NAME_LENGTH} characters.`,
  }),
  noNulCharacters
);

const MAX_POSTAL_ADDRESS_LENGTH = 300;

const MAX_SUSPENSION_REASON_LENGTH = 500;

const MAX_PRIVACY_NOTICE_URL_LENGTH = 2048;

const MAX_GRIEVANCE_OFFICER_CONTACT_LENGTH = 500;

const UNKNOWN_PROTOCOL_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//iu;

const DANGEROUS_SCHEME_PATTERN =
  /(?:^|\s)(?:(?:javascript|vbscript|blob)\s*:|data:\S|(?:file|http|ftp):\/\/)/iu;

const HTTPS_ORIGIN_PREFIX_PATTERN = /^https:\/\/[^/]/u;

const WHITESPACE_OR_BACKSLASH_PATTERN = /[\s\\]/u;
const FORBIDDEN_MAILTO_CHARS_PATTERN = /[\s?&#<>\\]/u;
const ASCII_CONTROL_MAX = 0x1f;
const ASCII_DELETE = 0x7f;

const isValidMailtoContact = (raw: string) => {
  if (!raw.toLowerCase().startsWith("mailto:")) {
    return false;
  }

  const address = raw.slice("mailto:".length);

  if (address === "" || FORBIDDEN_MAILTO_CHARS_PATTERN.test(address)) {
    return false;
  }

  const atIndex = address.indexOf("@");

  if (atIndex <= 0 || atIndex !== address.lastIndexOf("@")) {
    return false;
  }

  const domain = address.slice(atIndex + 1);
  const dotIndex = domain.indexOf(".");

  return (
    dotIndex > 0 &&
    dotIndex < domain.length - 1 &&
    !domain.endsWith(".") &&
    !domain.includes("..")
  );
};

const hasControlCharacter = (raw: string) => {
  for (const character of raw) {
    const code = character.codePointAt(0) ?? 0;

    if (code <= ASCII_CONTROL_MAX || code === ASCII_DELETE) {
      return true;
    }
  }

  return false;
};

/** Returns `true` when `raw` is a clean `https://` URL with no credentials, whitespace, backslashes, or control characters. */
export const isValidPrivacyNoticeUrl = (raw: string) => {
  if (
    raw === "" ||
    raw.length > MAX_PRIVACY_NOTICE_URL_LENGTH ||
    hasControlCharacter(raw) ||
    WHITESPACE_OR_BACKSLASH_PATTERN.test(raw) ||
    !HTTPS_ORIGIN_PREFIX_PATTERN.test(raw)
  ) {
    return false;
  }

  const parsed = HttpClientRequest.toUrl(HttpClientRequest.get(raw));

  if (Option.isNone(parsed)) {
    return false;
  }

  return (
    parsed.value.protocol === "https:" &&
    parsed.value.username === "" &&
    parsed.value.password === "" &&
    parsed.value.hostname !== ""
  );
};

const isValidGrievanceOfficerContact = (raw: string) => {
  if (
    raw === "" ||
    raw.length > MAX_GRIEVANCE_OFFICER_CONTACT_LENGTH ||
    hasControlCharacter(raw)
  ) {
    return false;
  }

  const lower = raw.toLowerCase();

  if (lower.startsWith("https://")) {
    return isValidPrivacyNoticeUrl(raw);
  }

  if (lower.startsWith("mailto:")) {
    return isValidMailtoContact(raw);
  }

  if (
    DANGEROUS_SCHEME_PATTERN.test(raw) ||
    UNKNOWN_PROTOCOL_PATTERN.test(raw)
  ) {
    return false;
  }

  return !raw.includes("<") && !raw.includes(">");
};

/** Returns a safe clickable `href` (`https://` or `mailto:`) for a grievance officer contact, or `null` for plain text. */
export const grievanceOfficerHref = (raw: string) => {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();

  if (lower.startsWith("https://") && isValidPrivacyNoticeUrl(trimmed)) {
    return trimmed;
  }

  if (lower.startsWith("mailto:") && isValidMailtoContact(trimmed)) {
    return trimmed;
  }

  return null;
};

/** Optional HTTPS privacy notice URL (DPDPA Rule 3). */
export const PrivacyNoticeUrl = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a privacy notice URL." }),
  Schema.isMaxLength(MAX_PRIVACY_NOTICE_URL_LENGTH, {
    message: `Use at most ${MAX_PRIVACY_NOTICE_URL_LENGTH} characters.`,
  }),
  noNulCharacters,
  Schema.makeFilter(isValidPrivacyNoticeUrl, {
    message: "Privacy notice URL must start with https://.",
  })
);

/** Optional Grievance Officer contact (`https://` URL, `mailto:` email, or plain text/email; DPDPA Rule 3). */
export const GrievanceOfficerContact = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a grievance officer contact or URL." }),
  Schema.isMaxLength(MAX_GRIEVANCE_OFFICER_CONTACT_LENGTH, {
    message: `Use at most ${MAX_GRIEVANCE_OFFICER_CONTACT_LENGTH} characters.`,
  }),
  noNulCharacters,
  Schema.makeFilter(isValidGrievanceOfficerContact, {
    message:
      "Enter an https:// URL, mailto: address, or plain contact text without unsafe links.",
  })
);

/** Optional privacy notice URL form field accepting empty string to clear. */
export const OptionalPrivacyNoticeUrl = Schema.Trim.check(
  Schema.isMaxLength(MAX_PRIVACY_NOTICE_URL_LENGTH, {
    message: `Use at most ${MAX_PRIVACY_NOTICE_URL_LENGTH} characters.`,
  }),
  noNulCharacters,
  Schema.makeFilter((value) => value === "" || isValidPrivacyNoticeUrl(value), {
    message: "Privacy notice URL must start with https://.",
  })
);

/** Optional grievance officer contact form field accepting empty string to clear. */
export const OptionalGrievanceOfficerContact = Schema.Trim.check(
  Schema.isMaxLength(MAX_GRIEVANCE_OFFICER_CONTACT_LENGTH, {
    message: `Use at most ${MAX_GRIEVANCE_OFFICER_CONTACT_LENGTH} characters.`,
  }),
  noNulCharacters,
  Schema.makeFilter(
    (value) => value === "" || isValidGrievanceOfficerContact(value),
    {
      message:
        "Enter an https:// URL, mailto: address, or plain contact text without unsafe links.",
    }
  )
);

/** Default number of days Mailquilt retains rendered Transactional Message bodies and attachments before redacting them. */
export const DEFAULT_TRANSACTIONAL_BODY_RETENTION_DAYS = 30;

/** Minimum allowed Transactional Message body retention window (`0` = immediate redact-on-delivery). */
export const MIN_TRANSACTIONAL_BODY_RETENTION_DAYS = 0;

/** Maximum allowed Transactional Message body retention window, in days. */
export const MAX_TRANSACTIONAL_BODY_RETENTION_DAYS = 365;

/**
 * How many days (`0` to `365`) an Organization retains rendered Transactional
 * Message bodies and attachments after delivery. `0` enables immediate
 * redact-on-delivery for OTPs, password resets, and sensitive data while
 * keeping delivery metadata and bounce/complaint correlation.
 */
export const TransactionalBodyRetentionDays = Schema.Int.check(
  Schema.isBetween({
    maximum: MAX_TRANSACTIONAL_BODY_RETENTION_DAYS,
    minimum: MIN_TRANSACTIONAL_BODY_RETENTION_DAYS,
  })
).annotate({
  description: `Transactional Message body retention window in days (${MIN_TRANSACTIONAL_BODY_RETENTION_DAYS}–${MAX_TRANSACTIONAL_BODY_RETENTION_DAYS}; 0 = immediate redact-on-delivery).`,
});

/** Why an instance admin suspended an Organization. */
export const SuspensionReason = Schema.Trim.check(
  Schema.isNonEmpty({
    message: "Enter a reason for suspending the organization.",
  }),
  Schema.isMaxLength(MAX_SUSPENSION_REASON_LENGTH, {
    message: `Use at most ${MAX_SUSPENSION_REASON_LENGTH} characters.`,
  }),
  noNulCharacters
);

/**
 * Where the Organization can be reached by post, which every Campaign ends
 * with. One or more lines; spaces around it are trimmed.
 */
export const PostalAddress = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter your organization’s postal address." }),
  Schema.isMaxLength(MAX_POSTAL_ADDRESS_LENGTH, {
    message: `Use at most ${MAX_POSTAL_ADDRESS_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Optional onboarding goal selected during first-organization setup. */
export const OnboardingGoalSchema = Schema.Literals([
  "migrate_list",
  "start_newsletter",
  "client_brands",
  "transactional_api",
]);

export type OnboardingGoal = typeof OnboardingGoalSchema.Type;

/** What a member may do in an Organization. The creator is its owner. */
export const RoleSchema = Schema.Literals(["owner", "admin", "member"]);

export type Role = typeof RoleSchema.Type;

const ROLE_RANK: Record<Role, number> = {
  admin: 1,
  member: 0,
  owner: 2,
};

/** Whether `actual` meets or exceeds the `minimum` role (`owner` > `admin` > `member`). */
export const hasRole = (actual: Role, minimum: Role) =>
  ROLE_RANK[actual] >= ROLE_RANK[minimum];

/**
 * What an Organization's Tracking Domain CNAME check showed when it was last
 * checked. `status` is `"verified"` when at least one resolved CNAME target
 * matches `cnameTarget` (case-insensitive, trailing-dot normalized), and
 * `"unverified"` with `problem` (`"missing"` or `"wrong-target"`) otherwise.
 */
export const TrackingDomainCheck = Schema.Struct({
  checkedAt: Schema.DateTimeUtc,
  cnameTarget: Schema.String,
  dnsHost: DnsHostSchema,
  dnsZoneApex: Schema.NullOr(DomainName),
  foundTargets: Schema.Array(Schema.String),
  problem: Schema.NullOr(Schema.Literals(["missing", "wrong-target"])),
  status: Schema.Literals(["verified", "unverified"]),
});

/** An Organization, as one of its members sees it. */
export class Organization extends Schema.Class<Organization>("Organization")({
  id: OrganizationIdSchema,
  name: OrganizationName,
  /** Where it can be reached by post, or `null` until a member adds it. Campaigns can't be sent without it. */
  postalAddress: Schema.NullOr(PostalAddress),
  /** Recipient-facing BCP-47 locale for email footers, confirmation emails, and public pages. */
  recipientLocale: RecipientLocaleSchema,
  /** Optional statutory legal disclosure lines (such as a German § 5 DDG Impressum) appended to marketing and confirmation emails. */
  legalFooter: Schema.NullOr(LegalFooter),
  /** Optional HTTPS privacy notice URL surfaced on signup forms, confirmation emails, preference center, and GDPR/DPDPA exports. */
  privacyNoticeUrl: Schema.NullOr(PrivacyNoticeUrl),
  /** Optional Grievance Officer contact or HTTPS/mailto URL surfaced on signup forms, confirmation emails, preference center, and GDPR/DPDPA exports. */
  grievanceOfficerContact: Schema.NullOr(GrievanceOfficerContact),
  /** Default number of days (`0–365`) to retain rendered Transactional Message bodies and attachments before redaction (`0` = immediate redact-on-delivery). */
  transactionalBodyRetentionDays: TransactionalBodyRetentionDays,
  /** Organization-level Brand Kit applied as defaults in Markdown and visual email renderers, or `null` when unset. */
  brandKit: Schema.NullOr(BrandKitSchema),
  /** Whether the Organization's server-rendered public web archive (`/archive/:slug`) and RSS feed are enabled. */
  publicArchiveEnabled: Schema.Boolean,
  /** Unique lowercase URL slug for the Organization's public web archive, or `null` when unset. */
  publicArchiveSlug: Schema.NullOr(PublicArchiveSlug),
  /** Optional custom heading for the Organization's public web archive, or `null` to default to the Organization's name. */
  publicArchiveTitle: Schema.NullOr(PublicArchiveTitle),
  /** Optional description for the Organization's public web archive and RSS feed. */
  publicArchiveDescription: Schema.NullOr(PublicArchiveDescription),
  /** Optional onboarding goal selected during setup, or `null` when skipped. */
  onboardingGoal: Schema.NullOr(OnboardingGoalSchema),
  /** Custom hostname used for open and click tracking URLs, or `null` when unset. Required on hosted installs to enable tracking. */
  trackingDomain: Schema.NullOr(DomainName),
  /** When the custom tracking domain last passed CNAME verification, or `null` when unset or unverified. */
  trackingDomainVerifiedAt: Schema.NullOr(Schema.DateTimeUtc),
  /** Latest CNAME verification diagnostics for the tracking domain, or `null` before the first check or after a hostname change. */
  trackingDomainLastCheck: Schema.NullOr(TrackingDomainCheck),
  /** Custom hostname used for public pages (`/subscribe/*`, `/preferences`, `/unsubscribe`, `/confirm`, `/reconfirm`, `/archive/*`), or `null` when unset. */
  publicPagesDomain: Schema.NullOr(DomainName).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
  /** When the custom public pages domain last passed CNAME verification, or `null` when unset or unverified. */
  publicPagesDomainVerifiedAt: Schema.NullOr(Schema.DateTimeUtc).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
  /** Latest CNAME verification diagnostics for the public pages domain, or `null` before the first check or after a hostname change. */
  publicPagesDomainLastCheck: Schema.NullOr(TrackingDomainCheck).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
  /** When an instance admin suspended sending for this Organization, or `null` when active. */
  suspendedAt: Schema.NullOr(Schema.DateTimeUtc),
  /** Why an instance admin suspended this Organization, or `null` when active. */
  suspendedReason: Schema.NullOr(SuspensionReason),
  /** Whether the Organization requires enrolled two-factor authentication for browser sessions and MCP OAuth grants. */
  requireTwoFactor: Schema.Boolean,
  /** Organization default tracking privacy profile (`standard` or `strict_default_off`). */
  trackingPrivacyProfile: TrackingPrivacyProfileSchema,
  /** Configurable Snooze duration presets (in days) shown on the Preference Center. */
  snoozePresetsDays: SnoozePresetsDaysSchema.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(DEFAULT_SNOOZE_PRESETS_DAYS)),
    Schema.withConstructorDefault(Effect.succeed(DEFAULT_SNOOZE_PRESETS_DAYS))
  ),
  /** Whether the Preference Center shows the email frequency cadence selector. */
  preferenceCenterShowFrequency: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(true)),
    Schema.withConstructorDefault(Effect.succeed(true))
  ),
  /** Whether the Preference Center displays the Organization's Brand Kit logo. */
  preferenceCenterShowBrandLogo: Schema.Boolean.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(true)),
    Schema.withConstructorDefault(Effect.succeed(true))
  ),
  /** Whether this Organization belongs to the signed-in person's own hosted Billing Account. */
  ownBillingAccount: Schema.Boolean,
  /** The role of the person asking. */
  role: RoleSchema,
}) {}

/**
 * An Organization's two-factor authentication enforcement policy together with
 * member enrollment counts for the Organization Security settings view.
 */
export class OrganizationTwoFactorPolicy extends Schema.Class<OrganizationTwoFactorPolicy>(
  "OrganizationTwoFactorPolicy"
)({
  enrolledMemberCount: Count,
  requireTwoFactor: Schema.Boolean,
  totalMemberCount: Count,
}) {}

/** Write-only status of an Organization's Consent Manager webhook signing secret. */
export class ConsentManagerSecretStatus extends Schema.Class<ConsentManagerSecretStatus>(
  "ConsentManagerSecretStatus"
)({
  configured: Schema.Boolean,
  prefix: Schema.NullOr(Schema.String),
}) {}

/** Returned once when rotating an Organization's Consent Manager webhook signing secret. */
export class ConsentManagerSecretRotated extends Schema.Class<ConsentManagerSecretRotated>(
  "ConsentManagerSecretRotated"
)({
  prefix: Schema.String,
  secret: Schema.String,
}) {}

/**
 * Resource counts shown in the Organization navigation sidebar. Collections
 * that grow with an audience (`campaigns`, `contacts`, `suppressions`,
 * `templates`) are capped at `PAGE_TOTAL_CAP` (10,000) and report overflow via
 * their corresponding `*Capped` flag.
 */
export class SidebarCounts extends Schema.Class<SidebarCounts>("SidebarCounts")(
  {
    automations: Count,
    campaigns: Count,
    campaignsCapped: Schema.Boolean,
    contactFields: Count,
    contacts: Count,
    contactsCapped: Schema.Boolean,
    domains: Count,
    lists: Count,
    providers: Count,
    segments: Count,
    suppressions: Count,
    suppressionsCapped: Schema.Boolean,
    tags: Count,
    templates: Count,
    templatesCapped: Schema.Boolean,
  }
) {}
