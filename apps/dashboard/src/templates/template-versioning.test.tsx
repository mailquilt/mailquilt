import {
  Organization,
  PublishTemplateRequest,
  RollbackTemplateVersionRequest,
  TemplateIdSchema,
  TemplateUpdateDraft,
  TemplateVersionIdSchema,
} from "@repo/domain";
import { fireEvent, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { EditTemplatePage } from "./template-editor-page.tsx";
import { validateEditableVariables } from "./template-variables-panel.tsx";
import { TemplatesPage } from "./templates-page.tsx";
import { emptyTemplateProofingHandler } from "./test-templates.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);
const decodeUpdateDraft = Schema.decodeUnknownSync(TemplateUpdateDraft);
const decodePublish = Schema.decodeUnknownSync(PublishTemplateRequest);
const decodeRollback = Schema.decodeUnknownSync(RollbackTemplateVersionRequest);

const TEMPLATES_URL = `*/api/organizations/${ACME.id}/templates`;
const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");
const V1_ID = TemplateVersionIdSchema.make("tpv_01h455vb4pex5vsknk084sn02q");
const V2_ID = TemplateVersionIdSchema.make("tpv_01h455vb4pex5vsknk084sn02r");

interface MockTemplateFixture {
  readonly createdAt: string;
  readonly defaultLocale: string;
  readonly document: null;
  readonly format: "html";
  readonly hasUnpublishedChanges: boolean;
  readonly html: string;
  readonly id: typeof TEMPLATE_ID;
  readonly locales: readonly string[];
  readonly localeVariants: readonly unknown[];
  readonly markdown: null;
  readonly mjml: null;
  readonly name: string;
  readonly publishedVersionId: string | null;
  readonly publishedVersionNumber: number | null;
  readonly requiredVariables: readonly {
    readonly description: string | null;
    readonly key: string;
    readonly required: boolean;
    readonly type: "array" | "boolean" | "number" | "object" | "string";
  }[];
  readonly revision: number;
  readonly subject: string | null;
  readonly text: string;
  readonly updatedAt: string;
}

const BASE_TEMPLATE: MockTemplateFixture = {
  createdAt: "2026-12-04T10:00:00.000Z",
  document: null,
  format: "html",
  hasUnpublishedChanges: false,
  html: "<p>Hello {{ first_name }}</p>",
  id: TEMPLATE_ID,
  markdown: null,
  mjml: null,
  name: "Password Reset",
  publishedVersionId: null,
  publishedVersionNumber: null,
  requiredVariables: [
    {
      description: "Recipient first name",
      key: "first_name",
      required: true,
      type: "string",
    },
  ],
  revision: 1,
  subject: "Reset your password",
  text: "Hello {{ first_name }}",
  updatedAt: "2026-12-04T12:00:00.000Z",
  defaultLocale: "en",
  locales: ["en"],
  localeVariants: [],
};

const PUBLISHED_V1 = {
  createdAt: "2026-12-05T10:00:00.000Z",
  format: "html" as const,
  id: V1_ID,
  note: "Initial release",
  requiredVariables: BASE_TEMPLATE.requiredVariables,
  subject: "Reset your password",
  templateId: TEMPLATE_ID,
  versionNumber: 1,
  defaultLocale: "en",
  locales: ["en"],
};

const instanceStatusHandler = http.get("*/api/instance", () =>
  HttpResponse.json({
    hosted: false,
    imageUploadsEnabled: false,
    magicLinkEnabled: false,
    publicPagesOrigin: null,
    setUp: true,
    signUp: "invite-only",
    socialProviders: { github: false, google: false },
    telemetryEnvDisabled: false,
    securityLogRetentionDays: 365,
    trackingCnameTarget: null,
    authCaptchaProvider: "none",
    hcaptchaSiteKey: null,
    turnstileSiteKey: null,
  })
);

describe("template variable editor helper", () => {
  it("flags blank, invalid, case-insensitive duplicate keys, and invalid descriptions", () => {
    const errors = validateEditableVariables([
      {
        description: "",
        id: "1",
        key: "first_name",
        required: true,
        type: "string",
      },
      {
        description: "",
        id: "2",
        key: "FIRST_NAME",
        required: false,
        type: "string",
      },
      { description: "", id: "3", key: "1bad", required: true, type: "number" },
      { description: "", id: "4", key: "   ", required: true, type: "string" },
      {
        description: "a".repeat(201),
        id: "5",
        key: "long_desc",
        required: true,
        type: "string",
      },
      {
        description: "has\0nul",
        id: "6",
        key: "nul_desc",
        required: true,
        type: "string",
      },
    ]);

    expect({
      duplicate: errors.get("2"),
      empty: errors.get("4"),
      invalid: errors.get("3"),
      longDescription: errors.get("5"),
      nulDescription: errors.get("6"),
      valid: errors.get("1"),
    }).toStrictEqual({
      duplicate: "Duplicate variable key “FIRST_NAME”.",
      empty: "Enter a variable key or remove this row.",
      invalid:
        "Start each segment with a letter or underscore and use only letters, numbers, underscores, hyphens, or dots.",
      longDescription: "Use at most 200 characters.",
      nulDescription: "Text cannot contain NUL characters.",
      valid: undefined,
    });
  });
});

describe("template draft vs. published versioning UI", () => {
  beforeEach(() => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      instanceStatusHandler,
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ACME.id}/contacts`, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
      emptyTemplateProofingHandler()
    );
  });

  it("displays Draft, Published vN, and Unpublished changes states on TemplatesPage", async () => {
    const secondId = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02r");
    const thirdId = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02s");

    server.use(
      http.get(TEMPLATES_URL, () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: [
            {
              ...BASE_TEMPLATE,
              hasUnpublishedChanges: false,
              id: TEMPLATE_ID,
              name: "Unpublished Draft",
              publishedVersionId: null,
              publishedVersionNumber: null,
            },
            {
              ...BASE_TEMPLATE,
              hasUnpublishedChanges: false,
              id: secondId,
              name: "Live Published",
              publishedVersionId: V1_ID,
              publishedVersionNumber: 1,
            },
            {
              ...BASE_TEMPLATE,
              hasUnpublishedChanges: true,
              id: thirdId,
              name: "Edited After Publish",
              publishedVersionId: V2_ID,
              publishedVersionNumber: 2,
            },
          ],
          total: 3,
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

    const draftLabel = await screen.findByText("Unpublished Draft");
    const draftRow = draftLabel.closest("tr");
    const liveRow = screen.getByText("Live Published").closest("tr");
    const dirtyRow = screen.getByText("Edited After Publish").closest("tr");

    if (draftRow === null || liveRow === null || dirtyRow === null) {
      throw new Error("Expected all three template rows");
    }

    expect({
      dirtyHasPublished: within(dirtyRow).queryByText("Published v2") !== null,
      dirtyHasUnpublished:
        within(dirtyRow).queryByText("Unpublished changes") !== null,
      draftHasDraft: within(draftRow).queryByText("Draft") !== null,
      liveHasPublished: within(liveRow).queryByText("Published v1") !== null,
      liveHasUnpublished:
        within(liveRow).queryByText("Unpublished changes") !== null,
    }).toStrictEqual({
      dirtyHasPublished: true,
      dirtyHasUnpublished: true,
      draftHasDraft: true,
      liveHasPublished: true,
      liveHasUnpublished: false,
    });
  });

  it("edits required variables, publishes with a note, views version history, rolls back, and handles 409 revision conflicts", async () => {
    let current: MockTemplateFixture = { ...BASE_TEMPLATE };
    let publishPayload: typeof PublishTemplateRequest.Type | null = null;

    let rollbackPayload: typeof RollbackTemplateVersionRequest.Type | null =
      null;

    let forceConflictOnNextPut = false;

    server.use(
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json(current)
      ),
      http.put(`${TEMPLATES_URL}/${TEMPLATE_ID}`, async ({ request }) => {
        if (forceConflictOnNextPut) {
          forceConflictOnNextPut = false;

          return HttpResponse.json(
            {
              _tag: "TemplateRevisionConflict",
              currentRevision: current.revision + 1,
              expectedRevision: current.revision,
            },
            { status: 409 }
          );
        }

        const body = decodeUpdateDraft(await request.json());

        current = {
          ...current,
          hasUnpublishedChanges: current.publishedVersionId !== null,
          html: body.html ?? current.html,
          name: body.name,
          requiredVariables: (body.requiredVariables ?? []).map((item) => ({
            description: item.description ?? null,
            key: item.key,
            required: item.required ?? true,
            type: item.type ?? "string",
          })),
          revision: current.revision + 1,
          subject: body.subject ?? null,
        };

        return HttpResponse.json(current);
      }),
      http.post(
        `${TEMPLATES_URL}/${TEMPLATE_ID}/publish`,
        async ({ request }) => {
          publishPayload = decodePublish(await request.json());
          const nextNum = (current.publishedVersionNumber ?? 0) + 1;

          current = {
            ...current,
            hasUnpublishedChanges: false,
            publishedVersionId: nextNum === 1 ? V1_ID : V2_ID,
            publishedVersionNumber: nextNum,
            revision: current.revision + 1,
          };

          return HttpResponse.json(current);
        }
      ),
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}/versions`, () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          total: 1,
          versions: [PUBLISHED_V1],
        })
      ),
      http.post(
        `${TEMPLATES_URL}/${TEMPLATE_ID}/versions/${V1_ID}/rollback`,
        async ({ request }) => {
          rollbackPayload = decodeRollback(await request.json());

          current = {
            ...current,
            hasUnpublishedChanges: false,
            html: "<p>Restored v1 HTML</p>",
            publishedVersionId: V2_ID,
            publishedVersionNumber: 2,
            revision: current.revision + 1,
          };

          return HttpResponse.json(current);
        }
      )
    );

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    await screen.findByDisplayValue("Password Reset");

    fireEvent.click(screen.getByRole("tab", { name: "Variables (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Add variable" }));
    fireEvent.change(screen.getByLabelText("Variable 2 key"), {
      target: { value: "reset_code" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Publish" }));

    const publishDialog = await screen.findByRole("dialog", {
      name: "Publish version 1",
    });

    fireEvent.change(
      within(publishDialog).getByLabelText("Version note (optional)"),
      { target: { value: "Launch release" } }
    );
    fireEvent.click(
      within(publishDialog).getByRole("button", {
        name: "Save and publish v1",
      })
    );

    await screen.findByText("Published v1 of “Password Reset”.");

    fireEvent.click(
      screen.getByRole("button", { name: "More template actions" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Versions" }));

    const historyDialog = await screen.findByRole("dialog", {
      name: "Version history",
    });

    await within(historyDialog).findByText("Initial release");
    fireEvent.click(
      within(historyDialog).getByRole("button", { name: "Restore version 1" })
    );

    const rollbackDialog = await screen.findByRole("dialog", {
      name: "Restore version 1?",
    });

    fireEvent.click(
      within(rollbackDialog).getByRole("radio", {
        name: /Restore and publish v2/u,
      })
    );
    fireEvent.click(
      within(rollbackDialog).getByRole("button", {
        name: "Restore and publish v2",
      })
    );

    await screen.findByText("Restored and published v2 of “Password Reset”.");

    forceConflictOnNextPut = true;
    fireEvent.change(screen.getByLabelText("HTML"), {
      target: { value: "<p>Conflicting local edit</p>" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText(/Someone else updated this template/u);

    expect({
      hasReloadButton:
        screen.queryByRole("button", { name: "Reload template" }) !== null,
      publishPayload,
      restoredHtml: screen.getByLabelText<HTMLTextAreaElement>("HTML").value,
      rollbackPayload,
    }).toStrictEqual({
      hasReloadButton: true,
      publishPayload: {
        expectedRevision: 2,
        note: "Launch release",
      },
      restoredHtml: "<p>Conflicting local edit</p>",
      rollbackPayload: {
        expectedRevision: 3,
        publish: true,
      },
    });
  });

  it("resets editor content and revision when reloading after a 409 TemplateRevisionConflict on save", async () => {
    let serverTemplate: MockTemplateFixture = { ...BASE_TEMPLATE };
    const receivedExpectedRevisions: (number | undefined)[] = [];

    server.use(
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json(serverTemplate)
      ),
      http.put(`${TEMPLATES_URL}/${TEMPLATE_ID}`, async ({ request }) => {
        const body = decodeUpdateDraft(await request.json());
        receivedExpectedRevisions.push(body.expectedRevision);

        if (body.expectedRevision !== serverTemplate.revision) {
          return HttpResponse.json(
            {
              _tag: "TemplateRevisionConflict",
              currentRevision: serverTemplate.revision,
              expectedRevision: body.expectedRevision ?? 0,
            },
            { status: 409 }
          );
        }

        serverTemplate = {
          ...serverTemplate,
          html: body.html ?? serverTemplate.html,
          name: body.name,
          revision: serverTemplate.revision + 1,
          subject: body.subject ?? null,
        };

        return HttpResponse.json(serverTemplate);
      })
    );

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    await screen.findByDisplayValue("Password Reset");

    fireEvent.change(screen.getByLabelText("Template name"), {
      target: { value: "Stale local title" },
    });
    fireEvent.change(screen.getByLabelText("Default subject (optional)"), {
      target: { value: "Stale local subject" },
    });
    fireEvent.change(screen.getByLabelText("HTML"), {
      target: { value: "<p>Stale local edit</p>" },
    });

    serverTemplate = {
      ...serverTemplate,
      html: "<p>Teammate server HTML v2</p>",
      name: "Teammate server title",
      requiredVariables: [
        ...BASE_TEMPLATE.requiredVariables,
        {
          description: "One-time code",
          key: "otp_code",
          required: true,
          type: "string",
        },
      ],
      revision: 2,
      subject: "Teammate server subject",
    };

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText(/now at revision 2/u);
    fireEvent.click(screen.getByRole("button", { name: "Reload template" }));

    await screen.findByDisplayValue("Teammate server title");

    expect({
      htmlValue: screen.getByLabelText<HTMLTextAreaElement>("HTML").value,
      subjectValue: screen.getByLabelText<HTMLInputElement>(
        "Default subject (optional)"
      ).value,
      variablesTab:
        screen.queryByRole("tab", { name: "Variables (2)" }) !== null,
    }).toStrictEqual({
      htmlValue: "<p>Teammate server HTML v2</p>",
      subjectValue: "Teammate server subject",
      variablesTab: true,
    });

    fireEvent.change(screen.getByLabelText("HTML"), {
      target: { value: "<p>Edit on top of revision 2</p>" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Saved “Teammate server title”.");

    expect(receivedExpectedRevisions).toStrictEqual([1, 2]);
  });

  it("surfaces local draft validation and 422 InvalidTemplateContent errors inside Save and publish", async () => {
    let return422OnPut = false;

    server.use(
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json(BASE_TEMPLATE)
      ),
      http.put(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () => {
        if (return422OnPut) {
          return HttpResponse.json(
            {
              _tag: "InvalidTemplateContent",
              detail: "Template HTML exceeds the server limit.",
            },
            { status: 422 }
          );
        }

        return HttpResponse.json({
          ...BASE_TEMPLATE,
          revision: 2,
        });
      })
    );

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    await screen.findByDisplayValue("Password Reset");

    fireEvent.click(screen.getByRole("tab", { name: "Variables (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Add variable" }));

    fireEvent.click(screen.getByRole("button", { name: "Publish" }));

    const publishDialog = await screen.findByRole("dialog", {
      name: "Publish version 1",
    });

    fireEvent.click(
      within(publishDialog).getByRole("button", {
        name: "Save and publish v1",
      })
    );

    const validationError = await within(publishDialog).findByText(
      "Enter a variable key or remove this row."
    );

    expect(validationError).not.toBeNull();
    expect(
      within(publishDialog).queryByText(
        "Mailquilt couldn’t publish this template. Check your connection, then try again."
      )
    ).toBeNull();

    fireEvent.click(
      within(publishDialog).getByRole("button", { name: "Cancel" })
    );

    fireEvent.change(screen.getByLabelText("Variable 2 key"), {
      target: { value: "reset_code" },
    });

    return422OnPut = true;
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));

    const secondPublishDialog = await screen.findByRole("dialog", {
      name: "Publish version 1",
    });

    fireEvent.click(
      within(secondPublishDialog).getByRole("button", {
        name: "Save and publish v1",
      })
    );

    const serverError = await within(secondPublishDialog).findByText(
      "Template HTML exceeds the server limit."
    );

    expect(serverError).not.toBeNull();
  });

  it("offers Reload template inside Publish and Rollback dialogs on 409 conflict and warns about unsaved edits before rollback", async () => {
    let serverTemplate: MockTemplateFixture = {
      ...BASE_TEMPLATE,
      publishedVersionId: V1_ID,
      publishedVersionNumber: 1,
    };

    server.use(
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json(serverTemplate)
      ),
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}/versions`, () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          total: 1,
          versions: [PUBLISHED_V1],
        })
      ),
      http.post(`${TEMPLATES_URL}/${TEMPLATE_ID}/publish`, () =>
        HttpResponse.json(
          {
            _tag: "TemplateRevisionConflict",
            currentRevision: serverTemplate.revision,
            expectedRevision: 1,
          },
          { status: 409 }
        )
      ),
      http.post(
        `${TEMPLATES_URL}/${TEMPLATE_ID}/versions/${V1_ID}/rollback`,
        () =>
          HttpResponse.json(
            {
              _tag: "TemplateRevisionConflict",
              currentRevision: serverTemplate.revision,
              expectedRevision: 2,
            },
            { status: 409 }
          )
      )
    );

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    await screen.findByDisplayValue("Password Reset");

    serverTemplate = {
      ...serverTemplate,
      html: "<p>Fresh from publish conflict</p>",
      revision: 2,
    };

    fireEvent.click(screen.getByRole("button", { name: "Publish" }));

    const publishDialog = await screen.findByRole("dialog", {
      name: "Publish version 2",
    });

    fireEvent.click(
      within(publishDialog).getByRole("button", { name: "Publish v2" })
    );

    const publishReload = await within(publishDialog).findByRole("button", {
      name: "Reload template",
    });

    fireEvent.click(publishReload);

    await screen.findByDisplayValue("<p>Fresh from publish conflict</p>");

    fireEvent.change(screen.getByLabelText("HTML"), {
      target: { value: "<p>Unsaved local edits before rollback</p>" },
    });

    serverTemplate = {
      ...serverTemplate,
      html: "<p>Fresh from rollback conflict</p>",
      revision: 3,
    };

    fireEvent.click(
      screen.getByRole("button", { name: "More template actions" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Versions" }));

    const historyDialog = await screen.findByRole("dialog", {
      name: "Version history",
    });

    const restoreButton = await within(historyDialog).findByRole("button", {
      name: "Restore version 1",
    });

    fireEvent.click(restoreButton);

    const rollbackDialog = await screen.findByRole("dialog", {
      name: "Restore version 1?",
    });

    expect(
      within(rollbackDialog).queryByText("Unsaved draft edits will be replaced")
    ).not.toBeNull();

    fireEvent.click(
      within(rollbackDialog).getByRole("button", { name: "Restore to draft" })
    );

    const rollbackReload = await within(rollbackDialog).findByRole("button", {
      name: "Reload template",
    });

    fireEvent.click(rollbackReload);

    await screen.findByDisplayValue("<p>Fresh from rollback conflict</p>");
  });

  it("gives Required checkboxes unique accessible names and recovers focus when removing variable rows", async () => {
    server.use(
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json(BASE_TEMPLATE)
      )
    );

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    await screen.findByDisplayValue("Password Reset");

    fireEvent.click(screen.getByRole("tab", { name: "Variables (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Add variable" }));

    expect({
      firstCheckbox:
        screen.queryByRole("checkbox", {
          name: "Required on API send for first_name",
        }) !== null,
      secondCheckbox:
        screen.queryByRole("checkbox", {
          name: "Required on API send for variable 2",
        }) !== null,
    }).toStrictEqual({
      firstCheckbox: true,
      secondCheckbox: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove first_name" }));
    expect(document.activeElement).toBe(
      screen.getByLabelText("Variable 1 key")
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove variable 1" }));
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Add variable" })
    );
  });

  it("pins expectedRevision across background refetches while draft is dirty until reload", async () => {
    const queryClient = createTestQueryClient();
    const savedRevisions: (number | undefined)[] = [];
    let currentTemplate = BASE_TEMPLATE;

    server.use(
      instanceStatusHandler,
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json(currentTemplate)
      ),
      http.put(`${TEMPLATES_URL}/${TEMPLATE_ID}`, async ({ request }) => {
        const body = decodeUpdateDraft(await request.json());
        savedRevisions.push(body.expectedRevision);

        if (body.expectedRevision !== currentTemplate.revision) {
          return HttpResponse.json(
            {
              _tag: "TemplateRevisionConflict",
              currentRevision: currentTemplate.revision,
              expectedRevision: body.expectedRevision ?? 0,
            },
            { status: 409 }
          );
        }

        currentTemplate = {
          ...currentTemplate,
          html: body.html ?? currentTemplate.html,
          name: body.name,
          revision: currentTemplate.revision + 1,
          subject: body.subject ?? null,
          text: body.text ?? currentTemplate.text,
        };

        return HttpResponse.json(currentTemplate);
      })
    );

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />,
      { queryClient }
    );

    const nameInput =
      await screen.findByLabelText<HTMLInputElement>("Template name");

    fireEvent.change(nameInput, { target: { value: "Password Reset Draft" } });

    currentTemplate = {
      ...BASE_TEMPLATE,
      html: "<p>Concurrent edit from tab B</p>",
      name: "Password Reset B",
      revision: 2,
    };

    await queryClient.invalidateQueries({
      queryKey: ["organizations", ACME.id, "templates", TEMPLATE_ID],
    });

    await screen.findByDisplayValue("Password Reset Draft");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const reloadButton = await screen.findByRole("button", {
      name: "Reload template",
    });

    expect(savedRevisions).toStrictEqual([1]);

    fireEvent.click(reloadButton);

    await screen.findByDisplayValue("Password Reset B");
    fireEvent.change(screen.getByLabelText<HTMLInputElement>("Template name"), {
      target: { value: "Password Reset Merged" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await expect.poll(() => savedRevisions).toStrictEqual([1, 2]);
  });
});
