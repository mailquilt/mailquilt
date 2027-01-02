import { Banner, Button, Input, Textarea } from "@cloudflare/kumo";
import {
  CONTENT_BLOCK_CATEGORIES,
  CONTENT_BLOCK_FORMATS,
  ContentBlockInput,
  renderMarkdownBodyHtml,
} from "@repo/domain";
import type {
  BrandKit,
  ContentBlock,
  ContentBlockCategory,
  ContentBlockFormat,
  OrganizationId,
} from "@repo/domain";
import { Result, Schema } from "effect";
import { useId, useMemo, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { SquareChip } from "../brand/quilt-block.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import { LayoutIcon, PlusIcon, TrashIcon } from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { Tabs } from "../layout/tabs.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  useContentBlocks,
  useCreateContentBlock,
  useDeleteContentBlock,
  useUpdateContentBlock,
} from "./content-blocks-api.ts";

type CategoryFilter = "all" | ContentBlockCategory;

const CATEGORY_FILTER_KEYS: readonly CategoryFilter[] = [
  "all",
  ...CONTENT_BLOCK_CATEGORIES,
];

const SNIPPET_BLOCK_FORMATS = ["html", "markdown"] as const;

type SnippetBlockFormat = (typeof SNIPPET_BLOCK_FORMATS)[number];

const decodeContentBlockInput = Schema.decodeUnknownResult(ContentBlockInput);

const FIELD_CLASS =
  "h-9 w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

const blockErrorMessage = (
  error: Error,
  action: "delete" | "load" | "save" = "save"
) => {
  let fallback =
    "Couldn’t save this content block. Check your connection and try again.";

  if (action === "delete") {
    fallback =
      "Couldn’t delete this content block. Check your connection and try again.";
  } else if (action === "load") {
    fallback =
      "Couldn’t load saved content blocks. Check your connection and try again.";
  }

  return matchApiError(error, {
    fallback,
    overrides: {
      BillingAccountReadOnly:
        "This billing account is in read-only mode. Reactivate your plan to manage saved blocks.",
      ContentBlockLimitReached:
        "This organization already has 100 saved blocks. Delete an unused block before adding another.",
      ContentBlockNotFound:
        "This content block was deleted or no longer exists.",
    },
  });
};

type DialogMode = "insert" | "manage";

type EditorTargetFormat = "html" | "markdown" | "mjml";

const resolveBlockInsertionSnippet = (
  block: Pick<ContentBlock, "content" | "format">,
  targetFormat: EditorTargetFormat,
  brandKit?: BrandKit | null
) => {
  if (block.format === "visual") {
    return null;
  }

  if (targetFormat === "markdown") {
    return block.format === "markdown" ? block.content : null;
  }

  if (block.format === "markdown") {
    return renderMarkdownBodyHtml(block.content, brandKit);
  }

  return block.content;
};

const incompatibilityHintFor = (
  block: Pick<ContentBlock, "format" | "kind">,
  targetFormat: EditorTargetFormat
) => {
  if (block.kind === "visual_row") {
    return "Synced visual row. Insert and update this block in the visual editor.";
  }

  if (block.format === "visual") {
    return "Visual JSON snippets can’t be inserted here. Save visual rows from the visual editor instead.";
  }

  if (targetFormat === "markdown" && block.format === "html") {
    return "Switch to HTML mode to insert HTML blocks.";
  }

  return null;
};

const useBlockCategoryLabels = () => {
  const tSending = useT("sending");

  return useMemo<Readonly<Record<ContentBlockCategory, string>>>(
    () => ({
      callout: tSending("templatesBlocksCategoryCallout"),
      cta: tSending("templatesBlocksCategoryCta"),
      custom: tSending("templatesBlocksCategoryCustom"),
      footer: tSending("templatesBlocksCategoryFooter"),
      header: tSending("templatesBlocksCategoryHeader"),
      signature: tSending("templatesBlocksCategorySignature"),
    }),
    [tSending]
  );
};

