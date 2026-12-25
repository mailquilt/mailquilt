/* oxlint-disable jsx-a11y/prefer-tag-over-role -- WARNING: virtualized rows use CSS grid positioning inside VirtualList, so ARIA table, rowgroup, row, columnheader, and cell roles preserve table semantics. */
import { Button, DropdownMenu, Input } from "@cloudflare/kumo";
import type { List, Organization } from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { useCallback, useMemo, useRef, useState } from "react";

import { loadingFirstTime } from "../../api.ts";
import {
  CopyIcon,
  DotsThreeIcon,
  EyeIcon,
  MagnifyingGlassIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
  XIcon,
} from "../../icons/icons.tsx";
import { useDialog } from "../../layout/action-dialog.tsx";
import { EmptyState, LoadFailed } from "../../layout/empty-state.tsx";
import { PageAreaLoading } from "../../layout/page-states.tsx";
import { TablePage } from "../../layout/table-page.tsx";
import { TableRegion, Toolbar } from "../../layout/table-region.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import { useMediaQuery, VirtualList } from "../../layout/virtual-list.tsx";
import { useLists } from "../audience-api.ts";
import { formatCount, formatDay, sentenceEnd } from "../format.ts";
import { STATUS_LABELS, StatusBlock } from "../subscription-status.tsx";
import { copySignupLink } from "./copy-signup-link.ts";
import { DeleteListDialog } from "./delete-list-dialog.tsx";
import { NewListDialog } from "./new-list-dialog.tsx";
import { RenameListDialog } from "./rename-list-dialog.tsx";

const DESKTOP = "(min-width: 640px)";
const WIDE = "(min-width: 1280px)";
const WIDE_ROW_HEIGHT = 48;
const TABLET_ROW_HEIGHT = 68;
const PHONE_ROW_HEIGHT = 96;
const LISTS_MAX_HEIGHT = 560;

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
    </span>
  );
};

