import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Option, Redacted } from "effect";

import { parseOptionalOAuthProvider } from "./config.ts";

describe("optional OAuth provider config", () => {
  it.effect(
    "returns None when both client ID and secret are absent or blank",
    () =>
      Effect.gen(function* bothAbsent() {
        assert.isTrue(
          Option.isNone(
            yield* parseOptionalOAuthProvider(undefined, undefined, "GOOGLE")
          )
        );
        assert.isTrue(
          Option.isNone(yield* parseOptionalOAuthProvider("   ", "", "GITHUB"))
        );
      })
  );

  it.effect("returns trimmed credentials when both are set", () =>
    Effect.gen(function* bothSet() {
      const parsed = yield* parseOptionalOAuthProvider(
        "  client-id  ",
        "  client-secret  ",
        "GOOGLE"
      );

      assert.isTrue(Option.isSome(parsed));

      if (Option.isSome(parsed)) {
        assert.strictEqual(parsed.value.clientId, "client-id");
        assert.strictEqual(
          Redacted.value(parsed.value.clientSecret),
          "client-secret"
        );
      }
    })
  );

  it.effect("dies when only one of the pair is configured", () =>
    Effect.gen(function* partialConfig() {
      const idOnly = yield* Effect.exit(
        parseOptionalOAuthProvider("client-id", undefined, "GOOGLE")
      );

      const secretOnly = yield* Effect.exit(
        parseOptionalOAuthProvider(undefined, "client-secret", "GITHUB")
      );

      assert.isTrue(Exit.isFailure(idOnly));
      assert.isTrue(Exit.isFailure(secretOnly));
    })
  );
});
