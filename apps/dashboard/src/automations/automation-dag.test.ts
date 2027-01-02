import { createEmail } from "@mailquilt/core";
import {
  AutomationIdSchema,
  AutomationVersionIdSchema,
  CampaignHtml,
  CampaignSubject,
  ContactFieldIdSchema,
  ListIdSchema,
  MailAddress,
  SendingDomain,
  StepIdSchema,
  TagIdSchema,
  TemplateDocument,
  validateAutomationDefinition,
} from "@repo/domain";
import type { Automation, AutomationDefinition } from "@repo/domain";
import { DateTime, Option, Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  areAutomationDefinitionsEqual,
  canMoveStepDown,
  canMoveStepUp,
  createDefaultStep,
  deleteStepFromDefinition,
  describeStep,
  describeTrigger,
  earlierSendStepsFor,
  getExitInsertionImpact,
  getStepDeletionImpact,
  hasUnpublishedVersionChanges,
  insertStepAtSlot,
  moveStepInDefinition,
  sendingDomainStatusForEmail,
  sendStepHasCustomContent,
  validateDraftDefinition,
} from "./automation-dag.ts";
import {
  readAutomationDetailSearch,
  readAutomationsIndexSearch,
} from "./automation-search.ts";
import { htmlSaveValidationError } from "./send-email-dialogs.tsx";
import {
  isValidEventPropertyValue,
  isValidHttpUrl,
  parseTypedFieldValue,
} from "./step-inspector/shared.tsx";
import { DOMAIN_READY } from "./test-automations.ts";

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
          preheader: null,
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

  it("reports combined 900 KB limit issues when a visual send step exceeds the budget", () => {
    const stepId = StepIdSchema.make("send_big");

    const document = Schema.decodeUnknownSync(TemplateDocument)(
      createEmail({
        settings: {
          preheader: "x".repeat(500 * 1024),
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
          html: CampaignHtml.make(`<p>${"a".repeat(250 * 1024)}</p>`),
          id: stepId,
          kind: "send",
          nextStepId: null,
          preheader: null,
          providerConnectionId: null,
          replyTo: null,
          subject: CampaignSubject.make("Welcome"),
          text: "y".repeat(200 * 1024),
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
        "Send email step: Email content exceeds the 900 KB limit (document, HTML, and plain text combined).",
      stepId,
    });
  });

  it("blocks publishing when a click or open branch checks a Send email step with tracking turned off", () => {
    const sendId = StepIdSchema.make("send_untracked");
    const branchId = StepIdSchema.make("branch_click");

    const def: AutomationDefinition = {
      entryStepId: sendId,
      steps: [
        {
          document: null,
          fromEmail: MailAddress.make("hello@example.com"),
          fromName: null,
          html: CampaignHtml.make("<p>Hello</p>"),
          id: sendId,
          kind: "send",
          nextStepId: branchId,
          preheader: null,
          providerConnectionId: null,
          replyTo: null,
          subject: CampaignSubject.make("Welcome note"),
          text: null,
          trackClicks: false,
          trackOpens: false,
        },
        {
          condition: {
            kind: "clicked_step",
            stepId: sendId,
            url: null,
          },
          id: branchId,
          kind: "branch",
          noStepId: null,
          yesStepId: null,
        },
      ],
      trigger: BASE_DEF.trigger,
    };

    expect(
      validateDraftDefinition(def, LOOKUP, { forPublish: false }).some(
        (issue) => issue.stepId === branchId
      )
    ).toBeFalsy();

    expect(
      validateDraftDefinition(def, LOOKUP, { forPublish: true })
    ).toContainEqual({
      message:
        "Branch step: Turn on click tracking on “Welcome note” so this branch can detect clicks.",
      stepId: branchId,
    });
  });

  it("detects customized send step content against starter defaults", () => {
    const starter = createDefaultStep(
      "send",
      BASE_DEF,
      { kind: "entry" },
      LOOKUP
    );

    if (starter.kind !== "send") {
      throw new Error("Expected starter send step");
    }

    const blankText = {
      ...starter,
      text: "   ",
    };

    const customSubject = {
      ...starter,
      subject: CampaignSubject.make("Welcome aboard"),
    };

    const customHtml = {
      ...starter,
      html: CampaignHtml.make("<p>Custom body</p>"),
    };

    const customText = { ...starter, text: "Plain text body" };

    expect(sendStepHasCustomContent(starter)).toBeFalsy();
    expect(sendStepHasCustomContent(blankText)).toBeFalsy();
    expect(sendStepHasCustomContent(customSubject)).toBeTruthy();
    expect(sendStepHasCustomContent(customHtml)).toBeTruthy();
    expect(sendStepHasCustomContent(customText)).toBeTruthy();
  });

  it("treats a send step with a visual document as customized content", () => {
    const starter = createDefaultStep(
      "send",
      BASE_DEF,
      { kind: "entry" },
      LOOKUP
    );

    if (starter.kind !== "send") {
      throw new Error("Expected starter send step");
    }

    const document = Schema.decodeUnknownSync(TemplateDocument)(createEmail());

    expect(sendStepHasCustomContent({ ...starter, document })).toBeTruthy();
  });

  it("computes branch deletion impact matching deleteStepFromDefinition for both, single, and empty paths", () => {
    const b1 = StepIdSchema.make("branch_1");
    const y1 = StepIdSchema.make("tag_yes");
    const n1 = StepIdSchema.make("wait_no");
    const n2 = StepIdSchema.make("send_no");

    const bothPaths: AutomationDefinition = {
      entryStepId: b1,
      steps: [
        {
          condition: { kind: "has_tag", tagId: TAG_ID },
          id: b1,
          kind: "branch",
          noStepId: n1,
          yesStepId: y1,
        },
        { id: y1, kind: "add_tag", nextStepId: null, tagId: TAG_ID },
        {
          id: n1,
          kind: "wait",
          nextStepId: n2,
          schedule: { amount: 1, kind: "duration", unit: "days" },
        },
        {
          document: null,
          fromEmail: MailAddress.make("hello@example.com"),
          fromName: null,
          html: CampaignHtml.make("<p>Follow up</p>"),
          id: n2,
          kind: "send",
          nextStepId: null,
          preheader: null,
          providerConnectionId: null,
          replyTo: null,
          subject: CampaignSubject.make("Follow up"),
          text: null,
          trackClicks: false,
          trackOpens: false,
        },
      ],
      trigger: BASE_DEF.trigger,
    };

    const bothImpact = getStepDeletionImpact(bothPaths, b1);

    expect(bothImpact?.branch).toStrictEqual({
      keptBranch: "yes",
      keptCount: 1,
      removedBranch: "no",
      removedCount: 2,
    });
    expect(bothImpact?.removedSendCount).toBe(1);
    expect(bothImpact?.nextDefinition).toStrictEqual(
      deleteStepFromDefinition(bothPaths, b1)
    );
    expect(bothImpact?.requiresConfirmation).toBeTruthy();
    expect(bothImpact?.replacementStepId).toBe(y1);
  });

  it("reports single-branch retention for Yes-only and No-only branches and skips confirmation when empty", () => {
    const b1 = StepIdSchema.make("branch_1");
    const y1 = StepIdSchema.make("tag_yes");
    const n1 = StepIdSchema.make("tag_no");

    const yesOnly: AutomationDefinition = {
      entryStepId: b1,
      steps: [
        {
          condition: { kind: "has_tag", tagId: TAG_ID },
          id: b1,
          kind: "branch",
          noStepId: null,
          yesStepId: y1,
        },
        { id: y1, kind: "add_tag", nextStepId: null, tagId: TAG_ID },
      ],
      trigger: BASE_DEF.trigger,
    };

    const noOnly: AutomationDefinition = {
      entryStepId: b1,
      steps: [
        {
          condition: { kind: "has_tag", tagId: TAG_ID },
          id: b1,
          kind: "branch",
          noStepId: n1,
          yesStepId: null,
        },
        { id: n1, kind: "add_tag", nextStepId: null, tagId: TAG_ID },
      ],
      trigger: BASE_DEF.trigger,
    };

    const emptyBranch: AutomationDefinition = {
      entryStepId: b1,
      steps: [
        {
          condition: { kind: "has_tag", tagId: TAG_ID },
          id: b1,
          kind: "branch",
          noStepId: null,
          yesStepId: null,
        },
      ],
      trigger: BASE_DEF.trigger,
    };

    expect(getStepDeletionImpact(yesOnly, b1)?.branch).toStrictEqual({
      keptBranch: "yes",
      keptCount: 1,
      removedBranch: null,
      removedCount: 0,
    });
    expect(getStepDeletionImpact(noOnly, b1)?.branch).toStrictEqual({
      keptBranch: "no",
      keptCount: 1,
      removedBranch: null,
      removedCount: 0,
    });
    expect(
      getStepDeletionImpact(yesOnly, b1)?.requiresConfirmation
    ).toBeTruthy();
    expect(
      getStepDeletionImpact(noOnly, b1)?.requiresConfirmation
    ).toBeTruthy();
    expect(
      getStepDeletionImpact(emptyBranch, b1)?.requiresConfirmation
    ).toBeFalsy();
  });

  it("keeps convergent tail steps out of removed counts on branch deletion and exit insertion", () => {
    const b1 = StepIdSchema.make("branch_1");
    const y1 = StepIdSchema.make("tag_yes");
    const n1 = StepIdSchema.make("tag_no");
    const shared = StepIdSchema.make("exit_shared");

    const convergent: AutomationDefinition = {
      entryStepId: b1,
      steps: [
        {
          condition: { kind: "has_tag", tagId: TAG_ID },
          id: b1,
          kind: "branch",
          noStepId: n1,
          yesStepId: y1,
        },
        { id: y1, kind: "add_tag", nextStepId: shared, tagId: TAG_ID },
        { id: n1, kind: "add_tag", nextStepId: shared, tagId: TAG_ID },
        { id: shared, kind: "exit" },
      ],
      trigger: BASE_DEF.trigger,
    };

    const deleteImpact = getStepDeletionImpact(convergent, b1);

    const exitYesImpact = getExitInsertionImpact(convergent, {
      kind: "yes",
      stepId: b1,
    });

    expect(deleteImpact?.branch).toStrictEqual({
      keptBranch: "yes",
      keptCount: 2,
      removedBranch: "no",
      removedCount: 1,
    });
    expect(exitYesImpact.prunedSteps.map((s) => s.id)).toStrictEqual([y1]);
  });

  it("requires confirmation for customized send steps and skips confirmation for default send or wait steps", () => {
    const starter = createDefaultStep(
      "send",
      BASE_DEF,
      { kind: "entry" },
      LOOKUP
    );

    if (starter.kind !== "send") {
      throw new Error("Expected starter send step");
    }

    const custom = {
      ...starter,
      subject: CampaignSubject.make("Launch day"),
    };

    const starterDef = insertStepAtSlot(BASE_DEF, { kind: "entry" }, starter);
    const customDef = insertStepAtSlot(BASE_DEF, { kind: "entry" }, custom);
    const wait = createDefaultStep("wait", BASE_DEF, { kind: "entry" }, LOOKUP);
    const waitDef = insertStepAtSlot(BASE_DEF, { kind: "entry" }, wait);

    expect(
      getStepDeletionImpact(starterDef, starter.id)?.requiresConfirmation
    ).toBeFalsy();
    expect(
      getStepDeletionImpact(customDef, custom.id)?.requiresConfirmation
    ).toBeTruthy();
    expect(
      getStepDeletionImpact(waitDef, wait.id)?.requiresConfirmation
    ).toBeFalsy();
  });

  it("computes exact pruned downstream step counts for exit insertion across all slots", () => {
    const s1 = StepIdSchema.make("send_1");
    const b1 = StepIdSchema.make("branch_1");
    const y1 = StepIdSchema.make("send_yes");
    const n1 = StepIdSchema.make("tag_no");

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
          preheader: null,
          providerConnectionId: null,
          replyTo: null,
          subject: CampaignSubject.make("Welcome"),
          text: null,
          trackClicks: false,
          trackOpens: false,
        },
        {
          condition: { kind: "has_tag", tagId: TAG_ID },
          id: b1,
          kind: "branch",
          noStepId: n1,
          yesStepId: y1,
        },
        {
          document: null,
          fromEmail: MailAddress.make("hello@example.com"),
          fromName: null,
          html: CampaignHtml.make("<p>Yes</p>"),
          id: y1,
          kind: "send",
          nextStepId: null,
          preheader: null,
          providerConnectionId: null,
          replyTo: null,
          subject: CampaignSubject.make("Yes email"),
          text: null,
          trackClicks: false,
          trackOpens: false,
        },
        { id: n1, kind: "add_tag", nextStepId: null, tagId: TAG_ID },
      ],
      trigger: BASE_DEF.trigger,
    };

    const afterSend = getExitInsertionImpact(def, {
      kind: "after",
      stepId: s1,
    });

    const entryEmpty = getExitInsertionImpact(BASE_DEF, { kind: "entry" });
    const entryFull = getExitInsertionImpact(def, { kind: "entry" });

    const tailYes = getExitInsertionImpact(def, {
      kind: "after",
      stepId: y1,
    });

    expect([
      afterSend.prunedCount,
      afterSend.prunedBranchCount,
      afterSend.prunedSendCount,
    ]).toStrictEqual([3, 1, 1]);
    expect(entryFull.prunedCount).toBe(4);
    expect(entryEmpty.prunedCount).toBe(0);
    expect(tailYes.prunedCount).toBe(0);
  });
});

