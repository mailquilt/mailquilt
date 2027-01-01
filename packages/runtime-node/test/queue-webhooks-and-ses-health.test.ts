import { assert, describe, it as vitestIt } from "@effect/vitest";
import {
  AddressVerifier,
  Automations,
  BillingAccounts,
  Campaigns,
  Confirmations,
  ContactEventPartitions,
  ContactEvents,
  ContactImports,
  DeliveryEventPartitions,
  DeliveryFeedback,
  deploymentModeLayer,
  EventRetention,
  ImageCache,
  ImapClient,
  IncomingWebhooks,
  Integrations,
  MailgunProvider,
  OnboardingEmails,
  OperationalRetention,
  OperatorPostalAddress,
  Organizations,
  PollSesAccountHealth,
  LettermintProvider,
  PostmarkProvider,
  ProcessProviderFeedback,
  ProviderConnections,
  ProviderSetupSessions,
  PublicPagesUrl,
  PublicUrl,
  Queue,
  Scheduler,
  SecurityEvents,
  SecurityLogRetention,
  SendGridProvider,
  SendingDomains,
  SesProvider,
  SignedTokens,
  SignupPageCache,
  SmtpBounceMailboxes,
  SyncSesTenantSuppressions,
  SmtpProvider,
  Storage,
  SystemMailer,
  TrackingDomainCache,
  TransactionalMessages,
} from "@repo/core";
import {
  BillingAccountIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Function as Fn, Layer, Option } from "effect";
import { Dns } from "effect/net";
import { SqlClient } from "effect/sql";
import type {
  Job,
  JobInsert,
  PgBoss,
  UpdateQueueOptions,
  WorkHandler,
  WorkOptions,
} from "pg-boss";

import {
  acquireBoss,
  Boss,
  LEGACY_MESSAGES_QUEUE,
  makeQueueWorkersLive,
  PgBossQueueLive,
  POLL_SES_HEALTH_QUEUE,
  POLL_SES_HEALTH_QUEUE_OPTIONS,
  POLL_SMTP_BOUNCES_QUEUE,
  POLL_SMTP_BOUNCES_QUEUE_OPTIONS,
  PROVIDER_SUPPRESSION_SYNC_QUEUE,
  PRUNE_SNS_MESSAGES_QUEUE,
  QueueWorkersLive,
  SES_HEALTH_SCHEDULER_QUEUE,
  SMTP_BOUNCE_SCHEDULER_QUEUE,
  TRANSACTIONAL_QUEUE,
  WEBHOOK_FEEDBACK_QUEUE,
} from "../src/queue.ts";

const MAINTENANCE_QUEUE = "maintenance";

