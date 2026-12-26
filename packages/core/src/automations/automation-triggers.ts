import { Effect, Option } from "effect";

import { currentOrganizationId } from "../organizations/current-organization.ts";
import { Queue } from "../queue/queue.ts";
import { AdvanceAutomationRun } from "./advance-automation-run.ts";
import { Automations } from "./automations-port.ts";
import type {
  AutomationDeliveryInteractionSignal,
  AutomationTriggerOptions,
  AutomationTriggerSignal,
  WokenAutomationRun,
} from "./automations-port.ts";

const enqueueWokenRuns = (
  queue: typeof Queue.Service,
  organizationId: AdvanceAutomationRun["organizationId"],
  woken: readonly WokenAutomationRun[]
) =>
  woken.length === 0
    ? Effect.void
    : queue.enqueue(
        woken.map(
          (run) =>
            new AdvanceAutomationRun({
              expectedStepId: run.nextStepId,
              expectedWakeAt: null,
              organizationId,
              runId: run.runId,
            })
        )
      );

/**
 * Emits an Automation Trigger signal when `Automations` and `Queue` are
 * present in the environment (always provided in production and API tests;
 * safely no-ops in isolated unit tests that don't wire Automations).
 *
 * For `event_recorded` signals, evaluates Exit-on-Event Goals first, then wakes
 * matching `wait_for_event` Runs, and finally enrolls matching Triggers
 * (ADR 0026, ADR 0035).
 */
export const emitAutomationTrigger = (
  signal: AutomationTriggerSignal,
  options: AutomationTriggerOptions = {}
) =>
  Effect.gen(function* dispatchAutomationTrigger() {
    const automations = yield* Effect.serviceOption(Automations);
    const queue = yield* Effect.serviceOption(Queue);

    if (Option.isNone(automations) || Option.isNone(queue)) {
      return;
    }

    const organizationId = yield* currentOrganizationId;

    if (signal.kind === "event_recorded") {
      if (
        Object.hasOwn(automations.value, "exitRunsMatchingGoal") &&
        automations.value.exitRunsMatchingGoal !== undefined
      ) {
        yield* automations.value.exitRunsMatchingGoal(signal);
      }

      if (
        Object.hasOwn(automations.value, "wakeWaitingRunsForEvent") &&
        automations.value.wakeWaitingRunsForEvent !== undefined
      ) {
        yield* automations.value.wakeWaitingRunsForEvent(signal, (woken) =>
          enqueueWokenRuns(queue.value, organizationId, woken)
        );
      }
    }

    yield* automations.value.enrollMatching(signal, options, (enrolled) =>
      enrolled.length === 0
        ? Effect.void
        : queue.value.enqueue(
            enrolled.map(
              (run) =>
                new AdvanceAutomationRun({
                  expectedStepId: run.entryStepId,
                  expectedWakeAt: null,
                  organizationId,
                  runId: run.runId,
                })
            )
          )
    );
  });

/**
 * Wakes an active `wait_for_event` Step correlated strictly to one Automation
 * delivery `(contact_id, automation_run_id, delivery_id)` on an open or
 * verified-human click (`classification === "human"`, ADR 0034, ADR 0035).
 */
export const wakeAutomationDeliveryWait = (
  signal: AutomationDeliveryInteractionSignal
) =>
  Effect.gen(function* dispatchDeliveryWaitWake() {
    if (signal.kind === "clicked_step" && signal.classification !== "human") {
      return;
    }

    const automations = yield* Effect.serviceOption(Automations);
    const queue = yield* Effect.serviceOption(Queue);

    if (
      Option.isNone(automations) ||
      Option.isNone(queue) ||
      !Object.hasOwn(
        automations.value,
        "wakeWaitingRunForDeliveryInteraction"
      ) ||
      automations.value.wakeWaitingRunForDeliveryInteraction === undefined
    ) {
      return;
    }

    const organizationId = yield* currentOrganizationId;

    yield* automations.value.wakeWaitingRunForDeliveryInteraction(
      signal,
      (woken) => enqueueWokenRuns(queue.value, organizationId, woken)
    );
  });
