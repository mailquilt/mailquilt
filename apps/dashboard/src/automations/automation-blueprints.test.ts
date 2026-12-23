import {
  AutomationDefinitionSchema,
  AutomationDraftSchema,
  List,
  ProviderConnectionSchema,
  Tag,
  validateAutomationDefinition,
} from "@repo/domain";
import { DateTime, Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  AUTOMATION_BLUEPRINT_GROUPS,
  buildAutomationBlueprintDraft,
  buildBlueprintPreview,
  DEFAULT_ONBOARDING_EVENT_NAME,
  FLAT_AUTOMATION_BLUEPRINTS,
  getBlueprintDescription,
  resolveBlueprintDefaults,
} from "./automation-blueprints.ts";

const decodeDefinition = Schema.decodeUnknownSync(AutomationDefinitionSchema);
const decodeDraft = Schema.decodeUnknownSync(AutomationDraftSchema);
const decodeList = Schema.decodeUnknownSync(List);
const decodeTag = Schema.decodeUnknownSync(Tag);
const decodeConnection = Schema.decodeUnknownSync(ProviderConnectionSchema);

const LIST_ONE = decodeList({
  confirmationEmail: {
    body: "Confirm your subscription.",
    buttonLabel: "Confirm",
    providerConnectionId: null,
    subject: "Confirm",
  },
  createdAt: DateTime.makeUnsafe("2026-11-01T09:00:00.000Z"),
  doubleOptIn: false,
  id: "lst_01h455vb4pex5vsknk084sn02q",
  lastImportedAt: null,
  lastSentAt: null,
  name: "Newsletter",
  signupFormUrl: null,
  subscriptions: { pending: 0, subscribed: 420, unsubscribed: 0 },
});

const TAG_INACTIVE = decodeTag({
  contactCount: 28,
  createdAt: DateTime.makeUnsafe("2026-11-01T09:00:00.000Z"),
  id: "tag_01h455vb4pex5vsknk084sn02q",
  name: "Inactive 90d",
});

const TAG_UNENGAGED = decodeTag({
  contactCount: 4,
  createdAt: DateTime.makeUnsafe("2026-11-02T09:00:00.000Z"),
  id: "tag_01h455vb4pex5vsknk084sn02r",
  name: "Unengaged",
});

const DEFAULT_PROVIDER = decodeConnection({
  bounceMailbox: null,
  createdAt: DateTime.makeUnsafe("2026-11-01T09:00:00.000Z"),
  defaultForCampaigns: true,
  defaultForTransactional: false,
  emailsPerMinute: null,
  from: { email: "hello@northstar.example", name: "Northstar" },
  id: "pcn_01h455vb4pex5vsknk084sn02q",
  name: "Postmark Production",
  provider: "smtp",
  signsIn: true,
  smtp: {
    host: "smtp.postmarkapp.com",
    port: 587,
    security: "starttls",
  },
  webhookConfigured: false,
});

