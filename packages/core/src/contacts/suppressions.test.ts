import { assert, describe, it } from "@effect/vitest";
import {
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SendFailed,
  SesConnection,
  SuppressionIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Redacted } from "effect";

import { CurrentOrganization } from "../organizations/current-organization.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { SesProvider } from "../providers/ses/ses-provider.ts";
import { SyncProviderSuppression } from "../providers/suppression-sync-job.ts";
import { Queue } from "../queue/queue.ts";
import type { QueueMessage } from "../queue/queue.ts";
import {
  addSuppressions,
  removeSuppression,
  Suppressions,
  syncSesTenantSuppressions,
} from "./suppressions.ts";
import { SyncSesTenantSuppressions } from "./sync-ses-tenant-suppressions-job.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const TENANT_CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const PLAIN_CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02r"
);

const SUPPRESSION_ID = SuppressionIdSchema.make(
  "sup_01h455vb4pex5vsknk084sn02q"
);

const NOW = DateTime.makeUnsafe("2026-12-30T10:00:00.000Z");

const makeSesConnection = (
  id: typeof TENANT_CONN_ID,
  tenantName: string | null,
  suppressionSyncEnabled = tenantName !== null
) =>
  new SesConnection({
    createdAt: NOW,
    defaultForCampaigns: tenantName !== null,
    defaultForTransactional: false,
    emailsPerMinute: null,
    from: { email: "news@acme.example", name: "Acme" },
    id,
    name: tenantName === null ? "Plain SES" : "Tenant SES",
    provider: "ses",
    suppressionSync: {
      enabled: suppressionSyncEnabled,
      includeUnsubscribes: false,
      lastError: null,
      lastErrorAt: null,
      retryingCount: 0,
    },
    ses: {
      authMode: "access-key",
      bouncePreflight: null,
      configurationSetName: null,
      enforcementStatus: "HEALTHY",
      healthCheckedAt: NOW,
      productionAccessEnabled: true,
      region: "us-east-1",
      roleArn: null,
      sendingEnabled: true,
      snsConfirmedAt: null,
      tenantName,
      tenantStatus: tenantName === null ? null : "ENABLED",
      tenantStatusCause: null,
      tenantStatusOrigin: null,
      tenantStatusUpdatedAt: null,
    },
  });

