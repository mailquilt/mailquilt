import { Schema } from "effect";

const OnboardingEmailKindSchema = Schema.Literals([
  "welcome",
  "stalled_setup",
  "stalled_no_org",
  "stalled_first_send",
  "trial_ending_day_10",
  "trial_ending_day_13",
]);

export type OnboardingEmailKind = typeof OnboardingEmailKindSchema.Type;

/** Current user's preference for hosted onboarding lifecycle emails. */
export class OnboardingEmailPreferences extends Schema.Class<OnboardingEmailPreferences>(
  "OnboardingEmailPreferences"
)({
  enabled: Schema.Boolean,
  hosted: Schema.Boolean,
}) {}

/** Payload for updating the signed-in user's onboarding email preference. */
export const UpdateOnboardingEmailPreferencesInput = Schema.Struct({
  enabled: Schema.Boolean,
});
