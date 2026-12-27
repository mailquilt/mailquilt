import { Button } from "@cloudflare/kumo";
import {
  campaignHtmlBytes,
  CampaignSubject,
  importTemplateSource,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_TEMPLATE_SOURCE_BYTES,
  TemplateImportRequest,
  TemplateName,
} from "@repo/domain";
import type {
  Organization,
  Template,
  TemplateImportDetectedPlatform,
  TemplateImportFormat,
  TemplateImportPlatform,
  TemplateImportReport,
} from "@repo/domain";
import { useForm, useStore } from "@tanstack/react-form";
import { Result, Schema } from "effect";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { matchApiError, rateLimitedMessage } from "../api-errors.ts";
import { formatCount, formatSize } from "../audience/format.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { CodeIcon, FileArrowUpIcon, XIcon } from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { NoticeBanner } from "../layout/notice-banner.tsx";
import { Tabs } from "../layout/tabs.tsx";
import { compileMjml } from "./mjml.ts";
import { useImportTemplate } from "./templates-api.ts";

const PLATFORM_ITEMS: Record<TemplateImportPlatform, string> = {
  auto: "Auto-detect",
  generic: "Generic HTML / MJML",
  klaviyo: "Klaviyo",
  mailchimp: "Mailchimp",
};

const PLATFORM_OPTIONS: readonly TemplateImportPlatform[] = [
  "auto",
  "mailchimp",
  "klaviyo",
  "generic",
];

const DETECTED_PLATFORM_LABELS: Record<TemplateImportDetectedPlatform, string> =
  {
    generic: "Generic",
    klaviyo: "Klaviyo",
    mailchimp: "Mailchimp",
  };

const FORMAT_TABS = [
  { className: "justify-center", label: "HTML", value: "html" },
  { className: "justify-center", label: "MJML", value: "mjml" },
];

const OPTIONAL_NAME_SCHEMA = Schema.toStandardSchemaV1(
  Schema.Union([Schema.Literal(""), TemplateName])
);

const OPTIONAL_SUBJECT_SCHEMA = Schema.toStandardSchemaV1(
  Schema.Union([Schema.Literal(""), CampaignSubject])
);

const decodeImportRequest = Schema.decodeUnknownResult(TemplateImportRequest);

const isTemplateImportFormat = (value: string): value is TemplateImportFormat =>
  value === "html" || value === "mjml";

const isTemplateImportPlatform = (
  value: unknown
): value is TemplateImportPlatform =>
  value === "auto" ||
  value === "mailchimp" ||
  value === "klaviyo" ||
  value === "generic";

const formatOfFilename = (filename: string) => {
  const lower = filename.trim().toLowerCase();

  if (lower.endsWith(".mjml")) {
    return "mjml" as const;
  }

  if (lower.endsWith(".html") || lower.endsWith(".htm")) {
    return "html" as const;
  }

  return null;
};

const importErrorMessage = (error: Error | null) => {
  if (error === null) {
    return null;
  }

  return matchApiError(error, {
    fallback:
      "Mailquilt couldn’t import this template. Check your connection, then try again.",
    overrides: {
      BillingAccountReadOnly:
        "This organization is read-only. Update billing before importing templates.",
      InvalidTemplateContent: (failure) => {
        const detail = "detail" in failure ? String(failure.detail) : "";

        return detail === ""
          ? "This file couldn’t be imported as a template."
          : detail;
      },
      RateLimited: (failure) => rateLimitedMessage(failure),
    },
  });
};

interface LoadedFile {
  readonly name: string;
  readonly size: number;
}

interface ImportFormValues {
  readonly format: TemplateImportFormat;
  readonly name: string;
  readonly platform: TemplateImportPlatform;
  readonly source: string;
  readonly subject: string;
}

const INITIAL_FORM_VALUES: ImportFormValues = {
  format: "html",
  name: "",
  platform: "auto",
  source: "",
  subject: "",
};

interface MutableImportRequestInput {
  compiledHtml?: string;
  dryRun: boolean;
  format: TemplateImportFormat;
  name?: string;
  platform: TemplateImportPlatform;
  source: string;
  subject?: string;
}