describe("manual suppression SES tenant sync", () => {
  it.effect(
    "enqueues async SyncSesTenantSuppressions only for newly inserted emails so already-suppressed complaints are never synced as BOUNCE",
    () =>
      Effect.gen(function* enqueuesOnlyNewEmailsWithoutBlocking() {
        const tenantConn = makeSesConnection(TENANT_CONN_ID, "client-acme");
        const plainConn = makeSesConnection(PLAIN_CONN_ID, null);
        const existingComplaints = new Set(["complained@example.com"]);
        const enqueued: QueueMessage[] = [];
        let syncSesCallsDuringRequest = 0;

        const layer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(Queue, {
            enqueue: (messages) =>
              Effect.sync(() => {
                enqueued.push(...messages);
              }),
          }),
          Layer.mock(Suppressions, {
            add: (emails) => {
              const addedEmails = emails.filter(
                (email) => !existingComplaints.has(email.toLowerCase())
              );

              return Effect.succeed({
                addedEmails,
                result: {
                  added: addedEmails.length,
                  alreadySuppressed: emails.length - addedEmails.length,
                },
              });
            },
            removeReturningEmail: () => Effect.succeed("removed@example.com"),
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([tenantConn, plainConn]),
          }),
          Layer.mock(SesProvider, {
            deleteSuppressedDestination: () =>
              Effect.sync(() => {
                syncSesCallsDuringRequest += 1;
              }),
            putSuppressedDestination: () =>
              Effect.sync(() => {
                syncSesCallsDuringRequest += 1;
              }),
          })
        );

        const added = yield* addSuppressions([
          "complained@example.com",
          "newly-added@example.com",
        ]).pipe(Effect.provide(layer));

        assert.deepStrictEqual(added, { added: 1, alreadySuppressed: 1 });
        assert.strictEqual(syncSesCallsDuringRequest, 0);

        const onlyExisting = yield* addSuppressions([
          "complained@example.com",
        ]).pipe(Effect.provide(layer));

        assert.deepStrictEqual(onlyExisting, {
          added: 0,
          alreadySuppressed: 1,
        });

        yield* removeSuppression(SUPPRESSION_ID).pipe(Effect.provide(layer));
        assert.strictEqual(syncSesCallsDuringRequest, 0);

        assert.deepStrictEqual(enqueued, [
          new SyncProviderSuppression({
            email: "newly-added@example.com",
            organizationId: ORG_ID,
            providerConnectionId: TENANT_CONN_ID,
            reason: "manual",
          }),
          new SyncSesTenantSuppressions({
            action: "remove",
            emails: ["removed@example.com"],
            organizationId: ORG_ID,
          }),
        ]);
      })
  );

  it.effect(
    "skips enqueuing SyncSesTenantSuppressions when no SES connection configures a tenantName or sync is disabled",
    () =>
      Effect.gen(function* skipsWhenNoTenantConnection() {
        const plainConn = makeSesConnection(PLAIN_CONN_ID, null);

        const disabledTenantConn = makeSesConnection(
          TENANT_CONN_ID,
          "client-acme",
          false
        );

        const enqueued: QueueMessage[] = [];

        const layer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(Queue, {
            enqueue: (messages) =>
              Effect.sync(() => {
                enqueued.push(...messages);
              }),
          }),
          Layer.mock(Suppressions, {
            add: (emails) =>
              Effect.succeed({
                addedEmails: [...emails],
                result: { added: emails.length, alreadySuppressed: 0 },
              }),
            remove: () => Effect.void,
            removeReturningEmail: () => Effect.succeed("removed@example.com"),
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([plainConn, disabledTenantConn]),
          })
        );

        yield* addSuppressions(["manual@example.com"]).pipe(
          Effect.provide(layer)
        );
        yield* removeSuppression(SUPPRESSION_ID).pipe(Effect.provide(layer));

        assert.lengthOf(enqueued, 0);
      })
  );

  it.effect(
    "syncSesTenantSuppressions best-effort syncs added and removed manual suppressions only to SES connections with tenantName and never fails on IAM denial",
    () =>
      Effect.gen(function* syncsManualSuppressionsSafely() {
        const tenantConn = makeSesConnection(TENANT_CONN_ID, "client-acme");
        const plainConn = makeSesConnection(PLAIN_CONN_ID, null);

        const sesOps: {
          readonly emailAddress: string;
          readonly op: "delete" | "put";
          readonly reason?: string;
          readonly tenantName: string | null;
        }[] = [];

        let failSes = false;

        const suppressed = new Map<
          string,
          "manual" | "hard-bounce" | "complaint"
        >([
          ["manual@example.com", "manual"],
          ["iam-denied@example.com", "manual"],
        ]);

        const layer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(Suppressions, {
            exportBatch: (filter) => {
              const search = filter.search?.toLowerCase() ?? "";

              const rows: {
                readonly createdAt: typeof NOW;
                readonly email: string;
                readonly reason: "manual" | "hard-bounce" | "complaint";
              }[] = [];

              for (const [email, reason] of suppressed.entries()) {
                if (email.toLowerCase().includes(search)) {
                  rows.push({ createdAt: NOW, email, reason });
                }
              }

              return Effect.succeed({ nextCursor: null, rows });
            },
            reasonByEmail: (email) =>
              Effect.succeed(suppressed.get(email.toLowerCase()) ?? null),
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([tenantConn, plainConn]),
            withCredentials: (id) =>
              Effect.succeed({
                connection: id === TENANT_CONN_ID ? tenantConn : plainConn,
                credentials: {
                  accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                  secretAccessKey: Redacted.make("secret"),
                },
                provider: "ses" as const,
              }),
          }),
          Layer.mock(SesProvider, {
            deleteSuppressedDestination: (settings, emailAddress) => {
              sesOps.push({
                emailAddress,
                op: "delete",
                tenantName: settings.account.tenantName ?? null,
              });

              if (failSes) {
                return Effect.fail(
                  new SendFailed({
                    detail: "AccessDeniedException",
                    reason: "auth",
                  })
                );
              }

              return Effect.void;
            },
            putSuppressedDestination: (settings, input) => {
              sesOps.push({
                emailAddress: input.emailAddress,
                op: "put",
                reason: input.reason,
                tenantName: settings.account.tenantName ?? null,
              });

              if (failSes) {
                return Effect.fail(
                  new SendFailed({
                    detail: "AccessDeniedException",
                    reason: "auth",
                  })
                );
              }

              return Effect.void;
            },
          })
        );

        yield* syncSesTenantSuppressions(
          new SyncSesTenantSuppressions({
            action: "add",
            emails: ["manual@example.com"],
            organizationId: ORG_ID,
          })
        ).pipe(Effect.provide(layer));

        failSes = true;

        yield* syncSesTenantSuppressions(
          new SyncSesTenantSuppressions({
            action: "add",
            emails: ["iam-denied@example.com"],
            organizationId: ORG_ID,
          })
        ).pipe(Effect.provide(layer));

        yield* syncSesTenantSuppressions(
          new SyncSesTenantSuppressions({
            action: "remove",
            emails: ["removed@example.com"],
            organizationId: ORG_ID,
          })
        ).pipe(Effect.provide(layer));

        assert.deepStrictEqual(sesOps, [
          {
            emailAddress: "manual@example.com",
            op: "put",
            reason: "BOUNCE",
            tenantName: "client-acme",
          },
          {
            emailAddress: "iam-denied@example.com",
            op: "put",
            reason: "BOUNCE",
            tenantName: "client-acme",
          },
          {
            emailAddress: "removed@example.com",
            op: "delete",
            tenantName: "client-acme",
          },
        ]);
      })
  );

  it.effect(
    "syncSesTenantSuppressions reconciles against live Suppressions state so out-of-order jobs never delete active suppressions or re-suppress removed addresses",
    () =>
      Effect.gen(function* reconcilesAgainstLiveSuppressions() {
        const tenantConn = makeSesConnection(TENANT_CONN_ID, "client-acme");

        const liveSuppressions = new Map<
          string,
          "manual" | "hard-bounce" | "complaint" | "unsubscribed"
        >([
          ["bounced@example.com", "hard-bounce"],
          ["complained@example.com", "complaint"],
          ["readded@example.com", "manual"],
          ["still-manual@example.com", "manual"],
          ["upgraded-complaint@example.com", "complaint"],
          ["other+user@example.com", "hard-bounce"],
        ]);

        const sesOps: {
          readonly emailAddress: string;
          readonly op: "delete" | "put";
          readonly reason?: string;
        }[] = [];

        const layer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(Suppressions, {
            exportBatch: (filter) => {
              const search = filter.search?.toLowerCase() ?? "";

              const rows: {
                readonly createdAt: typeof NOW;
                readonly email: string;
                readonly reason:
                  | "manual"
                  | "hard-bounce"
                  | "complaint"
                  | "unsubscribed";
              }[] = [];

              for (const [email, reason] of liveSuppressions.entries()) {
                if (email.toLowerCase().includes(search)) {
                  rows.push({ createdAt: NOW, email, reason });
                }
              }

              return Effect.succeed({ nextCursor: null, rows });
            },
            reasonByEmail: (email) =>
              Effect.succeed(liveSuppressions.get(email.toLowerCase()) ?? null),
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([tenantConn]),
            withCredentials: () =>
              Effect.succeed({
                connection: tenantConn,
                credentials: {
                  accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                  secretAccessKey: Redacted.make("secret"),
                },
                provider: "ses" as const,
              }),
          }),
          Layer.mock(SesProvider, {
            deleteSuppressedDestination: (_settings, emailAddress) =>
              Effect.sync(() => {
                sesOps.push({ emailAddress, op: "delete" });
              }),
            putSuppressedDestination: (_settings, input) =>
              Effect.sync(() => {
                sesOps.push({
                  emailAddress: input.emailAddress,
                  op: "put",
                  reason: input.reason,
                });
              }),
          })
        );

        yield* syncSesTenantSuppressions(
          new SyncSesTenantSuppressions({
            action: "remove",
            emails: [
              "bounced@example.com",
              "complained@example.com",
              "readded@example.com",
              "actually-removed@example.com",
              "user@example.com",
            ],
            organizationId: ORG_ID,
          })
        ).pipe(Effect.provide(layer));

        yield* syncSesTenantSuppressions(
          new SyncSesTenantSuppressions({
            action: "add",
            emails: [
              "already-unblocked@example.com",
              "still-manual@example.com",
              "upgraded-complaint@example.com",
            ],
            organizationId: ORG_ID,
          })
        ).pipe(Effect.provide(layer));

        const sortedOps = [...sesOps].toSorted((left, right) =>
          left.emailAddress.localeCompare(right.emailAddress)
        );

        assert.deepStrictEqual(sortedOps, [
          {
            emailAddress: "actually-removed@example.com",
            op: "delete",
          },
          {
            emailAddress: "still-manual@example.com",
            op: "put",
            reason: "BOUNCE",
          },
          {
            emailAddress: "upgraded-complaint@example.com",
            op: "put",
            reason: "COMPLAINT",
          },
          {
            emailAddress: "user@example.com",
            op: "delete",
          },
        ]);
      })
  );

  it.effect(
    "syncs manual suppression removals to account-level SES connections without tenantName and swallows enqueue defects after local deletion",
    () =>
      Effect.gen(function* syncsAccountLevelSesAndSwallowsEnqueueDefects() {
        const accountSesConn = makeSesConnection(PLAIN_CONN_ID, null, true);
        const enqueued: QueueMessage[] = [];

        const deletedAddresses: {
          readonly emailAddress: string;
          readonly tenantName: string | null;
        }[] = [];

        const layer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(Queue, {
            enqueue: (messages) =>
              Effect.sync(() => {
                enqueued.push(...messages);
              }),
          }),
          Layer.mock(Suppressions, {
            reasonByEmail: () => Effect.succeed(null),
            removeReturningEmail: () =>
              Effect.succeed("account-level@example.com"),
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([accountSesConn]),
            withCredentials: () =>
              Effect.succeed({
                connection: accountSesConn,
                credentials: {
                  accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                  secretAccessKey: Redacted.make("secret"),
                },
                provider: "ses" as const,
              }),
          }),
          Layer.mock(SesProvider, {
            deleteSuppressedDestination: (settings, emailAddress) =>
              Effect.sync(() => {
                deletedAddresses.push({
                  emailAddress,
                  tenantName: settings.account.tenantName ?? null,
                });
              }),
          })
        );

        yield* removeSuppression(SUPPRESSION_ID).pipe(Effect.provide(layer));

        assert.deepStrictEqual(enqueued, [
          new SyncSesTenantSuppressions({
            action: "remove",
            emails: ["account-level@example.com"],
            organizationId: ORG_ID,
          }),
        ]);

        yield* syncSesTenantSuppressions(
          new SyncSesTenantSuppressions({
            action: "remove",
            emails: ["account-level@example.com"],
            organizationId: ORG_ID,
          })
        ).pipe(Effect.provide(layer));

        assert.deepStrictEqual(deletedAddresses, [
          {
            emailAddress: "account-level@example.com",
            tenantName: null,
          },
        ]);

        const failingQueueLayer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(Queue, {
            enqueue: () => Effect.die(new Error("queue unavailable")),
          }),
          Layer.mock(Suppressions, {
            removeReturningEmail: () =>
              Effect.succeed("committed-delete@example.com"),
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([accountSesConn]),
          })
        );

        yield* removeSuppression(SUPPRESSION_ID).pipe(
          Effect.provide(failingQueueLayer)
        );
      })
  );
});
