import type { AddressCheckSettings, AddressFlag } from "@repo/domain";
import {
  AddressBlocked,
  addressBlockedDetail,
  isDisposableDomain,
  isRoleAddress,
  splitEmailAddress,
} from "@repo/domain";
import { Cause, Clock, Deferred, Duration, Effect, Exit, Option } from "effect";
import { Dns } from "effect/net";

/** Write path running Mailquilt's built-in address checks. */
export type AddressCheckSource = "api" | "import" | "signup";

/** Result of evaluating an email address against an Organization's policy. */
export type AddressCheckOutcome =
  | { readonly flags: readonly AddressFlag[]; readonly status: "allowed" }
  | { readonly reason: AddressFlag; readonly status: "blocked" };

/** Optional overrides for `checkDomainMx`. */
export interface CheckDomainMxOptions {
  /** Optional wall-clock DNS budget in milliseconds; fails open on expiry and caches briefly. */
  readonly budgetMs?: number | undefined;
}

// WARNING: RFC 7505 defines an MX record with target "." as a null MX meaning the domain explicitly accepts no mail; senders must not fall back to A/AAAA.
const NULL_MX = ".";

const TRAILING_DOT = /\.$/u;

const MX_BATCH_CONCURRENCY = 8;

const MX_CACHE_TTL_MS = 10 * 60 * 1000;

const MX_TIMEOUT_CACHE_TTL_MS = 30_000;

const SIGNUP_MX_BUDGET_MS = 2500;

const IMPORT_MX_DOMAIN_BUDGET_MS = 2500;

const IMPORT_MX_BATCH_BUDGET_MS = 10_000;

const MX_CACHE_MAX_ENTRIES = 10_000;

const FLAG_ORDER: readonly AddressFlag[] = ["disposable", "no_mx", "role"];

interface MxCacheEntry {
  readonly expiresAt: number;
  readonly reachable: boolean;
}

interface DomainMxCache {
  readonly get: (domain: string, nowMs: number) => boolean | undefined;
  readonly set: (
    domain: string,
    reachable: boolean,
    nowMs: number,
    overrideTtlMs?: number
  ) => void;
  readonly delete: (domain: string) => void;
  readonly size: () => number;
}

type InFlightMxOutcome =
  | { readonly kind: "value"; readonly reachable: boolean }
  | { readonly cause: Cause.Cause<never>; readonly kind: "cause" }
  | { readonly kind: "interrupted" };

interface DnsMxState {
  readonly cache: DomainMxCache;
  readonly inFlight: Map<string, Deferred.Deferred<InFlightMxOutcome>>;
}

/** Creates a bounded TTL LRU cache for domain MX lookups. */
export const makeDomainMxCache = (options?: {
  readonly maxEntries?: number;
  readonly ttlMs?: number;
}) => {
  const maxEntries = Math.max(1, options?.maxEntries ?? MX_CACHE_MAX_ENTRIES);
  const ttlMs = Math.max(0, options?.ttlMs ?? MX_CACHE_TTL_MS);
  const entries = new Map<string, MxCacheEntry>();

  const get = (domain: string, nowMs: number) => {
    const entry = entries.get(domain);

    if (entry === undefined) {
      return;
    }

    if (nowMs >= entry.expiresAt) {
      entries.delete(domain);

      return;
    }

    entries.delete(domain);
    entries.set(domain, entry);

    return entry.reachable;
  };

  const set = (
    domain: string,
    reachable: boolean,
    nowMs: number,
    overrideTtlMs?: number
  ) => {
    const effectiveTtlMs = Math.max(0, overrideTtlMs ?? ttlMs);

    if (entries.has(domain)) {
      entries.delete(domain);
    } else if (entries.size >= maxEntries) {
      const oldestKey = entries.keys().next().value;

      if (oldestKey !== undefined) {
        entries.delete(oldestKey);
      }
    }

    entries.set(domain, {
      expiresAt: nowMs + effectiveTtlMs,
      reachable,
    });
  };

  return {
    delete: (domain) => {
      entries.delete(domain);
    },
    get,
    set,
    size: () => entries.size,
  } satisfies DomainMxCache;
};

