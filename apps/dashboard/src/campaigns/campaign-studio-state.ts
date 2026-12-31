import {
  createEmail,
  isRtlLanguage,
  loadBlocksDocument,
  resolveDocumentLocale,
  richTextToPlainText,
} from "@mailquilt/core";
import type {
  Block,
  BlockTranslationOverride,
  TranslationVariant,
} from "@mailquilt/core";
import type { BlocksDocument } from "@mailquilt/editor";
import {
  AB_TEST_DEFAULT_EVALUATION_HOURS,
  AB_TEST_DEFAULT_SAMPLE_PERCENT,
  CampaignDraft,
  CampaignHtml,
  CampaignMarkdown,
  CampaignPreheader,
  CampaignRevisionConflict,
  CampaignSubject,
  DEFAULT_RECIPIENT_LOCALE,
  MAX_LOCALE_VARIANTS,
  isFeedbackCapableConnection,
  MailAddress,
  parseCustomWarmupLimits,
  renderMarkdownEmailHtml,
  SenderNameInput,
  TemplateDocument,
  UtmParamValue,
} from "@repo/domain";
import type {
  AbTestAxis,
  AbTestWinningMetric,
  AbVariantId,
  Campaign,
  CampaignAbTestInput,
  CampaignFormat,
  CampaignLocaleVariant,
  CampaignLocaleVariantInput,
  CampaignWarmupRampInput,
  List,
  ListId,
  Organization,
  ProviderConnection,
  ProviderConnectionId,
  RecipientLocale,
  SegmentId,
  Template,
  UtmConfig,
  WarmupRampPreset,
} from "@repo/domain";
import { Option, Predicate, Result, Schema } from "effect";

import { createBrandedEmail } from "../templates/brand-email.ts";
import {
  parseWarmupIntervalHours,
  WARMUP_INTERVAL_DEFAULT_HOURS,
  WARMUP_INTERVAL_ERROR,
} from "./warmup-ramp-fields.tsx";

type CampaignAbVariant = NonNullable<Campaign["abTest"]>["variants"][number];

type CampaignAbVariantInputItem =
  (typeof CampaignAbTestInput.Type)["variants"][number];

const decodeMailAddress = Schema.decodeUnknownResult(MailAddress);
const decodeSenderName = Schema.decodeUnknownResult(SenderNameInput);
const decodePreheader = Schema.decodeUnknownResult(CampaignPreheader);
const decodeSubject = Schema.decodeUnknownResult(CampaignSubject);
const decodeUtmParam = Schema.decodeUnknownResult(UtmParamValue);
const decodeTemplateDocument = Schema.decodeUnknownOption(TemplateDocument);
const decodeCampaignDraft = Schema.decodeUnknownResult(CampaignDraft);
const decodeCampaignHtml = Schema.decodeUnknownResult(CampaignHtml);
const decodeCampaignMarkdown = Schema.decodeUnknownResult(CampaignMarkdown);

const firstSchemaError = (error: Schema.SchemaError) =>
  error.message.split("\n")[0] ?? error.message;

/** Default raw HTML starter when switching to HTML on an empty draft. */
export const DEFAULT_CAMPAIGN_HTML = `<p>Hello {{ email }},</p>\n<p>Write your email HTML here.</p>`;

/** Default raw Markdown starter when switching to Markdown on an empty draft. */
export const DEFAULT_CAMPAIGN_MARKDOWN = `Hello {{ email }},\n\nWrite your email in **Markdown**.`;

/** Editable non-default locale variant state inside Campaign Studio. */
export interface DraftLocaleVariant {
  readonly html: string;
  readonly locale: RecipientLocale;
  readonly markdown: string;
  readonly preheader: string;
  readonly subject: string;
}

/** Local editable state for Campaign Studio across Visual, Markdown, and HTML. */
export interface CampaignStudioDraft {
  readonly abAxis: AbTestAxis;
  readonly abEnabled: boolean;
  readonly abEvaluationWindowHours: number;
  readonly abExtraVariants: readonly CampaignAbVariant[];
  readonly abSamplePercent: number;
  readonly abVariantBDocument: BlocksDocument;
  readonly abVariantBFormat: CampaignFormat;
  readonly abVariantBHtml: string;
  readonly abVariantBMarkdown: string;
  readonly abVariantBPreheader: string;
  readonly abVariantBSubject: string;
  readonly abWinningMetric: AbTestWinningMetric;
  readonly defaultLocale: RecipientLocale;
  readonly document: BlocksDocument;
  readonly excludedListIds: readonly ListId[];
  readonly excludedSegmentIds: readonly SegmentId[];
  readonly format: CampaignFormat;
  readonly fromEmail: string;
  readonly fromName: string;
  readonly html: string;
  readonly listIds: readonly ListId[];
  readonly localeVariants: readonly DraftLocaleVariant[];
  readonly markdown: string;
  readonly preheader: string;
  readonly providerConnectionId: ProviderConnectionId | null;
  readonly replyTo: string;
  readonly sampleFirst: boolean;
  readonly segmentIds: readonly SegmentId[];
  readonly subject: string;
  readonly trackClicks: boolean;
  readonly trackOpens: boolean;
  readonly utmCampaign: string;
  readonly utmContent: string;
  readonly utmEnabled: boolean;
  readonly utmMedium: string;
  readonly utmOverwriteExisting: boolean;
  readonly utmSource: string;
  readonly utmTerm: string;
  readonly warmupCustomLimits: string;
  readonly warmupEnabled: boolean;
  readonly warmupIntervalHours: string;
  readonly warmupPreset: WarmupRampPreset;
}

interface LocaleVariantFieldErrors {
  readonly content?: string;
  readonly preheader?: string;
  readonly subject?: string;
}

interface MutableLocaleVariantFieldErrors {
  content?: string;
  preheader?: string;
  subject?: string;
}

/** Validation errors keyed by field for Campaign Studio inline feedback. */
export interface StudioValidationErrors {
  readonly localeConflict?: string;
  readonly localeVariants?: Readonly<
    Partial<Record<RecipientLocale, LocaleVariantFieldErrors>>
  >;
  readonly abClickTracking?: string;
  readonly abVariantBContent?: string;
  readonly abVariantBPreheader?: string;
  readonly abVariantBSubject?: string;
  readonly content?: string;
  readonly fromEmail?: string;
  readonly fromName?: string;
  readonly preheader?: string;
  readonly replyTo?: string;
  readonly subject?: string;
  readonly utmCampaign?: string;
  readonly utmContent?: string;
  readonly utmMedium?: string;
  readonly utmSource?: string;
  readonly utmTerm?: string;
  readonly warmupCustomLimits?: string;
  readonly warmupIntervalHours?: string;
}

