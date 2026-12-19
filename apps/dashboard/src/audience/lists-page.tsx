import { Button, DropdownMenu } from "@cloudflare/kumo";
import type { List, Organization } from "@repo/domain";
import { Link } from "@tanstack/react-router";
import {
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { useCallback, useMemo, useRef, useState } from "react";

import { loadingFirstTime } from "../api.ts";
import {
  CaretRightIcon,
  CopyIcon,
  DotsThreeIcon,
  EyeIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
} from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TablePage } from "../layout/table-page.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useLists } from "./audience-api.ts";
import { copySignupLink } from "./copy-signup-link.ts";
import { DataTable } from "./data-table.tsx";
import type { StackedArea } from "./data-table.tsx";
import { DeleteListDialog } from "./delete-list-dialog.tsx";
import { formatCount, formatDay, sentenceEnd } from "./format.ts";
import { NewListDialog } from "./new-list-dialog.tsx";
import { RenameListDialog } from "./rename-list-dialog.tsx";
import { STATUS_LABELS, StatusBlock } from "./subscription-status.tsx";

interface ListRow {
  readonly biggest: number;
  readonly list: List;
  readonly handleCopySignupLink: (url: string) => void;
  readonly handleDelete: (
    list: List,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly handleRename: (
    list: List,
    trigger: HTMLButtonElement | null
  ) => void;
}

const features = tableFeatures({});

const helper = createColumnHelper<typeof features, ListRow>();

const NUMBER = "text-right tabular-nums";

const totalOf = (list: List) =>
  list.subscriptions.subscribed +
  list.subscriptions.pending +
  list.subscriptions.unsubscribed;

const share = (count: number, biggest: number) =>
  `${biggest === 0 ? 0 : (count / biggest) * 100}%`;

const MakeUp = ({ biggest, list }: { biggest: number; list: List }) => (
  <span aria-hidden="true" className="mq-makeup">
    {(["subscribed", "pending", "unsubscribed"] as const).map((status) =>
      list.subscriptions[status] === 0 ? null : (
        <i
          data-status={status}
          key={status}
          // SAFETY: a CSS custom property, which React passes through to the style attribute but CSSProperties doesn't list.
          style={
            {
              "--mq-share": share(list.subscriptions[status], biggest),
            } as React.CSSProperties
          }
        />
      )
    )}
  </span>
);

const ListRowActions = ({
  list,
  onCopySignupLink,
  onDelete,
  onRename,
}: {
  list: List;
  onCopySignupLink: (url: string) => void;
  onDelete: (list: List, trigger: HTMLButtonElement | null) => void;
  onRename: (list: List, trigger: HTMLButtonElement | null) => void;
}) => {
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <span className="pointer-events-none relative z-10 flex items-center justify-end gap-1">
      <DropdownMenu>
        <DropdownMenu.Trigger
          className="mq-press pointer-events-auto flex size-8 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint"
          ref={triggerRef}
          render={<button aria-label={`More for ${list.name}`} type="button" />}
        >
          <DotsThreeIcon aria-hidden="true" className="size-5" weight="bold" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" className="min-w-44 rounded-xl">
          <DropdownMenu.Item href={`/lists/${list.id}`} icon={EyeIcon}>
            View list
          </DropdownMenu.Item>
          <DropdownMenu.Item
            icon={PencilSimpleIcon}
            onClick={() => onRename(list, triggerRef.current)}
          >
            Rename
          </DropdownMenu.Item>
          {list.signupFormUrl === null ? null : (
            <DropdownMenu.Item
              icon={CopyIcon}
              onClick={() => {
                if (list.signupFormUrl !== null) {
                  onCopySignupLink(list.signupFormUrl);
                }
              }}
            >
              Copy signup link
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Separator />
          <DropdownMenu.Item
            icon={TrashIcon}
            onClick={() => onDelete(list, triggerRef.current)}
            variant="danger"
          >
            Delete
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu>
      <CaretRightIcon aria-hidden="true" className="size-4 text-kumo-subtle" />
    </span>
  );
};

// WARNING: TanStack renders each cell as a component, so new columns remount every row's DropdownMenu; rows carry `biggest` and action callbacks, and COLUMNS stays module-level.
const COLUMNS = helper.columns([
  helper.accessor((row) => row.list.name, {
    cell: ({ row }) => (
      <>
        <Link
          className="font-semibold text-kumo-strong after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-kumo-focus"
          params={{ listId: row.original.list.id }}
          to="/lists/$listId"
        >
          {row.original.list.name}
        </Link>
        <span className="mt-2.5 block max-sm:hidden xl:hidden">
          <MakeUp biggest={row.original.biggest} list={row.original.list} />
        </span>
      </>
    ),
    header: "Name",
    id: "name",
  }),
  helper.display({
    cell: ({ row }) => (
      <MakeUp biggest={row.original.biggest} list={row.original.list} />
    ),
    header: () => <span className="sr-only">Make-up</span>,
    id: "makeUp",
  }),
  helper.accessor((row) => row.list.subscriptions.subscribed, {
    cell: ({ getValue }) => (
      <span className="font-medium text-kumo-strong">
        {formatCount(getValue())}
      </span>
    ),
    header: "Subscribed",
    id: "subscribed",
  }),
  helper.accessor((row) => row.list.subscriptions.pending, {
    cell: ({ getValue }) => (
      <span className="text-kumo-subtle">{formatCount(getValue())}</span>
    ),
    header: "Pending",
    id: "pending",
  }),
  helper.accessor((row) => row.list.subscriptions.unsubscribed, {
    cell: ({ getValue }) => (
      <span className="text-kumo-subtle">{formatCount(getValue())}</span>
    ),
    header: "Unsubscribed",
    id: "unsubscribed",
  }),
  helper.accessor((row) => row.list.createdAt, {
    cell: ({ getValue }) => (
      <span className="text-sm text-kumo-subtle">{formatDay(getValue())}</span>
    ),
    header: "Created",
    id: "created",
  }),
  helper.display({
    cell: ({ row }) => {
      const { pending, subscribed, unsubscribed } =
        row.original.list.subscriptions;

      return (
        <>
          {totalOf(row.original.list) === 0 ? null : (
            <span className="mb-2 block">
              <MakeUp biggest={row.original.biggest} list={row.original.list} />
            </span>
          )}
          <span className="text-sm text-kumo-subtle tabular-nums">
            <span className="whitespace-nowrap">
              <span className="font-medium text-kumo-strong">
                {formatCount(subscribed)}
              </span>
              {"\u00A0"}subscribed
            </span>
            ,{" "}
            <span className="whitespace-nowrap">
              {formatCount(pending)}
              {"\u00A0"}pending
            </span>
            ,{" "}
            <span className="whitespace-nowrap">
              {formatCount(unsubscribed)}
              {"\u00A0"}unsubscribed
            </span>
          </span>
        </>
      );
    },
    header: () => <span className="sr-only">Summary</span>,
    id: "summary",
  }),
  helper.display({
    cell: ({ row }) => (
      <ListRowActions
        list={row.original.list}
        onCopySignupLink={row.original.handleCopySignupLink}
        onDelete={row.original.handleDelete}
        onRename={row.original.handleRename}
      />
    ),
    header: () => <span className="sr-only">Actions</span>,
    id: "open",
  }),
]);

const COLUMN_CLASSES = {
  created: "whitespace-nowrap max-xl:hidden",
  makeUp: "w-[32%] max-xl:hidden",
  name: "mq-name-with-bar max-w-[24rem] wrap-anywhere max-xl:max-w-64 xl:truncate xl:whitespace-nowrap",
  open: "w-16",
  pending: NUMBER,
  subscribed: NUMBER,
  summary: "sm:hidden",
  unsubscribed: NUMBER,
};

const AREAS = {
  created: "hide",
  makeUp: "hide",
  name: "main",
  open: "side",
  pending: "hide",
  subscribed: "hide",
  summary: "sub",
  unsubscribed: "hide",
} satisfies Record<string, StackedArea>;

const ListsTable = ({
  lists,
  onCopySignupLink,
  onDelete,
  onRename,
}: {
  lists: readonly List[];
  onCopySignupLink: (url: string) => void;
  onDelete: (list: List, trigger: HTMLButtonElement | null) => void;
  onRename: (list: List, trigger: HTMLButtonElement | null) => void;
}) => {
  const rows = useMemo<readonly ListRow[]>(() => {
    const biggest = Math.max(0, ...lists.map(totalOf));

    return lists.map((list) => ({
      biggest,
      list,
      handleCopySignupLink: onCopySignupLink,
      handleDelete: onDelete,
      handleRename: onRename,
    }));
  }, [lists, onCopySignupLink, onDelete, onRename]);

  const table = useTable({
    columns: COLUMNS,
    data: rows,
    features,
    getRowId: (row) => row.list.id,
  });

  return (
    <div className="[&_tbody_tr]:relative">
      <DataTable
        areas={AREAS}
        columnClassNames={COLUMN_CLASSES}
        label="Lists"
        table={table}
      />
    </div>
  );
};

const LEGEND = ["subscribed", "pending", "unsubscribed"] as const;

/**
 * The Organization's Lists, with how many Contacts are subscribed, pending
 * and unsubscribed on each. Each row opens that List's detail page and offers
 * quick actions (`View list`, `Rename`, conditional `Copy signup link`, and `Delete`).
 */
export const ListsPage = ({ organization }: { organization: Organization }) => {
  const lists = useLists(organization.id);
  const toasts = useConfirmationToast();
  const creating = useDialog();
  const renaming = useDialog();
  const deleting = useDialog();
  const { setOpen: setRenamingOpen } = renaming;
  const { setOpen: setDeletingOpen } = deleting;

  const [activeList, setActiveList] = useState<List | undefined>();
  const newListButton = useRef<HTMLButtonElement>(null);
  const rowTriggerRef = useRef<HTMLElement | null>(null);

  const startCreating = () => creating.setOpen(true);

  const startRenaming = useCallback(
    (list: List, trigger: HTMLButtonElement | null) => {
      rowTriggerRef.current = trigger;
      setActiveList(list);
      setRenamingOpen(true);
    },
    [setRenamingOpen]
  );

  const startDeleting = useCallback(
    (list: List, trigger: HTMLButtonElement | null) => {
      rowTriggerRef.current = trigger;
      setActiveList(list);
      setDeletingOpen(true);
    },
    [setDeletingOpen]
  );

  const handleCopySignupLink = useCallback(
    (url: string) => {
      void copySignupLink(url, toasts);
    },
    [toasts]
  );

  if (loadingFirstTime(lists)) {
    return <PageAreaLoading label="Loading lists" />;
  }

  const newList = (
    <Button
      icon={PlusIcon}
      onClick={startCreating}
      ref={newListButton}
      variant="primary"
    >
      New list
    </Button>
  );

  const body = () => {
    if (lists.data === undefined) {
      return (
        <TableRegion bordered label="Lists">
          <LoadFailed
            onRetry={() => lists.refetch()}
            retrying={lists.isFetching}
            title="Your lists didn’t load"
          />
        </TableRegion>
      );
    }

    if (lists.data.length === 0) {
      return (
        <TableRegion bordered label="Lists">
          <EmptyState
            actions={
              <Button
                icon={PlusIcon}
                onClick={startCreating}
                ref={newListButton}
                variant="primary"
              >
                New list
              </Button>
            }
            description="Make one for each thing people can sign up for, such as a weekly newsletter or product updates."
            title="No lists yet"
          />
        </TableRegion>
      );
    }

    return (
      <>
        <ul
          aria-hidden="true"
          className="-mt-1 mb-4 flex flex-wrap gap-x-5 gap-y-1 text-sm text-kumo-subtle"
        >
          {LEGEND.map((status) => (
            <li className="inline-flex items-center gap-2" key={status}>
              <StatusBlock status={status} />
              {STATUS_LABELS[status]}
            </li>
          ))}
        </ul>
        <TableRegion bordered label="Lists">
          <ListsTable
            lists={lists.data}
            onCopySignupLink={handleCopySignupLink}
            onDelete={startDeleting}
            onRename={startRenaming}
          />
        </TableRegion>
      </>
    );
  };

  return (
    <TablePage
      actions={
        lists.data === undefined || lists.data.length === 0
          ? undefined
          : newList
      }
      description={`What people agreed to receive from ${sentenceEnd(organization.name)} A campaign goes to the contacts subscribed to its lists.`}
      title="Lists"
      titleDetail={
        lists.data === undefined || lists.data.length === 0
          ? undefined
          : formatCount(lists.data.length)
      }
    >
      {body()}
      <NewListDialog
        finalFocus={newListButton}
        key={creating.key}
        onExited={creating.handleExited}
        onOpenChange={creating.handleOpenChange}
        open={creating.open}
        organization={organization}
      />
      <RenameListDialog
        finalFocus={rowTriggerRef}
        key={renaming.key}
        list={activeList}
        onExited={() => {
          renaming.handleExited();
          setActiveList(undefined);
        }}
        onOpenChange={renaming.handleOpenChange}
        open={renaming.open}
        organization={organization}
      />
      <DeleteListDialog
        finalFocus={rowTriggerRef}
        key={deleting.key}
        list={activeList}
        onDeleted={() => {
          document
            .querySelector<HTMLElement>("#main")
            ?.focus({ preventScroll: true });
        }}
        onExited={() => {
          deleting.handleExited();
          setActiveList(undefined);
        }}
        onOpenChange={deleting.handleOpenChange}
        open={deleting.open}
        organization={organization}
      />
    </TablePage>
  );
};