const mxStateByDns = new WeakMap<Dns.Dns["Service"], DnsMxState>();

const getDnsMxState = (dns: Dns.Dns["Service"]) => {
  const existing = mxStateByDns.get(dns);

  if (existing !== undefined) {
    return existing;
  }

  const created: DnsMxState = {
    cache: makeDomainMxCache(),
    inFlight: new Map(),
  };

  mxStateByDns.set(dns, created);

  return created;
};

/** Invalidates a single domain in the `Dns`-scoped MX cache (used by `ScriptedDnsLive`). */
export const invalidateDomainMxCache = (
  dns: Dns.Dns["Service"],
  domain: string
) => {
  const state = mxStateByDns.get(dns);

  if (state === undefined) {
    return;
  }

  const normalized = normalizeDomain(domain);

  state.cache.delete(normalized);
  state.inFlight.delete(normalized);
};

const normalizeDomain = (domain: string) =>
  domain.trim().toLowerCase().replace(TRAILING_DOT, "");

const isTransientDnsError = (error: Dns.DnsError) =>
  error.reason !== "NotFound" && error.reason !== "BadName";

const logDnsFailOpen = (recordType: "A" | "AAAA" | "MX", reason: string) =>
  Effect.logWarning("Address MX check failed open after transient DNS error", {
    reason,
    recordType,
  });

type CachePersistence = "definite" | "timeout" | "none";

type MxStepResult =
  | {
      readonly cachePersistence: CachePersistence;
      readonly hasMailHost: boolean;
      readonly kind: "definite";
    }
  | { readonly kind: "fallback" };

const mapMxRecords = (records: readonly Dns.Mx[]) => {
  if (records.length === 0) {
    return { kind: "fallback" } as const satisfies MxStepResult;
  }

  const hasMailHost = records.some(
    (record) => record.exchange !== NULL_MX && record.exchange !== ""
  );

  return {
    cachePersistence: "definite",
    hasMailHost,
    kind: "definite",
  } as const satisfies MxStepResult;
};

const handleMxDnsError = (error: Dns.DnsError) => {
  if (error.reason === "NotFound") {
    return Effect.succeed<MxStepResult>({ kind: "fallback" });
  }

  if (error.reason === "BadName") {
    return Effect.succeed<MxStepResult>({
      cachePersistence: "definite",
      hasMailHost: false,
      kind: "definite",
    });
  }

  return logDnsFailOpen("MX", error.reason).pipe(
    Effect.as<MxStepResult>({
      cachePersistence: error.reason === "Timeout" ? "timeout" : "none",
      hasMailHost: true,
      kind: "definite",
    })
  );
};

const resolveMxStep = (dns: Dns.Dns["Service"], domain: string) =>
  dns
    .resolve(domain, "MX")
    .pipe(
      Effect.map(mapMxRecords),
      Effect.catchTag("DnsError", handleMxDnsError)
    );

interface FallbackStepResult {
  readonly cachePersistence: CachePersistence;
  readonly hasRecord: boolean;
}

const handleFallbackDnsError =
  (recordType: "A" | "AAAA") => (error: Dns.DnsError) => {
    if (!isTransientDnsError(error)) {
      return Effect.succeed<FallbackStepResult>({
        cachePersistence: "definite",
        hasRecord: false,
      });
    }

    return logDnsFailOpen(recordType, error.reason).pipe(
      Effect.as<FallbackStepResult>({
        cachePersistence: error.reason === "Timeout" ? "timeout" : "none",
        hasRecord: true,
      })
    );
  };

const resolveAddressFallback = (
  dns: Dns.Dns["Service"],
  domain: string,
  recordType: "A" | "AAAA"
) =>
  dns.resolve(domain, recordType).pipe(
    Effect.map(
      (records) =>
        ({
          cachePersistence: "definite",
          hasRecord: records.length > 0,
        }) satisfies FallbackStepResult
    ),
    Effect.catchTag("DnsError", handleFallbackDnsError(recordType))
  );

