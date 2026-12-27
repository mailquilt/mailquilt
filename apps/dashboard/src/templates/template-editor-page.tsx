import {
  Banner,
  Breadcrumbs,
  Button,
  InlineCopyText,
  Input,
  LinkButton,
} from "@cloudflare/kumo";
import {
  createEmail,
  isBlocksDocument,
  loadBlocksDocument,
} from "@mailquilt/core";
import type {
  BlocksDocument,
  CheckRule,
  MailquiltChangeEvent,
  MailquiltEditor,
  MailquiltErrorEvent,
  MailquiltStrings,
  MediaLibraryProvider,
} from "@mailquilt/editor";
import "@mailquilt/editor/react";
import {
  campaignHtmlBytes,
  CampaignSubject,
  estimateDeliveredEmailSize,
  GMAIL_CLIP_LIMIT_BYTES,
  lintAppleIntelligenceOpening,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_TEMPLATE_CONTENT_BYTES,
  MAX_TEMPLATE_SOURCE_BYTES,
  MAX_TEMPLATE_TEXT_BYTES,
  renderMarkdownEmailHtml,
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  TemplateDocument,
  TemplateDraft,
  TemplateIdSchema,
  TemplateName,
  templateContentBytes,
  templateDocumentBytes,
} from "@repo/domain";
import type {
  Organization,
  Template,
  TemplateFormat,
  TemplateId,
  TemplateVersionSummary,
} from "@repo/domain";
import { useNavigate } from "@tanstack/react-router";
import { Option, Result, Schema } from "effect";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { matchApiError } from "../api-errors.ts";
import { loadingFirstTime } from "../api.ts";
import { useContactFields } from "../audience/audience-api.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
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
  formatClipKiB,
} from "../campaigns/email-clip-meter.tsx";
import { EmailPreview } from "../campaigns/email-preview.tsx";
import { useSyncedDraft } from "../forms/use-synced-draft.ts";
import { ArrowSquareOutIcon, ClockIcon } from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { useDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import {
  BANNER_SINGLE_ACTION_CLASS,
  NoticeBanner,
} from "../layout/notice-banner.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "../layout/unsaved-changes-guard.tsx";
import { MAX_BELOW_SM_QUERY, useMediaQuery } from "../layout/virtual-list.tsx";
import { InsertContentBlockButton } from "./content-blocks-dialog.tsx";
import {
  isEditorElementDefined,
  loadMailquiltEditor,
} from "./mailquilt-editor.ts";
import {
  buildMergeTagOptions,
  insertTokenAtCursor,
  literalFallbackWarning,
  MergeTagInsertPopover,
} from "./merge-tag-insert.tsx";
import type { MergeTagOption } from "./merge-tag-insert.tsx";
import { compileMjml } from "./mjml.ts";
import { estimatePlainText } from "./plain-text.ts";
import { TemplateStatusLabel } from "./template-status.tsx";
import {
  TemplateVariablesPanel,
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
        className={`font-mono text-xs tabular-nums ${toneClass}`}
        data-over-limit={overLimit ? "true" : undefined}
        title={explanation}
      >
        {`${formatTemplateBudgetKb(bytes)} / ${MAX_TEMPLATE_KB} KB`}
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

const readMode = () => {
  if (typeof document === "undefined") {
    return "light" as const;
  }

  return document.documentElement.dataset.mode === "dark"
    ? ("dark" as const)
    : ("light" as const);
};

const subscribeToMode = (onChange: () => void) => {
  const observer =
    typeof document === "undefined" ? null : new MutationObserver(onChange);

  if (observer !== null) {
    observer.observe(document.documentElement, {
      attributeFilter: ["data-mode"],
      attributes: true,
    });
  }

  return () => observer?.disconnect();
};

const useResolvedMode = () =>
  useSyncExternalStore(subscribeToMode, readMode, () => "light" as const);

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

const initialBlocksDocument = (initial: Template | null) => {
  if (initial === null || initial.format !== "visual") {
    return {
      document: createEmail(),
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

type BuildPayloadResult =
  | {
      readonly ok: true;
      readonly payload: typeof TemplateDraft.Type;
      readonly warnings?: readonly string[];
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly kind: "mjml" | "validation";
    };

const buildTemplatePayload = async ({
  brandKit,
  documentValue,
  editorElement,
  format,
  htmlSource,
  markdownSource,
  mjmlSource,
  name,
  organizationName,
  requiredVariables,
  subject,
}: {
  readonly brandKit: Organization["brandKit"];
  readonly documentValue: BlocksDocument;
  readonly editorElement: MailquiltEditor | null;
  readonly format: TemplateFormat;
  readonly htmlSource: string;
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
      kind: "validation",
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

    const exportedText = editorElement.exportText();
    const renderedHtml = await editorElement.exportHtml();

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
        ok: false,
      } satisfies BuildPayloadResult;
    }

    ({ warnings } = compiled);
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

  const decodedPayload = decodeTemplateDraft(candidate);

  if (Result.isFailure(decodedPayload)) {
    return {
      error: schemaErrorMessage(decodedPayload.failure),
      kind: "validation",
      ok: false,
    } satisfies BuildPayloadResult;
  }

  return {
    ok: true,
    payload: decodedPayload.success,
    warnings,
  } satisfies BuildPayloadResult;
};

const FormatSwitcher = ({
  format,
  locked,
  onChange,
}: {
  readonly format: TemplateFormat;
  readonly locked: boolean;
  readonly onChange: (next: TemplateFormat) => void;
}) => {
  if (locked) {
    return (
      <SquareChip className="h-8 px-2.5 max-sm:h-9 pointer-coarse:h-11 pointer-coarse:text-base">
        {formatLabel(format)}
      </SquareChip>
    );
  }

  return (
    <fieldset
      aria-label="Template editor format"
      className="inline-flex h-8 items-center rounded-md bg-kumo-recessed p-0.5 ring ring-kumo-line max-sm:h-9 pointer-coarse:h-11"
    >
      {(["visual", "markdown", "mjml", "html"] as const).map((option) => (
        <button
          aria-pressed={format === option}
          className={`mq-press h-full cursor-pointer rounded px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-kumo-focus pointer-coarse:text-base ${
            format === option
              ? "bg-kumo-base text-kumo-strong shadow-xs"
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
};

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
  element: HTMLTextAreaElement | null,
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
  element: HTMLTextAreaElement | null,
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

const MjmlWarningsBanner = ({
  warnings,
}: {
  readonly warnings: readonly string[];
}) => {
  const title =
    warnings.length === 1
      ? "MJML compiled with 1 warning"
      : `MJML compiled with ${warnings.length} warnings`;

  return (
    <output className="mb-4 block">
      <Banner
        description={
          <div className="flex flex-col gap-1">
            <p className="text-xs leading-snug">
              Preview and save still work, though some email clients may render
              unexpectedly.
            </p>
            <ul className="list-disc pl-4 text-xs leading-snug">
              {warnings.map((warning, index) => (
                <li className="mq-inline-mono" key={`${index}:${warning}`}>
                  {warning}
                </li>
              ))}
            </ul>
          </div>
        }
        title={title}
        variant="alert"
      />
    </output>
  );
};

const CodeTemplateAdvisoryNotices = ({
  format,
  html,
  mjmlError,
  organization,
  publicPagesOrigin,
}: {
  readonly format: "html" | "markdown" | "mjml";
  readonly html: string;
  readonly mjmlError: string | null;
  readonly organization: Organization;
  readonly publicPagesOrigin?: string | null;
}) => {
  if (format === "mjml" && mjmlError !== null) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2">
      <EmailClipMeter
        html={html}
        organization={organization}
        publicPagesOrigin={publicPagesOrigin}
        trackClicks
        trackOpens
      />
      <AppleLintNotice html={html} />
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
    return { activeSource: mjmlSource, sourceLabel: "MJML source" };
  }

  if (format === "markdown") {
    return { activeSource: markdownSource, sourceLabel: "Markdown source" };
  }

  return { activeSource: htmlSource, sourceLabel: "HTML source" };
};

const CodeTemplatePane = ({
  compiledMjmlHtml,
  format,
  htmlSource,
  markdownSource,
  mergeTags,
  mjmlError,
  mjmlSource,
  mjmlWarnings,
  onChangeHtml,
  onChangeMarkdown,
  onChangeMjml,
  organization,
  publicPagesOrigin,
  subject,
  uploadImage,
}: {
  readonly compiledMjmlHtml: string;
  readonly format: "html" | "markdown" | "mjml";
  readonly htmlSource: string;
  readonly markdownSource: string;
  readonly mergeTags: readonly MergeTagOption[];
  readonly mjmlError: string | null;
  readonly mjmlSource: string;
  readonly mjmlWarnings: readonly string[];
  readonly onChangeHtml: (value: string) => void;
  readonly onChangeMarkdown: (value: string) => void;
  readonly onChangeMjml: (value: string) => void;
  readonly organization: Organization;
  readonly publicPagesOrigin?: string | null;
  readonly subject: string;
  readonly uploadImage:
    | ((
        file: File,
        options: { readonly signal: AbortSignal }
      ) => Promise<{ readonly url: string }>)
    | undefined;
}) => {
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

  const { activeSource, sourceLabel } = resolveCodeSourceMeta(
    format,
    htmlSource,
    markdownSource,
    mjmlSource
  );

  const activeSourceRef = useRef(activeSource);
  const formatRef = useRef(format);
  const picker = useContactPicker(organization.id);
  const chosenContact = picker.selectedContact;

  useEffect(() => {
    if (formatRef.current !== format) {
      hasTextareaFocusedRef.current = false;
    }

    activeSourceRef.current = activeSource;
    formatRef.current = format;
  }, [activeSource, format]);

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

    return showFooter ? appendPreviewFooter(merged, organization) : merged;
  }, [clientContext, organization, rawPreviewHtml, showFooter]);

  const previewSubject = useMemo(
    () => renderMergeTagsSubject(debouncedSubject, clientContext),
    [clientContext, debouncedSubject]
  );

  const plainText = useMemo(
    () => (previewFormat === "text" ? estimatePlainText(previewHtml) : ""),
    [previewFormat, previewHtml]
  );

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

      const targetFormat = formatRef.current;
      const snippet = imageMarkupForFormat(targetFormat, url);
      const element = codeTextareaRef.current;

      const { nextCursor, value } = insertTokenAtCursor(
        activeSourceRef.current,
        snippet,
        element,
        hasTextareaFocusedRef.current
      );

      if (targetFormat === "mjml") {
        onChangeMjml(value);
      } else if (targetFormat === "markdown") {
        onChangeMarkdown(value);
      } else {
        onChangeHtml(value);
      }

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

  const mobile = previewFormat === "html" && viewport === "mobile";

  return (
    <div className="flex flex-1 flex-col px-5 py-4">
      {format === "mjml" && mjmlError !== null ? (
        <div className="mb-4">
          <Banner
            description={mjmlError}
            role="alert"
            title="MJML didn’t compile"
            variant="error"
          />
        </div>
      ) : null}
      {format === "mjml" && mjmlError === null && mjmlWarnings.length > 0 ? (
        <MjmlWarningsBanner warnings={mjmlWarnings} />
      ) : null}
      {uploadError === null ? null : (
        <div className="mb-4">
          <Banner
            description={uploadError}
            role="alert"
            title="Image upload failed"
            variant="error"
          />
        </div>
      )}
      <div className="grid flex-1 grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="flex min-h-0 flex-col gap-2">
          <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
            <label
              className="text-sm font-medium text-kumo-strong"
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
                    aria-label={`Upload image into ${sourceLabel}`}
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
                defaultFormat={format === "markdown" ? "markdown" : "html"}
                onInsert={(_block, snippet) =>
                  handleInsertBlockSnippet(snippet)
                }
                organizationId={organization.id}
                targetFormat={format}
              />
              <MergeTagInsertPopover
                currentValue={activeSource}
                key={format}
                onInsert={handleSourceChange}
                tags={mergeTags}
                targetLabel={sourceLabel}
                targetRef={codeTextareaRef}
                triggerClassName="max-sm:h-9 pointer-coarse:h-11 pointer-coarse:text-base"
              />
            </div>
          </div>
          <textarea
            className="min-h-[260px] w-full flex-1 resize-y rounded-lg border border-kumo-line bg-kumo-recessed p-3.5 font-mono text-sm leading-6 text-kumo-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus max-sm:text-lg lg:min-h-[480px] pointer-coarse:text-lg"
            id="template-code-source"
            onChange={(event) => handleSourceChange(event.target.value)}
            onFocus={() => {
              hasTextareaFocusedRef.current = true;
            }}
            ref={codeTextareaRef}
            spellCheck={false}
            value={activeSource}
          />
          <CodeTemplateAdvisoryNotices
            format={format}
            html={rawPreviewHtml}
            mjmlError={mjmlError}
            organization={organization}
            publicPagesOrigin={publicPagesOrigin}
          />
        </div>
        <div className="flex min-h-0 flex-col gap-2">
          <div className="flex min-h-8 items-center justify-between gap-2">
            <span className="text-sm font-medium text-kumo-strong">
              {previewFormat === "html"
                ? "Live preview (sandboxed)"
                : "Live plain text (estimated)"}
            </span>
            <button
              aria-pressed={showFooter}
              className={`mq-press h-8 cursor-pointer rounded-md px-2.5 text-xs font-medium ring focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-kumo-focus max-sm:h-9 pointer-coarse:h-11 pointer-coarse:text-base ${
                showFooter
                  ? "bg-(--mq-block-ink) text-kumo-inverse ring-(--mq-block-ink)"
                  : "bg-kumo-control text-kumo-subtle ring-kumo-line hover:text-kumo-strong"
              }`}
              onClick={() => setShowFooter((current) => !current)}
              type="button"
            >
              Show footer
            </button>
          </div>
          <div className="flex min-h-[320px] flex-1 flex-col overflow-hidden rounded-lg border border-kumo-line bg-kumo-base lg:min-h-[480px]">
            <PreviewToolbar
              format={previewFormat}
              onFormat={setPreviewFormat}
              onTheme={setPreviewTheme}
              onViewport={setViewport}
              picker={picker}
              theme={previewTheme}
              viewport={viewport}
            />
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
                  from={{ email: "news@example.com", name: organization.name }}
                  subject={previewSubject}
                />
                {previewFormat === "html" ? (
                  <EmailPreview
                    bare
                    className="min-h-[320px] flex-1 lg:min-h-[480px]"
                    dark={previewTheme === "dark"}
                    html={previewHtml}
                  />
                ) : (
                  <pre className="min-h-[320px] flex-1 overflow-auto px-5 py-4 font-sans text-sm leading-6 whitespace-pre-wrap text-inherit lg:min-h-[480px]">
                    {plainText === "" ? "No plain-text content." : plainText}
                  </pre>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

const MailquiltEditorSurface = ({
  documentValue,
  editorRef,
  instanceLoading,
  media,
  mergeTags,
  mode,
  onChangeDocument,
  onClearError,
  onError,
  onMountMeasure,
  organizationName,
  subject,
  uploadImage,
}: {
  readonly documentValue: BlocksDocument;
  readonly editorRef: React.RefObject<MailquiltEditor | null>;
  readonly instanceLoading: boolean;
  readonly media: MediaLibraryProvider;
  readonly mergeTags: readonly MergeTagOption[];
  readonly mode: "light" | "dark";
  readonly onChangeDocument: (doc: BlocksDocument) => void;
  readonly onClearError: () => void;
  readonly onError: (reason: string) => void;
  readonly onMountMeasure: (() => void) | undefined;
  readonly organizationName: string;
  readonly subject: string;
  readonly uploadImage:
    | ((
        file: File,
        options: { readonly signal: AbortSignal }
      ) => Promise<{ readonly url: string }>)
    | undefined;
}) => {
  const [loaded, setLoaded] = useState(isEditorElementDefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const localRef = useRef<MailquiltEditor | null>(null);
  const onChangeRef = useRef(onChangeDocument);
  const onErrorRef = useRef(onError);
  const onMountMeasureRef = useRef(onMountMeasure);

  useEffect(() => {
    onChangeRef.current = onChangeDocument;
  }, [onChangeDocument]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    onMountMeasureRef.current = onMountMeasure;
  }, [onMountMeasure]);

  useEffect(() => {
    if (loaded || loadError !== null) {
      return;
    }

    let cancelled = false;

    const load = async () => {
      try {
        await loadMailquiltEditor();

        if (!cancelled) {
          setLoaded(true);
        }
      } catch (error) {
        if (cancelled) {
          return;
        }

        const reason = error instanceof Error ? error.message : String(error);
        const message = `The visual editor couldn’t load: ${reason}`;
        setLoadError(message);
      }
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [loadError, loaded]);

  const setEditorNode = useCallback(
    (node: MailquiltEditor | null) => {
      localRef.current = node;
      editorRef.current = node;
      setMounted(node !== null);
    },
    [editorRef]
  );

  // WARNING: attach mq-error before assigning value so initial load refusals are never missed.
  useLayoutEffect(() => {
    const node = localRef.current;

    if (!mounted || node === null) {
      return;
    }

    const handleChange = (event: MailquiltChangeEvent) => {
      if (isBlocksDocument(event.detail.document)) {
        onChangeRef.current(event.detail.document);
      }
    };

    const handleError = (event: MailquiltErrorEvent) => {
      onErrorRef.current(event.detail.reason);
    };

    node.addEventListener("mq-change", handleChange);
    node.addEventListener("mq-error", handleError);

    return () => {
      node.removeEventListener("mq-change", handleChange);
      node.removeEventListener("mq-error", handleError);
    };
  }, [mounted]);

  useLayoutEffect(() => {
    const node = localRef.current;

    if (mounted && node !== null) {
      node.value = documentValue;
    }
  }, [documentValue, mounted]);

  useEffect(() => {
    if (mounted) {
      onMountMeasureRef.current?.();
    }
  }, [mounted]);

  if (loadError !== null) {
    return (
      <div className="flex min-h-[600px] flex-1 items-center justify-center px-5 py-4">
        <LoadFailed
          description={loadError}
          onRetry={() => {
            onClearError();
            setLoadError(null);
          }}
          retrying={false}
          title="The visual editor didn’t load"
        />
      </div>
    );
  }

  if (!loaded || instanceLoading) {
    return (
      <output
        aria-label="Loading visual editor"
        className="flex min-h-[600px] flex-1 flex-col items-center justify-center gap-2 px-5 py-4"
      >
        <PatchLoader />
        <span className="text-sm text-kumo-subtle">Loading visual editor…</span>
      </output>
    );
  }

  return (
    <mailquilt-editor
      checkRules={TEMPLATE_CHECK_RULES}
      chrome="docked"
      className="block min-h-[600px] w-full flex-1"
      media={media}
      mergeTagSyntax="liquid"
      mergeTags={mergeTags}
      ref={setEditorNode}
      sender={organizationName}
      strings={EDITOR_STRINGS}
      subject={subject === "" ? undefined : subject}
      theme={mode}
      uploadImage={uploadImage}
    />
  );
};

const VisualTemplatePane = ({
  documentValue,
  editorRef,
  instanceLoading,
  media,
  mergeTags,
  mode,
  onChangeDocument,
  onClearError,
  onError,
  onMountMeasure,
  organizationName,
  subject,
  uploadImage,
}: {
  readonly documentValue: BlocksDocument;
  readonly editorRef: React.RefObject<MailquiltEditor | null>;
  readonly instanceLoading: boolean;
  readonly media: MediaLibraryProvider;
  readonly mergeTags: readonly MergeTagOption[];
  readonly mode: "light" | "dark";
  readonly onChangeDocument: (doc: BlocksDocument) => void;
  readonly onClearError: () => void;
  readonly onError: (reason: string) => void;
  readonly onMountMeasure: (() => void) | undefined;
  readonly organizationName: string;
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
        documentValue={documentValue}
        editorRef={editorRef}
        instanceLoading={instanceLoading}
        media={media}
        mergeTags={mergeTags}
        mode={mode}
        onChangeDocument={onChangeDocument}
        onClearError={onClearError}
        onError={onError}
        onMountMeasure={onMountMeasure}
        organizationName={organizationName}
        subject={subject}
        uploadImage={uploadImage}
      />
    </div>
  </div>
);

const useMjmlCompiler = (
  format: TemplateFormat,
  mjmlSource: string,
  initialHtml: string
) => {
  const [compiledHtml, setCompiledHtml] = useState(initialHtml);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<readonly string[]>([]);
  const initialSourceRef = useRef(mjmlSource);
  const hasInitialHtmlRef = useRef(initialHtml !== "");

  useEffect(() => {
    if (format !== "mjml") {
      return;
    }

    if (hasInitialHtmlRef.current && mjmlSource === initialSourceRef.current) {
      return;
    }

    hasInitialHtmlRef.current = false;

    let cancelled = false;

    const run = async () => {
      const result = await compileMjml(mjmlSource);

      if (cancelled) {
        return;
      }

      if (result.ok) {
        setCompiledHtml(result.html);
        setWarnings(result.warnings);
        setError(null);
      } else {
        setError(result.error);
        setWarnings([]);
      }
    };

    const timer = setTimeout(() => {
      void run();
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [format, mjmlSource]);

  return {
    compiledHtml,
    error,
    setCompiledHtml,
    setError,
    setWarnings,
    warnings,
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
  contentBytes,
  format,
  initial,
  isDirty,
  mergeTags,
  mjmlHasError,
  name,
  onChangeFormat,
  onChangeName,
  onChangeSubject,
  onOpenPublish,
  onOpenVersions,
  onSave,
  onToggleVariables,
  overCap,
  publishButtonRef,
  savedId,
  saving,
  subject,
  variableCount,
  variablesOpen,
  versionsButtonRef,
}: {
  readonly contentBytes: number;
  readonly format: TemplateFormat;
  readonly initial: Template | null;
  readonly isDirty: boolean;
  readonly mergeTags: readonly MergeTagOption[];
  readonly mjmlHasError: boolean;
  readonly name: string;
  readonly onChangeFormat: (next: TemplateFormat) => void;
  readonly onChangeName: (value: string) => void;
  readonly onChangeSubject: (value: string) => void;
  readonly onOpenPublish: () => void;
  readonly onOpenVersions: () => void;
  readonly onSave: () => void;
  readonly onToggleVariables: () => void;
  readonly overCap: boolean;
  readonly publishButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly savedId: TemplateId | null;
  readonly saving: boolean;
  readonly subject: string;
  readonly variableCount: number;
  readonly variablesOpen: boolean;
  readonly versionsButtonRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  const subjectInputRef = useRef<HTMLInputElement | null>(null);
  const isMobile = useMediaQuery(MAX_BELOW_SM_QUERY, false);

  const copyIdButton =
    savedId === null ? null : (
      <InlineCopyText
        className="h-8 shrink-0 rounded-md bg-kumo-control px-2.5 text-xs font-medium text-kumo-strong ring-1 ring-kumo-line hover:bg-kumo-tint max-sm:h-9 pointer-coarse:h-11 pointer-coarse:text-base [&_svg]:opacity-100 pointer-coarse:[&>span]:text-base"
        labels={{
          copied: "Copied",
          copyAction: `Copy template ID ${savedId}`,
        }}
        size="xs"
        title={savedId}
        value={savedId}
        variant="secondary"
      >
        Copy ID
      </InlineCopyText>
    );

  return (
    <div className="border-b border-kumo-line bg-kumo-base">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 lg:flex-nowrap">
        <h1 className="sr-only">
          {savedId === null
            ? "New template"
            : `Edit template${name.trim() === "" ? "" : `: ${name.trim()}`}`}
        </h1>
        <Breadcrumbs
          className="mq-crumbs order-1 min-w-0 max-sm:flex-1 sm:shrink-0"
          size="sm"
        >
          <Breadcrumbs.Link href="/templates">Templates</Breadcrumbs.Link>
          <Breadcrumbs.Separator />
          <Breadcrumbs.Current>
            {savedId === null ? "New template" : name.trim() || "Template"}
          </Breadcrumbs.Current>
        </Breadcrumbs>
        <div className="order-3 flex w-full min-w-0 items-center sm:order-2 sm:w-auto sm:max-w-sm sm:flex-1">
          <label className="sr-only" htmlFor="template-name">
            Name
          </label>
          <Input
            aria-label="Template name"
            className="h-8 w-full min-w-0 font-medium max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
            id="template-name"
            onValueChange={onChangeName}
            placeholder="Template name"
            size="sm"
            value={name}
          />
        </div>
        <div className="order-2 ml-auto flex shrink-0 items-center gap-2 sm:order-3">
          {isMobile ? null : copyIdButton}
          <BusyButton
            busy={saving}
            busyLabel="Saving…"
            className="h-8 shrink-0 max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
            onClick={onSave}
            size="sm"
            type="button"
            variant={savedId === null || isDirty ? "primary" : "secondary"}
          >
            Save template
          </BusyButton>
          {savedId === null ? null : (
            <Button
              className="h-8 shrink-0 max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
              disabled={saving}
              onClick={onOpenPublish}
              ref={publishButtonRef}
              size="sm"
              type="button"
              variant={isDirty ? "secondary" : "primary"}
            >
              Publish
            </Button>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-2 border-t border-kumo-hairline bg-kumo-recessed/40 px-4 py-2">
        <div className="flex flex-col gap-2 xl:flex-row xl:flex-wrap xl:items-center xl:gap-x-3 xl:gap-y-2">
          <div className="flex min-w-0 flex-1 items-center gap-2 xl:min-w-[20rem]">
            <label
              className="sr-only sm:not-sr-only sm:shrink-0 sm:text-sm sm:font-medium sm:text-kumo-strong"
              htmlFor="template-subject"
            >
              Subject
            </label>
            <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:max-w-lg sm:min-w-[14rem]">
              <Input
                aria-label="Default subject (optional)"
                className="h-8 w-full min-w-0 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                id="template-subject"
                onValueChange={onChangeSubject}
                placeholder="Default subject (optional)"
                ref={subjectInputRef}
                size="sm"
                value={subject}
              />
              <MergeTagInsertPopover
                currentValue={subject}
                onInsert={onChangeSubject}
                tags={mergeTags}
                targetLabel="subject"
                targetRef={subjectInputRef}
                triggerClassName="max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-start sm:gap-2.5 xl:ml-auto">
            <div className="flex flex-wrap items-center gap-2.5">
              {initial === null ? null : (
                <TemplateStatusLabel compact template={initial} />
              )}
              <a
                className="inline-flex min-h-8 items-center gap-1 py-1 text-xs font-medium whitespace-nowrap text-kumo-strong underline underline-offset-2 hover:text-kumo-default focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus max-sm:min-h-9"
                href="https://mailquilt.com/docs/guides/templates-merge-tags-and-campaigns"
                rel="noopener noreferrer"
                target="_blank"
              >
                Read the guide
                <ArrowSquareOutIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0"
                />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
              <TemplateBudgetIndicator
                bytes={contentBytes}
                format={format}
                mjmlHasError={mjmlHasError}
                overCap={overCap}
              />
              <FormatSwitcher
                format={format}
                locked={savedId !== null}
                onChange={onChangeFormat}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                aria-expanded={variablesOpen}
                className="h-8 shrink-0 max-sm:h-9 pointer-coarse:h-11 pointer-coarse:text-base"
                onClick={onToggleVariables}
                size="sm"
                type="button"
                variant="secondary"
              >
                {variableCount > 0
                  ? `Variables (${variableCount})`
                  : "Variables"}
              </Button>
              {savedId === null ? null : (
                <>
                  <Button
                    className="h-8 shrink-0 max-sm:h-9 pointer-coarse:h-11 pointer-coarse:text-base"
                    icon={ClockIcon}
                    onClick={onOpenVersions}
                    ref={versionsButtonRef}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Versions
                  </Button>
                  {isMobile ? copyIdButton : null}
                  <LinkButton
                    className="h-8 shrink-0 max-sm:h-9 pointer-coarse:h-11 pointer-coarse:text-base"
                    href={`/campaigns/new?templateId=${savedId}`}
                    size="sm"
                    variant="secondary"
                  >
                    Use in campaign
                  </LinkButton>
                </>
              )}
            </div>
          </div>
        </div>
        {savedId === null ? (
          <p className="text-xs leading-snug text-kumo-subtle">
            {formatTradeoffNote(format)}
          </p>
        ) : null}
      </div>
    </div>
  );
};

const exportVisualSnapshot = async (node: MailquiltEditor) => {
  try {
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

      const snapshot = await exportVisualSnapshot(node);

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
  payload,
  setVisualRendered,
  warnings,
}: {
  readonly format: TemplateFormat;
  readonly mjml: ReturnType<typeof useMjmlCompiler>;
  readonly payload: typeof TemplateDraft.Type;
  readonly setVisualRendered: (rendered: {
    readonly html: string;
    readonly text: string;
  }) => void;
  readonly warnings?: readonly string[];
}) => {
  if (format === "mjml") {
    mjml.setCompiledHtml(payload.html ?? "");
    mjml.setWarnings(warnings ?? []);
    mjml.setError(null);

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
  readonly documentValue: BlocksDocument;
  readonly format: TemplateFormat;
  readonly htmlSource: string;
  readonly markdownSource: string;
  readonly mjmlSource: string;
  readonly name: string;
  readonly requiredVariables: readonly EditableTemplateVariable[];
  readonly subject: string;
}

const templateStudioSnapshot = (values: TemplateStudioDraft) =>
  JSON.stringify([
    values.format,
    values.name,
    values.subject,
    values.format === "visual" ? values.documentValue : null,
    values.format === "html" ? values.htmlSource : null,
    values.format === "mjml" ? values.mjmlSource : null,
    values.format === "markdown" ? values.markdownSource : null,
    values.requiredVariables.map((item) => [
      item.key,
      item.type,
      item.required,
      item.description,
    ]),
  ]);

const sameTemplateStudioDraft = (
  left: TemplateStudioDraft,
  right: TemplateStudioDraft
) => templateStudioSnapshot(left) === templateStudioSnapshot(right);

const studioDraftFromTemplate = (template: Template) => {
  const loadedDoc = initialBlocksDocument(template);
  const sources = initialSourcesFor(template);

  return {
    documentValue: loadedDoc.ok ? loadedDoc.document : createEmail(),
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
  onReload,
  reloading,
  showReloadAction,
}: {
  readonly error: string | null;
  readonly onReload: () => void;
  readonly reloading: boolean;
  readonly showReloadAction: boolean;
}) => {
  if (error === null) {
    return null;
  }

  return (
    <div className="border-b border-kumo-line px-4 py-3">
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
    readonly revision: number | null;
  }>(() => ({
    id: initial?.id ?? null,
    revision: initial?.revision ?? null,
  }));

  const serverId = initial?.id ?? null;
  const serverRevision = initial?.revision ?? null;

  let baseRevision = pinnedRevision.revision;

  if (pinnedRevision.id !== serverId) {
    baseRevision = serverRevision;
    setPinnedRevision({ id: serverId, revision: serverRevision });
  } else if (!isDirty && pinnedRevision.revision !== serverRevision) {
    baseRevision = serverRevision;
    setPinnedRevision({ id: serverId, revision: serverRevision });
  }

  const expectedRevision =
    initial === null ? undefined : (baseRevision ?? initial.revision);

  return { expectedRevision, setPinnedRevision };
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
  const [variablesOpen, setVariablesOpen] = useState(false);

  const [rollbackTarget, setRollbackTarget] =
    useState<TemplateVersionSummary | null>(null);

  const initialDoc = useMemo(() => initialBlocksDocument(initial), [initial]);

  const initialRequiredVariables = useMemo(
    () => toEditableVariables(initial?.requiredVariables),
    [initial?.requiredVariables]
  );

  const sourceDraft = useMemo<TemplateStudioDraft>(
    () => ({
      documentValue: initialDoc.ok ? initialDoc.document : createEmail(),
      format: initialValues.format,
      htmlSource: initialSources.html,
      markdownSource: initialSources.markdown,
      mjmlSource: initialSources.mjml,
      name: initialValues.name,
      requiredVariables: initialRequiredVariables,
      subject: initialValues.subject,
    }),
    [
      initialDoc,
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
    documentValue,
    format,
    htmlSource,
    markdownSource,
    mjmlSource,
    name,
    requiredVariables,
    subject,
  } = synced.draft;

  const { setDraft } = synced;

  const setName = (next: string) =>
    setDraft((current) => ({ ...current, name: next }));

  const setSubject = (next: string) =>
    setDraft((current) => ({ ...current, subject: next }));

  const setFormat = (next: TemplateFormat) =>
    setDraft((current) => ({ ...current, format: next }));

  const setDocumentValue = (next: BlocksDocument) =>
    setDraft((current) => ({ ...current, documentValue: next }));

  const setHtmlSource = (next: string) =>
    setDraft((current) => ({ ...current, htmlSource: next }));

  const setMarkdownSource = (next: string) =>
    setDraft((current) => ({ ...current, markdownSource: next }));

  const setMjmlSource = (next: string) =>
    setDraft((current) => ({ ...current, mjmlSource: next }));

  const setRequiredVariables = (next: readonly EditableTemplateVariable[]) =>
    setDraft((current) => ({ ...current, requiredVariables: next }));

  const mjml = useMjmlCompiler(format, mjmlSource, initialSources.compiledHtml);

  const [localError, setLocalError] = useState<string | null>(null);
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
    htmlSource,
    initial,
    isDirty: synced.isDirty,
    markdownSource,
    mjmlError: mjml.error,
    mjmlHtml: mjml.compiledHtml,
    mjmlSource,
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

  const saving =
    exporting || createTemplate.isPending || updateTemplate.isPending;

  const activeFailure =
    initial === null ? createTemplate.error : updateTemplate.error;

  const activeError = localError ?? saveErrorMessage(activeFailure);

  const showReloadAction =
    onReload !== undefined && isTemplateRevisionConflict(activeFailure);

  const clearErrors = () => {
    setLocalError(null);

    if (!createTemplate.isPending) {
      createTemplate.reset();
    }

    if (!updateTemplate.isPending) {
      updateTemplate.reset();
    }
  };

  const syncRenderedState = (target: Template) => {
    if (target.format === "mjml") {
      mjml.setCompiledHtml(target.html);
      mjml.setWarnings([]);
      mjml.setError(null);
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
        clearErrors();
      } else {
        const freshDraft = studioDraftFromTemplate(fresh);
        synced.markSaved(freshDraft);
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

  const handleSave = async () => {
    if (saving) {
      return;
    }

    setLocalError(null);
    setExporting(true);

    try {
      const submittedDraft = synced.draft;

      const built = await buildTemplatePayload({
        brandKit: organization.brandKit,
        documentValue,
        editorElement: editorRef.current,
        format,
        htmlSource,
        markdownSource,
        mjmlSource,
        name,
        organizationName: organization.name,
        requiredVariables,
        subject,
      });

      if (!built.ok) {
        if (built.kind === "mjml") {
          mjml.setError(built.error);
          mjml.setWarnings([]);
        }

        setLocalError(built.error);
        setExporting(false);

        return;
      }

      applyBuiltPreview({
        format,
        mjml,
        payload: built.payload,
        setVisualRendered: budget.setVisualRendered,
        warnings: built.warnings,
      });

      if (initial === null) {
        const created = await createTemplate.mutateAsync(built.payload);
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

        if (sameTemplateStudioDraft(latestDraftRef.current, submittedDraft)) {
          synced.markSaved(submittedDraft);
        }

        setExporting(false);
        toast.add({ title: `Saved “${updated.name}”.` });
      }
    } catch (error) {
      setExporting(false);
      setLocalError(saveErrorMessage(error instanceof Error ? error : null));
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
        brandKit: organization.brandKit,
        documentValue,
        editorElement: editorRef.current,
        format,
        htmlSource,
        markdownSource,
        mjmlSource,
        name,
        organizationName: organization.name,
        requiredVariables,
        subject,
      });

      if (!built.ok) {
        if (built.kind === "mjml") {
          mjml.setError(built.error);
          mjml.setWarnings([]);
        }

        return {
          message: built.error,
          ok: false,
        } satisfies PublishTemplateResult;
      }

      applyBuiltPreview({
        format,
        mjml,
        payload: built.payload,
        setVisualRendered: budget.setVisualRendered,
        warnings: built.warnings,
      });

      const saved = await updateTemplate.mutateAsync({
        ...built.payload,
        expectedRevision: publishRevision,
      });

      setPinnedRevision({ id: saved.id, revision: saved.revision });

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

    toast.add({
      title: `Published v${published.publishedVersionNumber ?? 1} of “${published.name}”.`,
    });

    return { ok: true } satisfies PublishTemplateResult;
  };

  const fallbackWarningWhere = fallbackWarningFor(
    format,
    subject,
    mjmlSource,
    htmlSource,
    markdownSource
  );

  return (
    <div className="flex min-h-[calc(100dvh-2rem)] w-full flex-col lg:min-h-[calc(100svh-1rem)]">
      <StudioTopBar
        contentBytes={budget.contentBytes}
        format={format}
        initial={initial}
        isDirty={synced.isDirty}
        mergeTags={mergeTags}
        mjmlHasError={format === "mjml" && mjml.error !== null}
        name={name}
        onChangeFormat={(next) => {
          setFormat(next);
          clearErrors();
        }}
        onChangeName={(value) => {
          setName(value);
          clearErrors();
        }}
        onChangeSubject={(value) => {
          setSubject(value);
          clearErrors();
        }}
        onOpenPublish={() => {
          clearErrors();
          publishDialog.setOpen(true);
        }}
        onOpenVersions={() => {
          versionsDialog.setOpen(true);
        }}
        onSave={() => {
          void handleSave();
        }}
        onToggleVariables={() => setVariablesOpen((current) => !current)}
        overCap={budget.overCap}
        publishButtonRef={publishButtonRef}
        savedId={initialValues.id}
        saving={saving}
        subject={subject}
        variableCount={requiredVariables.length}
        variablesOpen={variablesOpen}
        versionsButtonRef={versionsButtonRef}
      />

      {variablesOpen ? (
        <TemplateVariablesPanel
          onChange={(next) => {
            setRequiredVariables(next);
            clearErrors();
          }}
          variables={requiredVariables}
        />
      ) : null}

      {fallbackWarningWhere === null ? null : (
        <output className="block border-b border-kumo-line px-4 py-3">
          <Banner
            description={`Your ${fallbackWarningWhere} still contains default: 'fallback'. Replace 'fallback' with real text so recipients without that field don’t see the placeholder word.`}
            title="Replace placeholder fallback text before sending"
            variant="alert"
          />
        </output>
      )}

      <StudioErrorBanner
        error={activeError}
        onReload={() => {
          void handleReloadTemplate();
        }}
        reloading={reloading}
        showReloadAction={showReloadAction}
      />

      {format === "visual" ? (
        <VisualTemplatePane
          documentValue={documentValue}
          editorRef={editorRef}
          instanceLoading={instanceLoading}
          media={media}
          mergeTags={mergeTags}
          mode={mode}
          onChangeDocument={(next) => {
            setDocumentValue(next);
            budget.scheduleMeasure();
            clearErrors();
          }}
          onClearError={clearErrors}
          onError={(reason) => setLocalError(reason)}
          onMountMeasure={initial === null ? budget.measureNow : undefined}
          organizationName={organization.name}
          subject={subject}
          uploadImage={imageUploadsEnabled ? uploadImage : undefined}
        />
      ) : (
        <CodeTemplatePane
          compiledMjmlHtml={mjml.compiledHtml}
          format={format}
          htmlSource={htmlSource}
          markdownSource={markdownSource}
          mergeTags={mergeTags}
          mjmlError={mjml.error}
          mjmlSource={mjmlSource}
          mjmlWarnings={mjml.warnings}
          onChangeHtml={(value) => {
            setHtmlSource(value);
            clearErrors();
          }}
          onChangeMarkdown={(value) => {
            setMarkdownSource(value);
            clearErrors();
          }}
          onChangeMjml={(value) => {
            setMjmlSource(value);
            clearErrors();
          }}
          organization={organization}
          publicPagesOrigin={instanceStatus.data?.publicPagesOrigin}
          subject={subject}
          uploadImage={imageUploadsEnabled ? uploadImage : undefined}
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
        <PageAreaLoading label="Template" />
      </PageFrame>
    );
  }

  if (template === undefined) {
    return (
      <PageFrame>
        <h1 className="sr-only">Template</h1>
        <TableRegion bordered label="Template">
          <LoadFailed
            onRetry={() => query.refetch()}
            retrying={query.isFetching}
            title="This template didn’t load"
          />
        </TableRegion>
      </PageFrame>
    );
  }

  if (template === null) {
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
            description="It may have been deleted."
            title="Template not found"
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
