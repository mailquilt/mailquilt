import type { OrganizationId } from "@repo/domain";
import {
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  Exit,
  Layer,
  Option,
} from "effect";

import type { PublicSignupPage } from "./signup-forms.ts";

const DEFAULT_SIGNUP_PAGE_CACHE_MAX_ENTRIES = 10_000;
const DEFAULT_SIGNUP_PAGE_CACHE_TTL_MS = 20_000;
const DEFAULT_SIGNUP_PAGE_NOT_FOUND_TTL_MS = 15_000;

/** Optional sizing and TTL settings for `SignupPageCache`. */
export interface SignupPageCacheOptions {
  readonly maxEntries?: number;
  readonly notFoundTtlMs?: number;
  readonly ttlMs?: number;
}

type CacheEntry =
  | {
      readonly expiresAtMs: number;
      readonly kind: "found";
      readonly organizationId: OrganizationId;
      readonly page: PublicSignupPage;
      readonly slug: string;
    }
  | {
      readonly expiresAtMs: number;
      readonly kind: "not_found";
      readonly slug: string;
    };

type InFlightOutcome =
  | { readonly kind: "value"; readonly value: Option.Option<PublicSignupPage> }
  | { readonly kind: "cause"; readonly cause: Cause.Cause<never> }
  | { readonly kind: "interrupted" };

/**
 * Bounded short-TTL LRU cache (+ negative-404) with single-flight coalescing
 * and per-key invalidation for unsubmitted public signup pages
 * (`GET /subscribe/:slug`).
 */
export interface SignupPageCacheService {
  readonly clear: () => void;
  readonly getOrLoad: <R>(
    slug: string,
    load: () => Effect.Effect<Option.Option<PublicSignupPage>, never, R>,
    hostKey?: string
  ) => Effect.Effect<Option.Option<PublicSignupPage>, never, R>;
  readonly invalidateOrganization: (organizationId: OrganizationId) => void;
  readonly invalidateSlug: (slug: string) => void;
}

/** Port: bounded short-TTL LRU cache for unsubmitted public signup pages. */
export class SignupPageCache extends Context.Service<
  SignupPageCache,
  SignupPageCacheService
>()("@repo/core/SignupPageCache") {}

const normalizeSlug = (slug: string) => slug.trim().toLowerCase();

const normalizeHostKey = (hostKey?: string) => {
  const normalized = hostKey?.trim().toLowerCase() ?? "";

  return normalized === "" ? "default" : normalized;
};

const cacheKeyOf = (slug: string, hostKey?: string) =>
  `${normalizeHostKey(hostKey)}\0${normalizeSlug(slug)}`;

