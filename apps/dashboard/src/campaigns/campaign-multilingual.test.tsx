import {
  createEmail,
  headingText,
  loadBlocksDocument,
  richText,
  richTextToPlainText,
} from "@mailquilt/core";
import type { MailquiltEditor } from "@mailquilt/editor";
import {
  Campaign,
  CampaignIdSchema,
  Organization,
  TemplateIdSchema,
} from "@repo/domain";
import type { SegmentDefinition } from "@repo/domain";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import {
  compileDraftRule,
  definitionToDraft,
  summarizeSegmentDefinition,
} from "../audience/segments/segment-summary.ts";
import { LocaleSwitcher } from "../i18n/locale-ui.tsx";
import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { EditTemplatePage } from "../templates/template-editor-page.tsx";
import { TEMPLATE_VERSION_DEFAULTS } from "../templates/test-templates.ts";
import { server } from "../test-setup.ts";
import { EditCampaignPage } from "./campaign-form-pages.tsx";
import { CampaignPage } from "./campaign-page.tsx";
import {
  addCampaignLocaleVariant,
  removeCampaignLocaleVariant,
  setCampaignDefaultLocale,
  validateStudioFields,
} from "./campaign-studio-state.ts";
import type { CampaignStudioDraft } from "./campaign-studio-state.ts";
import {
  CAMPAIGN,
  DRAFT,
  ORGANIZATION,
  POSTMARK,
  ready,
  ROAST,
  SENT,
} from "./test-campaigns.ts";

const CampaignJson = Schema.toCodecJson(Campaign);

const testOrg = Schema.decodeUnknownSync(Organization)(ACME);
const DRAFT_CAMPAIGN_ID = CampaignIdSchema.make(DRAFT.id);
const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02m");
const Body = Schema.Record(Schema.String, Schema.Unknown);

const makeMultilingualVisualDoc = ({
  arText = "النص العربي",
  deText = "Deutscher Text",
  enText = "English base copy",
  frText = "Texte français",
}: {
  readonly arText?: string;
  readonly deText?: string;
  readonly enText?: string;
  readonly frText?: string;
} = {}) => {
  const base = createEmail();

  return {
    ...base,
    rows: [
      {
        columns: [
          {
            blocks: [
              {
                id: "blk_head_1",
                props: {
                  content: headingText("English heading"),
                  level: 1 as const,
                },
                type: "heading" as const,
              },
              {
                id: "blk_text_1",
                props: { content: richText(enText) },
                type: "text" as const,
              },
              {
                id: "blk_btn_1",
                props: {
                  href: "https://fernhill.example/en",
                  label: "Shop now",
                },
                type: "button" as const,
              },
            ],
            id: "col_1",
            props: {},
            width: 100,
          },
        ],
        id: "row_1",
        props: {},
      },
    ],
    settings: {
      ...base.settings,
      direction: "ltr" as const,
      language: "en",
      plainText: "English plain text",
      preheader: "English preheader",
    },
    translations: {
      ar: {
        blocks: {
          blk_text_1: { content: richText(arText) },
        },
        direction: "rtl" as const,
      },
      de: {
        blocks: {
          blk_text_1: { content: richText(deText) },
        },
      },
      fr: {
        blocks: {
          blk_btn_1: {
            href: "https://fernhill.example/fr",
            label: "Acheter",
          },
          blk_head_1: { content: headingText("Titre français") },
          blk_text_1: { content: richText(frText) },
        },
        direction: "ltr" as const,
        plainText: "Texte brut français",
        preheader: "Pré-en-tête français",
      },
    },
  };
};

