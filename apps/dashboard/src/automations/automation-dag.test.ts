import { createEmail } from "@mailquilt/core";
import {
  CampaignHtml,
  CampaignSubject,
  ListIdSchema,
  MailAddress,
  MAX_TEMPLATE_CONTENT_BYTES,
  StepIdSchema,
  TagIdSchema,
  TemplateDocument,
  validateAutomationDefinition,
} from "@repo/domain";
import type { AutomationDefinition } from "@repo/domain";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  createDefaultStep,
  deleteStepFromDefinition,
  earlierSendStepsFor,
  insertStepAtSlot,
  validateDraftDefinition,
} from "./automation-dag.ts";

const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const TAG_ID = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn02q");

const BASE_DEF: AutomationDefinition = {
  entryStepId: null,
  steps: [],
  trigger: {
    kind: "list_joined",
    listId: LIST_ID,
    reEntry: "once",
  },
};

const LOOKUP = {
  connections: [],
  domains: [],
  fields: [],
  lists: [],
  tags: [],
};

describe("automation DAG helpers", () => {
  it("inserts steps on main spine and inside Yes/No branches while keeping the DAG valid", () => {
    const send = createDefaultStep("send", BASE_DEF, { kind: "entry" }, LOOKUP);
    let def = insertStepAtSlot(BASE_DEF, { kind: "entry" }, send);

    const wait = createDefaultStep(
      "wait",
      def,
      { kind: "after", stepId: send.id },
      LOOKUP
    );

    def = insertStepAtSlot(def, { kind: "after", stepId: send.id }, wait);

    const branch = createDefaultStep(
      "branch",
      def,
      { kind: "after", stepId: wait.id },
      LOOKUP
    );

    def = insertStepAtSlot(def, { kind: "after", stepId: wait.id }, branch);

    expect(earlierSendStepsFor(def, branch.id).map((s) => s.id)).toStrictEqual([
      send.id,
    ]);

    const yesTag = createDefaultStep(
      "add_tag",
      def,
      { kind: "yes", stepId: branch.id },
      LOOKUP
    );

    def = insertStepAtSlot(def, { kind: "yes", stepId: branch.id }, yesTag);

    const noExit = createDefaultStep(
      "exit",
      def,
      { kind: "no", stepId: branch.id },
      LOOKUP
    );

    def = insertStepAtSlot(def, { kind: "no", stepId: branch.id }, noExit);

    expect(def.steps).toHaveLength(5);
    expect(
      validateAutomationDefinition(def, { requireSteps: true })
    ).toStrictEqual({
      ok: true,
    });
  });

  it("rewires parent pointers and prunes orphaned branch children on delete", () => {
    const s1 = StepIdSchema.make("send_1");
    const b1 = StepIdSchema.make("branch_1");
    const y1 = StepIdSchema.make("tag_yes");
    const n1 = StepIdSchema.make("exit_no");

    const def: AutomationDefinition = {
      entryStepId: s1,
      steps: [
        {
          document: null,
          fromEmail: MailAddress.make("hello@example.com"),
          fromName: null,
          html: CampaignHtml.make("<p>Hi</p>"),
          id: s1,
          kind: "send",
          nextStepId: b1,
          providerConnectionId: null,
          replyTo: null,
          subject: CampaignSubject.make("Welcome"),
          text: null,
          trackClicks: true,
          trackOpens: false,
        },
        {
          condition: { kind: "clicked_step", stepId: s1, url: null },
          id: b1,
          kind: "branch",
          noStepId: n1,
          yesStepId: y1,
        },
        {
          id: y1,
          kind: "add_tag",
          nextStepId: null,
          tagId: TAG_ID,
        },
        {
          id: n1,
          kind: "exit",
        },
      ],
      trigger: BASE_DEF.trigger,
    };

    const afterDeleteBranch = deleteStepFromDefinition(def, b1);

    expect(afterDeleteBranch.steps.map((s) => s.id)).toStrictEqual([s1, y1]);
    expect(
      validateAutomationDefinition(afterDeleteBranch, { requireSteps: true })
    ).toStrictEqual({ ok: true });

    const afterDeleteEntry = deleteStepFromDefinition(afterDeleteBranch, s1);

    expect(afterDeleteEntry.entryStepId).toBe(y1);
    expect(afterDeleteEntry.steps.map((s) => s.id)).toStrictEqual([y1]);
  });

  it("reports step-linked validation issues when publishing empty or incomplete drafts", () => {
    const emptyIssues = validateDraftDefinition(BASE_DEF, LOOKUP, {
      forPublish: true,
    });

    expect(emptyIssues.length).toBeGreaterThan(0);
    expect(
      emptyIssues.some((issue) =>
        issue.message.includes("Add at least one step")
      )
    ).toBeTruthy();
  });

  it("reports combined 60 KB limit issues when a visual send step exceeds the budget", () => {
    const stepId = StepIdSchema.make("send_big");

    const document = Schema.decodeUnknownSync(TemplateDocument)(
      createEmail({
        settings: {
          preheader: "x".repeat(MAX_TEMPLATE_CONTENT_BYTES - 1000),
        },
      })
    );

    const def: AutomationDefinition = {
      entryStepId: stepId,
      steps: [
        {
          document,
          fromEmail: MailAddress.make("hello@example.com"),
          fromName: null,
          html: CampaignHtml.make("<p>Short HTML</p>"),
          id: stepId,
          kind: "send",
          nextStepId: null,
          providerConnectionId: null,
          replyTo: null,
          subject: CampaignSubject.make("Welcome"),
          text: "y".repeat(2000),
          trackClicks: true,
          trackOpens: false,
        },
      ],
      trigger: BASE_DEF.trigger,
    };

    const issues = validateDraftDefinition(def, LOOKUP, {
      forPublish: false,
    });

    expect(issues).toContainEqual({
      message:
        "Send email step: Email content exceeds the 60 KB limit (document, HTML, and plain text combined).",
      stepId,
    });
  });
});
