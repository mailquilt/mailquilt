import type { AddressCheckSettings, AddressFlag } from "@repo/domain";
import {
  AddressBlocked,
  addressBlockedDetail,
  isDisposableDomain,
  isRoleAddress,
  splitEmailAddress,
} from "@repo/domain";
import { Effect } from "effect";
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

const FLAG_ORDER: readonly AddressFlag[] = ["disposable", "no_mx", "role"];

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
  | { readonly kind: "definite"; readonly hasMailHost: boolean }
  | { readonly kind: "fallback" };

const mapMxRecords = (records: readonly Dns.Mx[]) => {
  if (records.length === 0) {
    return { kind: "fallback" } as const satisfies MxStepResult;
  }

  const hasMailHost = records.some(
    (record) => record.exchange !== NULL_MX && record.exchange !== ""
  );

  return { hasMailHost, kind: "definite" } as const satisfies MxStepResult;
};

const handleMxDnsError = (error: Dns.DnsError) => {
  if (error.reason === "NotFound") {
    return Effect.succeed<MxStepResult>({ kind: "fallback" });
  }

  if (error.reason === "BadName") {
    return Effect.succeed<MxStepResult>({
      hasMailHost: false,
      kind: "definite",
    });
  }

  return logDnsFailOpen("MX", error.reason).pipe(
    Effect.as<MxStepResult>({ hasMailHost: true, kind: "definite" })
  );
};

const resolveMxStep = (dns: Dns.Dns["Service"], domain: string) =>
  dns
    .resolve(domain, "MX")
    .pipe(
      Effect.map(mapMxRecords),
      Effect.catchTag("DnsError", handleMxDnsError)
    );

const handleFallbackDnsError =
  (recordType: "A" | "AAAA") => (error: Dns.DnsError) => {
    if (!isTransientDnsError(error)) {
      return Effect.succeed(false);
    }

    return logDnsFailOpen(recordType, error.reason).pipe(Effect.as(true));
  };

const resolveAddressFallback = (
  dns: Dns.Dns["Service"],
  domain: string,
  recordType: "A" | "AAAA"
) =>
  dns.resolve(domain, recordType).pipe(
    Effect.map((records) => records.length > 0),
    Effect.catchTag("DnsError", handleFallbackDnsError(recordType))
  );

/**
 * Checks whether `domain` can receive mail via DNS MX lookup with RFC 5321
 * A/AAAA fallback (respecting RFC 7505 null MX `.`). Never probes SMTP port
 * 25, and fails open on transient DNS timeouts / SERVFAIL rather than blocking
 * valid addresses. Results are cached in `cache` when supplied.
 */
export const checkDomainMx = (domain: string, cache?: Map<string, boolean>) =>
  Effect.gen(function* checkMxForDomain() {
    const normalized = normalizeDomain(domain);

    if (normalized.length === 0) {
      return false;
    }

    const cached = cache?.get(normalized);

    if (cached !== undefined) {
      return cached;
    }

    const dns = yield* Dns.Dns;
    const mxResult = yield* resolveMxStep(dns, normalized);

    let reachable: boolean;

    if (mxResult.kind === "definite") {
      reachable = mxResult.hasMailHost;
    } else {
      const hasA = yield* resolveAddressFallback(dns, normalized, "A");

      reachable =
        hasA || (yield* resolveAddressFallback(dns, normalized, "AAAA"));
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
