import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit } from "effect";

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
