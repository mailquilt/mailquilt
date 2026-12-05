import { Badge, Banner, Button, LayerCard } from "@cloudflare/kumo";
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
import { Predicate, Schema } from "effect";
import { useId, useRef, useState } from "react";

import { loadingFirstTime } from "../api.ts";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { PlusIcon, TrashIcon } from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  useContactFields,
  useCreateContactField,
  useDeleteContactField,
  useUpdateContactField,
} from "./audience-api.ts";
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

const AddFieldDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  finalFocus?: React.RefObject<HTMLElement | null>;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
}) => {
  const create = useCreateContactField(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const [keyEdited, setKeyEdited] = useState(false);

  const defaultValues: typeof NewFieldSchema.Encoded = {
    key: "",
    name: "",
    type: "text",
  };

  const form = useForm({
    defaultValues,
    onSubmit: ({ value }) => {
      const decoded = Schema.decodeSync(NewFieldSchema)(value);

      create.mutate(decoded, {
        onError: (error) => {
          if (Predicate.isTagged(error, "ContactFieldAlreadyExists")) {
            form.setFieldMeta("key", (meta) => ({
              ...meta,
              errorMap: {
                ...meta.errorMap,
                onSubmit: {
                  message: `${organization.name} already has a custom field with this key.`,
                },
              },
            }));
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

  const errorBanner = () => {
    if (!create.isError) {
      return;
    }

    if (Predicate.isTagged(create.error, "ContactFieldAlreadyExists")) {
      return;
    }

    if (Predicate.isTagged(create.error, "ContactFieldLimitReached")) {
      return `You’ve reached the limit of ${MAX_CONTACT_FIELDS} custom fields.`;
    }

    return "Mailquilt couldn’t add the field. Check your connection, then try again.";
  };

  const problem = errorBanner();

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
              setKeyEdited(true);
            },
          }}
          name="key"
        >
          {(field) => (
            <FormField
              autoComplete="off"
              className="w-full font-mono text-xs"
              description="Lowercase letters, numbers, and underscores. Used in merge tags like {{ first_name }}."
              field={field}
              label="Field key"
              placeholder="first_name"
            />
          )}
        </form.Field>
        <form.Field name="type">
          {(field) => (
            <div className="flex flex-col gap-1">
              <span className="text-sm font-medium text-kumo-strong">Type</span>
              <LabeledSelect
                aria-label="Field type"
                className="w-full"
                items={FIELD_TYPE_OPTIONS}
                onValueChange={(next) => {
                  const chosen = FIELD_TYPES.find((item) => item === next);

                  if (chosen !== undefined) {
                    field.handleChange(chosen);
                  }
                }}
                value={field.state.value}
              />
            </div>
          )}
        </form.Field>
      </form>
    </ActionDialog>
  );
};

const EditFieldDialog = ({
  field: target,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  field: ContactField;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
}) => {
  const update = useUpdateContactField(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const nameInput = useRef<HTMLInputElement>(null);

  const form = useForm({
    defaultValues: { name: target.name },
    onSubmit: ({ value }) => {
      const { name } = Schema.decodeSync(EditFieldSchema)(value);

      update.mutate(
        { contactFieldId: target.id, name },
        {
          onSuccess: (updated) => {
            onOpenChange(false);
            toasts.add({ title: `Renamed to ${updated.name}` });
          },
        }
      );
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(EditFieldSchema) },
  });

  return (
    <ActionDialog
      actionLabel="Save changes"
      busy={update.isPending}
      description={
        <>
          Rename how this field appears in Mailquilt. Its merge tag stays{" "}
          <span className="font-mono text-xs">{`{{ ${target.key} }}`}</span>.
        </>
      }
      formId={formId}
      initialFocus={nameInput}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Edit custom field"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        {update.isError ? (
          <Banner
            role="alert"
            title="Mailquilt couldn’t save the field. Check your connection, then try again."
            variant="error"
          />
        ) : null}
        <form.Field name="name">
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
    </ActionDialog>
  );
};

const DeleteFieldDialog = ({
  field: target,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  field: ContactField;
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
      description={`Deleting ${target.name} permanently removes this field and all values stored for it across contacts.`}
      destructive
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={`Delete ${target.name}?`}
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();

          if (remove.isPending) {
            return;
          }

          remove.mutate(target.id, {
            onSuccess: () => {
              onOpenChange(false);
              toasts.add({ title: `Deleted ${target.name}` });
            },
          });
        }}
      >
        {remove.isError ? (
          <Banner
            role="alert"
            title="Mailquilt couldn’t delete the field. Check your connection, then try again."
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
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

  const addButton = useRef<HTMLButtonElement>(null);

  if (loadingFirstTime(fieldsQuery)) {
    return <PageAreaLoading label="Loading custom fields" />;
  }

  const fields = fieldsQuery.data;
  const count = fields?.length ?? 0;
  const atLimit = count >= MAX_CONTACT_FIELDS;

  const body = () => {
    if (fields === undefined) {
      return (
        <LayerCard className="overflow-hidden">
          <LoadFailed
            onRetry={() => fieldsQuery.refetch()}
            retrying={fieldsQuery.isFetching}
            title="Your custom fields didn’t load"
          />
        </LayerCard>
      );
    }

    if (fields.length === 0) {
      return (
        <LayerCard className="overflow-hidden">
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
        </LayerCard>
      );
    }

    return (
      <LayerCard className="overflow-hidden">
        <ul className="divide-y divide-kumo-hairline">
          {fields.map((field) => (
            <li
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
              key={field.id}
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm font-medium break-words text-kumo-strong">
                  {field.name}
                </span>
                <span className="font-mono text-xs text-kumo-subtle">
                  {`{{ ${field.key} }}`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant="outline">{FIELD_TYPE_LABELS[field.type]}</Badge>
                <Button
                  onClick={() => {
                    setEditingField(field);
                    editing.setOpen(true);
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Edit
                </Button>
                <Button
                  aria-label={`Delete ${field.name}`}
                  icon={TrashIcon}
                  onClick={() => {
                    setDeletingField(field);
                    deleting.setOpen(true);
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                />
              </div>
            </li>
          ))}
        </ul>
      </LayerCard>
    );
  };

  return (
    <PageFrame>
      <div className="mq-capped">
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
          description={`Typed attributes you can import, filter by, and insert into campaigns with merge tags. ${formatCount(count)} of ${formatCount(MAX_CONTACT_FIELDS)} used.`}
          title="Custom fields"
          titleDetail={count > 0 ? formatCount(count) : undefined}
        />
        {body()}
      </div>
      <AddFieldDialog
        finalFocus={addButton}
        key={adding.key}
        onExited={adding.handleExited}
        onOpenChange={adding.handleOpenChange}
        open={adding.open}
        organization={organization}
      />
      {editingField === undefined ? null : (
        <EditFieldDialog
          field={editingField}
          key={editing.key}
          onExited={() => {
            editing.handleExited();
            setEditingField(undefined);
          }}
          onOpenChange={editing.handleOpenChange}
          open={editing.open}
          organization={organization}
        />
      )}
      {deletingField === undefined ? null : (
        <DeleteFieldDialog
          field={deletingField}
          key={deleting.key}
          onExited={() => {
            deleting.handleExited();
            setDeletingField(undefined);
          }}
          onOpenChange={deleting.handleOpenChange}
          open={deleting.open}
          organization={organization}
        />
      )}
    </PageFrame>
  );
};
