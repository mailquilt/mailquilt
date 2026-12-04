import { Banner } from "@cloudflare/kumo";
import type { Contact, ContactField, Organization } from "@repo/domain";
import { Predicate } from "effect";
import { useId, useState } from "react";

import { ActionDialog } from "../layout/action-dialog.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useUpdateContact } from "./audience-api.ts";
import {
  CustomFieldInputs,
  draftsFromFields,
  parseCustomFieldDrafts,
} from "./contact-field-inputs.tsx";
import { wrappableAddress } from "./format.ts";

/**
 * Edits a Contact's custom field values using the Organization's defined
 * custom fields. Give it `useDialog`'s `key` and `handleExited` so each
 * opening starts from the Contact's current values.
 */
export const EditContactDialog = ({
  contact,
  customFields,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  contact: Contact;
  customFields: readonly ContactField[];
  finalFocus?: React.RefObject<HTMLElement | null>;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
}) => {
  const update = useUpdateContact(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    draftsFromFields(customFields, contact.fields)
  );

  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (update.isPending) {
      return;
    }

    const parsed = parseCustomFieldDrafts(customFields, drafts, {
      includeCleared: true,
    });

    if (!parsed.ok) {
      setErrors(parsed.errors);

      return;
    }

    setErrors({});
    update.mutate(
      { contactId: contact.id, fields: parsed.patch },
      {
        onSuccess: () => {
          onOpenChange(false);
          toasts.add({
            title: `Saved ${wrappableAddress(contact.email)}`,
          });
        },
      }
    );
  };

  const errorMessage = () => {
    if (!update.isError) {
      return;
    }

    if (Predicate.isTagged(update.error, "InvalidContactFieldValue")) {
      return update.error.message;
    }

    return "Mailquilt couldn’t save the contact. Check your connection, then try again.";
  };

  const problem = errorMessage();

  return (
    <ActionDialog
      actionLabel="Save changes"
      busy={update.isPending}
      description={`Update custom field values for ${contact.email}.`}
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Edit contact"
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        {problem === undefined ? null : (
          <Banner role="alert" title={problem} variant="error" />
        )}
        {customFields.length === 0 ? (
          <p className="text-sm text-kumo-subtle">
            No custom fields are defined for {organization.name} yet. Add them
            under Custom fields to store attributes on contacts.
          </p>
        ) : (
          <CustomFieldInputs
            definitions={customFields}
            drafts={drafts}
            errors={errors}
            onChange={(key, value) => {
              setDrafts((current) => ({ ...current, [key]: value }));
              setErrors((current) =>
                Object.fromEntries(
                  Object.entries(current).filter(
                    ([entryKey]) => entryKey !== key
                  )
                )
              );
            }}
          />
        )}
      </form>
    </ActionDialog>
  );
};
