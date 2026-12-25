import type {
  DnsLookupFailed,
  InsufficientRole,
  NewSendingDomain,
  OrganizationNotFound,
  SendingDomain,
  SendingDomainAlreadyExists,
  SendingDomainChanges,
  SendingDomainCheck,
  SendingDomainId,
  SendingDomainNotFound,
} from "@repo/domain";
import {
  fitsSendingDomainDns,
  SendingDomainNameTooLong,
  SendingDomainNotReady,
  SendingDomainRequired,
  TRANSACTIONAL_DNS_CACHE_TTL_MINUTES,
} from "@repo/domain";
import {
  Cause,
  Clock,
  Context,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Option,
} from "effect";

import type { CurrentUser } from "../account/current-user.ts";
import { captureTelemetry } from "../observability/telemetry-port.ts";
import { currentOrganizationId } from "../organizations/current-organization.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";
import { checkSendingDomainDns } from "./sending-domain-check.ts";

/**
 * The Sending Domain DNS settings that were checked before `saveCheck`
 * persists the result, compared atomically so a stale in-flight lookup
 * cannot overwrite a concurrent edit to the domain's selectors or return path.
 */
export interface CheckedSendingDomainConfig {
  readonly dkimSelectors: readonly [string, ...string[]];
  readonly returnPath: string | null;
}

/** Port: the Sending Domains of the Organization the work acts in. */
export class SendingDomains extends Context.Service<
  SendingDomains,
  {
    /** Every Sending Domain, in the order of their domains. */
    readonly list: () => Effect.Effect<
      readonly SendingDomain[],
      never,
      CurrentOrganization
    >;
    /** Adds a Sending Domain, not checked yet, rechecking acting admin/owner under lock. Fails if the Organization already has its domain. */
    readonly create: (
      domain: typeof NewSendingDomain.Type
    ) => Effect.Effect<
      SendingDomain,
      SendingDomainAlreadyExists | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    readonly get: (
      id: SendingDomainId
    ) => Effect.Effect<
      SendingDomain,
      SendingDomainNotFound,
      CurrentOrganization
    >;
    /** The Sending Domain for a domain, such as a From address's, if the Organization has it. */
    readonly find: (
      domain: string
    ) => Effect.Effect<
      Option.Option<SendingDomain>,
      never,
      CurrentOrganization
    >;
    /** Replaces a Sending Domain's DKIM selectors and return path, clearing its last check, rechecking acting admin/owner under lock. */
    readonly update: (
      id: SendingDomainId,
      changes: typeof SendingDomainChanges.Type
    ) => Effect.Effect<
      SendingDomain,
      SendingDomainNotFound | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    readonly remove: (
      id: SendingDomainId
    ) => Effect.Effect<
      void,
      SendingDomainNotFound | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
    /**
     * Keeps what a check of its DNS found when the domain's checked settings
     * still match `checked` and no newer check has already been stored.
     * Returns the current stored Sending Domain even when a stale check loses
     * the race, failing only if the domain no longer exists.
     */
    readonly saveCheck: (
      id: SendingDomainId,
      check: typeof SendingDomainCheck.Type,
      checked: CheckedSendingDomainConfig
    ) => Effect.Effect<
      SendingDomain,
      SendingDomainNotFound,
      CurrentOrganization
    >;
  }
>()("@repo/core/SendingDomains") {}

/** Every Sending Domain in the Organization this request acts in. */
export const listSendingDomains = Effect.gen(
  function* listOrganizationDomains() {
    const domains = yield* SendingDomains;

    return yield* domains.list();
  }
);

const READY_DOMAIN_CACHE_TTL_MS = 60_000;

const MAX_READY_DOMAIN_CACHE_ENTRIES = 10_000;

type ReadyDomainInFlightOutcome =
  | { readonly kind: "ready" }
  | {
      readonly cause: Cause.Cause<
        SendingDomainRequired | SendingDomainNotReady | DnsLookupFailed
      >;
      readonly kind: "cause";
    }
  | { readonly kind: "interrupted" };

interface ReadySendingDomainCache {
  readonly entries: Map<string, number>;
  readonly inFlight: Map<string, Deferred.Deferred<ReadyDomainInFlightOutcome>>;
}

const readySendingDomainCaches = new WeakMap<
  SendingDomains["Service"],
  ReadySendingDomainCache
>();

const readyCacheFor = (domains: SendingDomains["Service"]) => {
  let cache = readySendingDomainCaches.get(domains);

  if (cache === undefined) {
    cache = {
      entries: new Map(),
      inFlight: new Map(),
    };
    readySendingDomainCaches.set(domains, cache);
  }

  return cache;
};

const readyCacheKey = (organizationId: string, domain: string) =>
  `${organizationId}:${domain.toLowerCase()}`;

const invalidateReadyCacheDomain = (
  domains: SendingDomains["Service"],
  organizationId: string,
  domain: string
) => {
  const cache = readySendingDomainCaches.get(domains);

  if (cache === undefined) {
    return;
  }

  const key = readyCacheKey(organizationId, domain);

  cache.entries.delete(key);
  cache.inFlight.delete(key);
};

