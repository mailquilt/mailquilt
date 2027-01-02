/* oxlint-disable jsx-a11y/prefer-tag-over-role -- WARNING: virtualized rows use CSS grid positioning inside VirtualList, so ARIA table, rowgroup, row, columnheader, and cell roles preserve table semantics. */
import { Banner, Button, DropdownMenu, Input } from "@cloudflare/kumo";
import {
  collectSegmentReferences,
  ContactFieldName,
  ContactFieldTypeSchema,
  MAX_CONTACT_FIELD_KEY_LENGTH,
  MAX_CONTACT_FIELD_TEXT_LENGTH,
  MAX_CONTACT_FIELDS,
  NewContactFieldKey,
} from "@repo/domain";
import type {
  ContactField,
  ContactFieldType,
  Organization,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Schema } from "effect";
import { useCallback, useId, useMemo, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../../api-errors.ts";
import { loadingFirstTime } from "../../api.ts";
import { SquareChip } from "../../brand/quilt-block.tsx";
import { FormField } from "../../forms/form-field.tsx";
import { submitForm } from "../../forms/submit-form.ts";
import {
  DotsThreeIcon,
  MagnifyingGlassIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
  XIcon,
} from "../../icons/icons.tsx";
import { ActionDialog, useDialog } from "../../layout/action-dialog.tsx";
import { EmptyState, LoadFailed } from "../../layout/empty-state.tsx";
import { PageFrame } from "../../layout/page-frame.tsx";
import { PageHeader } from "../../layout/page-header.tsx";
import { PageAreaLoading } from "../../layout/page-states.tsx";
import { TableRegion, Toolbar } from "../../layout/table-region.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import {
  MIN_SM_QUERY,
  useMediaQuery,
  VirtualList,
} from "../../layout/virtual-list.tsx";
import {
  useContactFields,
  useCreateContactField,
  useDeleteContactField,
  useSegments,
  useUpdateContactField,
} from "../audience-api.ts";
import { formatCount } from "../format.ts";
import { LabeledSelect } from "../labeled-select.tsx";
import { SegmentImpactNotice } from "../segments/segment-impact-notice.tsx";

const DESKTOP_ROW_HEIGHT = 48;
const PHONE_ROW_HEIGHT = 68;
const FIELDS_MAX_HEIGHT = 560;

const FIELD_TYPES: readonly ContactFieldType[] = [
  "text",
  "number",
  "boolean",
  "date",
];

const FIELD_TYPE_LABELS: Record<ContactFieldType, string> = {
  boolean: "Boolean",
  date: "Date",
  number: "Number",
  text: "Text",
};

const FIELD_TYPE_OPTIONS = FIELD_TYPES.map((type) => ({
  label: FIELD_TYPE_LABELS[type],
  value: type,
}));

const FIELD_TYPE_HINTS: Partial<Record<ContactFieldType, string>> = {
  date: "Dates must use YYYY-MM-DD format.",
  text: `Text values can be up to ${MAX_CONTACT_FIELD_TEXT_LENGTH} characters.`,
};

const NewFieldSchema = Schema.Struct({
  key: NewContactFieldKey,
  name: ContactFieldName,
  type: ContactFieldTypeSchema,
});

const EditFieldSchema = Schema.Struct({
  name: ContactFieldName,
});

const trimEdgeUnderscores = (value: string) => {
  let start = 0;
  let end = value.length;

  while (start < end && value[start] === "_") {
    start += 1;
  }

  while (end > start && value[end - 1] === "_") {
    end -= 1;
  }

  return value.slice(start, end);
};

const trimTrailingUnderscores = (value: string) => {
  let end = value.length;

  while (end > 0 && value[end - 1] === "_") {
    end -= 1;
  }

  return value.slice(0, end);
};

const suggestKeyFromName = (name: string) => {
  const cleaned = trimEdgeUnderscores(
    name
      .trim()
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/gu, "_")
  );

  if (cleaned === "") {
    return "";
  }

  const suggested = /^[a-z]/u.test(cleaned) ? cleaned : `f_${cleaned}`;

  return trimTrailingUnderscores(
    suggested.slice(0, MAX_CONTACT_FIELD_KEY_LENGTH)
  );
};

const addFieldFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t add the field. Check your connection, then try again.",
    overrides: {
      ContactFieldLimitReached: `You’ve reached the limit of ${MAX_CONTACT_FIELDS} custom fields.`,
      InsufficientScope:
        "You don’t have permission to manage custom fields in this organization.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const editFieldFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save the field. Check your connection, then try again.",
    overrides: {
      ContactFieldNotFound:
        "This custom field no longer exists. Reload the page, then try again.",
      InsufficientScope:
        "You don’t have permission to manage custom fields in this organization.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const deleteFieldFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t delete the field. Check your connection, then try again.",
    overrides: {
      InsufficientScope:
        "You don’t have permission to manage custom fields in this organization.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const AddFieldDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  finalFocus: React.RefObject<HTMLElement | null>;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
}) => {
  const create = useCreateContactField(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const typeHintId = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const keyInput = useRef<HTMLInputElement>(null);
  const [keyEdited, setKeyEdited] = useState(false);

  const clearCreateError = () => {
    if (create.isError) {
      create.reset();
    }
  };

  const defaultValues: typeof NewFieldSchema.Encoded = {
    key: "",
    name: "",
    type: "text",
  };

  const form = useForm({
    defaultValues,
    onSubmit: ({ value }) => {
      if (create.isPending) {
        return;
      }

      const decoded = Schema.decodeSync(NewFieldSchema)(value);

      create.mutate(decoded, {
        onError: (error) => {
          if (isApiErrorTag(error, "ContactFieldAlreadyExists")) {
            form.setFieldMeta("key", (meta) => ({
              ...meta,
              errorMap: {
                ...meta.errorMap,
                onSubmit: {
                  message: `${organization.name} already has a custom field with this key.`,
                },
              },
            }));
            keyInput.current?.focus();
          }
        },
        onSuccess: (created) => {
          onOpenChange(false);
          toasts.add({
            description: `Use {{ ${created.key} }} in campaigns.`,
            title: `Added ${created.name}`,
          });
        },
      });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(NewFieldSchema) },
  });

  const problem =
    create.isError && !isApiErrorTag(create.error, "ContactFieldAlreadyExists")
      ? addFieldFailureMessage(create.error)
      : undefined;

  return (
    <ActionDialog
      actionLabel="Add field"
      busy={create.isPending}
      description="Key and type are fixed once created. You can rename the display name anytime."
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={nameInput}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Add a custom field"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        {problem === undefined ? null : (
          <Banner role="alert" title={problem} variant="error" />
        )}
        <form.Field
          listeners={{
            onChange: ({ value }) => {
              clearCreateError();

              if (!keyEdited) {
                form.setFieldValue("key", suggestKeyFromName(value), {
                  dontRunListeners: true,
                });
              }
            },
          }}
          name="name"
        >
          {(field) => (
            <FormField
              autoComplete="off"
              className="w-full"
              field={field}
              label="Field name"
              placeholder="First name"
              ref={nameInput}
            />
          )}
        </form.Field>
        <form.Field
          listeners={{
            onChange: () => {
              clearCreateError();
              setKeyEdited(true);
            },
          }}
          name="key"
        >
          {(field) => (
            <FormField
              autoComplete="off"
              className="w-full font-mono"
              description="Lowercase letters, numbers, and underscores. Used in merge tags like {{ first_name }}."
              field={field}
              label="Field key"
              placeholder="first_name"
              ref={keyInput}
            />
          )}
        </form.Field>
        <form.Field name="type">
          {(field) => {
            const typeHint = FIELD_TYPE_HINTS[field.state.value];

            return (
              <div className="flex flex-col gap-1.5">
                <LabeledSelect
                  aria-describedby={
                    typeHint === undefined ? undefined : typeHintId
                  }
                  className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                  items={FIELD_TYPE_OPTIONS}
                  label="Field type"
                  onValueChange={(next) => {
                    const chosen = FIELD_TYPES.find((item) => item === next);

                    if (chosen !== undefined) {
                      clearCreateError();
                      field.handleChange(chosen);
                    }
                  }}
                  value={field.state.value}
                />
                {typeHint === undefined ? null : (
                  <p className="text-sm text-kumo-subtle" id={typeHintId}>
                    {typeHint}
                  </p>
                )}
              </div>
            );
          }}
        </form.Field>
      </form>
    </ActionDialog>
  );
};

