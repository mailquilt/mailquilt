import { assert, describe, it } from "@effect/vitest";
import {
  Automation,
  AutomationIdSchema,
  ContactEmail,
  ContactIdSchema,
  EventIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SesConnection,
  SUNSET_WARNING_EVENT_NAME,
  SunsetPolicyIdSchema,
  SunsetPolicyRun,
  SunsetPolicyRunIdSchema,
} from "@repo/domain";
import type { OrganizationId } from "@repo/domain";
import { DateTime, Effect, Exit, Layer } from "effect";

import { Automations } from "../automations/automations-port.ts";
import { BillingAccounts } from "../billing/billing.ts";
import type {
  AutomationTriggerSignal,
  EventRecordedAutomationTriggerSignal,
  QueueMessage,
} from "../index.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { OutboundWebhooks } from "../outbound-webhooks/outbound-webhooks.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { SyncProviderSuppression } from "../providers/suppression-sync-job.ts";
import { Queue } from "../queue/queue.ts";
import { RunSunsetPolicyForOrganization } from "./run-sunset-policy-job.ts";
import {
  createSunsetWinBackAutomation,
  dispatchDueSunsetPolicies,
  runDueSunsetPolicies,
  runSunsetPolicyForOrganization,
  SunsetPolicies,
  updateSunsetPolicy,
} from "./sunset-policies.ts";

const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_B = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");
const CONTACT_A = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const EVENT_A = EventIdSchema.make("evt_01h455vb4pex5vsknk084sn02q");
const POLICY_A = SunsetPolicyIdSchema.make("sun_01h455vb4pex5vsknk084sn02q");
const RUN_A = SunsetPolicyRunIdSchema.make("snr_01h455vb4pex5vsknk084sn02q");
const AUTOMATION_A = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02q");

const CONN_A = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const NOW = DateTime.makeUnsafe("2027-01-02T04:00:00.000Z");