const invalidateReadyCacheOrganization = (
  domains: SendingDomains["Service"],
  organizationId: string
) => {
  const cache = readySendingDomainCaches.get(domains);

  if (cache === undefined) {
    return;
  }

  const prefix = `${organizationId}:`;

  for (const key of cache.entries.keys()) {
    if (key.startsWith(prefix)) {
      cache.entries.delete(key);
    }
  }

  for (const key of cache.inFlight.keys()) {
    if (key.startsWith(prefix)) {
      cache.inFlight.delete(key);
    }
  }
};

const setReadyCacheEntry = (
  cache: ReadySendingDomainCache,
  key: string,
  expiresAtMs: number
) => {
  if (cache.entries.has(key)) {
    cache.entries.delete(key);
  }

  while (cache.entries.size >= MAX_READY_DOMAIN_CACHE_ENTRIES) {
    const oldestKey = cache.entries.keys().next().value;

    if (oldestKey === undefined) {
      break;
    }

    cache.entries.delete(oldestKey);
  }

  cache.entries.set(key, expiresAtMs);
};

/** Adds a Sending Domain to the Organization this request acts in. */
export const addSendingDomain = (domain: typeof NewSendingDomain.Type) =>
  Effect.gen(function* addOrganizationDomain() {
    const domains = yield* SendingDomains;
    const organizationId = yield* currentOrganizationId;
    const created = yield* domains.create(domain);

    invalidateReadyCacheDomain(domains, organizationId, created.domain);

    yield* captureTelemetry({
      event: "sending_domain_added",
      organizationId,
      properties: { dns_host: created.check?.dnsHost ?? "unknown" },
    });

    return created;
  });

/** One Sending Domain in the Organization, with what its last check found. */
export const getSendingDomain = (id: SendingDomainId) =>
  Effect.gen(function* getOrganizationDomain() {
    const domains = yield* SendingDomains;

    return yield* domains.get(id);
  });

/** Updates a Sending Domain's DKIM selectors and return path, clearing its last check. */
export const updateSendingDomain = (
  id: SendingDomainId,
  changes: typeof SendingDomainChanges.Type
) =>
  Effect.gen(function* updateOrganizationDomain() {
    const domains = yield* SendingDomains;
    const organizationId = yield* currentOrganizationId;
    const existing = yield* domains.get(id);

    if (
      !fitsSendingDomainDns({
        dkimSelectors: changes.dkimSelectors,
        domain: existing.domain,
      })
    ) {
      return yield* new SendingDomainNameTooLong();
    }

    const updated = yield* domains.update(id, changes);

    invalidateReadyCacheDomain(domains, organizationId, updated.domain);

    return updated;
  });

/** Removes a Sending Domain; Campaigns from it can't be sent until it's added again. */
export const removeSendingDomain = (id: SendingDomainId) =>
  Effect.gen(function* removeOrganizationDomain() {
    const domains = yield* SendingDomains;
    const organizationId = yield* currentOrganizationId;

    yield* domains.remove(id);
    invalidateReadyCacheOrganization(domains, organizationId);
  });

const checkAndSave = (
  domain: SendingDomain,
  options?: { readonly skipDnsHostDetection?: boolean }
) =>
  Effect.gen(function* checkAndSaveDomain() {
    const domains = yield* SendingDomains;

    const check = yield* checkSendingDomainDns(domain, {
      existingHost:
        domain.check === null
          ? undefined
          : {
              dnsHost: domain.check.dnsHost,
              dnsZoneApex: domain.check.dnsZoneApex,
            },
      skipDnsHostDetection: options?.skipDnsHostDetection,
    });

    return yield* domains.saveCheck(domain.id, check, {
      dkimSelectors: domain.dkimSelectors,
      returnPath: domain.returnPath,
    });
  });

/** Checks a Sending Domain's DNS now, keeps what it found and returns it. */
export const checkSendingDomain = (id: SendingDomainId) =>
  Effect.gen(function* checkOrganizationDomain() {
    const domains = yield* SendingDomains;
    const organizationId = yield* currentOrganizationId;
    const checked = yield* checkAndSave(yield* domains.get(id));

    invalidateReadyCacheDomain(domains, organizationId, checked.domain);

    if (checked.check !== null) {
      yield* captureTelemetry({
        event: "sending_domain_checked",
        organizationId,
        properties: {
          dkim_ok:
            checked.check.dkim.length > 0 &&
            checked.check.dkim.every((entry) => entry.status === "pass"),
          dmarc_ok: checked.check.dmarc.status !== "fail",
          dns_host: checked.check.dnsHost,
          ready_to_send: checked.check.status !== "blocked",
          spf_ok: checked.check.spf.status === "pass",
        },
      });
    }

    return checked;
  });

const domainOf = (email: string) =>
  email.slice(email.lastIndexOf("@") + 1).toLowerCase();

/**
 * Checks, just before a Campaign from `from` is sent or scheduled, that its
 * domain is a Sending Domain whose DNS passes DKIM and DMARC now, keeping
 * what the check found. Fails if the Organization doesn't have the domain,
 * or it fails DKIM or DMARC.
 */