const buildImportRequestPayload = (options: {
  readonly compiledHtml: string | undefined;
  readonly format: TemplateImportFormat;
  readonly name: string;
  readonly platform: TemplateImportPlatform;
  readonly source: string;
  readonly subject: string;
}) => {
  const raw: MutableImportRequestInput = {
    dryRun: false,
    format: options.format,
    platform: options.platform,
    source: options.source,
  };

  if (options.compiledHtml !== undefined) {
    raw.compiledHtml = options.compiledHtml;
  }

  if (options.name !== "") {
    raw.name = options.name;
  }

  if (options.subject !== "") {
    raw.subject = options.subject;
  }

  return decodeImportRequest(raw);
};

const ConversionPreview = ({
  report,
}: {
  readonly report: TemplateImportReport;
}) => (
  <section
    aria-label="Conversion preview"
    className="flex flex-col gap-3 border-t border-kumo-hairline pt-4"
  >
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold text-kumo-strong">
        Conversion preview
      </h3>
      <div className="flex flex-wrap items-center gap-1.5">
        <SquareChip>
          {DETECTED_PLATFORM_LABELS[report.detectedPlatform]}
        </SquareChip>
        <SquareChip>{report.format === "mjml" ? "MJML" : "HTML"}</SquareChip>
      </div>
    </div>

    <div className="grid grid-cols-3 gap-2 rounded-lg border border-kumo-hairline bg-kumo-recessed p-2.5 max-sm:grid-cols-1">
      <div className="flex flex-col gap-0.5 max-sm:flex-row max-sm:items-center max-sm:justify-between">
        <span className="text-xs text-kumo-subtle">Merge tags converted</span>
        <span className="text-base font-semibold text-kumo-strong tabular-nums">
          {formatCount(report.convertedTagCount)}
        </span>
      </div>
      <div className="flex flex-col gap-0.5 max-sm:flex-row max-sm:items-center max-sm:justify-between">
        <span className="text-xs text-kumo-subtle">Unsafe stripped</span>
        <span className="text-base font-semibold text-kumo-strong tabular-nums">
          {formatCount(report.strippedElementCount)}
        </span>
      </div>
      <div className="flex flex-col gap-0.5 max-sm:flex-row max-sm:items-center max-sm:justify-between">
        <span className="text-xs text-kumo-subtle">Vendor CDN images</span>
        <span className="text-base font-semibold text-kumo-strong tabular-nums">
          {formatCount(report.externalImageCount)}
        </span>
      </div>
    </div>

    {report.warnings.length === 0 ? (
      <p className="flex items-center gap-2 text-sm text-kumo-default">
        <QuiltStatusBlock tone="ink" />
        <span>
          Ready to import. No unsafe markup, legacy footer tags, or
          vendor-hosted images found.
        </span>
      </p>
    ) : (
      <ul
        aria-label="Import notices"
        className="max-h-44 divide-y divide-kumo-hairline overflow-y-auto overscroll-contain rounded-lg border border-kumo-hairline bg-kumo-base"
      >
        {report.warnings.map((warning, index) => (
          <li
            className="flex items-start gap-2.5 px-3 py-2.5 text-sm text-pretty text-kumo-default"
            key={`${warning.code}-${warning.tag ?? index}`}
          >
            <QuiltStatusBlock
              className="mt-1"
              tone={warning.severity === "warning" ? "warn" : "grey"}
            />
            <span className="min-w-0 flex-1 wrap-anywhere">
              {warning.message}
            </span>
          </li>
        ))}
      </ul>
    )}
  </section>
);

/**
 * Dialog (desktop modal / phone bottom sheet) for migrating existing
 * Mailchimp, Klaviyo, or generic HTML/MJML templates into Mailquilt with
 * instant sanitization and merge-tag conversion preview.
 */
