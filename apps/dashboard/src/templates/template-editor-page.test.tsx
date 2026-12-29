import { createEmail } from "@mailquilt/core";
import { Organization, TemplateIdSchema } from "@repo/domain";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { EditTemplatePage, NewTemplatePage } from "./template-editor-page.tsx";
import { TEMPLATE_VERSION_DEFAULTS } from "./test-templates.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);
const TEMPLATES_URL = `*/api/organizations/${ACME.id}/templates`;
const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");

const VISUAL_TEMPLATE = {
  ...TEMPLATE_VERSION_DEFAULTS,
  createdAt: "2026-12-04T10:00:00.000Z",
  document: createEmail(),
  format: "visual" as const,
  html: "<p>Hello</p>",
  id: TEMPLATE_ID,
  markdown: null,
  mjml: null,
  name: "Order Receipt",
  requiredVariables: [
    {
      description: "Customer identifier",
      key: "customer_id",
      required: true,
      type: "string" as const,
    },
  ],
  subject: "Your receipt",
  text: "Hello",
  updatedAt: "2026-12-04T12:00:00.000Z",
};

const hasVisualSurface = () =>
  document.querySelector("mailquilt-editor") !== null ||
  screen.queryByLabelText("Loading visual editor") !== null;

const installStudioHandlers = () => {
  server.use(
    http.get("*/api/organizations", () => HttpResponse.json([ACME])),
    http.get("*/api/instance", () =>
      HttpResponse.json({
        hosted: false,
        imageUploadsEnabled: false,
        magicLinkEnabled: false,
        publicPagesOrigin: null,
        setUp: true,
        signUp: "invite-only",
        socialProviders: { github: false, google: false },
        telemetryEnvDisabled: false,
        trackingCnameTarget: null,
        turnstileSiteKey: null,
      })
    ),
    http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
      HttpResponse.json([])
    ),
    http.get(`*/api/organizations/${ACME.id}/blocks`, () =>
      HttpResponse.json([])
    ),
    http.get(`*/api/organizations/${ACME.id}/integrations/ai-writing`, () =>
      HttpResponse.json({
        baseUrl: null,
        configured: false,
        enabled: false,
        keyHint: null,
        lastVerifiedAt: null,
        model: null,
        provider: null,
      })
    ),
    http.get(`*/api/organizations/${ACME.id}/contacts`, () =>
      HttpResponse.json({
        contacts: [],
        next: null,
        previous: null,
        start: 0,
        total: 0,
      })
    )
  );
};