const makeDraft = (overrides: Partial<CampaignStudioDraft> = {}) =>
  ({
    abAxis: "subject_preheader",
    abEnabled: false,
    abEvaluationWindowHours: 4,
    abExtraVariants: [],
    abSamplePercent: 20,
    abVariantBDocument: createEmail(),
    abVariantBFormat: "visual",
    abVariantBHtml: "",
    abVariantBMarkdown: "",
    abVariantBPreheader: "",
    abVariantBSubject: "",
    abWinningMetric: "manual",
    defaultLocale: "en",
    document: createEmail(),
    excludedListIds: [],
    excludedSegmentIds: [],
    format: "html",
    fromEmail: "hello@fernhill.example",
    fromName: "Fernhill Coffee",
    html: "<p>Hello world</p>",
    listIds: [],
    localeVariants: [],
    markdown: "",
    preheader: "",
    providerConnectionId: null,
    replyTo: "",
    sampleFirst: false,
    segmentIds: [],
    subject: "Autumn harvest",
    trackClicks: false,
    trackOpens: false,
    utmCampaign: "",
    utmContent: "",
    utmEnabled: false,
    utmMedium: "email",
    utmOverwriteExisting: false,
    utmSource: "mailquilt",
    utmTerm: "",
    warmupCustomLimits: "",
    warmupEnabled: false,
    warmupIntervalHours: "24",
    warmupPreset: "standard",
    ...overrides,
  }) satisfies CampaignStudioDraft;

const readVisualSnapshot = (doc: CampaignStudioDraft["document"]) => {
  const blocks = doc.rows[0]?.columns[0]?.blocks ?? [];
  const head = blocks.find((block) => block.id === "blk_head_1");
  const text = blocks.find((block) => block.id === "blk_text_1");
  const btn = blocks.find((block) => block.id === "blk_btn_1");

  return {
    buttonLabel: btn?.type === "button" ? btn.props.label : "",
    direction: doc.settings.direction,
    heading:
      head?.type === "heading" ? richTextToPlainText(head.props.content) : "",
    language: doc.settings.language,
    plainText: doc.settings.plainText,
    preheader: doc.settings.preheader,
    text: text?.type === "text" ? richTextToPlainText(text.props.content) : "",
    valid: loadBlocksDocument(doc).ok,
  };
};

