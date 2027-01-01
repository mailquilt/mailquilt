import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import {
  CredentialCipher,
  CredentialsUnreadable,
  parseEncryptionKeys,
} from "@repo/core";
import { Config, Effect, Layer, Redacted, Result } from "effect";
import { Base64Url } from "effect/encoding";

const NONCE_LENGTH = 12;

const AUTH_TAG_LENGTH = 16;

const MIN_SEALED_BYTES = NONCE_LENGTH + AUTH_TAG_LENGTH;

/**
 * Synchronous `node:crypto` AES-256-GCM implementation of `CredentialCipher`
 * producing the exact same versioned wire format (`nonce(12) || ciphertext ||
 * authTag(16)` in base64url with UTF-8 row-binding AAD) as `@repo/core`'s
 * WebCrypto `credentialCipherLayer` (ADR 0009).
 */
export const nodeCredentialCipherLayer = (keys: Redacted.Redacted<string>) =>
  Layer.effect(
    CredentialCipher,
    Effect.gen(function* buildNodeCredentialCipher() {
      const { byVersion, newestVersion } = yield* parseEncryptionKeys(
        Redacted.value(keys)
      ).pipe(Effect.orDie);

      const newestKey = byVersion.get(newestVersion);

      if (newestKey === undefined) {
        return yield* Effect.die(
          new Error("ENCRYPTION_KEYS has no newest key")
        );
      }

      return {
        newestKeyVersion: newestVersion,

        open: (sealed, context) =>
          Effect.suspend(() => {
            const key = byVersion.get(sealed.keyVersion);
            const decoded = Base64Url.decode(sealed.value);

            if (
              key === undefined ||
              Result.isFailure(decoded) ||
              decoded.success.byteLength < MIN_SEALED_BYTES
            ) {
              return Effect.fail(new CredentialsUnreadable());
            }

            const raw = decoded.success;
            const nonce = raw.subarray(0, NONCE_LENGTH);

            const ciphertext = raw.subarray(
              NONCE_LENGTH,
              raw.byteLength - AUTH_TAG_LENGTH
            );

            const authTag = raw.subarray(raw.byteLength - AUTH_TAG_LENGTH);

            try {
              const decipher = createDecipheriv("aes-256-gcm", key, nonce, {
                authTagLength: AUTH_TAG_LENGTH,
              });

              decipher.setAAD(Buffer.from(context, "utf-8"));
              decipher.setAuthTag(authTag);

              const first = decipher.update(ciphertext);
              const final = decipher.final();

              const plaintext =
                final.byteLength === 0
                  ? first.toString("utf-8")
                  : Buffer.concat([first, final]).toString("utf-8");

              return Effect.succeed(Redacted.make(plaintext));
            } catch {
              return Effect.fail(new CredentialsUnreadable());
            }
          }),

        seal: (secret, context) =>
          Effect.sync(() => {
            const nonce = randomBytes(NONCE_LENGTH);

            const cipher = createCipheriv("aes-256-gcm", newestKey, nonce, {
              authTagLength: AUTH_TAG_LENGTH,
            });

            cipher.setAAD(Buffer.from(context, "utf-8"));

            const encrypted = cipher.update(Redacted.value(secret), "utf-8");
            const final = cipher.final();
            const authTag = cipher.getAuthTag();

            const combined = new Uint8Array(
              NONCE_LENGTH +
                encrypted.byteLength +
                final.byteLength +
                AUTH_TAG_LENGTH
            );

            combined.set(nonce, 0);
            combined.set(encrypted, NONCE_LENGTH);
            combined.set(final, NONCE_LENGTH + encrypted.byteLength);
            combined.set(
              authTag,
              NONCE_LENGTH + encrypted.byteLength + final.byteLength
            );

            return {
              keyVersion: newestVersion,
              value: Base64Url.encode(combined),
            };
          }),
      };
    })
  );

/**
 * Seals Provider Connection credentials with the keys in `ENCRYPTION_KEYS`
 * (ADR 0009) using the synchronous `node:crypto` AES-256-GCM fast path. The
 * app doesn't start without it.
 */
export const CredentialCipherFromEnv = Layer.unwrap(
  Effect.gen(function* credentialCipherFromEnv() {
    return nodeCredentialCipherLayer(yield* Config.Redacted("ENCRYPTION_KEYS"));
  })
);
