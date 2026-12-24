import { Schema } from "effect";

import { SignUpPolicySchema, SystemMailerSourceSchema } from "./instance.ts";
import { SystemMailerSettingsSchema } from "./system-mailer-settings.ts";

const TelemetrySettingsSchema = Schema.Struct({
  enabled: Schema.Boolean,
  source: SystemMailerSourceSchema,
});

/**
 * The install's settings, for its instance admin. `systemMailer` is null until
 * one is set, and `telemetry.source` is `"environment"` when
 * `DISABLE_TELEMETRY=true` or `DO_NOT_TRACK=1` overrides the saved setting.
 */
export class InstanceSettings extends Schema.Class<InstanceSettings>(
  "InstanceSettings"
)({
  signUp: SignUpPolicySchema,
  systemMailer: Schema.NullOr(SystemMailerSettingsSchema),
  telemetry: TelemetrySettingsSchema,
}) {}
