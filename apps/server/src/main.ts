import { BunRuntime } from "@effect/platform-bun";
import { syncLocalToS3FromEnv } from "@repo/runtime-node";
import { Effect } from "effect";

import { boot, ObservabilityLive } from "./boot.ts";
import { withBootFailureLogging } from "./server.ts";

const command = process.argv.at(2);

if (command === undefined) {
  BunRuntime.runMain(withBootFailureLogging(boot, ObservabilityLive), {
    disableErrorReporting: true,
  });
} else if (command === "sync-local-to-s3") {
  BunRuntime.runMain(
    withBootFailureLogging(
      syncLocalToS3FromEnv(process.argv.slice(3)),
      ObservabilityLive
    ),
    {
      disableErrorReporting: true,
    }
  );
} else {
  BunRuntime.runMain(
    withBootFailureLogging(
      Effect.die(
        new Error(
          `Unknown command "${command}". Supported commands: sync-local-to-s3.`
        )
      ),
      ObservabilityLive
    ),
    {
      disableErrorReporting: true,
    }
  );
}
