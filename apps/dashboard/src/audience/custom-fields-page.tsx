import { Badge, Banner, Button, DropdownMenu } from "@cloudflare/kumo";
import {
  ContactFieldKey,
  ContactFieldName,
  ContactFieldTypeSchema,
  MAX_CONTACT_FIELD_KEY_LENGTH,
  MAX_CONTACT_FIELDS,
} from "@repo/domain";
import type {
  ContactField,
  ContactFieldType,
  Organization,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import {
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { Schema } from "effect";
import { useId, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import { loadingFirstTime } from "../api.ts";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import {
  DotsThreeIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
} from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  useContactFields,
  useCreateContactField,
  useDeleteContactField,
  useUpdateContactField,
} from "./audience-api.ts";
import { DataTable } from "./data-table.tsx";
import type { StackedArea } from "./data-table.tsx";
import { formatCount } from "./format.ts";
import { LabeledSelect } from "./labeled-select.tsx";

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

const NewFieldSchema = Schema.Struct({
  key: ContactFieldKey,
  name: ContactFieldName,
  type: ContactFieldTypeSchema,
});

const EditFieldSchema = Schema.Struct({
  name: ContactFieldName,
});

const suggestKeyFromName = (name: string) => {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "_")
    .replaceAll(/^_+|_+$/gu, "");

  if (cleaned === "") {
    return "";
  }

  const suggested = /^[a-z]/u.test(cleaned) ? cleaned : `f_${cleaned}`;

  return suggested
    .slice(0, MAX_CONTACT_FIELD_KEY_LENGTH)
    .replaceAll(/_+$/gu, "");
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
          {(field) => (
            <LabeledSelect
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
          )}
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
            <span className="font-mono text-xs">{`{{ ${target.key} }}`}</span>.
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
}: {
  field: ContactField | undefined;
  finalFocus: React.RefObject<HTMLElement | null>;
  onDeleted?: () => void;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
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

interface FieldRow {
  readonly field: ContactField;
  readonly onDelete: (field: ContactField, trigger: HTMLButtonElement) => void;
  readonly onEdit: (field: ContactField, trigger: HTMLButtonElement) => void;
}

const fieldTableFeatures = tableFeatures({});

const fieldColumnHelper = createColumnHelper<
  typeof fieldTableFeatures,
  FieldRow
>();

const FieldActions = ({ field, onDelete, onEdit }: FieldRow) => {
  const menuButton = useRef<HTMLButtonElement>(null);

  return (
    <span className="flex justify-end">
      <DropdownMenu>
        <DropdownMenu.Trigger
          className="mq-press flex size-9 cursor-pointer items-center justify-center rounded-lg text-kumo-strong hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint"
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

const FIELD_COLUMNS = fieldColumnHelper.columns([
  fieldColumnHelper.accessor((row) => row.field.name, {
    cell: ({ getValue }) => (
      <span className="font-medium break-words text-kumo-strong">
        {getValue()}
      </span>
    ),
    header: "Field",
    id: "name",
  }),
  fieldColumnHelper.accessor((row) => row.field.key, {
    cell: ({ getValue }) => (
      <span className="font-mono text-xs text-kumo-subtle">{`{{ ${getValue()} }}`}</span>
    ),
    header: "Merge tag",
    id: "key",
  }),
  fieldColumnHelper.accessor((row) => row.field.type, {
    cell: ({ getValue }) => (
      <Badge variant="outline">{FIELD_TYPE_LABELS[getValue()]}</Badge>
    ),
    header: "Type",
    id: "type",
  }),
  fieldColumnHelper.display({
    cell: ({ row }) => <FieldActions {...row.original} />,
    header: () => <span className="sr-only">Actions</span>,
    id: "actions",
  }),
]);

const FIELD_COLUMN_CLASSES = {
  actions: "w-12 text-right",
  key: "whitespace-nowrap",
  name: "sm:min-w-[12rem]",
  type: "whitespace-nowrap",
};

const FIELD_AREAS = {
  actions: "action",
  key: "sub",
  name: "main",
  type: "side",
} satisfies Record<string, StackedArea>;

const FieldsTable = ({ rows }: { rows: readonly FieldRow[] }) => {
  const table = useTable({
    columns: FIELD_COLUMNS,
    data: rows,
    features: fieldTableFeatures,
    getRowId: (row) => row.field.id,
  });

  return (
    <DataTable
      areas={FIELD_AREAS}
      columnClassNames={FIELD_COLUMN_CLASSES}
      label="Custom fields"
      table={table}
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
  const adding = useDialog();
  const editing = useDialog();
  const deleting = useDialog();
  const [editingField, setEditingField] = useState<ContactField | undefined>();

  const [deletingField, setDeletingField] = useState<
    ContactField | undefined
  >();

  const [deletedField, setDeletedField] = useState(false);

  const addButton = useRef<HTMLButtonElement>(null);
  const editTriggerRef = useRef<HTMLButtonElement | null>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);

  const fields = fieldsQuery.data;

  const fieldRows = (fields ?? []).map((field) => ({
    field,
    onDelete: (target: ContactField, trigger: HTMLButtonElement) => {
      deleteTriggerRef.current = trigger;
      setDeletedField(false);
      setDeletingField(target);
      deleting.setOpen(true);
    },
    onEdit: (target: ContactField, trigger: HTMLButtonElement) => {
      editTriggerRef.current = trigger;
      setEditingField(target);
      editing.setOpen(true);
    },
  }));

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
      <TableRegion bordered label="Custom fields">
        <FieldsTable rows={fieldRows} />
      </TableRegion>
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
        crumbs={[{ href: "/contacts", label: "Contacts" }]}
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
      />
    </PageFrame>
  );
};
