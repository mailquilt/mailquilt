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
  DeploymentMode,
  EventRetention,
  ImapClient,
  IncomingWebhooks,
  Integrations,
  LettermintProvider,
  MailgunProvider,
  OnboardingEmails,
  OperationalRetention,
  OperatorPostalAddress,
  Organizations,
  PostmarkProvider,
  ProviderConnections,
  ProviderSetupSessions,
  PublicPagesUrl,
  PublicUrl,
  PurgeOrganization,
  Queue,
  RunSunsetPolicyForOrganization,
  Scheduler,
  SecurityEvents,
  SecurityLogRetention,
  SendGridProvider,
  SendingDomains,
  SesProvider,
  SignedTokens,
  SmtpBounceMailboxes,
  SmtpProvider,
  Storage,
  SunsetPolicies,
  SystemMailer,
  TransactionalMessages,
} from "@repo/core";
import { OrganizationIdSchema } from "@repo/domain";
import { Effect, Exit, Layer, Option, Scope } from "effect";
import { Dns } from "effect/net";
import { SqlClient } from "effect/sql";
import type { Job, PgBoss, WorkHandler, WorkOptions } from "pg-boss";

import {
  Boss,
  makeQueueWorkersLive,
  PgBossQueueLive,
  PURGE_ORGANIZATION_QUEUE,
  RUN_SUNSET_POLICIES_QUEUE,
  RUN_SUNSET_POLICY_ORG_QUEUE,
} from "../src/queue.ts";

const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_B = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");

const minimalSunsetWorkerPorts = (overrides?: {
  readonly queue?: Layer.Layer<Queue>;
  readonly sunsetPolicies?: Layer.Layer<SunsetPolicies>;
}) =>
  Layer.mergeAll(
    Layer.mock(AddressVerifier, {}),
    Layer.mock(Automations, {}),
    Layer.mock(BillingAccounts, {}),
    Layer.mock(Campaigns, {}),
    Layer.mock(Confirmations, {}),
    Layer.mock(ContactEventPartitions, { createAhead: () => Effect.void }),
    Layer.mock(ContactEvents, {}),
    Layer.mock(ContactImports, {}),
    Layer.mock(DeliveryEventPartitions, { createAhead: () => Effect.void }),
    Layer.mock(DeliveryFeedback, {}),
    Layer.succeed(DeploymentMode, { hosted: false }),
    Layer.mock(Dns.Dns, {}),
    Layer.succeed(EventRetention, { window: "forever" }),
    Layer.mock(ImapClient, {}),
    Layer.mock(IncomingWebhooks, {}),
    Layer.mock(Integrations, {}),
    Layer.mock(LettermintProvider, {}),
    Layer.mock(MailgunProvider, {}),
    Layer.mock(OnboardingEmails, {}),
    Layer.mock(OperationalRetention, {}),
    Layer.succeed(OperatorPostalAddress, { address: Option.none() }),
    Layer.mock(Organizations, {}),
    Layer.mock(PostmarkProvider, {}),
    Layer.mock(ProviderConnections, {}),
    Layer.mock(ProviderSetupSessions, {}),
    Layer.succeed(PublicPagesUrl, {
      origin: "https://pages.example.com",
      separateDomain: false,
    }),
    Layer.succeed(PublicUrl, { origin: "https://app.example.com" }),
    overrides?.queue ?? Layer.mock(Queue, { enqueue: () => Effect.void }),
    Layer.mock(Scheduler, {}),
    Layer.mock(SecurityEvents, {}),
    Layer.succeed(SecurityLogRetention, { days: 365 }),
    Layer.mock(SendGridProvider, {}),
    Layer.mock(SendingDomains, {}),
    Layer.mock(SesProvider, {}),
    Layer.mock(SignedTokens, {}),
    Layer.mock(SmtpBounceMailboxes, {}),
    Layer.mock(SmtpProvider, {}),
    Layer.mock(Storage, { configured: false }),
    overrides?.sunsetPolicies ?? Layer.mock(SunsetPolicies, {}),
    Layer.mock(SystemMailer, {}),
    Layer.mock(TransactionalMessages, {})
  );

