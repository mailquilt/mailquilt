import { assert, describe, it } from "@effect/vitest";
import { CredentialCipher, credentialCipherLayer } from "@repo/core";
import { ConfigProvider, Effect, Exit, Redacted } from "effect";
import { Base64 } from "effect/encoding";

import {
  CredentialCipherFromEnv,
  nodeCredentialCipherLayer,
} from "../src/credential-cipher.ts";

const KEY_1 = Base64.encode(new Uint8Array(32).fill(7));
const KEY_2 = Base64.encode(new Uint8Array(32).fill(9));
const VALID_ENCRYPTION_KEYS = `1:${KEY_1}`;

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

  it.effect(
    "is byte-for-byte cross-compatible with WebCrypto credentialCipherLayer across rotation, UTF-8, empty secrets, and AAD/tamper refusal",
    () =>
      Effect.gen(function* testWebCryptoCrossCompatibility() {
        const rotatedKeys = Redacted.make(`1:${KEY_1},2:${KEY_2}`);
        const oldKeys = Redacted.make(`1:${KEY_1}`);
        const aad = "provider_connections:org_a:pcn_a";

        for (const secret of [
          "",
          "ascii-password-123!",
          "utf8-secret-café-🔐-日本語",
        ]) {
          const sealedByWebCrypto = yield* Effect.gen(
            function* sealWebCrypto() {
              const cipher = yield* CredentialCipher;

              return yield* cipher.seal(Redacted.make(secret), aad);
            }
          ).pipe(Effect.provide(credentialCipherLayer(oldKeys)));

          const openedByNode = yield* Effect.gen(function* openNode() {
            const cipher = yield* CredentialCipher;

            return yield* cipher.open(sealedByWebCrypto, aad);
          }).pipe(Effect.provide(nodeCredentialCipherLayer(rotatedKeys)));

          assert.strictEqual(Redacted.value(openedByNode), secret);

          const sealedByNode = yield* Effect.gen(function* sealNode() {
            const cipher = yield* CredentialCipher;

            assert.strictEqual(cipher.newestKeyVersion, 2);

            return yield* cipher.seal(Redacted.make(secret), aad);
          }).pipe(Effect.provide(nodeCredentialCipherLayer(rotatedKeys)));

          assert.strictEqual(sealedByNode.keyVersion, 2);

          const openedByWebCrypto = yield* Effect.gen(
            function* openWebCrypto() {
              const cipher = yield* CredentialCipher;

              return yield* cipher.open(sealedByNode, aad);
            }
          ).pipe(Effect.provide(credentialCipherLayer(rotatedKeys)));

          assert.strictEqual(Redacted.value(openedByWebCrypto), secret);
        }

        const sealed = yield* Effect.gen(function* sealForTamper() {
          const cipher = yield* CredentialCipher;

          return yield* cipher.seal(Redacted.make("secret-value"), aad);
        }).pipe(Effect.provide(nodeCredentialCipherLayer(rotatedKeys)));

        const wrongAad = yield* Effect.gen(function* openWrongAad() {
          const cipher = yield* CredentialCipher;

          return yield* cipher.open(sealed, "provider_connections:org_b:pcn_b");
        }).pipe(
          Effect.provide(nodeCredentialCipherLayer(rotatedKeys)),
          Effect.flip
        );

        const truncated = yield* Effect.gen(function* openTruncated() {
          const cipher = yield* CredentialCipher;

          return yield* cipher.open({ keyVersion: 2, value: "AQID" }, aad);
        }).pipe(
          Effect.provide(nodeCredentialCipherLayer(rotatedKeys)),
          Effect.flip
        );

        const missingVersion = yield* Effect.gen(function* openRemovedKey() {
          const cipher = yield* CredentialCipher;

          return yield* cipher.open(sealed, aad);
        }).pipe(
          Effect.provide(nodeCredentialCipherLayer(oldKeys)),
          Effect.flip
        );

        assert.strictEqual(wrongAad._tag, "CredentialsUnreadable");
        assert.strictEqual(truncated._tag, "CredentialsUnreadable");
        assert.strictEqual(missingVersion._tag, "CredentialsUnreadable");
      })
  );
});
