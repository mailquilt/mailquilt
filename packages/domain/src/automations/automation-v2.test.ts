import { assert, describe, it } from "@effect/vitest";
import { Option, Schema } from "effect";

import {
  CampaignHtml,
  CampaignSubject,
} from "../campaigns/campaign-content.ts";
import { EventName, EventPropertyKey } from "../contacts/contact-event.ts";
import { ListIdSchema } from "../ids.ts";
import { MailAddress } from "../providers/provider-connection.ts";
import {
  AutomationDefinitionSchema,
  collectAutomationReferences,
  StepIdSchema,
  validateAutomationDefinition,
} from "./automation-definition.ts";
import type { AutomationDefinition } from "./automation-definition.ts";

const LIST_A = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const LIST_B = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02r");

const makeSendStep = (id: string, nextStepId: string | null) => ({
  document: null,
  fromEmail: MailAddress.make("hello@example.com"),
  fromName: null,
  html: CampaignHtml.make("<p>Hello {{ event.order_id }}</p>"),
  id: StepIdSchema.make(id),
  kind: "send" as const,
  nextStepId: nextStepId === null ? null : StepIdSchema.make(nextStepId),
  preheader: null,
  providerConnectionId: null,
  replyTo: null,
  subject: CampaignSubject.make("Order {{ event.order_id }}"),
  text: null,
  trackClicks: true,
  trackOpens: true,
});

describe("Automations v2 domain validation and codecs", () => {
  it("validates wait_for_event, ab_split, add_to_list, remove_from_list, and goal cleanly", () => {
    const def: AutomationDefinition = {
      entryStepId: StepIdSchema.make("send_1"),
      goal: {
        conditions: [
          {
            eventName: EventName.make("order_placed"),
            kind: "event_recorded",
            propertyFilter: {
              operator: "gt",
              propertyKey: EventPropertyKey.make("total"),
              value: 0,
            },
          },
        ],
      },
      steps: [
        makeSendStep("send_1", "wait_click"),
        {
          condition: {
            kind: "clicked_step",
            stepId: StepIdSchema.make("send_1"),
            url: null,
          },
          id: StepIdSchema.make("wait_click"),
          kind: "wait_for_event",
          matchedStepId: StepIdSchema.make("add_list"),
          timeout: { amount: 2, kind: "duration", unit: "days" },
          timeoutStepId: StepIdSchema.make("split_1"),
        },
        {
          id: StepIdSchema.make("add_list"),
          kind: "add_to_list",
          listId: LIST_A,
          nextStepId: null,
        },
        {
          id: StepIdSchema.make("split_1"),
          kind: "ab_split",
          pathAStepId: StepIdSchema.make("remove_list"),
          pathBStepId: null,
          percentageA: 60,
        },
        {
          id: StepIdSchema.make("remove_list"),
          kind: "remove_from_list",
          listId: LIST_B,
          nextStepId: null,
        },
      ],
      trigger: {
        eventName: EventName.make("checkout_started"),
        kind: "event_recorded",
        reEntry: "when_not_active",
      },
    };

    const result = validateAutomationDefinition(def);
    assert.deepStrictEqual(result, { ok: true });

    const refs = collectAutomationReferences(def);
    assert.deepStrictEqual(
      [...refs.listIds].toSorted(),
      [LIST_A, LIST_B].toSorted()
    );
  });

  it("rejects wait_for_event targeting a send step that is not reachable before it", () => {
    const def: AutomationDefinition = {
      entryStepId: StepIdSchema.make("wait_click"),
      goal: null,
      steps: [
        {
          condition: {
            kind: "clicked_step",
            stepId: StepIdSchema.make("send_after"),
            url: null,
          },
          id: StepIdSchema.make("wait_click"),
          kind: "wait_for_event",
          matchedStepId: StepIdSchema.make("send_after"),
          timeout: { amount: 1, kind: "duration", unit: "hours" },
          timeoutStepId: null,
        },
        makeSendStep("send_after", null),
      ],
      trigger: {
        eventName: EventName.make("checkout_started"),
        kind: "event_recorded",
        reEntry: "once",
      },
    };

    const result = validateAutomationDefinition(def);
    assert.isFalse(result.ok);

    if (!result.ok) {
      assert.include(result.message.toLowerCase(), "earlier");
    }
  });

  it("rejects ab_split percentageA outside 1..99 and cycles across new two-branch steps", () => {
    const badPct: AutomationDefinition = {
      entryStepId: StepIdSchema.make("split_1"),
      goal: null,
      steps: [
        {
          id: StepIdSchema.make("split_1"),
          kind: "ab_split",
          pathAStepId: null,
          pathBStepId: null,
          percentageA: 100,
        },
      ],
      trigger: {
        eventName: EventName.make("signup"),
        kind: "event_recorded",
        reEntry: "once",
      },
    };

    const badPctResult = validateAutomationDefinition(badPct);
    assert.isFalse(badPctResult.ok);

    if (!badPctResult.ok) {
      assert.include(badPctResult.message, "1 and 99");
    }

    const cyclic: AutomationDefinition = {
      entryStepId: StepIdSchema.make("wait_1"),
      goal: null,
      steps: [
        {
          condition: {
            eventName: EventName.make("paid"),
            kind: "event_recorded",
            propertyFilter: null,
          },
          id: StepIdSchema.make("wait_1"),
          kind: "wait_for_event",
          matchedStepId: StepIdSchema.make("wait_1"),
          timeout: { amount: 1, kind: "duration", unit: "days" },
          timeoutStepId: null,
        },
      ],
      trigger: {
        eventName: EventName.make("signup"),
        kind: "event_recorded",
        reEntry: "once",
      },
    };

    const cyclicResult = validateAutomationDefinition(cyclic);
    assert.isFalse(cyclicResult.ok);

    if (!cyclicResult.ok) {
      assert.include(cyclicResult.message.toLowerCase(), "acyclic");
    }
  });

  it("decodes legacy Automation definitions without goal cleanly (L-10 backward compatibility)", () => {
    const legacy = {
      entryStepId: "exit_1",
      steps: [{ id: "exit_1", kind: "exit" }],
      trigger: {
        eventName: "signup",
        kind: "event_recorded",
        reEntry: "once",
      },
    };

    const decoded = Schema.decodeUnknownOption(AutomationDefinitionSchema)(
      legacy
    );

    assert.isTrue(Option.isSome(decoded));

    if (Option.isSome(decoded)) {
      assert.isUndefined(decoded.value.goal);
    }
  });
});
