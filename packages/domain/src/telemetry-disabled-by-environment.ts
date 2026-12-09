import { Schema } from "effect";

/**
 * Anonymous usage telemetry is disabled by environment variables
 * (`DISABLE_TELEMETRY=true` or `DO_NOT_TRACK=1`), which win over instance
 * settings, so it can't be changed from the API.
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class TelemetryDisabledByEnvironment extends Schema.TaggedError<TelemetryDisabledByEnvironment>()(
  "TelemetryDisabledByEnvironment",
  {}
) {}
