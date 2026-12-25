import { ProviderConnections } from "@repo/core";
import type { ProviderConnectionId } from "@repo/domain";
import { DateTime, Duration, Effect, Layer, Option, Predicate } from "effect";

import {
  OptionalRedisClient,
  REDIS_COMMAND_TIMEOUT_MS,
  scrubRedisError,
} from "./redis.ts";
import type { RedisConnection, RedisEvalReply } from "./redis.ts";

export const SEND_SLOT_KEY_PREFIX = "mailquilt:send_slot:";

const SEND_SLOT_LUA = `
local stored = redis.call('GET', KEYS[1])
local nowMs = tonumber(ARGV[1])
local totalStepMs = tonumber(ARGV[2])
local firstSlotMs = nowMs
if stored then
  local storedNextAtMs = tonumber(stored)
  if storedNextAtMs and storedNextAtMs > nowMs then
    firstSlotMs = storedNextAtMs
  end
end
local newNextAtMs = firstSlotMs + totalStepMs
local ttlMs = math.max(60000, math.ceil((newNextAtMs - nowMs) + 60000))
redis.call('SET', KEYS[1], string.format('%.3f', newNextAtMs), 'PX', string.format('%.0f', ttlMs))
return string.format('%.3f', firstSlotMs)
`;

const parseFirstSlotMs = (reply: RedisEvalReply) => {
  if (Predicate.isNumber(reply)) {
    return Number.isFinite(reply) ? reply : null;
  }

  if (Predicate.isString(reply) && reply.trim() !== "") {
    const parsed = Number(reply);

    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
};

type SendSlotPort = Pick<
  typeof ProviderConnections.Service,
  "get" | "takeSendSlot" | "takeSendSlots"
>;

/**
 * Wraps `ProviderConnections` overriding ONLY `takeSendSlot` and
 * `takeSendSlots` with an atomic Redis Lua script matching Postgres `send_slots`
 * math (ADR 0018). Checks `underlying.get(id)` first so deleted or foreign
 * connections return `Option.none()` without mutating Redis. Any transient
 * Redis error or timeout logs a scrubbed warning and falls back seamlessly to
 * the underlying Postgres implementation.
 */
export const wrapProviderConnectionsWithRedisSendSlots = <
  T extends SendSlotPort,
>(
  underlying: T,
  connection: RedisConnection,
  options?: { readonly commandTimeoutMs?: number }
) => {
  const commandTimeoutMs =
    options?.commandTimeoutMs ?? REDIS_COMMAND_TIMEOUT_MS;

  const connectionExists = (id: ProviderConnectionId) =>
    underlying.get(id).pipe(
      Effect.as(true),
      Effect.catchTag("ProviderConnectionNotFound", () => Effect.succeed(false))
    );

  const leaseFirstSlot = (
    id: ProviderConnectionId,
    totalStepMs: number,
    now: DateTime.Utc
  ) => {
    const nowMs = DateTime.toEpochMillis(now);
    const safeStepMs = Math.max(0, totalStepMs);

    return Effect.tryPromise({
      catch: (cause) => cause,
      try: (signal) =>
        connection.evalSha(
          SEND_SLOT_LUA,
          {
            arguments: [String(nowMs), String(safeStepMs)],
            keys: [`${SEND_SLOT_KEY_PREFIX}${id}`],
          },
          signal
        ),
    }).pipe(
      Effect.timeoutOrElse({
        duration: Duration.millis(commandTimeoutMs),
        orElse: () =>
          Effect.fail(new Error("Redis send_slots command timed out")),
      }),
      Effect.flatMap((reply) => {
        const firstSlotMs = parseFirstSlotMs(reply);

        if (firstSlotMs === null) {
          return Effect.fail(new Error("Unexpected Redis send_slots reply"));
        }

        return Effect.succeed(DateTime.makeUnsafe(firstSlotMs));
      })
    );
  };

  return {
    ...underlying,

    takeSendSlot: (id, interval, now) =>
      connectionExists(id).pipe(
        Effect.flatMap((exists) => {
          if (!exists) {
            return Effect.succeed(Option.none<DateTime.Utc>());
          }

          return leaseFirstSlot(id, Duration.toMillis(interval), now).pipe(
            Effect.matchEffect({
              onFailure: (error) =>
                Effect.logWarning(
                  "Redis send_slots failed; falling back to Postgres send_slots"
                ).pipe(
                  Effect.annotateLogs({ reason: scrubRedisError(error) }),
                  Effect.andThen(underlying.takeSendSlot(id, interval, now))
                ),
              onSuccess: (slot) => Effect.succeed(Option.some(slot)),
            })
          );
        })
      ),

    takeSendSlots: (id, interval, count, now) =>
      connectionExists(id).pipe(
        Effect.flatMap((exists) => {
          if (!exists) {
            return Effect.succeed(Option.none());
          }

          const leasedCount = Math.max(1, Math.trunc(count));
          const totalStepMs = Duration.toMillis(interval) * leasedCount;

          return leaseFirstSlot(id, totalStepMs, now).pipe(
            Effect.matchEffect({
              onFailure: (error) =>
                Effect.logWarning(
                  "Redis send_slots failed; falling back to Postgres send_slots"
                ).pipe(
                  Effect.annotateLogs({ reason: scrubRedisError(error) }),
                  Effect.andThen(
                    underlying.takeSendSlots(id, interval, count, now)
                  )
                ),
              onSuccess: (firstSlot) =>
                Effect.succeed(Option.some({ count: leasedCount, firstSlot })),
            })
          );
        })
      ),
  } satisfies SendSlotPort & T;
};

/**
 * Layer overriding `ProviderConnections.takeSendSlot` and `takeSendSlots` with
 * Redis when `OptionalRedisClient` is present; passes through unchanged when unset.
 */
export const SendSlotsRedisOverrideLive = Layer.effect(
  ProviderConnections,
  Effect.gen(function* overrideSendSlotsWithRedis() {
    const underlying = yield* ProviderConnections;
    const maybeRedis = yield* OptionalRedisClient;

    if (Option.isNone(maybeRedis)) {
      return underlying;
    }

    return wrapProviderConnectionsWithRedisSendSlots(
      underlying,
      maybeRedis.value
    );
  })
);
