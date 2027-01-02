import type {
  ClickBotReason,
  IncomingWebhookDeliveryOutcome,
  IncomingWebhookMapping,
  JsonValue,
  ProofingBlockAnchor,
  StoredTransactionalAttachmentValue,
  TransactionalAttachmentMetadataValue,
} from "@repo/domain";
import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

/**
 * The first of the five tables Better Auth reads and writes (with `sessions`,
 * `accounts`, `verifications` and `two_factors`), named as it expects them:
 * plural models (`modelName` in its options) and snake_case columns (through
 * Kysely's `CamelCasePlugin`). Better Auth generates the IDs.
 */
export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    /** Can see and change the install's settings. Better Auth shows it in the session and never lets sign-up set it. */
    instanceAdmin: boolean("instance_admin").notNull().default(false),
    /** Whether sign-in requires a second factor (authenticator app or backup code). Better Auth sets it after TOTP enrolment is verified. */
    twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
    /** Optional preferred dashboard UI BCP-47 locale (`null` follows browser language). */
    uiLocale: text("ui_locale"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("users_email_lower_idx").on(sql`lower(${table.email})`),
    check(
      "users_ui_locale_check",
      sql`${table.uiLocale} is null or (${table.uiLocale} ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' and char_length(${table.uiLocale}) <= 35)`
    ),
  ]
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("sessions_user_id_idx").on(table.userId),
    index("sessions_expires_at_idx").on(table.expiresAt),
  ]
);

export const accounts = pgTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("accounts_user_id_idx").on(table.userId),
    uniqueIndex("accounts_provider_id_account_id_key").on(
      table.providerId,
      table.accountId
    ),
  ]
);

export const verifications = pgTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("verifications_identifier_idx").on(table.identifier),
    index("verifications_expires_at_idx").on(table.expiresAt),
  ]
);

/**
 * A user's two-factor authentication enrolment for Better Auth's `twoFactor`
 * plugin: the encrypted TOTP secret and backup codes, whether enrolment has
 * been verified with a code from the authenticator app, and the account's
 * consecutive failed verification count and temporary lockout window.
 */
export const twoFactors = pgTable(
  "two_factors",
  {
    id: text("id").primaryKey(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: text("user_id")
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: "cascade" }),
    verified: boolean("verified").notNull().default(false),
    failedVerificationCount: integer("failed_verification_count")
      .notNull()
      .default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
  },
  (table) => [
    check(
      "two_factors_failed_verification_count_check",
      sql`${table.failedVerificationCount} >= 0`
    ),
  ]
);

/** One fixed-window counter per rate-limit key, for the `RateLimiter` port. */
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull(),
    resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("rate_limits_reset_at_idx").on(table.resetAt),
    check("rate_limits_count_check", sql`${table.count} >= 0`),
  ]
);

/**
 * The install itself: one row, written by first-run setup in the same
 * transaction as the instance admin, so setup can never run twice. Who may
 * sign up, and the System Mailer saved on the settings page. The System
 * Mailer's `credentials` are sealed like a Provider Connection's (ADR 0009),
 * bound to `instance:system_mailer`.
 */
export const instance = pgTable(
  "instance",
  {
    id: boolean("id").primaryKey().default(true),
    signUp: text("sign_up").notNull().default("invite-only"),
    telemetryId: uuid("telemetry_id").notNull().defaultRandom(),
    telemetryEnabled: boolean("telemetry_enabled").notNull().default(true),
    systemMailerFromName: text("system_mailer_from_name"),
    systemMailerFromEmail: text("system_mailer_from_email"),
    systemMailerProvider: text("system_mailer_provider"),
    systemMailerSettings: jsonb("system_mailer_settings"),
    systemMailerCredentials: text("system_mailer_credentials"),
    systemMailerCredentialsKeyVersion: integer(
      "system_mailer_credentials_key_version"
    ),
    setUpAt: timestamp("set_up_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: updatedAt(),
  },
  (table) => [
    check("instance_id_check", sql`${table.id}`),
    check(
      "instance_sign_up_check",
      sql`${table.signUp} in ('invite-only', 'open')`
    ),
    check(
      "instance_system_mailer_check",
      sql`(${table.systemMailerFromEmail} is null) = (${table.systemMailerProvider} is null) and (${table.systemMailerFromEmail} is null) = (${table.systemMailerSettings} is null)`
    ),
    check(
      "instance_system_mailer_provider_check",
      sql`${table.systemMailerProvider} is null or ${table.systemMailerProvider} in ('smtp', 'ses', 'mailgun', 'postmark', 'sendgrid', 'lettermint')`
    ),
    check(
      "instance_system_mailer_credentials_check",
      sql`(${table.systemMailerCredentials} is null) = (${table.systemMailerCredentialsKeyVersion} is null) and (${table.systemMailerCredentials} is null or ${table.systemMailerSettings} is not null) and (${table.systemMailerProvider} is null or ${table.systemMailerProvider} = 'smtp' or ${table.systemMailerCredentials} is not null)`
    ),
  ]
);

/**
 * Hosted billing owner (`bac_…`, ADR 0028). Holds the Merchant of Record
 * (Creem) customer/subscription identifiers, Plan tier, lifecycle status,
 * add-on quantities, and lifecycle timestamps. Unused on self-hosted installs
 * (`MAILQUILT_HOSTED=false`).
 */
export const billingAccounts = pgTable(
  "billing_accounts",
  {
    id: text("id").primaryKey(),
    ownerUserId: text("owner_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    provider: text("provider").notNull().default("creem"),
    providerCustomerId: text("provider_customer_id"),
    providerSubscriptionId: text("provider_subscription_id"),
    plan: text("plan").notNull().default("pro"),
    billingInterval: text("billing_interval").notNull().default("monthly"),
    status: text("status").notNull().default("trialing"),
    extraBurstBlocks: integer("extra_burst_blocks").notNull().default(0),
    extraOrganizations: integer("extra_organizations").notNull().default(0),
    extraVolumeBlocks: integer("extra_volume_blocks").notNull().default(0),
    betaMonthlyLimit: integer("beta_monthly_limit"),
    trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
    trialExtendedAt: timestamp("trial_extended_at", { withTimezone: true }),
    firstSendAt: timestamp("first_send_at", { withTimezone: true }),
    graceEndsAt: timestamp("grace_ends_at", { withTimezone: true }),
    readOnlySince: timestamp("read_only_since", { withTimezone: true }),
    deleteAfter: timestamp("delete_after", { withTimezone: true }),
    readOnlyLastReminderDay: integer("read_only_last_reminder_day"),
    highVolumeVerificationRequestedAt: timestamp(
      "high_volume_verification_requested_at",
      {
        withTimezone: true,
      }
    ),
    highVolumeVerifiedAt: timestamp("high_volume_verified_at", {
      withTimezone: true,
    }),
    lastWebhookOccurredAt: timestamp("last_webhook_occurred_at", {
      withTimezone: true,
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("billing_accounts_owner_user_id_idx").on(table.ownerUserId),
    index("billing_accounts_status_idx").on(table.status),
    uniqueIndex("billing_accounts_provider_customer_id_key")
      .on(table.provider, table.providerCustomerId)
      .where(sql`${table.providerCustomerId} is not null`),
    uniqueIndex("billing_accounts_provider_subscription_id_key")
      .on(table.provider, table.providerSubscriptionId)
      .where(sql`${table.providerSubscriptionId} is not null`),
    check(
      "billing_accounts_provider_check",
      sql`${table.provider} in ('creem')`
    ),
    check(
      "billing_accounts_plan_check",
      sql`${table.plan} in ('starter', 'pro', 'scale', 'agency')`
    ),
    check(
      "billing_accounts_billing_interval_check",
      sql`${table.billingInterval} in ('monthly', 'annual')`
    ),
    check(
      "billing_accounts_status_check",
      sql`${table.status} in ('trialing', 'beta', 'active', 'past_due', 'read_only')`
    ),
    check(
      "billing_accounts_extra_organizations_check",
      sql`${table.extraOrganizations} >= 0 and (${table.plan} in ('pro', 'scale', 'agency') or ${table.extraOrganizations} = 0)`
    ),
    check(
      "billing_accounts_extra_burst_blocks_check",
      sql`${table.extraBurstBlocks} >= 0 and (${table.plan} in ('pro', 'agency') or ${table.extraBurstBlocks} = 0)`
    ),
    check(
      "billing_accounts_extra_volume_blocks_check",
      sql`${table.extraVolumeBlocks} >= 0 and (${table.plan} in ('scale', 'agency') or ${table.extraVolumeBlocks} = 0)`
    ),
    check(
      "billing_accounts_beta_monthly_limit_check",
      sql`${table.betaMonthlyLimit} is null or (${table.status} = 'beta' and ${table.betaMonthlyLimit} > 0)`
    ),
    check(
      "billing_accounts_provider_ids_check",
      sql`${table.providerSubscriptionId} is null or ${table.providerCustomerId} is not null`
    ),
    check(
      "billing_accounts_trial_ends_at_check",
      sql`${table.status} <> 'trialing' or ${table.trialEndsAt} is not null`
    ),
    check(
      "billing_accounts_trial_extended_at_check",
      sql`${table.trialExtendedAt} is null or ${table.trialEndsAt} is not null`
    ),
    check(
      "billing_accounts_grace_ends_at_check",
      sql`(${table.status} = 'past_due') = (${table.graceEndsAt} is not null)`
    ),
    check(
      "billing_accounts_read_only_pair_check",
      sql`(${table.readOnlySince} is null) = (${table.deleteAfter} is null) and (${table.readOnlySince} is null or ${table.deleteAfter} > ${table.readOnlySince})`
    ),
    check(
      "billing_accounts_read_only_status_check",
      sql`(${table.status} = 'read_only') = (${table.readOnlySince} is not null)`
    ),
    check(
      "billing_accounts_read_only_reminder_day_check",
      sql`${table.readOnlyLastReminderDay} is null or (${table.readOnlySince} is not null and ${table.readOnlyLastReminderDay} in (1, 23, 29))`
    ),
  ]
);

/**
 * Processed Merchant of Record webhook event IDs, recorded in the same
 * transaction as the Billing Account state transition for atomic replay
 * deduplication (ADR 0028).
 */
export const billingWebhookEvents = pgTable(
  "billing_webhook_events",
  {
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      columns: [table.provider, table.eventId],
      name: "billing_webhook_events_pkey",
    }),
    index("billing_webhook_events_processed_at_idx").on(table.processedAt),
    check(
      "billing_webhook_events_provider_check",
      sql`${table.provider} in ('creem')`
    ),
  ]
);

/** The tenant. Every Organization's data is scoped by its ID (`org_…`). */
export const organizations = pgTable(
  "organizations",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    /** Hosted Billing Account owning this Organization (`bac_…`), or `null` on self-hosted installs (ADR 0028). */
    billingAccountId: text("billing_account_id").references(
      () => billingAccounts.id,
      { onDelete: "set null" }
    ),
    /** Where it can be reached by post; every Campaign ends with it. `null` until a member adds it. */
    postalAddress: text("postal_address"),
    /** Recipient-facing BCP-47 locale for email footers, confirmation emails, and public pages. */
    recipientLocale: text("recipient_locale").notNull().default("en"),
    /** Optional statutory legal disclosure text appended to marketing and confirmation emails. */
    legalFooter: text("legal_footer"),
    /** Optional HTTPS privacy notice URL (DPDPA Rule 3). */
    privacyNoticeUrl: text("privacy_notice_url"),
    /** Optional Grievance Officer contact or HTTPS/mailto URL (DPDPA Rule 3). */
    grievanceOfficerContact: text("grievance_officer_contact"),
    /** Raw base64url ciphertext sealed under `CredentialCipher` (ADR 0009) for the Organization's Consent Manager webhook signing secret (`cmsec_…`). */
    consentManagerSecretCiphertext: text("consent_manager_secret_ciphertext"),
    /** Key version in `ENCRYPTION_KEYS` that sealed `consent_manager_secret_ciphertext`. */
    consentManagerSecretKeyVersion: integer(
      "consent_manager_secret_key_version"
    ),
    /** Short non-secret display prefix (`cmsec_…`) for the Consent Manager webhook signing secret. */
    consentManagerSecretPrefix: text("consent_manager_secret_prefix"),
    /** Default retention window (`0–365` days) for Transactional Message bodies and attachments (`0` = immediate redact-on-delivery). */
    transactionalBodyRetentionDays: integer("transactional_body_retention_days")
      .notNull()
      .default(30),
    /** Organization-level Brand Kit JSONB applied as defaults in Markdown and visual email renderers, or `null` when unset. */
    brandKit: jsonb("brand_kit_json"),
    /** Whether the Organization's server-rendered public web archive (`/archive/:slug`) and RSS feed are enabled. */
    publicArchiveEnabled: boolean("public_archive_enabled")
      .notNull()
      .default(false),
    /** Unique lowercase URL slug for the Organization's public web archive, or `null` when unset. */
    publicArchiveSlug: text("public_archive_slug"),
    /** Optional custom heading for the Organization's public web archive (`<= 120` chars). */
    publicArchiveTitle: text("public_archive_title"),
    /** Optional short description for the Organization's public web archive and RSS feed (`<= 300` chars). */
    publicArchiveDescription: text("public_archive_description"),
    /** Optional onboarding goal picked during setup, or `null` when skipped. */
    onboardingGoal: text("onboarding_goal"),
    /** Custom hostname for open and click tracking links, or `null` when unset. */
    trackingDomain: text("tracking_domain"),
    /** When the custom tracking domain last passed live CNAME verification, or `null` when unset or unverified. */
    trackingDomainVerifiedAt: timestamp("tracking_domain_verified_at", {
      withTimezone: true,
    }),
    /** Latest CNAME verification diagnostics for the custom tracking domain, or `null` before first check or after a change. */
    trackingDomainLastCheck: jsonb("tracking_domain_last_check"),
    /** Custom hostname for hosted/self-hosted public pages (subscribe, preferences, confirm, archive, proof), or `null` when unset. */
    publicPagesDomain: text("public_pages_domain"),
    /** When the custom public pages domain last passed live CNAME verification, or `null` when unset or unverified. */
    publicPagesDomainVerifiedAt: timestamp("public_pages_domain_verified_at", {
      withTimezone: true,
    }),
    /** Latest CNAME verification diagnostics for the custom public pages domain, or `null` before first check or after a change. */
    publicPagesDomainLastCheck: jsonb("public_pages_domain_last_check"),
    /** Configurable Snooze duration presets (in days) shown on the Preference Center. */
    snoozePresetsDays: integer("snooze_presets_days")
      .array()
      .notNull()
      .default(sql`array[7, 30, 60]::integer[]`),
    /** Whether the Preference Center shows the email frequency cadence selector. */
    preferenceCenterShowFrequency: boolean("preference_center_show_frequency")
      .notNull()
      .default(true),
    /** Whether the Preference Center displays the Organization's Brand Kit logo. */
    preferenceCenterShowBrandLogo: boolean("preference_center_show_brand_logo")
      .notNull()
      .default(true),
    /** Whether browser sessions and MCP OAuth grants require enrolled two-factor authentication. */
    requireTwoFactor: boolean("require_two_factor").notNull().default(false),
    /** Organization default tracking privacy profile (`standard` or `strict_default_off`). */
    trackingPrivacyProfile: text("tracking_privacy_profile")
      .notNull()
      .default("standard"),
    /** When an instance admin suspended sending for this Organization, or `null` when active. */
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
    /** Why an instance admin suspended this Organization, or `null` when active. */
    suspendedReason: text("suspended_reason"),
    /** Built-in email address check policy (`mx`, `disposableSignup`, `disposableImport`, `role`). */
    addressCheckSettings: jsonb("address_check_settings")
      .notNull()
      .default(
        sql`'{"mx":"block","disposableSignup":"block","disposableImport":"flag","role":"flag"}'::jsonb`
      ),
    /** Optional per-Organization monthly soft send alert threshold (hosted Billing Accounts; triggers one owner alert email without blocking sends). */
    monthlySoftSendQuota: bigint("monthly_soft_send_quota", {
      mode: "number",
    }),
    /** Optional per-Organization monthly hard send cap (hosted Billing Accounts; blocks new sends for this Organization once reached without affecting siblings). */
    monthlyHardSendQuota: bigint("monthly_hard_send_quota", {
      mode: "number",
    }),
    /** Random 32-byte per-Organization HMAC-SHA256 key sealed under `CredentialCipher` (ADR 0009, ADR 0049) for keyed-hash Suppressions. */
    suppressionHashKeyCiphertext: text("suppression_hash_key_ciphertext"),
    /** Key version in `ENCRYPTION_KEYS` that sealed `suppression_hash_key_ciphertext`. */
    suppressionHashKeyVersion: integer("suppression_hash_key_version"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("organizations_billing_account_created_id_idx").on(
      table.billingAccountId,
      table.createdAt,
      table.id
    ),
    check(
      "organizations_address_check_settings_check",
      sql`jsonb_typeof(${table.addressCheckSettings}) = 'object' and (${table.addressCheckSettings}->>'mx') in ('block', 'flag', 'off') and (${table.addressCheckSettings}->>'disposableSignup') in ('block', 'flag', 'off') and (${table.addressCheckSettings}->>'disposableImport') in ('block', 'flag', 'off') and (${table.addressCheckSettings}->>'role') in ('block', 'flag', 'off')`
    ),
    check(
      "organizations_onboarding_goal_check",
      sql`${table.onboardingGoal} is null or ${table.onboardingGoal} in ('migrate_list', 'start_newsletter', 'client_brands', 'transactional_api')`
    ),
    check(
      "organizations_tracking_privacy_profile_check",
      sql`${table.trackingPrivacyProfile} in ('standard', 'strict_default_off')`
    ),
    check(
      "organizations_recipient_locale_check",
      sql`${table.recipientLocale} ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' and char_length(${table.recipientLocale}) <= 35`
    ),
    check(
      "organizations_legal_footer_check",
      sql`${table.legalFooter} is null or (char_length(${table.legalFooter}) > 0 and char_length(${table.legalFooter}) <= 2000)`
    ),
    check(
      "organizations_privacy_notice_url_check",
      sql`${table.privacyNoticeUrl} is null or (char_length(${table.privacyNoticeUrl}) <= 2048 and ${table.privacyNoticeUrl} ~ '^https://' and ${table.privacyNoticeUrl} !~ '[[:space:]\\\\]')`
    ),
    check(
      "organizations_grievance_officer_contact_check",
      sql`${table.grievanceOfficerContact} is null or (char_length(${table.grievanceOfficerContact}) > 0 and char_length(${table.grievanceOfficerContact}) <= 500)`
    ),
    check(
      "organizations_consent_manager_secret_pair_check",
      sql`(${table.consentManagerSecretCiphertext} is null) = (${table.consentManagerSecretPrefix} is null)`
    ),
    check(
      "organizations_consent_manager_secret_key_version_check",
      sql`${table.consentManagerSecretKeyVersion} is null or ${table.consentManagerSecretKeyVersion} >= 1`
    ),
    check(
      "organizations_consent_manager_secret_version_pair_check",
      sql`(${table.consentManagerSecretCiphertext} is null) = (${table.consentManagerSecretKeyVersion} is null)`
    ),
    check(
      "organizations_transactional_body_retention_days_check",
      sql`${table.transactionalBodyRetentionDays} between 0 and 365`
    ),
    check(
      "organizations_brand_kit_json_check",
      sql`${table.brandKit} is null or jsonb_typeof(${table.brandKit}) = 'object'`
    ),
    check(
      "organizations_public_archive_slug_required_check",
      sql`not ${table.publicArchiveEnabled} or ${table.publicArchiveSlug} is not null`
    ),
    check(
      "organizations_public_archive_slug_format_check",
      sql`${table.publicArchiveSlug} is null or (${table.publicArchiveSlug} = lower(${table.publicArchiveSlug}) and ${table.publicArchiveSlug} ~ '^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$')`
    ),
    check(
      "organizations_public_archive_title_check",
      sql`${table.publicArchiveTitle} is null or (char_length(${table.publicArchiveTitle}) > 0 and char_length(${table.publicArchiveTitle}) <= 120)`
    ),
    check(
      "organizations_public_archive_description_check",
      sql`${table.publicArchiveDescription} is null or (char_length(${table.publicArchiveDescription}) > 0 and char_length(${table.publicArchiveDescription}) <= 300)`
    ),
    uniqueIndex("organizations_public_archive_slug_key")
      .on(sql`lower(${table.publicArchiveSlug})`)
      .where(sql`${table.publicArchiveSlug} is not null`),
    check(
      "organizations_suspension_pair_check",
      sql`(${table.suspendedAt} is null) = (${table.suspendedReason} is null)`
    ),
    check(
      "organizations_tracking_domain_lowercase_check",
      sql`${table.trackingDomain} is null or ${table.trackingDomain} = lower(${table.trackingDomain})`
    ),
    check(
      "organizations_tracking_domain_verified_check",
      sql`${table.trackingDomainVerifiedAt} is null or ${table.trackingDomain} is not null`
    ),
    check(
      "organizations_tracking_domain_last_check_check",
      sql`${table.trackingDomainLastCheck} is null or (${table.trackingDomain} is not null and jsonb_typeof(${table.trackingDomainLastCheck}) = 'object')`
    ),
    uniqueIndex("organizations_tracking_domain_unique")
      .on(table.trackingDomain)
      .where(sql`${table.trackingDomain} is not null`),
    check(
      "organizations_snooze_presets_days_check",
      sql`cardinality(${table.snoozePresetsDays}) between 1 and 5 and array_position(${table.snoozePresetsDays}, null) is null and ${table.snoozePresetsDays} <@ array[7, 14, 30, 60, 90]::integer[]`
    ),
    check(
      "organizations_public_pages_domain_lowercase_check",
      sql`${table.publicPagesDomain} is null or ${table.publicPagesDomain} = lower(${table.publicPagesDomain})`
    ),
    check(
      "organizations_public_pages_domain_verified_check",
      sql`${table.publicPagesDomainVerifiedAt} is null or ${table.publicPagesDomain} is not null`
    ),
    check(
      "organizations_public_pages_domain_last_check_check",
      sql`${table.publicPagesDomainLastCheck} is null or (${table.publicPagesDomain} is not null and jsonb_typeof(${table.publicPagesDomainLastCheck}) = 'object')`
    ),
    check(
      "organizations_public_pages_domain_distinct_check",
      sql`${table.publicPagesDomain} is null or ${table.trackingDomain} is null or ${table.publicPagesDomain} <> ${table.trackingDomain}`
    ),
    uniqueIndex("organizations_public_pages_domain_unique")
      .on(table.publicPagesDomain)
      .where(sql`${table.publicPagesDomain} is not null`),
    check(
      "organizations_monthly_soft_send_quota_check",
      sql`${table.monthlySoftSendQuota} is null or ${table.monthlySoftSendQuota} > 0`
    ),
    check(
      "organizations_monthly_hard_send_quota_check",
      sql`${table.monthlyHardSendQuota} is null or ${table.monthlyHardSendQuota} > 0`
    ),
    check(
      "organizations_monthly_send_quota_order_check",
      sql`${table.monthlySoftSendQuota} is null or ${table.monthlyHardSendQuota} is null or ${table.monthlySoftSendQuota} <= ${table.monthlyHardSendQuota}`
    ),
    check(
      "organizations_suppression_hash_key_pair_check",
      sql`(${table.suppressionHashKeyCiphertext} is null) = (${table.suppressionHashKeyVersion} is null)`
    ),
    check(
      "organizations_suppression_hash_key_version_check",
      sql`${table.suppressionHashKeyVersion} is null or ${table.suppressionHashKeyVersion} >= 1`
    ),
  ]
);

/**
 * Per-Organization monthly (or trial-window) accepted email send volume and
 * idempotent 80%/100% owner alert timestamps for hosted Billing Accounts
 * (ADR 0028). Unused on self-hosted installs (`MAILQUILT_HOSTED=false`).
 */
export const billingUsagePeriods = pgTable(
  "billing_usage_periods",
  {
    billingAccountId: text("billing_account_id")
      .notNull()
      .references(() => billingAccounts.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").notNull(),
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    sentCount: bigint("sent_count", { mode: "number" }).notNull().default(0),
    alert80SentAt: timestamp("alert_80_sent_at", { withTimezone: true }),
    alert100SentAt: timestamp("alert_100_sent_at", { withTimezone: true }),
    orgSoftQuotaAlertSentAt: timestamp("org_soft_quota_alert_sent_at", {
      withTimezone: true,
    }),
  },
  (table) => [
    primaryKey({
      columns: [
        table.billingAccountId,
        table.organizationId,
        table.periodStart,
      ],
      name: "billing_usage_periods_pkey",
    }),
    index("billing_usage_periods_organization_id_idx").on(table.organizationId),
    index("billing_usage_periods_account_period_idx").on(
      table.billingAccountId,
      table.periodStart
    ),
    check(
      "billing_usage_periods_sent_count_check",
      sql`${table.sentCount} >= 0`
    ),
    check(
      "billing_usage_periods_period_range_check",
      sql`${table.periodEnd} > ${table.periodStart}`
    ),
  ]
);

/** A user's place in an Organization (`mem_…`), with their role. */
export const members = pgTable(
  "members",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique("members_organization_id_user_id_key").on(
      table.organizationId,
      table.userId
    ),
    index("members_user_id_idx").on(table.userId),
    check(
      "members_role_check",
      sql`${table.role} in ('owner', 'admin', 'member')`
    ),
  ]
);

/**
 * A pending or settled invitation to join an Organization (`inv_…`).
 * Only one active (unaccepted, unrevoked) invitation may exist per
 * `(organization_id, lower(email))` at a time.
 */
export const invitations = pgTable(
  "invitations",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").notNull(),
    invitedByUserId: text("invited_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    index("invitations_organization_id_idx").on(table.organizationId),
    index("invitations_invited_by_user_id_idx").on(table.invitedByUserId),
    index("invitations_email_lower_idx").on(sql`lower(${table.email})`),
    uniqueIndex("invitations_pending_org_email_key")
      .on(table.organizationId, sql`lower(${table.email})`)
      .where(sql`${table.acceptedAt} is null and ${table.revokedAt} is null`),
    check(
      "invitations_role_check",
      sql`${table.role} in ('owner', 'admin', 'member')`
    ),
    check(
      "invitations_state_check",
      sql`not (${table.acceptedAt} is not null and ${table.revokedAt} is not null)`
    ),
  ]
);

/**
 * A pending or settled hosted Organization ownership transfer across Billing
 * Accounts (`otr_…`, ADR 0028). At most one `pending` transfer may exist per
 * Organization at any time.
 */
export const organizationOwnershipTransfers = pgTable(
  "organization_ownership_transfers",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    sourceBillingAccountId: text("source_billing_account_id").notNull(),
    targetBillingAccountId: text("target_billing_account_id").notNull(),
    initiatedByUserId: text("initiated_by_user_id"),
    initiatorEmail: text("initiator_email").notNull(),
    targetOwnerUserId: text("target_owner_user_id"),
    targetOwnerEmail: text("target_owner_email").notNull(),
    initiatorStaysAsAdmin: boolean("initiator_stays_as_admin")
      .notNull()
      .default(true),
    status: text("status").notNull().default("pending"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelledByUserId: text("cancelled_by_user_id"),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "org_transfers_organization_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.sourceBillingAccountId],
      foreignColumns: [billingAccounts.id],
      name: "org_transfers_source_billing_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.targetBillingAccountId],
      foreignColumns: [billingAccounts.id],
      name: "org_transfers_target_billing_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.initiatedByUserId],
      foreignColumns: [users.id],
      name: "org_transfers_initiated_by_fkey",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.targetOwnerUserId],
      foreignColumns: [users.id],
      name: "org_transfers_target_owner_fkey",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.cancelledByUserId],
      foreignColumns: [users.id],
      name: "org_transfers_cancelled_by_fkey",
    }).onDelete("set null"),
    index("org_transfers_organization_id_idx").on(table.organizationId),
    index("org_transfers_source_billing_idx").on(table.sourceBillingAccountId),
    index("org_transfers_target_billing_idx").on(table.targetBillingAccountId),
    index("org_transfers_initiated_by_idx").on(table.initiatedByUserId),
    index("org_transfers_target_owner_idx").on(table.targetOwnerUserId),
    index("org_transfers_cancelled_by_idx").on(table.cancelledByUserId),
    index("org_transfers_expires_at_idx").on(table.expiresAt),
    uniqueIndex("org_transfers_pending_org_key")
      .on(table.organizationId)
      .where(sql`${table.status} = 'pending'`),
    check(
      "org_transfers_status_check",
      sql`${table.status} in ('pending', 'accepted', 'cancelled', 'expired')`
    ),
    check(
      "org_transfers_distinct_accounts_check",
      sql`${table.sourceBillingAccountId} <> ${table.targetBillingAccountId}`
    ),
    check(
      "org_transfers_state_timestamps_check",
      sql`(${table.status} = 'accepted' and ${table.completedAt} is not null and ${table.cancelledAt} is null and ${table.cancelledByUserId} is null) or (${table.status} = 'cancelled' and ${table.cancelledAt} is not null and ${table.completedAt} is null) or (${table.status} in ('pending', 'expired') and ${table.completedAt} is null and ${table.cancelledAt} is null and ${table.cancelledByUserId} is null)`
    ),
  ]
);