const minimalWorkerPorts = (overrides?: {
  readonly billingAccounts?: Layer.Layer<BillingAccounts>;
  readonly onboardingEmails?: Layer.Layer<OnboardingEmails>;
  readonly providerConnections?: Layer.Layer<ProviderConnections>;
  readonly queue?: Layer.Layer<Queue>;
}) =>
  Layer.mergeAll(
    Layer.mock(AddressVerifier, {}),
    Layer.mock(Automations, {}),
    overrides?.billingAccounts ?? Layer.mock(BillingAccounts, {}),
    Layer.mock(Campaigns, {
      pruneExpiredRecipients: () =>
        Effect.succeed({ deleted: 0, reachedLimit: false }),
    }),
    Layer.mock(Confirmations, {}),
    Layer.mock(ContactEventPartitions, {
      createAhead: () => Effect.void,
      dropOlderThan: () => Effect.succeed(0),
    }),
    Layer.mock(ContactEvents, {
      pruneExpiredIdempotencyKeys: () => Effect.succeed(0),
    }),
    Layer.mock(ContactImports, {
      pruneAbandonedPendingMapping: () => Effect.succeed(0),
    }),
    Layer.mock(DeliveryEventPartitions, {
      createAhead: () => Effect.void,
      dropOlderThan: () => Effect.succeed(0),
    }),
    Layer.mock(DeliveryFeedback, {
      pruneExpiredMessages: () => Effect.succeed(0),
    }),
    Layer.mock(Dns.Dns, {}),
    Layer.succeed(EventRetention, { window: 13 }),
    Layer.succeed(SecurityLogRetention, { days: 365 }),
    Layer.mock(ImapClient, {}),
    Layer.mock(IncomingWebhooks, {
      pruneExpiredSamples: () => Effect.succeed(0),
      pruneOverflowDeliveries: Effect.succeed(0),
    }),
    Layer.mock(Integrations, {
      withAddressVerificationCredentials: Effect.succeed(Option.none()),
    }),
    Layer.mock(MailgunProvider, {}),
    overrides?.onboardingEmails ?? Layer.mock(OnboardingEmails, {}),
    Layer.mock(OperationalRetention, {
      prune: () =>
        Effect.succeed({
          automationDeliveries: 0,
          automationRunSteps: 0,
          billingWebhookEvents: 0,
          campaignRecipientLinkClicks: 0,
          confirmationDeliveries: 0,
          contactImportSkippedRows: 0,
          reachedLimit: false,
          sessions: 0,
          transactionalMessages: 0,
          verifications: 0,
        }),
    }),
    Layer.succeed(OperatorPostalAddress, { address: Option.none() }),
    Layer.mock(Organizations, { isSuspended: Effect.succeed(false) }),
    Layer.mock(LettermintProvider, {}),
    Layer.mock(PostmarkProvider, {}),
    overrides?.providerConnections ?? Layer.mock(ProviderConnections, {}),
    Layer.mock(ProviderSetupSessions, {
      pruneExpired: () => Effect.succeed(0),
    }),
    Layer.succeed(PublicPagesUrl, {
      origin: "https://mail.example.com",
      separateDomain: false,
    }),
    Layer.succeed(PublicUrl, { origin: "https://mail.example.com" }),
    overrides?.queue ?? Layer.mock(Queue, {}),
    Layer.mock(Scheduler, {}),
    Layer.mock(SecurityEvents, {
      pruneOlderThan: () => Effect.succeed(0),
    }),
    Layer.mock(SendGridProvider, {}),
    Layer.mock(SendingDomains, {}),
    Layer.mock(SesProvider, {}),
    Layer.mock(SignedTokens, {}),
    Layer.mock(SmtpBounceMailboxes, {
      listDueForPolling: () => Effect.succeed([]),
    }),
    Layer.mock(SmtpProvider, {}),
    Layer.mock(Storage, { configured: false }),
    Layer.mock(SystemMailer, {}),
    Layer.mock(TransactionalMessages, {
      pruneExpiredIdempotencyKeys: () => Effect.succeed(0),
      redactExpiredBodies: () => Effect.succeed(0),
    }),
    deploymentModeLayer(false)
  );

