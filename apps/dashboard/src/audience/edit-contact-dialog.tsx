import { Banner } from "@cloudflare/kumo";
import type {
  Contact,
  ContactField,
  ContactFieldValue,
  Organization,
  Tag,
} from "@repo/domain";
import { Predicate } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useUpdateContact } from "./audience-api.ts";
import {
  CustomFieldInputs,
  draftsFromFields,
  firstInvalidFieldKey,
  parseCustomFieldDrafts,
} from "./contact-field-inputs.tsx";
import type { CustomFieldInputsHandle } from "./contact-field-inputs.tsx";
import { ContactTagsCard } from "./contact-tags-card.tsx";
import { wrappableAddress } from "./format.ts";

const NO_TAGS: readonly Tag[] = [];

const editContactDescription = (
  contact: Contact | undefined,
  hasCustomFields: boolean
) => {
  if (contact === undefined) {
    return "";
  }

  return hasCustomFields
    ? `Manage tags and custom field values for ${contact.email}.`
    : `Manage tags for ${contact.email}.`;
};

const editContactFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save the contact. Check your connection, then try again.",
    overrides: {
      ContactNotFound:
        "This contact no longer exists. Reload the page, then try again.",
      InsufficientScope:
        "You don’t have permission to update contacts in this organization.",
      InvalidContactFieldValue: (failure) => {
        if (
          Predicate.hasProperty(failure, "detail") &&
          Predicate.isString(failure.detail)
        ) {
          const detail = failure.detail.trim();

          if (detail !== "") {
            return detail;
          }
        }

        return "One of the custom field values isn’t valid. Check your entries and try again.";
      },
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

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
  tags = NO_TAGS,
}: {
  contact: Contact | undefined;
  customFields: readonly ContactField[];
  finalFocus: React.RefObject<HTMLElement | null>;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
  tags?: readonly Tag[];
}) => {
  const update = useUpdateContact(organization.id);
  const { isPending: updatePending, reset: resetUpdate } = update;
  const toasts = useConfirmationToast();
  const formId = useId();
  const customFieldInputs = useRef<CustomFieldInputsHandle>(null);
  const [submissionAttempt, setSubmissionAttempt] = useState(0);

  const [edits, setEdits] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const contactId = contact?.id;
  const [trackedContactId, setTrackedContactId] = useState(contactId);
  const [wasOpen, setWasOpen] = useState(open);

  if (trackedContactId !== contactId || (open && !wasOpen)) {
    setTrackedContactId(contactId);
    setWasOpen(open);
    setEdits({});
    setErrors({});
    setSubmissionAttempt(0);
  } else if (wasOpen !== open) {
    setWasOpen(open);
  }

  const prevOpenRef = useRef(open);
  const prevContactIdRef = useRef(contactId);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    const contactChanged = contactId !== prevContactIdRef.current;
    prevOpenRef.current = open;
    prevContactIdRef.current = contactId;

    if ((justOpened || (open && contactChanged)) && !updatePending) {
      resetUpdate();
    }
  }, [contactId, open, resetUpdate, updatePending]);

  const drafts =
    contact === undefined
      ? {}
      : {
          ...draftsFromFields(customFields, contact.fields),
          ...edits,
        };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (contact === undefined || update.isPending) {
      return;
    }

    const parsed = parseCustomFieldDrafts(customFields, edits, {
      includeCleared: true,
    });

    if (!parsed.ok) {
      setSubmissionAttempt((count) => count + 1);
      setErrors(parsed.errors);

      const firstInvalid = firstInvalidFieldKey(customFields, parsed.errors);

      if (firstInvalid !== undefined) {
        customFieldInputs.current?.focusField(firstInvalid);
      }

      return;
    }

    const dirtyPatch: Record<string, ContactFieldValue | null> = {};

    for (const [key, nextValue] of Object.entries(parsed.patch)) {
      const hadInitial = Object.hasOwn(contact.fields, key);
      const initialValue = hadInitial ? contact.fields[key] : undefined;

      if (nextValue === null) {
        if (hadInitial) {
          dirtyPatch[key] = null;
        }

        continue;
      }

      if (!hadInitial || !Object.is(nextValue, initialValue)) {
        dirtyPatch[key] = nextValue;
      }
    }

    setErrors({});

    if (Object.keys(dirtyPatch).length === 0) {
      onOpenChange(false);

      return;
    }

    update.mutate(
      { contactId: contact.id, fields: dirtyPatch },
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

  const problem = update.isError
    ? editContactFailureMessage(update.error)
    : undefined;

  const hasCustomFields = customFields.length > 0;

  return (
    <ActionDialog
      actionLabel={hasCustomFields ? "Save changes" : "Done"}
      busy={update.isPending}
      description={editContactDescription(contact, hasCustomFields)}
      dismissLabel={hasCustomFields ? "Cancel" : "Close"}
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Edit contact"
    >
      <div className="flex flex-col gap-5">
        {contact === undefined ? null : (
          <ContactTagsCard
            contact={contact}
            organization={organization}
            tags={tags}
            variant="embedded"
          />
        )}
        <form
          className="flex flex-col gap-5"
          id={formId}
          noValidate
          onSubmit={handleSubmit}
        >
          {problem === undefined ? null : (
            <Banner role="alert" title={problem} variant="error" />
          )}
          {hasCustomFields ? (
            <CustomFieldInputs
              definitions={customFields}
              drafts={drafts}
              errors={errors}
              onChange={(key, value) => {
                if (update.isError) {
                  update.reset();
                }

                setEdits((current) => ({ ...current, [key]: value }));
                setErrors((current) =>
                  Object.fromEntries(
                    Object.entries(current).filter(
                      ([entryKey]) => entryKey !== key
                    )
                  )
                );
              }}
              ref={customFieldInputs}
              submissionAttempt={submissionAttempt}
            />
          ) : null}
        </form>
      </div>
    </ActionDialog>
  );
};