const ListVirtualRow = ({
  biggest,
  isLast,
  list,
  onCopySignupLink,
  onDelete,
  onRename,
  rowIndex,
}: {
  biggest: number;
  isLast: boolean;
  list: List;
  onCopySignupLink: (url: string) => void;
  onDelete: (list: List, trigger: HTMLButtonElement | null) => void;
  onRename: (list: List, trigger: HTMLButtonElement | null) => void;
  rowIndex: number;
}) => {
  const { pending, subscribed, unsubscribed } = list.subscriptions;

  return (
    <div
      aria-rowindex={rowIndex}
      className={[
        "relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 bg-kumo-base px-4 py-3 hover:bg-kumo-elevated sm:grid-cols-[minmax(0,1fr)_6.5rem_5.5rem_7rem_3.5rem] sm:gap-x-4 xl:h-12 xl:grid-cols-[minmax(0,1fr)_minmax(10rem,22%)_6.5rem_5.5rem_7rem_8rem_3.5rem] xl:py-0",
        isLast ? "" : "border-b border-kumo-hairline",
      ].join(" ")}
      role="row"
    >
      <div className="min-w-0" role="cell">
        <Link
          className="block font-medium wrap-anywhere text-kumo-strong after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-kumo-focus xl:truncate xl:whitespace-nowrap"
          params={{ listId: list.id }}
          to="/lists/$listId"
        >
          {list.name}
        </Link>
        <span className="mt-2 block max-sm:hidden xl:hidden">
          <MakeUp biggest={biggest} list={list} />
        </span>
        <div className="mt-2 sm:hidden">
          {totalOf(list) === 0 ? null : (
            <span className="mb-2 block">
              <MakeUp biggest={biggest} list={list} />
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
        </div>
      </div>

      <div className="hidden xl:block" role="cell">
        <MakeUp biggest={biggest} list={list} />
      </div>

      <div
        className="hidden text-right font-medium text-kumo-strong tabular-nums sm:block"
        role="cell"
      >
        {formatCount(subscribed)}
      </div>

      <div
        className="hidden text-right text-kumo-subtle tabular-nums sm:block"
        role="cell"
      >
        {formatCount(pending)}
      </div>

      <div
        className="hidden text-right text-kumo-subtle tabular-nums sm:block"
        role="cell"
      >
        {formatCount(unsubscribed)}
      </div>

      <div
        className="hidden text-sm whitespace-nowrap text-kumo-subtle tabular-nums xl:block"
        role="cell"
      >
        {formatDay(list.createdAt)}
      </div>

      <div className="flex justify-end max-sm:self-start" role="cell">
        <ListRowActions
          list={list}
          onCopySignupLink={onCopySignupLink}
          onDelete={onDelete}
          onRename={onRename}
        />
      </div>
    </div>
  );
};

const ListsTable = ({
  biggest,
  lists,
  onCopySignupLink,
  onDelete,
  onRename,
}: {
  biggest: number;
  lists: readonly List[];
  onCopySignupLink: (url: string) => void;
  onDelete: (list: List, trigger: HTMLButtonElement | null) => void;
  onRename: (list: List, trigger: HTMLButtonElement | null) => void;
}) => {
  const isDesktop = useMediaQuery(DESKTOP);
  const isWide = useMediaQuery(WIDE);

  let estimateSize = PHONE_ROW_HEIGHT;

  if (isWide) {
    estimateSize = WIDE_ROW_HEIGHT;
  } else if (isDesktop) {
    estimateSize = TABLET_ROW_HEIGHT;
  }

  return (
    <div aria-label="Lists" aria-rowcount={lists.length + 1} role="table">
      <div
        className="hidden [scrollbar-gutter:stable] grid-cols-[minmax(0,1fr)_6.5rem_5.5rem_7rem_3.5rem] items-center gap-x-4 overflow-y-auto border-b border-kumo-hairline bg-kumo-elevated px-4 py-2.5 text-sm font-medium text-kumo-subtle sm:grid xl:grid-cols-[minmax(0,1fr)_minmax(10rem,22%)_6.5rem_5.5rem_7rem_8rem_3.5rem]"
        role="rowgroup"
      >
        <div className="contents" role="row">
          <div role="columnheader">Name</div>
          <div className="hidden xl:block" role="columnheader">
            <span className="sr-only">Make-up</span>
          </div>
          <div className="text-right" role="columnheader">
            Subscribed
          </div>
          <div className="text-right" role="columnheader">
            Pending
          </div>
          <div className="text-right" role="columnheader">
            Unsubscribed
          </div>
          <div className="hidden xl:block" role="columnheader">
            Created
          </div>
          <div role="columnheader">
            <span className="sr-only">Actions</span>
          </div>
        </div>
      </div>
      <VirtualList
        className="[scrollbar-gutter:stable]"
        estimateSize={estimateSize}
        getItemKey={(list) => list.id}
        items={lists}
        maxHeight={LISTS_MAX_HEIGHT}
        measureRows={!isWide}
        renderItem={(list, index) => (
          <ListVirtualRow
            biggest={biggest}
            isLast={index === lists.length - 1}
            list={list}
            onCopySignupLink={onCopySignupLink}
            onDelete={onDelete}
            onRename={onRename}
            rowIndex={index + 2}
          />
        )}
        role="rowgroup"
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
  const [search, setSearch] = useState("");
  const newListButton = useRef<HTMLButtonElement>(null);
  const rowTriggerRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const normalizedSearch = search.trim().toLowerCase();

  const biggest = useMemo(
    () => Math.max(0, ...(lists.data ?? []).map(totalOf)),
    [lists.data]
  );

  const filteredLists = useMemo(() => {
    const all = lists.data ?? [];

    if (normalizedSearch === "") {
      return all;
    }

    return all.filter((item) =>
      item.name.toLowerCase().includes(normalizedSearch)
    );
  }, [lists.data, normalizedSearch]);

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
        <Toolbar>
          <search className="min-w-56 flex-1 max-sm:w-full sm:max-w-xs">
            <div className="relative w-full">
              <MagnifyingGlassIcon
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-kumo-subtle"
              />
              <Input
                aria-label="Search lists"
                className="w-full pr-8 pl-9 max-sm:text-lg pointer-coarse:text-lg"
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search lists"
                ref={searchInputRef}
                type="search"
                value={search}
              />
              {search === "" ? null : (
                <button
                  aria-label="Clear list search"
                  className="mq-press absolute top-1/2 right-2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
                  onClick={() => {
                    setSearch("");
                    searchInputRef.current?.focus();
                  }}
                  type="button"
                >
                  <XIcon aria-hidden="true" className="size-3.5" />
                </button>
              )}
            </div>
          </search>
          <ul
            aria-hidden="true"
            className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-kumo-subtle sm:ml-auto"
          >
            {LEGEND.map((status) => (
              <li className="inline-flex items-center gap-2" key={status}>
                <StatusBlock status={status} />
                {STATUS_LABELS[status]}
              </li>
            ))}
          </ul>
        </Toolbar>
        <TableRegion bordered label="Lists">
          {filteredLists.length === 0 ? (
            <EmptyState
              actions={
                <Button
                  onClick={() => {
                    setSearch("");
                    searchInputRef.current?.focus();
                  }}
                  variant="secondary"
                >
                  Clear search
                </Button>
              }
              description="Try a different search term or clear the filter."
              title="No matching lists"
            />
          ) : (
            <ListsTable
              biggest={biggest}
              lists={filteredLists}
              onCopySignupLink={handleCopySignupLink}
              onDelete={startDeleting}
              onRename={startRenaming}
            />
          )}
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
