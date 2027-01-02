import type { OrganizationId } from "@repo/domain";
import { Cause, Clock, Context, Deferred, Effect, Exit, Layer } from "effect";
import type { DateTime, Option } from "effect";

import type { PublicPagesDomainHostLookup } from "../organizations/organizations.ts";
import { normalizeDnsHostname } from "./tracking-domain-config.ts";

const DEFAULT_ORG_CACHE_MAX_ENTRIES = 10_000;
const DEFAULT_ORG_CACHE_TTL_MS = 15_000;
const DEFAULT_TLS_ALLOW_CACHE_MAX_ENTRIES = 4096;
const DEFAULT_TLS_ALLOW_CACHE_TTL_MS = 15_000;

/** An Organization's Tracking Domain hostname and verification timestamp. */
export interface OrganizationTrackingDomainState {
  readonly domain: string | null;
  readonly verifiedAt: DateTime.Utc | null;
}

/** Optional sizing and TTL configuration for `TrackingDomainCache`. */
export interface TrackingDomainCacheOptions {
  readonly maxOrgEntries?: number;
  readonly maxTlsAllowEntries?: number;
  readonly orgTtlMs?: number;
  readonly tlsAllowTtlMs?: number;
}

/** Snapshot of all currently verified, active custom Tracking Domains for TLS-allow checks. */
export interface TlsAllowSnapshot {
  readonly complete: boolean;
  readonly domains: ReadonlySet<string>;
}

/** Snapshot of configured `public_pages_domain` hostnames for zero-SQL host routing. */
export interface PublicPagesDomainSnapshot {
  readonly complete: boolean;
  readonly hosts: ReadonlyMap<string, PublicPagesDomainHostLookup>;
}

interface CacheEntry<V> {
  readonly expiresAtMs: number;
  readonly value: V;
}

type InFlightOutcome<V> =
  | { readonly kind: "value"; readonly value: V }
  | { readonly kind: "cause"; readonly cause: Cause.Cause<never> }
  | { readonly kind: "interrupted" };

interface TtlLruCache<K, V> {
  readonly clear: () => void;
  readonly evict: (key: K) => void;
  readonly getOrLoad: <R>(
    key: K,
    load: () => Effect.Effect<V, never, R>
  ) => Effect.Effect<V, never, R>;
}