export const requireReadySendingDomain = (from: string) =>
  Effect.gen(function* requireReadyDomain() {
    const domains = yield* SendingDomains;
    const organizationId = yield* currentOrganizationId;
    const domain = domainOf(from);
    const found = yield* domains.find(domain);

    if (Option.isNone(found)) {
      invalidateReadyCacheDomain(domains, organizationId, domain);

      return yield* new SendingDomainRequired({ domain });
    }

    const checked = yield* checkAndSave(found.value).pipe(
      Effect.catchTag("SendingDomainNotFound", () => {
        invalidateReadyCacheDomain(domains, organizationId, domain);

        return Effect.fail(new SendingDomainRequired({ domain }));
      })
    );

    if (checked.check === null || checked.check.status === "blocked") {
      invalidateReadyCacheDomain(domains, organizationId, domain);

      return yield* new SendingDomainNotReady({
        domain,
        sendingDomainId: checked.id,
      });
    }
  });

const TRANSACTIONAL_DNS_CACHE_TTL = Duration.minutes(
  TRANSACTIONAL_DNS_CACHE_TTL_MINUTES
);

const isFreshVerifiedCheck = (
  check: typeof SendingDomainCheck.Type | null,
  now: DateTime.Utc
) =>
  check !== null &&
  check.status !== "blocked" &&
  DateTime.isLessThan(
    now,
    DateTime.addDuration(check.checkedAt, TRANSACTIONAL_DNS_CACHE_TTL)
  );

/**
 * Checks that `from`'s domain is an Organization Sending Domain whose DNS
 * passes DKIM and DMARC, using a bounded 60-second single-flight in-memory LRU
 * cache backed by the stored 15-minute `last_check` and falling back to a live
 * `Dns` lookup (skipping onboarding-only `NS` host detection) on cache miss,
 * expiry, or previous failure (ADR 0025).
 */
export const requireReadySendingDomainCached = (from: string) =>
  Effect.gen(function* requireReadyDomainCached() {
    const domains = yield* SendingDomains;
    const organizationId = yield* currentOrganizationId;
    const domain = domainOf(from);
    const cache = readyCacheFor(domains);
    const key = readyCacheKey(organizationId, domain);

    for (;;) {
      const nowMs = yield* Clock.currentTimeMillis;
      const cachedExpiresAt = cache.entries.get(key);

      if (cachedExpiresAt !== undefined) {
        if (nowMs < cachedExpiresAt) {
          cache.entries.delete(key);
          cache.entries.set(key, cachedExpiresAt);

          return;
        }

        cache.entries.delete(key);
      }

      const pending = cache.inFlight.get(key);

      if (pending !== undefined) {
        const outcome = yield* Deferred.await(pending);

        if (outcome.kind === "ready") {
          return;
        }

        if (outcome.kind === "cause") {
          return yield* Effect.failCause(outcome.cause);
        }

        continue;
      }

      const deferred = Deferred.makeUnsafe<ReadyDomainInFlightOutcome>();

      cache.inFlight.set(key, deferred);

      const loadAndVerify = Effect.gen(function* verifyReadyDomain() {
        const found = yield* domains.find(domain);

        if (Option.isNone(found)) {
          return yield* new SendingDomainRequired({ domain });
        }

        const now = yield* DateTime.now;

        if (isFreshVerifiedCheck(found.value.check, now)) {
          const { check } = found.value;

          return check === null
            ? DateTime.toEpochMillis(now) + READY_DOMAIN_CACHE_TTL_MS
            : DateTime.toEpochMillis(
                DateTime.addDuration(
                  check.checkedAt,
                  TRANSACTIONAL_DNS_CACHE_TTL
                )
              );
        }

        const checked = yield* checkAndSave(found.value, {
          skipDnsHostDetection: true,
        }).pipe(
          Effect.catchTag("SendingDomainNotFound", () =>
            Effect.fail(new SendingDomainRequired({ domain }))
          )
        );

        if (checked.check === null || checked.check.status === "blocked") {
          return yield* new SendingDomainNotReady({
            domain,
            sendingDomainId: checked.id,
          });
        }

        return DateTime.toEpochMillis(
          DateTime.addDuration(
            checked.check.checkedAt,
            TRANSACTIONAL_DNS_CACHE_TTL
          )
        );
      });

      yield* loadAndVerify.pipe(
        Effect.onExit((exit) =>
          Effect.gen(function* settleInFlight() {
            const stillCurrent = cache.inFlight.get(key) === deferred;

            if (stillCurrent) {
              cache.inFlight.delete(key);
            }

            if (Exit.isSuccess(exit)) {
              if (stillCurrent) {
                const completedAtMs = yield* Clock.currentTimeMillis;

                const expiresAtMs = Math.min(
                  completedAtMs + READY_DOMAIN_CACHE_TTL_MS,
                  exit.value
                );

                if (expiresAtMs > completedAtMs) {
                  setReadyCacheEntry(cache, key, expiresAtMs);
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
