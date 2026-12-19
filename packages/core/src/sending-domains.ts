import type {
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
import { Context, DateTime, Duration, Effect, Option } from "effect";

import { currentOrganizationId } from "./current-organization.ts";
import type { CurrentOrganization } from "./current-organization.ts";
import type { CurrentUser } from "./current-user.ts";
import { checkSendingDomainDns } from "./sending-domain-check.ts";
import { captureTelemetry } from "./telemetry-port.ts";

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

/** Adds a Sending Domain to the Organization this request acts in. */
export const addSendingDomain = (domain: typeof NewSendingDomain.Type) =>
  Effect.gen(function* addOrganizationDomain() {
    const domains = yield* SendingDomains;
    const organizationId = yield* currentOrganizationId;
    const created = yield* domains.create(domain);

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
    const existing = yield* domains.get(id);

    if (
      !fitsSendingDomainDns({
        dkimSelectors: changes.dkimSelectors,
        domain: existing.domain,
      })
    ) {
      return yield* new SendingDomainNameTooLong();
    }

    return yield* domains.update(id, changes);
  });

/** Removes a Sending Domain; Campaigns from it can't be sent until it's added again. */
export const removeSendingDomain = (id: SendingDomainId) =>
  Effect.gen(function* removeOrganizationDomain() {
    const domains = yield* SendingDomains;

    return yield* domains.remove(id);
  });

const checkAndSave = (domain: SendingDomain) =>
  Effect.gen(function* checkAndSaveDomain() {
    const domains = yield* SendingDomains;
    const check = yield* checkSendingDomainDns(domain);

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
    const domain = domainOf(from);
    const found = yield* domains.find(domain);

    if (Option.isNone(found)) {
      return yield* new SendingDomainRequired({ domain });
    }

    const checked = yield* checkAndSave(found.value).pipe(
      Effect.catchTag("SendingDomainNotFound", () =>
        Effect.fail(new SendingDomainRequired({ domain }))
      )
    );

    if (checked.check?.status === "blocked") {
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
 * passes DKIM and DMARC, using the stored `last_check` when it passed and is
 * younger than 15 minutes, and falling back to a live `Dns` lookup (and
 * updating `last_check`) on cache miss, expiry, or previous failure (ADR 0025).
 */
export const requireReadySendingDomainCached = (from: string) =>
  Effect.gen(function* requireReadyDomainCached() {
    const domains = yield* SendingDomains;
    const domain = domainOf(from);
    const found = yield* domains.find(domain);

    if (Option.isNone(found)) {
      return yield* new SendingDomainRequired({ domain });
    }

    const now = yield* DateTime.now;

    if (isFreshVerifiedCheck(found.value.check, now)) {
      return;
    }

    const checked = yield* checkAndSave(found.value).pipe(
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
  });