/**
 * One person in an Organization (`cnt_…`). The address is kept as entered and
 * unique per Organization regardless of case. `(organization_id, id)` is
 * unique so a Subscription's foreign keys can require its List and its
 * Contact to belong to the same Organization. `opted_out_at` is when the
 * Contact chose to stop all email from the Organization (an Opt-out); no
 * Campaign is sent to them after it.
 */
export const contacts = pgTable(
  "contacts",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    /** Per-Organization HMAC-SHA256 digest of normalized lowercase email for index-friendly keyed-hash Suppression matching (ADR 0049). */
    emailHash: text("email_hash"),
    /** Optional Contact preferred BCP-47 locale (e.g. `de`, `fr-CA`, `ar`) used for multilingual Campaign variant selection and Segments. */
    locale: text("locale"),
    /** Nullable per-Contact open-tracking pixel permission (`null` inherits Org profile). */
    openPixelAllowed: boolean("open_pixel_allowed"),
    /** Nullable per-Contact click-profiling permission (`null` inherits Org profile). */
    clickProfilingAllowed: boolean("click_profiling_allowed"),
    /** Address hygiene and third-party verification flags recorded for this Contact. */
    addressFlags: text("address_flags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** When an external address verification integration last checked this Contact's email. */
    addressVerifiedAt: timestamp("address_verified_at", { withTimezone: true }),
    /** Latest status from an external address verification integration, paired with `address_verified_at`. */
    addressVerificationStatus: text("address_verification_status"),
    /** Optional temporary marketing pause deadline (`null` when not snoozed). */
    snoozedUntil: timestamp("snoozed_until", { withTimezone: true }),
    /** Recipient-chosen marketing email cadence (`all`, `weekly`, or `monthly`). */
    emailFrequency: text("email_frequency").notNull().default("all"),
    optedOutAt: timestamp("opted_out_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("contacts_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    uniqueIndex("contacts_organization_id_email_key").on(
      table.organizationId,
      sql`lower(${table.email})`
    ),
    index("contacts_org_email_trgm_idx").using(
      "gin",
      table.organizationId,
      sql`lower(${table.email}) gin_trgm_ops`
    ),
    index("contacts_org_address_flags_gin_idx")
      .using("gin", table.organizationId, table.addressFlags)
      .where(sql`cardinality(${table.addressFlags}) > 0`),
    index("contacts_org_id_flagged_idx")
      .on(table.organizationId, table.id)
      .where(sql`cardinality(${table.addressFlags}) > 0`),
    index("contacts_org_created_at_idx").on(
      table.organizationId,
      table.createdAt
    ),
    index("contacts_org_opted_out_at_idx")
      .on(table.organizationId, table.optedOutAt)
      .where(sql`${table.optedOutAt} is not null`),
    index("contacts_org_snoozed_until_idx")
      .on(table.organizationId, table.snoozedUntil, table.id)
      .where(sql`${table.snoozedUntil} is not null`),
    index("contacts_org_email_frequency_idx")
      .on(table.organizationId, table.emailFrequency, table.id)
      .where(sql`${table.emailFrequency} <> 'all'`),
    index("contacts_org_locale_idx")
      .on(table.organizationId, sql`lower(${table.locale})`)
      .where(sql`${table.locale} is not null`),
    index("contacts_org_email_hash_idx")
      .on(table.organizationId, table.emailHash)
      .where(sql`${table.emailHash} is not null`),
    check(
      "contacts_email_hash_format_check",
      sql`${table.emailHash} is null or ${table.emailHash} ~ '^[0-9a-f]{64}$'`
    ),
    check(
      "contacts_email_frequency_check",
      sql`${table.emailFrequency} in ('all', 'weekly', 'monthly')`
    ),
    check(
      "contacts_locale_check",
      sql`${table.locale} is null or (${table.locale} ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' and char_length(${table.locale}) <= 35)`
    ),
    check(
      "contacts_address_flags_valid_check",
      sql`${table.addressFlags} <@ array['disposable', 'no_mx', 'role', 'vendor-invalid', 'vendor-catch-all', 'vendor-unknown']::text[]`
    ),
    check(
      "contacts_address_verification_status_check",
      sql`${table.addressVerificationStatus} is null or ${table.addressVerificationStatus} in ('valid', 'invalid', 'catch-all', 'unknown')`
    ),
    check(
      "contacts_address_verification_pair_check",
      sql`(${table.addressVerifiedAt} is null) = (${table.addressVerificationStatus} is null)`
    ),
  ]
);

/**
 * A typed custom field definition (`fld_…`) belonging to an Organization.
 * `key` is unique per Organization and immutable once created, along with
 * `type`, so stored values in `contact_field_values` stay valid.
 */
export const contactFields = pgTable(
  "contact_fields",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    type: text("type").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("contact_fields_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    unique("contact_fields_organization_id_key_key").on(
      table.organizationId,
      table.key
    ),
    check(
      "contact_fields_type_check",
      sql`${table.type} in ('text', 'number', 'date', 'boolean')`
    ),
    check(
      "contact_fields_key_lowercase_check",
      sql`${table.key} = lower(${table.key})`
    ),
  ]
);

/**
 * One Contact's value for one custom field. Exactly one of `value_text`,
 * `value_number`, `value_date` or `value_boolean` is non-null, matching the
 * field's type. Composite foreign keys include `organization_id` so values
 * can never link a Contact and a field from different Organizations.
 */
export const contactFieldValues = pgTable(
  "contact_field_values",
  {
    organizationId: text("organization_id").notNull(),
    contactId: text("contact_id").notNull(),
    fieldId: text("field_id").notNull(),
    valueText: text("value_text"),
    valueNumber: doublePrecision("value_number"),
    valueDate: date("value_date", { mode: "string" }),
    valueBoolean: boolean("value_boolean"),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.contactId, table.fieldId],
      name: "contact_field_values_pkey",
    }),
    index("contact_field_values_organization_id_contact_id_idx").on(
      table.organizationId,
      table.contactId
    ),
    index("contact_field_values_org_field_contact_idx").on(
      table.organizationId,
      table.fieldId,
      table.contactId
    ),
    index("contact_field_values_text_idx")
      .on(
        table.organizationId,
        table.fieldId,
        sql`lower(${table.valueText})`,
        table.contactId
      )
      .where(sql`${table.valueText} is not null`),
    index("contact_field_values_org_field_text_trgm_idx")
      .using(
        "gin",
        table.organizationId,
        table.fieldId,
        sql`lower(${table.valueText}) gin_trgm_ops`
      )
      .where(sql`${table.valueText} is not null`),
    index("contact_field_values_number_idx")
      .on(
        table.organizationId,
        table.fieldId,
        table.valueNumber,
        table.contactId
      )
      .where(sql`${table.valueNumber} is not null`),
    index("contact_field_values_date_idx")
      .on(table.organizationId, table.fieldId, table.valueDate, table.contactId)
      .where(sql`${table.valueDate} is not null`),
    index("contact_field_values_boolean_idx")
      .on(
        table.organizationId,
        table.fieldId,
        table.valueBoolean,
        table.contactId
      )
      .where(sql`${table.valueBoolean} is not null`),
    foreignKey({
      columns: [table.organizationId, table.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
      name: "contact_field_values_contact_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.fieldId],
      foreignColumns: [contactFields.organizationId, contactFields.id],
      name: "contact_field_values_field_fkey",
    }).onDelete("cascade"),
    check(
      "contact_field_values_one_value_check",
      sql`num_nonnulls(${table.valueText}, ${table.valueNumber}, ${table.valueDate}, ${table.valueBoolean}) = 1`
    ),
  ]
);

/**
 * A List (`lst_…`) that an Organization's Contacts can be subscribed to.
 * When `double_opt_in` is true, new Subscriptions start `pending` and wait for
 * confirmation through a signed link sent in the List's confirmation email.
 * Deleting a chosen Provider Connection clears only
 * `confirmation_provider_connection_id`, falling back to the Organization's
 * default Provider Connection.
 */
export const lists = pgTable(
  "lists",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    doubleOptIn: boolean("double_opt_in").notNull().default(false),
    confirmationSubject: text("confirmation_subject")
      .notNull()
      .default("Confirm your subscription"),
    confirmationBody: text("confirmation_body")
      .notNull()
      .default(
        "Confirm that you want to receive emails from this list. If you didn’t ask to join, you can ignore this email."
      ),
    confirmationButtonLabel: text("confirmation_button_label")
      .notNull()
      .default("Confirm subscription"),
    confirmationProviderConnectionId: text(
      "confirmation_provider_connection_id"
    ),
    signupFormEnabled: boolean("signup_form_enabled").notNull().default(false),
    signupFormSlug: text("signup_form_slug"),
    signupFormHeading: text("signup_form_heading"),
    signupFormDescription: text("signup_form_description"),
    signupFormButtonLabel: text("signup_form_button_label")
      .notNull()
      .default("Subscribe"),
    signupFormSuccessMessage: text("signup_form_success_message"),
    signupFormFields: jsonb("signup_form_fields")
      .notNull()
      .default(sql`'[]'::jsonb`),
    signupFormRedirectUrl: text("signup_form_redirect_url"),
    signupFormAdditionalListIds: jsonb("signup_form_additional_list_ids")
      .notNull()
      .default(sql`'[]'::jsonb`),
    signupFormCaptureUtm: boolean("signup_form_capture_utm")
      .notNull()
      .default(true),
    signupFormShowTrackingOptIn: boolean("signup_form_show_tracking_opt_in")
      .notNull()
      .default(false),
    signupFormSpamProtection: text("signup_form_spam_protection")
      .notNull()
      .default("none"),
    signupFormConsentText: text("signup_form_consent_text"),
    /** Whether this List appears as an opt-in Topic on the Preference Center. */
    publicTopicEnabled: boolean("public_topic_enabled")
      .notNull()
      .default(false),
    /** Optional short description shown under this Topic on the Preference Center (`<= 300` chars). */
    publicTopicDescription: text("public_topic_description"),
    /** Discriminated lead magnet delivery kind (`none`, `url`, or `file`). */
    leadMagnetKind: text("lead_magnet_kind").notNull().default("none"),
    /** External HTTPS lead magnet destination URL when `lead_magnet_kind = 'url'`. */
    leadMagnetUrl: text("lead_magnet_url"),
    /** Object/local storage key when `lead_magnet_kind = 'file'`. */
    leadMagnetStorageKey: text("lead_magnet_storage_key"),
    /** Original sanitized filename when `lead_magnet_kind = 'file'`. */
    leadMagnetFilename: text("lead_magnet_filename"),
    /** Verified MIME content type when `lead_magnet_kind = 'file'`. */
    leadMagnetContentType: text("lead_magnet_content_type"),
    /** File size in bytes (`1..10485760`) when `lead_magnet_kind = 'file'`. */
    leadMagnetSizeBytes: integer("lead_magnet_size_bytes"),
    /** Where the lead magnet is delivered after confirmation (`page`, `email`, or `both`). */
    leadMagnetDeliveryMode: text("lead_magnet_delivery_mode")
      .notNull()
      .default("page"),
    /** Optional custom delivery email subject (`<= 200` chars). */
    leadMagnetEmailSubject: text("lead_magnet_email_subject"),
    /** Optional custom delivery email body (`<= 5000` chars). */
    leadMagnetEmailBody: text("lead_magnet_email_body"),
    /** Optional custom CTA button label (`<= 80` chars). */
    leadMagnetButtonLabel: text("lead_magnet_button_label"),
    lastImportedAt: timestamp("last_imported_at", { withTimezone: true }),
    lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("lists_organization_id_id_key").on(table.organizationId, table.id),
    index("lists_confirmation_provider_connection_idx").on(
      table.organizationId,
      table.confirmationProviderConnectionId
    ),
    index("lists_org_public_topic_idx")
      .on(table.organizationId, table.id)
      .where(sql`${table.publicTopicEnabled}`),
    uniqueIndex("lists_signup_form_slug_key")
      .on(sql`lower(${table.signupFormSlug})`)
      .where(
        sql`${table.signupFormEnabled} and ${table.signupFormSlug} is not null`
      ),
    check(
      "lists_signup_form_slug_required_check",
      sql`not ${table.signupFormEnabled} or ${table.signupFormSlug} is not null`
    ),
    check(
      "lists_signup_form_slug_lowercase_check",
      sql`${table.signupFormSlug} is null or ${table.signupFormSlug} = lower(${table.signupFormSlug})`
    ),
    check(
      "lists_signup_form_fields_array_check",
      sql`jsonb_typeof(${table.signupFormFields}) = 'array'`
    ),
    check(
      "lists_signup_form_additional_list_ids_array_check",
      sql`jsonb_typeof(${table.signupFormAdditionalListIds}) = 'array'`
    ),
    check(
      "lists_signup_form_redirect_url_check",
      sql`${table.signupFormRedirectUrl} is null or (${table.signupFormRedirectUrl} ~* '^https://[^/]' and char_length(${table.signupFormRedirectUrl}) <= 2048)`
    ),
    check(
      "lists_signup_form_spam_protection_check",
      sql`${table.signupFormSpamProtection} in ('none', 'altcha', 'turnstile', 'hcaptcha', 'honeypot')`
    ),
    check(
      "lists_signup_form_consent_text_check",
      sql`${table.signupFormConsentText} is null or (char_length(${table.signupFormConsentText}) > 0 and char_length(${table.signupFormConsentText}) <= 2000)`
    ),
    check(
      "lists_public_topic_description_check",
      sql`${table.publicTopicDescription} is null or (char_length(btrim(${table.publicTopicDescription}, E' \\t\\r\\n')) > 0 and char_length(${table.publicTopicDescription}) <= 300)`
    ),
    check(
      "lists_lead_magnet_kind_check",
      sql`${table.leadMagnetKind} in ('none', 'url', 'file')`
    ),
    check(
      "lists_lead_magnet_delivery_mode_check",
      sql`${table.leadMagnetDeliveryMode} in ('page', 'email', 'both')`
    ),
    check(
      "lists_lead_magnet_none_check",
      sql`${table.leadMagnetKind} <> 'none' or (${table.leadMagnetUrl} is null and ${table.leadMagnetStorageKey} is null and ${table.leadMagnetFilename} is null and ${table.leadMagnetContentType} is null and ${table.leadMagnetSizeBytes} is null)`
    ),
    check(
      "lists_lead_magnet_url_check",
      sql`${table.leadMagnetKind} <> 'url' or (${table.leadMagnetUrl} is not null and ${table.leadMagnetUrl} ~* '^https://[^/]' and char_length(${table.leadMagnetUrl}) <= 2048 and ${table.leadMagnetStorageKey} is null and ${table.leadMagnetFilename} is null and ${table.leadMagnetContentType} is null and ${table.leadMagnetSizeBytes} is null)`
    ),
    check(
      "lists_lead_magnet_file_check",
      sql`${table.leadMagnetKind} <> 'file' or (${table.leadMagnetUrl} is null and ${table.leadMagnetStorageKey} is not null and char_length(btrim(${table.leadMagnetStorageKey}, E' \\t\\r\\n')) > 0 and ${table.leadMagnetFilename} is not null and char_length(btrim(${table.leadMagnetFilename}, E' \\t\\r\\n')) > 0 and ${table.leadMagnetContentType} is not null and char_length(btrim(${table.leadMagnetContentType}, E' \\t\\r\\n')) > 0 and ${table.leadMagnetSizeBytes} between 1 and 10485760)`
    ),
    check(
      "lists_lead_magnet_email_subject_check",
      sql`${table.leadMagnetEmailSubject} is null or (char_length(btrim(${table.leadMagnetEmailSubject}, E' \\t\\r\\n')) > 0 and char_length(${table.leadMagnetEmailSubject}) <= 200)`
    ),
    check(
      "lists_lead_magnet_email_body_check",
      sql`${table.leadMagnetEmailBody} is null or (char_length(btrim(${table.leadMagnetEmailBody}, E' \\t\\r\\n')) > 0 and char_length(${table.leadMagnetEmailBody}) <= 5000)`
    ),
    check(
      "lists_lead_magnet_button_label_check",
      sql`${table.leadMagnetButtonLabel} is null or (char_length(btrim(${table.leadMagnetButtonLabel}, E' \\t\\r\\n')) > 0 and char_length(${table.leadMagnetButtonLabel}) <= 80)`
    ),
    // WARNING: the migration narrows this to `on delete set null (confirmation_provider_connection_id)`, which Drizzle can't declare; a regenerated migration would null `organization_id` too.
    foreignKey({
      columns: [table.organizationId, table.confirmationProviderConnectionId],
      foreignColumns: [
        providerConnections.organizationId,
        providerConnections.id,
      ],
      name: "lists_confirmation_provider_connection_fkey",
    }).onDelete("set null"),
  ]
);

/** Deferred unconfirmed double opt-in signup mutations applied only on `/confirm`. */
interface PendingSignupState {
  readonly contactCreated?: boolean;
  readonly customFields?: Readonly<
    Record<string, string | number | boolean | null>
  >;
  readonly locale?: string | null;
  readonly trackingOptIn?: boolean;
  readonly upgradeToExpress?: boolean;
}

/**
 * A Contact's Subscription to one List (`sub_…`), with its status and how and
 * when consent was recorded. Its foreign keys include the Organization, so a
 * List and a Contact from different Organizations can't be joined.
 */
