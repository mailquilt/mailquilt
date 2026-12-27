import { Banner, Button, Input, Textarea } from "@cloudflare/kumo";
import {
  createEmail,
  isBlocksDocument,
  loadBlocksDocument,
} from "@mailquilt/core";
import type {
  BlocksDocument,
  MailquiltChangeEvent,
  MailquiltEditor,
  MailquiltErrorEvent,
  MediaLibraryProvider,
} from "@mailquilt/editor";
import "@mailquilt/editor/react";
import {
  AutomationSendStepMarkdown,
  CampaignHtml,
  campaignHtmlBytes,
  MailAddress,
  MAX_AUTOMATION_SEND_MARKDOWN_BYTES,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_TEMPLATE_CONTENT_BYTES,
  MAX_TEMPLATE_SOURCE_BYTES,
  MAX_TEMPLATE_TEXT_BYTES,
  normalizePreheaderText,
  postalAddressLine,
  renderMarkdownEmailHtml,
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  renderMergeTagsText,
  TemplateDocument,
  templateContentBytes,
  templateDocumentBytes,
  withFooterText,
  withPreheaderHtml,
} from "@repo/domain";
import type {
  AutomationId,
  AutomationSendFormat,
  AutomationSendStep,
  ContactField,
  Organization,
  ProviderConnectionId,
  Template,
  TemplateId,
} from "@repo/domain";
import { useMutation } from "@tanstack/react-query";
import { Option, Predicate, Schema } from "effect";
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

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import { callApi, failedWithoutRealData } from "../api.ts";
import { formatDay } from "../audience/format.ts";
import { AppleLintNotice } from "../campaigns/apple-lint-notice.tsx";
import { useContactPicker } from "../campaigns/campaign-contact-picker.ts";
import {
  appendPreviewFooter,
  CampaignPreviewFrame,
  InboxHeader,
  PreviewToolbar,
} from "../campaigns/campaign-preview.tsx";
import type {
  PreviewFormat,
  PreviewTheme,
  PreviewViewport,
} from "../campaigns/campaign-preview.tsx";
import { EmailClipMeter } from "../campaigns/email-clip-meter.tsx";
import { EmailPreview } from "../campaigns/email-preview.tsx";
import { WarningCircleIcon, XIcon } from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { CursorPager } from "../layout/cursor-pager.tsx";
import { LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { FOCUSABLE_SELECTOR } from "../layout/focus-trap.ts";
import { useAccount } from "../layout/session-gates.tsx";
import {
  isEditorElementDefined,
  loadMailquiltEditor,
} from "../templates/mailquilt-editor.ts";
import { TEMPLATE_CHECK_RULES } from "../templates/template-editor-page.tsx";
import type { TemplateSearch } from "../templates/template-search.ts";
import {
  listEditorImages,
  uploadEditorImage,
  useTemplatePage,
} from "../templates/templates-api.ts";
import { useTestSendAutomationStep } from "./automations-api.ts";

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

const sampleForField = (field: ContactField) => {
  if (field.type === "number") {
    return "42";
  }

  if (field.type === "date") {
    return "2026-06-01";
  }

  return field.type === "boolean" ? "true" : field.name;
};

const MAX_HTML_KB = Math.floor(MAX_CAMPAIGN_HTML_BYTES / 1024);
const MAX_MARKDOWN_KB = Math.floor(MAX_AUTOMATION_SEND_MARKDOWN_BYTES / 1024);
const MAX_SOURCE_KB = Math.floor(MAX_TEMPLATE_SOURCE_BYTES / 1024);
const MAX_TEXT_KB = Math.floor(MAX_TEMPLATE_TEXT_BYTES / 1024);
const MAX_COMBINED_KB = Math.floor(MAX_TEMPLATE_CONTENT_BYTES / 1024);
const SAMPLE_EMAIL = "preview@example.com";
const ADDRESS_SLOT = "Your postal address goes here";
const decodeTemplateDocument = Schema.decodeUnknownOption(TemplateDocument);
const decodeRecipientEmail = Schema.decodeUnknownOption(MailAddress);
const decodeCampaignHtml = Schema.decodeUnknownOption(CampaignHtml);

/** Returns the Brand-Kit-rendered HTML for Markdown steps, or the stored HTML otherwise. */
export const effectiveSendStepHtml = (
  step: AutomationSendStep,
  organization: Pick<Organization, "brandKit" | "name">
) =>
  step.format === "markdown" &&
  step.markdown !== undefined &&
  step.markdown !== null
    ? renderMarkdownEmailHtml(step.markdown, {
        brandKit: organization.brandKit,
        organizationName: organization.name,
      })
    : step.html;

const plainTextValidationError = (text: string | null) => {
  if (text === null) {
    return null;
  }

  if (text.includes("\0")) {
    return "Plain text cannot contain NUL characters.";
  }

  if (campaignHtmlBytes(text) > MAX_TEMPLATE_TEXT_BYTES) {
    return `Plain text must stay under ${MAX_TEXT_KB} KB.`;
  }

  return null;
};

const focusablesIn = (root: ParentNode | null | undefined) => {
  if (root === null || root === undefined) {
    return [];
  }

  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
    (element) =>
      element.tabIndex >= 0 &&
      element.closest("[hidden], [inert]") === null &&
      !element.hasAttribute("disabled")
  );
};

const applyPlainTextToDocument = (
  document: BlocksDocument,
  nextText: string | null
) => {
  if (nextText === null) {
    const { plainText: _, ...settings } = document.settings;

    return {
      ...document,
      settings,
    };
  }

  return {
    ...document,
    settings: {
      ...document.settings,
      plainText: nextText,
    },
  };
};

type EditorMode = "html" | "markdown" | "visual";

type PendingFocusTarget =
  | HTMLElement
  | "html-tab"
  | "html-textarea"
  | "markdown-tab"
  | "markdown-textarea"
  | "visual-tab";

const resolvePendingFocus = (
  pending: PendingFocusTarget,
  refs: {
    readonly close: HTMLButtonElement | null;
    readonly htmlTab: HTMLButtonElement | null;
    readonly htmlTextarea: HTMLTextAreaElement | null;
    readonly markdownTab: HTMLButtonElement | null;
    readonly markdownTextarea: HTMLTextAreaElement | null;
    readonly visualTab: HTMLButtonElement | null;
  }
) => {
  if (pending === "html-textarea") {
    return refs.htmlTextarea ?? refs.htmlTab ?? refs.close;
  }

  if (pending === "html-tab") {
    return refs.htmlTab ?? refs.close;
  }

  if (pending === "markdown-textarea") {
    return refs.markdownTextarea ?? refs.markdownTab ?? refs.close;
  }

  if (pending === "markdown-tab") {
    return refs.markdownTab ?? refs.close;
  }

  if (pending === "visual-tab") {
    return refs.visualTab ?? refs.close;
  }

  return pending.isConnected ? pending : refs.close;
};

const handleVisualEditorTab = ({
  active,
  editorNode,
  event,
  first,
  last,
}: {
  readonly active: HTMLElement;
  readonly editorNode: MailquiltEditor | null;
  readonly event: KeyboardEvent;
  readonly first: HTMLElement | undefined;
  readonly last: HTMLElement | undefined;
}) => {
  const editorFocusables = focusablesIn(editorNode?.shadowRoot);

  if (editorFocusables.length === 0) {
    return false;
  }

  if (event.shiftKey && active === first) {
    event.preventDefault();
    editorFocusables.at(-1)?.focus();

    return true;
  }

  const lastShadow = editorFocusables.at(-1);

  if (
    !event.shiftKey &&
    active === editorNode &&
    editorNode?.shadowRoot?.activeElement === lastShadow
  ) {
    event.preventDefault();
    first?.focus();

    return true;
  }

  return !event.shiftKey && active === last;
};

const handleEditorDialogTab = ({
  dialog,
  editorNode,
  event,
  inVisualMode,
}: {
  readonly dialog: HTMLDialogElement;
  readonly editorNode: MailquiltEditor | null;
  readonly event: KeyboardEvent;
  readonly inVisualMode: boolean;
}) => {
  const focusable = focusablesIn(dialog);

  if (focusable.length === 0) {
    return;
  }

  const [first] = focusable;
  const last = focusable.at(-1);
  const active = document.activeElement;

  const inDialog =
    active instanceof HTMLElement &&
    dialog.contains(active) &&
    active !== dialog;

  if (!inDialog) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();

    return;
  }

  if (
    inVisualMode &&
    handleVisualEditorTab({ active, editorNode, event, first, last })
  ) {
    return;
  }

  if (event.shiftKey && active === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first?.focus();
  }
};

const htmlModeBudgetFor = ({
  decodedDocument,
  html,
  keepingDocument,
  text,
}: {
  readonly decodedDocument: Option.Option<typeof TemplateDocument.Type>;
  readonly html: string;
  readonly keepingDocument: boolean;
  readonly text: string | null;
}) => {
  const htmlBytes = campaignHtmlBytes(html);

  const combinedBytes =
    keepingDocument && Option.isSome(decodedDocument)
      ? templateContentBytes({
          document: decodedDocument.value,
          html,
          text,
        })
      : htmlBytes;

  const docBytes =
    keepingDocument && Option.isSome(decodedDocument)
      ? templateDocumentBytes(decodedDocument.value)
      : 0;

  const sizeKb = (Math.ceil((combinedBytes / 1024) * 10) / 10).toFixed(1);

  const overBudget = keepingDocument
    ? htmlBytes > MAX_CAMPAIGN_HTML_BYTES ||
      docBytes > MAX_TEMPLATE_SOURCE_BYTES ||
      combinedBytes > MAX_TEMPLATE_CONTENT_BYTES
    : htmlBytes > MAX_CAMPAIGN_HTML_BYTES;

  return { overBudget, sizeKb };
};

