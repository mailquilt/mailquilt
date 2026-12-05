import { assert, describe, it } from "@effect/vitest";
import { CredentialCipher } from "@repo/core";
import { ConfigProvider, Effect, Exit, Redacted } from "effect";
import { Base64 } from "effect/encoding";

import { CredentialCipherFromEnv } from "../src/credential-cipher.ts";

const VALID_ENCRYPTION_KEYS = `1:${Base64.encode(new Uint8Array(32).fill(7))}`;

const runWithKeys = (env: Record<string, string>) =>
  Effect.gen(function* roundTrip() {
    const cipher = yield* CredentialCipher;

    const sealed = yield* cipher.seal(
      Redacted.make("hello-credentials"),
      "provider-connection"
    );

    const opened = yield* cipher.open(sealed, "provider-connection");

    return Redacted.value(opened);
  }).pipe(
    Effect.provide(CredentialCipherFromEnv),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
  );

describe("CredentialCipherFromEnv validation", () => {
  it.effect(
    "builds a working cipher from valid ENCRYPTION_KEYS and rejects missing or malformed values",
    () =>
      Effect.gen(function* testCredentialCipherEnv() {
        const opened = yield* runWithKeys({
          ENCRYPTION_KEYS: VALID_ENCRYPTION_KEYS,
        });

        assert.strictEqual(opened, "hello-credentials");

        const missing = yield* Effect.exit(runWithKeys({}));
        const blank = yield* Effect.exit(runWithKeys({ ENCRYPTION_KEYS: "" }));

        const malformed = yield* Effect.exit(
          runWithKeys({ ENCRYPTION_KEYS: "1:not-valid-base64" })
        );

        assert.isTrue(Exit.isFailure(missing));
        assert.isTrue(Exit.isFailure(blank));
        assert.isTrue(Exit.isFailure(malformed));
      })
  );
});
