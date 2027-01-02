/* oxlint-disable jsx-a11y/prefer-tag-over-role -- WARNING: virtualized rows use CSS grid positioning inside VirtualList, so ARIA table, rowgroup, row, columnheader, and cell roles preserve table semantics. */
import { Button, DropdownMenu, Input } from "@cloudflare/kumo";
import type { List, Organization } from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { useCallback, useMemo, useRef, useState } from "react";

import { loadingFirstTime } from "../../api.ts";
import { useI18n, useT } from "../../i18n/i18n-context.tsx";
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
import {
  MIN_SM_QUERY,
  MIN_XL_QUERY,
  useMediaQuery,
  VirtualList,
} from "../../layout/virtual-list.tsx";
import { useLists } from "../audience-api.ts";
import { formatCount, formatDay, sentenceEnd } from "../format.ts";
import {
  StatusBlock,
  subscriptionStatusLabel,
} from "../subscription-status.tsx";
import { copySignupLink } from "./copy-signup-link.ts";
import { DeleteListDialog } from "./delete-list-dialog.tsx";
import { NewListDialog } from "./new-list-dialog.tsx";
import { RenameListDialog } from "./rename-list-dialog.tsx";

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
  const t = useT("audience");
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <span className="pointer-events-none relative z-10 flex items-center justify-end gap-1">
      <DropdownMenu>
        <DropdownMenu.Trigger
          className="mq-press pointer-events-auto flex size-8 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint"
          ref={triggerRef}
          render={
            <button
              aria-label={t("listsMoreForAria", { name: list.name })}
              type="button"
            />
          }
        >
          <DotsThreeIcon aria-hidden="true" className="size-5" weight="bold" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" className="min-w-44 rounded-xl">
          <DropdownMenu.Item href={`/lists/${list.id}`} icon={EyeIcon}>
            {t("actionViewList")}
          </DropdownMenu.Item>
          <DropdownMenu.Item
            icon={PencilSimpleIcon}
            onClick={() => onRename(list, triggerRef.current)}
          >
            {t("actionRenameList")}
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
              {t("actionCopySignupLink")}
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Separator />
          <DropdownMenu.Item
            icon={TrashIcon}
            onClick={() => onDelete(list, triggerRef.current)}
            variant="danger"
          >
            {t("actionDeleteList")}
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
  const t = useT("audience");
  const { locale } = useI18n();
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
                {formatCount(subscribed, locale)}
              </span>
              {"\u00A0"}
              {t("statusSubscribed").toLowerCase()}
            </span>
            ,{" "}
            <span className="whitespace-nowrap">
              {formatCount(pending, locale)}
              {"\u00A0"}
              {t("statusPending").toLowerCase()}
            </span>
            ,{" "}
            <span className="whitespace-nowrap">
              {formatCount(unsubscribed, locale)}
              {"\u00A0"}
              {t("statusUnsubscribed").toLowerCase()}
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
        {formatCount(subscribed, locale)}
      </div>

      <div
        className="hidden text-right text-kumo-subtle tabular-nums sm:block"
        role="cell"
      >
        {formatCount(pending, locale)}
      </div>

      <div
        className="hidden text-right text-kumo-subtle tabular-nums sm:block"
        role="cell"
      >
        {formatCount(unsubscribed, locale)}
      </div>

      <div
        className="hidden text-sm whitespace-nowrap text-kumo-subtle tabular-nums xl:block"
        role="cell"
      >
        {formatDay(list.createdAt, locale)}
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
  const t = useT("audience");
  const isDesktop = useMediaQuery(MIN_SM_QUERY);
  const isWide = useMediaQuery(MIN_XL_QUERY);

  let estimateSize = PHONE_ROW_HEIGHT;

  if (isWide) {
    estimateSize = WIDE_ROW_HEIGHT;
  } else if (isDesktop) {
    estimateSize = TABLET_ROW_HEIGHT;
  }

  return (
    <VirtualList
      aria-label={t("listsTitle")}
      aria-rowcount={lists.length + 1}
      estimateSize={estimateSize}
      getItemKey={(list) => list.id}
      header={
        <div
          className="sticky top-0 z-20 hidden grid-cols-[minmax(0,1fr)_6.5rem_5.5rem_7rem_3.5rem] items-center gap-x-4 border-b border-kumo-hairline bg-kumo-elevated px-4 py-2.5 text-sm font-medium text-kumo-subtle sm:grid xl:grid-cols-[minmax(0,1fr)_minmax(10rem,22%)_6.5rem_5.5rem_7rem_8rem_3.5rem]"
          role="rowgroup"
        >
          <div className="contents" role="row">
            <div role="columnheader">{t("colName")}</div>
            <div className="hidden xl:block" role="columnheader">
              <span className="sr-only">{t("colMakeUp")}</span>
            </div>
            <div className="text-right" role="columnheader">
              {t("statusSubscribed")}
            </div>
            <div className="text-right" role="columnheader">
              {t("statusPending")}
            </div>
            <div className="text-right" role="columnheader">
              {t("statusUnsubscribed")}
            </div>
            <div className="hidden xl:block" role="columnheader">
              {t("colCreated")}
            </div>
            <div role="columnheader">
              <span className="sr-only">{t("colActions")}</span>
            </div>
          </div>
        </div>
      }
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
      role="table"
    />
  );
};