const defaultCampaignConnection = (
  connections: readonly ProviderConnection[]
) => {
  const marked = connections.find(
    (connection) => connection.defaultForCampaigns
  );

  if (marked !== undefined) {
    return marked;
  }

  return connections.length === 1 ? connections[0] : undefined;
};

/** Loads a stored visual Campaign or Template document safely, reporting failure if corrupt. */
export const loadVisualDocumentOrEmpty = (
  raw: typeof TemplateDocument.Type | null | undefined,
  requirePresent: boolean
) => {
  if (raw === null || raw === undefined) {
    return requirePresent
      ? ({ ok: false } as const)
      : ({ document: createEmail(), ok: true } as const);
  }

  const loaded = loadBlocksDocument(raw);

  if (!loaded.ok) {
    return { ok: false } as const;
  }

  return { document: loaded.document, ok: true } as const;
};

const initialUtmFromCampaign = (utm: Campaign["utmConfig"]) => ({
  utmCampaign: utm?.campaign ?? "",
  utmContent: utm?.content ?? "",
  utmEnabled: utm?.enabled ?? false,
  utmMedium: utm?.medium ?? "email",
  utmOverwriteExisting: utm?.overwriteExisting ?? false,
  utmSource: utm?.source ?? "mailquilt",
  utmTerm: utm?.term ?? "",
});

const initialWarmupFromCampaign = (warmup: Campaign["warmupRamp"]) => ({
  warmupCustomLimits:
    warmup?.preset === "custom" ? warmup.dailyLimits.join(", ") : "",
  warmupEnabled: warmup !== null,
  warmupIntervalHours: String(
    warmup?.intervalHours ?? WARMUP_INTERVAL_DEFAULT_HOURS
  ),
  warmupPreset: warmup?.preset ?? "standard",
});

const initialAbVariantBFields = (
  campaign: Campaign,
  ab: Campaign["abTest"]
) => {
  const variantB = ab?.variants.find((variant) => variant.id === "B");

  const loadedVariantBDoc = loadVisualDocumentOrEmpty(
    variantB?.document,
    ab?.axis === "content" && variantB?.format === "visual"
  );

  return {
    abVariantBDocument: loadedVariantBDoc.ok
      ? loadedVariantBDoc.document
      : createEmail(),
    abVariantBFormat: variantB?.format ?? campaign.format,
    abVariantBHtml: variantB?.html ?? "",
    abVariantBMarkdown: variantB?.markdown ?? "",
    abVariantBPreheader: variantB?.preheader ?? "",
    abVariantBSubject: variantB?.subject ?? "",
    variantBDocumentOk: loadedVariantBDoc.ok,
  };
};

const initialAbFromCampaign = (campaign: Campaign) => {
  const ab = campaign.abTest;

  const { variantBDocumentOk, ...variantBFields } = initialAbVariantBFields(
    campaign,
    ab
  );

  return {
    fields: {
      ...variantBFields,
      abAxis: ab?.axis ?? ("subject_preheader" as const),
      abEnabled: ab !== null,
      abEvaluationWindowHours:
        ab?.evaluationWindowHours ?? AB_TEST_DEFAULT_EVALUATION_HOURS,
      abExtraVariants:
        ab?.variants.filter(
          (variant) => variant.id !== "A" && variant.id !== "B"
        ) ?? [],
      abSamplePercent: ab?.samplePercent ?? AB_TEST_DEFAULT_SAMPLE_PERCENT,
      abWinningMetric: ab?.winningMetric ?? ("verified_human_ctr" as const),
    },
    variantBDocumentOk,
  };
};

const initialDraftFromCampaign = (campaign: Campaign) => {
  const loadedDoc = loadVisualDocumentOrEmpty(
    campaign.document,
    campaign.format === "visual"
  );

  const abInitial = initialAbFromCampaign(campaign);

  return {
    documentOk: loadedDoc.ok && abInitial.variantBDocumentOk,
    documentOkVariantA: loadedDoc.ok,
    documentOkVariantB: abInitial.variantBDocumentOk,
    draft: {
      ...abInitial.fields,
      ...initialUtmFromCampaign(campaign.utmConfig),
      ...initialWarmupFromCampaign(campaign.warmupRamp),
      defaultLocale: campaign.defaultLocale,
      document: loadedDoc.ok ? loadedDoc.document : createEmail(),
      excludedListIds: campaign.excludedListIds,
      excludedSegmentIds: campaign.excludedSegmentIds,
      format: campaign.format,
      fromEmail: campaign.from?.email ?? "",
      fromName: campaign.from?.name ?? "",
      html: campaign.html,
      listIds: campaign.listIds,
      localeVariants: campaign.localeVariants.map(
        (variant: CampaignLocaleVariant) => ({
          html: variant.html,
          locale: variant.locale,
          markdown: variant.markdown ?? "",
          preheader: variant.preheader ?? "",
          subject: variant.subject,
        })
      ),
      markdown: campaign.markdown ?? "",
      preheader: campaign.preheader ?? "",
      providerConnectionId: campaign.providerConnectionId,
      replyTo: campaign.replyTo ?? "",
      sampleFirst: campaign.sampleFirst,
      segmentIds: campaign.segmentIds,
      subject: campaign.subject,
      trackClicks: campaign.trackClicks,
      trackOpens: campaign.trackOpens,
    } satisfies CampaignStudioDraft,
  };
};

/** Optional pre-seeded visual starter draft passed into Campaign Studio (e.g. `/campaigns/new?starter=1`). */
export interface StarterCampaignDraft {
  readonly document: BlocksDocument;
  readonly subject: string;
}

const initialContentFromTemplate = (
  template: Template | null | undefined,
  starterDraft?: StarterCampaignDraft | null,
  organization?: Pick<Organization, "brandKit" | "name"> | null
) => {
  const emptyDoc = () =>
    organization !== undefined && organization !== null
      ? createBrandedEmail(organization)
      : createEmail();

  if (template === undefined || template === null) {
    if (starterDraft !== undefined && starterDraft !== null) {
      return {
        document: starterDraft.document,
        format: "visual" as const,
        html: "",
        markdown: "",
        subject: starterDraft.subject,
      };
    }

    return {
      document: emptyDoc(),
      format: "visual" as const,
      html: "",
      markdown: "",
      subject: "",
    };
  }

  const subject = template.subject ?? "";

  if (template.format === "visual" && template.document !== null) {
    const loaded = loadVisualDocumentOrEmpty(template.document, true);

    return {
      document: loaded.ok ? loaded.document : emptyDoc(),
      format: loaded.ok ? ("visual" as const) : ("html" as const),
      html: template.html,
      markdown: "",
      subject,
    };
  }

  if (template.format === "markdown" && template.markdown !== null) {
    return {
      document: emptyDoc(),
      format: "markdown" as const,
      html: template.html,
      markdown: template.markdown,
      subject,
    };
  }

  return {
    document: emptyDoc(),
    format: "html" as const,
    html: template.html,
    markdown: "",
    subject,
  };
};

