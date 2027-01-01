import type {
  SecurityEventId,
  SecurityEventKind,
  SecurityEventPage,
  UserId,
} from "@repo/domain";
import { DEFAULT_SECURITY_LOG_RETENTION_DAYS } from "@repo/domain";
import { Context, DateTime, Effect, Option } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { sendSecurityAlertEmail } from "../instance/system-mailer.ts";
import { SecurityLogRetention } from "../security/security-log-retention.ts";
import type { CurrentOrganization } from "./current-organization.ts";
import { Organizations } from "./organizations.ts";

/** One security event to write to an Organization's security event log. */
export interface NewSecurityEvent {
  readonly kind: SecurityEventKind;
  readonly actorUserId: UserId | null;
  readonly actorEmail: string | null;
  readonly ipAddress: string | null;
  readonly summary: string;
}

/** Which page of security events to read, and an optional kind filter. */
export interface SecurityEventFilter {
  readonly after?: SecurityEventId | undefined;
  readonly before?: SecurityEventId | undefined;
  readonly kind?: SecurityEventKind | undefined;
}

/** Port: an Organization's 90-day security event log. */
export class SecurityEvents extends Context.Service<
  SecurityEvents,
  {
    /** Records one security event in the current Organization. */
    readonly record: (
      event: NewSecurityEvent
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Records an account-level security event (such as sign-in or 2FA changes)
     * in every Organization `userId` belongs to.
     */
    readonly recordForUserOrganizations: (
      userId: UserId,
      event: NewSecurityEvent
    ) => Effect.Effect<void>;
    /**
     * Records a failed sign-in for `email` in every Organization that account
     * belongs to. Does nothing when no account matches `email`.
     */
    readonly recordForEmailOrganizations: (
      email: string,
      event: Omit<NewSecurityEvent, "actorUserId">
    ) => Effect.Effect<void>;
    /** Reads one page of the current Organization's security events, newest first. */
    readonly page: (
      filter: SecurityEventFilter
    ) => Effect.Effect<SecurityEventPage, never, CurrentOrganization>;
    /** Deletes security events recorded before `cutoff`, returning how many were removed. */
    readonly pruneOlderThan: (cutoff: DateTime.Utc) => Effect.Effect<number>;
    /** Runs `effect` in one database transaction so a mutation and its security event commit together. */
    readonly withTransaction: <A, E, R>(
      effect: Effect.Effect<A, E, R>
    ) => Effect.Effect<A, E, R>;
  }
>()("@repo/core/SecurityEvents") {}

/** Runs a mutation and its security event insert in one database transaction. */
export const withSecurityEventTransaction = <A, E, R>(
  effect: Effect.Effect<A, E, R>
) =>
  Effect.gen(function* runInSecurityEventTransaction() {
    const events = yield* SecurityEvents;

    return yield* events.withTransaction(effect);
  });

/** Lists one page of the current Organization's security events, newest first. */
export const listSecurityEvents = (filter: SecurityEventFilter) =>
  Effect.gen(function* listOrganizationSecurityEvents() {
    const events = yield* SecurityEvents;

    return yield* events.page(filter);
  });

/**
 * Records a security event in the current Organization attributed to the
 * signed-in person.
 */
export const recordSecurityEvent = (kind: SecurityEventKind, summary: string) =>
  Effect.gen(function* recordCurrentOrganizationSecurityEvent() {
    const user = yield* CurrentUser;
    const events = yield* SecurityEvents;

    yield* events.record({
      actorEmail: user.email,
      actorUserId: user.id,
      ipAddress: Option.getOrNull(user.ipAddress),
      kind,
      summary,
    });
  });

/**
 * Sends a security alert email to every owner of the current Organization for
 * a sensitive action performed by the signed-in person. Reusable across
 * Provider Connections, API keys (#37), Contact exports (#36), and member/role
 * changes.
 */
export const notifyOrganizationOwners = (input: {
  readonly action: string;
  readonly detail: string;
}) =>
  Effect.gen(function* alertOrganizationOwners() {
    const user = yield* CurrentUser;
    const organizations = yield* Organizations;
    const { organizationName, ownerEmails } = yield* organizations.ownerEmails;

    for (const to of ownerEmails) {
      yield* sendSecurityAlertEmail({
        action: input.action,
        actorEmail: user.email,
        detail: input.detail,
        organizationName,
        to,
      });
    }
  });

/**
 * Sends a security alert email to the owners of every Organization `userId`
 * belongs to, for account-level sensitive actions such as turning off
 * two-factor sign-in.
 */
export const notifyOwnersOfUserOrganizations = (input: {
  readonly userId: UserId;
  readonly actorEmail: string;
  readonly action: string;
  readonly detail: string;
}) =>
  Effect.gen(function* alertOwnersOfUserOrganizations() {
    const organizations = yield* Organizations;
    const targets = yield* organizations.ownerAlertTargetsForUser(input.userId);

    for (const { organizationName, ownerEmails } of targets) {
      for (const to of ownerEmails) {
        yield* sendSecurityAlertEmail({
          action: input.action,
          actorEmail: input.actorEmail,
          detail: input.detail,
          organizationName,
          to,
        });
      }
    }
  });

/**
 * Daily retention maintenance: removes security events older than
 * `SECURITY_LOG_RETENTION_DAYS` (default `365` days).
 */
export const pruneExpiredSecurityEvents = Effect.gen(
  function* pruneSecurityEvents() {
    const events = yield* SecurityEvents;
    const configured = yield* Effect.serviceOption(SecurityLogRetention);
    const now = yield* DateTime.now;

    const retentionDays = Option.isSome(configured)
      ? configured.value.days
      : DEFAULT_SECURITY_LOG_RETENTION_DAYS;

    const cutoff = DateTime.subtract(now, {
      days: retentionDays,
    });

    const pruned = yield* events.pruneOlderThan(cutoff);

    if (pruned > 0) {
      yield* Effect.logInfo(
        `Pruned ${pruned} security event${pruned === 1 ? "" : "s"} older than ${retentionDays} days`
      );
    }

    return pruned;
  }
);
