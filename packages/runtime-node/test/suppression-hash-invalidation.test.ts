import { assert, describe, it } from "@effect/vitest";
import { OrganizationIdSchema } from "@repo/domain";
import type { OrganizationId } from "@repo/domain";
import { Effect } from "effect";

import {
  makeRedisSuppressionHashKeyInvalidation,
  SUPPRESSION_HASH_KEY_CACHE_EVICT_CHANNEL,
} from "../src/cache-invalidation-redis.ts";
import type { RedisConnection } from "../src/redis.ts";

const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn09a");

describe(makeRedisSuppressionHashKeyInvalidation, () => {
  it.effect(
    "publishes local evictions, suppresses self-origin echoes, and evicts remote replica messages",
    () =>
      Effect.scoped(
        Effect.gen(function* testSuppressionKeyPubSub() {
          const listeners = new Map<
            string,
            (message: string, channel: string) => void
          >();

          const published: {
            readonly channel: string;
            readonly value: string;
          }[] = [];

          const connection: RedisConnection = {
            eval: () => Promise.resolve(0),
            evalSha: () => Promise.resolve(0),
            openSubscriber: () =>
              Effect.succeed({
                close: () => Promise.resolve(),
                subscribe: (channel, handler) => {
                  listeners.set(channel, handler);

                  return Promise.resolve();
                },
              }),
            publish: (channel, value) => {
              published.push({ channel, value });

              return Promise.resolve(1);
            },
          };

          const evicted: OrganizationId[] = [];

          const hooks = yield* makeRedisSuppressionHashKeyInvalidation(
            connection,
            {
              originId: "replica-a",
            }
          );

          yield* hooks.registerRemoteEvictor((orgId) => {
            evicted.push(orgId);
          });

          const listener = listeners.get(
            SUPPRESSION_HASH_KEY_CACHE_EVICT_CHANNEL
          );

          assert.isDefined(listener);

          hooks.onEvictOrganization(ORG_A);
          yield* Effect.yieldNow;

          assert.lengthOf(published, 1);
          assert.strictEqual(
            published[0]?.channel,
            SUPPRESSION_HASH_KEY_CACHE_EVICT_CHANNEL
          );
          assert.deepStrictEqual(JSON.parse(published[0]?.value ?? "{}"), {
            organizationId: ORG_A,
            originId: "replica-a",
          });

          listener?.(
            JSON.stringify({ organizationId: ORG_A, originId: "replica-a" }),
            SUPPRESSION_HASH_KEY_CACHE_EVICT_CHANNEL
          );
          assert.deepStrictEqual(evicted, []);

          listener?.(
            JSON.stringify({ organizationId: ORG_A, originId: "replica-b" }),
            SUPPRESSION_HASH_KEY_CACHE_EVICT_CHANNEL
          );
          assert.deepStrictEqual(evicted, [ORG_A]);

          listener?.(
            "not-valid-json",
            SUPPRESSION_HASH_KEY_CACHE_EVICT_CHANNEL
          );
          assert.deepStrictEqual(evicted, [ORG_A]);
        })
      )
  );
});
