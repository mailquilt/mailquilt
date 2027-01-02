import { Button, Checkbox, DropdownMenu, LinkButton } from "@cloudflare/kumo";
import type {
  Contact,
  ContactField,
  ContactId,
  ContactPage,
  List,
  ListId,
  Organization,
  SubscriptionStatus,
  Tag,
  TagId,
} from "@repo/domain";
import { Link } from "@tanstack/react-router";
import {
  createColumnHelper,
  rowSelectionFeature,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import type { RowSelectionState } from "@tanstack/react-table";
import { Array as Arr } from "effect";
import type { DateTime } from "effect";
import { useCallback, useMemo, useRef, useState } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../../api.ts";
import { useI18n, useT } from "../../i18n/i18n-context.tsx";
import type {
  NamespaceTranslator,
  PlainMessageKey,
} from "../../i18n/namespaces.ts";
import {
  DotsThreeIcon,
  DownloadSimpleIcon,
  FieldEditIcon,
  FileArrowUpIcon,
  PlusIcon,
  XIcon,
} from "../../icons/icons.tsx";
import { useDialog } from "../../layout/action-dialog.tsx";
import { Breakable } from "../../layout/breakable.tsx";
import { CursorPager } from "../../layout/cursor-pager.tsx";
import { EmptyState, LoadFailed } from "../../layout/empty-state.tsx";
import { PageAreaLoading } from "../../layout/page-states.tsx";
import { SearchablePicker } from "../../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../../layout/searchable-picker.tsx";
import { TablePage } from "../../layout/table-page.tsx";
import {
  SelectionBar,
  TableRegion,
  Toolbar,
} from "../../layout/table-region.tsx";
import {
  useContactFields,
  useContactPage,
  useLists,
  useTags,
} from "../audience-api.ts";
import type { ContactPageResult, InvalidFieldFilter } from "../audience-api.ts";
import { DataTable } from "../data-table.tsx";
import type { StackedArea } from "../data-table.tsx";
import { EmailSearchInput } from "../email-search-input.tsx";
import { formatCappedCount, formatCount, formatDay } from "../format.ts";
import { LabeledSelect } from "../labeled-select.tsx";
import { AddToListDialog } from "../lists/add-to-list-dialog.tsx";
import {
  ContactStatusBadges,
  ListChip,
  SubscriptionStatusLabel,
  subscriptionStatusLabel,
} from "../subscription-status.tsx";
import { BulkTagsDialog } from "../tags/bulk-tags-dialog.tsx";
import { AddContactDialog } from "./add-contact-dialog.tsx";
import { ContactQuickInspectDrawer } from "./contact-quick-inspect-drawer.tsx";
import { ContactRowMenu } from "./contact-row-menu.tsx";
import { withoutInspect } from "./contact-search.ts";
import type { ContactSearch } from "./contact-search.ts";
import { DeleteContactDialog } from "./delete-contact-dialog.tsx";
import { EditContactDialog } from "./edit-contact-dialog.tsx";
import { ExportContactsDialog } from "./export-contacts-dialog.tsx";
import {
  FieldFilterDialog,
  formatFieldFilterChip,
} from "./field-filter-dialog.tsx";

const ALL_CONTACTS = "all";

const ALL_STATUSES = "all";

const STATUSES: readonly SubscriptionStatus[] = [
  "subscribed",
  "pending",
  "unsubscribed",
];

interface ContactTableRow {
  readonly canAddToList: boolean;
  readonly contact: Contact;
  readonly listId: ListId | undefined;
  readonly listNames: ReadonlyMap<ListId, string>;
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
  readonly handleInspect: (
    contactId: ContactId,
    trigger: HTMLElement | null
  ) => void;
  readonly setEmailNode: (
    contactId: ContactId,
    node: HTMLAnchorElement | null
  ) => void;
}

const features = tableFeatures({ rowSelectionFeature });

const helper = createColumnHelper<typeof features, ContactTableRow>();

const totalOf = (list: List) =>
  list.subscriptions.subscribed +
  list.subscriptions.pending +
  list.subscriptions.unsubscribed;

const hasActiveFilter = (search: ContactSearch) =>
  search.listId !== undefined ||
  search.tagId !== undefined ||
  search.status !== undefined ||
  search.search !== undefined ||
  search.fieldKey !== undefined;

const withoutCursors = (next: ContactSearch) => {
  const { after: _a, before: _b, inspect: _i, ...rest } = next;

  return rest satisfies ContactSearch;
};

const INTERACTIVE_ROW_TARGET_SELECTOR =
  'a, button, input, label, select, textarea, [role="checkbox"], [role="button"], [role="menuitem"]';

const COLUMN_CLASSES = {
  actions: "w-10 text-right",
  added: "whitespace-nowrap sm:max-md:hidden",
  email:
    "max-w-[26rem] truncate whitespace-nowrap max-sm:max-w-none max-sm:overflow-visible max-sm:whitespace-normal max-sm:break-words sm:max-xl:max-w-[16rem]",
  joined: "whitespace-nowrap",
  lists: "whitespace-nowrap",
  select: "w-9",
  status: "whitespace-nowrap",
};

const AREAS = {
  actions: "action",
  added: "side",
  email: "main",
  joined: "side",
  lists: "sub",
  select: "check",
  status: "sub",
} satisfies Record<string, StackedArea>;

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

const selectColumn = helper.display({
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
});

const emailColumn = helper.accessor((row) => row.contact.email, {
  cell: ({ getValue, row }) => {
    const email = getValue();
    const contactId = row.original.contact.id;

    return (
      <Link
        aria-label={email}
        className="inline-flex min-h-6 max-w-full items-center rounded-xs font-medium text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
        onClick={(event) => {
          if (
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey ||
            event.button !== 0
          ) {
            return;
          }

          event.preventDefault();
          row.original.handleInspect(contactId, event.currentTarget);
        }}
        params={{ contactId }}
        ref={(node) => {
          row.original.setEmailNode(contactId, node);
        }}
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
});

const QuietDateCell = ({ date }: { readonly date: DateTime.Utc }) => {
  const { locale } = useI18n();

  return (
    <span className="text-sm text-kumo-subtle tabular-nums">
      {formatDay(date, locale)}
    </span>
  );
};

const ContactListsCell = ({
  contact,
  listNames,
  subscriptions,
}: {
  readonly contact: Contact;
  readonly listNames: ReadonlyMap<ListId, string>;
  readonly subscriptions: Contact["subscriptions"];
}) => {
  const t = useT("audience");

  const nameOf = (listId: ListId) =>
    listNames.get(listId) ?? t("contactsListFallback");

  if (subscriptions.length === 0) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <span className="text-sm text-kumo-subtle">{t("contactsNoLists")}</span>
        <ContactStatusBadges contact={contact} />
      </span>
    );
  }

  const moreThan = (shown: number) => subscriptions.length - shown;

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className="sr-only">
        {subscriptions
          .map(
            (subscription) =>
              `${nameOf(subscription.listId)}, ${subscriptionStatusLabel(t, subscription.status).toLowerCase()}`
          )
          .join("; ")}
      </span>
      <span
        aria-hidden="true"
        className="flex min-w-0 items-center gap-1.5"
        title={subscriptions
          .map((subscription) => nameOf(subscription.listId))
          .join(", ")}
      >
        {subscriptions.slice(0, 2).map((subscription, index) => (
          <span
            className={
              index === 0
                ? "inline-flex min-w-0"
                : "inline-flex min-w-0 max-xl:hidden"
            }
            key={subscription.listId}
          >
            <ListChip
              name={nameOf(subscription.listId)}
              status={subscription.status}
            />
          </span>
        ))}
        {moreThan(1) > 0 ? (
          <span className="text-sm text-kumo-subtle xl:hidden">
            +{moreThan(1)}
          </span>
        ) : null}
        {moreThan(2) > 0 ? (
          <span className="text-sm text-kumo-subtle max-xl:hidden">
            +{moreThan(2)}
          </span>
        ) : null}
      </span>
      <ContactStatusBadges contact={contact} />
    </span>
  );
};

