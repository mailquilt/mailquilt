import { createHmac } from "node:crypto";

import type { CredentialCipher } from "@repo/core";
import type { OrganizationId } from "@repo/domain";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { Effect, Redacted, Result } from "effect";
import type { SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";

import { organizations, suppressions } from "../schema.ts";

/** Length of each Organization's raw random HMAC-SHA256 key (ADR 0049). */
export const SUPPRESSION_HASH_KEY_BYTES = 32;

const SUPPRESSION_HASH_KEY_CACHE_TTL_MS = 5 * 60 * 1000;

const MAX_CACHED_KEYS_PER_DB = 4096;

interface CachedSuppressionHashKey {
  readonly expiresAtMs: number;
  readonly keyBytes: Uint8Array;
}

const orgKeyCacheByDb = new WeakMap<
  EffectPgDatabase,
  Map<OrganizationId, CachedSuppressionHashKey>
>();

const evictionGenerationByDb = new WeakMap<
  EffectPgDatabase,
  Map<OrganizationId, number>
>();

const evictionPublishers = new Set<(organizationId: OrganizationId) => void>();

/**
 * Registers a process-wide best-effort publisher invoked whenever an
 * Organization's cached suppression hash key is evicted locally (used by
 * `@repo/runtime-node` to broadcast cross-replica Redis Pub/Sub evictions).
 */
export const registerSuppressionHashKeyEvictionPublisher = (
  publish: (organizationId: OrganizationId) => void
) => {
  evictionPublishers.add(publish);

  return () => {
    evictionPublishers.delete(publish);
  };
};

const getDbKeyCache = (db: EffectPgDatabase) => {
  let cache = orgKeyCacheByDb.get(db);

  if (cache === undefined) {
    cache = new Map();
    orgKeyCacheByDb.set(db, cache);
  }

  return cache;
};

const getEvictionGenerationMap = (db: EffectPgDatabase) => {
  let map = evictionGenerationByDb.get(db);

  if (map === undefined) {
    map = new Map();
    evictionGenerationByDb.set(db, map);
  }

  return map;
};

const getEvictionGeneration = (
  db: EffectPgDatabase,
  organizationId: OrganizationId
) => evictionGenerationByDb.get(db)?.get(organizationId) ?? 0;

/** Caches an Organization's immutable 32-byte suppression hash key for this DB instance. */
export const cacheOrganizationSuppressionHashKey = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  keyBytes: Uint8Array,
  ttlMs = SUPPRESSION_HASH_KEY_CACHE_TTL_MS
) => {
  const cache = getDbKeyCache(db);

  if (cache.size >= MAX_CACHED_KEYS_PER_DB && !cache.has(organizationId)) {
    const oldest = cache.keys().next().value;

    if (oldest !== undefined) {
      const oldestEntry = cache.get(oldest);

      if (oldestEntry !== undefined) {
        oldestEntry.keyBytes.fill(0);
      }

      cache.delete(oldest);
    }
  }

  const existing = cache.get(organizationId);

  if (existing !== undefined) {
    existing.keyBytes.fill(0);
  }

  cache.set(organizationId, {
    expiresAtMs: Date.now() + ttlMs,
    keyBytes: Uint8Array.from(keyBytes),
  });
};

/**
 * Zeroes and removes an Organization's cached 32-byte suppression hash key
 * after the Organization is deleted (ADR 0049 crypto-shredding).
 */
export const evictOrganizationSuppressionHashKey = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  options?: { readonly broadcast?: boolean | undefined }
) => {
  const generations = getEvictionGenerationMap(db);

  if (
    generations.size >= MAX_CACHED_KEYS_PER_DB &&
    !generations.has(organizationId)
  ) {
    const oldest = generations.keys().next().value;

    if (oldest !== undefined) {
      generations.delete(oldest);
    }
  }

  generations.set(organizationId, (generations.get(organizationId) ?? 0) + 1);

  const cache = orgKeyCacheByDb.get(db);

  if (cache !== undefined) {
    const cached = cache.get(organizationId);

    if (cached !== undefined) {
      cached.keyBytes.fill(0);
      cache.delete(organizationId);
    }
  }

  if (options?.broadcast !== false) {
    for (const publish of evictionPublishers) {
      try {
        publish(organizationId);
      } catch {
        // WARNING: eviction publishers are best-effort cross-replica broadcasts and must never fail local crypto-shredding.
      }
    }
  }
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
    const cache = getDbKeyCache(db);
    const cached = cache.get(organizationId);

    if (cached !== undefined) {
      if (Date.now() < cached.expiresAtMs) {
        return Uint8Array.from(cached.keyBytes);
      }

      cached.keyBytes.fill(0);
      cache.delete(organizationId);
    }

    const generationBefore = getEvictionGeneration(db, organizationId);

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

    if (getEvictionGeneration(db, organizationId) === generationBefore) {
      cacheOrganizationSuppressionHashKey(db, organizationId, keyBytes);
    }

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

    const generationBefore = getEvictionGeneration(db, organizationId);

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
      if (getEvictionGeneration(db, organizationId) === generationBefore) {
        cacheOrganizationSuppressionHashKey(db, organizationId, generated);
      }

      return Uint8Array.from(generated);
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

/**
 * Computes keyed HMAC hashes for `entries` using the Organization's existing
 * suppression hash key (if provisioned) and returns the keys whose hash exists
 * in `suppressions`. Safe inside read-only transactions.
 */
export const findSuppressedKeysByEmail = <K>(
  db: EffectPgDatabase,
  cipher: CredentialCipher["Service"],
  organizationId: OrganizationId,
  entries: readonly { readonly email: string; readonly key: K }[]
) =>
  Effect.gen(function* checkEntries() {
    const matched = new Set<K>();

    if (entries.length === 0) {
      return matched;
    }

    const orgKey = yield* getOrganizationSuppressionHashKeyIfPresent(
      db,
      cipher,
      organizationId
    );

    if (orgKey === null) {
      return matched;
    }

    const hashByKey = new Map<K, string>();
    const uniqueHashes = new Set<string>();

    for (const entry of entries) {
      const hash = computeSuppressionEmailHash(orgKey, entry.email);

      hashByKey.set(entry.key, hash);
      uniqueHashes.add(hash);
    }

    const hashesParam = sql`${sql.param([...uniqueHashes])}::text[]`;

    const { rows } = yield* db
      .execute<{ readonly email_hash: string }>(sql`
select s.email_hash from ${suppressions} s
where s.organization_id = ${organizationId}
and s.email_hash is not null and s.email_hash = any(${hashesParam})`)
      .pipe(Effect.orDie);

    const suppressedHashes = new Set(rows.map((row) => row.email_hash));

    for (const [key, hash] of hashByKey) {
      if (suppressedHashes.has(hash)) {
        matched.add(key);
      }
    }

    return matched;
  });
