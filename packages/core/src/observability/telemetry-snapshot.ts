import type { SignUpPolicy, TemplateFormat } from "@repo/domain";
import { Context } from "effect";
import type { Effect, Option } from "effect";

import type { TelemetryProvider } from "./telemetry-port.ts";

/** Read-only database aggregate snapshot used once per day for `instance_heartbeat`. */
export interface TelemetryDbSnapshot {
  readonly activeProviders: readonly TelemetryProvider[];
  readonly campaignSentTotal: number;
  readonly contactCount: number;
  readonly customFieldCount: number;
  readonly hasApiKeys: boolean;
  readonly hasCustomTrackingDomain: boolean;
  readonly hasDoubleOptInList: boolean;
  readonly hasEnabledSignupForm: boolean;
  readonly hasSavedSystemMailer: boolean;
  readonly hasTwoFactorUsers: boolean;
  readonly hasVerifiedSendingDomain: boolean;
  readonly listCount: number;
  readonly memberCount: number;
  readonly orgCount: number;
  readonly savedSystemMailerProvider: TelemetryProvider | null;
  readonly signUpPolicy: SignUpPolicy;
  readonly templateCount: number;
  readonly templateFormatsUsed: readonly TemplateFormat[];
}

/** Static runtime deployment capability flags passed at boot for `instance_heartbeat`. */
export interface TelemetryRuntimeFlags {
  readonly envSystemMailerProvider: TelemetryProvider | null;
  readonly hasLocalStorage: boolean;
  readonly hasOauthGithub: boolean;
  readonly hasOauthGoogle: boolean;
  readonly hasOtel: boolean;
  readonly hasS3: boolean;
  readonly hasTurnstile: boolean;
  readonly nodeMajor: number;
}

/** Port: static runtime capability flags used by the daily telemetry heartbeat. */
export const TelemetryRuntimeInfo = Context.Service<TelemetryRuntimeFlags>(
  "@repo/core/TelemetryRuntimeInfo"
);

/** Port: read-only aggregate counts from Postgres for the daily `instance_heartbeat`. */
export class TelemetrySnapshot extends Context.Service<
  TelemetrySnapshot,
  {
    readonly read: Effect.Effect<Option.Option<TelemetryDbSnapshot>>;
  }
>()("@repo/core/TelemetrySnapshot") {}