describe("Sunset queue fan-out and failure propagation", () => {
  vitestIt.effect(
    "routes RunSunsetPolicyForOrganization to run-sunset-policy-org with organizationId singletonKey",
    () =>
      Effect.gen(function* verifiesSunsetRouting() {
        const inserted: {
          readonly jobs: unknown[];
          readonly queue: string;
        }[] = [];

        const fakeBoss = Layer.succeed(Boss, {
          insert: (queue, jobs) => {
            inserted.push({ jobs, queue });

            return Promise.resolve(null);
          },
          offWork: () => Promise.resolve(),
          schedule: () => Promise.resolve(),
          upsert: () => Promise.resolve({ inserted: 0, jobs: [], updated: 0 }),
          // SAFETY: this routing test only exercises `boss.insert` and never invokes `boss.work`.
          work: (() => Promise.resolve("worker-id")) as PgBoss["work"],
        });

        // SAFETY: fakeBoss intercepts boss.insert without invoking the underlying SqlClient.
        const fakeSql = Layer.succeed(
          SqlClient.SqlClient,
          {} as SqlClient.SqlClient
        );

        yield* Effect.gen(function* enqueueSunsetJobs() {
          const queue = yield* Queue;

          yield* queue.enqueue([
            new RunSunsetPolicyForOrganization({ organizationId: ORG_A }),
            new RunSunsetPolicyForOrganization({ organizationId: ORG_B }),
          ]);
        }).pipe(
          Effect.provide(
            PgBossQueueLive.pipe(Layer.provide(Layer.merge(fakeBoss, fakeSql)))
          )
        );

        assert.strictEqual(inserted.length, 1);
        assert.strictEqual(inserted[0]?.queue, RUN_SUNSET_POLICY_ORG_QUEUE);
        assert.deepStrictEqual(inserted[0]?.jobs, [
          {
            data: {
              _tag: "RunSunsetPolicyForOrganization",
              organizationId: ORG_A,
            },
            group: { id: ORG_A },
            singletonKey: ORG_A,
          },
          {
            data: {
              _tag: "RunSunsetPolicyForOrganization",
              organizationId: ORG_B,
            },
            group: { id: ORG_B },
            singletonKey: ORG_B,
          },
        ]);
      })
  );

  vitestIt.effect(
    "routes PurgeOrganization to purge-organization with organizationId singletonKey",
    () =>
      Effect.gen(function* verifiesPurgeOrgRouting() {
        const inserted: {
          readonly jobs: unknown[];
          readonly queue: string;
        }[] = [];

        const fakeBoss = Layer.succeed(Boss, {
          insert: (queue, jobs) => {
            inserted.push({ jobs, queue });

            return Promise.resolve(null);
          },
          offWork: () => Promise.resolve(),
          schedule: () => Promise.resolve(),
          upsert: () => Promise.resolve({ inserted: 0, jobs: [], updated: 0 }),
          // SAFETY: this routing test only exercises `boss.insert` and never invokes `boss.work`.
          work: (() => Promise.resolve("worker-id")) as PgBoss["work"],
        });

        // SAFETY: fakeBoss intercepts boss.insert without invoking the underlying SqlClient.
        const fakeSql = Layer.succeed(
          SqlClient.SqlClient,
          {} as SqlClient.SqlClient
        );

        yield* Effect.gen(function* enqueuePurgeJobs() {
          const queue = yield* Queue;

          yield* queue.enqueue([
            new PurgeOrganization({ organizationId: ORG_A }),
          ]);
        }).pipe(
          Effect.provide(
            PgBossQueueLive.pipe(Layer.provide(Layer.merge(fakeBoss, fakeSql)))
          )
        );

        assert.strictEqual(inserted.length, 1);
        assert.strictEqual(inserted[0]?.queue, PURGE_ORGANIZATION_QUEUE);
        assert.deepStrictEqual(inserted[0]?.jobs, [
          {
            data: {
              _tag: "PurgeOrganization",
              organizationId: ORG_A,
            },
            group: { id: ORG_A },
            singletonKey: ORG_A,
          },
        ]);
      })
  );

  vitestIt.effect(
    "fails scheduler and per-org worker jobs cleanly on errors so pg-boss retries with backoff",
    () =>
      Effect.gen(function* verifiesSunsetJobFailures() {
        const handlers = new Map<string, WorkHandler<unknown>>();

        const fakeBoss = Layer.succeed(Boss, {
          insert: () => Promise.resolve(null),
          offWork: () => Promise.resolve(),
          schedule: () => Promise.resolve(),
          upsert: () => Promise.resolve({ inserted: 0, jobs: [], updated: 0 }),
          // SAFETY: makeQueueWorkersLive always registers three-argument work(name, options, handler) callbacks.
          work: ((
            name: string,
            _options: WorkOptions,
            handler: WorkHandler<unknown>
          ) => {
            handlers.set(name, handler);

            return Promise.resolve(`worker-${name}`);
          }) as PgBoss["work"],
        });

        const scope = yield* Scope.make();

        yield* Layer.buildWithScope(
          makeQueueWorkersLive().pipe(
            Layer.provide(
              Layer.mergeAll(
                fakeBoss,
                minimalSunsetWorkerPorts({
                  queue: Layer.mock(Queue, {
                    enqueue: () =>
                      Effect.die(new Error("fan-out enqueue fail")),
                  }),
                  sunsetPolicies: Layer.mock(SunsetPolicies, {
                    executeForOrganization: () =>
                      Effect.die(new Error("per-org sunset db error")),
                    listEnabledOrganizationIds: () => Effect.succeed([ORG_A]),
                  }),
                })
              )
            )
          ),
          scope
        );

        const schedulerHandler = handlers.get(RUN_SUNSET_POLICIES_QUEUE);
        const orgWorkerHandler = handlers.get(RUN_SUNSET_POLICY_ORG_QUEUE);

        assert.isDefined(schedulerHandler);
        assert.isDefined(orgWorkerHandler);

        if (schedulerHandler !== undefined) {
          const schedulerJob: Job<unknown> = {
            data: null,
            expireInSeconds: 900,
            heartbeatSeconds: 30,
            id: "job-sunset-sched",
            name: RUN_SUNSET_POLICIES_QUEUE,
            retryCount: 0,
            signal: new AbortController().signal,
          };

          const schedulerExit = yield* Effect.tryPromise(() =>
            schedulerHandler([schedulerJob])
          ).pipe(Effect.exit);

          assert.isTrue(Exit.isFailure(schedulerExit));
        }

        if (orgWorkerHandler !== undefined) {
          const orgJob: Job<unknown> = {
            data: {
              _tag: "RunSunsetPolicyForOrganization",
              organizationId: ORG_A,
            },
            expireInSeconds: 3600,
            heartbeatSeconds: 30,
            id: "job-sunset-org",
            name: RUN_SUNSET_POLICY_ORG_QUEUE,
            retryCount: 0,
            signal: new AbortController().signal,
          };

          const orgExit = yield* Effect.tryPromise(() =>
            orgWorkerHandler([orgJob])
          ).pipe(Effect.exit);

          assert.isTrue(Exit.isFailure(orgExit));
        }

        yield* Scope.close(scope, Exit.void);
      })
  );
});
