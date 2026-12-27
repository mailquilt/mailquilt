import {
  AutomationDraftSchema,
  AutomationTestSendRequest,
  MAX_AUTOMATION_SEND_MARKDOWN_BYTES,
  Organization,
} from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { AutomationDetailPage } from "./automation-detail-page.tsx";
import {
  ACTIVE_AUTOMATION,
  AUT_ID,
  commonAutomationHandlers,
  TEMPLATE_WELCOME,
} from "./test-automations.ts";

const decodeDraft = Schema.decodeUnknownSync(AutomationDraftSchema);
const decodeTestSend = Schema.decodeUnknownSync(AutomationTestSendRequest);

const BRANDED_ORG_RAW = {
  ...ACME,
  brandKit: {
    accentColor: "#d4380f",
    backgroundColor: "#fafafa",
    fontFamily: "system-sans",
    footerAddress: "Fernhill Brand Footer",
    logoUrl: "https://fernhillcoffee.com/logo.png",
    primaryColor: "#224466",
    socialLinks: [],
    textColor: "#111113",
  },
};

const BRANDED_ORG = Schema.decodeUnknownSync(Organization)(BRANDED_ORG_RAW);

const MARKDOWN_TEMPLATE = {
  ...TEMPLATE_WELCOME,
  format: "markdown",
  html: "<p>Server rendered markdown</p>",
  id: "tpl_01h455vb4pex5vsknk084sn03m",
  markdown:
    "# Fresh beans {{ email }}\n\n[[Order now]](https://fernhillcoffee.com/shop)",
  name: "Weekly roast markdown",
  subject: "Fresh roast is ready",
  text: "",
};

const openSendStepInspector = async () => {
  fireEvent.click(
    await screen.findByRole("button", {
      name: /^Send email.*Welcome to Fernhill Coffee/u,
    })
  );

  return screen.findByRole("complementary", {
    name: "Send email step inspector",
  });
};

