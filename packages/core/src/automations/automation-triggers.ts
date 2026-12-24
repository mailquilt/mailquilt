import { Effect, Option } from "effect";

import { currentOrganizationId } from "../organizations/current-organization.ts";
import { Queue } from "../queue/queue.ts";
import { AdvanceAutomationRun } from "./advance-automation-run.ts";
import { Automations } from "./automations-port.ts";
import type {
  AutomationTriggerOptions,
  AutomationTriggerSignal,
} from "./automations-port.ts";

/**
 * Emits an Automation Trigger signal when `Automations` and `Queue` are
 * present in the environment (always provided in production and API tests;
 * safely no-ops in isolated unit tests that don't wire Automations).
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
