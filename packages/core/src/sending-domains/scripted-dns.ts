import { Context, Effect, Layer, Predicate, Ref, Result } from "effect";
import { Dns, Host, NetAddress } from "effect/net";

import { invalidateDomainMxCache } from "../address-checks/address-checks.ts";

type Answer = readonly Dns.DnsRecord[] | Dns.DnsErrorReason;

const DEFAULT_MX_PRIORITY = 10;

const DEFAULT_TEST_MX_HOST = "mx.example.invalid";

/** What the scripted resolver answers, set by tests. Names are compared lowercased, without a trailing dot. */
export class DnsZone extends Context.Service<
  DnsZone,
  {
    /** Answers every lookup of `name` with these records, replacing any before. */
    readonly set: (
      name: string,
      records: readonly Dns.DnsRecord[]
    ) => Effect.Effect<void>;
    /** Fails every lookup of `name` for this reason, such as `Timeout`. */
    readonly fail: (
      name: string,
      reason: Dns.DnsErrorReason
    ) => Effect.Effect<void>;
    /** Removes any scripted override for `name`. */
    readonly clear: (name: string) => Effect.Effect<void>;
    /** Number of `resolve` calls made for `name` (optionally filtered by record type). */
    readonly lookupCount: (
      name: string,
      type?: Dns.RecordType
    ) => Effect.Effect<number>;
    /** Resets recorded lookup counts. */
    readonly resetCounts: Effect.Effect<void>;
  }
>()("@repo/core/testing/DnsZone") {}

const keyOf = (name: string) => name.toLowerCase().replace(/\.$/u, "");

/** A TXT record of one or more strings. */
export const txtRecord = (...chunks: [string, ...string[]]) =>
  Dns.makeRecordUnsafe("TXT", { chunks });

/** An MX record pointing to `exchange` (use `"."` for RFC 7505 null MX). */
export const mxRecord = (exchange: string, priority = DEFAULT_MX_PRIORITY) =>
  Dns.makeRecordUnsafe("MX", {
    exchange: Host.domainNameFromStringUnsafe(exchange),
    priority,
  });

/** A CNAME record pointing to `target`. */
export const cnameRecord = (target: string) =>
  Dns.makeRecordUnsafe("CNAME", {
    target: Host.domainNameFromStringUnsafe(target),
  });

/** An NS record pointing to `host`. */
export const nsRecord = (host: string) =>
  Dns.makeRecordUnsafe("NS", {
    host: Host.domainNameFromStringUnsafe(host),
  });

/** An IPv4 A record. */
export const aRecord = (address: string) =>
  Dns.makeRecordUnsafe("A", {
    address: Result.getOrThrow(NetAddress.ipv4FromString(address)),
  });

/** An IPv6 AAAA record. */
export const aaaaRecord = (address: string) =>
  Dns.makeRecordUnsafe("AAAA", {
    address: Result.getOrThrow(NetAddress.ipv6FromString(address)),
  });

const isAuthSubdomain = (key: string) =>
  key.startsWith("_") || key.includes("._domainkey.");

const DEFAULT_UNSET_MX_RECORDS: readonly Dns.DnsRecord[] = [
  mxRecord(DEFAULT_TEST_MX_HOST),
];

/**
 * Builds a `Dns` service answering from a zone tests script through `DnsZone`.
 * When `defaultMxForUnsetDomains` is enabled, unscripted ordinary domains
 * answer `MX` queries with a synthetic MX record while explicitly scripted
 * domains (including `zone.set(domain, [])`) return their scripted answer.
 */
export const makeScriptedDns = (options?: {
  readonly defaultMxForUnsetDomains?: boolean;
}) =>
  Layer.effectContext(
    Effect.gen(function* scriptedDns() {
      const defaultMx = options?.defaultMxForUnsetDomains ?? false;
      const zone = yield* Ref.make(new Map<string, Answer>());
      const counts = yield* Ref.make(new Map<string, number>());

      const recordLookup = (name: string, type: Dns.RecordType) =>
        Ref.update(counts, (current) => {
          const next = new Map(current);
          const specificKey = `${keyOf(name)}|${type}`;
          const totalKey = `${keyOf(name)}|*`;

          next.set(specificKey, (next.get(specificKey) ?? 0) + 1);
          next.set(totalKey, (next.get(totalKey) ?? 0) + 1);

          return next;
        });

      const put = (name: string, value: Answer) =>
        Ref.update(zone, (answers) => new Map(answers).set(keyOf(name), value));

      const clear = (name: string) =>
        Ref.update(zone, (answers) => {
          const next = new Map(answers);
          next.delete(keyOf(name));

          return next;
        });

      const dns = Dns.make({
        lookup: () => Effect.succeed([]),
        resolve: (name, type) =>
          Effect.gen(function* resolveScripted() {
            yield* recordLookup(name, type);

            const answers = yield* Ref.get(zone);
            const key = keyOf(name);

            if (!answers.has(key)) {
              if (defaultMx && type === "MX" && !isAuthSubdomain(key)) {
                return DEFAULT_UNSET_MX_RECORDS;
              }

              return [];
            }

            const found = answers.get(key);

            if (Predicate.isString(found)) {
              return yield* new Dns.DnsError({
                hostname: name,
                method: "resolve",
                reason: found,
                recordType: type,
              });
            }

            const records = found ?? [];

            if (
              defaultMx &&
              type === "MX" &&
              !isAuthSubdomain(key) &&
              records.length > 0 &&
              !records.some(
                (record) =>
                  record._tag === "MX" ||
                  record._tag === "A" ||
                  record._tag === "AAAA"
              )
            ) {
              return DEFAULT_UNSET_MX_RECORDS;
            }

            return records.filter((record) => record._tag === type);
          }),
      });

      return Context.make(Dns.Dns, dns).pipe(
        Context.add(DnsZone, {
          clear: (name) =>
            clear(name).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  invalidateDomainMxCache(dns, name);
                })
              )
            ),
          fail: (name, reason) =>
            put(name, reason).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  invalidateDomainMxCache(dns, name);
                })
              )
            ),
          lookupCount: (name, type) =>
            Ref.get(counts).pipe(
              Effect.map(
                (current) => current.get(`${keyOf(name)}|${type ?? "*"}`) ?? 0
              )
            ),
          resetCounts: Ref.set(counts, new Map()),
          set: (name, records) =>
            put(name, records).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  invalidateDomainMxCache(dns, name);
                })
              )
            ),
        })
      );
    })
  );

/**
 * A `Dns` service answering from a zone tests script through `DnsZone`. A
 * name never set has no records.
 */
export const ScriptedDnsLive = makeScriptedDns();
