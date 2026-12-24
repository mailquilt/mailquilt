import { Schema } from "effect";

import { SocialAuthProviderSchema } from "./account.ts";

/** Which authentication methods the signed-in person can use to confirm a step-up check. */
export class StepUpStatus extends Schema.Class<StepUpStatus>("StepUpStatus")({
  hasPassword: Schema.Boolean,
  socialProviders: Schema.Array(SocialAuthProviderSchema),
}) {}