describe("Automation Send Step native Markdown authoring", () => {
  beforeEach(() => {
    window.happyDOM?.setViewport({ height: 900, width: 1280 });
  });

  it("switches to Markdown tab, authors Markdown with CTA + Liquid tags, applies, saves, and renders Brand Kit in Preview", async () => {
    let savedStep:
      | (typeof AutomationDraftSchema.Type)["definition"]["steps"][number]
      | undefined;

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([BRANDED_ORG_RAW])
      ),
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      http.put(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        async ({ request }) => {
          const parsed = decodeDraft(await request.json());

          savedStep = parsed.definition.steps.find(
            (step) => step.id === "send_1"
          );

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
        organization={BRANDED_ORG}
        search={{}}
      />
    );

    const inspector = await openSendStepInspector();

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Edit email" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    const markdownTab = within(dialog).getByRole("tab", { name: "Markdown" });
    fireEvent.click(markdownTab);

    const mdArea =
      await within(dialog).findByLabelText<HTMLTextAreaElement>(
        "Email Markdown"
      );

    expect({
      byteCounter: within(dialog).queryByText(/0\.0 KB of 256 KB/u) !== null,
      clipBanner: within(dialog).queryByText(/Gmail will clip this email/u),
      helperVisible:
        within(dialog).queryByText(
          /Styled with your organization’s Brand Kit/u
        ) !== null,
      placeholder: mdArea.placeholder,
      selected: markdownTab.getAttribute("aria-selected"),
    }).toStrictEqual({
      byteCounter: true,
      clipBanner: null,
      helperVisible: true,
      placeholder: "Write your email in Markdown...",
      selected: "true",
    });

    const markdownBody =
      "# Welcome {{ email }}\n\nBrew better coffee every morning.\n\n[[Start brewing]](https://fernhillcoffee.com/start)";

    fireEvent.change(mdArea, { target: { value: markdownBody } });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Apply content" })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Edit email content" })
      ).toBeNull();
    });

    fireEvent.click(within(inspector).getByRole("button", { name: "Preview" }));

    const previewDialog = await screen.findByRole("dialog", {
      name: "Email preview",
    });

    const iframe = previewDialog.querySelector("iframe");

    if (iframe === null) {
      throw new Error("Expected preview iframe");
    }

    const srcDoc = iframe.getAttribute("srcdoc") ?? "";
    const parsedPreview = new DOMParser().parseFromString(srcDoc, "text/html");
    const logoImg = parsedPreview.querySelector("img");

    expect({
      hasBrandColor: srcDoc.includes("#224466"),
      hasButtonLabel: srcDoc.includes("Start brewing"),
      hasMergedEmail: srcDoc.includes("Welcome preview@example.com"),
      inspectorShowsMarkdown:
        within(inspector).queryByText("Markdown") !== null,
      logoSrc: logoImg?.getAttribute("src") ?? null,
    }).toStrictEqual({
      hasBrandColor: true,
      hasButtonLabel: true,
      hasMergedEmail: true,
      inspectorShowsMarkdown: true,
      logoSrc: "https://fernhillcoffee.com/logo.png",
    });

    fireEvent.click(
      within(previewDialog).getByRole("button", { name: "Close" })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Email preview" })
      ).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByText("Saved automation draft");

    const savedHtml = savedStep?.kind === "send" ? (savedStep.html ?? "") : "";
    const savedDoc = new DOMParser().parseFromString(savedHtml, "text/html");

    const savedCtaHref =
      savedDoc.querySelector("a")?.getAttribute("href") ?? null;

    expect({
      hasBrandColor: savedHtml.includes("#224466"),
      savedCtaHref,
      savedStep,
    }).toMatchObject({
      hasBrandColor: true,
      savedCtaHref: "https://fernhillcoffee.com/start",
      savedStep: {
        document: null,
        format: "markdown",
        kind: "send",
        markdown: markdownBody,
      },
    });
  });

  it("shows a single concise inline alert on empty or >256 KB Markdown without redundant banners", async () => {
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
        organization={BRANDED_ORG}
        search={{}}
      />
    );

    const inspector = await openSendStepInspector();

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Edit email" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    fireEvent.click(within(dialog).getByRole("tab", { name: "Markdown" }));

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Apply content" })
    );

    const emptyAlerts = await within(dialog).findAllByRole("alert");

    expect({
      alerts: emptyAlerts.map((el) => el.textContent),
      focusedMarkdown:
        document.activeElement ===
        within(dialog).getByLabelText<HTMLTextAreaElement>("Email Markdown"),
    }).toStrictEqual({
      alerts: ["Enter Markdown content before applying."],
      focusedMarkdown: true,
    });

    const mdArea =
      within(dialog).getByLabelText<HTMLTextAreaElement>("Email Markdown");

    fireEvent.change(mdArea, {
      target: { value: "m".repeat(MAX_AUTOMATION_SEND_MARKDOWN_BYTES + 1024) },
    });

    const oversizeAlerts = await within(dialog).findAllByRole("alert");

    expect({
      alerts: oversizeAlerts.map((el) => el.textContent),
      clipBanner: within(dialog).queryByText(/Gmail will clip this email/u),
      warnBanner: within(dialog).queryByText(
        /Approaching Gmail’s 102 KB clip limit/u
      ),
    }).toStrictEqual({
      alerts: ["Markdown source must stay under 256 KB."],
      clipBanner: null,
      warnBanner: null,
    });
  });

  it("supports full keyboard Arrow, Home, and End navigation across HTML, Markdown, and Visual editor tabs and compiles Markdown into HTML on tab switch", async () => {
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
        organization={BRANDED_ORG}
        search={{}}
      />
    );

    const inspector = await openSendStepInspector();

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Edit email" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    const htmlTab = within(dialog).getByRole("tab", { name: "HTML" });
    const markdownTab = within(dialog).getByRole("tab", { name: "Markdown" });

    const visualTab = within(dialog).getByRole("tab", {
      name: "Visual editor",
    });

    const initialHtmlArea =
      within(dialog).getByLabelText<HTMLTextAreaElement>("Email HTML");

    fireEvent.change(initialHtmlArea, { target: { value: "" } });

    htmlTab.focus();
    fireEvent.keyDown(htmlTab, { key: "ArrowRight" });

    await waitFor(() => {
      expect({
        focused: document.activeElement === markdownTab,
        selected: markdownTab.getAttribute("aria-selected"),
      }).toStrictEqual({ focused: true, selected: "true" });
    });

    fireEvent.keyDown(markdownTab, { key: "ArrowLeft" });

    await waitFor(() => {
      expect({
        focused: document.activeElement === htmlTab,
        selected: htmlTab.getAttribute("aria-selected"),
      }).toStrictEqual({ focused: true, selected: "true" });
    });

    fireEvent.keyDown(htmlTab, { key: "End" });

    await waitFor(() => {
      expect({
        focused: document.activeElement === visualTab,
        selected: visualTab.getAttribute("aria-selected"),
      }).toStrictEqual({ focused: true, selected: "true" });
    });

    fireEvent.keyDown(visualTab, { key: "ArrowLeft" });
    const confirmVisualToMd = await within(dialog).findByRole("alertdialog");

    fireEvent.click(
      within(confirmVisualToMd).getByRole("button", {
        name: "Switch to Markdown",
      })
    );

    const mdArea =
      await within(dialog).findByLabelText<HTMLTextAreaElement>(
        "Email Markdown"
      );

    fireEvent.change(mdArea, {
      target: {
        value: "# Switched cleanly\n\n[[Go]](https://fernhillcoffee.com)",
      },
    });

    markdownTab.focus();
    fireEvent.keyDown(markdownTab, { key: "Home" });

    await waitFor(() => {
      expect({
        focused: document.activeElement === htmlTab,
        selected: htmlTab.getAttribute("aria-selected"),
      }).toStrictEqual({ focused: true, selected: "true" });
    });

    const htmlArea =
      within(dialog).getByLabelText<HTMLTextAreaElement>("Email HTML");

    expect({
      hasBrandColor: htmlArea.value.includes("#224466"),
      hasHeading: htmlArea.value.includes("Switched cleanly"),
    }).toStrictEqual({ hasBrandColor: true, hasHeading: true });
  });

  it("populates Markdown mode cleanly when copying a format: markdown Template", async () => {
    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      http.get("*/api/organizations/:organizationId/templates", () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: [MARKDOWN_TEMPLATE],
          total: 1,
        })
      ),
      http.get(
        `*/api/organizations/:organizationId/templates/${MARKDOWN_TEMPLATE.id}`,
        () => HttpResponse.json(MARKDOWN_TEMPLATE)
      ),
      ...commonAutomationHandlers()
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={BRANDED_ORG}
        search={{}}
      />
    );

    const inspector = await openSendStepInspector();

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Copy template" })
    );

    const picker = await screen.findByRole("dialog", {
      name: "Copy from template",
    });

    fireEvent.click(
      await within(picker).findByRole("button", {
        name: /Weekly roast markdown/u,
      })
    );

    await within(inspector).findByText("Markdown");

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Edit email" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    const mdArea =
      within(dialog).getByLabelText<HTMLTextAreaElement>("Email Markdown");

    expect({
      selected: within(dialog)
        .getByRole("tab", { name: "Markdown" })
        .getAttribute("aria-selected"),
      value: mdArea.value,
    }).toStrictEqual({
      selected: "true",
      value: MARKDOWN_TEMPLATE.markdown,
    });
  });

  it("sends format: markdown + markdown in SendStepTestDialog without html, and closes cleanly when peeking at Markdown from unmodified HTML", async () => {
    let testPayload: typeof AutomationTestSendRequest.Type | undefined;

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () =>
          HttpResponse.json({
            ...ACTIVE_AUTOMATION,
            draftDefinition: {
              ...ACTIVE_AUTOMATION.draftDefinition,
              steps: ACTIVE_AUTOMATION.draftDefinition.steps.map((step) =>
                step.id === "send_1" && step.kind === "send"
                  ? {
                      ...step,
                      document: null,
                      format: "markdown",
                      markdown:
                        "# Test markdown\n\n[[Visit]](https://fernhillcoffee.com)",
                    }
                  : step
              ),
            },
          })
      ),
      http.post(
        `*/api/organizations/:organizationId/automations/${AUT_ID}/test-send`,
        async ({ request }) => {
          testPayload = decodeTestSend(await request.json());

          return HttpResponse.json({ messageId: "msg-md-test-1" });
        }
      ),
      ...commonAutomationHandlers()
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={BRANDED_ORG}
        search={{}}
      />
    );

    const inspector = await openSendStepInspector();

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Send test" })
    );

    const testDialog = await screen.findByRole("dialog", {
      name: "Send a test email",
    });

    fireEvent.click(
      within(testDialog).getByRole("button", { name: "Send test" })
    );

    await within(testDialog).findByText("Test email sent");

    expect(testPayload).toMatchObject({
      format: "markdown",
      markdown: "# Test markdown\n\n[[Visit]](https://fernhillcoffee.com)",
      stepId: "send_1",
    });
    expect(testPayload?.html).toBeUndefined();

    fireEvent.click(within(testDialog).getByRole("button", { name: "Done" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Send a test email" })
      ).toBeNull();
    });

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Edit email" })
    );

    const editDialog = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    fireEvent.click(within(editDialog).getByRole("tab", { name: "HTML" }));
    fireEvent.click(
      within(editDialog).getByRole("button", { name: "Apply content" })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Edit email content" })
      ).toBeNull();
    });

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Edit email" })
    );

    const reopened = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    fireEvent.click(within(reopened).getByRole("tab", { name: "Markdown" }));
    fireEvent.click(within(reopened).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Edit email content" })
      ).toBeNull();
    });
  });

  it("shows an inline error banner instead of throwing when copying a Markdown template exceeding 256 KB", async () => {
    const oversizedMarkdownTemplate = {
      ...MARKDOWN_TEMPLATE,
      id: "tpl_01h455vb4pex5vsknk084sn03n",
      markdown: "x".repeat(MAX_AUTOMATION_SEND_MARKDOWN_BYTES + 2048),
      name: "Oversized markdown template",
    };

    server.use(
      http.get(
        `*/api/organizations/:organizationId/automations/${AUT_ID}`,
        () => HttpResponse.json(ACTIVE_AUTOMATION)
      ),
      http.get("*/api/organizations/:organizationId/templates", () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: [oversizedMarkdownTemplate],
          total: 1,
        })
      ),
      http.get(
        `*/api/organizations/:organizationId/templates/${oversizedMarkdownTemplate.id}`,
        () => HttpResponse.json(oversizedMarkdownTemplate)
      ),
      ...commonAutomationHandlers()
    );

    renderWithOrganizations(
      <AutomationDetailPage
        automationId={AUT_ID}
        onSearchChange={() => {}}
        organization={BRANDED_ORG}
        search={{}}
      />
    );

    const inspector = await openSendStepInspector();

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Copy template" })
    );

    const picker = await screen.findByRole("dialog", {
      name: "Copy from template",
    });

    fireEvent.click(
      await within(picker).findByRole("button", {
        name: /Oversized markdown template/u,
      })
    );

    await within(picker).findByRole("alert");
    expect({
      alertText: within(picker).getByRole("alert").textContent,
      dialogStillOpen:
        screen.queryByRole("dialog", { name: "Copy from template" }) !== null,
      markdownChipShown: within(inspector).queryByText("Markdown") !== null,
    }).toStrictEqual({
      alertText:
        "“Oversized markdown template” has Markdown content that exceeds the 256 KB limit or contains invalid characters.",
      dialogStillOpen: true,
      markdownChipShown: false,
    });
  });

  it("prompts before discarding edited HTML on HTML to Markdown and before overwriting unmodified HTML on Markdown to HTML", async () => {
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
        organization={BRANDED_ORG}
        search={{}}
      />
    );

    const inspector = await openSendStepInspector();

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Edit email" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    const htmlArea =
      within(dialog).getByLabelText<HTMLTextAreaElement>("Email HTML");

    fireEvent.change(htmlArea, {
      target: { value: "<p>Unsaved custom HTML</p>" },
    });

    fireEvent.click(within(dialog).getByRole("tab", { name: "Markdown" }));

    const confirmHtmlToMd = await within(dialog).findByRole("alertdialog");

    fireEvent.click(
      within(confirmHtmlToMd).getByRole("button", { name: "Stay in HTML" })
    );

    expect(
      within(dialog).getByLabelText<HTMLTextAreaElement>("Email HTML").value
    ).toBe("<p>Unsaved custom HTML</p>");

    fireEvent.click(within(dialog).getByRole("tab", { name: "Markdown" }));

    const confirmHtmlToMdAgain = await within(dialog).findByRole("alertdialog");

    fireEvent.click(
      within(confirmHtmlToMdAgain).getByRole("button", {
        name: "Switch to Markdown",
      })
    );

    await expect(
      within(dialog).findByLabelText<HTMLTextAreaElement>("Email Markdown")
    ).resolves.toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    const discardBar = await within(dialog).findByRole("alertdialog");

    fireEvent.click(
      within(discardBar).getByRole("button", { name: "Discard changes" })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Edit email content" })
      ).toBeNull();
    });

    fireEvent.click(
      within(inspector).getByRole("button", { name: "Edit email" })
    );

    const reopened = await screen.findByRole("dialog", {
      name: "Edit email content",
    });

    fireEvent.click(within(reopened).getByRole("tab", { name: "Markdown" }));

    const mdArea =
      await within(reopened).findByLabelText<HTMLTextAreaElement>(
        "Email Markdown"
      );

    fireEvent.change(mdArea, { target: { value: "# Replacement draft" } });
    fireEvent.click(within(reopened).getByRole("tab", { name: "HTML" }));

    const confirmMdToHtml = await within(reopened).findByRole("alertdialog");

    fireEvent.click(
      within(confirmMdToHtml).getByRole("button", { name: "Stay in Markdown" })
    );

    expect(
      within(reopened).getByLabelText<HTMLTextAreaElement>("Email Markdown")
        .value
    ).toBe("# Replacement draft");

    fireEvent.click(within(reopened).getByRole("tab", { name: "HTML" }));

    const confirmMdToHtmlAgain =
      await within(reopened).findByRole("alertdialog");

    fireEvent.click(
      within(confirmMdToHtmlAgain).getByRole("button", { name: "Replace HTML" })
    );

    const nextHtmlArea =
      await within(reopened).findByLabelText<HTMLTextAreaElement>("Email HTML");

    expect(nextHtmlArea.value).toContain("Replacement draft");
  });
});
