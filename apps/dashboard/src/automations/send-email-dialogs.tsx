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
  const [htmlDirtySinceExport, setHtmlDirtySinceExport] = useState(false);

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
  const confirmCancelRef = useRef<HTMLButtonElement>(null);
  const confirmReturnFocusRef = useRef<HTMLElement | null>(null);
  const escapeActionRef = useRef<(() => void) | null>(null);
  const htmlId = useId();
  const textId = useId();

  const docChanged = initialHadDocument
    ? JSON.stringify(doc) !== initialDocJson
    : hasDocument;

  const isDirty = initialHadDocument
    ? docChanged || htmlDirtySinceExport
    : hasDocument || html !== step.html || text !== (step.text ?? "");

  const closeImmediately = () => {
    onClose();
    finalFocus.current?.focus();
  };

  const rememberConfirmTrigger = () => {
    confirmReturnFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : closeRef.current;
  };

  const dismissConfirm = () => {
    setPendingConfirm(null);
    const target = confirmReturnFocusRef.current;
    confirmReturnFocusRef.current = null;
    target?.focus();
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
  });

  useEffect(() => {
    if (pendingConfirm !== null) {
      confirmCancelRef.current?.focus();
    }
  }, [pendingConfirm]);

  useEffect(() => {
    if (!open) {
      return;
    }

    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        escapeActionRef.current?.();

        return;
      }

      if (event.key === "Tab" && dialogRef.current !== null) {
        const focusable = [
          ...dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          ),
        ];

        if (focusable.length === 0) {
          return;
        }

        const [first] = focusable;
        const last = focusable.at(-1);

        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (!open) {
    return null;
  }

  const htmlBytes = campaignHtmlBytes(html);
  const htmlKb = (htmlBytes / 1024).toFixed(1);
  const overBudget = htmlBytes > MAX_CAMPAIGN_HTML_BYTES;
  const controlsDisabled = saving || switchingMode || pendingConfirm !== null;

  const enterVisualMode = () => {
    if (!hasDocument) {
      setDoc(createEmail());
      setHasDocument(true);
    }

    setHtmlDirtySinceExport(false);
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
      setHtmlDirtySinceExport(false);
      setEditorMode("html");
      setSwitchingMode(false);
    } catch (error_) {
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

    if (hasDocument && htmlDirtySinceExport && html.trim() !== "") {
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

    setPendingConfirm(null);
    confirmReturnFocusRef.current = null;
    enterVisualMode();
  };

  const handleSave = async () => {
    if (controlsDisabled) {
      return;
    }

    setError(null);

    if (editorMode === "visual") {
      if (editorRef.current === null) {
        setError("The visual editor is still loading. Try again.");

        return;
      }

      const decodedDocument = decodeTemplateDocument(doc);

      if (Option.isNone(decodedDocument)) {
        setError("The visual editor document isn’t valid.");

        return;
      }

      setSaving(true);

      try {
        const exportedHtml = await editorRef.current.exportHtml();
        const exportedText = editorRef.current.exportText();
        const nextText = exportedText.trim() === "" ? null : exportedText;

        if (exportedHtml.trim() === "") {
          setSaving(false);
          setError("Add content to your email before applying changes.");

          return;
        }

        if (
          templateContentBytes({
            document: decodedDocument.value,
            html: exportedHtml,
            text: nextText,
          }) > MAX_TEMPLATE_CONTENT_BYTES
        ) {
          setSaving(false);
          setError(
            `Email content exceeds the ${MAX_KB} KB limit (document, HTML, and plain text combined). Trim content before saving.`
          );

          return;
        }

        setSaving(false);
        onSave({
          document: doc,
          html: exportedHtml,
          text: nextText,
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

    if (html.trim() === "") {
      setError("Enter email HTML content before saving.");

      return;
    }

    if (overBudget) {
      setError(`Email HTML must stay under ${MAX_KB} KB.`);

      return;
    }

    onSave({
      document: hasDocument && !htmlDirtySinceExport ? doc : null,
      html,
      text: text.trim() === "" ? null : text,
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
                aria-selected={editorMode === "html"}
                className="mq-auto-tab"
                disabled={controlsDisabled}
                onClick={() => {
                  void handleSwitchToHtml();
                }}
                role="tab"
                type="button"
              >
                HTML
              </button>
              <button
                aria-selected={editorMode === "visual"}
                className="mq-auto-tab"
                disabled={controlsDisabled}
                onClick={handleSwitchToVisual}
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
            <div className="flex flex-1 flex-col gap-4 p-4 sm:p-5">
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
                    {htmlKb} KB of {MAX_KB} KB
                  </span>
                </div>
                <Textarea
                  className={`min-h-72 w-full font-mono text-sm max-sm:text-lg pointer-coarse:text-lg ${overBudget ? "!ring-kumo-danger" : ""}`}
                  id={htmlId}
                  onChange={(event) => {
                    setHtml(event.target.value);
                    setHtmlDirtySinceExport(true);
                    setError(null);
                  }}
                  rows={14}
                  spellCheck={false}
                  value={html}
                />
                <p className="text-xs text-kumo-subtle">
                  Use Liquid merge tags such as {"{{ email }}"} or custom field
                  keys. Mailquilt adds unsubscribe links and your organization
                  postal address automatically.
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
                  onChange={(event) => {
                    setText(event.target.value);
                    setHtmlDirtySinceExport(true);
                  }}
                  rows={4}
                  value={text}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
};
