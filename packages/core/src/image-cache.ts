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

/** Optional sizing and TTL configuration for the in-memory public image LRU cache. */
export interface ImageCacheOptions {
  readonly maxBytes?: number;
  readonly maxItemBytes?: number;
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

/** Bounded byte-budget TTL LRU cache with single-flight coalescing for public image reads. */
export interface ImageCacheService {
  readonly maxBytes: number;
  readonly maxItemBytes: number;
  readonly ttlMs: number;
  readonly get: (
    organizationId: OrganizationId,
    imageId: ImageId
  ) => Effect.Effect<CachedImage | undefined>;
  readonly evict: (organizationId: OrganizationId, imageId: ImageId) => void;
  readonly getOrLoad: <R>(
    organizationId: OrganizationId,
    imageId: ImageId,
    load: () => Effect.Effect<
      LoadedPublicImage,
      ImageNotFound | StorageUnavailable,
      R
    >
  ) => Effect.Effect<LoadedPublicImage, ImageNotFound | StorageUnavailable, R>;
}

/** Port: in-memory byte-budget TTL LRU cache + single-flight deduplicator for public images. */
export class ImageCache extends Context.Service<
  ImageCache,
  ImageCacheService
>()("@repo/core/ImageCache") {}

const imageCacheKey = (organizationId: OrganizationId, imageId: ImageId) =>
  `${organizationId}:${imageId}`;

/**
 * Creates a bounded byte-budget TTL LRU cache keyed strictly by
 * `${organizationId}:${imageId}` with single-flight deduplication across
 * concurrent cache misses. Setting `maxBytes: 0` cleanly bypasses caching
 * without storing entries.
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

  const entries = new Map<string, CacheEntry>();
  const inFlight = new Map<string, Deferred.Deferred<InFlightImageOutcome>>();
  let totalBytes = 0;
  let generation = 0;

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
    generation += 1;
    const key = imageCacheKey(organizationId, imageId);

    inFlight.delete(key);

    const existing = entries.get(key);

    if (existing !== undefined) {
      totalBytes -= existing.image.byteSize;
      entries.delete(key);
    }
  };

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

      const startGeneration = generation;
      const deferred = Deferred.makeUnsafe<InFlightImageOutcome>();

      inFlight.set(key, deferred);

      return yield* load().pipe(
        Effect.onExit((exit) =>
          Effect.gen(function* finishInFlightImage() {
            if (inFlight.get(key) === deferred) {
              inFlight.delete(key);
            }

            if (Exit.isSuccess(exit)) {
              if (
                exit.value.kind === "buffered" &&
                generation === startGeneration
              ) {
                const completedAt = yield* Clock.currentTimeMillis;

                setEntry(
                  key,
                  exit.value.image,
                  completedAt + ttlMs,
                  completedAt
                );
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
    get: getEntry,
    getOrLoad,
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
