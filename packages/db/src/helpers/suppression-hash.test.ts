import { PgClient } from "@effect/sql-pg";
import { assert, describe, it } from "@effect/vitest";
import { CredentialCipher, credentialCipherLayer } from "@repo/core";
import {
  formatKeyedHashDisplayPrefix,
  OrganizationIdSchema,
  SuppressionKeyedHashPrefix,
} from "@repo/domain";
import type { OrganizationId } from "@repo/domain";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { Effect, Redacted, Result, Schema, Stream } from "effect";
import { Base64Url } from "effect/encoding";
import { Reactivity } from "effect/reactivity";
import { SqlClient, Statement } from "effect/sql";
import type { SqlConnection } from "effect/sql";

import {
  cacheOrganizationSuppressionHashKey,
  computeSuppressionEmailHash,
  evictOrganizationSuppressionHashKey,
  getOrganizationSuppressionHashKeyIfPresent,
  normalizeSuppressionEmail,
  registerSuppressionHashKeyEvictionPublisher,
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

  it.effect(
    "zeroes and evicts a deleted Organization's cached suppression hash key without disturbing sibling Organizations",
    () =>
      Effect.scoped(
        Effect.gen(function* verifyCacheEviction() {
          let selectCalls = 0;

          const connection: SqlConnection.Connection = {
            execute: () =>
              Effect.sync(() => {
                selectCalls += 1;

                return [];
              }),
            executeRaw: () =>
              Effect.sync(() => {
                selectCalls += 1;

                return { rows: [] };
              }),
            executeStream: () => Stream.empty,
            executeUnprepared: () => Effect.succeed([]),
            executeValues: () =>
              Effect.sync(() => {
                selectCalls += 1;

                return [];
              }),
            executeValuesUnprepared: () => Effect.succeed([]),
          };

          const compiler = Statement.makeCompiler({
            dialect: "pg",
            onCustom: () => ["", []],
            onIdentifier: (value) => value,
            onRecordUpdate: () => ["", []],
            placeholder: (index) => `$${index}`,
          });

          const baseClient = yield* SqlClient.make({
            acquirer: Effect.succeed(connection),
            compiler,
            driver: "pg",
            spanAttributes: [],
          }).pipe(Effect.provide(Reactivity.layer));

          const pgClient: PgClient.PgClient & SqlClient.SqlClient =
            Object.assign(baseClient, {
              config: {},
              json: () => baseClient.literal("null"),
              listen: () => Effect.die(new Error("unused")),
              notify: () => Effect.die(new Error("unused")),
              poolStats: Effect.succeed({
                acquiring: 0,
                idle: 0,
                max: 1,
                min: 1,
                pending: 0,
                used: 1,
              }),
              queryTextValues: () => Effect.die(new Error("unused")),
              [PgClient.TypeId]: PgClient.TypeId,
              withTransaction: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
                effect,
            });

          const fakeDb = yield* PgDrizzle.makeWithDefaults().pipe(
            Effect.provideService(PgClient.PgClient, pgClient)
          );

          const keyA = new Uint8Array(SUPPRESSION_HASH_KEY_BYTES).fill(0xab);
          const keyB = new Uint8Array(SUPPRESSION_HASH_KEY_BYTES).fill(0xcd);

          cacheOrganizationSuppressionHashKey(fakeDb, ORG_A, keyA);
          cacheOrganizationSuppressionHashKey(fakeDb, ORG_B, keyB);

          const cipher = yield* CredentialCipher;

          const beforeEvict = yield* getOrganizationSuppressionHashKeyIfPresent(
            fakeDb,
            cipher,
            ORG_A
          );

          assert.deepStrictEqual(beforeEvict, keyA);
          assert.notStrictEqual(beforeEvict, keyA);
          assert.strictEqual(selectCalls, 0);

          evictOrganizationSuppressionHashKey(fakeDb, ORG_A);

          assert.isTrue(beforeEvict?.every((byte) => byte === 0xab));
          assert.isTrue(keyB.every((byte) => byte === 0xcd));

          const afterEvictA = yield* getOrganizationSuppressionHashKeyIfPresent(
            fakeDb,
            cipher,
            ORG_A
          );

          assert.isNull(afterEvictA);
          assert.strictEqual(selectCalls, 1);

          const stillCachedB =
            yield* getOrganizationSuppressionHashKeyIfPresent(
              fakeDb,
              cipher,
              ORG_B
            );

          assert.deepStrictEqual(stillCachedB, keyB);
          assert.notStrictEqual(stillCachedB, keyB);
          assert.strictEqual(selectCalls, 1);

          const published: OrganizationId[] = [];

          const unregister = registerSuppressionHashKeyEvictionPublisher(
            (orgId) => {
              published.push(orgId);
            }
          );

          try {
            evictOrganizationSuppressionHashKey(fakeDb, ORG_B, {
              broadcast: false,
            });
            assert.deepStrictEqual(published, []);

            evictOrganizationSuppressionHashKey(fakeDb, ORG_B);
            assert.deepStrictEqual(published, [ORG_B]);
          } finally {
            unregister();
          }

          cacheOrganizationSuppressionHashKey(fakeDb, ORG_A, keyA, 0);

          const afterTtlExpiry =
            yield* getOrganizationSuppressionHashKeyIfPresent(
              fakeDb,
              cipher,
              ORG_A
            );

          assert.isNull(afterTtlExpiry);
          assert.strictEqual(selectCalls, 2);
        }).pipe(
          Effect.provide(credentialCipherLayer(Redacted.make(`1:${KEY_V1}`)))
        )
      )
  );
});
