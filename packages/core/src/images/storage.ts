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
 * Port: object storage for uploaded media, backed by any S3-compatible store
 * (AWS S3, Cloudflare R2, MinIO) via `S3_*` settings (ADR 0022).
 */
export class Storage extends Context.Service<
  Storage,
  {
    /** Whether an object store backend is configured (`false` for `StorageUnconfigured`). */
    readonly configured: boolean;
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

const unconfigured = Effect.fail(
  new StorageError({
    detail: "Object storage is not configured.",
    reason: "unconfigured",
  })
);

/** `Storage` adapter used when no bucket or S3 store is configured. */
export const StorageUnconfigured = Layer.succeed(Storage, {
  configured: false,
  delete: () => unconfigured,
  get: () => unconfigured,
  getStream: () => unconfigured,
  put: () => unconfigured,
});