export const subscriptions = pgTable(
  "subscriptions",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    listId: text("list_id").notNull(),
    contactId: text("contact_id").notNull(),
    status: text("status").notNull(),
    legalBasis: text("legal_basis").notNull().default("express"),
    consentExpiresAt: timestamp("consent_expires_at", { withTimezone: true }),
    consentExpiredRecordedAt: timestamp("consent_expired_recorded_at", {
      withTimezone: true,
    }),
    consentSource: text("consent_source"),
    consentedAt: timestamp("consented_at", { withTimezone: true }),
    /** Deferred unconfirmed double opt-in signup mutations applied only on `/confirm`. */
    pendingSignupState: jsonb(
      "pending_signup_state"
    ).$type<PendingSignupState | null>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("subscriptions_list_id_contact_id_key").on(
      table.listId,
      table.contactId
    ),
    index("subscriptions_organization_id_contact_id_idx").on(
      table.organizationId,
      table.contactId
    ),
    index("subscriptions_organization_id_list_id_status_contact_id_idx").on(
      table.organizationId,
      table.listId,
      table.status,
      table.contactId
    ),
    index("subscriptions_org_list_created_at_idx").on(
      table.organizationId,
      table.listId,
      table.createdAt
    ),
    index("subscriptions_org_unsubscribed_updated_at_idx")
      .on(table.organizationId, table.updatedAt)
      .where(sql`${table.status} = 'unsubscribed'`),
    index("subscriptions_org_active_consent_expires_at_idx")
      .on(table.organizationId, table.consentExpiresAt)
      .where(
        sql`${table.status} = 'subscribed' and ${table.consentExpiresAt} is not null`
      ),
    index("subscriptions_unrecorded_consent_expiry_idx")
      .on(table.consentExpiresAt, table.id)
      .where(
        sql`${table.status} = 'subscribed' and ${table.consentExpiresAt} is not null and ${table.consentExpiredRecordedAt} is null`
      ),
    foreignKey({
      columns: [table.organizationId, table.listId],
      foreignColumns: [lists.organizationId, lists.id],
      name: "subscriptions_list_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
      name: "subscriptions_contact_fkey",
    }).onDelete("cascade"),
    check(
      "subscriptions_status_check",
      sql`${table.status} in ('pending', 'subscribed', 'unsubscribed')`
    ),
    check(
      "subscriptions_legal_basis_check",
      sql`${table.legalBasis} in ('express', 'implied_purchase', 'implied_inquiry', 'legitimate_interest')`
    ),
    check(
      "subscriptions_consent_expiry_basis_check",
      sql`${table.consentExpiresAt} is null or ${table.legalBasis} in ('implied_purchase', 'implied_inquiry')`
    ),
    check(
      "subscriptions_consent_source_check",
      sql`${table.consentSource} in ('api', 'automation', 'double-opt-in', 'import', 'incoming-webhook', 'member', 'preferences', 'reconfirm-link', 'signup-form')`
    ),
    check(
      "subscriptions_consent_pair_check",
      sql`(${table.consentSource} is null) = (${table.consentedAt} is null)`
    ),
    check(
      "subscriptions_pending_signup_state_object_check",
      sql`${table.pendingSignupState} is null or jsonb_typeof(${table.pendingSignupState}) = 'object'`
    ),
  ]
);

/**
 * Immutable, content-addressed consent proof snapshots (`art_…`), deduplicated
 * per Organization by `(organization_id, sha256)` (ADR 0033). Referenced by
 * `contact_consent_events` with `ON DELETE RESTRICT` so consent proof cannot
 * be deleted while events point to it.
 */
export const consentArtifacts = pgTable(
  "consent_artifacts",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    sha256: text("sha256").notNull(),
    kind: text("kind").notNull(),
    payload: jsonb("payload").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique("consent_artifacts_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    unique("consent_artifacts_organization_id_sha256_key").on(
      table.organizationId,
      table.sha256
    ),
    foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "consent_artifacts_organization_fkey",
    }).onDelete("cascade"),
    check(
      "consent_artifacts_kind_check",
      sql`${table.kind} in ('signup_form', 'double_opt_in', 'reconfirm')`
    ),
    check(
      "consent_artifacts_sha256_check",
      sql`${table.sha256} ~ '^[a-f0-9]{64}$'`
    ),
  ]
);

/**
 * Single-use replay protection store for verified self-hosted ALTCHA
 * proof-of-work challenges (ADR 0033). Expired rows are pruned periodically by
 * `OperationalRetention`.
 */
export const altchaConsumedChallenges = pgTable(
  "altcha_consumed_challenges",
  {
    challengeHash: text("challenge_hash").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("altcha_consumed_challenges_expires_at_idx").on(
      table.expiresAt,
      table.challengeHash
    ),
  ]
);

/**
 * Append-only consent audit log per Contact. Each Subscription creation,
 * double opt-in confirmation, unsubscribe, and Opt-out set/lift writes one row
 * in the same transaction. Deleting a Contact cascades its consent events;
 * deleting a List clears only `list_id` so the historical consent record
 * survives.
 */
export const contactConsentEvents = pgTable(
  "contact_consent_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    organizationId: text("organization_id").notNull(),
    contactId: text("contact_id").notNull(),
    listId: text("list_id"),
    consentArtifactId: text("consent_artifact_id"),
    consentManagerId: text("consent_manager_id"),
    externalRef: text("external_ref"),
    action: text("action").notNull(),
    source: text("source").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    utm: jsonb("utm"),
    metadata: jsonb("metadata"),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("contact_consent_events_organization_id_contact_id_idx").on(
      table.organizationId,
      table.contactId,
      table.occurredAt,
      table.id
    ),
    index("contact_consent_events_organization_id_list_id_idx").on(
      table.organizationId,
      table.listId
    ),
    index("contact_consent_events_organization_id_consent_artifact_id_idx").on(
      table.organizationId,
      table.consentArtifactId
    ),
    index("contact_consent_events_org_cm_external_ref_idx")
      .on(table.organizationId, table.consentManagerId, table.externalRef)
      .where(
        sql`${table.consentManagerId} is not null and ${table.externalRef} is not null`
      ),
    foreignKey({
      columns: [table.organizationId, table.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
      name: "contact_consent_events_contact_fkey",
    }).onDelete("cascade"),
    // WARNING: the migration narrows this to `on delete set null (list_id)`, which Drizzle can't declare; a regenerated migration would null `organization_id` too.
    foreignKey({
      columns: [table.organizationId, table.listId],
      foreignColumns: [lists.organizationId, lists.id],
      name: "contact_consent_events_list_fkey",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.organizationId, table.consentArtifactId],
      foreignColumns: [consentArtifacts.organizationId, consentArtifacts.id],
      name: "contact_consent_events_consent_artifact_fkey",
    }).onDelete("restrict"),
    check(
      "contact_consent_events_action_check",
      sql`${table.action} in ('subscribed', 'confirmed', 'reconfirmed', 'consent_expired', 'unsubscribed', 'opted_out', 'opt_out_lifted', 'tracking_consent_updated', 'consent_manager_linked', 'snoozed', 'snooze_resumed', 'frequency_updated', 'sunset_warned', 'sunset_tagged')`
    ),
    check(
      "contact_consent_events_source_check",
      sql`${table.source} in ('signup-form', 'double-opt-in', 'reconfirm-link', 'import', 'member', 'preferences', 'unsubscribe-link', 'one-click', 'api', 'incoming-webhook', 'automation', 'consent-manager', 'system', 'link-trigger', 'sunset')`
    ),
    check(
      "contact_consent_events_cm_ref_pair_check",
      sql`(${table.consentManagerId} is null) = (${table.externalRef} is null)`
    ),
    check(
      "contact_consent_events_utm_object_check",
      sql`${table.utm} is null or jsonb_typeof(${table.utm}) = 'object'`
    ),
    check(
      "contact_consent_events_metadata_object_check",
      sql`${table.metadata} is null or jsonb_typeof(${table.metadata}) = 'object'`
    ),
  ]
);

/**
 * Durable idempotency ledger of Consent Manager withdrawal webhooks keyed by
 * `(organization_id, withdrawal_id)` so retries stay idempotent even after
 * Contacts are deleted (`contact_id` set to `NULL` via narrow FK).
 */
export const consentManagerWithdrawals = pgTable(
  "consent_manager_withdrawals",
  {
    organizationId: text("organization_id").notNull(),
    withdrawalId: text("withdrawal_id").notNull(),
    contactId: text("contact_id"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.withdrawalId] }),
    index("consent_manager_withdrawals_org_contact_idx").on(
      table.organizationId,
      table.contactId
    ),
    index("consent_manager_withdrawals_created_at_idx").on(table.createdAt),
    foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "consent_manager_withdrawals_org_fkey",
    }).onDelete("cascade"),
    // WARNING: the migration narrows this to `on delete set null (contact_id)`, which Drizzle can't declare; a regenerated migration would null `organization_id` too.
    foreignKey({
      columns: [table.organizationId, table.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
      name: "consent_manager_withdrawals_contact_fkey",
    }).onDelete("set null"),
  ]
);

/**
 * Double opt-in confirmation emails accepted by a Provider, keyed by
 * `(organization_id, provider_message_id)` so SES bounce and complaint
 * webhooks can match them back to the address and apply Suppression rules
 * without touching Campaign totals. Per-message feedback timestamps keep
 * duplicate SNS notices idempotent and support 7-day soft-bounce counting.
 */
export const confirmationDeliveries = pgTable(
  "confirmation_deliveries",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    providerMessageId: text("provider_message_id").notNull(),
    contactId: text("contact_id").notNull(),
    email: text("email").notNull(),
    hardBouncedAt: timestamp("hard_bounced_at", { withTimezone: true }),
    softBouncedAt: timestamp("soft_bounced_at", { withTimezone: true }),
    complainedAt: timestamp("complained_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.providerMessageId],
      name: "confirmation_deliveries_pkey",
    }),
    index("confirmation_deliveries_organization_id_contact_id_idx").on(
      table.organizationId,
      table.contactId
    ),
    index("confirmation_deliveries_soft_bounces_idx")
      .on(table.organizationId, sql`lower(${table.email})`, table.softBouncedAt)
      .where(sql`${table.softBouncedAt} is not null`),
    index("confirmation_deliveries_created_at_idx").on(
      table.createdAt,
      table.organizationId,
      table.providerMessageId
    ),
    foreignKey({
      columns: [table.organizationId, table.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
      name: "confirmation_deliveries_contact_fkey",
    }).onDelete("cascade"),
  ]
);

/**
 * Deduplication claims for queued double opt-in confirmation sends, keyed by
 * `(organization_id, claim_id)` so retries of the same job share one claim
 * while an explicit resend gets a fresh claim without inserting synthetic rows
 * into `confirmation_deliveries`.
 */
export const confirmationDeliveryClaims = pgTable(
  "confirmation_delivery_claims",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    claimId: text("claim_id").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.claimId],
      name: "confirmation_delivery_claims_pkey",
    }),
    index("confirmation_delivery_claims_created_at_idx").on(
      table.createdAt,
      table.organizationId,
      table.claimId
    ),
  ]
);

/**
 * An Organization-wide block on one email address (`sup_…`): no Campaign
 * goes to it, whatever its Subscriptions. The address is kept as entered and
 * unique per Organization regardless of case, and needn't belong to a
 * Contact. `reason` says where it came from: a hard bounce, a third soft
 * bounce within 7 days, a complaint, a deleted unsubscribed or opted-out
 * Contact (`unsubscribed`), or a member (`manual`); only a manual one can be
 * removed.
 */
export const suppressions = pgTable(
  "suppressions",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    email: text("email"),
    /** Per-Organization HMAC-SHA256 digest of normalized lowercase email (ADR 0049). Always set for new and GDPR-erased Suppressions. */
    emailHash: text("email_hash"),
    reason: text("reason").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index("suppressions_organization_id_id_idx").on(
      table.organizationId,
      table.id
    ),
    index("suppressions_org_created_at_idx").on(
      table.organizationId,
      table.createdAt
    ),
    index("suppressions_org_reason_id_idx").on(
      table.organizationId,
      table.reason,
      table.id
    ),
    index("suppressions_org_email_trgm_idx").using(
      "gin",
      table.organizationId,
      sql`lower(${table.email}) gin_trgm_ops`
    ),
    uniqueIndex("suppressions_organization_id_email_key").on(
      table.organizationId,
      sql`lower(${table.email})`
    ),
    uniqueIndex("suppressions_organization_id_email_hash_key")
      .on(table.organizationId, table.emailHash)
      .where(sql`${table.emailHash} is not null`),
    check(
      "suppressions_email_or_hash_check",
      sql`${table.email} is not null or ${table.emailHash} is not null`
    ),
    check(
      "suppressions_email_hash_format_check",
      sql`${table.emailHash} is null or ${table.emailHash} ~ '^[0-9a-f]{64}$'`
    ),
    check(
      "suppressions_reason_check",
      sql`${table.reason} in ('hard-bounce', 'soft-bounce', 'complaint', 'unsubscribed', 'manual')`
    ),
  ]
);

/**
 * A domain an Organization sends email from (`sdm_…`), once per
 * Organization, lowercased. `dkim_selectors` are the selectors its Provider
 * signs under, `return_path` the domain its Provider sends bounces to, if
 * set, and `last_check` what its DNS showed when last checked, as
 * `SendingDomainCheck`'s JSON, or null before the first check.
 */
export const sendingDomains = pgTable(
  "sending_domains",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    dkimSelectors: text("dkim_selectors").array().notNull(),
    returnPath: text("return_path"),
    lastCheck: jsonb("last_check"),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("sending_domains_organization_id_domain_key").on(
      table.organizationId,
      table.domain
    ),
    check(
      "sending_domains_domain_lowercase_check",
      sql`${table.domain} = lower(${table.domain})`
    ),
    check(
      "sending_domains_return_path_lowercase_check",
      sql`${table.returnPath} is null or ${table.returnPath} = lower(${table.returnPath})`
    ),
  ]
);

/**
 * An Organization's configured sending service (`pcn_…`). `settings` holds
 * where it sends, an SMTP server's host, port and encryption or an SES
 * account's Region, and never a secret. `credentials` is sealed with
 * AES-256-GCM under the key numbered `credentials_key_version`, bound to
 * this row's Organization and
 * ID (ADR 0009); both are null for an SMTP server that needs no sign-in,
 * and never for SES.
 * `emails_per_minute` is its sending rate, null when it has none.
 * `default_for_campaigns` marks the one a new Campaign starts with, at most
 * one per Organization.
 */
export const providerConnections = pgTable(
  "provider_connections",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    provider: text("provider").notNull(),
    fromName: text("from_name"),
    fromEmail: text("from_email").notNull(),
    settings: jsonb("settings").notNull(),
    credentials: text("credentials"),
    credentialsKeyVersion: integer("credentials_key_version"),
    smtpWebhookSecret: text("smtp_webhook_secret"),
    smtpWebhookSecretKeyVersion: integer("smtp_webhook_secret_key_version"),
    sesProductionAccessEnabled: boolean("ses_production_access_enabled"),
    sesEnforcementStatus: text("ses_enforcement_status"),
    sesSendingEnabled: boolean("ses_sending_enabled"),
    sesHealthCheckedAt: timestamp("ses_health_checked_at", {
      withTimezone: true,
    }),
    sesHealthAlertedStatus: text("ses_health_alerted_status"),
    sesTenantStatus: text("ses_tenant_status"),
    sesTenantStatusOrigin: text("ses_tenant_status_origin"),
    sesTenantStatusCause: text("ses_tenant_status_cause"),
    sesTenantStatusUpdatedAt: timestamp("ses_tenant_status_updated_at", {
      withTimezone: true,
    }),
    sesTenantStatusAlertedStatus: text("ses_tenant_status_alerted_status"),
    sesBouncePreflightStatus: text("ses_bounce_preflight_status"),
    sesBouncePreflightMessageId: text("ses_bounce_preflight_message_id"),
    sesBouncePreflightStartedAt: timestamp("ses_bounce_preflight_started_at", {
      withTimezone: true,
    }),
    sesBouncePreflightConfirmedAt: timestamp(
      "ses_bounce_preflight_confirmed_at",
      { withTimezone: true }
    ),
    emailsPerMinute: integer("emails_per_minute"),
    suppressionSyncEnabled: boolean("suppression_sync_enabled")
      .notNull()
      .default(false),
    suppressionSyncIncludeUnsubscribes: boolean(
      "suppression_sync_include_unsubscribes"
    )
      .notNull()
      .default(false),
    suppressionSyncLastError: text("suppression_sync_last_error"),
    suppressionSyncLastErrorAt: timestamp("suppression_sync_last_error_at", {
      withTimezone: true,
    }),
    suppressionSyncRetryingCount: integer("suppression_sync_retrying_count")
      .notNull()
      .default(0),
    defaultForCampaigns: boolean("default_for_campaigns")
      .notNull()
      .default(false),
    defaultForTransactional: boolean("default_for_transactional")
      .notNull()
      .default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("provider_connections_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    check(
      "provider_connections_provider_check",
      sql`${table.provider} in ('smtp', 'ses', 'mailgun', 'postmark', 'sendgrid', 'lettermint')`
    ),
    check(
      "provider_connections_credentials_check",
      sql`(${table.credentials} is null) = (${table.credentialsKeyVersion} is null) and (${table.provider} = 'smtp' or ${table.credentials} is not null)`
    ),
    check(
      "provider_connections_smtp_webhook_secret_pair",
      sql`(${table.smtpWebhookSecret} is null) = (${table.smtpWebhookSecretKeyVersion} is null)`
    ),
    check(
      "provider_connections_smtp_webhook_provider",
      sql`${table.provider} = 'smtp' or ${table.smtpWebhookSecret} is null`
    ),
    check(
      "provider_connections_ses_enforcement_status_check",
      sql`${table.sesEnforcementStatus} is null or (${table.provider} = 'ses' and ${table.sesEnforcementStatus} in ('HEALTHY', 'PROBATION', 'SHUTDOWN'))`
    ),
    check(
      "provider_connections_ses_health_alerted_status_check",
      sql`${table.sesHealthAlertedStatus} is null or (${table.provider} = 'ses' and ${table.sesHealthAlertedStatus} in ('PROBATION', 'SHUTDOWN', 'SENDING_DISABLED'))`
    ),
    check(
      "provider_connections_ses_health_provider_check",
      sql`${table.provider} = 'ses' or (${table.sesSendingEnabled} is null and ${table.sesHealthCheckedAt} is null)`
    ),
    check(
      "provider_connections_ses_tenant_status_check",
      sql`${table.sesTenantStatus} is null or (${table.provider} = 'ses' and ${table.sesTenantStatus} in ('ENABLED', 'REINSTATED', 'DISABLED'))`
    ),
    check(
      "provider_connections_ses_tenant_status_origin_check",
      sql`${table.sesTenantStatusOrigin} is null or (${table.provider} = 'ses' and ${table.sesTenantStatusOrigin} in ('CUSTOMER_MANAGED', 'AWS_SES'))`
    ),
    check(
      "provider_connections_ses_tenant_status_alerted_check",
      sql`${table.sesTenantStatusAlertedStatus} is null or (${table.provider} = 'ses' and ${table.sesTenantStatusAlertedStatus} in ('DISABLED'))`
    ),
    check(
      "provider_connections_ses_tenant_provider_check",
      sql`${table.provider} = 'ses' or (${table.sesTenantStatusCause} is null and ${table.sesTenantStatusUpdatedAt} is null)`
    ),
    check(
      "provider_connections_ses_bounce_preflight_status_check",
      sql`${table.sesBouncePreflightStatus} is null or (${table.provider} = 'ses' and ${table.sesBouncePreflightStatus} in ('pending', 'passed', 'failed'))`
    ),
    check(
      "provider_connections_ses_bounce_preflight_pair_check",
      sql`(${table.sesBouncePreflightStatus} is null) = (${table.sesBouncePreflightStartedAt} is null) and ((${table.sesBouncePreflightStatus} is not null and ${table.sesBouncePreflightStatus} = 'passed') = (${table.sesBouncePreflightConfirmedAt} is not null))`
    ),
    check(
      "provider_connections_ses_bounce_preflight_provider_check",
      sql`${table.provider} = 'ses' or (${table.sesBouncePreflightMessageId} is null and ${table.sesBouncePreflightStartedAt} is null and ${table.sesBouncePreflightConfirmedAt} is null)`
    ),
    index("provider_connections_ses_preflight_message_id_idx")
      .on(table.organizationId, table.sesBouncePreflightMessageId)
      .where(sql`${table.sesBouncePreflightMessageId} is not null`),
    index("provider_connections_ses_health_poll_idx")
      .on(table.sesHealthCheckedAt, table.id)
      .where(sql`${table.provider} = 'ses'`),
    uniqueIndex("provider_connections_default_for_campaigns_key")
      .on(table.organizationId)
      .where(sql`${table.defaultForCampaigns}`),
    uniqueIndex("provider_connections_default_for_transactional_key")
      .on(table.organizationId)
      .where(sql`${table.defaultForTransactional}`),
    check(
      "provider_connections_emails_per_minute_check",
      sql`${table.emailsPerMinute} between 10 and 60000`
    ),
    check(
      "provider_connections_suppression_sync_provider_check",
      sql`${table.provider} in ('ses', 'mailgun', 'postmark', 'sendgrid') or (not ${table.suppressionSyncEnabled} and not ${table.suppressionSyncIncludeUnsubscribes} and ${table.suppressionSyncLastError} is null and ${table.suppressionSyncLastErrorAt} is null and ${table.suppressionSyncRetryingCount} = 0)`
    ),
    check(
      "provider_connections_suppression_sync_error_pair_check",
      sql`(${table.suppressionSyncLastError} is null) = (${table.suppressionSyncLastErrorAt} is null)`
    ),
    check(
      "provider_connections_suppression_sync_retrying_count_check",
      sql`${table.suppressionSyncRetryingCount} >= 0`
    ),
  ]
);

/**
 * Short-lived guided Amazon SES setup sessions (`pss_…`, ADR 0023). Reserves
 * a `provider_connection_id` so CloudFormation's SNS subscription confirms
 * against its permanent signed webhook URL before the connection is saved.
 */
export const providerSetupSessions = pgTable(
  "provider_setup_sessions",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    providerConnectionId: text("provider_connection_id").notNull(),
    provider: text("provider").notNull(),
    region: text("region").notNull(),
    authMode: text("auth_mode").notNull(),
    configurationSetName: text("configuration_set_name").notNull(),
    externalIdSealed: text("external_id_sealed"),
    externalIdKeyVersion: integer("external_id_key_version"),
    snsConfirmedAt: timestamp("sns_confirmed_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index("provider_setup_sessions_organization_id_idx").on(
      table.organizationId
    ),
    uniqueIndex("provider_setup_sessions_provider_connection_id_key").on(
      table.providerConnectionId
    ),
    index("provider_setup_sessions_expires_at_idx").on(table.expiresAt),
    check(
      "provider_setup_sessions_provider_check",
      sql`${table.provider} = 'ses'`
    ),
    check(
      "provider_setup_sessions_auth_mode_check",
      sql`${table.authMode} in ('access-key', 'iam-role')`
    ),
    check(
      "provider_setup_sessions_external_id_pair_check",
      sql`(${table.externalIdSealed} is null) = (${table.externalIdKeyVersion} is null)`
    ),
    check(
      "provider_setup_sessions_iam_role_external_id_check",
      sql`${table.authMode} <> 'iam-role' or ${table.externalIdSealed} is not null`
    ),
  ]
);

/**
 * When a Provider Connection may next start sending an email, so emails
 * through it keep to its sending rate however many batches send at once
 * (ADR 0018). Each email takes the slot and moves it on by one interval in
 * one statement.
 */
export const sendSlots = pgTable(
  "send_slots",
  {
    organizationId: text("organization_id").notNull(),
    providerConnectionId: text("provider_connection_id").notNull(),
    nextAt: timestamp("next_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.providerConnectionId],
      name: "send_slots_pkey",
    }),
    foreignKey({
      columns: [table.organizationId, table.providerConnectionId],
      foreignColumns: [
        providerConnections.organizationId,
        providerConnections.id,
      ],
      name: "send_slots_provider_connection_fkey",
    }).onDelete("cascade"),
  ]
);

/**
 * Per-SMTP-connection IMAP bounce and ARF complaint mailbox settings, sealed
 * credentials (ADR 0009), polling cursor, and failure backoff state.
 */
