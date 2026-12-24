import type { ImageContentType, ImageId, OrganizationId } from "@repo/domain";
import { ImageNotFound, StorageUnavailable } from "@repo/domain";
import {
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  Exit,
  Layer,
  Option,
} from "effect";

import {
  DEFAULT_IMAGE_CACHE_MAX_BYTES,
  DEFAULT_IMAGE_CACHE_TTL_MS,
  ImageCacheConfig,
} from "./image-cache-config.ts";
import type { ImageRecord } from "./images.ts";

/** Default maximum size for a single cached public image (2 MiB). */
export const DEFAULT_IMAGE_CACHE_MAX_ITEM_BYTES = 2 * 1024 * 1024;

const DEFAULT_IMAGE_META_CACHE_MAX_ENTRIES = 10_000;

const DEFAULT_IMAGE_NOT_FOUND_TTL_MS = 15_000;

/** Optional sizing and TTL configuration for the in-memory public image LRU cache. */
export interface ImageCacheOptions {
  readonly maxBytes?: number;
  readonly maxItemBytes?: number;
  readonly maxMetaEntries?: number;
  readonly notFoundTtlMs?: number;
  readonly ttlMs?: number;
}

/** A cached public image entry ready for zero-DB, zero-S3 HTTP serving. */
export interface CachedImage {
  readonly body: Uint8Array;
  readonly byteSize: number;
  readonly contentType: ImageContentType;
  readonly filename: string;
}

interface CacheEntry {
  readonly expiresAtMs: number;
  readonly image: CachedImage;
}

type MetaCacheEntry =
  | {
      readonly expiresAtMs: number;
      readonly kind: "record";
      readonly record: ImageRecord;
    }
  | {
      readonly expiresAtMs: number;
      readonly kind: "not_found";
    };

/** Result of a single-flight image load: either cacheable bytes or a large record to stream. */
export type LoadedPublicImage =
  | { readonly kind: "buffered"; readonly image: CachedImage }
  | { readonly kind: "large"; readonly record: ImageRecord };

type InFlightImageOutcome =
  | LoadedPublicImage
  | { readonly kind: "not_found"; readonly id: ImageId }
  | { readonly kind: "storage_unavailable"; readonly detail: string }
  | {
      readonly kind: "defect";
      readonly cause: Cause.Cause<ImageNotFound | StorageUnavailable>;
    }
  | { readonly kind: "interrupted" };

type InFlightMetaOutcome =
  | { readonly kind: "record"; readonly record: ImageRecord }
  | { readonly kind: "not_found"; readonly id: ImageId }
  | {
      readonly kind: "defect";
      readonly cause: Cause.Cause<ImageNotFound>;
    }
  | { readonly kind: "interrupted" };

/** Bounded byte-budget + metadata/404 TTL LRU cache with single-flight coalescing for public image reads. */
export interface ImageCacheService {
  readonly maxBytes: number;
  readonly maxItemBytes: number;
  readonly ttlMs: number;
  readonly get: (
    organizationId: OrganizationId,
    imageId: ImageId
  ) => Effect.Effect<CachedImage | undefined>;
  readonly evict: (organizationId: OrganizationId, imageId: ImageId) => void;
  readonly evictOrganization: (organizationId: OrganizationId) => void;
  readonly getOrLoad: <R>(
    organizationId: OrganizationId,
    imageId: ImageId,
    load: () => Effect.Effect<
      LoadedPublicImage,
      ImageNotFound | StorageUnavailable,
      R
    >
  ) => Effect.Effect<LoadedPublicImage, ImageNotFound | StorageUnavailable, R>;
  readonly getOrLoadMeta: <R>(
    organizationId: OrganizationId,
    imageId: ImageId,
    load: () => Effect.Effect<ImageRecord, ImageNotFound, R>
  ) => Effect.Effect<ImageRecord, ImageNotFound, R>;
}

/** Port: in-memory byte-budget + metadata/404 TTL LRU cache + single-flight deduplicator for public images. */
export class ImageCache extends Context.Service<
  ImageCache,
  ImageCacheService
>()("@repo/core/ImageCache") {}

const imageCacheKey = (organizationId: OrganizationId, imageId: ImageId) =>
  `${organizationId}:${imageId}`;

