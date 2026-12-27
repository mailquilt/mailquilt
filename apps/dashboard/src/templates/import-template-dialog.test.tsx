import {
  importTemplateSource,
  Organization,
  TemplateIdSchema,
  TemplateImportRequest,
} from "@repo/domain";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

import {
  ACME,
  BOLT,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { TemplatesPage } from "./templates-page.tsx";
import { TEMPLATE_VERSION_DEFAULTS } from "./test-templates.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);
const decodeImportPayload = Schema.decodeUnknownSync(TemplateImportRequest);
const TEMPLATES_URL = `*/api/organizations/${ACME.id}/templates`;
const IMPORT_URL = `*/api/organizations/${ACME.id}/templates/import`;
const IMPORTED_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn09z");

const organizationsHandler = http.get("*/api/organizations", () =>
  HttpResponse.json([ACME, BOLT])
);

const emptyTemplatesHandler = http.get(TEMPLATES_URL, () =>
  HttpResponse.json({
    next: null,
    previous: null,
    start: 0,
    templates: [],
    total: 0,
  })
);

const MAILCHIMP_SAMPLE = `<!DOCTYPE html>
<html>
<head>
  <title>Spring Coffee Drop</title>
  <script>alert("xss")</script>
</head>
<body>
  <img src="https://mcusercontent.com/org/hero.png" alt="Hero" />
  <p>Hello *|TITLE:FNAME|*!</p>
  <a href="*|UNSUB|*">Unsubscribe</a>
  <p>*|MC:TOC|*</p>
</body>
</html>`;

const noopSearch = () => {};

describe("ImportTemplateDialog on TemplatesPage", () => {
  afterEach(() => {
    cleanup();
  });

  it("previews Mailchimp conversion warnings live and imports a draft template into the editor", async () => {
    const capturedBodies: (typeof TemplateImportRequest.Type)[] = [];

    server.use(
      organizationsHandler,
      emptyTemplatesHandler,
      http.post(IMPORT_URL, async ({ request }) => {
        const body = decodeImportPayload(await request.json());

        capturedBodies.push(body);

        const outcome = importTemplateSource({
          format: body.format,
          platform: body.platform,
          source: body.source,
        });

        if (!outcome.ok) {
          return HttpResponse.json(
            { _tag: "InvalidTemplateContent", detail: outcome.detail },
            { status: 422 }
          );
        }

        const { report } = outcome;

        return HttpResponse.json({
          report,
          template: {
            ...TEMPLATE_VERSION_DEFAULTS,
            createdAt: "2026-12-26T10:00:00.000Z",
            document: null,
            format: report.format,
            html: report.html,
            id: IMPORTED_ID,
            markdown: null,
            mjml: report.mjml,
            name: report.name,
            requiredVariables: [],
            subject: report.subject,
            text: "Hello!",
            updatedAt: "2026-12-26T10:00:00.000Z",
          },
        });
      })
    );

    const router = renderWithOrganizations(
      <TemplatesPage
        onSearch={noopSearch}
        organization={organization}
        search={{}}
      />,
      { initialEntries: ["/templates"] }
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Import HTML / MJML",
      })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Import HTML / MJML",
    });

    fireEvent.change(within(dialog).getByLabelText("HTML source"), {
      target: { value: MAILCHIMP_SAMPLE },
    });

    const preview = await within(dialog).findByRole("region", {
      name: "Conversion preview",
    });

    expect({
      hasFooterWarning: Boolean(
        within(preview).queryByText(/Mailchimp footer tags detected/u)
      ),
      hasImageWarning: Boolean(
        within(preview).queryByText(
          /1 external image is still hosted on Mailchimp/u
        )
      ),
      hasPlatformChip: Boolean(within(preview).queryByText("Mailchimp")),
      hasSanitizeWarning: Boolean(
        within(preview).queryByText(/Stripped 1 unsafe element or attribute/u)
      ),
      hasUnsupportedWarning: Boolean(
        within(preview).queryByText(/Unrecognized vendor tag \*\|MC:TOC\|\*/u)
      ),
    }).toStrictEqual({
      hasFooterWarning: true,
      hasImageWarning: true,
      hasPlatformChip: true,
      hasSanitizeWarning: true,
      hasUnsupportedWarning: true,
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Import as draft template" })
    );

    await expect
      .poll(() => router.state.location.pathname)
      .toBe(`/templates/${IMPORTED_ID}`);

    const [capturedBody] = capturedBodies;

    expect({
      dryRun: capturedBody?.dryRun,
      format: capturedBody?.format,
    }).toStrictEqual({
      dryRun: false,
      format: "html",
    });
  });

  it("shows a clear validation error when submitting unsafe script-only HTML or receiving an API error", async () => {
    server.use(
      organizationsHandler,
      emptyTemplatesHandler,
      http.post(IMPORT_URL, () =>
        HttpResponse.json(
          {
            _tag: "InvalidTemplateContent",
            detail: "Template import rejected by server.",
          },
          { status: 422 }
        )
      )
    );

    renderWithOrganizations(
      <TemplatesPage
        onSearch={noopSearch}
        organization={organization}
        search={{}}
      />,
      { initialEntries: ["/templates"] }
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Import HTML / MJML" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Import HTML / MJML",
    });

    const sourceInput = within(dialog).getByLabelText("HTML source");

    fireEvent.change(sourceInput, {
      target: { value: "<script>alert(1)</script>" },
    });

    await expect(
      within(dialog).findByText(
        "No safe email content remained after stripping unsafe elements."
      )
    ).resolves.toBeTruthy();

    expect(
      within(dialog).getAllByText(
        "No safe email content remained after stripping unsafe elements."
      )
    ).toHaveLength(1);

    fireEvent.change(sourceInput, {
      target: { value: "<p>Valid HTML content</p>" },
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Import as draft template" })
    );

    await expect(
      within(dialog).findByText("Template import rejected by server.")
    ).resolves.toBeTruthy();

    fireEvent.change(sourceInput, {
      target: { value: "<p>Updated HTML content</p>" },
    });

    expect(
      within(dialog).queryByText("Template import rejected by server.")
    ).toBeNull();
  });

  it("switches to MJML format automatically when loading an .mjml file and restores focus when clearing it", async () => {
    server.use(organizationsHandler, emptyTemplatesHandler);

    renderWithOrganizations(
      <TemplatesPage
        onSearch={noopSearch}
        organization={organization}
        search={{}}
      />,
      { initialEntries: ["/templates"] }
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Import HTML / MJML" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Import HTML / MJML",
    });

    const fileInput = within(dialog).getByLabelText("Upload HTML or MJML file");

    const mjmlFile = new File(
      [
        "<mjml><mj-head><mj-title>Newsletter</mj-title></mj-head><mj-body><mj-section><mj-column><mj-text>Hi *|FNAME|*</mj-text></mj-column></mj-section></mj-body></mjml>",
      ],
      "newsletter.mjml",
      { type: "text/plain" }
    );

    fireEvent.change(fileInput, { target: { files: [mjmlFile] } });

    await expect(
      within(dialog).findByText("newsletter.mjml")
    ).resolves.toBeTruthy();
    expect(within(dialog).getByLabelText("MJML source")).toBeTruthy();
    await expect(
      within(dialog).findByRole("region", { name: "Conversion preview" })
    ).resolves.toBeTruthy();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Clear selected file" })
    );

    const chooseFileButton = await within(dialog).findByRole("button", {
      name: "Choose file",
    });

    expect(document.activeElement).toBe(chooseFileButton);
  });

  it("shows a NoticeBanner error when compiled MJML exceeds 256 KB and disables format tabs while busy", async () => {
    const pendingImport = Promise.withResolvers<Response>();

    server.use(
      organizationsHandler,
      emptyTemplatesHandler,
      http.post(IMPORT_URL, () => pendingImport.promise)
    );

    renderWithOrganizations(
      <TemplatesPage
        onSearch={noopSearch}
        organization={organization}
        search={{}}
      />,
      { initialEntries: ["/templates"] }
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Import HTML / MJML" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Import HTML / MJML",
    });

    const sourceInput = within(dialog).getByLabelText("HTML source");

    fireEvent.change(sourceInput, {
      target: {
        value: "<p>Pending import test</p>",
      },
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Import as draft template" })
    );

    const htmlTab = within(dialog).getByRole("tab", { name: "HTML" });
    const mjmlTab = within(dialog).getByRole("tab", { name: "MJML" });

    await expect.poll(() => htmlTab.hasAttribute("disabled")).toBeTruthy();

    fireEvent.click(mjmlTab);

    expect({
      htmlLabelPresent: Boolean(within(dialog).queryByLabelText("HTML source")),
      mjmlTabDisabled: mjmlTab.hasAttribute("disabled"),
    }).toStrictEqual({
      htmlLabelPresent: true,
      mjmlTabDisabled: true,
    });

    pendingImport.resolve(
      HttpResponse.json(
        {
          _tag: "InvalidTemplateContent",
          detail: "Temporary error to keep dialog open.",
        },
        { status: 422 }
      )
    );

    await expect(
      within(dialog).findByText("Temporary error to keep dialog open.")
    ).resolves.toBeTruthy();

    const oversizedMjml = `<mjml><mj-body>${"<mj-section><mj-column><mj-text>Section</mj-text></mj-column></mj-section>".repeat(160)}</mj-body></mjml>`;

    fireEvent.change(sourceInput, {
      target: { value: oversizedMjml },
    });

    expect({
      errorCleared:
        within(dialog).queryByText("Temporary error to keep dialog open.") ===
        null,
      mjmlLabelPresent: Boolean(within(dialog).queryByLabelText("MJML source")),
    }).toStrictEqual({
      errorCleared: true,
      mjmlLabelPresent: true,
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Import as draft template" })
    );

    await expect(
      within(dialog).findByText(
        /compiled MJML HTML exceeds Mailquilt’s 256 KB/u
      )
    ).resolves.toBeTruthy();
  });

  it("keeps preview notices and form controls accessible when importing long HTML with many notices", async () => {
    server.use(organizationsHandler, emptyTemplatesHandler);

    renderWithOrganizations(
      <TemplatesPage
        onSearch={noopSearch}
        organization={organization}
        search={{}}
      />,
      { initialEntries: ["/templates"] }
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Import HTML / MJML" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Import HTML / MJML",
    });

    const vendorTags = Array.from(
      { length: 14 },
      (_, index) => `<p>*|MC:CUSTOM_TAG_${index + 1}|*</p>`
    ).join("\n");

    const longHtml = `<!DOCTYPE html><html><head><title>Long Seasonal Digest</title></head><body>${vendorTags}</body></html>`;

    fireEvent.change(within(dialog).getByLabelText("HTML source"), {
      target: { value: longHtml },
    });

    const notices = await within(dialog).findByRole("list", {
      name: "Import notices",
    });

    expect(
      within(notices).getAllByRole("listitem").length
    ).toBeGreaterThanOrEqual(14);
    expect(
      within(dialog).getByLabelText("Template name (optional)")
    ).toBeTruthy();
    expect(
      within(dialog).getByLabelText("Default subject (optional)")
    ).toBeTruthy();
    expect(
      within(dialog).getByRole("button", { name: "Import as draft template" })
    ).toBeTruthy();
  });
});
