import {
  AutomationDefinitionSchema,
  ContactField,
  EventName,
  EventPropertyKey,
  ListIdSchema,
  StepIdSchema,
  TagIdSchema,
} from "@repo/domain";
import { act, screen } from "@testing-library/react";
import { DateTime, Schema } from "effect";
import { useEffect, useRef, useState } from "react";
import { describe, expect, it } from "vitest";

import { renderWithOrganizations } from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { validateDraftDefinition } from "./automation-dag.ts";
import type { AutomationLookup } from "./automation-dag.ts";
import { StepInspector } from "./step-inspector.tsx";
import type { InspectorTarget } from "./step-inspector.tsx";
import {
  AUT_ID,
  AUTOMATION_ORGANIZATION as organization,
  commonAutomationHandlers,
} from "./test-automations.ts";

const PLAN_FIELD = Schema.decodeUnknownSync(ContactField)({
  createdAt: DateTime.makeUnsafe("2026-11-01T00:00:00.000Z"),
  id: "fld_01h455vb4pex5vsknk084sn02q",
  key: "plan",
  name: "Plan",
  type: "text",
  updatedAt: DateTime.makeUnsafe("2026-11-01T00:00:00.000Z"),
});

const EMPTY_LOOKUP: AutomationLookup = {
  connections: [],
  domains: [],
  fields: [],
  lists: [],
  tags: [],
};

const FIELD_LOOKUP: AutomationLookup = {
  ...EMPTY_LOOKUP,
  fields: [PLAN_FIELD],
};

interface HarnessState {
  readonly definition: typeof AutomationDefinitionSchema.Type;
  readonly target: InspectorTarget;
}

const InspectorHarness = ({
  initialState,
  lookup,
  onRegisterUpdater,
}: {
  readonly initialState: HarnessState;
  readonly lookup: AutomationLookup;
  readonly onRegisterUpdater: (updater: (next: HarnessState) => void) => void;
}) => {
  const [state, setState] = useState(initialState);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    onRegisterUpdater(setState);
  }, [onRegisterUpdater]);

  return (
    <StepInspector
      automationId={AUT_ID}
      definition={state.definition}
      lookup={lookup}
      onClose={() => false}
      onDeleteStep={() => {}}
      onMoveStep={() => {}}
      onUpdateGoal={() => {}}
      onUpdateStep={() => {}}
      onUpdateTrigger={() => {}}
      organization={organization}
      readOnly={false}
      returnFocusRef={returnFocusRef}
      target={state.target}
    />
  );
};

const renderInspectorHarness = (
  definition: typeof AutomationDefinitionSchema.Type,
  target: InspectorTarget,
  lookup: AutomationLookup = FIELD_LOOKUP
) => {
  server.use(...commonAutomationHandlers());
  let updateState: ((next: HarnessState) => void) | null = null;

  renderWithOrganizations(
    <InspectorHarness
      initialState={{ definition, target }}
      lookup={lookup}
      onRegisterUpdater={(updater) => {
        updateState = updater;
      }}
    />
  );

  return {
    rerenderWith: (
      nextDefinition: typeof AutomationDefinitionSchema.Type,
      nextTarget: InspectorTarget
    ) => {
      act(() => {
        updateState?.({ definition: nextDefinition, target: nextTarget });
      });
    },
  };
};