const initialTemplateLocaleState = (
  template: Template | null | undefined,
  organization:
    | Pick<Organization, "brandKit" | "name" | "recipientLocale">
    | null
    | undefined
) => ({
  defaultLocale:
    template?.defaultLocale ??
    organization?.recipientLocale ??
    DEFAULT_RECIPIENT_LOCALE,
  localeVariants:
    template?.localeVariants.map((variant) => ({
      html: variant.html,
      locale: variant.locale,
      markdown: variant.markdown ?? "",
      preheader: variant.preheader ?? "",
      subject: variant.subject ?? "",
    })) ?? [],
});

/** Builds initial `CampaignStudioDraft` state from an existing Campaign, a Template, a starter draft, or a blank start. */
export const initialCampaignStudioDraft = ({
  campaign,
  connections,
  initialSegmentId,
  lists,
  organization,
  starterDraft,
  template,
}: {
  readonly campaign?: Campaign | null;
  readonly connections: readonly ProviderConnection[];
  readonly initialSegmentId?: SegmentId | undefined;
  readonly lists?: readonly Pick<
    List,
    "id" | "lastImportedAt" | "lastSentAt"
  >[];
  readonly organization?: Pick<
    Organization,
    "brandKit" | "name" | "recipientLocale"
  > | null;
  readonly starterDraft?: StarterCampaignDraft | null;
  readonly template?: Template | null;
}) => {
  if (campaign !== undefined && campaign !== null) {
    return initialDraftFromCampaign(campaign);
  }

  const pickedConnection = defaultCampaignConnection(connections);

  const content = initialContentFromTemplate(
    template,
    starterDraft,
    organization
  );

  const initialLocales = initialTemplateLocaleState(template, organization);

  const defaultList =
    initialSegmentId === undefined && lists?.length === 1
      ? lists[0]
      : undefined;

  const defaultListIds: readonly ListId[] =
    defaultList === undefined ? [] : [defaultList.id];

  const defaultSampleFirst =
    defaultList !== undefined &&
    defaultList.lastImportedAt !== null &&
    defaultList.lastSentAt === null &&
    pickedConnection !== undefined &&
    isFeedbackCapableConnection(pickedConnection);

  return {
    documentOk: true,
    documentOkVariantA: true,
    documentOkVariantB: true,
    draft: {
      abAxis: "subject_preheader",
      abEnabled: false,
      abEvaluationWindowHours: AB_TEST_DEFAULT_EVALUATION_HOURS,
      abExtraVariants: [],
      abSamplePercent: AB_TEST_DEFAULT_SAMPLE_PERCENT,
      abVariantBDocument: createEmail(),
      abVariantBFormat: content.format,
      abVariantBHtml: "",
      abVariantBMarkdown: "",
      abVariantBPreheader: "",
      abVariantBSubject: "",
      abWinningMetric: "verified_human_ctr",
      defaultLocale: initialLocales.defaultLocale,
      document: content.document,
      excludedListIds: [],
      excludedSegmentIds: [],
      format: content.format,
      fromEmail: pickedConnection?.from.email ?? "",
      fromName: pickedConnection?.from.name ?? "",
      html: content.html,
      listIds: defaultListIds,
      localeVariants: initialLocales.localeVariants,
      markdown: content.markdown,
      preheader: "",
      providerConnectionId: pickedConnection?.id ?? null,
      replyTo: "",
      sampleFirst: defaultSampleFirst,
      segmentIds: initialSegmentId === undefined ? [] : [initialSegmentId],
      subject: content.subject,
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
      warmupIntervalHours: String(WARMUP_INTERVAL_DEFAULT_HOURS),
      warmupPreset: "standard",
    } satisfies CampaignStudioDraft,
  };
};

const studioDraftSnapshot = (draft: CampaignStudioDraft) =>
  JSON.stringify({
    abAxis: draft.abAxis,
    abEnabled: draft.abEnabled,
    abEvaluationWindowHours: draft.abEvaluationWindowHours,
    abExtraVariants: draft.abExtraVariants,
    abSamplePercent: draft.abSamplePercent,
    abVariantBDocument:
      draft.abEnabled &&
      draft.abAxis === "content" &&
      draft.abVariantBFormat === "visual"
        ? draft.abVariantBDocument
        : null,
    abVariantBFormat:
      draft.abEnabled && draft.abAxis === "content"
        ? draft.abVariantBFormat
        : null,
    abVariantBHtml:
      draft.abEnabled &&
      draft.abAxis === "content" &&
      draft.abVariantBFormat === "html"
        ? draft.abVariantBHtml
        : "",
    abVariantBMarkdown:
      draft.abEnabled &&
      draft.abAxis === "content" &&
      draft.abVariantBFormat === "markdown"
        ? draft.abVariantBMarkdown
        : "",
    abVariantBPreheader: draft.abVariantBPreheader,
    abVariantBSubject: draft.abVariantBSubject,
    abWinningMetric: draft.abWinningMetric,
    defaultLocale: draft.defaultLocale,
    document: draft.format === "visual" ? draft.document : null,
    excludedListIds: draft.excludedListIds,
    excludedSegmentIds: draft.excludedSegmentIds,
    format: draft.format,
    fromEmail: draft.fromEmail,
    fromName: draft.fromName,
    html: draft.format === "html" ? draft.html : "",
    listIds: draft.listIds,
    localeVariants: draft.localeVariants.map((variant) => ({
      html: draft.format === "html" ? variant.html : "",
      locale: variant.locale,
      markdown: draft.format === "markdown" ? variant.markdown : "",
      preheader: variant.preheader,
      subject: variant.subject,
    })),
    markdown: draft.format === "markdown" ? draft.markdown : "",
    preheader: draft.preheader,
    providerConnectionId: draft.providerConnectionId,
    replyTo: draft.replyTo,
    sampleFirst: draft.sampleFirst,
    segmentIds: draft.segmentIds,
    subject: draft.subject,
    trackClicks: draft.trackClicks,
    trackOpens: draft.trackOpens,
    utmCampaign: draft.utmCampaign,
    utmContent: draft.utmContent,
    utmEnabled: draft.utmEnabled,
    utmMedium: draft.utmMedium,
    utmOverwriteExisting: draft.utmOverwriteExisting,
    utmSource: draft.utmSource,
    utmTerm: draft.utmTerm,
    warmupCustomLimits: draft.warmupCustomLimits,
    warmupEnabled: draft.warmupEnabled,
    warmupIntervalHours: draft.warmupIntervalHours,
    warmupPreset: draft.warmupPreset,
  });

