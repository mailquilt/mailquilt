import { Context, Effect, Layer, Ref } from "effect";

import { Telemetry } from "./telemetry-port.ts";
import type { TelemetryCaptureInput } from "./telemetry-port.ts";

/** Every telemetry event the recording `Telemetry` fake was asked to capture, oldest first. */
export class TelemetryOutbox extends Context.Service<
  TelemetryOutbox,
  {
    readonly clear: Effect.Effect<void>;
    readonly events: Effect.Effect<readonly TelemetryCaptureInput[]>;
  }
>()("@repo/core/testing/TelemetryOutbox") {}

/** Builds a recording `Telemetry` fake with optional environment-disabled override. */
export const recordingTelemetryLayer = (options?: {
  readonly disabledByEnvironment?: boolean | undefined;
}) => {
  const disabledByEnvironment = options?.disabledByEnvironment ?? false;

  return Layer.effectContext(
    Effect.gen(function* recordingTelemetry() {
      const events = yield* Ref.make<readonly TelemetryCaptureInput[]>([]);
      const instanceEnabled = yield* Ref.make(true);

      return Context.make(Telemetry, {
        capture: (input) =>
          Effect.gen(function* recordIfEnabled() {
            if (disabledByEnvironment || !(yield* Ref.get(instanceEnabled))) {
              return;
            }

            yield* Ref.update(events, (list) => [...list, input]);
          }),
        disabledByEnvironment,
        enabled: !disabledByEnvironment,
        flush: Effect.void,
        notifyInstanceState: (state) =>
          Ref.set(instanceEnabled, state.telemetryEnabled),
      }).pipe(
        Context.add(TelemetryOutbox, {
          clear: Ref.set(events, []),
          events: Ref.get(events),
        })
      );
    })
  );
};