/**
 * Creates a bounded byte-budget + metadata/404 TTL LRU cache keyed strictly by
 * `${organizationId}:${imageId}` with per-key single-flight deduplication and
 * per-key invalidation. Setting `maxBytes: 0` cleanly bypasses storing entries
 * while preserving single-flight coalescing.
 */
export const makeImageCache = (options?: ImageCacheOptions) => {
  const maxBytes = Math.max(
    0,
    options?.maxBytes ?? DEFAULT_IMAGE_CACHE_MAX_BYTES
  );

  const maxItemBytes = Math.max(
    0,
    options?.maxItemBytes ?? DEFAULT_IMAGE_CACHE_MAX_ITEM_BYTES
  );

  const ttlMs = Math.max(0, options?.ttlMs ?? DEFAULT_IMAGE_CACHE_TTL_MS);

  const maxMetaEntries = Math.max(
    0,
    options?.maxMetaEntries ?? DEFAULT_IMAGE_META_CACHE_MAX_ENTRIES
  );

  const notFoundTtlMs = Math.max(
    0,
    options?.notFoundTtlMs ?? DEFAULT_IMAGE_NOT_FOUND_TTL_MS
  );

  const entries = new Map<string, CacheEntry>();
  const inFlight = new Map<string, Deferred.Deferred<InFlightImageOutcome>>();
  const metaEntries = new Map<string, MetaCacheEntry>();

  const metaInFlight = new Map<
    string,
    Deferred.Deferred<InFlightMetaOutcome>
  >();

  let totalBytes = 0;

  const getEntryAt = (
    organizationId: OrganizationId,
    imageId: ImageId,
    now: number
  ) => {
    if (maxBytes <= 0 || ttlMs <= 0) {
      return;
    }

    const key = imageCacheKey(organizationId, imageId);
    const hit = entries.get(key);

    if (hit === undefined) {
      return;
    }

    if (now >= hit.expiresAtMs) {
      entries.delete(key);
      totalBytes -= hit.image.byteSize;

      return;
    }

    entries.delete(key);
    entries.set(key, hit);

    return hit.image;
  };

  const getMetaAt = (key: string, now: number) => {
    if (maxBytes <= 0 || maxMetaEntries <= 0) {
      return;
    }

    const hit = metaEntries.get(key);

    if (hit === undefined) {
      return;
    }

    if (now >= hit.expiresAtMs) {
      metaEntries.delete(key);

      return;
    }

    metaEntries.delete(key);
    metaEntries.set(key, hit);

    return hit;
  };

  const setMetaEntry = (key: string, entry: MetaCacheEntry) => {
    if (maxBytes <= 0 || maxMetaEntries <= 0) {
      return;
    }

    if (metaEntries.has(key)) {
      metaEntries.delete(key);
    } else if (metaEntries.size >= maxMetaEntries) {
      const oldestKey = metaEntries.keys().next().value;

      if (oldestKey !== undefined) {
        metaEntries.delete(oldestKey);
      }
    }

    metaEntries.set(key, entry);
  };

  const getEntry = (organizationId: OrganizationId, imageId: ImageId) => {
    if (maxBytes <= 0 || ttlMs <= 0) {
      return Effect.succeed<CachedImage | undefined>(undefined);
    }

    return Clock.currentTimeMillis.pipe(
      Effect.map((now) => getEntryAt(organizationId, imageId, now))
    );
  };

  const setEntry = (
    key: string,
    image: CachedImage,
    expiresAtMs: number,
    now: number
  ) => {
    if (
      maxBytes <= 0 ||
      ttlMs <= 0 ||
      image.byteSize > maxItemBytes ||
      image.byteSize > maxBytes
    ) {
      return;
    }

    const existing = entries.get(key);

    if (existing !== undefined) {
      totalBytes -= existing.image.byteSize;
      entries.delete(key);
    }

    if (totalBytes + image.byteSize > maxBytes) {
      for (const [candidateKey, candidate] of entries) {
        if (candidate.expiresAtMs <= now) {
          entries.delete(candidateKey);
          totalBytes -= candidate.image.byteSize;
        }
      }
    }

    while (totalBytes + image.byteSize > maxBytes && entries.size > 0) {
      const oldestKey = entries.keys().next().value;

      if (oldestKey === undefined) {
        break;
      }

      const oldest = entries.get(oldestKey);

      entries.delete(oldestKey);

      if (oldest !== undefined) {
        totalBytes -= oldest.image.byteSize;
      }
    }

    entries.set(key, { expiresAtMs, image });
    totalBytes += image.byteSize;
  };

  const evictEntry = (organizationId: OrganizationId, imageId: ImageId) => {
    const key = imageCacheKey(organizationId, imageId);

    inFlight.delete(key);
    metaInFlight.delete(key);
    metaEntries.delete(key);

    const existing = entries.get(key);

    if (existing !== undefined) {
      totalBytes -= existing.image.byteSize;
      entries.delete(key);
    }
  };

  const evictOrganization = (organizationId: OrganizationId) => {
    const prefix = `${organizationId}:`;

    for (const [key, entry] of entries) {
      if (key.startsWith(prefix)) {
        totalBytes -= entry.image.byteSize;
        entries.delete(key);
      }
    }

    for (const key of inFlight.keys()) {
      if (key.startsWith(prefix)) {
        inFlight.delete(key);
      }
    }

    for (const key of metaEntries.keys()) {
      if (key.startsWith(prefix)) {
        metaEntries.delete(key);
      }
    }

    for (const key of metaInFlight.keys()) {
      if (key.startsWith(prefix)) {
        metaInFlight.delete(key);
      }
    }
  };

  const getOrLoadMeta: ImageCacheService["getOrLoadMeta"] = (
    organizationId,
    imageId,
    load
  ) =>
    Effect.gen(function* lookupOrLoadImageMeta() {
      const key = imageCacheKey(organizationId, imageId);
      const now = yield* Clock.currentTimeMillis;
      const cached = getMetaAt(key, now);

      if (cached !== undefined) {
        if (cached.kind === "record") {
          return cached.record;
        }

        return yield* new ImageNotFound({ id: imageId });
      }

      const pending = metaInFlight.get(key);

      if (pending !== undefined) {
        const outcome = yield* Deferred.await(pending);

        if (outcome.kind === "record") {
          return outcome.record;
        }

        if (outcome.kind === "not_found") {
          return yield* new ImageNotFound({ id: outcome.id });
        }

        if (outcome.kind === "defect") {
          return yield* Effect.failCause(outcome.cause);
        }

        return yield* getOrLoadMeta(organizationId, imageId, load);
      }

      const deferred = Deferred.makeUnsafe<InFlightMetaOutcome>();

      metaInFlight.set(key, deferred);

      return yield* load().pipe(
        Effect.onExit((exit) =>
          Effect.gen(function* finishInFlightImageMeta() {
            const stillCurrent = metaInFlight.get(key) === deferred;

            if (stillCurrent) {
              metaInFlight.delete(key);
            }

            if (Exit.isSuccess(exit)) {
              if (stillCurrent && ttlMs > 0) {
                const completedAt = yield* Clock.currentTimeMillis;

                setMetaEntry(key, {
                  expiresAtMs: completedAt + ttlMs,
                  kind: "record",
                  record: exit.value,
                });
              }

              Deferred.doneUnsafe(
                deferred,
                Exit.succeed({ kind: "record", record: exit.value })
              );

              return;
            }

            if (Cause.hasInterruptsOnly(exit.cause)) {
              Deferred.doneUnsafe(
                deferred,
                Exit.succeed({ kind: "interrupted" })
              );

              return;
            }

            const failure = Cause.findErrorOption(exit.cause);

            if (Option.isSome(failure)) {
              if (stillCurrent && notFoundTtlMs > 0) {
                const completedAt = yield* Clock.currentTimeMillis;

                setMetaEntry(key, {
                  expiresAtMs: completedAt + notFoundTtlMs,
                  kind: "not_found",
                });
              }

              Deferred.doneUnsafe(
                deferred,
                Exit.succeed({ id: failure.value.id, kind: "not_found" })
              );

              return;
            }

            Deferred.doneUnsafe(
              deferred,
              Exit.succeed({ cause: exit.cause, kind: "defect" })
            );
          })
        )
      );
    });

  const getOrLoad: ImageCacheService["getOrLoad"] = (
    organizationId,
    imageId,
    load
  ) =>
    Effect.gen(function* lookupOrLoadImage() {
      const now = yield* Clock.currentTimeMillis;
      const cached = getEntryAt(organizationId, imageId, now);

      if (cached !== undefined) {
        return {
          image: cached,
          kind: "buffered",
        } satisfies LoadedPublicImage;
      }

      const key = imageCacheKey(organizationId, imageId);
      const cachedMeta = getMetaAt(key, now);

      if (cachedMeta?.kind === "not_found") {
        return yield* new ImageNotFound({ id: imageId });
      }

      const pending = inFlight.get(key);

      if (pending !== undefined) {
        const outcome = yield* Deferred.await(pending);

        if (outcome.kind === "buffered" || outcome.kind === "large") {
          return outcome;
        }

        if (outcome.kind === "not_found") {
          return yield* Effect.fail(new ImageNotFound({ id: outcome.id }));
        }

        if (outcome.kind === "storage_unavailable") {
          return yield* Effect.fail(
            new StorageUnavailable({ detail: outcome.detail })
          );
        }

        if (outcome.kind === "defect") {
          return yield* Effect.failCause(outcome.cause);
        }

        return yield* getOrLoad(organizationId, imageId, load);
      }

      const deferred = Deferred.makeUnsafe<InFlightImageOutcome>();

      inFlight.set(key, deferred);

      return yield* load().pipe(
        Effect.onExit((exit) =>
          Effect.gen(function* finishInFlightImage() {
            const stillCurrent = inFlight.get(key) === deferred;

            if (stillCurrent) {
              inFlight.delete(key);
            }

            if (Exit.isSuccess(exit)) {
              if (stillCurrent) {
                const completedAt = yield* Clock.currentTimeMillis;

                if (exit.value.kind === "buffered") {
                  setEntry(
                    key,
                    exit.value.image,
                    completedAt + ttlMs,
                    completedAt
                  );
                } else if (ttlMs > 0) {
                  setMetaEntry(key, {
                    expiresAtMs: completedAt + ttlMs,
                    kind: "record",
                    record: exit.value.record,
                  });
                }
              }

              Deferred.doneUnsafe(deferred, Exit.succeed(exit.value));

              return;
            }

            if (Cause.hasInterruptsOnly(exit.cause)) {
              Deferred.doneUnsafe(
                deferred,
                Exit.succeed({ kind: "interrupted" })
              );

              return;
            }

            const failure = Cause.findErrorOption(exit.cause);

            if (Option.isSome(failure)) {
              if (
                stillCurrent &&
                failure.value._tag === "ImageNotFound" &&
                notFoundTtlMs > 0
              ) {
                const completedAt = yield* Clock.currentTimeMillis;

                setMetaEntry(key, {
                  expiresAtMs: completedAt + notFoundTtlMs,
                  kind: "not_found",
                });
              }

              Deferred.doneUnsafe(
                deferred,
                Exit.succeed(
                  failure.value._tag === "ImageNotFound"
                    ? { id: failure.value.id, kind: "not_found" }
                    : {
                        detail: failure.value.detail,
                        kind: "storage_unavailable",
                      }
                )
              );

              return;
            }

            Deferred.doneUnsafe(
              deferred,
              Exit.succeed({
                cause: exit.cause,
                kind: "defect",
              })
            );
          })
        )
      );
    });

  return {
    evict: evictEntry,
    evictOrganization,
    get: getEntry,
    getOrLoad,
    getOrLoadMeta,
    maxBytes,
    maxItemBytes,
    ttlMs,
  } satisfies ImageCacheService;
};

/** Layer providing a bounded byte-budget TTL LRU `ImageCache`. */
export const imageCacheLayer = (options?: ImageCacheOptions) =>
  Layer.sync(ImageCache, () => makeImageCache(options));

/** Layer providing `ImageCache` configured from `ImageCacheConfig`. */
export const ImageCacheLive = Layer.effect(
  ImageCache,
  Effect.gen(function* buildConfiguredImageCache() {
    const { maxBytes, ttlMs } = yield* ImageCacheConfig;

    return makeImageCache({ maxBytes, ttlMs });
  })
);
