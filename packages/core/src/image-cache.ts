import type { ImageContentType, ImageId, OrganizationId } from "@repo/domain";
import { ImageNotFound, StorageUnavailable } from "@repo/domain";
import { Cause, Context, Deferred, Effect, Exit, Layer, Option } from "effect";

import type { ImageRecord } from "./images.ts";

const DEFAULT_IMAGE_CACHE_MAX_BYTES = 32 * 1024 * 1024;

/** Default maximum size for a single cached public image (2 MiB). */
export const DEFAULT_IMAGE_CACHE_MAX_ITEM_BYTES = 2 * 1024 * 1024;

/** Optional sizing configuration for the in-memory public image LRU cache. */
export interface ImageCacheOptions {
  readonly maxBytes?: number;
  readonly maxItemBytes?: number;
}

/** A cached public image entry ready for zero-DB, zero-S3 HTTP serving. */
export interface CachedImage {
  readonly body: Uint8Array;
  readonly byteSize: number;
  readonly contentType: ImageContentType;
  readonly filename: string;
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

/** Bounded byte-budget LRU cache with single-flight coalescing for public image reads. */
export interface ImageCacheService {
  readonly maxBytes: number;
  readonly maxItemBytes: number;
  readonly get: (
    organizationId: OrganizationId,
    imageId: ImageId
  ) => CachedImage | undefined;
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

/** Port: in-memory byte-budget LRU cache + single-flight deduplicator for public images. */
export class ImageCache extends Context.Service<
  ImageCache,
  ImageCacheService
>()("@repo/core/ImageCache") {}

const imageCacheKey = (organizationId: OrganizationId, imageId: ImageId) =>
  `${organizationId}:${imageId}`;

/**
 * Creates a bounded byte-budget LRU cache keyed strictly by
 * `${organizationId}:${imageId}` with single-flight deduplication across
 * concurrent cache misses.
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

  const entries = new Map<string, CachedImage>();
  const inFlight = new Map<string, Deferred.Deferred<InFlightImageOutcome>>();
  let totalBytes = 0;
  let generation = 0;

  const getEntry = (organizationId: OrganizationId, imageId: ImageId) => {
    const key = imageCacheKey(organizationId, imageId);
    const hit = entries.get(key);

    if (hit === undefined) {
      return;
    }

    entries.delete(key);
    entries.set(key, hit);

    return hit;
  };

  const setEntry = (key: string, entry: CachedImage) => {
    if (entry.byteSize > maxItemBytes || entry.byteSize > maxBytes) {
      return;
    }

    const existing = entries.get(key);

    if (existing !== undefined) {
      totalBytes -= existing.byteSize;
      entries.delete(key);
    }

    while (totalBytes + entry.byteSize > maxBytes && entries.size > 0) {
      const oldestKey = entries.keys().next().value;

      if (oldestKey === undefined) {
        break;
      }

      const oldest = entries.get(oldestKey);

      entries.delete(oldestKey);

      if (oldest !== undefined) {
        totalBytes -= oldest.byteSize;
      }
    }

    entries.set(key, entry);
    totalBytes += entry.byteSize;
  };

  const evictEntry = (organizationId: OrganizationId, imageId: ImageId) => {
    generation += 1;
    const key = imageCacheKey(organizationId, imageId);

    inFlight.delete(key);

    const existing = entries.get(key);

    if (existing !== undefined) {
      totalBytes -= existing.byteSize;
      entries.delete(key);
    }
  };

  const getOrLoad: ImageCacheService["getOrLoad"] = (
    organizationId,
    imageId,
    load
  ) =>
    Effect.suspend(() => {
      const cached = getEntry(organizationId, imageId);

      if (cached !== undefined) {
        return Effect.succeed<LoadedPublicImage>({
          image: cached,
          kind: "buffered",
        });
      }

      const key = imageCacheKey(organizationId, imageId);
      const pending = inFlight.get(key);

      if (pending !== undefined) {
        return Deferred.await(pending).pipe(
          Effect.flatMap((outcome) => {
            if (outcome.kind === "buffered" || outcome.kind === "large") {
              return Effect.succeed(outcome);
            }

            if (outcome.kind === "not_found") {
              return Effect.fail(new ImageNotFound({ id: outcome.id }));
            }

            if (outcome.kind === "storage_unavailable") {
              return Effect.fail(
                new StorageUnavailable({ detail: outcome.detail })
              );
            }

            if (outcome.kind === "defect") {
              return Effect.failCause(outcome.cause);
            }

            return getOrLoad(organizationId, imageId, load);
          })
        );
      }

      const startGeneration = generation;
      const deferred = Deferred.makeUnsafe<InFlightImageOutcome>();

      inFlight.set(key, deferred);

      return load().pipe(
        Effect.onExit((exit) =>
          Effect.sync(() => {
            if (inFlight.get(key) === deferred) {
              inFlight.delete(key);
            }

            if (Exit.isSuccess(exit)) {
              if (
                exit.value.kind === "buffered" &&
                generation === startGeneration
              ) {
                setEntry(key, exit.value.image);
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
  } satisfies ImageCacheService;
};

/** Layer providing a bounded byte-budget LRU `ImageCache`. */
export const imageCacheLayer = (options?: ImageCacheOptions) =>
  Layer.sync(ImageCache, () => makeImageCache(options));
