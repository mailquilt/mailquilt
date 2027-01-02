import {
  AutomationDefinitionSchema,
  AutomationDraftSchema,
  DEFAULT_BRAND_KIT,
  List,
  ProviderConnectionSchema,
  Tag,
  validateAutomationDefinition,
} from "@repo/domain";
import { DateTime, Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  buildAutomationBlueprintDraft,
  buildBlueprintPreview,
  DEFAULT_ONBOARDING_EVENT_NAME,
  FLAT_AUTOMATION_BLUEPRINTS,
  getBlueprintDescription,
  prepareAutomationBlueprintDraft,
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
  publicTopicDescription: null,
  publicTopicEnabled: false,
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
  it("produces schema-valid AutomationDefinition and AutomationDraft payloads for every blueprint", () => {
    for (const blueprint of FLAT_AUTOMATION_BLUEPRINTS) {
      const result = buildAutomationBlueprintDraft({
        blueprintId: blueprint.id,
        eventName: DEFAULT_ONBOARDING_EVENT_NAME,
        linkUrl: "https://northstar.example/pricing?plan=pro",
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

  it("prepares all 3 SaaS lifecycle blueprints with @mailquilt/templates starter emails and dunning Exit-on-Event goal", async () => {
    const trial = await prepareAutomationBlueprintDraft({
      blueprintId: "trial-onboarding",
      eventName: "trial_started",
      listId: "",
      name: "Trial onboarding sequence",
      organizationName: "Northstar Studio",
      providerConnection: DEFAULT_PROVIDER,
      tagId: "",
      targetTagId: "",
    });

    const dunning = await prepareAutomationBlueprintDraft({
      blueprintId: "dunning-recovery",
      eventName: "payment_failed",
      listId: "",
      name: "Failed-payment dunning recovery",
      organizationName: "Northstar Studio",
      providerConnection: DEFAULT_PROVIDER,
      tagId: "",
      targetTagId: "",
    });

    const winback = await prepareAutomationBlueprintDraft({
      blueprintId: "cancellation-winback",
      eventName: "subscription_canceled",
      listId: "",
      name: "Cancellation win-back",
      organizationName: "Northstar Studio",
      providerConnection: DEFAULT_PROVIDER,
      tagId: "",
      targetTagId: "",
    });

    expect(trial.ok).toBeTruthy();
    expect(dunning.ok).toBeTruthy();
    expect(winback.ok).toBeTruthy();

    if (!(trial.ok && dunning.ok && winback.ok)) {
      return;
    }

    const trialDef = decodeDefinition(trial.draft.definition);
    const dunningDef = decodeDefinition(dunning.draft.definition);
    const winbackDef = decodeDefinition(winback.draft.definition);

    const trialEndingStep = trialDef.steps.find((s) => s.id === "send_3");
    const dunningFirstStep = dunningDef.steps.find((s) => s.id === "send_1");
    const winbackFirstStep = winbackDef.steps.find((s) => s.id === "send_1");

    expect({
      dunningGoalEvent: dunningDef.goal?.conditions[0]?.eventName,
      dunningHasStarterDoc:
        dunningFirstStep?.kind === "send" &&
        dunningFirstStep.document !== null &&
        dunningFirstStep.html.includes("Northstar Studio"),
      dunningTrigger: dunningDef.trigger,
      dunningValid: validateAutomationDefinition(dunningDef, {
        requireSteps: true,
      }),
      trialEndingHasStarterDoc:
        trialEndingStep?.kind === "send" &&
        trialEndingStep.document !== null &&
        trialEndingStep.subject.includes("trial"),
      trialTrigger: trialDef.trigger,
      trialValid: validateAutomationDefinition(trialDef, {
        requireSteps: true,
      }),
      winbackHasStarterDoc:
        winbackFirstStep?.kind === "send" &&
        winbackFirstStep.document !== null &&
        winbackFirstStep.html.includes("Northstar Studio"),
      winbackTrigger: winbackDef.trigger,
      winbackValid: validateAutomationDefinition(winbackDef, {
        requireSteps: true,
      }),
    }).toStrictEqual({
      dunningGoalEvent: "invoice_paid",
      dunningHasStarterDoc: true,
      dunningTrigger: {
        eventName: "payment_failed",
        kind: "event_recorded",
        reEntry: "when_not_active",
      },
      dunningValid: { ok: true },
      trialEndingHasStarterDoc: true,
      trialTrigger: {
        eventName: "trial_started",
        kind: "event_recorded",
        reEntry: "once",
      },
      trialValid: { ok: true },
      winbackHasStarterDoc: true,
      winbackTrigger: {
        eventName: "subscription_canceled",
        kind: "event_recorded",
        reEntry: "when_not_active",
      },
      winbackValid: { ok: true },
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
        eventName: "signed_up",
        listId: "",
        name: "Welcome\0series",
        organizationName: "Northstar",
        providerConnection: null,
        tagId: "",
        targetTagId: "",
      })
    ).toStrictEqual({
      error: "Text cannot contain NUL characters.",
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

  it("applies the organization brandKit colors and font stack to SaaS visual starter emails", async () => {
    const customBrandKit = {
      ...DEFAULT_BRAND_KIT,
      accentColor: "#2563eb",
      backgroundColor: "#eef2ff",
      fontFamily: "georgia" as const,
      primaryColor: "#0f172a",
      textColor: "#1e293b",
    };

    const trial = await prepareAutomationBlueprintDraft({
      blueprintId: "trial-onboarding",
      brandKit: customBrandKit,
      eventName: "trial_started",
      listId: "",
      name: "Branded trial onboarding",
      organizationName: "Northstar Studio",
      providerConnection: DEFAULT_PROVIDER,
      tagId: "",
      targetTagId: "",
    });

    expect(trial.ok).toBeTruthy();

    if (!trial.ok) {
      return;
    }

    const trialDef = decodeDefinition(trial.draft.definition);
    const welcomeStep = trialDef.steps.find((s) => s.id === "send_1");

    expect(welcomeStep?.kind).toBe("send");

    if (welcomeStep?.kind !== "send") {
      return;
    }

    const settings = Schema.decodeUnknownSync(
      Schema.Struct({
        backgroundColor: Schema.String,
        fontFamily: Schema.String,
        style: Schema.Struct({
          linkColor: Schema.String,
          textColor: Schema.String,
        }),
      })
    )(welcomeStep.document?.settings);

    expect({
      backgroundColor: settings.backgroundColor.toLowerCase(),
      hasGeorgiaFont: settings.fontFamily.toLowerCase().includes("georgia"),
      linkColor: settings.style.linkColor.toLowerCase(),
      textColor: settings.style.textColor.toLowerCase(),
    }).toStrictEqual({
      backgroundColor: "#eef2ff",
      hasGeorgiaFont: true,
      linkColor: "#2563eb",
      textColor: "#1e293b",
    });
  });

  it("builds a link-trigger blueprint with normalized link_clicked trigger and add_tag step, and rejects invalid URLs or missing tags", () => {
    const built = buildAutomationBlueprintDraft({
      blueprintId: "link-trigger",
      eventName: DEFAULT_ONBOARDING_EVENT_NAME,
      linkUrl: "https://Northstar.Example/pricing?plan=pro",
      listId: "",
      name: "Link trigger",
      organizationName: "Northstar Studio",
      providerConnection: DEFAULT_PROVIDER,
      tagId: "",
      targetTagId: TAG_UNENGAGED.id,
    });

    expect(built.ok).toBeTruthy();

    if (!built.ok) {
      return;
    }

    const preview = buildBlueprintPreview({
      blueprintId: "link-trigger",
      eventName: DEFAULT_ONBOARDING_EVENT_NAME,
      linkUrl: "https://northstar.example/pricing?plan=pro",
      listName: undefined,
      organizationName: "Northstar Studio",
      tagName: undefined,
      targetTagName: TAG_UNENGAGED.name,
    });

    expect({
      definition: built.draft.definition,
      previewSteps: preview.steps,
      previewTrigger: preview.trigger,
    }).toStrictEqual({
      definition: {
        entryStepId: "add_tag_1",
        steps: [
          {
            id: "add_tag_1",
            kind: "add_tag",
            nextStepId: null,
            tagId: TAG_UNENGAGED.id,
          },
        ],
        trigger: {
          kind: "link_clicked",
          reEntry: "once",
          url: "https://northstar.example/pricing?plan=pro",
        },
      },
      previewSteps: [
        {
          kicker: "Add tag",
          kind: "add_tag",
          title: `Apply ${TAG_UNENGAGED.name}`,
        },
      ],
      previewTrigger: {
        kicker: "Trigger: Clicks a link",
        kind: "trigger",
        subline: "Enters once",
        title: "https://northstar.example/pricing?plan=pro",
      },
    });

    expect(
      buildAutomationBlueprintDraft({
        blueprintId: "link-trigger",
        eventName: DEFAULT_ONBOARDING_EVENT_NAME,
        linkUrl: "ftp://northstar.example/pricing",
        listId: "",
        name: "Link trigger",
        organizationName: "Northstar Studio",
        providerConnection: null,
        tagId: "",
        targetTagId: TAG_UNENGAGED.id,
      })
    ).toStrictEqual({
      error: "Enter a valid http:// or https:// URL.",
      field: "target",
      ok: false,
    });

    expect(
      buildAutomationBlueprintDraft({
        blueprintId: "link-trigger",
        eventName: DEFAULT_ONBOARDING_EVENT_NAME,
        linkUrl: "https://northstar.example/pricing",
        listId: "",
        name: "Link trigger",
        organizationName: "Northstar Studio",
        providerConnection: null,
        tagId: "",
        targetTagId: "",
      })
    ).toStrictEqual({
      error: "Choose a tag to apply when contacts click this link.",
      field: "targetTag",
      ok: false,
    });
  });
});
