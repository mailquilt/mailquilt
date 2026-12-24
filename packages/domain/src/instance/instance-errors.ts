import { Schema } from "effect";

/** Postgres could not be queried. The cause is logged, never returned. */
export class DatabaseUnreachable extends Schema.TaggedError<DatabaseUnreachable>()(
  "DatabaseUnreachable",
  {}
) {}

/** Only the instance admin can see or change the install's settings. */
export class InstanceAdminRequired extends Schema.TaggedError<InstanceAdminRequired>()(
  "InstanceAdminRequired",
  {}
) {}

/** Per-user rate limit on signed-in Dashboard API requests. */
export const DASHBOARD_API_RATE_LIMIT = {
  max: 300,
  minutes: 1,
} as const;

/** Too many requests of this kind; try again after `retryAfterSeconds`. */
export class RateLimited extends Schema.TaggedError<RateLimited>()(
  "RateLimited",
  { retryAfterSeconds: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }
) {}

/**
 * The install's first-run setup has already made its instance admin. Setup
 * runs once; it never opens again.
 */
export class SetupClosed extends Schema.TaggedError<SetupClosed>()(
  "SetupClosed",
  {}
) {}

/**
 * The System Mailer is set by environment variables, which win over the
 * instance settings, so it can't be changed from the API.
 */
export class SystemMailerFromEnvironment extends Schema.TaggedError<SystemMailerFromEnvironment>()(
  "SystemMailerFromEnvironment",
  {}
) {}

/**
 * Anonymous usage telemetry is disabled by environment variables
 * (`DISABLE_TELEMETRY=true` or `DO_NOT_TRACK=1`), which win over instance
 * settings, so it can't be changed from the API.
 */
export class TelemetryDisabledByEnvironment extends Schema.TaggedError<TelemetryDisabledByEnvironment>()(
  "TelemetryDisabledByEnvironment",
  {}
) {}