const rowActionColumn = helper.display({
  cell: ({ row }) => (
    <ContactRowMenu
      canAddToList={row.original.canAddToList}
      contact={row.original.contact}
      onAddToList={row.original.handleAddToList}
      onDelete={row.original.handleDelete}
      onEdit={row.original.handleEdit}
    />
  ),
  header: () => <SrColumnHeaderLabel messageKey="colActions" />,
  id: "actions",
});

// WARNING: TanStack renders each cell as a component, so column arrays stay module-level and list names/callbacks ride on row data so refetches never remount an open row DropdownMenu.
const ALL_CONTACTS_COLUMNS = helper.columns([
  selectColumn,
  emailColumn,
  helper.accessor((row) => row.contact.subscriptions, {
    cell: ({ getValue, row }) => (
      <ContactListsCell
        contact={row.original.contact}
        listNames={row.original.listNames}
        subscriptions={getValue()}
      />
    ),
    header: () => <ColumnHeaderLabel messageKey="colLists" />,
    id: "lists",
  }),
  helper.accessor((row) => row.contact.createdAt, {
    cell: ({ getValue }) => <QuietDateCell date={getValue()} />,
    header: () => <ColumnHeaderLabel messageKey="colAdded" />,
    id: "added",
  }),
  rowActionColumn,
]);

const LIST_CONTACTS_COLUMNS = helper.columns([
  selectColumn,
  emailColumn,
  helper.display({
    cell: ({ row }) => {
      const subscription = row.original.contact.subscriptions.find(
        (s) => s.listId === row.original.listId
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
        (s) => s.listId === row.original.listId
      );

      return subscription === undefined ? null : (
        <QuietDateCell date={subscription.createdAt} />
      );
    },
    header: () => <ColumnHeaderLabel messageKey="colJoinedList" />,
    id: "joined",
  }),
  rowActionColumn,
]);

const ListFilter = ({
  list,
  lists,
  onChange,
  totalContacts,
  totalContactsCapped,
}: {
  list: List | undefined;
  lists: readonly List[];
  onChange: (listId: string) => void;
  totalContacts: number | undefined;
  totalContactsCapped?: boolean | undefined;
}) => {
  const t = useT("audience");
  const { locale } = useI18n();

  const options = useMemo<readonly SearchablePickerOption[]>(
    () =>
      lists.map((candidate) => ({
        detail: formatCount(totalOf(candidate), locale),
        id: candidate.id,
        label: candidate.name,
      })),
    [lists, locale]
  );

  return (
    <SearchablePicker
      activeHighlight={list !== undefined}
      align="start"
      clearOption={{
        detail:
          totalContacts === undefined
            ? undefined
            : formatCappedCount(totalContacts, totalContactsCapped, locale),
        label: t("contactsFilterAllContacts"),
      }}
      emptyMessage={
        lists.length === 0
          ? t("contactsFilterListNoneYet")
          : t("contactsFilterListNoMatches")
      }
      itemPlural="lists"
      itemSingular="list"
      label={t("contactsFilterListLabel")}
      mode="single"
      onClear={() => onChange(ALL_CONTACTS)}
      onSelect={(id) => onChange(id)}
      options={options}
      searchPlaceholder={t("contactsFilterListSearch")}
      triggerClassName="min-w-0 max-sm:w-full sm:w-auto sm:max-w-80"
      triggerPrefix={t("contactsFilterListLabel")}
      triggerValue={list?.name ?? t("contactsFilterAllContacts")}
      value={list?.id}
    />
  );
};

