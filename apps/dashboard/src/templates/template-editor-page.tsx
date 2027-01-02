import {
  Banner,
  Button,
  DropdownMenu,
  Input,
  LinkButton,
} from "@cloudflare/kumo";
import { createEmail, loadBlocksDocument } from "@mailquilt/core";
import type {
  AvailableLocale,
  BlocksDocument,
  CheckRule,
  CommentAuthor,
  CommentThread,
  CreateCommentInput,
  DeleteCommentInput,
  MailquiltEditor,
  MailquiltStrings,
  MediaLibraryProvider,
  ReplyCommentInput,
  ResolveCommentInput,
} from "@mailquilt/editor";
import {
  campaignHtmlBytes,
  CampaignSubject,
  DEFAULT_RECIPIENT_LOCALE,
  isRtlLocale,
  countLockedRegions,
  estimateDeliveredEmailSize,
  GMAIL_CLIP_LIMIT_BYTES,
  hasRole,
  lintAppleIntelligenceOpening,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_TEMPLATE_CONTENT_BYTES,
  MAX_TEMPLATE_SOURCE_BYTES,
  MAX_TEMPLATE_TEXT_BYTES,
  renderMarkdownEmailHtml,
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  restoreLockedRegions,
  TemplateDocument,
  TemplateDraft,
  TemplateIdSchema,
  TemplateName,
  templateContentBytes,
  templateDocumentBytes,
} from "@repo/domain";
import type {
  Organization,
  RecipientLocale,
  SyncContentBlockResult,
  Template,
  TemplateLocaleVariantInput,
  TemplateFormat,
  TemplateId,
  TemplateVersionSummary,
} from "@repo/domain";
import { deepEqual, Link, useNavigate } from "@tanstack/react-router";
import { Option, Result, Schema } from "effect";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { matchApiError, readLockedRegionError } from "../api-errors.ts";
import { loadingFirstTime } from "../api.ts";
import { useContactFields } from "../audience/audience-api.ts";
import { AppleLintNotice } from "../campaigns/apple-lint-notice.tsx";
import { useContactPicker } from "../campaigns/campaign-contact-picker.ts";
import {
  appendPreviewFooter,
  InboxHeader,
  PreviewToolbar,
} from "../campaigns/campaign-preview.tsx";
import type {
  PreviewFormat,
  PreviewTheme,
  PreviewViewport,
} from "../campaigns/campaign-preview.tsx";
import {
  EmailClipMeter,
  estimateForOrganization,
  formatClipKiB,
} from "../campaigns/email-clip-meter.tsx";
import { EmailPreview } from "../campaigns/email-preview.tsx";
import { useSyncedDraft } from "../forms/use-synced-draft.ts";
import { useT } from "../i18n/i18n-context.tsx";
import {
  LocaleSwitcher,
  parseRecipientLocaleOption,
} from "../i18n/locale-ui.tsx";
import {
  ArrowSquareOutIcon,
  ChatCircleIcon,
  CheckIcon,
  ClockIcon,
  CopyIcon,
  CopySimpleIcon,
  DotsThreeIcon,
  GlobeHemisphereWestIcon,
  LinkIcon,
  LockSimpleIcon,
  MegaphoneIcon,
} from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { useDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import {
  BANNER_SINGLE_ACTION_CLASS,
  NoticeBanner,
} from "../layout/notice-banner.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { Tabs } from "../layout/tabs.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "../layout/unsaved-changes-guard.tsx";
import {
  MAX_BELOW_LG_QUERY,
  MAX_BELOW_SM_QUERY,
  useMediaQuery,
} from "../layout/virtual-list.tsx";
import { CloneToOrganizationDialog } from "../organizations/clone-to-organization-dialog.tsx";
import type { CloneTargetItem } from "../organizations/clone-to-organization-dialog.tsx";
import { InvalidatedApprovalBanner } from "../proofing/invalidated-approval-banner.tsx";
import {
  countOpenProofingThreads,
  useEditorCommentsAdapter,
  useProofingStatus,
} from "../proofing/proofing-api.ts";
import { ProofingCommentsDrawer } from "../proofing/proofing-comments-drawer.tsx";
import { ShareProofingDialog } from "../proofing/share-proofing-dialog.tsx";
import { createBrandedEmail } from "./brand-email.ts";
import { InsertContentBlockButton } from "./content-blocks-dialog.tsx";
import {
  MailquiltEditorHost,
  useResolvedEditorMode,
} from "./mailquilt-editor-host.tsx";
import {
  buildMergeTagOptions,
  insertTokenAtCursor,
  literalFallbackWarning,
  MergeTagInsertPopover,
} from "./merge-tag-insert.tsx";
import type {
  MergeTagOption,
  SelectionRangeTarget,
} from "./merge-tag-insert.tsx";
import { compileMjml } from "./mjml.ts";
import { estimatePlainText } from "./plain-text.ts";
import {
  addTemplateLocaleVariantDraft,
  applyTemplateLocaleSourceTransform,
  removeTemplateLocaleVariantDraft,
  resolveTemplateActiveLocaleView,
  setTemplateDefaultLocaleDraft,
  TemplateLanguagesSheet,
} from "./template-languages.tsx";
import type { DraftTemplateLocaleVariant } from "./template-languages.tsx";
import { TemplateStatusLabel } from "./template-status.tsx";
import {
  TemplateVariablesPanel,
  TemplateVariablesSheet,
  toEditableVariables,
  validateEditableVariables,
} from "./template-variables-panel.tsx";
import type { EditableTemplateVariable } from "./template-variables-panel.tsx";
import {
  isTemplateRevisionConflict,
  PublishTemplateDialog,
  RollbackTemplateDialog,
  VersionHistoryDialog,
} from "./template-versioning-dialogs.tsx";
import type { PublishTemplateResult } from "./template-versioning-dialogs.tsx";
import {
  listEditorImages,
  uploadEditorImage,
  useCreateTemplate,
  usePublishTemplate,
  useTemplate,
  useUpdateTemplate,
} from "./templates-api.ts";

const DEFAULT_HTML = `<h1>Hello {{ email }}</h1>
<p>Write your email HTML here. Mailquilt generates the plain-text part automatically when you save.</p>`;

const DEFAULT_MJML = `<mjml>
  <mj-body background-color="#f4f4f5">
    <mj-section background-color="#ffffff" padding="24px">
      <mj-column>
        <mj-text font-size="20px" font-weight="600" color="#111113">
          Hello {{ email }}
        </mj-text>
        <mj-text font-size="15px" line-height="1.6" color="#3f3f46">
          Edit this MJML template. Mailquilt compiles it to responsive email HTML and plain text when you save.
        </mj-text>
      </mj-column>
    </mj-section>
  </mj-body>
</mjml>`;

const DEFAULT_MARKDOWN = `# Hello {{ email }}

Write your email in **Markdown**. Mailquilt renders it with your organization’s Brand Kit and generates the plain-text part automatically.

[[Read more]](https://example.com)`;

const PLACEHOLDER_TEMPLATE_ID = TemplateIdSchema.make(
  "tpl_00000000000000000000000000"
);

const decodeTemplateDocument = Schema.decodeUnknownOption(TemplateDocument);

const decodeRawDocumentRecord = Schema.decodeUnknownOption(
  Schema.Record(Schema.String, Schema.Unknown)
);

const decodeTemplateName = Schema.decodeUnknownResult(TemplateName);
const decodeCampaignSubject = Schema.decodeUnknownResult(CampaignSubject);
const decodeTemplateDraft = Schema.decodeUnknownResult(TemplateDraft);

const schemaErrorMessage = (error: Schema.SchemaError) =>
  error.message.split("\n")[0] ?? error.message;

const MAX_HTML_KB = Math.floor(MAX_CAMPAIGN_HTML_BYTES / 1024);
const MAX_SOURCE_KB = Math.floor(MAX_TEMPLATE_SOURCE_BYTES / 1024);
const MAX_TEXT_KB = Math.floor(MAX_TEMPLATE_TEXT_BYTES / 1024);
const MAX_TEMPLATE_KB = Math.floor(MAX_TEMPLATE_CONTENT_BYTES / 1024);
const GMAIL_CLIP_KB = Math.round(GMAIL_CLIP_LIMIT_BYTES / 1024);

const NEAR_LIMIT_THRESHOLD = MAX_TEMPLATE_CONTENT_BYTES * 0.85;

const formatTemplateBudgetKb = (bytes: number) =>
  (bytes > MAX_TEMPLATE_CONTENT_BYTES
    ? Math.ceil((bytes / 1024) * 10) / 10
    : Math.floor((bytes / 1024) * 10) / 10
  ).toFixed(1);

const formatTradeoffNote = (format: TemplateFormat) => {
  if (format === "visual") {
    return "Visual uses drag-and-drop blocks for layouts that work across email clients. Format locks once saved.";
  }

  if (format === "markdown") {
    return "Markdown renders clean responsive email HTML styled with your Brand Kit. Format locks once saved.";
  }

  if (format === "mjml") {
    return "MJML compiles responsive email markup in your browser. Format locks once saved.";
  }

  return "HTML gives you full control over raw markup without a visual builder. Format locks once saved.";
};

const EDITOR_STRINGS: MailquiltStrings = {
  "check.ready": "Ready to save",
  "check.title": "Before you save",
  "problem.customBlockWhy": "Check this block's settings before saving.",
};

const budgetTooltip = (format: TemplateFormat, mjmlHasError: boolean) => {
  if (format === "visual") {
    return `HTML up to ${MAX_HTML_KB} KB, visual document up to ${MAX_SOURCE_KB} KB, combined up to ${MAX_TEMPLATE_KB} KB.`;
  }

  if (format === "markdown") {
    return `Markdown source up to ${MAX_SOURCE_KB} KB, rendered HTML up to ${MAX_HTML_KB} KB, combined up to ${MAX_TEMPLATE_KB} KB.`;
  }

  if (format === "mjml") {
    return mjmlHasError
      ? `MJML source up to ${MAX_SOURCE_KB} KB (${MAX_TEMPLATE_KB} KB combined; compiled HTML excluded until MJML compiles).`
      : `MJML source up to ${MAX_SOURCE_KB} KB, compiled HTML up to ${MAX_HTML_KB} KB, combined up to ${MAX_TEMPLATE_KB} KB.`;
  }

  return `HTML up to ${MAX_HTML_KB} KB, combined HTML and plain text up to ${MAX_TEMPLATE_KB} KB.`;
};

const TemplateBudgetIndicator = ({
  bytes,
  format,
  mjmlHasError,
  overCap,
}: {
  readonly bytes: number;
  readonly format: TemplateFormat;
  readonly mjmlHasError: boolean;
  readonly overCap: boolean;
}) => {
  const descriptionId = useId();
  const overLimit = overCap || bytes > MAX_TEMPLATE_CONTENT_BYTES;
  const nearLimit = !overLimit && bytes >= NEAR_LIMIT_THRESHOLD;
  const explanation = budgetTooltip(format, mjmlHasError);

  let toneClass = "text-kumo-subtle";

  if (overLimit) {
    toneClass = "font-medium text-kumo-danger";
  } else if (nearLimit) {
    toneClass = "font-medium text-(--mq-warning-text)";
  }

  return (
    <span className="shrink-0 whitespace-nowrap">
      <span
        aria-describedby={descriptionId}
        className={`text-xs tabular-nums ${toneClass}`}
        data-over-limit={overLimit ? "true" : undefined}
        title={explanation}
      >
        {`${formatTemplateBudgetKb(bytes)} / ${MAX_TEMPLATE_KB} KB source`}
      </span>
      <span className="sr-only" id={descriptionId}>
        {explanation}
      </span>
    </span>
  );
};

/**
 * Custom Check Mode rule flagging visual templates that exceed Mailquilt's
 * decoupled rendered HTML (256 KB), visual document (512 KB), plain text
 * (256 KB), or combined (900 KB) limits.
 */
export const checkTemplateContentBudget: CheckRule = ({
  document,
  html,
  text,
}) => {
  const rawDocument = decodeRawDocumentRecord(document);
  const decodedDoc = Option.isSome(rawDocument) ? rawDocument.value : undefined;
  const htmlBytes = campaignHtmlBytes(html);

  const docBytes =
    decodedDoc === undefined ? 0 : templateDocumentBytes(decodedDoc);

  const textBytes = text === undefined ? 0 : campaignHtmlBytes(text);

  const bytes = templateContentBytes({
    document: decodedDoc,
    html,
    text,
  });

  if (htmlBytes > MAX_CAMPAIGN_HTML_BYTES) {
    return [
      {
        code: "mailquilt-template-html-size",
        message: `Rendered email HTML is ${formatClipKiB(htmlBytes)}. Mailquilt email HTML must stay under ${MAX_HTML_KB} KB to save.`,
        severity: "problem",
        title: `Email HTML exceeds ${MAX_HTML_KB} KB limit`,
      },
    ];
  }

  if (docBytes > MAX_TEMPLATE_SOURCE_BYTES) {
    return [
      {
        code: "mailquilt-template-document-size",
        message: `Visual editor document is ${formatClipKiB(docBytes)}. Template source must stay under ${MAX_SOURCE_KB} KB to save.`,
        severity: "problem",
        title: `Template document exceeds ${MAX_SOURCE_KB} KB limit`,
      },
    ];
  }

  if (textBytes > MAX_TEMPLATE_TEXT_BYTES) {
    return [
      {
        code: "mailquilt-template-text-size",
        message: `Plain-text content is ${formatClipKiB(textBytes)}. Plain text must stay under ${MAX_TEXT_KB} KB to save.`,
        severity: "problem",
        title: `Plain text exceeds ${MAX_TEXT_KB} KB limit`,
      },
    ];
  }

  if (bytes <= MAX_TEMPLATE_CONTENT_BYTES) {
    return [];
  }

  const sizeKb = (Math.ceil((bytes / 1024) * 10) / 10).toFixed(1);

  return [
    {
      code: "mailquilt-template-size",
      message: `This template is ${sizeKb} KB combined (document, HTML, and plain text). Mailquilt templates must stay under ${MAX_TEMPLATE_KB} KB to save.`,
      severity: "problem",
      title: `Template exceeds Mailquilt’s ${MAX_TEMPLATE_KB} KB limit`,
    },
  ];
};

const checkGmailClipRisk: CheckRule = ({ html }) => {
  if (html.trim() === "") {
    return [];
  }

  const estimate = estimateDeliveredEmailSize({
    html,
    trackClicks: true,
    trackOpens: true,
  });

  if (estimate.status === "ok") {
    return [];
  }

  const sizeLabel = formatClipKiB(estimate.totalBytes);

  const trackingNote =
    estimate.clickTrackingDeltaBytes > 0
      ? ` With click tracking across ${estimate.trackedLinkCount} ${estimate.trackedLinkCount === 1 ? "link" : "links"} (+${formatClipKiB(estimate.clickTrackingDeltaBytes)}), delivered HTML is estimated at ~${sizeLabel}.`
      : ` Estimated delivered HTML is ~${sizeLabel}.`;

  if (estimate.status === "clipping") {
    return [
      {
        code: "mailquilt-gmail-clip",
        message: `Gmail clips messages over ${GMAIL_CLIP_KB} KB and hides footers and unsubscribe links.${trackingNote}`,
        severity: "advisory",
        title: `Gmail will clip this email (~${sizeLabel})`,
      },
    ];
  }

  return [
    {
      code: "mailquilt-gmail-clip",
      message: `Gmail clips messages over ${GMAIL_CLIP_KB} KB and hides footers and unsubscribe links.${trackingNote}`,
      severity: "advisory",
      title: `Approaching Gmail’s ${GMAIL_CLIP_KB} KB clip limit (~${sizeLabel})`,
    },
  ];
};

const checkAppleIntelligenceOpening: CheckRule = ({ html }) =>
  lintAppleIntelligenceOpening(html).map((warning) => ({
    code: warning.code,
    message: warning.message,
    severity: "advisory" as const,
    title: warning.title,
  }));

export const TEMPLATE_CHECK_RULES: readonly CheckRule[] = [
  checkTemplateContentBudget,
  checkGmailClipRisk,
  checkAppleIntelligenceOpening,
];

const useResolvedMode = useResolvedEditorMode;

const formatLabel = (format: TemplateFormat) => {
  if (format === "visual") {
    return "Visual";
  }

  if (format === "markdown") {
    return "Markdown";
  }

  return format === "mjml" ? "MJML" : "HTML";
};

type InitialDocumentResult =
  | { readonly ok: true; readonly document: BlocksDocument }
  | { readonly ok: false };

const initialBlocksDocument = (
  initial: Template | null,
  organization?: Pick<Organization, "brandKit" | "name"> | null
) => {
  if (initial === null || initial.format !== "visual") {
    return {
      document:
        organization !== undefined && organization !== null
          ? createBrandedEmail(organization)
          : createEmail(),
      ok: true,
    } satisfies InitialDocumentResult;
  }

  if (initial.document === null) {
    return { ok: false } satisfies InitialDocumentResult;
  }

  const loaded = loadBlocksDocument(initial.document);

  if (!loaded.ok) {
    return { ok: false } satisfies InitialDocumentResult;
  }

  return {
    document: loaded.document,
    ok: true,
  } satisfies InitialDocumentResult;
};

const saveErrorMessage = (failure: Error | null) => {
  if (failure === null) {
    return null;
  }

  return matchApiError(failure, {
    fallback:
      "Mailquilt couldn’t save this template. Check your connection, then try again.",
    overrides: {
      InvalidTemplateContent: (error) => {
        const detail = "detail" in error ? String(error.detail) : "";

        return detail === "" ? "The template content isn’t valid." : detail;
      },
      TemplateNotFound: "This template was deleted, so it can’t be saved.",
      TemplateRevisionConflict: (error) => {
        const current =
          "currentRevision" in error
            ? Number(error.currentRevision)
            : undefined;

        return current === undefined || Number.isNaN(current)
          ? "Someone else updated this template. Reload to review their changes before saving."
          : `Someone else updated this template (now at revision ${current}). Reload to review their changes before saving.`;
      },
    },
  });
};

interface MjmlCompiledLocaleEntry {
  readonly html: string;
  readonly mjml: string;
  readonly warnings: readonly string[];
}

type BuildPayloadResult =
  | {
      readonly mjmlCompiledByLocale?: ReadonlyMap<
        RecipientLocale,
        MjmlCompiledLocaleEntry
      >;
      readonly ok: true;
      readonly payload: typeof TemplateDraft.Type;
      readonly warnings?: readonly string[];
    }
  | {
      readonly error: string;
      readonly kind: "mjml";
      readonly locale: RecipientLocale;
      readonly ok: false;
      readonly source: string;
    }
  | {
      readonly error: string;
      readonly kind: "validation" | "variables";
      readonly ok: false;
    };

const encodeOneTemplateLocaleVariant = async ({
  brandKit,
  candidateHtml,
  documentValue,
  format,
  htmlSource,
  markdownSource,
  mjmlSource,
  organizationName,
  variant,
}: {
  readonly brandKit: Organization["brandKit"];
  readonly candidateHtml: string;
  readonly documentValue: BlocksDocument;
  readonly format: TemplateFormat;
  readonly htmlSource: string;
  readonly markdownSource: string;
  readonly mjmlSource: string;
  readonly organizationName: string;
  readonly variant: DraftTemplateLocaleVariant;
}) => {
  const trimmedVariantSubject = variant.subject.trim();
  let variantSubject: string | null = null;

  if (trimmedVariantSubject !== "") {
    const validVariantSubject = decodeCampaignSubject(trimmedVariantSubject);

    if (Result.isFailure(validVariantSubject)) {
      return {
        error: schemaErrorMessage(validVariantSubject.failure),
        kind: "validation" as const,
        ok: false as const,
      };
    }

    variantSubject = validVariantSubject.success;
  }

  const trimmedPreheader = variant.preheader.trim();
  const variantPreheader = trimmedPreheader === "" ? null : trimmedPreheader;

  if (format === "visual") {
    let variantHtml = variant.html;
    let variantText = variant.text;

    try {
      const { renderEmail, renderText } = await import("@mailquilt/renderer");
      variantHtml = await renderEmail(documentValue, {
        locale: variant.locale,
        mergeTagSyntax: "liquid",
      });
      variantText = renderText(documentValue, {
        locale: variant.locale,
        mergeTagSyntax: "liquid",
      });
    } catch {
      // WARNING: keep existing variant html/text if renderer throws.
    }

    return {
      ok: true as const,
      value: {
        html: variantHtml.trim() === "" ? candidateHtml : variantHtml,
        locale: variant.locale,
        preheader: variantPreheader,
        subject: variantSubject,
        text: variantText,
      } satisfies typeof TemplateLocaleVariantInput.Encoded,
    };
  }

  if (format === "mjml") {
    const mjmlInput = variant.mjml.trim() === "" ? mjmlSource : variant.mjml;
    const compiledVariant = await compileMjml(mjmlInput);

    if (!compiledVariant.ok) {
      return {
        error: `${variant.locale.toUpperCase()}: ${compiledVariant.error}`,
        kind: "mjml" as const,
        locale: variant.locale,
        ok: false as const,
        source: mjmlInput,
      };
    }

    return {
      mjmlCompiled: {
        html: compiledVariant.html,
        mjml: mjmlInput,
        warnings: compiledVariant.warnings,
      } satisfies MjmlCompiledLocaleEntry,
      ok: true as const,
      value: {
        html: compiledVariant.html,
        locale: variant.locale,
        mjml: mjmlInput,
        preheader: variantPreheader,
        subject: variantSubject,
      } satisfies typeof TemplateLocaleVariantInput.Encoded,
    };
  }

  if (format === "markdown") {
    const md =
      variant.markdown.trim() === "" ? markdownSource : variant.markdown;

    return {
      ok: true as const,
      value: {
        html: renderMarkdownEmailHtml(md, {
          brandKit,
          organizationName,
        }),
        locale: variant.locale,
        markdown: md,
        preheader: variantPreheader,
        subject: variantSubject,
      } satisfies typeof TemplateLocaleVariantInput.Encoded,
    };
  }

  return {
    ok: true as const,
    value: {
      html: variant.html.trim() === "" ? htmlSource : variant.html,
      locale: variant.locale,
      preheader: variantPreheader,
      subject: variantSubject,
    } satisfies typeof TemplateLocaleVariantInput.Encoded,
  };
};

const collectEncodedLocaleVariants = (
  encodedVariantResults: readonly Awaited<
    ReturnType<typeof encodeOneTemplateLocaleVariant>
  >[],
  mjmlCompiledByLocale: Map<RecipientLocale, MjmlCompiledLocaleEntry>
) => {
  const encodedLocaleVariants: (typeof TemplateLocaleVariantInput.Encoded)[] =
    [];

  for (const variantResult of encodedVariantResults) {
    if (!variantResult.ok) {
      return variantResult;
    }

    if (
      "mjmlCompiled" in variantResult &&
      variantResult.mjmlCompiled !== undefined
    ) {
      mjmlCompiledByLocale.set(
        variantResult.value.locale,
        variantResult.mjmlCompiled
      );
    }

    encodedLocaleVariants.push(variantResult.value);
  }

  return { ok: true as const, variants: encodedLocaleVariants };
};

const exportBaseVisualTemplateBody = async ({
  activeLocale,
  defaultLocale,
  documentValue,
  editorElement,
}: {
  readonly activeLocale: RecipientLocale;
  readonly defaultLocale: RecipientLocale;
  readonly documentValue: BlocksDocument;
  readonly editorElement: MailquiltEditor;
}) => {
  if (activeLocale !== defaultLocale || Boolean(editorElement.getLocale?.())) {
    const { renderEmail, renderText } = await import("@mailquilt/renderer");

    const renderedHtml = await renderEmail(documentValue, {
      mergeTagSyntax: "liquid",
    });

    const exportedText = renderText(documentValue, {
      mergeTagSyntax: "liquid",
    });

    return { exportedText, renderedHtml };
  }

  const exportedText = editorElement.exportText();
  const renderedHtml = await editorElement.exportHtml();

  return { exportedText, renderedHtml };
};

const buildTemplatePayload = async ({
  activeLocale,
  brandKit,
  defaultLocale,
  documentValue,
  editorElement,
  format,
  htmlSource,
  localeVariants,
  markdownSource,
  mjmlSource,
  name,
  organizationName,
  requiredVariables,
  subject,
}: {
  readonly activeLocale: RecipientLocale;
  readonly brandKit: Organization["brandKit"];
  readonly defaultLocale: RecipientLocale;
  readonly documentValue: BlocksDocument;
  readonly editorElement: MailquiltEditor | null;
  readonly format: TemplateFormat;
  readonly htmlSource: string;
  readonly localeVariants: readonly DraftTemplateLocaleVariant[];
  readonly markdownSource: string;
  readonly mjmlSource: string;
  readonly name: string;
  readonly organizationName: string;
  readonly requiredVariables: readonly EditableTemplateVariable[];
  readonly subject: string;
}) => {
  const trimmedName = name.trim();

  if (trimmedName === "") {
    return {
      error: "Enter a template name.",
      kind: "validation",
      ok: false,
    } satisfies BuildPayloadResult;
  }

  const validName = decodeTemplateName(trimmedName);

  if (Result.isFailure(validName)) {
    return {
      error: schemaErrorMessage(validName.failure),
      kind: "validation",
      ok: false,
    } satisfies BuildPayloadResult;
  }

  const trimmedSubject = subject.trim();
  let subjectOrNull: string | null = null;

  if (trimmedSubject !== "") {
    const validSubject = decodeCampaignSubject(trimmedSubject);

    if (Result.isFailure(validSubject)) {
      return {
        error: schemaErrorMessage(validSubject.failure),
        kind: "validation",
        ok: false,
      } satisfies BuildPayloadResult;
    }

    subjectOrNull = validSubject.success;
  }

  const variableErrors = validateEditableVariables(requiredVariables);

  if (variableErrors.size > 0) {
    const firstError =
      variableErrors.values().next().value ?? "Check your template variables.";

    return {
      error: firstError,
      kind: "variables",
      ok: false,
    } satisfies BuildPayloadResult;
  }

  const encodedRequiredVariables = requiredVariables.map((item) => {
    const trimmedDescription = item.description.trim();

    return {
      description: trimmedDescription === "" ? null : trimmedDescription,
      key: item.key.trim(),
      required: item.required,
      type: item.type,
    };
  });

  let candidate: typeof TemplateDraft.Encoded;
  let warnings: readonly string[] | undefined;

  const mjmlCompiledByLocale = new Map<
    RecipientLocale,
    MjmlCompiledLocaleEntry
  >();

  if (format === "visual") {
    if (editorElement === null) {
      return {
        error: "The visual editor is still loading. Try again.",
        kind: "validation",
        ok: false,
      } satisfies BuildPayloadResult;
    }

    const decoded = decodeTemplateDocument(documentValue);

    if (Option.isNone(decoded)) {
      return {
        error: "The visual editor document isn’t valid.",
        kind: "validation",
        ok: false,
      } satisfies BuildPayloadResult;
    }

    const { exportedText, renderedHtml } = await exportBaseVisualTemplateBody({
      activeLocale,
      defaultLocale,
      documentValue,
      editorElement,
    });

    if (renderedHtml.trim() === "") {
      return {
        error: "Add content to your template before saving.",
        kind: "validation",
        ok: false,
      } satisfies BuildPayloadResult;
    }

    candidate = {
      document: decoded.value,
      format: "visual",
      html: renderedHtml,
      name: validName.success,
      requiredVariables: encodedRequiredVariables,
      subject: subjectOrNull,
      text: exportedText,
    };
  } else if (format === "mjml") {
    const compiled = await compileMjml(mjmlSource);

    if (!compiled.ok) {
      return {
        error: compiled.error,
        kind: "mjml",
        locale: defaultLocale,
        ok: false,
        source: mjmlSource,
      } satisfies BuildPayloadResult;
    }

    ({ warnings } = compiled);
    mjmlCompiledByLocale.set(defaultLocale, {
      html: compiled.html,
      mjml: mjmlSource,
      warnings: compiled.warnings,
    });
    candidate = {
      format: "mjml",
      html: compiled.html,
      mjml: mjmlSource,
      name: validName.success,
      requiredVariables: encodedRequiredVariables,
      subject: subjectOrNull,
    };
  } else if (format === "markdown") {
    if (markdownSource.trim() === "") {
      return {
        error: "Enter the email’s Markdown.",
        kind: "validation",
        ok: false,
      } satisfies BuildPayloadResult;
    }

    const renderedHtml = renderMarkdownEmailHtml(markdownSource, {
      brandKit,
      organizationName,
    });

    candidate = {
      format: "markdown",
      html: renderedHtml,
      markdown: markdownSource,
      name: validName.success,
      requiredVariables: encodedRequiredVariables,
      subject: subjectOrNull,
    };
  } else {
    if (htmlSource.trim() === "") {
      return {
        error: "Paste the email’s HTML.",
        kind: "validation",
        ok: false,
      } satisfies BuildPayloadResult;
    }

    candidate = {
      format: "html",
      html: htmlSource,
      name: validName.success,
      requiredVariables: encodedRequiredVariables,
      subject: subjectOrNull,
    };
  }

  const encodedVariantResults = await Promise.all(
    localeVariants.map((variant) =>
      encodeOneTemplateLocaleVariant({
        brandKit,
        candidateHtml: candidate.html ?? "",
        documentValue,
        format,
        htmlSource,
        markdownSource,
        mjmlSource,
        organizationName,
        variant,
      })
    )
  );

  const collectedVariants = collectEncodedLocaleVariants(
    encodedVariantResults,
    mjmlCompiledByLocale
  );

  if (!collectedVariants.ok) {
    return collectedVariants satisfies BuildPayloadResult;
  }

  candidate = {
    ...candidate,
    defaultLocale,
    localeVariants: collectedVariants.variants,
  };

  const decodedPayload = decodeTemplateDraft(candidate);

  if (Result.isFailure(decodedPayload)) {
    return {
      error: schemaErrorMessage(decodedPayload.failure),
      kind: "validation",
      ok: false,
    } satisfies BuildPayloadResult;
  }

  return {
    mjmlCompiledByLocale: format === "mjml" ? mjmlCompiledByLocale : undefined,
    ok: true,
    payload: decodedPayload.success,
    warnings,
  } satisfies BuildPayloadResult;
};

const FormatSwitcher = ({
  format,
  onChange,
}: {
  readonly format: TemplateFormat;
  readonly onChange: (next: TemplateFormat) => void;
}) => (
  <fieldset
    aria-label="Template editor format"
    className="inline-flex h-8 items-center rounded-lg bg-kumo-recessed p-0.5 ring-1 ring-kumo-line max-sm:h-9 pointer-coarse:h-11"
  >
    {(["visual", "markdown", "mjml", "html"] as const).map((option) => (
      <button
        aria-pressed={format === option}
        className={`mq-press h-full cursor-pointer rounded-md px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-kumo-focus pointer-coarse:text-base ${
          format === option
            ? "bg-kumo-base text-kumo-strong shadow-xs ring-1 ring-kumo-line ring-inset"
            : "text-kumo-subtle hover:text-kumo-default"
        }`}
        key={option}
        onClick={() => onChange(option)}
        type="button"
      >
        {formatLabel(option)}
      </button>
    ))}
  </fieldset>
);

const MJML_TAG_PREFIX = /^\s*<mj-[a-z-]+/iu;

const isInsideMjmlContentTag = (source: string, cursor: number) => {
  const before = source.slice(0, cursor).toLowerCase();

  for (const tag of ["mj-text", "mj-raw"] as const) {
    const openIdx = before.lastIndexOf(`<${tag}`);
    const closeIdx = before.lastIndexOf(`</${tag}>`);

    if (openIdx === -1 || openIdx < closeIdx) {
      continue;
    }

    const charAfter = before[openIdx + tag.length + 1];

    if (
      charAfter !== ">" &&
      charAfter !== " " &&
      charAfter !== "\n" &&
      charAfter !== "\r" &&
      charAfter !== "\t"
    ) {
      continue;
    }

    const tagClose = before.indexOf(">", openIdx);

    if (tagClose !== -1 && before[tagClose - 1] !== "/") {
      return true;
    }
  }

  return false;
};

const MJML_CLOSING_COLUMN = /<\/mj-column\s*>/giu;
const MJML_CLOSING_BODY = /<\/mj-body\s*>/giu;

const lastMatchIndex = (source: string, pattern: RegExp) => {
  let lastIndex = -1;

  for (const match of source.matchAll(pattern)) {
    if (match.index !== undefined) {
      lastIndex = match.index;
    }
  }

  return lastIndex;
};

const prepareBlockSnippetForFormat = (
  snippet: string,
  format: TemplateFormat,
  source: string,
  element: SelectionRangeTarget | null,
  hasFocused: boolean
) => {
  if (format !== "mjml" || MJML_TAG_PREFIX.test(snippet)) {
    return snippet;
  }

  const cursor =
    hasFocused && element !== null && element.selectionStart !== null
      ? element.selectionStart
      : source.length;

  return isInsideMjmlContentTag(source, cursor)
    ? snippet
    : `<mj-text>\n${snippet}\n</mj-text>`;
};

export const insertBlockSnippetForFormat = (
  source: string,
  snippet: string,
  format: TemplateFormat,
  element: SelectionRangeTarget | null,
  hasFocused: boolean
) => {
  const prepared = prepareBlockSnippetForFormat(
    snippet,
    format,
    source,
    element,
    hasFocused
  );

  if (format === "mjml" && !hasFocused) {
    const columnEnd = lastMatchIndex(source, MJML_CLOSING_COLUMN);

    if (columnEnd !== -1) {
      const insertion = `\n${prepared}\n`;
      const value = `${source.slice(0, columnEnd)}${insertion}${source.slice(columnEnd)}`;

      return { nextCursor: columnEnd + insertion.length, value };
    }

    const bodyEnd = lastMatchIndex(source, MJML_CLOSING_BODY);

    if (bodyEnd !== -1) {
      const insertion = `\n<mj-section>\n  <mj-column>\n${prepared}\n  </mj-column>\n</mj-section>\n`;
      const value = `${source.slice(0, bodyEnd)}${insertion}${source.slice(bodyEnd)}`;

      return { nextCursor: bodyEnd + insertion.length, value };
    }
  }

  return insertTokenAtCursor(source, `\n${prepared}\n`, element, hasFocused);
};

const SAMPLE_PREVIEW_EMAIL = "preview@example.com";
const PREVIEW_DEBOUNCE_MS = 200;

const useDebouncedValue = <T,>(value: T, delayMs: number) => {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    if (Object.is(debounced, value)) {
      return;
    }

    const timer = setTimeout(() => {
      setDebounced(value);
    }, delayMs);

    return () => {
      clearTimeout(timer);
    };
  }, [debounced, delayMs, value]);

  return debounced;
};

