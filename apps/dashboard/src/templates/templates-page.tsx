/* oxlint-disable jsx-a11y/no-interactive-element-to-noninteractive-role, jsx-a11y/no-redundant-roles, jsx-a11y/prefer-tag-over-role -- WARNING: on phones the rows restack with display: flex, which drops table semantics in Safari, so each tr and td keeps its role explicitly. */
import { Badge, Banner, Button, LinkButton } from "@cloudflare/kumo";
import type {
  Organization,
  TemplateFormat,
  TemplateSummary,
} from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { useId, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { loadingFirstTime } from "../api.ts";
import { formatCount, formatDay } from "../audience/format.ts";
import { PlusIcon } from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { CursorPager } from "../layout/cursor-pager.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import type { TemplateSearch } from "./template-search.ts";
import { useDeleteTemplate, useTemplatePage } from "./templates-api.ts";

const DESCRIPTION =
  "Reusable email designs you can start Campaigns from. Editing a template never changes Campaigns already created from it.";

const formatLabel = (format: TemplateFormat) => {
  if (format === "visual") {
    return "Visual";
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
 * An Organization's Templates list (Direction A): bordered table matching
 * Campaigns and Lists, with quick actions to start a Campaign from a Template,
 * edit, or delete it.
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
  const page = useTemplatePage(organization.id, search);
  const toast = useConfirmationToast();
  const deleteDialog = useDialog();
  const newTemplateRef = useRef<HTMLAnchorElement>(null);
  const deleteTriggerRef = useRef<HTMLElement | null>(null);
  const [deleting, setDeleting] = useState<TemplateSummary | null>(null);

  const openDelete = (
    template: TemplateSummary,
    trigger: HTMLButtonElement
  ) => {
    deleteTriggerRef.current = trigger;
    setDeleting(template);
    deleteDialog.setOpen(true);
  };

  const count = page.data?.total;

  const newButton = (
    <LinkButton
      href="/templates/new"
      icon={PlusIcon}
      ref={newTemplateRef}
      variant="primary"
    >
      New template
    </LinkButton>
  );

  let body: React.ReactNode;

  if (loadingFirstTime(page)) {
    body = <PageAreaLoading label="Templates" />;
  } else if (page.data === undefined) {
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
          actions={newButton}
          description="Design reusable emails in the visual Mailquilt editor, MJML, or raw HTML. Creating a Campaign from a template copies its content so later edits never touch past Campaigns."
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
            />
          )
        }
        label="Templates"
      >
        <table className="w-full border-collapse text-left text-sm">
          <thead className="max-sm:hidden">
            <tr className="border-b border-kumo-line text-xs font-medium text-kumo-subtle">
              <th className="py-2.5 pr-4 pl-5">Template</th>
              <th className="px-4 py-2.5">Editor</th>
              <th className="hidden px-4 py-2.5 md:table-cell">
                Default subject
              </th>
              <th className="hidden px-4 py-2.5 sm:table-cell">Updated</th>
              <th className="py-2.5 pr-5 pl-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-kumo-line">
            {page.data.templates.map((template) => (
              <tr
                className="max-sm:flex max-sm:flex-col max-sm:gap-2 max-sm:px-4 max-sm:py-3.5"
                key={template.id}
                role="row"
              >
                <td
                  className="py-3 pr-4 pl-5 font-medium text-kumo-strong max-sm:p-0"
                  role="cell"
                >
                  <Link
                    className="hover:underline"
                    params={{ templateId: template.id }}
                    to="/templates/$templateId"
                  >
                    {template.name}
                  </Link>
                </td>
                <td className="px-4 py-3 max-sm:p-0" role="cell">
                  <Badge variant="outline">
                    {formatLabel(template.format)}
                  </Badge>
                </td>
                <td
                  className="hidden max-w-xs truncate px-4 py-3 text-kumo-subtle md:table-cell"
                  role="cell"
                >
                  {template.subject ?? "—"}
                </td>
                <td
                  className="hidden px-4 py-3 text-kumo-subtle sm:table-cell"
                  role="cell"
                >
                  {formatDay(template.updatedAt)}
                </td>
                <td
                  aria-label={`Actions for ${template.name}`}
                  className="py-3 pr-5 pl-4 text-right max-sm:p-0 max-sm:text-left"
                  role="cell"
                >
                  <div className="inline-flex flex-wrap items-center gap-2">
                    <LinkButton
                      aria-label={`Use ${template.name} in campaign`}
                      href={`/campaigns/new?templateId=${template.id}`}
                      size="sm"
                      variant="secondary"
                    >
                      Use in campaign
                    </LinkButton>
                    <LinkButton
                      aria-label={`Edit ${template.name}`}
                      href={`/templates/${template.id}`}
                      size="sm"
                      variant="ghost"
                    >
                      Edit
                    </LinkButton>
                    <Button
                      aria-label={`Delete ${template.name}`}
                      onClick={(event) =>
                        openDelete(template, event.currentTarget)
                      }
                      size="sm"
                      variant="ghost"
                    >
                      Delete
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableRegion>
    );
  }

  return (
    <PageFrame>
      <PageHeader
        actions={count === undefined || count === 0 ? undefined : newButton}
        description={DESCRIPTION}
        title="Templates"
        titleDetail={
          count === undefined || count === 0 ? undefined : formatCount(count)
        }
      />
      {body}
      <DeleteTemplateDialog
        finalFocus={deleteTriggerRef}
        key={deleteDialog.key}
        onDeleted={() => {
          deleteTriggerRef.current = newTemplateRef.current;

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
    </PageFrame>
  );
};
