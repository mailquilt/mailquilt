import { assert, describe, it } from "@effect/vitest";
import { DateTime, Schema } from "effect";

import { isLikelyMachineOpen } from "../campaigns/machine-open.ts";
import { ListIdSchema, TagIdSchema } from "../ids.ts";
import { MAX_TEMPLATE_SOURCE_BYTES } from "../templates/template-content.ts";
import {
  AutomationDefinitionSchema,
  AutomationDraftSchema,
  canonicalizeTrackedClickUrl,
  matchesTrackedTriggerUrl,
  MAX_AUTOMATION_SEND_HTML_BYTES,
  MAX_AUTOMATION_SEND_MARKDOWN_BYTES,
  MAX_AUTOMATION_STEPS,
  StepIdSchema,
  validateAutomationDefinition,
} from "./automation-definition.ts";
import type {
  AutomationDefinition,
  AutomationStep,
} from "./automation-definition.ts";
import { AutomationTestSendRequest } from "./automation.ts";

const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const TAG_ID = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn02q");

const sendStep = (id: string, nextStepId: string | null = null) =>
  ({
    document: null,
    fromEmail: "hello@acme.example",
    fromName: "Acme",
    html: "<p>Hello {{email}}</p>",
    id: StepIdSchema.make(id),
    kind: "send",
    nextStepId: nextStepId === null ? null : StepIdSchema.make(nextStepId),
    preheader: null,
    providerConnectionId: null,
    replyTo: null,
    subject: "Welcome",
    text: null,
    trackClicks: true,
    trackOpens: true,
  }) satisfies AutomationStep;

const baseTrigger = {
  kind: "list_joined" as const,
  listId: LIST_ID,
  reEntry: "once" as const,
};

const withWaitDuration = (
  amount: number,
  unit: "minutes" | "hours" | "days"
) => ({
  entryStepId: "wait_1",
  steps: [
    {
      id: "wait_1",
      kind: "wait",
      nextStepId: null,
      schedule: { amount, kind: "duration", unit },
    },
  ],
  trigger: baseTrigger,
});

