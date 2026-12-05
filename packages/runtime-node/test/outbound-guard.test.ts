import { assert, describe, it } from "@effect/vitest";
import {
  DeploymentModeFromEnv,
  deploymentModeLayer,
  OutboundGuard,
} from "@repo/core";
import { ConfigProvider, Effect, Exit, Layer } from "effect";

import { OutboundGuardFromEnv } from "../src/outbound-guard.ts";

const checkPrivateIp = (
  env: Record<string, string>,
  hostedOverride?: boolean
) =>
  Effect.gen(function* check() {
    const guard = yield* OutboundGuard;

    return yield* guard.check("10.0.0.1", 587).pipe(Effect.exit);
  }).pipe(
    Effect.provide(
      OutboundGuardFromEnv.pipe(
        Layer.provide(
          hostedOverride === undefined
            ? DeploymentModeFromEnv
            : deploymentModeLayer(hostedOverride)
        )
      )
    ),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
  );

describe("OutboundGuardFromEnv validation", () => {
  it.effect(
    "parses BLOCK_PRIVATE_NETWORKS strictly and reads DeploymentMode from context",
    () =>
      Effect.gen(function* testOutboundGuardEnv() {
        const selfHostedDefault = yield* checkPrivateIp({});
        assert.isTrue(Exit.isSuccess(selfHostedDefault));

        const blockedByFlag = yield* checkPrivateIp({
          BLOCK_PRIVATE_NETWORKS: "true",
        });

        assert.isTrue(Exit.isFailure(blockedByFlag));

        const selfHostedBlank = yield* checkPrivateIp({
          BLOCK_PRIVATE_NETWORKS: "",
          MAILQUILT_HOSTED: "",
        });

        assert.isTrue(Exit.isSuccess(selfHostedBlank));

        const blockedByHostedEnv = yield* checkPrivateIp({
          BLOCK_PRIVATE_NETWORKS: "false",
          MAILQUILT_HOSTED: "true",
        });

        assert.isTrue(Exit.isFailure(blockedByHostedEnv));

        const blockedByHostedContext = yield* checkPrivateIp(
          { BLOCK_PRIVATE_NETWORKS: "false" },
          true
        );

        assert.isTrue(Exit.isFailure(blockedByHostedContext));

        const invalidFlag = yield* Effect.exit(
          checkPrivateIp({ BLOCK_PRIVATE_NETWORKS: "yes" })
        );

        assert.isTrue(Exit.isFailure(invalidFlag));
      })
  );
});