describe("StepInspector and cloned draft validation regressions", () => {
  it("allows null cross-org placeholders on Save draft while rejecting dangling non-null IDs and enforcing null refs on Publish", () => {
    const clonedDefinition = Schema.decodeUnknownSync(
      AutomationDefinitionSchema
    )({
      entryStepId: "send_1",
      steps: [
        {
          document: null,
          fromEmail: null,
          fromName: null,
          html: "<p>Welcome</p>",
          id: "send_1",
          kind: "send",
          nextStepId: "tag_add",
          preheader: null,
          providerConnectionId: null,
          replyTo: null,
          subject: "Welcome",
          text: null,
          trackClicks: false,
          trackOpens: false,
        },
        {
          id: "tag_add",
          kind: "add_tag",
          nextStepId: "tag_rm",
          tagId: null,
        },
        {
          id: "tag_rm",
          kind: "remove_tag",
          nextStepId: "list_add",
          tagId: null,
        },
        {
          id: "list_add",
          kind: "add_to_list",
          listId: null,
          nextStepId: "list_rm",
        },
        {
          id: "list_rm",
          kind: "remove_from_list",
          listId: null,
          nextStepId: "field_upd",
        },
        {
          fieldKey: null,
          id: "field_upd",
          kind: "update_field",
          nextStepId: "branch_tag",
          value: null,
        },
        {
          condition: { kind: "has_tag", tagId: null },
          id: "branch_tag",
          kind: "branch",
          noStepId: null,
          yesStepId: "branch_field",
        },
        {
          condition: {
            fieldKey: null,
            kind: "field_value",
            operator: "is_set",
            value: null,
          },
          id: "branch_field",
          kind: "branch",
          noStepId: null,
          yesStepId: null,
        },
      ],
      trigger: { kind: "list_joined", listId: null, reEntry: "once" },
    });

    expect(
      validateDraftDefinition(clonedDefinition, EMPTY_LOOKUP, {
        forPublish: false,
      })
    ).toStrictEqual([]);

    expect(
      validateDraftDefinition(clonedDefinition, EMPTY_LOOKUP, {
        forPublish: true,
      })
    ).toHaveLength(9);

    const nullTriggerVariants = [
      { kind: "tag_added", reEntry: "once", tagId: null },
      { kind: "tag_removed", reEntry: "once", tagId: null },
      { fieldKey: null, kind: "field_changed", reEntry: "once", value: null },
    ] as const;

    for (const trigger of nullTriggerVariants) {
      const def = Schema.decodeUnknownSync(AutomationDefinitionSchema)({
        ...clonedDefinition,
        trigger,
      });

      expect(
        validateDraftDefinition(def, EMPTY_LOOKUP, { forPublish: false })
      ).toStrictEqual([]);
      expect(
        validateDraftDefinition(def, EMPTY_LOOKUP, { forPublish: true }).length
      ).toBeGreaterThan(0);
    }

    const danglingDefinition = Schema.decodeUnknownSync(
      AutomationDefinitionSchema
    )({
      entryStepId: "tag_add",
      steps: [
        {
          id: "tag_add",
          kind: "add_tag",
          nextStepId: "list_add",
          tagId: TagIdSchema.make("tag_01h455vb4pex5vsknk084sn0zz"),
        },
        {
          id: "list_add",
          kind: "add_to_list",
          listId: ListIdSchema.make("lst_01h455vb4pex5vsknk084sn0zz"),
          nextStepId: "field_upd",
        },
        {
          fieldKey: "missing_field",
          id: "field_upd",
          kind: "update_field",
          nextStepId: null,
          value: null,
        },
      ],
      trigger: {
        kind: "list_joined",
        listId: ListIdSchema.make("lst_01h455vb4pex5vsknk084sn0zz"),
        reEntry: "once",
      },
    });

    expect(
      validateDraftDefinition(danglingDefinition, EMPTY_LOOKUP, {
        forPublish: false,
      })
    ).toHaveLength(4);
  });

  it("synchronizes external step, trigger, and goal updates into open clean StepInspector bodies", async () => {
    const baseDefinition = Schema.decodeUnknownSync(AutomationDefinitionSchema)(
      {
        entryStepId: "send_1",
        goal: {
          conditions: [
            {
              eventName: EventName.make("order_placed"),
              kind: "event_recorded",
              propertyFilter: null,
            },
          ],
        },
        steps: [
          {
            document: null,
            fromEmail: "hello@fernhillcoffee.com",
            fromName: "Fernhill",
            html: "<p>Hi</p>",
            id: "send_1",
            kind: "send",
            nextStepId: "wait_1",
            preheader: null,
            providerConnectionId: null,
            replyTo: null,
            subject: "Initial subject",
            text: null,
            trackClicks: false,
            trackOpens: false,
          },
          {
            id: "wait_1",
            kind: "wait",
            nextStepId: "split_1",
            schedule: { amount: 2, kind: "duration", unit: "days" },
          },
          {
            id: "split_1",
            kind: "ab_split",
            pathAStepId: "wait_ev",
            pathBStepId: null,
            percentageA: 50,
          },
          {
            condition: {
              eventName: EventName.make("trial_started"),
              kind: "event_recorded",
              propertyFilter: {
                operator: "eq",
                propertyKey: EventPropertyKey.make("plan"),
                value: "starter",
              },
            },
            id: "wait_ev",
            kind: "wait_for_event",
            matchedStepId: "branch_1",
            timeout: { amount: 4, kind: "duration", unit: "hours" },
            timeoutStepId: null,
          },
          {
            condition: {
              fieldKey: "plan",
              kind: "field_value",
              operator: "eq",
              value: "starter",
            },
            id: "branch_1",
            kind: "branch",
            noStepId: null,
            yesStepId: "field_1",
          },
          {
            fieldKey: "plan",
            id: "field_1",
            kind: "update_field",
            nextStepId: null,
            value: "free",
          },
        ],
        trigger: {
          eventName: EventName.make("signed_up"),
          kind: "event_recorded",
          reEntry: "once",
        },
      }
    );

    const updatedDefinition = Schema.decodeUnknownSync(
      AutomationDefinitionSchema
    )({
      ...baseDefinition,
      goal: {
        conditions: [
          {
            eventName: EventName.make("plan_upgraded"),
            kind: "event_recorded",
            propertyFilter: null,
          },
        ],
      },
      steps: baseDefinition.steps.map((step) => {
        if (step.kind === "send") {
          return { ...step, subject: "Refetched subject" };
        }

        if (step.kind === "wait") {
          return {
            ...step,
            schedule: { amount: 6, kind: "duration", unit: "hours" },
          };
        }

        if (step.kind === "ab_split") {
          return { ...step, percentageA: 80 };
        }

        if (step.kind === "wait_for_event") {
          return {
            ...step,
            condition: {
              eventName: EventName.make("checkout_completed"),
              kind: "event_recorded",
              propertyFilter: {
                operator: "eq",
                propertyKey: EventPropertyKey.make("tier"),
                value: "pro",
              },
            },
            timeout: { amount: 12, kind: "duration", unit: "days" },
          };
        }

        if (step.kind === "branch") {
          return {
            ...step,
            condition: {
              fieldKey: "plan",
              kind: "field_value",
              operator: "eq",
              value: "enterprise",
            },
          };
        }

        if (step.kind === "update_field") {
          return { ...step, value: "pro" };
        }

        return step;
      }),
      trigger: {
        eventName: EventName.make("account_created"),
        kind: "event_recorded",
        reEntry: "once",
      },
    });

    const sendTarget: InspectorTarget = {
      kind: "step",
      stepId: StepIdSchema.make("send_1"),
    };

    const waitTarget: InspectorTarget = {
      kind: "step",
      stepId: StepIdSchema.make("wait_1"),
    };

    const splitTarget: InspectorTarget = {
      kind: "step",
      stepId: StepIdSchema.make("split_1"),
    };

    const waitEvTarget: InspectorTarget = {
      kind: "step",
      stepId: StepIdSchema.make("wait_ev"),
    };

    const branchTarget: InspectorTarget = {
      kind: "step",
      stepId: StepIdSchema.make("branch_1"),
    };

    const fieldTarget: InspectorTarget = {
      kind: "step",
      stepId: StepIdSchema.make("field_1"),
    };

    const harness = renderInspectorHarness(baseDefinition, sendTarget);

    const subjectInput =
      await screen.findByLabelText<HTMLInputElement>("Subject");

    const beforeSend = subjectInput.value;
    harness.rerenderWith(updatedDefinition, sendTarget);
    const afterSend = screen.getByLabelText<HTMLInputElement>("Subject").value;

    harness.rerenderWith(baseDefinition, waitTarget);

    const durationInput =
      await screen.findByLabelText<HTMLInputElement>("Duration");

    const beforeWait = durationInput.value;
    harness.rerenderWith(updatedDefinition, waitTarget);
    const afterWait = screen.getByLabelText<HTMLInputElement>("Duration").value;

    harness.rerenderWith(baseDefinition, splitTarget);

    const splitInput =
      await screen.findByLabelText<HTMLInputElement>("Path A percentage");

    const beforeSplit = splitInput.value;
    harness.rerenderWith(updatedDefinition, splitTarget);

    const afterSplit =
      screen.getByLabelText<HTMLInputElement>("Path A percentage").value;

    harness.rerenderWith(baseDefinition, waitEvTarget);

    const waitEvInput =
      await screen.findByLabelText<HTMLInputElement>("Event name");

    const beforeWaitEv = [
      waitEvInput.value,
      screen.getByLabelText<HTMLInputElement>("Timeout after").value,
    ];

    harness.rerenderWith(updatedDefinition, waitEvTarget);

    const afterWaitEv = [
      screen.getByLabelText<HTMLInputElement>("Event name").value,
      screen.getByLabelText<HTMLInputElement>("Timeout after").value,
    ];

    harness.rerenderWith(baseDefinition, branchTarget);
    const branchInput = await screen.findByLabelText<HTMLInputElement>("Value");
    const beforeBranch = branchInput.value;
    harness.rerenderWith(updatedDefinition, branchTarget);
    const afterBranch = screen.getByLabelText<HTMLInputElement>("Value").value;

    harness.rerenderWith(baseDefinition, fieldTarget);
    const fieldInput = await screen.findByLabelText<HTMLInputElement>("Value");
    const beforeField = fieldInput.value;
    harness.rerenderWith(updatedDefinition, fieldTarget);
    const afterField = screen.getByLabelText<HTMLInputElement>("Value").value;

    harness.rerenderWith(baseDefinition, { kind: "trigger" });

    const triggerInput =
      await screen.findByLabelText<HTMLInputElement>("Event name");

    const beforeTrigger = triggerInput.value;
    harness.rerenderWith(updatedDefinition, { kind: "trigger" });

    const afterTrigger =
      screen.getByLabelText<HTMLInputElement>("Event name").value;

    harness.rerenderWith(baseDefinition, { kind: "goal" });

    const goalInput =
      await screen.findByLabelText<HTMLInputElement>("Event name");

    const beforeGoal = goalInput.value;
    harness.rerenderWith(updatedDefinition, { kind: "goal" });

    const afterGoal =
      screen.getByLabelText<HTMLInputElement>("Event name").value;

    expect({
      branch: [beforeBranch, afterBranch],
      field: [beforeField, afterField],
      goal: [beforeGoal, afterGoal],
      send: [beforeSend, afterSend],
      split: [beforeSplit, afterSplit],
      trigger: [beforeTrigger, afterTrigger],
      wait: [beforeWait, afterWait],
      waitEv: [beforeWaitEv, afterWaitEv],
    }).toStrictEqual({
      branch: ["starter", "enterprise"],
      field: ["free", "pro"],
      goal: ["order_placed", "plan_upgraded"],
      send: ["Initial subject", "Refetched subject"],
      split: ["50", "80"],
      trigger: ["signed_up", "account_created"],
      wait: ["2", "6"],
      waitEv: [
        ["trial_started", "4"],
        ["checkout_completed", "12"],
      ],
    });
  });

  it("renders Step order position indicator with Move up and Move down controls in the inspector body", async () => {
    const firstStepId = StepIdSchema.make("stp_wait_1");
    const secondStepId = StepIdSchema.make("stp_wait_2");

    const definition = Schema.decodeUnknownSync(AutomationDefinitionSchema)({
      entryStepId: firstStepId,
      goal: null,
      steps: [
        {
          id: firstStepId,
          kind: "wait",
          nextStepId: secondStepId,
          schedule: { amount: 1, kind: "duration", unit: "days" },
        },
        {
          id: secondStepId,
          kind: "wait",
          nextStepId: null,
          schedule: { amount: 3, kind: "duration", unit: "days" },
        },
      ],
      trigger: {
        eventName: EventName.make("signed_up"),
        kind: "event_recorded",
        reEntry: "once",
      },
    });

    renderInspectorHarness(definition, { kind: "step", stepId: secondStepId });

    await screen.findByText("Step order");
    expect({
      canMoveDown: !screen
        .getByRole("button", { name: "Move step down" })
        .hasAttribute("disabled"),
      canMoveUp: !screen
        .getByRole("button", { name: "Move step up" })
        .hasAttribute("disabled"),
      position: screen.getByText("Step 2 of 2").textContent,
    }).toStrictEqual({
      canMoveDown: false,
      canMoveUp: true,
      position: "Step 2 of 2",
    });
  });
});