/** Validates HTML and plain-text inputs before applying edits in the Edit email dialog. */
export const htmlSaveValidationError = ({
  decodedDocument,
  html,
  keepingDocument,
  overBudget,
  text,
}: {
  readonly decodedDocument: Option.Option<typeof TemplateDocument.Type>;
  readonly html: string;
  readonly keepingDocument: boolean;
  readonly overBudget: boolean;
  readonly text: string | null;
}) => {
  if (html.trim() === "") {
    return "Enter email HTML content before saving.";
  }

  if (html.includes("\0")) {
    return "Email HTML cannot contain NUL characters.";
  }

  const textError = plainTextValidationError(text);

  if (textError !== null) {
    return textError;
  }

  if (campaignHtmlBytes(html) > MAX_CAMPAIGN_HTML_BYTES) {
    return `Email HTML must stay under ${MAX_HTML_KB} KB.`;
  }

  if (keepingDocument) {
    if (Option.isNone(decodedDocument)) {
      return "The visual editor document isn’t valid.";
    }

    if (
      templateDocumentBytes(decodedDocument.value) > MAX_TEMPLATE_SOURCE_BYTES
    ) {
      return `The visual editor document must stay under ${MAX_SOURCE_KB} KB.`;
    }

    if (
      templateContentBytes({
        document: decodedDocument.value,
        html,
        text,
      }) > MAX_TEMPLATE_CONTENT_BYTES
    ) {
      return `Email content exceeds the ${MAX_COMBINED_KB} KB limit (document, HTML, and plain text combined). Trim content before saving.`;
    }

    return Option.isNone(decodeCampaignHtml(html))
      ? "Email HTML isn’t valid. Remove unsupported characters and try again."
      : null;
  }

  if (overBudget) {
    return `Email HTML must stay under ${MAX_HTML_KB} KB.`;
  }

  return Option.isNone(decodeCampaignHtml(html))
    ? "Email HTML isn’t valid. Remove unsupported characters and try again."
    : null;
};

const markdownSaveValidationError = ({
  compiledHtml,
  markdown,
  text,
}: {
  readonly compiledHtml: string;
  readonly markdown: string;
  readonly text: string | null;
}) => {
  if (markdown.trim() === "") {
    return {
      field: "body" as const,
      message: "Enter Markdown content before applying.",
    };
  }

  if (markdown.includes("\0")) {
    return {
      field: "body" as const,
      message: "Markdown source cannot contain NUL characters.",
    };
  }

  if (campaignHtmlBytes(markdown) > MAX_AUTOMATION_SEND_MARKDOWN_BYTES) {
    return {
      field: "body" as const,
      message: `Markdown source must stay under ${MAX_MARKDOWN_KB} KB.`,
    };
  }

  if (campaignHtmlBytes(compiledHtml) > MAX_CAMPAIGN_HTML_BYTES) {
    return {
      field: "body" as const,
      message: `Rendered email HTML from Markdown must stay under ${MAX_HTML_KB} KB.`,
    };
  }

  const textError = plainTextValidationError(text);

  if (textError !== null) {
    return {
      field: "text" as const,
      message: textError,
    };
  }

  return null;
};

const decodeSendStepMarkdown = Schema.decodeUnknownOption(
  AutomationSendStepMarkdown
);

type PendingEditorConfirm =
  | { readonly kind: "discard" }
  | {
      readonly kind: "switch-to-html";
      readonly reason: "markdown-overwrites-html";
    }
  | {
      readonly kind: "switch-to-markdown";
      readonly reason: "html-edits" | "html-from-visual" | "visual-design";
    }
  | {
      readonly kind: "switch-to-visual";
      readonly reason: "custom-html" | "custom-markdown" | "html-edits";
    };

const confirmCopyFor = (pending: PendingEditorConfirm) => {
  if (pending.kind === "discard") {
    return {
      body: "Your edits haven’t been applied to this step yet. Closing now will discard them.",
      cancelLabel: "Keep editing",
      confirmLabel: "Discard changes",
      title: "Discard unapplied email changes?",
    };
  }

  if (pending.kind === "switch-to-html") {
    return {
      body: "Switching to HTML compiles your Markdown and replaces the existing HTML.",
      cancelLabel: "Stay in Markdown",
      confirmLabel: "Replace HTML",
      title: "Replace HTML with compiled Markdown?",
    };
  }

  if (pending.kind === "switch-to-markdown") {
    if (pending.reason === "html-edits") {
      return {
        body: "Switching to Markdown will replace your HTML edits when you apply changes or switch back to HTML.",
        cancelLabel: "Stay in HTML",
        confirmLabel: "Switch to Markdown",
        title: "Switch from HTML to Markdown?",
      };
    }

    return {
      body: "Switching to Markdown detaches the visual design. Applying changes in Markdown mode will replace your visual email.",
      cancelLabel:
        pending.reason === "visual-design"
          ? "Stay in visual editor"
          : "Stay in HTML",
      confirmLabel: "Switch to Markdown",
      title: "Switch from visual editor to Markdown?",
    };
  }

  if (pending.reason === "custom-html") {
    return {
      body: "Switching to the visual editor starts with a blank email. Applying changes will replace your custom HTML.",
      cancelLabel: "Stay in HTML",
      confirmLabel: "Switch to visual editor",
      title: "Replace custom HTML with a visual email?",
    };
  }

  if (pending.reason === "custom-markdown") {
    return {
      body: "Switching to the visual editor starts with a blank email. Applying changes will replace your Markdown content.",
      cancelLabel: "Stay in Markdown",
      confirmLabel: "Switch to visual editor",
      title: "Replace Markdown with a visual email?",
    };
  }

  return {
    body: "Switching back to the visual editor discards the edits you made in HTML mode.",
    cancelLabel: "Stay in HTML",
    confirmLabel: "Discard HTML edits",
    title: "Discard HTML edits and return to visual editor?",
  };
};

const EditorConfirmBar = ({
  cancelRef,
  onCancel,
  onConfirm,
  pending,
}: {
  readonly cancelRef: React.RefObject<HTMLButtonElement | null>;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly pending: PendingEditorConfirm;
}) => {
  const titleId = useId();
  const descId = useId();
  const copy = confirmCopyFor(pending);

  return (
    <div
      aria-describedby={descId}
      aria-labelledby={titleId}
      className="flex flex-wrap items-center justify-between gap-3 border-b border-(--mq-warning-border) bg-(--mq-warning-bg) px-4 py-3 text-sm text-(--mq-warning-text)"
      role="alertdialog"
    >
      <div className="min-w-0 flex-1">
        <p className="font-medium" id={titleId}>
          {copy.title}
        </p>
        <p className="mt-0.5 text-xs leading-relaxed" id={descId}>
          {copy.body}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button
          onClick={onCancel}
          ref={cancelRef}
          size="sm"
          type="button"
          variant="secondary"
        >
          {copy.cancelLabel}
        </Button>
        <Button
          onClick={onConfirm}
          size="sm"
          type="button"
          variant="destructive"
        >
          {copy.confirmLabel}
        </Button>
      </div>
    </div>
  );
};