const TagFilter = ({
  onChange,
  tag,
  tags,
}: {
  onChange: (tagId: TagId | undefined) => void;
  tag: Tag | undefined;
  tags: readonly Tag[];
}) => {
  const t = useT("audience");
  const { locale } = useI18n();

  const options = useMemo<readonly SearchablePickerOption[]>(
    () =>
      tags.map((candidate) => ({
        detail: formatCount(candidate.contactCount, locale),
        id: candidate.id,
        label: candidate.name,
      })),
    [locale, tags]
  );

  return (
    <SearchablePicker
      activeHighlight={tag !== undefined}
      align="start"
      clearOption={{ label: t("contactsFilterAllTags") }}
      emptyMessage={
        tags.length === 0
          ? t("contactsFilterTagNoneYet")
          : t("contactsFilterTagNoMatches")
      }
      itemPlural="tags"
      itemSingular="tag"
      label={t("contactsFilterTagLabel")}
      mode="single"
      onClear={() => onChange(undefined)}
      onSelect={(id) => {
        const matched = tags.find((candidate) => candidate.id === id);

        if (matched !== undefined) {
          onChange(matched.id);
        }
      }}
      options={options}
      searchPlaceholder={t("contactsFilterTagSearch")}
      triggerClassName="min-w-0 max-sm:w-full sm:w-auto sm:max-w-72"
      triggerPrefix={t("contactsFilterTagLabel")}
      triggerValue={tag?.name ?? t("contactsFilterAllTags")}
      value={tag?.id}
    />
  );
};

const StatusFilter = ({
  list,
  onChange,
  status,
}: {
  list: List;
  onChange: (status: string) => void;
  status: SubscriptionStatus | undefined;
}) => {
  const t = useT("audience");
  const { locale } = useI18n();

  return (
    <LabeledSelect
      aria-label={t("contactsFilterStatusAria", { name: list.name })}
      className="max-sm:w-full sm:min-w-44"
      onValueChange={(value) => onChange(String(value))}
      renderValue={() => (
        <span>
          <span className="text-kumo-subtle">
            {t("contactsFilterStatusPrefix")}{" "}
          </span>
          {status === undefined
            ? t("contactsFilterAll")
            : subscriptionStatusLabel(t, status)}
        </span>
      )}
      value={status ?? ALL_STATUSES}
    >
      <LabeledSelect.Option
        className="mq-count-option *:first:flex-1"
        value={ALL_STATUSES}
      >
        <span className="flex w-full justify-between gap-6">
          {t("contactsFilterAll")}
          <span className="text-kumo-subtle tabular-nums">
            {formatCount(totalOf(list), locale)}
          </span>
        </span>
      </LabeledSelect.Option>
      {STATUSES.map((candidate) => (
        <LabeledSelect.Option
          className="mq-count-option *:first:flex-1"
          key={candidate}
          value={candidate}
        >
          <span className="flex w-full justify-between gap-6">
            <SubscriptionStatusLabel status={candidate} />
            <span className="text-kumo-subtle tabular-nums">
              {formatCount(list.subscriptions[candidate], locale)}
            </span>
          </span>
        </LabeledSelect.Option>
      ))}
    </LabeledSelect>
  );
};

const NoContacts = ({
  addButton,
  invalidFieldFilter,
  list,
  onAdd,
  onClearFieldFilter,
  onClearFilters,
  onShowAll,
  search,
  status,
}: {
  addButton: React.RefObject<HTMLButtonElement | null>;
  invalidFieldFilter: InvalidFieldFilter | undefined;
  list: List | undefined;
  onAdd: () => void;
  onClearFieldFilter: () => void;
  onClearFilters: () => void;
  onShowAll: () => void;
  search: ContactSearch;
  status: SubscriptionStatus | undefined;
}) => {
  const t = useT("audience");

  const add = (
    <Button icon={PlusIcon} onClick={onAdd} ref={addButton} variant="primary">
      {t("actionAddContact")}
    </Button>
  );

  if (invalidFieldFilter !== undefined) {
    const isNotFound = invalidFieldFilter.kind === "not-found";

    return (
      <EmptyState
        actions={
          <Button onClick={onClearFieldFilter} variant="secondary">
            {t("actionClearFieldFilter")}
          </Button>
        }
        description={
          isNotFound
            ? t("contactsEmptyMissingFieldDesc")
            : (invalidFieldFilter.detail ?? t("contactsEmptyInvalidFieldDesc"))
        }
        title={
          isNotFound
            ? t("contactsEmptyMissingFieldTitle")
            : t("contactsEmptyInvalidFieldTitle")
        }
      />
    );
  }

  if (
    search.search !== undefined ||
    search.fieldKey !== undefined ||
    search.tagId !== undefined
  ) {
    return (
      <EmptyState
        actions={
          <Button onClick={onClearFilters} variant="secondary">
            {t("actionClearFilters")}
          </Button>
        }
        description={
          search.tagId === undefined
            ? t("contactsEmptyMatchSearchDesc")
            : t("contactsEmptyMatchAllDesc")
        }
        title={t("contactsEmptyMatchTitle")}
      />
    );
  }

  if (list === undefined) {
    return (
      <EmptyState
        actions={
          <>
            {add}
            <LinkButton
              href="/contacts/import"
              icon={FileArrowUpIcon}
              variant="secondary"
            >
              {t("actionImportCsv")}
            </LinkButton>
          </>
        }
        description={t("contactsEmptyAllDesc")}
        title={t("contactsEmptyAllTitle")}
      />
    );
  }

  if (status === undefined) {
    return (
      <EmptyState
        actions={
          <>
            {add}
            <Button onClick={onShowAll} variant="secondary">
              {t("actionShowAllContacts")}
            </Button>
          </>
        }
        description={t("contactsEmptyListDesc")}
        title={t("contactsEmptyListTitle", { name: list.name })}
      />
    );
  }

  const statusText = subscriptionStatusLabel(t, status).toLowerCase();

  return (
    <EmptyState
      actions={
        <Button onClick={onShowAll} variant="secondary">
          {t("actionShowEveryoneOnList", { name: list.name })}
        </Button>
      }
      description={t("contactsEmptyStatusDesc", {
        name: list.name,
        status: statusText,
      })}
      title={t("contactsEmptyStatusTitle", { status: statusText })}
    />
  );
};

