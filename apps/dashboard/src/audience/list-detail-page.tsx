import {
  Badge,
  Button,
  Checkbox,
  DropdownMenu,
  InlineCopyText,
  LinkButton,
  Tabs,
} from "@cloudflare/kumo";
import type {
  Contact,
  ContactField,
  ContactId,
  List,
  ListId,
  Organization,
  SubscriptionStatus,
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
import { Fragment, useCallback, useMemo, useRef, useState } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import {
  CopyIcon,
  DotsThreeIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
} from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { CursorPager } from "../layout/cursor-pager.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { SelectionBar, TableRegion, Toolbar } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { AddContactDialog } from "./add-contact-dialog.tsx";
import { AddToListDialog } from "./add-to-list-dialog.tsx";
import {
  useContactFields,
  useContactPage,
  useList,
  useLists,
} from "./audience-api.ts";
import type { ContactPageResult } from "./audience-api.ts";
import { ContactRowMenu } from "./contact-row-menu.tsx";
import { copySignupLink, signupPathOf } from "./copy-signup-link.ts";
import { DataTable } from "./data-table.tsx";
import type { StackedArea } from "./data-table.tsx";
import { DeleteContactDialog } from "./delete-contact-dialog.tsx";
import { DeleteListDialog } from "./delete-list-dialog.tsx";
import { EditContactDialog } from "./edit-contact-dialog.tsx";
import { EmailSearchInput } from "./email-search-input.tsx";
import { formatCount, formatDay } from "./format.ts";
import type { ListDetailSearch } from "./list-detail-search.ts";
import { RenameListDialog } from "./rename-list-dialog.tsx";
import {
  STATUS_LABELS,
  StatusBlock,
  SubscriptionStatusLabel,
} from "./subscription-status.tsx";

const ALL_STATUSES = "all";

const STATUSES: readonly SubscriptionStatus[] = [
  "subscribed",
  "pending",
  "unsubscribed",
];

const EMAIL_BREAK_POINT = /(?<=[@.])/u;

const emailBreakParts = (email: string) => {
  const parts = email.split(EMAIL_BREAK_POINT);

  if (parts.length > 1 && parts.at(-2)?.endsWith(".")) {
    parts.splice(-2, 2, `${parts.at(-2)}${parts.at(-1)}`);
  }

  return parts;
};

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
}

const features = tableFeatures({ rowSelectionFeature });

const helper = createColumnHelper<typeof features, ScopedContactRow>();

const CHECKBOX_TARGET_LIKE_KUMO_TABLE =
  "relative flex leading-none before:absolute before:-inset-3 before:content-['']";

