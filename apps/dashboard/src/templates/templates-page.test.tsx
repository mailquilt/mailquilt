import { createEmail, richText } from "@mailquilt/core";
import type { MailquiltEditor } from "@mailquilt/editor";
import {
  ContactFieldIdSchema,
  ImageIdSchema,
  MAX_IMAGE_BYTES,
  MAX_TEMPLATE_CONTENT_BYTES,
  Organization,
  TemplateDraft,
  TemplateIdSchema,
} from "@repo/domain";
import type { TemplateId } from "@repo/domain";
import { focusManager, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { authClient } from "../auth/auth-client.ts";
import { NewCampaignPage } from "../campaigns/campaign-form-pages.tsx";
import { ready } from "../campaigns/test-campaigns.ts";
import {
  ACME,
  BOLT,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import {
  checkTemplateContentBudget,
  EditTemplatePage,
  NewTemplatePage,
} from "./template-editor-page.tsx";
import type { TemplateSearch } from "./template-search.ts";
import {
  allTemplatesKey,
  listEditorImages,
  uploadEditorImage,
  useCreateTemplate,
  useDeleteTemplate,
  useUpdateTemplate,
} from "./templates-api.ts";
import { TemplatesPage } from "./templates-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);
const boltOrganization = Schema.decodeUnknownSync(Organization)(BOLT);
const decodeDraft = Schema.decodeUnknownSync(TemplateDraft);

const TEMPLATES_URL = `*/api/organizations/${ACME.id}/templates`;
const BOLT_TEMPLATES_URL = `*/api/organizations/${BOLT.id}/templates`;
const CONTACTS_URL = `*/api/organizations/${ACME.id}/contacts`;
const IMAGES_URL = `*/api/organizations/${ACME.id}/images`;
const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");

const SECOND_TEMPLATE_ID = TemplateIdSchema.make(
  "tpl_01h455vb4pex5vsknk084sn02r"
);

const IMAGE_ID = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02q");
const SECOND_IMAGE_ID = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02r");

const CONTACT_FIELD_ID = ContactFieldIdSchema.make(
  "fld_01h455vb4pex5vsknk084sn02q"
);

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

const SECOND_HTML_TEMPLATE = {
  ...HTML_TEMPLATE,
  html: "<p>Second template HTML</p>",
  id: SECOND_TEMPLATE_ID,
  name: "Autumn Roast Dispatch",
  subject: "Autumn roast is here",
  text: "Second template HTML",
};

const organizationsHandler = http.get("*/api/organizations", () =>
  HttpResponse.json([ACME, BOLT])
);

const instanceStatusHandler = (imageUploadsEnabled = true) =>
  http.get("*/api/instance", () =>
    HttpResponse.json({
      hosted: false,
      imageUploadsEnabled,
      magicLinkEnabled: false,
      setUp: true,
      signUp: "invite-only",
      socialProviders: { github: false, google: false },
      publicPagesOrigin: null,
      telemetryEnvDisabled: false,
      trackingCnameTarget: null,
      turnstileSiteKey: null,
    })
  );

const readEditorValues = () => ({
  html: screen.getByLabelText<HTMLTextAreaElement>("HTML source").value,
  name: screen.getByLabelText<HTMLInputElement>("Template name").value,
  subject: screen.getByLabelText<HTMLInputElement>("Default subject (optional)")
    .value,
});

const PagingTemplates = () => {
  const [search, setSearch] = useState<TemplateSearch>({});

  return (
    <TemplatesPage
      onSearch={setSearch}
      organization={organization}
      search={search}
    />
  );
};

const SwitchableEditTemplate = () => {
  const [target, setTarget] = useState<{
    readonly organization: typeof organization;
    readonly templateId: TemplateId;
  }>({
    organization,
    templateId: TEMPLATE_ID,
  });

  return (
    <>
      <button
        onClick={() =>
          setTarget({
            organization,
            templateId: SECOND_TEMPLATE_ID,
          })
        }
        type="button"
      >
        Switch template
      </button>
      <button
        onClick={() =>
          setTarget({
            organization: boltOrganization,
            templateId: SECOND_TEMPLATE_ID,
          })
        }
        type="button"
      >
        Switch organization
      </button>
      <EditTemplatePage
        organization={target.organization}
        templateId={target.templateId}
      />
    </>
  );
};

const readBudgetIndicator = () => {
  const el = screen.getByText(/^\d+\.\d \/ 60 KB$/u);

  return {
    kb: Number((el.textContent ?? "").split(" ")[0] ?? "0"),
    title: el.getAttribute("title"),
  };
};

describe("templates dashboard UI", () => {
  beforeEach(() => {
    server.use(
      http.get(`*/api/organizations/:organizationId/contacts`, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      )
    );
  });

  it("returns PageAreaLoading without rendering PageHeader during initial load", async () => {
    const requested = Deferred.makeUnsafe<boolean>();
    const release = Deferred.makeUnsafe<boolean>();

    server.use(
      organizationsHandler,
      http.get(TEMPLATES_URL, async () => {
        Deferred.doneUnsafe(requested, Effect.succeed(true));
        await Effect.runPromise(Deferred.await(release));

        return HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: [],
          total: 0,
        });
      })
    );

    renderWithOrganizations(
      <TemplatesPage
        onSearch={vi.fn<() => void>()}
        organization={organization}
        search={{}}
      />
    );

    await Effect.runPromise(Deferred.await(requested));

    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Loading templates");

    Deferred.doneUnsafe(release, Effect.succeed(true));

    await expect(
      screen.findByRole("heading", { level: 2, name: "No templates yet" })
    ).resolves.toBeDefined();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("shows empty state and links to create a new template", async () => {
    server.use(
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
      screen.getByRole("link", { name: "New template" }).getAttribute("href")
    ).toBe("/templates/new");
  });

  it("lists templates with format badges, Use in campaign link, and deletes a template after confirmation", async () => {
    let deleted = false;
    server.use(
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
        .getByRole("link", { name: "Use Spring Roast Dispatch in campaign" })
        .getAttribute("href")
    ).toBe(`/campaigns/new?templateId=${TEMPLATE_ID}`);

    fireEvent.click(
      within(row).getByRole("button", {
        name: "More for Spring Roast Dispatch",
      })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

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

    server.use(
      organizationsHandler,
      instanceStatusHandler(),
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

    await expect(
      screen.findByText(`Saved “${HTML_TEMPLATE.name}”.`)
    ).resolves.toBeDefined();
    expect(submitted).toMatchObject({
      format: "html",
      html: "<p>Hello HTML</p>",
      name: "Plain Founder Note",
      subject: "Quick note",
    });
  });

  it("pre-fills a new Campaign form with a copy of the selected Template's HTML and subject", async () => {
    server.use(
      organizationsHandler,
      ...ready(),
      http.get(CONTACTS_URL, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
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
      screen.getByRole("tab", { name: "Preview" }).getAttribute("aria-selected")
    ).toBe("true");
    expect(
      screen.getByTitle("Preview of the email").getAttribute("srcdoc")
    ).toContain("<p>Copied template HTML</p>");

    fireEvent.click(screen.getByRole("tab", { name: "HTML" }));
    expect(
      screen.getByPlaceholderText<HTMLTextAreaElement>("<!doctype html>").value
    ).toBe("<p>Copied template HTML</p>");
  });

  it("shows a missing-template state when creating a Campaign from a deleted Template", async () => {
    server.use(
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

    server.use(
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

    server.use(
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
    server.use(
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

    server.use(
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

  it("notifies the session signal when uploadEditorImage receives SignInRequired", async () => {
    let notified = false;

    const unsubscribe = authClient.$store.atoms.$sessionSignal?.listen(() => {
      notified = true;
    });

    server.use(
      http.post(IMAGES_URL, async ({ request }) => {
        await request.arrayBuffer();

        return HttpResponse.json({ _tag: "SignInRequired" }, { status: 401 });
      })
    );

    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "a.png", {
      type: "image/png",
    });

    await expect(uploadEditorImage(organization.id, png)).rejects.toThrow(
      "Your session expired. Sign in again to upload images."
    );
    expect(notified).toBeTruthy();
    unsubscribe?.();
  });

  it("refuses to overwrite a visual template with a blank document when its stored document is unreadable", async () => {
    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json({
          createdAt: "2026-12-04T10:00:00.000Z",
          document: null,
          format: "visual",
          html: "<p>Saved content</p>",
          id: TEMPLATE_ID,
          mjml: null,
          name: "Broken visual",
          subject: null,
          text: "Saved content",
          updatedAt: "2026-12-04T10:00:00.000Z",
        })
      ),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    await expect(
      screen.findByRole("heading", { name: "Template couldn’t be opened" })
    ).resolves.toBeDefined();
    expect(screen.queryByRole("button", { name: "Save template" })).toBeNull();
  });

  it("validates template name length on save without showing an MJML compile error banner", async () => {
    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "MJML" }));
    fireEvent.change(screen.getByLabelText("Template name"), {
      target: { value: "a".repeat(101) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));

    await expect(
      screen.findByText("Use at most 100 characters.")
    ).resolves.toBeDefined();
    expect(screen.queryByText("MJML didn’t compile")).toBeNull();
    expect(
      screen.getByRole("heading", { level: 1, name: "New template" })
    ).toBeDefined();
  });

  it("keeps loaded templates visible when a background refetch fails", async () => {
    let requests = 0;

    server.use(
      organizationsHandler,
      http.get(TEMPLATES_URL, () => {
        requests += 1;

        if (requests > 1) {
          return HttpResponse.json({ message: "Unavailable" }, { status: 503 });
        }

        return HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: [{ ...VISUAL_SUMMARY, name: "Weekly digest" }],
          total: 1,
        });
      })
    );

    const queryClient = createTestQueryClient();

    renderWithOrganizations(
      <TemplatesPage
        onSearch={() => {}}
        organization={organization}
        search={{}}
      />,
      { queryClient }
    );

    await expect(screen.findByText("Weekly digest")).resolves.toBeDefined();

    await queryClient.invalidateQueries({ refetchType: "none" });
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await vi.waitUntil(() => requests >= 2);
    expect(screen.getByText("Weekly digest")).toBeDefined();
    expect(screen.queryByText("Your templates didn’t load")).toBeNull();
  });

  it("keeps explicit row and cell roles on TemplatesPage table rows for phone Safari/VoiceOver semantics", async () => {
    server.use(
      organizationsHandler,
      http.get(TEMPLATES_URL, () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: [VISUAL_SUMMARY],
          total: 1,
        })
      )
    );

    renderWithOrganizations(
      <TemplatesPage
        onSearch={() => {}}
        organization={organization}
        search={{}}
      />
    );

    const nameCell = await screen.findByText("Spring Roast Dispatch");
    const row = nameCell.closest("tr");

    expect(row?.getAttribute("role")).toBe("row");
    expect(row?.querySelectorAll('td[role="cell"]').length).toBe(5);
  });

  it("edits and saves an existing HTML template through EditTemplatePage", async () => {
    const saved = Deferred.makeUnsafe<typeof TemplateDraft.Type>();

    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json(HTML_TEMPLATE)
      ),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.put(`${TEMPLATES_URL}/${TEMPLATE_ID}`, async ({ request }) => {
        Deferred.doneUnsafe(
          saved,
          Effect.succeed(decodeDraft(await request.json()))
        );

        return HttpResponse.json({
          ...HTML_TEMPLATE,
          html: "<p>Updated template HTML</p>",
          name: "Updated Dispatch",
          subject: "Updated subject",
        });
      })
    );

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    const nameInput = await screen.findByDisplayValue(HTML_TEMPLATE.name);

    fireEvent.change(nameInput, { target: { value: "Updated Dispatch" } });
    fireEvent.change(screen.getByLabelText("Default subject (optional)"), {
      target: { value: "Updated subject" },
    });
    fireEvent.change(screen.getByLabelText("HTML source"), {
      target: { value: "<p>Updated template HTML</p>" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));

    await expect(
      Effect.runPromise(Deferred.await(saved))
    ).resolves.toMatchObject({
      format: "html",
      html: "<p>Updated template HTML</p>",
      name: "Updated Dispatch",
      subject: "Updated subject",
    });
  });

  it("keeps unsaved Template edits across window-focus refetches and surfaces TemplateNotFound on save", async () => {
    let getRequests = 0;

    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () => {
        getRequests += 1;

        if (getRequests === 2) {
          return HttpResponse.json({
            ...HTML_TEMPLATE,
            html: "<p>Server updated HTML</p>",
            name: "Server Updated Name",
            subject: "Server updated subject",
          });
        }

        if (getRequests >= 3) {
          return HttpResponse.json(
            { _tag: "TemplateNotFound" },
            { status: 404 }
          );
        }

        return HttpResponse.json(HTML_TEMPLATE);
      }),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.put(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json({ _tag: "TemplateNotFound" }, { status: 404 })
      )
    );

    const queryClient = createTestQueryClient();

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />,
      { queryClient }
    );

    const nameInput = await screen.findByDisplayValue(HTML_TEMPLATE.name);

    fireEvent.change(nameInput, { target: { value: "Unsaved Spring Draft" } });
    fireEvent.change(screen.getByLabelText("Default subject (optional)"), {
      target: { value: "Unsaved subject" },
    });
    fireEvent.change(screen.getByLabelText("HTML source"), {
      target: { value: "<p>Unsaved edits</p>" },
    });

    const expectedEdits = {
      html: "<p>Unsaved edits</p>",
      name: "Unsaved Spring Draft",
      subject: "Unsaved subject",
    };

    await queryClient.invalidateQueries({ refetchType: "none" });
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await vi.waitUntil(() => getRequests >= 2);
    expect(readEditorValues()).toStrictEqual(expectedEdits);

    await queryClient.invalidateQueries({ refetchType: "none" });
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await vi.waitUntil(() => getRequests >= 3);
    expect(
      screen.queryByRole("heading", { name: "Template not found" })
    ).toBeNull();
    expect(readEditorValues()).toStrictEqual(expectedEdits);

    fireEvent.click(screen.getByRole("button", { name: "Save template" }));

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "This template was deleted, so it can’t be saved."
    );
    expect(readEditorValues()).toStrictEqual(expectedEdits);
  });

  it("resets the locked Template when switching to another Template or Organization", async () => {
    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json(HTML_TEMPLATE)
      ),
      http.get(`${TEMPLATES_URL}/${SECOND_TEMPLATE_ID}`, () =>
        HttpResponse.json(SECOND_HTML_TEMPLATE)
      ),
      http.get(`${BOLT_TEMPLATES_URL}/${SECOND_TEMPLATE_ID}`, () =>
        HttpResponse.json({ _tag: "TemplateNotFound" }, { status: 404 })
      ),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${BOLT.id}/contact-fields`, () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<SwitchableEditTemplate />);

    const nameInput = await screen.findByDisplayValue(HTML_TEMPLATE.name);

    fireEvent.change(nameInput, { target: { value: "Unsaved first draft" } });

    fireEvent.click(screen.getByRole("button", { name: "Switch template" }));

    await expect(
      screen.findByDisplayValue(SECOND_HTML_TEMPLATE.name)
    ).resolves.toBeDefined();
    expect(
      screen.getByLabelText<HTMLTextAreaElement>("HTML source").value
    ).toBe(SECOND_HTML_TEMPLATE.html);

    fireEvent.click(
      screen.getByRole("button", { name: "Switch organization" })
    );

    await expect(
      screen.findByRole("heading", { name: "Template not found" })
    ).resolves.toBeDefined();
    expect(screen.queryByDisplayValue(SECOND_HTML_TEMPLATE.name)).toBeNull();
  });

  it("keeps LoadFailed mounted and focused without flashing stale rows when retrying a failed next page of Templates", async () => {
    let pageTwoCalls = 0;
    const releaseRetry = Effect.runSync(Deferred.make<undefined>());

    server.use(
      organizationsHandler,
      http.get(TEMPLATES_URL, async ({ request }) => {
        const after = new URL(request.url).searchParams.get("after");

        if (after === null) {
          return HttpResponse.json({
            next: TEMPLATE_ID,
            previous: null,
            start: 0,
            templates: [VISUAL_SUMMARY],
            total: 2,
          });
        }

        pageTwoCalls += 1;

        if (pageTwoCalls === 1) {
          return new HttpResponse(null, { status: 503 });
        }

        await Effect.runPromise(Deferred.await(releaseRetry));

        return HttpResponse.json({
          next: null,
          previous: SECOND_TEMPLATE_ID,
          start: 1,
          templates: [
            {
              ...VISUAL_SUMMARY,
              id: SECOND_TEMPLATE_ID,
              name: SECOND_HTML_TEMPLATE.name,
              subject: SECOND_HTML_TEMPLATE.subject,
            },
          ],
          total: 2,
        });
      })
    );

    renderWithOrganizations(<PagingTemplates />);

    await expect(screen.findByText(VISUAL_SUMMARY.name)).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));

    const retry = await screen.findByRole("button", { name: "Try again" });

    expect(screen.queryByText(VISUAL_SUMMARY.name)).toBeNull();

    retry.focus();
    fireEvent.click(retry);

    await expect
      .poll(() => ({
        active: document.activeElement === retry,
        busy: retry.getAttribute("aria-busy"),
        heading: screen.getByRole("heading", { level: 1 }).textContent,
        label: retry.textContent,
        staleRow: screen.queryByText(VISUAL_SUMMARY.name),
      }))
      .toStrictEqual({
        active: true,
        busy: "true",
        heading: "Templates",
        label: "Trying again…",
        staleRow: null,
      });

    Effect.runSync(Deferred.succeed(releaseRetry, undefined));

    await expect(
      screen.findByText(SECOND_HTML_TEMPLATE.name)
    ).resolves.toBeDefined();
  });

  it("keeps LoadFailed mounted and focused while retrying a failed Template load on NewCampaignPage", async () => {
    let calls = 0;
    const releaseRetry = Effect.runSync(Deferred.make<undefined>());

    server.use(
      ...ready(),
      http.get(CONTACTS_URL, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, async () => {
        calls += 1;

        if (calls === 1) {
          return new HttpResponse(null, { status: 503 });
        }

        await Effect.runPromise(Deferred.await(releaseRetry));

        return HttpResponse.json(HTML_TEMPLATE);
      })
    );

    renderWithOrganizations(
      <NewCampaignPage organization={organization} templateId={TEMPLATE_ID} />
    );

    const retry = await screen.findByRole("button", { name: "Try again" });

    retry.focus();
    fireEvent.click(retry);

    await expect
      .poll(() => ({
        active: document.activeElement === retry,
        busy: retry.getAttribute("aria-busy"),
        label: retry.textContent,
        saveButton: screen.queryByRole("button", { name: "Save draft" }),
      }))
      .toStrictEqual({
        active: true,
        busy: "true",
        label: "Trying again…",
        saveButton: null,
      });

    Effect.runSync(Deferred.succeed(releaseRetry, undefined));

    await expect(
      screen.findByText(`Starting from “${HTML_TEMPLATE.name}”`)
    ).resolves.toBeDefined();
  });

  it("keeps a fresher saved Template in cache when an earlier background refetch resolves afterwards", async () => {
    const queryClient = createTestQueryClient();

    const templateCacheKey = [
      "organizations",
      organization.id,
      "templates",
      "one",
      TEMPLATE_ID,
    ] as const;

    const staleGetStarted = Deferred.makeUnsafe<boolean>();
    const releaseStaleGet = Deferred.makeUnsafe<boolean>();
    let gets = 0;

    try {
      server.use(
        organizationsHandler,
        instanceStatusHandler(),
        http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, async () => {
          gets += 1;

          if (gets === 1) {
            return HttpResponse.json(HTML_TEMPLATE);
          }

          Deferred.doneUnsafe(staleGetStarted, Effect.succeed(true));
          await Effect.runPromise(Deferred.await(releaseStaleGet));

          return HttpResponse.json(HTML_TEMPLATE);
        }),
        http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
          HttpResponse.json([])
        ),
        http.put(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
          HttpResponse.json({
            ...HTML_TEMPLATE,
            name: "Updated Dispatch",
          })
        )
      );

      renderWithOrganizations(
        <EditTemplatePage
          organization={organization}
          templateId={TEMPLATE_ID}
        />,
        { queryClient }
      );

      const nameInput = await screen.findByDisplayValue(HTML_TEMPLATE.name);

      const staleRefetch = queryClient.refetchQueries({
        queryKey: templateCacheKey,
      });

      await Effect.runPromise(Deferred.await(staleGetStarted));

      fireEvent.change(nameInput, { target: { value: "Updated Dispatch" } });
      fireEvent.click(screen.getByRole("button", { name: "Save template" }));

      await expect
        .poll(
          () =>
            queryClient.getQueryData<{ readonly name: string }>(
              templateCacheKey
            )?.name
        )
        .toBe("Updated Dispatch");

      Deferred.doneUnsafe(releaseStaleGet, Effect.succeed(true));
      await staleRefetch;

      expect(
        queryClient.getQueryData<{ readonly name: string }>(templateCacheKey)
          ?.name
      ).toBe("Updated Dispatch");
    } finally {
      Deferred.doneUnsafe(releaseStaleGet, Effect.succeed(true));
    }
  });

  it("treats TemplateNotFound as idempotent success on delete while surfacing non-NotFound errors", async () => {
    const queryClient = createTestQueryClient();

    const templateCacheKey = [
      "organizations",
      organization.id,
      "templates",
      "one",
      TEMPLATE_ID,
    ] as const;

    let listCalls = 0;

    server.use(
      organizationsHandler,
      http.get(TEMPLATES_URL, () => {
        listCalls += 1;

        return HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: listCalls === 1 ? [VISUAL_SUMMARY] : [],
          total: listCalls === 1 ? 1 : 0,
        });
      }),
      http.delete(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json({ _tag: "TemplateNotFound" }, { status: 404 })
      )
    );

    queryClient.setQueryData(templateCacheKey, HTML_TEMPLATE);

    renderWithOrganizations(
      <TemplatesPage
        onSearch={vi.fn<() => void>()}
        organization={organization}
        search={{}}
      />,
      { queryClient }
    );

    const nameCell = await screen.findByText("Spring Roast Dispatch");
    const row = nameCell.closest("tr");

    if (row === null) {
      throw new Error("Expected template row to be present");
    }

    fireEvent.click(
      within(row).getByRole("button", {
        name: "More for Spring Roast Dispatch",
      })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Delete template" })
    );

    await expect(
      screen.findByRole("heading", { name: "No templates yet" })
    ).resolves.toBeDefined();
    await expect(
      screen.findByText("Deleted “Spring Roast Dispatch”.")
    ).resolves.toBeDefined();
    expect({
      alert: screen.queryByRole("alert"),
      cached: queryClient.getQueryData(templateCacheKey),
      dialog: screen.queryByRole("alertdialog"),
    }).toStrictEqual({ alert: null, cached: undefined, dialog: null });

    cleanup();

    server.use(
      organizationsHandler,
      http.get(TEMPLATES_URL, () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: [VISUAL_SUMMARY],
          total: 1,
        })
      ),
      http.delete(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json({ _tag: "OrganizationNotFound" }, { status: 404 })
      )
    );

    renderWithOrganizations(
      <TemplatesPage
        onSearch={vi.fn<() => void>()}
        organization={organization}
        search={{}}
      />
    );

    const secondNameCell = await screen.findByText("Spring Roast Dispatch");
    const secondRow = secondNameCell.closest("tr");

    if (secondRow === null) {
      throw new Error("Expected template row to be present");
    }

    fireEvent.click(
      within(secondRow).getByRole("button", {
        name: "More for Spring Roast Dispatch",
      })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Delete template" })
    );

    await expect(screen.findByRole("alert")).resolves.toBeDefined();
    expect(screen.getByRole("alertdialog")).toBeDefined();
  });

  it("lists and searches uploaded images for the editor Media Library with cursor paging", async () => {
    const seenCursors: (string | null)[] = [];

    server.use(
      http.get(IMAGES_URL, ({ request }) => {
        const after = new URL(request.url).searchParams.get("after");
        seenCursors.push(after);

        if (after === null) {
          return HttpResponse.json({
            items: [
              {
                byteSize: 2048,
                contentType: "image/png",
                createdAt: "2026-12-04T10:00:00.000Z",
                filename: "banner.png",
                id: IMAGE_ID,
                url: `https://mail.example.com/images/${ACME.id}/${IMAGE_ID}`,
              },
            ],
            next: IMAGE_ID,
            previous: null,
            start: 0,
            total: 2,
          });
        }

        return HttpResponse.json({
          items: [
            {
              byteSize: 1024,
              contentType: "image/webp",
              createdAt: "2026-12-04T09:00:00.000Z",
              filename: "acme-logo.webp",
              id: SECOND_IMAGE_ID,
              url: `https://mail.example.com/images/${ACME.id}/${SECOND_IMAGE_ID}`,
            },
          ],
          next: null,
          previous: SECOND_IMAGE_ID,
          start: 1,
          total: 2,
        });
      })
    );

    const controller = new AbortController();

    const firstPage = await listEditorImages(organization.id, {
      signal: controller.signal,
    });

    expect(firstPage).toStrictEqual({
      items: [
        {
          id: IMAGE_ID,
          mimeType: "image/png",
          name: "banner.png",
          sizeBytes: 2048,
          thumbnailUrl: `https://mail.example.com/images/${ACME.id}/${IMAGE_ID}`,
          url: `https://mail.example.com/images/${ACME.id}/${IMAGE_ID}`,
        },
      ],
      nextCursor: IMAGE_ID,
    });

    const filtered = await listEditorImages(organization.id, {
      query: "logo",
      signal: controller.signal,
    });

    expect(seenCursors).toStrictEqual([null, null, IMAGE_ID]);
    expect(filtered).toStrictEqual({
      items: [
        {
          id: SECOND_IMAGE_ID,
          mimeType: "image/webp",
          name: "acme-logo.webp",
          sizeBytes: 1024,
          thumbnailUrl: `https://mail.example.com/images/${ACME.id}/${SECOND_IMAGE_ID}`,
          url: `https://mail.example.com/images/${ACME.id}/${SECOND_IMAGE_ID}`,
        },
      ],
      nextCursor: null,
    });
  });

  it("notifies the session signal when listEditorImages receives SignInRequired", async () => {
    let notified = false;

    const unsubscribe = authClient.$store.atoms.$sessionSignal?.listen(() => {
      notified = true;
    });

    server.use(
      http.get(IMAGES_URL, () =>
        HttpResponse.json({ _tag: "SignInRequired" }, { status: 401 })
      )
    );

    const controller = new AbortController();

    await expect(
      listEditorImages(organization.id, { signal: controller.signal })
    ).rejects.toThrow("Your session expired. Sign in again to browse images.");
    expect(notified).toBeTruthy();
    unsubscribe?.();
  });

  it("returns an empty page for an invalid cursor and surfaces RateLimited and aborts", async () => {
    let requests = 0;

    server.use(
      http.get(IMAGES_URL, () => {
        requests += 1;

        return HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 30 },
          { status: 429 }
        );
      })
    );

    const controller = new AbortController();

    const invalid = await listEditorImages(organization.id, {
      cursor: "not-a-valid-image-id",
      signal: controller.signal,
    });

    expect(invalid).toStrictEqual({ items: [], nextCursor: null });
    expect(requests).toBe(0);

    await expect(
      listEditorImages(organization.id, { signal: controller.signal })
    ).rejects.toThrow(
      "Too many requests right now. Wait a moment and try again."
    );

    const aborted = new AbortController();
    aborted.abort(new DOMException("Cancelled", "AbortError"));

    await expect(
      listEditorImages(organization.id, { signal: aborted.signal })
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("flags templates exceeding Mailquilt's 60 KB combined budget in Check Mode", () => {
    const smallDoc = createEmail();

    expect(
      checkTemplateContentBudget({
        document: smallDoc,
        html: "<p>Short email</p>",
        text: "Short email",
      })
    ).toStrictEqual([]);

    const docWithNul = {
      ...smallDoc,
      settings: {
        ...smallDoc.settings,
        preheader: `\0${"x".repeat(MAX_TEMPLATE_CONTENT_BYTES)}`,
      },
    };

    const oversizedDoc = checkTemplateContentBudget({
      document: docWithNul,
      html: "<p>Ok</p>",
      text: "Ok",
    });

    expect(oversizedDoc).toMatchObject([
      {
        code: "mailquilt-template-size",
        severity: "problem",
      },
    ]);

    const exactBoundaryHtml = "a".repeat(
      MAX_TEMPLATE_CONTENT_BYTES +
        1 -
        JSON.stringify(smallDoc).length -
        '""'.length -
        '""'.length
    );

    const boundaryFindings = checkTemplateContentBudget({
      document: smallDoc,
      html: exactBoundaryHtml,
      text: "",
    });

    expect(boundaryFindings).toHaveLength(1);
    expect(boundaryFindings).toMatchObject([
      {
        code: "mailquilt-template-size",
        message: expect.stringContaining("60.1 KB"),
      },
    ]);
  });

  it("saves a visual template from <mailquilt-editor> after mq-change and loads it in EditTemplatePage", async () => {
    const saved = Deferred.makeUnsafe<typeof TemplateDraft.Type>();

    const savedTemplate = {
      ...VISUAL_SUMMARY,
      document: createEmail({ settings: { preheader: "Updated preheader" } }),
      html: "<p>Rendered visual HTML</p>",
      mjml: null,
      name: "Visual Launch",
      subject: "Launch day",
      text: "Rendered visual text",
    };

    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.post(TEMPLATES_URL, async ({ request }) => {
        const draft = decodeDraft(await request.json());
        Deferred.doneUnsafe(saved, Effect.succeed(draft));

        return HttpResponse.json(
          {
            ...savedTemplate,
            document: draft.document ?? savedTemplate.document,
            html: draft.html,
            text: draft.text ?? savedTemplate.text,
          },
          { status: 201 }
        );
      }),
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json(savedTemplate)
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    await vi.waitUntil(
      () => document.querySelector<MailquiltEditor>("mailquilt-editor") !== null
    );

    const editor = document.querySelector<MailquiltEditor>("mailquilt-editor");

    if (editor === null) {
      throw new Error("Expected <mailquilt-editor> to mount");
    }

    act(() => {
      editor.apply({
        blockType: "text",
        props: { content: richText("Hello {{first_name}} from Mailquilt") },
        rowIndex: 0,
        type: "insertBlockInNewRow",
      });
    });

    fireEvent.change(screen.getByLabelText("Template name"), {
      target: { value: "Visual Launch" },
    });
    fireEvent.change(screen.getByLabelText("Default subject (optional)"), {
      target: { value: "Launch day" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));

    const submitted = await Effect.runPromise(Deferred.await(saved));

    expect(submitted).toMatchObject({
      format: "visual",
      name: "Visual Launch",
      subject: "Launch day",
    });
    expect(submitted.html).toContain("Hello {{ first_name }} from Mailquilt");
    expect(submitted.text).toContain("Hello {{ first_name }} from Mailquilt");

    cleanup();

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    await expect(
      screen.findByDisplayValue("Visual Launch")
    ).resolves.toBeDefined();
    await vi.waitUntil(() => {
      const mounted =
        document.querySelector<MailquiltEditor>("mailquilt-editor");

      return (
        mounted?.value?.kind === "blocks" &&
        mounted.value.settings.preheader === "Updated preheader"
      );
    });
  });

  it("configures <mailquilt-editor> with Liquid merge tags, media library, and surfaces mq-error", async () => {
    server.use(
      organizationsHandler,
      instanceStatusHandler(true),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-04T10:00:00.000Z",
            id: CONTACT_FIELD_ID,
            key: "renewal_date",
            name: "Renewal date",
            type: "date",
          },
        ])
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    await vi.waitUntil(
      () => document.querySelector<MailquiltEditor>("mailquilt-editor") !== null
    );

    const editor = document.querySelector<MailquiltEditor>("mailquilt-editor");

    if (editor === null) {
      throw new Error("Expected <mailquilt-editor> to mount");
    }

    await vi.waitUntil(() => (editor.mergeTags?.length ?? 0) === 2);
    await vi.waitUntil(() => editor.uploadImage !== undefined);

    expect({
      checkRuleCount: editor.checkRules?.length ?? 0,
      chrome: editor.chrome,
      hasMedia: editor.media !== undefined,
      hasUploadImage: editor.uploadImage !== undefined,
      mergeTagSyntax: editor.mergeTagSyntax,
      mergeTags: editor.mergeTags,
      sender: editor.sender,
    }).toStrictEqual({
      checkRuleCount: 1,
      chrome: "docked",
      hasMedia: true,
      hasUploadImage: true,
      mergeTagSyntax: "liquid",
      mergeTags: [
        {
          group: "Contact",
          label: "Email",
          name: "email",
          sample: "reader@example.com",
        },
        {
          group: "Custom fields",
          label: "Renewal date",
          name: "renewal_date",
          sample: "2026-06-01",
        },
      ],
      sender: organization.name,
    });

    act(() => {
      editor.dispatchEvent(
        new CustomEvent("mq-error", {
          detail: { reason: "Document format is not supported." },
        })
      );
    });

    await expect(
      screen.findByText("Document format is not supported.")
    ).resolves.toBeDefined();
  });

  it("omits uploadImage on <mailquilt-editor> when imageUploadsEnabled is false", async () => {
    let instanceFetched = false;

    server.use(
      organizationsHandler,
      http.get("*/api/instance", () => {
        instanceFetched = true;

        return HttpResponse.json({
          hosted: false,
          imageUploadsEnabled: false,
          magicLinkEnabled: false,
          setUp: true,
          signUp: "invite-only",
          socialProviders: { github: false, google: false },
          publicPagesOrigin: null,
          telemetryEnvDisabled: false,
          trackingCnameTarget: null,
          turnstileSiteKey: null,
        });
      }),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    await vi.waitUntil(
      () =>
        instanceFetched &&
        document.querySelector<MailquiltEditor>("mailquilt-editor") !== null
    );

    const editor = document.querySelector<MailquiltEditor>("mailquilt-editor");

    if (editor === null) {
      throw new Error("Expected <mailquilt-editor> to mount");
    }

    await vi.waitUntil(() => editor.media !== undefined);
    expect(editor.uploadImage).toBeUndefined();
  });

  it("omits the duplicate Plain text button in Visual mode while keeping it in Code mode", async () => {
    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    await screen.findByRole("button", { name: "Visual" });
    expect(screen.queryByRole("button", { name: "Plain text" })).toBeNull();

    fireEvent.click(
      within(
        screen.getByRole("group", { name: "Template editor format" })
      ).getByRole("button", { name: "HTML" })
    );
    expect(screen.getByRole("button", { name: "Plain text" })).toBeDefined();
  });

  it("explains format trade-offs and permanent lock before first save, and hides the note once saved", async () => {
    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json(HTML_TEMPLATE)
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    await expect(
      screen.findByText(/drag-and-drop blocks.*Format locks once saved\./u)
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "MJML" }));
    expect(
      screen.getByText(/MJML compiles responsive.*Format locks once saved\./u)
    ).toBeDefined();

    fireEvent.click(
      within(
        screen.getByRole("group", { name: "Template editor format" })
      ).getByRole("button", { name: "HTML" })
    );
    expect(
      screen.getByText(/raw markup.*Format locks once saved\./u)
    ).toBeDefined();

    cleanup();

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    await screen.findByDisplayValue(HTML_TEMPLATE.name);
    expect(screen.queryByText(/Format locks once saved\./u)).toBeNull();
  });

  it("inserts basic and Liquid fallback merge tags at the cursor into Subject and HTML/MJML editors", async () => {
    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-04T10:00:00.000Z",
            id: CONTACT_FIELD_ID,
            key: "first_name",
            name: "First name",
            type: "text",
          },
        ])
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    const subjectInput = await screen.findByLabelText<HTMLInputElement>(
      "Default subject (optional)"
    );

    await vi.waitUntil(() =>
      Boolean(
        screen.queryByRole("button", {
          name: /Insert merge tag into subject/iu,
        })
      )
    );

    fireEvent.change(subjectInput, { target: { value: "Hello !" } });
    subjectInput.focus();
    subjectInput.setSelectionRange(6, 6);

    fireEvent.click(
      screen.getByRole("button", { name: /Insert merge tag into subject/iu })
    );

    const basicEmailButton = await screen.findByRole("button", {
      name: "{{ email }}",
    });

    fireEvent.click(basicEmailButton);
    expect(subjectInput.value).toBe("Hello {{ email }}!");

    fireEvent.click(
      within(
        screen.getByRole("group", { name: "Template editor format" })
      ).getByRole("button", { name: "HTML" })
    );

    const htmlInput = screen.getByLabelText<HTMLTextAreaElement>("HTML source");

    fireEvent.change(htmlInput, { target: { value: "<p>Hi </p>" } });
    htmlInput.focus();
    htmlInput.setSelectionRange(6, 6);

    fireEvent.click(
      screen.getByRole("button", {
        name: /Insert merge tag into HTML source/iu,
      })
    );

    const fallbackButton = await screen.findByRole("button", {
      name: "{{ first_name | default: 'fallback' }}",
    });

    fireEvent.click(fallbackButton);
    expect(htmlInput.value).toBe(
      "<p>Hi {{ first_name | default: 'fallback' }}</p>"
    );

    fireEvent.click(screen.getByRole("button", { name: "MJML" }));

    const mjmlInput = screen.getByLabelText<HTMLTextAreaElement>("MJML source");

    fireEvent.change(mjmlInput, {
      target: { value: "<mj-text>Hi </mj-text>" },
    });
    mjmlInput.focus();
    mjmlInput.setSelectionRange(12, 12);

    fireEvent.click(
      screen.getByRole("button", {
        name: /Insert merge tag into MJML source/iu,
      })
    );

    fireEvent.click(await screen.findByRole("button", { name: "{{ email }}" }));
    expect(mjmlInput.value).toBe("<mj-text>Hi {{ email }}</mj-text>");
  });

  it("displays the combined 60 KB template budget and flags content over the limit", async () => {
    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "HTML" }));

    expect(screen.getByText(/^\d+\.\d \/ 60 KB$/u)).toBeDefined();

    const htmlInput = screen.getByLabelText<HTMLTextAreaElement>("HTML source");

    fireEvent.change(htmlInput, {
      target: { value: "x".repeat(31 * 1024) },
    });

    const overWithPlainText = screen.getByText(/62\.\d \/ 60 KB/u);

    expect({
      overLimit: overWithPlainText.dataset.overLimit,
      title: overWithPlainText.getAttribute("title"),
    }).toStrictEqual({
      overLimit: "true",
      title: "Combined HTML and estimated plain text size limit (60 KB).",
    });

    fireEvent.change(htmlInput, {
      target: { value: "x".repeat(MAX_TEMPLATE_CONTENT_BYTES + 10) },
    });

    const overBudget = screen.getByText(/120\.\d \/ 60 KB/u);

    expect(overBudget.dataset.overLimit).toBe("true");
  });

  it("preserves outside-click focus and returns focus to the trigger on Escape in MergeTagInsertPopover", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    try {
      server.use(
        organizationsHandler,
        instanceStatusHandler(),
        http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
          HttpResponse.json([])
        )
      );

      renderWithOrganizations(<NewTemplatePage organization={organization} />);

      const trigger = await screen.findByRole("button", {
        name: /Insert merge tag into subject/iu,
      });

      const nameInput =
        screen.getByLabelText<HTMLInputElement>("Template name");

      trigger.focus();
      fireEvent.click(trigger);

      const dialog = await screen.findByRole("dialog");

      fireEvent.keyDown(dialog, { key: "Escape" });
      await vi.waitUntil(() => screen.queryByRole("dialog") === null);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20);
      });
      expect(document.activeElement).toBe(trigger);

      fireEvent.click(trigger);
      await screen.findByRole("dialog");
      fireEvent.pointerDown(nameInput);
      fireEvent.mouseDown(nameInput);
      nameInput.focus();
      fireEvent.click(nameInput);

      await vi.waitUntil(() => screen.queryByRole("dialog") === null);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(document.activeElement).toBe(nameInput);
    } finally {
      vi.useRealTimers();
    }
  });

  it("focuses the target and places the caret immediately after inserting a merge tag", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    try {
      server.use(
        organizationsHandler,
        instanceStatusHandler(),
        http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
          HttpResponse.json([])
        )
      );

      renderWithOrganizations(<NewTemplatePage organization={organization} />);

      const subjectInput = await screen.findByLabelText<HTMLInputElement>(
        "Default subject (optional)"
      );

      fireEvent.change(subjectInput, { target: { value: "Hello !" } });
      subjectInput.focus();
      subjectInput.setSelectionRange(6, 6);

      fireEvent.click(
        screen.getByRole("button", { name: /Insert merge tag into subject/iu })
      );

      fireEvent.click(
        await screen.findByRole("button", { name: "{{ email }}" })
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(20);
      });

      expect({
        activeIsSubject: document.activeElement === subjectInput,
        selectionEnd: subjectInput.selectionEnd,
        selectionStart: subjectInput.selectionStart,
        value: subjectInput.value,
      }).toStrictEqual({
        activeIsSubject: true,
        selectionEnd: 17,
        selectionStart: 17,
        value: "Hello {{ email }}!",
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(document.activeElement).toBe(subjectInput);
    } finally {
      vi.useRealTimers();
    }
  });

  it("appends merge tags on an untouched textarea and honors caret at 0 once focused", async () => {
    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "HTML" }));

    const htmlInput = screen.getByLabelText<HTMLTextAreaElement>("HTML source");

    htmlInput.setSelectionRange(0, 0);
    expect(htmlInput.selectionStart).toBe(0);

    fireEvent.click(
      screen.getByRole("button", {
        name: /Insert merge tag into HTML source/iu,
      })
    );

    fireEvent.click(await screen.findByRole("button", { name: "{{ email }}" }));

    expect({
      endsWithToken: htmlInput.value.endsWith("{{ email }}"),
      startsWithToken: htmlInput.value.startsWith("{{ email }}"),
    }).toStrictEqual({
      endsWithToken: true,
      startsWithToken: false,
    });

    fireEvent.click(screen.getByRole("button", { name: "MJML" }));

    const mjmlInput = screen.getByLabelText<HTMLTextAreaElement>("MJML source");

    mjmlInput.focus();
    mjmlInput.setSelectionRange(0, 0);

    fireEvent.click(
      screen.getByRole("button", {
        name: /Insert merge tag into MJML source/iu,
      })
    );

    fireEvent.click(await screen.findByRole("button", { name: "{{ email }}" }));
    expect(mjmlInput.value).toMatch(/^\{\{ email \}\}/u);
  });

  it("passes save wording overrides to <mailquilt-editor> in Visual mode", async () => {
    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    await vi.waitUntil(
      () => document.querySelector<MailquiltEditor>("mailquilt-editor") !== null
    );

    const editor = document.querySelector<MailquiltEditor>("mailquilt-editor");

    if (editor === null) {
      throw new Error("Expected <mailquilt-editor> to mount");
    }

    expect(editor.strings).toStrictEqual({
      "check.ready": "Ready to save",
      "check.title": "Before you save",
      "problem.customBlockWhy": "Check this block's settings before saving.",
    });
  });

  it("ignores stale and rejected async visual budget exports", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    try {
      server.use(
        organizationsHandler,
        instanceStatusHandler(),
        http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
          HttpResponse.json([])
        )
      );

      renderWithOrganizations(<NewTemplatePage organization={organization} />);

      await vi.waitUntil(
        () =>
          document.querySelector<MailquiltEditor>("mailquilt-editor") !== null
      );

      const editor =
        document.querySelector<MailquiltEditor>("mailquilt-editor");

      if (editor === null) {
        throw new Error("Expected <mailquilt-editor> to mount");
      }

      const firstDeferred = Deferred.makeUnsafe<string>();
      const secondDeferred = Deferred.makeUnsafe<string>();
      let callCount = 0;

      // oxlint-disable-next-line landmines-testing/no-test-doubles -- controls exportHtml resolution order and rejection to test the stale-race guard.
      vi.spyOn(editor, "exportText").mockReturnValue("");
      // oxlint-disable-next-line landmines-testing/no-test-doubles -- controls exportHtml resolution order and rejection to test the stale-race guard.
      vi.spyOn(editor, "exportHtml").mockImplementation(() => {
        callCount += 1;

        if (callCount === 1) {
          return Effect.runPromise(Deferred.await(firstDeferred));
        }

        if (callCount === 2) {
          return Effect.runPromise(Deferred.await(secondDeferred));
        }

        return Promise.reject(new Error("export failed"));
      });

      const triggerChange = () => {
        act(() => {
          editor.dispatchEvent(
            new CustomEvent("mq-change", {
              detail: { document: createEmail() },
            })
          );
        });
      };

      triggerChange();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(350);
      });
      expect(callCount).toBe(1);

      triggerChange();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(350);
      });
      expect(callCount).toBe(2);

      await act(async () => {
        await Effect.runPromise(
          Deferred.succeed(secondDeferred, "<p>small</p>")
        );
      });

      const afterSecondKb = readBudgetIndicator().kb;

      await act(async () => {
        await Effect.runPromise(
          Deferred.succeed(firstDeferred, `<p>${"a".repeat(25_000)}</p>`)
        );
      });

      expect(readBudgetIndicator().kb).toBe(afterSecondKb);

      triggerChange();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(350);
      });
      expect({
        callCount,
        kb: readBudgetIndicator().kb,
      }).toStrictEqual({
        callCount: 3,
        kb: afterSecondKb,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("excludes stale compiled MJML HTML from the budget when compilation fails", async () => {
    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "MJML" }));

    await vi.waitUntil(() => readBudgetIndicator().kb > 2);

    const compiledBudget = readBudgetIndicator();

    expect(compiledBudget.title).toBe(
      "Combined MJML source, compiled HTML, and estimated plain text size limit (60 KB)."
    );

    const mjmlInput = screen.getByLabelText<HTMLTextAreaElement>("MJML source");

    fireEvent.change(mjmlInput, {
      target: { value: "<not-mjml><broken" },
    });

    await screen.findByText("MJML didn’t compile");

    const failedBudget = readBudgetIndicator();

    expect({
      belowOneKb: failedBudget.kb < 1,
      title: failedBudget.title,
    }).toStrictEqual({
      belowOneKb: true,
      title:
        "MJML source size (60 KB limit; compiled HTML and plain text excluded until MJML compiles).",
    });

    const guideLink = screen.getByRole("link", {
      name: "Read the guide (opens in a new tab)",
    });

    expect({
      href: guideLink.getAttribute("href"),
      rel: guideLink.getAttribute("rel"),
      target: guideLink.getAttribute("target"),
    }).toStrictEqual({
      href: "https://mailquilt.com/docs/guides/templates-merge-tags-and-campaigns",
      rel: "noopener noreferrer",
      target: "_blank",
    });
  });

  it("shows soft MJML warnings in a non-blocking banner while still allowing save", async () => {
    let saved: typeof TemplateDraft.Type | null = null;

    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.post(TEMPLATES_URL, async ({ request }) => {
        saved = decodeDraft(await request.json());

        return HttpResponse.json(
          {
            ...HTML_TEMPLATE,
            format: "mjml",
            html: saved.html,
            mjml: saved.mjml ?? null,
            name: saved.name,
          },
          { status: 201 }
        );
      })
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "MJML" }));
    fireEvent.change(screen.getByLabelText("Template name"), {
      target: { value: "Soft Warning Template" },
    });
    fireEvent.change(screen.getByLabelText("MJML source"), {
      target: {
        value:
          '<mjml><mj-body><mj-section><mj-column><mj-text bogus="1">Hi</mj-text></mj-column></mj-section></mj-body></mjml>',
      },
    });

    await screen.findByText("MJML compiled with 1 warning");
    expect(screen.getByText(/Attribute bogus is illegal/u)).toBeDefined();
    expect(screen.queryByText("MJML didn’t compile")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save template" }));

    await expect(
      screen.findByText("Saved “Soft Warning Template”.")
    ).resolves.toBeDefined();
    expect(saved).toMatchObject({
      format: "mjml",
      name: "Soft Warning Template",
    });
  });

  it("renders preview controls in code mode, hides Upload image when disabled, and inserts uploaded image tags when enabled", async () => {
    server.use(
      organizationsHandler,
      instanceStatusHandler(false),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "HTML" }));

    expect(screen.queryByRole("button", { name: /Upload image/u })).toBeNull();

    const mobileButton = screen.getByRole("button", { name: "Mobile" });
    const darkButton = screen.getByRole("button", { name: "Dark" });
    fireEvent.click(mobileButton);
    fireEvent.click(darkButton);
    expect(mobileButton.getAttribute("aria-pressed")).toBe("true");
    expect(darkButton.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("combobox", { name: /Preview as/u })).toBeDefined();

    cleanup();

    server.use(
      organizationsHandler,
      instanceStatusHandler(true),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.post(IMAGES_URL, () =>
        HttpResponse.json(
          {
            byteSize: 4,
            contentType: "image/png",
            createdAt: "2026-12-04T10:00:00.000Z",
            filename: "hero.png",
            id: IMAGE_ID,
            url: "https://cdn.example.com/hero.png",
          },
          { status: 201 }
        )
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "HTML" }));

    const htmlInput = screen.getByLabelText<HTMLTextAreaElement>("HTML source");
    fireEvent.change(htmlInput, { target: { value: "<p>Hello</p>" } });

    const fileInput =
      document.querySelector<HTMLInputElement>('input[type="file"]');

    expect(fileInput).not.toBeNull();

    if (fileInput === null) {
      return;
    }

    fireEvent.change(fileInput, {
      target: {
        files: [
          new File([new Uint8Array([1, 2, 3, 4])], "hero.png", {
            type: "image/png",
          }),
        ],
      },
    });

    await expect
      .poll(() => htmlInput.value)
      .toContain('<img src="https://cdn.example.com/hero.png" alt="" />');

    fireEvent.click(screen.getByRole("button", { name: "MJML" }));
    const mjmlInput = screen.getByLabelText<HTMLTextAreaElement>("MJML source");
    fireEvent.change(mjmlInput, { target: { value: "<mjml></mjml>" } });

    const mjmlFileInput =
      document.querySelector<HTMLInputElement>('input[type="file"]');

    if (mjmlFileInput === null) {
      return;
    }

    fireEvent.change(mjmlFileInput, {
      target: {
        files: [
          new File([new Uint8Array([1, 2, 3, 4])], "hero.png", {
            type: "image/png",
          }),
        ],
      },
    });

    await expect
      .poll(() => mjmlInput.value)
      .toContain('<mj-image src="https://cdn.example.com/hero.png" alt="" />');
  });

  it("keeps desktop code-mode preview full-width and resets textarea focus on format switch", async () => {
    server.use(
      organizationsHandler,
      instanceStatusHandler(true),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.post(IMAGES_URL, () =>
        HttpResponse.json(
          {
            byteSize: 4,
            contentType: "image/png",
            createdAt: "2026-12-04T10:00:00.000Z",
            filename: "hero.png",
            id: IMAGE_ID,
            url: "https://cdn.example.com/hero.png",
          },
          { status: 201 }
        )
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "HTML" }));

    const previewCard = document.querySelector(".mq-preview-card");

    expect(previewCard?.classList.contains("w-full")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Mobile" }));

    expect(previewCard?.classList.contains("w-full")).toBeTruthy();

    const htmlInput = screen.getByLabelText<HTMLTextAreaElement>("HTML source");
    fireEvent.focus(htmlInput);
    htmlInput.setSelectionRange(0, 0);

    fireEvent.click(screen.getByRole("button", { name: "MJML" }));
    const mjmlInput = screen.getByLabelText<HTMLTextAreaElement>("MJML source");
    fireEvent.change(mjmlInput, { target: { value: "<mjml></mjml>" } });

    const mjmlFileInput =
      document.querySelector<HTMLInputElement>('input[type="file"]');

    if (mjmlFileInput === null) {
      throw new Error("Expected file input for MJML image upload.");
    }

    fireEvent.change(mjmlFileInput, {
      target: {
        files: [
          new File([new Uint8Array([1, 2, 3, 4])], "hero.png", {
            type: "image/png",
          }),
        ],
      },
    });

    await expect
      .poll(() => mjmlInput.value)
      .toContain('<mj-image src="https://cdn.example.com/hero.png" alt="" />');
    expect(mjmlInput.value.startsWith("<mjml>")).toBeTruthy();
  });

  it("auto-selects literal fallback text inside quotes when inserting a fallback merge tag and warns until replaced", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    try {
      server.use(
        organizationsHandler,
        instanceStatusHandler(),
        http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
          HttpResponse.json([
            {
              createdAt: "2026-12-04T10:00:00.000Z",
              id: CONTACT_FIELD_ID,
              key: "fallback",
              name: "Fallback label",
              type: "text",
            },
          ])
        )
      );

      renderWithOrganizations(<NewTemplatePage organization={organization} />);

      const subjectInput = await screen.findByLabelText<HTMLInputElement>(
        "Default subject (optional)"
      );

      fireEvent.change(subjectInput, { target: { value: "Hi " } });
      subjectInput.focus();
      subjectInput.setSelectionRange(3, 3);

      fireEvent.click(
        screen.getByRole("button", { name: /Insert merge tag into subject/iu })
      );

      fireEvent.click(
        await screen.findByRole("button", {
          name: "{{ fallback | default: 'fallback' }}",
        })
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(20);
      });

      expect({
        selected: subjectInput.value.slice(
          subjectInput.selectionStart ?? 0,
          subjectInput.selectionEnd ?? 0
        ),
        value: subjectInput.value,
      }).toStrictEqual({
        selected: "fallback",
        value: "Hi {{ fallback | default: 'fallback' }}",
      });

      expect(
        screen.getByText("Replace placeholder fallback text before sending")
      ).toBeDefined();

      fireEvent.change(subjectInput, {
        target: { value: "Hi {{ fallback | default: 'there' }}" },
      });

      expect(
        screen.queryByText("Replace placeholder fallback text before sending")
      ).toBeNull();

      fireEvent.click(
        screen.getByRole("button", { name: /Insert merge tag into subject/iu })
      );

      fireEvent.click(
        await screen.findByRole("button", { name: "{{ fallback }}" })
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(20);
      });

      expect({
        selectionEnd: subjectInput.selectionEnd,
        selectionStart: subjectInput.selectionStart,
      }).toStrictEqual({
        selectionEnd: subjectInput.value.length,
        selectionStart: subjectInput.value.length,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders merged Subject header, live estimated plain text, and optional footer toggle in Code preview", async () => {
    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    const subjectInput = await screen.findByLabelText<HTMLInputElement>(
      "Default subject (optional)"
    );

    fireEvent.change(subjectInput, {
      target: { value: "Hello {{ email }}" },
    });

    fireEvent.click(
      within(
        screen.getByRole("group", { name: "Template editor format" })
      ).getByRole("button", { name: "HTML" })
    );

    const htmlInput = screen.getByLabelText<HTMLTextAreaElement>("HTML source");

    fireEvent.change(htmlInput, {
      target: { value: "<h1>Welcome</h1><p>Glad you joined.</p>" },
    });

    expect(screen.getByText("Hello preview@example.com")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Plain text" }));

    const plainTextPreview = await screen.findByText(
      /Welcome\s+Glad you joined\./u
    );

    expect(plainTextPreview.textContent).not.toContain("Unsubscribe");

    fireEvent.click(screen.getByRole("button", { name: "Show footer" }));

    await expect(screen.findByText(/Unsubscribe/u)).resolves.toBeDefined();
    expect(screen.queryByRole("button", { name: "Desktop" })).toBeNull();
  });

  it("debounces HTML preview recomputation while saving the live un-debounced source immediately", async () => {
    let submitted: typeof TemplateDraft.Type | null = null;

    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.post(TEMPLATES_URL, async ({ request }) => {
        submitted = decodeDraft(await request.json());

        return HttpResponse.json(HTML_TEMPLATE, { status: 201 });
      })
    );

    vi.useFakeTimers({ shouldAdvanceTime: true });

    try {
      renderWithOrganizations(<NewTemplatePage organization={organization} />);

      fireEvent.click(
        within(
          await screen.findByRole("group", { name: "Template editor format" })
        ).getByRole("button", { name: "HTML" })
      );

      const previewIframe = screen.getByTitle("Preview of the email");
      const initialSrcdoc = previewIframe.getAttribute("srcdoc") ?? "";

      const htmlInput =
        screen.getByLabelText<HTMLTextAreaElement>("HTML source");

      fireEvent.change(htmlInput, {
        target: { value: "<p>First keystroke</p>" },
      });
      fireEvent.change(htmlInput, {
        target: { value: "<p>Second keystroke</p>" },
      });

      const beforeDebounceSrcdoc = previewIframe.getAttribute("srcdoc") ?? "";

      await act(() => vi.advanceTimersByTimeAsync(220));

      const afterDebounceSrcdoc = previewIframe.getAttribute("srcdoc") ?? "";

      fireEvent.change(screen.getByLabelText("Template name"), {
        target: { value: "Live Save Template" },
      });
      fireEvent.change(screen.getByLabelText("Default subject (optional)"), {
        target: { value: "Immediate subject" },
      });
      fireEvent.change(htmlInput, {
        target: { value: "<p>Typed right before save</p>" },
      });

      const beforeSaveSrcdoc = previewIframe.getAttribute("srcdoc") ?? "";

      expect({
        afterDebounceHasSecond: afterDebounceSrcdoc.includes(
          "<p>Second keystroke</p>"
        ),
        beforeDebounceHasSecond:
          beforeDebounceSrcdoc.includes("Second keystroke"),
        beforeDebounceKeepsInitial: beforeDebounceSrcdoc.includes(
          "Hello preview@example.com"
        ),
        beforeSaveHasLiveEdit: beforeSaveSrcdoc.includes(
          "Typed right before save"
        ),
        initialRendersImmediately: initialSrcdoc.includes(
          "Hello preview@example.com"
        ),
      }).toStrictEqual({
        afterDebounceHasSecond: true,
        beforeDebounceHasSecond: false,
        beforeDebounceKeepsInitial: true,
        beforeSaveHasLiveEdit: false,
        initialRendersImmediately: true,
      });

      fireEvent.click(screen.getByRole("button", { name: "Save template" }));

      await expect(
        screen.findByText(`Saved “${HTML_TEMPLATE.name}”.`)
      ).resolves.toBeDefined();
      expect(submitted).toMatchObject({
        format: "html",
        html: "<p>Typed right before save</p>",
        name: "Live Save Template",
        subject: "Immediate subject",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("invalidates allTemplatesKey when creating, updating, and deleting a template", async () => {
    server.use(
      http.post(TEMPLATES_URL, () =>
        HttpResponse.json(HTML_TEMPLATE, { status: 201 })
      ),
      http.put(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json({ ...HTML_TEMPLATE, name: "Renamed template" })
      ),
      http.delete(
        `${TEMPLATES_URL}/${TEMPLATE_ID}`,
        () => new HttpResponse(null, { status: 204 })
      )
    );

    const queryClient = createTestQueryClient();
    const key = allTemplatesKey(organization.id);

    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const draft = decodeDraft({
      format: "html",
      html: "<p>Hello</p>",
      name: "New template",
      subject: "Hi",
    });

    const createHook = renderHook(() => useCreateTemplate(organization.id), {
      wrapper,
    });

    const updateHook = renderHook(
      () => useUpdateTemplate(organization.id, TEMPLATE_ID),
      { wrapper }
    );

    const deleteHook = renderHook(() => useDeleteTemplate(organization.id), {
      wrapper,
    });

    queryClient.setQueryData(key, [VISUAL_SUMMARY]);
    await act(async () => {
      await createHook.result.current.mutateAsync(draft);
    });
    expect(queryClient.getQueryState(key)?.isInvalidated).toBeTruthy();

    queryClient.setQueryData(key, [VISUAL_SUMMARY]);
    await act(async () => {
      await updateHook.result.current.mutateAsync(draft);
    });
    expect(queryClient.getQueryState(key)?.isInvalidated).toBeTruthy();

    queryClient.setQueryData(key, [VISUAL_SUMMARY]);
    await act(async () => {
      await deleteHook.result.current.mutateAsync(TEMPLATE_ID);
    });
    expect(queryClient.getQueryState(key)?.isInvalidated).toBeTruthy();
  });

  it("reconciles clean template edits with background refetches without overwriting dirty edits", async () => {
    const queryClient = createTestQueryClient();
    let currentTemplate = HTML_TEMPLATE;

    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.get(`${TEMPLATES_URL}/${HTML_TEMPLATE.id}`, () =>
        HttpResponse.json(currentTemplate)
      )
    );

    renderWithOrganizations(
      <EditTemplatePage
        organization={organization}
        templateId={TemplateIdSchema.make(HTML_TEMPLATE.id)}
      />,
      { queryClient }
    );

    await screen.findByDisplayValue(HTML_TEMPLATE.name);

    currentTemplate = {
      ...HTML_TEMPLATE,
      name: "Externally renamed template",
    };

    await queryClient.invalidateQueries({
      queryKey: ["organizations", ACME.id, "templates"],
    });

    await expect(
      screen.findByDisplayValue("Externally renamed template")
    ).resolves.toBeDefined();

    fireEvent.change(screen.getByLabelText("Template name"), {
      target: { value: "Dirty local template" },
    });

    currentTemplate = {
      ...HTML_TEMPLATE,
      name: "Another external rename",
    };

    await queryClient.invalidateQueries({
      queryKey: ["organizations", ACME.id, "templates"],
    });

    expect(screen.getByLabelText<HTMLInputElement>("Template name").value).toBe(
      "Dirty local template"
    );
  });

  it("shows template schema errors directly for NUL characters instead of network or length fallbacks", async () => {
    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    fireEvent.click(
      within(
        await screen.findByRole("group", { name: "Template editor format" })
      ).getByRole("button", { name: "HTML" })
    );

    fireEvent.change(screen.getByLabelText("Template name"), {
      target: { value: "Bad\0Name" },
    });
    fireEvent.change(screen.getByLabelText("HTML source"), {
      target: { value: "<p>Hello</p>" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));

    const nameAlert = await screen.findByRole("alert");
    expect(nameAlert.textContent).toContain("NUL");
    expect(nameAlert.textContent).not.toContain("100 characters");

    fireEvent.change(screen.getByLabelText("Template name"), {
      target: { value: "Valid name" },
    });
    fireEvent.change(screen.getByLabelText("HTML source"), {
      target: { value: "<p>Hello\0world</p>" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));

    const htmlAlert = await screen.findByRole("alert");
    expect(htmlAlert.textContent).toContain("NUL");
    expect(htmlAlert.textContent).not.toContain("Check your connection");
  });

  it("preserves edits typed while Save template is in flight and keeps the editor dirty", async () => {
    const queryClient = createTestQueryClient();
    const releaseFirstSave = Deferred.makeUnsafe<undefined>();
    const savedNames: string[] = [];

    server.use(
      organizationsHandler,
      instanceStatusHandler(),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.get(`${TEMPLATES_URL}/${HTML_TEMPLATE.id}`, () =>
        HttpResponse.json(HTML_TEMPLATE)
      ),
      http.put(`${TEMPLATES_URL}/${HTML_TEMPLATE.id}`, async ({ request }) => {
        const body = Schema.decodeUnknownSync(
          Schema.Struct({ name: Schema.String })
        )(await request.json());

        savedNames.push(body.name);

        if (savedNames.length === 1) {
          await Effect.runPromise(Deferred.await(releaseFirstSave));
        }

        return HttpResponse.json({
          ...HTML_TEMPLATE,
          name: body.name,
        });
      })
    );

    renderWithOrganizations(
      <EditTemplatePage
        organization={organization}
        templateId={TemplateIdSchema.make(HTML_TEMPLATE.id)}
      />,
      { queryClient }
    );

    const nameInput = await screen.findByDisplayValue(HTML_TEMPLATE.name);

    fireEvent.change(nameInput, { target: { value: "Saved v1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save template" }));

    await vi.waitUntil(() => savedNames.length === 1);

    fireEvent.change(screen.getByLabelText("Template name"), {
      target: { value: "In-flight edit v2" },
    });

    Deferred.doneUnsafe(releaseFirstSave, Effect.succeed(undefined));

    await expect(screen.findByText("Saved “Saved v1”.")).resolves.toBeDefined();

    const [templatesLink] = screen.getAllByRole("link", { name: "Templates" });

    if (templatesLink === undefined) {
      throw new Error("Expected Templates breadcrumb link to be rendered");
    }

    fireEvent.click(templatesLink);

    const leaveDialog = await screen.findByRole("alertdialog", {
      name: "Leave without saving?",
    });

    expect({
      cacheName: queryClient.getQueryData<{ readonly name: string }>([
        "organizations",
        ACME.id,
        "templates",
        "one",
        HTML_TEMPLATE.id,
      ])?.name,
      inputValue:
        screen.getByLabelText<HTMLInputElement>("Template name").value,
      leaveDialogShown: leaveDialog.isConnected,
    }).toStrictEqual({
      cacheName: "Saved v1",
      inputValue: "In-flight edit v2",
      leaveDialogShown: true,
    });

    fireEvent.click(within(leaveDialog).getByRole("button", { name: "Stay" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Save template" })
    );

    await expect(
      screen.findByText("Saved “In-flight edit v2”.")
    ).resolves.toBeDefined();
    expect(savedNames).toStrictEqual(["Saved v1", "In-flight edit v2"]);
  });
});