const makeTtlLruCache = <K, V>(maxEntries: number, ttlMs: number) => {
  const entries = new Map<K, CacheEntry<V>>();
  const inFlight = new Map<K, Deferred.Deferred<InFlightOutcome<V>>>();

  const setEntry = (key: K, value: V, expiresAtMs: number) => {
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

    entries.set(key, { expiresAtMs, value });
  };

  const getOrLoad: TtlLruCache<K, V>["getOrLoad"] = (key, load) => {
    if (maxEntries <= 0 || ttlMs <= 0) {
      return load();
    }

    return Effect.gen(function* lookupOrLoad() {
      const now = yield* Clock.currentTimeMillis;
      const existing = entries.get(key);

      if (existing !== undefined) {
        if (now < existing.expiresAtMs) {
          entries.delete(key);
          entries.set(key, existing);

          return existing.value;
        }

        entries.delete(key);
      }

      const pending = inFlight.get(key);

      if (pending !== undefined) {
        const outcome = yield* Deferred.await(pending);

        if (outcome.kind === "value") {
          return outcome.value;
        }

        if (outcome.kind === "cause") {
          return yield* Effect.failCause(outcome.cause);
        }

        return yield* getOrLoad(key, load);
      }

      const deferred = Deferred.makeUnsafe<InFlightOutcome<V>>();

      inFlight.set(key, deferred);

      return yield* load().pipe(
        Effect.onExit((exit) =>
          Effect.gen(function* finishInFlight() {
            const stillCurrent = inFlight.get(key) === deferred;

            if (stillCurrent) {
              inFlight.delete(key);
            }

            if (Exit.isSuccess(exit)) {
              if (stillCurrent) {
                const completedAt = yield* Clock.currentTimeMillis;

                setEntry(key, exit.value, completedAt + ttlMs);
              }

              Deferred.doneUnsafe(
                deferred,
                Exit.succeed({ kind: "value", value: exit.value })
              );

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
        )
      );
    });
  };

  const evict = (key: K) => {
    entries.delete(key);
    inFlight.delete(key);
  };

  const clear = () => {
    entries.clear();
    inFlight.clear();
  };

  return { clear, evict, getOrLoad };
};

/**
 * Bounded per-instance LRU TTL cache with single-flight coalescing for
 * Organization tracking-domain lookups (`/t/o`, `/t/c`) and reverse-proxy
 * TLS-allow checks (`/api/internal/tls-allow`).
 */
export interface TrackingDomainCacheService {
  readonly clear: () => void;
  readonly getOrLoadOrgTrackingDomain: <R>(
    organizationId: OrganizationId,
    load: () => Effect.Effect<
      Option.Option<OrganizationTrackingDomainState>,
      never,
      R
    >
  ) => Effect.Effect<Option.Option<OrganizationTrackingDomainState>, never, R>;
  readonly getOrLoadPublicPagesDomainHost?: <R>(
    hostname: string,
    load: () => Effect.Effect<PublicPagesDomainHostLookup, never, R>
  ) => Effect.Effect<PublicPagesDomainHostLookup, never, R>;
  readonly getOrLoadPublicPagesDomainSnapshot?: <R>(
    load: () => Effect.Effect<PublicPagesDomainSnapshot, never, R>
  ) => Effect.Effect<PublicPagesDomainSnapshot, never, R>;
  readonly getOrLoadTlsAllowed: <R>(
    hostname: string,
    load: () => Effect.Effect<boolean, never, R>
  ) => Effect.Effect<boolean, never, R>;
  readonly getOrLoadTlsAllowedSnapshot: <R>(
    load: () => Effect.Effect<TlsAllowSnapshot, never, R>
  ) => Effect.Effect<TlsAllowSnapshot, never, R>;
  readonly invalidateHost: (hostname: string) => void;
  readonly invalidateOrganization: (organizationId: OrganizationId) => void;
}

/**
 * Port: short-TTL bounded per-instance cache for tracking host validation and
 * `/api/internal/tls-allow` snapshot + fallback lookups.
 */
export class TrackingDomainCache extends Context.Service<
  TrackingDomainCache,
  TrackingDomainCacheService
>()("@repo/core/TrackingDomainCache") {}

/** Creates a fresh, isolated `TrackingDomainCacheService` instance. */
export const makeTrackingDomainCache = (
  options?: TrackingDomainCacheOptions
) => {
  const maxOrgEntries = Math.max(
    0,
    options?.maxOrgEntries ?? DEFAULT_ORG_CACHE_MAX_ENTRIES
  );

  const orgTtlMs = Math.max(0, options?.orgTtlMs ?? DEFAULT_ORG_CACHE_TTL_MS);

  const maxTlsAllowEntries = Math.max(
    0,
    options?.maxTlsAllowEntries ?? DEFAULT_TLS_ALLOW_CACHE_MAX_ENTRIES
  );

  const tlsAllowTtlMs = Math.max(
    0,
    options?.tlsAllowTtlMs ?? DEFAULT_TLS_ALLOW_CACHE_TTL_MS
  );

  const orgCache = makeTtlLruCache<
    OrganizationId,
    Option.Option<OrganizationTrackingDomainState>
  >(maxOrgEntries, orgTtlMs);

  const tlsAllowCache = makeTtlLruCache<string, boolean>(
    maxTlsAllowEntries,
    tlsAllowTtlMs
  );

  const tlsAllowSnapshotCache = makeTtlLruCache<"snapshot", TlsAllowSnapshot>(
    1,
    tlsAllowTtlMs
  );

  const publicPagesHostCache = makeTtlLruCache<
    string,
    PublicPagesDomainHostLookup
  >(maxTlsAllowEntries, tlsAllowTtlMs);

  const publicPagesSnapshotCache = makeTtlLruCache<
    "snapshot",
    PublicPagesDomainSnapshot
  >(1, tlsAllowTtlMs);

  return {
    clear: () => {
      orgCache.clear();
      tlsAllowCache.clear();
      tlsAllowSnapshotCache.clear();
      publicPagesHostCache.clear();
      publicPagesSnapshotCache.clear();
    },
    getOrLoadOrgTrackingDomain: (organizationId, load) =>
      orgCache.getOrLoad(organizationId, load),
    getOrLoadPublicPagesDomainHost: (hostname, load) =>
      publicPagesHostCache.getOrLoad(normalizeDnsHostname(hostname), load),
    getOrLoadPublicPagesDomainSnapshot: (load) =>
      publicPagesSnapshotCache.getOrLoad("snapshot", load),
    getOrLoadTlsAllowed: (hostname, load) =>
      tlsAllowCache.getOrLoad(hostname, load),
    getOrLoadTlsAllowedSnapshot: (load) =>
      tlsAllowSnapshotCache.getOrLoad("snapshot", load),
    invalidateHost: (hostname) => {
      const normalized = normalizeDnsHostname(hostname);

      tlsAllowCache.evict(normalized);
      publicPagesHostCache.evict(normalized);
      tlsAllowSnapshotCache.clear();
      publicPagesSnapshotCache.clear();
    },
    invalidateOrganization: (organizationId) => {
      orgCache.evict(organizationId);
      tlsAllowCache.clear();
      tlsAllowSnapshotCache.clear();
      publicPagesHostCache.clear();
      publicPagesSnapshotCache.clear();
    },
  } satisfies TrackingDomainCacheService;
};

/** Layer providing an isolated bounded TTL `TrackingDomainCache`. */
export const trackingDomainCacheLayer = (
  options?: TrackingDomainCacheOptions
) => Layer.sync(TrackingDomainCache, () => makeTrackingDomainCache(options));