/** Escapes HTML attribute special characters before embedding URLs in markup. */
export const escapeHtmlAttribute = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

/** Builds an HTML, MJML, or Markdown image snippet with an escaped URL attribute. */
export const imageMarkupForFormat = (
  format: "html" | "markdown" | "mjml",
  url: string
) => {
  if (format === "markdown") {
    return `![Image](${url})`;
  }

  const safeUrl = escapeHtmlAttribute(url);

  return format === "mjml"
    ? `<mj-image src="${safeUrl}" alt="" />`
    : `<img src="${safeUrl}" alt="" />`;
};

const MjmlWarningsFooter = ({
  isBottom,
  warnings,
}: {
  readonly isBottom: boolean;
  readonly warnings: readonly string[];
}) => {
  const title =
    warnings.length === 1
      ? "MJML compiled with 1 warning"
      : `MJML compiled with ${warnings.length} warnings`;

  return (
    <output
      className={`block border border-kumo-line border-t-(--mq-warning-border) bg-(--mq-warning-bg) px-3.5 py-2 text-(--mq-warning-text) ${
        isBottom ? "rounded-b-lg" : "border-b-0"
      }`}
    >
      <p className="text-xs font-semibold">{title}</p>
      <ul className="mt-1 list-disc pl-4 text-xs leading-snug">
        {warnings.map((warning, index) => (
          <li className="mq-inline-mono" key={`${index}:${warning}`}>
            {warning}
          </li>
        ))}
      </ul>
    </output>
  );
};

