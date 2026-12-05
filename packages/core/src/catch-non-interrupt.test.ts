import { assert, describe, it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";

import { catchNonInterruptCause } from "./catch-non-interrupt.ts";

describe(catchNonInterruptCause, () => {
  it.effect("catches typed failures and defects", () =>
    Effect.gen(function* testFailuresAndDefects() {
      const fromFail = yield* Effect.fail("boom").pipe(
        catchNonInterruptCause(() => Effect.succeed("recovered-fail"))
      );

      const fromDie = yield* Effect.die(new Error("crash")).pipe(
        catchNonInterruptCause(() => Effect.succeed("recovered-die"))
      );

      assert.strictEqual(fromFail, "recovered-fail");
      assert.strictEqual(fromDie, "recovered-die");
    })
  );

  it.effect("never swallows fiber interrupts", () =>
    Effect.gen(function* testInterruptPropagation() {
      let handlerCalled = false;

      const exit = yield* Effect.exit(
        Effect.interrupt.pipe(
          catchNonInterruptCause(() => {
            handlerCalled = true;

            return Effect.succeed("should-not-run");
          })
        )
      );

      assert.isFalse(handlerCalled);
      assert.isTrue(Exit.isFailure(exit));

      if (Exit.isFailure(exit)) {
        assert.isTrue(Cause.hasInterruptsOnly(exit.cause));
      }
    })
  );
});
