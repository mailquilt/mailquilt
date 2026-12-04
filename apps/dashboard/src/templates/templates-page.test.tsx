import {
  ImageIdSchema,
  MAX_IMAGE_BYTES,
  Organization,
  TemplateDraft,
  TemplateIdSchema,
} from "@repo/domain";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { NewCampaignPage } from "../campaigns/campaign-form-pages.tsx";
import { ready } from "../campaigns/test-campaigns.ts";
import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { NewTemplatePage } from "./template-editor-page.tsx";
import { uploadEditorImage } from "./templates-api.ts";
import { TemplatesPage } from "./templates-page.tsx";

const api = setupServer();
const organization = Schema.decodeUnknownSync(Organization)(ACME);
const decodeDraft = Schema.decodeUnknownSync(TemplateDraft);

const TEMPLATES_URL = `*/api/organizations/${ACME.id}/templates`;
const IMAGES_URL = `*/api/organizations/${ACME.id}/images`;
const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");
const IMAGE_ID = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02q");

const VISUAL_SUMMARY = {
  createdAt: "2026-12-04T10:00:00.000Z",
  format: "visual",
  id: TEMPLATE_ID,
  name: "Spring Roast Dispatch",
  subject: "Spring roast is here",
  updatedAt: "2026-12-04T12:00:00.000Z",
};

const HTML_TEMPLATE = {
  ...VISUAL_SUMMARY,
  document: null,
  format: "html",
  html: "<p>Copied template HTML</p>",
  mjml: null,
  text: "Copied template HTML",
};

const organizationsHandler = http.get("*/api/organizations", () =>
  HttpResponse.json([ACME])
);

