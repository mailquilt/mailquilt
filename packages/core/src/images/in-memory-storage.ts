import { Context, Effect, Layer, Option, Ref, Stream } from "effect";

import { Storage } from "./storage.ts";
import type { StoredObject, StoredObjectStream } from "./storage.ts";

/** Inspection handle for `InMemoryStorageLive` in tests. */
export class InMemoryStorage extends Context.Service<
  InMemoryStorage,
  {
    readonly keys: Effect.Effect<readonly string[]>;
    readonly get: (key: string) => Effect.Effect<Option.Option<StoredObject>>;
    readonly clear: Effect.Effect<void>;
  }
>()("@repo/core/testing/InMemoryStorage") {}

/** In-memory `Storage` adapter for unit and API tests. */
export const InMemoryStorageLive = Layer.effectContext(
  Effect.gen(function* inMemoryStorage() {
    const store = yield* Ref.make(new Map<string, StoredObject>());

    const getObject = (key: string) =>
      Ref.get(store).pipe(
        Effect.map((map) => Option.fromUndefinedOr(map.get(key)))
      );

    return Context.make(Storage, {
      backend: "s3",
      configured: true,
      delete: (key) =>
        Ref.update(store, (map) => {
          const next = new Map(map);
          next.delete(key);

          return next;
        }),
      get: getObject,
      getStream: (key) =>
        getObject(key).pipe(
          Effect.map(
            Option.map(
              (stored) =>
                ({
                  body: Stream.make(new Uint8Array(stored.body)),
                  contentLength: stored.body.byteLength,
                  contentType: stored.contentType,
                }) satisfies StoredObjectStream
            )
          )
        ),
      put: (key, body, contentType) =>
        Ref.update(store, (map) => {
          const next = new Map(map);
          next.set(key, { body: new Uint8Array(body), contentType });

          return next;
        }),
    }).pipe(
      Context.add(InMemoryStorage, {
        clear: Ref.set(store, new Map()),
        get: getObject,
        keys: Ref.get(store).pipe(Effect.map((map) => [...map.keys()])),
      })
    );
  })
);
