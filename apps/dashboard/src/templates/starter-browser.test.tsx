import { renderEmail, renderText } from "@mailquilt/renderer";
import {
  applyBrand,
  STARTER_EMAILS,
  TEMPLATE_MERGE_TAGS,
} from "@mailquilt/templates";
import { Organization, TemplateDraft, TemplateIdSchema } from "@repo/domain";
import { fireEvent, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import {
  buildStarterPreviewSamples,
  buildStarterTemplateDraft,
  initialStarterForParam,
} from "./starter-browser.tsx";
import { readTemplateSearch } from "./template-search.ts";
import type { TemplateSearch } from "./template-search.ts";
import { TemplatesPage } from "./templates-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);
const TEMPLATES_URL = `*/api/organizations/${ACME.id}/templates`;
const CREATED_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02z");

const EMPTY_PAGE = {
  next: null,
  previous: null,
  start: 0,
  templates: [],
  total: 0,
};

const ONE_TEMPLATE_PAGE = {
  next: null,
  previous: null,
  start: 0,
  templates: [
    {
      createdAt: "2026-12-04T10:00:00.000Z",
      format: "visual",
      id: "tpl_01h455vb4pex5vsknk084sn02q",
      name: "Weekly Dispatch",
      subject: "Issue 42",
      updatedAt: "2026-12-04T12:00:00.000Z",
    },
  ],
  total: 1,
};

const BASE_SAMPLES = Object.fromEntries(
  TEMPLATE_MERGE_TAGS.map((tag) => [tag.name, tag.sample])
);

const findStarter = (id: string) => {
  const starter = STARTER_EMAILS.find((item) => item.id === id);

  if (starter === undefined) {
    throw new Error(`Starter ${id} not found`);
  }

  return starter;
};

describe("starter template helpers", () => {
  it("parses starters route search values and drops invalid ones", () => {
    expect({
      invalid: readTemplateSearch({ starters: "unknown" }),
      one: readTemplateSearch({ starters: 1 }),
      transactional: readTemplateSearch({ starters: "transactional" }),
    }).toStrictEqual({
      invalid: {},
      one: { starters: 1 },
      transactional: { starters: "transactional" },
    });
  });

  it("picks the first transactional starter when requested", () => {
    expect({
      defaultId: initialStarterForParam().id,
      oneId: initialStarterForParam(1).id,
      transactionalId: initialStarterForParam("transactional").id,
      transactionalStream: initialStarterForParam("transactional").stream,
    }).toStrictEqual({
      defaultId: "wireframe-plain-letter",
      oneId: "wireframe-plain-letter",
      transactionalId: "verify-email",
      transactionalStream: "transactional",
    });
  });

  it("hydrates preview samples without leaving raw merge tags in any starter", async () => {
    const samples = buildStarterPreviewSamples(BASE_SAMPLES, organization);

    const rendered = await Promise.all(
      STARTER_EMAILS.map(async (starter) => {
        const branded = applyBrand(starter, {
          values: { company_name: organization.name },
        });

        const html = await renderEmail(branded.email, {
          sampleValues: samples,
        });

        return {
          hasLeftoverTag: /\{\{[^}]+\}\}/u.test(html),
          id: starter.id,
        };
      })
    );

    expect({
      companyName: samples.company_name,
      hasAddress:
        "company_address" in samples &&
        samples.company_address.includes("14 Mill Lane"),
      leftovers: rendered.filter((item) => item.hasLeftoverTag),
    }).toStrictEqual({
      companyName: organization.name,
      hasAddress: true,
      leftovers: [],
    });
  });

  it("preserves non-organization merge tags in the saved TemplateDraft", async () => {
    const welcome = findStarter("welcome-email");

    const draft = await buildStarterTemplateDraft({
      applyBrandFn: applyBrand,
      organization,
      renderEmailFn: renderEmail,
      renderTextFn: renderText,
      starter: welcome,
    });

    const parsed = Schema.decodeUnknownSync(TemplateDraft)(draft);
    const serializedDocument = JSON.stringify(parsed.document);

    expect({
      documentHasCompanyTag: serializedDocument.includes("{{company_name}}"),
      documentHasFirstName: serializedDocument.includes("first_name"),
      documentHasUnsubscribe: serializedDocument.includes(
        "{{unsubscribe_url}}"
      ),
      format: parsed.format,
      htmlHasFirstName: parsed.html.includes("{{first_name}}"),
      htmlHasUnsubscribe: parsed.html.includes("{{unsubscribe_url}}"),
      subjectHasCompanyName:
        parsed.subject?.includes(organization.name) ?? false,
      subjectHasCompanyTag:
        parsed.subject?.includes("{{company_name}}") ?? false,
      subjectHasFirstName: parsed.subject?.includes("{{first_name}}") ?? false,
      textHasFirstName: parsed.text?.includes("{{first_name}}") ?? false,
    }).toStrictEqual({
      documentHasCompanyTag: false,
      documentHasFirstName: true,
      documentHasUnsubscribe: true,
      format: "visual",
      htmlHasFirstName: true,
      htmlHasUnsubscribe: true,
      subjectHasCompanyName: true,
      subjectHasCompanyTag: false,
      subjectHasFirstName: true,
      textHasFirstName: true,
    });
  });
});

