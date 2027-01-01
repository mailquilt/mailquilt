import { assert, describe, it } from "@effect/vitest";
import { CredentialCipher, credentialCipherLayer } from "@repo/core";
import {
  formatKeyedHashDisplayPrefix,
  OrganizationIdSchema,
  SuppressionKeyedHashPrefix,
} from "@repo/domain";
import { Effect, Redacted, Result, Schema } from "effect";
import { Base64Url } from "effect/encoding";

import {
  computeSuppressionEmailHash,
  normalizeSuppressionEmail,
  SUPPRESSION_HASH_KEY_BYTES,
  suppressionHashKeyAad,
} from "./suppression-hash.ts";

const KEY_V1 = Buffer.alloc(32, 0x11).toString("base64");
const KEY_V2 = Buffer.alloc(32, 0x22).toString("base64");

const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_B = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");

const decodePrefix = Schema.decodeUnknownSync(SuppressionKeyedHashPrefix);

describe("suppression keyed-hash helpers (ADR 0049)", () => {
  it("normalizes email case and surrounding whitespace before hashing", () => {
    const key = new Uint8Array(SUPPRESSION_HASH_KEY_BYTES).fill(0x5a);

    assert.strictEqual(
      normalizeSuppressionEmail("  Alice@Example.COM \t"),
      "alice@example.com"
    );

    const lower = computeSuppressionEmailHash(key, "alice@example.com");
    const mixed = computeSuppressionEmailHash(key, "  ALICE@Example.com  ");

    assert.strictEqual(lower, mixed);
    assert.match(lower, /^[0-9a-f]{64}$/u);

    const prefix = formatKeyedHashDisplayPrefix(lower);
    assert.strictEqual(decodePrefix(prefix), prefix);
  });

  it("isolates hashes across different per-Organization keys", () => {
    const keyA = new Uint8Array(SUPPRESSION_HASH_KEY_BYTES).fill(0x01);
    const keyB = new Uint8Array(SUPPRESSION_HASH_KEY_BYTES).fill(0x02);

    assert.notStrictEqual(
      computeSuppressionEmailHash(keyA, "alice@example.com"),
      computeSuppressionEmailHash(keyB, "alice@example.com")
    );
  });

  it.effect(
    "keeps erased-contact hashes identical across ENCRYPTION_KEYS rotation and rejects cross-Org AAD reuse",
    () =>
      Effect.gen(function* verifyKeyRotation() {
        const rawOrgKey = new Uint8Array(SUPPRESSION_HASH_KEY_BYTES).fill(0x7c);
        const encodedOrgKey = Redacted.make(Base64Url.encode(rawOrgKey));

        const originalHash = computeSuppressionEmailHash(
          rawOrgKey,
          "erased@example.com"
        );

        const sealedV1 = yield* Effect.gen(function* sealWithV1() {
          const cipher = yield* CredentialCipher;

          return yield* cipher.seal(
            encodedOrgKey,
            suppressionHashKeyAad(ORG_A)
          );
        }).pipe(
          Effect.provide(credentialCipherLayer(Redacted.make(`1:${KEY_V1}`)))
        );

        assert.strictEqual(sealedV1.keyVersion, 1);

        const crossOrg = yield* Effect.gen(function* openWrongOrg() {
          const cipher = yield* CredentialCipher;

          return yield* cipher.open(sealedV1, suppressionHashKeyAad(ORG_B));
        }).pipe(
          Effect.provide(credentialCipherLayer(Redacted.make(`1:${KEY_V1}`))),
          Effect.flip
        );

        assert.strictEqual(crossOrg._tag, "CredentialsUnreadable");

        const sealedV2 = yield* Effect.gen(function* rewrapWithV2() {
          const cipher = yield* CredentialCipher;

          const opened = yield* cipher.open(
            sealedV1,
            suppressionHashKeyAad(ORG_A)
          );

          return yield* cipher.seal(opened, suppressionHashKeyAad(ORG_A));
        }).pipe(
          Effect.provide(
            credentialCipherLayer(Redacted.make(`1:${KEY_V1},2:${KEY_V2}`))
          )
        );

        assert.strictEqual(sealedV2.keyVersion, 2);

        const afterRotationHash = yield* Effect.gen(function* openWithV2Only() {
          const cipher = yield* CredentialCipher;

          const opened = yield* cipher.open(
            sealedV2,
            suppressionHashKeyAad(ORG_A)
          );

          const decoded = Base64Url.decode(Redacted.value(opened));

          if (Result.isFailure(decoded)) {
            return assert.fail("expected valid base64url key");
          }

          return computeSuppressionEmailHash(
            decoded.success,
            "ERASED@example.com"
          );
        }).pipe(
          Effect.provide(credentialCipherLayer(Redacted.make(`2:${KEY_V2}`)))
        );

        assert.strictEqual(afterRotationHash, originalHash);
      })
  );
});
