import {
  AutomationDefinitionSchema,
  AutomationDraftSchema,
  AutomationIdSchema,
  ProviderConnectionIdSchema,
  StepIdSchema,
} from "@repo/domain";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  BOLT,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { describeStep, validateDraftDefinition } from "./automation-dag.ts";
import { AutomationDetailPage } from "./automation-detail-page.tsx";
import {
  ACTIVE_AUTOMATION,
  AUT_ID,
  AUTOMATION_ORGANIZATION as organization,
  commonAutomationHandlers,
  CONNECTION_SES,
  withActiveDraftSubject,
} from "./test-automations.ts";

const decodeDraft = Schema.decodeUnknownSync(AutomationDraftSchema);

const createGate = <T,>() => Promise.withResolvers<T>();

describe("AutomationDetailPage regressions", () => {
  it("renders an h1 heading on standalone load-error and not-found views", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json({ message: "Boom" }, { status: 500 })
      ),
      ...commonAutomationHandlers()
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    await expect(
      screen.findByRole("heading", {
        level: 1,
        name: "This automation didn’t load",
      })
    ).resolves.toBeTruthy();

    cleanup();

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () =>
          HttpResponse.json(
            { _tag: "AutomationNotFound", message: "Missing" },
            { status: 404 }
          )
      )
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    await expect(
      screen.findByRole("heading", {
        level: 1,
        name: "Automation not found",
      })
    ).resolves.toBeTruthy();
  });

  it("hides DraftChangesBar when only automation-level providerConnectionId changes", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () =>
          HttpResponse.json({
            ...ACTIVE_AUTOMATION,
            providerConnectionId: null,
          })
      ),
      ...commonAutomationHandlers()
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    await screen.findByRole("heading", { name: "New contact welcome" });

    fireEvent.click(screen.getByRole("button", { name: /^Trigger/u }));

    const senderSelect = await screen.findByRole("combobox", {
      name: "Default provider connection",
    });

    fireEvent.click(senderSelect);
    fireEvent.click(
      await screen.findByRole("option", {
        name: new RegExp(CONNECTION_SES.name, "u"),
      })
    );

    expect(screen.getByRole("button", { name: "Save draft" })).toBeTruthy();
    expect(screen.queryByText(/Active contacts finish on/u)).toBeNull();
  });

  it("prompts via InvalidEditBanner when inserting a step while StepInspector holds an invalid edit", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      ...commonAutomationHandlers()
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    await screen.findByRole("heading", { name: "New contact welcome" });
    fireEvent.click(screen.getByRole("button", { name: /^Wait /u }));

    const amountInput = await screen.findByLabelText("Duration");
    fireEvent.change(amountInput, { target: { value: "0" } });

    const [firstAdd] = screen.getAllByRole("button", { name: /^Add step/u });

    if (firstAdd === undefined) {
      throw new Error("Expected Add step button");
    }

    fireEvent.click(firstAdd);
    const menu = await screen.findByRole("menu", { name: "Add step" });

    fireEvent.click(
      within(menu).getByRole("menuitem", { name: /Send email/u })
    );

    await expect(
      screen.findByRole("button", { name: "Keep editing" })
    ).resolves.toBeTruthy();
  });

  it("keeps edits made while Save draft is in flight", async () => {
    const gate = createGate<Response>();

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      http.put(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        async ({ request }) => {
          const parsed = decodeDraft(await request.json());

          await gate.promise;

          return HttpResponse.json({
            ...ACTIVE_AUTOMATION,
            draftDefinition: parsed.definition,
          });
        }
      ),
      ...commonAutomationHandlers()
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    await screen.findByRole("heading", { name: "New contact welcome" });

    fireEvent.click(
      screen.getByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );

    const subjectInput =
      await screen.findByLabelText<HTMLInputElement>("Subject");

    fireEvent.change(subjectInput, { target: { value: "First edit" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    fireEvent.change(subjectInput, { target: { value: "Second edit" } });

    gate.resolve(new Response());

    await screen.findByText("Saved automation draft");
    expect(subjectInput.value).toBe("Second edit");
  });

  it("invalidates step-counts and run-steps when archiving an automation", async () => {
    let stepCountFetches = 0;

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/step-counts`,
        () => {
          stepCountFetches += 1;

          return HttpResponse.json([]);
        }
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/archive`,
        () =>
          HttpResponse.json({
            ...ACTIVE_AUTOMATION,
            status: "archived",
          })
      ),
      ...commonAutomationHandlers()
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    await screen.findByRole("heading", { name: "New contact welcome" });
    await waitFor(() => {
      expect(stepCountFetches).toBeGreaterThanOrEqual(1);
    });

    const fetchesBeforeArchive = stepCountFetches;

    fireEvent.click(
      screen.getByRole("button", { name: "More automation actions" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: /Archive/u }));

    const archiveDialog = await screen.findByRole("alertdialog", {
      name: /Archive/u,
    });

    fireEvent.click(
      within(archiveDialog).getByRole("button", { name: "Archive automation" })
    );

    await waitFor(() => {
      expect(stepCountFetches).toBeGreaterThan(fetchesBeforeArchive);
    });
  });

  it("rejects NUL characters in RenameDialog via AutomationName without sending a PUT", async () => {
    let putCalls = 0;

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      http.put(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => {
          putCalls += 1;

          return HttpResponse.json(ACTIVE_AUTOMATION);
        }
      ),
      ...commonAutomationHandlers()
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    await screen.findByRole("heading", { name: "New contact welcome" });
    fireEvent.click(
      screen.getByRole("button", { name: "More automation actions" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: /Rename/u }));

    const dialog = await screen.findByRole("dialog", {
      name: "Rename automation",
    });

    fireEvent.change(within(dialog).getByLabelText("Automation name"), {
      target: { value: "Bad\0name" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));

    await within(dialog).findByText("Text cannot contain NUL characters.");
    expect(putCalls).toBe(0);
  });

  it("flags deleted send-step providerConnectionId references and notes verified human clicks on clicked_step branches", () => {
    const baseDef = Schema.decodeUnknownSync(AutomationDefinitionSchema)(
      ACTIVE_AUTOMATION.draftDefinition
    );

    const missingConnectionId = ProviderConnectionIdSchema.make(
      "pcn_01h455vb4pex5vsknk084sn0zz"
    );

    const sendId = StepIdSchema.make("send_1");

    const branchStep: (typeof baseDef)["steps"][number] = {
      condition: { kind: "clicked_step", stepId: sendId, url: null },
      id: StepIdSchema.make("branch_1"),
      kind: "branch",
      noStepId: null,
      yesStepId: null,
    };

    const def = {
      ...baseDef,
      steps: baseDef.steps.map((step) => {
        if (step.kind === "send" && step.id === sendId) {
          return { ...step, providerConnectionId: missingConnectionId };
        }

        if (step.kind === "branch" && step.id === branchStep.id) {
          return branchStep;
        }

        return step;
      }),
    };

    const emptyLookup = {
      connections: [],
      domains: [],
      fields: [],
      lists: [],
      tags: [],
    };

    expect(
      validateDraftDefinition(def, emptyLookup, { forPublish: false }).some(
        (issue) =>
          issue.stepId === sendId &&
          issue.message.includes("provider connection")
      )
    ).toBeTruthy();
    expect(describeStep(branchStep, def.steps, emptyLookup).detail).toContain(
      "verified human clicks"
    );
  });

  it("hides SimulationVersionTabs and simulates live on a clean published automation, and shows Draft/Live when saved draft differs", async () => {
    const contact = {
      addressFlags: [],
      addressVerificationStatus: null,
      addressVerifiedAt: null,
      createdAt: "2026-11-01T09:00:00.000Z",
      email: "ada@fernhillcoffee.com",
      emailFrequency: "all",
      engagement: {
        bounced: 0,
        clicked: 0,
        complained: 0,
        humanClicked: 0,
        humanOpened: 0,
        lastClickedAt: null,
        lastHumanClickedAt: null,
        lastHumanOpenedAt: null,
        lastOpenedAt: null,
        lastSentAt: null,
        opened: 0,
        sent: 0,
        unsubscribed: 0,
      },
      fields: {},
      id: "cnt_01h455vb4pex5vsknk084sn02q",
      optedOutAt: null,
      openPixelAllowed: null,
      clickProfilingAllowed: null,
      snoozedUntil: null,
      subscriptions: [],
      suppression: null,
      tags: [],
      locale: null,
    };

    const requestedVersions: string[] = [];

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      http.get("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json({
          contacts: [contact],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/simulate`,
        async ({ request }) => {
          const payload = Schema.decodeUnknownSync(
            Schema.Struct({
              contactId: Schema.String,
              version: Schema.Literals(["draft", "live"]),
            })
          )(await request.json());

          requestedVersions.push(payload.version);

          return HttpResponse.json({
            contactEmail: contact.email,
            contactId: contact.id,
            eligible: true,
            optedOut: false,
            steps: [],
            stopReason: null,
            suppressedReason: null,
            version: payload.version,
            versionNumber: payload.version === "live" ? 2 : null,
          });
        }
      ),
      ...commonAutomationHandlers()
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    fireEvent.click(await screen.findByRole("button", { name: "Simulate" }));

    const cleanDialog = await screen.findByRole("dialog", {
      name: "Simulate with a contact",
    });

    expect(
      within(cleanDialog).queryByRole("tablist", {
        name: "Simulation version",
      })
    ).toBeNull();
    expect(within(cleanDialog).getByText(/through live v2/u)).toBeTruthy();

    fireEvent.click(
      within(cleanDialog).getByRole("combobox", { name: /^Contact\b/u })
    );

    const option = await screen.findByRole("option", { name: contact.email });
    fireEvent.pointerDown(option, { pointerType: "mouse" });
    fireEvent.pointerUp(option, { pointerType: "mouse" });
    fireEvent.click(option);

    await within(cleanDialog).findByText(/Read-only trace against/u);
    expect(requestedVersions).toStrictEqual(["live"]);

    cleanup();

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () =>
          HttpResponse.json(withActiveDraftSubject("Saved unpublished change"))
      )
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    fireEvent.click(await screen.findByRole("button", { name: "Simulate" }));

    const draftDialog = await screen.findByRole("dialog", {
      name: "Simulate with a contact",
    });

    const versionTabs = within(draftDialog).getByRole("tablist", {
      name: "Simulation version",
    });

    expect(
      within(versionTabs).getByRole("tab", { name: "Draft (v3)" })
    ).toBeTruthy();
    expect(
      within(versionTabs).getByRole("tab", { name: "Live (v2)" })
    ).toBeTruthy();
  });

  it("omits duplicate Resume from the More actions menu on paused automations", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json({ ...ACTIVE_AUTOMATION, status: "paused" })
      ),
      ...commonAutomationHandlers()
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    await screen.findByRole("button", { name: "Resume" });

    fireEvent.click(
      screen.getByRole("button", { name: "More automation actions" })
    );

    const menu = await screen.findByRole("menu");
    expect(
      within(menu).queryByRole("menuitem", { name: /Resume/u })
    ).toBeNull();
    expect(
      within(menu).getByRole("menuitem", { name: /Rename/u })
    ).toBeTruthy();
    expect(
      within(menu).getByRole("menuitem", { name: /Archive/u })
    ).toBeTruthy();
  });

  it("opens a cloned Send step with null fromEmail without trapping Done, Escape, step switching, or read-only inspection", async () => {
    const clonedAutomation = {
      ...ACTIVE_AUTOMATION,
      draftDefinition: {
        ...ACTIVE_AUTOMATION.draftDefinition,
        steps: ACTIVE_AUTOMATION.draftDefinition.steps.map((step) =>
          step.kind === "send" ? { ...step, fromEmail: null } : step
        ),
      },
      publishedVersion: null,
      publishedVersionId: null,
      status: "draft" as const,
    };

    let putCalls = 0;

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(clonedAutomation)
      ),
      http.put(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        async ({ request }) => {
          putCalls += 1;
          const parsed = decodeDraft(await request.json());

          return HttpResponse.json({
            ...clonedAutomation,
            draftDefinition: parsed.definition,
          });
        }
      ),
      ...commonAutomationHandlers()
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    await screen.findByRole("heading", { name: "New contact welcome" });

    fireEvent.click(
      screen.getByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );

    const inspector = await screen.findByLabelText("Send email step inspector");

    const fromAddressInput = within(inspector).getByLabelText("From address");

    const senderAlert = within(inspector).getByText(
      "Enter a verified sender address before publishing."
    );

    expect({
      alertRole: senderAlert.getAttribute("role"),
      errorShown: Boolean(
        within(inspector).queryByText("Enter a valid email address.")
      ),
      fromAddressInvalid: fromAddressInput.getAttribute("aria-invalid"),
    }).toStrictEqual({
      alertRole: "alert",
      errorShown: false,
      fromAddressInvalid: "true",
    });

    fireEvent.click(within(inspector).getByRole("button", { name: "Done" }));
    expect({
      discardPrompt: Boolean(
        screen.queryByRole("button", { name: "Discard invalid edit" })
      ),
      inspectorOpen: Boolean(
        screen.queryByLabelText("Send email step inspector")
      ),
    }).toStrictEqual({
      discardPrompt: false,
      inspectorOpen: false,
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );
    await screen.findByLabelText("Send email step inspector");

    fireEvent.click(screen.getByRole("button", { name: /^Wait /u }));
    await screen.findByLabelText("Wait step inspector");

    fireEvent.click(
      screen.getByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );

    const sendInspector = await screen.findByLabelText(
      "Send email step inspector"
    );

    fireEvent.change(within(sendInspector).getByLabelText("Subject"), {
      target: { value: "Edited cloned subject" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByText("Saved automation draft");
    expect(putCalls).toBe(1);

    fireEvent.change(within(sendInspector).getByLabelText("From address"), {
      target: { value: "not-an-email" },
    });
    fireEvent.click(
      within(sendInspector).getByRole("button", { name: "Done" })
    );
    await within(sendInspector).findByRole("button", {
      name: "Discard invalid edit",
    });

    cleanup();

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () =>
          HttpResponse.json({
            ...clonedAutomation,
            status: "archived",
          })
      )
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    await screen.findByRole("heading", { name: "New contact welcome" });
    fireEvent.click(
      screen.getByRole("button", {
        name: /^Send email.*Welcome to Fernhill Coffee/u,
      })
    );

    const archivedInspector = await screen.findByLabelText(
      "Send email step inspector"
    );

    fireEvent.keyDown(window, { key: "Escape" });
    expect({
      discardPrompt: Boolean(
        within(archivedInspector).queryByRole("button", {
          name: "Discard invalid edit",
        })
      ),
      inspectorOpen: Boolean(
        screen.queryByLabelText("Send email step inspector")
      ),
    }).toStrictEqual({
      discardPrompt: false,
      inspectorOpen: false,
    });
  });

  it("shows saved server step count in CloneToOrganizationDialog on a dirty automation and guards Open in destination", async () => {
    const clonedAutomationId = AutomationIdSchema.make(
      "aut_01h455vb4pex5vsknk084sn02r"
    );

    server.use(
      organizationsHandler([ACME, BOLT]),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      http.post(
        `*/api/organizations/${organization.id}/automations/${AUT_ID}/clone`,
        () =>
          HttpResponse.json(
            {
              automation: {
                ...ACTIVE_AUTOMATION,
                id: clonedAutomationId,
                status: "draft",
              },
              summary: { matched: [], unresolved: [] },
              targetOrganizationId: BOLT.id,
            },
            { status: 201 }
          )
      ),
      ...commonAutomationHandlers()
    );

    const router = renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={organization}
        search={{}}
      />
    );

    await screen.findByRole("heading", { name: "New contact welcome" });

    const [firstAdd] = screen.getAllByRole("button", { name: /^Add step/u });

    if (firstAdd === undefined) {
      throw new Error("Expected Add step button");
    }

    fireEvent.click(firstAdd);
    const addMenu = await screen.findByRole("menu", { name: "Add step" });
    fireEvent.click(
      within(addMenu).getByRole("menuitem", { name: /^Wait Pause/u })
    );

    const waitInspector = await screen.findByLabelText("Wait step inspector");
    fireEvent.click(
      within(waitInspector).getByRole("button", { name: "Done" })
    );

    fireEvent.click(
      screen.getByRole("button", { name: "More automation actions" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: /Clone to another organization/u,
      })
    );

    const cloneDialog = await screen.findByRole("dialog", {
      name: "Clone “New contact welcome”",
    });

    const savedStepCount = ACTIVE_AUTOMATION.draftDefinition.steps.length;
    expect(
      within(cloneDialog).getByText(
        new RegExp(`${savedStepCount} steps · active`, "u")
      )
    ).toBeTruthy();
    expect(
      within(cloneDialog).getByText(/Clones the last saved version/u)
    ).toBeTruthy();

    fireEvent.click(
      within(cloneDialog).getByRole("button", { name: "Clone automation" })
    );

    await within(cloneDialog).findByRole("heading", {
      name: "Cloned to Bolt Weekly",
    });

    fireEvent.click(
      within(cloneDialog).getByRole("button", { name: "Open in Bolt Weekly" })
    );

    const leaveDialog = await screen.findByRole("alertdialog", {
      name: "Leave without saving?",
    });

    fireEvent.click(within(leaveDialog).getByRole("button", { name: "Stay" }));
    expect(router.state.location.pathname).toBe("/");
  });
});
