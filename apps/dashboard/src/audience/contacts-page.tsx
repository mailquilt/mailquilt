import {
  Button,
  Checkbox,
  DropdownMenu,
  Input,
  LinkButton,
} from "@cloudflare/kumo";
import { MAX_CONTACT_SEARCH_LENGTH } from "@repo/domain";
import type {
  Contact,
  ContactField,
  ContactId,
  ContactPage,
  List,
  ListId,
  Organization,
  SubscriptionStatus,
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
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import {
  DotsThreeIcon,
  FileArrowUpIcon,
  MagnifyingGlassIcon,
  PencilSimpleIcon,
  PlusIcon,
  XIcon,
} from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { CursorPager } from "../layout/cursor-pager.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TablePage } from "../layout/table-page.tsx";
import { SelectionBar, TableRegion, Toolbar } from "../layout/table-region.tsx";
import { AddContactDialog } from "./add-contact-dialog.tsx";
import { AddToListDialog } from "./add-to-list-dialog.tsx";
import { useContactFields, useContactPage, useLists } from "./audience-api.ts";
import type { ContactPageResult, InvalidFieldFilter } from "./audience-api.ts";
import type { ContactSearch } from "./contact-search.ts";
import { DataTable } from "./data-table.tsx";
import type { StackedArea } from "./data-table.tsx";
import { EditContactDialog } from "./edit-contact-dialog.tsx";
import { ExportContactsDialog } from "./export-contacts-dialog.tsx";
import {
  FieldFilterDialog,
  formatFieldFilterChip,
} from "./field-filter-dialog.tsx";
import { formatCount, formatDay } from "./format.ts";
import { LabeledSelect } from "./labeled-select.tsx";
import {
  ListChip,
  STATUS_LABELS,
  SubscriptionStatusLabel,
} from "./subscription-status.tsx";

const ALL_CONTACTS = "all";

const ALL_STATUSES = "all";

const SEARCH_DEBOUNCE_MS = 250;

const STATUSES: readonly SubscriptionStatus[] = [
  "subscribed",
  "pending",
  "unsubscribed",
];

const features = tableFeatures({ rowSelectionFeature });

const helper = createColumnHelper<typeof features, Contact>();

const totalOf = (list: List) =>
  list.subscriptions.subscribed +
  list.subscriptions.pending +
  list.subscriptions.unsubscribed;

const hasActiveFilter = (search: ContactSearch) =>
  search.listId !== undefined ||
  search.status !== undefined ||
  search.search !== undefined ||
  search.fieldKey !== undefined;

const withoutCursors = (next: ContactSearch) => {
  const { after: _a, before: _b, ...rest } = next;

  return rest satisfies ContactSearch;
};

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

const EMAIL_BREAK_POINT = /(?<=[@.])/u;

const emailBreakParts = (email: string) => {
  const parts = email.split(EMAIL_BREAK_POINT);

  if (parts.length > 1 && parts.at(-2)?.endsWith(".")) {
    parts.splice(-2, 2, `${parts.at(-2)}${parts.at(-1)}`);
  }

  return parts;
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

const selectColumn = helper.display({
  cell: ({ row }) => (
    <span className={CHECKBOX_TARGET_LIKE_KUMO_TABLE}>
      <Checkbox
        aria-label={`Select ${row.original.email}`}
        checked={row.getIsSelected()}
        onCheckedChange={(checked) => row.toggleSelected(checked)}
      />
    </span>
  ),
  header: ({ table }) => (
    <span className="flex items-center gap-3">
      <span className={CHECKBOX_TARGET_LIKE_KUMO_TABLE}>
        <Checkbox
          aria-label="Select every contact on this page"
          checked={table.getIsAllPageRowsSelected()}
          indeterminate={table.getIsSomePageRowsSelected()}
          onCheckedChange={(checked) =>
            table.toggleAllPageRowsSelected(checked)
          }
        />
      </span>
      <span aria-hidden="true" className="text-sm text-kumo-subtle sm:hidden">
        Select all
      </span>
    </span>
  ),
  id: "select",
});

const emailColumn = helper.accessor("email", {
  cell: ({ getValue, row }) => {
    const email = getValue();
    const parts = emailBreakParts(email);

    return (
      <Link
        className="rounded-xs font-medium text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
        params={{ contactId: row.original.id }}
        title={email}
        to="/contacts/$contactId"
      >
        {parts.map((part, index) => (
          <Fragment key={`${index}-${part}`}>
            {part}
            {index < parts.length - 1 ? <wbr /> : null}
          </Fragment>
        ))}
      </Link>
    );
  },
  header: "Email",
});

const quietDate = (date: DateTime.Utc) => (
  <span className="text-sm text-kumo-subtle tabular-nums">
    {formatDay(date)}
  </span>
);

const editActionColumn = (
  onEdit: (contact: Contact, trigger: HTMLButtonElement) => void
) =>
  helper.display({
    cell: ({ row }) => (
      <button
        aria-label={`Edit ${row.original.email}`}
        className="mq-press inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
        onClick={(event) => onEdit(row.original, event.currentTarget)}
        type="button"
      >
        <PencilSimpleIcon aria-hidden="true" className="size-4" />
      </button>
    ),
    header: () => <span className="sr-only">Actions</span>,
    id: "actions",
  });

const allContactsColumns = (
  lists: readonly List[],
  showEdit: boolean,
  onEdit: (contact: Contact, trigger: HTMLButtonElement) => void
) => {
  const names = new Map(lists.map((list) => [list.id, list.name]));
  const nameOf = (listId: ListId) => names.get(listId) ?? "List";

  const cols = [
    selectColumn,
    emailColumn,
    helper.accessor("subscriptions", {
      cell: ({ getValue }) => {
        const subscriptions = getValue();

        if (subscriptions.length === 0) {
          return <span className="text-sm text-kumo-subtle">No lists</span>;
        }

        const moreThan = (shown: number) => subscriptions.length - shown;

        return (
          <>
            <span className="sr-only">
              {subscriptions
                .map(
                  (subscription) =>
                    `${nameOf(subscription.listId)}, ${STATUS_LABELS[subscription.status].toLowerCase()}`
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
                    index === 0 ? "contents" : "contents max-xl:hidden"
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
          </>
        );
      },
      header: "Lists",
      id: "lists",
    }),
    helper.accessor("createdAt", {
      cell: ({ getValue }) => quietDate(getValue()),
      header: "Added",
      id: "added",
    }),
  ];

  if (showEdit) {
    cols.push(editActionColumn(onEdit));
  }

  return helper.columns(cols);
};

const listColumns = (
  list: List,
  showEdit: boolean,
  onEdit: (contact: Contact, trigger: HTMLButtonElement) => void
) => {
  const onList = (contact: Contact) =>
    contact.subscriptions.find((s) => s.listId === list.id);

  const cols = [
    selectColumn,
    emailColumn,
    helper.display({
      cell: ({ row }) => {
        const subscription = onList(row.original);

        return subscription === undefined ? null : (
          <SubscriptionStatusLabel status={subscription.status} />
        );
      },
      header: "Status",
      id: "status",
    }),
    helper.display({
      cell: ({ row }) => {
        const subscription = onList(row.original);

        return subscription === undefined
          ? null
          : quietDate(subscription.createdAt);
      },
      header: "Joined list",
      id: "joined",
    }),
  ];

  if (showEdit) {
    cols.push(editActionColumn(onEdit));
  }

  return helper.columns(cols);
};

const ListFilter = ({
  list,
  lists,
  onChange,
  totalContacts,
}: {
  list: List | undefined;
  lists: readonly List[];
  onChange: (listId: string) => void;
  totalContacts: number | undefined;
}) => (
  <LabeledSelect
    aria-label="List"
    className="min-w-0 max-sm:w-full sm:w-auto sm:max-w-80"
    onValueChange={(value) => onChange(String(value))}
    renderValue={() => (
      <span>
        <span className="text-kumo-subtle">List </span>
        {list?.name ?? "All contacts"}
      </span>
    )}
    value={list?.id ?? ALL_CONTACTS}
  >
    <LabeledSelect.Option
      className="mq-count-option *:first:flex-1"
      value={ALL_CONTACTS}
    >
      <span className="flex w-full justify-between gap-6">
        All contacts
        {totalContacts === undefined ? null : (
          <span className="text-kumo-subtle tabular-nums">
            {formatCount(totalContacts)}
          </span>
        )}
      </span>
    </LabeledSelect.Option>
    {lists.length === 0 ? null : (
      <LabeledSelect.Group>
        <LabeledSelect.GroupLabel>Lists</LabeledSelect.GroupLabel>
        {lists.map((candidate) => (
          <LabeledSelect.Option
            className="mq-count-option *:first:min-w-0 *:first:flex-1"
            key={candidate.id}
            value={candidate.id}
          >
            <span className="flex w-full justify-between gap-6">
              <span className="wrap-anywhere">{candidate.name}</span>
              <span className="text-kumo-subtle tabular-nums">
                {formatCount(totalOf(candidate))}
              </span>
            </span>
          </LabeledSelect.Option>
        ))}
      </LabeledSelect.Group>
    )}
  </LabeledSelect>
);

const StatusFilter = ({
  list,
  onChange,
  status,
}: {
  list: List;
  onChange: (status: string) => void;
  status: SubscriptionStatus | undefined;
}) => (
  <LabeledSelect
    aria-label={`Status on ${list.name}`}
    className="max-sm:w-full sm:min-w-44"
    onValueChange={(value) => onChange(String(value))}
    renderValue={() => (
      <span>
        <span className="text-kumo-subtle">Status </span>
        {status === undefined ? "All" : STATUS_LABELS[status]}
      </span>
    )}
    value={status ?? ALL_STATUSES}
  >
    <LabeledSelect.Option
      className="mq-count-option *:first:flex-1"
      value={ALL_STATUSES}
    >
      <span className="flex w-full justify-between gap-6">
        All
        <span className="text-kumo-subtle tabular-nums">
          {formatCount(totalOf(list))}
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
            {formatCount(list.subscriptions[candidate])}
          </span>
        </span>
      </LabeledSelect.Option>
    ))}
  </LabeledSelect>
);

const normalizeEmailSearch = (raw: string) => {
  const cleaned = raw.replaceAll("\0", "").trim();

  if (cleaned === "") {
    return;
  }

  return cleaned.slice(0, MAX_CONTACT_SEARCH_LENGTH);
};

const EmailSearchInput = ({
  onApply,
  value,
}: {
  onApply: (next: string | undefined) => void;
  value: string | undefined;
}) => {
  const [draft, setDraft] = useState(value ?? "");
  const [syncedValue, setSyncedValue] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);
  const onApplyRef = useRef(onApply);

  useEffect(() => {
    onApplyRef.current = onApply;
  }, [onApply]);

  if (syncedValue !== value) {
    setSyncedValue(value);
    setDraft(value ?? "");
  }

  useEffect(() => {
    const normalized = normalizeEmailSearch(draft);

    if (normalized === value) {
      return;
    }

    const timer = setTimeout(
      () => onApplyRef.current(normalized),
      SEARCH_DEBOUNCE_MS
    );

    return () => clearTimeout(timer);
  }, [draft, value]);

  return (
    <search className="min-w-56 flex-1 max-sm:w-full sm:max-w-xs">
      <form
        className="relative w-full"
        onSubmit={(event) => {
          event.preventDefault();
          onApply(normalizeEmailSearch(draft));
        }}
      >
        <MagnifyingGlassIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-kumo-subtle"
        />
        <Input
          aria-label="Search contacts"
          className="w-full pr-8 pl-9 max-sm:text-lg pointer-coarse:text-lg"
          maxLength={MAX_CONTACT_SEARCH_LENGTH}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Search by email"
          ref={inputRef}
          type="search"
          value={draft}
        />
        {draft === "" ? null : (
          <button
            aria-label="Clear search"
            className="mq-press absolute top-1/2 right-2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
            onClick={() => {
              setDraft("");
              onApply(undefined);
              inputRef.current?.focus();
            }}
            type="button"
          >
            <XIcon aria-hidden="true" className="size-3.5" />
          </button>
        )}
      </form>
    </search>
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
  const add = (
    <Button icon={PlusIcon} onClick={onAdd} ref={addButton} variant="primary">
      Add contact
    </Button>
  );

  if (invalidFieldFilter !== undefined) {
    const isNotFound = invalidFieldFilter.kind === "not-found";

    return (
      <EmptyState
        actions={
          <Button onClick={onClearFieldFilter} variant="secondary">
            Clear field filter
          </Button>
        }
        description={
          isNotFound
            ? "It may have been deleted or belong to another organization."
            : (invalidFieldFilter.detail ??
              "The filter value doesn’t match this custom field’s type.")
        }
        title={
          isNotFound
            ? "That custom field doesn’t exist"
            : "That field filter isn’t valid"
        }
      />
    );
  }

  if (search.search !== undefined || search.fieldKey !== undefined) {
    return (
      <EmptyState
        actions={
          <Button onClick={onClearFilters} variant="secondary">
            Clear filters
          </Button>
        }
        description="No contacts match your current search or custom field filter."
        title="No matching contacts"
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
              Import CSV
            </LinkButton>
          </>
        }
        description="Add contacts one at a time or import a CSV from the tool you use today."
        title="No contacts yet"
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
              Show all contacts
            </Button>
          </>
        }
        description="Select contacts in All contacts and choose Add to list, or add a new contact straight to this list."
        title={`No one is on ${list.name} yet`}
      />
    );
  }

  return (
    <EmptyState
      actions={
        <Button onClick={onShowAll} variant="secondary">
          Show everyone on {list.name}
        </Button>
      }
      description={`Nobody on ${list.name} is ${STATUS_LABELS[status].toLowerCase()} right now.`}
      title={`No ${STATUS_LABELS[status].toLowerCase()} contacts`}
    />
  );
};

