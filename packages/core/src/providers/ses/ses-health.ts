import type {
  OrganizationId,
  ProviderConnectionId,
  SesEnforcementStatus,
  SesTenantStatusOrigin,
} from "@repo/domain";
import { DateTime, Duration, Effect, Option } from "effect";

import { isOrganizationBillingReadOnly } from "../../billing/billing.ts";
import { notifyOwnersCampaignAutoPaused } from "../../delivery/delivery-feedback.ts";
import {
  sendSesHealthAlertEmail,
  sendSesTenantDisabledEmail,
} from "../../instance/system-mailer.ts";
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
  readonly healthCheckedAtText?: string | null;
  readonly providerConnectionId: ProviderConnectionId;
}

/** One SES connection reference due for an hourly `GetAccount` health check. */
export interface DueSesHealthPoll {
  readonly healthCheckedAt: DateTime.Utc | null;
  readonly healthCheckedAtText?: string | null;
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
 * Alerts every owner of the current Organization through the System Mailer
 * once when a configured AWS SES tenant transitions to `DISABLED`.
 */
export const notifyOwnersSesTenantDisabled = (input: {
  readonly cause: string | null;
  readonly connectionName: string;
  readonly origin: SesTenantStatusOrigin | null;
  readonly region: string;
  readonly tenantName: string;
}) =>
  Effect.gen(function* alertOwnersSesTenantDisabled() {
    const organizations = yield* Organizations;
    const { organizationName, ownerEmails } = yield* organizations.ownerEmails;
    const seen = new Set<string>();

    for (const email of ownerEmails) {
      const normalized = email.trim().toLowerCase();

      if (!seen.has(normalized)) {
        seen.add(normalized);
        yield* sendSesTenantDisabledEmail({
          cause: input.cause,
          connectionName: input.connectionName,
          organizationName,
          origin: input.origin,
          region: input.region,
          tenantName: input.tenantName,
          to: email,
        });
      }
    }
  });

const pollSesTenantHealthForConnection = (input: {
  readonly connections: typeof ProviderConnections.Service;
  readonly providerConnectionId: ProviderConnectionId;
  readonly ses: typeof SesProvider.Service;
  readonly sesSettings: {
    readonly account: typeof SesProvider.Service extends never
      ? never
      : Parameters<typeof SesProvider.Service.send>[0]["account"];
    readonly credentials: Parameters<
      typeof SesProvider.Service.send
    >[0]["credentials"];
  };
  readonly tenantName: string | null;
}) =>
  Effect.gen(function* pollTenantHealth() {
    if (
      input.tenantName === null ||
      input.ses.tenantHealth === undefined ||
      input.connections.recordSesTenantStatus === undefined
    ) {
      return;
    }

    const tenantSnapshot = yield* input.ses.tenantHealth(input.sesSettings);

    if (Option.isNone(tenantSnapshot)) {
      return;
    }

    const tenantOutcome = yield* input.connections.recordSesTenantStatus(
      input.providerConnectionId,
      {
        cause: tenantSnapshot.value.cause,
        origin: tenantSnapshot.value.origin,
        region: input.sesSettings.account.region,
        status: tenantSnapshot.value.status,
        tenantName: tenantSnapshot.value.tenantName,
        updatedAt: tenantSnapshot.value.updatedAt,
      }
    );

    if (Option.isNone(tenantOutcome)) {
      return;
    }

    if (tenantOutcome.value.shouldAlert) {
      yield* notifyOwnersSesTenantDisabled({
        cause: tenantSnapshot.value.cause,
        connectionName: tenantOutcome.value.connectionName,
        origin: tenantSnapshot.value.origin,
        region: tenantOutcome.value.region,
        tenantName: tenantOutcome.value.tenantName,
      });
    }

    for (const paused of tenantOutcome.value.pausedCampaigns) {
      yield* notifyOwnersCampaignAutoPaused(paused);
    }
  });

/**
 * Polls SESv2 `GetAccount` (and optionally `GetTenant` + `GetReputationEntity`
 * when `tenantName` is configured) for one Amazon SES Provider Connection
 * inside `CurrentOrganization`, persists account and tenant health status,
 * notifies Organization owners once per degradation, and pauses active
 * campaigns if a configured tenant is `DISABLED` (ADR 0032). Narrow send-only
 * credentials degrade gracefully without raising alerts.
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

    const sesSettings = {
      account: opened.value.connection.ses,
      credentials: opened.value.credentials,
    };

    if (ses.accountHealth !== undefined) {
      const snapshot = yield* ses.accountHealth(sesSettings);

      if (Option.isNone(snapshot)) {
        if (connections.touchSesHealthCheckedAt !== undefined) {
          yield* connections.touchSesHealthCheckedAt(providerConnectionId, now);
        }
      } else {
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
      }
    }

    yield* pollSesTenantHealthForConnection({
      connections,
      providerConnectionId,
      ses,
      sesSettings,
      tenantName: opened.value.connection.ses.tenantName,
    });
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
    const seen = new Set<ProviderConnectionId>();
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

      const fresh: DueSesHealthPoll[] = [];

      for (const entry of due) {
        if (!seen.has(entry.providerConnectionId)) {
          seen.add(entry.providerConnectionId);
          fresh.push(entry);
        }
      }

      if (fresh.length === 0) {
        break;
      }

      yield* queue.enqueue(
        fresh.map(
          (entry) =>
            new PollSesAccountHealth({
              organizationId: entry.organizationId,
              providerConnectionId: entry.providerConnectionId,
            })
        )
      );

      dispatched += fresh.length;

      if (due.length < limit) {
        break;
      }

      const last = due.at(-1);

      if (last === undefined) {
        break;
      }

      cursor =
        last.healthCheckedAtText === undefined
          ? {
              healthCheckedAt: last.healthCheckedAt,
              providerConnectionId: last.providerConnectionId,
            }
          : {
              healthCheckedAt: last.healthCheckedAt,
              healthCheckedAtText: last.healthCheckedAtText,
              providerConnectionId: last.providerConnectionId,
            };
    }

    return dispatched;
  }
);