export const ImportTemplateDialog = ({
  finalFocus,
  onExited,
  onImported,
  onOpenChange,
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onImported: (created: Template) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const importMutation = useImportTemplate(organization.id);
  const formId = useId();
  const formatLabelId = useId();
  const platformLabelId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chooseFileRef = useRef<HTMLButtonElement>(null);
  const shouldFocusChooseFileRef = useRef(false);
  const sourceTextareaRef = useRef<HTMLTextAreaElement>(null);

  const [loadedFile, setLoadedFile] = useState<LoadedFile | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [compilingMjml, setCompilingMjml] = useState(false);
  const [compileError, setCompileError] = useState<string | null>(null);

  useEffect(() => {
    if (loadedFile === null && shouldFocusChooseFileRef.current) {
      shouldFocusChooseFileRef.current = false;
      (chooseFileRef.current ?? sourceTextareaRef.current)?.focus();
    }
  }, [loadedFile]);

  const resetApiError = () => {
    if (importMutation.error !== null) {
      importMutation.reset();
    }
  };

  const form = useForm({
    defaultValues: INITIAL_FORM_VALUES,
    onSubmit: async ({ value }) => {
      setCompileError(null);
      setFileError(null);
      resetApiError();

      const trimmedName = value.name.trim();
      const trimmedSubject = value.subject.trim();

      const preview = importTemplateSource({
        format: value.format,
        name: trimmedName === "" ? undefined : trimmedName,
        platform: value.platform,
        source: value.source,
        subject: trimmedSubject === "" ? undefined : trimmedSubject,
      });

      if (!preview.ok) {
        return;
      }

      let compiledHtml: string | undefined;

      if (value.format === "mjml" && preview.report.mjml !== null) {
        setCompilingMjml(true);

        const compiled = await compileMjml(preview.report.mjml);

        setCompilingMjml(false);

        if (!compiled.ok) {
          setCompileError(compiled.error);

          return;
        }

        if (campaignHtmlBytes(compiled.html) > MAX_CAMPAIGN_HTML_BYTES) {
          setCompileError(
            "The compiled MJML HTML exceeds Mailquilt’s 256 KB limit. Simplify the MJML layout and try again."
          );

          return;
        }

        compiledHtml = compiled.html;
      }

      const decodedPayload = buildImportRequestPayload({
        compiledHtml,
        format: value.format,
        name: trimmedName,
        platform: value.platform,
        source: value.source,
        subject: trimmedSubject,
      });

      if (Result.isFailure(decodedPayload)) {
        setCompileError(
          decodedPayload.failure.message.split("\n")[0] ??
            "This template couldn’t be prepared for import."
        );

        return;
      }

      try {
        const result = await importMutation.mutateAsync(decodedPayload.success);

        if (result.template !== null) {
          onOpenChange(false);
          onImported(result.template);
        }
      } catch {
        // WARNING: TanStack Mutation holds the API error for the inline alert banner below.
      }
    },
  });

  const format = useStore(form.store, (state) => state.values.format);
  const name = useStore(form.store, (state) => state.values.name);
  const platform = useStore(form.store, (state) => state.values.platform);
  const source = useStore(form.store, (state) => state.values.source);
  const subject = useStore(form.store, (state) => state.values.subject);

  const liveOutcome = useMemo(() => {
    if (source.trim().length === 0) {
      return null;
    }

    return importTemplateSource({
      format,
      name: name.trim() === "" ? undefined : name.trim(),
      platform,
      source,
      subject: subject.trim() === "" ? undefined : subject.trim(),
    });
  }, [format, name, platform, source, subject]);

  const liveReport = liveOutcome?.ok ? liveOutcome.report : null;
  const busy = compilingMjml || importMutation.isPending;

  const formatTabs = useMemo(
    () =>
      FORMAT_TABS.map((tab) => ({
        ...tab,
        className: busy
          ? `${tab.className} cursor-not-allowed opacity-50`
          : tab.className,
        render: (props: React.ComponentPropsWithoutRef<"button">) => (
          <button
            {...props}
            aria-disabled={busy || undefined}
            disabled={busy}
            type="button"
          />
        ),
      })),
    [busy]
  );

  const loadFile = async (file: File) => {
    setFileError(null);
    setCompileError(null);
    resetApiError();

    const detectedFormat = formatOfFilename(file.name);

    if (detectedFormat === null) {
      setFileError(
        `${file.name} isn’t an .html or .mjml file. Export your email template as HTML or MJML and try again.`
      );

      return;
    }

    const maxBytes =
      detectedFormat === "mjml"
        ? MAX_TEMPLATE_SOURCE_BYTES
        : MAX_CAMPAIGN_HTML_BYTES;

    if (file.size > maxBytes) {
      const limitLabel = detectedFormat === "mjml" ? "512 KB" : "256 KB";

      setFileError(
        `${file.name} is ${formatSize(file.size)}. Keep ${detectedFormat.toUpperCase()} imports under ${limitLabel}.`
      );

      return;
    }

    try {
      const text = await file.text();

      form.setFieldValue("format", detectedFormat);
      form.setFieldValue("source", text);
      setLoadedFile({ name: file.name, size: file.size });
    } catch {
      setFileError(`Mailquilt couldn’t read ${file.name}. Try another file.`);
    }
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];

    event.target.value = "";

    if (file !== undefined) {
      void loadFile(file);
    }
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);

    if (busy) {
      return;
    }

    const [file] = event.dataTransfer.files;

    if (file !== undefined) {
      void loadFile(file);
    }
  };

  const handleSourceChange = (nextValue: string) => {
    setCompileError(null);
    setFileError(null);
    resetApiError();

    if (
      format === "html" &&
      nextValue.trimStart().toLowerCase().startsWith("<mjml")
    ) {
      form.setFieldValue("format", "mjml");
      void form.validateField("source", "change");
    }
  };

  const apiProblem = importErrorMessage(importMutation.error);
  const topError = fileError ?? compileError ?? apiProblem;

  return (
    <ActionDialog
      actionLabel="Import as draft template"
      busy={busy}
      description="Paste HTML or MJML from Mailchimp, Klaviyo, or another tool, or drop a file. Mailquilt strips unsafe markup and converts merge tags to Liquid before saving."
      dismissLabel="Cancel"
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={sourceTextareaRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Import HTML / MJML"
    >
      <form
        className="flex flex-col gap-4 sm:-mx-1 sm:max-h-[min(62dvh,36rem)] sm:overflow-y-auto sm:overscroll-contain sm:px-1 sm:py-0.5"
        id={formId}
        noValidate
        onSubmit={(event) => {
          void submitForm(event, form);
        }}
      >
        <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <span
              className="text-sm font-medium text-kumo-strong"
              id={formatLabelId}
            >
              Source format
            </span>
            <div className="-m-px max-w-[calc(100%+2px)] p-px">
              <Tabs
                aria-labelledby={formatLabelId}
                listClassName="grid h-9 w-full grid-cols-2 max-sm:h-11 pointer-coarse:h-11"
                onValueChange={(next) => {
                  if (busy || !isTemplateImportFormat(next)) {
                    return;
                  }

                  setCompileError(null);
                  resetApiError();
                  form.setFieldValue("format", next);

                  if (source.trim().length > 0) {
                    void form.validateField("source", "change");
                  }
                }}
                tabs={formatTabs}
                value={format}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span
              className="text-sm font-medium text-kumo-strong"
              id={platformLabelId}
            >
              Source platform
            </span>
            <LabeledSelect
              aria-labelledby={platformLabelId}
              className="h-9 w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
              disabled={busy}
              items={PLATFORM_ITEMS}
              onValueChange={(next) => {
                if (isTemplateImportPlatform(next)) {
                  setCompileError(null);
                  resetApiError();
                  form.setFieldValue("platform", next);

                  if (source.trim().length > 0) {
                    void form.validateField("source", "change");
                  }
                }
              }}
              value={platform}
            >
              {PLATFORM_OPTIONS.map((option) => (
                <LabeledSelect.Option key={option} value={option}>
                  {PLATFORM_ITEMS[option]}
                </LabeledSelect.Option>
              ))}
            </LabeledSelect>
          </div>
        </div>

        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed px-3 py-2 ${
            dragging
              ? "border-kumo-brand bg-kumo-tint"
              : "border-kumo-line bg-kumo-recessed"
          }`}
          onDragLeave={(event) => {
            if (
              !(
                event.relatedTarget instanceof Node &&
                event.currentTarget.contains(event.relatedTarget)
              )
            ) {
              setDragging(false);
            }
          }}
          onDragOver={(event) => {
            event.preventDefault();

            if (!busy) {
              setDragging(true);
            }
          }}
          onDrop={handleDrop}
        >
          <input
            accept=".html,.htm,.mjml,text/html,text/plain"
            aria-label="Upload HTML or MJML file"
            className="sr-only"
            disabled={busy}
            onChange={handleFileChange}
            ref={fileInputRef}
            tabIndex={-1}
            type="file"
          />

          {loadedFile === null ? (
            <>
              <div className="flex min-w-0 items-center gap-2 text-sm text-kumo-subtle">
                <CodeIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-kumo-strong"
                />
                <span>Drop an .html or .mjml file here, or paste below.</span>
              </div>
              <Button
                className="h-9 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                disabled={busy}
                icon={FileArrowUpIcon}
                onClick={() => fileInputRef.current?.click()}
                ref={chooseFileRef}
                type="button"
                variant="secondary"
              >
                Choose file
              </Button>
            </>
          ) : (
            <>
              <div className="flex min-w-0 items-center gap-2 text-sm">
                <CodeIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-kumo-strong"
                />
                <span className="truncate font-medium text-kumo-strong">
                  {loadedFile.name}
                </span>
                <span className="shrink-0 text-kumo-subtle">
                  {formatSize(loadedFile.size)}
                </span>
              </div>
              <Button
                aria-label="Clear selected file"
                className="size-8 shrink-0 justify-center px-0 max-sm:size-10"
                disabled={busy}
                onClick={() => {
                  shouldFocusChooseFileRef.current = true;
                  setLoadedFile(null);
                  setFileError(null);
                  setCompileError(null);
                  resetApiError();
                  form.setFieldValue("source", "");
                }}
                size="xs"
                type="button"
                variant="ghost"
              >
                <XIcon aria-hidden="true" className="size-4" />
              </Button>
            </>
          )}
        </div>

        <form.Field
          listeners={{
            onChange: ({ value }) => {
              handleSourceChange(value);
            },
          }}
          name="source"
          validators={{
            onChange: ({ fieldApi, value }) => {
              if (value.trim().length === 0) {
                return;
              }

              const checked = importTemplateSource({
                format: fieldApi.form.state.values.format,
                platform: fieldApi.form.state.values.platform,
                source: value,
              });

              return checked.ok ? undefined : { message: checked.detail };
            },
            onSubmit: ({ fieldApi, value }) => {
              if (value.trim().length === 0) {
                return { message: "Paste or upload HTML or MJML source." };
              }

              const checked = importTemplateSource({
                format: fieldApi.form.state.values.format,
                platform: fieldApi.form.state.values.platform,
                source: value,
              });

              return checked.ok ? undefined : { message: checked.detail };
            },
          }}
        >
          {(field) => (
            <FormField
              areaRef={sourceTextareaRef}
              className="max-h-48 resize-y overflow-y-auto font-mono text-sm"
              description={
                format === "mjml"
                  ? "Up to 512 KB. Compiled automatically before saving."
                  : "Up to 256 KB. Table layouts, style blocks, and MSO conditionals are preserved."
              }
              disabled={busy}
              field={field}
              label={format === "mjml" ? "MJML source" : "HTML source"}
              placeholder={
                format === "mjml"
                  ? "<mjml><mj-body>...</mj-body></mjml>"
                  : "<!DOCTYPE html><html><body>...</body></html>"
              }
              required
              rows={4}
            />
          )}
        </form.Field>

        {topError === null ? null : (
          <NoticeBanner role="alert" title={topError} variant="error" />
        )}

        {liveReport === null ? null : <ConversionPreview report={liveReport} />}

        <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
          <form.Field
            name="name"
            validators={{ onSubmit: OPTIONAL_NAME_SCHEMA }}
          >
            {(field) => (
              <FormField
                description="Leave blank to use the document title."
                disabled={busy}
                field={field}
                label="Template name (optional)"
                placeholder={liveReport?.name ?? "Imported template"}
              />
            )}
          </form.Field>

          <form.Field
            name="subject"
            validators={{ onSubmit: OPTIONAL_SUBJECT_SCHEMA }}
          >
            {(field) => (
              <FormField
                description="Leave blank to use the title tag."
                disabled={busy}
                field={field}
                label="Default subject (optional)"
                placeholder={liveReport?.subject ?? "Extracted from title"}
              />
            )}
          </form.Field>
        </div>
      </form>
    </ActionDialog>
  );
};