describe("templates dashboard UI", () => {
  beforeAll(() => api.listen({ onUnhandledFrame: "error" }));
  afterEach(() => {
    cleanup();
    api.resetHandlers();
  });

  afterAll(() => api.close());

  it("shows empty state and links to create a new template", async () => {
    api.use(
      organizationsHandler,
      http.get(TEMPLATES_URL, () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: [],
          total: 0,
        })
      )
    );

    renderWithOrganizations(
      <TemplatesPage
        onSearch={vi.fn<() => void>()}
        organization={organization}
        search={{}}
      />
    );

    await expect(
      screen.findByRole("heading", { name: "No templates yet" })
    ).resolves.toBeDefined();
    expect(
      screen
        .getAllByRole("link", { name: "New template" })[0]
        ?.getAttribute("href")
    ).toBe("/templates/new");
  });

  it("lists templates with format badges, Use in campaign link, and deletes a template after confirmation", async () => {
    let deleted = false;
    api.use(
      organizationsHandler,
      http.get(TEMPLATES_URL, () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: deleted ? [] : [VISUAL_SUMMARY],
          total: deleted ? 0 : 1,
        })
      ),
      http.delete(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () => {
        deleted = true;

        return new HttpResponse(null, { status: 204 });
      })
    );

    renderWithOrganizations(
      <TemplatesPage
        onSearch={vi.fn<() => void>()}
        organization={organization}
        search={{}}
      />
    );

    const nameCell = await screen.findByText("Spring Roast Dispatch");
    const row = nameCell.closest("tr");

    if (row === null) {
      throw new Error("Expected template row to be present");
    }

    expect(within(row).getByText("Visual")).toBeDefined();
    expect(
      within(row)
        .getByRole("link", { name: "Use in campaign" })
        .getAttribute("href")
    ).toBe(`/campaigns/new?templateId=${TEMPLATE_ID}`);

    fireEvent.click(within(row).getByRole("button", { name: "Delete" }));

    const confirm = await screen.findByRole("button", {
      name: "Delete template",
    });

    fireEvent.click(confirm);

    await expect(
      screen.findByRole("heading", { name: "No templates yet" })
    ).resolves.toBeDefined();
    expect(deleted).toBeTruthy();
  });

  it("creates a raw HTML template from the template editor", async () => {
    let submitted: typeof TemplateDraft.Type | null = null;

    api.use(
      organizationsHandler,
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.post(TEMPLATES_URL, async ({ request }) => {
        submitted = decodeDraft(await request.json());

        return HttpResponse.json(HTML_TEMPLATE, { status: 201 });
      })
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "HTML" }));
    fireEvent.change(screen.getByLabelText("Template name"), {
      target: { value: "Plain Founder Note" },
    });
    fireEvent.change(screen.getByLabelText("Default subject (optional)"), {
      target: { value: "Quick note" },
    });
    fireEvent.change(screen.getByLabelText("HTML source"), {
      target: { value: "<p>Hello HTML</p>" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Save template" }));

    await expect.poll(() => submitted).not.toBeNull();
    expect(submitted).toMatchObject({
      format: "html",
      html: "<p>Hello HTML</p>",
      name: "Plain Founder Note",
      subject: "Quick note",
    });
  });

  it("pre-fills a new Campaign form with a copy of the selected Template's HTML and subject", async () => {
    api.use(
      organizationsHandler,
      ...ready(),
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json(HTML_TEMPLATE)
      )
    );

    renderWithOrganizations(
      <NewCampaignPage organization={organization} templateId={TEMPLATE_ID} />
    );

    await expect(
      screen.findByText("Starting from “Spring Roast Dispatch”")
    ).resolves.toBeDefined();
    expect(screen.getByLabelText<HTMLInputElement>("Subject").value).toBe(
      "Spring roast is here"
    );
    expect(
      screen.getByPlaceholderText<HTMLTextAreaElement>("<!doctype html>").value
    ).toBe("<p>Copied template HTML</p>");
  });

  it("shows a missing-template state when creating a Campaign from a deleted Template", async () => {
    api.use(
      organizationsHandler,
      ...ready(),
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json({ _tag: "TemplateNotFound" }, { status: 404 })
      )
    );

    renderWithOrganizations(
      <NewCampaignPage organization={organization} templateId={TEMPLATE_ID} />
    );

    await expect(
      screen.findByRole("heading", { name: "Template not found" })
    ).resolves.toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "Choose a template" })
        .getAttribute("href")
    ).toBe("/templates");
    expect(
      screen
        .getByRole("link", { name: "Start blank campaign" })
        .getAttribute("href")
    ).toBe("/campaigns/new");
  });

  it("uploads an editor image through the typed client and returns its hosted URL", async () => {
    let seenFilename: string | null = null;
    let seenBytes = 0;

    api.use(
      http.post(IMAGES_URL, async ({ request }) => {
        seenFilename = new URL(request.url).searchParams.get("filename");
        const body = await request.arrayBuffer();
        seenBytes = body.byteLength;

        return HttpResponse.json(
          {
            byteSize: seenBytes,
            contentType: "image/png",
            createdAt: "2026-12-04T10:00:00.000Z",
            filename: "hero.png",
            id: IMAGE_ID,
            url: `https://mail.example.com/images/${ACME.id}/${IMAGE_ID}`,
          },
          { status: 201 }
        );
      })
    );

    const file = new File(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
      "hero.png",
      { type: "image/png" }
    );

    const result = await uploadEditorImage(organization.id, file);

    expect(seenFilename).toBe("hero.png");
    expect(seenBytes).toBe(8);
    expect(result).toStrictEqual({
      url: `https://mail.example.com/images/${ACME.id}/${IMAGE_ID}`,
    });
  });

  it("omits empty filenames and fails fast before uploading oversized files", async () => {
    let seenHasFilename: boolean | null = null;

    api.use(
      http.post(IMAGES_URL, async ({ request }) => {
        await request.arrayBuffer();
        seenHasFilename = new URL(request.url).searchParams.has("filename");

        return HttpResponse.json(
          {
            byteSize: 4,
            contentType: "image/png",
            createdAt: "2026-12-04T10:00:00.000Z",
            filename: "image.png",
            id: IMAGE_ID,
            url: `https://mail.example.com/images/${ACME.id}/${IMAGE_ID}`,
          },
          { status: 201 }
        );
      })
    );

    const unnamed = new File([new Uint8Array([1, 2, 3, 4])], "   ", {
      type: "image/png",
    });

    await uploadEditorImage(organization.id, unnamed);
    expect(seenHasFilename).toBeFalsy();

    const oversized = new File(
      [new Uint8Array(MAX_IMAGE_BYTES + 1)],
      "huge.png",
      { type: "image/png" }
    );

    await expect(uploadEditorImage(organization.id, oversized)).rejects.toThrow(
      "Image exceeds the 5 MB limit."
    );
  });

  it("surfaces clear error messages when the API rejects an image or storage is unavailable", async () => {
    api.use(
      http.post(IMAGES_URL, async ({ request }) => {
        await request.arrayBuffer();

        return HttpResponse.json(
          {
            _tag: "InvalidImageFile",
            detail:
              "Unsupported file type. Only PNG, JPEG, GIF, and WebP images are allowed.",
          },
          { status: 422 }
        );
      })
    );

    const svg = new File(["<svg></svg>"], "icon.svg", {
      type: "image/svg+xml",
    });

    await expect(uploadEditorImage(organization.id, svg)).rejects.toThrow(
      "Unsupported file type. Only PNG, JPEG, GIF, and WebP images are allowed."
    );

    api.use(
      http.post(IMAGES_URL, async ({ request }) => {
        await request.arrayBuffer();

        return HttpResponse.json(
          {
            _tag: "StorageUnavailable",
            detail: "S3 PUT returned HTTP 503.",
          },
          { status: 503 }
        );
      })
    );

    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "a.png", {
      type: "image/png",
    });

    await expect(uploadEditorImage(organization.id, png)).rejects.toThrow(
      "Image storage isn’t available right now. Ask your instance admin to check object storage settings."
    );
  });
});