describe("TemplateEditorPage visual variables sheet and code tabs", () => {
  beforeEach(() => {
    installStudioHandlers();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("opens Visual template Variables in a modal dialog without unmounting the visual editor, defers blank-row errors until Done/blur, and returns focus on close", async () => {
    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    const variablesTrigger = await screen.findByRole("button", {
      name: "Variables",
    });

    const hadVisualBefore = hasVisualSurface();

    fireEvent.click(variablesTrigger);

    const dialog = await screen.findByRole("dialog", {
      name: "Required variables",
    });

    const hadVisualWhileOpen = hasVisualSurface();

    const hasEmptyState =
      within(dialog).queryByText(/No variables declared yet/u) !== null;

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add variable" })
    );

    const keyInput = within(dialog).getByLabelText("Variable 1 key");

    const afterAdd = {
      alerts: within(dialog).queryAllByRole("alert").length,
      focusedNewKey: document.activeElement === keyInput,
      placeholder: keyInput.getAttribute("placeholder"),
    };

    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));

    const afterInvalidDone = {
      alertText: within(dialog).getByRole("alert").textContent,
      dialogStayedOpen:
        screen.queryByRole("dialog", { name: "Required variables" }) !== null,
      focusedInvalidKey: document.activeElement === keyInput,
    };

    fireEvent.change(keyInput, { target: { value: "customer_id" } });

    const alertsAfterFix = within(dialog).queryAllByRole("alert").length;

    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));

    await expect
      .poll(() => screen.queryByRole("dialog", { name: "Required variables" }))
      .toBeNull();

    const updatedTrigger = screen.getByRole("button", {
      name: "Variables (1)",
    });

    await expect.poll(() => document.activeElement).toBe(updatedTrigger);

    expect({
      afterAdd,
      afterInvalidDone,
      alertsAfterFix,
      hadVisualBefore,
      hadVisualWhileOpen,
      hasEmptyState,
    }).toStrictEqual({
      afterAdd: {
        alerts: 0,
        focusedNewKey: true,
        placeholder: "e.g. customer_id",
      },
      afterInvalidDone: {
        alertText: "Enter a variable key or remove this row.",
        dialogStayedOpen: true,
        focusedInvalidKey: true,
      },
      alertsAfterFix: 0,
      hadVisualBefore: true,
      hadVisualWhileOpen: true,
      hasEmptyState: true,
    });
  });

  it("opens the Visual Variables sheet with validation revealed when Save or Publish fails on an invalid variable", async () => {
    let postCount = 0;

    server.use(
      http.post(TEMPLATES_URL, () => {
        postCount += 1;

        return HttpResponse.json(VISUAL_TEMPLATE, { status: 201 });
      }),
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json(VISUAL_TEMPLATE)
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    fireEvent.change(await screen.findByLabelText("Template name"), {
      target: { value: "Order Receipt" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Variables" }));

    const initialDialog = await screen.findByRole("dialog", {
      name: "Required variables",
    });

    fireEvent.click(
      within(initialDialog).getByRole("button", { name: "Add variable" })
    );

    const alertsBeforeDismiss =
      within(initialDialog).queryAllByRole("alert").length;

    fireEvent.click(
      within(initialDialog).getByRole("button", { name: "Close" })
    );

    await expect
      .poll(() => screen.queryByRole("dialog", { name: "Required variables" }))
      .toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const reopenedOnSave = await screen.findByRole("dialog", {
      name: "Required variables",
    });

    const saveAlertText = within(reopenedOnSave).getByRole("alert").textContent;

    cleanup();

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    await screen.findByDisplayValue("Order Receipt");

    fireEvent.click(screen.getByRole("button", { name: "Variables (1)" }));

    const editDialog = await screen.findByRole("dialog", {
      name: "Required variables",
    });

    fireEvent.click(
      within(editDialog).getByRole("button", { name: "Add variable" })
    );
    fireEvent.click(within(editDialog).getByRole("button", { name: "Close" }));

    await expect
      .poll(() => screen.queryByRole("dialog", { name: "Required variables" }))
      .toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Publish" }));

    const reopenedOnPublish = await screen.findByRole("dialog", {
      name: "Required variables",
    });

    expect({
      alertsBeforeDismiss,
      postCount,
      publishAlertText:
        within(reopenedOnPublish).getByRole("alert").textContent,
      publishDialogOpened:
        screen.queryByRole("dialog", { name: /Publish version/u }) !== null,
      saveAlertText,
    }).toStrictEqual({
      alertsBeforeDismiss: 0,
      postCount: 0,
      publishAlertText: "Enter a variable key or remove this row.",
      publishDialogOpened: false,
      saveAlertText: "Enter a variable key or remove this row.",
    });
  });

  it("keeps Variables inside the right-side tab pane for HTML, Markdown, and MJML formats with deferred blank-row validation", async () => {
    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    await screen.findByRole("button", { name: "HTML" });

    const formatResults: {
      readonly format: string;
      readonly hasAddButton: boolean;
      readonly openedDialog: boolean;
    }[] = [];

    for (const label of ["HTML", "Markdown", "MJML"] as const) {
      fireEvent.click(screen.getByRole("button", { name: label }));
      fireEvent.click(screen.getByRole("tab", { name: /^Variables/u }));

      formatResults.push({
        format: label,
        hasAddButton:
          screen.queryByRole("button", { name: "Add variable" }) !== null,
        openedDialog: screen.queryByRole("dialog") !== null,
      });
    }

    fireEvent.click(screen.getByRole("button", { name: "Add variable" }));

    const keyInput = screen.getByLabelText("Variable 1 key");
    const placeholder = keyInput.getAttribute("placeholder");
    const alertsBeforeBlur = screen.queryAllByRole("alert").length;

    fireEvent.blur(keyInput);

    expect({
      alertAfterBlur: screen.getByRole("alert").textContent,
      alertsBeforeBlur,
      formatResults,
      placeholder,
    }).toStrictEqual({
      alertAfterBlur: "Enter a variable key or remove this row.",
      alertsBeforeBlur: 0,
      formatResults: [
        { format: "HTML", hasAddButton: true, openedDialog: false },
        { format: "Markdown", hasAddButton: true, openedDialog: false },
        { format: "MJML", hasAddButton: true, openedDialog: false },
      ],
      placeholder: "e.g. customer_id",
    });
  });
});