const EditFieldForm = ({
  field: target,
  formId,
  nameInput,
  onSubmit,
  update,
}: {
  field: ContactField;
  formId: string;
  nameInput: React.RefObject<HTMLInputElement | null>;
  onSubmit: (name: string) => void;
  update: ReturnType<typeof useUpdateContactField>;
}) => {
  const form = useForm({
    defaultValues: { name: target.name },
    onSubmit: ({ value }) => {
      if (update.isPending) {
        return;
      }

      const { name } = Schema.decodeSync(EditFieldSchema)(value);
      onSubmit(name);
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(EditFieldSchema) },
  });

  const typeHint = FIELD_TYPE_HINTS[target.type];

  return (
    <form
      className="flex flex-col gap-4"
      id={formId}
      noValidate
      onSubmit={(event) => submitForm(event, form)}
    >
      {update.isError ? (
        <Banner
          role="alert"
          title={editFieldFailureMessage(update.error)}
          variant="error"
        />
      ) : null}
      <form.Field
        listeners={{
          onChange: () => {
            if (update.isError) {
              update.reset();
            }
          },
        }}
        name="name"
      >
        {(field) => (
          <FormField
            autoComplete="off"
            className="w-full"
            field={field}
            label="Field name"
            ref={nameInput}
          />
        )}
      </form.Field>
      {typeHint === undefined ? null : (
        <p className="text-sm text-kumo-subtle">{typeHint}</p>
      )}
    </form>
  );
};

