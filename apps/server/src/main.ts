import { BunRuntime } from "@effect/platform-bun";

import { boot, ObservabilityLive } from "./boot.ts";
import { withBootFailureLogging } from "./server.ts";

BunRuntime.runMain(withBootFailureLogging(boot, ObservabilityLive), {
  disableErrorReporting: true,
});