describe("TemplatesPage starter browser", () => {
  beforeEach(() => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );
  });

  it("shows a calm empty state with equal New template and Browse starters actions", async () => {
    server.use(http.get(TEMPLATES_URL, () => HttpResponse.json(EMPTY_PAGE)));

    renderWithOrganizations(
      <TemplatesPage
        onSearch={vi.fn<(next: TemplateSearch) => void>()}
        organization={organization}
        search={{}}
      />
    );

    await expect(screen.findByText("No templates yet")).resolves.toBeTruthy();
    expect(
      screen.getByText(/campaigns and transactional emails/iu)
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "New template" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Browse starters" })
    ).toBeTruthy();
  });

  it("shows Browse starters next to New template when templates exist", async () => {
    server.use(
      http.get(TEMPLATES_URL, () => HttpResponse.json(ONE_TEMPLATE_PAGE))
    );

    renderWithOrganizations(
      <TemplatesPage
        onSearch={vi.fn<(next: TemplateSearch) => void>()}
        organization={organization}
        search={{}}
      />
    );

    await expect(screen.findByText("Weekly Dispatch")).resolves.toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Browse starters" })
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "New template" })).toBeTruthy();
  });

  it("opens directly to Verify email for ?starters=transactional, previews safely, and saves merge tags", async () => {
    let postedBody: unknown;

    server.use(
      http.get(TEMPLATES_URL, () => HttpResponse.json(EMPTY_PAGE)),
      http.post(TEMPLATES_URL, async ({ request }) => {
        postedBody = await request.json();

        return HttpResponse.json(
          {
            createdAt: "2026-12-05T10:00:00.000Z",
            document: {},
            format: "visual",
            html: "<p>Saved</p>",
            id: CREATED_ID,
            mjml: null,
            name: "Verify email",
            subject: "Confirm your email address for Acme Newsletter",
            text: "Saved",
            updatedAt: "2026-12-05T10:00:00.000Z",
          },
          { status: 201 }
        );
      })
    );

    renderWithOrganizations(
      <TemplatesPage
        onSearch={vi.fn<(next: TemplateSearch) => void>()}
        organization={organization}
        search={{ starters: "transactional" }}
      />
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Starter templates",
    });

    await within(dialog).findByRole("heading", { name: "Verify email" });

    const picker = within(dialog).getByLabelText<HTMLSelectElement>(
      "Choose a starter template"
    );

    const options = within(picker).getAllByRole("option");

    expect({
      hasMiddotInOptions: options.some((option) =>
        (option.textContent ?? "").includes("·")
      ),
      optionCount: options.length,
      pickerValue: picker.value,
    }).toStrictEqual({
      hasMiddotInOptions: false,
      optionCount: STARTER_EMAILS.length,
      pickerValue: "verify-email",
    });

    const iframe = await within(dialog).findByTitle("Preview of the email");
    const sandbox = iframe.getAttribute("sandbox") ?? "";
    const srcdoc = iframe.getAttribute("srcdoc") ?? "";

    const phoneToggle = within(dialog).getByRole("button", { name: "Phone" });
    fireEvent.click(phoneToggle);

    expect({
      allowsScripts: sandbox.includes("allow-scripts"),
      phonePressed: phoneToggle.getAttribute("aria-pressed"),
      previewHasOrgName: srcdoc.includes(organization.name),
      previewHasRawVerifyTag: srcdoc.includes("{{verify_url}}"),
    }).toStrictEqual({
      allowsScripts: false,
      phonePressed: "true",
      previewHasOrgName: true,
      previewHasRawVerifyTag: false,
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Use this template" })
    );

    await vi.waitFor(() => {
      expect(postedBody).toBeDefined();
    });

    const parsed = Schema.decodeUnknownSync(TemplateDraft)(postedBody);

    expect({
      docHasVerifyTag: JSON.stringify(parsed.document).includes(
        "{{verify_url}}"
      ),
      format: parsed.format,
      htmlHasSampleUrl: parsed.html.includes(
        "https://app.kestrel.example/verify"
      ),
      htmlHasVerifyTag: parsed.html.includes("{{verify_url}}"),
      name: parsed.name,
      subject: parsed.subject,
    }).toStrictEqual({
      docHasVerifyTag: true,
      format: "visual",
      htmlHasSampleUrl: false,
      htmlHasVerifyTag: true,
      name: "Verify email",
      subject: "Confirm your email address for Acme Newsletter",
    });
  });

  it("keeps the starter browser open and displays an alert when template creation fails", async () => {
    server.use(
      http.get(TEMPLATES_URL, () => HttpResponse.json(EMPTY_PAGE)),
      http.post(TEMPLATES_URL, () => new HttpResponse(null, { status: 500 }))
    );

    renderWithOrganizations(
      <TemplatesPage
        onSearch={vi.fn<(next: TemplateSearch) => void>()}
        organization={organization}
        search={{ starters: 1 }}
      />
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Starter templates",
    });

    await within(dialog).findByTitle("Preview of the email");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Use this template" })
    );

    await expect(within(dialog).findByRole("alert")).resolves.toBeTruthy();
    expect(
      screen.getByRole("dialog", { name: "Starter templates" })
    ).toBeTruthy();
  });
});
