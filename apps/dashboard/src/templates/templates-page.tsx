import { Banner, Button, DropdownMenu, LinkButton } from "@cloudflare/kumo";
import { hasRole } from "@repo/domain";
import type {
  Organization,
  TemplateFormat,
  TemplateSummary,
} from "@repo/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { useEffect, useId, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { DataTable } from "../audience/data-table.tsx";
import type { StackedArea } from "../audience/data-table.tsx";
import { formatCappedCount, formatDay } from "../audience/format.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import {
  CopyIcon,
  CopySimpleIcon,
  DotsThreeIcon,
  FileArrowUpIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
} from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { CursorPager } from "../layout/cursor-pager.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { CloneToOrganizationDialog } from "../organizations/clone-to-organization-dialog.tsx";
import type { CloneTargetItem } from "../organizations/clone-to-organization-dialog.tsx";
import { oneCursor } from "../search-in-url.ts";
import { ImportTemplateDialog } from "./import-template-dialog.tsx";
import { StarterBrowserDialog } from "./starter-browser.tsx";
import type { TemplateSearch } from "./template-search.ts";
import { TemplateStatusLabel } from "./template-status.tsx";
import { useDeleteTemplate, useTemplatePage } from "./templates-api.ts";

const DESCRIPTION =
  "Reusable email designs for campaigns and transactional emails. Publish immutable versions for live transactional sends while editing drafts safely.";

const formatLabel = (format: TemplateFormat) => {
  if (format === "visual") {
    return "Visual";
  }

  if (format === "markdown") {
    return "Markdown";
  }

  return format === "mjml" ? "MJML" : "HTML";
};

const deleteErrorMessage = (error: Error | null) => {
  if (error === null) {
    return null;
  }

  return matchApiError(error, {
    fallback:
      "Mailquilt couldn’t delete this template. Check your connection, then try again.",
    overrides: {
      TemplateNotFound: "This template was already deleted.",
    },
  });
};

interface TemplateRow {
  readonly onClone?: (
    template: TemplateSummary,
    trigger: HTMLButtonElement
  ) => void;
  readonly onCopyId: (template: TemplateSummary) => void;
  readonly onDelete: (
    template: TemplateSummary,
    trigger: HTMLButtonElement
  ) => void;
  readonly template: TemplateSummary;
}

const features = tableFeatures({});
const helper = createColumnHelper<typeof features, TemplateRow>();

