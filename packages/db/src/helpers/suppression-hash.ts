import { createHmac } from "node:crypto";

import type { CredentialCipher } from "@repo/core";
import type { OrganizationId } from "@repo/domain";
import { and, eq, isNull } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { Effect, Redacted, Result } from "effect";
import type { SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";

import { organizations } from "../schema.ts";

/** Length of each Organization's raw random HMAC-SHA256 key (ADR 0049). */
export const SUPPRESSION_HASH_KEY_BYTES = 32;

const MAX_CACHED_KEYS_PER_DB = 4096;

const orgKeyCacheByDb = new WeakMap<
  EffectPgDatabase,
  Map<OrganizationId, Uint8Array>
>();

const getDbKeyCache = (db: EffectPgDatabase) => {
  let cache = orgKeyCacheByDb.get(db);

  if (cache === undefined) {
    cache = new Map();
    orgKeyCacheByDb.set(db, cache);
  }

  return cache;
};

/** Caches an Organization's immutable 32-byte suppression hash key for this DB instance. */
export const cacheOrganizationSuppressionHashKey = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  keyBytes: Uint8Array
) => {
  const cache = getDbKeyCache(db);

  if (cache.size >= MAX_CACHED_KEYS_PER_DB && !cache.has(organizationId)) {
    const oldest = cache.keys().next().value;

    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }

  cache.set(organizationId, keyBytes);
};

/** Row-bound AES-256-GCM AAD binding the sealed key to one Organization row. */
export const suppressionHashKeyAad = (organizationId: OrganizationId) =>
  `organizations_suppression_hash_key:${organizationId}`;

/** Canonical normalization applied before computing a Suppression email hash. */
export const normalizeSuppressionEmail = (email: string) =>
  email.trim().toLowerCase();

/** Computes the 64-character lowercase hex HMAC-SHA256 digest of a normalized email. */
export const computeSuppressionEmailHash = (key: Uint8Array, email: string) =>
  createHmac("sha256", key)
    .update(normalizeSuppressionEmail(email), "utf-8")
    .digest("hex");

/** Computes HMAC-SHA256 digests for a list of email addresses using the same key. */
export const computeSuppressionEmailHashes = (
  key: Uint8Array,
  emails: readonly string[]
) => emails.map((email) => computeSuppressionEmailHash(key, email));

const openKeyBytes = (
  cipher: CredentialCipher["Service"],
  organizationId: OrganizationId,
  ciphertext: string,
  keyVersion: number
) =>
  Effect.gen(function* openOrgSuppressionKey() {
    const secret = yield* cipher.open(
      { keyVersion, value: ciphertext },
      suppressionHashKeyAad(organizationId)
    );

    const decoded = Base64Url.decode(Redacted.value(secret));

    if (
      Result.isFailure(decoded) ||
      decoded.success.length !== SUPPRESSION_HASH_KEY_BYTES
    ) {
      return yield* Effect.die(
        new Error(
          `Organization ${organizationId} has a malformed suppression_hash_key`
        )
      );
    }

    return decoded.success;
  }).pipe(Effect.orDie);

/**
 * Reads and unseals an Organization's `suppression_hash_key` if it has been
 * provisioned. Never writes, so it is safe inside read-only transactions.
 */
export const getOrganizationSuppressionHashKeyIfPresent = (
  db: EffectPgDatabase,
  cipher: CredentialCipher["Service"],
  organizationId: OrganizationId
) =>
  Effect.gen(function* readOrgSuppressionKey() {
    const cached = getDbKeyCache(db).get(organizationId);

    if (cached !== undefined) {
      return cached;
    }

    const [row] = yield* db
      .select({
        ciphertext: organizations.suppressionHashKeyCiphertext,
        version: organizations.suppressionHashKeyVersion,
      })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .pipe(Effect.orDie);

    if (row === undefined || row.ciphertext === null || row.version === null) {
      return null;
    }

    const keyBytes = yield* openKeyBytes(
      cipher,
      organizationId,
      row.ciphertext,
      row.version
    );

    cacheOrganizationSuppressionHashKey(db, organizationId, keyBytes);

    return keyBytes;
  });

/**
 * Generates and seals a new 32-byte per-Organization `suppression_hash_key`
 * ready for an initial `INSERT INTO organizations` statement (ADR 0049).
 */
export const createSealedSuppressionHashKey = (
  cipher: CredentialCipher["Service"],
  random: SecureRandom.SecureRandom["Service"],
  organizationId: OrganizationId
) =>
  Effect.gen(function* generateSealedOrgKey() {
    const keyBytes = yield* random.randomBytes(SUPPRESSION_HASH_KEY_BYTES);

    const sealed = yield* cipher.seal(
      Redacted.make(Base64Url.encode(keyBytes)),
      suppressionHashKeyAad(organizationId)
    );

    return {
      ciphertext: sealed.value,
      keyBytes,
      version: sealed.keyVersion,
    };
  }).pipe(Effect.orDie);

/**
 * Returns the Organization's 32-byte `suppression_hash_key`, lazily generating
 * and atomically sealing one on first use via a conditional `UPDATE` so
 * concurrent writers converge on the exact same key (ADR 0049).
 */
export const getOrCreateOrganizationSuppressionHashKey = (
  db: EffectPgDatabase,
  cipher: CredentialCipher["Service"],
  random: SecureRandom.SecureRandom["Service"],
  organizationId: OrganizationId
) =>
  Effect.gen(function* ensureOrgSuppressionKey() {
    const existing = yield* getOrganizationSuppressionHashKeyIfPresent(
      db,
      cipher,
      organizationId
    );

    if (existing !== null) {
      return existing;
    }

    const {
      ciphertext,
      keyBytes: generated,
      version,
    } = yield* createSealedSuppressionHashKey(cipher, random, organizationId);

    const [updated] = yield* db
      .update(organizations)
      .set({
        suppressionHashKeyCiphertext: ciphertext,
        suppressionHashKeyVersion: version,
      })
      .where(
        and(
          eq(organizations.id, organizationId),
          isNull(organizations.suppressionHashKeyCiphertext)
        )
      )
      .returning({
        ciphertext: organizations.suppressionHashKeyCiphertext,
        version: organizations.suppressionHashKeyVersion,
      })
      .pipe(Effect.orDie);

    if (updated !== undefined) {
      cacheOrganizationSuppressionHashKey(db, organizationId, generated);

      return generated;
    }

    const raced = yield* getOrganizationSuppressionHashKeyIfPresent(
      db,
      cipher,
      organizationId
    );

    if (raced === null) {
      return yield* Effect.die(
        new Error(
          `Organization ${organizationId} not found while provisioning suppression_hash_key`
        )
      );
    }

    return raced;
  }).pipe(Effect.orDie);
