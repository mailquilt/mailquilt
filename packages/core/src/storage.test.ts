import { assert, describe, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import { InMemoryStorage, InMemoryStorageLive } from "./in-memory-storage.ts";
import { Storage, StorageUnconfigured } from "./storage.ts";

describe("Storage adapters", () => {
  it.effect("stores, retrieves, and deletes objects in memory", () =>
    Effect.gen(function* testInMemoryStorage() {
      const storage = yield* Storage;
      const inspect = yield* InMemoryStorage;
      assert.isTrue(storage.configured);
      const payload = new Uint8Array([1, 2, 3, 4]);

      yield* storage.put(
        "organizations/org_1/images/img_1",
        payload,
        "image/png"
      );
      payload[0] = 99;

      const found = yield* storage.get("organizations/org_1/images/img_1");
      assert.isTrue(Option.isSome(found));

      if (Option.isSome(found)) {
        assert.strictEqual(found.value.contentType, "image/png");
        assert.deepStrictEqual([...found.value.body], [1, 2, 3, 4]);
      }

      const missing = yield* storage.get("organizations/org_1/images/missing");
      assert.isTrue(Option.isNone(missing));

      const keys = yield* inspect.keys;
      assert.deepStrictEqual(keys, ["organizations/org_1/images/img_1"]);

      yield* storage.delete("organizations/org_1/images/img_1");
      yield* storage.delete("organizations/org_1/images/missing");

      const afterDelete = yield* storage.get(
        "organizations/org_1/images/img_1"
      );

      assert.isTrue(Option.isNone(afterDelete));
    }).pipe(Effect.provide(InMemoryStorageLive))
  );

  it.effect("fails cleanly when storage is unconfigured", () =>
    Effect.gen(function* testUnconfiguredStorage() {
      const storage = yield* Storage;
      assert.isFalse(storage.configured);

      const putError = yield* Effect.flip(
        storage.put("k", new Uint8Array([1]), "image/png")
      );

      assert.strictEqual(putError._tag, "StorageError");
      assert.strictEqual(putError.reason, "unconfigured");

      const getError = yield* Effect.flip(storage.get("k"));
      assert.strictEqual(getError.reason, "unconfigured");

      const deleteError = yield* Effect.flip(storage.delete("k"));
      assert.strictEqual(deleteError.reason, "unconfigured");
    }).pipe(Effect.provide(StorageUnconfigured))
  );
});
