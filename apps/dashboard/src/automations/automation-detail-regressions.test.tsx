import {
  AutomationDefinitionSchema,
  AutomationDraftSchema,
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

import { renderWithOrganizations } from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { describeStep, validateDraftDefinition } from "./automation-dag.ts";
import { AutomationDetailPage } from "./automation-detail-page.tsx";
import {
  ACTIVE_AUTOMATION,
  AUT_ID,
  AUTOMATION_ORGANIZATION as organization,
  commonAutomationHandlers,
  CONNECTION_SES,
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
});
