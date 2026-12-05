import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit } from "effect";

import { DeploymentMode, DeploymentModeFromEnv } from "./deployment-mode.ts";
import { parseOptionalBooleanFlag } from "./env-flags.ts";

describe(parseOptionalBooleanFlag, () => {
  it.effect(
    "parses valid boolean flags and defaults unset/blank to false",
    () =>
      Effect.gen(function* testValidFlags() {
        assert.isFalse(yield* parseOptionalBooleanFlag("FLAG", undefined));
        assert.isFalse(yield* parseOptionalBooleanFlag("FLAG", ""));
        assert.isFalse(yield* parseOptionalBooleanFlag("FLAG", "  "));
        assert.isFalse(yield* parseOptionalBooleanFlag("FLAG", "false"));
        assert.isFalse(yield* parseOptionalBooleanFlag("FLAG", "0"));
        assert.isTrue(yield* parseOptionalBooleanFlag("FLAG", "true"));
        assert.isTrue(yield* parseOptionalBooleanFlag("FLAG", "TRUE"));
        assert.isTrue(yield* parseOptionalBooleanFlag("FLAG", " 1 "));
      })
  );

  it.effect("dies on unrecognized boolean flag values", () =>
    Effect.gen(function* testInvalidFlags() {
      for (const bad of ["yes", "ture", "on", "2"]) {
        const exit = yield* Effect.exit(
          parseOptionalBooleanFlag("DISABLE_UPDATE_CHECK", bad)
        );

        assert.isTrue(Exit.isFailure(exit));
      }
    })
  );
});

const loadHosted = (env: Record<string, string>) =>
  Effect.gen(function* readMode() {
    return (yield* DeploymentMode).hosted;
  }).pipe(
    Effect.provide(DeploymentModeFromEnv),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
  );

describe("DeploymentModeFromEnv validation", () => {
  it.effect("parses MAILQUILT_HOSTED strictly and rejects invalid values", () =>
    Effect.gen(function* testDeploymentMode() {
      assert.isFalse(yield* loadHosted({}));
      assert.isFalse(yield* loadHosted({ MAILQUILT_HOSTED: "" }));
      assert.isFalse(yield* loadHosted({ MAILQUILT_HOSTED: "   " }));
      assert.isFalse(yield* loadHosted({ MAILQUILT_HOSTED: "false" }));
      assert.isFalse(yield* loadHosted({ MAILQUILT_HOSTED: "0" }));
      assert.isTrue(yield* loadHosted({ MAILQUILT_HOSTED: "true" }));
      assert.isTrue(yield* loadHosted({ MAILQUILT_HOSTED: "1" }));

      const invalid = yield* Effect.exit(
        loadHosted({ MAILQUILT_HOSTED: "yes" })
      );

      assert.isTrue(Exit.isFailure(invalid));
    })
  );
});
