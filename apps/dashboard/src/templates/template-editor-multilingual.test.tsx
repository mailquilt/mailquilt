import { createEmail, richText } from "@mailquilt/core";
import type { BlocksDocument } from "@mailquilt/editor";
import {
  Organization,
  TemplateIdSchema,
  TemplateUpdateDraft,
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
import { afterEach, describe, expect, it } from "vitest";

import {
  ACME,
  BOLT,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { EditTemplatePage } from "./template-editor-page.tsx";
import {
  removeTemplateLocaleVariantDraft,
  resolveTemplateActiveLocaleView,
  setTemplateDefaultLocaleDraft,
} from "./template-languages.tsx";
import {
  emptyTemplateProofingHandler,
  TEMPLATE_VERSION_DEFAULTS,
  unconfiguredAiWritingHandler,
} from "./test-templates.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);
const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");
const TEMPLATE_URL = `*/api/organizations/${ACME.id}/templates/${TEMPLATE_ID}`;
const decodeUpdateDraft = Schema.decodeUnknownSync(TemplateUpdateDraft);

const installBaseHandlers = (options?: {
  readonly imageUploadsEnabled?: boolean;
}) => {
  server.use(
    http.get("*/api/organizations", () => HttpResponse.json([ACME, BOLT])),
    http.get("*/api/instance", () =>
      HttpResponse.json({
        hosted: false,
        imageUploadsEnabled: options?.imageUploadsEnabled ?? false,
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
    ),
    http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
      HttpResponse.json([])
    ),
    http.get(`*/api/organizations/${ACME.id}/blocks`, () =>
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
    unconfiguredAiWritingHandler(),
    emptyTemplateProofingHandler()
  );
};

const getPreviewIframeSrcDoc = () =>
  document.querySelector("iframe")?.getAttribute("srcdoc") ?? "";

const readTextareaValue = (element: HTMLElement) =>
  element instanceof HTMLTextAreaElement ? element.value : "";

const selectLocaleFromSwitcher = async (pattern: RegExp) => {
  const trigger = screen.getByRole("button", { name: /^Language:/iu });
  fireEvent.click(trigger);

  const list = await screen.findByRole("list", { name: "Language variants" });
  const rowButton = within(list).getByRole("button", { name: pattern });
  fireEvent.click(rowButton);
};

const openLocaleSwitcherList = async () => {
  const trigger = screen.getByRole("button", { name: /^Language:/iu });
  fireEvent.click(trigger);

  return await screen.findByRole("list", { name: "Language variants" });
};

describe("Template Studio multilingual, concurrency, clone, and focus regressions", () => {
  afterEach(() => {
    cleanup();
    window.happyDOM?.setViewport({ height: 768, width: 1024 });
  });

  it("compiles active non-default MJML locale and preserves its preview after save (S2A-1)", async () => {
    const savedTemplate = {
      ...TEMPLATE_VERSION_DEFAULTS,
      createdAt: "2026-12-04T10:00:00.000Z",
      defaultLocale: "en" as const,
      document: null,
      format: "mjml" as const,
      html: "<div>ENGLISH_SAVED_HTML</div>",
      id: TEMPLATE_ID,
      locales: ["en", "de"] as const,
      localeVariants: [
        {
          html: "<div>GERMAN_SAVED_HTML</div>",
          locale: "de" as const,
          markdown: null,
          mjml: "<mjml><mj-body><mj-section><mj-column><mj-text>GERMAN_SAVED_SOURCE</mj-text></mj-column></mj-section></mj-body></mjml>",
          preheader: null,
          subject: "Hallo",
          text: "GERMAN_SAVED_HTML",
        },
      ],
      markdown: null,
      mjml: "<mjml><mj-body><mj-section><mj-column><mj-text>ENGLISH_SAVED_SOURCE</mj-text></mj-column></mj-section></mj-body></mjml>",
      name: "Multilingual MJML",
      requiredVariables: [],
      subject: "Hello",
      text: "ENGLISH_SAVED_HTML",
      updatedAt: "2026-12-04T12:00:00.000Z",
    };

    let lastPutBody: typeof TemplateUpdateDraft.Type | null = null;

    installBaseHandlers();
    server.use(
      http.get(TEMPLATE_URL, () => HttpResponse.json(savedTemplate)),
      http.put(TEMPLATE_URL, async ({ request }) => {
        const body = decodeUpdateDraft(await request.json());
        lastPutBody = body;

        return HttpResponse.json({
          ...savedTemplate,
          html: body.html ?? savedTemplate.html,
          localeVariants: (body.localeVariants ?? []).map((variant) => ({
            html: variant.html,
            locale: variant.locale,
            markdown: variant.markdown ?? null,
            mjml: variant.mjml ?? null,
            preheader: variant.preheader ?? null,
            subject: variant.subject ?? null,
            text: variant.text ?? variant.html,
          })),
          mjml: body.mjml ?? savedTemplate.mjml,
          revision: 2,
        });
      })
    );

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    const textarea = await screen.findByLabelText("MJML");

    expect({
      initialPreviewHasEnglish:
        getPreviewIframeSrcDoc().includes("ENGLISH_SAVED_HTML"),
      initialSourceHasEnglish: readTextareaValue(textarea).includes(
        "ENGLISH_SAVED_SOURCE"
      ),
    }).toStrictEqual({
      initialPreviewHasEnglish: true,
      initialSourceHasEnglish: true,
    });

    await selectLocaleFromSwitcher(/Deutsch/iu);

    await waitFor(() => {
      expect({
        dePreviewHasSavedGerman:
          getPreviewIframeSrcDoc().includes("GERMAN_SAVED_HTML"),
        deSourceHasSavedGerman: readTextareaValue(textarea).includes(
          "GERMAN_SAVED_SOURCE"
        ),
      }).toStrictEqual({
        dePreviewHasSavedGerman: true,
        deSourceHasSavedGerman: true,
      });
    });

    fireEvent.change(textarea, {
      target: {
        value:
          "<mjml><mj-body><mj-section><mj-column><mj-text>EDITED_GERMAN_CONTENT</mj-text></mj-column></mj-section></mj-body></mjml>",
      },
    });

    await waitFor(
      () => {
        const srcDoc = getPreviewIframeSrcDoc();

        expect({
          hasEditedDe: srcDoc.includes("EDITED_GERMAN_CONTENT"),
          hasEnglish: srcDoc.includes("ENGLISH_SAVED_HTML"),
        }).toStrictEqual({
          hasEditedDe: true,
          hasEnglish: false,
        });
      },
      { timeout: 5000 }
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(lastPutBody).not.toBeNull();
    });

    const srcDocAfterSave = getPreviewIframeSrcDoc();

    expect({
      afterSaveHasEditedDe: srcDocAfterSave.includes("EDITED_GERMAN_CONTENT"),
      afterSaveHasEnglish: srcDocAfterSave.includes("ENGLISH_SAVED_SOURCE"),
    }).toStrictEqual({
      afterSaveHasEditedDe: true,
      afterSaveHasEnglish: false,
    });
  });

  it("applies an in-flight image upload strictly to its originating locale after switching tabs (S2A-3)", async () => {
    const htmlTemplate = {
      ...TEMPLATE_VERSION_DEFAULTS,
      createdAt: "2026-12-04T10:00:00.000Z",
      defaultLocale: "en" as const,
      document: null,
      format: "html" as const,
      html: "<p>ENGLISH_ORIGINAL</p>",
      id: TEMPLATE_ID,
      locales: ["en", "de"] as const,
      localeVariants: [
        {
          html: "<p>GERMAN_BODY</p>",
          locale: "de" as const,
          markdown: null,
          mjml: null,
          preheader: null,
          subject: "Hallo",
          text: "GERMAN_BODY",
        },
      ],
      markdown: null,
      mjml: null,
      name: "Multilingual HTML",
      requiredVariables: [],
      subject: "Hello",
      text: "ENGLISH_ORIGINAL",
      updatedAt: "2026-12-04T12:00:00.000Z",
    };

    const uploadGate = Promise.withResolvers<undefined>();

    installBaseHandlers({ imageUploadsEnabled: true });
    server.use(
      http.get(TEMPLATE_URL, () => HttpResponse.json(htmlTemplate)),
      http.post(`*/api/organizations/${ACME.id}/images`, async () => {
        await uploadGate.promise;

        return HttpResponse.json(
          {
            byteSize: 128,
            contentType: "image/png",
            createdAt: "2026-12-04T12:00:00.000Z",
            filename: "pic.png",
            id: "img_01h455vb4pex5vsknk084sn02q",
            url: "https://cdn.example.com/pic.png",
          },
          { status: 201 }
        );
      })
    );

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    const textarea = await screen.findByLabelText("HTML");

    await screen.findByRole("button", {
      name: "Upload image into HTML source",
    });

    const fileInput =
      document.querySelector<HTMLInputElement>('input[type="file"]');

    expect({
      hasFileInput: fileInput !== null,
      initialHtml: readTextareaValue(textarea),
    }).toStrictEqual({
      hasFileInput: true,
      initialHtml: "<p>ENGLISH_ORIGINAL</p>",
    });

    const file = new File(["png-bytes"], "pic.png", { type: "image/png" });

    if (fileInput !== null) {
      fireEvent.change(fileInput, { target: { files: [file] } });
    }

    await selectLocaleFromSwitcher(/Deutsch/iu);

    await waitFor(() => {
      expect({
        deBody: readTextareaValue(textarea),
        uploading: screen
          .getByRole("button", { name: "Upload image into HTML source" })
          .getAttribute("aria-busy"),
      }).toStrictEqual({
        deBody: "<p>GERMAN_BODY</p>",
        uploading: "true",
      });
    });

    uploadGate.resolve(undefined);

    await waitFor(() => {
      expect(
        screen
          .getByRole("button", { name: "Upload image into HTML source" })
          .getAttribute("aria-busy")
      ).not.toBe("true");
    });

    const germanAfterUpload = readTextareaValue(textarea);

    await selectLocaleFromSwitcher(/English/iu);

    await waitFor(() => {
      const englishAfterUpload = readTextareaValue(textarea);

      expect({
        englishHasImage: englishAfterUpload.includes("pic.png"),
        englishHasOriginal: englishAfterUpload.includes(
          "<p>ENGLISH_ORIGINAL</p>"
        ),
        englishLeakedGerman: englishAfterUpload.includes("GERMAN_BODY"),
        germanAfterUpload,
      }).toStrictEqual({
        englishHasImage: true,
        englishHasOriginal: true,
        englishLeakedGerman: false,
        germanAfterUpload: "<p>GERMAN_BODY</p>",
      });
    });
  });

  it("applies RTL direction, locale chips, and active-locale footer in CodeTemplatePane (S2B-3)", async () => {
    const markdownTemplate = {
      ...TEMPLATE_VERSION_DEFAULTS,
      createdAt: "2026-12-04T10:00:00.000Z",
      defaultLocale: "en" as const,
      document: null,
      format: "markdown" as const,
      html: "<p>Hello world</p>",
      id: TEMPLATE_ID,
      locales: ["en", "ar"] as const,
      localeVariants: [
        {
          html: "<p>مرحبا بالعالم</p>",
          locale: "ar" as const,
          markdown: "# مرحبا بالعالم",
          mjml: null,
          preheader: null,
          subject: "أهلا بك",
          text: "مرحبا بالعالم",
        },
      ],
      markdown: "# Hello world",
      mjml: null,
      name: "Multilingual Markdown",
      requiredVariables: [],
      subject: "Welcome",
      text: "Hello world",
      updatedAt: "2026-12-04T12:00:00.000Z",
    };

    installBaseHandlers();
    server.use(
      http.get(TEMPLATE_URL, () => HttpResponse.json(markdownTemplate))
    );

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    const subjectInput = await screen.findByLabelText(
      "Default subject (optional)"
    );

    const markdownTextarea = screen.getByLabelText("Markdown");

    expect({
      enMarkdownDir: markdownTextarea.getAttribute("dir"),
      enSubjectDir: subjectInput.getAttribute("dir"),
    }).toStrictEqual({
      enMarkdownDir: null,
      enSubjectDir: null,
    });

    await selectLocaleFromSwitcher(/العربية/iu);

    await waitFor(() => {
      expect({
        arMarkdownDir: markdownTextarea.getAttribute("dir"),
        arSubjectDir: subjectInput.getAttribute("dir"),
      }).toStrictEqual({
        arMarkdownDir: "rtl",
        arSubjectDir: "rtl",
      });
    });

    const previewSubject = await screen.findByText("أهلا بك");
    fireEvent.click(screen.getByRole("button", { name: "Show footer" }));

    await waitFor(() => {
      const srcDoc = getPreviewIframeSrcDoc();

      expect({
        hasArabicUnsubscribe: srcDoc.includes("إلغاء الاشتراك"),
        hasEnglishUnsubscribe: srcDoc.includes(">Unsubscribe<"),
        hasRtlDir: srcDoc.includes('dir="rtl"'),
        hasRtlLang: srcDoc.includes('lang="ar"'),
        inboxSubjectDir: previewSubject.getAttribute("dir"),
      }).toStrictEqual({
        hasArabicUnsubscribe: true,
        hasEnglishUnsubscribe: false,
        hasRtlDir: true,
        hasRtlLang: true,
        inboxSubjectDir: "rtl",
      });
    });
  });

  it("prunes visual document translations on remove, rebases defaultLocale, and computes real tab readiness (S2B-4)", () => {
    const baseDoc = createEmail();

    const firstRow = {
      columns: [
        {
          blocks: [
            {
              id: "blk_1",
              props: { content: richText("Hello") },
              type: "text" as const,
            },
          ],
          id: "col_1",
          props: {},
          width: 100,
        },
      ],
      id: "row_1",
      props: {},
    };

    const visualDoc: BlocksDocument = {
      ...baseDoc,
      rows: [firstRow],
      translations: {
        de: {
          blocks: {
            blk_1: { content: richText("Hallo") },
          },
          direction: "ltr" as const,
        },
      },
    };

    const draft = {
      defaultLocale: "en" as const,
      documentValue: visualDoc,
      format: "visual" as const,
      htmlSource: "<p>Hello</p>",
      localeVariants: [
        {
          html: "",
          locale: "de" as const,
          markdown: "",
          mjml: "",
          preheader: "",
          subject: "Hallo",
          text: "",
        },
        {
          html: "",
          locale: "fr" as const,
          markdown: "",
          mjml: "",
          preheader: "",
          subject: "",
          text: "",
        },
      ],
      markdownSource: "",
      mjmlSource: "",
      subject: "Hello",
    };

    const readiness = resolveTemplateActiveLocaleView(
      draft.defaultLocale,
      "en",
      draft.localeVariants,
      {
        documentValue: draft.documentValue,
        format: "visual",
        htmlSource: draft.htmlSource,
        markdownSource: "",
        mjmlErrorLocales: new Set(),
        mjmlSource: "",
        subject: draft.subject,
      }
    );

    const mjmlReadiness = resolveTemplateActiveLocaleView(
      "en",
      "de",
      [
        {
          html: "",
          locale: "de",
          markdown: "",
          mjml: "",
          preheader: "",
          subject: "",
          text: "",
        },
      ],
      {
        documentValue: baseDoc,
        format: "mjml",
        htmlSource: "",
        markdownSource: "",
        mjmlErrorLocales: new Set(["de"]),
        mjmlSource: "<mjml><mj-body></mj-body></mjml>",
        subject: "",
      }
    );

    const removed = removeTemplateLocaleVariantDraft(draft, "de");
    const promoted = setTemplateDefaultLocaleDraft(draft, "de");

    expect({
      mjmlTabs: mjmlReadiness.tabEntries,
      promotedDefault: promoted.defaultLocale,
      promotedDocLang: promoted.documentValue.settings.language,
      promotedHasEnTranslation:
        promoted.documentValue.translations?.en !== undefined,
      promotedHasDeTranslation:
        promoted.documentValue.translations?.de !== undefined,
      promotedSubject: promoted.subject,
      promotedVariants: promoted.localeVariants.map((v) => v.locale),
      removedTranslations: removed.documentValue.translations,
      removedVariants: removed.localeVariants.map((v) => v.locale),
      visualTabs: readiness.tabEntries,
    }).toStrictEqual({
      mjmlTabs: [
        { hasError: false, isDefault: true, locale: "en", ready: true },
        { hasError: true, isDefault: false, locale: "de", ready: false },
      ],
      promotedDefault: "de",
      promotedDocLang: "de",
      promotedHasDeTranslation: false,
      promotedHasEnTranslation: true,
      promotedSubject: "Hallo",
      promotedVariants: ["en", "fr"],
      removedTranslations: undefined,
      removedVariants: ["fr"],
      visualTabs: [
        { hasError: false, isDefault: true, locale: "en", ready: true },
        { hasError: false, isDefault: false, locale: "de", ready: true },
        { hasError: false, isDefault: false, locale: "fr", ready: false },
      ],
    });
  });

  it("lets users set default locale, remove a variant, and reflects empty-locale readiness in the UI (S2B-4)", async () => {
    const htmlTemplate = {
      ...TEMPLATE_VERSION_DEFAULTS,
      createdAt: "2026-12-04T10:00:00.000Z",
      defaultLocale: "en" as const,
      document: null,
      format: "html" as const,
      html: "<p>Hello</p>",
      id: TEMPLATE_ID,
      locales: ["en", "de"] as const,
      localeVariants: [
        {
          html: "<p>Hallo</p>",
          locale: "de" as const,
          markdown: null,
          mjml: null,
          preheader: null,
          subject: "Hallo",
          text: "Hallo",
        },
      ],
      markdown: null,
      mjml: null,
      name: "Locale Controls",
      requiredVariables: [],
      subject: "Hello",
      text: "Hello",
      updatedAt: "2026-12-04T12:00:00.000Z",
    };

    let savedPayload: typeof TemplateUpdateDraft.Type | null = null;

    installBaseHandlers();
    server.use(
      http.get(TEMPLATE_URL, () => HttpResponse.json(htmlTemplate)),
      http.put(TEMPLATE_URL, async ({ request }) => {
        const body = decodeUpdateDraft(await request.json());
        savedPayload = body;

        return HttpResponse.json({
          ...htmlTemplate,
          defaultLocale: body.defaultLocale ?? htmlTemplate.defaultLocale,
          html: body.html ?? htmlTemplate.html,
          localeVariants: (body.localeVariants ?? []).map((variant) => ({
            html: variant.html,
            locale: variant.locale,
            markdown: variant.markdown ?? null,
            mjml: variant.mjml ?? null,
            preheader: variant.preheader ?? null,
            subject: variant.subject ?? null,
            text: variant.text ?? variant.html,
          })),
          revision: 2,
          subject: body.subject ?? null,
        });
      })
    );

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    await screen.findByLabelText("HTML");
    expect(
      screen.getByRole("button", {
        name: "Language: English (2 languages, 2/2 ready)",
      })
    ).toBeDefined();

    await selectLocaleFromSwitcher(/Deutsch/iu);
    fireEvent.change(screen.getByLabelText("HTML"), { target: { value: "" } });

    await waitFor(() => {
      expect(
        screen.getByRole("button", {
          name: "Language: German (2 languages, 1/2 ready)",
        })
      ).toBeDefined();
    });

    fireEvent.change(screen.getByLabelText("HTML"), {
      target: { value: "<p>Hallo Welt</p>" },
    });

    const list = await openLocaleSwitcherList();
    fireEvent.click(
      within(list).getByRole("button", { name: "Set German as default" })
    );

    await waitFor(() => {
      const updatedList = screen.getByRole("list", {
        name: "Language variants",
      });

      expect(
        within(updatedList).getByRole("button", { name: /Deutsch.*Default/iu })
      ).toBeDefined();
    });

    fireEvent.click(
      within(screen.getByRole("list", { name: "Language variants" })).getByRole(
        "button",
        { name: "Remove English" }
      )
    );

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    await waitFor(() => {
      expect(
        screen.queryByRole("list", { name: "Language variants" })
      ).toBeNull();
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect({
        defaultLocale: savedPayload?.defaultLocale,
        html: savedPayload?.html,
        variantCount: savedPayload?.localeVariants?.length,
      }).toStrictEqual({
        defaultLocale: "de",
        html: "<p>Hallo Welt</p>",
        variantCount: 0,
      });
    });
  });

  it("shows the saved template name with an unsaved-edits note in CloneToOrganizationDialog when dirty (P2-1)", async () => {
    const htmlTemplate = {
      ...TEMPLATE_VERSION_DEFAULTS,
      createdAt: "2026-12-04T10:00:00.000Z",
      defaultLocale: "en" as const,
      document: null,
      format: "html" as const,
      html: "<p>Hello</p>",
      id: TEMPLATE_ID,
      locales: ["en"] as const,
      localeVariants: [],
      markdown: null,
      mjml: null,
      name: "Saved Receipt Name",
      requiredVariables: [],
      subject: "Hello",
      text: "Hello",
      updatedAt: "2026-12-04T12:00:00.000Z",
    };

    installBaseHandlers();
    server.use(http.get(TEMPLATE_URL, () => HttpResponse.json(htmlTemplate)));

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    const nameInput = await screen.findByLabelText("Template name");
    fireEvent.change(nameInput, { target: { value: "Unsaved Local Rename" } });

    fireEvent.click(
      screen.getByRole("button", { name: "More template actions" })
    );

    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Clone to another organization",
      })
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Clone “Saved Receipt Name”",
    });

    expect({
      hasExactSubtitle:
        within(dialog).queryByText(
          "HTML template · Draft (unsaved edits excluded)"
        ) !== null,
      hasSavedName:
        within(dialog).queryByRole("heading", {
          name: "Clone “Saved Receipt Name”",
        }) !== null,
      hasUnsavedName:
        within(dialog).queryByText("Unsaved Local Rename") !== null,
    }).toStrictEqual({
      hasExactSubtitle: true,
      hasSavedName: true,
      hasUnsavedName: false,
    });
  });

  it("returns focus to the visible overflow menu trigger when closing Comments or Share on <sm viewports (S2A-5)", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });

    const htmlTemplate = {
      ...TEMPLATE_VERSION_DEFAULTS,
      createdAt: "2026-12-04T10:00:00.000Z",
      defaultLocale: "en" as const,
      document: null,
      format: "html" as const,
      html: "<p>Hello</p>",
      id: TEMPLATE_ID,
      locales: ["en"] as const,
      localeVariants: [],
      markdown: null,
      mjml: null,
      name: "Phone Focus Template",
      requiredVariables: [],
      subject: "Hello",
      text: "Hello",
      updatedAt: "2026-12-04T12:00:00.000Z",
    };

    installBaseHandlers();
    server.use(http.get(TEMPLATE_URL, () => HttpResponse.json(htmlTemplate)));

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    const overflowButton = await screen.findByRole("button", {
      name: "More template actions",
    });

    fireEvent.click(overflowButton);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Comments" }));

    const commentsDialog = await screen.findByRole("dialog", {
      name: /Comments/iu,
    });

    fireEvent.click(
      within(commentsDialog).getByRole("button", { name: "Close" })
    );

    await waitFor(() => {
      expect(document.activeElement).toBe(overflowButton);
    });

    fireEvent.click(overflowButton);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Share proofing link" })
    );

    const shareDialog = await screen.findByRole("dialog", {
      name: /Share/iu,
    });

    fireEvent.click(within(shareDialog).getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(document.activeElement).toBe(overflowButton);
    });
  });

  it("clears the MJML error banner when reverting invalid source back to previously valid MJML after save fails", async () => {
    const validMjml =
      "<mjml><mj-body><mj-section><mj-column><mj-text>VALID_EN</mj-text></mj-column></mj-section></mj-body></mjml>";

    const mjmlTemplate = {
      ...TEMPLATE_VERSION_DEFAULTS,
      createdAt: "2026-12-04T10:00:00.000Z",
      defaultLocale: "en" as const,
      document: null,
      format: "mjml" as const,
      html: "<div>VALID_EN</div>",
      id: TEMPLATE_ID,
      locales: ["en"] as const,
      localeVariants: [],
      markdown: null,
      mjml: validMjml,
      name: "MJML Error Recovery",
      requiredVariables: [],
      subject: "Hello",
      text: "VALID_EN",
      updatedAt: "2026-12-04T12:00:00.000Z",
    };

    installBaseHandlers();
    server.use(http.get(TEMPLATE_URL, () => HttpResponse.json(mjmlTemplate)));

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    const textarea = await screen.findByLabelText("MJML");
    fireEvent.change(textarea, { target: { value: "<not-mjml>" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await screen.findAllByRole("alert");

    fireEvent.change(textarea, { target: { value: validMjml } });

    await waitFor(
      () => {
        expect(screen.queryAllByRole("alert")).toHaveLength(0);
      },
      { timeout: 5000 }
    );
  });

  it("gates inactive format fields in setTemplateDefaultLocaleDraft without leaking starters", () => {
    const baseDoc = createEmail();

    const visualPromoted = setTemplateDefaultLocaleDraft(
      {
        defaultLocale: "en" as const,
        documentValue: baseDoc,
        format: "visual" as const,
        htmlSource: "<p>STARTER_HTML</p>",
        localeVariants: [
          {
            html: "<p>RENDERED_DE</p>",
            locale: "de" as const,
            markdown: "# STALE_MD",
            mjml: "<mjml>STALE_MJML</mjml>",
            preheader: "",
            subject: "Hallo",
            text: "",
          },
        ],
        markdownSource: "# STARTER_MD",
        mjmlSource: "<mjml>STARTER_MJML</mjml>",
        subject: "Hello",
      },
      "de"
    );

    const markdownPromoted = setTemplateDefaultLocaleDraft(
      {
        defaultLocale: "en" as const,
        documentValue: baseDoc,
        format: "markdown" as const,
        htmlSource: "<p>STARTER_HTML</p>",
        localeVariants: [
          {
            html: "<p>RENDERED_DE</p>",
            locale: "de" as const,
            markdown: "# DE_MD",
            mjml: "<mjml>STALE_MJML</mjml>",
            preheader: "",
            subject: "Hallo",
            text: "",
          },
        ],
        markdownSource: "# EN_MD",
        mjmlSource: "<mjml>STARTER_MJML</mjml>",
        subject: "Hello",
      },
      "de"
    );

    expect({
      markdownEnVariant: markdownPromoted.localeVariants[0],
      markdownHtmlSource: markdownPromoted.htmlSource,
      markdownMjmlSource: markdownPromoted.mjmlSource,
      markdownSource: markdownPromoted.markdownSource,
      visualEnVariant: visualPromoted.localeVariants[0],
      visualHtmlSource: visualPromoted.htmlSource,
      visualMarkdownSource: visualPromoted.markdownSource,
      visualMjmlSource: visualPromoted.mjmlSource,
    }).toStrictEqual({
      markdownEnVariant: {
        html: "",
        locale: "en",
        markdown: "# EN_MD",
        mjml: "",
        preheader: "",
        subject: "Hello",
        text: "",
      },
      markdownHtmlSource: "<p>STARTER_HTML</p>",
      markdownMjmlSource: "<mjml>STARTER_MJML</mjml>",
      markdownSource: "# DE_MD",
      visualEnVariant: {
        html: "",
        locale: "en",
        markdown: "",
        mjml: "",
        preheader: "",
        subject: "Hello",
        text: "",
      },
      visualHtmlSource: "<p>STARTER_HTML</p>",
      visualMarkdownSource: "# STARTER_MD",
      visualMjmlSource: "<mjml>STARTER_MJML</mjml>",
    });
  });

  it("manages row focus on promote and remove inside the unified LocaleSwitcher popover and phone sheet", async () => {
    const htmlTemplate = {
      ...TEMPLATE_VERSION_DEFAULTS,
      createdAt: "2026-12-04T10:00:00.000Z",
      defaultLocale: "en" as const,
      document: null,
      format: "html" as const,
      html: "<p>Hello</p>",
      id: TEMPLATE_ID,
      locales: ["en", "de", "fr"] as const,
      localeVariants: [
        {
          html: "<p>Hallo</p>",
          locale: "de" as const,
          markdown: null,
          mjml: null,
          preheader: null,
          subject: "Hallo",
          text: "Hallo",
        },
        {
          html: "<p>Bonjour</p>",
          locale: "fr" as const,
          markdown: null,
          mjml: null,
          preheader: null,
          subject: "Bonjour",
          text: "Bonjour",
        },
      ],
      markdown: null,
      mjml: null,
      name: "Bar Focus Template",
      requiredVariables: [],
      subject: "Hello",
      text: "Hello",
      updatedAt: "2026-12-04T12:00:00.000Z",
    };

    installBaseHandlers();
    server.use(http.get(TEMPLATE_URL, () => HttpResponse.json(htmlTemplate)));

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    await screen.findByLabelText("HTML");
    const list = await openLocaleSwitcherList();

    fireEvent.click(
      within(list).getByRole("button", { name: "Set German as default" })
    );

    await waitFor(() => {
      expect(document.activeElement).toBe(
        within(
          screen.getByRole("list", { name: "Language variants" })
        ).getByRole("button", { name: "Set French as default" })
      );
    });

    fireEvent.click(
      within(screen.getByRole("list", { name: "Language variants" })).getByRole(
        "button",
        { name: "Remove French" }
      )
    );

    await waitFor(() => {
      expect(document.activeElement).toBe(
        within(
          screen.getByRole("list", { name: "Language variants" })
        ).getByRole("button", { name: "Remove English" })
      );
    });

    cleanup();
    window.happyDOM?.setViewport({ height: 844, width: 390 });

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    await screen.findByLabelText("HTML");
    fireEvent.click(screen.getByRole("button", { name: /^Language:/iu }));

    const sheet = await screen.findByRole("dialog", { name: "Languages" });
    fireEvent.click(
      within(sheet).getByRole("button", { name: "Remove German" })
    );

    await waitFor(() => {
      expect(document.activeElement).toBe(
        within(sheet).getByRole("button", { name: "Remove French" })
      );
    });
  });

  it("manages row focus, per-locale labels, and nested Escape dismiss guard inside TemplateLanguagesSheet", async () => {
    const htmlTemplate = {
      ...TEMPLATE_VERSION_DEFAULTS,
      createdAt: "2026-12-04T10:00:00.000Z",
      defaultLocale: "en" as const,
      document: null,
      format: "html" as const,
      html: "<p>Hello</p>",
      id: TEMPLATE_ID,
      locales: ["en", "de", "fr"] as const,
      localeVariants: [
        {
          html: "<p>Hallo</p>",
          locale: "de" as const,
          markdown: null,
          mjml: null,
          preheader: null,
          subject: "Hallo",
          text: "Hallo",
        },
        {
          html: "<p>Bonjour</p>",
          locale: "fr" as const,
          markdown: null,
          mjml: null,
          preheader: null,
          subject: "Bonjour",
          text: "Bonjour",
        },
      ],
      markdown: null,
      mjml: null,
      name: "Sheet Focus Template",
      requiredVariables: [],
      subject: "Hello",
      text: "Hello",
      updatedAt: "2026-12-04T12:00:00.000Z",
    };

    installBaseHandlers();
    server.use(http.get(TEMPLATE_URL, () => HttpResponse.json(htmlTemplate)));

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    await screen.findByLabelText("HTML");

    fireEvent.click(
      screen.getByRole("button", { name: "More template actions" })
    );

    fireEvent.click(await screen.findByRole("menuitem", { name: "Languages" }));

    const dialog = await screen.findByRole("dialog", { name: "Languages" });

    expect({
      hasSetFrenchDefault:
        within(dialog).queryByRole("button", {
          name: "Set French as default",
        }) !== null,
      hasSetGermanDefault:
        within(dialog).queryByRole("button", {
          name: "Set German as default",
        }) !== null,
    }).toStrictEqual({
      hasSetFrenchDefault: true,
      hasSetGermanDefault: true,
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Remove German" })
    );

    await waitFor(() => {
      expect(document.activeElement).toBe(
        within(dialog).getByRole("button", { name: "Remove French" })
      );
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Set French as default" })
    );

    await waitFor(() => {
      expect(document.activeElement).toBe(
        within(dialog).getByRole("button", { name: "Set English as default" })
      );
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Remove English" })
    );

    const addLocaleBtn = within(dialog).getByRole("button", {
      name: "Add language",
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(addLocaleBtn);
    });

    fireEvent.click(addLocaleBtn);

    const searchInput = await screen.findByPlaceholderText(
      "Search 50 languages…"
    );

    fireEvent.keyDown(searchInput, { key: "Escape" });

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Languages" })
      ).not.toBeNull();
    });
  });
});