describe("Reordering steps in an automation definition", () => {
  it("swaps adjacent linear steps up and down cleanly without losing links", () => {
    const a = StepIdSchema.make("a");
    const b = StepIdSchema.make("b");
    const c = StepIdSchema.make("c");

    const def: AutomationDefinition = {
      entryStepId: a,
      steps: [
        { id: a, kind: "add_tag", nextStepId: b, tagId: TAG_ID },
        { id: b, kind: "remove_tag", nextStepId: c, tagId: TAG_ID },
        { id: c, kind: "exit" },
      ],
      trigger: BASE_DEF.trigger,
    };

    const movedDown = moveStepInDefinition(def, a, "down");

    expect([
      canMoveStepUp(def, a),
      canMoveStepDown(def, a),
      canMoveStepUp(def, b),
      canMoveStepDown(def, b),
      canMoveStepUp(def, c),
    ]).toStrictEqual([false, true, true, false, false]);

    expect(movedDown.entryStepId).toBe(b);
    expect(
      movedDown.steps.map((step) => ({
        id: step.id,
        next:
          step.kind === "exit" ||
          step.kind === "branch" ||
          step.kind === "wait_for_event" ||
          step.kind === "ab_split"
            ? null
            : step.nextStepId,
      }))
    ).toStrictEqual([
      { id: a, next: c },
      { id: b, next: a },
      { id: c, next: null },
    ]);

    const movedBackUp = moveStepInDefinition(movedDown, a, "up");
    expect(movedBackUp.entryStepId).toBe(a);
    expect(movedBackUp.steps.find((step) => step.id === a)).toMatchObject({
      nextStepId: b,
    });
  });

  it("refuses to move branch steps or cross branch boundaries", () => {
    const br = StepIdSchema.make("br");
    const y1 = StepIdSchema.make("y1");
    const y2 = StepIdSchema.make("y2");

    const def: AutomationDefinition = {
      entryStepId: br,
      steps: [
        {
          condition: { kind: "has_tag", tagId: TAG_ID },
          id: br,
          kind: "branch",
          noStepId: null,
          yesStepId: y1,
        },
        { id: y1, kind: "add_tag", nextStepId: y2, tagId: TAG_ID },
        { id: y2, kind: "remove_tag", nextStepId: null, tagId: TAG_ID },
      ],
      trigger: BASE_DEF.trigger,
    };

    expect(canMoveStepDown(def, br)).toBeFalsy();
    expect(canMoveStepUp(def, y1)).toBeFalsy();
    expect(canMoveStepDown(def, y1)).toBeTruthy();
    expect(canMoveStepUp(def, y2)).toBeTruthy();

    const swapped = moveStepInDefinition(def, y2, "up");
    const branchNode = swapped.steps.find((step) => step.id === br);

    expect(branchNode?.kind === "branch" ? branchNode.yesStepId : null).toBe(
      y2
    );
  });

  it("blocks publishing a send step when no sending domains exist", () => {
    const sendId = StepIdSchema.make("send_1");

    const def: AutomationDefinition = {
      entryStepId: sendId,
      steps: [
        {
          document: null,
          fromEmail: MailAddress.make("hello@fernhillcoffee.com"),
          fromName: null,
          html: CampaignHtml.make("<p>Hi</p>"),
          id: sendId,
          kind: "send",
          nextStepId: null,
          preheader: null,
          providerConnectionId: null,
          replyTo: null,
          subject: CampaignSubject.make("Welcome"),
          text: null,
          trackClicks: false,
          trackOpens: false,
        },
      ],
      trigger: BASE_DEF.trigger,
    };

    const lookupWithList = {
      ...LOOKUP,
      domains: [],
      lists: [
        {
          confirmationEmail: {
            body: "Confirm",
            buttonLabel: "Confirm",
            providerConnectionId: null,
            subject: "Confirm",
          },
          createdAt: DateTime.makeUnsafe("2026-11-01T09:00:00Z"),
          doubleOptIn: false,
          id: LIST_ID,
          lastImportedAt: null,
          lastSentAt: null,
          name: "Main",
          publicTopicDescription: null,
          publicTopicEnabled: false,
          signupFormUrl: null,
          subscriptions: { pending: 0, subscribed: 0, unsubscribed: 0 },
        },
      ],
    };

    const issues = validateDraftDefinition(def, lookupWithList, {
      forPublish: true,
    });

    expect(issues).toStrictEqual([
      {
        message:
          "Send email step: Add and verify sending domain fernhillcoffee.com under Domains before publishing.",
        stepId: sendId,
      },
    ]);

    expect(
      validateDraftDefinition(def, lookupWithList, { forPublish: false })
    ).toStrictEqual([]);
  });

  it("compares draft and published definitions regardless of object key order", () => {
    const waitId = StepIdSchema.make("wait_1");
    const until = DateTime.makeUnsafe("2026-12-01T09:00:00Z");

    const draft: AutomationDefinition = {
      entryStepId: waitId,
      steps: [
        {
          id: waitId,
          kind: "wait",
          nextStepId: null,
          schedule: { kind: "until", until },
        },
      ],
      trigger: { kind: "list_joined", listId: LIST_ID, reEntry: "once" },
    };

    const publishedWithReorderedKeys: AutomationDefinition = {
      trigger: { reEntry: "once", listId: LIST_ID, kind: "list_joined" },
      steps: [
        {
          schedule: {
            until: DateTime.makeUnsafe("2026-12-01T09:00:00Z"),
            kind: "until",
          },
          nextStepId: null,
          kind: "wait",
          id: waitId,
        },
      ],
      entryStepId: waitId,
    };

    expect(
      areAutomationDefinitionsEqual(draft, publishedWithReorderedKeys)
    ).toBeTruthy();

    const automationId = AutomationIdSchema.make(
      "aut_01h455vb4pex5vsknk084sn02q"
    );

    const fakeAutomation: Automation = {
      createdAt: until,
      draftDefinition: draft,
      id: automationId,
      name: "Test",
      providerConnectionId: null,
      publishedVersion: {
        automationId,
        createdAt: until,
        entryStepId: waitId,
        id: AutomationVersionIdSchema.make("auv_01h455vb4pex5vsknk084sn02q"),
        steps: publishedWithReorderedKeys.steps,
        trigger: publishedWithReorderedKeys.trigger,
        versionNumber: 1,
      },
      publishedVersionId: AutomationVersionIdSchema.make(
        "auv_01h455vb4pex5vsknk084sn02q"
      ),
      status: "active",
      updatedAt: until,
    };

    expect(hasUnpublishedVersionChanges(fakeAutomation, draft)).toBeFalsy();

    const changed: AutomationDefinition = {
      ...draft,
      trigger: { kind: "list_joined", listId: LIST_ID, reEntry: "always" },
    };

    expect(hasUnpublishedVersionChanges(fakeAutomation, changed)).toBeTruthy();
  });

  it("rejects overlong, control-character, and NUL inputs against domain schemas", () => {
    const overlongUrl = `https://example.com/${"a".repeat(4097)}`;
    const controlUrl = "https://example.com/\npath";
    const nulUrl = "https://example.com/\0path";

    expect({
      control: isValidHttpUrl(controlUrl),
      nul: isValidHttpUrl(nulUrl),
      overlong: isValidHttpUrl(overlongUrl),
      valid: isValidHttpUrl("https://example.com/ok"),
    }).toStrictEqual({
      control: false,
      nul: false,
      overlong: false,
      valid: true,
    });

    expect({
      fieldNul: parseTypedFieldValue(undefined, "hello\0world").ok,
      fieldOk: parseTypedFieldValue(undefined, "x".repeat(500)).ok,
      fieldOverlong: parseTypedFieldValue(undefined, "x".repeat(501)).ok,
    }).toStrictEqual({
      fieldNul: false,
      fieldOk: true,
      fieldOverlong: false,
    });

    const updateId = StepIdSchema.make("upd_1");

    const invalidDef: AutomationDefinition = {
      entryStepId: updateId,
      steps: [
        {
          fieldKey: "plan",
          id: updateId,
          kind: "update_field",
          nextStepId: null,
          value: "x".repeat(501),
        },
      ],
      trigger: {
        kind: "link_clicked",
        reEntry: "once",
        url: overlongUrl,
      },
    };

    const issues = validateDraftDefinition(
      invalidDef,
      {
        connections: [],
        domains: [],
        fields: [
          {
            createdAt: DateTime.makeUnsafe("2026-01-01T00:00:00Z"),
            id: ContactFieldIdSchema.make("fld_01h455vb4pex5vsknk084sn02q"),
            key: "plan",
            name: "Plan",
            type: "text",
          },
        ],
        lists: [],
        tags: [],
      },
      { forPublish: false }
    );

    expect({
      hasStepIssue: issues.some((issue) => issue.stepId === updateId),
      hasTriggerIssue: issues.some((issue) =>
        issue.message.startsWith("Trigger:")
      ),
    }).toStrictEqual({
      hasStepIssue: true,
      hasTriggerIssue: true,
    });
  });

  it("coerces numeric and boolean URL search params for event, email, and stepId", () => {
    expect(readAutomationsIndexSearch({ event: 404 })).toStrictEqual({
      event: "404",
    });
    expect(readAutomationsIndexSearch({ event: true })).toStrictEqual({
      event: "true",
    });
    expect(
      readAutomationDetailSearch({ email: 42, stepId: 1, tab: "runs" })
    ).toStrictEqual({
      email: "42",
      stepId: "1",
      tab: "runs",
    });
  });

  it("validates event property values against AutomationStepSchema without the 4 KiB EventProperties cap", () => {
    expect(isValidEventPropertyValue("x".repeat(4090))).toBeTruthy();
    expect(isValidEventPropertyValue("ok\0bad")).toBeFalsy();
  });

  it("flags send steps with invalid text or replyTo via AutomationStepSchema fallback", () => {
    const sendId = StepIdSchema.make("send_1");

    const validSendStep = {
      document: null,
      fromEmail: MailAddress.make("hello@example.com"),
      fromName: null,
      html: CampaignHtml.make("<p>Hi</p>"),
      id: sendId,
      kind: "send" as const,
      nextStepId: null,
      preheader: null,
      providerConnectionId: null,
      replyTo: null,
      subject: CampaignSubject.make("Welcome"),
      text: null,
      trackClicks: true,
      trackOpens: false,
    };

    const invalidTextIssues = validateDraftDefinition(
      {
        ...BASE_DEF,
        entryStepId: sendId,
        steps: [{ ...validSendStep, text: "hello\0world" }],
      },
      LOOKUP,
      { forPublish: false }
    );

    const invalidReplyToIssues = validateDraftDefinition(
      {
        ...BASE_DEF,
        entryStepId: sendId,
        steps: [{ ...validSendStep, replyTo: "not-an-email" }],
      },
      LOOKUP,
      { forPublish: false }
    );

    expect(
      invalidTextIssues.some((issue) => issue.stepId === sendId)
    ).toBeTruthy();
    expect(
      invalidReplyToIssues.some((issue) => issue.stepId === sendId)
    ).toBeTruthy();
  });

  it("parses and rejects number, boolean, and ISO date contact field values", () => {
    const baseField = {
      createdAt: DateTime.makeUnsafe("2026-01-01T00:00:00Z"),
      id: ContactFieldIdSchema.make("fld_01h455vb4pex5vsknk084sn02q"),
      key: "f",
      name: "Field",
    };

    const numberField = { ...baseField, type: "number" as const };
    const booleanField = { ...baseField, type: "boolean" as const };
    const dateField = { ...baseField, type: "date" as const };

    expect({
      boolFalse: parseTypedFieldValue(booleanField, " false "),
      boolInvalid: parseTypedFieldValue(booleanField, "yes").ok,
      boolTrue: parseTypedFieldValue(booleanField, "true"),
      dateInvalidCal: parseTypedFieldValue(dateField, "2026-02-30").ok,
      dateInvalidFmt: parseTypedFieldValue(dateField, "not-a-date").ok,
      dateValid: parseTypedFieldValue(dateField, "2026-06-15"),
      numEmpty: parseTypedFieldValue(numberField, "").ok,
      numInf: parseTypedFieldValue(numberField, "Infinity").ok,
      numNan: parseTypedFieldValue(numberField, "not-a-num").ok,
      numValid: parseTypedFieldValue(numberField, " 42.5 "),
    }).toStrictEqual({
      boolFalse: { ok: true, value: false },
      boolInvalid: false,
      boolTrue: { ok: true, value: true },
      dateInvalidCal: false,
      dateInvalidFmt: false,
      dateValid: { ok: true, value: "2026-06-15" },
      numEmpty: false,
      numInf: false,
      numNan: false,
      numValid: { ok: true, value: 42.5 },
    });
  });

  it("classifies sendingDomainStatusForEmail across invalid, missing, unchecked, not_ready, and ready domains", () => {
    const decodeDomain = Schema.decodeUnknownSync(SendingDomain);
    const createdAt = DateTime.makeUnsafe(DOMAIN_READY.createdAt);

    const readyCheck = {
      ...DOMAIN_READY.check,
      checkedAt: DateTime.makeUnsafe(DOMAIN_READY.check.checkedAt),
    };

    const readyDomain = decodeDomain({
      ...DOMAIN_READY,
      check: readyCheck,
      createdAt,
    });

    const uncheckedDomain = decodeDomain({
      ...DOMAIN_READY,
      check: null,
      createdAt,
      domain: "unchecked.example",
      id: "sdm_01h455vb4pex5vsknk084sn02r",
    });

    const blockedDomain = decodeDomain({
      ...DOMAIN_READY,
      check: { ...readyCheck, status: "blocked" },
      createdAt,
      domain: "blocked.example",
      id: "sdm_01h455vb4pex5vsknk084sn02s",
    });

    const domains = [readyDomain, uncheckedDomain, blockedDomain];

    expect(sendingDomainStatusForEmail("not-an-email", domains)).toMatchObject({
      ready: false,
      status: "invalid",
    });
    expect(
      sendingDomainStatusForEmail("hi@unknown.example", domains)
    ).toMatchObject({
      domain: "unknown.example",
      ready: false,
      status: "missing",
    });
    expect(
      sendingDomainStatusForEmail("hi@unchecked.example", domains)
    ).toMatchObject({
      domain: "unchecked.example",
      ready: false,
      status: "unchecked",
    });
    expect(
      sendingDomainStatusForEmail("hi@blocked.example", domains)
    ).toMatchObject({
      domain: "blocked.example",
      ready: false,
      status: "not_ready",
    });
    expect(
      sendingDomainStatusForEmail("hi@fernhillcoffee.com", domains)
    ).toMatchObject({
      domain: "fernhillcoffee.com",
      ready: true,
      status: "ready",
    });
  });

  it("validates HTML and plain-text NUL characters and 256 KB limits in htmlSaveValidationError", () => {
    const base = {
      decodedDocument: Option.none(),
      html: "<p>Hello</p>",
      keepingDocument: false,
      overBudget: false,
      text: null,
    };

    expect(htmlSaveValidationError(base)).toBeNull();
    expect(htmlSaveValidationError({ ...base, html: "   " })).toBe(
      "Enter email HTML content before saving."
    );
    expect(htmlSaveValidationError({ ...base, html: "<p>hi\0</p>" })).toBe(
      "Email HTML cannot contain NUL characters."
    );
    expect(htmlSaveValidationError({ ...base, text: "Bad\0text" })).toBe(
      "Plain text cannot contain NUL characters."
    );
    expect(
      htmlSaveValidationError({ ...base, text: "a".repeat(257 * 1024) })
    ).toBe("Plain text must stay under 256 KB.");
  });

  it("matches @repo/domain JSON byte counting for quote- and newline-heavy plain text in htmlSaveValidationError", () => {
    const jsonExpandedText = '"\n'.repeat(64 * 1024 + 1);

    expect(
      htmlSaveValidationError({
        decodedDocument: Option.none(),
        html: "<p>Hello</p>",
        keepingDocument: false,
        overBudget: false,
        text: jsonExpandedText,
      })
    ).toBe("Plain text must stay under 256 KB.");
  });

  it("uses Choose a custom field labels instead of null for unresolved cloned field triggers and branch steps", () => {
    const triggerSummary = describeTrigger(
      {
        fieldKey: null,
        kind: "field_changed",
        reEntry: "once",
        value: null,
      },
      LOOKUP
    );

    expect(triggerSummary.title).toBe("Choose a custom field");
    expect(triggerSummary.title).not.toContain("null");

    const branchSummary = describeStep(
      {
        condition: {
          fieldKey: null,
          kind: "field_value",
          operator: "eq",
          value: "pro",
        },
        id: StepIdSchema.make("branch_1"),
        kind: "branch",
        noStepId: null,
        yesStepId: null,
      },
      [],
      LOOKUP
    );

    expect({
      missingTitle: branchSummary.missingTitle,
      title: branchSummary.title,
    }).toStrictEqual({
      missingTitle: true,
      title: "Choose a custom field",
    });
  });
});
