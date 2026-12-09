import { Badge, Banner, Button, Input, LinkButton } from "@cloudflare/kumo";
import { createEmail, loadDocument } from "@mailquilt/core";
import { MailQuilt } from "@mailquilt/react";
import type { BlocksDocument, MailQuiltElement } from "@mailquilt/react";
import type {
  Organization,
  Template,
  TemplateDraft,
  TemplateFormat,
  TemplateId,
} from "@repo/domain";
import {
  CampaignSubject,
  MAX_TEMPLATE_CONTENT_BYTES,
  TemplateDocument,
  TemplateIdSchema,
  TemplateName,
  templateContentBytes,
} from "@repo/domain";
import { useNavigate } from "@tanstack/react-router";
import { Option, Schema } from "effect";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { matchApiError } from "../api-errors.ts";
import { loadingFirstTime } from "../api.ts";
import { useContactFields } from "../audience/audience-api.ts";
import { EmailPreview } from "../campaigns/email-preview.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { compileMjml } from "./mjml.ts";
import {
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
const decodeTemplateName = Schema.decodeUnknownOption(TemplateName);
const decodeCampaignSubject = Schema.decodeUnknownOption(CampaignSubject);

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

  const loaded = loadDocument(initial.document);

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
  | { readonly ok: true; readonly payload: typeof TemplateDraft.Type }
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
  readonly editorElement: MailQuiltElement | null;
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

  return { ok: true, payload } satisfies BuildPayloadResult;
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

const CodeTemplatePane = ({
  compiledMjmlHtml,
  format,
  htmlSource,
  mjmlError,
  mjmlSource,
  onChangeHtml,
  onChangeMjml,
  plainTextPreview,
}: {
  readonly compiledMjmlHtml: string;
  readonly format: "html" | "mjml";
  readonly htmlSource: string;
  readonly mjmlError: string | null;
  readonly mjmlSource: string;
  readonly onChangeHtml: (value: string) => void;
  readonly onChangeMjml: (value: string) => void;
  readonly plainTextPreview: string;
}) => {
  const [previewTab, setPreviewTab] = useState<"html" | "text">("html");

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
      <div className="grid flex-1 grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="flex min-h-0 flex-col gap-2">
          <div className="flex min-h-8 items-center justify-between gap-2">
            <label
              className="text-xs font-medium text-kumo-subtle"
              htmlFor="template-code-source"
            >
              {format === "mjml" ? "MJML source" : "HTML source"}
            </label>
          </div>
          <textarea
            className="min-h-[260px] w-full flex-1 resize-y rounded-lg border border-kumo-line bg-kumo-recessed p-3.5 font-mono text-xs leading-6 text-kumo-default focus:outline-2 focus:outline-offset-2 focus:outline-kumo-focus max-sm:text-lg lg:min-h-[480px] pointer-coarse:text-lg"
            id="template-code-source"
            onChange={(event) => {
              if (format === "mjml") {
                onChangeMjml(event.target.value);
              } else {
                onChangeHtml(event.target.value);
              }
            }}
            spellCheck={false}
            value={format === "mjml" ? mjmlSource : htmlSource}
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
            <div className="flex min-h-[320px] flex-1 flex-col overflow-hidden rounded-lg border border-kumo-line bg-white lg:min-h-[480px]">
              <EmailPreview
                bare
                className="min-h-[320px] flex-1 lg:min-h-[480px]"
                html={format === "mjml" ? compiledMjmlHtml : htmlSource}
              />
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

const VisualTemplatePane = ({
  documentValue,
  editorRef,
  mergeTags,
  mode,
  onChangeDocument,
  onClosePlainText,
  onError,
  organizationName,
  plainTextPreview,
  showPlainText,
  subject,
  uploadImage,
}: {
  readonly documentValue: BlocksDocument;
  readonly editorRef: React.RefObject<MailQuiltElement | null>;
  readonly mergeTags: readonly {
    readonly label: string;
    readonly name: string;
    readonly sample: string;
  }[];
  readonly mode: "light" | "dark";
  readonly onChangeDocument: (doc: BlocksDocument) => void;
  readonly onClosePlainText: () => void;
  readonly onError: (reason: string) => void;
  readonly organizationName: string;
  readonly plainTextPreview: string;
  readonly showPlainText: boolean;
  readonly subject: string;
  readonly uploadImage: (
    file: File,
    options: { readonly signal: AbortSignal }
  ) => Promise<{ readonly url: string }>;
}) => (
  <div className="relative flex min-h-0 flex-1 flex-col">
    {showPlainText ? (
      <div className="border-b border-kumo-line bg-kumo-recessed px-4 py-3">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-xs font-medium text-kumo-subtle">
            Generated plain text
          </span>
          <Button onClick={onClosePlainText} size="sm" variant="ghost">
            Close
          </Button>
        </div>
        <pre className="max-h-48 overflow-auto rounded-md border border-kumo-line bg-kumo-base p-3 font-mono text-xs whitespace-pre-wrap text-kumo-default">
          {plainTextPreview === ""
            ? "(Empty plain-text preview)"
            : plainTextPreview}
        </pre>
      </div>
    ) : null}
    <div className="flex min-h-[560px] flex-1 flex-col">
      <MailQuilt
        chrome="docked"
        className="flex min-h-[560px] w-full flex-1 flex-col"
        mergeTags={mergeTags}
        onChange={onChangeDocument}
        onError={onError}
        ref={editorRef}
        sender={organizationName}
        subject={subject === "" ? undefined : subject}
        theme={mode}
        uploadImage={uploadImage}
        value={documentValue}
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
        setError(null);
      } else {
        setError(result.error);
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
  format,
  name,
  onChangeFormat,
  onChangeName,
  onChangeSubject,
  onSave,
  onTogglePlainText,
  savedId,
  saving,
  showPlainText,
  subject,
}: {
  readonly format: TemplateFormat;
  readonly name: string;
  readonly onChangeFormat: (next: TemplateFormat) => void;
  readonly onChangeName: (value: string) => void;
  readonly onChangeSubject: (value: string) => void;
  readonly onSave: () => void;
  readonly onTogglePlainText: () => void;
  readonly savedId: TemplateId | null;
  readonly saving: boolean;
  readonly showPlainText: boolean;
  readonly subject: string;
}) => {
  const hasSecondaryActions = format === "visual" || savedId !== null;

  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 border-b border-kumo-line bg-kumo-base px-4 py-2.5">
      <h1 className="sr-only">
        {savedId === null
          ? "New template"
          : `Edit template${name.trim() === "" ? "" : `: ${name.trim()}`}`}
      </h1>
      <LinkButton
        className="order-1 h-8 max-sm:h-9"
        href="/templates"
        size="sm"
        variant="ghost"
      >
        ← Templates
      </LinkButton>
      <span
        aria-hidden="true"
        className="hidden h-5 w-px bg-kumo-hairline sm:order-1 sm:block"
      />
      <Button
        aria-busy={saving}
        aria-disabled={saving}
        className={
          hasSecondaryActions
            ? "order-2 ml-auto h-8 max-sm:h-9 sm:order-5 sm:ml-0"
            : "order-2 ml-auto h-8 max-sm:h-9 sm:order-5"
        }
        onClick={onSave}
        size="sm"
        variant="primary"
      >
        {saving ? "Saving…" : "Save template"}
      </Button>
      <div className="order-3 flex w-full flex-col gap-2 sm:order-2 sm:w-auto sm:flex-row sm:items-center sm:gap-2.5">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-1.5">
          <span
            aria-hidden="true"
            className="text-xs font-medium text-kumo-subtle sm:shrink-0"
          >
            Name
          </span>
          <Input
            aria-label="Template name"
            className="h-8 w-full font-medium max-sm:h-11 max-sm:text-lg sm:w-48 xl:w-56 pointer-coarse:h-11 pointer-coarse:text-lg"
            onValueChange={onChangeName}
            placeholder="Template name"
            size="sm"
            value={name}
          />
        </div>
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-1.5">
          <span
            aria-hidden="true"
            className="text-xs font-medium text-kumo-subtle sm:shrink-0"
          >
            Subject
          </span>
          <Input
            aria-label="Default subject (optional)"
            className="h-8 w-full max-sm:h-11 max-sm:text-lg sm:w-48 xl:w-64 pointer-coarse:h-11 pointer-coarse:text-lg"
            onValueChange={onChangeSubject}
            placeholder="Default subject (optional)"
            size="sm"
            value={subject}
          />
        </div>
      </div>
      <span
        aria-hidden="true"
        className="hidden h-5 w-px bg-kumo-hairline xl:order-2 xl:block"
      />
      <div className="order-4 flex items-center sm:order-3">
        <FormatSwitcher
          format={format}
          locked={savedId !== null}
          onChange={onChangeFormat}
        />
      </div>
      {hasSecondaryActions ? (
        <div className="order-5 flex flex-wrap items-center gap-2 sm:order-4 sm:ml-auto">
          {format === "visual" ? (
            <Button
              className="h-8 max-sm:h-9"
              onClick={onTogglePlainText}
              size="sm"
              variant="secondary"
            >
              {showPlainText ? "Hide plain text" : "Plain text"}
            </Button>
          ) : null}
          {savedId === null ? null : (
            <LinkButton
              className="h-8 max-sm:h-9"
              href={`/campaigns/new?templateId=${savedId}`}
              size="sm"
              variant="secondary"
            >
              Use in campaign
            </LinkButton>
          )}
        </div>
      ) : null}
    </div>
  );
};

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
  const fieldsQuery = useContactFields(organization.id);
  const createTemplate = useCreateTemplate(organization.id);

  const updateTemplate = useUpdateTemplate(
    organization.id,
    initial?.id ?? PLACEHOLDER_TEMPLATE_ID
  );

  const initialSources = initialSourcesFor(initial);
  const editorRef = useRef<MailQuiltElement>(null);
  const [name, setName] = useState(initial?.name ?? "");
  const [subject, setSubject] = useState(initial?.subject ?? "");

  const [format, setFormat] = useState<TemplateFormat>(
    initial?.format ?? "visual"
  );

  const initialDoc = useMemo(() => initialBlocksDocument(initial), [initial]);

  const [documentValue, setDocumentValue] = useState<BlocksDocument>(() =>
    initialDoc.ok ? initialDoc.document : createEmail()
  );

  const [htmlSource, setHtmlSource] = useState(initialSources.html);
  const [mjmlSource, setMjmlSource] = useState(initialSources.mjml);
  const mjml = useMjmlCompiler(format, mjmlSource, initialSources.compiledHtml);
  const [showPlainText, setShowPlainText] = useState(false);
  const [plainTextPreview, setPlainTextPreview] = useState(initial?.text ?? "");
  const [localError, setLocalError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const mergeTags = useMemo(
    () => [
      { label: "Email", name: "email", sample: "reader@example.com" },
      ...(fieldsQuery.data ?? []).map((field) => ({
        label: field.name,
        name: field.key,
        sample: field.name,
      })),
    ],
    [fieldsQuery.data]
  );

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

  const handleTogglePlainText = () => {
    if (!showPlainText && format === "visual" && editorRef.current !== null) {
      setPlainTextPreview(editorRef.current.exportText());
    }

    setShowPlainText((open) => !open);
  };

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
        }

        setLocalError(built.error);
        setExporting(false);

        return;
      }

      if (format === "mjml") {
        mjml.setCompiledHtml(built.payload.html);
        mjml.setError(null);
      } else if (
        built.payload.text !== undefined &&
        built.payload.text !== null
      ) {
        setPlainTextPreview(built.payload.text);
      }

      if (initial === null) {
        const created = await createTemplate.mutateAsync(built.payload);
        setExporting(false);
        toast.add({ title: `Saved “${created.name}”.` });
        void navigate({
          params: { templateId: created.id },
          to: "/templates/$templateId",
        });
      } else {
        const updated = await updateTemplate.mutateAsync(built.payload);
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
    <div className="flex min-h-[calc(100dvh-2rem)] flex-col lg:h-[calc(100svh-1rem)]">
      <StudioTopBar
        format={format}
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
        onTogglePlainText={handleTogglePlainText}
        savedId={initial?.id ?? null}
        saving={saving}
        showPlainText={showPlainText}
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
          mergeTags={mergeTags}
          mode={mode}
          onChangeDocument={(next) => {
            setDocumentValue(next);
            clearErrors();
          }}
          onClosePlainText={() => setShowPlainText(false)}
          onError={(reason) => setLocalError(reason)}
          organizationName={organization.name}
          plainTextPreview={plainTextPreview}
          showPlainText={showPlainText}
          subject={subject}
          uploadImage={uploadImage}
        />
      ) : (
        <CodeTemplatePane
          compiledMjmlHtml={mjml.compiledHtml}
          format={format}
          htmlSource={htmlSource}
          mjmlError={mjml.error}
          mjmlSource={mjmlSource}
          onChangeHtml={(value) => {
            setHtmlSource(value);
            clearErrors();
          }}
          onChangeMjml={(value) => {
            setMjmlSource(value);
            clearErrors();
          }}
          plainTextPreview={plainTextPreview}
        />
      )}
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
