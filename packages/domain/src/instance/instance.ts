import { Effect, Schema } from "effect";

import { OrganizationIdSchema } from "../ids.ts";
import {
  OrganizationName,
  PostalAddress,
  SuspensionReason,
} from "../organizations/organization.ts";
import { DEFAULT_SECURITY_LOG_RETENTION_DAYS } from "../organizations/security-event.ts";
import { LettermintTarget } from "../providers/lettermint-connection.ts";
import { MailgunTarget } from "../providers/mailgun-connection.ts";
import { PostmarkTarget } from "../providers/postmark-connection.ts";
import {
  Sender,
  SesRegion,
  SmtpServer,
} from "../providers/provider-connection.ts";
import { DomainName } from "../sending-domains/sending-domain.ts";

/** The app is up and can query its Postgres database. */
export class Health extends Schema.Class<Health>("Health")({
  database: Schema.Literal("connected"),
}) {}

/**
 * Who may create an account on this install: only people who were invited
 * (the default), or anyone who finds it.
 */
export const SignUpPolicySchema = Schema.Literals(["invite-only", "open"]);

export type SignUpPolicy = typeof SignUpPolicySchema.Type;

const SystemMailerSourceSchema = Schema.Literals(["settings", "environment"]);

/** Which Amazon SES Region the System Mailer sends through. Holds no credentials. */
export const SystemMailerSesAccount = Schema.Struct({
  region: SesRegion,
});

const systemMailerBasics = {
  source: SystemMailerSourceSchema,
  from: Sender,
};

const SmtpSystemMailerSettings = Schema.Struct({
  ...systemMailerBasics,
  provider: Schema.Literal("smtp"),
  smtp: SmtpServer,
  signsIn: Schema.Boolean,
});

const SesSystemMailerSettings = Schema.Struct({
  ...systemMailerBasics,
  provider: Schema.Literal("ses"),
  ses: SystemMailerSesAccount,
});

const MailgunSystemMailerSettings = Schema.Struct({
  ...systemMailerBasics,
  provider: Schema.Literal("mailgun"),
  mailgun: MailgunTarget,
});

const PostmarkSystemMailerSettings = Schema.Struct({
  ...systemMailerBasics,
  provider: Schema.Literal("postmark"),
  postmark: PostmarkTarget,
});

const SendGridSystemMailerSettings = Schema.Struct({
  ...systemMailerBasics,
  provider: Schema.Literal("sendgrid"),
});

const LettermintSystemMailerSettings = Schema.Struct({
  ...systemMailerBasics,
  provider: Schema.Literal("lettermint"),
  lettermint: LettermintTarget,
});

const SystemMailerSettingsSchema = Schema.Union([
  SmtpSystemMailerSettings,
  SesSystemMailerSettings,
  MailgunSystemMailerSettings,
  PostmarkSystemMailerSettings,
  SendGridSystemMailerSettings,
  LettermintSystemMailerSettings,
]);

export type SystemMailerSettings = typeof SystemMailerSettingsSchema.Type;

/** An Organization, as an instance admin sees it (no tenant role or data). */
export class InstanceOrganization extends Schema.Class<InstanceOrganization>(
  "InstanceOrganization"
)({
  id: OrganizationIdSchema,
  name: OrganizationName,
  postalAddress: Schema.NullOr(PostalAddress),
  trackingDomain: Schema.NullOr(DomainName),
  suspendedAt: Schema.NullOr(Schema.DateTimeUtc),
  suspendedReason: Schema.NullOr(SuspensionReason),
  createdAt: Schema.DateTimeUtc,
}) {}

const ImageStorageBackendSchema = Schema.Literals(["none", "local", "s3"]);

/** Active image storage backend configured on this install. */
export type ImageStorageBackend = typeof ImageStorageBackendSchema.Type;

const TelemetrySettingsSchema = Schema.Struct({
  enabled: Schema.Boolean,
  source: SystemMailerSourceSchema,
});

/**
 * The install's settings, for its instance admin. `systemMailer` is null until
 * one is set, `imageStorage` reports the active template image backend
 * (`"none"`, `"local"`, or `"s3"`), and `telemetry.source` is `"environment"`
 * when `DISABLE_TELEMETRY=true` or `DO_NOT_TRACK=1` overrides the saved setting.
 */
