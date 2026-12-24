import { Effect, Schema } from "effect";

import { SignUpPolicySchema } from "./instance.ts";

const SocialProvidersStatus = Schema.Struct({
  github: Schema.Boolean,
  google: Schema.Boolean,
});

/**
 * What anyone may know about the install before signing in: whether its
 * first-run setup has made the instance admin, who may sign up, and the
 * public sign-in and media capabilities (hosted mode, Turnstile site key,
 * enabled social providers, whether a System Mailer is available for
 * magic-link and password-reset emails, and whether object storage is
 * configured for template image uploads via `imageUploadsEnabled`).
 */
export class InstanceStatus extends Schema.Class<InstanceStatus>(
  "InstanceStatus"
)({
  setUp: Schema.Boolean,
  signUp: SignUpPolicySchema,
  hosted: Schema.Boolean.pipe(
    Schema.withConstructorDefault(Effect.succeed(false))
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
  /** Whether object storage (`S3_*`) is configured for uploading template images. */
  imageUploadsEnabled: Schema.Boolean.pipe(
    Schema.withConstructorDefault(Effect.succeed(false))
  ),
  /** Expected CNAME target hostname for custom Tracking Domains (`TRACKING_CNAME_TARGET` or `PUBLIC_PAGES_URL` host). */
  trackingCnameTarget: Schema.NullOr(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
  /** Cookieless public pages origin (`PUBLIC_PAGES_URL`) when `MAILQUILT_HOSTED=true`, else `null`. */
  publicPagesOrigin: Schema.NullOr(Schema.String).pipe(
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
  /** Whether anonymous usage telemetry is disabled by server environment variables (`DISABLE_TELEMETRY=true` or `DO_NOT_TRACK=1`). */
  telemetryEnvDisabled: Schema.Boolean.pipe(
    Schema.withConstructorDefault(Effect.succeed(false))
  ),
}) {}