const LEGEND = ["subscribed", "pending", "unsubscribed"] as const;

/**
 * The Organization's Lists, with how many Contacts are subscribed, pending
 * and unsubscribed on each. Each row opens that List's detail page and offers
 * quick actions (`View list`, `Rename list`, conditional `Copy signup link`, and `Delete list`).
 */
export const ListsPage = ({ organization }: { organization: Organization }) => {
  const t = useT("audience");
  const { locale } = useI18n();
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
    return <PageAreaLoading label={t("listsLoading")} />;
  }

  const newList = (
    <Button
      icon={PlusIcon}
      onClick={startCreating}
      ref={newListButton}
      variant="primary"
    >
      {t("actionNewList")}
    </Button>
  );

  const body = () => {
    if (lists.data === undefined) {
      return (
        <TableRegion bordered label={t("listsTitle")}>
          <LoadFailed
            onRetry={() => lists.refetch()}
            retrying={lists.isFetching}
            title={t("listsLoadFailed")}
          />
        </TableRegion>
      );
    }

    if (lists.data.length === 0) {
      return (
        <TableRegion bordered label={t("listsTitle")}>
          <EmptyState
            actions={
              <Button
                icon={PlusIcon}
                onClick={startCreating}
                ref={newListButton}
                variant="primary"
              >
                {t("actionNewList")}
              </Button>
            }
            description={t("listsEmptyDesc")}
            title={t("listsEmptyTitle")}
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
                aria-label={t("listsSearchPlaceholder")}
                className="w-full pr-8 pl-9 max-sm:text-lg pointer-coarse:text-lg"
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t("listsSearchPlaceholder")}
                ref={searchInputRef}
                type="search"
                value={search}
              />
              {search === "" ? null : (
                <button
                  aria-label={t("listsClearSearchAria")}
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
                {subscriptionStatusLabel(t, status)}
              </li>
            ))}
          </ul>
        </Toolbar>
        <TableRegion bordered label={t("listsTitle")}>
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
                  {t("actionClearSearch")}
                </Button>
              }
              description={t("listsEmptyMatchDesc")}
              title={t("listsEmptyMatchTitle")}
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
      description={t("listsDescription", {
        organization: sentenceEnd(organization.name),
      })}
      title={t("listsTitle")}
      titleDetail={
        lists.data === undefined || lists.data.length === 0
          ? undefined
          : formatCount(lists.data.length, locale)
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
