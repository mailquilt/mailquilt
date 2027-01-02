import {
  Button,
  Checkbox,
  DropdownMenu,
  InlineCopyText,
  LinkButton,
} from "@cloudflare/kumo";
import type {
  Contact,
  ContactField,
  ContactId,
  List,
  ListId,
  Organization,
  Subscription,
  SubscriptionStatus,
  Tag,
} from "@repo/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  createColumnHelper,
  rowSelectionFeature,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import type { RowSelectionState } from "@tanstack/react-table";
import { Array as Arr } from "effect";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../../api.ts";
import { SquareChip } from "../../brand/quilt-block.tsx";
import { useI18n, useT } from "../../i18n/i18n-context.tsx";
import type { PlainMessageKey } from "../../i18n/namespaces.ts";
import {
  CopyIcon,
  DotsThreeIcon,
  DownloadSimpleIcon,
  FileArrowUpIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
} from "../../icons/icons.tsx";
import { useDialog } from "../../layout/action-dialog.tsx";
import { Breakable } from "../../layout/breakable.tsx";
import { CursorPager } from "../../layout/cursor-pager.tsx";
import { EmptyState, LoadFailed } from "../../layout/empty-state.tsx";
import { PageFrame } from "../../layout/page-frame.tsx";
import { PageHeader } from "../../layout/page-header.tsx";
import { PageAreaLoading } from "../../layout/page-states.tsx";
import {
  SelectionBar,
  TableRegion,
  Toolbar,
} from "../../layout/table-region.tsx";
import { Tabs } from "../../layout/tabs.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import {
  useContactFields,
  useContactPage,
  useList,
  useLists,
  useTags,
} from "../audience-api.ts";
import type { ContactPageResult } from "../audience-api.ts";
import { AddContactDialog } from "../contacts/add-contact-dialog.tsx";
import { ContactRowMenu } from "../contacts/contact-row-menu.tsx";
import { DeleteContactDialog } from "../contacts/delete-contact-dialog.tsx";
import { EditContactDialog } from "../contacts/edit-contact-dialog.tsx";
import { ExportContactsDialog } from "../contacts/export-contacts-dialog.tsx";
import { UnsubscribeContactDialog } from "../contacts/unsubscribe-contact-dialog.tsx";
import { DataTable } from "../data-table.tsx";
import type { StackedArea } from "../data-table.tsx";
import { EmailSearchInput } from "../email-search-input.tsx";
import { formatCount, formatDay } from "../format.ts";
import {
  ContactStatusBadges,
  StatusBlock,
  SubscriptionStatusLabel,
  subscriptionStatusLabel,
} from "../subscription-status.tsx";
import { BulkTagsDialog } from "../tags/bulk-tags-dialog.tsx";
import { AddToListDialog } from "./add-to-list-dialog.tsx";
import { copySignupLink, signupPathOf } from "./copy-signup-link.ts";
import { DeleteListDialog } from "./delete-list-dialog.tsx";
import type { ListDetailSearch } from "./list-detail-search.ts";
import { RenameListDialog } from "./rename-list-dialog.tsx";

const ALL_STATUSES = "all";

const STATUSES: readonly SubscriptionStatus[] = [
  "subscribed",
  "pending",
  "unsubscribed",
];

const totalOf = (list: List) =>
  list.subscriptions.subscribed +
  list.subscriptions.pending +
  list.subscriptions.unsubscribed;

const withoutCursors = (search: ListDetailSearch) => {
  const { after: _a, before: _b, ...rest } = search;

  return rest satisfies ListDetailSearch;
};

const hasActiveFilter = (search: ListDetailSearch) =>
  search.status !== undefined || search.search !== undefined;