const useBlockFormatLabels = () => {
  const tSending = useT("sending");

  return useMemo<Readonly<Record<ContentBlockFormat, string>>>(
    () => ({
      html: tSending("templatesFormatHtml"),
      markdown: tSending("templatesFormatMarkdown"),
      visual: tSending("templatesBlocksFormatVisualJson"),
    }),
    [tSending]
  );
};

const BlockListSection = ({
  blocks,
  deletePending,
  error,
  isError,
  isLoading,
  isRetrying,
  onDelete,
  onEdit,
  onInsert,
  onRetry,
  targetFormat,
  totalCount,
}: {
  readonly blocks: readonly ContentBlock[];
  readonly deletePending: boolean;
  readonly error: Error | null;
  readonly isError: boolean;
  readonly isLoading: boolean;
  readonly isRetrying: boolean;
  readonly onDelete: (block: ContentBlock) => void;
  readonly onEdit: (block: ContentBlock) => void;
  readonly onInsert: (block: ContentBlock) => void;
  readonly onRetry: () => void;
  readonly targetFormat: EditorTargetFormat;
  readonly totalCount: number;
}) => {
  const tCommon = useT("common");
  const tSending = useT("sending");
  const categoryLabels = useBlockCategoryLabels();
  const formatLabels = useBlockFormatLabels();

  if (isLoading) {
    return (
      <p className="py-6 text-center text-sm text-kumo-subtle">
        {tSending("templatesBlocksLoadingText")}
      </p>
    );
  }

  if (isError) {
    return (
      <div className="flex flex-col gap-3">
        <Banner
          description={blockErrorMessage(
            error ?? new Error("Failed to load blocks."),
            "load"
          )}
          role="alert"
          title={tSending("templatesBlocksLoadFailedTitle")}
          variant="error"
        />
        <div className="flex justify-center">
          <BusyButton
            busy={isRetrying}
            busyLabel={tSending("proofingShareTryingAgain")}
            className="h-9 max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
            onClick={onRetry}
            type="button"
            variant="secondary"
          >
            {tCommon("tryAgain")}
          </BusyButton>
        </div>
      </div>
    );
  }

  if (blocks.length === 0) {
    return (
      <div className="rounded-lg border border-kumo-hairline bg-kumo-recessed px-4 py-6 text-center">
        <p className="text-sm font-medium text-kumo-strong">
          {totalCount === 0
            ? tSending("templatesBlocksEmptyTitle")
            : tSending("templatesBlocksNoMatchesTitle")}
        </p>
        <p className="mt-1 text-xs text-kumo-subtle">
          {totalCount === 0
            ? tSending("templatesBlocksEmptyDescription")
            : tSending("templatesBlocksNoMatchesDescription")}
        </p>
      </div>
    );
  }

  return (
    <ul className="max-h-72 divide-y divide-kumo-hairline overflow-y-auto overscroll-contain rounded-lg border border-kumo-hairline bg-kumo-base">
      {blocks.map((block) => {
        const isSyncedRow = block.kind === "visual_row";
        const incompatibleHint = incompatibilityHintFor(block, targetFormat);

        return (
          <li
            className="flex flex-col gap-2.5 px-3.5 py-3 sm:flex-row sm:items-start sm:justify-between"
            key={block.id}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-sm font-medium text-kumo-strong">
                  {block.name}
                </span>
                <SquareChip>{categoryLabels[block.category]}</SquareChip>
                <SquareChip>
                  {isSyncedRow
                    ? tSending("templatesBlocksSyncedVersion", {
                        version: block.version,
                      })
                    : formatLabels[block.format]}
                </SquareChip>
              </div>
              {isSyncedRow ? null : (
                <pre className="mq-inline-mono line-clamp-2 max-h-12 max-w-full min-w-0 overflow-hidden text-xs wrap-anywhere whitespace-pre-wrap text-kumo-subtle">
                  {block.content.slice(0, 140)}
                </pre>
              )}
              {incompatibleHint === null ? null : (
                <p className="text-xs text-kumo-subtle">{incompatibleHint}</p>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <Button
                className="h-8 max-sm:h-10 max-sm:flex-1 max-sm:justify-center max-sm:text-base pointer-coarse:h-10 pointer-coarse:text-base"
                disabled={incompatibleHint !== null}
                onClick={() => onInsert(block)}
                size="sm"
                type="button"
                variant="primary"
              >
                {tSending("templatesBlocksInsertAction")}
              </Button>
              {isSyncedRow ? null : (
                <Button
                  className="h-8 max-sm:h-10 max-sm:flex-1 max-sm:justify-center max-sm:text-base pointer-coarse:h-10 pointer-coarse:text-base"
                  onClick={() => onEdit(block)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {tCommon("edit")}
                </Button>
              )}
              <Button
                aria-label={`Delete ${block.name}`}
                className="size-[34px] justify-center px-0 max-sm:size-[42px] pointer-coarse:size-[42px]"
                disabled={deletePending}
                onClick={() => onDelete(block)}
                size="sm"
                type="button"
                variant="ghost"
              >
                <TrashIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-kumo-danger"
                />
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
};

const BlockEditorSection = ({
  category,
  content,
  editingId,
  format,
  name,
  onCancelEdit,
  onCategoryChange,
  onContentChange,
  onFormatChange,
  onNameChange,
  onSave,
  saving,
  validationError,
}: {
  readonly category: ContentBlockCategory;
  readonly content: string;
  readonly editingId: ContentBlock["id"] | null;
  readonly format: ContentBlockFormat;
  readonly name: string;
  readonly onCancelEdit: () => void;
  readonly onCategoryChange: (next: ContentBlockCategory) => void;
  readonly onContentChange: (next: string) => void;
  readonly onFormatChange: (next: ContentBlockFormat) => void;
  readonly onNameChange: (next: string) => void;
  readonly onSave: () => void;
  readonly saving: boolean;
  readonly validationError: string | null;
}) => {
  const tSending = useT("sending");
  const categoryLabels = useBlockCategoryLabels();
  const formatLabels = useBlockFormatLabels();
  const nameId = useId();
  const categoryLabelId = useId();
  const formatLabelId = useId();
  const contentId = useId();
  const isLegacyVisualEdit = editingId !== null && format === "visual";

  const formatOptions = isLegacyVisualEdit
    ? CONTENT_BLOCK_FORMATS
    : SNIPPET_BLOCK_FORMATS;

  const snippetFormatLabels = useMemo<
    Readonly<Record<SnippetBlockFormat, string>>
  >(
    () => ({
      html: formatLabels.html,
      markdown: formatLabels.markdown,
    }),
    [formatLabels]
  );

  const formatItems = isLegacyVisualEdit ? formatLabels : snippetFormatLabels;

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-1.5">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor={nameId}
        >
          {tSending("templatesBlocksNameLabel")}
        </label>
        <Input
          aria-label={tSending("templatesBlocksNameLabel")}
          className={FIELD_CLASS}
          id={nameId}
          onValueChange={onNameChange}
          placeholder="Primary product CTA"
          value={name}
        />
      </div>

      <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <span
            className="text-sm font-medium text-kumo-strong"
            id={categoryLabelId}
          >
            {tSending("templatesBlocksCategoryLabel")}
          </span>
          <LabeledSelect
            aria-labelledby={categoryLabelId}
            className={FIELD_CLASS}
            items={categoryLabels}
            onValueChange={(value) => {
              const matched = CONTENT_BLOCK_CATEGORIES.find(
                (cat) => cat === value
              );

              if (matched !== undefined) {
                onCategoryChange(matched);
              }
            }}
            value={category}
          >
            {CONTENT_BLOCK_CATEGORIES.map((cat) => (
              <LabeledSelect.Option key={cat} value={cat}>
                {categoryLabels[cat]}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
        </div>

        <div className="flex flex-col gap-1.5">
          <span
            className="text-sm font-medium text-kumo-strong"
            id={formatLabelId}
          >
            {tSending("templatesBlocksFormatLabel")}
          </span>
          <LabeledSelect
            aria-labelledby={formatLabelId}
            className={FIELD_CLASS}
            items={formatItems}
            onValueChange={(value) => {
              const matched = formatOptions.find((fmt) => fmt === value);

              if (matched !== undefined) {
                onFormatChange(matched);
              }
            }}
            value={format}
          >
            {formatOptions.map((fmt) => (
              <LabeledSelect.Option key={fmt} value={fmt}>
                {formatLabels[fmt]}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor={contentId}
        >
          {tSending("templatesBlocksContentLabel")}
        </label>
        <Textarea
          className="max-h-56 min-h-32 w-full resize-y font-mono text-sm max-sm:text-lg pointer-coarse:text-lg"
          id={contentId}
          onChange={(event) => onContentChange(event.target.value)}
          placeholder={
            format === "markdown"
              ? "[[Get started]](https://example.com)"
              : '<p><a href="https://example.com">Get started</a></p>'
          }
          value={content}
        />
      </div>

      {validationError === null ? null : (
        <p className="text-sm text-kumo-danger" role="alert">
          {validationError}
        </p>
      )}

      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:items-center sm:justify-end">
        {editingId === null ? null : (
          <Button
            className="h-9 max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
            onClick={onCancelEdit}
            type="button"
            variant="secondary"
          >
            {tSending("templatesBlocksCancelEdit")}
          </Button>
        )}
        <BusyButton
          busy={saving}
          busyLabel={tSending("templatesActionSaving")}
          className="h-9 max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
          onClick={onSave}
          type="button"
          variant="primary"
        >
          {editingId === null
            ? tSending("templatesBlocksSaveBlock")
            : tSending("templatesBlocksUpdateBlock")}
        </BusyButton>
      </div>
    </div>
  );
};

const InsertBlockTriggerContent = ({
  compact,
}: {
  readonly compact: boolean;
}) => {
  const tSending = useT("sending");

  return compact ? (
    <>
      <PlusIcon aria-hidden="true" className="size-3.5 shrink-0" />
      {tSending("templatesBlocksCompactButton")}
    </>
  ) : (
    <>
      <LayoutIcon aria-hidden="true" className="size-3.5 shrink-0" />
      {tSending("templatesBlocksInsertButton")}
    </>
  );
};

/**
 * Button + modal dialog letting members insert Saved Reusable Content Blocks
 * (`blk_…`) into Template or Campaign editors in one click, or create, edit,
 * and delete blocks without leaving the editor.
 */
export const InsertContentBlockButton = ({
  brandKit,
  buttonClassName,
  compact = false,
  defaultFormat = "markdown",
  onInsert,
  organizationId,
  size = "sm",
  targetFormat,
}: {
  readonly brandKit?: BrandKit | null;
  readonly buttonClassName?: string;
  readonly compact?: boolean;
  readonly defaultFormat?: ContentBlockFormat;
  readonly onInsert: (block: ContentBlock, snippet: string) => void;
  readonly organizationId: OrganizationId;
  readonly size?: "base" | "sm";
  readonly targetFormat?: EditorTargetFormat;
}) => {
  const tCommon = useT("common");
  const tSending = useT("sending");
  const categoryLabels = useBlockCategoryLabels();

  const categoryFilterItems = useMemo<Readonly<Record<CategoryFilter, string>>>(
    () => ({
      all: tSending("templatesBlocksAllCategories"),
      ...categoryLabels,
    }),
    [categoryLabels, tSending]
  );

  const initialSnippetFormat: SnippetBlockFormat =
    defaultFormat === "html" ? "html" : "markdown";

  const effectiveTargetFormat: EditorTargetFormat =
    targetFormat ?? (initialSnippetFormat === "markdown" ? "markdown" : "html");

  const dialog = useDialog();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputId = useId();
  const categoryFilterLabelId = useId();
  const [mode, setMode] = useState<DialogMode>("insert");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<ContentBlock["id"] | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<ContentBlockCategory>("cta");

  const [format, setFormat] =
    useState<ContentBlockFormat>(initialSnippetFormat);

  const [content, setContent] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  const blocksQuery = useContentBlocks(organizationId, {
    enabled: dialog.open,
  });

  const createBlock = useCreateContentBlock(organizationId);
  const updateBlock = useUpdateContentBlock(organizationId);
  const deleteBlock = useDeleteContentBlock(organizationId);
  const toasts = useConfirmationToast();

  const filteredBlocks = useMemo(() => {
    const all = blocksQuery.data ?? [];
    const needle = search.trim().toLowerCase();

    return all.filter((block) => {
      if (categoryFilter !== "all" && block.category !== categoryFilter) {
        return false;
      }

      if (needle === "") {
        return true;
      }

      return (
        block.name.toLowerCase().includes(needle) ||
        block.content.toLowerCase().includes(needle)
      );
    });
  }, [blocksQuery.data, categoryFilter, search]);

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setCategory("cta");
    setFormat(initialSnippetFormat);
    setContent("");
    setValidationError(null);
  };

  const startEdit = (block: ContentBlock) => {
    setEditingId(block.id);
    setName(block.name);
    setCategory(block.category);
    setFormat(block.format);
    setContent(block.content);
    setValidationError(null);
    setMode("manage");
  };

  const handleSaveBlock = () => {
    setValidationError(null);

    const parsed = decodeContentBlockInput({
      category,
      content,
      format,
      name,
    });

    if (Result.isFailure(parsed)) {
      setValidationError(
        parsed.failure.message.split("\n")[0] ?? "Check the block fields."
      );

      return;
    }

    if (editingId !== null) {
      updateBlock.mutate(
        { blockId: editingId, payload: parsed.success },
        {
          onSuccess: (saved) => {
            toasts.add({ title: `Saved block “${saved.name}”` });
            resetForm();
            setMode("insert");
          },
        }
      );

      return;
    }

    createBlock.mutate(parsed.success, {
      onSuccess: (created) => {
        toasts.add({ title: `Created block “${created.name}”` });
        resetForm();
        setMode("insert");
      },
    });
  };

  const saving = createBlock.isPending || updateBlock.isPending;

  const mutationError =
    createBlock.error ?? updateBlock.error ?? deleteBlock.error;

  const mutationAction =
    createBlock.error === null &&
    updateBlock.error === null &&
    deleteBlock.error !== null
      ? ("delete" as const)
      : ("save" as const);

  return (
    <>
      <Button
        aria-label={
          compact ? tSending("templatesBlocksInsertButton") : undefined
        }
        className={buttonClassName}
        onClick={() => {
          createBlock.reset();
          updateBlock.reset();
          deleteBlock.reset();
          resetForm();
          setMode("insert");
          dialog.setOpen(true);
        }}
        ref={triggerRef}
        size={size}
        type="button"
        variant="secondary"
      >
        <InsertBlockTriggerContent compact={compact} />
      </Button>

      <ActionDialog
        busy={saving || deleteBlock.isPending}
        description={tSending("templatesBlocksDescription")}
        dismissLabel={tCommon("close")}
        finalFocus={triggerRef}
        key={dialog.key}
        onExited={() => {
          resetForm();
          dialog.handleExited();
        }}
        onOpenChange={dialog.handleOpenChange}
        open={dialog.open}
        title={tSending("templatesBlocksTitle")}
      >
        <div className="flex min-w-0 flex-col gap-4">
          <div className="-m-px max-w-[calc(100%+2px)] p-px">
            <Tabs
              listClassName="grid h-9 w-full grid-cols-2 max-sm:h-11 pointer-coarse:h-11"
              onValueChange={(next) => {
                if (next === "insert" || next === "manage") {
                  createBlock.reset();
                  updateBlock.reset();
                  deleteBlock.reset();
                  setMode(next);
                  setValidationError(null);
                }
              }}
              tabs={[
                {
                  className: "justify-center",
                  label: tSending("templatesBlocksTabInsert"),
                  value: "insert",
                },
                {
                  className: "justify-center",
                  label:
                    editingId === null
                      ? tSending("templatesBlocksTabNew")
                      : tSending("templatesBlocksTabEdit"),
                  value: "manage",
                },
              ]}
              value={mode}
            />
          </div>

          {mutationError === null ? null : (
            <Banner
              role="alert"
              title={blockErrorMessage(mutationError, mutationAction)}
              variant="error"
            />
          )}

          {mode === "insert" ? (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <label
                    className="text-sm font-medium text-kumo-strong"
                    htmlFor={searchInputId}
                  >
                    {tCommon("search")}
                  </label>
                  <Input
                    aria-label={tSending("templatesBlocksFilterAria")}
                    className={FIELD_CLASS}
                    id={searchInputId}
                    onValueChange={setSearch}
                    placeholder={tSending("templatesBlocksSearchPlaceholder")}
                    type="search"
                    value={search}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <span
                    className="text-sm font-medium text-kumo-strong"
                    id={categoryFilterLabelId}
                  >
                    {tSending("templatesBlocksCategoryLabel")}
                  </span>
                  <LabeledSelect
                    aria-labelledby={categoryFilterLabelId}
                    className={FIELD_CLASS}
                    items={categoryFilterItems}
                    onValueChange={(value) => {
                      const matched = CATEGORY_FILTER_KEYS.find(
                        (key) => key === value
                      );

                      if (matched !== undefined) {
                        setCategoryFilter(matched);
                      }
                    }}
                    value={categoryFilter}
                  >
                    <LabeledSelect.Option value="all">
                      {tSending("templatesBlocksAllCategories")}
                    </LabeledSelect.Option>
                    {CONTENT_BLOCK_CATEGORIES.map((cat) => (
                      <LabeledSelect.Option key={cat} value={cat}>
                        {categoryLabels[cat]}
                      </LabeledSelect.Option>
                    ))}
                  </LabeledSelect>
                </div>
              </div>

              <BlockListSection
                blocks={filteredBlocks}
                deletePending={deleteBlock.isPending}
                error={blocksQuery.error}
                isError={blocksQuery.isError}
                isLoading={blocksQuery.isLoading}
                isRetrying={blocksQuery.isFetching}
                onDelete={(block) => {
                  deleteBlock.mutate(block.id, {
                    onSuccess: () => {
                      if (editingId === block.id) {
                        resetForm();
                      }

                      toasts.add({
                        title: `Deleted block “${block.name}”`,
                      });
                    },
                  });
                }}
                onEdit={startEdit}
                onInsert={(block) => {
                  const snippet = resolveBlockInsertionSnippet(
                    block,
                    effectiveTargetFormat,
                    brandKit
                  );

                  if (snippet === null) {
                    return;
                  }

                  onInsert(block, snippet);
                  dialog.setOpen(false);
                }}
                onRetry={() => {
                  void blocksQuery.refetch();
                }}
                targetFormat={effectiveTargetFormat}
                totalCount={blocksQuery.data?.length ?? 0}
              />
            </div>
          ) : (
            <BlockEditorSection
              category={category}
              content={content}
              editingId={editingId}
              format={format}
              name={name}
              onCancelEdit={() => {
                resetForm();
                setMode("insert");
              }}
              onCategoryChange={setCategory}
              onContentChange={setContent}
              onFormatChange={setFormat}
              onNameChange={setName}
              onSave={handleSaveBlock}
              saving={saving}
              validationError={validationError}
            />
          )}
        </div>
      </ActionDialog>
    </>
  );
};