export const smtpBounceMailboxes = pgTable(
  "smtp_bounce_mailboxes",
  {
    providerConnectionId: text("provider_connection_id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    host: text("host").notNull(),
    port: integer("port").notNull(),
    security: text("security").notNull(),
    folder: text("folder").notNull().default("INBOX"),
    credentials: text("credentials").notNull(),
    credentialsKeyVersion: integer("credentials_key_version").notNull(),
    returnPath: text("return_path"),
    useVerp: boolean("use_verp").notNull().default(false),
    uidValidity: bigint("uid_validity", { mode: "number" }),
    lastUid: bigint("last_uid", { mode: "number" }).notNull().default(0),
    lastPolledAt: timestamp("last_polled_at", { withTimezone: true }),
    lastError: text("last_error"),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    nextPollAt: timestamp("next_poll_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("smtp_bounce_mailboxes_org_provider_connection_idx").on(
      table.organizationId,
      table.providerConnectionId
    ),
    index("smtp_bounce_mailboxes_next_poll_at_idx").on(table.nextPollAt),
    foreignKey({
      columns: [table.organizationId, table.providerConnectionId],
      foreignColumns: [
        providerConnections.organizationId,
        providerConnections.id,
      ],
      name: "smtp_bounce_mailboxes_provider_connection_fkey",
    }).onDelete("cascade"),
    check(
      "smtp_bounce_mailboxes_security_check",
      sql`${table.security} in ('tls', 'starttls', 'none')`
    ),
    check(
      "smtp_bounce_mailboxes_port_check",
      sql`${table.port} between 1 and 65535`
    ),
    check(
      "smtp_bounce_mailboxes_verp_return_path_check",
      sql`not ${table.useVerp} or ${table.returnPath} is not null`
    ),
    check(
      "smtp_bounce_mailboxes_counters_check",
      sql`${table.lastUid} >= 0 and ${table.consecutiveFailures} >= 0 and (${table.uidValidity} is null or ${table.uidValidity} >= 0)`
    ),
  ]
);

/**
 * One email (`cmp_…`) holding its own copy of its content, sent once to the
 * Lists in `campaign_lists` through one Provider Connection. Deleting that Provider Connection
 * leaves the Campaign without one (`provider_connection_id` null), so a draft
 * asks for another and a send in progress stops at its next batch.
 * `scheduled_at` is when it's scheduled to start sending, or was, in the time
 * zone `schedule_time_zone` it was chosen in; `schedule_missed` says why a
 * draft didn't start when it was due.
 * `recipients_*` count the Contacts it goes to, fixed when it starts sending,
 * and how many were sent it or failed so far, kept with each batch's outcomes
 * so reading them never counts recipient rows.
 */
export const campaigns = pgTable(
  "campaigns",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    subject: text("subject").notNull(),
    preheader: text("preheader"),
    defaultLocale: text("default_locale").notNull().default("en"),
    localeVariantsJson: jsonb("locale_variants_json"),
    localeVariantContentJson: jsonb("locale_variant_content_json"),
    fromName: text("from_name"),
    fromEmail: text("from_email"),
    replyTo: text("reply_to"),
    providerConnectionId: text("provider_connection_id"),
    format: text("format").notNull().default("html"),
    document: jsonb("document"),
    markdown: text("markdown"),
    html: text("html").notNull(),
    revision: integer("revision").notNull().default(1),
    utmConfig: jsonb("utm_config_json"),
    sampleFirst: boolean("sample_first").notNull().default(false),
    sampleSize: integer("sample_size"),
    sampleEvaluateAt: timestamp("sample_evaluate_at", { withTimezone: true }),
    sampleEvaluatedAt: timestamp("sample_evaluated_at", { withTimezone: true }),
    warmupRampJson: jsonb("warmup_ramp_json"),
    warmupDay: integer("warmup_day"),
    warmupDaySent: integer("warmup_day_sent").notNull().default(0),
    warmupNextSliceAt: timestamp("warmup_next_slice_at", {
      withTimezone: true,
    }),
    abTestJson: jsonb("ab_test_json"),
    abVariantContentJson: jsonb("ab_variant_content_json"),
    abTestCount: integer("ab_test_count").notNull().default(0),
    abHoldoutCount: integer("ab_holdout_count").notNull().default(0),
    abEvaluateAt: timestamp("ab_evaluate_at", { withTimezone: true }),
    abWinnerVariantId: text("ab_winner_variant_id"),
    abWinnerSelectedBy: text("ab_winner_selected_by"),
    abWinnerSelectedAt: timestamp("ab_winner_selected_at", {
      withTimezone: true,
    }),
    abSummaryJson: jsonb("ab_summary_json"),
    trackOpens: boolean("track_opens").notNull().default(false),
    trackClicks: boolean("track_clicks").notNull().default(false),
    publishedToArchive: boolean("published_to_archive")
      .notNull()
      .default(false),
    archiveSlug: text("archive_slug"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    optOutOnUnsubscribe: boolean("opt_out_on_unsubscribe")
      .notNull()
      .default(false),
    feedbackTracked: boolean("feedback_tracked"),
    status: text("status").notNull().default("draft"),
    pauseReason: text("pause_reason"),
    pauseDetail: text("pause_detail"),
    autoPauseOverriddenAt: timestamp("auto_pause_overridden_at", {
      withTimezone: true,
    }),
    recipientsTotal: integer("recipients_total").notNull().default(0),
    recipientsSent: integer("recipients_sent").notNull().default(0),
    recipientsFailed: integer("recipients_failed").notNull().default(0),
    nextDispatchBatch: integer("next_dispatch_batch").notNull().default(0),
    snapshotCursorContactId: text("snapshot_cursor_contact_id"),
    snapshotNextBatch: integer("snapshot_next_batch").notNull().default(0),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    scheduleTimeZone: text("schedule_time_zone"),
    scheduleMissed: text("schedule_missed"),
    sendingStartedAt: timestamp("sending_started_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    recipientsPruningStartedAt: timestamp("recipients_pruning_started_at", {
      withTimezone: true,
    }),
    recipientsPrunedAt: timestamp("recipients_pruned_at", {
      withTimezone: true,
    }),
    linkClicksPrunedAt: timestamp("link_clicks_pruned_at", {
      withTimezone: true,
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("campaigns_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    index("campaigns_provider_connection_idx").on(
      table.organizationId,
      table.providerConnectionId
    ),
    uniqueIndex("campaigns_org_archive_slug_key")
      .on(table.organizationId, sql`lower(${table.archiveSlug})`)
      .where(sql`${table.archiveSlug} is not null`),
    index("campaigns_org_archive_published_idx")
      .on(table.organizationId, table.sentAt, table.id)
      .where(sql`${table.status} = 'sent' and ${table.publishedToArchive}`),
    index("campaigns_org_sent_at_idx")
      .on(table.organizationId, table.sentAt, table.id)
      .where(sql`${table.status} = 'sent'`),
    index("campaigns_terminal_retention_idx")
      .on(sql`coalesce(${table.sentAt}, ${table.updatedAt})`, table.id)
      .where(
        sql`${table.status} in ('sent', 'cancelled') and ${table.recipientsPrunedAt} is null`
      ),
    index("campaigns_link_clicks_retention_idx")
      .on(sql`coalesce(${table.sentAt}, ${table.updatedAt})`, table.id)
      .where(
        sql`${table.status} in ('sent', 'cancelled') and ${table.linkClicksPrunedAt} is null`
      ),
    // WARNING: the migration narrows this to `on delete set null (provider_connection_id)`, which Drizzle can't declare; a regenerated migration would null `organization_id` too.
    foreignKey({
      columns: [table.organizationId, table.providerConnectionId],
      foreignColumns: [
        providerConnections.organizationId,
        providerConnections.id,
      ],
      name: "campaigns_provider_connection_fkey",
    }).onDelete("set null"),
    check(
      "campaigns_status_check",
      sql`${table.status} in ('draft', 'scheduled', 'preparing', 'sending', 'paused', 'sent', 'cancelled')`
    ),
    check(
      "campaigns_schedule_check",
      sql`(${table.scheduledAt} is null) = (${table.scheduleTimeZone} is null)
        and (${table.status} <> 'scheduled' or (${table.scheduledAt} is not null and ${table.scheduleMissed} is null))
        and (${table.scheduleMissed} is null or (${table.status} = 'draft' and ${table.scheduledAt} is not null))`
    ),
    check(
      "campaigns_schedule_missed_check",
      sql`${table.scheduleMissed} in ('no-provider-connection', 'no-subscribed-contacts', 'ab-test-audience-too-small', 'no-sending-domain', 'sending-domain-not-ready', 'organization-suspended', 'tracking-domain-required', 'billing-read-only', 'plan-volume-limit-reached')`
    ),
    check(
      "campaigns_recipients_counts_check",
      sql`${table.recipientsTotal} >= 0 and ${table.recipientsSent} >= 0 and ${table.recipientsFailed} >= 0 and ${table.recipientsSent} + ${table.recipientsFailed} <= ${table.recipientsTotal}`
    ),
    check(
      "campaigns_next_dispatch_batch_check",
      sql`${table.nextDispatchBatch} >= 0`
    ),
    check(
      "campaigns_snapshot_next_batch_check",
      sql`${table.snapshotNextBatch} >= 0`
    ),
    check(
      "campaigns_pause_reason_check",
      sql`${table.pauseReason} is null or ${table.pauseReason} in ('manual', 'complaint-rate', 'hard-bounce-rate', 'sample-failed', 'ses-tenant-disabled')`
    ),
    check(
      "campaigns_pause_detail_pair_check",
      sql`coalesce(${table.pauseReason} in ('complaint-rate', 'hard-bounce-rate', 'sample-failed', 'ses-tenant-disabled'), false) = (${table.pauseDetail} is not null) and (${table.pauseDetail} is null or btrim(${table.pauseDetail}) <> '')`
    ),
    check(
      "campaigns_sample_size_check",
      sql`${table.sampleSize} is null or ${table.sampleSize} > 0`
    ),
    check(
      "campaigns_sample_state_check",
      sql`(${table.sampleSize} is null or ${table.sampleFirst}) and (${table.sampleEvaluateAt} is null or ${table.sampleSize} is not null) and (${table.sampleEvaluatedAt} is null or ${table.sampleSize} is not null)`
    ),
    check(
      "campaigns_warmup_day_check",
      sql`${table.warmupDay} is null or ${table.warmupDay} > 0`
    ),
    check("campaigns_warmup_day_sent_check", sql`${table.warmupDaySent} >= 0`),
    check(
      "campaigns_warmup_state_check",
      sql`(${table.warmupDay} is null or ${table.warmupRampJson} is not null) and (${table.warmupNextSliceAt} is null or ${table.warmupDay} is not null)`
    ),
    check(
      "campaigns_ab_test_json_check",
      sql`${table.abTestJson} is null or jsonb_typeof(${table.abTestJson}) = 'object'`
    ),
    check(
      "campaigns_ab_variant_content_json_check",
      sql`${table.abVariantContentJson} is null or (${table.abTestJson} is not null and jsonb_typeof(${table.abVariantContentJson}) = 'array')`
    ),
    check(
      "campaigns_ab_summary_json_check",
      sql`${table.abSummaryJson} is null or (${table.abTestJson} is not null and jsonb_typeof(${table.abSummaryJson}) = 'object')`
    ),
    check(
      "campaigns_ab_mutual_exclusion_check",
      sql`${table.abTestJson} is null or (not ${table.sampleFirst} and ${table.warmupRampJson} is null)`
    ),
    check(
      "campaigns_default_locale_check",
      sql`${table.defaultLocale} ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' and char_length(${table.defaultLocale}) <= 35`
    ),
    check(
      "campaigns_locale_variants_json_check",
      sql`${table.localeVariantsJson} is null or jsonb_typeof(${table.localeVariantsJson}) = 'array'`
    ),
    check(
      "campaigns_locale_variant_content_json_check",
      sql`${table.localeVariantContentJson} is null or (${table.localeVariantsJson} is not null and jsonb_typeof(${table.localeVariantContentJson}) = 'array')`
    ),
    check(
      "campaigns_ab_locale_mutual_exclusion_check",
      sql`${table.abTestJson} is null or ${table.localeVariantsJson} is null`
    ),
    check(
      "campaigns_ab_counts_check",
      sql`${table.abTestCount} >= 0 and ${table.abHoldoutCount} >= 0`
    ),
    check(
      "campaigns_ab_winner_variant_check",
      sql`${table.abWinnerVariantId} is null or ${table.abWinnerVariantId} in ('A', 'B', 'C')`
    ),
    check(
      "campaigns_ab_winner_selected_by_check",
      sql`${table.abWinnerSelectedBy} is null or ${table.abWinnerSelectedBy} in ('auto', 'manual')`
    ),
    check(
      "campaigns_ab_winner_pair_check",
      sql`(${table.abWinnerVariantId} is null) = (${table.abWinnerSelectedBy} is null) and (${table.abWinnerVariantId} is null) = (${table.abWinnerSelectedAt} is null)`
    ),
    check(
      "campaigns_ab_state_check",
      sql`(${table.abEvaluateAt} is null or ${table.abTestJson} is not null) and (${table.abWinnerVariantId} is null or ${table.abTestJson} is not null)`
    ),
    check(
      "campaigns_recipients_pruning_started_at_check",
      sql`${table.recipientsPruningStartedAt} is null or ${table.status} in ('sent', 'cancelled')`
    ),
    check(
      "campaigns_recipients_pruned_at_check",
      sql`${table.recipientsPrunedAt} is null or ${table.status} in ('sent', 'cancelled')`
    ),
    check(
      "campaigns_link_clicks_pruned_at_check",
      sql`${table.linkClicksPrunedAt} is null or ${table.status} in ('sent', 'cancelled')`
    ),
    check(
      "campaigns_format_check",
      sql`${table.format} in ('visual', 'html', 'markdown')`
    ),
    check(
      "campaigns_source_check",
      sql`(${table.format} = 'visual' and ${table.document} is not null and ${table.markdown} is null)
        or (${table.format} = 'markdown' and ${table.markdown} is not null and ${table.document} is null)
        or (${table.format} = 'html' and ${table.document} is null and ${table.markdown} is null)`
    ),
    check("campaigns_revision_check", sql`${table.revision} >= 1`),
    check(
      "campaigns_from_email_required_check",
      sql`${table.status} in ('draft', 'cancelled') or ${table.fromEmail} is not null`
    ),
    check(
      "campaigns_utm_config_json_check",
      sql`${table.utmConfig} is null or jsonb_typeof(${table.utmConfig}) = 'object'`
    ),
    check(
      "campaigns_archive_slug_format_check",
      sql`${table.archiveSlug} is null or (${table.archiveSlug} = lower(${table.archiveSlug}) and ${table.archiveSlug} ~ '^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$')`
    ),
    check(
      "campaigns_archive_slug_required_check",
      sql`not ${table.publishedToArchive} or ${table.archiveSlug} is not null`
    ),
  ]
);

/**
 * The Lists a Campaign goes to, and with `excluded`, the Lists whose Contacts
 * it leaves out. A List is one or the other for a Campaign, never both.
 */
export const campaignLists = pgTable(
  "campaign_lists",
  {
    organizationId: text("organization_id").notNull(),
    campaignId: text("campaign_id").notNull(),
    listId: text("list_id").notNull(),
    excluded: boolean("excluded").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.campaignId, table.listId] }),
    index("campaign_lists_organization_id_list_id_idx").on(
      table.organizationId,
      table.listId
    ),
    foreignKey({
      columns: [table.organizationId, table.campaignId],
      foreignColumns: [campaigns.organizationId, campaigns.id],
      name: "campaign_lists_campaign_fkey",
    }).onDelete("cascade"),
    // WARNING: the migration makes this `on delete cascade deferrable initially deferred`, which Drizzle can't declare; a regenerated migration would drop deferrability and break `DELETE FROM organizations` cascades.
    foreignKey({
      columns: [table.organizationId, table.listId],
      foreignColumns: [lists.organizationId, lists.id],
      name: "campaign_lists_list_fkey",
    }).onDelete("cascade"),
  ]
);

/**
 * A saved Segment (`seg_…`) belonging to an Organization. `definition` holds
 * the validated two-level rule tree JSON evaluated live on demand.
 */
export const segments = pgTable(
  "segments",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    definition: jsonb("definition").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("segments_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    index("segments_organization_id_updated_at_id_idx").on(
      table.organizationId,
      table.updatedAt,
      table.id
    ),
    check(
      "segments_name_length_check",
      sql`char_length(${table.name}) between 1 and 100`
    ),
    check(
      "segments_name_trimmed_check",
      sql`${table.name} = btrim(${table.name})`
    ),
  ]
);

/**
 * The Segments a Campaign targets, and with `excluded`, the Segments whose
 * matched Contacts it leaves out. A Segment is one or the other for a
 * Campaign, never both.
 */
export const campaignSegments = pgTable(
  "campaign_segments",
  {
    organizationId: text("organization_id").notNull(),
    campaignId: text("campaign_id").notNull(),
    segmentId: text("segment_id").notNull(),
    excluded: boolean("excluded").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.campaignId, table.segmentId] }),
    index("campaign_segments_organization_id_segment_id_idx").on(
      table.organizationId,
      table.segmentId
    ),
    foreignKey({
      columns: [table.organizationId, table.campaignId],
      foreignColumns: [campaigns.organizationId, campaigns.id],
      name: "campaign_segments_campaign_fkey",
    }).onDelete("cascade"),
    // WARNING: the migration makes this `on delete cascade deferrable initially deferred`, which Drizzle can't declare; a regenerated migration would drop deferrability and break `DELETE FROM organizations` cascades.
    foreignKey({
      columns: [table.organizationId, table.segmentId],
      foreignColumns: [segments.organizationId, segments.id],
      name: "campaign_segments_segment_fkey",
    }).onDelete("cascade"),
  ]
);

/**
 * The Contacts a Campaign goes to, fixed in one query when it starts sending,
 * with the address each had then (`email` is nulled when the Contact is
 * deleted so send history is anonymized while `campaign_totals` and ID-only
 * `delivery_events` stay intact). `batch` groups them into the queue messages
 * that send them. Each starts `queued`. A delivery of its batch claims it
 * (`sending`, at `claimed_at`) before handing its email to the Provider, so
 * only that delivery sends it, and then records it `sent`, with the
 * Provider's message ID, or `failed`, with why, or, when the Provider put
 * it off, puts it back `queued`.
 */
export const campaignRecipients = pgTable(
  "campaign_recipients",
  {
    organizationId: text("organization_id").notNull(),
    campaignId: text("campaign_id").notNull(),
    contactId: text("contact_id").notNull(),
    email: text("email"),
    /** Per-Organization keyed HMAC-SHA256 digest of the recipient's normalized email (ADR 0049). */
    emailHash: text("email_hash"),
    batch: integer("batch").notNull(),
    isSample: boolean("is_sample").notNull().default(false),
    abPhase: text("ab_phase"),
    abVariantId: text("ab_variant_id"),
    resolvedLocale: text("resolved_locale"),
    openTrackingEnabled: boolean("open_tracking_enabled")
      .notNull()
      .default(true),
    clickTrackingEnabled: boolean("click_tracking_enabled")
      .notNull()
      .default(true),
    status: text("status").notNull().default("queued"),
    providerMessageId: text("provider_message_id"),
    failureReason: text("failure_reason"),
    failureDetail: text("failure_detail"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    hardBouncedAt: timestamp("hard_bounced_at", { withTimezone: true }),
    softBouncedAt: timestamp("soft_bounced_at", { withTimezone: true }),
    complainedAt: timestamp("complained_at", { withTimezone: true }),
    unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }),
    openedAt: timestamp("opened_at", { withTimezone: true }),
    clickedAt: timestamp("clicked_at", { withTimezone: true }),
    humanClickedAt: timestamp("human_clicked_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.campaignId, table.contactId] }),
    index("campaign_recipients_organization_id_contact_id_idx").on(
      table.organizationId,
      table.contactId
    ),
    index("campaign_recipients_provider_message_id_idx")
      .on(table.organizationId, table.providerMessageId)
      .where(sql`${table.providerMessageId} is not null`),
    index("campaign_recipients_soft_bounces_idx")
      .on(table.organizationId, sql`lower(${table.email})`, table.softBouncedAt)
      .where(sql`${table.softBouncedAt} is not null`),
    index("campaign_recipients_soft_bounces_hash_idx")
      .on(table.organizationId, table.emailHash, table.softBouncedAt)
      .where(
        sql`${table.emailHash} is not null and ${table.softBouncedAt} is not null`
      ),
    index("campaign_recipients_org_campaign_batch_active_idx")
      .on(table.organizationId, table.campaignId, table.batch)
      .where(sql`${table.status} in ('queued', 'sending')`),
    index("campaign_recipients_org_campaign_sample_active_idx")
      .on(table.organizationId, table.campaignId)
      .where(
        sql`${table.isSample} and ${table.status} in ('queued', 'sending')`
      ),
    index("campaign_recipients_org_campaign_ab_test_active_idx")
      .on(table.organizationId, table.campaignId)
      .where(
        sql`${table.abPhase} = 'test' and ${table.status} in ('queued', 'sending')`
      ),
    index("campaign_recipients_org_campaign_hard_bounced_idx")
      .on(table.organizationId, table.campaignId, table.contactId)
      .where(sql`${table.hardBouncedAt} is not null`),
    index("campaign_recipients_org_campaign_soft_bounced_idx")
      .on(table.organizationId, table.campaignId, table.contactId)
      .where(sql`${table.softBouncedAt} is not null`),
    index("campaign_recipients_org_campaign_complained_idx")
      .on(table.organizationId, table.campaignId, table.contactId)
      .where(sql`${table.complainedAt} is not null`),
    index("campaign_recipients_org_campaign_failed_idx")
      .on(table.organizationId, table.campaignId, table.contactId)
      .where(sql`${table.status} = 'failed'`),
    foreignKey({
      columns: [table.organizationId, table.campaignId],
      foreignColumns: [campaigns.organizationId, campaigns.id],
      name: "campaign_recipients_campaign_fkey",
    }).onDelete("cascade"),
    check(
      "campaign_recipients_status_check",
      sql`${table.status} in ('queued', 'sending', 'sent', 'failed')`
    ),
    check(
      "campaign_recipients_failure_pair_check",
      sql`(${table.failureReason} is null) = (${table.failureDetail} is null)`
    ),
    check("campaign_recipients_batch_check", sql`${table.batch} >= 0`),
    check(
      "campaign_recipients_ab_phase_check",
      sql`${table.abPhase} is null or ${table.abPhase} in ('test', 'holdout')`
    ),
    check(
      "campaign_recipients_ab_variant_id_check",
      sql`${table.abVariantId} is null or ${table.abVariantId} in ('A', 'B', 'C')`
    ),
    check(
      "campaign_recipients_ab_pair_check",
      sql`(${table.abPhase} = 'test' and ${table.abVariantId} is not null) or (${table.abPhase} = 'holdout' and ${table.abVariantId} is null) or (${table.abPhase} is null and ${table.abVariantId} is null)`
    ),
    check(
      "campaign_recipients_resolved_locale_check",
      sql`${table.resolvedLocale} is null or (${table.resolvedLocale} ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' and char_length(${table.resolvedLocale}) <= 35)`
    ),
    check(
      "campaign_recipients_email_hash_format_check",
      sql`${table.emailHash} is null or ${table.emailHash} ~ '^[0-9a-f]{64}$'`
    ),
  ]
);

/**
 * Counts for one Campaign's report, stored separately from `delivery_events`
 * so dropping old monthly partitions never loses history. `bounced` counts
 * distinct recipients whose email bounced (hard or soft, synchronous or
 * asynchronous), `sync_bounced` tracks synchronous SMTP bounces that were
 * never counted in `sent`, and `hard_bounced` / `soft_bounced` keep each kind
 * separate. `delivered` is derived as `sent - (bounced - sync_bounced)`
 * (clamped at 0).
 */