const ContactsTable = ({
  addContactButton,
  addToListButton,
  customFields,
  filterFieldButton,
  list,
  lists,
  onAddContact,
  onAddToList,
  onEditContact,
  onFilterField,
  onSearch,
  page,
  query,
  search,
  shownList,
  shownSearch,
  shownSearchKey,
  totalContacts,
}: {
  addContactButton: React.RefObject<HTMLButtonElement | null>;
  addToListButton: React.RefObject<HTMLButtonElement | null>;
  customFields: readonly ContactField[];
  filterFieldButton: React.RefObject<HTMLButtonElement | null>;
  list: List | undefined;
  lists: readonly List[];
  onAddContact: () => void;
  onAddToList: (contactIds: readonly ContactId[]) => void;
  onEditContact: (contact: Contact, trigger: HTMLButtonElement) => void;
  onFilterField: () => void;
  onSearch: (search: ContactSearch) => void;
  page: Exclude<ContactPageResult, null>;
  query: ReturnType<typeof useContactPage>;
  search: ContactSearch;
  shownList: List | undefined;
  shownSearch: ContactSearch;
  shownSearchKey: string;
  totalContacts: number | undefined;
}) => {
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [selectionFor, setSelectionFor] = useState(shownSearchKey);

  if (selectionFor !== shownSearchKey) {
    setSelectionFor(shownSearchKey);
    setRowSelection({});
  }

  const showEdit = customFields.length > 0;

  const columns = useMemo(
    () =>
      shownList === undefined
        ? allContactsColumns(lists, showEdit, onEditContact)
        : listColumns(shownList, showEdit, onEditContact),
    [shownList, lists, showEdit, onEditContact]
  );

  const table = useTable({
    columns,
    data: page.contacts,
    features,
    getRowId: (contact) => contact.id,
    onRowSelectionChange: setRowSelection,
    state: { rowSelection },
  });

  const selected = Arr.filter(
    page.contacts.map((contact) => contact.id),
    (id): id is ContactId => rowSelection[id] === true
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
        onChange={(value) => {
          const { listId: _l, status: _s, ...rest } = withoutCursors(search);

          onSearch(
            value === ALL_CONTACTS
              ? rest
              : { ...rest, listId: lists.find((l) => l.id === value)?.id }
          );
        }}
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
      {search.fieldKey === undefined ? null : (
        <span className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-kumo-line bg-kumo-elevated pr-1.5 pl-3 text-base text-kumo-strong max-sm:justify-between">
          <span>
            {formatFieldFilterChip(
              customFields,
              search.fieldKey,
              search.fieldOp,
              search.fieldValue
            )}
          </span>
          <button
            aria-label="Remove field filter"
            className="mq-press inline-flex size-6 cursor-pointer items-center justify-center rounded text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
            onClick={() => {
              const {
                fieldKey: _fk,
                fieldOp: _fo,
                fieldValue: _fv,
                ...rest
              } = withoutCursors(search);

              onSearch(rest);

              if (filterFieldButton.current === null) {
                document
                  .querySelector<HTMLElement>('[aria-label="Search contacts"]')
                  ?.focus();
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
          className="mq-press inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-(--mq-logo-slot) px-3 text-base text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
          onClick={onFilterField}
          ref={filterFieldButton}
          type="button"
        >
          + Filter by field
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
          <button
            className="mq-selbar-button"
            data-strong=""
            disabled={lists.length === 0}
            onClick={() => onAddToList(selected)}
            ref={addToListButton}
            type="button"
          >
            Add to list
          </button>
        }
        count={selected.length}
        label="Selected contacts"
        onClear={() => {
          setRowSelection({});
          document
            .querySelector<HTMLElement>(
              '[aria-label="Select every contact on this page"]'
            )
            ?.focus();
        }}
      />
      <TableRegion
        bordered
        busy={query.isPlaceholderData}
        footer={
          page.total === 0 ? undefined : (
            <CursorPager
              label="Pages of contacts"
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
            />
          )
        }
        label="Contacts"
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
            isSelected={(id) => rowSelection[id] === true}
            label={
              shownList === undefined
                ? "Contacts"
                : `Contacts on ${shownList.name}`
            }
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
    search.search === undefined &&
    search.fieldKey === undefined;

  return !emptyStateOffersAdd;
};

const countOf = (
  lists: readonly List[] | undefined,
  page: ContactPage | null | undefined,
  shownList: List | undefined,
  shownSearch: ContactSearch
) => {
  if (lists === undefined || page === undefined || page === null) {
    return;
  }

  const filtered =
    shownSearch.search !== undefined || shownSearch.fieldKey !== undefined;

  const count =
    shownList === undefined || filtered ? page.total : totalOf(shownList);

  if (count === 0) {
    return;
  }

  return shownList === undefined || filtered
    ? formatCount(count)
    : `${formatCount(count)} on this list`;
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
  const showsPrimaryActions = headerAddsContact(lists, page, shownSearch);

  if (!showsPrimaryActions && page.total === 0) {
    return (
      <LinkButton href="/contacts/fields" variant="secondary">
        Custom fields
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
            Import CSV
          </LinkButton>
          <Button
            icon={PlusIcon}
            onClick={onAddContact}
            ref={addContactButton}
            variant="primary"
          >
            Add contact
          </Button>
        </>
      ) : null}
      <DropdownMenu>
        <DropdownMenu.Trigger
          className="mq-press inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-kumo-base text-kumo-strong shadow-xs ring ring-kumo-line hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint max-sm:flex-none"
          ref={exportButton}
          render={<button aria-label="More contact actions" type="button" />}
        >
          <DotsThreeIcon aria-hidden="true" className="size-5" weight="bold" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" className="min-w-44 rounded-xl">
          <DropdownMenu.Item href="/contacts/fields">
            Custom fields
          </DropdownMenu.Item>
          {page.total > 0 ? (
            <DropdownMenu.Item disabled={isPlaceholderData} onClick={onExport}>
              Export CSV
            </DropdownMenu.Item>
          ) : null}
        </DropdownMenu.Content>
      </DropdownMenu>
    </>
  );
};

/**
 * Everyone in the Organization, as a table. Supports email search, List and
 * Subscription status filtering, custom field filtering, CSV export, and
 * linking to Custom fields and CSV import.
 */
export const ContactsPage = ({
  onSearch,
  organization,
  search,
}: {
  onSearch: (search: ContactSearch) => void;
  organization: Organization;
  search: ContactSearch;
}) => {
  const lists = useLists(organization.id);
  const customFieldsQuery = useContactFields(organization.id);
  const page = useContactPage(organization.id, search);
  const everyone = useContactPage(organization.id, {});
  const adding = useDialog();
  const addingToList = useDialog();
  const filteringField = useDialog();
  const exporting = useDialog();
  const editing = useDialog();
  const { setOpen: setEditingOpen } = editing;
  const [editingContact, setEditingContact] = useState<Contact | undefined>();
  const [addToListIds, setAddToListIds] = useState<readonly ContactId[]>([]);

  const startAdding = () => adding.setOpen(true);

  const startAddingToList = (contactIds: readonly ContactId[]) => {
    setAddToListIds(contactIds);
    addingToList.setOpen(true);
  };

  const startEditing = useCallback(
    (contact: Contact, trigger: HTMLButtonElement) => {
      editTriggerRef.current = trigger;
      setEditingContact(contact);
      setEditingOpen(true);
    },
    [setEditingOpen]
  );

  const addContactButton = useRef<HTMLButtonElement>(null);
  const addToListButton = useRef<HTMLButtonElement>(null);
  const filterFieldButton = useRef<HTMLButtonElement>(null);
  const exportButton = useRef<HTMLButtonElement>(null);
  const editTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [shownSearch, setShownSearch] = useState(search);

  const searchKey = JSON.stringify(search);

  if (
    page.data !== undefined &&
    !page.isPlaceholderData &&
    JSON.stringify(shownSearch) !== searchKey
  ) {
    setShownSearch(search);
    addingToList.setOpen(false);
  }

  const customFields = customFieldsQuery.data;
  const list = lists.data?.find((candidate) => candidate.id === search.listId);

  const shownList = lists.data?.find(
    (candidate) => candidate.id === shownSearch.listId
  );

  const queries = [lists, customFieldsQuery, page] as const;

  if (queries.some(loadingFirstTime)) {
    return <PageAreaLoading label="Loading contacts" />;
  }

  const retry = () => {
    if (lists.isError) {
      lists.refetch();
    }

    if (customFieldsQuery.isError) {
      customFieldsQuery.refetch();
    }

    page.refetch();
  };

  const failed = queries.some(failedWithoutRealData);

  const body = () => {
    if (
      failed ||
      lists.data === undefined ||
      customFields === undefined ||
      page.data === undefined
    ) {
      return (
        <TableRegion bordered label="Contacts">
          <LoadFailed
            onRetry={retry}
            retrying={
              lists.isFetching ||
              customFieldsQuery.isFetching ||
              page.isFetching
            }
            title="Your contacts didn’t load"
          />
        </TableRegion>
      );
    }

    if (page.data === null) {
      return (
        <TableRegion bordered label="Contacts">
          <EmptyState
            actions={
              <Button onClick={() => onSearch({})} variant="secondary">
                Show all contacts
              </Button>
            }
            description="It may belong to another organization, or the link is out of date."
            title={`That list isn’t in ${organization.name}`}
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
        list={list}
        lists={lists.data}
        onAddContact={startAdding}
        onAddToList={startAddingToList}
        onEditContact={startEditing}
        onFilterField={() => filteringField.setOpen(true)}
        onSearch={onSearch}
        page={page.data}
        query={page}
        search={search}
        shownList={shownList}
        shownSearch={shownSearch}
        shownSearchKey={JSON.stringify(shownSearch)}
        totalContacts={everyone.data?.total}
      />
    );
  };

  const loadedPage = page.data;

  const ready =
    !failed &&
    lists.data !== undefined &&
    customFields !== undefined &&
    loadedPage !== undefined &&
    loadedPage !== null;

  const actions = ready ? (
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
  const loadedCustomFields = customFields ?? [];
  const exportCount = loadedPage?.total ?? 0;

  return (
    <TablePage
      actions={actions}
      description={`Everyone in ${organization.name}’s audience. Each address appears once.`}
      title="Contacts"
      titleDetail={
        ready
          ? countOf(lists.data, loadedPage, shownList, shownSearch)
          : undefined
      }
    >
      {body()}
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
        finalFocus={addToListButton}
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
      />
      <EditContactDialog
        contact={editingContact}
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
      />
    </TablePage>
  );
};