describe("Queue routing for webhook feedback, SES health polling, and maintenance caches", () => {
  vitestIt.effect(
    "routes ProcessProviderFeedback onto webhook-feedback and PollSesAccountHealth onto poll-ses-health with org group keys",
    () =>
      Effect.gen(function* routesNewQueueMessages() {
        const inserted: {
          readonly jobs: readonly JobInsert[];
          readonly queue: string;
        }[] = [];

        const fakeBoss = Layer.mock(Boss, {
          insert: (name, jobs) => {
            inserted.push({ jobs, queue: name });

            return Promise.resolve(null);
          },
          offWork: () => Promise.resolve(),
          schedule: () => Promise.resolve(),
          upsert: () => Promise.resolve({ inserted: 0, jobs: [], updated: 0 }),
          // SAFETY: PgBossQueueLive never calls boss.work(); stub satisfies the Boss service mock.
          work: (() => Promise.resolve("unused")) as PgBoss["work"],
        });

        // SAFETY: fakeBoss intercepts boss.insert without invoking the underlying SqlClient.
        const fakeSql = Layer.succeed(
          SqlClient.SqlClient,
          {} as SqlClient.SqlClient
        );

        const orgId = OrganizationIdSchema.make(
          "org_01h455vb4pex5vsknk084sn02q"
        );

        const connectionId = ProviderConnectionIdSchema.make(
          "pcn_01h455vb4pex5vsknk084sn02q"
        );

        yield* Effect.gen(function* enqueueBoth() {
          const queue = yield* Queue;

          yield* queue.enqueue([
            new ProcessProviderFeedback({
              items: [
                {
                  feedback: {
                    kind: "hard-bounce",
                    providerMessageId: "ses-1",
                  },
                  message: {
                    expiresAt: DateTime.makeUnsafe("2026-12-27T00:00:00Z"),
                    id: "sns-msg-1",
                  },
                },
              ],
              organizationId: orgId,
            }),
            new PollSesAccountHealth({
              organizationId: orgId,
              providerConnectionId: connectionId,
            }),
            new SyncSesTenantSuppressions({
              action: "add",
              emails: ["manual@example.com"],
              organizationId: orgId,
            }),
          ]);
        }).pipe(
          Effect.provide(PgBossQueueLive),
          Effect.provide(Layer.mergeAll(fakeBoss, fakeSql))
        );

        assert.strictEqual(inserted.length, 2);
        const byQueue = new Map(inserted.map((entry) => [entry.queue, entry]));

        const feedbackBatch = byQueue.get(WEBHOOK_FEEDBACK_QUEUE);
        assert.isDefined(feedbackBatch);
        assert.strictEqual(feedbackBatch?.jobs.length, 2);
        assert.strictEqual(feedbackBatch?.jobs[0]?.group?.id, orgId);
        assert.strictEqual(feedbackBatch?.jobs[1]?.group?.id, orgId);

        const healthBatch = byQueue.get(POLL_SES_HEALTH_QUEUE);
        assert.isDefined(healthBatch);
        assert.strictEqual(healthBatch?.jobs.length, 1);
        assert.strictEqual(healthBatch?.jobs[0]?.group?.id, orgId);
      })
  );

  vitestIt.effect(
    "SES_HEALTH_SCHEDULER_QUEUE dispatches due SES health polls onto the queue",
    () =>
      Effect.gen(function* dispatchesDueSesPolls() {
        const handlers = new Map<string, WorkHandler<unknown>>();
        const enqueued: string[] = [];

        const fakeBoss = Layer.mock(Boss, {
          insert: () => Promise.resolve(null),
          offWork: () => Promise.resolve(),
          schedule: () => Promise.resolve(),
          upsert: () => Promise.resolve({ inserted: 0, jobs: [], updated: 0 }),
          // SAFETY: QueueWorkersLive always registers three-argument work(name, options, handler) callbacks.
          work: ((
            name: string,
            _opts: WorkOptions,
            handler: WorkHandler<unknown>
          ) => {
            handlers.set(name, handler);

            return Promise.resolve(`worker-${name}`);
          }) as PgBoss["work"],
        });

        const orgId = OrganizationIdSchema.make(
          "org_01h455vb4pex5vsknk084sn02q"
        );

        const connectionId = ProviderConnectionIdSchema.make(
          "pcn_01h455vb4pex5vsknk084sn02q"
        );

        let calls = 0;

        const ports = minimalWorkerPorts({
          providerConnections: Layer.mock(ProviderConnections, {
            listSesDueForHealthPoll: () => {
              calls += 1;

              return Effect.succeed(
                calls === 1
                  ? [
                      {
                        healthCheckedAt: null,
                        organizationId: orgId,
                        providerConnectionId: connectionId,
                      },
                    ]
                  : []
              );
            },
          }),
          queue: Layer.mock(Queue, {
            enqueue: (messages) =>
              Effect.sync(() => {
                for (const message of messages) {
                  enqueued.push(message._tag);
                }
              }),
          }),
        });

        yield* Effect.scoped(
          Effect.gen(function* runScheduler() {
            yield* Layer.build(QueueWorkersLive).pipe(
              Effect.provide(Layer.mergeAll(fakeBoss, ports))
            );

            const scheduler = handlers.get(SES_HEALTH_SCHEDULER_QUEUE);
            assert.isDefined(scheduler);

            if (scheduler !== undefined) {
              const job: Job<unknown> = {
                data: null,
                expireInSeconds: 600,
                heartbeatSeconds: 30,
                id: "ses-sched-1",
                name: SES_HEALTH_SCHEDULER_QUEUE,
                retryCount: 0,
                signal: new AbortController().signal,
              };

              yield* Effect.promise(() => scheduler([job]));
            }
          })
        );

        assert.deepStrictEqual(enqueued, ["PollSesAccountHealth"]);
      })
  );

  vitestIt.effect(
    "makeQueueWorkersLive forwards ImageCache, SignupPageCache, and TrackingDomainCache into maintenance jobs",
    () =>
      Effect.gen(function* verifiesCacheForwarding() {
        const evicted: string[] = [];
        const handlers = new Map<string, WorkHandler<unknown>>();

        const fakeBoss = Layer.mock(Boss, {
          insert: () => Promise.resolve(null),
          offWork: () => Promise.resolve(),
          schedule: () => Promise.resolve(),
          upsert: () => Promise.resolve({ inserted: 0, jobs: [], updated: 0 }),
          // SAFETY: QueueWorkersLive always registers three-argument work(name, options, handler) callbacks.
          work: ((
            name: string,
            _opts: WorkOptions,
            handler: WorkHandler<unknown>
          ) => {
            handlers.set(name, handler);

            return Promise.resolve(`worker-${name}`);
          }) as PgBoss["work"],
        });

        const cacheLayers = Layer.mergeAll(
          Layer.mock(ImageCache, {
            evict: Fn.constVoid,
            evictOrganization: (orgId) => {
              evicted.push(`image:${orgId}`);
            },
            maxBytes: 0,
            maxItemBytes: 0,
            ttlMs: 0,
          }),
          Layer.mock(SignupPageCache, {
            clear: Fn.constVoid,
            invalidateOrganization: (orgId) => {
              evicted.push(`signup:${orgId}`);
            },
            invalidateSlug: Fn.constVoid,
          }),
          Layer.mock(TrackingDomainCache, {
            clear: Fn.constVoid,
            invalidateHost: Fn.constVoid,
            invalidateOrganization: (orgId) => {
              evicted.push(`tracking:${orgId}`);
            },
          })
        );

        const purgedOrgId = OrganizationIdSchema.make(
          "org_01h455vb4pex5vsknk084sn02q"
        );

        const billingAccountId = BillingAccountIdSchema.make(
          "bac_01h455vb4pex5vsknk084sn02q"
        );

        const customPorts = Layer.mergeAll(
          minimalWorkerPorts({
            billingAccounts: Layer.mock(BillingAccounts, {
              claimDueReadOnlyReminders: () => Effect.succeed([]),
              expireTrialsAndGracePeriods: () =>
                Effect.succeed({ expiredGraceCount: 0, expiredTrials: [] }),
              purgeExpiredOrganizations: () =>
                Effect.succeed([
                  {
                    billingAccountId,
                    imageKeys: [],
                    organizationId: purgedOrgId,
                  },
                ]),
            }),
            onboardingEmails: Layer.mock(OnboardingEmails, {
              claimDueStalledFirstSendEmails: () => Effect.succeed([]),
              claimDueStalledNoOrgEmails: () => Effect.succeed([]),
              claimDueStalledSetupEmails: () => Effect.succeed([]),
              claimDueTrialEndingEmails: () => Effect.succeed([]),
              claimDueWelcomeEmails: () => Effect.succeed([]),
            }),
          }),
          deploymentModeLayer(true)
        );

        yield* Effect.scoped(
          Effect.gen(function* runMaintenanceWithCaches() {
            yield* Layer.build(QueueWorkersLive).pipe(
              Effect.provide(Layer.mergeAll(fakeBoss, cacheLayers, customPorts))
            );

            const maintenance = handlers.get(MAINTENANCE_QUEUE);
            assert.isDefined(maintenance);

            if (maintenance !== undefined) {
              const job: Job<unknown> = {
                data: null,
                expireInSeconds: 3600,
                heartbeatSeconds: 30,
                id: "maint-cache-1",
                name: MAINTENANCE_QUEUE,
                retryCount: 0,
                signal: new AbortController().signal,
              };

              yield* Effect.promise(() => maintenance([job]));
            }
          })
        );

        assert.include(evicted, `image:${purgedOrgId}`);
        assert.include(evicted, `signup:${purgedOrgId}`);
        assert.include(evicted, `tracking:${purgedOrgId}`);
      })
  );

  vitestIt.effect(
    "acquireBoss updates stately poll queues with notify preserved and policy omitted",
    () =>
      Effect.gen(function* verifiesStatelyQueueUpdates() {
        for (const listenNotify of [true, false] as const) {
          const updated = new Map<string, UpdateQueueOptions | undefined>();

          yield* acquireBoss(
            () => ({
              createQueue: () => Promise.resolve(),
              on: () => {},
              start: () => Promise.resolve(),
              stop: () => Promise.resolve(),
              updateQueue: (name: string, options?: UpdateQueueOptions) => {
                updated.set(name, options);

                return Promise.resolve();
              },
            }),
            { listenNotify }
          ).pipe(Effect.scoped);

          assert.deepStrictEqual(updated.get(POLL_SES_HEALTH_QUEUE), {
            deleteAfterSeconds:
              POLL_SES_HEALTH_QUEUE_OPTIONS.deleteAfterSeconds,
            heartbeatSeconds: POLL_SES_HEALTH_QUEUE_OPTIONS.heartbeatSeconds,
            notify: listenNotify,
            retryBackoff: POLL_SES_HEALTH_QUEUE_OPTIONS.retryBackoff,
            retryDelay: POLL_SES_HEALTH_QUEUE_OPTIONS.retryDelay,
            retryDelayMax: POLL_SES_HEALTH_QUEUE_OPTIONS.retryDelayMax,
            retryLimit: POLL_SES_HEALTH_QUEUE_OPTIONS.retryLimit,
          });
          assert.deepStrictEqual(updated.get(POLL_SMTP_BOUNCES_QUEUE), {
            deleteAfterSeconds:
              POLL_SMTP_BOUNCES_QUEUE_OPTIONS.deleteAfterSeconds,
            heartbeatSeconds: POLL_SMTP_BOUNCES_QUEUE_OPTIONS.heartbeatSeconds,
            notify: listenNotify,
            retryBackoff: POLL_SMTP_BOUNCES_QUEUE_OPTIONS.retryBackoff,
            retryDelay: POLL_SMTP_BOUNCES_QUEUE_OPTIONS.retryDelay,
            retryDelayMax: POLL_SMTP_BOUNCES_QUEUE_OPTIONS.retryDelayMax,
            retryLimit: POLL_SMTP_BOUNCES_QUEUE_OPTIONS.retryLimit,
          });
        }
      })
  );

  vitestIt.effect(
    "makeQueueWorkersLive applies an explicit pollingIntervalSeconds override across background and active queues",
    () =>
      Effect.gen(function* verifiesPollingOverride() {
        const workOptions = new Map<string, WorkOptions>();

        const fakeBoss = Layer.succeed(Boss, {
          insert: () => Promise.resolve(null),
          offWork: () => Promise.resolve(),
          schedule: () => Promise.resolve(),
          upsert: () => Promise.resolve({ inserted: 0, jobs: [], updated: 0 }),
          // SAFETY: makeQueueWorkersLive always registers three-argument work(name, options, handler) callbacks.
          work: ((
            name: string,
            options: WorkOptions,
            _handler: WorkHandler<unknown>
          ) => {
            workOptions.set(name, options);

            return Promise.resolve(`worker-${name}`);
          }) as PgBoss["work"],
        });

        yield* Layer.build(
          makeQueueWorkersLive({ pollingIntervalSeconds: 0.5 })
        ).pipe(
          Effect.scoped,
          Effect.provide(Layer.mergeAll(fakeBoss, minimalWorkerPorts()))
        );

        for (const queueName of [
          TRANSACTIONAL_QUEUE,
          WEBHOOK_FEEDBACK_QUEUE,
          PROVIDER_SUPPRESSION_SYNC_QUEUE,
          POLL_SES_HEALTH_QUEUE,
          POLL_SMTP_BOUNCES_QUEUE,
          LEGACY_MESSAGES_QUEUE,
          SES_HEALTH_SCHEDULER_QUEUE,
          SMTP_BOUNCE_SCHEDULER_QUEUE,
          PRUNE_SNS_MESSAGES_QUEUE,
          MAINTENANCE_QUEUE,
        ]) {
          assert.strictEqual(
            workOptions.get(queueName)?.pollingIntervalSeconds,
            0.5
          );
        }
      })
  );
});