/** Returns whether a visual `BlocksDocument` contains user-authored content beyond a single blank text block. */
export const hasVisualDocumentContent = (document: BlocksDocument) => {
  for (const row of document.rows) {
    for (const column of row.columns) {
      for (const block of column.blocks) {
        if (block.type !== "text") {
          return true;
        }

        const plain = richTextToPlainText(block.props.content).trim();

        if (plain !== "") {
          return true;
        }
      }
    }
  }

  return false;
};

const formatAbWindowHours = (hours: number) =>
  `${hours} ${hours === 1 ? "hour" : "hours"}`;

/** Formats holdout delivery copy exhaustively from `winningMetric`. */
export const formatAbHoldoutSummary = ({
  evaluationWindowHours,
  short = false,
  winningMetric,
}: {
  readonly evaluationWindowHours: number;
  readonly short?: boolean;
  readonly winningMetric: AbTestWinningMetric;
}) => {
  switch (winningMetric) {
    case "manual": {
      return short
        ? "holdout until winner picked"
        : "holdout waits until you pick a winner";
    }

    case "verified_human_ctr": {
      return short
        ? `holdout after ${formatAbWindowHours(evaluationWindowHours)}`
        : `holdout sent after ${formatAbWindowHours(evaluationWindowHours)}`;
    }

    default: {
      const exhaustive: never = winningMetric;

      return exhaustive;
    }
  }
};

/** Joins A/B variant identifiers into plain English (e.g. `Variant A and Variant B`). */
export const formatAbVariantList = (variantIds: readonly AbVariantId[]) => {
  const labels = variantIds.map((id) => `Variant ${id}`);

  if (labels.length <= 1) {
    return labels[0] ?? "";
  }

  if (labels.length === 2) {
    return `${labels[0]} and ${labels[1]}`;
  }

  const head = labels.slice(0, -1).join(", ");

  return `${head}, and ${labels.at(-1)}`;
};

/** Returns whether Variant B already holds authored content in its active format. */
export const hasAbVariantBContent = (draft: CampaignStudioDraft) => {
  if (draft.abVariantBFormat === "visual") {
    return hasVisualDocumentContent(draft.abVariantBDocument);
  }

  if (draft.abVariantBFormat === "markdown") {
    return draft.abVariantBMarkdown.trim() !== "";
  }

  return draft.abVariantBHtml.trim() !== "";
};

/**
 * Transitions the A/B test axis while preserving any authored Variant B body.
 * When switching to `"content"` without existing Variant B content, seeds
 * Variant B from Variant A's current format (`current.format`) and snapshots
 * Variant A's exported visual HTML into `abVariantBHtml` so the two stay aligned.
 */
export const switchAbAxisDraft = (
  current: CampaignStudioDraft,
  axis: AbTestAxis,
  currentVisualHtmlA = ""
) => {
  if (axis !== "content" || current.abAxis === "content") {
    return { draft: { ...current, abAxis: axis }, seededVisualHtmlB: null };
  }

  if (hasAbVariantBContent(current)) {
    return { draft: { ...current, abAxis: axis }, seededVisualHtmlB: null };
  }

  if (current.format === "visual") {
    const snapshotHtml =
      currentVisualHtmlA.trim() === "" ? current.html : currentVisualHtmlA;

    return {
      draft: {
        ...current,
        abAxis: axis,
        abVariantBDocument: structuredClone(current.document),
        abVariantBFormat: "visual" as const,
        abVariantBHtml: snapshotHtml,
        abVariantBMarkdown: "",
      },
      seededVisualHtmlB: snapshotHtml,
    };
  }

  if (current.format === "markdown") {
    return {
      draft: {
        ...current,
        abAxis: axis,
        abVariantBFormat: "markdown" as const,
        abVariantBHtml: current.html,
        abVariantBMarkdown: current.markdown,
      },
      seededVisualHtmlB: null,
    };
  }

  return {
    draft: {
      ...current,
      abAxis: axis,
      abVariantBFormat: "html" as const,
      abVariantBHtml: current.html,
      abVariantBMarkdown: "",
    },
    seededVisualHtmlB: null,
  };
};

const encodeExtraVariantInput = (
  variant: CampaignAbVariant,
  axis: AbTestAxis,
  fallbackFields: {
    readonly document: typeof TemplateDocument.Type | null;
    readonly format: CampaignFormat;
    readonly html: string;
    readonly markdown: string | null;
  }
) => {
  if (axis === "subject_preheader") {
    return {
      id: variant.id,
      preheader: variant.preheader,
      subject: variant.subject,
    } satisfies CampaignAbVariantInputItem;
  }

  const format = variant.format ?? fallbackFields.format;

  if (format === "visual") {
    return {
      document: variant.document ?? fallbackFields.document,
      format: "visual",
      html: variant.html ?? fallbackFields.html,
      id: variant.id,
      markdown: null,
      preheader: variant.preheader,
      subject: variant.subject,
    } satisfies CampaignAbVariantInputItem;
  }

  if (format === "markdown") {
    return {
      document: null,
      format: "markdown",
      html: variant.html ?? fallbackFields.html,
      id: variant.id,
      markdown: variant.markdown ?? fallbackFields.markdown,
      preheader: variant.preheader,
      subject: variant.subject,
    } satisfies CampaignAbVariantInputItem;
  }

  return {
    document: null,
    format: "html",
    html: variant.html ?? fallbackFields.html,
    id: variant.id,
    markdown: null,
    preheader: variant.preheader,
    subject: variant.subject,
  } satisfies CampaignAbVariantInputItem;
};

/** Checks equality between two `CampaignStudioDraft` states. */
export const sameStudioDraft = (
  a: CampaignStudioDraft,
  b: CampaignStudioDraft
) => studioDraftSnapshot(a) === studioDraftSnapshot(b);

/** Extracts `currentRevision` when an API error is a `409 CampaignRevisionConflict`. */
export const readCampaignRevisionConflict = (error: Error) => {
  if (!(error instanceof CampaignRevisionConflict)) {
    return null;
  }

  return { currentRevision: error.currentRevision };
};

interface MutableStudioValidationErrors {
  abClickTracking?: string;
  localeConflict?: string;
  localeVariants?: Partial<Record<RecipientLocale, LocaleVariantFieldErrors>>;
  abVariantBContent?: string;
  abVariantBPreheader?: string;
  abVariantBSubject?: string;
  content?: string;
  fromEmail?: string;
  fromName?: string;
  preheader?: string;
  replyTo?: string;
  subject?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmMedium?: string;
  utmSource?: string;
  utmTerm?: string;
  warmupCustomLimits?: string;
  warmupIntervalHours?: string;
}

