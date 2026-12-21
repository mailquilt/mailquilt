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
  campaignHtmlBytes,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_TEMPLATE_CONTENT_BYTES,
  TemplateDocument,
  templateContentBytes,
} from "@repo/domain";
import type {
  AutomationSendStep,
  ContactField,
  Organization,
  Template,
  TemplateId,
} from "@repo/domain";
import { Option, Schema } from "effect";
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

import { callApi } from "../api.ts";
import { formatDay } from "../audience/format.ts";
import { CampaignPreviewFrame } from "../campaigns/campaign-preview.tsx";
import { WarningCircleIcon, XIcon } from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import {
  listEditorImages,
  uploadEditorImage,
  useTemplatePage,
} from "../templates/templates-api.ts";

const loadMailquiltEditor = () => import("@mailquilt/editor");

const isEditorElementDefined = () =>
  typeof customElements !== "undefined" &&
  customElements.get("mailquilt-editor") !== undefined;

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

const EMPTY_TEMPLATE_SEARCH = {} as const;
const MAX_KB = Math.floor(MAX_CAMPAIGN_HTML_BYTES / 1024);
const decodeTemplateDocument = Schema.decodeUnknownOption(TemplateDocument);

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const focusablesIn = (root: ParentNode | null | undefined) => {
  if (root === null || root === undefined) {
    return [];
  }

  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
    (element) =>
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

const resolvePendingFocus = (
  pending: HTMLElement | "html-tab" | "html-textarea" | "visual-tab",
  refs: {
    readonly close: HTMLButtonElement | null;
    readonly htmlTab: HTMLButtonElement | null;
    readonly htmlTextarea: HTMLTextAreaElement | null;
    readonly visualTab: HTMLButtonElement | null;
  }
) => {
  if (pending === "html-textarea") {
    return refs.htmlTextarea ?? refs.htmlTab ?? refs.close;
  }

  if (pending === "html-tab") {
    return refs.htmlTab ?? refs.close;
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
  const combinedBytes =
    keepingDocument && Option.isSome(decodedDocument)
      ? templateContentBytes({
          document: decodedDocument.value,
          html,
          text,
        })
      : campaignHtmlBytes(html);

  const sizeKb = (Math.ceil((combinedBytes / 1024) * 10) / 10).toFixed(1);

  const overBudget = keepingDocument
    ? combinedBytes > MAX_TEMPLATE_CONTENT_BYTES
    : combinedBytes > MAX_CAMPAIGN_HTML_BYTES;

  return { overBudget, sizeKb };
};

const htmlSaveValidationError = ({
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

  if (keepingDocument) {
    if (Option.isNone(decodedDocument)) {
      return "The visual editor document isn’t valid.";
    }

    if (
      templateContentBytes({
        document: decodedDocument.value,
        html,
        text,
      }) > MAX_TEMPLATE_CONTENT_BYTES
    ) {
      return `Email content exceeds the ${MAX_KB} KB limit (document, HTML, and plain text combined). Trim content before saving.`;
    }

    return null;
  }

  return overBudget ? `Email HTML must stay under ${MAX_KB} KB.` : null;
};

type PendingEditorConfirm =
  | { readonly kind: "discard" }
  | {
      readonly kind: "switch-to-visual";
      readonly reason: "custom-html" | "html-edits";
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

  if (pending.reason === "custom-html") {
    return {
      body: "Switching to the visual editor starts with a blank email. Applying changes will replace your custom HTML.",
      cancelLabel: "Stay in HTML",
      confirmLabel: "Switch to visual editor",
      title: "Replace custom HTML with a visual email?",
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
        retrying={isFetching}
        title="Templates didn’t load"
      />
    );
  }

  if (filtered.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-kumo-subtle">
        {totalItems === 0
          ? "No templates yet. Create one under Templates to reuse it here."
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
                  {item.subject ?? "No default subject"} · Updated{" "}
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
    readonly html: string;
    readonly subject: string | null;
    readonly templateName: string;
    readonly text: string | null;
  }) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const templates = useTemplatePage(organization.id, EMPTY_TEMPLATE_SEARCH);
  const [query, setQuery] = useState("");
  const [pickingId, setPickingId] = useState<TemplateId | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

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

  const handlePickTemplate = async (
    templateId: TemplateId,
    templateName: string
  ) => {
    if (pickingId !== null) {
      return;
    }

    setPickingId(templateId);
    setPickError(null);

    try {
      const full: Template = await callApi((client) =>
        client.templates.get({
          params: { organizationId: organization.id, templateId },
        })
      );

      let blocksDocument: BlocksDocument | null = null;

      if (full.format === "visual" && full.document !== null) {
        const loaded = loadBlocksDocument(full.document);

        if (loaded.ok) {
          blocksDocument = loaded.document;
        }
      }

      setPickingId(null);
      onPicked({
        document: blocksDocument,
        html: full.html,
        subject: full.subject,
        templateName: full.name,
        text: full.text,
      });
      onOpenChange(false);
    } catch {
      setPickingId(null);
      setPickError(
        `Mailquilt couldn’t load "${templateName}". Check your connection, then try again.`
      );
    }
  };

  return (
    <ActionDialog
      busy={pickingId !== null}
      description="Copy content from a saved template into this step. Editing this step later will not change the original template."
      dismissLabel="Close"
      finalFocus={finalFocus}
      initialFocus={searchRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Copy from template"
    >
      <div className="flex flex-col gap-3">
        <Input
          aria-label="Filter templates"
          className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Filter templates"
          ref={searchRef}
          type="search"
          value={query}
        />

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
          isError={templates.isError}
          isFetching={templates.isFetching}
          isPending={templates.isPending}
          onPick={(id, name) => {
            void handlePickTemplate(id, name);
          }}
          onRetry={() => {
            void templates.refetch();
          }}
          pickingId={pickingId}
          totalItems={templateList?.length ?? 0}
        />
      </div>
    </ActionDialog>
  );
};

/**
 * Sandboxed email preview dialog for a Send email Step, matching Campaign
 * preview with Desktop/Mobile, Light/Dark, Contact merge-tag preview, and
 * Organization postal address footer.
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
}) => (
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
    <CampaignPreviewFrame
      className="h-96"
      from={{ email: step.fromEmail, name: step.fromName }}
      html={step.html}
      organization={organization}
      subject={step.subject}
    />
  </ActionDialog>
);

const VisualSurface = ({
  documentValue,
  editorRef,
  fields,
  onChangeDocument,
  onError,
  organization,
  subject,
}: {
  readonly documentValue: BlocksDocument;
  readonly editorRef: React.RefObject<MailquiltEditor | null>;
  readonly fields: readonly ContactField[];
  readonly onChangeDocument: (doc: BlocksDocument) => void;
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

  const media = useMemo<MediaLibraryProvider>(
    () => ({
      list: (query) => listEditorImages(organization.id, query),
    }),
    [organization.id]
  );

  const uploadImage = useMemo(
    () => (file: File, options: { readonly signal: AbortSignal }) =>
      uploadEditorImage(organization.id, file, options),
    [organization.id]
  );

  if (loadError !== null) {
    return (
      <div className="flex min-h-96 items-center justify-center p-6">
        <LoadFailed
          description={loadError}
          onRetry={() => setLoadError(null)}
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
  hasDocument,
  html,
  htmlEditedSinceExport,
  initialDocJson,
  initialHadDocument,
  stepHtml,
  stepText,
  text,
  textEditedSinceExport,
}: {
  readonly doc: BlocksDocument;
  readonly hasDocument: boolean;
  readonly html: string;
  readonly htmlEditedSinceExport: boolean;
  readonly initialDocJson: string | null;
  readonly initialHadDocument: boolean;
  readonly stepHtml: string;
  readonly stepText: string | null;
  readonly text: string;
  readonly textEditedSinceExport: boolean;
}) => {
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

  if (
    templateContentBytes({
      document: decodedDocument.value,
      html: exportedHtml,
      text: exportedPlainText,
    }) > MAX_TEMPLATE_CONTENT_BYTES
  ) {
    return {
      error: `Email content exceeds the ${MAX_KB} KB limit (document, HTML, and plain text combined). Trim content before saving.`,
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
  html,
  htmlId,
  htmlTextareaRef,
  keepingDocument,
  onChangeHtml,
  onChangeText,
  overBudget,
  showDetachNotice,
  sizeKb,
  text,
  textId,
}: {
  readonly html: string;
  readonly htmlId: string;
  readonly htmlTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
  readonly keepingDocument: boolean;
  readonly onChangeHtml: (value: string) => void;
  readonly onChangeText: (value: string) => void;
  readonly overBudget: boolean;
  readonly showDetachNotice: boolean;
  readonly sizeKb: string;
  readonly text: string;
  readonly textId: string;
}) => (
  <div className="flex flex-1 flex-col gap-4 p-4 sm:p-5">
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
      <div className="flex items-baseline justify-between gap-2">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor={htmlId}
        >
          Email HTML
        </label>
        <span
          className={`text-xs tabular-nums ${overBudget ? "text-kumo-danger" : "text-kumo-subtle"}`}
        >
          {keepingDocument
            ? `${sizeKb} KB of ${MAX_KB} KB combined`
            : `${sizeKb} KB of ${MAX_KB} KB`}
        </span>
      </div>
      <Textarea
        className={`min-h-72 w-full font-mono text-sm max-sm:text-lg pointer-coarse:text-lg ${overBudget ? "!ring-kumo-danger" : ""}`}
        id={htmlId}
        onChange={(event) => onChangeHtml(event.target.value)}
        ref={htmlTextareaRef}
        rows={14}
        spellCheck={false}
        value={html}
      />
      <p className="text-xs text-kumo-subtle">
        Use Liquid merge tags such as {"{{ email }}"} or custom field keys.
        Mailquilt adds unsubscribe links and your organization postal address
        automatically.
      </p>
    </div>

    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor={textId}
        >
          Plain text
        </label>
        <span className="text-xs text-kumo-subtle">
          Optional (generated from HTML when blank)
        </span>
      </div>
      <Textarea
        className="w-full font-mono text-sm max-sm:text-lg pointer-coarse:text-lg"
        id={textId}
        onChange={(event) => onChangeText(event.target.value)}
        rows={4}
        value={text}
      />
    </div>
  </div>
);

/**
 * Full-screen modal editor for a Send email Step, offering both raw HTML mode
 * and visual `@mailquilt/editor` mode plus optional plain-text override.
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
    readonly html: string;
    readonly text: string | null;
  }) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly step: AutomationSendStep;
}) => {
  const initialHadDocument = initialDocument !== null;

  const initialDocJson = useMemo(
    () => (initialDocument === null ? null : JSON.stringify(initialDocument)),
    [initialDocument]
  );

  const [editorMode, setEditorMode] = useState<"html" | "visual">(
    initialHadDocument ? "visual" : "html"
  );

  const [hasDocument, setHasDocument] = useState(initialHadDocument);
  const [html, setHtml] = useState(step.html);
  const [text, setText] = useState(step.text ?? "");
  const [htmlEditedSinceExport, setHtmlEditedSinceExport] = useState(false);
  const [textEditedSinceExport, setTextEditedSinceExport] = useState(false);

  const [doc, setDoc] = useState<BlocksDocument>(
    () => initialDocument ?? createEmail()
  );

  const [saving, setSaving] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);

  const [pendingConfirm, setPendingConfirm] =
    useState<PendingEditorConfirm | null>(null);

  const [error, setError] = useState<string | null>(null);
  const editorRef = useRef<MailquiltEditor | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const htmlTabRef = useRef<HTMLButtonElement>(null);
  const visualTabRef = useRef<HTMLButtonElement>(null);
  const htmlTextareaRef = useRef<HTMLTextAreaElement>(null);
  const confirmCancelRef = useRef<HTMLButtonElement>(null);
  const confirmReturnFocusRef = useRef<HTMLElement | null>(null);

  const pendingFocusRef = useRef<
    HTMLElement | "html-tab" | "html-textarea" | "visual-tab" | null
  >(null);

  const dialogStateRef = useRef({ editorMode, pendingConfirm });
  const escapeActionRef = useRef<(() => void) | null>(null);
  const htmlId = useId();
  const textId = useId();

  const isDirty = isSendEditorDirty({
    doc,
    hasDocument,
    html,
    htmlEditedSinceExport,
    initialDocJson,
    initialHadDocument,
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

    if (pending === null) {
      return;
    }

    pendingFocusRef.current = null;

    resolvePendingFocus(pending, {
      close: closeRef.current,
      htmlTab: htmlTabRef.current,
      htmlTextarea: htmlTextareaRef.current,
      visualTab: visualTabRef.current,
    })?.focus();
  }, [open, pendingConfirm, switchingMode]);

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

  const { overBudget, sizeKb } = htmlModeBudgetFor({
    decodedDocument: decodedEffectiveDocument,
    html,
    keepingDocument,
    text: nextText,
  });

  const controlsDisabled = saving || switchingMode || pendingConfirm !== null;

  const enterVisualMode = () => {
    if (!hasDocument) {
      setDoc(createEmail());
      setHasDocument(true);
    }

    setHtmlEditedSinceExport(false);
    setTextEditedSinceExport(false);
    setEditorMode("visual");
    setError(null);
  };

  const handleSwitchToHtml = async () => {
    if (editorMode === "html" || controlsDisabled) {
      return;
    }

    if (editorRef.current === null) {
      setError(
        "The visual editor is still loading. Wait a moment before switching to HTML."
      );

      return;
    }

    setSwitchingMode(true);
    setError(null);

    try {
      const exportedHtml = await editorRef.current.exportHtml();
      const exportedText = editorRef.current.exportText();

      setHtml(exportedHtml);
      setText(exportedText);
      setHtmlEditedSinceExport(false);
      setTextEditedSinceExport(false);
      pendingFocusRef.current = "html-textarea";
      setEditorMode("html");
      setSwitchingMode(false);
    } catch (error_) {
      pendingFocusRef.current = "html-tab";
      setSwitchingMode(false);
      setError(
        error_ instanceof Error
          ? error_.message
          : "Could not export HTML from the visual editor."
      );
    }
  };

  const handleSwitchToVisual = () => {
    if (editorMode === "visual" || controlsDisabled) {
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

    enterVisualMode();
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

    confirmReturnFocusRef.current = null;
    pendingFocusRef.current = "visual-tab";
    setPendingConfirm(null);
    enterVisualMode();
  };

  const handleSave = async () => {
    if (controlsDisabled) {
      return;
    }

    setError(null);

    if (editorMode === "visual") {
      setSaving(true);

      try {
        const result = await exportVisualEmail(editorRef.current, doc);

        setSaving(false);

        if (!result.ok) {
          setError(result.error);

          return;
        }

        onSave({
          document: result.document,
          html: result.html,
          text: result.text,
        });
        closeImmediately();
      } catch (error_) {
        setSaving(false);
        setError(
          error_ instanceof Error
            ? error_.message
            : "Could not export HTML from the visual editor."
        );
      }

      return;
    }

    const htmlError = htmlSaveValidationError({
      decodedDocument: decodedEffectiveDocument,
      html,
      keepingDocument,
      overBudget,
      text: nextText,
    });

    if (htmlError !== null) {
      setError(htmlError);

      return;
    }

    onSave({
      document: keepingDocument ? effectiveDocument : null,
      html,
      text: nextText,
    });
    closeImmediately();
  };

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
      <div className="relative z-10 flex h-[min(90dvh,820px)] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-kumo-line bg-kumo-base shadow-sheet">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-kumo-hairline px-4 py-3">
          <div className="flex items-center gap-3">
            <h2 className="font-display text-display-xs font-semibold text-kumo-strong">
              Edit email
            </h2>
            <div
              aria-label="Editor mode"
              className="mq-auto-tabs"
              role="tablist"
            >
              <button
                aria-busy={switchingMode || undefined}
                aria-disabled={controlsDisabled || undefined}
                aria-selected={editorMode === "html"}
                className="mq-auto-tab aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                onClick={() => {
                  if (controlsDisabled) {
                    return;
                  }

                  void handleSwitchToHtml();
                }}
                ref={htmlTabRef}
                role="tab"
                type="button"
              >
                HTML
              </button>
              <button
                aria-disabled={controlsDisabled || undefined}
                aria-selected={editorMode === "visual"}
                className="mq-auto-tab aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                onClick={() => {
                  if (controlsDisabled) {
                    return;
                  }

                  handleSwitchToVisual();
                }}
                ref={visualTabRef}
                role="tab"
                type="button"
              >
                Visual editor
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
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
            <Button
              aria-label="Close email editor"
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
        </div>

        {pendingConfirm === null ? null : (
          <EditorConfirmBar
            cancelRef={confirmCancelRef}
            onCancel={dismissConfirm}
            onConfirm={handleConfirmPending}
            pending={pendingConfirm}
          />
        )}

        {error === null ? null : (
          <div className="border-b border-kumo-hairline px-4 py-2.5">
            <Banner
              icon={<WarningCircleIcon />}
              role="alert"
              title={error}
              variant="error"
            />
          </div>
        )}

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {editorMode === "visual" ? (
            <VisualSurface
              documentValue={doc}
              editorRef={editorRef}
              fields={fields}
              onChangeDocument={setDoc}
              onError={setError}
              organization={organization}
              subject={step.subject}
            />
          ) : (
            <HtmlEditorPane
              html={html}
              htmlId={htmlId}
              htmlTextareaRef={htmlTextareaRef}
              keepingDocument={keepingDocument}
              onChangeHtml={(value) => {
                setHtml(value);
                setHtmlEditedSinceExport(true);
                setError(null);
              }}
              onChangeText={(value) => {
                setText(value);
                setTextEditedSinceExport(true);
                setError(null);
              }}
              overBudget={overBudget}
              showDetachNotice={hasDocument && htmlEditedSinceExport}
              sizeKb={sizeKb}
              text={text}
              textId={textId}
            />
          )}
        </div>
      </div>
    </dialog>
  );
};