const SubjectFieldRow = ({
  activeLocale,
  className = "",
  localeSwitcher,
  mergeTags,
  onChangeSubject,
  subject,
}: {
  readonly activeLocale?: RecipientLocale | undefined;
  readonly className?: string;
  readonly localeSwitcher?: React.ReactNode;
  readonly mergeTags: readonly MergeTagOption[];
  readonly onChangeSubject: (value: string) => void;
  readonly subject: string;
}) => {
  const subjectInputRef = useRef<HTMLInputElement | null>(null);
  const isRtl = activeLocale !== undefined && isRtlLocale(activeLocale);

  return (
    <div
      className={`flex min-w-0 flex-1 flex-wrap items-center gap-2.5 max-sm:gap-2 ${className}`.trim()}
    >
      <label
        className="shrink-0 text-sm font-medium text-kumo-subtle max-sm:order-1 max-sm:text-xs"
        htmlFor="template-subject"
      >
        Subject
      </label>
      <div className="flex min-w-0 flex-1 items-center gap-2 max-sm:order-3 max-sm:basis-full">
        <Input
          aria-label="Default subject (optional)"
          className="h-9 w-full min-w-0 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
          dir={isRtl ? "rtl" : undefined}
          id="template-subject"
          onValueChange={onChangeSubject}
          placeholder="Default subject (optional)"
          ref={subjectInputRef}
          value={subject}
        />
        <MergeTagInsertPopover
          compactLabel
          currentValue={subject}
          onInsert={onChangeSubject}
          tags={mergeTags}
          targetLabel="subject"
          targetRef={subjectInputRef}
          triggerClassName="h-9 max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
        />
      </div>
      {localeSwitcher === undefined ? null : (
        <div className="max-w-[70%] min-w-0 shrink-0 max-sm:order-2 max-sm:ml-auto sm:max-w-none">
          {localeSwitcher}
        </div>
      )}
    </div>
  );
};

const resolveCodeSourceMeta = (
  format: "html" | "markdown" | "mjml",
  htmlSource: string,
  markdownSource: string,
  mjmlSource: string
) => {
  if (format === "mjml") {
    return {
      activeSource: mjmlSource,
      sourceLabel: "MJML",
      targetLabel: "MJML source",
    };
  }

  if (format === "markdown") {
    return {
      activeSource: markdownSource,
      sourceLabel: "Markdown",
      targetLabel: "Markdown source",
    };
  }

  return {
    activeSource: htmlSource,
    sourceLabel: "HTML",
    targetLabel: "HTML source",
  };
};

type CodeWorkspaceMobileTab = "preview" | "variables" | "write";

type CodeWorkspaceRightTab = "preview" | "variables";

const CodeWorkspaceBanners = ({
  hasMjmlCompileError,
  mjmlError,
  uploadError,
}: {
  readonly hasMjmlCompileError: boolean;
  readonly mjmlError: string | null;
  readonly uploadError: string | null;
}) => (
  <>
    {hasMjmlCompileError && mjmlError !== null ? (
      <Banner
        description={mjmlError}
        role="alert"
        title="MJML didn’t compile"
        variant="error"
      />
    ) : null}
    {uploadError === null ? null : (
      <Banner
        description={uploadError}
        role="alert"
        title="Image upload failed"
        variant="error"
      />
    )}
  </>
);