const EditFieldDialog = ({
  field: target,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  field: ContactField | undefined;
  finalFocus: React.RefObject<HTMLElement | null>;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
}) => {
  const update = useUpdateContactField(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const nameInput = useRef<HTMLInputElement>(null);

  return (
    <ActionDialog
      actionLabel="Save changes"
      busy={update.isPending}
      description={
        target === undefined ? (
          ""
        ) : (
          <>
            Rename how this field appears in Mailquilt. Its merge tag stays{" "}
            <span className="mq-inline-mono">{`{{ ${target.key} }}`}</span>.
          </>
        )
      }
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={nameInput}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Edit custom field"
    >
      {target === undefined ? null : (
        <EditFieldForm
          field={target}
          formId={formId}
          key={target.id}
          nameInput={nameInput}
          onSubmit={(name) => {
            if (update.isPending) {
              return;
            }

            update.mutate(
              { contactFieldId: target.id, name },
              {
                onSuccess: (updated) => {
                  onOpenChange(false);
                  toasts.add({ title: `Renamed to ${updated.name}` });
                },
              }
            );
          }}
          update={update}
        />
      )}
    </ActionDialog>
  );
};

const DeleteFieldDialog = ({
  field: target,
  finalFocus,
  onDeleted,
  onExited,
  onOpenChange,
  open,
  organization,
  segmentsQuery,
}: {
  field: ContactField | undefined;
  finalFocus: React.RefObject<HTMLElement | null>;
  onDeleted?: () => void;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
  segmentsQuery: ReturnType<typeof useSegments>;
}) => {
  const remove = useDeleteContactField(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  return (
    <ActionDialog
      actionLabel="Delete field"
      busy={remove.isPending}
      description={
        target === undefined
          ? ""
          : `Deleting ${target.name} permanently removes this field and all values stored for it across contacts.`
      }
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={
        target === undefined ? "Delete custom field" : `Delete ${target.name}?`
      }
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();

          if (target === undefined || remove.isPending) {
            return;
          }

          remove.mutate(target.id, {
            onSuccess: () => {
              onDeleted?.();
              onOpenChange(false);
              toasts.add({ title: `Deleted ${target.name}` });
            },
          });
        }}
      >
        {target === undefined ? null : (
          <SegmentImpactNotice
            itemNoun="field"
            matches={(segment) =>
              collectSegmentReferences(segment.definition).fieldKeys.includes(
                target.key
              )
            }
            segmentsQuery={segmentsQuery}
          />
        )}
        {remove.isError ? (
          <Banner
            role="alert"
            title={deleteFieldFailureMessage(remove.error)}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const FieldActions = ({
  field,
  onDelete,
  onEdit,
}: {
  field: ContactField;
  onDelete: (field: ContactField, trigger: HTMLButtonElement) => void;
  onEdit: (field: ContactField, trigger: HTMLButtonElement) => void;
}) => {
  const menuButton = useRef<HTMLButtonElement>(null);

  return (
    <span className="flex justify-end">
      <DropdownMenu>
        <DropdownMenu.Trigger
          className="mq-press flex size-8 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint"
          ref={menuButton}
          render={
            <button aria-label={`More for ${field.name}`} type="button" />
          }
        >
          <DotsThreeIcon aria-hidden="true" className="size-5" weight="bold" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" className="min-w-36 rounded-xl">
          <DropdownMenu.Item
            icon={PencilSimpleIcon}
            onClick={() => {
              if (menuButton.current !== null) {
                onEdit(field, menuButton.current);
              }
            }}
          >
            Edit
          </DropdownMenu.Item>
          <DropdownMenu.Separator />
          <DropdownMenu.Item
            icon={TrashIcon}
            onClick={() => {
              if (menuButton.current !== null) {
                onDelete(field, menuButton.current);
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

const FieldVirtualRow = ({
  field,
  isLast,
  onDelete,
  onEdit,
}: {
  field: ContactField;
  isLast: boolean;
  onDelete: (field: ContactField, trigger: HTMLButtonElement) => void;
  onEdit: (field: ContactField, trigger: HTMLButtonElement) => void;
}) => (
  <div
    className={[
      "relative grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-0.5 bg-kumo-base px-4 hover:bg-kumo-elevated max-sm:min-h-[68px] max-sm:py-3 sm:h-12 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_7rem_3.5rem] sm:gap-x-4 sm:gap-y-0",
      isLast ? "" : "border-b border-kumo-hairline",
    ].join(" ")}
    role="row"
  >
    <div className="min-w-0 max-sm:col-start-1 max-sm:row-start-1" role="cell">
      <span className="block truncate font-medium text-kumo-strong">
        {field.name}
      </span>
    </div>

    <div
      className="mq-inline-mono min-w-0 truncate text-kumo-subtle max-sm:col-span-2 max-sm:col-start-1 max-sm:row-start-2"
      role="cell"
    >
      {`{{ ${field.key} }}`}
    </div>

    <div className="max-sm:col-start-2 max-sm:row-start-1" role="cell">
      <SquareChip>{FIELD_TYPE_LABELS[field.type]}</SquareChip>
    </div>

    <div
      className="flex justify-end max-sm:col-start-3 max-sm:row-span-2 max-sm:row-start-1"
      role="cell"
    >
      <FieldActions field={field} onDelete={onDelete} onEdit={onEdit} />
    </div>
  </div>
);

const FieldsTable = ({
  fields,
  onDelete,
  onEdit,
}: {
  fields: readonly ContactField[];
  onDelete: (field: ContactField, trigger: HTMLButtonElement) => void;
  onEdit: (field: ContactField, trigger: HTMLButtonElement) => void;
}) => {
  const isDesktop = useMediaQuery(MIN_SM_QUERY);

  return (
    <VirtualList
      aria-label="Custom fields"
      aria-rowcount={fields.length + 1}
      estimateSize={isDesktop ? DESKTOP_ROW_HEIGHT : PHONE_ROW_HEIGHT}
      getItemKey={(field) => field.id}
      header={
        <div
          className="sticky top-0 z-20 hidden grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_7rem_3.5rem] items-center gap-x-4 border-b border-kumo-hairline bg-kumo-elevated px-4 py-2.5 text-sm font-medium text-kumo-subtle sm:grid"
          role="rowgroup"
        >
          <div className="contents" role="row">
            <div role="columnheader">Field</div>
            <div role="columnheader">Merge tag</div>
            <div role="columnheader">Type</div>
            <div role="columnheader">
              <span className="sr-only">Actions</span>
            </div>
          </div>
        </div>
      }
      items={fields}
      maxHeight={FIELDS_MAX_HEIGHT}
      measureRows={!isDesktop}
      renderItem={(field, index) => (
        <FieldVirtualRow
          field={field}
          isLast={index === fields.length - 1}
          onDelete={onDelete}
          onEdit={onEdit}
        />
      )}
      role="table"
    />
  );
};

/**
 * Manages the Organization's typed Contact custom fields (up to
 * `MAX_CONTACT_FIELDS`): lists definitions with their merge tags and types,
 * and supports creating, renaming, and deleting fields.
 */
export const CustomFieldsPage = ({
  organization,
}: {
  organization: Organization;
}) => {
  const fieldsQuery = useContactFields(organization.id);
  const segmentsQuery = useSegments(organization.id);
  const adding = useDialog();
  const editing = useDialog();
  const deleting = useDialog();
  const { setOpen: setEditingOpen } = editing;
  const { setOpen: setDeletingOpen } = deleting;
  const [editingField, setEditingField] = useState<ContactField | undefined>();

  const [deletingField, setDeletingField] = useState<
    ContactField | undefined
  >();

  const [deletedField, setDeletedField] = useState(false);
  const [search, setSearch] = useState("");

  const addButton = useRef<HTMLButtonElement>(null);
  const editTriggerRef = useRef<HTMLButtonElement | null>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const fields = fieldsQuery.data;
  const normalizedSearch = search.trim().toLowerCase();

  const filteredFields = useMemo(() => {
    const all = fields ?? [];

    if (normalizedSearch === "") {
      return all;
    }

    return all.filter(
      (field) =>
        field.name.toLowerCase().includes(normalizedSearch) ||
        field.key.toLowerCase().includes(normalizedSearch) ||
        FIELD_TYPE_LABELS[field.type].toLowerCase().includes(normalizedSearch)
    );
  }, [fields, normalizedSearch]);

  const startEditing = useCallback(
    (target: ContactField, trigger: HTMLButtonElement) => {
      editTriggerRef.current = trigger;
      setEditingField(target);
      setEditingOpen(true);
    },
    [setEditingOpen]
  );

  const startDeleting = useCallback(
    (target: ContactField, trigger: HTMLButtonElement) => {
      deleteTriggerRef.current = trigger;
      setDeletedField(false);
      setDeletingField(target);
      setDeletingOpen(true);
    },
    [setDeletingOpen]
  );

  if (loadingFirstTime(fieldsQuery)) {
    return <PageAreaLoading label="Loading custom fields" />;
  }

  const count = fields?.length ?? 0;
  const atLimit = count >= MAX_CONTACT_FIELDS;

  const body = () => {
    if (fields === undefined) {
      return (
        <TableRegion bordered label="Custom fields">
          <LoadFailed
            onRetry={() => fieldsQuery.refetch()}
            retrying={fieldsQuery.isFetching}
            title="Your custom fields didn’t load"
          />
        </TableRegion>
      );
    }

    if (fields.length === 0) {
      return (
        <TableRegion bordered label="Custom fields">
          <EmptyState
            actions={
              <Button
                icon={PlusIcon}
                onClick={() => adding.setOpen(true)}
                ref={addButton}
                variant="primary"
              >
                Add field
              </Button>
            }
            description="Create typed attributes like First name, Plan, or Renewal date to import from CSV, filter contacts, and personalize campaigns."
            title="No custom fields yet"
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
                aria-label="Search custom fields"
                className="w-full pr-8 pl-9 max-sm:text-lg pointer-coarse:text-lg"
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search custom fields"
                ref={searchInputRef}
                type="search"
                value={search}
              />
              {search === "" ? null : (
                <button
                  aria-label="Clear custom field search"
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
          {atLimit ? (
            <p className="text-sm text-kumo-subtle">
              Limit of {formatCount(MAX_CONTACT_FIELDS)} custom fields reached.
              Delete a field to add another.
            </p>
          ) : null}
        </Toolbar>
        <TableRegion bordered label="Custom fields">
          {filteredFields.length === 0 ? (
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
              title="No matching custom fields"
            />
          ) : (
            <FieldsTable
              fields={filteredFields}
              onDelete={startDeleting}
              onEdit={startEditing}
            />
          )}
        </TableRegion>
      </>
    );
  };

  return (
    <PageFrame>
      <PageHeader
        actions={
          fields !== undefined && fields.length > 0 ? (
            <Button
              disabled={atLimit}
              icon={PlusIcon}
              onClick={() => adding.setOpen(true)}
              ref={addButton}
              variant="primary"
            >
              Add field
            </Button>
          ) : undefined
        }
        description={
          fields === undefined
            ? "Typed attributes you can import, filter by, and insert into campaigns with merge tags."
            : `Typed attributes you can import, filter by, and insert into campaigns with merge tags. ${formatCount(fields.length)} of ${formatCount(MAX_CONTACT_FIELDS)} used.`
        }
        title="Custom fields"
        titleDetail={
          fields !== undefined && fields.length > 0
            ? formatCount(fields.length)
            : undefined
        }
      />
      {body()}
      <AddFieldDialog
        finalFocus={addButton}
        key={adding.key}
        onExited={adding.handleExited}
        onOpenChange={adding.handleOpenChange}
        open={adding.open}
        organization={organization}
      />
      <EditFieldDialog
        field={editingField}
        finalFocus={editTriggerRef}
        key={editing.key}
        onExited={() => {
          editing.handleExited();
          setEditingField(undefined);
        }}
        onOpenChange={editing.handleOpenChange}
        open={editing.open}
        organization={organization}
      />
      <DeleteFieldDialog
        field={deletingField}
        finalFocus={deletedField ? addButton : deleteTriggerRef}
        key={deleting.key}
        onDeleted={() => {
          setDeletedField(true);
        }}
        onExited={() => {
          deleting.handleExited();
          setDeletedField(false);
          setDeletingField(undefined);
        }}
        onOpenChange={deleting.handleOpenChange}
        open={deleting.open}
        organization={organization}
        segmentsQuery={segmentsQuery}
      />
    </PageFrame>
  );
};