export class InstanceSettings extends Schema.Class<InstanceSettings>(
  "InstanceSettings"
)({
  imageStorage: ImageStorageBackendSchema.pipe(
    Schema.withConstructorDefault(Effect.succeed("none" as const))
  ),
  pendingLocalStorageSync: Schema.Boolean.pipe(
    Schema.withConstructorDefault(Effect.succeed(false))
  ),
  signUp: SignUpPolicySchema,
  systemMailer: Schema.NullOr(SystemMailerSettingsSchema),
  telemetry: TelemetrySettingsSchema,
}) {}

const SocialProvidersStatus = Schema.Struct({
  github: Schema.Boolean,
  google: Schema.Boolean,
});

const AuthCaptchaProviderSchema = Schema.Literals([
  "turnstile",
  "hcaptcha",
  "none",
]);

/** Active captcha provider enforced on hosted auth routes. */
export type AuthCaptchaProvider = typeof AuthCaptchaProviderSchema.Type;

/**
 * What anyone may know about the install before signing in: whether its
 * first-run setup has made the instance admin, who may sign up, and the
 * public sign-in and media capabilities (hosted mode, active auth captcha
 * provider and site key, enabled social providers, whether a System Mailer
 * is available for magic-link and password-reset emails, and whether object
 * storage is configured for template image uploads via `imageUploadsEnabled`).
 */
export class InstanceStatus extends Schema.Class<InstanceStatus>(
  "InstanceStatus"
)({
  setUp: Schema.Boolean,
  signUp: SignUpPolicySchema,
  hosted: Schema.Boolean.pipe(
    Schema.withConstructorDefault(Effect.succeed(false))
  ),
  authCaptchaProvider: AuthCaptchaProviderSchema.pipe(
    Schema.withConstructorDefault(Effect.succeed("none" as const))
  ),
  hcaptchaSiteKey: Schema.NullOr(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
  turnstileSiteKey: Schema.NullOr(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
  socialProviders: SocialProvidersStatus.pipe(
    Schema.withConstructorDefault(
      Effect.succeed({ github: false, google: false })
    )
  ),
  magicLinkEnabled: Schema.Boolean,
  /** Whether image storage (local disk or S3-compatible object storage) is configured for uploading template images. */
  imageUploadsEnabled: Schema.Boolean.pipe(
    Schema.withConstructorDefault(Effect.succeed(false))
  ),
  /** Expected CNAME target hostname for custom Tracking Domains (`TRACKING_CNAME_TARGET` or `PUBLIC_PAGES_URL` host). */
  trackingCnameTarget: Schema.NullOr(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
  /** Cookieless public pages origin (`PUBLIC_PAGES_URL`) when `MAILQUILT_HOSTED=true` or `PUBLIC_PAGES_URL` configures a separate domain, else `null`. */
  publicPagesOrigin: Schema.NullOr(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
  /** Whether anonymous usage telemetry is disabled by server environment variables (`DISABLE_TELEMETRY=true` or `DO_NOT_TRACK=1`). */
  telemetryEnvDisabled: Schema.Boolean.pipe(
    Schema.withConstructorDefault(Effect.succeed(false))
  ),
  /** Number of days security events and consent processing logs are retained (`SECURITY_LOG_RETENTION_DAYS`, default `365`). */
  securityLogRetentionDays: Schema.Int.pipe(
    Schema.withConstructorDefault(
      Effect.succeed(DEFAULT_SECURITY_LOG_RETENTION_DAYS)
    )
  ),
  /** Whether signed Domain Connect 1-click DNS setup is configured on this deployment. */
  domainConnectEnabled: Schema.Boolean.pipe(
    Schema.withConstructorDefault(Effect.succeed(false)),
    Schema.withDecodingDefaultKey(Effect.succeed(false))
  ),
}) {}

/**
 * Whether a newer Mailquilt release is available, for the instance admin.
 * `currentVersion` is `null` on an unversioned build (such as local
 * development), and `latestVersion` and `releaseUrl` are `null` when the
 * update check is disabled, skipped, or could not reach GitHub.
 */
export class UpdateCheck extends Schema.Class<UpdateCheck>("UpdateCheck")({
  currentVersion: Schema.NullOr(Schema.String),
  latestVersion: Schema.NullOr(Schema.String),
  releaseUrl: Schema.NullOr(Schema.String),
  updateAvailable: Schema.Boolean,
}) {}
