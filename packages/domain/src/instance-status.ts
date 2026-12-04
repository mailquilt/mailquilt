import { Schema } from "effect";

import { SignUpPolicySchema } from "./instance.ts";

export const SocialProvidersStatus = Schema.Struct({
  github: Schema.Boolean,
  google: Schema.Boolean,
});

/**
 * What anyone may know about the install before signing in: whether its
 * first-run setup has made the instance admin, who may sign up, the domain
 * it receives bounces at (`null` when it receives none, ADR 0021), and the
 * public sign-in capabilities (hosted mode, Turnstile site key, enabled
 * social providers, and whether magic-link email is available).
 */
export class InstanceStatus extends Schema.Class<InstanceStatus>(
  "InstanceStatus"
)({
  setUp: Schema.Boolean,
  signUp: SignUpPolicySchema,
  bounceDomain: Schema.NullOr(Schema.String),
  hosted: Schema.optionalKey(Schema.Boolean),
  turnstileSiteKey: Schema.optionalKey(Schema.NullOr(Schema.String)),
  socialProviders: Schema.optionalKey(SocialProvidersStatus),
  magicLinkEnabled: Schema.optionalKey(Schema.Boolean),
}) {}
