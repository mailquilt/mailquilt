import { Schema } from "effect";

import { MAX_PASSWORD_LENGTH, SocialAuthProviderSchema } from "./account.ts";

/** Current password submitted to refresh the signed-in session's recent sign-in window. */
export const ConfirmStepUpInput = Schema.Struct({
  password: Schema.Redacted(
    Schema.String.check(
      Schema.isNonEmpty({ message: "Enter your password." }),
      Schema.isMaxLength(MAX_PASSWORD_LENGTH, {
        message: `Use at most ${MAX_PASSWORD_LENGTH} characters.`,
      })
    )
  ),
});

/** Timestamp confirming the signed-in session's recent sign-in window was refreshed. */
export class StepUpConfirmed extends Schema.Class<StepUpConfirmed>(
  "StepUpConfirmed"
)({
  signedInAt: Schema.DateTimeUtc,
}) {}

/** Which authentication methods the signed-in person can use to confirm a step-up check. */
export class StepUpStatus extends Schema.Class<StepUpStatus>("StepUpStatus")({
  hasPassword: Schema.Boolean,
  socialProviders: Schema.Array(SocialAuthProviderSchema),
  twoFactorEnabled: Schema.optionalKey(Schema.Boolean),
}) {}