const validateAbFields = (draft: CampaignStudioDraft) => {
  const errors: MutableStudioValidationErrors = {};

  if (!draft.abEnabled) {
    return errors;
  }

  if (draft.abVariantBSubject.trim() === "") {
    errors.abVariantBSubject = "Enter a subject line for Variant B.";
  } else {
    const valid = decodeSubject(draft.abVariantBSubject);

    if (Result.isFailure(valid)) {
      errors.abVariantBSubject = firstSchemaError(valid.failure);
    }
  }

  if (draft.abVariantBPreheader.trim() !== "") {
    const valid = decodePreheader(draft.abVariantBPreheader);

    if (Result.isFailure(valid)) {
      errors.abVariantBPreheader = firstSchemaError(valid.failure);
    }
  }

  if (draft.abWinningMetric === "verified_human_ctr" && !draft.trackClicks) {
    errors.abClickTracking =
      "Enable click tracking to pick a winner by verified human clicks, or switch to manual winner selection.";
  }

  if (draft.abAxis === "content") {
    if (draft.abVariantBFormat === "html") {
      const valid = decodeCampaignHtml(draft.abVariantBHtml);

      if (Result.isFailure(valid)) {
        errors.abVariantBContent = firstSchemaError(valid.failure);
      }
    } else if (draft.abVariantBFormat === "markdown") {
      const valid = decodeCampaignMarkdown(draft.abVariantBMarkdown);

      if (Result.isFailure(valid)) {
        errors.abVariantBContent = firstSchemaError(valid.failure);
      }
    }
  }

  return errors;
};

const validateUtmFields = (draft: CampaignStudioDraft) => {
  const errors: MutableStudioValidationErrors = {};

  if (!draft.utmEnabled) {
    return errors;
  }

  for (const [key, value, emptyMsg] of [
    ["utmSource", draft.utmSource, "Enter utm_source."],
    ["utmMedium", draft.utmMedium, "Enter utm_medium."],
    ["utmCampaign", draft.utmCampaign, "Enter utm_campaign."],
  ] as const) {
    if (value.trim() === "") {
      errors[key] = emptyMsg;
    } else {
      const valid = decodeUtmParam(value);

      if (Result.isFailure(valid)) {
        errors[key] = firstSchemaError(valid.failure);
      }
    }
  }

  for (const [key, value] of [
    ["utmContent", draft.utmContent],
    ["utmTerm", draft.utmTerm],
  ] as const) {
    if (value.trim() !== "") {
      const valid = decodeUtmParam(value);

      if (Result.isFailure(valid)) {
        errors[key] = firstSchemaError(valid.failure);
      }
    }
  }

  return errors;
};

const validateWarmupAndContent = (draft: CampaignStudioDraft) => {
  const errors: MutableStudioValidationErrors = {};

  if (draft.warmupEnabled) {
    if (draft.warmupPreset === "custom") {
      const parsed = parseCustomWarmupLimits(draft.warmupCustomLimits);

      if (!parsed.ok) {
        errors.warmupCustomLimits = parsed.message;
      }
    }

    if (parseWarmupIntervalHours(draft.warmupIntervalHours) === null) {
      errors.warmupIntervalHours = WARMUP_INTERVAL_ERROR;
    }
  }

  if (draft.format === "html") {
    const valid = decodeCampaignHtml(draft.html);

    if (Result.isFailure(valid)) {
      errors.content = firstSchemaError(valid.failure);
    }
  } else if (draft.format === "markdown") {
    const valid = decodeCampaignMarkdown(draft.markdown);

    if (Result.isFailure(valid)) {
      errors.content = firstSchemaError(valid.failure);
    }
  }

  return errors;
};

/** Adds a new non-default locale variant seeded from the campaign default body. */
export const addCampaignLocaleVariant = (
  draft: CampaignStudioDraft,
  locale: RecipientLocale
) => {
  if (
    locale === draft.defaultLocale ||
    draft.localeVariants.some((variant) => variant.locale === locale) ||
    draft.localeVariants.length >= MAX_LOCALE_VARIANTS
  ) {
    return draft;
  }

  return {
    ...draft,
    abEnabled: false,
    localeVariants: [
      ...draft.localeVariants,
      {
        html: draft.format === "html" ? draft.html : "",
        locale,
        markdown: draft.format === "markdown" ? draft.markdown : "",
        preheader: "",
        subject: "",
      },
    ],
  };
};

const stripVisualDocumentLocaleTranslation = (
  document: BlocksDocument,
  locale: RecipientLocale
) => {
  const existingTranslations = document.translations;

  if (existingTranslations === undefined || !(locale in existingTranslations)) {
    return document;
  }

  const next = structuredClone(document);

  if (next.translations !== undefined) {
    const remaining: Record<string, TranslationVariant> = {};

    for (const [key, value] of Object.entries(next.translations)) {
      if (key !== locale) {
        remaining[key] = value;
      }
    }

    if (Object.keys(remaining).length === 0) {
      delete next.translations;
    } else {
      next.translations = remaining;
    }
  }

  return next;
};

/** Removes a non-default locale variant from the campaign draft. */
export const removeCampaignLocaleVariant = (
  draft: CampaignStudioDraft,
  locale: RecipientLocale
) => ({
  ...draft,
  document: stripVisualDocumentLocaleTranslation(draft.document, locale),
  localeVariants: draft.localeVariants.filter(
    (variant) => variant.locale !== locale
  ),
});

const extractBlockTranslationOverride = (block: Block) => {
  switch (block.type) {
    case "text":
    case "heading": {
      return {
        content: structuredClone(block.props.content),
      } satisfies BlockTranslationOverride;
    }

    case "button": {
      const override: BlockTranslationOverride = {
        label: block.props.label,
      };

      if (block.props.href !== undefined) {
        override.href = block.props.href;
      }

      return override;
    }

    case "image": {
      if (block.props.decorative === true) {
        return;
      }

      const override: BlockTranslationOverride = {};

      if (block.props.alt !== undefined) {
        override.alt = block.props.alt;
      }

      if (block.props.href !== undefined) {
        override.href = block.props.href;
      }

      return Object.keys(override).length > 0 ? override : undefined;
    }

    case "video": {
      const override: BlockTranslationOverride = {};

      if (block.props.alt !== undefined) {
        override.alt = block.props.alt;
      }

      if (block.props.label !== undefined) {
        override.label = block.props.label;
      }

      return Object.keys(override).length > 0 ? override : undefined;
    }

    case "table": {
      return {
        rows: structuredClone(block.props.rows),
      } satisfies BlockTranslationOverride;
    }

    default: {
      break;
    }
  }
};