const CodePreviewPane = ({
  activeLocale,
  onPreviewFormat,
  onPreviewTheme,
  onToggleFooter,
  onViewport,
  organizationName,
  picker,
  plainText,
  previewFormat,
  previewHtml,
  previewSubject,
  previewTheme,
  showFooter,
  viewport,
}: {
  readonly activeLocale: RecipientLocale;
  readonly onPreviewFormat: (next: PreviewFormat) => void;
  readonly onPreviewTheme: (next: PreviewTheme) => void;
  readonly onToggleFooter: () => void;
  readonly onViewport: (next: PreviewViewport) => void;
  readonly organizationName: string;
  readonly picker: ReturnType<typeof useContactPicker>;
  readonly plainText: string;
  readonly previewFormat: PreviewFormat;
  readonly previewHtml: string;
  readonly previewSubject: string;
  readonly previewTheme: PreviewTheme;
  readonly showFooter: boolean;
  readonly viewport: PreviewViewport;
}) => {
  const mobile = previewFormat === "html" && viewport === "mobile";
  const isRtl = isRtlLocale(activeLocale);

  const footerToggleButton = (
    <button
      aria-label="Show footer"
      aria-pressed={showFooter}
      className={`mq-press inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap ring-1 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-kumo-focus max-sm:h-9 ${
        showFooter
          ? "bg-kumo-tint text-kumo-strong ring-kumo-brand"
          : "bg-kumo-base text-kumo-default ring-kumo-line hover:bg-kumo-tint"
      }`}
      onClick={onToggleFooter}
      type="button"
    >
      {showFooter ? (
        <CheckIcon
          aria-hidden="true"
          className="size-3.5 shrink-0"
          weight="bold"
        />
      ) : null}
      Footer
    </button>
  );

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3 px-6 py-4 max-sm:px-4 max-sm:py-3.5">
      <PreviewToolbar
        compact
        format={previewFormat}
        onFormat={onPreviewFormat}
        onTheme={onPreviewTheme}
        onViewport={onViewport}
        picker={picker}
        theme={previewTheme}
        trailingAction={footerToggleButton}
        viewport={viewport}
      />
      <div className="flex min-h-[320px] flex-1 flex-col overflow-hidden rounded-lg border border-kumo-line bg-kumo-base lg:min-h-[480px]">
        <div
          className={
            mobile
              ? "flex flex-1 flex-col bg-kumo-recessed px-5 py-4"
              : "flex flex-1 flex-col"
          }
        >
          <div
            className="mq-preview-card flex w-full flex-1 flex-col"
            data-preview-flush={mobile ? undefined : "true"}
            data-preview-theme={previewTheme}
            data-preview-viewport={
              previewFormat === "text" ? "desktop" : viewport
            }
          >
            <InboxHeader
              from={{ email: "news@example.com", name: organizationName }}
              locale={activeLocale}
              subject={previewSubject}
            />
            {previewFormat === "html" ? (
              <EmailPreview
                bare
                className="min-h-[320px] flex-1 lg:min-h-[480px]"
                dark={previewTheme === "dark"}
                html={previewHtml}
                locale={activeLocale}
              />
            ) : (
              <pre
                className="min-h-[320px] max-w-full min-w-0 flex-1 overflow-auto px-5 py-4 font-sans text-sm leading-6 whitespace-pre-wrap text-inherit lg:min-h-[480px]"
                dir={plainText !== "" && isRtl ? "rtl" : undefined}
              >
                {plainText === "" ? "No plain-text content." : plainText}
              </pre>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

const CodeWorkspaceLayout = ({
  isStacked,
  mobileTab,
  onSelectMobileTab,
  onSelectRightTab,
  previewPane,
  rightTab,
  variablesLabel,
  variablesPane,
  writePane,
}: {
  readonly isStacked: boolean;
  readonly mobileTab: CodeWorkspaceMobileTab;
  readonly onSelectMobileTab: (next: CodeWorkspaceMobileTab) => void;
  readonly onSelectRightTab: (next: CodeWorkspaceRightTab) => void;
  readonly previewPane: React.ReactNode;
  readonly rightTab: CodeWorkspaceRightTab;
  readonly variablesLabel: string;
  readonly variablesPane: React.ReactNode;
  readonly writePane: React.ReactNode;
}) => {
  const tSending = useT("sending");

  if (isStacked) {
    let activeStackedPane = writePane;

    if (mobileTab === "preview") {
      activeStackedPane = previewPane;
    } else if (mobileTab === "variables") {
      activeStackedPane = variablesPane;
    }

    return (
      <div className="flex flex-1 flex-col">
        <div className="border-b border-kumo-hairline bg-kumo-base px-4 py-2.5 sm:px-6">
          <div className="-m-px max-w-[calc(100%+2px)] p-px">
            <Tabs
              listClassName="grid h-9 w-full grid-cols-3 max-sm:h-11 pointer-coarse:h-11"
              onValueChange={(next) => {
                if (
                  next === "write" ||
                  next === "preview" ||
                  next === "variables"
                ) {
                  onSelectMobileTab(next);
                }
              }}
              tabs={[
                {
                  className: "w-full justify-center",
                  label: tSending("templatesEditorTabWrite"),
                  value: "write",
                },
                {
                  className: "w-full justify-center",
                  label: tSending("templatesEditorTabPreview"),
                  value: "preview",
                },
                {
                  className: "w-full justify-center",
                  label: variablesLabel,
                  value: "variables",
                },
              ]}
              value={mobileTab}
            />
          </div>
        </div>
        {activeStackedPane}
      </div>
    );
  }

  return (
    <div className="grid flex-1 grid-cols-2 divide-x divide-kumo-hairline">
      {writePane}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center border-b border-kumo-hairline px-6 py-2.5">
          <div className="-m-px w-fit max-w-[calc(100%+2px)] p-px">
            <Tabs
              listClassName="h-9 ring ring-kumo-hairline"
              onValueChange={(next) => {
                if (next === "preview" || next === "variables") {
                  onSelectRightTab(next);
                }
              }}
              tabs={[
                {
                  label: tSending("templatesEditorTabPreview"),
                  value: "preview",
                },
                { label: variablesLabel, value: "variables" },
              ]}
              value={rightTab}
            />
          </div>
        </div>
        {rightTab === "preview" ? previewPane : variablesPane}
      </div>
    </div>
  );
};

const CodeTemplatePane = ({
  activeLocale,
  compiledMjmlHtml,
  contentBytes,
  format,
  htmlSource,
  localeSwitcher,
  markdownSource,
  mergeTags,
  mjmlError,
  mjmlSource,
  mjmlWarnings,
  onApplyImageToLocale,
  onChangeHtml,
  onChangeMarkdown,
  onChangeMjml,
  onChangeSubject,
  onChangeVariables,
  organization,
  overCap,
  publicPagesOrigin,
  requiredVariables,
  showVariableValidation,
  subject,
  uploadImage,
  variableValidationEpoch,
}: {
  readonly activeLocale: RecipientLocale;
  readonly compiledMjmlHtml: string;
  readonly contentBytes: number;
  readonly format: "html" | "markdown" | "mjml";
  readonly htmlSource: string;
  readonly localeSwitcher?: React.ReactNode;
  readonly markdownSource: string;
  readonly mergeTags: readonly MergeTagOption[];
  readonly mjmlError: string | null;
  readonly mjmlSource: string;
  readonly mjmlWarnings: readonly string[];
  readonly onApplyImageToLocale: (
    locale: RecipientLocale,
    targetFormat: "html" | "markdown" | "mjml",
    transform: (latestSource: string) => string
  ) => void;
  readonly onChangeHtml: (value: string) => void;
  readonly onChangeMarkdown: (value: string) => void;
  readonly onChangeMjml: (value: string) => void;
  readonly onChangeSubject: (value: string) => void;
  readonly onChangeVariables: (
    next: readonly EditableTemplateVariable[]
  ) => void;
  readonly organization: Organization;
  readonly overCap: boolean;
  readonly publicPagesOrigin?: string | null;
  readonly requiredVariables: readonly EditableTemplateVariable[];
  readonly showVariableValidation: boolean;
  readonly subject: string;
  readonly uploadImage:
    | ((
        file: File,
        options: { readonly signal: AbortSignal }
      ) => Promise<{ readonly url: string }>)
    | undefined;
  readonly variableValidationEpoch: number;
}) => {
  const isStacked = useMediaQuery(MAX_BELOW_LG_QUERY, false);
  const [rightTab, setRightTab] = useState<CodeWorkspaceRightTab>("preview");
  const [mobileTab, setMobileTab] = useState<CodeWorkspaceMobileTab>("write");
  const [previewFormat, setPreviewFormat] = useState<PreviewFormat>("html");
  const [showFooter, setShowFooter] = useState(false);
  const [viewport, setViewport] = useState<PreviewViewport>("desktop");
  const [previewTheme, setPreviewTheme] = useState<PreviewTheme>("light");
  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const codeTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const hasTextareaFocusedRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const selectionRafRef = useRef<number | null>(null);

  const { activeSource, sourceLabel, targetLabel } = resolveCodeSourceMeta(
    format,
    htmlSource,
    markdownSource,
    mjmlSource
  );

  const activeLocaleRef = useRef(activeLocale);
  const activeSourceRef = useRef(activeSource);
  const formatRef = useRef(format);
  const picker = useContactPicker(organization.id);
  const chosenContact = picker.selectedContact;

  useEffect(() => {
    if (
      formatRef.current !== format ||
      activeLocaleRef.current !== activeLocale
    ) {
      hasTextareaFocusedRef.current = false;
    }

    activeLocaleRef.current = activeLocale;
    activeSourceRef.current = activeSource;
    formatRef.current = format;
  }, [activeLocale, activeSource, format]);

  useEffect(
    () => () => {
      uploadAbortRef.current?.abort();

      if (selectionRafRef.current !== null) {
        cancelAnimationFrame(selectionRafRef.current);
      }
    },
    []
  );

  const clientContext = useMemo(
    () =>
      chosenContact === undefined
        ? { email: SAMPLE_PREVIEW_EMAIL }
        : { email: chosenContact.email, fields: chosenContact.fields },
    [chosenContact]
  );

  const debouncedHtmlSource = useDebouncedValue(
    htmlSource,
    PREVIEW_DEBOUNCE_MS
  );

  const debouncedMarkdownSource = useDebouncedValue(
    markdownSource,
    PREVIEW_DEBOUNCE_MS
  );

  const debouncedSubject = useDebouncedValue(subject, PREVIEW_DEBOUNCE_MS);

  const renderedMarkdownHtml = useMemo(
    () =>
      format === "markdown"
        ? renderMarkdownEmailHtml(debouncedMarkdownSource, {
            brandKit: organization.brandKit,
            organizationName: organization.name,
          })
        : "",
    [debouncedMarkdownSource, format, organization.brandKit, organization.name]
  );

  let rawPreviewHtml = debouncedHtmlSource;

  if (format === "mjml") {
    rawPreviewHtml = compiledMjmlHtml;
  } else if (format === "markdown") {
    rawPreviewHtml = renderedMarkdownHtml;
  }

  const previewHtml = useMemo(() => {
    const merged = renderMergeTagsHtml(rawPreviewHtml, clientContext);

    return showFooter
      ? appendPreviewFooter(merged, organization, activeLocale)
      : merged;
  }, [activeLocale, clientContext, organization, rawPreviewHtml, showFooter]);

  const previewSubject = useMemo(
    () => renderMergeTagsSubject(debouncedSubject, clientContext),
    [clientContext, debouncedSubject]
  );

  const plainText = useMemo(
    () => (previewFormat === "text" ? estimatePlainText(previewHtml) : ""),
    [previewFormat, previewHtml]
  );

  const hasMjmlCompileError = format === "mjml" && mjmlError !== null;

  const clipEstimate = useMemo(() => {
    if (hasMjmlCompileError || rawPreviewHtml.trim() === "") {
      return null;
    }

    return estimateForOrganization({
      html: rawPreviewHtml,
      organization,
      publicPagesOrigin,
      trackClicks: true,
      trackOpens: true,
    });
  }, [hasMjmlCompileError, organization, publicPagesOrigin, rawPreviewHtml]);

  const isClipAlert = clipEstimate !== null && clipEstimate.status !== "ok";
  const budgetOverLimit = overCap || contentBytes > MAX_TEMPLATE_CONTENT_BYTES;
  const secondaryLabel = `${formatTemplateBudgetKb(contentBytes)} / ${MAX_TEMPLATE_KB} KB source`;
  const secondaryTitle = budgetTooltip(format, hasMjmlCompileError);

  const variablesLabel =
    requiredVariables.length > 0
      ? `Variables (${requiredVariables.length})`
      : "Variables";

  const handleSourceChange = (nextValue: string) => {
    if (format === "mjml") {
      onChangeMjml(nextValue);
    } else if (format === "markdown") {
      onChangeMarkdown(nextValue);
    } else {
      onChangeHtml(nextValue);
    }
  };

  const handleInsertBlockSnippet = (snippet: string) => {
    const element = codeTextareaRef.current;

    const { nextCursor, value } = insertBlockSnippetForFormat(
      activeSourceRef.current,
      snippet,
      format,
      element,
      hasTextareaFocusedRef.current
    );

    handleSourceChange(value);

    if (selectionRafRef.current !== null) {
      cancelAnimationFrame(selectionRafRef.current);
    }

    selectionRafRef.current = requestAnimationFrame(() => {
      selectionRafRef.current = null;
      const target = codeTextareaRef.current;

      if (target !== null && target.isConnected && target.value === value) {
        target.focus({ preventScroll: true });
        target.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const handleImageFileSelected = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (file === undefined || uploadImage === undefined || uploadingImage) {
      return;
    }

    const originatingLocale = activeLocale;
    const originatingFormat = format;
    const sourceAtStart = activeSourceRef.current;
    const textareaAtStart = codeTextareaRef.current;

    const selectionAtStart: SelectionRangeTarget | null =
      hasTextareaFocusedRef.current && textareaAtStart !== null
        ? {
            selectionEnd: textareaAtStart.selectionEnd,
            selectionStart: textareaAtStart.selectionStart,
          }
        : null;

    uploadAbortRef.current?.abort();
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setUploadError(null);
    setUploadingImage(true);

    const finishUpload = () => {
      if (uploadAbortRef.current === controller) {
        uploadAbortRef.current = null;
        setUploadingImage(false);
      }
    };

    try {
      const { url } = await uploadImage(file, { signal: controller.signal });

      if (controller.signal.aborted) {
        finishUpload();

        return;
      }

      const snippet = imageMarkupForFormat(originatingFormat, url);

      const stillOnOrigin =
        activeLocaleRef.current === originatingLocale &&
        formatRef.current === originatingFormat;

      let pendingRestore: {
        readonly nextCursor: number;
        readonly value: string;
      } | null = null;

      onApplyImageToLocale(
        originatingLocale,
        originatingFormat,
        (latestSource) => {
          const useLiveCursor = stillOnOrigin && hasTextareaFocusedRef.current;

          const useSnapshotCursor =
            !stillOnOrigin &&
            selectionAtStart !== null &&
            latestSource === sourceAtStart;

          let selectionTarget: SelectionRangeTarget | null = null;

          if (useLiveCursor) {
            selectionTarget = codeTextareaRef.current;
          } else if (useSnapshotCursor) {
            selectionTarget = selectionAtStart;
          }

          const inserted = insertBlockSnippetForFormat(
            latestSource,
            snippet,
            originatingFormat,
            selectionTarget,
            useLiveCursor || useSnapshotCursor
          );

          if (stillOnOrigin) {
            pendingRestore = inserted;
          }

          return inserted.value;
        }
      );

      if (stillOnOrigin) {
        if (selectionRafRef.current !== null) {
          cancelAnimationFrame(selectionRafRef.current);
        }

        selectionRafRef.current = requestAnimationFrame(() => {
          selectionRafRef.current = null;
          const target = codeTextareaRef.current;

          if (
            target !== null &&
            target.isConnected &&
            pendingRestore !== null &&
            target.value === pendingRestore.value
          ) {
            target.focus({ preventScroll: true });
            target.setSelectionRange(
              pendingRestore.nextCursor,
              pendingRestore.nextCursor
            );
          }
        });
      }

      finishUpload();
    } catch (error) {
      if (!controller.signal.aborted) {
        setUploadError(
          error instanceof Error
            ? error.message
            : "Couldn’t upload that image. Try again."
        );
      }

      finishUpload();
    }
  };

  const clipMeter = hasMjmlCompileError ? (
    <div className="rounded-b-lg border border-kumo-line border-t-kumo-hairline bg-kumo-elevated px-3.5 py-2 dark:bg-kumo-base">
      <TemplateBudgetIndicator
        bytes={contentBytes}
        format={format}
        mjmlHasError
        overCap={overCap}
      />
    </div>
  ) : (
    <EmailClipMeter
      className={
        isClipAlert
          ? "mt-3"
          : "rounded-b-lg border border-kumo-line border-t-kumo-hairline bg-kumo-elevated px-3.5 py-2 dark:bg-kumo-base"
      }
      html={rawPreviewHtml}
      organization={organization}
      publicPagesOrigin={publicPagesOrigin}
      secondaryLabel={secondaryLabel}
      secondaryOverLimit={budgetOverLimit}
      secondaryTitle={secondaryTitle}
      trackClicks
      trackOpens
    />
  );

  const showMjmlWarnings =
    format === "mjml" && mjmlError === null && mjmlWarnings.length > 0;

  const writePane = (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex items-center border-b border-kumo-hairline px-6 py-2.5 max-sm:px-4 max-sm:py-3">
        <SubjectFieldRow
          activeLocale={activeLocale}
          localeSwitcher={localeSwitcher}
          mergeTags={mergeTags}
          onChangeSubject={onChangeSubject}
          subject={subject}
        />
      </div>
      <div className="flex flex-1 flex-col gap-3 px-6 py-4 max-sm:px-4 max-sm:py-3.5">
        <CodeWorkspaceBanners
          hasMjmlCompileError={hasMjmlCompileError}
          mjmlError={mjmlError}
          uploadError={uploadError}
        />
        <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
          <label
            className="text-sm font-semibold text-kumo-strong"
            htmlFor="template-code-source"
          >
            {sourceLabel}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {uploadImage === undefined ? null : (
              <>
                <input
                  accept="image/png,image/jpeg,image/gif,image/webp"
                  aria-hidden="true"
                  className="sr-only"
                  onChange={(event) => {
                    void handleImageFileSelected(event);
                  }}
                  ref={fileInputRef}
                  tabIndex={-1}
                  type="file"
                />
                <BusyButton
                  aria-label={`Upload image into ${targetLabel}`}
                  busy={uploadingImage}
                  busyLabel="Uploading…"
                  className="h-8 shrink-0 whitespace-nowrap max-sm:h-9 pointer-coarse:h-11 pointer-coarse:text-base"
                  onClick={() => {
                    fileInputRef.current?.click();
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Upload image
                </BusyButton>
              </>
            )}
            <InsertContentBlockButton
              brandKit={organization.brandKit}
              buttonClassName="h-8 shrink-0 whitespace-nowrap max-sm:h-9 pointer-coarse:h-11 pointer-coarse:text-base"
              compact
              defaultFormat={format === "markdown" ? "markdown" : "html"}
              onInsert={(_block, snippet) => handleInsertBlockSnippet(snippet)}
              organizationId={organization.id}
              targetFormat={format}
            />
            <MergeTagInsertPopover
              compactLabel
              currentValue={activeSource}
              key={format}
              onInsert={handleSourceChange}
              tags={mergeTags}
              targetLabel={targetLabel}
              targetRef={codeTextareaRef}
              triggerClassName="max-sm:h-9 pointer-coarse:h-11 pointer-coarse:text-base"
            />
          </div>
        </div>
        <div className="flex flex-1 flex-col">
          <textarea
            className={`min-h-[260px] w-full flex-1 resize-none border border-kumo-line bg-kumo-base p-3.5 pb-6 font-mono text-sm leading-6 text-kumo-default focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus max-sm:text-lg lg:min-h-[480px] dark:bg-kumo-recessed pointer-coarse:text-lg ${
              isClipAlert && !showMjmlWarnings
                ? "rounded-lg"
                : "rounded-t-lg border-b-0"
            }`}
            dir={
              format === "markdown" && isRtlLocale(activeLocale)
                ? "rtl"
                : undefined
            }
            id="template-code-source"
            onChange={(event) => handleSourceChange(event.target.value)}
            onFocus={() => {
              hasTextareaFocusedRef.current = true;
            }}
            ref={codeTextareaRef}
            spellCheck={false}
            value={activeSource}
          />
          {showMjmlWarnings ? (
            <MjmlWarningsFooter
              isBottom={isClipAlert}
              warnings={mjmlWarnings}
            />
          ) : null}
          {clipMeter}
        </div>
        {hasMjmlCompileError ? null : <AppleLintNotice html={rawPreviewHtml} />}
      </div>
    </div>
  );

  const previewPane = (
    <CodePreviewPane
      activeLocale={activeLocale}
      onPreviewFormat={setPreviewFormat}
      onPreviewTheme={setPreviewTheme}
      onToggleFooter={() => setShowFooter((current) => !current)}
      onViewport={setViewport}
      organizationName={organization.name}
      picker={picker}
      plainText={plainText}
      previewFormat={previewFormat}
      previewHtml={previewHtml}
      previewSubject={previewSubject}
      previewTheme={previewTheme}
      showFooter={showFooter}
      viewport={viewport}
    />
  );

  const variablesPane = (
    <TemplateVariablesPanel
      embedded
      onChange={onChangeVariables}
      showAllValidation={showVariableValidation}
      validationRevealEpoch={variableValidationEpoch}
      variables={requiredVariables}
    />
  );

  return (
    <CodeWorkspaceLayout
      isStacked={isStacked}
      mobileTab={mobileTab}
      onSelectMobileTab={(next) => {
        setMobileTab(next);

        if (next !== "write") {
          setRightTab(next);
        }
      }}
      onSelectRightTab={(next) => {
        setRightTab(next);

        if (mobileTab !== "write") {
          setMobileTab(next);
        }
      }}
      previewPane={previewPane}
      rightTab={rightTab}
      variablesLabel={variablesLabel}
      variablesPane={variablesPane}
      writePane={writePane}
    />
  );
};

const MailquiltEditorSurface = ({
  availableLocales,
  comments,
  createComment,
  currentUser,
  deleteComment,
  documentValue,
  editorRef,
  instanceLoading,
  locale,
  media,
  mergeTags,
  mode,
  onChangeDocument,
  onClearError,
  onError,
  onLocaleChange,
  onMountMeasure,
  onSyncedBlockApplied,
  organization,
  replyToComment,
  resolveComment,
  subject,
  uploadImage,
}: {
  readonly availableLocales?: readonly AvailableLocale[] | undefined;
  readonly comments?: readonly CommentThread[] | undefined;
  readonly createComment?:
    | ((input: CreateCommentInput) => Promise<void> | void)
    | undefined;
  readonly currentUser?: CommentAuthor | undefined;
  readonly deleteComment?:
    | ((input: DeleteCommentInput) => Promise<void> | void)
    | undefined;
  readonly documentValue: BlocksDocument;
  readonly editorRef: React.RefObject<MailquiltEditor | null>;
  readonly instanceLoading: boolean;
  readonly locale?: string | undefined;
  readonly media: MediaLibraryProvider;
  readonly mergeTags: readonly MergeTagOption[];
  readonly mode: "light" | "dark";
  readonly onChangeDocument: (doc: BlocksDocument) => void;
  readonly onClearError: () => void;
  readonly onError: (reason: string) => void;
  readonly onLocaleChange?: ((locale: string | undefined) => void) | undefined;
  readonly onMountMeasure: (() => void) | undefined;
  readonly onSyncedBlockApplied: (result: SyncContentBlockResult) => void;
  readonly organization: Organization;
  readonly replyToComment?:
    | ((input: ReplyCommentInput) => Promise<void> | void)
    | undefined;
  readonly resolveComment?:
    | ((input: ResolveCommentInput) => Promise<void> | void)
    | undefined;
  readonly subject: string;
  readonly uploadImage:
    | ((
        file: File,
        options: { readonly signal: AbortSignal }
      ) => Promise<{ readonly url: string }>)
    | undefined;
}) => (
  <MailquiltEditorHost
    availableLocales={availableLocales}
    checkRules={TEMPLATE_CHECK_RULES}
    chrome="docked"
    comments={comments}
    createComment={createComment}
    currentUser={currentUser}
    deleteComment={deleteComment}
    documentValue={documentValue}
    editorRef={editorRef}
    instanceLoading={instanceLoading}
    locale={locale}
    media={media}
    mergeTags={mergeTags}
    mode={mode}
    onChangeDocument={onChangeDocument}
    onClearError={onClearError}
    onError={onError}
    onLocaleChange={onLocaleChange}
    onMountMeasure={onMountMeasure}
    onSyncedBlockApplied={onSyncedBlockApplied}
    organization={organization}
    replyToComment={replyToComment}
    resolveComment={resolveComment}
    strings={EDITOR_STRINGS}
    subject={subject}
    uploadImage={uploadImage}
  />
);

const VisualTemplatePane = ({
  availableLocales,
  comments,
  createComment,
  currentUser,
  deleteComment,
  documentValue,
  editorRef,
  instanceLoading,
  locale,
  media,
  mergeTags,
  mode,
  onChangeDocument,
  onClearError,
  onError,
  onLocaleChange,
  onMountMeasure,
  onSyncedBlockApplied,
  organization,
  replyToComment,
  resolveComment,
  subject,
  uploadImage,
}: {
  readonly availableLocales?: readonly AvailableLocale[] | undefined;
  readonly comments?: readonly CommentThread[] | undefined;
  readonly createComment?:
    | ((input: CreateCommentInput) => Promise<void> | void)
    | undefined;
  readonly currentUser?: CommentAuthor | undefined;
  readonly deleteComment?:
    | ((input: DeleteCommentInput) => Promise<void> | void)
    | undefined;
  readonly documentValue: BlocksDocument;
  readonly editorRef: React.RefObject<MailquiltEditor | null>;
  readonly instanceLoading: boolean;
  readonly locale?: string | undefined;
  readonly media: MediaLibraryProvider;
  readonly mergeTags: readonly MergeTagOption[];
  readonly mode: "light" | "dark";
  readonly onChangeDocument: (doc: BlocksDocument) => void;
  readonly onClearError: () => void;
  readonly onError: (reason: string) => void;
  readonly onLocaleChange?: ((locale: string | undefined) => void) | undefined;
  readonly onMountMeasure: (() => void) | undefined;
  readonly onSyncedBlockApplied: (result: SyncContentBlockResult) => void;
  readonly organization: Organization;
  readonly replyToComment?:
    | ((input: ReplyCommentInput) => Promise<void> | void)
    | undefined;
  readonly resolveComment?:
    | ((input: ResolveCommentInput) => Promise<void> | void)
    | undefined;
  readonly subject: string;
  readonly uploadImage:
    | ((
        file: File,
        options: { readonly signal: AbortSignal }
      ) => Promise<{ readonly url: string }>)
    | undefined;
}) => (
  <div className="relative flex min-h-0 flex-1 flex-col">
    <div className="flex min-h-[600px] flex-1 flex-col">
      <MailquiltEditorSurface
        availableLocales={availableLocales}
        comments={comments}
        createComment={createComment}
        currentUser={currentUser}
        deleteComment={deleteComment}
        documentValue={documentValue}
        editorRef={editorRef}
        instanceLoading={instanceLoading}
        locale={locale}
        media={media}
        mergeTags={mergeTags}
        mode={mode}
        onChangeDocument={onChangeDocument}
        onClearError={onClearError}
        onError={onError}
        onLocaleChange={onLocaleChange}
        onMountMeasure={onMountMeasure}
        onSyncedBlockApplied={onSyncedBlockApplied}
        organization={organization}
        replyToComment={replyToComment}
        resolveComment={resolveComment}
        subject={subject}
        uploadImage={uploadImage}
      />
    </div>
  </div>
);

interface MjmlLocaleCompileState {
  readonly error: string | null;
  readonly html: string;
  readonly source: string;
  readonly warnings: readonly string[];
}

const seedMjmlResultsFromTemplate = (template: Template | null) => {
  const seeded = new Map<RecipientLocale, MjmlLocaleCompileState>();

  if (template === null || template.format !== "mjml") {
    return seeded;
  }

  if (template.html !== "") {
    seeded.set(template.defaultLocale, {
      error: null,
      html: template.html,
      source: template.mjml ?? DEFAULT_MJML,
      warnings: [],
    });
  }

  for (const variant of template.localeVariants) {
    if (variant.html !== "") {
      seeded.set(variant.locale, {
        error: null,
        html: variant.html,
        source: variant.mjml ?? "",
        warnings: [],
      });
    }
  }

  return seeded;
};

const useMjmlCompiler = ({
  activeLocale,
  format,
  initial,
  mjmlSource,
  storedHtml,
}: {
  readonly activeLocale: RecipientLocale;
  readonly format: TemplateFormat;
  readonly initial: Template | null;
  readonly mjmlSource: string;
  readonly storedHtml: string;
}) => {
  const [resultsByLocale, setResultsByLocale] = useState(() =>
    seedMjmlResultsFromTemplate(initial)
  );

  const resultsByLocaleRef = useRef(resultsByLocale);

  useLayoutEffect(() => {
    resultsByLocaleRef.current = resultsByLocale;
  }, [resultsByLocale]);

  useEffect(() => {
    if (format !== "mjml") {
      return;
    }

    const existing = resultsByLocaleRef.current.get(activeLocale);

    if (existing !== undefined && existing.source === mjmlSource) {
      return;
    }

    let cancelled = false;

    const run = async () => {
      const result = await compileMjml(mjmlSource);

      if (cancelled) {
        return;
      }

      setResultsByLocale((current) => {
        const previous = current.get(activeLocale);

        const nextEntry: MjmlLocaleCompileState = result.ok
          ? {
              error: null,
              html: result.html,
              source: mjmlSource,
              warnings: result.warnings,
            }
          : {
              error: result.error,
              html: previous?.html ?? storedHtml,
              source: mjmlSource,
              warnings: [],
            };

        const next = new Map(current);
        next.set(activeLocale, nextEntry);
        resultsByLocaleRef.current = next;

        return next;
      });
    };

    const timer = setTimeout(() => {
      void run();
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeLocale, format, mjmlSource, storedHtml]);

  const applyCompiledMap = useCallback(
    (
      compiledByLocale: ReadonlyMap<RecipientLocale, MjmlCompiledLocaleEntry>
    ) => {
      setResultsByLocale((current) => {
        const next = new Map(current);

        for (const [locale, entry] of compiledByLocale.entries()) {
          next.set(locale, {
            error: null,
            html: entry.html,
            source: entry.mjml,
            warnings: entry.warnings,
          });
        }

        resultsByLocaleRef.current = next;

        return next;
      });
    },
    []
  );

  const setLocaleError = useCallback(
    (locale: RecipientLocale, errorMessage: string, source: string) => {
      setResultsByLocale((current) => {
        const previous = current.get(locale);
        const next = new Map(current);

        next.set(locale, {
          error: errorMessage,
          html: previous?.html ?? "",
          source,
          warnings: [],
        });
        resultsByLocaleRef.current = next;

        return next;
      });
    },
    []
  );

  const syncFromTemplate = useCallback((template: Template) => {
    const seeded = seedMjmlResultsFromTemplate(template);
    resultsByLocaleRef.current = seeded;
    setResultsByLocale(seeded);
  }, []);

  const removeLocale = useCallback((locale: RecipientLocale) => {
    setResultsByLocale((current) => {
      if (!current.has(locale)) {
        return current;
      }

      const next = new Map(current);
      next.delete(locale);
      resultsByLocaleRef.current = next;

      return next;
    });
  }, []);

  const renameLocale = useCallback(
    (fromLocale: RecipientLocale, toLocale: RecipientLocale) => {
      setResultsByLocale((current) => {
        const existing = current.get(fromLocale);

        if (existing === undefined) {
          return current;
        }

        const next = new Map(current);
        next.delete(fromLocale);
        next.set(toLocale, existing);
        resultsByLocaleRef.current = next;

        return next;
      });
    },
    []
  );

  const activeResult = resultsByLocale.get(activeLocale);

  const errorLocales = useMemo(() => {
    const locales = new Set<RecipientLocale>();

    for (const [locale, entry] of resultsByLocale.entries()) {
      if (entry.error !== null) {
        locales.add(locale);
      }
    }

    return locales;
  }, [resultsByLocale]);

  return {
    applyCompiledMap,
    compiledHtml: activeResult?.html ?? storedHtml,
    error: activeResult?.error ?? null,
    errorLocales,
    removeLocale,
    renameLocale,
    setLocaleError,
    syncFromTemplate,
    warnings: activeResult?.warnings ?? [],
  };
};

const initialSourcesFor = (initial: Template | null) => ({
  compiledHtml: initial?.format === "mjml" ? initial.html : "",
  html: initial?.format === "html" ? initial.html : DEFAULT_HTML,
  markdown:
    initial?.format === "markdown" && initial.markdown !== null
      ? initial.markdown
      : DEFAULT_MARKDOWN,
  mjml:
    initial?.format === "mjml" && initial.mjml !== null
      ? initial.mjml
      : DEFAULT_MJML,
});

const StudioTopBar = ({
  commentsButtonRef,
  commentsOpen,
  initial,
  isDirty,
  lockedRegionCount,
  name,
  onChangeName,
  onClone,
  onCopyId,
  onOpenComments,
  onOpenCommentsFromMenu,
  onOpenLanguages,
  onOpenPublish,
  onOpenShare,
  onOpenShareFromMenu,
  onOpenVersions,
  onSave,
  openCommentsCount,
  publishButtonRef,
  savedId,
  saving,
  shareButtonRef,
  versionsButtonRef,
}: {
  readonly commentsButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly commentsOpen: boolean;
  readonly initial: Template | null;
  readonly isDirty: boolean;
  readonly lockedRegionCount: number;
  readonly name: string;
  readonly onChangeName: (value: string) => void;
  readonly onClone?: () => void;
  readonly onCopyId: () => void;
  readonly onOpenComments: () => void;
  readonly onOpenCommentsFromMenu: () => void;
  readonly onOpenLanguages: () => void;
  readonly onOpenPublish: () => void;
  readonly onOpenShare: () => void;
  readonly onOpenShareFromMenu: () => void;
  readonly onOpenVersions: () => void;
  readonly onSave: () => void;
  readonly openCommentsCount: number;
  readonly publishButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly savedId: TemplateId | null;
  readonly saving: boolean;
  readonly shareButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly versionsButtonRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  const tCommon = useT("common");
  const tSending = useT("sending");

  const commentsLabel =
    openCommentsCount > 0
      ? tSending("campaignsStudioCommentsCount", { count: openCommentsCount })
      : tSending("campaignsStudioComments");

  const commentsAriaLabel =
    openCommentsCount > 0
      ? tSending("campaignsStudioCommentsOpenAria", {
          count: openCommentsCount,
        })
      : tSending("campaignsStudioComments");

  let pageHeading = tSending("templatesEditorNewHeading");

  if (savedId !== null) {
    pageHeading =
      name.trim() === ""
        ? tSending("templatesEditorEditHeading")
        : tSending("templatesEditorEditHeadingNamed", { name: name.trim() });
  }

  return (
    <div className="border-b border-kumo-hairline bg-kumo-base px-6 pt-4 pb-3 max-sm:px-4 max-sm:pt-3.5 max-sm:pb-3">
      <h1 className="sr-only">{pageHeading}</h1>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5 lg:flex-nowrap">
        <nav
          aria-label={tSending("templatesEditorBreadcrumbAria")}
          className="order-1 inline-flex shrink-0 items-center gap-2 text-sm text-kumo-subtle"
        >
          <Link
            className="inline-flex min-h-6 items-center text-kumo-subtle hover:text-kumo-strong hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
            to="/templates"
          >
            {tSending("templatesPageTitle")}
          </Link>
          <span aria-hidden="true" className="text-kumo-subtle">
            /
          </span>
        </nav>
        <div className="order-3 w-full min-w-0 sm:order-2 sm:w-56 sm:max-w-xs sm:shrink">
          <label className="sr-only" htmlFor="template-name">
            {tSending("templatesEditorNameLabel")}
          </label>
          <Input
            aria-label={tSending("templatesEditorNamePlaceholder")}
            className="h-9 w-full min-w-0 font-semibold text-kumo-strong max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
            id="template-name"
            onValueChange={onChangeName}
            placeholder={tSending("templatesEditorNamePlaceholder")}
            value={name}
          />
        </div>
        {initial !== null || lockedRegionCount > 0 ? (
          <div className="order-2 ml-auto flex shrink-0 items-center gap-2.5 sm:order-3 sm:ml-auto">
            {initial === null ? null : (
              <TemplateStatusLabel template={initial} unified />
            )}
            {initial !== null && lockedRegionCount > 0 ? (
              <span
                aria-hidden="true"
                className="h-3.5 w-px bg-kumo-hairline"
              />
            ) : null}
            {lockedRegionCount > 0 ? (
              <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-kumo-subtle tabular-nums">
                <LockSimpleIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0"
                />
                <span>
                  {tSending("campaignsStudioLockedCount", {
                    count: lockedRegionCount,
                  })}
                </span>
              </span>
            ) : null}
          </div>
        ) : null}
        <div
          className={`order-4 flex w-full shrink-0 items-center gap-2 sm:w-auto ${initial === null && lockedRegionCount === 0 ? "sm:ml-auto" : ""}`}
        >
          {savedId === null ? null : (
            <>
              <Button
                aria-expanded={commentsOpen}
                aria-haspopup="dialog"
                aria-label={commentsAriaLabel}
                className="hidden h-9 shrink-0 whitespace-nowrap sm:inline-flex pointer-coarse:h-11"
                icon={ChatCircleIcon}
                onClick={onOpenComments}
                ref={commentsButtonRef}
                type="button"
                variant="secondary"
              >
                <span className="hidden md:inline">{commentsLabel}</span>
              </Button>
              <Button
                aria-label={tSending("templatesActionShare")}
                className="hidden h-9 shrink-0 whitespace-nowrap sm:inline-flex pointer-coarse:h-11"
                icon={LinkIcon}
                onClick={onOpenShare}
                ref={shareButtonRef}
                type="button"
                variant="secondary"
              >
                <span className="hidden md:inline">
                  {tSending("templatesActionShare")}
                </span>
              </Button>
            </>
          )}
          <BusyButton
            busy={saving}
            busyLabel={tSending("templatesActionSaving")}
            className="h-9 shrink-0 max-sm:h-11 max-sm:flex-1 max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
            onClick={onSave}
            type="button"
            variant={savedId === null || isDirty ? "primary" : "secondary"}
          >
            {tCommon("save")}
          </BusyButton>
          {savedId === null ? null : (
            <Button
              className="h-9 shrink-0 max-sm:h-11 max-sm:flex-1 max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
              disabled={saving}
              onClick={onOpenPublish}
              ref={publishButtonRef}
              type="button"
              variant={isDirty ? "secondary" : "primary"}
            >
              {tSending("templatesActionPublish")}
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenu.Trigger
              className="mq-press inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-kumo-base text-kumo-strong shadow-xs ring ring-kumo-line hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint max-sm:size-11 pointer-coarse:size-11"
              ref={versionsButtonRef}
              render={
                <button
                  aria-label={tSending("templatesActionMoreTemplate")}
                  type="button"
                />
              }
            >
              <DotsThreeIcon
                aria-hidden="true"
                className="size-5"
                weight="bold"
              />
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="end" className="min-w-48 rounded-xl">
              {savedId === null ? null : (
                <>
                  <DropdownMenu.Item
                    className="sm:hidden"
                    icon={ChatCircleIcon}
                    onClick={onOpenCommentsFromMenu}
                  >
                    {commentsLabel}
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    className="sm:hidden"
                    icon={LinkIcon}
                    onClick={onOpenShareFromMenu}
                  >
                    {tSending("templatesActionShareProofingLink")}
                  </DropdownMenu.Item>
                  <DropdownMenu.Item icon={CopyIcon} onClick={onCopyId}>
                    {tSending("templatesActionCopyId")}
                  </DropdownMenu.Item>
                  {onClone === undefined ? null : (
                    <DropdownMenu.Item icon={CopySimpleIcon} onClick={onClone}>
                      {tSending("templatesActionCloneToOrg")}
                    </DropdownMenu.Item>
                  )}
                  <DropdownMenu.Item icon={ClockIcon} onClick={onOpenVersions}>
                    {tSending("templatesActionVersions")}
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    href={`/campaigns/new?templateId=${savedId}`}
                    icon={MegaphoneIcon}
                  >
                    {tSending("templatesActionUseInCampaign")}
                  </DropdownMenu.Item>
                </>
              )}
              <DropdownMenu.Item
                icon={GlobeHemisphereWestIcon}
                onClick={onOpenLanguages}
              >
                {tSending("templatesActionLanguages")}
              </DropdownMenu.Item>
              <DropdownMenu.Separator />
              <DropdownMenu.LinkItem
                href="https://mailquilt.com/docs/guides/templates-merge-tags-and-campaigns"
                icon={ArrowSquareOutIcon}
                rel="noopener noreferrer"
                target="_blank"
              >
                {tSending("templatesActionReadGuide")}
                <span className="sr-only">
                  {tSending("proofingShareOpensNewTabSr")}
                </span>
              </DropdownMenu.LinkItem>
            </DropdownMenu.Content>
          </DropdownMenu>
        </div>
      </div>
    </div>
  );
};

const exportVisualSnapshot = async (
  node: MailquiltEditor,
  documentValue: BlocksDocument
) => {
  try {
    if (node.getLocale?.()) {
      const { renderEmail, renderText } = await import("@mailquilt/renderer");

      const html = await renderEmail(documentValue, {
        mergeTagSyntax: "liquid",
      });

      const text = renderText(documentValue, {
        mergeTagSyntax: "liquid",
      });

      return { html, text };
    }

    const text = node.exportText();
    const html = await node.exportHtml();

    return { html, text };
  } catch {
    return null;
  }
};

const useTemplateBudgetBytes = ({
  brandKit,
  documentValue,
  editorRef,
  format,
  htmlSource,
  initial,
  isDirty,
  markdownSource,
  mjmlError,
  mjmlHtml,
  mjmlSource,
  organizationName,
}: {
  readonly brandKit: Organization["brandKit"];
  readonly documentValue: BlocksDocument;
  readonly editorRef: React.RefObject<MailquiltEditor | null>;
  readonly format: TemplateFormat;
  readonly htmlSource: string;
  readonly initial: Template | null;
  readonly isDirty: boolean;
  readonly markdownSource: string;
  readonly mjmlError: string | null;
  readonly mjmlHtml: string;
  readonly mjmlSource: string;
  readonly organizationName: string;
}) => {
  const initialVisual =
    initial?.format === "visual"
      ? { html: initial.html, text: initial.text }
      : null;

  const [visualRendered, setVisualRendered] = useState(
    () => initialVisual ?? { html: "", text: "" }
  );

  const [prevInitialVisual, setPrevInitialVisual] = useState(initialVisual);

  if (
    !isDirty &&
    initialVisual !== null &&
    (prevInitialVisual === null ||
      prevInitialVisual.html !== initialVisual.html ||
      prevInitialVisual.text !== initialVisual.text)
  ) {
    setPrevInitialVisual(initialVisual);
    setVisualRendered(initialVisual);
  }

  const debouncedHtmlSource = useDebouncedValue(
    htmlSource,
    PREVIEW_DEBOUNCE_MS
  );

  const debouncedMarkdownSource = useDebouncedValue(
    markdownSource,
    PREVIEW_DEBOUNCE_MS
  );

  const measureTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const measureSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const previousFormatRef = useRef(format);
  const documentValueRef = useRef(documentValue);

  useEffect(() => {
    documentValueRef.current = documentValue;
  }, [documentValue]);

  const cancelPendingMeasure = useCallback(() => {
    measureSeqRef.current += 1;

    if (measureTimerRef.current !== null) {
      clearTimeout(measureTimerRef.current);
      measureTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      cancelPendingMeasure();
    };
  }, [cancelPendingMeasure]);

  useEffect(() => {
    if (previousFormatRef.current === format) {
      return;
    }

    previousFormatRef.current = format;
    cancelPendingMeasure();
  }, [cancelPendingMeasure, format]);

  const updateVisualRendered = useCallback(
    (rendered: { readonly html: string; readonly text: string }) => {
      cancelPendingMeasure();
      setVisualRendered(rendered);
    },
    [cancelPendingMeasure]
  );

  const runMeasure = useCallback(
    async (seq: number) => {
      const node = editorRef.current;

      if (node === null || seq !== measureSeqRef.current) {
        return;
      }

      const snapshot = await exportVisualSnapshot(
        node,
        documentValueRef.current
      );

      if (
        snapshot !== null &&
        mountedRef.current &&
        seq === measureSeqRef.current
      ) {
        setVisualRendered(snapshot);
      }
    },
    [editorRef]
  );

  const measureNow = useCallback(() => {
    cancelPendingMeasure();
    void runMeasure(measureSeqRef.current);
  }, [cancelPendingMeasure, runMeasure]);

  const scheduleMeasure = useCallback(() => {
    cancelPendingMeasure();
    const seq = measureSeqRef.current;

    measureTimerRef.current = setTimeout(() => {
      measureTimerRef.current = null;
      void runMeasure(seq);
    }, 300);
  }, [cancelPendingMeasure, runMeasure]);

  const budgetMetrics = useMemo(() => {
    if (format === "html") {
      const text = estimatePlainText(debouncedHtmlSource);
      const htmlBytes = campaignHtmlBytes(debouncedHtmlSource);
      const textBytes = campaignHtmlBytes(text);
      const total = templateContentBytes({ html: debouncedHtmlSource, text });

      return {
        bytes: total,
        overCap:
          htmlBytes > MAX_CAMPAIGN_HTML_BYTES ||
          textBytes > MAX_TEMPLATE_TEXT_BYTES ||
          total > MAX_TEMPLATE_CONTENT_BYTES,
      };
    }

    if (format === "mjml") {
      const effectiveHtml = mjmlError === null ? mjmlHtml : "";
      const text = effectiveHtml === "" ? "" : estimatePlainText(effectiveHtml);
      const mjmlBytes = campaignHtmlBytes(mjmlSource);
      const htmlBytes = campaignHtmlBytes(effectiveHtml);
      const textBytes = campaignHtmlBytes(text);

      const total = templateContentBytes({
        html: effectiveHtml,
        mjml: mjmlSource,
        text,
      });

      return {
        bytes: total,
        overCap:
          mjmlBytes > MAX_TEMPLATE_SOURCE_BYTES ||
          htmlBytes > MAX_CAMPAIGN_HTML_BYTES ||
          textBytes > MAX_TEMPLATE_TEXT_BYTES ||
          total > MAX_TEMPLATE_CONTENT_BYTES,
      };
    }

    if (format === "markdown") {
      const renderedHtml = renderMarkdownEmailHtml(debouncedMarkdownSource, {
        brandKit,
        organizationName,
      });

      const text = estimatePlainText(renderedHtml);
      const mdBytes = campaignHtmlBytes(debouncedMarkdownSource);
      const htmlBytes = campaignHtmlBytes(renderedHtml);
      const textBytes = campaignHtmlBytes(text);

      const total = templateContentBytes({
        html: renderedHtml,
        markdown: debouncedMarkdownSource,
        text,
      });

      return {
        bytes: total,
        overCap:
          mdBytes > MAX_TEMPLATE_SOURCE_BYTES ||
          htmlBytes > MAX_CAMPAIGN_HTML_BYTES ||
          textBytes > MAX_TEMPLATE_TEXT_BYTES ||
          total > MAX_TEMPLATE_CONTENT_BYTES,
      };
    }

    const rawDocument = decodeRawDocumentRecord(documentValue);

    const decodedDoc = Option.isSome(rawDocument)
      ? rawDocument.value
      : undefined;

    const docBytes =
      decodedDoc === undefined ? 0 : templateDocumentBytes(decodedDoc);

    const htmlBytes = campaignHtmlBytes(visualRendered.html);
    const textBytes = campaignHtmlBytes(visualRendered.text);

    const total = templateContentBytes({
      document: decodedDoc,
      html: visualRendered.html,
      text: visualRendered.text,
    });

    return {
      bytes: total,
      overCap:
        docBytes > MAX_TEMPLATE_SOURCE_BYTES ||
        htmlBytes > MAX_CAMPAIGN_HTML_BYTES ||
        textBytes > MAX_TEMPLATE_TEXT_BYTES ||
        total > MAX_TEMPLATE_CONTENT_BYTES,
    };
  }, [
    brandKit,
    debouncedHtmlSource,
    debouncedMarkdownSource,
    documentValue,
    format,
    mjmlError,
    mjmlHtml,
    mjmlSource,
    organizationName,
    visualRendered.html,
    visualRendered.text,
  ]);

  return {
    contentBytes: budgetMetrics.bytes,
    measureNow,
    overCap: budgetMetrics.overCap,
    scheduleMeasure,
    setVisualRendered: updateVisualRendered,
  };
};

const applyBuiltPreview = ({
  format,
  mjml,
  mjmlCompiledByLocale,
  payload,
  setVisualRendered,
}: {
  readonly format: TemplateFormat;
  readonly mjml: ReturnType<typeof useMjmlCompiler>;
  readonly mjmlCompiledByLocale?: ReadonlyMap<
    RecipientLocale,
    MjmlCompiledLocaleEntry
  >;
  readonly payload: typeof TemplateDraft.Type;
  readonly setVisualRendered: (rendered: {
    readonly html: string;
    readonly text: string;
  }) => void;
}) => {
  if (format === "mjml") {
    if (mjmlCompiledByLocale !== undefined) {
      mjml.applyCompiledMap(mjmlCompiledByLocale);
    }

    return;
  }

  if (payload.text === undefined || payload.text === null) {
    return;
  }

  if (format === "visual") {
    setVisualRendered({ html: payload.html ?? "", text: payload.text });
  }
};

const initialStudioState = (initial: Template | null) => ({
  format: initial?.format ?? ("visual" as const),
  id: initial?.id ?? null,
  name: initial?.name ?? "",
  subject: initial?.subject ?? "",
  updateId: initial?.id ?? PLACEHOLDER_TEMPLATE_ID,
});

interface TemplateStudioDraft {
  readonly defaultLocale: RecipientLocale;
  readonly localeVariants: readonly DraftTemplateLocaleVariant[];
  readonly documentValue: BlocksDocument;
  readonly format: TemplateFormat;
  readonly htmlSource: string;
  readonly markdownSource: string;
  readonly mjmlSource: string;
  readonly name: string;
  readonly requiredVariables: readonly EditableTemplateVariable[];
  readonly subject: string;
}

const normalizeDocumentForComparison = (doc: BlocksDocument) => ({
  ...doc,
  rows: doc.rows.map((row) =>
    row.props.syncedRowId === undefined
      ? row
      : {
          ...row,
          columns: row.columns.map((column) => ({
            ...column,
            blocks: column.blocks.map((block) => ({
              ...block,
              id: "",
            })),
            id: "",
          })),
        }
  ),
});

const normalizeTemplateStudioDraft = (values: TemplateStudioDraft) => ({
  defaultLocale: values.defaultLocale,
  documentValue:
    values.format === "visual"
      ? normalizeDocumentForComparison(values.documentValue)
      : null,
  format: values.format,
  htmlSource: values.format === "html" ? values.htmlSource : null,
  markdownSource: values.format === "markdown" ? values.markdownSource : null,
  mjmlSource: values.format === "mjml" ? values.mjmlSource : null,
  name: values.name,
  requiredVariables: values.requiredVariables.map((item) => [
    item.key,
    item.type,
    item.required,
    item.description,
  ]),
  localeVariants: values.localeVariants.map((variant) => ({
    html: values.format === "html" ? variant.html : "",
    locale: variant.locale,
    markdown: values.format === "markdown" ? variant.markdown : "",
    mjml: values.format === "mjml" ? variant.mjml : "",
    preheader: variant.preheader,
    subject: variant.subject,
  })),
  subject: values.subject,
});

const sameTemplateStudioDraft = (
  left: TemplateStudioDraft,
  right: TemplateStudioDraft
) =>
  deepEqual(
    normalizeTemplateStudioDraft(left),
    normalizeTemplateStudioDraft(right)
  );

const studioDraftFromTemplate = (template: Template) => {
  const loadedDoc = initialBlocksDocument(template);
  const sources = initialSourcesFor(template);

  return {
    defaultLocale: template.defaultLocale,
    documentValue: loadedDoc.ok ? loadedDoc.document : createEmail(),
    localeVariants: template.localeVariants.map((variant) => ({
      html: variant.html,
      locale: variant.locale,
      markdown: variant.markdown ?? "",
      mjml: variant.mjml ?? "",
      preheader: variant.preheader ?? "",
      subject: variant.subject ?? "",
      text: variant.text,
    })),
    format: template.format,
    htmlSource: sources.html,
    markdownSource: sources.markdown,
    mjmlSource: sources.mjml,
    name: template.name,
    requiredVariables: toEditableVariables(template.requiredVariables),
    subject: template.subject ?? "",
  } satisfies TemplateStudioDraft;
};

const StudioVersioningDialogs = ({
  expectedRevision,
  initial,
  isDirty,
  onPublish,
  onReload,
  onRolledBack,
  organization,
  publishButtonRef,
  publishDialog,
  rollbackDialog,
  rollbackTarget,
  setRollbackTarget,
  versionsButtonRef,
  versionsDialog,
}: {
  readonly expectedRevision?: number;
  readonly initial: Template | null;
  readonly isDirty: boolean;
  readonly onPublish: (note: string | null) => Promise<PublishTemplateResult>;
  readonly onReload?: () => void;
  readonly onRolledBack: (updated: Template, published: boolean) => void;
  readonly organization: Organization;
  readonly publishButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly publishDialog: ReturnType<typeof useDialog>;
  readonly rollbackDialog: ReturnType<typeof useDialog>;
  readonly rollbackTarget: TemplateVersionSummary | null;
  readonly setRollbackTarget: (version: TemplateVersionSummary | null) => void;
  readonly versionsButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly versionsDialog: ReturnType<typeof useDialog>;
}) => {
  const pendingRollbackRef = useRef<TemplateVersionSummary | null>(null);

  if (initial === null) {
    return null;
  }

  return (
    <>
      <PublishTemplateDialog
        finalFocus={publishButtonRef}
        hasUnsavedDraftChanges={isDirty}
        key={publishDialog.key}
        onExited={publishDialog.handleExited}
        onOpenChange={publishDialog.handleOpenChange}
        onPublish={onPublish}
        onReload={onReload}
        open={publishDialog.open}
        organization={organization}
        template={initial}
      />
      <VersionHistoryDialog
        finalFocus={versionsButtonRef}
        key={versionsDialog.key}
        onExited={() => {
          versionsDialog.handleExited();
          const nextTarget = pendingRollbackRef.current;

          if (nextTarget !== null) {
            pendingRollbackRef.current = null;
            setRollbackTarget(nextTarget);
            rollbackDialog.setOpen(true);
          }
        }}
        onOpenChange={versionsDialog.handleOpenChange}
        onSelectRollback={(version) => {
          pendingRollbackRef.current = version;
          versionsDialog.handleOpenChange(false);
        }}
        open={versionsDialog.open}
        organization={organization}
        template={initial}
      />
      <RollbackTemplateDialog
        expectedRevision={expectedRevision}
        finalFocus={versionsButtonRef}
        hasUnsavedDraftChanges={isDirty}
        key={rollbackDialog.key}
        onExited={() => {
          rollbackDialog.handleExited();
          setRollbackTarget(null);
        }}
        onOpenChange={rollbackDialog.handleOpenChange}
        onReload={onReload}
        onRolledBack={onRolledBack}
        open={rollbackDialog.open}
        organization={organization}
        template={initial}
        version={rollbackTarget}
      />
    </>
  );
};

const StudioErrorBanner = ({
  error,
  lockedError,
  onReload,
  onRestoreLockedRegions,
  reloading,
  showReloadAction,
}: {
  readonly error: string | null;
  readonly lockedError: {
    readonly detail: string;
    readonly lockedRows: readonly string[];
  } | null;
  readonly onReload: () => void;
  readonly onRestoreLockedRegions?: () => void;
  readonly reloading: boolean;
  readonly showReloadAction: boolean;
}) => {
  if (lockedError !== null) {
    return (
      <div className="border-b border-kumo-line px-6 py-3 max-sm:px-4">
        <NoticeBanner
          actions={
            onRestoreLockedRegions === undefined ? undefined : (
              <Button
                className={BANNER_SINGLE_ACTION_CLASS}
                onClick={onRestoreLockedRegions}
                size="sm"
                type="button"
                variant="secondary"
              >
                Restore locked regions
              </Button>
            )
          }
          description="Your edits to unlocked rows are still here. Restore locked regions to keep saving."
          role="alert"
          title={lockedError.detail}
          variant="error"
        />
      </div>
    );
  }

  if (error === null) {
    return null;
  }

  return (
    <div className="border-b border-kumo-line px-6 py-3 max-sm:px-4">
      <NoticeBanner
        actions={
          showReloadAction ? (
            <BusyButton
              busy={reloading}
              busyLabel="Reloading…"
              className={BANNER_SINGLE_ACTION_CLASS}
              onClick={onReload}
              size="sm"
              type="button"
              variant="secondary"
            >
              Reload template
            </BusyButton>
          ) : undefined
        }
        role="alert"
        title={error}
        variant="error"
      />
    </div>
  );
};

const fallbackWarningFor = (
  format: TemplateFormat,
  subject: string,
  mjmlSource: string,
  htmlSource: string,
  markdownSource: string
) => {
  if (format === "visual") {
    return literalFallbackWarning(subject, "", "HTML source");
  }

  if (format === "markdown") {
    return literalFallbackWarning(subject, markdownSource, "Markdown source");
  }

  return literalFallbackWarning(
    subject,
    format === "mjml" ? mjmlSource : htmlSource,
    format === "mjml" ? "MJML source" : "HTML source"
  );
};

const usePinnedRevision = (initial: Template | null, isDirty: boolean) => {
  const [pinnedRevision, setPinnedRevision] = useState<{
    readonly id: string | null;
    readonly lastServerRevision: number | null;
    readonly revision: number | null;
  }>(() => ({
    id: initial?.id ?? null,
    lastServerRevision: initial?.revision ?? null,
    revision: initial?.revision ?? null,
  }));

  const serverId = initial?.id ?? null;
  const serverRevision = initial?.revision ?? null;

  let baseRevision = pinnedRevision.revision;

  if (pinnedRevision.id !== serverId) {
    baseRevision = serverRevision;
    setPinnedRevision({
      id: serverId,
      lastServerRevision: serverRevision,
      revision: serverRevision,
    });
  } else if (!isDirty && pinnedRevision.lastServerRevision !== serverRevision) {
    baseRevision = serverRevision;
    setPinnedRevision({
      id: serverId,
      lastServerRevision: serverRevision,
      revision: serverRevision,
    });
  }

  const updatePinnedRevision = useCallback(
    (next: {
      readonly id: string | null;
      readonly revision: number | null;
    }) => {
      setPinnedRevision((current) => ({
        id: next.id,
        lastServerRevision:
          current.id === next.id ? current.lastServerRevision : serverRevision,
        revision: next.revision,
      }));
    },
    [serverRevision]
  );

  const expectedRevision =
    initial === null ? undefined : (baseRevision ?? initial.revision);

  return { expectedRevision, setPinnedRevision: updatePinnedRevision };
};

const copyTemplateIdToClipboard = async (
  templateId: TemplateId,
  toast: ReturnType<typeof useConfirmationToast>
) => {
  if (navigator.clipboard === undefined) {
    toast.add({
      description: "Your browser blocked clipboard access.",
      title: "Couldn’t copy template ID",
    });

    return;
  }

  try {
    await navigator.clipboard.writeText(templateId);
    toast.add({ title: "Copied template ID." });
  } catch {
    toast.add({
      description: "Your browser blocked clipboard access.",
      title: "Couldn’t copy template ID",
    });
  }
};

const VisualTemplateWorkspace = ({
  activeLocale,
  availableLocales,
  comments,
  contentBytes,
  createComment,
  currentUser,
  deleteComment,
  documentValue,
  editorRef,
  instanceLoading,
  isDefaultLocale,
  localeSwitcher,
  lockedBrandNote,
  media,
  mergeTags,
  mode,
  onChangeDocument,
  onChangeSubject,
  onChangeVariables,
  onClearError,
  onError,
  onLocaleChange,
  onMountMeasure,
  onSyncedBlockApplied,
  onVariablesOpenChange,
  organization,
  overCap,
  replyToComment,
  requiredVariables,
  resolveComment,
  showVariableValidation,
  subject,
  uploadImage,
  variablesOpen,
  variableValidationEpoch,
}: {
  readonly activeLocale: RecipientLocale;
  readonly availableLocales: readonly AvailableLocale[] | undefined;
  readonly comments?: readonly CommentThread[] | undefined;
  readonly contentBytes: number;
  readonly createComment?:
    | ((input: CreateCommentInput) => Promise<void> | void)
    | undefined;
  readonly currentUser?: CommentAuthor | undefined;
  readonly deleteComment?:
    | ((input: DeleteCommentInput) => Promise<void> | void)
    | undefined;
  readonly documentValue: BlocksDocument;
  readonly editorRef: React.RefObject<MailquiltEditor | null>;
  readonly instanceLoading: boolean;
  readonly isDefaultLocale: boolean;
  readonly localeSwitcher?: React.ReactNode;
  readonly lockedBrandNote?: string | null;
  readonly media: MediaLibraryProvider;
  readonly mergeTags: readonly MergeTagOption[];
  readonly mode: "light" | "dark";
  readonly onChangeDocument: (doc: BlocksDocument) => void;
  readonly onChangeSubject: (value: string) => void;
  readonly onChangeVariables: (
    next: readonly EditableTemplateVariable[]
  ) => void;
  readonly onClearError: () => void;
  readonly onError: (reason: string) => void;
  readonly onLocaleChange: (locale: string | undefined) => void;
  readonly onMountMeasure: (() => void) | undefined;
  readonly onSyncedBlockApplied: (result: SyncContentBlockResult) => void;
  readonly onVariablesOpenChange: (open: boolean) => void;
  readonly organization: Organization;
  readonly overCap: boolean;
  readonly replyToComment?:
    | ((input: ReplyCommentInput) => Promise<void> | void)
    | undefined;
  readonly requiredVariables: readonly EditableTemplateVariable[];
  readonly resolveComment?:
    | ((input: ResolveCommentInput) => Promise<void> | void)
    | undefined;
  readonly showVariableValidation: boolean;
  readonly subject: string;
  readonly uploadImage:
    | ((
        file: File,
        options: { readonly signal: AbortSignal }
      ) => Promise<{ readonly url: string }>)
    | undefined;
  readonly variablesOpen: boolean;
  readonly variableValidationEpoch: number;
}) => {
  const variablesButtonRef = useRef<HTMLButtonElement | null>(null);

  return (
    <>
      <div className="flex flex-col gap-2 border-b border-kumo-hairline bg-kumo-base px-6 py-2.5 max-sm:px-4 max-sm:py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SubjectFieldRow
            activeLocale={activeLocale}
            className="sm:max-w-2xl"
            localeSwitcher={localeSwitcher}
            mergeTags={mergeTags}
            onChangeSubject={onChangeSubject}
            subject={subject}
          />
          <Button
            aria-expanded={variablesOpen}
            aria-haspopup="dialog"
            className="h-9 shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
            onClick={() => onVariablesOpenChange(!variablesOpen)}
            ref={variablesButtonRef}
            type="button"
            variant="secondary"
          >
            {requiredVariables.length > 0
              ? `Variables (${requiredVariables.length})`
              : "Variables"}
          </Button>
        </div>
        {lockedBrandNote === null || lockedBrandNote === undefined ? null : (
          <p className="inline-flex items-center gap-1.5 text-xs text-kumo-subtle">
            <LockSimpleIcon aria-hidden="true" className="size-3.5 shrink-0" />
            <span>{lockedBrandNote}</span>
          </p>
        )}
      </div>
      <VisualTemplatePane
        availableLocales={availableLocales}
        comments={comments}
        createComment={createComment}
        currentUser={currentUser}
        deleteComment={deleteComment}
        documentValue={documentValue}
        editorRef={editorRef}
        instanceLoading={instanceLoading}
        locale={isDefaultLocale ? undefined : activeLocale}
        media={media}
        mergeTags={mergeTags}
        mode={mode}
        onChangeDocument={onChangeDocument}
        onClearError={onClearError}
        onError={onError}
        onLocaleChange={onLocaleChange}
        onMountMeasure={onMountMeasure}
        onSyncedBlockApplied={onSyncedBlockApplied}
        organization={organization}
        replyToComment={replyToComment}
        resolveComment={resolveComment}
        subject={subject}
        uploadImage={uploadImage}
      />
      <div className="border-t border-kumo-hairline bg-kumo-base px-6 py-2 max-sm:px-4">
        <TemplateBudgetIndicator
          bytes={contentBytes}
          format="visual"
          mjmlHasError={false}
          overCap={overCap}
        />
      </div>
      <TemplateVariablesSheet
        onChange={onChangeVariables}
        onOpenChange={onVariablesOpenChange}
        open={variablesOpen}
        showAllValidation={showVariableValidation}
        triggerRef={variablesButtonRef}
        validationRevealEpoch={variableValidationEpoch}
        variables={requiredVariables}
      />
    </>
  );
};

const restoreTemplateLockedDocument = (
  initial: Template | null,
  documentValue: BlocksDocument
) => {
  if (
    initial === null ||
    initial.format !== "visual" ||
    initial.document === null
  ) {
    return null;
  }

  const restoredRaw = restoreLockedRegions(initial.document, documentValue);
  const loaded = loadBlocksDocument(restoredRaw);

  return loaded.ok ? loaded.document : null;
};

const templateCloneTargetItem = (
  initial: Template | null,
  isDirty: boolean
) => {
  if (initial === null) {
    return null;
  }

  const statusText =
    initial.publishedVersionNumber === null
      ? "Draft"
      : `Published v${initial.publishedVersionNumber}`;

  const unsavedNote = isDirty ? " (unsaved edits excluded)" : "";

  return {
    id: initial.id,
    kind: "template",
    name: initial.name,
    subtitle: `${formatLabel(initial.format)} template · ${statusText}${unsavedNote}`,
  } satisfies CloneTargetItem;
};

const classifyTemplateSaveFailure = (failure: Error | null) => {
  const locked = readLockedRegionError(failure);

  if (locked !== null) {
    return { local: null, locked };
  }

  return { local: saveErrorMessage(failure), locked: null };
};

const canRestoreLockedTemplate = (initial: Template | null) =>
  initial !== null && initial.format === "visual" && initial.document !== null;

const canCloneTemplate = (
  initial: Template | null,
  role: Organization["role"]
) => initial !== null && hasRole(role, "admin");

const computeTemplateStudioStatus = ({
  createError,
  createPending,
  documentValue,
  exporting,
  format,
  initial,
  localError,
  lockedRegionError,
  onReload,
  updateError,
  updatePending,
}: {
  readonly createError: Error | null;
  readonly createPending: boolean;
  readonly documentValue: BlocksDocument;
  readonly exporting: boolean;
  readonly format: TemplateFormat;
  readonly initial: Template | null;
  readonly localError: string | null;
  readonly lockedRegionError: {
    readonly detail: string;
    readonly lockedRows: readonly string[];
  } | null;
  readonly onReload: (() => Promise<Template | null>) | undefined;
  readonly updateError: Error | null;
  readonly updatePending: boolean;
}) => {
  const activeFailure = initial === null ? createError : updateError;

  return {
    activeError: localError ?? saveErrorMessage(activeFailure),
    activeLockedError:
      lockedRegionError ?? readLockedRegionError(activeFailure),
    lockedRegionCount:
      format === "visual" ? countLockedRegions(documentValue) : 0,
    saving: exporting || createPending || updatePending,
    showReloadAction:
      onReload !== undefined && isTemplateRevisionConflict(activeFailure),
  };
};

const resolveNextTemplateLocale = (
  next: string | undefined,
  defaultLocale: RecipientLocale
) => {
  if (next === undefined) {
    return defaultLocale;
  }

  return parseRecipientLocaleOption(next) ?? defaultLocale;
};

const NewTemplateFormatBar = ({
  format,
  isNew,
  onSelectFormat,
}: {
  readonly format: TemplateFormat;
  readonly isNew: boolean;
  readonly onSelectFormat: (next: TemplateFormat) => void;
}) =>
  isNew ? (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-kumo-hairline bg-kumo-elevated/50 px-6 py-2.5 max-sm:px-4">
      <FormatSwitcher format={format} onChange={onSelectFormat} />
      <p className="text-xs leading-snug text-kumo-subtle">
        {formatTradeoffNote(format)}
      </p>
    </div>
  ) : null;

const TemplateFallbackBanner = ({
  where,
}: {
  readonly where: string | null;
}) =>
  where === null ? null : (
    <output className="block border-b border-kumo-hairline px-6 py-3 max-sm:px-4">
      <Banner
        description={`Your ${where} still contains default: 'fallback'. Replace 'fallback' with real text so recipients without that field don’t see the placeholder word.`}
        title="Replace placeholder fallback text before sending"
        variant="alert"
      />
    </output>
  );

const TemplateProofingOverlays = ({
  canManageProofing,
  commentsButtonRef,
  commentsOpen,
  commentsOpenedFromMenu,
  isBelowSm,
  onCommentsOpenChange,
  onShareExited,
  onShareOpenChange,
  organizationId,
  proofingStatus,
  proofingTarget,
  shareButtonRef,
  shareDialogKey,
  shareOpen,
  shareOpenedFromMenu,
  versionsButtonRef,
}: {
  readonly canManageProofing: boolean;
  readonly commentsButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly commentsOpen: boolean;
  readonly commentsOpenedFromMenu: boolean;
  readonly isBelowSm: boolean;
  readonly onCommentsOpenChange: (open: boolean) => void;
  readonly onShareExited: () => void;
  readonly onShareOpenChange: (open: boolean) => void;
  readonly organizationId: Organization["id"];
  readonly proofingStatus: ReturnType<typeof useProofingStatus>["data"];
  readonly proofingTarget: {
    readonly kind: "template";
    readonly templateId: TemplateId;
  } | null;
  readonly shareButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly shareDialogKey: string;
  readonly shareOpen: boolean;
  readonly shareOpenedFromMenu: boolean;
  readonly versionsButtonRef: React.RefObject<HTMLButtonElement | null>;
}) => (
  <>
    <ProofingCommentsDrawer
      canManage={canManageProofing}
      onOpenChange={onCommentsOpenChange}
      open={commentsOpen}
      organizationId={organizationId}
      status={proofingStatus}
      target={proofingTarget}
      triggerRef={
        isBelowSm || commentsOpenedFromMenu
          ? versionsButtonRef
          : commentsButtonRef
      }
    />
    <ShareProofingDialog
      canManage={canManageProofing}
      finalFocus={
        isBelowSm || shareOpenedFromMenu ? versionsButtonRef : shareButtonRef
      }
      key={shareDialogKey}
      mode="proofing"
      onExited={onShareExited}
      onOpenChange={onShareOpenChange}
      open={shareOpen}
      organizationId={organizationId}
      target={proofingTarget}
    />
  </>
);

const resolveActiveMjmlCompilerInputs = (
  defaultLocale: RecipientLocale,
  activeLocale: RecipientLocale,
  localeVariants: readonly DraftTemplateLocaleVariant[],
  mjmlSource: string,
  initialCompiledHtml: string
) => {
  const activeVariant =
    activeLocale === defaultLocale
      ? undefined
      : localeVariants.find((variant) => variant.locale === activeLocale);

  const effectiveActiveLocale =
    activeVariant === undefined ? defaultLocale : activeVariant.locale;

  return {
    activeMjmlSource: activeVariant?.mjml ?? mjmlSource,
    activeStoredMjmlHtml:
      activeVariant === undefined ? initialCompiledHtml : activeVariant.html,
    effectiveActiveLocale,
  };
};

const computeLockedBrandNote = ({
  format,
  lockedRegionCount,
  role,
}: {
  readonly format: TemplateFormat;
  readonly lockedRegionCount: number;
  readonly role: Organization["role"];
}) => {
  if (
    format !== "visual" ||
    lockedRegionCount === 0 ||
    hasRole(role, "admin")
  ) {
    return null;
  }

  return `${lockedRegionCount} Brand Kit ${lockedRegionCount === 1 ? "region is" : "regions are"} locked by an admin. You can edit unlocked sections.`;
};

const TemplateStudio = ({
  initial,
  onDirtyChange,
  onReload,
  organization,
}: {
  readonly initial: Template | null;
  readonly onDirtyChange?: (dirty: boolean) => void;
  readonly onReload?: () => Promise<Template | null>;
  readonly organization: Organization;
}) => {
  const navigate = useNavigate();
  const toast = useConfirmationToast();
  const mode = useResolvedMode();
  const instanceStatus = useInstanceStatus();
  const fieldsQuery = useContactFields(organization.id);
  const createTemplate = useCreateTemplate(organization.id);

  const initialValues = initialStudioState(initial);
  const initialSources = useMemo(() => initialSourcesFor(initial), [initial]);

  const updateTemplate = useUpdateTemplate(
    organization.id,
    initialValues.updateId
  );

  const publishTemplate = usePublishTemplate(
    organization.id,
    initialValues.updateId
  );

  const editorRef = useRef<MailquiltEditor>(null);
  const publishButtonRef = useRef<HTMLButtonElement | null>(null);
  const versionsButtonRef = useRef<HTMLButtonElement | null>(null);
  const publishDialog = useDialog();
  const versionsDialog = useDialog();
  const rollbackDialog = useDialog();
  const cloneDialog = useDialog();
  const [variablesOpen, setVariablesOpen] = useState(false);
  const [showVariableValidation, setShowVariableValidation] = useState(false);
  const [variableValidationEpoch, setVariableValidationEpoch] = useState(0);

  const [rollbackTarget, setRollbackTarget] =
    useState<TemplateVersionSummary | null>(null);

  // oxlint-disable-next-line react/hook-use-state -- mount-only initializer keeps random blank visual block IDs stable across background Organization refetches.
  const [blankVisualDoc] = useState<BlocksDocument>(() =>
    createBrandedEmail(organization)
  );

  const initialDoc = useMemo<InitialDocumentResult>(() => {
    if (initial === null || initial.format !== "visual") {
      return { document: blankVisualDoc, ok: true };
    }

    return initialBlocksDocument(initial);
  }, [blankVisualDoc, initial]);

  const initialRequiredVariables = useMemo(
    () => toEditableVariables(initial?.requiredVariables),
    [initial?.requiredVariables]
  );

  const sourceDraft = useMemo<TemplateStudioDraft>(
    () => ({
      defaultLocale:
        initial?.defaultLocale ??
        organization.recipientLocale ??
        DEFAULT_RECIPIENT_LOCALE,
      documentValue: initialDoc.ok ? initialDoc.document : blankVisualDoc,
      localeVariants:
        initial?.localeVariants.map((variant) => ({
          html: variant.html,
          locale: variant.locale,
          markdown: variant.markdown ?? "",
          mjml: variant.mjml ?? "",
          preheader: variant.preheader ?? "",
          subject: variant.subject ?? "",
          text: variant.text,
        })) ?? [],
      format: initialValues.format,
      htmlSource: initialSources.html,
      markdownSource: initialSources.markdown,
      mjmlSource: initialSources.mjml,
      name: initialValues.name,
      requiredVariables: initialRequiredVariables,
      subject: initialValues.subject,
    }),
    [
      blankVisualDoc,
      initial?.defaultLocale,
      initial?.localeVariants,
      initialDoc,
      organization.recipientLocale,
      initialRequiredVariables,
      initialSources.html,
      initialSources.markdown,
      initialSources.mjml,
      initialValues.format,
      initialValues.name,
      initialValues.subject,
    ]
  );

  const synced = useSyncedDraft(sourceDraft, {
    isEqual: sameTemplateStudioDraft,
    resetKey: initialValues.id ?? "new",
  });

  const { expectedRevision, setPinnedRevision } = usePinnedRevision(
    initial,
    synced.isDirty
  );

  const latestDraftRef = useRef(synced.draft);

  useLayoutEffect(() => {
    latestDraftRef.current = synced.draft;
  }, [synced.draft]);

  const {
    defaultLocale,
    documentValue,
    format,
    htmlSource,
    localeVariants,
    markdownSource,
    mjmlSource,
    name,
    requiredVariables,
    subject,
  } = synced.draft;

  const [activeLocale, setActiveLocale] =
    useState<RecipientLocale>(defaultLocale);

  const shareDialog = useDialog();
  const isBelowSm = useMediaQuery(MAX_BELOW_SM_QUERY, false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsOpenedFromMenu, setCommentsOpenedFromMenu] = useState(false);
  const [shareOpenedFromMenu, setShareOpenedFromMenu] = useState(false);
  const [languagesOpen, setLanguagesOpen] = useState(false);
  const [languagesOpenedFromMenu, setLanguagesOpenedFromMenu] = useState(false);
  const commentsButtonRef = useRef<HTMLButtonElement>(null);
  const shareButtonRef = useRef<HTMLButtonElement>(null);
  const languageSwitcherRef = useRef<HTMLButtonElement>(null);

  const proofingTarget = useMemo(
    () =>
      initialValues.id === null
        ? null
        : ({ kind: "template", templateId: initialValues.id } as const),
    [initialValues.id]
  );

  const proofingStatusQuery = useProofingStatus(
    organization.id,
    proofingTarget
  );

  const editorComments = useEditorCommentsAdapter({
    organizationId: organization.id,
    status: proofingStatusQuery.data,
    target: proofingTarget,
  });

  const openCommentsCount = countOpenProofingThreads(proofingStatusQuery.data);
  const canManageProofing = hasRole(organization.role, "member");

  const { activeMjmlSource, activeStoredMjmlHtml, effectiveActiveLocale } =
    resolveActiveMjmlCompilerInputs(
      defaultLocale,
      activeLocale,
      localeVariants,
      mjmlSource,
      initialSources.compiledHtml
    );

  const mjml = useMjmlCompiler({
    activeLocale: effectiveActiveLocale,
    format,
    initial,
    mjmlSource: activeMjmlSource,
    storedHtml: activeStoredMjmlHtml,
  });

  const localeView = resolveTemplateActiveLocaleView(
    defaultLocale,
    effectiveActiveLocale,
    localeVariants,
    {
      documentValue,
      format,
      htmlSource,
      markdownSource,
      mjmlErrorLocales: mjml.errorLocales,
      mjmlSource,
      subject,
    }
  );

  const { setDraft } = synced;

  const setName = (next: string) =>
    setDraft((current) => ({ ...current, name: next }));

  const setFormat = (next: TemplateFormat) =>
    setDraft((current) => ({ ...current, format: next }));

  const setDocumentValue = (next: BlocksDocument) =>
    setDraft((current) => ({ ...current, documentValue: next }));

  const setSubject = (next: string) =>
    setDraft((current) => ({ ...current, subject: next }));

  const setHtmlSource = (next: string) =>
    setDraft((current) => ({ ...current, htmlSource: next }));

  const setMarkdownSource = (next: string) =>
    setDraft((current) => ({ ...current, markdownSource: next }));

  const setMjmlSource = (next: string) =>
    setDraft((current) => ({ ...current, mjmlSource: next }));

  const setRequiredVariables = (next: readonly EditableTemplateVariable[]) =>
    setDraft((current) => ({ ...current, requiredVariables: next }));

  const [localError, setLocalError] = useState<string | null>(null);

  const [lockedRegionError, setLockedRegionError] = useState<{
    readonly detail: string;
    readonly lockedRows: readonly string[];
  } | null>(null);

  const [exporting, setExporting] = useState(false);
  const [reloading, setReloading] = useState(false);

  const guard = useUnsavedChangesGuard(initialDoc.ok && synced.isDirty);

  useEffect(() => {
    onDirtyChange?.(initialDoc.ok && synced.isDirty);
  }, [initialDoc.ok, onDirtyChange, synced.isDirty]);

  const budget = useTemplateBudgetBytes({
    brandKit: organization.brandKit,
    documentValue,
    editorRef,
    format,
    htmlSource: localeView.effectiveHtml,
    initial,
    isDirty: synced.isDirty,
    markdownSource: localeView.effectiveMarkdown,
    mjmlError: mjml.error,
    mjmlHtml: mjml.compiledHtml,
    mjmlSource: localeView.effectiveMjml,
    organizationName: organization.name,
  });

  const mergeTags = useMemo(
    () => buildMergeTagOptions(fieldsQuery.data),
    [fieldsQuery.data]
  );

  const media = useMemo<MediaLibraryProvider>(
    () => ({
      list: (query) => listEditorImages(organization.id, query),
    }),
    [organization.id]
  );

  const instanceLoading = loadingFirstTime(instanceStatus);
  const imageUploadsEnabled = instanceStatus.data?.imageUploadsEnabled === true;

  const uploadImage = useMemo(
    () => (file: File, options: { readonly signal: AbortSignal }) =>
      uploadEditorImage(organization.id, file, options),
    [organization.id]
  );

  const {
    activeError,
    activeLockedError,
    lockedRegionCount,
    saving,
    showReloadAction,
  } = computeTemplateStudioStatus({
    createError: createTemplate.error,
    createPending: createTemplate.isPending,
    documentValue,
    exporting,
    format,
    initial,
    localError,
    lockedRegionError,
    onReload,
    updateError: updateTemplate.error,
    updatePending: updateTemplate.isPending,
  });

  const clearErrors = () => {
    setLocalError(null);
    setLockedRegionError(null);

    if (!createTemplate.isPending) {
      createTemplate.reset();
    }

    if (!updateTemplate.isPending) {
      updateTemplate.reset();
    }
  };

  const handleRestoreLockedRegions = () => {
    const restored = restoreTemplateLockedDocument(initial, documentValue);

    if (restored === null) {
      return;
    }

    setDraft((current) => ({
      ...current,
      documentValue: restored,
      format: "visual",
    }));
    budget.scheduleMeasure();
    clearErrors();
    toast.add({
      title: "Restored locked regions. Your edits to unlocked rows were kept.",
    });
  };

  const syncRenderedState = (target: Template) => {
    if (target.format === "mjml") {
      mjml.syncFromTemplate(target);
    } else if (target.format === "visual") {
      budget.setVisualRendered({ html: target.html, text: target.text });
    }
  };

  const handleReloadTemplate = async () => {
    if (onReload === undefined || reloading) {
      return;
    }

    setReloading(true);

    try {
      const fresh = await onReload();

      if (fresh === null) {
        synced.reset();
        setShowVariableValidation(false);
        clearErrors();
      } else {
        const freshDraft = studioDraftFromTemplate(fresh);
        synced.markSaved(freshDraft);
        setShowVariableValidation(false);
        setPinnedRevision({ id: fresh.id, revision: fresh.revision });
        syncRenderedState(fresh);

        clearErrors();
        toast.add({
          title: `Reloaded “${fresh.name}” (revision ${fresh.revision}).`,
        });
      }

      setReloading(false);
    } catch {
      setReloading(false);
      setLocalError(
        "Mailquilt couldn’t reload this template. Check your connection, then try again."
      );
    }
  };

  if (!initialDoc.ok) {
    return (
      <PageFrame>
        <h1 className="sr-only">Template</h1>
        <TableRegion bordered label="Template">
          <EmptyState
            actions={
              <LinkButton href="/templates" variant="primary">
                Back to templates
              </LinkButton>
            }
            description="This template’s visual document couldn’t be loaded, so it wasn’t opened in the editor to protect your saved content."
            title="Template couldn’t be opened"
          />
        </TableRegion>
      </PageFrame>
    );
  }

  const revealVariableValidation = () => {
    setShowVariableValidation(true);
    setVariableValidationEpoch((current) => current + 1);

    if (format === "visual") {
      setVariablesOpen(true);
    }
  };

  const handleSave = async () => {
    if (saving) {
      return;
    }

    setLocalError(null);
    setExporting(true);

    try {
      const submittedDraft = synced.draft;

      const built = await buildTemplatePayload({
        activeLocale: effectiveActiveLocale,
        brandKit: organization.brandKit,
        defaultLocale,
        documentValue,
        editorElement: editorRef.current,
        format,
        htmlSource,
        localeVariants,
        markdownSource,
        mjmlSource,
        name,
        organizationName: organization.name,
        requiredVariables,
        subject,
      });

      if (!built.ok) {
        if (built.kind === "mjml") {
          mjml.setLocaleError(built.locale, built.error, built.source);
        }

        if (built.kind === "variables") {
          revealVariableValidation();

          if (format === "visual") {
            setExporting(false);

            return;
          }
        }

        setLocalError(built.error);
        setExporting(false);

        return;
      }

      applyBuiltPreview({
        format,
        mjml,
        mjmlCompiledByLocale: built.mjmlCompiledByLocale,
        payload: built.payload,
        setVisualRendered: budget.setVisualRendered,
      });

      if (initial === null) {
        const created = await createTemplate.mutateAsync(built.payload);
        setShowVariableValidation(false);
        guard.allowNextNavigation();
        setExporting(false);
        toast.add({ title: `Saved “${created.name}”.` });
        void navigate({
          params: { templateId: created.id },
          to: "/templates/$templateId",
        });
      } else {
        const updated = await updateTemplate.mutateAsync({
          ...built.payload,
          expectedRevision: expectedRevision ?? initial.revision,
        });

        setPinnedRevision({ id: updated.id, revision: updated.revision });
        setShowVariableValidation(false);

        if (sameTemplateStudioDraft(latestDraftRef.current, submittedDraft)) {
          synced.markSaved(submittedDraft);
        }

        setExporting(false);
        toast.add({ title: `Saved “${updated.name}”.` });
      }
    } catch (error) {
      setExporting(false);

      const classified = classifyTemplateSaveFailure(
        error instanceof Error ? error : null
      );

      setLockedRegionError(classified.locked);
      setLocalError(classified.local);
    }
  };

  const handlePublish = async (note: string | null) => {
    if (initial === null) {
      return { ok: true } satisfies PublishTemplateResult;
    }

    let publishRevision = expectedRevision ?? initial.revision;

    if (synced.isDirty) {
      const submittedDraft = synced.draft;

      const built = await buildTemplatePayload({
        activeLocale: effectiveActiveLocale,
        brandKit: organization.brandKit,
        defaultLocale,
        documentValue,
        editorElement: editorRef.current,
        format,
        htmlSource,
        localeVariants,
        markdownSource,
        mjmlSource,
        name,
        organizationName: organization.name,
        requiredVariables,
        subject,
      });

      if (!built.ok) {
        if (built.kind === "mjml") {
          mjml.setLocaleError(built.locale, built.error, built.source);
        }

        if (built.kind === "variables") {
          revealVariableValidation();

          if (format === "visual") {
            publishDialog.setOpen(false);
          }
        }

        return {
          message: built.error,
          ok: false,
        } satisfies PublishTemplateResult;
      }

      applyBuiltPreview({
        format,
        mjml,
        mjmlCompiledByLocale: built.mjmlCompiledByLocale,
        payload: built.payload,
        setVisualRendered: budget.setVisualRendered,
      });

      const saved = await updateTemplate.mutateAsync({
        ...built.payload,
        expectedRevision: publishRevision,
      });

      setPinnedRevision({ id: saved.id, revision: saved.revision });
      setShowVariableValidation(false);

      if (sameTemplateStudioDraft(latestDraftRef.current, submittedDraft)) {
        synced.markSaved(submittedDraft);
      }

      publishRevision = saved.revision;
    }

    const published = await publishTemplate.mutateAsync({
      expectedRevision: publishRevision,
      note,
    });

    setPinnedRevision({ id: published.id, revision: published.revision });
    setShowVariableValidation(false);

    toast.add({
      title: `Published v${published.publishedVersionNumber ?? 1} of “${published.name}”.`,
    });

    return { ok: true } satisfies PublishTemplateResult;
  };

  const handleCopyId = () => {
    if (initialValues.id !== null) {
      void copyTemplateIdToClipboard(initialValues.id, toast);
    }
  };

  const cloneItem = templateCloneTargetItem(initial, synced.isDirty);
  const canClone = canCloneTemplate(initial, organization.role);
  const canRestoreLocked = canRestoreLockedTemplate(initial);

  const handleAddLocale = (locale: RecipientLocale) => {
    setDraft((current) => addTemplateLocaleVariantDraft(current, locale));
    setActiveLocale(locale);
    clearErrors();
  };

  const handleRemoveLocale = (locale: RecipientLocale) => {
    setDraft((current) => removeTemplateLocaleVariantDraft(current, locale));
    mjml.removeLocale(locale);

    if (effectiveActiveLocale === locale) {
      setActiveLocale(defaultLocale);
    }

    if (format === "visual") {
      budget.scheduleMeasure();
    }

    clearErrors();
  };

  const handleSetDefaultLocale = (nextDefault: RecipientLocale) => {
    if (localeVariants.length === 0 && format === "mjml") {
      mjml.renameLocale(defaultLocale, nextDefault);
    }

    setDraft((current) => setTemplateDefaultLocaleDraft(current, nextDefault));
    setActiveLocale(nextDefault);

    if (format === "visual") {
      budget.scheduleMeasure();
    }

    clearErrors();
  };

  const lockedBrandNote = computeLockedBrandNote({
    format,
    lockedRegionCount,
    role: organization.role,
  });

  const localeSwitcher = (
    <LocaleSwitcher
      activeLocale={effectiveActiveLocale}
      defaultLocale={defaultLocale}
      entries={localeView.tabEntries}
      onAddLocale={handleAddLocale}
      onOpenSheet={() => {
        setLanguagesOpenedFromMenu(false);
        setLanguagesOpen(true);
      }}
      onRemoveLocale={handleRemoveLocale}
      onSelectLocale={setActiveLocale}
      onSetDefaultLocale={handleSetDefaultLocale}
      triggerRef={languageSwitcherRef}
    />
  );

  const handleApplyImageToLocale = (
    targetLocale: RecipientLocale,
    targetFormat: "html" | "markdown" | "mjml",
    transform: (latestSource: string) => string
  ) => {
    setDraft((current) =>
      applyTemplateLocaleSourceTransform(
        current,
        targetLocale,
        targetFormat,
        transform
      )
    );
    clearErrors();
  };

  const fallbackWarningWhere = fallbackWarningFor(
    format,
    subject,
    mjmlSource,
    htmlSource,
    markdownSource
  );

  const handleOpenPublish = () => {
    clearErrors();

    if (
      format === "visual" &&
      validateEditableVariables(requiredVariables).size > 0
    ) {
      revealVariableValidation();

      return;
    }

    publishDialog.setOpen(true);
  };

  return (
    <div className="flex min-h-[calc(100dvh-2rem)] w-full flex-col lg:min-h-[calc(100svh-1rem)]">
      <StudioTopBar
        commentsButtonRef={commentsButtonRef}
        commentsOpen={commentsOpen}
        initial={initial}
        isDirty={synced.isDirty}
        lockedRegionCount={lockedRegionCount}
        name={name}
        onChangeName={(value) => {
          setName(value);
          clearErrors();
        }}
        onClone={canClone ? () => cloneDialog.setOpen(true) : undefined}
        onCopyId={handleCopyId}
        onOpenComments={() => {
          setCommentsOpenedFromMenu(false);
          setCommentsOpen((current) => !current);
        }}
        onOpenCommentsFromMenu={() => {
          setCommentsOpenedFromMenu(true);
          setCommentsOpen(true);
        }}
        onOpenLanguages={() => {
          setLanguagesOpenedFromMenu(true);
          setLanguagesOpen(true);
        }}
        onOpenPublish={handleOpenPublish}
        onOpenShare={() => {
          setShareOpenedFromMenu(false);
          shareDialog.setOpen(true);
        }}
        onOpenShareFromMenu={() => {
          setShareOpenedFromMenu(true);
          shareDialog.setOpen(true);
        }}
        onOpenVersions={() => {
          versionsDialog.setOpen(true);
        }}
        onSave={() => {
          void handleSave();
        }}
        openCommentsCount={openCommentsCount}
        publishButtonRef={publishButtonRef}
        savedId={initialValues.id}
        saving={saving}
        shareButtonRef={shareButtonRef}
        versionsButtonRef={versionsButtonRef}
      />

      <InvalidatedApprovalBanner
        className="border-b border-kumo-hairline bg-kumo-base px-6 py-2.5 max-sm:px-4 max-sm:py-3"
        onOpenShare={() => {
          setShareOpenedFromMenu(false);
          shareDialog.setOpen(true);
        }}
        status={proofingStatusQuery.data}
        targetNoun="template"
      />

      <NewTemplateFormatBar
        format={format}
        isNew={initialValues.id === null}
        onSelectFormat={(next) => {
          setFormat(next);

          if (next !== "visual") {
            setVariablesOpen(false);
          }

          clearErrors();
        }}
      />

      <TemplateFallbackBanner where={fallbackWarningWhere} />

      <StudioErrorBanner
        error={activeError}
        lockedError={activeLockedError}
        onReload={() => {
          void handleReloadTemplate();
        }}
        onRestoreLockedRegions={
          canRestoreLocked ? handleRestoreLockedRegions : undefined
        }
        reloading={reloading}
        showReloadAction={showReloadAction}
      />

      {format === "visual" ? (
        <VisualTemplateWorkspace
          activeLocale={effectiveActiveLocale}
          availableLocales={localeView.availableLocales}
          comments={editorComments.comments}
          contentBytes={budget.contentBytes}
          createComment={editorComments.createComment}
          currentUser={editorComments.currentUser}
          deleteComment={editorComments.deleteComment}
          documentValue={documentValue}
          editorRef={editorRef}
          instanceLoading={instanceLoading}
          isDefaultLocale={localeView.isDefaultLocale}
          localeSwitcher={localeSwitcher}
          lockedBrandNote={lockedBrandNote}
          media={media}
          mergeTags={mergeTags}
          mode={mode}
          onChangeDocument={(next) => {
            setDocumentValue(next);
            budget.scheduleMeasure();
            clearErrors();
          }}
          onChangeSubject={(value) => {
            if (effectiveActiveLocale === defaultLocale) {
              setSubject(value);
            } else {
              setDraft((current) => ({
                ...current,
                localeVariants: current.localeVariants.map((variant) =>
                  variant.locale === effectiveActiveLocale
                    ? { ...variant, subject: value }
                    : variant
                ),
              }));
            }

            clearErrors();
          }}
          onChangeVariables={(next) => {
            setRequiredVariables(next);
            clearErrors();
          }}
          onClearError={clearErrors}
          onError={(reason) => setLocalError(reason)}
          onLocaleChange={(next) =>
            setActiveLocale(resolveNextTemplateLocale(next, defaultLocale))
          }
          onMountMeasure={initial === null ? budget.measureNow : undefined}
          onSyncedBlockApplied={(result) => {
            if (initial === null) {
              return;
            }

            const matched = result.updatedTemplates.find(
              (item) => item.id === initial.id
            );

            const currentRevision = expectedRevision ?? initial.revision;

            if (
              matched !== undefined &&
              matched.revision === currentRevision + 1
            ) {
              setPinnedRevision({
                id: initial.id,
                revision: matched.revision,
              });
            }
          }}
          onVariablesOpenChange={setVariablesOpen}
          organization={organization}
          overCap={budget.overCap}
          replyToComment={editorComments.replyToComment}
          requiredVariables={requiredVariables}
          resolveComment={editorComments.resolveComment}
          showVariableValidation={showVariableValidation}
          subject={localeView.effectiveSubject}
          uploadImage={imageUploadsEnabled ? uploadImage : undefined}
          variablesOpen={variablesOpen}
          variableValidationEpoch={variableValidationEpoch}
        />
      ) : (
        <CodeTemplatePane
          activeLocale={effectiveActiveLocale}
          compiledMjmlHtml={mjml.compiledHtml}
          contentBytes={budget.contentBytes}
          format={format}
          htmlSource={localeView.effectiveHtml}
          localeSwitcher={localeSwitcher}
          markdownSource={localeView.effectiveMarkdown}
          mergeTags={mergeTags}
          mjmlError={mjml.error}
          mjmlSource={localeView.effectiveMjml}
          mjmlWarnings={mjml.warnings}
          onApplyImageToLocale={handleApplyImageToLocale}
          onChangeHtml={(value) => {
            if (effectiveActiveLocale === defaultLocale) {
              setHtmlSource(value);
            } else {
              setDraft((current) => ({
                ...current,
                localeVariants: current.localeVariants.map((variant) =>
                  variant.locale === effectiveActiveLocale
                    ? { ...variant, html: value }
                    : variant
                ),
              }));
            }

            clearErrors();
          }}
          onChangeMarkdown={(value) => {
            if (effectiveActiveLocale === defaultLocale) {
              setMarkdownSource(value);
            } else {
              setDraft((current) => ({
                ...current,
                localeVariants: current.localeVariants.map((variant) =>
                  variant.locale === effectiveActiveLocale
                    ? { ...variant, markdown: value }
                    : variant
                ),
              }));
            }

            clearErrors();
          }}
          onChangeMjml={(value) => {
            if (effectiveActiveLocale === defaultLocale) {
              setMjmlSource(value);
            } else {
              setDraft((current) => ({
                ...current,
                localeVariants: current.localeVariants.map((variant) =>
                  variant.locale === effectiveActiveLocale
                    ? { ...variant, mjml: value }
                    : variant
                ),
              }));
            }

            clearErrors();
          }}
          onChangeSubject={(value) => {
            if (effectiveActiveLocale === defaultLocale) {
              setSubject(value);
            } else {
              setDraft((current) => ({
                ...current,
                localeVariants: current.localeVariants.map((variant) =>
                  variant.locale === effectiveActiveLocale
                    ? { ...variant, subject: value }
                    : variant
                ),
              }));
            }

            clearErrors();
          }}
          onChangeVariables={(next) => {
            setRequiredVariables(next);
            clearErrors();
          }}
          organization={organization}
          overCap={budget.overCap}
          publicPagesOrigin={instanceStatus.data?.publicPagesOrigin}
          requiredVariables={requiredVariables}
          showVariableValidation={showVariableValidation}
          subject={localeView.effectiveSubject}
          uploadImage={imageUploadsEnabled ? uploadImage : undefined}
          variableValidationEpoch={variableValidationEpoch}
        />
      )}
      <UnsavedChangesDialog guard={guard} />
      <StudioVersioningDialogs
        expectedRevision={expectedRevision}
        initial={initial}
        isDirty={synced.isDirty}
        onPublish={handlePublish}
        onReload={
          onReload === undefined
            ? undefined
            : () => {
                void handleReloadTemplate();
              }
        }
        onRolledBack={(updated, published) => {
          const restoredDraft = studioDraftFromTemplate(updated);
          setDraft(restoredDraft);
          synced.markSaved(restoredDraft);
          setShowVariableValidation(false);
          setPinnedRevision({ id: updated.id, revision: updated.revision });
          syncRenderedState(updated);
          clearErrors();
          toast.add({
            title: published
              ? `Restored and published v${updated.publishedVersionNumber ?? 1} of “${updated.name}”.`
              : `Restored “${updated.name}” into draft.`,
          });
        }}
        organization={organization}
        publishButtonRef={publishButtonRef}
        publishDialog={publishDialog}
        rollbackDialog={rollbackDialog}
        rollbackTarget={rollbackTarget}
        setRollbackTarget={setRollbackTarget}
        versionsButtonRef={versionsButtonRef}
        versionsDialog={versionsDialog}
      />
      {cloneItem === null ? null : (
        <CloneToOrganizationDialog
          finalFocus={versionsButtonRef}
          item={cloneItem}
          key={cloneDialog.key}
          onExited={cloneDialog.handleExited}
          onOpenChange={cloneDialog.handleOpenChange}
          open={cloneDialog.open}
          sourceOrganization={organization}
        />
      )}
      <TemplateLanguagesSheet
        activeLocale={effectiveActiveLocale}
        defaultLocale={defaultLocale}
        entries={localeView.tabEntries}
        localeVariants={localeVariants}
        onAddLocale={handleAddLocale}
        onOpenChange={(nextOpen) => {
          setLanguagesOpen(nextOpen);

          if (!nextOpen) {
            setLanguagesOpenedFromMenu(false);
          }
        }}
        onRemoveLocale={handleRemoveLocale}
        onSelectLocale={setActiveLocale}
        onSetDefaultLocale={handleSetDefaultLocale}
        open={languagesOpen}
        triggerRef={
          languagesOpenedFromMenu ? versionsButtonRef : languageSwitcherRef
        }
      />
      <TemplateProofingOverlays
        canManageProofing={canManageProofing}
        commentsButtonRef={commentsButtonRef}
        commentsOpen={commentsOpen}
        commentsOpenedFromMenu={commentsOpenedFromMenu}
        isBelowSm={isBelowSm}
        onCommentsOpenChange={setCommentsOpen}
        onShareExited={() => {
          setShareOpenedFromMenu(false);
          shareDialog.handleExited();
        }}
        onShareOpenChange={shareDialog.handleOpenChange}
        organizationId={organization.id}
        proofingStatus={proofingStatusQuery.data}
        proofingTarget={proofingTarget}
        shareButtonRef={shareButtonRef}
        shareDialogKey={shareDialog.key}
        shareOpen={shareDialog.open}
        shareOpenedFromMenu={shareOpenedFromMenu}
        versionsButtonRef={versionsButtonRef}
      />
    </div>
  );
};

/** Creates a new Template in the Visual, MJML, or raw HTML editor. */
export const NewTemplatePage = ({
  organization,
}: {
  readonly organization: Organization;
}) => <TemplateStudio initial={null} organization={organization} />;

/** Edits an existing Template in its Visual, MJML, or raw HTML editor. */
export const EditTemplatePage = ({
  organization,
  templateId,
}: {
  readonly organization: Organization;
  readonly templateId: TemplateId;
}) => {
  const tSending = useT("sending");
  const query = useTemplate(organization.id, templateId);
  const targetKey = `${organization.id}:${templateId}`;
  const [dirtyKey, setDirtyKey] = useState<string | null>(null);
  const isDirty = dirtyKey === targetKey;

  const [lastKnown, setLastKnown] = useState<{
    readonly key: string;
    readonly template: Template;
  } | null>(null);

  const handleDirtyChange = useCallback(
    (dirty: boolean) => {
      setDirtyKey((current) => {
        if (dirty) {
          return targetKey;
        }

        return current === targetKey ? null : current;
      });
    },
    [targetKey]
  );

  const currentLastKnown =
    lastKnown?.key === targetKey ? lastKnown.template : null;

  if (query.data !== undefined && query.data !== null) {
    if (currentLastKnown !== query.data) {
      setLastKnown({ key: targetKey, template: query.data });
    }
  } else if (query.data === null && !isDirty && currentLastKnown !== null) {
    setLastKnown(null);
  }

  let template: Template | null | undefined = query.data;

  if (query.data === null && isDirty && currentLastKnown !== null) {
    template = currentLastKnown;
  } else if (query.data === undefined && isDirty && currentLastKnown !== null) {
    template = currentLastKnown;
  }

  if (template === undefined && loadingFirstTime(query)) {
    return (
      <PageFrame>
        <PageAreaLoading label={tSending("templatesEditorRegionLabel")} />
      </PageFrame>
    );
  }

  if (template === undefined) {
    return (
      <PageFrame>
        <h1 className="sr-only">{tSending("templatesEditorRegionLabel")}</h1>
        <TableRegion bordered label={tSending("templatesEditorRegionLabel")}>
          <LoadFailed
            onRetry={() => query.refetch()}
            retrying={query.isFetching}
            title={tSending("templatesEditorLoadFailedTitle")}
          />
        </TableRegion>
      </PageFrame>
    );
  }

  if (template === null) {
    return (
      <PageFrame>
        <h1 className="sr-only">{tSending("templatesEditorRegionLabel")}</h1>
        <TableRegion bordered label={tSending("templatesEditorRegionLabel")}>
          <EmptyState
            actions={
              <LinkButton href="/templates" variant="primary">
                {tSending("templatesActionBackToTemplates")}
              </LinkButton>
            }
            description={tSending("templatesEditorNotFoundDescription")}
            title={tSending("templatesEditorNotFoundTitle")}
          />
        </TableRegion>
      </PageFrame>
    );
  }

  return (
    <TemplateStudio
      initial={template}
      key={targetKey}
      onDirtyChange={handleDirtyChange}
      onReload={async () => {
        const result = await query.refetch();

        if (result.isError) {
          throw result.error;
        }

        return result.data ?? null;
      }}
      organization={organization}
    />
  );
};