const ContactsTable = ({
  addContactButton,
  addToListButton,
  customFields,
  filterFieldButton,
  inspectedContactId,
  list,
  lists,
  onAddContact,
  onAddRowToList,
  onAddToList,
  onDeleteContact,
  onEditContact,
  onFilterField,
  onInspectContact,
  onRowEmailNode,
  onSearch,
  onTagContacts,
  onUntagContacts,
  page,
  query,
  search,
  shownList,
  shownSearch,
  shownSearchKey,
  tag,
  tagButton,
  tags,
  totalContacts,
  totalContactsCapped,
  untagButton,
}: {
  addContactButton: React.RefObject<HTMLButtonElement | null>;
  addToListButton: React.RefObject<HTMLButtonElement | null>;
  customFields: readonly ContactField[];
  filterFieldButton: React.RefObject<HTMLButtonElement | null>;
  inspectedContactId: ContactId | undefined;
  list: List | undefined;
  lists: readonly List[];
  onAddContact: () => void;
  onAddRowToList: (contact: Contact, trigger: HTMLButtonElement | null) => void;
  onAddToList: (contactIds: readonly ContactId[]) => void;
  onDeleteContact: (
    contact: Contact,
    trigger: HTMLButtonElement | null
  ) => void;
  onEditContact: (contact: Contact, trigger: HTMLButtonElement | null) => void;
  onFilterField: () => void;
  onInspectContact: (contactId: ContactId, trigger: HTMLElement | null) => void;
  onRowEmailNode: (
    contactId: ContactId,
    node: HTMLAnchorElement | null
  ) => void;
  onSearch: (
    search: ContactSearch,
    options?: { readonly replace?: boolean }
  ) => void;
  onTagContacts: (contactIds: readonly ContactId[]) => void;
  onUntagContacts: (contactIds: readonly ContactId[]) => void;
  page: Exclude<ContactPageResult, null>;
  query: ReturnType<typeof useContactPage>;
  search: ContactSearch;
  shownList: List | undefined;
  shownSearch: ContactSearch;
  shownSearchKey: string;
  tag: Tag | undefined;
  tagButton: React.RefObject<HTMLButtonElement | null>;
  tags: readonly Tag[];
  totalContacts: number | undefined;
  totalContactsCapped?: boolean | undefined;
  untagButton: React.RefObject<HTMLButtonElement | null>;
}) => {
  const t = useT("audience");
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [selectionFor, setSelectionFor] = useState(shownSearchKey);

  if (selectionFor !== shownSearchKey) {
    setSelectionFor(shownSearchKey);
    setRowSelection({});
  }

  const listNames = useMemo(
    () => new Map(lists.map((candidate) => [candidate.id, candidate.name])),
    [lists]
  );

  const canAddToList = lists.length > 0;

  const rows = useMemo<readonly ContactTableRow[]>(
    () =>
      page.contacts.map((contact) => ({
        canAddToList,
        contact,
        handleAddToList: onAddRowToList,
        handleDelete: onDeleteContact,
        handleEdit: onEditContact,
        handleInspect: onInspectContact,
        listId: shownList?.id,
        listNames,
        setEmailNode: onRowEmailNode,
      })),
    [
      canAddToList,
      listNames,
      onAddRowToList,
      onDeleteContact,
      onEditContact,
      onInspectContact,
      onRowEmailNode,
      page.contacts,
      shownList?.id,
    ]
  );

  const table = useTable({
    columns:
      shownList === undefined ? ALL_CONTACTS_COLUMNS : LIST_CONTACTS_COLUMNS,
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

  const fieldFilterChipLabel =
    search.fieldKey === undefined
      ? undefined
      : formatFieldFilterChip(
          customFields,
          search.fieldKey,
          search.fieldOp,
          search.fieldValue
        );

  const filters = (
    <>
      <EmailSearchInput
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
      <ListFilter
        list={list}
        lists={lists}
        totalContacts={totalContacts}
        totalContactsCapped={totalContactsCapped}
        onChange={(value) => {
          const { listId: _l, status: _s, ...rest } = withoutCursors(search);

          onSearch(
            value === ALL_CONTACTS
              ? rest
              : { ...rest, listId: lists.find((l) => l.id === value)?.id }
          );
        }}
      />
      <TagFilter
        onChange={(tagId) => {
          const { tagId: _t, ...rest } = withoutCursors(search);

          onSearch(tagId === undefined ? rest : { ...rest, tagId });
        }}
        tag={tag}
        tags={tags}
      />
      {list === undefined ? null : (
        <StatusFilter
          list={list}
          onChange={(value) => {
            const { status: _s, ...rest } = withoutCursors(search);
            const nextStatus = STATUSES.find((status) => status === value);

            onSearch(
              nextStatus === undefined
                ? { ...rest, listId: list.id }
                : { ...rest, listId: list.id, status: nextStatus }
            );
          }}
          status={search.status}
        />
      )}
      {fieldFilterChipLabel === undefined ? null : (
        <span className="inline-flex min-h-9 max-w-full min-w-0 items-center gap-1.5 rounded-lg bg-kumo-elevated py-1 pr-1.5 pl-3 text-base text-kumo-strong ring ring-kumo-line max-sm:justify-between">
          <span className="min-w-0 truncate" title={fieldFilterChipLabel}>
            {fieldFilterChipLabel}
          </span>
          <button
            aria-label={t("contactsFilterRemoveFieldAria")}
            className="mq-press inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
            onClick={() => {
              const {
                fieldKey: _fk,
                fieldOp: _fo,
                fieldValue: _fv,
                ...rest
              } = withoutCursors(search);

              onSearch(rest);

              if (filterFieldButton.current === null) {
                const searchAria = t("emailSearchAria");

                const target = [
                  ...document.querySelectorAll<HTMLElement>("[aria-label]"),
                ].find((el) => el.getAttribute("aria-label") === searchAria);

                target?.focus();
              } else {
                filterFieldButton.current.focus();
              }
            }}
            type="button"
          >
            <XIcon aria-hidden="true" className="size-3.5" />
          </button>
        </span>
      )}
      {customFields.length === 0 ? null : (
        <button
          className="mq-press inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-base text-kumo-subtle ring ring-(--mq-control-border) hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
          onClick={onFilterField}
          ref={filterFieldButton}
          type="button"
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          {t("actionFilterByField")}
        </button>
      )}
    </>
  );

  const showAll = () =>
    onSearch(search.status === undefined ? {} : { listId: list?.id });

  const clearFieldFilter = () => {
    const {
      fieldKey: _fk,
      fieldOp: _fo,
      fieldValue: _fv,
      ...rest
    } = withoutCursors(search);

    onSearch(rest);
  };

  const clearFilters = () => onSearch({});

  return (
    <>
      {page.total === 0 && !hasActiveFilter(shownSearch) ? null : (
        <Toolbar>{filters}</Toolbar>
      )}
      <SelectionBar
        actions={
          <>
            <button
              className="mq-selbar-button"
              data-strong=""
              disabled={lists.length === 0}
              onClick={() => onAddToList(selected)}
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
              label={t("contactsPagerLabel")}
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
        label={t("contactsTitle")}
      >
        {page.total === 0 ? (
          <NoContacts
            addButton={addContactButton}
            invalidFieldFilter={page.invalidFieldFilter}
            list={shownList}
            onAdd={onAddContact}
            onClearFieldFilter={clearFieldFilter}
            onClearFilters={clearFilters}
            onShowAll={showAll}
            search={shownSearch}
            status={shownSearch.status}
          />
        ) : (
          <DataTable
            areas={AREAS}
            columnClassNames={COLUMN_CLASSES}
            isSelected={(id) =>
              rowSelection[id] === true || inspectedContactId === id
            }
            label={
              shownList === undefined
                ? t("contactsTitle")
                : t("contactsTableOnListLabel", { name: shownList.name })
            }
            onRowClick={(rowId, event) => {
              if (
                event.defaultPrevented ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey ||
                event.button !== 0 ||
                (window.getSelection()?.toString() ?? "") !== ""
              ) {
                return;
              }

              const { target } = event;

              if (
                !(target instanceof Node) ||
                !event.currentTarget.contains(target)
              ) {
                return;
              }

              if (
                target instanceof Element &&
                target.closest(INTERACTIVE_ROW_TARGET_SELECTOR) !== null
              ) {
                return;
              }

              const matched = page.contacts.find(
                (candidate) => candidate.id === rowId
              );

              if (matched !== undefined) {
                onInspectContact(matched.id, null);
              }
            }}
            table={table}
          />
        )}
      </TableRegion>
    </>
  );
};

const headerAddsContact = (
  lists: readonly List[] | undefined,
  page: ContactPage | null | undefined,
  search: ContactSearch
) => {
  if (lists === undefined || page === undefined || page === null) {
    return false;
  }

  const emptyStateOffersAdd =
    page.total === 0 &&
    search.status === undefined &&
    search.tagId === undefined &&
    search.search === undefined &&
    search.fieldKey === undefined;

  return !emptyStateOffersAdd;
};

const countOf = (
  lists: readonly List[] | undefined,
  page: ContactPage | null | undefined,
  shownList: List | undefined,
  shownSearch: ContactSearch,
  t: NamespaceTranslator<"audience">,
  locale: ReturnType<typeof useI18n>["locale"]
) => {
  if (lists === undefined || page === undefined || page === null) {
    return;
  }

  const filtered =
    shownSearch.search !== undefined ||
    shownSearch.fieldKey !== undefined ||
    shownSearch.tagId !== undefined;

  const usesPageTotal = shownList === undefined || filtered;
  const count = usesPageTotal ? page.total : totalOf(shownList);

  if (count === 0) {
    return;
  }

  return usesPageTotal
    ? formatCappedCount(count, page.totalCapped, locale)
    : t("contactsCountOnList", { count: formatCount(count, locale) });
};

const ContactsHeaderActions = ({
  addContactButton,
  exportButton,
  isPlaceholderData,
  lists,
  onAddContact,
  onExport,
  page,
  shownSearch,
}: {
  addContactButton: React.RefObject<HTMLButtonElement | null>;
  exportButton: React.RefObject<HTMLButtonElement | null>;
  isPlaceholderData: boolean;
  lists: readonly List[];
  onAddContact: () => void;
  onExport: () => void;
  page: Exclude<ContactPageResult, null>;
  shownSearch: ContactSearch;
}) => {
  const t = useT("audience");
  const showsPrimaryActions = headerAddsContact(lists, page, shownSearch);

  if (!showsPrimaryActions && page.total === 0) {
    return (
      <LinkButton href="/contacts/fields" variant="secondary">
        {t("contactsCustomFields")}
      </LinkButton>
    );
  }

  return (
    <>
      {showsPrimaryActions ? (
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
      ) : null}
      <DropdownMenu>
        <DropdownMenu.Trigger
          className="mq-press inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-kumo-base text-kumo-strong shadow-xs ring ring-kumo-line hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint max-sm:flex-none"
          ref={exportButton}
          render={
            <button aria-label={t("contactsMoreActionsAria")} type="button" />
          }
        >
          <DotsThreeIcon aria-hidden="true" className="size-5" weight="bold" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" className="min-w-44 rounded-xl">
          <DropdownMenu.Item href="/contacts/fields" icon={FieldEditIcon}>
            {t("contactsCustomFields")}
          </DropdownMenu.Item>
          {page.total > 0 ? (
            <DropdownMenu.Item
              disabled={isPlaceholderData}
              icon={DownloadSimpleIcon}
              onClick={onExport}
            >
              {t("actionExportCsv")}
            </DropdownMenu.Item>
          ) : null}
        </DropdownMenu.Content>
      </DropdownMenu>
    </>
  );
};

const ContactsBody = ({
  addContactButton,
  addToListButton,
  customFields,
  failed,
  filterFieldButton,
  inspectedContactId,
  list,
  lists,
  onAddContact,
  onAddRowToList,
  onAddToList,
  onDeleteContact,
  onEditContact,
  onFilterField,
  onInspectContact,
  onRetry,
  onRowEmailNode,
  onSearch,
  onTagContacts,
  onUntagContacts,
  organization,
  page,
  retrying,
  search,
  shownList,
  shownSearch,
  tag,
  tagButton,
  tags,
  totalContacts,
  totalContactsCapped,
  untagButton,
}: {
  addContactButton: React.RefObject<HTMLButtonElement | null>;
  addToListButton: React.RefObject<HTMLButtonElement | null>;
  customFields: readonly ContactField[] | undefined;
  failed: boolean;
  filterFieldButton: React.RefObject<HTMLButtonElement | null>;
  inspectedContactId: ContactId | undefined;
  list: List | undefined;
  lists: readonly List[] | undefined;
  onAddContact: () => void;
  onAddRowToList: (contact: Contact, trigger: HTMLButtonElement | null) => void;
  onAddToList: (contactIds: readonly ContactId[]) => void;
  onDeleteContact: (
    contact: Contact,
    trigger: HTMLButtonElement | null
  ) => void;
  onEditContact: (contact: Contact, trigger: HTMLButtonElement | null) => void;
  onFilterField: () => void;
  onInspectContact: (contactId: ContactId, trigger: HTMLElement | null) => void;
  onRetry: () => void;
  onRowEmailNode: (
    contactId: ContactId,
    node: HTMLAnchorElement | null
  ) => void;
  onSearch: (
    search: ContactSearch,
    options?: { readonly replace?: boolean }
  ) => void;
  onTagContacts: (contactIds: readonly ContactId[]) => void;
  onUntagContacts: (contactIds: readonly ContactId[]) => void;
  organization: Organization;
  page: ReturnType<typeof useContactPage>;
  retrying: boolean;
  search: ContactSearch;
  shownList: List | undefined;
  shownSearch: ContactSearch;
  tag: Tag | undefined;
  tagButton: React.RefObject<HTMLButtonElement | null>;
  tags: readonly Tag[] | undefined;
  totalContacts: number | undefined;
  totalContactsCapped?: boolean | undefined;
  untagButton: React.RefObject<HTMLButtonElement | null>;
}) => {
  const t = useT("audience");

  if (
    failed ||
    lists === undefined ||
    tags === undefined ||
    customFields === undefined ||
    page.data === undefined
  ) {
    return (
      <TableRegion bordered label={t("contactsTitle")}>
        <LoadFailed
          onRetry={onRetry}
          retrying={retrying}
          title={t("contactsLoadFailed")}
        />
      </TableRegion>
    );
  }

  if (page.data === null) {
    return (
      <TableRegion bordered label={t("contactsTitle")}>
        <EmptyState
          actions={
            <Button onClick={() => onSearch({})} variant="secondary">
              {t("actionShowAllContacts")}
            </Button>
          }
          description={t("contactsMissingListDesc")}
          title={t("contactsMissingListTitle", {
            organization: organization.name,
          })}
        />
      </TableRegion>
    );
  }

  if (page.data.missingTag === true) {
    return (
      <TableRegion bordered label={t("contactsTitle")}>
        <EmptyState
          actions={
            <Button onClick={() => onSearch({})} variant="secondary">
              {t("actionShowAllContacts")}
            </Button>
          }
          description={t("contactsEmptyMissingFieldDesc")}
          title={t("contactsMissingTagTitle", {
            organization: organization.name,
          })}
        />
      </TableRegion>
    );
  }

  return (
    <ContactsTable
      addContactButton={addContactButton}
      addToListButton={addToListButton}
      customFields={customFields}
      filterFieldButton={filterFieldButton}
      inspectedContactId={inspectedContactId}
      list={list}
      lists={lists}
      onAddContact={onAddContact}
      onAddRowToList={onAddRowToList}
      onAddToList={onAddToList}
      onDeleteContact={onDeleteContact}
      onEditContact={onEditContact}
      onFilterField={onFilterField}
      onInspectContact={onInspectContact}
      onRowEmailNode={onRowEmailNode}
      onSearch={onSearch}
      onTagContacts={onTagContacts}
      onUntagContacts={onUntagContacts}
      page={page.data}
      query={page}
      search={search}
      shownList={shownList}
      shownSearch={shownSearch}
      shownSearchKey={JSON.stringify(shownSearch)}
      tag={tag}
      tagButton={tagButton}
      tags={tags}
      totalContacts={totalContacts}
      totalContactsCapped={totalContactsCapped}
      untagButton={untagButton}
    />
  );
};

const isLoadedContactPage = (
  page: ContactPageResult | undefined
): page is Exclude<ContactPageResult, null> & {
  readonly missingTag?: undefined;
} => page !== undefined && page !== null && page.missingTag !== true;

const resolveLiveContact = (
  editingContact: Contact | undefined,
  page: ContactPageResult | undefined
) => {
  if (editingContact === undefined) {
    return;
  }

  return (
    page?.contacts.find((candidate) => candidate.id === editingContact.id) ??
    editingContact
  );
};

const findById = <T extends { readonly id: string }>(
  items: readonly T[] | undefined,
  id: string | undefined
) =>
  id === undefined
    ? undefined
    : items?.find((candidate) => candidate.id === id);

const resolveInspectedNeighbors = (
  contacts: readonly Contact[],
  inspectedContactId: ContactId | undefined
) => {
  if (inspectedContactId === undefined) {
    return {
      nextContactId: undefined,
      pageContact: undefined,
      previousContactId: undefined,
    };
  }

  const index = contacts.findIndex(
    (candidate) => candidate.id === inspectedContactId
  );

  if (index === -1) {
    return {
      nextContactId: undefined,
      pageContact: undefined,
      previousContactId: undefined,
    };
  }

  return {
    nextContactId:
      index < contacts.length - 1 ? contacts[index + 1]?.id : undefined,
    pageContact: contacts[index],
    previousContactId: index > 0 ? contacts[index - 1]?.id : undefined,
  };
};

const anyDialogOpen = (dialogs: readonly { readonly open: boolean }[]) =>
  dialogs.some((dialog) => dialog.open);

const isContactsPageReady = ({
  customFields,
  failed,
  lists,
  loadedPage,
  tags,
}: {
  readonly customFields: readonly ContactField[] | undefined;
  readonly failed: boolean;
  readonly lists: readonly List[] | undefined;
  readonly loadedPage: ContactPageResult | undefined;
  readonly tags: readonly Tag[] | undefined;
}) =>
  !failed &&
  lists !== undefined &&
  tags !== undefined &&
  customFields !== undefined &&
  isLoadedContactPage(loadedPage);

/**
 * Everyone in the Organization, as a table. Supports email search, List and
 * Subscription status filtering, Tag filtering, custom field filtering, CSV
 * export, and linking to Custom fields and CSV import.
 */
export const ContactsPage = ({
  onSearch,
  organization,
  search,
}: {
  onSearch: (
    search: ContactSearch,
    options?: { readonly replace?: boolean }
  ) => void;
  organization: Organization;
  search: ContactSearch;
}) => {
  const t = useT("audience");
  const { locale } = useI18n();
  const lists = useLists(organization.id);
  const tagsQuery = useTags(organization.id);
  const customFieldsQuery = useContactFields(organization.id);
  const listSearch = useMemo(() => withoutInspect(search), [search]);
  const page = useContactPage(organization.id, listSearch);
  const everyone = useContactPage(organization.id, {});
  const adding = useDialog();
  const addingToList = useDialog();
  const tagging = useDialog();
  const untagging = useDialog();
  const filteringField = useDialog();
  const exporting = useDialog();
  const editing = useDialog();
  const deleting = useDialog();
  const { setOpen: setAddingToListOpen } = addingToList;
  const { setOpen: setDeletingOpen } = deleting;
  const { setOpen: setEditingOpen } = editing;
  const [editingContact, setEditingContact] = useState<Contact | undefined>();
  const [deletingContact, setDeletingContact] = useState<Contact | undefined>();
  const [addToListIds, setAddToListIds] = useState<readonly ContactId[]>([]);
  const [bulkTagIds, setBulkTagIds] = useState<readonly ContactId[]>([]);
  const [bulkUntagIds, setBulkUntagIds] = useState<readonly ContactId[]>([]);

  const addContactButton = useRef<HTMLButtonElement>(null);
  const addToListButton = useRef<HTMLButtonElement>(null);
  const addToListFinalFocusRef = useRef<HTMLElement | null>(null);
  const tagButton = useRef<HTMLButtonElement>(null);
  const untagButton = useRef<HTMLButtonElement>(null);
  const filterFieldButton = useRef<HTMLButtonElement>(null);
  const exportButton = useRef<HTMLButtonElement>(null);
  const editTriggerRef = useRef<HTMLElement | null>(null);
  const deleteTriggerRef = useRef<HTMLElement | null>(null);
  const inspectReturnFocusRef = useRef<HTMLElement | null>(null);
  const rowEmailNodesRef = useRef(new Map<ContactId, HTMLAnchorElement>());

  const setRowEmailNode = useCallback(
    (contactId: ContactId, node: HTMLAnchorElement | null) => {
      if (node === null) {
        rowEmailNodesRef.current.delete(contactId);
      } else {
        rowEmailNodesRef.current.set(contactId, node);
      }
    },
    []
  );

  const selectInspectedContact = useCallback(
    (contactId: ContactId | undefined, trigger?: HTMLElement | null) => {
      if (contactId === undefined) {
        onSearch(withoutInspect(search), { replace: true });

        return;
      }

      inspectReturnFocusRef.current =
        trigger ?? rowEmailNodesRef.current.get(contactId) ?? null;
      onSearch({ ...listSearch, inspect: contactId }, { replace: true });
    },
    [listSearch, onSearch, search]
  );

  const startAdding = () => adding.setOpen(true);

  const startAddingToList = useCallback(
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

  const startEditing = useCallback(
    (contact: Contact, trigger: HTMLButtonElement | null) => {
      editTriggerRef.current = trigger;
      setEditingContact(contact);
      setEditingOpen(true);
    },
    [setEditingOpen]
  );

  const startDeleting = useCallback(
    (contact: Contact, trigger: HTMLButtonElement | null) => {
      deleteTriggerRef.current = trigger;
      setDeletingContact(contact);
      setDeletingOpen(true);
    },
    [setDeletingOpen]
  );

  const [shownSearch, setShownSearch] = useState(listSearch);

  const searchKey = JSON.stringify(listSearch);

  if (
    page.data !== undefined &&
    !page.isPlaceholderData &&
    JSON.stringify(shownSearch) !== searchKey
  ) {
    setShownSearch(listSearch);
    addingToList.setOpen(false);
    tagging.setOpen(false);
    untagging.setOpen(false);
  }

  const customFields = customFieldsQuery.data;
  const tags = tagsQuery.data;
  const list = findById(lists.data, search.listId);
  const tag = findById(tags, search.tagId);
  const shownList = findById(lists.data, shownSearch.listId);
  const shownTag = findById(tags, shownSearch.tagId);
  const queries = [lists, tagsQuery, customFieldsQuery, page] as const;

  if (queries.some(loadingFirstTime)) {
    return <PageAreaLoading label={t("contactsLoading")} />;
  }

  const retry = () => {
    for (const query of [lists, tagsQuery, customFieldsQuery]) {
      if (query.isError) {
        query.refetch();
      }
    }

    page.refetch();
  };

  const failed = queries.some(failedWithoutRealData);
  const loadedPage = page.data;

  const ready = isContactsPageReady({
    customFields,
    failed,
    lists: lists.data,
    loadedPage,
    tags,
  });

  const actions =
    ready && lists.data !== undefined && isLoadedContactPage(loadedPage) ? (
      <ContactsHeaderActions
        addContactButton={addContactButton}
        exportButton={exportButton}
        isPlaceholderData={page.isPlaceholderData}
        lists={lists.data}
        onAddContact={startAdding}
        onExport={() => {
          if (!page.isPlaceholderData) {
            exporting.setOpen(true);
          }
        }}
        page={loadedPage}
        shownSearch={shownSearch}
      />
    ) : undefined;

  const loadedLists = lists.data ?? [];
  const loadedTags = tags ?? [];
  const loadedCustomFields = customFields ?? [];
  const exportCount = loadedPage?.total ?? 0;
  const liveEditingContact = resolveLiveContact(editingContact, loadedPage);
  const inspectedContactId = search.inspect;

  const {
    nextContactId,
    pageContact: inspectedPageContact,
    previousContactId,
  } = resolveInspectedNeighbors(loadedPage?.contacts ?? [], inspectedContactId);

  const drawerBlockedByDialog = anyDialogOpen([
    adding,
    addingToList,
    tagging,
    untagging,
    filteringField,
    exporting,
    editing,
    deleting,
  ]);

  return (
    <TablePage
      actions={actions}
      description={t("contactsDescription", {
        organization: organization.name,
      })}
      title={t("contactsTitle")}
      titleDetail={
        ready
          ? countOf(lists.data, loadedPage, shownList, shownSearch, t, locale)
          : undefined
      }
    >
      <ContactsBody
        addContactButton={addContactButton}
        addToListButton={addToListButton}
        customFields={customFields}
        failed={failed}
        filterFieldButton={filterFieldButton}
        inspectedContactId={inspectedContactId}
        list={list}
        lists={lists.data}
        onAddContact={startAdding}
        onAddRowToList={startAddingRowToList}
        onAddToList={startAddingToList}
        onDeleteContact={startDeleting}
        onEditContact={startEditing}
        onFilterField={() => filteringField.setOpen(true)}
        onInspectContact={selectInspectedContact}
        onRetry={retry}
        onRowEmailNode={setRowEmailNode}
        onSearch={onSearch}
        onTagContacts={startTagging}
        onUntagContacts={startUntagging}
        organization={organization}
        page={page}
        retrying={queries.some((query) => query.isFetching)}
        search={search}
        shownList={shownList}
        shownSearch={shownSearch}
        tag={tag}
        tagButton={tagButton}
        tags={tags}
        totalContacts={everyone.data?.total}
        totalContactsCapped={everyone.data?.totalCapped}
        untagButton={untagButton}
      />
      <AddContactDialog
        customFields={loadedCustomFields}
        finalFocus={addContactButton}
        lists={loadedLists}
        key={adding.key}
        onExited={adding.handleExited}
        onOpenChange={adding.handleOpenChange}
        open={adding.open}
        organization={organization}
        preselected={list === undefined ? [] : [list.id]}
      />
      <AddToListDialog
        contactIds={addToListIds}
        finalFocus={addToListFinalFocusRef}
        lists={loadedLists}
        key={addingToList.key}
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
      <FieldFilterDialog
        fields={loadedCustomFields}
        finalFocus={filterFieldButton}
        initialKey={search.fieldKey}
        initialOp={search.fieldOp}
        initialValue={search.fieldValue}
        key={filteringField.key}
        onApply={(filter) => {
          const {
            fieldKey: _fk,
            fieldOp: _fo,
            fieldValue: _fv,
            ...rest
          } = withoutCursors(search);

          onSearch({ ...rest, ...filter });
        }}
        onExited={filteringField.handleExited}
        onOpenChange={filteringField.handleOpenChange}
        open={filteringField.open}
      />
      <ExportContactsDialog
        count={exportCount}
        customFields={loadedCustomFields}
        finalFocus={exportButton}
        key={exporting.key}
        list={shownList}
        onExited={exporting.handleExited}
        onOpenChange={exporting.handleOpenChange}
        open={exporting.open}
        organization={organization}
        search={shownSearch}
        stale={page.isPlaceholderData}
        tag={shownTag}
        totalCapped={loadedPage?.totalCapped}
      />
      <EditContactDialog
        contact={liveEditingContact}
        customFields={loadedCustomFields}
        finalFocus={editTriggerRef}
        key={editing.key}
        onExited={() => {
          editing.handleExited();
          setEditingContact(undefined);
        }}
        onOpenChange={editing.handleOpenChange}
        open={editing.open}
        organization={organization}
        tags={loadedTags}
      />
      <DeleteContactDialog
        contact={deletingContact}
        finalFocus={deleteTriggerRef}
        key={deleting.key}
        onDeleted={() => {
          if (
            deletingContact !== undefined &&
            deletingContact.id === inspectedContactId
          ) {
            selectInspectedContact(undefined);
          }
        }}
        onExited={() => {
          deleting.handleExited();
          setDeletingContact(undefined);
        }}
        onOpenChange={deleting.handleOpenChange}
        open={deleting.open}
        organization={organization}
      />
      <ContactQuickInspectDrawer
        blockedByDialog={drawerBlockedByDialog}
        contactId={inspectedContactId}
        customFields={loadedCustomFields}
        nextContactId={nextContactId}
        onClose={() => selectInspectedContact(undefined)}
        onEditContact={startEditing}
        onSelectContact={(nextId) => selectInspectedContact(nextId)}
        organizationId={organization.id}
        pageContact={inspectedPageContact}
        previousContactId={previousContactId}
        returnFocusRef={inspectReturnFocusRef}
      />
    </TablePage>
  );
};
