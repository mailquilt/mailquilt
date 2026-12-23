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
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

const EMPTY_SEARCH: TemplateSearch = {};

const HarnessTemplatesPage = ({
  initialSearch = EMPTY_SEARCH,
  onSearch = vi.fn<(next: TemplateSearch) => void>(),
}: {
  readonly initialSearch?: TemplateSearch;
  readonly onSearch?: (next: TemplateSearch) => void;
}) => {
  const [search, setSearch] = useState<TemplateSearch>(initialSearch);

  return (
    <>
      <button
        onClick={() => setSearch({ starters: "transactional" })}
        type="button"
      >
        Simulate transactional link
      </button>
      <TemplatesPage
        onSearch={(next) => {
          onSearch(next);
          setSearch(next);
        }}
        organization={organization}
        search={search}
      />
    </>
  );
};

describe("TemplatesPage starter browser", () => {
  beforeEach(() => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );
  });

  afterEach(() => {
    window.happyDOM?.setViewport({ height: 768, width: 1024 });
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

  it("opens directly to Verify email for ?starters=transactional on desktop rail, previews safely, and saves merge tags", async () => {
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

    const nav = within(dialog).getByRole("navigation", {
      name: "Starter templates",
    });

    const railButtons = within(nav).getAllByRole("button");

    const activeButton = within(nav).getByRole("button", {
      name: "Verify email",
    });

    expect({
      activeCurrent: activeButton.getAttribute("aria-current"),
      hasMiddotInRail: railButtons.some((button) =>
        (button.textContent ?? "").includes("·")
      ),
      hasPicker: within(dialog).queryByLabelText("Choose a starter template"),
      railCount: railButtons.length,
    }).toStrictEqual({
      activeCurrent: "true",
      hasMiddotInRail: false,
      hasPicker: null,
      railCount: STARTER_EMAILS.length,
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
    const parsedDoc = new DOMParser().parseFromString(parsed.html, "text/html");

    const linkHrefs = [...parsedDoc.querySelectorAll("a")].map((link) =>
      link.getAttribute("href")
    );

    expect(linkHrefs).toContain("{{verify_url}}");
    expect(linkHrefs).not.toContain("https://app.kestrel.example/verify");
    expect({
      docHasVerifyTag: JSON.stringify(parsed.document).includes(
        "{{verify_url}}"
      ),
      format: parsed.format,
      htmlHasVerifyTag: parsed.html.includes("{{verify_url}}"),
      name: parsed.name,
      subject: parsed.subject,
    }).toStrictEqual({
      docHasVerifyTag: true,
      format: "visual",
      htmlHasVerifyTag: true,
      name: "Verify email",
      subject: "Confirm your email address for Acme Newsletter",
    });
  });

  it("mounts only the select picker on tablet widths and focuses it when opened", async () => {
    window.happyDOM?.setViewport({ height: 1024, width: 768 });
    server.use(http.get(TEMPLATES_URL, () => HttpResponse.json(EMPTY_PAGE)));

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
      hasRail: within(dialog).queryByRole("navigation", {
        name: "Starter templates",
      }),
      optionCount: options.length,
      pickerValue: picker.value,
    }).toStrictEqual({
      hasMiddotInOptions: false,
      hasRail: null,
      optionCount: STARTER_EMAILS.length,
      pickerValue: "verify-email",
    });

    await vi.waitFor(() => {
      expect(document.activeElement).toBe(picker);
    });
  });

  it("keeps focus on the action button while busy and after creation fails", async () => {
    const postGate = Promise.withResolvers<boolean>();

    server.use(
      http.get(TEMPLATES_URL, () => HttpResponse.json(EMPTY_PAGE)),
      http.post(TEMPLATES_URL, async () => {
        await postGate.promise;

        return new HttpResponse(null, { status: 500 });
      })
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

    const useButton = within(dialog).getByRole("button", {
      name: "Use this template",
    });

    useButton.focus();
    fireEvent.click(useButton);

    await vi.waitFor(() => {
      expect(useButton.textContent).toBe("Creating template…");
    });

    expect({
      activeIsButton: document.activeElement === useButton,
      ariaBusy: useButton.getAttribute("aria-busy"),
      ariaDisabled: useButton.getAttribute("aria-disabled"),
      nativeDisabled: useButton.hasAttribute("disabled"),
      spinnerNodes: within(useButton).queryAllByRole("status").length,
    }).toStrictEqual({
      activeIsButton: true,
      ariaBusy: "true",
      ariaDisabled: "true",
      nativeDisabled: false,
      spinnerNodes: 0,
    });

    postGate.resolve(true);

    await expect(within(dialog).findByRole("alert")).resolves.toBeTruthy();

    expect({
      activeIsButton: document.activeElement === useButton,
      ariaBusy: useButton.getAttribute("aria-busy"),
      ariaDisabled: useButton.getAttribute("aria-disabled"),
      label: useButton.textContent,
      nativeDisabled: useButton.hasAttribute("disabled"),
    }).toStrictEqual({
      activeIsButton: true,
      ariaBusy: "false",
      ariaDisabled: null,
      label: "Use this template",
      nativeDisabled: false,
    });
  });

  it("opens the starter browser after first-load templates resolve and avoids extra refetches", async () => {
    const getGate = Promise.withResolvers<boolean>();
    const searchUpdated = Promise.withResolvers<TemplateSearch>();
    let getCount = 0;

    server.use(
      http.get(TEMPLATES_URL, async () => {
        getCount += 1;
        await getGate.promise;

        return HttpResponse.json(ONE_TEMPLATE_PAGE);
      })
    );

    renderWithOrganizations(
      <HarnessTemplatesPage
        initialSearch={{ starters: "transactional" }}
        onSearch={(next) => searchUpdated.resolve(next)}
      />
    );

    await expect(screen.findByText("Loading templates")).resolves.toBeTruthy();
    expect(
      screen.queryByRole("dialog", { name: "Starter templates" })
    ).toBeNull();

    getGate.resolve(true);

    const dialog = await screen.findByRole("dialog", {
      name: "Starter templates",
    });

    await within(dialog).findByRole("heading", { name: "Verify email" });

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await expect(searchUpdated.promise).resolves.toStrictEqual({});
    expect(getCount).toBe(1);
  });

  it("pre-selects Verify email when navigating to ?starters=transactional on an already-mounted page", async () => {
    let getCount = 0;

    server.use(
      http.get(TEMPLATES_URL, () => {
        getCount += 1;

        return HttpResponse.json(ONE_TEMPLATE_PAGE);
      })
    );

    renderWithOrganizations(<HarnessTemplatesPage initialSearch={{}} />);

    await expect(screen.findByText("Weekly Dispatch")).resolves.toBeTruthy();
    expect(getCount).toBe(1);

    fireEvent.click(
      screen.getByRole("button", { name: "Simulate transactional link" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Starter templates",
    });

    await within(dialog).findByRole("heading", { name: "Verify email" });
    expect(getCount).toBe(1);
  });

  it("filters starter templates in the desktop rail, consumes Escape to clear before closing, and restores focus on Clear filter", async () => {
    server.use(http.get(TEMPLATES_URL, () => HttpResponse.json(EMPTY_PAGE)));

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

    const filterInput = within(dialog).getByRole("textbox", {
      name: "Filter starter templates",
    });

    fireEvent.change(filterInput, {
      target: { value: "Subscription receipt" },
    });

    const nav = within(dialog).getByRole("navigation", {
      name: "Starter templates",
    });

    const receiptButton = within(nav).getByRole("button", {
      name: "Subscription receipt",
    });

    expect({
      countLabel: within(dialog).queryByText(`1/${STARTER_EMAILS.length}`),
      filteredButtons: within(nav).getAllByRole("button").length,
    }).toStrictEqual({
      countLabel: expect.anything(),
      filteredButtons: 1,
    });

    fireEvent.click(receiptButton);
    await within(dialog).findByRole("heading", {
      name: "Subscription receipt",
    });

    fireEvent.keyDown(filterInput, { key: "Escape" });

    expect({
      dialogOpen:
        screen.queryByRole("dialog", { name: "Starter templates" }) !== null,
      queryAfterEscape:
        filterInput instanceof HTMLInputElement ? filterInput.value : null,
    }).toStrictEqual({
      dialogOpen: true,
      queryAfterEscape: "",
    });

    fireEvent.change(filterInput, { target: { value: "zzzz-no-match" } });

    expect(
      within(dialog).getByText("No templates match “zzzz-no-match”.")
    ).toBeTruthy();

    fireEvent.click(within(nav).getByRole("button", { name: "Clear filter" }));

    expect({
      focusedFilter: document.activeElement === filterInput,
      restoredCount: within(nav).getAllByRole("button").length,
    }).toStrictEqual({
      focusedFilter: true,
      restoredCount: STARTER_EMAILS.length,
    });
  });
});
