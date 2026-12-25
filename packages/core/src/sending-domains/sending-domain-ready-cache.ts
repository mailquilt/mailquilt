import type { OrganizationId } from "@repo/domain";
import { Cause, Clock, Context, Deferred, Effect, Exit, Layer } from "effect";

const READY_DOMAIN_CACHE_TTL_MS = 60_000;

const MAX_READY_DOMAIN_CACHE_ENTRIES = 10_000;

type ReadyDomainInFlightOutcome =
  | { readonly kind: "ready" }
  | { readonly cause: Cause.Cause<unknown>; readonly kind: "cause" }
  | { readonly kind: "interrupted" };

/** Optional sizing and TTL settings for `SendingDomainReadyCache`. */
export interface SendingDomainReadyCacheOptions {
  readonly maxEntries?: number;
  readonly ttlMs?: number;
}

/**
 * Bounded LRU + single-flight readiness cache for Sending Domains, shared
 * across transactional and automation send checks within a process and
 * wrapped by Redis Pub/Sub invalidation when `REDIS_URL` is configured.
 */
export interface SendingDomainReadyCacheService {
  readonly checkOrLoad: <E, R>(
    organizationId: OrganizationId,
    domain: string,
    load: () => Effect.Effect<number, E, R>
  ) => Effect.Effect<void, E, R>;
  readonly clear: () => void;
  readonly invalidateDomain: (
    organizationId: OrganizationId,
    domain: string
  ) => void;
  readonly invalidateOrganization: (organizationId: OrganizationId) => void;
}

/** Port: cross-replica-invalidatable Sending Domain readiness cache. */
export class SendingDomainReadyCache extends Context.Service<
  SendingDomainReadyCache,
  SendingDomainReadyCacheService
>()("@repo/core/SendingDomainReadyCache") {}

const cacheKeyOf = (organizationId: string, domain: string) =>
  `${organizationId}:${domain.toLowerCase()}`;

/** Creates a fresh, isolated `SendingDomainReadyCacheService` instance. */
export const makeSendingDomainReadyCache = (
  options?: SendingDomainReadyCacheOptions
) => {
  const maxEntries = options?.maxEntries ?? MAX_READY_DOMAIN_CACHE_ENTRIES;
  const ttlMs = options?.ttlMs ?? READY_DOMAIN_CACHE_TTL_MS;
  const entries = new Map<string, number>();

  const inFlight = new Map<
    string,
    Deferred.Deferred<ReadyDomainInFlightOutcome>
  >();

  const setEntry = (key: string, expiresAtMs: number) => {
    if (entries.has(key)) {
      entries.delete(key);
    }

    while (entries.size >= maxEntries) {
      const oldestKey = entries.keys().next().value;

      if (oldestKey === undefined) {
        break;
      }

      entries.delete(oldestKey);
    }

    entries.set(key, expiresAtMs);
  };

  const checkOrLoad: SendingDomainReadyCacheService["checkOrLoad"] = <E, R>(
    organizationId: OrganizationId,
    domain: string,
    load: () => Effect.Effect<number, E, R>
  ) =>
    Effect.gen(function* checkOrLoadReadyDomain() {
      const key = cacheKeyOf(organizationId, domain);

      for (;;) {
        const nowMs = yield* Clock.currentTimeMillis;
        const cachedExpiresAt = entries.get(key);

        if (cachedExpiresAt !== undefined) {
          if (nowMs < cachedExpiresAt) {
            entries.delete(key);
            entries.set(key, cachedExpiresAt);

            return;
          }

          entries.delete(key);
        }

        const pending = inFlight.get(key);

        if (pending !== undefined) {
          const outcome = yield* Deferred.await(pending);

          if (outcome.kind === "ready") {
            return;
          }

          if (outcome.kind === "cause") {
            // SAFETY: `inFlight` is keyed by `(organizationId, domain)` where callers share the same `load` error contract.
            return yield* Effect.failCause(outcome.cause as Cause.Cause<E>);
          }

          continue;
        }

        const deferred = Deferred.makeUnsafe<ReadyDomainInFlightOutcome>();

        inFlight.set(key, deferred);

        yield* load().pipe(
          Effect.onExit((exit) =>
            Effect.gen(function* settleInFlight() {
              const stillCurrent = inFlight.get(key) === deferred;

              if (stillCurrent) {
                inFlight.delete(key);
              }

              if (Exit.isSuccess(exit)) {
                if (stillCurrent) {
                  const completedAtMs = yield* Clock.currentTimeMillis;

                  const expiresAtMs = Math.min(
                    completedAtMs + ttlMs,
                    exit.value
                  );

                  if (expiresAtMs > completedAtMs) {
                    setEntry(key, expiresAtMs);
                  }
                }

                Deferred.doneUnsafe(deferred, Exit.succeed({ kind: "ready" }));

                return;
              }

              if (Cause.hasInterruptsOnly(exit.cause)) {
                Deferred.doneUnsafe(
                  deferred,
                  Exit.succeed({ kind: "interrupted" })
                );

                return;
              }

              Deferred.doneUnsafe(
                deferred,
                Exit.succeed({ cause: exit.cause, kind: "cause" })
              );
            })
          ),
          Effect.asVoid
        );

        return;
      }
    });

  const invalidateDomain = (organizationId: OrganizationId, domain: string) => {
    const key = cacheKeyOf(organizationId, domain);

    entries.delete(key);
    inFlight.delete(key);
  };

  const invalidateOrganization = (organizationId: OrganizationId) => {
    const prefix = `${organizationId}:`;

    for (const key of entries.keys()) {
      if (key.startsWith(prefix)) {
        entries.delete(key);
      }
    }

    for (const key of inFlight.keys()) {
      if (key.startsWith(prefix)) {
        inFlight.delete(key);
      }
    }
  };

  const clear = () => {
    entries.clear();
    inFlight.clear();
  };

  return {
    checkOrLoad,
    clear,
    invalidateDomain,
    invalidateOrganization,
  } satisfies SendingDomainReadyCacheService;
};

/** Layer providing an isolated bounded TTL `SendingDomainReadyCache`. */
export const sendingDomainReadyCacheLayer = (
  options?: SendingDomainReadyCacheOptions
) =>
  Layer.sync(SendingDomainReadyCache, () =>
    makeSendingDomainReadyCache(options)
  );
