import type { AddressCheckSettings, AddressFlag } from "@repo/domain";
import {
  AddressBlocked,
  addressBlockedDetail,
  isDisposableDomain,
  isRoleAddress,
  splitEmailAddress,
} from "@repo/domain";
import { Clock, Effect } from "effect";
import { Dns } from "effect/net";

/** Write path running Mailquilt's built-in address checks. */
export type AddressCheckSource = "api" | "import" | "signup";

/** Result of evaluating an email address against an Organization's policy. */
export type AddressCheckOutcome =
  | { readonly flags: readonly AddressFlag[]; readonly status: "allowed" }
  | { readonly reason: AddressFlag; readonly status: "blocked" };

// WARNING: RFC 7505 defines an MX record with target "." as a null MX meaning the domain explicitly accepts no mail; senders must not fall back to A/AAAA.
const NULL_MX = ".";

const TRAILING_DOT = /\.$/u;

const MX_BATCH_CONCURRENCY = 8;

const MX_CACHE_TTL_MS = 10 * 60 * 1000;

const MX_CACHE_MAX_ENTRIES = 10_000;

const FLAG_ORDER: readonly AddressFlag[] = ["disposable", "no_mx", "role"];

interface MxCacheEntry {
  readonly expiresAt: number;
  readonly reachable: boolean;
}

interface DomainMxCache {
  readonly get: (domain: string, nowMs: number) => boolean | undefined;
  readonly set: (domain: string, reachable: boolean, nowMs: number) => void;
  readonly delete: (domain: string) => void;
  readonly size: () => number;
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

  const set = (domain: string, reachable: boolean, nowMs: number) => {
    if (entries.has(domain)) {
      entries.delete(domain);
    } else if (entries.size >= maxEntries) {
      const oldestKey = entries.keys().next().value;

      if (oldestKey !== undefined) {
        entries.delete(oldestKey);
      }
    }

    entries.set(domain, {
      expiresAt: nowMs + ttlMs,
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

const mxCacheByDns = new WeakMap<Dns.Dns["Service"], DomainMxCache>();

const getDnsMxCache = (dns: Dns.Dns["Service"]) => {
  const existing = mxCacheByDns.get(dns);

  if (existing !== undefined) {
    return existing;
  }

  const created = makeDomainMxCache();

  mxCacheByDns.set(dns, created);

  return created;
};

/** Invalidates a single domain in the `Dns`-scoped MX cache (used by `ScriptedDnsLive`). */
export const invalidateDomainMxCache = (
  dns: Dns.Dns["Service"],
  domain: string
) => {
  mxCacheByDns.get(dns)?.delete(normalizeDomain(domain));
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

type MxStepResult =
  | {
      readonly cacheable: boolean;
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
    cacheable: true,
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
      cacheable: true,
      hasMailHost: false,
      kind: "definite",
    });
  }

  return logDnsFailOpen("MX", error.reason).pipe(
    Effect.as<MxStepResult>({
      cacheable: false,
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
  readonly cacheable: boolean;
  readonly hasRecord: boolean;
}

const handleFallbackDnsError =
  (recordType: "A" | "AAAA") => (error: Dns.DnsError) => {
    if (!isTransientDnsError(error)) {
      return Effect.succeed<FallbackStepResult>({
        cacheable: true,
        hasRecord: false,
      });
    }

    return logDnsFailOpen(recordType, error.reason).pipe(
      Effect.as<FallbackStepResult>({ cacheable: false, hasRecord: true })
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
          cacheable: true,
          hasRecord: records.length > 0,
        }) satisfies FallbackStepResult
    ),
    Effect.catchTag("DnsError", handleFallbackDnsError(recordType))
  );

/**
 * Checks whether `domain` can receive mail via DNS MX lookup with RFC 5321
 * A/AAAA fallback (respecting RFC 7505 null MX `.`). Never probes SMTP port
 * 25, and fails open on transient DNS timeouts / SERVFAIL rather than blocking
 * valid addresses. Definite results are cached per `Dns` service instance in a
 * bounded 10-minute TTL LRU cache (and in `cache` when supplied).
 */
export const checkDomainMx = (domain: string, cache?: Map<string, boolean>) =>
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
    const dnsCache = getDnsMxCache(dns);
    const nowMs = yield* Clock.currentTimeMillis;
    const ttlCached = dnsCache.get(normalized, nowMs);

    if (ttlCached !== undefined) {
      cache?.set(normalized, ttlCached);

      return ttlCached;
    }

    const mxResult = yield* resolveMxStep(dns, normalized);

    let reachable: boolean;
    let cacheable: boolean;

    if (mxResult.kind === "definite") {
      ({ cacheable, hasMailHost: reachable } = mxResult);
    } else {
      const aResult = yield* resolveAddressFallback(dns, normalized, "A");

      if (aResult.hasRecord) {
        reachable = true;
        ({ cacheable } = aResult);
      } else {
        const aaaaResult = yield* resolveAddressFallback(
          dns,
          normalized,
          "AAAA"
        );

        reachable = aaaaResult.hasRecord;
        cacheable = aResult.cacheable && aaaaResult.cacheable;
      }
    }

    if (cacheable) {
      dnsCache.set(normalized, reachable, nowMs);
    }

    cache?.set(normalized, reachable);

    return reachable;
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
      const hasMx = yield* checkDomainMx(pure.domain, mxCache);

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
      yield* Effect.forEach(
        domainsToLookup,
        (domain) => checkDomainMx(domain, mxCache),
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