const TemplateActions = ({
  onClone,
  onCopyId,
  onDelete,
  template,
}: TemplateRow) => {
  const menuButton = useRef<HTMLButtonElement>(null);

  return (
    <span className="flex items-center justify-end gap-1.5 max-sm:gap-2">
      <LinkButton
        aria-label={`Use ${template.name} in campaign`}
        className="max-sm:h-11 max-sm:flex-1 max-sm:justify-center"
        href={`/campaigns/new?templateId=${template.id}`}
        variant="secondary"
      >
        Use in campaign
      </LinkButton>
      <DropdownMenu>
        <DropdownMenu.Trigger
          className="mq-press flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-strong hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint max-sm:size-11 max-sm:bg-kumo-base max-sm:shadow-xs max-sm:ring max-sm:ring-kumo-line"
          ref={menuButton}
          render={
            <button aria-label={`More for ${template.name}`} type="button" />
          }
        >
          <DotsThreeIcon aria-hidden="true" className="size-5" weight="bold" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" className="min-w-44 rounded-xl">
          <DropdownMenu.Item
            href={`/templates/${template.id}`}
            icon={PencilSimpleIcon}
          >
            Edit
          </DropdownMenu.Item>
          <DropdownMenu.Item icon={CopyIcon} onClick={() => onCopyId(template)}>
            Copy template ID
          </DropdownMenu.Item>
          {onClone === undefined ? null : (
            <DropdownMenu.Item
              icon={CopySimpleIcon}
              onClick={() => {
                if (menuButton.current !== null) {
                  onClone(template, menuButton.current);
                }
              }}
            >
              Clone to another organization
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Separator />
          <DropdownMenu.Item
            icon={TrashIcon}
            onClick={() => {
              if (menuButton.current !== null) {
                onDelete(template, menuButton.current);
              }
            }}
            variant="danger"
          >
            Delete
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu>
    </span>
  );
};

const COLUMNS = helper.columns([
  helper.accessor((row) => row.template.name, {
    cell: ({ row }) => {
      const { template } = row.original;

      const subject =
        template.subject !== null && template.subject.trim() !== ""
          ? template.subject
          : null;

      return (
        <div className="flex min-w-0 flex-col gap-1">
          <Link
            className="inline-flex min-h-6 w-fit max-w-full items-center font-medium wrap-anywhere text-kumo-strong hover:underline"
            params={{ templateId: template.id }}
            to="/templates/$templateId"
          >
            {template.name}
          </Link>
          <div className="flex min-w-0 items-center gap-2">
            <SquareChip className="shrink-0">
              {formatLabel(template.format)}
            </SquareChip>
            {subject === null ? null : (
              <span
                className="min-w-0 truncate text-sm text-kumo-subtle"
                title={subject}
              >
                {subject}
              </span>
            )}
          </div>
        </div>
      );
    },
    header: "Template",
    id: "name",
  }),
  helper.accessor((row) => row.template.publishedVersionNumber, {
    cell: ({ row }) => (
      <TemplateStatusLabel compact template={row.original.template} />
    ),
    header: "Status",
    id: "status",
  }),
  helper.accessor((row) => row.template.updatedAt, {
    cell: ({ getValue }) => (
      <span className="text-sm text-kumo-subtle tabular-nums">
        {formatDay(getValue())}
      </span>
    ),
    header: "Updated",
    id: "updated",
  }),
  helper.display({
    cell: ({ row }) => <TemplateActions {...row.original} />,
    header: () => <span className="sr-only">Actions</span>,
    id: "actions",
  }),
]);

const COLUMN_CLASSES = {
  actions: "whitespace-nowrap sm:w-px",
  name: "sm:w-full sm:max-w-0",
  status: "whitespace-nowrap sm:w-px",
  updated: "whitespace-nowrap max-sm:self-start sm:w-px sm:max-md:hidden",
};

const AREAS = {
  actions: "foot",
  name: "main",
  status: "sub",
  updated: "side",
} satisfies Record<string, StackedArea>;

const TemplatesTable = ({ rows }: { rows: readonly TemplateRow[] }) => {
  const table = useTable({
    columns: COLUMNS,
    data: rows,
    features,
    getRowId: (row) => row.template.id,
  });

  return (
    <DataTable
      areas={AREAS}
      columnClassNames={COLUMN_CLASSES}
      label="Templates"
      table={table}
    />
  );
};

const DeleteTemplateDialog = ({
  finalFocus,
  onDeleted,
  onExited,
  onOpenChange,
  open,
  organization,
  template,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onDeleted: () => void;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly template: TemplateSummary | null;
}) => {
  const remove = useDeleteTemplate(organization.id);
  const formId = useId();

  const handleDelete = () => {
    if (template === null || remove.isPending) {
      return;
    }

    remove.mutate(template.id, {
      onSuccess: () => {
        onOpenChange(false);
        onDeleted();
      },
    });
  };

  const problem = deleteErrorMessage(remove.error);

  return (
    <ActionDialog
      actionLabel="Delete template"
      busy={remove.isPending}
      description="Campaigns already created from this template keep their own copy of the content and won’t be affected."
      destructive
      dismissLabel="Keep template"
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={
        template === null ? "Delete template" : `Delete “${template.name}”?`
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          handleDelete();
        }}
      >
        {problem === null ? null : (
          <Banner role="alert" title={problem} variant="error" />
        )}
      </form>
    </ActionDialog>
  );
};

/**
 * An Organization's Templates list: bordered `DataTable` matching Campaigns
 * and Lists, with quick action to start a Campaign and a row menu for Edit
 * and Delete.
 */
export const TemplatesPage = ({
  onSearch,
  organization,
  search,
}: {
  readonly onSearch: (next: TemplateSearch) => void;
  readonly organization: Organization;
  readonly search: TemplateSearch;
}) => {
  const page = useTemplatePage(organization.id, oneCursor(search));
  const navigate = useNavigate();
  const toast = useConfirmationToast();
  const deleteDialog = useDialog();
  const cloneDialog = useDialog();
  const importDialog = useDialog();
  const starterDialog = useDialog();
  const { setOpen: setStarterOpen } = starterDialog;
  const isFirstLoad = loadingFirstTime(page);
  const importTemplateRef = useRef<HTMLButtonElement>(null);
  const browseStartersRef = useRef<HTMLButtonElement>(null);
  const deleteTriggerRef = useRef<HTMLElement | null>(null);
  const cloneTriggerRef = useRef<HTMLElement | null>(null);
  const [deleting, setDeleting] = useState<TemplateSummary | null>(null);
  const [cloning, setCloning] = useState<CloneTargetItem | null>(null);
  const canClone = hasRole(organization.role, "admin");

  useEffect(() => {
    if (isFirstLoad || search.starters === undefined) {
      return;
    }

    const frame = requestAnimationFrame(() => setStarterOpen(true));

    return () => cancelAnimationFrame(frame);
  }, [isFirstLoad, search.starters, setStarterOpen]);

  const handleStarterOpenChange = (open: boolean) => {
    starterDialog.handleOpenChange(open);

    if (!open && search.starters !== undefined) {
      onSearch(oneCursor(search));
    }
  };

  const openDelete = (
    template: TemplateSummary,
    trigger: HTMLButtonElement
  ) => {
    deleteTriggerRef.current = trigger;
    setDeleting(template);
    deleteDialog.setOpen(true);
  };

  const openClone = (template: TemplateSummary, trigger: HTMLButtonElement) => {
    cloneTriggerRef.current = trigger;

    const statusLabel =
      template.publishedVersionNumber === null
        ? "Draft"
        : `Published v${template.publishedVersionNumber}`;

    setCloning({
      id: template.id,
      kind: "template",
      name: template.name,
      subtitle: `${formatLabel(template.format)} template · ${statusLabel}`,
    });
    cloneDialog.setOpen(true);
  };

  const handleCopyId = (template: TemplateSummary) => {
    const copy = async () => {
      if (navigator.clipboard === undefined) {
        toast.add({
          description: "Your browser blocked clipboard access.",
          title: "Couldn’t copy template ID",
        });

        return;
      }

      try {
        await navigator.clipboard.writeText(template.id);
        toast.add({ title: "Copied template ID." });
      } catch {
        toast.add({
          description: "Your browser blocked clipboard access.",
          title: "Couldn’t copy template ID",
        });
      }
    };

    void copy();
  };

  if (isFirstLoad) {
    return <PageAreaLoading label="Loading templates" />;
  }

  const failed = failedWithoutRealData(page);
  const templates = failed ? undefined : page.data?.templates;

  const rows = (templates ?? []).map((template) => ({
    onClone: canClone ? openClone : undefined,
    onCopyId: handleCopyId,
    onDelete: openDelete,
    template,
  }));

  const count = failed ? undefined : page.data?.total;
  const totalCapped = !failed && page.data?.totalCapped === true;

  const importButton = (
    <Button
      icon={FileArrowUpIcon}
      onClick={() => importDialog.setOpen(true)}
      ref={importTemplateRef}
      variant="secondary"
    >
      Import HTML / MJML
    </Button>
  );

  const browseStartersButton = (
    <Button
      onClick={() => starterDialog.setOpen(true)}
      ref={browseStartersRef}
      variant="secondary"
    >
      Browse starters
    </Button>
  );

  const newButton = (
    <LinkButton href="/templates/new" icon={PlusIcon} variant="primary">
      New template
    </LinkButton>
  );

  let body: React.ReactNode;

  if (failed || page.data === undefined) {
    body = (
      <TableRegion bordered label="Templates">
        <LoadFailed
          onRetry={() => page.refetch()}
          retrying={page.isFetching}
          title="Your templates didn’t load"
        />
      </TableRegion>
    );
  } else if (page.data.templates.length === 0) {
    body = (
      <TableRegion bordered label="Templates">
        <EmptyState
          actions={
            <>
              {newButton}
              {browseStartersButton}
              {importButton}
            </>
          }
          description="Design reusable emails in the visual Mailquilt editor, MJML, or raw HTML. Creating a campaign from a template copies its content so later edits never touch past campaigns."
          title="No templates yet"
        />
      </TableRegion>
    );
  } else {
    body = (
      <TableRegion
        bordered
        busy={page.isPlaceholderData && page.isFetching}
        footer={
          page.data.previous === null && page.data.next === null ? undefined : (
            <CursorPager
              label="Templates"
              loading={page.isPlaceholderData && page.isFetching}
              next={page.data.next}
              onPage={onSearch}
              previous={page.data.previous}
              shown={page.data.templates.length}
              start={page.data.start}
              total={page.data.total}
              totalCapped={page.data.totalCapped}
            />
          )
        }
        label="Templates"
      >
        <TemplatesTable rows={rows} />
      </TableRegion>
    );
  }

  return (
    <PageFrame>
      <PageHeader
        actions={
          count === undefined || count === 0 ? undefined : (
            <>
              {importButton}
              {browseStartersButton}
              {newButton}
            </>
          )
        }
        description={DESCRIPTION}
        title="Templates"
        titleDetail={
          count === undefined || count === 0
            ? undefined
            : formatCappedCount(count, totalCapped)
        }
      />
      {body}
      <ImportTemplateDialog
        finalFocus={importTemplateRef}
        key={importDialog.key}
        onExited={importDialog.handleExited}
        onImported={(created) => {
          toast.add({
            title: `Imported “${created.name}” as a draft template.`,
          });
          void navigate({
            params: { templateId: created.id },
            to: "/templates/$templateId",
          });
        }}
        onOpenChange={importDialog.handleOpenChange}
        open={importDialog.open}
        organization={organization}
      />
      <StarterBrowserDialog
        finalFocus={browseStartersRef}
        initialParam={search.starters}
        key={starterDialog.key}
        onCreated={(created) => {
          starterDialog.handleOpenChange(false);
          toast.add({ title: `Created “${created.name}” from starter.` });
          void navigate({
            params: { templateId: created.id },
            to: "/templates/$templateId",
          });
        }}
        onExited={starterDialog.handleExited}
        onOpenChange={handleStarterOpenChange}
        open={starterDialog.open}
        organization={organization}
      />
      <DeleteTemplateDialog
        finalFocus={deleteTriggerRef}
        key={deleteDialog.key}
        onDeleted={() => {
          deleteTriggerRef.current = null;

          if (deleting !== null) {
            toast.add({ title: `Deleted “${deleting.name}”.` });
          }
        }}
        onExited={() => {
          deleteDialog.handleExited();
          setDeleting(null);
        }}
        onOpenChange={deleteDialog.handleOpenChange}
        open={deleteDialog.open}
        organization={organization}
        template={deleting}
      />
      <CloneToOrganizationDialog
        finalFocus={cloneTriggerRef}
        item={cloning}
        key={cloneDialog.key}
        onExited={() => {
          cloneDialog.handleExited();
          setCloning(null);
        }}
        onOpenChange={cloneDialog.handleOpenChange}
        open={cloneDialog.open}
        sourceOrganization={organization}
      />
    </PageFrame>
  );
};