describe("Automation DAG validation", () => {
  it("accepts a valid acyclic welcome series with wait, branch on earlier send, tag, and exit", () => {
    const definition: AutomationDefinition = {
      entryStepId: StepIdSchema.make("send_welcome"),
      steps: [
        sendStep("send_welcome", "wait_2d"),
        {
          id: StepIdSchema.make("wait_2d"),
          kind: "wait",
          nextStepId: StepIdSchema.make("branch_clicked"),
          schedule: { amount: 2, kind: "duration", unit: "days" },
        },
        {
          condition: {
            kind: "clicked_step",
            stepId: StepIdSchema.make("send_welcome"),
            url: null,
          },
          id: StepIdSchema.make("branch_clicked"),
          kind: "branch",
          noStepId: StepIdSchema.make("exit_done"),
          yesStepId: StepIdSchema.make("tag_engaged"),
        },
        {
          id: StepIdSchema.make("tag_engaged"),
          kind: "add_tag",
          nextStepId: null,
          tagId: TAG_ID,
        },
        {
          id: StepIdSchema.make("exit_done"),
          kind: "exit",
        },
      ],
      trigger: baseTrigger,
    };

    assert.deepStrictEqual(
      validateAutomationDefinition(definition, { requireSteps: true }),
      { ok: true }
    );
  });

  it("rejects empty steps when publishing, while allowing an empty draft", () => {
    const empty: AutomationDefinition = {
      entryStepId: null,
      steps: [],
      trigger: baseTrigger,
    };

    assert.deepStrictEqual(validateAutomationDefinition(empty), { ok: true });
    assert.isFalse(
      validateAutomationDefinition(empty, { requireSteps: true }).ok
    );
  });

  it("rejects duplicate step IDs, dangling references, unreachable steps, and cycles", () => {
    const duplicate: AutomationDefinition = {
      entryStepId: StepIdSchema.make("s1"),
      steps: [sendStep("s1", null), sendStep("s1", null)],
      trigger: baseTrigger,
    };

    assert.isFalse(validateAutomationDefinition(duplicate).ok);

    const dangling: AutomationDefinition = {
      entryStepId: StepIdSchema.make("s1"),
      steps: [sendStep("s1", "missing_step")],
      trigger: baseTrigger,
    };

    assert.isFalse(validateAutomationDefinition(dangling).ok);

    const unreachable: AutomationDefinition = {
      entryStepId: StepIdSchema.make("s1"),
      steps: [sendStep("s1", null), sendStep("orphan", null)],
      trigger: baseTrigger,
    };

    assert.isFalse(validateAutomationDefinition(unreachable).ok);

    const selfLoop: AutomationDefinition = {
      entryStepId: StepIdSchema.make("s1"),
      steps: [sendStep("s1", "s1")],
      trigger: baseTrigger,
    };

    assert.isFalse(validateAutomationDefinition(selfLoop).ok);

    const cycle: AutomationDefinition = {
      entryStepId: StepIdSchema.make("s1"),
      steps: [
        sendStep("s1", "s2"),
        {
          condition: { kind: "has_tag", tagId: TAG_ID },
          id: StepIdSchema.make("s2"),
          kind: "branch",
          noStepId: null,
          yesStepId: StepIdSchema.make("s1"),
        },
      ],
      trigger: baseTrigger,
    };

    assert.isFalse(validateAutomationDefinition(cycle).ok);
  });

  it("rejects branch clicked_step/opened_step references to non-send or non-preceding steps", () => {
    const laterSend: AutomationDefinition = {
      entryStepId: StepIdSchema.make("branch_first"),
      steps: [
        {
          condition: {
            kind: "clicked_step",
            stepId: StepIdSchema.make("send_later"),
            url: null,
          },
          id: StepIdSchema.make("branch_first"),
          kind: "branch",
          noStepId: null,
          yesStepId: StepIdSchema.make("send_later"),
        },
        sendStep("send_later", null),
      ],
      trigger: baseTrigger,
    };

    assert.isFalse(validateAutomationDefinition(laterSend).ok);

    const nonSend: AutomationDefinition = {
      entryStepId: StepIdSchema.make("wait_1"),
      steps: [
        {
          id: StepIdSchema.make("wait_1"),
          kind: "wait",
          nextStepId: StepIdSchema.make("branch_1"),
          schedule: { amount: 5, kind: "duration", unit: "minutes" },
        },
        {
          condition: {
            excludeMachineOpens: true,
            kind: "opened_step",
            stepId: StepIdSchema.make("wait_1"),
          },
          id: StepIdSchema.make("branch_1"),
          kind: "branch",
          noStepId: null,
          yesStepId: null,
        },
      ],
      trigger: baseTrigger,
    };

    assert.isFalse(validateAutomationDefinition(nonSend).ok);
  });

  it("enforces max 50 steps and max 256 KiB HTML per Send Step", () => {
    const steps: AutomationStep[] = [];

    for (let index = 0; index <= MAX_AUTOMATION_STEPS; index += 1) {
      const next = index < MAX_AUTOMATION_STEPS ? `step_${index + 1}` : null;

      steps.push(sendStep(`step_${index}`, next));
    }

    const tooMany: AutomationDefinition = {
      entryStepId: StepIdSchema.make("step_0"),
      steps,
      trigger: baseTrigger,
    };

    assert.isFalse(validateAutomationDefinition(tooMany).ok);

    const decodeDef = Schema.decodeUnknownSync(AutomationDefinitionSchema);
    const oversizedHtml = `<p>${"a".repeat(MAX_AUTOMATION_SEND_HTML_BYTES + 100)}</p>`;

    assert.throws(() =>
      decodeDef({
        entryStepId: "s1",
        steps: [
          {
            ...sendStep("s1", null),
            html: oversizedHtml,
          },
        ],
        trigger: baseTrigger,
      })
    );
  });

  it("canonicalizes link_clicked trigger and clicked_step branch URLs to match tracked click hrefs", ({
    expect,
  }) => {
    const decodeDef = Schema.decodeUnknownSync(AutomationDefinitionSchema);

    const decoded = decodeDef({
      entryStepId: "send_1",
      steps: [
        {
          document: null,
          fromEmail: "hello@example.com",
          fromName: "Example",
          html: "<p>Hi</p>",
          id: "send_1",
          kind: "send",
          nextStepId: "branch_1",
          preheader: null,
          providerConnectionId: null,
          replyTo: null,
          subject: "Hello",
          text: null,
          trackClicks: true,
          trackOpens: true,
        },
        {
          condition: {
            kind: "clicked_step",
            stepId: "send_1",
            url: "https://Example.com",
          },
          id: "branch_1",
          kind: "branch",
          noStepId: null,
          yesStepId: null,
        },
      ],
      trigger: {
        kind: "link_clicked",
        reEntry: "once",
        url: "https://Example.COM/Promo?a=1",
      },
    });

    expect(decoded.trigger).toMatchObject({
      kind: "link_clicked",
      url: "https://example.com/Promo?a=1",
    });

    const [, branch] = decoded.steps;

    expect(branch).toMatchObject({
      condition: {
        kind: "clicked_step",
        url: "https://example.com/",
      },
      kind: "branch",
    });

    expect(() =>
      decodeDef({
        entryStepId: null,
        steps: [],
        trigger: {
          kind: "link_clicked",
          reEntry: "once",
          url: "https://",
        },
      })
    ).toThrow(/valid http:\/\/ or https:\/\/ URL/u);
  });

  it("canonicalizes and matches tracked click URLs across UTM params, query order, and fragments while preserving non-UTM query params", ({
    expect,
  }) => {
    expect(
      canonicalizeTrackedClickUrl(
        "https://Example.COM/pricing?utm_source=newsletter&b=2&UTM_CAMPAIGN=q1_launch&a=1&utm_medium=email#hero"
      )
    ).toBe("https://example.com/pricing?a=1&b=2");

    expect(
      canonicalizeTrackedClickUrl(
        "https://example.com/pricing?plan=pro#section-2"
      )
    ).toBe("https://example.com/pricing?plan=pro");

    expect(canonicalizeTrackedClickUrl("ftp://example.com/pricing")).toBeNull();
    expect(canonicalizeTrackedClickUrl("   ")).toBeNull();

    expect(
      matchesTrackedTriggerUrl(
        "https://example.com/pricing?plan=pro&tier=team",
        "https://EXAMPLE.COM/pricing?tier=team&utm_source=newsletter&UTM_MEDIUM=email&plan=pro&utm_campaign=q1_launch#cta"
      )
    ).toBeTruthy();

    expect(
      matchesTrackedTriggerUrl(
        "https://example.com/pricing?plan=pro",
        "https://example.com/pricing?plan=free&utm_source=newsletter"
      )
    ).toBeFalsy();

    expect(
      matchesTrackedTriggerUrl(
        "https://example.com/pricing",
        "https://example.com/docs"
      )
    ).toBeFalsy();

    expect(
      matchesTrackedTriggerUrl("not-a-valid-url", "not-a-valid-url")
    ).toBeTruthy();

    expect(
      matchesTrackedTriggerUrl("not-a-valid-url", "other-invalid-url")
    ).toBeFalsy();
  });

  it("round-trips visual document and preheader on Send steps, allows optional draft fields, and enforces NUL and decoupled size limits", () => {
    const decodeDef = Schema.decodeUnknownSync(AutomationDefinitionSchema);
    const decodeDraft = Schema.decodeUnknownSync(AutomationDraftSchema);

    const blocksDocument = {
      kind: "blocks",
      rows: [],
      settings: { preheader: "Welcome notes" },
      version: 7,
    };

    const draftWithDocument = decodeDraft({
      definition: {
        entryStepId: "s1",
        steps: [
          {
            ...sendStep("s1", null),
            document: blocksDocument,
            preheader: "  Peek inside  ",
          },
        ],
        trigger: baseTrigger,
      },
      name: "Visual flow",
    });

    const [draftStep] = draftWithDocument.definition.steps;

    assert.isDefined(draftStep);
    assert.strictEqual(draftStep?.kind, "send");

    if (draftStep?.kind === "send") {
      assert.deepStrictEqual(draftStep.document, blocksDocument);
      assert.strictEqual(draftStep.preheader, "Peek inside");
    }

    const {
      document: _omittedDoc,
      preheader: _omittedPreheader,
      ...sendWithoutOptionalFields
    } = sendStep("s1", null);

    const draftWithoutOptional = decodeDraft({
      definition: {
        entryStepId: "s1",
        steps: [sendWithoutOptionalFields],
        trigger: baseTrigger,
      },
      name: "Legacy HTML flow",
    });

    assert.strictEqual(draftWithoutOptional.definition.steps.length, 1);

    const responseWithDocument = decodeDef({
      entryStepId: "s1",
      steps: [
        {
          ...sendStep("s1", null),
          document: blocksDocument,
          preheader: "Peek inside",
        },
      ],
      trigger: baseTrigger,
    });

    const [responseStep] = responseWithDocument.steps;

    assert.strictEqual(responseStep?.kind, "send");

    if (responseStep?.kind === "send") {
      assert.deepStrictEqual(responseStep.document, blocksDocument);
      assert.strictEqual(responseStep.preheader, "Peek inside");
    }

    assert.throws(() =>
      decodeDef({
        entryStepId: "s1",
        steps: [sendWithoutOptionalFields],
        trigger: baseTrigger,
      })
    );

    assert.throws(
      () =>
        decodeDraft({
          definition: {
            entryStepId: "s1",
            steps: [
              {
                ...sendStep("s1", null),
                document: {
                  ...blocksDocument,
                  settings: { preheader: "bad\0value" },
                },
              },
            ],
            trigger: baseTrigger,
          },
          name: "NUL document",
        }),
      /NUL/u
    );

    assert.throws(
      () =>
        decodeDraft({
          definition: {
            entryStepId: "s1",
            steps: [
              {
                ...sendStep("s1", null),
                document: {
                  ...blocksDocument,
                  padding: "x".repeat(MAX_TEMPLATE_SOURCE_BYTES + 100),
                },
              },
            ],
            trigger: baseTrigger,
          },
          name: "Oversized visual document",
        }),
      /512 KB/u
    );

    assert.throws(
      () =>
        decodeDraft({
          definition: {
            entryStepId: "s1",
            steps: [
              {
                ...sendStep("s1", null),
                document: {
                  ...blocksDocument,
                  padding: "x".repeat(500 * 1024),
                },
                html: `<p>${"a".repeat(240 * 1024)}</p>`,
                text: "b".repeat(200 * 1024),
              },
            ],
            trigger: baseTrigger,
          },
          name: "Oversized combined content",
        }),
      /900 KB/u
    );
  });

  it("enforces the 365-day maximum accurately across minutes, hours, and days", () => {
    const decodeDef = Schema.decodeUnknownSync(AutomationDefinitionSchema);

    assert.doesNotThrow(() =>
      decodeDef(withWaitDuration(365 * 24 * 60, "minutes"))
    );
    assert.doesNotThrow(() => decodeDef(withWaitDuration(365 * 24, "hours")));
    assert.doesNotThrow(() => decodeDef(withWaitDuration(365, "days")));

    assert.throws(() =>
      decodeDef(withWaitDuration(365 * 24 * 60 + 1, "minutes"))
    );
    assert.throws(() => decodeDef(withWaitDuration(365 * 24 + 1, "hours")));
    assert.throws(() => decodeDef(withWaitDuration(366, "days")));
  });

  it("decodes Markdown send steps, enforces 256 KB / NUL / mutual-exclusion rules, and keeps legacy steps backwards-compatible", () => {
    const decodeDraft = Schema.decodeUnknownSync(AutomationDraftSchema);
    const decodeDef = Schema.decodeUnknownSync(AutomationDefinitionSchema);
    const decodeTestReq = Schema.decodeUnknownSync(AutomationTestSendRequest);

    const legacyDecoded = decodeDef({
      entryStepId: "s1",
      steps: [sendStep("s1", null)],
      trigger: baseTrigger,
    });

    assert.strictEqual(legacyDecoded.steps[0]?.kind, "send");

    if (legacyDecoded.steps[0]?.kind === "send") {
      assert.isUndefined(legacyDecoded.steps[0].format);
      assert.isUndefined(legacyDecoded.steps[0].markdown);
    }

    const mdDraft = decodeDraft({
      definition: {
        entryStepId: "s1",
        steps: [
          {
            document: null,
            format: "markdown",
            fromEmail: "hello@acme.example",
            fromName: "Acme",
            id: "s1",
            kind: "send",
            markdown:
              "# Welcome {{ email }}\n\n[[Get started]](https://acme.example)",
            nextStepId: null,
            preheader: null,
            providerConnectionId: null,
            replyTo: null,
            subject: "Welcome",
            text: null,
            trackClicks: true,
            trackOpens: true,
          },
        ],
        trigger: baseTrigger,
      },
      name: "Markdown welcome",
    });

    assert.strictEqual(mdDraft.definition.steps[0]?.kind, "send");

    assert.throws(
      () =>
        decodeDraft({
          definition: {
            entryStepId: "s1",
            steps: [
              {
                ...sendStep("s1", null),
                format: "markdown",
                markdown: null,
              },
            ],
            trigger: baseTrigger,
          },
          name: "Missing markdown source",
        }),
      /Markdown send steps require Markdown source/u
    );

    assert.throws(
      () =>
        decodeDraft({
          definition: {
            entryStepId: "s1",
            steps: [
              {
                ...sendStep("s1", null),
                document: { rows: [], settings: {}, version: 1 },
                format: "markdown",
                markdown: "# Hello",
              },
            ],
            trigger: baseTrigger,
          },
          name: "Markdown with visual document",
        }),
      /without a visual document/u
    );

    assert.throws(
      () =>
        decodeDraft({
          definition: {
            entryStepId: "s1",
            steps: [
              {
                ...sendStep("s1", null),
                format: "html",
                markdown: "# Conflicting markdown",
              },
            ],
            trigger: baseTrigger,
          },
          name: "HTML with markdown source",
        }),
      /HTML send steps require HTML without Markdown source/u
    );

    assert.throws(
      () =>
        decodeDraft({
          definition: {
            entryStepId: "s1",
            steps: [
              {
                ...sendStep("s1", null),
                format: "markdown",
                markdown: "Hello\0world",
              },
            ],
            trigger: baseTrigger,
          },
          name: "Markdown with NUL",
        }),
      /NUL|null/iu
    );

    assert.throws(
      () =>
        decodeDraft({
          definition: {
            entryStepId: "s1",
            steps: [
              {
                ...sendStep("s1", null),
                format: "markdown",
                markdown: "   \n\t  ",
              },
            ],
            trigger: baseTrigger,
          },
          name: "Whitespace markdown",
        }),
      /Enter the email’s Markdown/u
    );

    assert.throws(
      () =>
        decodeDraft({
          definition: {
            entryStepId: "s1",
            steps: [
              {
                ...sendStep("s1", null),
                format: "markdown",
                markdown: "a".repeat(MAX_AUTOMATION_SEND_MARKDOWN_BYTES + 1),
              },
            ],
            trigger: baseTrigger,
          },
          name: "Oversized markdown",
        }),
      /256 KB/u
    );

    assert.throws(
      () =>
        decodeDraft({
          definition: {
            entryStepId: "s1",
            steps: [
              {
                ...sendStep("s1", null),
                format: "markdown",
                markdown: "<".repeat(70_000),
              },
            ],
            trigger: baseTrigger,
          },
          name: "Markdown expanding past 256 KB HTML",
        }),
      /rendered Markdown HTML is too large/iu
    );

    assert.doesNotThrow(() =>
      decodeTestReq({
        format: "markdown",
        markdown: "# Test\n\n[[Open]](https://acme.example)",
        stepId: "s1",
      })
    );

    assert.throws(
      () =>
        decodeTestReq({
          format: "markdown",
          markdown: "   \n  ",
          stepId: "s1",
        }),
      /Enter the email’s Markdown/u
    );

    assert.throws(
      () =>
        decodeTestReq({
          format: "html",
          markdown: "# Not allowed with html format",
          stepId: "s1",
        }),
      /cannot include Markdown source/u
    );
  });
});