const extractPreviousDocumentVariant = (
  document: BlocksDocument,
  previousDefault: RecipientLocale
) => {
  const previousBlocks: Record<string, BlockTranslationOverride> = {};

  for (const row of document.rows) {
    for (const column of row.columns) {
      for (const block of column.blocks) {
        const override = extractBlockTranslationOverride(block);

        if (override !== undefined) {
          previousBlocks[block.id] = override;
        }
      }
    }
  }

  const previousVariant: TranslationVariant = {
    direction:
      document.settings.direction ??
      (isRtlLanguage(previousDefault) ? "rtl" : "ltr"),
  };

  if (Object.keys(previousBlocks).length > 0) {
    previousVariant.blocks = previousBlocks;
  }

  if (document.settings.plainText !== undefined) {
    previousVariant.plainText = document.settings.plainText;
  }

  if (document.settings.preheader !== undefined) {
    previousVariant.preheader = document.settings.preheader;
  }

  return previousVariant;
};

const resolveRebasedDirection = (
  document: BlocksDocument,
  nextDefault: RecipientLocale,
  targetDirection: TranslationVariant["direction"]
) => {
  if (targetDirection !== undefined) {
    return targetDirection;
  }

  if (isRtlLanguage(nextDefault)) {
    return "rtl";
  }

  if (document.settings.direction === "rtl") {
    return "ltr";
  }

  return document.settings.direction;
};

const rebaseVisualDocumentDefaultLocale = (
  document: BlocksDocument,
  previousDefault: RecipientLocale,
  nextDefault: RecipientLocale
) => {
  const previousVariant = extractPreviousDocumentVariant(
    document,
    previousDefault
  );

  const nextTargetTranslation = document.translations?.[nextDefault];
  const rebased = structuredClone(resolveDocumentLocale(document, nextDefault));
  rebased.settings.language = nextDefault;

  const nextDirection = resolveRebasedDirection(
    document,
    nextDefault,
    nextTargetTranslation?.direction
  );

  if (nextDirection === undefined) {
    delete rebased.settings.direction;
  } else {
    rebased.settings.direction = nextDirection;
  }

  if (nextTargetTranslation?.preheader === undefined) {
    delete rebased.settings.preheader;
  }

  if (nextTargetTranslation?.plainText === undefined) {
    delete rebased.settings.plainText;
  }

  const nextTranslations: Record<string, TranslationVariant> = {};

  if (document.translations !== undefined) {
    for (const [localeKey, variant] of Object.entries(document.translations)) {
      if (localeKey !== nextDefault) {
        nextTranslations[localeKey] = structuredClone(variant);
      }
    }
  }

  nextTranslations[previousDefault] = previousVariant;
  rebased.translations = nextTranslations;

  return rebased;
};

/** Promotes a configured locale variant to become the campaign default locale. */
export const setCampaignDefaultLocale = (
  draft: CampaignStudioDraft,
  nextDefault: RecipientLocale
) => {
  if (nextDefault === draft.defaultLocale) {
    return draft;
  }

  const target = draft.localeVariants.find(
    (variant) => variant.locale === nextDefault
  );

  if (target === undefined) {
    return {
      ...draft,
      defaultLocale: nextDefault,
    };
  }

  const previousAsVariant: DraftLocaleVariant = {
    html: draft.html,
    locale: draft.defaultLocale,
    markdown: draft.markdown,
    preheader: draft.preheader,
    subject: draft.subject,
  };

  const nextDocument =
    draft.format === "visual"
      ? rebaseVisualDocumentDefaultLocale(
          draft.document,
          draft.defaultLocale,
          nextDefault
        )
      : draft.document;

  return {
    ...draft,
    defaultLocale: nextDefault,
    document: nextDocument,
    html: target.html === "" ? draft.html : target.html,
    localeVariants: [
      previousAsVariant,
      ...draft.localeVariants.filter(
        (variant) => variant.locale !== nextDefault
      ),
    ],
    markdown: target.markdown === "" ? draft.markdown : target.markdown,
    preheader: target.preheader,
    subject: target.subject,
  };
};

/** Updates fields on a specific locale variant inside the campaign draft. */
export const updateCampaignLocaleVariant = (
  draft: CampaignStudioDraft,
  locale: RecipientLocale,
  patch: Partial<Omit<DraftLocaleVariant, "locale">>
) => ({
  ...draft,
  localeVariants: draft.localeVariants.map((variant) =>
    variant.locale === locale ? { ...variant, ...patch } : variant
  ),
});

const validateLocaleVariants = (draft: CampaignStudioDraft) => {
  const errors: MutableStudioValidationErrors = {};

  if (draft.abEnabled && draft.localeVariants.length > 0) {
    errors.localeConflict =
      "A/B tests and multilingual variants cannot be used on the same campaign.";
  }

  if (draft.localeVariants.length === 0) {
    return errors;
  }

  const byLocale: Partial<Record<RecipientLocale, LocaleVariantFieldErrors>> =
    {};

  for (const variant of draft.localeVariants) {
    const vErrors: MutableLocaleVariantFieldErrors = {};

    if (variant.subject.trim() === "") {
      vErrors.subject = `Enter a subject line for ${variant.locale.toUpperCase()}.`;
    } else {
      const valid = decodeSubject(variant.subject);

      if (Result.isFailure(valid)) {
        vErrors.subject = firstSchemaError(valid.failure);
      }
    }

    if (variant.preheader.trim() !== "") {
      const valid = decodePreheader(variant.preheader);

      if (Result.isFailure(valid)) {
        vErrors.preheader = firstSchemaError(valid.failure);
      }
    }

    if (draft.format === "html") {
      const valid = decodeCampaignHtml(variant.html);

      if (Result.isFailure(valid)) {
        vErrors.content = firstSchemaError(valid.failure);
      }
    } else if (draft.format === "markdown") {
      const valid = decodeCampaignMarkdown(variant.markdown);

      if (Result.isFailure(valid)) {
        vErrors.content = firstSchemaError(valid.failure);
      }
    }

    if (Object.keys(vErrors).length > 0) {
      byLocale[variant.locale] = vErrors;
    }
  }

  if (Object.keys(byLocale).length > 0) {
    errors.localeVariants = byLocale;
  }

  return errors;
};