const TemplatePickerBody = ({
  filtered,
  isError,
  isFetching,
  isPending,
  onPick,
  onRetry,
  pickingId,
  restoreFocusTo,
  showPager,
  totalItems,
}: {
  readonly filtered: readonly {
    readonly id: TemplateId;
    readonly name: string;
    readonly subject: string | null;
    readonly updatedAt: Template["updatedAt"];
  }[];
  readonly isError: boolean;
  readonly isFetching: boolean;
  readonly isPending: boolean;
  readonly onPick: (templateId: TemplateId, templateName: string) => void;
  readonly onRetry: () => void;
  readonly pickingId: TemplateId | null;
  readonly restoreFocusTo: React.RefObject<HTMLElement | null>;
  readonly showPager: boolean;
  readonly totalItems: number;
}) => {
  if (isPending) {
    return (
      <div className="flex flex-col items-center justify-center py-8">
        <PatchLoader />
        <span className="sr-only">Loading templates</span>
      </div>
    );
  }

  if (isError) {
    return (
      <LoadFailed
        onRetry={onRetry}
        restoreFocusTo={restoreFocusTo}
        retrying={isFetching}
        title="Templates didn’t load"
      />
    );
  }

  if (totalItems === 0) {
    return (
      <p className="py-8 text-center text-sm text-kumo-subtle">
        No templates yet. Create one under Templates to reuse it here.
      </p>
    );
  }

  if (filtered.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-kumo-subtle">
        {showPager
          ? "No templates on this page match that filter. Check other pages below."
          : "No templates match that filter."}
      </p>
    );
  }

  return (
    <ul
      aria-label="Organization templates"
      className="max-h-72 divide-y divide-kumo-hairline overflow-y-auto rounded-lg border border-kumo-line bg-kumo-elevated"
    >
      {filtered.map((item) => {
        const isPicking = pickingId === item.id;

        return (
          <li key={item.id}>
            <button
              aria-busy={isPicking || undefined}
              className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-kumo-tint focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-kumo-focus"
              onClick={() => onPick(item.id, item.name)}
              type="button"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-kumo-strong">
                  {item.name}
                </p>
                <p className="truncate text-xs text-kumo-subtle">
                  {item.subject ?? "No default subject"}, updated{" "}
                  {formatDay(item.updatedAt)}
                </p>
              </div>
              <span className="shrink-0 text-xs font-medium text-kumo-subtle">
                {isPicking ? "Copying…" : "Use"}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
};

interface PickedTemplateContent {
  readonly document: BlocksDocument | null;
  readonly format: AutomationSendFormat;
  readonly html: string;
  readonly markdown: string | null;
  readonly subject: string | null;
  readonly templateName: string;
  readonly text: string | null;
}

const resolvePickedTemplateContent = (
  full: Template,
  organization: Organization
) => {
  if (full.format === "markdown" && full.markdown !== null) {
    const decodedMarkdown = decodeSendStepMarkdown(full.markdown);

    if (Option.isNone(decodedMarkdown)) {
      return {
        error: `“${full.name}” has Markdown content that exceeds the 256 KB limit or contains invalid characters.`,
        ok: false as const,
      };
    }

    const renderedHtml = renderMarkdownEmailHtml(decodedMarkdown.value, {
      brandKit: organization.brandKit,
      organizationName: organization.name,
    });

    const decodedHtml = decodeCampaignHtml(renderedHtml);

    if (Option.isNone(decodedHtml)) {
      return {
        error: `“${full.name}” renders to more than 256 KB of HTML with your brand kit and can’t be copied into a send step.`,
        ok: false as const,
      };
    }

    return {
      ok: true as const,
      picked: {
        document: null,
        format: "markdown",
        html: decodedHtml.value,
        markdown: decodedMarkdown.value,
        subject: full.subject,
        templateName: full.name,
        text: full.text,
      } satisfies PickedTemplateContent,
    };
  }

  let blocksDocument: BlocksDocument | null = null;

  if (full.format === "visual" && full.document !== null) {
    const loaded = loadBlocksDocument(full.document);

    if (loaded.ok) {
      blocksDocument = loaded.document;
    }
  }

  return {
    ok: true as const,
    picked: {
      document: blocksDocument,
      format: "html",
      html: full.html,
      markdown: null,
      subject: full.subject,
      templateName: full.name,
      text: full.text,
    } satisfies PickedTemplateContent,
  };
};

const formatTemplatePickError = (
  contentError: string | null,
  error: Error | null,
  templateName: string | undefined
) => {
  if (contentError !== null) {
    return contentError;
  }

  if (error === null) {
    return null;
  }

  return matchApiError(error, {
    fallback: `Mailquilt couldn’t load “${templateName ?? "this template"}”. Check your connection, then try again.`,
    overrides: {
      SignInRequired: "Your session expired. Sign in again to pick a template.",
      TemplateNotFound: "This template was deleted.",
    },
  });
};

/**
 * Dialog that picks an Organization Template and copies its subject, HTML,
 * plain text, and optional visual document into a Send email Step.
 */
export const SendStepTemplatePickerDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  onPicked,
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onPicked: (copied: {
    readonly document: BlocksDocument | null;
    readonly format: AutomationSendFormat;
    readonly html: string;
    readonly markdown: string | null;
    readonly subject: string | null;
    readonly templateName: string;
    readonly text: string | null;
  }) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const [search, setSearch] = useState<TemplateSearch>({});
  const templates = useTemplatePage(organization.id, search, { enabled: open });
  const [query, setQuery] = useState("");
  const [contentError, setContentError] = useState<string | null>(null);
  const [prevOpen, setPrevOpen] = useState(open);
  const searchRef = useRef<HTMLInputElement>(null);
  const dialogBodyRef = useRef<HTMLDivElement>(null);

  if (prevOpen !== open) {
    setPrevOpen(open);

    if (open) {
      setContentError(null);
    }
  }

  const templateList = templates.data?.templates;

  const filtered = useMemo(() => {
    const items = templateList ?? [];
    const needle = query.trim().toLowerCase();

    if (needle === "") {
      return items;
    }

    return items.filter(
      (item) =>
        item.name.toLowerCase().includes(needle) ||
        (item.subject ?? "").toLowerCase().includes(needle)
    );
  }, [query, templateList]);

  const pickTemplate = useMutation({
    mutationFn: ({
      templateId,
    }: {
      readonly templateId: TemplateId;
      readonly templateName: string;
    }) =>
      callApi((client) =>
        client.templates.get({
          params: { organizationId: organization.id, templateId },
        })
      ),
    onError: (error) => {
      setContentError(null);

      if (isApiErrorTag(error, "TemplateNotFound")) {
        void templates.refetch();
      }
    },
    onMutate: () => {
      setContentError(null);
    },
    onSuccess: (full: Template) => {
      const resolved = resolvePickedTemplateContent(full, organization);

      if (!resolved.ok) {
        setContentError(resolved.error);

        return;
      }

      setContentError(null);
      onPicked(resolved.picked);
      onOpenChange(false);
    },
  });

  const handlePickTemplate = (templateId: TemplateId, templateName: string) => {
    if (pickTemplate.isPending) {
      return;
    }

    pickTemplate.mutate({ templateId, templateName });
  };

  const pickingId = pickTemplate.isPending
    ? (pickTemplate.variables?.templateId ?? null)
    : null;

  const pickError = formatTemplatePickError(
    contentError,
    pickTemplate.error,
    pickTemplate.variables?.templateName
  );

  const page = templates.data;
  const templatesFailed = failedWithoutRealData(templates);
  const totalItems = page?.total ?? 0;

  const showPager =
    !templatesFailed &&
    page !== undefined &&
    (page.next !== null || page.previous !== null);

  const filterLabel = showPager ? "Filter this page" : "Filter templates";
  const showFilter = !templatesFailed && totalItems > 0;

  return (
    <ActionDialog
      busy={pickTemplate.isPending}
      description="Copy content from a saved template into this step. Editing this step later will not change the original template."
      dismissLabel="Close"
      finalFocus={finalFocus}
      initialFocus={searchRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Copy from template"
    >
      <div
        className="flex flex-col gap-3 outline-none"
        ref={dialogBodyRef}
        tabIndex={-1}
      >
        {showFilter ? (
          <Input
            aria-label={filterLabel}
            className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
            onChange={(event) => setQuery(event.target.value)}
            placeholder={filterLabel}
            ref={searchRef}
            type="search"
            value={query}
          />
        ) : null}

        {pickError === null ? null : (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={pickError}
            variant="error"
          />
        )}

        <TemplatePickerBody
          filtered={filtered}
          isError={templatesFailed}
          isFetching={templates.isFetching}
          isPending={templates.isPending}
          onPick={handlePickTemplate}
          onRetry={() => {
            void templates.refetch();
          }}
          pickingId={pickingId}
          restoreFocusTo={dialogBodyRef}
          showPager={showPager}
          totalItems={totalItems}
        />

        {showPager ? (
          <CursorPager
            label="Pages of templates"
            loading={templates.isPlaceholderData}
            next={page.next}
            onPage={(cursor) => {
              setQuery("");
              setSearch(cursor);
            }}
            previous={page.previous}
            shown={page.templates.length}
            start={page.start}
            total={page.total}
            totalCapped={page.totalCapped}
          />
        ) : null}
      </div>
    </ActionDialog>
  );
};

const testSendErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t send the test email. Check your connection, then try again.",
    overrides: {
      AutomationInvalidDefinition:
        "Save or check this send step’s email fields before sending a test.",
      DnsLookupFailed:
        "Mailquilt couldn’t verify your sending domain DNS records right now.",
      InsufficientScope:
        "You don’t have permission to send test emails in this organization.",
      OrganizationSuspended:
        "Sending is paused while this organization is suspended.",
      ProviderConnectionNotFound:
        "No provider connection is configured for this step.",
      RateLimited:
        "You’ve sent too many test emails recently. Wait a few minutes, then try again.",
      SendFailed: (err) =>
        Predicate.hasProperty(err, "detail") &&
        Predicate.isString(err.detail) &&
        err.detail.trim() !== ""
          ? err.detail
          : "Your provider rejected the test email.",
      SendingDomainNotReady:
        "This step’s sending domain failed DKIM or DMARC verification.",
      SendingDomainRequired:
        "Add and verify this step’s sending domain under Domains first.",
    },
  });

/**
 * Dialog for sending a test copy of an Automation `send` step to the signed-in
 * user's email or a custom address under the shared test-email rate limit.
 */
export const SendStepTestDialog = ({
  automationId,
  draftProviderConnectionId,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
  step,
}: {
  readonly automationId: AutomationId;
  readonly draftProviderConnectionId?: ProviderConnectionId | null;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly step: AutomationSendStep;
}) => {
  const account = useAccount();
  const formId = useId();
  const recipientId = useId();
  const recipientLabelId = useId();
  const recipientErrorId = useId();
  const recipientRef = useRef<HTMLInputElement>(null);
  const successRef = useRef<HTMLOutputElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const attemptRef = useRef(0);
  const [recipient, setRecipient] = useState(account.email);
  const [recipientError, setRecipientError] = useState<string | null>(null);

  const [outcome, setOutcome] = useState<
    | null
    | {
        readonly attempt: number;
        readonly kind: "error";
        readonly message: string;
      }
    | {
        readonly attempt: number;
        readonly kind: "success";
        readonly messageId: string;
      }
  >(null);

  const sendTest = useTestSendAutomationStep(organization.id, automationId);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (sendTest.isPending) {
      return;
    }

    const decoded = decodeRecipientEmail(recipient.trim());

    if (Option.isNone(decoded)) {
      setRecipientError("Enter a valid email address.");
      recipientRef.current?.focus();

      return;
    }

    attemptRef.current += 1;
    const currentAttempt = attemptRef.current;
    setRecipientError(null);
    setOutcome(null);
    sendTest.mutate(
      {
        format: step.format ?? "html",
        fromEmail: step.fromEmail,
        fromName: step.fromName,
        ...(step.format === "markdown"
          ? { markdown: step.markdown ?? null }
          : { html: step.html }),
        preheader: step.preheader,
        providerConnectionId:
          step.providerConnectionId ?? draftProviderConnectionId ?? null,
        replyTo: step.replyTo,
        stepId: step.id,
        subject: step.subject,
        text: step.text,
        to: decoded.value,
      },
      {
        onError: (error) => {
          setOutcome({
            attempt: currentAttempt,
            kind: "error",
            message: testSendErrorMessage(error),
          });
        },
        onSettled: () => {
          requestAnimationFrame(() =>
            (successRef.current ?? errorRef.current)?.focus()
          );
        },
        onSuccess: (data) => {
          setOutcome({
            attempt: currentAttempt,
            kind: "success",
            messageId: data.messageId,
          });
        },
      }
    );
  };

  const sent = outcome?.kind === "success";

  return (
    <ActionDialog
      actionLabel={sent ? "Send another" : "Send test"}
      busy={sendTest.isPending}
      description={`Sends a test copy of “${step.subject}” through this step’s provider connection without creating a run. Limited to 10 test emails every 10 minutes.`}
      dismissLabel={sent ? "Done" : "Cancel"}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={recipientRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Send a test email"
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        <div className="flex flex-col gap-1.5">
          <label
            className="text-base font-medium text-kumo-strong"
            htmlFor={recipientId}
            id={recipientLabelId}
          >
            Recipient email
          </label>
          <Input
            aria-describedby={
              recipientError === null ? undefined : recipientErrorId
            }
            aria-invalid={recipientError !== null || undefined}
            aria-labelledby={recipientLabelId}
            autoComplete="email"
            className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
            id={recipientId}
            onChange={(event) => {
              setRecipient(event.target.value);

              if (recipientError !== null) {
                setRecipientError(null);
              }

              if (outcome !== null) {
                setOutcome(null);
              }
            }}
            ref={recipientRef}
            type="email"
            value={recipient}
          />
          {recipientError === null ? null : (
            <p
              className="text-xs text-kumo-danger"
              id={recipientErrorId}
              role="alert"
            >
              {recipientError}
            </p>
          )}
        </div>

        {outcome?.kind === "success" ? (
          <output
            className="block rounded-lg border border-kumo-hairline bg-kumo-elevated px-3.5 py-2.5 text-sm outline-none"
            key={outcome.attempt}
            ref={successRef}
            tabIndex={-1}
          >
            <p className="font-medium text-kumo-strong">Test email sent</p>
            <p className="mt-0.5 text-xs text-kumo-subtle">
              Message ID:{" "}
              <span className="mq-inline-mono break-all">
                {outcome.messageId}
              </span>
            </p>
          </output>
        ) : null}

        {outcome?.kind === "error" ? (
          <div
            className="outline-none"
            key={outcome.attempt}
            ref={errorRef}
            tabIndex={-1}
          >
            <Banner
              icon={<WarningCircleIcon />}
              role="alert"
              title={outcome.message}
              variant="error"
            />
          </div>
        ) : null}
      </form>
    </ActionDialog>
  );
};

const SendStepPreviewFrame = ({
  from,
  html,
  organization,
  preheader,
  subject,
  text,
}: {
  readonly from: { readonly email: string; readonly name: string | null };
  readonly html: string;
  readonly organization: Organization;
  readonly preheader?: string | null;
  readonly subject: string;
  readonly text: string;
}) => {
  const [format, setFormat] = useState<PreviewFormat>("html");
  const [viewport, setViewport] = useState<PreviewViewport>("desktop");
  const [theme, setTheme] = useState<PreviewTheme>("light");
  const picker = useContactPicker(organization.id);
  const chosenContact = picker.selectedContact;

  const clientContext = useMemo(
    () =>
      chosenContact === undefined
        ? { email: SAMPLE_EMAIL }
        : { email: chosenContact.email, fields: chosenContact.fields },
    [chosenContact]
  );

  const renderedSubject = useMemo(
    () => renderMergeTagsSubject(subject, clientContext),
    [clientContext, subject]
  );

  const renderedPreheader = useMemo(() => {
    const normalized = normalizePreheaderText(preheader);

    return normalized === null
      ? null
      : renderMergeTagsSubject(normalized, clientContext);
  }, [clientContext, preheader]);

  const renderedHtml = useMemo(
    () =>
      withPreheaderHtml(
        appendPreviewFooter(
          renderMergeTagsHtml(html, clientContext),
          organization
        ),
        renderedPreheader
      ),
    [clientContext, html, organization, renderedPreheader]
  );

  const plainText = useMemo(() => {
    if (format !== "text") {
      return "";
    }

    const addressLine =
      organization.postalAddress === null
        ? ADDRESS_SLOT
        : postalAddressLine(organization.name, organization.postalAddress);

    return withFooterText(renderMergeTagsText(text, clientContext), {
      addressLine,
      legalFooter: organization.legalFooter,
      locale: organization.recipientLocale,
      preferencesUrl: "#",
      unsubscribeUrl: "#",
    });
  }, [
    clientContext,
    format,
    organization.legalFooter,
    organization.name,
    organization.postalAddress,
    organization.recipientLocale,
    text,
  ]);

  const mobile = format === "html" && viewport === "mobile";

  return (
    <div className="overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
      <PreviewToolbar
        format={format}
        onFormat={setFormat}
        onTheme={setTheme}
        onViewport={setViewport}
        picker={picker}
        theme={theme}
        viewport={viewport}
      />

      <div className={mobile ? "bg-kumo-recessed px-5 py-4" : ""}>
        <div
          className="mq-preview-card"
          data-preview-flush={mobile ? undefined : "true"}
          data-preview-theme={theme}
          data-preview-viewport={format === "text" ? "desktop" : viewport}
        >
          <InboxHeader
            from={from}
            preheader={renderedPreheader}
            subject={renderedSubject}
          />
          {format === "html" ? (
            <EmailPreview
              bare
              className="h-96"
              dark={theme === "dark"}
              html={renderedHtml}
            />
          ) : (
            <pre className="h-96 max-w-full min-w-0 overflow-auto px-5 py-4 font-sans text-sm leading-6 whitespace-pre-wrap text-inherit">
              {plainText}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
};

/**
 * Sandboxed email preview dialog for a Send email Step, matching Campaign
 * preview with Desktop/Mobile, Light/Dark, Contact merge-tag preview, custom
 * plain-text body, and Organization postal address footer.
 */
export const SendStepPreviewDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
  step,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly step: AutomationSendStep;
}) => {
  const instanceStatus = useInstanceStatus();

  const effectiveHtml = useMemo(
    () => effectiveSendStepHtml(step, organization),
    [organization, step]
  );

  return (
    <ActionDialog
      busy={false}
      description="Preview how this email renders with merge tags and your organization footer."
      dismissLabel="Close"
      finalFocus={finalFocus}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Email preview"
    >
      <div className="flex flex-col gap-3">
        {step.text !== null && step.text.trim() !== "" ? (
          <SendStepPreviewFrame
            from={{ email: step.fromEmail, name: step.fromName }}
            html={effectiveHtml}
            organization={organization}
            preheader={step.preheader}
            subject={step.subject}
            text={step.text}
          />
        ) : (
          <CampaignPreviewFrame
            className="h-96"
            from={{ email: step.fromEmail, name: step.fromName }}
            html={effectiveHtml}
            organization={organization}
            preheader={step.preheader}
            subject={step.subject}
          />
        )}
        <EmailClipMeter
          html={effectiveHtml}
          organization={organization}
          preheader={step.preheader}
          publicPagesOrigin={instanceStatus.data?.publicPagesOrigin}
          targetKind="automation"
          trackClicks={step.trackClicks}
          trackOpens={step.trackOpens}
        />
        <AppleLintNotice html={effectiveHtml} />
      </div>
    </ActionDialog>
  );
};

const VisualSurface = ({
  documentValue,
  editorRef,
  fields,
  onChangeDocument,
  onClearError,
  onError,
  organization,
  subject,
}: {
  readonly documentValue: BlocksDocument;
  readonly editorRef: React.RefObject<MailquiltEditor | null>;
  readonly fields: readonly ContactField[];
  readonly onChangeDocument: (doc: BlocksDocument) => void;
  readonly onClearError: () => void;
  readonly onError: (message: string) => void;
  readonly organization: Organization;
  readonly subject: string;
}) => {
  const mode = useResolvedMode();
  const [loaded, setLoaded] = useState(isEditorElementDefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const localRef = useRef<MailquiltEditor | null>(null);
  const onChangeRef = useRef(onChangeDocument);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onChangeRef.current = onChangeDocument;
  }, [onChangeDocument]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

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
        if (!cancelled) {
          const reason = error instanceof Error ? error.message : String(error);
          const msg = `The visual editor couldn’t load: ${reason}`;
          setLoadError(msg);
          onErrorRef.current(msg);
        }
      }
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [loadError, loaded]);

  const setNode = useCallback(
    (node: MailquiltEditor | null) => {
      localRef.current = node;
      editorRef.current = node;
      setMounted(node !== null);
    },
    [editorRef]
  );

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

  const mergeTags = useMemo(
    () => [
      {
        group: "Contact",
        label: "Email",
        name: "email",
        sample: "reader@example.com",
      },
      ...fields.map((field) => ({
        group: "Custom fields",
        label: field.name,
        name: field.key,
        sample: sampleForField(field),
      })),
    ],
    [fields]
  );

  const instanceStatus = useInstanceStatus();
  const imageUploadsEnabled = instanceStatus.data?.imageUploadsEnabled === true;

  const media = useMemo<MediaLibraryProvider>(
    () => ({
      list: (query) => listEditorImages(organization.id, query),
    }),
    [organization.id]
  );

  const uploadImage = useMemo(
    () =>
      imageUploadsEnabled
        ? (file: File, options: { readonly signal: AbortSignal }) =>
            uploadEditorImage(organization.id, file, options)
        : undefined,
    [imageUploadsEnabled, organization.id]
  );

  if (loadError !== null) {
    return (
      <div className="flex min-h-96 items-center justify-center px-5 py-4">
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

  if (!loaded) {
    return (
      <div className="flex min-h-96 flex-col items-center justify-center">
        <PatchLoader />
        <span className="sr-only">Loading visual editor</span>
      </div>
    );
  }

  return (
    <mailquilt-editor
      checkRules={TEMPLATE_CHECK_RULES}
      chrome="docked"
      className="block min-h-[540px] w-full flex-1"
      media={media}
      mergeTagSyntax="liquid"
      mergeTags={mergeTags}
      ref={setNode}
      sender={organization.name}
      subject={subject === "" ? undefined : subject}
      theme={mode}
      uploadImage={uploadImage}
    />
  );
};

const activeElementInsideDialog = (
  dialog: HTMLDialogElement | null,
  fallback: HTMLButtonElement | null
) => {
  const active = document.activeElement;

  return active instanceof HTMLElement &&
    dialog?.contains(active) === true &&
    active !== dialog
    ? active
    : fallback;
};

const isSendEditorDirty = ({
  doc,
  editorMode,
  hasDocument,
  html,
  htmlEditedSinceExport,
  initialDocJson,
  initialFormat,
  initialHadDocument,
  initialMarkdown,
  markdown,
  stepHtml,
  stepText,
  text,
  textEditedSinceExport,
}: {
  readonly doc: BlocksDocument;
  readonly editorMode: EditorMode;
  readonly hasDocument: boolean;
  readonly html: string;
  readonly htmlEditedSinceExport: boolean;
  readonly initialDocJson: string | null;
  readonly initialFormat: AutomationSendFormat;
  readonly initialHadDocument: boolean;
  readonly initialMarkdown: string;
  readonly markdown: string;
  readonly stepHtml: string;
  readonly stepText: string | null;
  readonly text: string;
  readonly textEditedSinceExport: boolean;
}) => {
  if (editorMode === "markdown") {
    if (markdown !== initialMarkdown || text !== (stepText ?? "")) {
      return true;
    }

    if (initialFormat === "markdown") {
      return false;
    }

    if (initialHadDocument) {
      return (
        !hasDocument ||
        JSON.stringify(doc) !== initialDocJson ||
        htmlEditedSinceExport ||
        textEditedSinceExport
      );
    }

    return html !== stepHtml;
  }

  if (initialFormat === "markdown") {
    return true;
  }

  if (!initialHadDocument) {
    return hasDocument || html !== stepHtml || text !== (stepText ?? "");
  }

  return (
    JSON.stringify(doc) !== initialDocJson ||
    htmlEditedSinceExport ||
    textEditedSinceExport
  );
};

const exportVisualEmail = async (
  editor: MailquiltEditor | null,
  doc: BlocksDocument
) => {
  if (editor === null) {
    return {
      error: "The visual editor is still loading. Try again.",
      ok: false as const,
    };
  }

  const decodedDocument = decodeTemplateDocument(doc);

  if (Option.isNone(decodedDocument)) {
    return {
      error: "The visual editor document isn’t valid.",
      ok: false as const,
    };
  }

  const exportedHtml = await editor.exportHtml();
  const exportedText = editor.exportText();
  const exportedPlainText = exportedText.trim() === "" ? null : exportedText;

  if (exportedHtml.trim() === "") {
    return {
      error: "Add content to your email before applying changes.",
      ok: false as const,
    };
  }

  if (campaignHtmlBytes(exportedHtml) > MAX_CAMPAIGN_HTML_BYTES) {
    return {
      error: `Email HTML must stay under ${MAX_HTML_KB} KB.`,
      ok: false as const,
    };
  }

  if (
    templateDocumentBytes(decodedDocument.value) > MAX_TEMPLATE_SOURCE_BYTES
  ) {
    return {
      error: `The visual editor document must stay under ${MAX_SOURCE_KB} KB.`,
      ok: false as const,
    };
  }

  if (
    exportedPlainText !== null &&
    campaignHtmlBytes(exportedPlainText) > MAX_TEMPLATE_TEXT_BYTES
  ) {
    return {
      error: `Plain text must stay under ${MAX_TEXT_KB} KB.`,
      ok: false as const,
    };
  }

  if (
    templateContentBytes({
      document: decodedDocument.value,
      html: exportedHtml,
      text: exportedPlainText,
    }) > MAX_TEMPLATE_CONTENT_BYTES
  ) {
    return {
      error: `Email content exceeds the ${MAX_COMBINED_KB} KB limit (document, HTML, and plain text combined). Trim content before saving.`,
      ok: false as const,
    };
  }

  return {
    document: doc,
    html: exportedHtml,
    ok: true as const,
    text: exportedPlainText,
  };
};

const HtmlEditorPane = ({
  bodyError,
  html,
  htmlId,
  htmlTextareaRef,
  keepingDocument,
  onChangeHtml,
  onChangeText,
  organization,
  overBudget,
  preheader,
  showDetachNotice,
  sizeKb,
  text,
  textError,
  textId,
  textInvalid,
  textTextareaRef,
  trackClicks,
  trackOpens,
}: {
  readonly bodyError: string | null;
  readonly html: string;
  readonly htmlId: string;
  readonly htmlTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
  readonly keepingDocument: boolean;
  readonly onChangeHtml: (value: string) => void;
  readonly onChangeText: (value: string) => void;
  readonly organization: Organization;
  readonly overBudget: boolean;
  readonly preheader: string | null;
  readonly showDetachNotice: boolean;
  readonly sizeKb: string;
  readonly text: string;
  readonly textError: string | null;
  readonly textId: string;
  readonly textInvalid: boolean;
  readonly textTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
  readonly trackClicks: boolean;
  readonly trackOpens: boolean;
}) => {
  const instanceStatus = useInstanceStatus();
  const bodyErrorId = useId();
  const bodyHintId = useId();
  const textErrorId = useId();
  const bodyInvalid = overBudget || bodyError !== null;

  return (
    <div className="flex flex-1 flex-col gap-4 px-5 py-4 max-sm:px-4">
      {showDetachNotice ? (
        <output className="block">
          <Banner
            icon={<WarningCircleIcon />}
            title="Applying raw HTML edits detaches the visual design and saves this step as HTML-only."
            variant="alert"
          />
        </output>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
          <label
            className="shrink-0 text-base font-medium whitespace-nowrap text-kumo-strong"
            htmlFor={htmlId}
          >
            Email HTML
          </label>
          <span
            className={`text-xs tabular-nums ${overBudget ? "text-kumo-danger" : "text-kumo-subtle"}`}
          >
            {keepingDocument
              ? `${sizeKb} KB of ${MAX_COMBINED_KB} KB combined`
              : `${sizeKb} KB of ${MAX_HTML_KB} KB`}
          </span>
        </div>
        <Textarea
          aria-describedby={
            bodyError === null ? bodyHintId : `${bodyErrorId} ${bodyHintId}`
          }
          aria-invalid={bodyInvalid || undefined}
          className={`min-h-72 w-full font-mono text-sm max-sm:text-lg pointer-coarse:text-lg ${bodyInvalid ? "!ring-kumo-danger" : ""}`}
          id={htmlId}
          onChange={(event) => onChangeHtml(event.target.value)}
          ref={htmlTextareaRef}
          rows={14}
          spellCheck={false}
          value={html}
        />
        {bodyError === null ? null : (
          <p className="text-xs text-kumo-danger" id={bodyErrorId} role="alert">
            {bodyError}
          </p>
        )}
        <p className="text-xs text-kumo-subtle" id={bodyHintId}>
          Use Liquid merge tags such as{" "}
          <code className="mq-inline-mono">{"{{ email }}"}</code> or custom
          field keys. Mailquilt adds unsubscribe links and your organization
          postal address automatically.
        </p>
        <EmailClipMeter
          html={html}
          organization={organization}
          preheader={preheader}
          publicPagesOrigin={instanceStatus.data?.publicPagesOrigin}
          showBanner={false}
          targetKind="automation"
          trackClicks={trackClicks}
          trackOpens={trackOpens}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
          <label
            className="shrink-0 text-base font-medium whitespace-nowrap text-kumo-strong"
            htmlFor={textId}
          >
            Plain text
          </label>
          <span className="text-xs text-kumo-subtle">
            Optional (generated from HTML when blank)
          </span>
        </div>
        <Textarea
          aria-describedby={textError === null ? undefined : textErrorId}
          aria-invalid={textInvalid || textError !== null || undefined}
          className={`w-full font-mono text-sm max-sm:text-lg pointer-coarse:text-lg ${textInvalid || textError !== null ? "!ring-kumo-danger" : ""}`}
          id={textId}
          onChange={(event) => onChangeText(event.target.value)}
          ref={textTextareaRef}
          rows={4}
          value={text}
        />
        {textError === null ? null : (
          <p className="text-xs text-kumo-danger" id={textErrorId} role="alert">
            {textError}
          </p>
        )}
      </div>
    </div>
  );
};

const MarkdownEditorPane = ({
  bodyError,
  compiledHtml,
  markdown,
  markdownId,
  markdownTextareaRef,
  onChangeMarkdown,
  onChangeText,
  organization,
  overBudget,
  preheader,
  sizeKb,
  text,
  textError,
  textId,
  textInvalid,
  textTextareaRef,
  trackClicks,
  trackOpens,
}: {
  readonly bodyError: string | null;
  readonly compiledHtml: string;
  readonly markdown: string;
  readonly markdownId: string;
  readonly markdownTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
  readonly onChangeMarkdown: (value: string) => void;
  readonly onChangeText: (value: string) => void;
  readonly organization: Organization;
  readonly overBudget: boolean;
  readonly preheader: string | null;
  readonly sizeKb: string;
  readonly text: string;
  readonly textError: string | null;
  readonly textId: string;
  readonly textInvalid: boolean;
  readonly textTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
  readonly trackClicks: boolean;
  readonly trackOpens: boolean;
}) => {
  const instanceStatus = useInstanceStatus();
  const bodyErrorId = useId();
  const bodyHintId = useId();
  const textErrorId = useId();
  const bodyInvalid = overBudget || bodyError !== null;

  return (
    <div className="flex flex-1 flex-col gap-4 px-5 py-4 max-sm:px-4">
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
          <label
            className="shrink-0 text-base font-medium whitespace-nowrap text-kumo-strong"
            htmlFor={markdownId}
          >
            Email Markdown
          </label>
          <span
            className={`text-xs tabular-nums ${overBudget ? "text-kumo-danger" : "text-kumo-subtle"}`}
          >
            {sizeKb} KB of {MAX_MARKDOWN_KB} KB
          </span>
        </div>
        <Textarea
          aria-describedby={
            bodyError === null ? bodyHintId : `${bodyErrorId} ${bodyHintId}`
          }
          aria-invalid={bodyInvalid || undefined}
          className={`min-h-72 w-full font-mono text-sm max-sm:text-lg pointer-coarse:text-lg ${bodyInvalid ? "!ring-kumo-danger" : ""}`}
          id={markdownId}
          onChange={(event) => onChangeMarkdown(event.target.value)}
          placeholder="Write your email in Markdown..."
          ref={markdownTextareaRef}
          rows={14}
          spellCheck={true}
          value={markdown}
        />
        {bodyError === null ? null : (
          <p className="text-xs text-kumo-danger" id={bodyErrorId} role="alert">
            {bodyError}
          </p>
        )}
        <p className="text-xs text-kumo-subtle" id={bodyHintId}>
          Styled with your organization’s Brand Kit. Use{" "}
          <code className="mq-inline-mono">[[Button label]](https://...)</code>{" "}
          for buttons and{" "}
          <code className="mq-inline-mono">{"{{ email }}"}</code> for merge
          tags.
        </p>
        <EmailClipMeter
          html={compiledHtml}
          organization={organization}
          preheader={preheader}
          publicPagesOrigin={instanceStatus.data?.publicPagesOrigin}
          showBanner={false}
          targetKind="automation"
          trackClicks={trackClicks}
          trackOpens={trackOpens}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
          <label
            className="shrink-0 text-base font-medium whitespace-nowrap text-kumo-strong"
            htmlFor={textId}
          >
            Plain text
          </label>
          <span className="text-xs text-kumo-subtle">
            Optional (generated from Markdown when blank)
          </span>
        </div>
        <Textarea
          aria-describedby={textError === null ? undefined : textErrorId}
          aria-invalid={textInvalid || textError !== null || undefined}
          className={`w-full font-mono text-sm max-sm:text-lg pointer-coarse:text-lg ${textInvalid || textError !== null ? "!ring-kumo-danger" : ""}`}
          id={textId}
          onChange={(event) => onChangeText(event.target.value)}
          ref={textTextareaRef}
          rows={4}
          value={text}
        />
        {textError === null ? null : (
          <p className="text-xs text-kumo-danger" id={textErrorId} role="alert">
            {textError}
          </p>
        )}
      </div>
    </div>
  );
};

const EDITOR_MODE_ORDER: readonly EditorMode[] = ["html", "markdown", "visual"];

const handleEditorModeTabKeyDown = ({
  controlsDisabled,
  editorMode,
  event,
  onSelectMode,
}: {
  readonly controlsDisabled: boolean;
  readonly editorMode: EditorMode;
  readonly event: React.KeyboardEvent<HTMLButtonElement>;
  readonly onSelectMode: (mode: EditorMode, fromKeyboard: boolean) => void;
}) => {
  if (
    controlsDisabled ||
    (event.key !== "ArrowLeft" &&
      event.key !== "ArrowRight" &&
      event.key !== "Home" &&
      event.key !== "End")
  ) {
    return;
  }

  event.preventDefault();
  const currentIndex = EDITOR_MODE_ORDER.indexOf(editorMode);
  let nextMode: EditorMode = editorMode;

  if (event.key === "Home") {
    nextMode = "html";
  } else if (event.key === "End") {
    nextMode = "visual";
  } else if (event.key === "ArrowRight") {
    nextMode =
      EDITOR_MODE_ORDER[(currentIndex + 1) % EDITOR_MODE_ORDER.length] ??
      "html";
  } else {
    nextMode =
      EDITOR_MODE_ORDER[
        (currentIndex - 1 + EDITOR_MODE_ORDER.length) % EDITOR_MODE_ORDER.length
      ] ?? "visual";
  }

  if (nextMode === editorMode) {
    return;
  }

  onSelectMode(nextMode, true);
};

const EditorModeTabs = ({
  controlsDisabled,
  editorMode,
  htmlTabRef,
  markdownTabRef,
  onSelectMode,
  switchingMode,
  visualTabRef,
}: {
  readonly controlsDisabled: boolean;
  readonly editorMode: EditorMode;
  readonly htmlTabRef: React.RefObject<HTMLButtonElement | null>;
  readonly markdownTabRef: React.RefObject<HTMLButtonElement | null>;
  readonly onSelectMode: (mode: EditorMode, fromKeyboard: boolean) => void;
  readonly switchingMode: boolean;
  readonly visualTabRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) =>
    handleEditorModeTabKeyDown({
      controlsDisabled,
      editorMode,
      event,
      onSelectMode,
    });

  return (
    <div
      aria-label="Editor mode"
      className="mq-auto-tabs order-3 h-8 shrink-0 max-sm:grid! max-sm:h-10! max-sm:w-full max-sm:grid-cols-3 sm:order-2"
      role="tablist"
    >
      <button
        aria-busy={switchingMode || undefined}
        aria-disabled={controlsDisabled || undefined}
        aria-selected={editorMode === "html"}
        className="mq-auto-tab h-full! aria-disabled:cursor-not-allowed aria-disabled:opacity-60 max-sm:w-full max-sm:px-2"
        onClick={() => {
          if (!controlsDisabled) {
            onSelectMode("html", false);
          }
        }}
        onKeyDown={onKeyDown}
        ref={htmlTabRef}
        role="tab"
        tabIndex={editorMode === "html" ? 0 : -1}
        type="button"
      >
        HTML
      </button>
      <button
        aria-disabled={controlsDisabled || undefined}
        aria-selected={editorMode === "markdown"}
        className="mq-auto-tab h-full! aria-disabled:cursor-not-allowed aria-disabled:opacity-60 max-sm:w-full max-sm:px-2"
        onClick={() => {
          if (!controlsDisabled) {
            onSelectMode("markdown", false);
          }
        }}
        onKeyDown={onKeyDown}
        ref={markdownTabRef}
        role="tab"
        tabIndex={editorMode === "markdown" ? 0 : -1}
        type="button"
      >
        Markdown
      </button>
      <button
        aria-disabled={controlsDisabled || undefined}
        aria-selected={editorMode === "visual"}
        className="mq-auto-tab h-full! aria-disabled:cursor-not-allowed aria-disabled:opacity-60 max-sm:w-full max-sm:px-2"
        onClick={() => {
          if (!controlsDisabled) {
            onSelectMode("visual", false);
          }
        }}
        onKeyDown={onKeyDown}
        ref={visualTabRef}
        role="tab"
        tabIndex={editorMode === "visual" ? 0 : -1}
        type="button"
      >
        Visual editor
      </button>
    </div>
  );
};

const markdownBudgetFor = ({
  compiledMarkdownHtml,
  markdown,
}: {
  readonly compiledMarkdownHtml: string;
  readonly markdown: string;
}) => {
  const markdownBytes = markdown === "" ? 0 : campaignHtmlBytes(markdown);

  const sizeKb = (Math.ceil((markdownBytes / 1024) * 10) / 10).toFixed(1);
  const overSource = markdownBytes > MAX_AUTOMATION_SEND_MARKDOWN_BYTES;

  const overRendered =
    compiledMarkdownHtml !== "" &&
    campaignHtmlBytes(compiledMarkdownHtml) > MAX_CAMPAIGN_HTML_BYTES;

  let liveError: string | null = null;

  if (overSource) {
    liveError = `Markdown source must stay under ${MAX_MARKDOWN_KB} KB.`;
  } else if (overRendered) {
    liveError = `Rendered email HTML from Markdown must stay under ${MAX_HTML_KB} KB.`;
  }

  return {
    liveError,
    overBudget: overSource || overRendered,
    sizeKb,
  };
};

const isFocusReadyForMode = (
  editorMode: EditorMode,
  pending: PendingFocusTarget
) => {
  if (editorMode !== "html" && pending === "html-textarea") {
    return false;
  }

  if (editorMode !== "markdown" && pending === "markdown-textarea") {
    return false;
  }

  return !(editorMode !== "visual" && pending === "visual-tab");
};

const EditorDialogBody = ({
  activeMarkdownBodyError,
  bodyError,
  compiledMarkdownHtml,
  doc,
  editorMode,
  editorRef,
  fields,
  hasDocument,
  html,
  htmlEditedSinceExport,
  htmlId,
  htmlOverBudget,
  htmlSizeKb,
  htmlTextareaRef,
  keepingDocument,
  markdown,
  markdownId,
  markdownOverBudget,
  markdownSizeKb,
  markdownTextareaRef,
  nextText,
  onChangeDoc,
  onChangeHtml,
  onChangeMarkdown,
  onChangeText,
  onClearVisualError,
  onVisualError,
  organization,
  step,
  text,
  textError,
  textId,
  textTextareaRef,
}: {
  readonly activeMarkdownBodyError: string | null;
  readonly bodyError: string | null;
  readonly compiledMarkdownHtml: string;
  readonly doc: BlocksDocument;
  readonly editorMode: EditorMode;
  readonly editorRef: React.RefObject<MailquiltEditor | null>;
  readonly fields: readonly ContactField[];
  readonly hasDocument: boolean;
  readonly html: string;
  readonly htmlEditedSinceExport: boolean;
  readonly htmlId: string;
  readonly htmlOverBudget: boolean;
  readonly htmlSizeKb: string;
  readonly htmlTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
  readonly keepingDocument: boolean;
  readonly markdown: string;
  readonly markdownId: string;
  readonly markdownOverBudget: boolean;
  readonly markdownSizeKb: string;
  readonly markdownTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
  readonly nextText: string | null;
  readonly onChangeDoc: (doc: BlocksDocument) => void;
  readonly onChangeHtml: (value: string) => void;
  readonly onChangeMarkdown: (value: string) => void;
  readonly onChangeText: (value: string) => void;
  readonly onClearVisualError: () => void;
  readonly onVisualError: (message: string) => void;
  readonly organization: Organization;
  readonly step: AutomationSendStep;
  readonly text: string;
  readonly textError: string | null;
  readonly textId: string;
  readonly textTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
}) => {
  const textInvalid = plainTextValidationError(nextText) !== null;

  if (editorMode === "visual") {
    return (
      <VisualSurface
        documentValue={doc}
        editorRef={editorRef}
        fields={fields}
        onChangeDocument={onChangeDoc}
        onClearError={onClearVisualError}
        onError={onVisualError}
        organization={organization}
        subject={step.subject}
      />
    );
  }

  if (editorMode === "markdown") {
    return (
      <MarkdownEditorPane
        bodyError={activeMarkdownBodyError}
        compiledHtml={compiledMarkdownHtml}
        markdown={markdown}
        markdownId={markdownId}
        markdownTextareaRef={markdownTextareaRef}
        onChangeMarkdown={onChangeMarkdown}
        onChangeText={onChangeText}
        organization={organization}
        overBudget={markdownOverBudget}
        preheader={step.preheader}
        sizeKb={markdownSizeKb}
        text={text}
        textError={textError}
        textId={textId}
        textInvalid={textInvalid}
        textTextareaRef={textTextareaRef}
        trackClicks={step.trackClicks}
        trackOpens={step.trackOpens}
      />
    );
  }

  return (
    <HtmlEditorPane
      bodyError={bodyError}
      html={html}
      htmlId={htmlId}
      htmlTextareaRef={htmlTextareaRef}
      keepingDocument={keepingDocument}
      onChangeHtml={onChangeHtml}
      onChangeText={onChangeText}
      organization={organization}
      overBudget={htmlOverBudget}
      preheader={step.preheader}
      showDetachNotice={hasDocument && htmlEditedSinceExport}
      sizeKb={htmlSizeKb}
      text={text}
      textError={textError}
      textId={textId}
      textInvalid={textInvalid}
      textTextareaRef={textTextareaRef}
      trackClicks={step.trackClicks}
      trackOpens={step.trackOpens}
    />
  );
};

const initialEditorSettingsFor = (
  step: AutomationSendStep,
  initialDocument: BlocksDocument | null
) => {
  const initialHadDocument = initialDocument !== null;

  const initialFormat: AutomationSendFormat =
    !initialHadDocument && step.format === "markdown" ? "markdown" : "html";

  const initialEditorMode: EditorMode = initialHadDocument
    ? "visual"
    : initialFormat;

  const initialMarkdown =
    initialFormat === "markdown" ? (step.markdown ?? "") : "";

  return {
    initialEditorMode,
    initialFormat,
    initialHadDocument,
    initialMarkdown,
  };
};

/**
 * Full-screen modal editor for a Send email Step, offering raw HTML,
 * Brand-Kit-styled Markdown, and visual `@mailquilt/editor` modes plus
 * optional plain-text override.
 */
export const SendStepEmailEditorDialog = ({
  fields,
  finalFocus,
  initialDocument,
  onClose,
  onSave,
  open,
  organization,
  step,
}: {
  readonly fields: readonly ContactField[];
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly initialDocument: BlocksDocument | null;
  readonly onClose: () => void;
  readonly onSave: (next: {
    readonly document: BlocksDocument | null;
    readonly format: AutomationSendFormat;
    readonly html: string;
    readonly markdown: string | null;
    readonly text: string | null;
  }) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly step: AutomationSendStep;
}) => {
  const {
    initialEditorMode,
    initialFormat,
    initialHadDocument,
    initialMarkdown,
  } = initialEditorSettingsFor(step, initialDocument);

  const initialDocJson = useMemo(
    () => (initialDocument === null ? null : JSON.stringify(initialDocument)),
    [initialDocument]
  );

  const [editorMode, setEditorMode] = useState<EditorMode>(initialEditorMode);
  const [hasDocument, setHasDocument] = useState(initialHadDocument);
  const [html, setHtml] = useState(step.html);
  const [markdown, setMarkdown] = useState(initialMarkdown);
  const [text, setText] = useState(step.text ?? "");
  const [htmlEditedSinceExport, setHtmlEditedSinceExport] = useState(false);
  const [discardedHtmlOnSwitch, setDiscardedHtmlOnSwitch] = useState(false);
  const [textEditedSinceExport, setTextEditedSinceExport] = useState(false);

  const [doc, setDoc] = useState<BlocksDocument>(
    () => initialDocument ?? createEmail()
  );

  const [saving, setSaving] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);

  const [pendingConfirm, setPendingConfirm] =
    useState<PendingEditorConfirm | null>(null);

  const [visualError, setVisualError] = useState<string | null>(null);
  const [bodyError, setBodyError] = useState<string | null>(null);
  const [textError, setTextError] = useState<string | null>(null);
  const [prevOpen, setPrevOpen] = useState(open);

  const resetForOpen = () => {
    setEditorMode(initialEditorMode);
    setHasDocument(initialHadDocument);
    setHtml(step.html);
    setMarkdown(initialMarkdown);
    setText(step.text ?? "");
    setHtmlEditedSinceExport(false);
    setDiscardedHtmlOnSwitch(false);
    setTextEditedSinceExport(false);
    setDoc(initialDocument ?? createEmail());
    setSaving(false);
    setSwitchingMode(false);
    setPendingConfirm(null);
    setVisualError(null);
    setBodyError(null);
    setTextError(null);
  };

  if (prevOpen !== open) {
    setPrevOpen(open);

    if (open) {
      resetForOpen();
    }
  }

  const editorRef = useRef<MailquiltEditor | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const htmlTabRef = useRef<HTMLButtonElement>(null);
  const markdownTabRef = useRef<HTMLButtonElement>(null);
  const visualTabRef = useRef<HTMLButtonElement>(null);
  const htmlTextareaRef = useRef<HTMLTextAreaElement>(null);
  const markdownTextareaRef = useRef<HTMLTextAreaElement>(null);
  const textTextareaRef = useRef<HTMLTextAreaElement>(null);
  const confirmCancelRef = useRef<HTMLButtonElement>(null);
  const confirmReturnFocusRef = useRef<HTMLElement | null>(null);
  const pendingFocusRef = useRef<PendingFocusTarget | null>(null);

  const dialogStateRef = useRef({ editorMode, pendingConfirm });
  const escapeActionRef = useRef<(() => void) | null>(null);
  const htmlId = useId();
  const markdownId = useId();
  const textId = useId();

  const isDirty = isSendEditorDirty({
    doc,
    editorMode,
    hasDocument,
    html,
    htmlEditedSinceExport,
    initialDocJson,
    initialFormat,
    initialHadDocument,
    initialMarkdown,
    markdown,
    stepHtml: step.html,
    stepText: step.text,
    text,
    textEditedSinceExport,
  });

  const keepingDocument = hasDocument && !htmlEditedSinceExport;
  const nextText = text.trim() === "" ? null : text;

  const effectiveDocument = useMemo(
    () =>
      keepingDocument && textEditedSinceExport
        ? applyPlainTextToDocument(doc, nextText)
        : doc,
    [doc, keepingDocument, nextText, textEditedSinceExport]
  );

  const decodedEffectiveDocument = useMemo(
    () =>
      open && editorMode === "html" && keepingDocument
        ? decodeTemplateDocument(effectiveDocument)
        : Option.none(),
    [editorMode, effectiveDocument, keepingDocument, open]
  );

  const compiledMarkdownHtml = useMemo(
    () =>
      open && editorMode === "markdown" && markdown.trim() !== ""
        ? renderMarkdownEmailHtml(markdown, {
            brandKit: organization.brandKit,
            organizationName: organization.name,
          })
        : "",
    [editorMode, markdown, open, organization.brandKit, organization.name]
  );

  const closeImmediately = () => {
    confirmReturnFocusRef.current = null;
    pendingFocusRef.current = null;
    onClose();
    finalFocus.current?.focus();
  };

  const rememberConfirmTrigger = () => {
    confirmReturnFocusRef.current = activeElementInsideDialog(
      dialogRef.current,
      closeRef.current
    );
  };

  const dismissConfirm = () => {
    const target = confirmReturnFocusRef.current ?? closeRef.current;

    confirmReturnFocusRef.current = null;
    pendingFocusRef.current = target;
    setPendingConfirm(null);
  };

  const requestClose = () => {
    if (saving || switchingMode) {
      return;
    }

    if (pendingConfirm !== null) {
      dismissConfirm();

      return;
    }

    if (isDirty) {
      rememberConfirmTrigger();
      setPendingConfirm({ kind: "discard" });

      return;
    }

    closeImmediately();
  };

  useEffect(() => {
    escapeActionRef.current = requestClose;
    dialogStateRef.current = { editorMode, pendingConfirm };
  });

  useEffect(() => {
    if (pendingConfirm !== null) {
      confirmCancelRef.current?.focus();
    }
  }, [pendingConfirm]);

  useEffect(() => {
    if (!open || pendingConfirm !== null || switchingMode) {
      return;
    }

    const pending = pendingFocusRef.current;

    if (pending === null || !isFocusReadyForMode(editorMode, pending)) {
      return;
    }

    pendingFocusRef.current = null;

    resolvePendingFocus(pending, {
      close: closeRef.current,
      htmlTab: htmlTabRef.current,
      htmlTextarea: htmlTextareaRef.current,
      markdownTab: markdownTabRef.current,
      markdownTextarea: markdownTextareaRef.current,
      visualTab: visualTabRef.current,
    })?.focus();
  }, [editorMode, open, pendingConfirm, switchingMode]);

  useEffect(() => {
    if (!open) {
      return;
    }

    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        escapeActionRef.current?.();

        return;
      }

      if (
        event.key === "Tab" &&
        !event.defaultPrevented &&
        dialogRef.current !== null
      ) {
        const { editorMode: mode, pendingConfirm: confirm } =
          dialogStateRef.current;

        const inVisualMode = mode === "visual" && confirm === null;

        handleEditorDialogTab({
          dialog: dialogRef.current,
          editorNode: inVisualMode ? editorRef.current : null,
          event,
          inVisualMode,
        });
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (!open) {
    return null;
  }

  const { overBudget: htmlOverBudget, sizeKb: htmlSizeKb } = htmlModeBudgetFor({
    decodedDocument: decodedEffectiveDocument,
    html,
    keepingDocument,
    text: nextText,
  });

  const {
    liveError: liveMarkdownBudgetError,
    overBudget: markdownOverBudget,
    sizeKb: markdownSizeKb,
  } = markdownBudgetFor({ compiledMarkdownHtml, markdown });

  const controlsDisabled = saving || switchingMode || pendingConfirm !== null;

  const clearErrors = () => {
    setVisualError(null);
    setBodyError(null);
    setTextError(null);
  };

  const enterVisualMode = () => {
    if (!hasDocument) {
      setDoc(createEmail());
      setHasDocument(true);
    }

    setHtmlEditedSinceExport(false);
    setDiscardedHtmlOnSwitch(false);
    setTextEditedSinceExport(false);
    setEditorMode("visual");
    clearErrors();
  };

  const enterMarkdownMode = (fromKeyboard: boolean) => {
    setHasDocument(false);
    setHtmlEditedSinceExport(false);
    pendingFocusRef.current = fromKeyboard
      ? "markdown-tab"
      : "markdown-textarea";
    setEditorMode("markdown");
    clearErrors();
  };

  const handleSwitchToHtml = async (fromKeyboard: boolean) => {
    if (editorMode === "html" || controlsDisabled) {
      return;
    }

    if (editorMode === "markdown") {
      const rendered =
        markdown.trim() === ""
          ? ""
          : renderMarkdownEmailHtml(markdown, {
              brandKit: organization.brandKit,
              organizationName: organization.name,
            });

      if (
        markdown.trim() !== "" &&
        html.trim() !== "" &&
        html !== rendered &&
        initialFormat !== "markdown" &&
        !discardedHtmlOnSwitch
      ) {
        rememberConfirmTrigger();
        setPendingConfirm({
          kind: "switch-to-html",
          reason: "markdown-overwrites-html",
        });

        return;
      }

      if (rendered !== "") {
        setHtml(rendered);
      }

      setDiscardedHtmlOnSwitch(false);
      pendingFocusRef.current = fromKeyboard ? "html-tab" : "html-textarea";
      setEditorMode("html");
      clearErrors();

      return;
    }

    if (editorRef.current === null) {
      setVisualError(
        "The visual editor is still loading. Wait a moment before switching to HTML."
      );

      return;
    }

    setSwitchingMode(true);
    clearErrors();

    try {
      const exportedHtml = await editorRef.current.exportHtml();
      const exportedText = editorRef.current.exportText();

      setHtml(exportedHtml);
      setText(exportedText);
      setHtmlEditedSinceExport(false);
      setTextEditedSinceExport(false);
      pendingFocusRef.current = fromKeyboard ? "html-tab" : "html-textarea";
      setEditorMode("html");
      setSwitchingMode(false);
    } catch (error_) {
      pendingFocusRef.current = "html-tab";
      setSwitchingMode(false);
      setVisualError(
        error_ instanceof Error
          ? error_.message
          : "Could not export HTML from the visual editor."
      );
    }
  };

  const handleSwitchToMarkdown = (fromKeyboard: boolean) => {
    if (editorMode === "markdown" || controlsDisabled) {
      return;
    }

    if (hasDocument) {
      rememberConfirmTrigger();
      setPendingConfirm({
        kind: "switch-to-markdown",
        reason: editorMode === "visual" ? "visual-design" : "html-from-visual",
      });

      return;
    }

    if (htmlEditedSinceExport && html.trim() !== "") {
      rememberConfirmTrigger();
      setPendingConfirm({
        kind: "switch-to-markdown",
        reason: "html-edits",
      });

      return;
    }

    enterMarkdownMode(fromKeyboard);
  };

  const handleSwitchToVisual = () => {
    if (editorMode === "visual" || controlsDisabled) {
      return;
    }

    if (editorMode === "markdown" && markdown.trim() !== "") {
      rememberConfirmTrigger();
      setPendingConfirm({
        kind: "switch-to-visual",
        reason: "custom-markdown",
      });

      return;
    }

    if (!hasDocument && html.trim() !== "") {
      rememberConfirmTrigger();
      setPendingConfirm({ kind: "switch-to-visual", reason: "custom-html" });

      return;
    }

    if (hasDocument && (htmlEditedSinceExport || textEditedSinceExport)) {
      rememberConfirmTrigger();
      setPendingConfirm({ kind: "switch-to-visual", reason: "html-edits" });

      return;
    }

    pendingFocusRef.current = "visual-tab";
    enterVisualMode();
  };

  const handleSelectMode = (nextMode: EditorMode, fromKeyboard: boolean) => {
    if (nextMode === "html") {
      void handleSwitchToHtml(fromKeyboard);
    } else if (nextMode === "markdown") {
      handleSwitchToMarkdown(fromKeyboard);
    } else {
      handleSwitchToVisual();
    }
  };

  const handleConfirmPending = () => {
    if (pendingConfirm === null) {
      return;
    }

    if (pendingConfirm.kind === "discard") {
      setPendingConfirm(null);
      closeImmediately();

      return;
    }

    if (pendingConfirm.kind === "switch-to-markdown") {
      confirmReturnFocusRef.current = null;
      setPendingConfirm(null);
      setDiscardedHtmlOnSwitch(true);
      enterMarkdownMode(false);

      return;
    }

    if (pendingConfirm.kind === "switch-to-html") {
      confirmReturnFocusRef.current = null;
      setPendingConfirm(null);

      if (markdown.trim() !== "") {
        setHtml(
          renderMarkdownEmailHtml(markdown, {
            brandKit: organization.brandKit,
            organizationName: organization.name,
          })
        );
      }

      setDiscardedHtmlOnSwitch(false);
      pendingFocusRef.current = "html-textarea";
      setEditorMode("html");
      clearErrors();

      return;
    }

    confirmReturnFocusRef.current = null;
    pendingFocusRef.current = "visual-tab";
    setPendingConfirm(null);
    enterVisualMode();
  };

  const handleSave = async () => {
    if (controlsDisabled) {
      return;
    }

    clearErrors();

    if (editorMode === "visual") {
      setSaving(true);

      try {
        const result = await exportVisualEmail(editorRef.current, doc);

        setSaving(false);

        if (!result.ok) {
          setVisualError(result.error);

          return;
        }

        onSave({
          document: result.document,
          format: "html",
          html: result.html,
          markdown: null,
          text: result.text,
        });
        closeImmediately();
      } catch (error_) {
        setSaving(false);
        setVisualError(
          error_ instanceof Error
            ? error_.message
            : "Could not export HTML from the visual editor."
        );
      }

      return;
    }

    if (editorMode === "markdown") {
      const renderedHtml =
        markdown.trim() === ""
          ? ""
          : renderMarkdownEmailHtml(markdown, {
              brandKit: organization.brandKit,
              organizationName: organization.name,
            });

      const mdError = markdownSaveValidationError({
        compiledHtml: renderedHtml,
        markdown,
        text: nextText,
      });

      if (mdError !== null) {
        if (mdError.field === "text") {
          setTextError(mdError.message);
          textTextareaRef.current?.focus();
        } else {
          setBodyError(mdError.message);
          markdownTextareaRef.current?.focus();
        }

        return;
      }

      onSave({
        document: null,
        format: "markdown",
        html: renderedHtml,
        markdown,
        text: nextText,
      });
      closeImmediately();

      return;
    }

    const htmlError = htmlSaveValidationError({
      decodedDocument: decodedEffectiveDocument,
      html,
      keepingDocument,
      overBudget: htmlOverBudget,
      text: nextText,
    });

    if (htmlError !== null) {
      if (plainTextValidationError(nextText) === htmlError) {
        setTextError(htmlError);
        textTextareaRef.current?.focus();
      } else {
        setBodyError(htmlError);
        htmlTextareaRef.current?.focus();
      }

      return;
    }

    onSave({
      document: keepingDocument ? effectiveDocument : null,
      format: "html",
      html,
      markdown: null,
      text: nextText,
    });
    closeImmediately();
  };

  const activeMarkdownBodyError = bodyError ?? liveMarkdownBudgetError;

  return (
    <dialog
      aria-label="Edit email content"
      aria-modal="true"
      className="fixed inset-0 z-70 m-0 flex h-full w-full max-w-none items-center justify-center border-0 bg-transparent p-3 sm:p-6"
      open
      ref={dialogRef}
    >
      <div
        aria-hidden="true"
        className="fixed inset-0 bg-(--mq-scrim)"
        data-editor-backdrop=""
        onClick={requestClose}
      />
      <div className="relative z-10 flex h-[min(90dvh,820px)] w-full max-w-6xl flex-col overflow-hidden rounded-xl bg-kumo-base shadow-sheet">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2 border-b border-kumo-hairline px-3 py-2.5 sm:flex-nowrap sm:gap-3 sm:px-4 sm:py-3">
          <h2 className="order-1 shrink-0 font-display text-display-xs font-semibold text-kumo-strong max-sm:flex-1">
            Edit email
          </h2>

          <EditorModeTabs
            controlsDisabled={controlsDisabled}
            editorMode={editorMode}
            htmlTabRef={htmlTabRef}
            markdownTabRef={markdownTabRef}
            onSelectMode={handleSelectMode}
            switchingMode={switchingMode}
            visualTabRef={visualTabRef}
          />

          <div className="order-4 flex shrink-0 items-center gap-2 max-sm:grid max-sm:w-full max-sm:grid-cols-2 sm:order-3 sm:ml-auto">
            <Button
              className="h-8 max-sm:h-10 max-sm:w-full max-sm:justify-center max-sm:text-base"
              disabled={saving || switchingMode}
              onClick={requestClose}
              size="sm"
              type="button"
              variant="secondary"
            >
              Cancel
            </Button>
            <BusyButton
              busy={saving}
              busyLabel="Applying…"
              className="h-8 max-sm:h-10 max-sm:w-full max-sm:justify-center max-sm:text-base"
              disabled={switchingMode || pendingConfirm !== null}
              onClick={() => {
                void handleSave();
              }}
              size="sm"
              type="button"
              variant="primary"
            >
              Apply content
            </BusyButton>
          </div>

          <Button
            aria-label="Close email editor"
            className="order-2 size-8.5 shrink-0 sm:order-4"
            disabled={saving || switchingMode}
            onClick={requestClose}
            ref={closeRef}
            size="sm"
            type="button"
            variant="ghost"
          >
            <XIcon aria-hidden="true" className="size-4" />
          </Button>
        </div>

        {pendingConfirm === null ? null : (
          <EditorConfirmBar
            cancelRef={confirmCancelRef}
            onCancel={dismissConfirm}
            onConfirm={handleConfirmPending}
            pending={pendingConfirm}
          />
        )}

        {editorMode === "visual" && visualError !== null ? (
          <div className="border-b border-kumo-hairline px-4 py-2.5">
            <Banner
              icon={<WarningCircleIcon />}
              role="alert"
              title={visualError}
              variant="error"
            />
          </div>
        ) : null}

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <EditorDialogBody
            activeMarkdownBodyError={activeMarkdownBodyError}
            bodyError={bodyError}
            compiledMarkdownHtml={compiledMarkdownHtml}
            doc={doc}
            editorMode={editorMode}
            editorRef={editorRef}
            fields={fields}
            hasDocument={hasDocument}
            html={html}
            htmlEditedSinceExport={htmlEditedSinceExport}
            htmlId={htmlId}
            htmlOverBudget={htmlOverBudget}
            htmlSizeKb={htmlSizeKb}
            htmlTextareaRef={htmlTextareaRef}
            keepingDocument={keepingDocument}
            markdown={markdown}
            markdownId={markdownId}
            markdownOverBudget={markdownOverBudget}
            markdownSizeKb={markdownSizeKb}
            markdownTextareaRef={markdownTextareaRef}
            nextText={nextText}
            onChangeDoc={(nextDoc) => {
              setDoc(nextDoc);
              setVisualError(null);
            }}
            onChangeHtml={(value) => {
              setHtml(value);
              setHtmlEditedSinceExport(true);
              setBodyError(null);
            }}
            onChangeMarkdown={(value) => {
              setMarkdown(value);
              setBodyError(null);
            }}
            onChangeText={(value) => {
              setText(value);
              setTextEditedSinceExport(true);
              setTextError(null);
            }}
            onClearVisualError={() => setVisualError(null)}
            onVisualError={setVisualError}
            organization={organization}
            step={step}
            text={text}
            textError={textError}
            textId={textId}
            textTextareaRef={textTextareaRef}
          />
        </div>
      </div>
    </dialog>
  );
};
