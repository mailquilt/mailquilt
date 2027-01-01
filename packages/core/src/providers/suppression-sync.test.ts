import { assert, describe, it } from "@effect/vitest";
import {
  MailgunConnection,
  OrganizationIdSchema,
  PostmarkConnection,
  ProviderConnectionIdSchema,
  SendGridConnection,
  SesConnection,
  SmtpConnection,
} from "@repo/domain";
import { DateTime, Effect, Layer, Redacted } from "effect";

import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Queue, QUEUE_RETRIES } from "../queue/queue.ts";
import type { QueueMessage } from "../queue/queue.ts";
import { Scheduler } from "../queue/scheduler.ts";
import { ProviderConnections } from "./provider-connections.ts";
import { SesProvider } from "./ses/ses-provider.ts";
import { SyncProviderSuppression } from "./suppression-sync-job.ts";
import {
  enqueueProviderSuppressionSync,
  syncProviderSuppression,
} from "./suppression-sync-service.ts";
import { ProviderSuppressionSyncError } from "./suppression-sync.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const SES_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const PM_ID = ProviderConnectionIdSchema.make("pcn_01h455vb4pex5vsknk084sn02r");
const MG_ID = ProviderConnectionIdSchema.make("pcn_01h455vb4pex5vsknk084sn02s");
const SG_ID = ProviderConnectionIdSchema.make("pcn_01h455vb4pex5vsknk084sn02t");

const SMTP_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02v"
);

const NOW = DateTime.makeUnsafe("2026-12-20T12:00:00Z");

const makeSes = (enabled: boolean, includeUnsubscribes: boolean) =>
  new SesConnection({
    createdAt: NOW,
    defaultForCampaigns: true,
    defaultForTransactional: true,
    emailsPerMinute: null,
    from: { email: "news@acme.example", name: "Acme" },
    id: SES_ID,
    name: "SES",
    provider: "ses",
    ses: {
      authMode: "access-key",
      bouncePreflight: null,
      configurationSetName: null,
      enforcementStatus: null,
      healthCheckedAt: null,
      productionAccessEnabled: true,
      region: "us-east-1",
      roleArn: null,
      sendingEnabled: true,
      snsConfirmedAt: null,
      tenantName: "client-acme",
      tenantStatus: "ENABLED",
      tenantStatusCause: null,
      tenantStatusOrigin: null,
      tenantStatusUpdatedAt: null,
    },
    suppressionSync: {
      enabled,
      includeUnsubscribes,
      lastError: null,
      lastErrorAt: null,
      retryingCount: 0,
    },
  });

const makePostmark = (enabled: boolean, includeUnsubscribes: boolean) =>
  new PostmarkConnection({
    createdAt: NOW,
    defaultForCampaigns: false,
    defaultForTransactional: false,
    emailsPerMinute: null,
    from: { email: "news@acme.example", name: "Acme" },
    id: PM_ID,
    name: "Postmark",
    postmark: {
      messageStream: "broadcast",
      streamType: "broadcast",
      webhookConfigured: true,
    },
    provider: "postmark",
    suppressionSync: {
      enabled,
      includeUnsubscribes,
      lastError: null,
      lastErrorAt: null,
      retryingCount: 0,
    },
  });

const makeMailgun = (enabled: boolean, includeUnsubscribes: boolean) =>
  new MailgunConnection({
    createdAt: NOW,
    defaultForCampaigns: false,
    defaultForTransactional: false,
    emailsPerMinute: null,
    from: { email: "news@acme.example", name: "Acme" },
    id: MG_ID,
    mailgun: {
      domain: "mg.acme.example",
      region: "us",
      webhookConfigured: true,
    },
    name: "Mailgun",
    provider: "mailgun",
    suppressionSync: {
      enabled,
      includeUnsubscribes,
      lastError: null,
      lastErrorAt: null,
      retryingCount: 0,
    },
  });

const makeSendGrid = (enabled: boolean, includeUnsubscribes: boolean) =>
  new SendGridConnection({
    createdAt: NOW,
    defaultForCampaigns: false,
    defaultForTransactional: false,
    emailsPerMinute: null,
    from: { email: "news@acme.example", name: "Acme" },
    id: SG_ID,
    name: "SendGrid",
    provider: "sendgrid",
    sendgrid: { webhookConfigured: true, webhookId: null },
    suppressionSync: {
      enabled,
      includeUnsubscribes,
      lastError: null,
      lastErrorAt: null,
      retryingCount: 0,
    },
  });