describe("SunsetPolicies core use cases", () => {
  it.effect(
    "refuses enabling tag_only without a tagId before touching storage",
    () =>
      Effect.gen(function* testTagRequired() {
        let upsertCalls = 0;

        const result = yield* updateSunsetPolicy({
          action: "tag_only",
          enabled: true,
          engagementBasis: "verified_human_clicks",
          excludedListIds: [],
          inactivityDays: 180,
          minEmailsDelivered: 5,
          tagId: null,
          warningDaysBefore: 14,
        }).pipe(
          Effect.flip,
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, {
                billingReadOnly: false,
                id: ORG_A,
                suspended: false,
              }),
              Layer.mock(SunsetPolicies, {
                upsert: () => {
                  upsertCalls += 1;

                  return Effect.die(new Error("Should not call upsert"));
                },
              })
            )
          )
        );

        assert.deepStrictEqual(
          { tag: result._tag, upsertCalls },
          { tag: "SunsetTagRequired", upsertCalls: 0 }
        );
      })
  );

  it.effect(
    "creates a draft win-back Automation triggered by mailquilt.sunset_warning",
    () =>
      Effect.gen(function* testCreateWinBack() {
        let capturedEventName = "";
        let capturedProviderConnectionId: string | null = null;
        let capturedTrackClicks = false;

        const created = yield* createSunsetWinBackAutomation.pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, {
                billingReadOnly: false,
                id: ORG_A,
                suspended: false,
              }),
              Layer.mock(ProviderConnections, {
                // SAFETY: minimal mock fixture supplying only the fields read by `createSunsetWinBackAutomation`.
                all: Effect.succeed([
                  {
                    createdAt: NOW,
                    defaultForCampaigns: true,
                    defaultForTransactional: false,
                    from: {
                      email: ContactEmail.make("hello@example.com"),
                      name: "Mailquilt News",
                    },
                    id: CONN_A,
                    maxEmailsPerMinute: 60,
                    name: "Primary SES",
                    provider: "ses",
                    settings: { configurationSet: null, region: "us-east-1" },
                    suppressionSyncEnabled: false,
                    suppressionSyncLastError: null,
                    suppressionSyncLastErrorAt: null,
                    suppressionSyncLastSuccessAt: null,
                    suppressionSyncUnsubscribes: false,
                  } as never,
                ]),
              }),
              Layer.mock(Automations, {
                create: (draft) => {
                  if (draft.definition.trigger.kind === "event_recorded") {
                    capturedEventName = draft.definition.trigger.eventName;
                  }

                  capturedProviderConnectionId =
                    draft.providerConnectionId ?? null;

                  const [firstStep] = draft.definition.steps;

                  if (firstStep?.kind === "send") {
                    capturedTrackClicks = firstStep.trackClicks;
                  }

                  return Effect.succeed(
                    new Automation({
                      createdAt: NOW,
                      // SAFETY: `normalizeAutomationDraft` already validated and normalized `draft.definition` to `AutomationDefinition`.
                      draftDefinition: draft.definition as never,
                      id: AUTOMATION_A,
                      name: draft.name,
                      providerConnectionId: draft.providerConnectionId ?? null,
                      publishedVersion: null,
                      publishedVersionId: null,
                      status: "draft",
                      updatedAt: NOW,
                    })
                  );
                },
              })
            )
          )
        );

        assert.deepStrictEqual(
          {
            automationId: created.automationId,
            eventName: capturedEventName,
            name: created.name,
            providerConnectionId: capturedProviderConnectionId,
            trackClicks: capturedTrackClicks,
          },
          {
            automationId: AUTOMATION_A,
            eventName: SUNSET_WARNING_EVENT_NAME,
            name: "Sunset win-back",
            providerConnectionId: CONN_A,
            trackClicks: true,
          }
        );
      })
  );

  it.effect(
    "isolates per-org failures and dispatches post-commit triggers and webhooks",
    () =>
      Effect.gen(function* testDailyRunner() {
        const triggeredSignals: AutomationTriggerSignal[] = [];

        const webhookEvents: {
          readonly eventType: string;
        }[] = [];

        const queuedMessages: QueueMessage[] = [];

        const summary = yield* runDueSunsetPolicies.pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.mock(SunsetPolicies, {
                executeForOrganization: (organizationId, callbacks) => {
                  if (organizationId === ORG_B) {
                    return Effect.die(new Error("Simulated org failure"));
                  }

                  return Effect.gen(function* emitBatch() {
                    if (callbacks?.onBatchCommitted !== undefined) {
                      yield* callbacks.onBatchCommitted({
                        sunsetted: [
                          {
                            action: "unsubscribe_all_lists",
                            contactId: CONTACT_A,
                            email: "inactive@example.com",
                            inactivityDays: 180,
                            policyId: POLICY_A,
                            runId: RUN_A,
                            sunsettedAt: NOW,
                            tagId: null,
                          },
                        ],
                        warned: [
                          {
                            contactId: CONTACT_A,
                            eventId: EVENT_A,
                            eventProperties: {
                              action: "unsubscribe_all_lists",
                              inactivity_days: 180,
                              warning_days_before: 14,
                            },
                          },
                        ],
                      });
                    }

                    return new SunsetPolicyRun({
                      errorDetail: null,
                      evaluatedCount: 2,
                      finishedAt: NOW,
                      id: RUN_A,
                      skippedSnoozedCount: 1,
                      startedAt: NOW,
                      status: "completed",
                      sunsettedCount: 1,
                      warnedCount: 1,
                    });
                  });
                },
                listEnabledOrganizationIds: () =>
                  Effect.succeed([ORG_A, ORG_B]),
              }),
              Layer.mock(Automations, {
                enrollMatching: (signal) => {
                  triggeredSignals.push(signal);

                  return Effect.succeed(0);
                },
                exitRunsMatchingGoal: () => Effect.succeed(0),
                wakeWaitingRunsForEvent: () => Effect.succeed(0),
              }),
              Layer.mock(Queue, {
                enqueue: (messages) => {
                  queuedMessages.push(...messages);

                  return Effect.void;
                },
              }),
              Layer.mock(OutboundWebhooks, {
                createDeliveriesForEvent: (eventType) => {
                  webhookEvents.push({ eventType });

                  return Effect.succeed(1);
                },
              })
            )
          )
        );

        assert.deepStrictEqual(
          {
            queuedCount: queuedMessages.length,
            summary,
            triggerEventName:
              triggeredSignals[0]?.kind === "event_recorded"
                ? triggeredSignals[0].eventName
                : null,
            webhookEventType: webhookEvents[0]?.eventType ?? null,
          },
          {
            queuedCount: 0,
            summary: {
              failedOrganizations: 1,
              organizationsChecked: 2,
              runsExecuted: 1,
              totalSunsetted: 1,
              totalWarned: 1,
            },
            triggerEventName: SUNSET_WARNING_EVENT_NAME,
            webhookEventType: "contact.sunsetted",
          }
        );
      })
  );

  it.effect(
    "uses set-based batch fan-out and syncs opt_out sunset actions to downstream providers even when webhooks are inactive",
    () =>
      Effect.gen(function* testBatchFanoutAndSuppressionSync() {
        const contactB = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02r");
        const eventB = EventIdSchema.make("evt_01h455vb4pex5vsknk084sn02r");

        const batchEnrollCalls: (readonly EventRecordedAutomationTriggerSignal[])[] =
          [];

        const batchWebhookCalls: number[] = [];
        const queuedMessages: QueueMessage[] = [];

        const sesConnection = new SesConnection({
          createdAt: NOW,
          defaultForCampaigns: true,
          defaultForTransactional: true,
          emailsPerMinute: null,
          from: {
            email: ContactEmail.make("hello@example.com"),
            name: "Mailquilt News",
          },
          id: CONN_A,
          name: "Primary SES",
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
            tenantName: null,
            tenantStatus: null,
            tenantStatusCause: null,
            tenantStatusOrigin: null,
            tenantStatusUpdatedAt: null,
          },
          suppressionSync: {
            enabled: true,
            includeUnsubscribes: true,
            lastError: null,
            lastErrorAt: null,
            retryingCount: 0,
          },
        });

        yield* runSunsetPolicyForOrganization(ORG_A).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.mock(SunsetPolicies, {
                executeForOrganization: (_organizationId, callbacks) =>
                  Effect.gen(function* emitOptOutBatch() {
                    if (callbacks?.onBatchCommitted !== undefined) {
                      yield* callbacks.onBatchCommitted({
                        sunsetted: [
                          {
                            action: "opt_out",
                            contactId: CONTACT_A,
                            email: "first@example.com",
                            inactivityDays: 180,
                            policyId: POLICY_A,
                            runId: RUN_A,
                            sunsettedAt: NOW,
                            tagId: null,
                          },
                          {
                            action: "opt_out",
                            contactId: contactB,
                            email: "second@example.com",
                            inactivityDays: 180,
                            policyId: POLICY_A,
                            runId: RUN_A,
                            sunsettedAt: NOW,
                            tagId: null,
                          },
                        ],
                        warned: [
                          {
                            contactId: CONTACT_A,
                            eventId: EVENT_A,
                            eventProperties: {
                              action: "opt_out",
                              inactivity_days: 180,
                              warning_days_before: 14,
                            },
                          },
                          {
                            contactId: contactB,
                            eventId: eventB,
                            eventProperties: {
                              action: "opt_out",
                              inactivity_days: 180,
                              warning_days_before: 14,
                            },
                          },
                        ],
                      });
                    }

                    return new SunsetPolicyRun({
                      errorDetail: null,
                      evaluatedCount: 4,
                      finishedAt: NOW,
                      id: RUN_A,
                      skippedSnoozedCount: 0,
                      startedAt: NOW,
                      status: "completed",
                      sunsettedCount: 2,
                      warnedCount: 2,
                    });
                  }),
              }),
              Layer.mock(Automations, {
                enrollMatchingEventBatch: (signals) => {
                  batchEnrollCalls.push(signals);

                  return Effect.void;
                },
                exitRunsMatchingGoalBatch: () => Effect.succeed(0),
                // SAFETY: minimal mock fixture supplying only the `status` field inspected by `resolveOrgPostCommitDispatchTargets`.
                list: () => Effect.succeed([{ status: "active" } as never]),
                wakeWaitingRunsForEventBatch: () => Effect.succeed(0),
              }),
              Layer.mock(OutboundWebhooks, {
                activeSubscribedEvents: () => Effect.succeed(new Set()),
                createDeliveriesForEvents: (_eventType, payloads) => {
                  batchWebhookCalls.push(payloads.length);

                  return Effect.succeed(payloads.length);
                },
              }),
              Layer.mock(ProviderConnections, {
                all: Effect.succeed([sesConnection]),
              }),
              Layer.mock(Queue, {
                enqueue: (messages) => {
                  queuedMessages.push(...messages);

                  return Effect.void;
                },
              })
            )
          )
        );

        assert.strictEqual(batchEnrollCalls.length, 1);
        assert.strictEqual(batchEnrollCalls[0]?.length, 2);
        assert.deepStrictEqual(batchWebhookCalls, []);
        assert.deepStrictEqual(queuedMessages, [
          new SyncProviderSuppression({
            email: "first@example.com",
            organizationId: ORG_A,
            providerConnectionId: CONN_A,
            reason: "unsubscribe",
          }),
          new SyncProviderSuppression({
            email: "second@example.com",
            organizationId: ORG_A,
            providerConnectionId: CONN_A,
            reason: "unsubscribe",
          }),
        ]);
      })
  );

  it.effect(
    "fans out per-org sunset jobs, skips hosted read-only orgs, and propagates worker/scheduler failures",
    () =>
      Effect.gen(function* testFanoutReadOnlyAndFailurePropagation() {
        const dispatched: QueueMessage[] = [];

        const fanoutSummary = yield* dispatchDueSunsetPolicies.pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.mock(SunsetPolicies, {
                listEnabledOrganizationIds: () =>
                  Effect.succeed([ORG_A, ORG_B]),
              }),
              Layer.mock(Queue, {
                enqueue: (messages) => {
                  dispatched.push(...messages);

                  return Effect.void;
                },
              })
            )
          )
        );

        assert.deepStrictEqual(fanoutSummary, { organizationsDispatched: 2 });
        assert.deepStrictEqual(dispatched, [
          new RunSunsetPolicyForOrganization({ organizationId: ORG_A }),
          new RunSunsetPolicyForOrganization({ organizationId: ORG_B }),
        ]);

        const fanoutFailure = yield* dispatchDueSunsetPolicies.pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.mock(SunsetPolicies, {
                listEnabledOrganizationIds: () => Effect.succeed([ORG_A]),
              }),
              Layer.mock(Queue, {
                enqueue: () => Effect.die(new Error("enqueue boom")),
              })
            )
          ),
          Effect.exit
        );

        assert.isTrue(Exit.isFailure(fanoutFailure));

        let executedCount = 0;

        const readOnlyResult = yield* runSunsetPolicyForOrganization(
          ORG_A
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(DeploymentMode, { hosted: true }),
              Layer.mock(BillingAccounts, {
                isOrganizationReadOnly: () => Effect.succeed(true),
              }),
              Layer.mock(SunsetPolicies, {
                executeForOrganization: () => {
                  executedCount += 1;

                  return Effect.succeed(null);
                },
              })
            )
          )
        );

        assert.isNull(readOnlyResult);
        assert.strictEqual(executedCount, 0);

        const workerFailure = yield* runSunsetPolicyForOrganization(ORG_A).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(DeploymentMode, { hosted: false }),
              Layer.mock(SunsetPolicies, {
                executeForOrganization: () =>
                  Effect.die(new Error("worker db failure")),
              })
            )
          ),
          Effect.exit
        );

        assert.isTrue(Exit.isFailure(workerFailure));
      })
  );

  it.effect(
    "dispatchDueSunsetPolicies pages enabled Organizations in bounded keyset windows",
    () =>
      Effect.gen(function* verifyPagedFanOut() {
        const allOrgs = Array.from({ length: 125 }, (_, index) =>
          OrganizationIdSchema.make(
            `org_01h455vb4pex5vsknk084s${String(index).padStart(4, "0")}`
          )
        );

        const pagesSeen: {
          readonly after: OrganizationId | undefined;
          readonly limit: number | undefined;
        }[] = [];

        const enqueued: OrganizationId[] = [];

        const result = yield* dispatchDueSunsetPolicies.pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.mock(SunsetPolicies, {
                listEnabledOrganizationIds: (options) => {
                  pagesSeen.push({
                    after: options?.after,
                    limit: options?.limit,
                  });

                  const afterId = options?.after;

                  const filtered =
                    afterId === undefined
                      ? allOrgs
                      : allOrgs.filter((id) => id > afterId);

                  const page =
                    options?.limit === undefined
                      ? filtered
                      : filtered.slice(0, options.limit);

                  return Effect.succeed(page);
                },
              }),
              Layer.mock(Queue, {
                enqueue: (messages) => {
                  for (const message of messages) {
                    if (message._tag === "RunSunsetPolicyForOrganization") {
                      enqueued.push(message.organizationId);
                    }
                  }

                  return Effect.void;
                },
              })
            )
          )
        );

        assert.strictEqual(result.organizationsDispatched, 125);
        assert.strictEqual(pagesSeen.length, 2);
        assert.deepStrictEqual(pagesSeen[0], { after: undefined, limit: 100 });
        assert.deepStrictEqual(pagesSeen[1], {
          after: allOrgs[99],
          limit: 100,
        });
        assert.deepStrictEqual(enqueued, allOrgs);
      })
  );
});
