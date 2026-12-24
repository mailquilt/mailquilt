import { Banner } from "@cloudflare/kumo";
import { ListName } from "@repo/domain";
import type { List, Organization } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Schema } from "effect";
import { useEffect, useId, useRef } from "react";

import { matchApiError } from "../../api-errors.ts";
import { FormField } from "../../forms/form-field.tsx";
import { submitForm } from "../../forms/submit-form.ts";
import { ActionDialog } from "../../layout/action-dialog.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import { useRenameList } from "../audience-api.ts";

const RenameListSchema = Schema.Struct({ name: ListName });

const renameListFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t rename the list. Check your connection, then try again.",
    overrides: {
      InsufficientScope:
        "You don’t have permission to rename lists in this organization.",
      ListNotFound:
        "This list no longer exists. Reload the page, then try again.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

/**
 * Renames a List while keeping its double opt-in mode and confirmation email
 * intact. Give it `useDialog`'s `key` and `handleExited` so each opening
 * starts from the List's current name.
 */
export const RenameListDialog = ({
  finalFocus,
  list,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  finalFocus: React.RefObject<HTMLElement | null>;
  list: List | undefined;
  /** `useDialog`'s `handleExited`, so it starts fresh after each close. */
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
}) => {
  const rename = useRenameList(organization.id);
  const { isPending: renamePending, reset: resetRename } = rename;
  const toasts = useConfirmationToast();
  const formId = useId();
  const nameField = useRef<HTMLInputElement>(null);

  const currentName = list?.name ?? "";

  const form = useForm({
    defaultValues: { name: currentName },
    onSubmit: ({ value }) => {
      if (list === undefined || rename.isPending) {
        return;
      }

      const { name } = Schema.decodeSync(RenameListSchema)(value);

      if (name === list.name) {
        onOpenChange(false);

        return;
      }

      rename.mutate(
        {
          doubleOptIn: list.doubleOptIn,
          listId: list.id,
          name,
        },
        {
          onSuccess: (updated) => {
            onOpenChange(false);
            toasts.add({ title: `Renamed to ${updated.name}` });
          },
        }
      );
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(RenameListSchema) },
  });

  const prevOpenRef = useRef(open);
  const prevListIdRef = useRef(list?.id);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    const listChanged = list?.id !== prevListIdRef.current;
    prevOpenRef.current = open;
    prevListIdRef.current = list?.id;

    if (justOpened || (open && listChanged)) {
      form.reset({ name: currentName });

      if (!renamePending) {
        resetRename();
      }
    }
  }, [currentName, form, list?.id, open, renamePending, resetRename]);

  return (
    <ActionDialog
      actionLabel="Save name"
      busy={rename.isPending}
      description="The new name appears across campaigns, contacts, and subscriber preference pages."
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={nameField}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Rename list"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        {rename.isError ? (
          <Banner
            role="alert"
            title={renameListFailureMessage(rename.error)}
            variant="error"
          />
        ) : null}
        <form.Field
          listeners={{
            onChange: () => {
              if (rename.isError) {
                rename.reset();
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
              label="List name"
              placeholder="Weekly news"
              ref={nameField}
              size="base"
            />
          )}
        </form.Field>
      </form>
    </ActionDialog>
  );
};