const performDomainMxLookup = (dns: Dns.Dns["Service"], normalized: string) =>
  Effect.gen(function* runDomainMxLookup() {
    const mxResult = yield* resolveMxStep(dns, normalized);

    if (mxResult.kind === "definite") {
      return {
        cachePersistence: mxResult.cachePersistence,
        reachable: mxResult.hasMailHost,
      };
    }

    const [aResult, aaaaResult] = yield* Effect.all(
      [
        resolveAddressFallback(dns, normalized, "A"),
        resolveAddressFallback(dns, normalized, "AAAA"),
      ],
      { concurrency: 2 }
    );

    if (aResult.hasRecord || aaaaResult.hasRecord) {
      const definitePositive =
        (aResult.hasRecord && aResult.cachePersistence === "definite") ||
        (aaaaResult.hasRecord && aaaaResult.cachePersistence === "definite");

      if (definitePositive) {
        return {
          cachePersistence: "definite" as const,
          reachable: true,
        };
      }

      const timedOut =
        aResult.cachePersistence === "timeout" ||
        aaaaResult.cachePersistence === "timeout";

      return {
        cachePersistence: timedOut ? ("timeout" as const) : ("none" as const),
        reachable: true,
      };
    }

    return {
      cachePersistence: "definite" as const,
      reachable: false,
    };
  });

/**
 * Checks whether `domain` can receive mail via DNS MX lookup with parallel
 * RFC 5321 A/AAAA fallback (respecting RFC 7505 null MX `.`). Never probes
 * SMTP port 25, coalesces concurrent lookups per domain via single-flight,
 * supports an optional `budgetMs` ceiling, and fails open on transient DNS
 * timeouts / SERVFAIL (caching timeout fail-opens for 30s so tarpit domains
 * cannot pin fibers). Definite results are cached per `Dns` service instance
 * in a bounded 10-minute TTL LRU cache (and in `cache` when supplied).
 */