/** Creates a fresh, isolated `SignupPageCacheService` instance. */
export const makeSignupPageCache = (options?: SignupPageCacheOptions) => {
  const maxEntries = Math.max(
    0,
    options?.maxEntries ?? DEFAULT_SIGNUP_PAGE_CACHE_MAX_ENTRIES
  );

  const ttlMs = Math.max(0, options?.ttlMs ?? DEFAULT_SIGNUP_PAGE_CACHE_TTL_MS);

  const notFoundTtlMs = Math.max(
    0,
    options?.notFoundTtlMs ?? DEFAULT_SIGNUP_PAGE_NOT_FOUND_TTL_MS
  );

  const entries = new Map<string, CacheEntry>();
  const inFlight = new Map<string, Deferred.Deferred<InFlightOutcome>>();
  const orgInvalidatedAt = new Map<OrganizationId, number>();
  let orgInvalidationEpoch = 0;

  const setEntry = (key: string, entry: CacheEntry) => {
    if (maxEntries <= 0) {
      return;
    }

    if (entries.has(key)) {
      entries.delete(key);
    } else if (entries.size >= maxEntries) {
      const oldestKey = entries.keys().next().value;

      if (oldestKey !== undefined) {
        entries.delete(oldestKey);
      }
    }

    entries.set(key, entry);
  };

  const getOrLoad: SignupPageCacheService["getOrLoad"] = (
    slug,
    load,
    hostKey
  ) => {
    const normalizedSlug = normalizeSlug(slug);
    const key = cacheKeyOf(normalizedSlug, hostKey);

    if (maxEntries <= 0 || (ttlMs <= 0 && notFoundTtlMs <= 0)) {
      return load();
    }

    return Effect.gen(function* lookupOrLoadSignupPage() {
      const now = yield* Clock.currentTimeMillis;
      const existing = entries.get(key);

      if (existing !== undefined) {
        if (now < existing.expiresAtMs) {
          entries.delete(key);
          entries.set(key, existing);

          return existing.kind === "found"
            ? Option.some(existing.page)
            : Option.none<PublicSignupPage>();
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

        return yield* getOrLoad(slug, load, hostKey);
      }

      const deferred = Deferred.makeUnsafe<InFlightOutcome>();
      const startedEpoch = orgInvalidationEpoch;

      inFlight.set(key, deferred);

      return yield* load().pipe(
        Effect.onExit((exit) =>
          Effect.gen(function* finishInFlightSignupPage() {
            if (Exit.isSuccess(exit)) {
              const completedAt = yield* Clock.currentTimeMillis;
              const stillCurrent = inFlight.get(key) === deferred;

              if (stillCurrent) {
                inFlight.delete(key);

                if (Option.isSome(exit.value)) {
                  const orgId = exit.value.value.form.organizationId;
                  const invalidatedAt = orgInvalidatedAt.get(orgId) ?? 0;

                  if (ttlMs > 0 && invalidatedAt <= startedEpoch) {
                    setEntry(key, {
                      expiresAtMs: completedAt + ttlMs,
                      kind: "found",
                      organizationId: orgId,
                      page: exit.value.value,
                      slug: normalizedSlug,
                    });
                  }
                } else if (
                  notFoundTtlMs > 0 &&
                  orgInvalidationEpoch === startedEpoch
                ) {
                  setEntry(key, {
                    expiresAtMs: completedAt + notFoundTtlMs,
                    kind: "not_found",
                    slug: normalizedSlug,
                  });
                }
              }

              if (inFlight.size === 0) {
                orgInvalidatedAt.clear();
              }

              Deferred.doneUnsafe(
                deferred,
                Exit.succeed({ kind: "value", value: exit.value })
              );

              return;
            }

            if (inFlight.get(key) === deferred) {
              inFlight.delete(key);
            }

            if (inFlight.size === 0) {
              orgInvalidatedAt.clear();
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

  return {
    clear: () => {
      entries.clear();
      inFlight.clear();
      orgInvalidatedAt.clear();
    },
    getOrLoad,
    invalidateOrganization: (organizationId) => {
      for (const [key, entry] of entries) {
        if (
          entry.kind === "not_found" ||
          entry.organizationId === organizationId
        ) {
          entries.delete(key);
          inFlight.delete(key);
        }
      }

      if (inFlight.size > 0) {
        orgInvalidationEpoch += 1;
        orgInvalidatedAt.set(organizationId, orgInvalidationEpoch);
      }
    },
    invalidateSlug: (slug) => {
      const normalized = normalizeSlug(slug);
      const suffix = `\0${normalized}`;

      for (const [key, entry] of entries) {
        if (entry.slug === normalized) {
          entries.delete(key);
        }
      }

      for (const key of inFlight.keys()) {
        if (key.endsWith(suffix)) {
          inFlight.delete(key);
        }
      }

      if (inFlight.size === 0) {
        orgInvalidatedAt.clear();
      }
    },
  } satisfies SignupPageCacheService;
};

/** Layer providing an isolated bounded TTL `SignupPageCache`. */
export const signupPageCacheLayer = (options?: SignupPageCacheOptions) =>
  Layer.sync(SignupPageCache, () => makeSignupPageCache(options));
