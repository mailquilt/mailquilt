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
const DEFAULT_SIGNUP_PAGE_NOT_FOUND_MAX_ENTRIES = 2048;
const DEFAULT_SIGNUP_PAGE_CACHE_TTL_MS = 20_000;
const DEFAULT_SIGNUP_PAGE_NOT_FOUND_TTL_MS = 15_000;

/** Optional sizing and TTL settings for `SignupPageCache`. */
export interface SignupPageCacheOptions {
  readonly maxEntries?: number;
  readonly maxNotFoundEntries?: number;
  readonly notFoundTtlMs?: number;
  readonly ttlMs?: number;
}

interface FoundCacheEntry {
  readonly expiresAtMs: number;
  readonly organizationId: OrganizationId;
  readonly page: PublicSignupPage;
  readonly slug: string;
}

interface NotFoundCacheEntry {
  readonly expiresAtMs: number;
  readonly slug: string;
}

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
  /**
   * Returns a fresh cached result without invoking a backend loader:
   * `Option.none()` on a miss, `Option.some(Option.some(page))` on a positive
   * hit, or `Option.some(Option.none())` on a cached 404.
   */
  readonly getCached?: (
    slug: string,
    hostKey?: string
  ) => Effect.Effect<Option.Option<Option.Option<PublicSignupPage>>>;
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

  const maxNotFoundEntries = Math.max(
    0,
    options?.maxNotFoundEntries ??
      (maxEntries === 0 ? 0 : DEFAULT_SIGNUP_PAGE_NOT_FOUND_MAX_ENTRIES)
  );

  const ttlMs = Math.max(0, options?.ttlMs ?? DEFAULT_SIGNUP_PAGE_CACHE_TTL_MS);

  const notFoundTtlMs = Math.max(
    0,
    options?.notFoundTtlMs ?? DEFAULT_SIGNUP_PAGE_NOT_FOUND_TTL_MS
  );

  const foundEntries = new Map<string, FoundCacheEntry>();
  const notFoundEntries = new Map<string, NotFoundCacheEntry>();
  const inFlight = new Map<string, Deferred.Deferred<InFlightOutcome>>();
  const orgInvalidatedAt = new Map<OrganizationId, number>();
  let orgInvalidationEpoch = 0;

  const setFoundEntry = (key: string, entry: FoundCacheEntry) => {
    if (maxEntries <= 0) {
      return;
    }

    notFoundEntries.delete(key);

    if (foundEntries.has(key)) {
      foundEntries.delete(key);
    } else if (foundEntries.size >= maxEntries) {
      const oldestKey = foundEntries.keys().next().value;

      if (oldestKey !== undefined) {
        foundEntries.delete(oldestKey);
      }
    }

    foundEntries.set(key, entry);
  };

  const setNotFoundEntry = (key: string, entry: NotFoundCacheEntry) => {
    if (maxNotFoundEntries <= 0) {
      return;
    }

    foundEntries.delete(key);

    if (notFoundEntries.has(key)) {
      notFoundEntries.delete(key);
    } else if (notFoundEntries.size >= maxNotFoundEntries) {
      const oldestKey = notFoundEntries.keys().next().value;

      if (oldestKey !== undefined) {
        notFoundEntries.delete(oldestKey);
      }
    }

    notFoundEntries.set(key, entry);
  };

  const lookupFreshEntry = (key: string, now: number) => {
    const existingFound = foundEntries.get(key);

    if (existingFound !== undefined) {
      if (now < existingFound.expiresAtMs) {
        foundEntries.delete(key);
        foundEntries.set(key, existingFound);

        return Option.some(Option.some(existingFound.page));
      }

      foundEntries.delete(key);
    }

    const existingNotFound = notFoundEntries.get(key);

    if (existingNotFound !== undefined) {
      if (now < existingNotFound.expiresAtMs) {
        notFoundEntries.delete(key);
        notFoundEntries.set(key, existingNotFound);

        return Option.some(Option.none<PublicSignupPage>());
      }

      notFoundEntries.delete(key);
    }

    return Option.none<Option.Option<PublicSignupPage>>();
  };

  const getCached: NonNullable<SignupPageCacheService["getCached"]> = (
    slug,
    hostKey
  ) => {
    if (
      (maxEntries <= 0 || ttlMs <= 0) &&
      (maxNotFoundEntries <= 0 || notFoundTtlMs <= 0)
    ) {
      return Effect.succeed(Option.none<Option.Option<PublicSignupPage>>());
    }

    const key = cacheKeyOf(normalizeSlug(slug), hostKey);

    return Clock.currentTimeMillis.pipe(
      Effect.map((now) => lookupFreshEntry(key, now))
    );
  };

  const getOrLoad: SignupPageCacheService["getOrLoad"] = (
    slug,
    load,
    hostKey
  ) => {
    const normalizedSlug = normalizeSlug(slug);
    const key = cacheKeyOf(normalizedSlug, hostKey);

    if (
      (maxEntries <= 0 || ttlMs <= 0) &&
      (maxNotFoundEntries <= 0 || notFoundTtlMs <= 0)
    ) {
      return load();
    }

    return Effect.gen(function* lookupOrLoadSignupPage() {
      const now = yield* Clock.currentTimeMillis;
      const fresh = lookupFreshEntry(key, now);

      if (Option.isSome(fresh)) {
        return fresh.value;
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
                    setFoundEntry(key, {
                      expiresAtMs: completedAt + ttlMs,
                      organizationId: orgId,
                      page: exit.value.value,
                      slug: normalizedSlug,
                    });
                  }
                } else if (
                  notFoundTtlMs > 0 &&
                  orgInvalidationEpoch === startedEpoch
                ) {
                  setNotFoundEntry(key, {
                    expiresAtMs: completedAt + notFoundTtlMs,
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
      foundEntries.clear();
      notFoundEntries.clear();
      inFlight.clear();
      orgInvalidatedAt.clear();
    },
    getCached,
    getOrLoad,
    invalidateOrganization: (organizationId) => {
      for (const key of notFoundEntries.keys()) {
        notFoundEntries.delete(key);
        inFlight.delete(key);
      }

      for (const [key, entry] of foundEntries) {
        if (entry.organizationId === organizationId) {
          foundEntries.delete(key);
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

      for (const [key, entry] of foundEntries) {
        if (entry.slug === normalized) {
          foundEntries.delete(key);
        }
      }

      for (const [key, entry] of notFoundEntries) {
        if (entry.slug === normalized) {
          notFoundEntries.delete(key);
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
