import type {
  OrganizationId,
  ProviderConnectionId,
  SesEnforcementStatus,
} from "@repo/domain";
import { DateTime, Duration, Effect, Option } from "effect";

import { isOrganizationBillingReadOnly } from "../../billing/billing.ts";
import { sendSesHealthAlertEmail } from "../../instance/system-mailer.ts";
import { Organizations } from "../../organizations/organizations.ts";
import { Queue } from "../../queue/queue.ts";
import { ProviderConnections } from "../provider-connections.ts";
import { PollSesAccountHealth } from "./ses-health-job.ts";
import { SesProvider } from "./ses-provider.ts";

/** Degraded SES health state key used to deduplicate owner alert emails. */
export type SesHealthAlertKey = "PROBATION" | "SHUTDOWN" | "SENDING_DISABLED";

/** Keyset cursor for paginating active SES connections due for health polling. */
export interface DueSesHealthPollCursor {
  readonly healthCheckedAt: DateTime.Utc | null;
  readonly providerConnectionId: ProviderConnectionId;
}

/** One SES connection reference due for an hourly `GetAccount` health check. */
export interface DueSesHealthPoll {
  readonly healthCheckedAt: DateTime.Utc | null;
  readonly organizationId: OrganizationId;
  readonly providerConnectionId: ProviderConnectionId;
}

const sesHealthAlertKeyFor = (
  enforcementStatus: SesEnforcementStatus | null,
  sendingEnabled: boolean | null
) => {
  if (enforcementStatus === "SHUTDOWN") {
    return "SHUTDOWN" as const;
  }

  if (sendingEnabled === false) {
    return "SENDING_DISABLED" as const;
  }

  if (enforcementStatus === "PROBATION") {
    return "PROBATION" as const;
  }

  return null;
};

const SES_HEALTH_POLL_STALE_AFTER = Duration.minutes(50);

const DUE_SES_HEALTH_BATCH_SIZE = 100;

const DUE_SES_HEALTH_MAX_PER_TICK = 1000;

const notifyOwnersSesHealthDegraded = (input: {
  readonly connectionName: string;
  readonly enforcementStatus: SesEnforcementStatus | null;
  readonly region: string;
  readonly sendingEnabled: boolean | null;
}) =>
  Effect.gen(function* alertOwnersSesHealth() {
    const organizations = yield* Organizations;
    const { organizationName, ownerEmails } = yield* organizations.ownerEmails;
    const seen = new Set<string>();

    for (const email of ownerEmails) {
      const normalized = email.trim().toLowerCase();

      if (!seen.has(normalized)) {
        seen.add(normalized);
        yield* sendSesHealthAlertEmail({
          connectionName: input.connectionName,
          enforcementStatus: input.enforcementStatus,
          organizationName,
          region: input.region,
          sendingEnabled: input.sendingEnabled,
          to: email,
        });
      }
    }
  });

/**
 * Polls SESv2 `GetAccount` for one Amazon SES Provider Connection inside
 * `CurrentOrganization`, persists `EnforcementStatus`, `SendingEnabled`,
 * `ProductionAccessEnabled`, and `healthCheckedAt`, and notifies Organization
 * owners once per status degradation (ADR 0032). Narrow send-only credentials
 * that lack `ses:GetAccount` degrade gracefully without raising alerts.
 */
export const pollSesAccountHealth = (
  providerConnectionId: ProviderConnectionId
) =>
  Effect.gen(function* pollHealth() {
    const organizations = yield* Organizations;

    if (
      (yield* organizations.isSuspended) ||
      (yield* isOrganizationBillingReadOnly)
    ) {
      return;
    }

    const connections = yield* ProviderConnections;

    if (connections.recordSesAccountHealth === undefined) {
      return;
    }

    const opened = yield* connections
      .withCredentials(providerConnectionId)
      .pipe(
        Effect.map((value) => ({ _tag: "opened" as const, value })),
        Effect.catchTags({
          CredentialsUnreadable: () =>
            Effect.logWarning(
              "Skipped SES account health poll because credentials could not be opened",
              { providerConnectionId }
            ).pipe(Effect.as({ _tag: "unreadable" as const })),
          ProviderConnectionNotFound: () =>
            Effect.succeed({ _tag: "not-found" as const }),
        })
      );

    if (opened._tag === "not-found") {
      return;
    }

    const now = yield* DateTime.now;

    if (opened._tag === "unreadable") {
      if (connections.touchSesHealthCheckedAt !== undefined) {
        yield* connections.touchSesHealthCheckedAt(providerConnectionId, now);
      }

      return;
    }

    if (opened.value.provider !== "ses") {
      return;
    }

    const ses = yield* SesProvider;

    if (ses.accountHealth === undefined) {
      return;
    }

    const snapshot = yield* ses.accountHealth({
      account: opened.value.connection.ses,
      credentials: opened.value.credentials,
    });

    if (Option.isNone(snapshot)) {
      if (connections.touchSesHealthCheckedAt !== undefined) {
        yield* connections.touchSesHealthCheckedAt(providerConnectionId, now);
      }

      return;
    }

    const alertKey = sesHealthAlertKeyFor(
      snapshot.value.enforcementStatus,
      snapshot.value.sendingEnabled
    );

    const outcome = yield* connections.recordSesAccountHealth(
      providerConnectionId,
      {
        alertKey,
        checkedAt: now,
        enforcementStatus: snapshot.value.enforcementStatus,
        productionAccessEnabled: snapshot.value.productionAccessEnabled,
        sendingEnabled: snapshot.value.sendingEnabled,
      }
    );

    if (Option.isSome(outcome) && outcome.value.shouldAlert) {
      yield* notifyOwnersSesHealthDegraded({
        connectionName: outcome.value.connectionName,
        enforcementStatus: snapshot.value.enforcementStatus,
        region: outcome.value.region,
        sendingEnabled: snapshot.value.sendingEnabled,
      });
    }
  });

/**
 * Enqueues `PollSesAccountHealth` jobs for all active SES connections whose
 * last health check is older than 50 minutes (or never checked), bounded per
 * hourly scheduler tick.
 */
export const dispatchDueSesHealthPolls = Effect.gen(
  function* dispatchDuePolls() {
    const connections = yield* ProviderConnections;

    if (connections.listSesDueForHealthPoll === undefined) {
      return 0;
    }

    const queue = yield* Queue;
    const now = yield* DateTime.now;
    const cutoff = DateTime.subtractDuration(now, SES_HEALTH_POLL_STALE_AFTER);
    let dispatched = 0;
    let cursor: DueSesHealthPollCursor | undefined;

    while (dispatched < DUE_SES_HEALTH_MAX_PER_TICK) {
      const remaining = DUE_SES_HEALTH_MAX_PER_TICK - dispatched;
      const limit = Math.min(DUE_SES_HEALTH_BATCH_SIZE, remaining);

      const due = yield* connections.listSesDueForHealthPoll(
        cutoff,
        limit,
        cursor
      );

      if (due.length === 0) {
        break;
      }

      yield* queue.enqueue(
        due.map(
          (entry) =>
            new PollSesAccountHealth({
              organizationId: entry.organizationId,
              providerConnectionId: entry.providerConnectionId,
            })
        )
      );

      dispatched += due.length;

      if (due.length < limit) {
        break;
      }

      const last = due.at(-1);

      if (last === undefined) {
        break;
      }

      cursor = {
        healthCheckedAt: last.healthCheckedAt,
        providerConnectionId: last.providerConnectionId,
      };
    }

    return dispatched;
  }
);