export const campaignTotals = pgTable(
  "campaign_totals",
  {
    organizationId: text("organization_id").notNull(),
    campaignId: text("campaign_id").primaryKey(),
    sent: integer("sent").notNull().default(0),
    bounced: integer("bounced").notNull().default(0),
    syncBounced: integer("sync_bounced").notNull().default(0),
    hardBounced: integer("hard_bounced").notNull().default(0),
    softBounced: integer("soft_bounced").notNull().default(0),
    complained: integer("complained").notNull().default(0),
    unsubscribed: integer("unsubscribed").notNull().default(0),
    opened: integer("opened").notNull().default(0),
    clicked: integer("clicked").notNull().default(0),
    humanClicked: integer("human_clicked").notNull().default(0),
    botClicks: integer("bot_clicks").notNull().default(0),
    reviewClicks: integer("review_clicks").notNull().default(0),
    trackedDelivered: integer("tracked_delivered").notNull().default(0),
    untrackedDelivered: integer("untracked_delivered").notNull().default(0),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({
      columns: [table.organizationId, table.campaignId],
      foreignColumns: [campaigns.organizationId, campaigns.id],
      name: "campaign_totals_campaign_fkey",
    }).onDelete("cascade"),
    check(
      "campaign_totals_non_negative_check",
      sql`${table.sent} >= 0 and ${table.bounced} >= 0 and ${table.hardBounced} >= 0 and ${table.softBounced} >= 0 and ${table.complained} >= 0 and ${table.unsubscribed} >= 0 and ${table.opened} >= 0 and ${table.clicked} >= 0`
    ),
    check(
      "campaign_totals_sync_bounced_check",
      sql`${table.syncBounced} >= 0 and ${table.syncBounced} <= ${table.bounced}`
    ),
    check(
      "campaign_totals_click_classification_non_negative_check",
      sql`${table.humanClicked} >= 0 and ${table.humanClicked} <= ${table.clicked} and ${table.botClicks} >= 0 and ${table.reviewClicks} >= 0`
    ),
    check(
      "campaign_totals_tracking_delivered_non_negative_check",
      sql`${table.trackedDelivered} >= 0 and ${table.untrackedDelivered} >= 0`
    ),
  ]
);

/**
 * Per-mailbox-provider delivery counts for one Campaign, stored separately
 * from `delivery_events` so single-ISP bounce or complaint spikes survive
 * monthly partition retention. The composite primary key
 * `(organization_id, campaign_id, mailbox_provider)` also provides the leading
 * non-partial index for the Campaign cascade foreign key.
 */
export const campaignIspTotals = pgTable(
  "campaign_isp_totals",
  {
    organizationId: text("organization_id").notNull(),
    campaignId: text("campaign_id").notNull(),
    mailboxProvider: text("mailbox_provider").notNull(),
    sent: integer("sent").notNull().default(0),
    bounced: integer("bounced").notNull().default(0),
    syncBounced: integer("sync_bounced").notNull().default(0),
    hardBounced: integer("hard_bounced").notNull().default(0),
    softBounced: integer("soft_bounced").notNull().default(0),
    complained: integer("complained").notNull().default(0),
    clicked: integer("clicked").notNull().default(0),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.campaignId, table.mailboxProvider],
      name: "campaign_isp_totals_pkey",
    }),
    foreignKey({
      columns: [table.organizationId, table.campaignId],
      foreignColumns: [campaigns.organizationId, campaigns.id],
      name: "campaign_isp_totals_campaign_fkey",
    }).onDelete("cascade"),
    check(
      "campaign_isp_totals_provider_check",
      sql`${table.mailboxProvider} in ('gmail', 'outlook', 'yahoo', 'apple', 'other')`
    ),
    check(
      "campaign_isp_totals_non_negative_check",
      sql`${table.sent} >= 0 and ${table.bounced} >= 0 and ${table.hardBounced} >= 0 and ${table.softBounced} >= 0 and ${table.complained} >= 0 and ${table.clicked} >= 0`
    ),
    check(
      "campaign_isp_totals_sync_bounced_check",
      sql`${table.syncBounced} >= 0 and ${table.syncBounced} <= ${table.bounced}`
    ),
  ]
);

/**
 * Per-link click totals for one Campaign, stored separately from
 * `delivery_events` so dropping old monthly partitions never loses history.
 * `url_hash` holds the 64-character lowercase SHA-256 hex digest of the
 * normalized destination `url`, keeping the primary key index well inside
 * Postgres's B-tree row limit even for URLs up to 4,096 characters.
 * The composite primary key `(organization_id, campaign_id, url_hash)` also
 * provides the leading non-partial index for the Campaign cascade foreign key.
 */
export const campaignLinkClicks = pgTable(
  "campaign_link_clicks",
  {
    organizationId: text("organization_id").notNull(),
    campaignId: text("campaign_id").notNull(),
    urlHash: text("url_hash").notNull(),
    url: text("url").notNull(),
    totalClicks: integer("total_clicks").notNull().default(0),
    uniqueClicks: integer("unique_clicks").notNull().default(0),
    humanClicks: integer("human_clicks").notNull().default(0),
    uniqueHumanClicks: integer("unique_human_clicks").notNull().default(0),
    botClicks: integer("bot_clicks").notNull().default(0),
    reviewClicks: integer("review_clicks").notNull().default(0),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.campaignId, table.urlHash],
      name: "campaign_link_clicks_pkey",
    }),
    foreignKey({
      columns: [table.organizationId, table.campaignId],
      foreignColumns: [campaigns.organizationId, campaigns.id],
      name: "campaign_link_clicks_campaign_fkey",
    }).onDelete("cascade"),
    check(
      "campaign_link_clicks_counts_check",
      sql`${table.totalClicks} >= 0 and ${table.uniqueClicks} >= 0 and ${table.uniqueClicks} <= ${table.totalClicks}`
    ),
    check(
      "campaign_link_clicks_human_counts_check",
      sql`${table.humanClicks} >= 0 and ${table.uniqueHumanClicks} >= 0 and ${table.uniqueHumanClicks} <= ${table.humanClicks} and ${table.botClicks} >= 0 and ${table.reviewClicks} >= 0`
    ),
    check(
      "campaign_link_clicks_url_non_empty_check",
      sql`char_length(${table.url}) > 0`
    ),
    check(
      "campaign_link_clicks_url_hash_check",
      sql`char_length(${table.urlHash}) = 64`
    ),
  ]
);

/**
 * First-click deduplication record per recipient and tracked link within a
 * Campaign. Stored separately from `delivery_events` so unique click counts
 * stay idempotent even after old monthly event partitions drop. Like
 * `campaign_recipients` and `delivery_events`, this table stores IDs and the
 * URL hash without a foreign key to `contacts`, so deleting a Contact never
 * breaks idempotency or triggers FK errors on subsequent clicks of an already
 * delivered email. The composite primary key
 * `(organization_id, campaign_id, contact_id, url_hash)` also provides the
 * leading non-partial index for the Campaign cascade foreign key.
 */
export const campaignRecipientLinkClicks = pgTable(
  "campaign_recipient_link_clicks",
  {
    organizationId: text("organization_id").notNull(),
    campaignId: text("campaign_id").notNull(),
    contactId: text("contact_id").notNull(),
    urlHash: text("url_hash").notNull(),
    firstClickedAt: timestamp("first_clicked_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    firstHumanClickedAt: timestamp("first_human_clicked_at", {
      withTimezone: true,
    }),
  },
  (table) => [
    primaryKey({
      columns: [
        table.organizationId,
        table.campaignId,
        table.contactId,
        table.urlHash,
      ],
      name: "campaign_recipient_link_clicks_pkey",
    }),
    foreignKey({
      columns: [table.organizationId, table.campaignId],
      foreignColumns: [campaigns.organizationId, campaigns.id],
      name: "campaign_recipient_link_clicks_campaign_fkey",
    }).onDelete("cascade"),
    check(
      "campaign_recipient_link_clicks_url_hash_check",
      sql`char_length(${table.urlHash}) = 64`
    ),
  ]
);

/**
 * One Contact's lifetime engagement summary across Campaigns, stored
 * separately from `delivery_events` so dropping old monthly partitions never
 * loses history. Open and click counts and timestamps arrive with tracking
 * (#23).
 */
export const contactEngagement = pgTable(
  "contact_engagement",
  {
    organizationId: text("organization_id").notNull(),
    contactId: text("contact_id").primaryKey(),
    sentCount: integer("sent_count").notNull().default(0),
    bouncedCount: integer("bounced_count").notNull().default(0),
    complainedCount: integer("complained_count").notNull().default(0),
    unsubscribedCount: integer("unsubscribed_count").notNull().default(0),
    openedCount: integer("opened_count").notNull().default(0),
    clickedCount: integer("clicked_count").notNull().default(0),
    humanOpenedCount: integer("human_opened_count").notNull().default(0),
    humanClickedCount: integer("human_clicked_count").notNull().default(0),
    lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
    lastOpenedAt: timestamp("last_opened_at", { withTimezone: true }),
    lastClickedAt: timestamp("last_clicked_at", { withTimezone: true }),
    lastHumanOpenedAt: timestamp("last_human_opened_at", {
      withTimezone: true,
    }),
    lastHumanClickedAt: timestamp("last_human_clicked_at", {
      withTimezone: true,
    }),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("contact_engagement_organization_id_contact_id_idx").on(
      table.organizationId,
      table.contactId
    ),
    index("contact_engagement_org_last_sent_at_idx")
      .on(table.organizationId, table.lastSentAt, table.contactId)
      .where(sql`${table.lastSentAt} is not null`),
    index("contact_engagement_org_last_opened_at_idx")
      .on(table.organizationId, table.lastOpenedAt, table.contactId)
      .where(sql`${table.lastOpenedAt} is not null`),
    index("contact_engagement_org_last_clicked_at_idx")
      .on(table.organizationId, table.lastClickedAt, table.contactId)
      .where(sql`${table.lastClickedAt} is not null`),
    index("contact_engagement_org_last_human_opened_at_idx")
      .on(table.organizationId, table.lastHumanOpenedAt, table.contactId)
      .where(sql`${table.lastHumanOpenedAt} is not null`),
    index("contact_engagement_org_last_human_clicked_at_idx")
      .on(table.organizationId, table.lastHumanClickedAt, table.contactId)
      .where(sql`${table.lastHumanClickedAt} is not null`),
    foreignKey({
      columns: [table.organizationId, table.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
      name: "contact_engagement_contact_fkey",
    }).onDelete("cascade"),
    check(
      "contact_engagement_non_negative_check",
      sql`${table.sentCount} >= 0 and ${table.bouncedCount} >= 0 and ${table.complainedCount} >= 0 and ${table.unsubscribedCount} >= 0 and ${table.openedCount} >= 0 and ${table.clickedCount} >= 0 and ${table.humanOpenedCount} >= 0 and ${table.humanClickedCount} >= 0`
    ),
  ]
);

/**
 * What happened to each email a Campaign sent: `sent`, then any `bounced`
 * (a hard bounce), `soft-bounced`, `complained` or `unsubscribed`.
 * Partitioned by month of `occurred_at` in its hand-written migration, which
 * Drizzle can't declare; `create_delivery_event_partitions` makes the coming
 * months' partitions, and `drop_delivery_event_partitions` drops partitions
 * older than the configured retention window, called by the daily
 * maintenance job.
 */
export const deliveryEvents = pgTable(
  "delivery_events",
  {
    id: bigserial("id", { mode: "number" }),
    organizationId: text("organization_id").notNull(),
    campaignId: text("campaign_id"),
    automationRunId: text("automation_run_id"),
    automationStepId: text("automation_step_id"),
    contactId: text("contact_id").notNull(),
    kind: text("kind").notNull(),
    providerMessageId: text("provider_message_id"),
    url: text("url"),
    likelyMachineOpen: boolean("likely_machine_open"),
    clickClassification: text("click_classification"),
    botScore: integer("bot_score"),
    botReasons: jsonb("bot_reasons").$type<readonly ClickBotReason[]>(),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.occurredAt, table.id] }),
    index("delivery_events_organization_id_campaign_id_contact_id_idx").on(
      table.organizationId,
      table.campaignId,
      table.contactId
    ),
    index("delivery_events_organization_id_contact_id_idx").on(
      table.organizationId,
      table.contactId,
      table.occurredAt
    ),
    index("delivery_events_org_automation_run_step_idx")
      .on(table.organizationId, table.automationRunId, table.automationStepId)
      .where(sql`${table.automationRunId} is not null`),
    foreignKey({
      columns: [table.organizationId, table.campaignId],
      foreignColumns: [campaigns.organizationId, campaigns.id],
      name: "delivery_events_campaign_fkey",
    }).onDelete("cascade"),
    check(
      "delivery_events_kind_check",
      sql`${table.kind} in ('sent', 'bounced', 'soft-bounced', 'complained', 'unsubscribed', 'opened', 'clicked')`
    ),
    check(
      "delivery_events_owner_check",
      sql`(${table.campaignId} is not null and ${table.automationRunId} is null and ${table.automationStepId} is null) or (${table.campaignId} is null and ${table.automationRunId} is not null and ${table.automationStepId} is not null)`
    ),
    check(
      "delivery_events_click_classification_check",
      sql`${table.clickClassification} is null or ${table.clickClassification} in ('human', 'review', 'bot')`
    ),
    check(
      "delivery_events_bot_score_check",
      sql`${table.botScore} is null or (${table.botScore} >= 0 and ${table.botScore} <= 100)`
    ),
    check(
      "delivery_events_click_classification_pair_check",
      sql`(${table.clickClassification} is null) = (${table.botScore} is null) and (${table.clickClassification} is null) = (${table.botReasons} is null)`
    ),
  ]
);

/**
 * The SNS messages an Organization's SES notifications URL has recorded,
 * by SNS's `MessageId`, so a second copy changes nothing. Each is kept
 * until `expires_at`, an hour after SNS first sent it, after which a copy
 * is refused as too old anyway.
 */
export const snsMessages = pgTable(
  "sns_messages",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    messageId: text("message_id").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.messageId],
      name: "sns_messages_pkey",
    }),
    index("sns_messages_expires_at_org_message_idx").on(
      table.expiresAt,
      table.organizationId,
      table.messageId
    ),
  ]
);

/**
 * One Contact CSV import job (`imp_…`) for an Organization. Created in
 * `pending_mapping` when a CSV stream is uploaded, moved to `queued` once a
 * member maps columns and starts it, then processed in set-based batches in
 * the background until `completed` or `failed`.
 */
export const contactImports = pgTable(
  "contact_imports",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    filename: text("filename"),
    sourcePlatform: text("source_platform").notNull().default("csv"),
    sourceFiles: jsonb("source_files")
      .notNull()
      .default(sql`'[]'::jsonb`),
    previewSummary: jsonb("preview_summary")
      .notNull()
      .default(
        sql`'{"complaint":0,"detectedTagCount":0,"hardBounce":0,"nonSubscribed":0,"optedOut":0,"sampleTags":[],"subscribed":0,"unsubscribed":0}'::jsonb`
      ),
    optOutUnsubscribed: boolean("opt_out_unsubscribed")
      .notNull()
      .default(false),
    status: text("status").notNull(),
    headers: jsonb("headers").notNull(),
    sampleRows: jsonb("sample_rows").notNull(),
    listIds: jsonb("list_ids")
      .notNull()
      .default(sql`'[]'::jsonb`),
    mapping: jsonb("mapping"),
    skipAddressVerification: boolean("skip_address_verification")
      .notNull()
      .default(false),
    totalRows: integer("total_rows").notNull().default(0),
    processedRows: integer("processed_rows").notNull().default(0),
    createdCount: integer("created_count").notNull().default(0),
    updatedCount: integer("updated_count").notNull().default(0),
    skippedCount: integer("skipped_count").notNull().default(0),
    taggedCount: integer("tagged_count").notNull().default(0),
    unsubscribedCount: integer("unsubscribed_count").notNull().default(0),
    pendingCount: integer("pending_count").notNull().default(0),
    optedOutCount: integer("opted_out_count").notNull().default(0),
    suppressedCount: integer("suppressed_count").notNull().default(0),
    errorMessage: text("error_message"),
    stagedAt: timestamp("staged_at", { withTimezone: true }),
    createdAt: createdAt(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    skippedRowsPrunedAt: timestamp("skipped_rows_pruned_at", {
      withTimezone: true,
    }),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("contact_imports_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    index("contact_imports_status_created_at_idx").on(
      table.status,
      table.createdAt
    ),
    index("contact_imports_status_updated_at_idx").on(
      table.status,
      table.updatedAt
    ),
    index("contact_imports_skipped_rows_retention_idx")
      .on(table.completedAt, table.organizationId, table.id)
      .where(
        sql`${table.status} in ('completed', 'failed') and ${table.skippedRowsPrunedAt} is null`
      ),
    check(
      "contact_imports_status_check",
      sql`${table.status} in ('pending_mapping', 'queued', 'processing', 'completed', 'failed')`
    ),
    check(
      "contact_imports_source_platform_check",
      sql`${table.sourcePlatform} in ('csv', 'mailchimp', 'klaviyo', 'beehiiv', 'brevo', 'kit', 'substack', 'sendy', 'listmonk')`
    ),
    check(
      "contact_imports_counts_check",
      sql`${table.totalRows} >= 0 and ${table.processedRows} >= 0 and ${table.processedRows} <= ${table.totalRows} and ${table.createdCount} >= 0 and ${table.updatedCount} >= 0 and ${table.skippedCount} >= 0`
    ),
    check(
      "contact_imports_platform_counts_check",
      sql`${table.taggedCount} >= 0 and ${table.unsubscribedCount} >= 0 and ${table.optedOutCount} >= 0 and ${table.suppressedCount} >= 0`
    ),
    check(
      "contact_imports_pending_count_check",
      sql`${table.pendingCount} >= 0`
    ),
    check(
      "contact_imports_started_pair_check",
      sql`(${table.mapping} is null) = (${table.startedAt} is null)`
    ),
    check(
      "contact_imports_completed_at_check",
      sql`(${table.status} in ('completed', 'failed')) = (${table.completedAt} is not null)`
    ),
    check(
      "contact_imports_error_message_check",
      sql`(${table.status} = 'failed') = (${table.errorMessage} is not null)`
    ),
    check(
      "contact_imports_skipped_rows_pruned_at_check",
      sql`${table.skippedRowsPrunedAt} is null or ${table.status} in ('completed', 'failed')`
    ),
  ]
);

/**
 * Staged CSV data rows for a Contact CSV import, written in set-based batches
 * during streaming upload and deleted once the background import completes.
 */
export const contactImportRows = pgTable(
  "contact_import_rows",
  {
    organizationId: text("organization_id").notNull(),
    importId: text("import_id").notNull(),
    rowNumber: integer("row_number").notNull(),
    disposition: text("disposition").notNull().default("subscribed"),
    values: jsonb("values").notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.importId, table.rowNumber],
      name: "contact_import_rows_pkey",
    }),
    foreignKey({
      columns: [table.organizationId, table.importId],
      foreignColumns: [contactImports.organizationId, contactImports.id],
      name: "contact_import_rows_import_fkey",
    }).onDelete("cascade"),
    check("contact_import_rows_row_number_check", sql`${table.rowNumber} >= 1`),
    check(
      "contact_import_rows_disposition_check",
      sql`${table.disposition} in ('subscribed', 'unsubscribed', 'opted_out', 'hard_bounce', 'complaint', 'non_subscribed')`
    ),
  ]
);

/**
 * Invalid CSV data rows skipped during a Contact CSV import, kept with their
 * 1-based data row number, raw email (if present), and failure reason for the
 * post-import report.
 */
export const contactImportSkippedRows = pgTable(
  "contact_import_skipped_rows",
  {
    organizationId: text("organization_id").notNull(),
    importId: text("import_id").notNull(),
    rowNumber: integer("row_number").notNull(),
    email: text("email"),
    reason: text("reason").notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.importId, table.rowNumber],
      name: "contact_import_skipped_rows_pkey",
    }),
    foreignKey({
      columns: [table.organizationId, table.importId],
      foreignColumns: [contactImports.organizationId, contactImports.id],
      name: "contact_import_skipped_rows_import_fkey",
    }).onDelete("cascade"),
    check(
      "contact_import_skipped_rows_row_number_check",
      sql`${table.rowNumber} >= 1`
    ),
  ]
);

/**
 * An Organization's security event log (`sec_…`), kept for 90 days and visible
 * to owners. Summaries never contain passwords, tokens, or credentials.
 */
export const securityEvents = pgTable(
  "security_events",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    actorUserId: text("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    actorEmail: text("actor_email"),
    ipAddress: text("ip_address"),
    summary: text("summary").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("security_events_organization_id_id_idx").on(
      table.organizationId,
      table.id
    ),
    index("security_events_occurred_at_idx").on(table.occurredAt),
    index("security_events_actor_user_id_idx").on(table.actorUserId),
    check(
      "security_events_kind_check",
      sql`${table.kind} in ('sign_in', 'sign_in_failed', 'two_factor_enabled', 'two_factor_disabled', 'two_factor_backup_codes_generated', 'provider_connection_created', 'provider_connection_updated', 'provider_connection_deleted', 'provider_connection_default_changed', 'sending_domain_dns_published', 'tracking_domain_dns_published', 'api_key_created', 'api_key_revoked', 'consent_manager_secret_rotated', 'mcp_grant_created', 'mcp_grant_revoked', 'mcp_approval_approved', 'mcp_approval_rejected', 'incoming_webhook_created', 'incoming_webhook_secret_rotated', 'incoming_webhook_deleted', 'contacts_exported', 'member_invited', 'member_role_changed', 'member_removed', 'invitation_revoked', 'organization_deleted', 'organization_suspended', 'organization_two_factor_required_disabled', 'organization_two_factor_required_enabled', 'organization_unsuspended', 'organization_transfer_initiated', 'organization_transfer_cancelled', 'organization_transfer_completed')`
    ),
  ]
);

/**
 * An Organization's API key (`key_…`) for server-to-server access to the
 * public API. Only the SHA-256 hash of the `mq_…` secret token is stored at
 * rest, along with a short non-secret display prefix (`mq_` + 8 characters).
 * Revoked keys remain listed with `revoked_at` set and can no longer
 * authenticate requests.
 */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    prefix: text("prefix").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    scopes: text("scopes").array().notNull(),
    createdByUserId: text("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    index("api_keys_organization_id_idx").on(table.organizationId),
    index("api_keys_created_by_user_id_idx").on(table.createdByUserId),
    check(
      "api_keys_scopes_non_empty_check",
      sql`cardinality(${table.scopes}) > 0`
    ),
    check(
      "api_keys_scopes_valid_check",
      sql`${table.scopes} <@ array['contacts:read', 'contacts:write', 'lists:read', 'lists:write', 'segments:read', 'segments:write', 'tags:read', 'tags:write', 'events:read', 'events:write', 'campaigns:read', 'campaigns:write', 'templates:read', 'templates:write', 'suppressions:read', 'suppressions:write', 'transactional:send', 'transactional:read', 'automations:read', 'automations:write', 'webhooks:read', 'webhooks:write']::text[]`
    ),
  ]
);

/**
 * Metadata for an uploaded image (`img_…`) owned by an Organization. Binary
 * bytes live in object storage under `storage_key` (namespaced by
 * `organization_id`), while `content_type` holds the magic-byte-sniffed MIME
 * type.
 */
export const images = pgTable(
  "images",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    storageKey: text("storage_key").notNull().unique(),
    contentType: text("content_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    filename: text("filename").notNull(),
    uploadedByUserId: text("uploaded_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: createdAt(),
  },
  (table) => [
    index("images_organization_id_id_idx").on(table.organizationId, table.id),
    index("images_uploaded_by_user_id_idx").on(table.uploadedByUserId),
    check(
      "images_content_type_check",
      sql`${table.contentType} in ('image/png', 'image/jpeg', 'image/gif', 'image/webp')`
    ),
    check(
      "images_byte_size_check",
      sql`${table.byteSize} > 0 and ${table.byteSize} <= 5242880`
    ),
  ]
);

/**
 * A flat Organization-scoped Tag (`tag_…`) on Contacts recording something
 * known about them, with no consent meaning. Names are 1–64 trimmed characters
 * and unique case-insensitively per Organization (`lower(name)`).
 */
export const tags = pgTable(
  "tags",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("tags_organization_id_id_key").on(table.organizationId, table.id),
    uniqueIndex("tags_organization_id_name_key").on(
      table.organizationId,
      sql`lower(${table.name})`
    ),
    check(
      "tags_name_length_check",
      sql`char_length(${table.name}) between 1 and 64`
    ),
    check("tags_name_trimmed_check", sql`${table.name} = btrim(${table.name})`),
  ]
);