// WARNING: TanStack renders each cell as a component, so COLUMNS stays module-level and callbacks ride on row data so refetches never remount an open row DropdownMenu.
const SCOPED_COLUMNS = helper.columns([
  helper.display({
    cell: ({ row }) => (
      <span className={CHECKBOX_TARGET_LIKE_KUMO_TABLE}>
        <Checkbox
          aria-label={`Select ${row.original.contact.email}`}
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
  }),
  helper.accessor((row) => row.contact.email, {
    cell: ({ getValue, row }) => {
      const email = getValue();
      const parts = emailBreakParts(email);

      return (
        <Link
          className="rounded-xs font-medium text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
          params={{ contactId: row.original.contact.id }}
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
    id: "email",
  }),
  helper.display({
    cell: ({ row }) => {
      const subscription = row.original.contact.subscriptions.find(
        (item) => item.listId === row.original.listId
      );

      return subscription === undefined ? null : (
        <SubscriptionStatusLabel status={subscription.status} />
      );
    },
    header: "Status",
    id: "status",
  }),
  helper.display({
    cell: ({ row }) => {
      const subscription = row.original.contact.subscriptions.find(
        (item) => item.listId === row.original.listId
      );

      return subscription === undefined ? null : (
        <span className="text-sm text-kumo-subtle tabular-nums">
          {formatDay(subscription.createdAt)}
        </span>
      );
    },
    header: "Joined list",
    id: "joined",
  }),
  helper.display({
    cell: ({ row }) => (
      <ContactRowMenu
        canAddToList={row.original.canAddToList}
        contact={row.original.contact}
        onAddToList={row.original.handleAddToList}
        onDelete={row.original.handleDelete}
        onEdit={row.original.handleEdit}
      />
    ),
    header: () => <span className="sr-only">Actions</span>,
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
  "text-sm font-medium text-kumo-subtle underline underline-offset-2 hover:text-kumo-strong focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-kumo-focus";

const ListIntakeStrip = ({ list }: { list: List }) => {
  const toasts = useConfirmationToast();
  const isLive = list.signupFormUrl !== null;

  return (
    <section
      aria-label="List settings summary"
      className="mb-5 grid grid-cols-2 divide-x divide-kumo-hairline overflow-hidden rounded-xl bg-kumo-base ring-1 ring-kumo-hairline max-sm:grid-cols-1 max-sm:divide-x-0 max-sm:divide-y"
    >
      <div className="flex min-w-0 flex-col justify-center gap-1.5 px-4 py-3.5">
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 text-sm text-kumo-subtle">
            Signup form
            <Badge variant={isLive ? "outline" : "secondary"}>
              {isLive ? "Live" : "Off"}
            </Badge>
          </span>
          <Link
            className={STRIP_LINK_CLASS}
            params={{ listId: list.id }}
            to="/lists/$listId/signup-form"
          >
            {isLive ? "Edit" : "Set up"}
          </Link>
        </div>
        {list.signupFormUrl === null ? (
          <p className="text-sm text-kumo-subtle">
            Turn on to publish a hosted signup page.
          </p>
        ) : (
          <div className="min-w-0">
            <InlineCopyText
              className="-ml-1 max-w-full rounded-sm px-1 py-0.5 text-sm hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus [&_svg]:opacity-75 hover:[&_svg]:opacity-100"
              labels={{
                copied: "Copied signup link",
                copyAction: "Copy signup link",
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
            Double opt-in
            <Badge variant={list.doubleOptIn ? "outline" : "secondary"}>
              {list.doubleOptIn ? "On" : "Off"}
            </Badge>
          </span>
          <Link
            className={STRIP_LINK_CLASS}
            params={{ listId: list.id }}
            to="/lists/$listId/double-opt-in"
          >
            Settings
          </Link>
        </div>
        <p className="text-sm text-kumo-subtle">
          {list.doubleOptIn
            ? "7-day confirmation link required"
            : "Contacts are subscribed immediately"}
        </p>
      </div>
    </section>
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
  page,
  query,
  search,
  shownSearch,
  shownSearchKey,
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
  page: Exclude<ContactPageResult, null>;
  query: ReturnType<typeof useContactPage>;
  search: ListDetailSearch;
  shownSearch: ListDetailSearch;
  shownSearchKey: string;
}) => {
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
      })),
    [
      canAddToList,
      list.id,
      onAddRowToList,
      onDeleteContact,
      onEditContact,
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

  const completelyEmpty =
    totalCount === 0 && page.total === 0 && !hasActiveFilter(shownSearch);

  if (completelyEmpty) {
    return (
      <TableRegion bordered label={`Contacts on ${list.name}`}>
        <EmptyState
          actions={
            <>
              <Button
                icon={PlusIcon}
                onClick={onAddContact}
                ref={addContactButton}
                variant="primary"
              >
                Add contact
              </Button>
              <LinkButton
                href={`/lists/${list.id}/signup-form`}
                variant="secondary"
              >
                {list.signupFormUrl === null
                  ? "Set up signup form"
                  : "Edit signup form"}
              </LinkButton>
            </>
          }
          description="Add a contact to this list, or turn on its signup form so people can subscribe themselves."
          title={`No one is on ${list.name} yet`}
        />
      </TableRegion>
    );
  }

  const statusTabs = [
    {
      label: (
        <span className="inline-flex items-center gap-1.5 tabular-nums">
          <span>All</span>
          <span className="text-kumo-subtle">{formatCount(totalCount)}</span>
        </span>
      ),
      value: ALL_STATUSES,
    },
    ...STATUSES.map((status) => ({
      label: (
        <span className="inline-flex items-center gap-1.5 tabular-nums">
          <StatusBlock status={status} />
          <span>{STATUS_LABELS[status]}</span>
          <span className="text-kumo-subtle">
            {formatCount(list.subscriptions[status])}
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
              Clear search
            </Button>
          }
          description={`No contacts on ${list.name} match your email search.`}
          title="No matching contacts"
        />
      );
    }

    if (shownSearch.status !== undefined) {
      const label = STATUS_LABELS[shownSearch.status].toLowerCase();

      return (
        <EmptyState
          actions={
            <Button onClick={() => onSearch({})} variant="secondary">
              Show everyone on {list.name}
            </Button>
          }
          description={`Nobody on ${list.name} is ${label} right now.`}
          title={`No ${label} contacts`}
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
            Add contact
          </Button>
        }
        description="Add a contact to this list, or turn on its signup form so people can subscribe themselves."
        title={`No one is on ${list.name} yet`}
      />
    );
  };

  return (
    <>
      <Toolbar>
        <div className="max-w-full overflow-x-auto">
          <Tabs
            indicatorClassName="mq-tabs-indicator"
            onValueChange={(value) => {
              const { status: _removed, ...rest } = withoutCursors(search);
              const nextStatus = STATUSES.find((status) => status === value);

              onSearch(
                nextStatus === undefined
                  ? rest
                  : { ...rest, status: nextStatus }
              );
            }}
            tabs={statusTabs}
            value={search.status ?? ALL_STATUSES}
            variant="segmented"
          />
        </div>
        <div className="max-sm:w-full xl:ml-auto">
          <EmailSearchInput
            ariaLabel={`Search contacts on ${list.name}`}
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
          <button
            className="mq-selbar-button"
            data-strong=""
            disabled={!canAddToList}
            onClick={() => onAddSelectedToList(selected)}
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
              label={`Pages of contacts on ${list.name}`}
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
        label={`Contacts on ${list.name}`}
      >
        {page.total === 0 ? (
          renderEmptyTable()
        ) : (
          <DataTable
            areas={AREAS}
            columnClassNames={COLUMN_CLASSES}
            isSelected={(id) => rowSelection[id] === true}
            label={`Contacts on ${list.name}`}
            table={table}
          />
        )}
      </TableRegion>
    </>
  );
};

const ListDetailHeaderActions = ({
  addContactButton,
  emptyStateOffersAdd,
  list,
  moreActionsButton,
  onAddContact,
  onDelete,
  onRename,
}: {
  addContactButton: React.RefObject<HTMLButtonElement | null>;
  emptyStateOffersAdd: boolean;
  list: List;
  moreActionsButton: React.RefObject<HTMLButtonElement | null>;
  onAddContact: () => void;
  onDelete: () => void;
  onRename: () => void;
}) => {
  const toasts = useConfirmationToast();

  return (
    <>
      {emptyStateOffersAdd ? null : (
        <Button
          icon={PlusIcon}
          onClick={onAddContact}
          ref={addContactButton}
          variant="primary"
        >
          Add contact
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenu.Trigger
          className="mq-press inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-kumo-base text-kumo-strong shadow-xs ring ring-kumo-line hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint max-sm:flex-none"
          ref={moreActionsButton}
          render={<button aria-label="More list actions" type="button" />}
        >
          <DotsThreeIcon aria-hidden="true" className="size-5" weight="bold" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" className="min-w-44 rounded-xl">
          <DropdownMenu.Item icon={PencilSimpleIcon} onClick={onRename}>
            Rename list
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
              Copy signup link
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Separator />
          <DropdownMenu.Item
            icon={TrashIcon}
            onClick={onDelete}
            variant="danger"
          >
            Delete list
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu>
    </>
  );
};

const EMPTY_LISTS: readonly List[] = [];
const EMPTY_FIELDS: readonly ContactField[] = [];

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
  const navigate = useNavigate();
  const listQuery = useList(organization.id, listId);
  const listsQuery = useLists(organization.id);
  const customFieldsQuery = useContactFields(organization.id);

  const contactsSearch = useMemo(
    () => ({ ...search, listId }),
    [listId, search]
  );

  const pageQuery = useContactPage(organization.id, contactsSearch);

  const addingContact = useDialog();
  const addingToList = useDialog();
  const editingContactDialog = useDialog();
  const deletingContactDialog = useDialog();
  const renamingList = useDialog();
  const deletingList = useDialog();

  const { setOpen: setAddingToListOpen } = addingToList;
  const { setOpen: setDeletingContactOpen } = deletingContactDialog;
  const { setOpen: setEditingOpen } = editingContactDialog;

  const [addToListIds, setAddToListIds] = useState<readonly ContactId[]>([]);
  const [editingContact, setEditingContact] = useState<Contact | undefined>();
  const [deletingContact, setDeletingContact] = useState<Contact | undefined>();

  const addContactButton = useRef<HTMLButtonElement>(null);
  const addToListButton = useRef<HTMLButtonElement>(null);
  const addToListFinalFocusRef = useRef<HTMLElement | null>(null);
  const editTriggerRef = useRef<HTMLElement | null>(null);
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

  const startEditingContact = useCallback(
    (contact: Contact, trigger: HTMLButtonElement | null) => {
      editTriggerRef.current = trigger;
      setEditingContact(contact);
      setEditingOpen(true);
    },
    [setEditingOpen]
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
    customFieldsQuery,
    pageQuery,
  ] as const;

  if (queries.some(loadingFirstTime)) {
    return <PageAreaLoading label="Loading list" />;
  }

  if (listQuery.data === null || pageQuery.data === null) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <h1 className="sr-only">List</h1>
          <EmptyState
            actions={
              <LinkButton href="/lists" variant="secondary">
                Back to lists
              </LinkButton>
            }
            description="It may have been deleted, belong to another organization, or the link is out of date."
            title={`That list isn’t in ${organization.name}`}
          />
        </div>
      </PageFrame>
    );
  }

  const failed = queries.some(failedWithoutRealData);

  if (
    failed ||
    listQuery.data === undefined ||
    listsQuery.data === undefined ||
    customFieldsQuery.data === undefined ||
    pageQuery.data === undefined
  ) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <h1 className="sr-only">List</h1>
          <LoadFailed
            onRetry={() => {
              if (listQuery.isError) {
                listQuery.refetch();
              }

              if (listsQuery.isError) {
                listsQuery.refetch();
              }

              if (customFieldsQuery.isError) {
                customFieldsQuery.refetch();
              }

              pageQuery.refetch();
            }}
            retrying={
              listQuery.isFetching ||
              listsQuery.isFetching ||
              customFieldsQuery.isFetching ||
              pageQuery.isFetching
            }
            title="This list didn’t load"
          />
        </div>
      </PageFrame>
    );
  }

  const list = listQuery.data;
  const loadedLists = listsQuery.data ?? EMPTY_LISTS;
  const loadedCustomFields = customFieldsQuery.data ?? EMPTY_FIELDS;
  const loadedPage = pageQuery.data;
  const totalCount = totalOf(list);

  const emptyStateOffersAdd =
    totalCount === 0 && loadedPage.total === 0 && !hasActiveFilter(shownSearch);

  return (
    <PageFrame>
      <PageHeader
        actions={
          <ListDetailHeaderActions
            addContactButton={addContactButton}
            emptyStateOffersAdd={emptyStateOffersAdd}
            list={list}
            moreActionsButton={moreActionsButton}
            onAddContact={() => addingContact.setOpen(true)}
            onDelete={() => deletingList.setOpen(true)}
            onRename={() => renamingList.setOpen(true)}
          />
        }
        crumbs={[{ href: "/lists", label: "Lists" }]}
        description={`Created ${formatDay(list.createdAt)}. Campaigns sent to this list go to its subscribed contacts.`}
        title={list.name}
        titleDetail={totalCount === 0 ? undefined : formatCount(totalCount)}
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
        page={loadedPage}
        query={pageQuery}
        search={search}
        shownSearch={shownSearch}
        shownSearchKey={JSON.stringify(shownSearch)}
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

      <EditContactDialog
        contact={editingContact}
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