const makeSmtp = () =>
  new SmtpConnection({
    bounceMailbox: null,
    createdAt: NOW,
    defaultForCampaigns: false,
    defaultForTransactional: false,
    emailsPerMinute: null,
    from: { email: "news@acme.example", name: "Acme" },
    id: SMTP_ID,
    name: "SMTP",
    provider: "smtp",
    signsIn: true,
    smtp: { host: "smtp.acme.example", port: 587, security: "starttls" },
    webhookConfigured: false,
  });

describe("downstream suppression sync queue service", () => {
  it.effect(
    "enqueues only enabled supported connections and gates unsubscribes on includeUnsubscribes",
    () =>
      Effect.gen(function* gatesEnqueueBySettings() {
        const enqueued: QueueMessage[] = [];

        const layer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([
              makeSes(true, false),
              makePostmark(true, true),
              makeMailgun(false, true),
              makeSendGrid(true, false),
              makeSmtp(),
            ]),
          }),
          Layer.mock(Queue, {
            enqueue: (messages) =>
              Effect.sync(() => {
                enqueued.push(...messages);
              }),
          })
        );

        yield* enqueueProviderSuppressionSync(ORG_ID, "hard-bounce", [
          "bounce@example.com",
          "BOUNCE@example.com",
        ]).pipe(Effect.provide(layer));

        assert.deepStrictEqual(
          enqueued.map((msg) =>
            msg._tag === "SyncProviderSuppression"
              ? msg.providerConnectionId
              : ""
          ),
          [SES_ID, PM_ID, SG_ID]
        );

        enqueued.length = 0;

        yield* enqueueProviderSuppressionSync(ORG_ID, "unsubscribe", [
          "optout@example.com",
        ]).pipe(Effect.provide(layer));

        assert.deepStrictEqual(
          enqueued.map((msg) =>
            msg._tag === "SyncProviderSuppression"
              ? msg.providerConnectionId
              : ""
          ),
          [PM_ID]
        );
      })
  );

  it.effect("never fails or blocks callers when Queue.enqueue fails", () =>
    Effect.gen(function* swallowsEnqueueFailure() {
      const layer = Layer.mergeAll(
        Layer.succeed(CurrentOrganization, { id: ORG_ID }),
        Layer.mock(ProviderConnections, {
          all: Effect.succeed([makeSes(true, true)]),
        }),
        Layer.mock(Queue, {
          enqueue: () => Effect.die(new Error("pg-boss unavailable")),
        })
      );

      yield* enqueueProviderSuppressionSync(ORG_ID, "unsubscribe", [
        "alice@example.com",
      ]).pipe(Effect.provide(layer));
    })
  );

  it.effect(
    "records retry telemetry on transient failure, schedules Retry-After delays, and clears telemetry on retry success",
    () =>
      Effect.gen(function* tracksTelemetryAndRetries() {
        const failures: {
          readonly error: string;
          readonly retryingDelta: number;
        }[] = [];

        const successes: { readonly wasRetry: boolean }[] = [];

        const scheduled: {
          readonly at: DateTime.Utc;
          readonly msg: QueueMessage;
        }[] = [];

        let mode: "429-long" | "500" | "403" | "ok" = "500";
        const connection = makeSes(true, false);

        const layer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(ProviderConnections, {
            recordSuppressionSyncFailure: (_id, input) =>
              Effect.sync(() => {
                failures.push({
                  error: input.error,
                  retryingDelta: input.retryingDelta,
                });
              }),
            recordSuppressionSyncSuccess: (_id, input) =>
              Effect.sync(() => {
                successes.push(input);
              }),
            withCredentials: () =>
              Effect.succeed({
                connection,
                credentials: {
                  accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                  secretAccessKey: Redacted.make("secret"),
                },
                provider: "ses" as const,
              }),
          }),
          Layer.mock(SesProvider, {
            pushSuppression: () => {
              if (mode === "ok") {
                return Effect.void;
              }

              if (mode === "429-long") {
                return Effect.fail(
                  new ProviderSuppressionSyncError({
                    detail: "SES rate limited suppression sync (HTTP 429).",
                    retryAfterSeconds: 180,
                    retryable: true,
                    statusCode: 429,
                  })
                );
              }

              if (mode === "403") {
                return Effect.fail(
                  new ProviderSuppressionSyncError({
                    detail:
                      "SES rejected suppression sync credentials (HTTP 403).",
                    retryAfterSeconds: null,
                    retryable: false,
                    statusCode: 403,
                  })
                );
              }

              return Effect.fail(
                new ProviderSuppressionSyncError({
                  detail: "SES returned HTTP 500 while syncing a suppression.",
                  retryAfterSeconds: null,
                  retryable: true,
                  statusCode: 500,
                })
              );
            },
          }),
          Layer.mock(Scheduler, {
            schedule: (msg, at) =>
              Effect.sync(() => {
                scheduled.push({ at, msg });
              }),
          })
        );

        const msg = new SyncProviderSuppression({
          email: "bounce@example.com",
          organizationId: ORG_ID,
          providerConnectionId: SES_ID,
          reason: "hard-bounce",
        });

        const deferred1 = yield* Effect.flip(
          syncProviderSuppression(msg, 1).pipe(Effect.provide(layer))
        );

        assert.strictEqual(deferred1._tag, "ProviderSuppressionSyncDeferred");
        assert.strictEqual(failures[0]?.retryingDelta, 1);

        const deferred2 = yield* Effect.flip(
          syncProviderSuppression(msg, 2).pipe(Effect.provide(layer))
        );

        assert.strictEqual(deferred2._tag, "ProviderSuppressionSyncDeferred");
        assert.strictEqual(failures[1]?.retryingDelta, 0);

        mode = "429-long";
        yield* syncProviderSuppression(msg, 1).pipe(Effect.provide(layer));
        assert.strictEqual(scheduled.length, 1);
        assert.strictEqual(scheduled[0]?.msg._tag, "SyncProviderSuppression");

        if (scheduled[0]?.msg._tag === "SyncProviderSuppression") {
          assert.strictEqual(scheduled[0].msg.scheduledAttempt, 2);
        }

        mode = "403";
        yield* syncProviderSuppression(msg, 2).pipe(Effect.provide(layer));
        assert.strictEqual(failures.at(-1)?.retryingDelta, -1);

        mode = "500";
        yield* syncProviderSuppression(msg, QUEUE_RETRIES + 1).pipe(
          Effect.provide(layer)
        );
        assert.strictEqual(failures.at(-1)?.retryingDelta, -1);

        mode = "ok";
        yield* syncProviderSuppression(msg, 2).pipe(Effect.provide(layer));
        assert.deepStrictEqual(successes, [{ wasRetry: true }]);
      })
  );

  it.effect(
    "combines scheduledAttempt with pgBossAttempt so Retry-After never resets retry budget",
    () =>
      Effect.gen(function* preservesAttemptBudget() {
        const failures: {
          readonly error: string;
          readonly retryingDelta: number;
        }[] = [];

        const connection = makeSes(true, false);

        const layer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(ProviderConnections, {
            recordSuppressionSyncFailure: (_id, input) =>
              Effect.sync(() => {
                failures.push({
                  error: input.error,
                  retryingDelta: input.retryingDelta,
                });
              }),
            withCredentials: () =>
              Effect.succeed({
                connection,
                credentials: {
                  accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                  secretAccessKey: Redacted.make("secret"),
                },
                provider: "ses" as const,
              }),
          }),
          Layer.mock(SesProvider, {
            pushSuppression: () =>
              Effect.fail(
                new ProviderSuppressionSyncError({
                  detail: "SES returned HTTP 500 while syncing a suppression.",
                  retryAfterSeconds: null,
                  retryable: true,
                  statusCode: 500,
                })
              ),
          })
        );

        const scheduledMsg = new SyncProviderSuppression({
          email: "bounce@example.com",
          organizationId: ORG_ID,
          providerConnectionId: SES_ID,
          reason: "hard-bounce",
          scheduledAttempt: QUEUE_RETRIES,
        });

        const deferredOnAttempt5 = yield* Effect.flip(
          syncProviderSuppression(scheduledMsg, 1).pipe(Effect.provide(layer))
        );

        assert.strictEqual(
          deferredOnAttempt5._tag,
          "ProviderSuppressionSyncDeferred"
        );
        assert.strictEqual(failures[0]?.retryingDelta, 0);

        yield* syncProviderSuppression(scheduledMsg, 2).pipe(
          Effect.provide(layer)
        );
        assert.strictEqual(failures[1]?.retryingDelta, -1);
      })
  );

  it.effect(
    "releases retrying slot when eligibility changes mid-retry and skips removed manual suppressions",
    () =>
      Effect.gen(function* handlesMidRetryCancellation() {
        let released = 0;
        let pushed = 0;
        let connection = makeSes(true, false);

        const layer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(ProviderConnections, {
            recordSuppressionSyncSuccess: () => Effect.void,
            releaseSuppressionSyncRetry: () =>
              Effect.sync(() => {
                released += 1;
              }),
            withCredentials: () =>
              Effect.succeed({
                connection,
                credentials: {
                  accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                  secretAccessKey: Redacted.make("secret"),
                },
                provider: "ses" as const,
              }),
          }),
          Layer.mock(SesProvider, {
            pushSuppression: () =>
              Effect.sync(() => {
                pushed += 1;
              }),
          })
        );

        yield* syncProviderSuppression(
          new SyncProviderSuppression({
            email: "optout@example.com",
            organizationId: ORG_ID,
            providerConnectionId: SES_ID,
            reason: "unsubscribe",
          }),
          2
        ).pipe(Effect.provide(layer));

        assert.strictEqual(pushed, 0);
        assert.strictEqual(released, 1);

        connection = makeSes(true, true);

        yield* syncProviderSuppression(
          new SyncProviderSuppression({
            email: "removed@example.com",
            organizationId: ORG_ID,
            providerConnectionId: SES_ID,
            reason: "manual",
          }),
          2,
          { isStillSuppressed: () => Effect.succeed(false) }
        ).pipe(Effect.provide(layer));

        assert.strictEqual(pushed, 0);
        assert.strictEqual(released, 2);
      })
  );

  it.effect(
    "skips retried unsubscribe sync when Opt-out was lifted and still pushes when opted out or suppressed",
    () =>
      Effect.gen(function* checksOptOutStateOnUnsubscribeRetry() {
        let released = 0;
        let pushed = 0;
        const connection = makeSes(true, true);

        const layer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(ProviderConnections, {
            recordSuppressionSyncSuccess: () => Effect.void,
            releaseSuppressionSyncRetry: () =>
              Effect.sync(() => {
                released += 1;
              }),
            withCredentials: () =>
              Effect.succeed({
                connection,
                credentials: {
                  accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                  secretAccessKey: Redacted.make("secret"),
                },
                provider: "ses" as const,
              }),
          }),
          Layer.mock(SesProvider, {
            pushSuppression: () =>
              Effect.sync(() => {
                pushed += 1;
              }),
          })
        );

        const msg = new SyncProviderSuppression({
          email: "lifted@example.com",
          organizationId: ORG_ID,
          providerConnectionId: SES_ID,
          reason: "unsubscribe",
        });

        yield* syncProviderSuppression(msg, 2, {
          isStillOptedOut: () => Effect.succeed(false),
          isStillSuppressed: () => Effect.succeed(false),
        }).pipe(Effect.provide(layer));

        assert.strictEqual(pushed, 0);
        assert.strictEqual(released, 1);

        yield* syncProviderSuppression(msg, 2, {
          isStillOptedOut: () => Effect.succeed(true),
          isStillSuppressed: () => Effect.succeed(false),
        }).pipe(Effect.provide(layer));

        assert.strictEqual(pushed, 1);
        assert.strictEqual(released, 1);

        yield* syncProviderSuppression(msg, 2, {
          isStillOptedOut: () => Effect.succeed(false),
          isStillSuppressed: () => Effect.succeed(true),
        }).pipe(Effect.provide(layer));

        assert.strictEqual(pushed, 2);
        assert.strictEqual(released, 1);
      })
  );

  it.effect(
    "releases retry slot when provider adapter omits pushSuppression on attempt > 1",
    () =>
      Effect.gen(function* releasesRetrySlotOnMissingAdapterPush() {
        let released = 0;
        const connection = makeSes(true, false);

        const layer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(ProviderConnections, {
            recordSuppressionSyncSuccess: () => Effect.void,
            releaseSuppressionSyncRetry: () =>
              Effect.sync(() => {
                released += 1;
              }),
            withCredentials: () =>
              Effect.succeed({
                connection,
                credentials: {
                  accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                  secretAccessKey: Redacted.make("secret"),
                },
                provider: "ses" as const,
              }),
          })
        );

        yield* syncProviderSuppression(
          new SyncProviderSuppression({
            email: "bounce@example.com",
            organizationId: ORG_ID,
            providerConnectionId: SES_ID,
            reason: "hard-bounce",
          }),
          2
        ).pipe(Effect.provide(layer));

        assert.strictEqual(released, 1);
      })
  );
});
