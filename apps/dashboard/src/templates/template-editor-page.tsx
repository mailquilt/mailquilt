import {
  Badge,
  Banner,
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
import type {
  ContactField,
  Organization,
  Template,
  TemplateDraft,
  TemplateFormat,
  TemplateId,
} from "@repo/domain";
import {
  CampaignSubject,
  MAX_TEMPLATE_CONTENT_BYTES,
  renderMergeTagsHtml,
  TemplateDocument,
  TemplateIdSchema,
  TemplateName,
  templateContentBytes,
} from "@repo/domain";
import { useNavigate } from "@tanstack/react-router";
import { Option, Schema } from "effect";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { matchApiError } from "../api-errors.ts";
import { loadingFirstTime } from "../api.ts";
import { useContactFields } from "../audience/audience-api.ts";
import { useContactPicker } from "../campaigns/campaign-contact-picker.ts";
import { PreviewToolbar } from "../campaigns/campaign-preview.tsx";
import type {
  PreviewTheme,
  PreviewViewport,
} from "../campaigns/campaign-preview.tsx";
import { EmailPreview } from "../campaigns/email-preview.tsx";
import { ArrowSquareOutIcon } from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { BusyButton } from "../layout/busy-button.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "../layout/unsaved-changes-guard.tsx";
import {
  insertTokenAtCursor,
  MergeTagInsertPopover,
} from "./merge-tag-insert.tsx";
import type { MergeTagOption } from "./merge-tag-insert.tsx";
import { compileMjml } from "./mjml.ts";
import {
  listEditorImages,
  uploadEditorImage,
  useCreateTemplate,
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

const PLACEHOLDER_TEMPLATE_ID = TemplateIdSchema.make(
  "tpl_00000000000000000000000000"
);

const decodeTemplateDocument = Schema.decodeUnknownOption(TemplateDocument);

const decodeRawDocumentRecord = Schema.decodeUnknownOption(
  Schema.Record(Schema.String, Schema.Unknown)
);

const decodeTemplateName = Schema.decodeUnknownOption(TemplateName);
const decodeCampaignSubject = Schema.decodeUnknownOption(CampaignSubject);

const MAX_TEMPLATE_KB = Math.floor(MAX_TEMPLATE_CONTENT_BYTES / 1024);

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

const SKIPPED_TEXT_TAGS = new Set(["noscript", "script", "style", "title"]);

const BLOCK_TEXT_TAGS = new Set([
  "br",
  "div",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "li",
  "p",
  "table",
  "td",
  "th",
  "tr",
]);

const readTagInfo = (html: string, start: number) => {
  const close = html.indexOf(">", start + 1);

  if (close === -1) {
    return null;
  }

  const raw = html.slice(start + 1, close).trim();
  const isClosing = raw.startsWith("/");
  const body = isClosing ? raw.slice(1).trimStart() : raw;
  const nameEnd = body.search(/[\s/>]/u);
  const name = (nameEnd === -1 ? body : body.slice(0, nameEnd)).toLowerCase();

  return { close, isClosing, name };
};

const estimatePlainText = (html: string) => {
  if (html.trim() === "") {
    return "";
  }

  const parts: string[] = [];
  let skippedTag: string | null = null;
  let index = 0;

  while (index < html.length) {
    const tagStart = html.indexOf("<", index);

    if (tagStart === -1) {
      if (skippedTag === null) {
        parts.push(html.slice(index));
      }

      break;
    }

    if (skippedTag === null && tagStart > index) {
      parts.push(html.slice(index, tagStart));
    }

    const tag = readTagInfo(html, tagStart);

    if (tag === null) {
      break;
    }

    if (skippedTag !== null) {
      if (tag.isClosing && tag.name === skippedTag) {
        skippedTag = null;
      }
    } else if (!tag.isClosing && SKIPPED_TEXT_TAGS.has(tag.name)) {
      skippedTag = tag.name;
    } else if (BLOCK_TEXT_TAGS.has(tag.name)) {
      parts.push("\n");
    }

    index = tag.close + 1;
  }

  return parts
    .join("")
    .replaceAll(/[ \t\f\r]+/gu, " ")
    .replaceAll(/\n[ \t]+/gu, "\n")
    .replaceAll(/[ \t]+\n/gu, "\n")
    .replaceAll(/\n{3,}/gu, "\n\n")
    .trim();
};

const budgetTooltip = (format: TemplateFormat, mjmlHasError: boolean) => {
  if (format === "visual") {
    return `Combined document, HTML, and plain text size limit (${MAX_TEMPLATE_KB} KB).`;
  }

  if (format === "mjml") {
    return mjmlHasError
      ? `MJML source size (${MAX_TEMPLATE_KB} KB limit; compiled HTML and plain text excluded until MJML compiles).`
      : `Combined MJML source, compiled HTML, and estimated plain text size limit (${MAX_TEMPLATE_KB} KB).`;
  }

  return `Combined HTML and estimated plain text size limit (${MAX_TEMPLATE_KB} KB).`;
};

const TemplateBudgetIndicator = ({
  bytes,
  format,
  mjmlHasError,
}: {
  readonly bytes: number;
  readonly format: TemplateFormat;
  readonly mjmlHasError: boolean;
}) => {
  const overLimit = bytes > MAX_TEMPLATE_CONTENT_BYTES;
  const nearLimit = !overLimit && bytes >= NEAR_LIMIT_THRESHOLD;

  let toneClass = "text-kumo-subtle";

  if (overLimit) {
    toneClass = "font-medium text-kumo-danger";
  } else if (nearLimit) {
    toneClass = "font-medium text-(--mq-warning-text)";
  }

  return (
    <span
      className={`shrink-0 font-mono text-xs whitespace-nowrap tabular-nums ${toneClass}`}
      data-over-limit={overLimit ? "true" : undefined}
      title={budgetTooltip(format, mjmlHasError)}
    >
      {`${formatTemplateBudgetKb(bytes)} / ${MAX_TEMPLATE_KB} KB`}
    </span>
  );
};

/**
 * Custom Check Mode rule flagging visual templates whose combined serialized
 * document, HTML, and plain text exceed Mailquilt's 60 KB API limit.
 */
export const checkTemplateContentBudget: CheckRule = ({
  document,
  html,
  text,
}) => {
  const rawDocument = decodeRawDocumentRecord(document);

  const bytes = templateContentBytes({
    document: Option.isSome(rawDocument) ? rawDocument.value : undefined,
    html,
    text,
  });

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

const TEMPLATE_CHECK_RULES: readonly CheckRule[] = [checkTemplateContentBudget];

const sampleForContactField = (field: ContactField) => {
  if (field.type === "number") {
    return "42";
  }

  if (field.type === "date") {
    return "2026-06-01";
  }

  return field.type === "boolean" ? "true" : field.name;
};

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
  documentValue,
  editorElement,
  format,
  htmlSource,
  mjmlSource,
  name,
  subject,
}: {
  readonly documentValue: BlocksDocument;
  readonly editorElement: MailquiltEditor | null;
  readonly format: TemplateFormat;
  readonly htmlSource: string;
  readonly mjmlSource: string;
  readonly name: string;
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

  if (Option.isNone(validName)) {
    return {
      error: "Template name must be at most 100 characters.",
      kind: "validation",
      ok: false,
    } satisfies BuildPayloadResult;
  }

  const trimmedSubject = subject.trim();
  let subjectOrNull: string | null = null;

  if (trimmedSubject !== "") {
    const validSubject = decodeCampaignSubject(trimmedSubject);

    if (Option.isNone(validSubject)) {
      return {
        error: "Default subject must be at most 200 characters.",
        kind: "validation",
        ok: false,
      } satisfies BuildPayloadResult;
    }

    subjectOrNull = validSubject.value;
  }

  let payload: typeof TemplateDraft.Type;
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

    payload = {
      document: decoded.value,
      format: "visual",
      html: renderedHtml,
      name: validName.value,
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
    payload = {
      format: "mjml",
      html: compiled.html,
      mjml: mjmlSource,
      name: validName.value,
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

    payload = {
      format: "html",
      html: htmlSource,
      name: validName.value,
      subject: subjectOrNull,
    };
  }

  if (templateContentBytes(payload) > MAX_TEMPLATE_CONTENT_BYTES) {
    return {
      error:
        "The template content is too large to save. Keep the combined content under 60 KB.",
      kind: "validation",
      ok: false,
    } satisfies BuildPayloadResult;
  }

  return { ok: true, payload, warnings } satisfies BuildPayloadResult;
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
    return <Badge variant="outline">{formatLabel(format)}</Badge>;
  }

  return (
    <fieldset
      aria-label="Template editor format"
      className="inline-flex h-8 items-center rounded-md bg-kumo-recessed p-0.5 ring ring-kumo-line max-sm:h-9"
    >
      {(["visual", "mjml", "html"] as const).map((option) => (
        <button
          aria-pressed={format === option}
          className={`mq-press h-full cursor-pointer rounded px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-kumo-focus ${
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

const SAMPLE_PREVIEW_EMAIL = "preview@example.com";

const escapeHtmlAttribute = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

const imageMarkupForFormat = (format: "html" | "mjml", url: string) => {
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
            <ul className="list-disc pl-4 font-mono text-xs leading-snug">
              {warnings.map((warning, index) => (
                <li key={`${index}:${warning}`}>{warning}</li>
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

const CodeTemplatePane = ({
  compiledMjmlHtml,
  format,
  htmlSource,
  mergeTags,
  mjmlError,
  mjmlSource,
  mjmlWarnings,
  onChangeHtml,
  onChangeMjml,
  organizationId,
  plainTextPreview,
  uploadImage,
}: {
  readonly compiledMjmlHtml: string;
  readonly format: "html" | "mjml";
  readonly htmlSource: string;
  readonly mergeTags: readonly MergeTagOption[];
  readonly mjmlError: string | null;
  readonly mjmlSource: string;
  readonly mjmlWarnings: readonly string[];
  readonly onChangeHtml: (value: string) => void;
  readonly onChangeMjml: (value: string) => void;
  readonly organizationId: Organization["id"];
  readonly plainTextPreview: string;
  readonly uploadImage:
    | ((
        file: File,
        options: { readonly signal: AbortSignal }
      ) => Promise<{ readonly url: string }>)
    | undefined;
}) => {
  const [previewTab, setPreviewTab] = useState<"html" | "text">("html");
  const [viewport, setViewport] = useState<PreviewViewport>("desktop");
  const [previewTheme, setPreviewTheme] = useState<PreviewTheme>("light");
  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const codeTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const hasTextareaFocusedRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const selectionRafRef = useRef<number | null>(null);
  const activeSourceRef = useRef(format === "mjml" ? mjmlSource : htmlSource);
  const formatRef = useRef(format);
  const picker = useContactPicker(organizationId);
  const activeSource = format === "mjml" ? mjmlSource : htmlSource;
  const sourceLabel = format === "mjml" ? "MJML source" : "HTML source";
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

  const rawPreviewHtml = format === "mjml" ? compiledMjmlHtml : htmlSource;

  const previewHtml = useMemo(
    () => renderMergeTagsHtml(rawPreviewHtml, clientContext),
    [clientContext, rawPreviewHtml]
  );

  const handleSourceChange = (nextValue: string) => {
    if (format === "mjml") {
      onChangeMjml(nextValue);
    } else {
      onChangeHtml(nextValue);
    }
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

  const mobile = viewport === "mobile";

  return (
    <div className="flex flex-1 flex-col p-4 sm:p-6">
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
              className="text-xs font-medium text-kumo-subtle"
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
                    className="h-8 shrink-0 whitespace-nowrap max-sm:h-9"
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
              <MergeTagInsertPopover
                currentValue={activeSource}
                key={format}
                onInsert={handleSourceChange}
                tags={mergeTags}
                targetLabel={sourceLabel}
                targetRef={codeTextareaRef}
              />
            </div>
          </div>
          <textarea
            className="min-h-[260px] w-full flex-1 resize-y rounded-lg border border-kumo-line bg-kumo-recessed p-3.5 font-mono text-xs leading-6 text-kumo-default focus:outline-2 focus:outline-offset-2 focus:outline-kumo-focus max-sm:text-lg lg:min-h-[480px] pointer-coarse:text-lg"
            id="template-code-source"
            onChange={(event) => handleSourceChange(event.target.value)}
            onFocus={() => {
              hasTextareaFocusedRef.current = true;
            }}
            ref={codeTextareaRef}
            spellCheck={false}
            value={activeSource}
          />
        </div>
        <div className="flex min-h-0 flex-col gap-2">
          <div className="flex min-h-8 items-center justify-between gap-2">
            <span className="text-xs font-medium text-kumo-subtle">
              {previewTab === "html"
                ? "Live preview (sandboxed)"
                : "Stored plain text"}
            </span>
            <div className="inline-flex h-8 items-center rounded-lg border border-kumo-line bg-kumo-control p-0.5">
              <button
                aria-pressed={previewTab === "html"}
                className={`mq-press h-full rounded-md px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-kumo-focus ${
                  previewTab === "html"
                    ? "bg-(--mq-block-ink) text-kumo-inverse"
                    : "text-kumo-subtle hover:text-kumo-strong"
                }`}
                onClick={() => setPreviewTab("html")}
                type="button"
              >
                HTML preview
              </button>
              <button
                aria-pressed={previewTab === "text"}
                className={`mq-press h-full rounded-md px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-kumo-focus ${
                  previewTab === "text"
                    ? "bg-(--mq-block-ink) text-kumo-inverse"
                    : "text-kumo-subtle hover:text-kumo-strong"
                }`}
                onClick={() => setPreviewTab("text")}
                type="button"
              >
                Plain text
              </button>
            </div>
          </div>
          {previewTab === "html" ? (
            <div className="flex min-h-[320px] flex-1 flex-col overflow-hidden rounded-lg border border-kumo-line bg-kumo-base lg:min-h-[480px]">
              <PreviewToolbar
                onTheme={setPreviewTheme}
                onViewport={setViewport}
                picker={picker}
                theme={previewTheme}
                viewport={viewport}
              />
              <div
                className={
                  mobile
                    ? "flex flex-1 flex-col bg-kumo-recessed p-4 sm:p-6"
                    : "flex flex-1 flex-col"
                }
              >
                <div
                  className="mq-preview-card flex w-full flex-1 flex-col"
                  data-preview-flush={mobile ? undefined : "true"}
                  data-preview-theme={previewTheme}
                  data-preview-viewport={viewport}
                >
                  <EmailPreview
                    bare
                    className="min-h-[320px] flex-1 lg:min-h-[480px]"
                    dark={previewTheme === "dark"}
                    html={previewHtml}
                  />
                </div>
              </div>
            </div>
          ) : (
            <pre className="min-h-[320px] flex-1 overflow-auto rounded-lg border border-kumo-line bg-kumo-recessed p-3.5 font-mono text-xs leading-6 whitespace-pre-wrap text-kumo-default lg:min-h-[480px]">
              {plainTextPreview === ""
                ? "Plain text is generated automatically from the rendered HTML when you save."
                : plainTextPreview}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
};

const isEditorElementDefined = () =>
  typeof customElements !== "undefined" &&
  customElements.get("mailquilt-editor") !== undefined;

const loadMailquiltEditor = () => import("@mailquilt/editor");

const MailquiltEditorSurface = ({
  documentValue,
  editorRef,
  instanceLoading,
  media,
  mergeTags,
  mode,
  onChangeDocument,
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
        onErrorRef.current(message);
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
      <div className="flex min-h-[600px] flex-1 items-center justify-center p-6">
        <LoadFailed
          description={loadError}
          onRetry={() => setLoadError(null)}
          retrying={false}
          title="The visual editor didn’t load"
        />
      </div>
    );
  }

  if (!loaded || instanceLoading) {
    return <div className="min-h-[600px] flex-1" />;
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
  mjml:
    initial?.format === "mjml" && initial.mjml !== null
      ? initial.mjml
      : DEFAULT_MJML,
});

const StudioTopBar = ({
  contentBytes,
  format,
  mergeTags,
  mjmlHasError,
  name,
  onChangeFormat,
  onChangeName,
  onChangeSubject,
  onSave,
  savedId,
  saving,
  subject,
}: {
  readonly contentBytes: number;
  readonly format: TemplateFormat;
  readonly mergeTags: readonly MergeTagOption[];
  readonly mjmlHasError: boolean;
  readonly name: string;
  readonly onChangeFormat: (next: TemplateFormat) => void;
  readonly onChangeName: (value: string) => void;
  readonly onChangeSubject: (value: string) => void;
  readonly onSave: () => void;
  readonly savedId: TemplateId | null;
  readonly saving: boolean;
  readonly subject: string;
}) => {
  const subjectInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div className="border-b border-kumo-line bg-kumo-base">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 sm:flex-nowrap">
        <h1 className="sr-only">
          {savedId === null
            ? "New template"
            : `Edit template${name.trim() === "" ? "" : `: ${name.trim()}`}`}
        </h1>
        <LinkButton
          className="h-8 shrink-0 max-sm:h-9"
          href="/templates"
          size="sm"
          variant="ghost"
        >
          ← Templates
        </LinkButton>
        <span
          aria-hidden="true"
          className="hidden h-5 w-px shrink-0 bg-kumo-hairline sm:block"
        />
        <div className="flex w-full min-w-0 flex-col gap-1 sm:w-auto sm:max-w-sm sm:flex-1 sm:flex-row sm:items-center sm:gap-2">
          <label
            className="text-xs font-medium text-kumo-subtle sm:shrink-0"
            htmlFor="template-name"
          >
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
        <Button
          aria-busy={saving}
          aria-disabled={saving}
          className="ml-auto h-8 shrink-0 max-sm:h-9"
          onClick={onSave}
          size="sm"
          variant="primary"
        >
          {saving ? "Saving…" : "Save template"}
        </Button>
        {savedId === null ? null : (
          <div className="flex w-full items-center gap-1.5 sm:w-auto">
            <code className="truncate font-mono text-xs text-kumo-subtle">
              {savedId}
            </code>
            <InlineCopyText
              className="rounded bg-kumo-tint px-1.5 py-0.5 text-kumo-subtle ring-1 ring-kumo-hairline hover:bg-kumo-fill hover:text-kumo-strong [&_svg]:opacity-100"
              labels={{
                copied: "Copied",
                copyAction: `Copy template ID ${savedId}`,
              }}
              size="xs"
              value={savedId}
              variant="secondary"
            >
              Copy
            </InlineCopyText>
          </div>
        )}
      </div>
      <div className="flex flex-col gap-2 border-t border-kumo-hairline bg-kumo-recessed/40 px-4 py-2">
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
            <label
              className="text-xs font-medium text-kumo-subtle sm:shrink-0"
              htmlFor="template-subject"
            >
              Subject
            </label>
            <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:max-w-lg">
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
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 lg:ml-auto lg:shrink-0">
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
            />
            <FormatSwitcher
              format={format}
              locked={savedId !== null}
              onChange={onChangeFormat}
            />
            {savedId === null ? null : (
              <LinkButton
                className="h-8 shrink-0 max-sm:h-9"
                href={`/campaigns/new?templateId=${savedId}`}
                size="sm"
                variant="secondary"
              >
                Use in campaign
              </LinkButton>
            )}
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
  documentValue,
  editorRef,
  format,
  htmlSource,
  initial,
  mjmlError,
  mjmlHtml,
  mjmlSource,
}: {
  readonly documentValue: BlocksDocument;
  readonly editorRef: React.RefObject<MailquiltEditor | null>;
  readonly format: TemplateFormat;
  readonly htmlSource: string;
  readonly initial: Template | null;
  readonly mjmlError: string | null;
  readonly mjmlHtml: string;
  readonly mjmlSource: string;
}) => {
  const [visualRendered, setVisualRendered] = useState({
    html: initial?.format === "visual" ? initial.html : "",
    text: initial?.format === "visual" ? initial.text : "",
  });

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

  const contentBytes = useMemo(() => {
    if (format === "html") {
      return templateContentBytes({
        html: htmlSource,
        text: estimatePlainText(htmlSource),
      });
    }

    if (format === "mjml") {
      const effectiveHtml = mjmlError === null ? mjmlHtml : "";

      return templateContentBytes({
        html: effectiveHtml,
        mjml: mjmlSource,
        text: effectiveHtml === "" ? "" : estimatePlainText(effectiveHtml),
      });
    }

    const rawDocument = decodeRawDocumentRecord(documentValue);

    return templateContentBytes({
      document: Option.isSome(rawDocument) ? rawDocument.value : undefined,
      html: visualRendered.html,
      text: visualRendered.text,
    });
  }, [
    documentValue,
    format,
    htmlSource,
    mjmlError,
    mjmlHtml,
    mjmlSource,
    visualRendered.html,
    visualRendered.text,
  ]);

  return {
    contentBytes,
    measureNow,
    scheduleMeasure,
    setVisualRendered: updateVisualRendered,
  };
};

const buildMergeTagOptions = (fields: readonly ContactField[] | undefined) => [
  {
    group: "Contact",
    label: "Email",
    name: "email",
    sample: "reader@example.com",
  },
  ...(fields ?? []).map((field) => ({
    group: "Custom fields",
    label: field.name,
    name: field.key,
    sample: sampleForContactField(field),
  })),
];

const applyBuiltPreview = ({
  format,
  mjml,
  payload,
  setPlainTextPreview,
  setVisualRendered,
  warnings,
}: {
  readonly format: TemplateFormat;
  readonly mjml: ReturnType<typeof useMjmlCompiler>;
  readonly payload: typeof TemplateDraft.Type;
  readonly setPlainTextPreview: (text: string) => void;
  readonly setVisualRendered: (rendered: {
    readonly html: string;
    readonly text: string;
  }) => void;
  readonly warnings?: readonly string[];
}) => {
  if (format === "mjml") {
    mjml.setCompiledHtml(payload.html);
    mjml.setWarnings(warnings ?? []);
    mjml.setError(null);

    return;
  }

  if (payload.text === undefined || payload.text === null) {
    return;
  }

  setPlainTextPreview(payload.text);

  if (format === "visual") {
    setVisualRendered({ html: payload.html, text: payload.text });
  }
};

const initialStudioState = (initial: Template | null) => ({
  format: initial?.format ?? ("visual" as const),
  id: initial?.id ?? null,
  name: initial?.name ?? "",
  subject: initial?.subject ?? "",
  text: initial?.text ?? "",
  updateId: initial?.id ?? PLACEHOLDER_TEMPLATE_ID,
});

const templateStudioSnapshot = (values: {
  readonly documentValue: BlocksDocument;
  readonly format: TemplateFormat;
  readonly htmlSource: string;
  readonly mjmlSource: string;
  readonly name: string;
  readonly subject: string;
}) =>
  JSON.stringify([
    values.format,
    values.name,
    values.subject,
    values.format === "visual" ? values.documentValue : null,
    values.format === "html" ? values.htmlSource : null,
    values.format === "mjml" ? values.mjmlSource : null,
  ]);

const TemplateStudio = ({
  initial,
  organization,
}: {
  readonly initial: Template | null;
  readonly organization: Organization;
}) => {
  const navigate = useNavigate();
  const toast = useConfirmationToast();
  const mode = useResolvedMode();
  const instanceStatus = useInstanceStatus();
  const fieldsQuery = useContactFields(organization.id);
  const createTemplate = useCreateTemplate(organization.id);

  const initialValues = initialStudioState(initial);
  const initialSources = initialSourcesFor(initial);

  const updateTemplate = useUpdateTemplate(
    organization.id,
    initialValues.updateId
  );

  const editorRef = useRef<MailquiltEditor>(null);
  const [name, setName] = useState(initialValues.name);
  const [subject, setSubject] = useState(initialValues.subject);

  const [format, setFormat] = useState<TemplateFormat>(initialValues.format);

  const initialDoc = useMemo(() => initialBlocksDocument(initial), [initial]);

  const [documentValue, setDocumentValue] = useState<BlocksDocument>(() =>
    initialDoc.ok ? initialDoc.document : createEmail()
  );

  const [htmlSource, setHtmlSource] = useState(initialSources.html);
  const [mjmlSource, setMjmlSource] = useState(initialSources.mjml);
  const mjml = useMjmlCompiler(format, mjmlSource, initialSources.compiledHtml);
  const [plainTextPreview, setPlainTextPreview] = useState(initialValues.text);

  const [localError, setLocalError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const currentSnapshot = templateStudioSnapshot({
    documentValue,
    format,
    htmlSource,
    mjmlSource,
    name,
    subject,
  });

  const [savedSnapshot, setSavedSnapshot] = useState(currentSnapshot);

  const guard = useUnsavedChangesGuard(
    initialDoc.ok && currentSnapshot !== savedSnapshot
  );

  const budget = useTemplateBudgetBytes({
    documentValue,
    editorRef,
    format,
    htmlSource,
    initial,
    mjmlError: mjml.error,
    mjmlHtml: mjml.compiledHtml,
    mjmlSource,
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

  const activeError =
    localError ??
    saveErrorMessage(
      initial === null ? createTemplate.error : updateTemplate.error
    );

  const clearErrors = () => {
    setLocalError(null);

    if (!createTemplate.isPending) {
      createTemplate.reset();
    }

    if (!updateTemplate.isPending) {
      updateTemplate.reset();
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
      const built = await buildTemplatePayload({
        documentValue,
        editorElement: editorRef.current,
        format,
        htmlSource,
        mjmlSource,
        name,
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
        setPlainTextPreview,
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
        const submittedSnapshot = currentSnapshot;
        const updated = await updateTemplate.mutateAsync(built.payload);
        setSavedSnapshot(submittedSnapshot);
        setPlainTextPreview(updated.text);
        setExporting(false);
        toast.add({ title: `Saved “${updated.name}”.` });
      }
    } catch (error) {
      setExporting(false);
      setLocalError(saveErrorMessage(error instanceof Error ? error : null));
    }
  };

  return (
    <div className="flex min-h-[calc(100dvh-2rem)] flex-col lg:min-h-[calc(100svh-1rem)]">
      <StudioTopBar
        contentBytes={budget.contentBytes}
        format={format}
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
        onSave={() => {
          void handleSave();
        }}
        savedId={initialValues.id}
        saving={saving}
        subject={subject}
      />

      {activeError === null ? null : (
        <div className="border-b border-kumo-line px-4 py-3">
          <Banner role="alert" title={activeError} variant="error" />
        </div>
      )}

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
          mergeTags={mergeTags}
          mjmlError={mjml.error}
          mjmlSource={mjmlSource}
          mjmlWarnings={mjml.warnings}
          onChangeHtml={(value) => {
            setHtmlSource(value);
            clearErrors();
          }}
          onChangeMjml={(value) => {
            setMjmlSource(value);
            clearErrors();
          }}
          organizationId={organization.id}
          plainTextPreview={plainTextPreview}
          uploadImage={imageUploadsEnabled ? uploadImage : undefined}
        />
      )}
      <UnsavedChangesDialog guard={guard} />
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

  const [locked, setLocked] = useState<{
    readonly key: string;
    readonly template: Template;
  } | null>(null);

  const lockedTemplate = locked?.key === targetKey ? locked.template : null;

  if (lockedTemplate === null) {
    if (query.data !== undefined && query.data !== null) {
      setLocked({ key: targetKey, template: query.data });
    } else if (locked !== null) {
      setLocked(null);
    }
  }

  const template = lockedTemplate ?? query.data;

  if (lockedTemplate === null && loadingFirstTime(query)) {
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
      organization={organization}
    />
  );
};