/**
 * Attachment of one Tag to one Contact within the same Organization. Composite
 * foreign keys include `organization_id` so cross-tenant links are impossible,
 * and both foreign keys cascade on delete with non-partial leading indexes.
 */
export const contactTags = pgTable(
  "contact_tags",
  {
    organizationId: text("organization_id").notNull(),
    contactId: text("contact_id").notNull(),
    tagId: text("tag_id").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.contactId, table.tagId],
      name: "contact_tags_pkey",
    }),
    index("contact_tags_organization_id_contact_id_idx").on(
      table.organizationId,
      table.contactId
    ),
    index("contact_tags_org_tag_contact_idx").on(
      table.organizationId,
      table.tagId,
      table.contactId
    ),
    foreignKey({
      columns: [table.organizationId, table.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
      name: "contact_tags_contact_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.tagId],
      foreignColumns: [tags.organizationId, tags.id],
      name: "contact_tags_tag_fkey",
    }).onDelete("cascade"),
  ]
);

/**
 * Reusable email Templates (`tpl_…`) belonging to an Organization. Each
 * Template is authored in the visual Mailquilt editor (`visual`, storing its
 * `document` JSON), raw HTML (`html`), or MJML (`mjml`, storing its `mjml`
 * source), alongside its rendered `html` and generated plain `text`.
 */
export const templates = pgTable(
  "templates",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    subject: text("subject"),
    defaultLocale: text("default_locale").notNull().default("en"),
    localeVariantsJson: jsonb("locale_variants_json"),
    format: text("format").notNull(),
    document: jsonb("document"),
    mjml: text("mjml"),
    markdown: text("markdown"),
    html: text("html").notNull(),
    text: text("text").notNull(),
    revision: integer("revision").notNull().default(1),
    publishedVersionId: text("published_version_id"),
    publishedVersionNumber: integer("published_version_number"),
    hasUnpublishedChanges: boolean("has_unpublished_changes")
      .notNull()
      .default(false),
    requiredVariables: jsonb("required_variables")
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("templates_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    index("templates_published_version_idx").on(
      table.organizationId,
      table.publishedVersionId
    ),
    // WARNING: the migration adds the composite FK `(organization_id, published_version_id) -> template_versions(organization_id, id) on delete set null (published_version_id)` after `template_versions` is created to avoid a circular TypeScript table initializer.
    check(
      "templates_format_check",
      sql`${table.format} in ('visual', 'html', 'mjml', 'markdown')`
    ),
    check(
      "templates_source_check",
      sql`(${table.format} = 'visual' and ${table.document} is not null and ${table.mjml} is null and ${table.markdown} is null)
        or (${table.format} = 'mjml' and ${table.mjml} is not null and ${table.document} is null and ${table.markdown} is null)
        or (${table.format} = 'markdown' and ${table.markdown} is not null and ${table.document} is null and ${table.mjml} is null)
        or (${table.format} = 'html' and ${table.document} is null and ${table.mjml} is null and ${table.markdown} is null)`
    ),
    check("templates_revision_check", sql`${table.revision} >= 1`),
    check(
      "templates_published_version_pair_check",
      sql`(${table.publishedVersionId} is null) = (${table.publishedVersionNumber} is null)`
    ),
    check(
      "templates_published_version_number_check",
      sql`${table.publishedVersionNumber} is null or ${table.publishedVersionNumber} >= 1`
    ),
    check(
      "templates_unpublished_changes_check",
      sql`not (${table.publishedVersionId} is null and ${table.hasUnpublishedChanges} = true)`
    ),
    check(
      "templates_required_variables_array_check",
      sql`jsonb_typeof(${table.requiredVariables}) = 'array'`
    ),
    check(
      "templates_default_locale_check",
      sql`${table.defaultLocale} ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' and char_length(${table.defaultLocale}) <= 35`
    ),
    check(
      "templates_locale_variants_json_check",
      sql`${table.localeVariantsJson} is null or jsonb_typeof(${table.localeVariantsJson}) = 'array'`
    ),
  ]
);

/**
 * One immutable published version of a Template (`tpv_…`, ADR 0036). Once
 * created, its content and `required_variables` never change so live
 * Transactional Messages render stably while members edit the draft.
 */
export const templateVersions = pgTable(
  "template_versions",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    templateId: text("template_id").notNull(),
    versionNumber: integer("version_number").notNull(),
    format: text("format").notNull(),
    subject: text("subject"),
    defaultLocale: text("default_locale").notNull().default("en"),
    localeVariantsJson: jsonb("locale_variants_json"),
    document: jsonb("document"),
    mjml: text("mjml"),
    markdown: text("markdown"),
    html: text("html").notNull(),
    text: text("text").notNull(),
    requiredVariables: jsonb("required_variables")
      .notNull()
      .default(sql`'[]'::jsonb`),
    note: text("note"),
    createdAt: createdAt(),
  },
  (table) => [
    unique("template_versions_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    unique("template_versions_org_template_version_key").on(
      table.organizationId,
      table.templateId,
      table.versionNumber
    ),
    index("template_versions_org_template_id_idx").on(
      table.organizationId,
      table.templateId,
      table.id
    ),
    foreignKey({
      columns: [table.organizationId, table.templateId],
      foreignColumns: [templates.organizationId, templates.id],
      name: "template_versions_template_fkey",
    }).onDelete("cascade"),
    check(
      "template_versions_version_number_check",
      sql`${table.versionNumber} >= 1`
    ),
    check(
      "template_versions_format_check",
      sql`${table.format} in ('visual', 'html', 'mjml', 'markdown')`
    ),
    check(
      "template_versions_source_check",
      sql`(${table.format} = 'visual' and ${table.document} is not null and ${table.mjml} is null and ${table.markdown} is null)
        or (${table.format} = 'mjml' and ${table.mjml} is not null and ${table.document} is null and ${table.markdown} is null)
        or (${table.format} = 'markdown' and ${table.markdown} is not null and ${table.document} is null and ${table.mjml} is null)
        or (${table.format} = 'html' and ${table.document} is null and ${table.mjml} is null and ${table.markdown} is null)`
    ),
    check(
      "template_versions_required_variables_array_check",
      sql`jsonb_typeof(${table.requiredVariables}) = 'array'`
    ),
    check(
      "template_versions_note_check",
      sql`${table.note} is null or (char_length(${table.note}) between 1 and 300 and ${table.note} = btrim(${table.note}))`
    ),
    check(
      "template_versions_default_locale_check",
      sql`${table.defaultLocale} ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$' and char_length(${table.defaultLocale}) <= 35`
    ),
    check(
      "template_versions_locale_variants_json_check",
      sql`${table.localeVariantsJson} is null or jsonb_typeof(${table.localeVariantsJson}) = 'array'`
    ),
  ]
);

/**
 * Organization-scoped Saved Reusable Content Blocks (`blk_…`, ADR 0042)
 * insertable into Templates and Campaigns in one click, or synced across
 * drafts when stored as structured visual rows (`kind: "visual_row"`).
 */
export const contentBlocks = pgTable(
  "content_blocks",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    category: text("category").notNull(),
    format: text("format").notNull(),
    kind: text("kind").notNull().default("snippet"),
    content: text("content").notNull(),
    row: jsonb("row_json"),
    rowDocumentVersion: integer("row_document_version"),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("content_blocks_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    index("content_blocks_org_category_id_idx").on(
      table.organizationId,
      table.category,
      table.id
    ),
    check(
      "content_blocks_name_check",
      sql`char_length(btrim(${table.name})) between 1 and 100`
    ),
    check(
      "content_blocks_category_check",
      sql`${table.category} in ('header', 'footer', 'cta', 'callout', 'signature', 'custom')`
    ),
    check(
      "content_blocks_format_check",
      sql`${table.format} in ('html', 'markdown', 'visual')`
    ),
    check(
      "content_blocks_kind_check",
      sql`${table.kind} in ('snippet', 'visual_row')`
    ),
    check("content_blocks_version_check", sql`${table.version} >= 1`),
    check(
      "content_blocks_row_json_check",
      sql`${table.row} is null or jsonb_typeof(${table.row}) = 'object'`
    ),
    check(
      "content_blocks_row_document_version_check",
      sql`${table.rowDocumentVersion} is null or ${table.rowDocumentVersion} >= 1`
    ),
    check(
      "content_blocks_kind_row_check",
      sql`(${table.kind} = 'snippet' and ${table.row} is null and ${table.rowDocumentVersion} is null)
        or (${table.kind} = 'visual_row' and ${table.format} = 'visual' and ${table.row} is not null and ${table.rowDocumentVersion} is not null)`
    ),
    check(
      "content_blocks_content_size_check",
      sql`octet_length(${table.content}) between 1 and 65536`
    ),
  ]
);

/**
 * Customer-owned third-party Integrations (`int_…`), starting with BYO
 * address verification (ZeroBounce, MillionVerifier, Bouncer). Credentials are
 * sealed with AES-256-GCM under `credentials_key_version`, bound to
 * `integrations:<org>:<id>` (ADR 0009), and are write-only in the API.
 */
export const integrations = pgTable(
  "integrations",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    vendor: text("vendor").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    settings: jsonb("settings").notNull(),
    credentialsSealed: text("credentials_sealed").notNull(),
    credentialsKeyVersion: integer("credentials_key_version").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("integrations_organization_id_kind_key").on(
      table.organizationId,
      table.kind
    ),
    check(
      "integrations_kind_check",
      sql`${table.kind} in ('address-verification')`
    ),
    check(
      "integrations_vendor_check",
      sql`${table.vendor} in ('zerobounce', 'millionverifier', 'bouncer')`
    ),
    check(
      "integrations_settings_check",
      sql`jsonb_typeof(${table.settings}) = 'object' and jsonb_typeof(${table.settings}->'runOnImports') = 'boolean' and jsonb_typeof(${table.settings}->'runOnSignups') = 'boolean' and jsonb_typeof(${table.settings}->'onlyUnmailed') = 'boolean' and (${table.settings}->>'actionOnInvalid') in ('block', 'flag') and (${table.settings}->>'actionOnCatchAll') in ('flag', 'allow')`
    ),
    check(
      "integrations_credentials_key_version_check",
      sql`${table.credentialsKeyVersion} > 0`
    ),
  ]
);

/**
 * Single-recipient Transactional Messages (`trx_…`, ADR 0025) validated
 * synchronously on acceptance (`202 Accepted`) and delivered asynchronously
 * on the high-priority `send-transactional` queue. Stores rendered `html` and
 * `text` so Template edits or deletions never affect in-flight sends, optional
 * 24-hour `idempotency_key` deduplication per Organization, and SES bounce /
 * complaint timestamps so SNS feedback applies Suppression rules idempotently
 * without affecting Campaign totals.
 */