/** Validates individual Campaign Studio fields for inline errors and autosave gating. */
export const validateStudioFields = (draft: CampaignStudioDraft) => {
  const errors: MutableStudioValidationErrors = {
    ...validateWarmupAndContent(draft),
    ...validateUtmFields(draft),
    ...validateAbFields(draft),
    ...validateLocaleVariants(draft),
  };

  if (draft.subject.trim() === "") {
    errors.subject = "Enter a subject line before sending.";
  } else {
    const valid = decodeSubject(draft.subject);

    if (Result.isFailure(valid)) {
      errors.subject = firstSchemaError(valid.failure);
    }
  }

  if (draft.preheader.trim() !== "") {
    const valid = decodePreheader(draft.preheader);

    if (Result.isFailure(valid)) {
      errors.preheader = firstSchemaError(valid.failure);
    }
  }

  if (draft.fromEmail.trim() !== "") {
    const valid = decodeMailAddress(draft.fromEmail);

    if (Result.isFailure(valid)) {
      errors.fromEmail = firstSchemaError(valid.failure);
    }
  }

  if (draft.fromName.trim() !== "") {
    const valid = decodeSenderName(draft.fromName);

    if (Result.isFailure(valid)) {
      errors.fromName = firstSchemaError(valid.failure);
    }
  }

  if (draft.replyTo.trim() !== "") {
    const valid = decodeMailAddress(draft.replyTo);

    if (Result.isFailure(valid)) {
      errors.replyTo = firstSchemaError(valid.failure);
    }
  }

  return errors satisfies StudioValidationErrors;
};

const buildWarmupInput = (draft: CampaignStudioDraft) => {
  if (!draft.warmupEnabled) {
    return null;
  }

  const intervalHours =
    parseWarmupIntervalHours(draft.warmupIntervalHours) ??
    WARMUP_INTERVAL_DEFAULT_HOURS;

  if (draft.warmupPreset === "custom") {
    const parsed = parseCustomWarmupLimits(draft.warmupCustomLimits);

    if (!parsed.ok) {
      return null;
    }

    return {
      dailyLimits: parsed.limits,
      intervalHours,
      preset: "custom",
    } satisfies typeof CampaignWarmupRampInput.Type;
  }

  return {
    intervalHours,
    preset: draft.warmupPreset,
  } satisfies typeof CampaignWarmupRampInput.Type;
};

const buildUtmInput = (draft: CampaignStudioDraft) => {
  if (!draft.utmEnabled) {
    return null;
  }

  const content = draft.utmContent.trim();
  const term = draft.utmTerm.trim();

  return {
    campaign: draft.utmCampaign.trim(),
    content: content === "" ? null : content,
    enabled: true,
    medium: draft.utmMedium.trim(),
    overwriteExisting: draft.utmOverwriteExisting,
    source: draft.utmSource.trim(),
    term: term === "" ? null : term,
  } satisfies UtmConfig;
};

const buildFromInput = (draft: CampaignStudioDraft) => {
  const email = draft.fromEmail.trim();

  if (email === "") {
    return null;
  }

  const name = draft.fromName.trim();

  return name === "" ? { email } : { email, name };
};

const buildFormatPayloadFields = ({
  draft,
  organization,
  renderedVisualHtml,
}: {
  readonly draft: CampaignStudioDraft;
  readonly organization: Pick<Organization, "brandKit" | "name">;
  readonly renderedVisualHtml: string;
}) => {
  if (draft.format === "visual") {
    const decodedDoc = decodeTemplateDocument(draft.document);

    if (Option.isNone(decodedDoc)) {
      return {
        error: "The visual email document isn’t valid.",
        errors: { content: "The visual email document isn’t valid." },
        ok: false as const,
      };
    }

    const html =
      renderedVisualHtml.trim() === "" ? draft.html : renderedVisualHtml;

    if (html.trim() === "") {
      return {
        error: "Add content to your email before saving.",
        errors: { content: "Add content to your email before saving." },
        ok: false as const,
      };
    }

    return {
      fields: {
        document: decodedDoc.value,
        format: "visual" as const,
        html,
        markdown: null,
      },
      ok: true as const,
    };
  }

  if (draft.format === "markdown") {
    const renderedHtml = renderMarkdownEmailHtml(draft.markdown, {
      brandKit: organization.brandKit,
      organizationName: organization.name,
    });

    return {
      fields: {
        document: null,
        format: "markdown" as const,
        html: renderedHtml,
        markdown: draft.markdown,
      },
      ok: true as const,
    };
  }

  return {
    fields: {
      document: null,
      format: "html" as const,
      html: draft.html,
      markdown: null,
    },
    ok: true as const,
  };
};

const buildVariantBFormatFields = ({
  draft,
  organization,
  renderedVisualHtmlB,
}: {
  readonly draft: CampaignStudioDraft;
  readonly organization: Pick<Organization, "brandKit" | "name">;
  readonly renderedVisualHtmlB: string;
}) => {
  if (draft.abVariantBFormat === "visual") {
    const decodedDoc = decodeTemplateDocument(draft.abVariantBDocument);

    if (Option.isNone(decodedDoc)) {
      return {
        error: "Variant B’s visual email document isn’t valid.",
        errors: {
          abVariantBContent: "Variant B’s visual email document isn’t valid.",
        },
        ok: false as const,
      };
    }

    const html =
      renderedVisualHtmlB.trim() === ""
        ? draft.abVariantBHtml
        : renderedVisualHtmlB;

    if (html.trim() === "") {
      return {
        error: "Add content to Variant B before saving.",
        errors: {
          abVariantBContent: "Add content to Variant B before saving.",
        },
        ok: false as const,
      };
    }

    return {
      fields: {
        document: decodedDoc.value,
        format: "visual" as const,
        html,
        markdown: null,
      },
      ok: true as const,
    };
  }

  if (draft.abVariantBFormat === "markdown") {
    const renderedHtml = renderMarkdownEmailHtml(draft.abVariantBMarkdown, {
      brandKit: organization.brandKit,
      organizationName: organization.name,
    });

    return {
      fields: {
        document: null,
        format: "markdown" as const,
        html: renderedHtml,
        markdown: draft.abVariantBMarkdown,
      },
      ok: true as const,
    };
  }

  return {
    fields: {
      document: null,
      format: "html" as const,
      html: draft.abVariantBHtml,
      markdown: null,
    },
    ok: true as const,
  };
};

/** Returns the first user-facing validation error string across top-level and locale variant fields. */
export const firstStudioValidationError = (errors: StudioValidationErrors) => {
  const firstTopError = Object.entries(errors)
    .filter(([key]) => key !== "localeVariants")
    .map(([, value]) => (Predicate.isString(value) ? value : undefined))
    .find((value): value is string => value !== undefined);

  if (firstTopError !== undefined) {
    return firstTopError;
  }

  if (errors.localeVariants === undefined) {
    return;
  }

  for (const entry of Object.values(errors.localeVariants)) {
    const message = entry?.subject ?? entry?.preheader ?? entry?.content;

    if (message !== undefined) {
      return message;
    }
  }
};

