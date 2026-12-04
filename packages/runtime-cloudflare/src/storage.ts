import { Storage, StorageError, StorageUnconfigured } from "@repo/core";
import { Effect, Layer, Option } from "effect";

const storageFailure = (operation: string, cause: unknown) =>
  new StorageError({
    detail:
      cause instanceof Error
        ? `R2 ${operation} failed: ${cause.message}`
        : `R2 ${operation} failed.`,
    reason: "failed",
  });

/**
 * Cloudflare R2 adapter for `Storage`. When the `STORAGE` R2 binding is not
 * configured on the Worker, returns `StorageUnconfigured` so storage calls fail
 * cleanly without breaking unrelated routes.
 */
export const storageLive = (bucket: R2Bucket | undefined) => {
  if (bucket === undefined) {
    return StorageUnconfigured;
  }

  return Layer.succeed(Storage, {
    delete: (key) =>
      Effect.tryPromise({
        catch: (cause) => storageFailure("delete", cause),
        try: () => bucket.delete(key),
      }).pipe(Effect.asVoid),

    get: (key) =>
      Effect.tryPromise({
        catch: (cause) => storageFailure("get", cause),
        try: async () => {
          const object = await bucket.get(key);

          if (object === null) {
            return Option.none();
          }

          const buffer = await object.arrayBuffer();

          return Option.some({
            body: new Uint8Array(buffer),
            contentType:
              object.httpMetadata?.contentType ?? "application/octet-stream",
          });
        },
      }),

    put: (key, body, contentType) =>
      Effect.tryPromise({
        catch: (cause) => storageFailure("put", cause),
        try: () =>
          bucket.put(key, body, {
            httpMetadata: { contentType },
          }),
      }).pipe(Effect.asVoid),
  });
};