export const transactionalMessages = pgTable(
  "transactional_messages",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    toEmail: text("to_email").notNull(),
    ccEmails: text("cc_emails")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    bccEmails: text("bcc_emails")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    fromName: text("from_name"),
    fromEmail: text("from_email").notNull(),
    replyTo: text("reply_to"),
    subject: text("subject").notNull(),
    html: text("html"),
    text: text("text"),
    customHeaders: jsonb("custom_headers")
      .$type<Readonly<Record<string, string>>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    attachments:
      jsonb("attachments").$type<
        readonly StoredTransactionalAttachmentValue[]
      >(),
    attachmentMetadata: jsonb("attachment_metadata")
      .$type<readonly TransactionalAttachmentMetadataValue[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    templateId: text("template_id"),
    providerConnectionId: text("provider_connection_id"),
    replayedFromMessageId: text("replayed_from_message_id"),
    status: text("status").notNull().default("queued"),
    sandbox: boolean("sandbox").notNull().default(false),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    bodyRetentionDays: integer("body_retention_days").notNull().default(30),
    bodyRedactAfter: timestamp("body_redact_after", { withTimezone: true }),
    bodyRedactedAt: timestamp("body_redacted_at", { withTimezone: true }),
    providerMessageId: text("provider_message_id"),
    failureReason: text("failure_reason"),
    failureDetail: text("failure_detail"),
    idempotencyKey: text("idempotency_key"),
    idempotencyExpiresAt: timestamp("idempotency_expires_at", {
      withTimezone: true,
    }),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    failedAt: timestamp("failed_at", { withTimezone: true }),
    hardBouncedAt: timestamp("hard_bounced_at", { withTimezone: true }),
    softBouncedAt: timestamp("soft_bounced_at", { withTimezone: true }),
    complainedAt: timestamp("complained_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("transactional_messages_org_id_uidx").on(
      table.organizationId,
      table.id
    ),
    index("transactional_messages_org_lower_to_email_idx").on(
      table.organizationId,
      sql`lower(${table.toEmail})`
    ),
    index("transactional_messages_org_status_id_idx").on(
      table.organizationId,
      table.status,
      table.id
    ),
    index("transactional_messages_template_idx").on(
      table.organizationId,
      table.templateId
    ),
    index("transactional_messages_org_template_id_idx")
      .on(table.organizationId, table.templateId, table.id)
      .where(sql`${table.templateId} is not null`),
    index("transactional_messages_org_to_email_trgm_idx").using(
      "gin",
      table.organizationId,
      sql`lower(${table.toEmail}) gin_trgm_ops`
    ),
    index("transactional_messages_org_subject_trgm_idx").using(
      "gin",
      table.organizationId,
      sql`lower(${table.subject}) gin_trgm_ops`
    ),
    index("transactional_messages_terminal_retention_idx")
      .on(table.createdAt, table.id)
      .where(
        sql`${table.status} in ('sent', 'failed', 'cancelled', 'sandbox')`
      ),
    index("transactional_messages_body_redaction_idx")
      .on(table.bodyRedactAfter, table.id)
      .where(
        sql`${table.bodyRedactedAt} is null and ${table.bodyRedactAfter} is not null`
      ),
    index("transactional_messages_replayed_from_idx").on(
      table.organizationId,
      table.replayedFromMessageId
    ),
    index("transactional_messages_provider_connection_idx").on(
      table.organizationId,
      table.providerConnectionId
    ),
    index("transactional_messages_provider_message_id_idx")
      .on(table.organizationId, table.providerMessageId)
      .where(sql`${table.providerMessageId} is not null`),
    index("transactional_messages_soft_bounces_idx")
      .on(
        table.organizationId,
        sql`lower(${table.toEmail})`,
        table.softBouncedAt
      )
      .where(sql`${table.softBouncedAt} is not null`),
    uniqueIndex("transactional_messages_idempotency_key")
      .on(table.organizationId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} is not null`),
    index("transactional_messages_idempotency_expires_at_idx")
      .on(table.idempotencyExpiresAt)
      .where(sql`${table.idempotencyExpiresAt} is not null`),
    // WARNING: the migration narrows this to `on delete set null (template_id)`, which Drizzle can't declare; a regenerated migration would null `organization_id` too.
    foreignKey({
      columns: [table.organizationId, table.templateId],
      foreignColumns: [templates.organizationId, templates.id],
      name: "transactional_messages_template_fkey",
    }).onDelete("set null"),
    // WARNING: the migration narrows this to `on delete set null (provider_connection_id)`, which Drizzle can't declare; a regenerated migration would null `organization_id` too.
    foreignKey({
      columns: [table.organizationId, table.providerConnectionId],
      foreignColumns: [
        providerConnections.organizationId,
        providerConnections.id,
      ],
      name: "transactional_messages_provider_connection_fkey",
    }).onDelete("set null"),
    // WARNING: the migration narrows this to `on delete set null (replayed_from_message_id)`, which Drizzle can't declare; a regenerated migration would null `organization_id` too.
    foreignKey({
      columns: [table.organizationId, table.replayedFromMessageId],
      foreignColumns: [table.organizationId, table.id],
      name: "transactional_messages_replayed_from_fkey",
    }).onDelete("set null"),
    check(
      "transactional_messages_status_check",
      sql`${table.status} in ('scheduled', 'queued', 'sending', 'sent', 'failed', 'cancelled', 'sandbox')`
    ),
    check(
      "transactional_messages_failure_pair_check",
      sql`(${table.failureReason} is null) = (${table.failureDetail} is null)`
    ),
    check(
      "transactional_messages_failed_state_check",
      sql`(${table.status} = 'failed') = (${table.failedAt} is not null) and (${table.status} = 'failed') = (${table.failureReason} is not null)`
    ),
    check(
      "transactional_messages_sent_state_check",
      sql`(${table.status} = 'sent') = (${table.sentAt} is not null)`
    ),
    check(
      "transactional_messages_cancelled_state_check",
      sql`(${table.status} = 'cancelled') = (${table.cancelledAt} is not null)`
    ),
    check(
      "transactional_messages_sandbox_state_check",
      sql`(${table.status} = 'sandbox') = ${table.sandbox}`
    ),
    check(
      "transactional_messages_scheduled_state_check",
      sql`${table.status} <> 'scheduled' or ${table.scheduledFor} is not null`
    ),
    check(
      "transactional_messages_body_retention_days_check",
      sql`${table.bodyRetentionDays} between 0 and 365`
    ),
    check(
      "transactional_messages_body_redacted_check",
      sql`(${table.bodyRedactedAt} is null) = (${table.html} is not null and ${table.text} is not null) and (${table.bodyRedactedAt} is null or ${table.attachments} is null)`
    ),
    check(
      "transactional_messages_jsonb_types_check",
      sql`jsonb_typeof(${table.customHeaders}) = 'object' and jsonb_typeof(${table.attachmentMetadata}) = 'array' and (${table.attachments} is null or jsonb_typeof(${table.attachments}) = 'array')`
    ),
    check(
      "transactional_messages_idempotency_pair_check",
      sql`(${table.idempotencyKey} is null) = (${table.idempotencyExpiresAt} is null)`
    ),
  ]
);

/**
 * Per-recipient bounce and complaint timestamps for Transactional Messages so
 * multi-recipient feedback (`cc`/`bcc`) attributes suppressions, idempotency,
 * soft-bounce counts, and Contact timelines to the matched address instead of
 * `transactional_messages.to_email`.
 */
export const transactionalRecipientFeedback = pgTable(
  "transactional_recipient_feedback",
  {
    organizationId: text("organization_id").notNull(),
    messageId: text("message_id").notNull(),
    emailLower: text("email_lower").notNull(),
    hardBouncedAt: timestamp("hard_bounced_at", { withTimezone: true }),
    softBouncedAt: timestamp("soft_bounced_at", { withTimezone: true }),
    complainedAt: timestamp("complained_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.messageId, table.emailLower],
      name: "transactional_recipient_feedback_pkey",
    }),
    foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "transactional_recipient_feedback_organization_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.messageId],
      foreignColumns: [
        transactionalMessages.organizationId,
        transactionalMessages.id,
      ],
      name: "transactional_recipient_feedback_message_fkey",
    }).onDelete("cascade"),
    index("transactional_recipient_feedback_soft_bounces_idx")
      .on(table.organizationId, table.emailLower, table.softBouncedAt)
      .where(sql`${table.softBouncedAt} is not null`),
    index("transactional_recipient_feedback_org_email_idx").on(
      table.organizationId,
      table.emailLower
    ),
    check(
      "transactional_recipient_feedback_email_lower_check",
      sql`${table.emailLower} = lower(${table.emailLower})`
    ),
  ]
);

/**
 * Named Contact Events (`evt_…`) reported through the Events API or Incoming
 * Webhooks, distinct from internal Campaign delivery events. Partitioned by
 * month of `occurred_at` in its hand-written migration, which Drizzle can't
 * declare; `create_contact_event_partitions` makes upcoming months' partitions
 * and `drop_contact_event_partitions` drops partitions older than
 * `EVENT_RETENTION_MONTHS`, called by the daily maintenance job.
 */
export const contactEvents = pgTable(
  "contact_events",
  {
    id: text("id").notNull(),
    organizationId: text("organization_id").notNull(),
    contactId: text("contact_id").notNull(),
    name: text("name").notNull(),
    properties: jsonb("properties")
      .$type<Readonly<Record<string, string | number | boolean | null>>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    source: text("source").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      columns: [table.occurredAt, table.id],
      name: "contact_events_pkey",
    }),
    index("contact_events_organization_id_contact_id_id_idx").on(
      table.organizationId,
      table.contactId,
      table.id
    ),
    index("contact_events_organization_id_contact_id_name_occurred_at_idx").on(
      table.organizationId,
      table.contactId,
      table.name,
      table.occurredAt
    ),
    index("contact_events_org_name_occurred_at_contact_id_idx").on(
      table.organizationId,
      table.name,
      table.occurredAt,
      table.contactId
    ),
    foreignKey({
      columns: [table.organizationId, table.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
      name: "contact_events_contact_fkey",
    }).onDelete("cascade"),
    check(
      "contact_events_name_check",
      sql`${table.name} ~ '^[a-z0-9._-]{1,64}$'`
    ),
    check(
      "contact_events_source_check",
      sql`${table.source} in ('api', 'incoming-webhook')`
    ),
    check(
      "contact_events_properties_object_check",
      sql`jsonb_typeof(${table.properties}) = 'object'`
    ),
  ]
);

/**
 * 24-hour per-Organization replay deduplication ledger for Contact Events.
 * Rows expire after 24 hours and are pruned daily by the maintenance job.
 */
export const contactEventIdempotency = pgTable(
  "contact_event_idempotency",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    idempotencyKey: text("idempotency_key").notNull(),
    eventId: text("event_id").notNull(),
    eventOccurredAt: timestamp("event_occurred_at", {
      withTimezone: true,
    }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.idempotencyKey],
      name: "contact_event_idempotency_pkey",
    }),
    index("contact_event_idempotency_expires_at_idx").on(table.expiresAt),
    check(
      "contact_event_idempotency_key_length_check",
      sql`char_length(${table.idempotencyKey}) between 1 and 255`
    ),
  ]
);

/**
 * An Organization's signed Incoming Webhook (`whk_…`) that verifies external
 * JSON webhooks and maps them onto Contacts, Lists, Tags, and Events. Signing
 * secrets are sealed under `CredentialCipher` bound to
 * `incoming_webhooks:<organization>:<id>` (ADR 0009).
 */
export const incomingWebhooks = pgTable(
  "incoming_webhooks",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    authMode: text("auth_mode").notNull(),
    authHeader: text("auth_header"),
    secretSealed: text("secret_sealed").notNull(),
    secretKeyVersion: integer("secret_key_version").notNull(),
    mapping: jsonb("mapping").$type<IncomingWebhookMapping>().notNull(),
    captureMode: boolean("capture_mode").notNull().default(true),
    lastReceivedAt: timestamp("last_received_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("incoming_webhooks_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    check(
      "incoming_webhooks_auth_mode_check",
      sql`${table.authMode} in ('hmac-typeform', 'hmac-tally', 'hmac-calcom', 'hmac-calendly', 'standard-webhooks', 'hmac-stripe', 'hmac-paddle', 'hmac-custom', 'shared-secret')`
    ),
    check(
      "incoming_webhooks_secret_key_version_check",
      sql`${table.secretKeyVersion} >= 1`
    ),
  ]
);

/**
 * Scrubbed sample payloads (`whs_…`) captured for an Incoming Webhook (rolling
 * max 5 per webhook, 24-hour TTL pruned daily) to power visual JSON-path
 * mapping in the dashboard.
 */
export const incomingWebhookSamples = pgTable(
  "incoming_webhook_samples",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    webhookId: text("webhook_id").notNull(),
    payload: jsonb("payload").$type<JsonValue>().notNull(),
    headersScrubbed: jsonb("headers_scrubbed")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    sizeBytes: integer("size_bytes").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.organizationId, table.webhookId],
      foreignColumns: [incomingWebhooks.organizationId, incomingWebhooks.id],
      name: "incoming_webhook_samples_webhook_fkey",
    }).onDelete("cascade"),
    index("incoming_webhook_samples_org_webhook_received_idx").on(
      table.organizationId,
      table.webhookId,
      table.receivedAt
    ),
    index("incoming_webhook_samples_expires_at_idx").on(table.expiresAt),
    check(
      "incoming_webhook_samples_size_bytes_check",
      sql`${table.sizeBytes} between 0 and 65536`
    ),
  ]
);

/**
 * Ring-buffered diagnostic log entries (`whd_…`, max 20 per webhook) for
 * Incoming Webhook delivery attempts. Never stores secrets, signatures, raw
 * headers, or payload PII.
 */
export const incomingWebhookDeliveries = pgTable(
  "incoming_webhook_deliveries",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    webhookId: text("webhook_id").notNull(),
    outcome: text("outcome").$type<IncomingWebhookDeliveryOutcome>().notNull(),
    httpStatus: integer("http_status").notNull(),
    detail: text("detail").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.organizationId, table.webhookId],
      foreignColumns: [incomingWebhooks.organizationId, incomingWebhooks.id],
      name: "incoming_webhook_deliveries_webhook_fkey",
    }).onDelete("cascade"),
    index("incoming_webhook_deliveries_org_webhook_received_idx").on(
      table.organizationId,
      table.webhookId,
      table.receivedAt
    ),
    check(
      "incoming_webhook_deliveries_outcome_check",
      sql`${table.outcome} in ('processed', 'captured', 'skipped', 'duplicate', 'ignored', 'auth_failed', 'invalid_json')`
    ),
    check(
      "incoming_webhook_deliveries_http_status_check",
      sql`${table.httpStatus} between 100 and 599`
    ),
  ]
);

/**
 * Per-webhook deduplication ledger for verified Incoming Webhook deliveries.
 * Enforces atomic idempotency across retries and concurrent deliveries via the
 * composite primary key `(organization_id, webhook_id, deduplication_id)`.
 */
export const incomingWebhookDeduplications = pgTable(
  "incoming_webhook_deduplications",
  {
    organizationId: text("organization_id").notNull(),
    webhookId: text("webhook_id").notNull(),
    deduplicationId: text("deduplication_id").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.webhookId, table.deduplicationId],
      name: "incoming_webhook_deduplications_pkey",
    }),
    foreignKey({
      columns: [table.organizationId, table.webhookId],
      foreignColumns: [incomingWebhooks.organizationId, incomingWebhooks.id],
      name: "incoming_webhook_deduplications_webhook_fkey",
    }).onDelete("cascade"),
    index("incoming_webhook_deduplications_expires_at_idx").on(table.expiresAt),
    check(
      "incoming_webhook_deduplications_id_length_check",
      sql`char_length(${table.deduplicationId}) between 1 and 255`
    ),
  ]
);

/**
 * A reusable multi-step Automation (`aut_…`, ADR 0026). Editing mutates
 * `draft_definition`; publishing freezes a new immutable row in
 * `automation_versions` and updates `published_version_id` while in-flight
 * Runs stay pinned to the version they started on.
 */
export const automations = pgTable(
  "automations",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    status: text("status").notNull().default("draft"),
    draftDefinition: jsonb("draft_definition").notNull(),
    publishedVersionId: text("published_version_id"),
    providerConnectionId: text("provider_connection_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("automations_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    index("automations_organization_id_status_idx").on(
      table.organizationId,
      table.status
    ),
    index("automations_published_version_idx").on(
      table.organizationId,
      table.publishedVersionId
    ),
    index("automations_provider_connection_idx").on(
      table.organizationId,
      table.providerConnectionId
    ),
    // WARNING: the migration narrows this to `on delete set null (provider_connection_id)`, which Drizzle can't declare; a regenerated migration would null `organization_id` too.
    foreignKey({
      columns: [table.organizationId, table.providerConnectionId],
      foreignColumns: [
        providerConnections.organizationId,
        providerConnections.id,
      ],
      name: "automations_provider_connection_fkey",
    }).onDelete("set null"),
    // WARNING: the migration adds the composite FK `(organization_id, published_version_id) -> automation_versions(organization_id, id) on delete set null (published_version_id)` after `automation_versions` is created to avoid a circular TypeScript table initializer.
    check(
      "automations_status_check",
      sql`${table.status} in ('draft', 'active', 'paused', 'archived')`
    ),
    check(
      "automations_name_length_check",
      sql`char_length(${table.name}) between 1 and 100`
    ),
    check(
      "automations_name_trimmed_check",
      sql`${table.name} = btrim(${table.name})`
    ),
    check(
      "automations_published_state_check",
      sql`${table.status} not in ('active', 'paused') or ${table.publishedVersionId} is not null`
    ),
  ]
);

/**
 * One immutable published version of an Automation (`auv_…`, ADR 0026). Once
 * created, its `trigger`, `entry_step_id`, and `steps` never change so
 * in-flight Runs stay pinned to a valid DAG.
 */
export const automationVersions = pgTable(
  "automation_versions",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    automationId: text("automation_id").notNull(),
    versionNumber: integer("version_number").notNull(),
    trigger: jsonb("trigger").notNull(),
    goal: jsonb("goal"),
    entryStepId: text("entry_step_id").notNull(),
    steps: jsonb("steps").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique("automation_versions_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    unique("automation_versions_org_automation_version_key").on(
      table.organizationId,
      table.automationId,
      table.versionNumber
    ),
    foreignKey({
      columns: [table.organizationId, table.automationId],
      foreignColumns: [automations.organizationId, automations.id],
      name: "automation_versions_automation_fkey",
    }).onDelete("cascade"),
    check(
      "automation_versions_version_number_check",
      sql`${table.versionNumber} >= 1`
    ),
    check(
      "automation_versions_entry_step_id_check",
      sql`char_length(${table.entryStepId}) between 1 and 64`
    ),
    check(
      "automation_versions_goal_object_check",
      sql`${table.goal} is null or jsonb_typeof(${table.goal}) = 'object'`
    ),
  ]
);

/**
 * One Contact's single trip through a pinned published version of an
 * Automation (`aur_…`, ADR 0026). Tracks the current Step, scheduled `wake_at`
 * for `wait` Steps, `trigger_context` (such as Event properties or clicked
 * URL), and `hop_depth` for loop protection.
 */
export const automationRuns = pgTable(
  "automation_runs",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    automationId: text("automation_id").notNull(),
    versionId: text("version_id").notNull(),
    contactId: text("contact_id").notNull(),
    status: text("status").notNull(),
    currentStepId: text("current_step_id"),
    wakeAt: timestamp("wake_at", { withTimezone: true }),
    triggerContext: jsonb("trigger_context")
      .notNull()
      .default(sql`'{}'::jsonb`),
    hopDepth: integer("hop_depth").notNull().default(0),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    exitReason: text("exit_reason"),
    exitDetail: text("exit_detail"),
    historyPrunedAt: timestamp("history_pruned_at", { withTimezone: true }),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("automation_runs_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    index("automation_runs_org_automation_id_idx").on(
      table.organizationId,
      table.automationId,
      table.id
    ),
    index("automation_runs_org_version_id_idx").on(
      table.organizationId,
      table.versionId
    ),
    index("automation_runs_org_contact_id_idx").on(
      table.organizationId,
      table.contactId
    ),
    index("automation_runs_org_contact_active_idx")
      .on(table.organizationId, table.contactId, table.id)
      .where(sql`${table.status} in ('running', 'waiting')`),
    index("automation_runs_org_automation_contact_status_idx").on(
      table.organizationId,
      table.automationId,
      table.contactId,
      table.status
    ),
    index("automation_runs_org_automation_status_wake_at_idx").on(
      table.organizationId,
      table.automationId,
      table.status,
      table.wakeAt
    ),
    index("automation_runs_org_active_idx")
      .on(table.organizationId, table.automationId, table.status, table.id)
      .where(sql`${table.status} in ('running', 'waiting', 'paused')`),
    index("automation_runs_terminal_completed_at_idx")
      .on(table.completedAt, table.organizationId, table.id)
      .where(
        sql`${table.status} in ('completed', 'exited', 'failed') and ${table.historyPrunedAt} is null`
      ),
    foreignKey({
      columns: [table.organizationId, table.automationId],
      foreignColumns: [automations.organizationId, automations.id],
      name: "automation_runs_automation_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.versionId],
      foreignColumns: [
        automationVersions.organizationId,
        automationVersions.id,
      ],
      name: "automation_runs_version_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
      name: "automation_runs_contact_fkey",
    }).onDelete("cascade"),
    check(
      "automation_runs_status_check",
      sql`${table.status} in ('running', 'waiting', 'paused', 'completed', 'exited', 'failed')`
    ),
    check("automation_runs_hop_depth_check", sql`${table.hopDepth} >= 0`),
    check(
      "automation_runs_completed_at_check",
      sql`(${table.status} in ('completed', 'exited', 'failed')) = (${table.completedAt} is not null)`
    ),
    check(
      "automation_runs_exit_reason_check",
      sql`${table.exitReason} is null or ${table.exitReason} in ('exit_step', 'goal_met', 'consent_blocked', 'archived')`
    ),
    check(
      "automation_runs_exit_reason_status_check",
      sql`${table.exitReason} is null or ${table.status} = 'exited'`
    ),
    check(
      "automation_runs_exit_detail_status_check",
      sql`${table.exitDetail} is null or ${table.status} = 'exited'`
    ),
    check(
      "automation_runs_trigger_context_object_check",
      sql`jsonb_typeof(${table.triggerContext}) = 'object'`
    ),
    check(
      "automation_runs_history_pruned_at_check",
      sql`${table.historyPrunedAt} is null or ${table.status} in ('completed', 'exited', 'failed')`
    ),
  ]
);

/**
 * Executed Step ledger for an Automation Run. The primary key
 * `(run_id, step_id)` structurally guarantees a Contact never receives the
 * same Send Step twice in one Automation Run (ADR 0026).
 */
export const automationRunSteps = pgTable(
  "automation_run_steps",
  {
    organizationId: text("organization_id").notNull(),
    runId: text("run_id").notNull(),
    stepId: text("step_id").notNull(),
    status: text("status").notNull(),
    detail: text("detail"),
    executedAt: timestamp("executed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      columns: [table.runId, table.stepId],
      name: "automation_run_steps_pkey",
    }),
    index("automation_run_steps_organization_id_run_id_idx").on(
      table.organizationId,
      table.runId
    ),
    index("automation_run_steps_organization_id_step_id_run_id_idx").on(
      table.organizationId,
      table.stepId,
      table.runId
    ),
    foreignKey({
      columns: [table.organizationId, table.runId],
      foreignColumns: [automationRuns.organizationId, automationRuns.id],
      name: "automation_run_steps_run_fkey",
    }).onDelete("cascade"),
    check(
      "automation_run_steps_status_check",
      sql`${table.status} in ('completed', 'waiting', 'skipped', 'failed')`
    ),
  ]
);

/**
 * Sent Automation emails keyed by `(run_id, step_id)` with `provider_message_id`
 * and per-delivery open/click/bounce/complaint/unsubscribe timestamps so SES
 * webhooks, tracking pixels/redirects, and downstream `branch` Steps operate
 * idempotently even after old `delivery_events` partitions drop (ADR 0026).
 */
export const automationDeliveries = pgTable(
  "automation_deliveries",
  {
    organizationId: text("organization_id").notNull(),
    runId: text("run_id").notNull(),
    stepId: text("step_id").notNull(),
    deliveryId: text("delivery_id"),
    contactId: text("contact_id").notNull(),
    email: text("email").notNull(),
    providerMessageId: text("provider_message_id"),
    openedAt: timestamp("opened_at", { withTimezone: true }),
    humanOpenedAt: timestamp("human_opened_at", { withTimezone: true }),
    clickedAt: timestamp("clicked_at", { withTimezone: true }),
    clickedUrlHashes: text("clicked_url_hashes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    humanClickedAt: timestamp("human_clicked_at", { withTimezone: true }),
    humanClickedUrlHashes: text("human_clicked_url_hashes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    hardBouncedAt: timestamp("hard_bounced_at", { withTimezone: true }),
    softBouncedAt: timestamp("soft_bounced_at", { withTimezone: true }),
    complainedAt: timestamp("complained_at", { withTimezone: true }),
    unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      columns: [table.runId, table.stepId],
      name: "automation_deliveries_pkey",
    }),
    index("automation_deliveries_organization_id_run_id_idx").on(
      table.organizationId,
      table.runId
    ),
    index("automation_deliveries_organization_id_contact_id_idx").on(
      table.organizationId,
      table.contactId
    ),
    uniqueIndex("automation_deliveries_org_delivery_id_idx")
      .on(table.organizationId, table.deliveryId)
      .where(sql`${table.deliveryId} is not null`),
    index("automation_deliveries_provider_message_id_idx")
      .on(table.organizationId, table.providerMessageId)
      .where(sql`${table.providerMessageId} is not null`),
    index("automation_deliveries_soft_bounces_idx")
      .on(table.organizationId, sql`lower(${table.email})`, table.softBouncedAt)
      .where(sql`${table.softBouncedAt} is not null`),
    foreignKey({
      columns: [table.organizationId, table.runId],
      foreignColumns: [automationRuns.organizationId, automationRuns.id],
      name: "automation_deliveries_run_fkey",
    }).onDelete("cascade"),
  ]
);

/**
 * Active `wait_for_event` registrations keyed by `run_id` (ADR 0035). At most
 * one active event wait exists per Automation Run; deleting the row inside a
 * `SELECT ... FOR UPDATE` transaction on `automation_runs` guarantees atomic
 * single-winner resolution between event arrival, timeout jobs, Goal exits,
 * and archiving. Delivery-based waits correlate strictly on
 * `(contact_id, run_id, delivery_id)`.
 */
export const automationRunWaits = pgTable(
  "automation_run_waits",
  {
    runId: text("run_id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    automationId: text("automation_id").notNull(),
    versionId: text("version_id").notNull(),
    contactId: text("contact_id").notNull(),
    stepId: text("step_id").notNull(),
    conditionKind: text("condition_kind").notNull(),
    eventName: text("event_name"),
    targetStepId: text("target_step_id"),
    deliveryId: text("delivery_id"),
    url: text("url"),
    excludeMachineOpens: boolean("exclude_machine_opens")
      .notNull()
      .default(true),
    propertyFilter: jsonb("property_filter"),
    matchedStepId: text("matched_step_id"),
    timeoutStepId: text("timeout_step_id"),
    timeoutAt: timestamp("timeout_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index("automation_run_waits_organization_id_run_id_idx").on(
      table.organizationId,
      table.runId
    ),
    index("automation_run_waits_organization_id_automation_id_idx").on(
      table.organizationId,
      table.automationId
    ),
    index("automation_run_waits_organization_id_contact_id_idx").on(
      table.organizationId,
      table.contactId
    ),
    index("automation_run_waits_org_contact_event_idx")
      .on(table.organizationId, table.contactId, table.eventName)
      .where(sql`${table.conditionKind} = 'event_recorded'`),
    index("automation_run_waits_org_delivery_idx")
      .on(table.organizationId, table.contactId, table.runId, table.deliveryId)
      .where(sql`${table.deliveryId} is not null`),
    foreignKey({
      columns: [table.organizationId, table.runId],
      foreignColumns: [automationRuns.organizationId, automationRuns.id],
      name: "automation_run_waits_run_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.automationId],
      foreignColumns: [automations.organizationId, automations.id],
      name: "automation_run_waits_automation_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
      name: "automation_run_waits_contact_fkey",
    }).onDelete("cascade"),
    check(
      "automation_run_waits_condition_kind_check",
      sql`${table.conditionKind} in ('event_recorded', 'clicked_step', 'opened_step')`
    ),
    check(
      "automation_run_waits_event_name_check",
      sql`(${table.conditionKind} = 'event_recorded') = (${table.eventName} is not null)`
    ),
    check(
      "automation_run_waits_delivery_pair_check",
      sql`(${table.targetStepId} is null) = (${table.deliveryId} is null) and (${table.conditionKind} in ('clicked_step', 'opened_step')) = (${table.targetStepId} is not null)`
    ),
    check(
      "automation_run_waits_url_check",
      sql`${table.url} is null or ${table.conditionKind} = 'clicked_step'`
    ),
    check(
      "automation_run_waits_property_filter_check",
      sql`${table.propertyFilter} is null or (${table.conditionKind} = 'event_recorded' and jsonb_typeof(${table.propertyFilter}) = 'object')`
    ),
  ]
);

/**
 * Per-step aggregate counts (`entered`, `waiting`, `sent`, `exited`) for one
 * published Automation version (ADR 0026).
 */
export const automationStepCounts = pgTable(
  "automation_step_counts",
  {
    organizationId: text("organization_id").notNull(),
    automationId: text("automation_id").notNull(),
    versionId: text("version_id").notNull(),
    stepId: text("step_id").notNull(),
    entered: integer("entered").notNull().default(0),
    waiting: integer("waiting").notNull().default(0),
    sent: integer("sent").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    exited: integer("exited").notNull().default(0),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.versionId, table.stepId],
      name: "automation_step_counts_pkey",
    }),
    index("automation_step_counts_organization_id_automation_id_idx").on(
      table.organizationId,
      table.automationId
    ),
    foreignKey({
      columns: [table.organizationId, table.automationId],
      foreignColumns: [automations.organizationId, automations.id],
      name: "automation_step_counts_automation_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.versionId],
      foreignColumns: [
        automationVersions.organizationId,
        automationVersions.id,
      ],
      name: "automation_step_counts_version_fkey",
    }).onDelete("cascade"),
    check(
      "automation_step_counts_non_negative_check",
      sql`${table.entered} >= 0 and ${table.waiting} >= 0 and ${table.sent} >= 0 and ${table.failed} >= 0 and ${table.exited} >= 0`
    ),
  ]
);

/**
 * Per-user opt-out preference for hosted onboarding lifecycle emails
 * (Welcome, Stalled Setup, Trial Ending). A missing row means opted in.
 */
export const onboardingEmailPreferences = pgTable(
  "onboarding_email_preferences",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(true),
    unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }),
    updatedAt: updatedAt(),
  },
  (table) => [
    check(
      "onboarding_email_preferences_unsubscribed_at_check",
      sql`(not ${table.enabled}) = (${table.unsubscribedAt} is not null)`
    ),
  ]
);

/**
 * Idempotent record of hosted onboarding lifecycle emails already claimed for
 * a user. `scope_id` is `""` for `welcome`, the Organization ID for
 * `stalled_setup`, and the Billing Account ID for `trial_ending_day_10` /
 * `trial_ending_day_13`.
 */
export const onboardingLifecycleEmails = pgTable(
  "onboarding_lifecycle_emails",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    emailKind: text("email_kind").notNull(),
    scopeId: text("scope_id").notNull().default(""),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      columns: [table.userId, table.emailKind, table.scopeId],
      name: "onboarding_lifecycle_emails_pkey",
    }),
    index("onboarding_lifecycle_emails_sent_at_idx").on(table.sentAt),
    check(
      "onboarding_lifecycle_emails_kind_check",
      sql`${table.emailKind} in ('welcome', 'stalled_setup', 'stalled_no_org', 'stalled_first_send', 'trial_ending_day_10', 'trial_ending_day_13')`
    ),
  ]
);

/**
 * Organization-scoped Outbound Webhook endpoints (`owh_…`) subscribing to
 * domain events. Signing secrets (`whsec_…`) are sealed at rest under
 * `CredentialCipher` bound to `outbound_webhooks:<organization>:<id>`
 * (ADR 0009) and never returned in GET/LIST responses.
 */
export const outboundWebhooks = pgTable(
  "outbound_webhooks",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    description: text("description"),
    events: text("events").array().notNull(),
    enabled: boolean("enabled").notNull().default(true),
    secretSealed: text("secret_sealed").notNull(),
    secretKeyVersion: integer("secret_key_version").notNull(),
    lastDeliveryStatus: text("last_delivery_status"),
    lastDeliveredAt: timestamp("last_delivered_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("outbound_webhooks_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    check(
      "outbound_webhooks_secret_key_version_check",
      sql`${table.secretKeyVersion} >= 1`
    ),
    check(
      "outbound_webhooks_last_delivery_status_check",
      sql`${table.lastDeliveryStatus} is null or ${table.lastDeliveryStatus} in ('pending', 'delivered', 'retrying', 'failed')`
    ),
  ]
);

/**
 * Outbound Webhook delivery attempts (`owd_…`) with bounded retries, scrubbed
 * response snippets (`<= 4 KiB`), and 1-click safe retry support.
 */
export const outboundWebhookDeliveries = pgTable(
  "outbound_webhook_deliveries",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    webhookId: text("webhook_id").notNull(),
    eventType: text("event_type").notNull(),
    payload: jsonb("payload").$type<Record<string, JsonValue>>().notNull(),
    status: text("status").notNull().default("pending"),
    attemptCount: integer("attempt_count").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    httpStatus: integer("http_status"),
    responseSnippet: text("response_snippet"),
    errorMessage: text("error_message"),
    nextRetryAt: timestamp("next_retry_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    failedAt: timestamp("failed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({
      columns: [table.organizationId, table.webhookId],
      foreignColumns: [outboundWebhooks.organizationId, outboundWebhooks.id],
      name: "outbound_webhook_deliveries_webhook_fkey",
    }).onDelete("cascade"),
    index("outbound_webhook_deliveries_org_created_idx").on(
      table.organizationId,
      table.createdAt,
      table.id
    ),
    index("outbound_webhook_deliveries_org_webhook_created_idx").on(
      table.organizationId,
      table.webhookId,
      table.createdAt,
      table.id
    ),
    index("outbound_webhook_deliveries_org_id_idx").on(
      table.organizationId,
      table.id
    ),
    index("outbound_webhook_deliveries_org_webhook_id_idx").on(
      table.organizationId,
      table.webhookId,
      table.id
    ),
    index("outbound_webhook_deliveries_org_status_id_idx").on(
      table.organizationId,
      table.status,
      table.id
    ),
    index("outbound_webhook_deliveries_retention_idx")
      .on(table.createdAt, table.id)
      .where(sql`${table.status} in ('delivered', 'failed')`),
    index("outbound_webhook_deliveries_status_next_retry_idx").on(
      table.status,
      table.nextRetryAt
    ),
    check(
      "outbound_webhook_deliveries_status_check",
      sql`${table.status} in ('pending', 'delivered', 'retrying', 'failed')`
    ),
    check(
      "outbound_webhook_deliveries_attempt_count_check",
      sql`${table.attemptCount} >= 0`
    ),
    check(
      "outbound_webhook_deliveries_max_attempts_check",
      sql`${table.maxAttempts} between 1 and 10`
    ),
    check(
      "outbound_webhook_deliveries_http_status_check",
      sql`${table.httpStatus} is null or ${table.httpStatus} between 100 and 599`
    ),
  ]
);

/**
 * Organization-scoped log of incoming Provider delivery-feedback webhooks
 * (`pwd_…`, SES/Postmark/Mailgun/SendGrid/SMTP) with optional verified replay
 * payload cleared upon processing so failed deliveries support 1-click retry.
 */
export const providerWebhookDeliveries = pgTable(
  "provider_webhook_deliveries",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    providerConnectionId: text("provider_connection_id"),
    provider: text("provider").notNull(),
    status: text("status").notNull(),
    httpStatus: integer("http_status").notNull(),
    eventCount: integer("event_count").notNull().default(0),
    detail: text("detail").notNull(),
    retryPayload: jsonb("retry_payload").$type<JsonValue>(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "provider_webhook_deliveries_org_fkey",
    }).onDelete("cascade"),
    // WARNING: the migration narrows this to `on delete set null (provider_connection_id)`, which Drizzle can't declare; a regenerated migration would null `organization_id` too.
    foreignKey({
      columns: [table.organizationId, table.providerConnectionId],
      foreignColumns: [
        providerConnections.organizationId,
        providerConnections.id,
      ],
      name: "provider_webhook_deliveries_conn_fkey",
    }).onDelete("set null"),
    index("provider_webhook_deliveries_org_conn_idx").on(
      table.organizationId,
      table.providerConnectionId
    ),
    index("provider_webhook_deliveries_org_received_idx").on(
      table.organizationId,
      table.receivedAt,
      table.id
    ),
    index("provider_webhook_deliveries_org_status_received_idx").on(
      table.organizationId,
      table.status,
      table.receivedAt
    ),
    index("provider_webhook_deliveries_org_id_idx").on(
      table.organizationId,
      table.id
    ),
    index("provider_webhook_deliveries_org_status_id_idx").on(
      table.organizationId,
      table.status,
      table.id
    ),
    index("provider_webhook_deliveries_received_at_idx").on(
      table.receivedAt,
      table.id
    ),
    check(
      "provider_webhook_deliveries_provider_check",
      sql`${table.provider} in ('ses', 'postmark', 'mailgun', 'sendgrid', 'smtp', 'lettermint')`
    ),
    check(
      "provider_webhook_deliveries_status_check",
      sql`${table.status} in ('accepted', 'processed', 'rejected', 'failed')`
    ),
    check(
      "provider_webhook_deliveries_http_status_check",
      sql`${table.httpStatus} between 100 and 599`
    ),
    check(
      "provider_webhook_deliveries_event_count_check",
      sql`${table.eventCount} >= 0`
    ),
  ]
);

/**
 * Short-lived single-use OAuth 2.1 + PKCE S256 authorization codes (`mpc_…`)
 * issued by `/oauth/authorize` for remote MCP CIMD clients (ADR 0044).
 * Only the SHA-256 hex digest of the `mqa_…` code is stored at rest.
 */
export const mcpOAuthCodes = pgTable(
  "mcp_oauth_codes",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull().unique(),
    clientId: text("client_id").notNull(),
    clientName: text("client_name").notNull(),
    clientHost: text("client_host").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    codeChallenge: text("code_challenge").notNull(),
    scopes: text("scopes").array().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    index("mcp_oauth_codes_organization_id_idx").on(table.organizationId),
    index("mcp_oauth_codes_user_id_idx").on(table.userId),
    index("mcp_oauth_codes_expires_at_idx").on(table.expiresAt),
    check(
      "mcp_oauth_codes_scopes_non_empty_check",
      sql`cardinality(${table.scopes}) > 0`
    ),
    check(
      "mcp_oauth_codes_scopes_valid_check",
      sql`${table.scopes} <@ array['mcp:read', 'mcp:write']::text[]`
    ),
  ]
);

/**
 * OAuth 2.1 token grants (`mpg_…`) for remote MCP CIMD clients (ADR 0044).
 * Only SHA-256 hex digests of access (`mqt_…`) and rotating refresh (`mqr_…`)
 * tokens are persisted; plaintext tokens are never stored.
 */
export const mcpOAuthTokens = pgTable(
  "mcp_oauth_tokens",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    clientName: text("client_name").notNull(),
    clientHost: text("client_host").notNull(),
    scopes: text("scopes").array().notNull(),
    accessTokenHash: text("access_token_hash").notNull().unique(),
    refreshTokenHash: text("refresh_token_hash").notNull().unique(),
    previousRefreshTokenHash: text("previous_refresh_token_hash"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }).notNull(),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
    }).notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    index("mcp_oauth_tokens_organization_id_id_idx").on(
      table.organizationId,
      table.id
    ),
    index("mcp_oauth_tokens_user_id_idx").on(table.userId),
    index("mcp_oauth_tokens_refresh_expires_at_idx").on(
      table.refreshTokenExpiresAt
    ),
    index("mcp_oauth_tokens_previous_refresh_token_hash_idx").on(
      table.previousRefreshTokenHash
    ),
    check(
      "mcp_oauth_tokens_scopes_non_empty_check",
      sql`cardinality(${table.scopes}) > 0`
    ),
    check(
      "mcp_oauth_tokens_scopes_valid_check",
      sql`${table.scopes} <@ array['mcp:read', 'mcp:write']::text[]`
    ),
  ]
);

/**
 * Human-gated approval requests (`mpa_…`) created by MCP write tools before
 * starting/scheduling a bulk Campaign or activating a live Automation
 * (ADR 0044). Only a signed-in human session in the dashboard may approve or
 * reject a row; OAuth tokens and API keys are always refused.
 */
export const mcpApprovalRequests = pgTable(
  "mcp_approval_requests",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    requestedByClientId: text("requested_by_client_id").notNull(),
    requestedByClientName: text("requested_by_client_name").notNull(),
    requestedByUserId: text("requested_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    actionType: text("action_type").notNull(),
    targetId: text("target_id").notNull(),
    payloadJson: jsonb("payload_json").notNull(),
    status: text("status").notNull().default("pending"),
    decidedByUserId: text("decided_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    index("mcp_approval_requests_organization_id_id_idx").on(
      table.organizationId,
      table.id
    ),
    index("mcp_approval_requests_requested_by_user_id_idx").on(
      table.requestedByUserId
    ),
    index("mcp_approval_requests_decided_by_user_id_idx").on(
      table.decidedByUserId
    ),
    index("mcp_approval_requests_expires_at_idx").on(table.expiresAt),
    check(
      "mcp_approval_requests_action_type_check",
      sql`${table.actionType} in ('campaign_start', 'campaign_schedule', 'automation_activate')`
    ),
    check(
      "mcp_approval_requests_status_check",
      sql`${table.status} in ('pending', 'approved', 'rejected', 'expired')`
    ),
    check(
      "mcp_approval_requests_decision_consistency_check",
      sql`(${table.status} in ('approved', 'rejected') and ${table.decidedAt} is not null) or (${table.status} in ('pending', 'expired') and ${table.decidedAt} is null and ${table.decidedByUserId} is null)`
    ),
  ]
);

/**
 * Optional per-Organization AI writing assistant configuration (#922).
 * API keys are sealed with AES-256-GCM under `credentials_key_version`, bound
 * to `organization_ai_integrations:<organizationId>` (ADR 0009), and are
 * strictly write-only in the API.
 */
export const organizationAiIntegrations = pgTable(
  "organization_ai_integrations",
  {
    organizationId: text("organization_id").primaryKey(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    baseUrl: text("base_url"),
    encryptedApiKey: text("encrypted_api_key").notNull(),
    credentialsKeyVersion: integer("credentials_key_version").notNull(),
    keyHint: text("key_hint").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "organization_ai_integrations_organization_id_fkey",
    }).onDelete("cascade"),
    check(
      "organization_ai_integrations_provider_check",
      sql`${table.provider} in ('openrouter', 'openai-compatible', 'openai', 'gemini', 'anthropic')`
    ),
    check(
      "organization_ai_integrations_model_check",
      sql`char_length(${table.model}) between 1 and 128`
    ),
    check(
      "organization_ai_integrations_base_url_check",
      sql`${table.baseUrl} is null or char_length(${table.baseUrl}) between 1 and 512`
    ),
    check(
      "organization_ai_integrations_custom_base_url_required_check",
      sql`${table.provider} <> 'openai-compatible' or ${table.baseUrl} is not null`
    ),
    check(
      "organization_ai_integrations_credentials_key_version_check",
      sql`${table.credentialsKeyVersion} > 0`
    ),
    check(
      "organization_ai_integrations_key_hint_check",
      sql`char_length(${table.keyHint}) between 1 and 32`
    ),
  ]
);

/**
 * Revocable purpose-bound public share links (`shl_…`) backing zero-seat
 * Client Proofing (`/proof/:token`) and signed Live Campaign Reports
 * (`/report/:token`) (ADR 0048). At most one non-revoked link exists per
 * `(organization_id, kind, target_kind, target_id)`.
 */
export const publicShareLinks = pgTable(
  "public_share_links",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    kind: text("kind").notNull(),
    targetKind: text("target_kind").notNull(),
    targetId: text("target_id").notNull(),
    tokenGeneration: integer("token_generation").notNull().default(1),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdByUserId: text("created_by_user_id"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedByUserId: text("revoked_by_user_id"),
    createdAt: createdAt(),
  },
  (table) => [
    unique("public_share_links_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    uniqueIndex("public_share_links_active_target_uidx")
      .on(table.organizationId, table.kind, table.targetKind, table.targetId)
      .where(sql`${table.revokedAt} is null`),
    index("public_share_links_org_target_idx").on(
      table.organizationId,
      table.targetKind,
      table.targetId
    ),
    index("public_share_links_created_by_user_id_idx").on(
      table.createdByUserId
    ),
    index("public_share_links_revoked_by_user_id_idx").on(
      table.revokedByUserId
    ),
    foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "public_share_links_organization_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "public_share_links_created_by_fkey",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.revokedByUserId],
      foreignColumns: [users.id],
      name: "public_share_links_revoked_by_fkey",
    }).onDelete("set null"),
    check(
      "public_share_links_kind_check",
      sql`${table.kind} in ('proofing', 'live_report')`
    ),
    check(
      "public_share_links_target_kind_check",
      sql`${table.targetKind} in ('campaign', 'template')`
    ),
    check(
      "public_share_links_live_report_target_check",
      sql`${table.kind} <> 'live_report' or ${table.targetKind} = 'campaign'`
    ),
    check(
      "public_share_links_token_generation_check",
      sql`${table.tokenGeneration} > 0`
    ),
    check(
      "public_share_links_revoked_by_check",
      sql`${table.revokedByUserId} is null or ${table.revokedAt} is not null`
    ),
  ]
);

/**
 * Numbered draft proofing snapshots (`pfv_…`) for Campaigns and Templates
 * (ADR 0048). Each snapshot stores the rendered preview HTML, content digest,
 * and visual block anchors so comments and approvals pin cleanly to a version.
 */
export const proofingVersions = pgTable(
  "proofing_versions",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    targetKind: text("target_kind").notNull(),
    targetId: text("target_id").notNull(),
    versionNumber: integer("version_number").notNull(),
    contentSha256: text("content_sha256").notNull(),
    subject: text("subject").notNull(),
    preheader: text("preheader"),
    html: text("html").notNull(),
    blockAnchorsJson: jsonb("block_anchors_json")
      .$type<readonly ProofingBlockAnchor[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdByUserId: text("created_by_user_id"),
    createdByName: text("created_by_name"),
    createdAt: createdAt(),
  },
  (table) => [
    unique("proofing_versions_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    uniqueIndex("proofing_versions_target_version_uidx").on(
      table.organizationId,
      table.targetKind,
      table.targetId,
      table.versionNumber
    ),
    index("proofing_versions_created_by_user_id_idx").on(table.createdByUserId),
    foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "proofing_versions_organization_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.createdByUserId],
      foreignColumns: [users.id],
      name: "proofing_versions_created_by_fkey",
    }).onDelete("set null"),
    check(
      "proofing_versions_target_kind_check",
      sql`${table.targetKind} in ('campaign', 'template')`
    ),
    check(
      "proofing_versions_version_number_check",
      sql`${table.versionNumber} >= 1`
    ),
    check(
      "proofing_versions_content_sha256_check",
      sql`char_length(${table.contentSha256}) = 64`
    ),
  ]
);

/**
 * Threaded review comments (`pfc_…`) anchored to an email, row, or block,
 * shared between `<mailquilt-editor>` and cookieless client proofing links
 * (ADR 0048).
 */
export const proofingComments = pgTable(
  "proofing_comments",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    targetKind: text("target_kind").notNull(),
    targetId: text("target_id").notNull(),
    versionId: text("version_id").notNull(),
    parentCommentId: text("parent_comment_id"),
    targetType: text("target_type").notNull().default("email"),
    blockId: text("block_id"),
    blockLabel: text("block_label"),
    authorKind: text("author_kind").notNull(),
    authorUserId: text("author_user_id"),
    authorName: text("author_name").notNull(),
    authorEmail: text("author_email"),
    body: text("body").notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedByUserId: text("resolved_by_user_id"),
    resolvedByName: text("resolved_by_name"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (table) => [
    index("proofing_comments_org_target_created_idx").on(
      table.organizationId,
      table.targetKind,
      table.targetId,
      table.createdAt
    ),
    index("proofing_comments_org_version_idx").on(
      table.organizationId,
      table.versionId
    ),
    index("proofing_comments_parent_comment_id_idx").on(table.parentCommentId),
    index("proofing_comments_author_user_id_idx").on(table.authorUserId),
    index("proofing_comments_resolved_by_user_id_idx").on(
      table.resolvedByUserId
    ),
    foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "proofing_comments_organization_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.versionId],
      foreignColumns: [proofingVersions.organizationId, proofingVersions.id],
      name: "proofing_comments_version_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.authorUserId],
      foreignColumns: [users.id],
      name: "proofing_comments_author_user_fkey",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.resolvedByUserId],
      foreignColumns: [users.id],
      name: "proofing_comments_resolved_by_fkey",
    }).onDelete("set null"),
    check(
      "proofing_comments_target_kind_check",
      sql`${table.targetKind} in ('campaign', 'template')`
    ),
    check(
      "proofing_comments_target_type_check",
      sql`${table.targetType} in ('email', 'row', 'block')`
    ),
    check(
      "proofing_comments_target_anchor_check",
      sql`(${table.targetType} = 'email' and ${table.blockId} is null) or (${table.targetType} in ('row', 'block') and ${table.blockId} is not null)`
    ),
    check(
      "proofing_comments_author_kind_check",
      sql`${table.authorKind} in ('team', 'client')`
    ),
    check(
      "proofing_comments_client_no_user_check",
      sql`${table.authorKind} <> 'client' or ${table.authorUserId} is null`
    ),
    check(
      "proofing_comments_resolved_by_check",
      sql`${table.resolvedByUserId} is null or ${table.resolvedAt} is not null`
    ),
    check(
      "proofing_comments_body_length_check",
      sql`char_length(${table.body}) between 1 and 4000`
    ),
  ]
);

/**
 * Immutable timestamped client proofing approvals (`pfa_…`) bound to a
 * numbered proofing version and content SHA-256 (ADR 0048). Automatically
 * marked invalidated whenever the underlying draft is modified after sign-off.
 */
export const proofingApprovals = pgTable(
  "proofing_approvals",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    targetKind: text("target_kind").notNull(),
    targetId: text("target_id").notNull(),
    versionId: text("version_id").notNull(),
    contentSha256: text("content_sha256").notNull(),
    approverName: text("approver_name").notNull(),
    approverEmail: text("approver_email"),
    note: text("note"),
    approvedAt: timestamp("approved_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    invalidatedAt: timestamp("invalidated_at", { withTimezone: true }),
    invalidatedByUserId: text("invalidated_by_user_id"),
    invalidatedReason: text("invalidated_reason"),
  },
  (table) => [
    uniqueIndex("proofing_approvals_active_target_uidx")
      .on(table.organizationId, table.targetKind, table.targetId)
      .where(sql`${table.invalidatedAt} is null`),
    index("proofing_approvals_org_target_approved_idx").on(
      table.organizationId,
      table.targetKind,
      table.targetId,
      table.approvedAt
    ),
    index("proofing_approvals_org_version_idx").on(
      table.organizationId,
      table.versionId
    ),
    index("proofing_approvals_invalidated_by_user_id_idx").on(
      table.invalidatedByUserId
    ),
    foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "proofing_approvals_organization_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.versionId],
      foreignColumns: [proofingVersions.organizationId, proofingVersions.id],
      name: "proofing_approvals_version_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.invalidatedByUserId],
      foreignColumns: [users.id],
      name: "proofing_approvals_invalidated_by_fkey",
    }).onDelete("set null"),
    check(
      "proofing_approvals_target_kind_check",
      sql`${table.targetKind} in ('campaign', 'template')`
    ),
    check(
      "proofing_approvals_content_sha256_check",
      sql`char_length(${table.contentSha256}) = 64`
    ),
    check(
      "proofing_approvals_invalidated_pair_check",
      sql`(${table.invalidatedAt} is null) = (${table.invalidatedReason} is null)`
    ),
    check(
      "proofing_approvals_invalidated_by_check",
      sql`${table.invalidatedByUserId} is null or ${table.invalidatedAt} is not null`
    ),
    check(
      "proofing_approvals_invalidated_reason_check",
      sql`${table.invalidatedReason} is null or ${table.invalidatedReason} in ('edited', 'content_block_synced', 'rolled_back')`
    ),
  ]
);

/**
 * An Organization-scoped Link Trigger (`ltr_…`) that matches verified-human
 * clicks on a canonical HTTPS destination URL and runs 1–5 actions on the
 * clicking Contact.
 */
export const linkTriggers = pgTable(
  "link_triggers",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    name: text("name").notNull(),
    destinationUrl: text("destination_url").notNull(),
    canonicalUrlHash: text("canonical_url_hash").notNull(),
    actions: jsonb("actions").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    triggeredCount: integer("triggered_count").notNull().default(0),
    lastTriggeredAt: timestamp("last_triggered_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("link_triggers_organization_id_id_key").on(
      table.organizationId,
      table.id
    ),
    unique("link_triggers_organization_id_canonical_url_hash_key").on(
      table.organizationId,
      table.canonicalUrlHash
    ),
    index("link_triggers_org_enabled_hash_idx")
      .on(table.organizationId, table.canonicalUrlHash)
      .where(sql`${table.enabled}`),
    foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "link_triggers_organization_fkey",
    }).onDelete("cascade"),
    check(
      "link_triggers_name_check",
      sql`char_length(btrim(${table.name}, E' \\t\\r\\n')) between 1 and 120 and char_length(${table.name}) <= 120`
    ),
    check(
      "link_triggers_destination_url_check",
      sql`${table.destinationUrl} ~* '^https://[^/]' and char_length(${table.destinationUrl}) <= 2048`
    ),
    check(
      "link_triggers_canonical_url_hash_check",
      sql`${table.canonicalUrlHash} ~ '^[0-9a-f]{64}$'`
    ),
    check(
      "link_triggers_actions_check",
      sql`jsonb_typeof(${table.actions}) = 'array' and jsonb_array_length(${table.actions}) between 1 and 5`
    ),
    check(
      "link_triggers_triggered_count_check",
      sql`${table.triggeredCount} >= 0`
    ),
  ]
);

/**
 * Durable per-send idempotency ledger for Link Trigger executions, keyed by
 * `(organization_id, link_trigger_id, contact_id, source_key)` so duplicate
 * clicks or retries on the same Campaign or Automation send execute once.
 */
export const linkTriggerExecutions = pgTable(
  "link_trigger_executions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    organizationId: text("organization_id").notNull(),
    linkTriggerId: text("link_trigger_id").notNull(),
    contactId: text("contact_id").notNull(),
    sourceKey: text("source_key").notNull(),
    executedAt: timestamp("executed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("link_trigger_executions_idempotency_key").on(
      table.organizationId,
      table.linkTriggerId,
      table.contactId,
      table.sourceKey
    ),
    index("link_trigger_executions_org_contact_idx").on(
      table.organizationId,
      table.contactId,
      table.executedAt.desc()
    ),
    foreignKey({
      columns: [table.organizationId, table.linkTriggerId],
      foreignColumns: [linkTriggers.organizationId, linkTriggers.id],
      name: "link_trigger_executions_link_trigger_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.organizationId, table.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
      name: "link_trigger_executions_contact_fkey",
    }).onDelete("cascade"),
    check(
      "link_trigger_executions_source_key_check",
      sql`char_length(btrim(${table.sourceKey}, E' \\t\\r\\n')) between 1 and 200 and char_length(${table.sourceKey}) <= 200`
    ),
  ]
);

/**
 * Per-Organization automated list-hygiene Sunset Policy (`sun_…`, 1:1 with
 * `organizations`). Deleting the referenced Tag clears only `tag_id` via a
 * narrowed `ON DELETE SET NULL (tag_id)` foreign key.
 */
export const sunsetPolicies = pgTable(
  "sunset_policies",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    inactivityDays: integer("inactivity_days").notNull().default(180),
    minEmailsDelivered: integer("min_emails_delivered").notNull().default(5),
    engagementBasis: text("engagement_basis")
      .notNull()
      .default("verified_human_clicks"),
    warningDaysBefore: integer("warning_days_before"),
    action: text("action").notNull().default("unsubscribe_all_lists"),
    tagId: text("tag_id"),
    excludedListIds: jsonb("excluded_list_ids")
      .notNull()
      .default(sql`'[]'::jsonb`),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("sunset_policies_organization_id_key").on(table.organizationId),
    index("sunset_policies_org_tag_idx").on(table.organizationId, table.tagId),
    foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "sunset_policies_organization_fkey",
    }).onDelete("cascade"),
    // WARNING: the migration narrows this to `on delete set null (tag_id)`, which Drizzle can't declare; a regenerated migration would null `organization_id` too.
    foreignKey({
      columns: [table.organizationId, table.tagId],
      foreignColumns: [tags.organizationId, tags.id],
      name: "sunset_policies_tag_fkey",
    }).onDelete("set null"),
    check(
      "sunset_policies_inactivity_days_check",
      sql`${table.inactivityDays} between 30 and 730`
    ),
    check(
      "sunset_policies_min_emails_delivered_check",
      sql`${table.minEmailsDelivered} between 1 and 100`
    ),
    check(
      "sunset_policies_engagement_basis_check",
      sql`${table.engagementBasis} in ('verified_human_clicks', 'human_clicks_or_non_machine_opens', 'clicks_or_opens_with_mpp_caveat')`
    ),
    check(
      "sunset_policies_warning_days_before_check",
      sql`${table.warningDaysBefore} is null or ${table.warningDaysBefore} between 1 and 30`
    ),
    check(
      "sunset_policies_action_check",
      sql`${table.action} in ('unsubscribe_all_lists', 'opt_out', 'tag_only')`
    ),
    check(
      "sunset_policies_excluded_list_ids_check",
      sql`jsonb_typeof(${table.excludedListIds}) = 'array'`
    ),
    check(
      "sunset_policies_tag_required_check",
      sql`${table.action} <> 'tag_only' or not ${table.enabled} or ${table.tagId} is not null`
    ),
  ]
);

/**
 * Bounded per-Organization audit history of Sunset Policy evaluation runs
 * (`snr_…`).
 */
export const sunsetPolicyRuns = pgTable(
  "sunset_policy_runs",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: text("status").notNull().default("running"),
    evaluatedCount: integer("evaluated_count").notNull().default(0),
    warnedCount: integer("warned_count").notNull().default(0),
    sunsettedCount: integer("sunsetted_count").notNull().default(0),
    skippedSnoozedCount: integer("skipped_snoozed_count").notNull().default(0),
    errorDetail: text("error_detail"),
  },
  (table) => [
    index("sunset_policy_runs_org_started_idx").on(
      table.organizationId,
      table.startedAt.desc(),
      table.id.desc()
    ),
    foreignKey({
      columns: [table.organizationId],
      foreignColumns: [organizations.id],
      name: "sunset_policy_runs_organization_fkey",
    }).onDelete("cascade"),
    check(
      "sunset_policy_runs_status_check",
      sql`${table.status} in ('running', 'completed', 'failed')`
    ),
    check(
      "sunset_policy_runs_counts_check",
      sql`${table.evaluatedCount} >= 0 and ${table.warnedCount} >= 0 and ${table.sunsettedCount} >= 0 and ${table.skippedSnoozedCount} >= 0`
    ),
  ]
);

/**
 * Per-Contact pending Sunset win-back warning state. Automatically deleted
 * when a verified-human click is recorded for `(organization_id, contact_id)`.
 */
export const contactSunsetWarnings = pgTable(
  "contact_sunset_warnings",
  {
    organizationId: text("organization_id").notNull(),
    contactId: text("contact_id").notNull(),
    warnedAt: timestamp("warned_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    sunsetEligibleAt: timestamp("sunset_eligible_at", {
      withTimezone: true,
    }).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.contactId],
      name: "contact_sunset_warnings_pkey",
    }),
    index("contact_sunset_warnings_org_eligible_idx").on(
      table.organizationId,
      table.sunsetEligibleAt,
      table.contactId
    ),
    foreignKey({
      columns: [table.organizationId, table.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
      name: "contact_sunset_warnings_contact_fkey",
    }).onDelete("cascade"),
    check(
      "contact_sunset_warnings_window_check",
      sql`${table.sunsetEligibleAt} > ${table.warnedAt}`
    ),
  ]
);
