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

/** A `Telemetry` fake that keeps every captured event in memory for tests to inspect. */
export const RecordingTelemetryLive = Layer.effectContext(
  Effect.gen(function* recordingTelemetry() {
    const events = yield* Ref.make<readonly TelemetryCaptureInput[]>([]);

    return Context.make(Telemetry, {
      capture: (input) => Ref.update(events, (list) => [...list, input]),
      enabled: true,
      flush: Effect.void,
      notifyInstanceState: () => Effect.void,
    }).pipe(
      Context.add(TelemetryOutbox, {
        clear: Ref.set(events, []),
        events: Ref.get(events),
      })
    );
  })
);