describe("multilingual campaign studio state and UI", () => {
  it("adds, promotes to default, and removes locale variants while validating mutual exclusion with A/B tests", () => {
    const withDe = addCampaignLocaleVariant(makeDraft(), "de");

    const errorsMissingSubject = validateStudioFields(withDe);

    const conflictErrors = validateStudioFields({
      ...withDe,
      abEnabled: true,
      abVariantBSubject: "Variant B",
    });

    expect({
      hasConflict: conflictErrors.localeConflict !== undefined,
      hasMissingSubject:
        errorsMissingSubject.localeVariants?.de?.subject !== undefined,
      locales: withDe.localeVariants.map((variant) => variant.locale),
    }).toStrictEqual({
      hasConflict: true,
      hasMissingSubject: true,
      locales: ["de"],
    });

    const withDeFilled: CampaignStudioDraft = {
      ...withDe,
      localeVariants: [
        {
          html: "<p>Hallo</p>",
          locale: "de",
          markdown: "",
          preheader: "Frisch",
          subject: "Herbsternte",
        },
      ],
    };

    const promoted = setCampaignDefaultLocale(withDeFilled, "de");
    const removed = removeCampaignLocaleVariant(promoted, "en");

    expect({
      promotedDefault: promoted.defaultLocale,
      promotedSubject: promoted.subject,
      promotedVariantLocales: promoted.localeVariants.map(
        (variant) => variant.locale
      ),
      promotedVariantSubject: promoted.localeVariants[0]?.subject,
      remainingAfterRemove: removed.localeVariants.length,
    }).toStrictEqual({
      promotedDefault: "de",
      promotedSubject: "Herbsternte",
      promotedVariantLocales: ["en"],
      promotedVariantSubject: "Autumn harvest",
      remainingAfterRemove: 0,
    });
  });

  it("renders locale switcher rows with <bdi dir='rtl'> isolation for RTL languages and invokes onSelectLocale", async () => {
    const onSelectLocale = vi.fn<() => void>();
    const onAddLocale = vi.fn<() => void>();

    render(
      <LocaleSwitcher
        activeLocale="en"
        defaultLocale="en"
        entries={[
          { isDefault: true, locale: "en", ready: true },
          { isDefault: false, locale: "de", ready: true },
          { isDefault: false, locale: "ar", ready: true },
        ]}
        onAddLocale={onAddLocale}
        onSelectLocale={onSelectLocale}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /^Language:/iu }));
    const list = await screen.findByRole("list", { name: "Language variants" });
    const arButton = within(list).getByRole("button", { name: /ar/iu });
    const bdi = arButton.querySelector("bdi");

    expect(bdi).not.toBeNull();
    expect(bdi?.getAttribute("dir")).toBe("rtl");
    expect(bdi?.getAttribute("lang")).toBe("ar");

    fireEvent.click(arButton);

    expect(onSelectLocale).toHaveBeenCalledWith("ar");
  });

  it("round-trips and summarizes locale segment predicates", () => {
    const definition: SegmentDefinition = {
      match: "all",
      rules: [
        {
          kind: "locale",
          operator: "is_one_of",
          values: ["de", "fr", "ar"],
        },
        {
          kind: "locale",
          operator: "starts_with",
          value: "es",
        },
        {
          kind: "locale",
          operator: "is_unset",
        },
      ],
    };

    const context = {
      campaigns: [],
      fields: [],
      lists: [],
      tags: [],
    };

    const draft = definitionToDraft(definition);

    expect(draft.rules).toHaveLength(3);

    const compiledResults = draft.rules
      .filter((item) => item.kind === "rule")
      .map((item) => compileDraftRule(item, context).ok);

    expect(compiledResults).toStrictEqual([true, true, true]);

    const summary = summarizeSegmentDefinition(definition, context);

    expect(summary).toContain("Locale in de, fr, ar");
    expect(summary).toContain("Locale starts with es");
    expect(summary).toContain("Locale is unset");
  });

  it("rebases visual BlocksDocument rows and translations when promoting a locale to default and round-trips cleanly", () => {
    const draft = makeDraft({
      defaultLocale: "en",
      document: makeMultilingualVisualDoc(),
      format: "visual",
      localeVariants: [
        {
          html: "<p>Texte français</p>",
          locale: "fr",
          markdown: "",
          preheader: "Pré-en-tête français",
          subject: "Récolte d'automne",
        },
        {
          html: "<p>النص العربي</p>",
          locale: "ar",
          markdown: "",
          preheader: "",
          subject: "محصول الخريف",
        },
      ],
      preheader: "English preheader",
      subject: "Autumn harvest",
    });

    const promotedFr = setCampaignDefaultLocale(draft, "fr");

    expect({
      defaultLocale: promotedFr.defaultLocale,
      enButtonLabel:
        promotedFr.document.translations?.en?.blocks?.blk_btn_1?.label,
      enPlainText: promotedFr.document.translations?.en?.plainText,
      enPreheader: promotedFr.document.translations?.en?.preheader,
      hasAr: promotedFr.document.translations?.ar !== undefined,
      hasFr: promotedFr.document.translations?.fr !== undefined,
      snapshot: readVisualSnapshot(promotedFr.document),
    }).toStrictEqual({
      defaultLocale: "fr",
      enButtonLabel: "Shop now",
      enPlainText: "English plain text",
      enPreheader: "English preheader",
      hasAr: true,
      hasFr: false,
      snapshot: {
        buttonLabel: "Acheter",
        direction: "ltr",
        heading: "Titre français",
        language: "fr",
        plainText: "Texte brut français",
        preheader: "Pré-en-tête français",
        text: "Texte français",
        valid: true,
      },
    });

    const roundTrippedEn = setCampaignDefaultLocale(promotedFr, "en");

    expect({
      defaultLocale: roundTrippedEn.defaultLocale,
      frButton: roundTrippedEn.document.translations?.fr?.blocks?.blk_btn_1,
      hasEn: roundTrippedEn.document.translations?.en !== undefined,
      snapshot: readVisualSnapshot(roundTrippedEn.document),
    }).toStrictEqual({
      defaultLocale: "en",
      frButton: {
        href: "https://fernhill.example/fr",
        label: "Acheter",
      },
      hasEn: false,
      snapshot: {
        buttonLabel: "Shop now",
        direction: "ltr",
        heading: "English heading",
        language: "en",
        plainText: "English plain text",
        preheader: "English preheader",
        text: "English base copy",
        valid: true,
      },
    });

    const promotedAr = setCampaignDefaultLocale(roundTrippedEn, "ar");
    const backToEn = setCampaignDefaultLocale(promotedAr, "en");

    expect({
      arDirection: promotedAr.document.settings.direction,
      arEnDirection: promotedAr.document.translations?.en?.direction,
      arValid: loadBlocksDocument(promotedAr.document).ok,
      backArDirection: backToEn.document.translations?.ar?.direction,
      backDirection: backToEn.document.settings.direction,
    }).toStrictEqual({
      arDirection: "rtl",
      arEnDirection: "ltr",
      arValid: true,
      backArDirection: "rtl",
      backDirection: "ltr",
    });
  });

  it("preserves default-locale HTML when saving a visual Campaign while viewing a non-default locale tab", async () => {
    const visualDoc = makeMultilingualVisualDoc({
      deText: "Deutscher Kampagnentext",
      enText: "English campaign default body",
    });

    const capturedPayloads: (typeof Body.Type)[] = [];

    server.use(
      ...ready({ connections: [POSTMARK], lists: [ROAST] }),
      http.get(CAMPAIGN, () =>
        HttpResponse.json({
          ...DRAFT,
          defaultLocale: "en",
          document: visualDoc,
          format: "visual",
          html: "<p>English campaign default body</p>",
          localeVariants: [
            {
              html: "<p>Deutscher Kampagnentext</p>",
              locale: "de",
              markdown: null,
              preheader: null,
              subject: "Herbsternte",
            },
          ],
          revision: 1,
          subject: "Autumn harvest",
        })
      ),
      http.post(`${CAMPAIGN}/preflight`, () =>
        HttpResponse.json({
          issues: [],
          localeBreakdown: [],
          localeChecks: [],
          score: 100,
          size: {
            estimatedDeliveredBytes: 1200,
            htmlBytes: 400,
            limitBytes: 104_448,
            status: "ok",
            warningBytes: 92_160,
          },
          status: "pass",
          summary: {
            errorCount: 0,
            imageCount: 0,
            imagesMissingAlt: 0,
            infoCount: 0,
            linkCount: 0,
            warningCount: 0,
          },
        })
      ),
      http.put(CAMPAIGN, async ({ request }) => {
        const parsed = Schema.decodeUnknownSync(Body)(await request.json());
        capturedPayloads.push(parsed);

        return HttpResponse.json({
          ...DRAFT,
          defaultLocale: "en",
          document: visualDoc,
          format: "visual",
          html: String(parsed.html ?? ""),
          localeVariants: [
            {
              html: "<p>Deutscher Kampagnentext</p>",
              locale: "de",
              markdown: null,
              preheader: null,
              subject: "Herbsternte",
            },
          ],
          revision: 2,
          subject: "Autumn harvest",
        });
      })
    );

    renderWithOrganizations(
      <EditCampaignPage campaignId={DRAFT_CAMPAIGN_ID} organization={testOrg} />
    );

    await screen.findByDisplayValue("Autumn harvest");

    fireEvent.click(screen.getByRole("button", { name: /^Language:/iu }));

    const localeList = await screen.findByRole("list", {
      name: "Language variants",
    });

    fireEvent.click(
      within(localeList).getByRole("button", { name: /Deutsch/iu })
    );

    await screen.findByDisplayValue("Herbsternte");

    // SAFETY: `<mailquilt-editor>` is the MailquiltEditor custom element mounted in visual mode.
    const editorNode = document.querySelector(
      "mailquilt-editor"
    ) as MailquiltEditor | null;

    if (editorNode !== null) {
      editorNode.exportHtml = () =>
        Promise.resolve("<p>Deutscher Kampagnentext</p>");
    }

    fireEvent.change(screen.getByDisplayValue("Herbsternte"), {
      target: { value: "Herbsternte aktualisiert" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(capturedPayloads).toHaveLength(1);
    });

    const [savedPayload] = capturedPayloads;
    const baseHtml = String(savedPayload?.html ?? "");

    const SavedVariants = Schema.Array(
      Schema.Struct({
        html: Schema.optionalKey(Schema.String),
        locale: Schema.String,
      })
    );

    const variants = Schema.decodeUnknownSync(SavedVariants)(
      savedPayload?.localeVariants
    );

    expect({
      baseHasDe: baseHtml.includes("Deutscher Kampagnentext"),
      baseHasEn: baseHtml.includes("English campaign default body"),
      variantHasDe: variants[0]?.html?.includes("Deutscher Kampagnentext"),
      variantLocale: variants[0]?.locale,
    }).toStrictEqual({
      baseHasDe: false,
      baseHasEn: true,
      variantHasDe: true,
      variantLocale: "de",
    });
  });

  it("preserves default-locale HTML and text when saving a visual Template while viewing a non-default locale tab", async () => {
    const baseDoc = makeMultilingualVisualDoc({
      deText: "Deutscher Vorlagentext",
      enText: "English template default body",
    });

    const { plainText: _omitPlainText, ...baseSettings } = baseDoc.settings;
    const visualDoc = { ...baseDoc, settings: baseSettings };

    const capturedPayloads: (typeof Body.Type)[] = [];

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
          securityLogRetentionDays: 365,
          trackingCnameTarget: null,
          authCaptchaProvider: "none",
          hcaptchaSiteKey: null,
          turnstileSiteKey: null,
        })
      ),
      http.get(`${ORGANIZATION}/fields`, () => HttpResponse.json([])),
      http.get(`${ORGANIZATION}/contact-fields`, () => HttpResponse.json([])),
      http.get(`${ORGANIZATION}/contacts`, () =>
        HttpResponse.json({ contacts: [], next: null, total: 0 })
      ),
      http.get(`${ORGANIZATION}/integrations/ai-writing`, () =>
        HttpResponse.json({ configured: false, model: null, provider: null })
      ),
      http.get(`${ORGANIZATION}/images`, () => HttpResponse.json([])),
      http.get(`${ORGANIZATION}/blocks`, () => HttpResponse.json([])),
      http.get(`${ORGANIZATION}/templates/${TEMPLATE_ID}/proofing`, () =>
        HttpResponse.json({
          comments: [],
          currentVersion: null,
          invalidatedApproval: null,
          latestApproval: null,
          liveReportLink: null,
          proofingLink: null,
          targetId: TEMPLATE_ID,
          targetKind: "template",
          versions: [],
        })
      ),
      http.get(`${ORGANIZATION}/templates/${TEMPLATE_ID}`, () =>
        HttpResponse.json({
          ...TEMPLATE_VERSION_DEFAULTS,
          createdAt: "2026-12-04T10:00:00.000Z",
          defaultLocale: "en",
          document: visualDoc,
          format: "visual",
          html: "<p>English template default body</p>",
          id: TEMPLATE_ID,
          locales: ["de"],
          localeVariants: [
            {
              html: "<p>Deutscher Vorlagentext</p>",
              locale: "de",
              markdown: null,
              mjml: null,
              preheader: null,
              subject: "Deutsche Vorlage",
              text: "Deutscher Vorlagentext",
            },
          ],
          markdown: null,
          mjml: null,
          name: "Multilingual Welcome",
          requiredVariables: [],
          revision: 1,
          subject: "English Welcome",
          text: "English template default body",
          updatedAt: "2026-12-04T10:00:00.000Z",
        })
      ),
      http.put(
        `${ORGANIZATION}/templates/${TEMPLATE_ID}`,
        async ({ request }) => {
          const parsed = Schema.decodeUnknownSync(Body)(await request.json());
          capturedPayloads.push(parsed);

          return HttpResponse.json({
            ...TEMPLATE_VERSION_DEFAULTS,
            createdAt: "2026-12-04T10:00:00.000Z",
            defaultLocale: "en",
            document: visualDoc,
            format: "visual",
            html: String(parsed.html ?? ""),
            id: TEMPLATE_ID,
            locales: ["de"],
            localeVariants: [
              {
                html: "<p>Deutscher Vorlagentext</p>",
                locale: "de",
                markdown: null,
                mjml: null,
                preheader: null,
                subject: "Deutsche Vorlage",
                text: "Deutscher Vorlagentext",
              },
            ],
            markdown: null,
            mjml: null,
            name: "Multilingual Welcome",
            requiredVariables: [],
            revision: 2,
            subject: "English Welcome",
            text: String(parsed.text ?? ""),
            updatedAt: "2026-12-04T10:05:00.000Z",
          });
        }
      )
    );

    renderWithOrganizations(
      <EditTemplatePage organization={testOrg} templateId={TEMPLATE_ID} />
    );

    await screen.findByDisplayValue("English Welcome");

    fireEvent.click(screen.getByRole("button", { name: /^Language:/iu }));

    const localeList = await screen.findByRole("list", {
      name: "Language variants",
    });

    fireEvent.click(
      within(localeList).getByRole("button", { name: /Deutsch/iu })
    );

    await screen.findByDisplayValue("Deutsche Vorlage");

    // SAFETY: `<mailquilt-editor>` is the MailquiltEditor custom element mounted in visual mode.
    const editorNode = document.querySelector(
      "mailquilt-editor"
    ) as MailquiltEditor | null;

    if (editorNode !== null) {
      editorNode.exportHtml = () =>
        Promise.resolve("<p>Deutscher Vorlagentext</p>");
      editorNode.exportText = () => "Deutscher Vorlagentext";
    }

    fireEvent.change(screen.getByDisplayValue("Deutsche Vorlage"), {
      target: { value: "Deutsche Vorlage v2" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(capturedPayloads).toHaveLength(1);
    });

    const [savedPayload] = capturedPayloads;
    const baseHtml = String(savedPayload?.html ?? "");
    const baseText = String(savedPayload?.text ?? "");

    const SavedTemplateVariants = Schema.Array(
      Schema.Struct({
        html: Schema.optionalKey(Schema.String),
        locale: Schema.String,
        text: Schema.optionalKey(Schema.String),
      })
    );

    const variants = Schema.decodeUnknownSync(SavedTemplateVariants)(
      savedPayload?.localeVariants
    );

    expect({
      baseHtmlHasDe: baseHtml.includes("Deutscher Vorlagentext"),
      baseHtmlHasEn: baseHtml.includes("English template default body"),
      baseTextHasDe: baseText.includes("Deutscher Vorlagentext"),
      baseTextHasEn: baseText.includes("English template default body"),
      variantHtmlHasDe: variants[0]?.html?.includes("Deutscher Vorlagentext"),
      variantLocale: variants[0]?.locale,
      variantTextHasDe: variants[0]?.text?.includes("Deutscher Vorlagentext"),
    }).toStrictEqual({
      baseHtmlHasDe: false,
      baseHtmlHasEn: true,
      baseTextHasDe: false,
      baseTextHasEn: true,
      variantHtmlHasDe: true,
      variantLocale: "de",
      variantTextHasDe: true,
    });
  });

  it("isolates RTL subject and preheader in <bdi dir='rtl'> without setting dir on outer label paragraphs", async () => {
    const sentMultilingual = Schema.decodeUnknownSync(CampaignJson)({
      ...SENT,
      defaultLocale: "en",
      html: "<p>English newsletter body</p>",
      localeVariants: [
        {
          html: "<p>مرحبا بكم في النشرة</p>",
          locale: "ar",
          markdown: null,
          preheader: "ملخص عربي",
          subject: "النشرة العربية",
        },
      ],
      preheader: "English preview",
      subject: "English newsletter",
    });

    server.use(
      ...ready(),
      organizationsHandler([testOrg]),
      http.get(`${ORGANIZATION}/fields`, () =>
        HttpResponse.json({ fields: [] })
      ),
      http.get(`${ORGANIZATION}/segments`, () =>
        HttpResponse.json({ segments: [] })
      ),
      http.get(`${ORGANIZATION}/billing`, () => HttpResponse.json(null)),
      http.get(`${CAMPAIGN}/report`, () =>
        HttpResponse.json({
          ab: null,
          bounced: 0,
          clicked: 0,
          complained: 0,
          delivered: 10,
          failed: 0,
          hardBounced: 0,
          links: [],
          opened: 0,
          sent: 10,
          softBounced: 0,
          total: 10,
          unsubscribed: 0,
        })
      ),
      http.get(`${CAMPAIGN}/proofing`, () =>
        HttpResponse.json({
          approvals: [],
          comments: [],
          latestVersion: null,
          liveReportLink: null,
          proofingLink: null,
          versions: [],
        })
      ),
      http.get(CAMPAIGN, () => HttpResponse.json(sentMultilingual))
    );

    renderWithOrganizations(
      <CampaignPage campaignId={DRAFT_CAMPAIGN_ID} organization={testOrg} />
    );

    const subjectLabel = await screen.findByText("Subject:");
    const subjectParagraph = subjectLabel.closest("p");
    const enSubjectBdi = subjectParagraph?.querySelector("bdi");
    const preheaderLabel = screen.getByText("Preview text:");
    const preheaderParagraph = preheaderLabel.closest("p");
    const enPreheaderBdi = preheaderParagraph?.querySelector("bdi");

    const ltrSnapshot = {
      enPreheaderBdiDir: enPreheaderBdi?.getAttribute("dir") ?? null,
      enPreheaderBdiText: enPreheaderBdi?.textContent ?? null,
      enPreheaderParagraphDir: preheaderParagraph?.getAttribute("dir") ?? null,
      enSubjectBdiDir: enSubjectBdi?.getAttribute("dir") ?? null,
      enSubjectBdiText: enSubjectBdi?.textContent ?? null,
      enSubjectParagraphDir: subjectParagraph?.getAttribute("dir") ?? null,
    };

    fireEvent.click(screen.getByRole("tab", { name: /العربية/iu }));

    const arSubjectBdi = await screen.findByText("النشرة العربية");
    const arPreheaderBdi = screen.getByText("ملخص عربي");

    expect({
      ...ltrSnapshot,
      arPreheaderBdiDir: arPreheaderBdi.getAttribute("dir"),
      arPreheaderBdiTag: arPreheaderBdi.tagName,
      arPreheaderParagraphDir:
        arPreheaderBdi.closest("p")?.getAttribute("dir") ?? null,
      arSubjectBdiDir: arSubjectBdi.getAttribute("dir"),
      arSubjectBdiTag: arSubjectBdi.tagName,
      arSubjectParagraphDir:
        arSubjectBdi.closest("p")?.getAttribute("dir") ?? null,
    }).toStrictEqual({
      arPreheaderBdiDir: "rtl",
      arPreheaderBdiTag: "BDI",
      arPreheaderParagraphDir: null,
      arSubjectBdiDir: "rtl",
      arSubjectBdiTag: "BDI",
      arSubjectParagraphDir: null,
      enPreheaderBdiDir: null,
      enPreheaderBdiText: "English preview",
      enPreheaderParagraphDir: null,
      enSubjectBdiDir: null,
      enSubjectBdiText: "English newsletter",
      enSubjectParagraphDir: null,
    });
  });
});