interface ScopedContactRow {
  readonly canAddToList: boolean;
  readonly contact: Contact;
  readonly listId: ListId;
  readonly handleAddToList: (
    contact: Contact,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly handleDelete: (
    contact: Contact,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly handleEdit: (
    contact: Contact,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly handleUnsubscribe: (
    contact: Contact,
    subscription: Subscription,
    trigger: HTMLButtonElement | null
  ) => void;
}

const features = tableFeatures({ rowSelectionFeature });

const helper = createColumnHelper<typeof features, ScopedContactRow>();

const CHECKBOX_TARGET_LIKE_KUMO_TABLE =
  "relative flex leading-none before:absolute before:-inset-3 before:content-['']";

const ColumnHeaderLabel = ({
  messageKey,
}: {
  readonly messageKey: PlainMessageKey<"audience">;
}) => {
  const t = useT("audience");

  return <>{t(messageKey)}</>;
};

const SrColumnHeaderLabel = ({
  messageKey,
}: {
  readonly messageKey: PlainMessageKey<"audience">;
}) => {
  const t = useT("audience");

  return <span className="sr-only">{t(messageKey)}</span>;
};

const SelectRowCell = ({
  checked,
  email,
  onCheckedChange,
}: {
  readonly checked: boolean;
  readonly email: string;
  readonly onCheckedChange: (checked: boolean) => void;
}) => {
  const t = useT("audience");

  return (
    <span className={CHECKBOX_TARGET_LIKE_KUMO_TABLE}>
      <Checkbox
        aria-label={t("contactsSelectContactAria", { email })}
        checked={checked}
        onCheckedChange={onCheckedChange}
      />
    </span>
  );
};

const SelectAllHeader = ({
  checked,
  indeterminate,
  onCheckedChange,
}: {
  readonly checked: boolean;
  readonly indeterminate: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}) => {
  const t = useT("audience");

  return (
    <span className="flex items-center gap-3">
      <span className={CHECKBOX_TARGET_LIKE_KUMO_TABLE}>
        <Checkbox
          aria-label={t("contactsSelectAllAria")}
          checked={checked}
          indeterminate={indeterminate}
          onCheckedChange={onCheckedChange}
        />
      </span>
      <span aria-hidden="true" className="text-sm text-kumo-subtle sm:hidden">
        {t("contactsSelectAll")}
      </span>
    </span>
  );
};

const JoinedDateCell = ({
  date,
}: {
  readonly date: Subscription["createdAt"];
}) => {
  const { locale } = useI18n();

  return (
    <span className="text-sm text-kumo-subtle tabular-nums">
      {formatDay(date, locale)}
    </span>
  );
};

// WARNING: TanStack renders each cell as a component, so COLUMNS stays module-level and callbacks ride on row data so refetches never remount an open row DropdownMenu.
const SCOPED_COLUMNS = helper.columns([
  helper.display({
    cell: ({ row }) => (
      <SelectRowCell
        checked={row.getIsSelected()}
        email={row.original.contact.email}
        onCheckedChange={(checked) => row.toggleSelected(checked)}
      />
    ),
    header: ({ table }) => (
      <SelectAllHeader
        checked={table.getIsAllPageRowsSelected()}
        indeterminate={table.getIsSomePageRowsSelected()}
        onCheckedChange={(checked) => table.toggleAllPageRowsSelected(checked)}
      />
    ),
    id: "select",
  }),
  helper.accessor((row) => row.contact.email, {
    cell: ({ getValue, row }) => {
      const email = getValue();

      return (
        <Link
          aria-label={email}
          className="inline-flex min-h-6 max-w-full items-center rounded-xs font-medium text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
          params={{ contactId: row.original.contact.id }}
          title={email}
          to="/contacts/$contactId"
        >
          <span className="min-w-0 truncate max-sm:overflow-visible max-sm:whitespace-normal">
            <Breakable value={email} />
          </span>
        </Link>
      );
    },
    header: () => <ColumnHeaderLabel messageKey="colEmail" />,
    id: "email",
  }),
  helper.display({
    cell: ({ row }) => {
      const subscription = row.original.contact.subscriptions.find(
        (item) => item.listId === row.original.listId
      );

      return subscription === undefined ? null : (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <SubscriptionStatusLabel status={subscription.status} />
          <ContactStatusBadges contact={row.original.contact} />
        </span>
      );
    },
    header: () => <ColumnHeaderLabel messageKey="colStatus" />,
    id: "status",
  }),
  helper.display({
    cell: ({ row }) => {
      const subscription = row.original.contact.subscriptions.find(
        (item) => item.listId === row.original.listId
      );

      return subscription === undefined ? null : (
        <JoinedDateCell date={subscription.createdAt} />
      );
    },
    header: () => <ColumnHeaderLabel messageKey="colJoinedList" />,
    id: "joined",
  }),
  helper.display({
    cell: ({ row }) => {
      const subscription = row.original.contact.subscriptions.find(
        (item) => item.listId === row.original.listId
      );

      const canUnsubscribe =
        subscription !== undefined &&
        (subscription.status === "subscribed" ||
          subscription.status === "pending");

      return (
        <ContactRowMenu
          canAddToList={row.original.canAddToList}
          contact={row.original.contact}
          onAddToList={row.original.handleAddToList}
          onDelete={row.original.handleDelete}
          onEdit={row.original.handleEdit}
          onUnsubscribe={
            canUnsubscribe
              ? (contact, trigger) =>
                  row.original.handleUnsubscribe(contact, subscription, trigger)
              : undefined
          }
        />
      );
    },
    header: () => <SrColumnHeaderLabel messageKey="colActions" />,
    id: "actions",
  }),
]);

const COLUMN_CLASSES = {
  actions: "w-10 text-right",
  email:
    "max-w-[26rem] truncate whitespace-nowrap max-sm:max-w-none max-sm:overflow-visible max-sm:whitespace-normal max-sm:break-words sm:max-xl:max-w-[16rem]",
  joined: "whitespace-nowrap",
  select: "w-9",
  status: "whitespace-nowrap",
};

const AREAS = {
  actions: "action",
  email: "main",
  joined: "side",
  select: "check",
  status: "sub",
} satisfies Record<string, StackedArea>;

const STRIP_LINK_CLASS =
  "inline-flex min-h-6 items-center px-1 text-sm font-medium text-kumo-subtle underline underline-offset-2 hover:text-kumo-strong focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-kumo-focus";

const ListIntakeStrip = ({ list }: { list: List }) => {
  const t = useT("audience");
  const tCommon = useT("common");
  const toasts = useConfirmationToast();
  const isLive = list.signupFormUrl !== null;

  return (
    <section
      aria-label={t("listDetailIntakeAria")}
      className="mb-5 grid grid-cols-2 divide-x divide-kumo-hairline overflow-hidden rounded-xl bg-kumo-base ring-1 ring-kumo-hairline max-sm:grid-cols-1 max-sm:divide-x-0 max-sm:divide-y"
    >
      <div className="flex min-w-0 flex-col justify-center gap-1.5 px-4 py-3.5">
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 text-sm text-kumo-subtle">
            {t("listDetailSignupForm")}
            <SquareChip tone={isLive ? "strong" : "default"}>
              {isLive ? t("listDetailStatusLive") : t("listDetailStatusOff")}
            </SquareChip>
          </span>
          <Link
            className={STRIP_LINK_CLASS}
            params={{ listId: list.id }}
            to="/lists/$listId/signup-form"
          >
            {isLive ? tCommon("edit") : t("actionSetUp")}
          </Link>
        </div>
        {list.signupFormUrl === null ? (
          <p className="text-sm text-kumo-subtle">
            {t("listDetailSignupFormOffDesc")}
          </p>
        ) : (
          <div className="min-w-0">
            <InlineCopyText
              className="-ml-1 max-w-full rounded-sm px-1 py-1 text-sm hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus [&_svg]:opacity-75 hover:[&_svg]:opacity-100"
              labels={{
                copied: "Copied signup link",
                copyAction: t("actionCopySignupLink"),
              }}
              onCopy={() => {
                toasts.add({ title: "Copied signup link" });
              }}
              truncate
              value={list.signupFormUrl}
            >
              {signupPathOf(list.signupFormUrl)}
            </InlineCopyText>
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-col justify-center gap-1.5 px-4 py-3.5">
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 text-sm text-kumo-subtle">
            {t("listDetailDoubleOptIn")}
            <SquareChip tone={list.doubleOptIn ? "strong" : "default"}>
              {list.doubleOptIn
                ? t("listDetailStatusOn")
                : t("listDetailStatusOff")}
            </SquareChip>
          </span>
          <Link
            className={STRIP_LINK_CLASS}
            params={{ listId: list.id }}
            to="/lists/$listId/double-opt-in"
          >
            {tCommon("settings")}
          </Link>
        </div>
        <p className="text-sm text-kumo-subtle">
          {list.doubleOptIn
            ? t("listDetailDoubleOptInOnDesc")
            : t("listDetailDoubleOptInOffDesc")}
        </p>
      </div>
    </section>
  );
};

const ScrollableStatusTabs = ({
  onValueChange,
  tabs,
  value,
}: {
  readonly onValueChange: (value: string) => void;
  readonly tabs: NonNullable<React.ComponentProps<typeof Tabs>["tabs"]>;
  readonly value: string;
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);

  const [fade, setFade] = useState({
    canScrollLeft: false,
    canScrollRight: false,
  });

  useEffect(() => {
    const node = scrollRef.current;

    if (node === null || tabs.length === 0) {
      return;
    }

    const update = () => {
      const maxScroll = Math.max(0, node.scrollWidth - node.clientWidth);
      const nextLeft = node.scrollLeft > 1;
      const nextRight = maxScroll - node.scrollLeft > 1;

      setFade((prev) =>
        prev.canScrollLeft === nextLeft && prev.canScrollRight === nextRight
          ? prev
          : { canScrollLeft: nextLeft, canScrollRight: nextRight }
      );
    };

    update();
    node.addEventListener("scroll", update, { passive: true });

    const observer =
      "ResizeObserver" in globalThis ? new ResizeObserver(update) : null;

    observer?.observe(node);

    return () => {
      node.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [tabs.length]);

  return (
    <div className="relative isolate max-w-full">
      <div
        className="-m-px max-w-[calc(100%+2px)] [scrollbar-width:none] overflow-x-auto p-px [&::-webkit-scrollbar]:hidden"
        ref={scrollRef}
      >
        <Tabs
          className="h-9"
          listClassName="h-9"
          onValueChange={onValueChange}
          tabs={tabs}
          value={value}
        />
      </div>
      {fade.canScrollLeft ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 bottom-0 left-0 z-10 w-6 bg-linear-to-r from-kumo-base to-transparent"
          data-scroll-fade="left"
        />
      ) : null}
      {fade.canScrollRight ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 right-0 bottom-0 z-10 w-6 bg-linear-to-l from-kumo-base to-transparent"
          data-scroll-fade="right"
        />
      ) : null}
    </div>
  );
};

const ListDetailContactsSection = ({
  addContactButton,
  addToListButton,
  list,
  lists,
  onAddContact,
  onAddRowToList,
  onAddSelectedToList,
  onDeleteContact,
  onEditContact,
  onSearch,
  onTagContacts,
  onUnsubscribeContact,
  onUntagContacts,
  page,
  query,
  search,
  shownSearch,
  shownSearchKey,
  tagButton,
  tags,
  untagButton,
}: {
  addContactButton: React.RefObject<HTMLButtonElement | null>;
  addToListButton: React.RefObject<HTMLButtonElement | null>;
  list: List;
  lists: readonly List[];
  onAddContact: () => void;
  onAddRowToList: (contact: Contact, trigger: HTMLButtonElement | null) => void;
  onAddSelectedToList: (contactIds: readonly ContactId[]) => void;
  onDeleteContact: (
    contact: Contact,
    trigger: HTMLButtonElement | null
  ) => void;
  onEditContact: (contact: Contact, trigger: HTMLButtonElement | null) => void;
  onSearch: (next: ListDetailSearch) => void;
  onTagContacts: (contactIds: readonly ContactId[]) => void;
  onUnsubscribeContact: (
    contact: Contact,
    subscription: Subscription,
    trigger: HTMLButtonElement | null
  ) => void;
  onUntagContacts: (contactIds: readonly ContactId[]) => void;
  page: Exclude<ContactPageResult, null>;
  query: ReturnType<typeof useContactPage>;
  search: ListDetailSearch;
  shownSearch: ListDetailSearch;
  shownSearchKey: string;
  tagButton: React.RefObject<HTMLButtonElement | null>;
  tags: readonly Tag[];
  untagButton: React.RefObject<HTMLButtonElement | null>;
}) => {
  const t = useT("audience");
  const { locale } = useI18n();
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [selectionFor, setSelectionFor] = useState(shownSearchKey);

  if (selectionFor !== shownSearchKey) {
    setSelectionFor(shownSearchKey);
    setRowSelection({});
  }

  const canAddToList = lists.length > 0;

  const rows = useMemo<readonly ScopedContactRow[]>(
    () =>
      page.contacts.map((contact) => ({
        canAddToList,
        contact,
        listId: list.id,
        handleAddToList: onAddRowToList,
        handleDelete: onDeleteContact,
        handleEdit: onEditContact,
        handleUnsubscribe: onUnsubscribeContact,
      })),
    [
      canAddToList,
      list.id,
      onAddRowToList,
      onDeleteContact,
      onEditContact,
      onUnsubscribeContact,
      page.contacts,
    ]
  );

  const table = useTable({
    columns: SCOPED_COLUMNS,
    data: rows,
    features,
    getRowId: (row) => row.contact.id,
    onRowSelectionChange: setRowSelection,
    state: { rowSelection },
  });

  const selected = Arr.filter(
    page.contacts.map((contact) => contact.id),
    (id): id is ContactId => rowSelection[id] === true
  );

  const totalCount = totalOf(list);

  const emptyDescription =
    list.signupFormUrl === null
      ? t("listDetailEmptyNoFormDesc")
      : t("listDetailEmptyWithFormDesc");

  const completelyEmpty =
    totalCount === 0 && page.total === 0 && !hasActiveFilter(shownSearch);

  if (completelyEmpty) {
    return (
      <TableRegion
        bordered
        label={t("contactsTableOnListLabel", { name: list.name })}
      >
        <EmptyState
          actions={
            <>
              <Button
                icon={PlusIcon}
                onClick={onAddContact}
                ref={addContactButton}
                variant="primary"
              >
                {t("actionAddContact")}
              </Button>
              <LinkButton
                href="/contacts/import"
                icon={FileArrowUpIcon}
                variant="secondary"
              >
                {t("actionImportCsv")}
              </LinkButton>
              <LinkButton
                href={`/lists/${list.id}/signup-form`}
                variant="secondary"
              >
                {list.signupFormUrl === null
                  ? t("actionSetUpSignupForm")
                  : t("actionEditSignupForm")}
              </LinkButton>
            </>
          }
          description={emptyDescription}
          title={t("contactsEmptyListTitle", { name: list.name })}
        />
      </TableRegion>
    );
  }

  const statusTabs = [
    {
      label: (
        <span className="inline-flex items-center gap-1.5 tabular-nums">
          <span>{t("contactsFilterAll")}</span>
          <span className="text-kumo-subtle">
            {formatCount(totalCount, locale)}
          </span>
        </span>
      ),
      value: ALL_STATUSES,
    },
    ...STATUSES.map((status) => ({
      label: (
        <span className="inline-flex items-center gap-1.5 tabular-nums">
          <StatusBlock status={status} />
          <span>{subscriptionStatusLabel(t, status)}</span>
          <span className="text-kumo-subtle">
            {formatCount(list.subscriptions[status], locale)}
          </span>
        </span>
      ),
      value: status,
    })),
  ];

  const renderEmptyTable = () => {
    if (shownSearch.search !== undefined) {
      return (
        <EmptyState
          actions={
            <Button
              onClick={() => {
                const { search: _removed, ...rest } = withoutCursors(search);
                onSearch(rest);
              }}
              variant="secondary"
            >
              {t("actionClearSearch")}
            </Button>
          }
          description={t("listDetailSearchEmptyDesc", { name: list.name })}
          title={t("contactsEmptyMatchTitle")}
        />
      );
    }

    if (shownSearch.status !== undefined) {
      const label = subscriptionStatusLabel(
        t,
        shownSearch.status
      ).toLowerCase();

      return (
        <EmptyState
          actions={
            <Button onClick={() => onSearch({})} variant="secondary">
              {t("actionShowEveryoneOnList", { name: list.name })}
            </Button>
          }
          description={t("contactsEmptyStatusDesc", {
            name: list.name,
            status: label,
          })}
          title={t("contactsEmptyStatusTitle", { status: label })}
        />
      );
    }

    return (
      <EmptyState
        actions={
          <Button
            icon={PlusIcon}
            onClick={onAddContact}
            ref={addContactButton}
            variant="primary"
          >
            {t("actionAddContact")}
          </Button>
        }
        description={emptyDescription}
        title={t("contactsEmptyListTitle", { name: list.name })}
      />
    );
  };

  return (
    <>
      <Toolbar>
        <ScrollableStatusTabs
          onValueChange={(value) => {
            const { status: _removed, ...rest } = withoutCursors(search);
            const nextStatus = STATUSES.find((status) => status === value);

            onSearch(
              nextStatus === undefined ? rest : { ...rest, status: nextStatus }
            );
          }}
          tabs={statusTabs}
          value={search.status ?? ALL_STATUSES}
        />
        <div className="max-sm:w-full xl:ml-auto">
          <EmailSearchInput
            ariaLabel={t("listDetailSearchAria", { name: list.name })}
            onApply={(emailQuery) => {
              const base = withoutCursors(search);

              if (emailQuery === undefined) {
                const { search: _removed, ...rest } = base;
                onSearch(rest);
              } else {
                onSearch({ ...base, search: emailQuery });
              }
            }}
            value={search.search}
          />
        </div>
      </Toolbar>

      <SelectionBar
        actions={
          <>
            <button
              className="mq-selbar-button"
              data-strong=""
              disabled={!canAddToList}
              onClick={() => onAddSelectedToList(selected)}
              ref={addToListButton}
              type="button"
            >
              {t("actionAddToList")}
            </button>
            <button
              className="mq-selbar-button"
              data-strong=""
              disabled={tags.length === 0}
              onClick={() => onTagContacts(selected)}
              ref={tagButton}
              type="button"
            >
              {t("actionTag")}
            </button>
            <button
              className="mq-selbar-button"
              disabled={tags.length === 0}
              onClick={() => onUntagContacts(selected)}
              ref={untagButton}
              type="button"
            >
              {t("actionUntag")}
            </button>
          </>
        }
        count={selected.length}
        label={t("contactsSelectedLabel")}
        onClear={() => {
          setRowSelection({});
          const selectAllAria = t("contactsSelectAllAria");

          const target = [
            ...document.querySelectorAll<HTMLElement>("[aria-label]"),
          ].find((el) => el.getAttribute("aria-label") === selectAllAria);

          target?.focus();
        }}
      />

      <TableRegion
        bordered
        busy={query.isPlaceholderData}
        footer={
          page.total === 0 ? undefined : (
            <CursorPager
              label={t("listDetailPagerLabel", { name: list.name })}
              loading={query.isPlaceholderData}
              next={page.next}
              onPage={(cursor) =>
                onSearch({
                  ...withoutCursors(search),
                  ...cursor,
                })
              }
              previous={page.previous}
              shown={page.contacts.length}
              start={page.start}
              total={page.total}
              totalCapped={page.totalCapped}
            />
          )
        }
        label={t("contactsTableOnListLabel", { name: list.name })}
      >
        {page.total === 0 ? (
          renderEmptyTable()
        ) : (
          <DataTable
            areas={AREAS}
            columnClassNames={COLUMN_CLASSES}
            isSelected={(id) => rowSelection[id] === true}
            label={t("contactsTableOnListLabel", { name: list.name })}
            table={table}
          />
        )}
      </TableRegion>
    </>
  );
};

const ListDetailHeaderActions = ({
  addContactButton,
  canExport,
  emptyStateOffersAdd,
  exportDisabled,
  list,
  moreActionsButton,
  onAddContact,
  onDelete,
  onExport,
  onRename,
}: {
  addContactButton: React.RefObject<HTMLButtonElement | null>;
  canExport: boolean;
  emptyStateOffersAdd: boolean;
  exportDisabled: boolean;
  list: List;
  moreActionsButton: React.RefObject<HTMLButtonElement | null>;
  onAddContact: () => void;
  onDelete: () => void;
  onExport: () => void;
  onRename: () => void;
}) => {
  const t = useT("audience");
  const toasts = useConfirmationToast();

  return (
    <>
      {emptyStateOffersAdd ? null : (
        <>
          <LinkButton
            href="/contacts/import"
            icon={FileArrowUpIcon}
            variant="secondary"
          >
            {t("actionImportCsv")}
          </LinkButton>
          <Button
            icon={PlusIcon}
            onClick={onAddContact}
            ref={addContactButton}
            variant="primary"
          >
            {t("actionAddContact")}
          </Button>
        </>
      )}
      <DropdownMenu>
        <DropdownMenu.Trigger
          className="mq-press inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-kumo-base text-kumo-strong shadow-xs ring ring-kumo-line hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint max-sm:flex-none"
          ref={moreActionsButton}
          render={
            <button aria-label={t("listDetailMoreActionsAria")} type="button" />
          }
        >
          <DotsThreeIcon aria-hidden="true" className="size-5" weight="bold" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" className="min-w-44 rounded-xl">
          <DropdownMenu.Item icon={PencilSimpleIcon} onClick={onRename}>
            {t("actionRenameList")}
          </DropdownMenu.Item>
          {list.signupFormUrl === null ? null : (
            <DropdownMenu.Item
              icon={CopyIcon}
              onClick={() => {
                if (list.signupFormUrl !== null) {
                  void copySignupLink(list.signupFormUrl, toasts);
                }
              }}
            >
              {t("actionCopySignupLink")}
            </DropdownMenu.Item>
          )}
          {canExport ? (
            <DropdownMenu.Item
              disabled={exportDisabled}
              icon={DownloadSimpleIcon}
              onClick={onExport}
            >
              {t("actionExportCsv")}
            </DropdownMenu.Item>
          ) : null}
          <DropdownMenu.Separator />
          <DropdownMenu.Item
            icon={TrashIcon}
            onClick={onDelete}
            variant="danger"
          >
            {t("actionDeleteList")}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu>
    </>
  );
};

const EMPTY_LISTS: readonly List[] = [];
const EMPTY_FIELDS: readonly ContactField[] = [];
const EMPTY_TAGS: readonly Tag[] = [];

const resolveLiveContact = (
  editingContact: Contact | undefined,
  page: Exclude<ContactPageResult, null>
) =>
  editingContact === undefined
    ? undefined
    : (page.contacts.find((candidate) => candidate.id === editingContact.id) ??
      editingContact);

interface RetryableQuery {
  readonly isError: boolean;
  readonly refetch: () => void;
}

const retryErroredQueries = (
  queries: readonly RetryableQuery[],
  pageQuery: { readonly refetch: () => void }
) => {
  for (const query of queries) {
    if (query.isError) {
      query.refetch();
    }
  }

  pageQuery.refetch();
};

const listHasAllData = (
  listQuery: ReturnType<typeof useList>,
  listsQuery: ReturnType<typeof useLists>,
  tagsQuery: ReturnType<typeof useTags>,
  customFieldsQuery: ReturnType<typeof useContactFields>,
  pageQuery: ReturnType<typeof useContactPage>
) =>
  listQuery.data !== undefined &&
  listsQuery.data !== undefined &&
  tagsQuery.data !== undefined &&
  customFieldsQuery.data !== undefined &&
  pageQuery.data !== undefined;

/**
 * Tabless List detail page: header with Rename/Copy/Delete actions, a compact
 * 2-cell Signup form + Double opt-in strip, segmented Subscription status tabs
 * with accurate counts, email search, and the paged Contacts table scoped to
 * this List.
 */
export const ListDetailPage = ({
  listId,
  onSearch,
  organization,
  search,
}: {
  listId: ListId;
  onSearch: (next: ListDetailSearch) => void;
  organization: Organization;
  search: ListDetailSearch;
}) => {
  const t = useT("audience");
  const { locale } = useI18n();
  const navigate = useNavigate();
  const listQuery = useList(organization.id, listId);
  const listsQuery = useLists(organization.id);
  const tagsQuery = useTags(organization.id);
  const customFieldsQuery = useContactFields(organization.id);

  const contactsSearch = useMemo(
    () => ({ ...search, listId }),
    [listId, search]
  );

  const pageQuery = useContactPage(organization.id, contactsSearch);

  const addingContact = useDialog();
  const addingToList = useDialog();
  const tagging = useDialog();
  const untagging = useDialog();
  const exporting = useDialog();
  const editingContactDialog = useDialog();
  const unsubscribingDialog = useDialog();
  const deletingContactDialog = useDialog();
  const renamingList = useDialog();
  const deletingList = useDialog();

  const { setOpen: setAddingToListOpen } = addingToList;
  const { setOpen: setDeletingContactOpen } = deletingContactDialog;
  const { setOpen: setEditingOpen } = editingContactDialog;
  const { setOpen: setUnsubscribingOpen } = unsubscribingDialog;

  const [addToListIds, setAddToListIds] = useState<readonly ContactId[]>([]);
  const [bulkTagIds, setBulkTagIds] = useState<readonly ContactId[]>([]);
  const [bulkUntagIds, setBulkUntagIds] = useState<readonly ContactId[]>([]);
  const [editingContact, setEditingContact] = useState<Contact | undefined>();

  const [unsubscribingTarget, setUnsubscribingTarget] = useState<
    | { readonly contact: Contact; readonly subscription: Subscription }
    | undefined
  >();

  const [deletingContact, setDeletingContact] = useState<Contact | undefined>();

  const addContactButton = useRef<HTMLButtonElement>(null);
  const addToListButton = useRef<HTMLButtonElement>(null);
  const tagButton = useRef<HTMLButtonElement>(null);
  const untagButton = useRef<HTMLButtonElement>(null);
  const addToListFinalFocusRef = useRef<HTMLElement | null>(null);
  const editTriggerRef = useRef<HTMLElement | null>(null);
  const unsubscribeTriggerRef = useRef<HTMLElement | null>(null);
  const deleteContactTriggerRef = useRef<HTMLElement | null>(null);
  const moreActionsButton = useRef<HTMLButtonElement>(null);

  const [shownSearch, setShownSearch] = useState(search);
  const searchKey = JSON.stringify(search);

  if (
    pageQuery.data !== undefined &&
    !pageQuery.isPlaceholderData &&
    JSON.stringify(shownSearch) !== searchKey
  ) {
    setShownSearch(search);
    addingToList.setOpen(false);
    tagging.setOpen(false);
    untagging.setOpen(false);
  }

  const startAddingSelectedToList = useCallback(
    (contactIds: readonly ContactId[]) => {
      addToListFinalFocusRef.current = addToListButton.current;
      setAddToListIds(contactIds);
      setAddingToListOpen(true);
    },
    [setAddingToListOpen]
  );

  const startAddingRowToList = useCallback(
    (contact: Contact, trigger: HTMLButtonElement | null) => {
      addToListFinalFocusRef.current = trigger;
      setAddToListIds([contact.id]);
      setAddingToListOpen(true);
    },
    [setAddingToListOpen]
  );

  const startTagging = (contactIds: readonly ContactId[]) => {
    setBulkTagIds(contactIds);
    tagging.setOpen(true);
  };

  const startUntagging = (contactIds: readonly ContactId[]) => {
    setBulkUntagIds(contactIds);
    untagging.setOpen(true);
  };

  const startEditingContact = useCallback(
    (contact: Contact, trigger: HTMLButtonElement | null) => {
      editTriggerRef.current = trigger;
      setEditingContact(contact);
      setEditingOpen(true);
    },
    [setEditingOpen]
  );

  const startUnsubscribingContact = useCallback(
    (
      contact: Contact,
      subscription: Subscription,
      trigger: HTMLButtonElement | null
    ) => {
      unsubscribeTriggerRef.current = trigger;
      setUnsubscribingTarget({ contact, subscription });
      setUnsubscribingOpen(true);
    },
    [setUnsubscribingOpen]
  );

  const startDeletingContact = useCallback(
    (contact: Contact, trigger: HTMLButtonElement | null) => {
      deleteContactTriggerRef.current = trigger;
      setDeletingContact(contact);
      setDeletingContactOpen(true);
    },
    [setDeletingContactOpen]
  );

  const queries = [
    listQuery,
    listsQuery,
    tagsQuery,
    customFieldsQuery,
    pageQuery,
  ] as const;

  if (queries.some(loadingFirstTime)) {
    return <PageAreaLoading label={t("listDetailLoading")} />;
  }

  if (listQuery.data === null || pageQuery.data === null) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <EmptyState
            actions={
              <LinkButton href="/lists" variant="secondary">
                {t("actionBackToLists")}
              </LinkButton>
            }
            description={t("listDetailMissingDesc")}
            headingLevel="h1"
            title={t("contactsMissingListTitle", {
              organization: organization.name,
            })}
          />
        </div>
      </PageFrame>
    );
  }

  const failed = queries.some(failedWithoutRealData);

  if (
    failed ||
    !listHasAllData(
      listQuery,
      listsQuery,
      tagsQuery,
      customFieldsQuery,
      pageQuery
    ) ||
    listQuery.data === undefined ||
    pageQuery.data === undefined
  ) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <LoadFailed
            headingLevel="h1"
            onRetry={() => {
              retryErroredQueries(
                [
                  {
                    isError: listQuery.isError,
                    refetch: () => {
                      listQuery.refetch();
                    },
                  },
                  {
                    isError: listsQuery.isError,
                    refetch: () => {
                      listsQuery.refetch();
                    },
                  },
                  {
                    isError: tagsQuery.isError,
                    refetch: () => {
                      tagsQuery.refetch();
                    },
                  },
                  {
                    isError: customFieldsQuery.isError,
                    refetch: () => {
                      customFieldsQuery.refetch();
                    },
                  },
                ],
                {
                  refetch: () => {
                    pageQuery.refetch();
                  },
                }
              );
            }}
            retrying={queries.some((query) => query.isFetching)}
            title={t("listDetailLoadFailed")}
          />
        </div>
      </PageFrame>
    );
  }

  const list = listQuery.data;
  const loadedLists = listsQuery.data ?? EMPTY_LISTS;
  const loadedTags = tagsQuery.data ?? EMPTY_TAGS;
  const loadedCustomFields = customFieldsQuery.data ?? EMPTY_FIELDS;
  const loadedPage = pageQuery.data;
  const totalCount = totalOf(list);
  const shownExportSearch = { ...shownSearch, listId: list.id };
  const liveEditingContact = resolveLiveContact(editingContact, loadedPage);

  const emptyStateOffersAdd =
    totalCount === 0 && loadedPage.total === 0 && !hasActiveFilter(shownSearch);

  return (
    <PageFrame>
      <PageHeader
        actions={
          <ListDetailHeaderActions
            addContactButton={addContactButton}
            canExport={loadedPage.total > 0}
            emptyStateOffersAdd={emptyStateOffersAdd}
            exportDisabled={pageQuery.isPlaceholderData}
            list={list}
            moreActionsButton={moreActionsButton}
            onAddContact={() => addingContact.setOpen(true)}
            onDelete={() => deletingList.setOpen(true)}
            onExport={() => {
              if (!pageQuery.isPlaceholderData) {
                exporting.setOpen(true);
              }
            }}
            onRename={() => renamingList.setOpen(true)}
          />
        }
        crumbs={[{ href: "/lists", label: t("listsTitle") }]}
        description={t("listDetailCreatedDesc", {
          date: formatDay(list.createdAt, locale),
        })}
        title={list.name}
        titleDetail={
          totalCount === 0 ? undefined : formatCount(totalCount, locale)
        }
        titleRunsToActions
      />

      <ListIntakeStrip list={list} />

      <ListDetailContactsSection
        addContactButton={addContactButton}
        addToListButton={addToListButton}
        list={list}
        lists={loadedLists}
        onAddContact={() => addingContact.setOpen(true)}
        onAddRowToList={startAddingRowToList}
        onAddSelectedToList={startAddingSelectedToList}
        onDeleteContact={startDeletingContact}
        onEditContact={startEditingContact}
        onSearch={onSearch}
        onTagContacts={startTagging}
        onUnsubscribeContact={startUnsubscribingContact}
        onUntagContacts={startUntagging}
        page={loadedPage}
        query={pageQuery}
        search={search}
        shownSearch={shownSearch}
        shownSearchKey={JSON.stringify(shownSearch)}
        tagButton={tagButton}
        tags={loadedTags}
        untagButton={untagButton}
      />

      <AddContactDialog
        customFields={loadedCustomFields}
        finalFocus={addContactButton}
        key={addingContact.key}
        lists={loadedLists}
        onExited={addingContact.handleExited}
        onOpenChange={addingContact.handleOpenChange}
        open={addingContact.open}
        organization={organization}
        preselected={[list.id]}
      />

      <AddToListDialog
        contactIds={addToListIds}
        finalFocus={addToListFinalFocusRef}
        key={addingToList.key}
        lists={loadedLists}
        onExited={() => {
          addingToList.handleExited();
          setAddToListIds([]);
        }}
        onOpenChange={addingToList.handleOpenChange}
        open={addingToList.open}
        organization={organization}
      />

      <BulkTagsDialog
        contactIds={bulkTagIds}
        finalFocus={tagButton}
        key={tagging.key}
        mode="attach"
        onExited={() => {
          tagging.handleExited();
          setBulkTagIds([]);
        }}
        onOpenChange={tagging.handleOpenChange}
        open={tagging.open}
        organization={organization}
        tags={loadedTags}
      />

      <BulkTagsDialog
        contactIds={bulkUntagIds}
        finalFocus={untagButton}
        key={untagging.key}
        mode="detach"
        onExited={() => {
          untagging.handleExited();
          setBulkUntagIds([]);
        }}
        onOpenChange={untagging.handleOpenChange}
        open={untagging.open}
        organization={organization}
        tags={loadedTags}
      />

      <ExportContactsDialog
        count={loadedPage.total}
        customFields={loadedCustomFields}
        finalFocus={moreActionsButton}
        key={exporting.key}
        list={list}
        onExited={exporting.handleExited}
        onOpenChange={exporting.handleOpenChange}
        open={exporting.open}
        organization={organization}
        search={shownExportSearch}
        stale={pageQuery.isPlaceholderData}
        totalCapped={loadedPage.totalCapped}
      />

      <EditContactDialog
        contact={liveEditingContact}
        customFields={loadedCustomFields}
        finalFocus={editTriggerRef}
        key={editingContactDialog.key}
        onExited={() => {
          editingContactDialog.handleExited();
          setEditingContact(undefined);
        }}
        onOpenChange={editingContactDialog.handleOpenChange}
        open={editingContactDialog.open}
        organization={organization}
        tags={loadedTags}
      />

      <UnsubscribeContactDialog
        contact={unsubscribingTarget?.contact}
        finalFocus={unsubscribeTriggerRef}
        key={unsubscribingDialog.key}
        onExited={() => {
          unsubscribingDialog.handleExited();
          setUnsubscribingTarget(undefined);
        }}
        onOpenChange={unsubscribingDialog.handleOpenChange}
        open={unsubscribingDialog.open}
        organization={organization}
        subscription={unsubscribingTarget?.subscription}
      />

      <DeleteContactDialog
        contact={deletingContact}
        finalFocus={deleteContactTriggerRef}
        key={deletingContactDialog.key}
        onExited={() => {
          deletingContactDialog.handleExited();
          setDeletingContact(undefined);
        }}
        onOpenChange={deletingContactDialog.handleOpenChange}
        open={deletingContactDialog.open}
        organization={organization}
      />

      <RenameListDialog
        finalFocus={moreActionsButton}
        key={renamingList.key}
        list={list}
        onExited={renamingList.handleExited}
        onOpenChange={renamingList.handleOpenChange}
        open={renamingList.open}
        organization={organization}
      />

      <DeleteListDialog
        finalFocus={moreActionsButton}
        key={deletingList.key}
        list={list}
        onDeleted={() => {
          void navigate({ to: "/lists" });
        }}
        onExited={deletingList.handleExited}
        onOpenChange={deletingList.handleOpenChange}
        open={deletingList.open}
        organization={organization}
      />
    </PageFrame>
  );
};