export const checkDomainMx = (
  domain: string,
  cache?: Map<string, boolean>,
  options?: CheckDomainMxOptions
) =>
  Effect.gen(function* checkMxForDomain() {
    const normalized = normalizeDomain(domain);

    if (normalized.length === 0) {
      return false;
    }

    const batchCached = cache?.get(normalized);

    if (batchCached !== undefined) {
      return batchCached;
    }

    const dns = yield* Dns.Dns;
    const { cache: dnsCache, inFlight } = getDnsMxState(dns);

    const budgetMs =
      options?.budgetMs !== undefined && options.budgetMs > 0
        ? options.budgetMs
        : undefined;

    for (;;) {
      const nowMs = yield* Clock.currentTimeMillis;
      const ttlCached = dnsCache.get(normalized, nowMs);

      if (ttlCached !== undefined) {
        cache?.set(normalized, ttlCached);

        return ttlCached;
      }

      const pending = inFlight.get(normalized);

      if (pending !== undefined) {
        const awaited =
          budgetMs === undefined
            ? yield* Deferred.await(pending).pipe(Effect.map(Option.some))
            : yield* Deferred.await(pending).pipe(
                Effect.timeoutOption(Duration.millis(budgetMs))
              );

        if (Option.isNone(awaited)) {
          yield* Effect.logWarning(
            "Address MX check exceeded lookup budget while awaiting single-flight; failing open",
            { budgetMs }
          );

          const timedOutAt = yield* Clock.currentTimeMillis;

          if (dnsCache.get(normalized, timedOutAt) === undefined) {
            dnsCache.set(normalized, true, timedOutAt, MX_TIMEOUT_CACHE_TTL_MS);
          }

          cache?.set(normalized, true);

          return true;
        }

        const outcome = awaited.value;

        if (outcome.kind === "value") {
          cache?.set(normalized, outcome.reachable);

          return outcome.reachable;
        }

        if (outcome.kind === "cause") {
          return yield* Effect.failCause(outcome.cause);
        }

        continue;
      }

      const deferred = Deferred.makeUnsafe<InFlightMxOutcome>();

      inFlight.set(normalized, deferred);

      const lookupEffect =
        budgetMs === undefined
          ? performDomainMxLookup(dns, normalized)
          : performDomainMxLookup(dns, normalized).pipe(
              Effect.timeoutOption(Duration.millis(budgetMs)),
              Effect.flatMap((result) =>
                Option.isSome(result)
                  ? Effect.succeed(result.value)
                  : Effect.logWarning(
                      "Address MX check exceeded lookup budget; failing open",
                      { budgetMs }
                    ).pipe(
                      Effect.as({
                        cachePersistence: "timeout" as const,
                        reachable: true,
                      })
                    )
              )
            );

      const resolved = yield* lookupEffect.pipe(
        Effect.onExit((exit) =>
          Effect.gen(function* finishInFlightMx() {
            const stillCurrent = inFlight.get(normalized) === deferred;

            if (stillCurrent) {
              inFlight.delete(normalized);
            }

            if (Exit.isSuccess(exit)) {
              if (stillCurrent) {
                const completedAt = yield* Clock.currentTimeMillis;

                if (exit.value.cachePersistence === "definite") {
                  dnsCache.set(normalized, exit.value.reachable, completedAt);
                } else if (exit.value.cachePersistence === "timeout") {
                  dnsCache.set(
                    normalized,
                    exit.value.reachable,
                    completedAt,
                    MX_TIMEOUT_CACHE_TTL_MS
                  );
                }
              }

              Deferred.doneUnsafe(
                deferred,
                Exit.succeed({
                  kind: "value",
                  reachable: exit.value.reachable,
                })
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

      cache?.set(normalized, resolved.reachable);

      return resolved.reachable;
    }
  });

const disposableActionFor = (
  settings: AddressCheckSettings,
  source: AddressCheckSource
) =>
  source === "signup" ? settings.disposableSignup : settings.disposableImport;

const sortFlags = (flags: readonly AddressFlag[]) =>
  FLAG_ORDER.filter((flag) => flags.includes(flag));

interface PureCheckResult {
  readonly blocked: AddressFlag | null;
  readonly domain: string | null;
  readonly flags: readonly AddressFlag[];
}

const evaluatePureChecks = (
  email: string,
  settings: AddressCheckSettings,
  source: AddressCheckSource
) => {
  const parts = splitEmailAddress(email);

  if (parts === null) {
    return {
      blocked: null,
      domain: null,
      flags: [],
    } satisfies PureCheckResult;
  }

  const flags: AddressFlag[] = [];
  const disposableAction = disposableActionFor(settings, source);

  if (disposableAction !== "off" && isDisposableDomain(parts.domain)) {
    if (disposableAction === "block") {
      return {
        blocked: "disposable",
        domain: parts.domain,
        flags,
      } satisfies PureCheckResult;
    }

    flags.push("disposable");
  }

  if (settings.role !== "off" && isRoleAddress(email)) {
    if (settings.role === "block") {
      return {
        blocked: "role",
        domain: parts.domain,
        flags,
      } satisfies PureCheckResult;
    }

    flags.push("role");
  }

  return {
    blocked: null,
    domain: parts.domain,
    flags,
  } satisfies PureCheckResult;
};

/**
 * Evaluates a single email address against an Organization's built-in address
 * check policy. Pure checks (throwaway domain, role prefix) run first so
 * blocked addresses skip unnecessary DNS queries.
 */
export const evaluateEmailAddress = (
  email: string,
  settings: AddressCheckSettings,
  source: AddressCheckSource,
  mxCache?: Map<string, boolean>
) =>
  Effect.gen(function* evaluateAddress() {
    const pure = evaluatePureChecks(email, settings, source);

    if (pure.blocked !== null) {
      return {
        reason: pure.blocked,
        status: "blocked",
      } satisfies AddressCheckOutcome;
    }

    const flags = [...pure.flags];

    if (settings.mx !== "off" && pure.domain !== null) {
      const hasMx = yield* checkDomainMx(
        pure.domain,
        mxCache,
        source === "signup" ? { budgetMs: SIGNUP_MX_BUDGET_MS } : undefined
      );

      if (!hasMx) {
        if (settings.mx === "block") {
          return {
            reason: "no_mx",
            status: "blocked",
          } satisfies AddressCheckOutcome;
        }

        flags.push("no_mx");
      }
    }

    return {
      flags: sortFlags(flags),
      status: "allowed",
    } satisfies AddressCheckOutcome;
  });

/**
 * Evaluates a batch of email addresses while deduplicating MX lookups per
 * domain in `mxCache` (so 50,000 `@gmail.com` rows perform 1 MX lookup).
 * Returns a map keyed by lowercased email address.
 */
export const evaluateEmailAddressBatch = (
  emails: readonly string[],
  settings: AddressCheckSettings,
  source: AddressCheckSource,
  mxCache = new Map<string, boolean>()
) =>
  Effect.gen(function* evaluateBatch() {
    const pureByLowerEmail = new Map<
      string,
      ReturnType<typeof evaluatePureChecks>
    >();

    const domainsToLookup = new Set<string>();

    for (const email of emails) {
      const lower = email.trim().toLowerCase();

      if (pureByLowerEmail.has(lower)) {
        continue;
      }

      const pure = evaluatePureChecks(email, settings, source);
      pureByLowerEmail.set(lower, pure);

      if (
        pure.blocked === null &&
        settings.mx !== "off" &&
        pure.domain !== null &&
        !mxCache.has(pure.domain)
      ) {
        domainsToLookup.add(pure.domain);
      }
    }

    if (domainsToLookup.size > 0) {
      const startedAtMs = yield* Clock.currentTimeMillis;

      yield* Effect.forEach(
        domainsToLookup,
        (domain) =>
          Effect.gen(function* lookupBatchDomain() {
            const elapsedMs = (yield* Clock.currentTimeMillis) - startedAtMs;
            const remainingMs = IMPORT_MX_BATCH_BUDGET_MS - elapsedMs;

            if (remainingMs <= 0) {
              return;
            }

            yield* checkDomainMx(domain, mxCache, {
              budgetMs: Math.min(IMPORT_MX_DOMAIN_BUDGET_MS, remainingMs),
            });
          }),
        { concurrency: MX_BATCH_CONCURRENCY, discard: true }
      );
    }

    const outcomes = new Map<string, AddressCheckOutcome>();

    for (const [lower, pure] of pureByLowerEmail) {
      if (pure.blocked !== null) {
        outcomes.set(lower, { reason: pure.blocked, status: "blocked" });
        continue;
      }

      const flags = [...pure.flags];

      if (settings.mx !== "off" && pure.domain !== null) {
        const hasMx = mxCache.get(pure.domain) ?? true;

        if (!hasMx) {
          if (settings.mx === "block") {
            outcomes.set(lower, { reason: "no_mx", status: "blocked" });
            continue;
          }

          flags.push("no_mx");
        }
      }

      outcomes.set(lower, { flags: sortFlags(flags), status: "allowed" });
    }

    return outcomes;
  });

/**
 * Evaluates a Contact email address for API or public signup writes, failing
 * with typed `AddressBlocked` when blocked and returning its flags otherwise.
 */
export const checkContactEmail = (
  email: string,
  settings: AddressCheckSettings,
  source: "api" | "signup"
) =>
  evaluateEmailAddress(email, settings, source).pipe(
    Effect.flatMap((outcome) =>
      outcome.status === "blocked"
        ? Effect.fail(
            new AddressBlocked({
              detail: addressBlockedDetail(outcome.reason),
              reason: outcome.reason,
            })
          )
        : Effect.succeed(outcome.flags)
    )
  );
