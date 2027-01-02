import { assert, describe, it } from "@effect/vitest";
import {
  Automation,
  AutomationIdSchema,
  ContactEmail,
  ContactIdSchema,
  EventIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SUNSET_WARNING_EVENT_NAME,
  SunsetPolicyIdSchema,
  SunsetPolicyRun,
  SunsetPolicyRunIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer } from "effect";

import { Automations } from "../automations/automations-port.ts";
import type { AutomationTriggerSignal, QueueMessage } from "../index.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { OutboundWebhooks } from "../outbound-webhooks/outbound-webhooks.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { Queue } from "../queue/queue.ts";
import {
  createSunsetWinBackAutomation,
  runDueSunsetPolicies,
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
});