const buildLocaleVariantsPayload = (
  draft: CampaignStudioDraft,
  organization: Pick<Organization, "brandKit" | "name">,
  fallbackHtml: string,
  renderedVisualLocaleHtmls?: Readonly<Partial<Record<RecipientLocale, string>>>
) =>
  draft.localeVariants.map((variant) => {
    const trimmedVariantPreheader = variant.preheader.trim();

    const preheader =
      trimmedVariantPreheader === "" ? null : trimmedVariantPreheader;

    const subject = variant.subject.trim();

    if (draft.format === "visual") {
      const preRendered = renderedVisualLocaleHtmls?.[variant.locale] ?? "";

      const candidateHtml =
        preRendered.trim() === "" ? variant.html : preRendered;

      return {
        html: candidateHtml.trim() === "" ? fallbackHtml : candidateHtml,
        locale: variant.locale,
        markdown: null,
        preheader,
        subject,
      } satisfies typeof CampaignLocaleVariantInput.Type;
    }

    if (draft.format === "markdown") {
      return {
        html: renderMarkdownEmailHtml(variant.markdown, {
          brandKit: organization.brandKit,
          organizationName: organization.name,
        }),
        locale: variant.locale,
        markdown: variant.markdown,
        preheader,
        subject,
      } satisfies typeof CampaignLocaleVariantInput.Type;
    }

    return {
      html: variant.html,
      locale: variant.locale,
      markdown: null,
      preheader,
      subject,
    } satisfies typeof CampaignLocaleVariantInput.Type;
  });

/**
 * Builds a schema-validated `CampaignDraft` API payload from Campaign Studio
 * state, or returns the blocking validation message when required fields
 * (such as Subject or invalid Settings values) are not yet ready to persist.
 */
export const buildStudioCampaignPayload = ({
  connections,
  draft,
  organization,
  renderedVisualHtml,
  renderedVisualHtmlB = "",
  renderedVisualLocaleHtmls,
}: {
  readonly connections: readonly ProviderConnection[];
  readonly draft: CampaignStudioDraft;
  readonly organization: Pick<Organization, "brandKit" | "name">;
  readonly renderedVisualHtml: string;
  readonly renderedVisualHtmlB?: string;
  readonly renderedVisualLocaleHtmls?: Readonly<
    Partial<Record<RecipientLocale, string>>
  >;
}) => {
  const errors = validateStudioFields(draft);
  const firstError = firstStudioValidationError(errors);

  if (firstError !== undefined) {
    return { error: firstError, errors, ok: false as const };
  }

  const formatResult = buildFormatPayloadFields({
    draft,
    organization,
    renderedVisualHtml,
  });

  if (!formatResult.ok) {
    return formatResult;
  }

  const connection = connections.find(
    (item) => item.id === draft.providerConnectionId
  );

  const feedbackCapable =
    connection !== undefined && isFeedbackCapableConnection(connection);

  const trimmedPreheader = draft.preheader.trim();
  const trimmedPreheaderB = draft.abVariantBPreheader.trim();
  const trimmedReplyTo = draft.replyTo.trim();

  let abTestPayload: typeof CampaignAbTestInput.Type | null = null;

  if (draft.abEnabled) {
    if (draft.abAxis === "subject_preheader") {
      abTestPayload = {
        axis: "subject_preheader",
        evaluationWindowHours: draft.abEvaluationWindowHours,
        samplePercent: draft.abSamplePercent,
        variants: [
          {
            id: "A",
            preheader: trimmedPreheader === "" ? null : trimmedPreheader,
            subject: draft.subject.trim(),
          },
          {
            id: "B",
            preheader: trimmedPreheaderB === "" ? null : trimmedPreheaderB,
            subject: draft.abVariantBSubject.trim(),
          },
          ...draft.abExtraVariants.map((variant) =>
            encodeExtraVariantInput(
              variant,
              "subject_preheader",
              formatResult.fields
            )
          ),
        ],
        winningMetric: draft.abWinningMetric,
      };
    } else {
      const variantBFormatResult = buildVariantBFormatFields({
        draft,
        organization,
        renderedVisualHtmlB:
          renderedVisualHtmlB.trim() === ""
            ? draft.abVariantBHtml
            : renderedVisualHtmlB,
      });

      if (!variantBFormatResult.ok) {
        return variantBFormatResult;
      }

      abTestPayload = {
        axis: "content",
        evaluationWindowHours: draft.abEvaluationWindowHours,
        samplePercent: draft.abSamplePercent,
        variants: [
          {
            ...formatResult.fields,
            id: "A",
            preheader: trimmedPreheader === "" ? null : trimmedPreheader,
            subject: draft.subject.trim(),
          },
          {
            ...variantBFormatResult.fields,
            id: "B",
            preheader: trimmedPreheaderB === "" ? null : trimmedPreheaderB,
            subject: draft.abVariantBSubject.trim(),
          },
          ...draft.abExtraVariants.map((variant) =>
            encodeExtraVariantInput(variant, "content", formatResult.fields)
          ),
        ],
        winningMetric: draft.abWinningMetric,
      };
    }
  }

  const localeVariantsPayload = buildLocaleVariantsPayload(
    draft,
    organization,
    formatResult.fields.html,
    renderedVisualLocaleHtmls
  );

  const baseCandidate = {
    ...formatResult.fields,
    abTest: abTestPayload,
    defaultLocale: draft.defaultLocale,
    excludedListIds: draft.excludedListIds,
    excludedSegmentIds: draft.excludedSegmentIds,
    from: buildFromInput(draft),
    listIds: draft.listIds,
    localeVariants: localeVariantsPayload,
    preheader: trimmedPreheader === "" ? null : trimmedPreheader,
    providerConnectionId: draft.providerConnectionId,
    sampleFirst:
      !draft.abEnabled && feedbackCapable ? draft.sampleFirst : false,
    segmentIds: draft.segmentIds,
    subject: draft.subject.trim(),
    trackClicks: draft.trackClicks,
    trackOpens: draft.trackOpens,
    utmConfig: buildUtmInput(draft),
    warmupRamp: draft.abEnabled ? null : buildWarmupInput(draft),
  };

  const candidate =
    trimmedReplyTo === ""
      ? baseCandidate
      : { ...baseCandidate, replyTo: trimmedReplyTo };

  const decoded = decodeCampaignDraft(candidate);

  if (Result.isFailure(decoded)) {
    const message = firstSchemaError(decoded.failure);

    return { error: message, errors: { content: message }, ok: false as const };
  }

  return { ok: true as const, payload: decoded.success };
};
