import { assert, describe, it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";
import { Base64 } from "effect/encoding";

import { parseEncryptionKeys } from "./encryption-keys.ts";

const keyBytes = (fill: number, length = 32) =>
  new Uint8Array(length).fill(fill);

const encodedKey = (fill: number, length = 32) =>
  Base64.encode(keyBytes(fill, length));

describe(parseEncryptionKeys, () => {
  it.effect(
    "parses one or more versioned 32-byte keys and reports the highest version",
    () =>
      Effect.gen(function* parsesValidKeys() {
        const parsed = yield* parseEncryptionKeys(
          ` 2:${encodedKey(2)} , , 1:${encodedKey(1)}, 10:${encodedKey(10)} `
        );

        assert.strictEqual(parsed.newestVersion, 10);
        assert.strictEqual(parsed.byVersion.size, 3);
        assert.deepStrictEqual(parsed.byVersion.get(1), keyBytes(1));
        assert.deepStrictEqual(parsed.byVersion.get(2), keyBytes(2));
        assert.deepStrictEqual(parsed.byVersion.get(10), keyBytes(10));
      })
  );

  it.effect(
    "dies with ENCRYPTION_KEYS errors on empty, malformed, duplicate, or non-32-byte keys",
    () =>
      Effect.gen(function* rejectsInvalidKeys() {
        const cases = [
          ["", "is empty"],
          ["   ,  ", "is empty"],
          [`0:${encodedKey(1)}`, "isn't version:key"],
          ["1:not-valid-base64!!!", "isn't version:key"],
          ["missing-colon", "isn't version:key"],
          [`1:${encodedKey(1)},1:${encodedKey(2)}`, "has key version 1 twice"],
          [`1:${encodedKey(1, 31)}`, "key 1 isn't 32 bytes"],
          [`2:${encodedKey(2, 33)}`, "key 2 isn't 32 bytes"],
        ] as const;

        for (const [raw, expectedFragment] of cases) {
          const exit = yield* Effect.exit(parseEncryptionKeys(raw));

          assert.isTrue(
            Exit.isFailure(exit),
            `expected ${JSON.stringify(raw)} to fail`
          );

          if (Exit.isFailure(exit)) {
            assert.isTrue(Cause.hasDies(exit.cause));
            assert.include(Cause.pretty(exit.cause), "ENCRYPTION_KEYS");
            assert.include(Cause.pretty(exit.cause), expectedFragment);
          }
        }
      })
  );
});
