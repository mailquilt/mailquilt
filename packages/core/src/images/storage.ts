import type { ImageStorageBackend } from "@repo/domain";
import { Context, Data, Effect, Layer } from "effect";
import type { Option, Stream } from "effect";

/** Failure reading, writing, or deleting an object in `Storage`. */
export class StorageError extends Data.TaggedError("StorageError")<{
  readonly reason: "unconfigured" | "unavailable" | "failed";
  readonly detail: string;
}> {}

/** An object retrieved from `Storage`. */
export interface StoredObject {
  readonly body: Uint8Array;
  readonly contentType: string;
}

/** A streaming object retrieved from `Storage`, avoiding full-body RAM buffering. */
export interface StoredObjectStream {
  readonly body: Stream.Stream<Uint8Array, StorageError>;
  readonly contentLength?: number | undefined;
  readonly contentType: string;
}

/**
 * Port: media storage for uploaded template images, backed by an S3-compatible
 * store (`S3_*`, ADR 0022) or single-node local disk storage (ADR 0031).
 */
export class Storage extends Context.Service<
  Storage,
  {
    /** Active storage backend (`"none"`, `"local"`, or `"s3"`). */
    readonly backend?: ImageStorageBackend | undefined;
    /** Whether a storage backend is configured (`false` for `StorageUnconfigured`). */
    readonly configured: boolean;
    /** Whether S3 is active while unsynced local files remain in the default local storage directory. */
    readonly hasPendingLocalSync?: Effect.Effect<boolean> | undefined;
    /** Stores `body` at `key` with its sniffed `contentType`. */
    readonly put: (
      key: string,
      body: Uint8Array,
      contentType: string
    ) => Effect.Effect<void, StorageError>;
    /** Returns the object at `key`, or `Option.none()` when no object exists. */
    readonly get: (
      key: string
    ) => Effect.Effect<Option.Option<StoredObject>, StorageError>;
    /** Streams the object at `key`, or `Option.none()` when no object exists. */
    readonly getStream?: (
      key: string
    ) => Effect.Effect<Option.Option<StoredObjectStream>, StorageError>;
    /** Deletes the object at `key`. Succeeds when no object exists at `key`. */
    readonly delete: (key: string) => Effect.Effect<void, StorageError>;
  }
>()("@repo/core/Storage") {}

/** Resolves the active `ImageStorageBackend` reported by a `Storage` adapter. */
export const storageBackendOf = (storage: {
  readonly backend?: ImageStorageBackend | undefined;
  readonly configured: boolean;
}) => {
  if (storage.backend !== undefined) {
    return storage.backend;
  }

  return storage.configured ? ("s3" as const) : ("none" as const);
};

const unconfigured = Effect.fail(
  new StorageError({
    detail: "Object storage is not configured.",
    reason: "unconfigured",
  })
);

/** `Storage` adapter used when no bucket or local disk store is configured. */
export const StorageUnconfigured = Layer.succeed(Storage, {
  backend: "none",
  configured: false,
  delete: () => unconfigured,
  get: () => unconfigured,
  getStream: () => unconfigured,
  put: () => unconfigured,
});