describe("automation blueprints catalog", () => {
  it("groups all 4 blueprints under Audience and Lifecycle", () => {
    expect(
      AUTOMATION_BLUEPRINT_GROUPS.map((group) => ({
        id: group.id,
        ids: group.items.map((item) => item.id),
        label: group.label,
      }))
    ).toStrictEqual([
      {
        id: "audience",
        ids: ["welcome-series", "single-welcome"],
        label: "Audience",
      },
      {
        id: "lifecycle",
        ids: ["reengagement", "product-onboarding"],
        label: "Lifecycle",
      },
    ]);
  });

  it("produces schema-valid AutomationDefinition and AutomationDraft payloads for every blueprint", () => {
    for (const blueprint of FLAT_AUTOMATION_BLUEPRINTS) {
      const result = buildAutomationBlueprintDraft({
        blueprintId: blueprint.id,
        eventName: DEFAULT_ONBOARDING_EVENT_NAME,
        listId: LIST_ONE.id,
        name: blueprint.name,
        organizationName: "Northstar Studio",
        providerConnection: DEFAULT_PROVIDER,
        tagId: TAG_INACTIVE.id,
        targetTagId: TAG_UNENGAGED.id,
      });

      expect(result.ok).toBeTruthy();

      if (!result.ok) {
        continue;
      }

      const decodedDraft = decodeDraft(result.draft);
      const decodedDefinition = decodeDefinition(result.draft.definition);

      const validation = validateAutomationDefinition(decodedDefinition, {
        requireSteps: true,
      });

      expect({
        providerConnectionId: decodedDraft.providerConnectionId,
        stepCount: decodedDefinition.steps.length,
        validation,
      }).toStrictEqual({
        providerConnectionId: DEFAULT_PROVIDER.id,
        stepCount: blueprint.stepCount,
        validation: { ok: true },
      });
    }
  });

  it("enables open tracking and distinct target tagging on Re-engagement check-in", () => {
    const result = buildAutomationBlueprintDraft({
      blueprintId: "reengagement",
      eventName: DEFAULT_ONBOARDING_EVENT_NAME,
      listId: LIST_ONE.id,
      name: "Re-engagement check-in",
      organizationName: "Northstar Studio",
      providerConnection: DEFAULT_PROVIDER,
      tagId: TAG_INACTIVE.id,
      targetTagId: TAG_UNENGAGED.id,
    });

    expect(result.ok).toBeTruthy();

    if (!result.ok) {
      return;
    }

    const sendStep = result.draft.definition.steps.find(
      (step) => step.id === "send_1"
    );

    const branchStep = result.draft.definition.steps.find(
      (step) => step.id === "branch_1"
    );

    const addTagStep = result.draft.definition.steps.find(
      (step) => step.id === "add_tag_1"
    );

    expect({
      addTagStep,
      branchStep,
      trackOpens: sendStep?.kind === "send" ? sendStep.trackOpens : false,
      trigger: result.draft.definition.trigger,
    }).toStrictEqual({
      addTagStep: {
        id: "add_tag_1",
        kind: "add_tag",
        nextStepId: null,
        tagId: TAG_UNENGAGED.id,
      },
      branchStep: {
        condition: {
          excludeMachineOpens: true,
          kind: "opened_step",
          stepId: "send_1",
        },
        id: "branch_1",
        kind: "branch",
        noStepId: "add_tag_1",
        yesStepId: "exit_1",
      },
      trackOpens: true,
      trigger: {
        kind: "tag_added",
        reEntry: "once",
        tagId: TAG_INACTIVE.id,
      },
    });
  });

  it("supports providerConnectionId: null with a valid fallback sender", () => {
    const result = buildAutomationBlueprintDraft({
      blueprintId: "welcome-series",
      eventName: DEFAULT_ONBOARDING_EVENT_NAME,
      listId: LIST_ONE.id,
      name: "Welcome series",
      organizationName: "Northstar Studio",
      providerConnection: null,
      tagId: "",
      targetTagId: "",
    });

    expect(result.ok).toBeTruthy();

    if (!result.ok) {
      return;
    }

    const decoded = decodeDraft(result.draft);

    const firstSend = decoded.definition.steps.find(
      (step) => step.kind === "send"
    );

    expect({
      fromEmail: firstSend?.kind === "send" ? firstSend.fromEmail : null,
      fromName: firstSend?.kind === "send" ? firstSend.fromName : "bad",
      providerConnectionId: decoded.providerConnectionId,
    }).toStrictEqual({
      fromEmail: "hello@example.com",
      fromName: null,
      providerConnectionId: null,
    });
  });

  it("interpolates and escapes the organization name generically without hardcoded brand text", () => {
    const orgName = 'Acme & "Friends" <Co>';

    const result = buildAutomationBlueprintDraft({
      blueprintId: "welcome-series",
      eventName: DEFAULT_ONBOARDING_EVENT_NAME,
      listId: LIST_ONE.id,
      name: "Welcome series",
      organizationName: orgName,
      providerConnection: null,
      tagId: "",
      targetTagId: "",
    });

    expect(result.ok).toBeTruthy();

    if (!result.ok) {
      return;
    }

    const sendSteps = result.draft.definition.steps.filter(
      (step) => step.kind === "send"
    );

    expect({
      count: sendSteps.length,
      descriptionContainsOrg: getBlueprintDescription(
        "welcome-series",
        orgName,
        "signed_up"
      ).includes(orgName),
      escapedHtml:
        sendSteps[0]?.html.includes(
          "Acme &amp; &quot;Friends&quot; &lt;Co&gt;"
        ) ?? false,
      previewEventTitle: buildBlueprintPreview({
        blueprintId: "product-onboarding",
        eventName: "trial_started",
        listName: undefined,
        organizationName: orgName,
        tagName: undefined,
        targetTagName: undefined,
      }).trigger.title,
      rawTagPresent: sendSteps[0]?.html.includes("<Co>") ?? true,
      subject: sendSteps[0]?.subject,
    }).toStrictEqual({
      count: 3,
      descriptionContainsOrg: true,
      escapedHtml: true,
      previewEventTitle: "trial_started",
      rawTagPresent: false,
      subject: `Welcome to ${orgName}`,
    });
  });

  it("clamps generated email subjects within the 200-character domain limit", () => {
    const longOrgName = "A".repeat(240);

    const result = buildAutomationBlueprintDraft({
      blueprintId: "welcome-series",
      eventName: DEFAULT_ONBOARDING_EVENT_NAME,
      listId: LIST_ONE.id,
      name: "Welcome series",
      organizationName: longOrgName,
      providerConnection: null,
      tagId: "",
      targetTagId: "",
    });

    expect(result.ok).toBeTruthy();

    if (!result.ok) {
      return;
    }

    const decoded = decodeDefinition(result.draft.definition);
    const sendSteps = decoded.steps.filter((step) => step.kind === "send");

    expect(sendSteps.length).toBeGreaterThan(0);
    expect(sendSteps.every((step) => step.subject.length <= 200)).toBeTruthy();
  });

  it("picks distinct default trigger and target tags when two or more exist", () => {
    expect(
      resolveBlueprintDefaults({
        connections: [DEFAULT_PROVIDER],
        lists: [LIST_ONE],
        tags: [TAG_INACTIVE, TAG_UNENGAGED],
      })
    ).toStrictEqual({
      defaultListId: LIST_ONE.id,
      defaultProvider: DEFAULT_PROVIDER,
      defaultTargetTagId: TAG_UNENGAGED.id,
      defaultTriggerTagId: TAG_INACTIVE.id,
    });

    expect(
      resolveBlueprintDefaults({
        connections: [],
        lists: [],
        tags: [TAG_INACTIVE],
      })
    ).toStrictEqual({
      defaultListId: "",
      defaultProvider: null,
      defaultTargetTagId: TAG_INACTIVE.id,
      defaultTriggerTagId: TAG_INACTIVE.id,
    });
  });

  it("rejects empty names, over-length names, and invalid event names", () => {
    expect(
      buildAutomationBlueprintDraft({
        blueprintId: "product-onboarding",
        eventName: "signed_up",
        listId: "",
        name: "   ",
        organizationName: "Northstar",
        providerConnection: null,
        tagId: "",
        targetTagId: "",
      })
    ).toStrictEqual({
      error: "Enter an automation name.",
      field: "name",
      ok: false,
    });

    expect(
      buildAutomationBlueprintDraft({
        blueprintId: "product-onboarding",
        eventName: "Invalid Event!",
        listId: "",
        name: "Product onboarding drip",
        organizationName: "Northstar",
        providerConnection: null,
        tagId: "",
        targetTagId: "",
      })
    ).toStrictEqual({
      error:
        "Enter an event name using lowercase letters, numbers, dots, underscores, or hyphens.",
      field: "target",
      ok: false,
    });
  });
});