describe("Machine-open classification", () => {
  const sentAt = DateTime.makeUnsafe("2026-12-19T12:00:00Z");
  const laterAt = DateTime.makeUnsafe("2026-12-19T12:01:00Z");

  it("classifies Apple MPP, GoogleImageProxy, YahooMailProxy, and sub-2s opens as likely machine opens", () => {
    assert.isTrue(
      isLikelyMachineOpen({
        openedAt: laterAt,
        sentAt,
        userAgent: "Mozilla/5.0",
      })
    );
    assert.isTrue(
      isLikelyMachineOpen({
        openedAt: laterAt,
        sentAt,
        userAgent:
          "Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)",
      })
    );
    assert.isTrue(
      isLikelyMachineOpen({
        openedAt: laterAt,
        sentAt,
        userAgent: "YahooMailProxy",
      })
    );
    assert.isTrue(
      isLikelyMachineOpen({
        openedAt: laterAt,
        sentAt,
        userAgent: "AppleMail/16.0",
      })
    );
    assert.isTrue(
      isLikelyMachineOpen({
        openedAt: DateTime.makeUnsafe("2026-12-19T12:00:01.500Z"),
        sentAt,
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
      })
    );
  });

  it("classifies normal browser opens past 2 seconds as human opens", () => {
    assert.isFalse(
      isLikelyMachineOpen({
        openedAt: laterAt,
        sentAt,
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      })
    );
  });
});
