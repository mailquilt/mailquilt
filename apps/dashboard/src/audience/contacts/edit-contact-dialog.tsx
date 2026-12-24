import { Banner } from "@cloudflare/kumo";
import { MAX_TAGS_PER_CONTACT } from "@repo/domain";
import type {
  Contact,
  ContactField,
  ContactFieldValue,
  Organization,
  Tag,
  TagId,
} from "@repo/domain";
import { Predicate } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import { matchApiError } from "../../api-errors.ts";
import { ActionDialog } from "../../layout/action-dialog.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import {
  useAttachTagsBulk,
  useDetachTagsBulk,
  useUpdateContact,
} from "../audience-api.ts";
import { wrappableAddress } from "../format.ts";
import {
  CustomFieldInputs,
  draftsFromFields,
  firstInvalidFieldKey,
  parseCustomFieldDrafts,
} from "./contact-field-inputs.tsx";
import type { CustomFieldInputsHandle } from "./contact-field-inputs.tsx";
import { ContactTagsCard } from "./contact-tags-card.tsx";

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
      ContactTagLimitReached: `Contacts can have at most ${MAX_TAGS_PER_CONTACT} tags. Remove one before adding another.`,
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
      TagNotFound:
        "One of the selected tags no longer exists. Reload the page, then try again.",
    },
  });

const buildDirtyFieldPatch = (
  contact: Contact,
  patch: Readonly<Record<string, ContactFieldValue | null>>
) => {
  const dirtyPatch: Record<string, ContactFieldValue | null> = {};

  for (const [key, nextValue] of Object.entries(patch)) {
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

  return dirtyPatch;
};

const diffStagedTags = (
  initialTags: readonly Contact["tags"][number][],
  desiredTags: readonly Contact["tags"][number][]
) => {
  const initialTagIds = new Set(initialTags.map((item) => item.id));
  const desiredTagIds = new Set(desiredTags.map((item) => item.id));
  const tagsToAttach: TagId[] = [];
  const tagsToDetach: TagId[] = [];

  for (const item of desiredTags) {
    if (!initialTagIds.has(item.id)) {
      tagsToAttach.push(item.id);
    }
  }

  for (const item of initialTags) {
    if (!desiredTagIds.has(item.id)) {
      tagsToDetach.push(item.id);
    }
  }

  return { tagsToAttach, tagsToDetach };
};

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
  const attachTags = useAttachTagsBulk(organization.id);
  const detachTags = useDetachTagsBulk(organization.id);
  const { isPending: updatePending, reset: resetUpdate } = update;
  const toasts = useConfirmationToast();
  const formId = useId();
  const customFieldInputs = useRef<CustomFieldInputsHandle>(null);
  const [submissionAttempt, setSubmissionAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<Error | null>(null);

  const [edits, setEdits] = useState<Record<string, string>>({});

  const [stagedTags, setStagedTags] = useState<
    readonly Contact["tags"][number][] | null
  >(null);

  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const contactId = contact?.id;
  const [trackedContactId, setTrackedContactId] = useState(contactId);
  const [wasOpen, setWasOpen] = useState(open);

  if (trackedContactId !== contactId || (open && !wasOpen)) {
    setTrackedContactId(contactId);
    setWasOpen(open);
    setEdits({});
    setStagedTags(null);
    setErrors({});
    setSaveError(null);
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

  const displayedTags = stagedTags ?? contact?.tags ?? [];

  const drafts =
    contact === undefined
      ? {}
      : {
          ...draftsFromFields(customFields, contact.fields),
          ...edits,
        };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();

    if (contact === undefined || saving || update.isPending) {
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

    const dirtyPatch = buildDirtyFieldPatch(contact, parsed.patch);

    const { tagsToAttach, tagsToDetach } = diffStagedTags(
      contact.tags,
      displayedTags
    );

    setErrors({});
    setSaveError(null);

    const hasFieldChanges = Object.keys(dirtyPatch).length > 0;
    const hasTagChanges = tagsToAttach.length > 0 || tagsToDetach.length > 0;

    if (!hasFieldChanges && !hasTagChanges) {
      onOpenChange(false);

      return;
    }

    setSaving(true);

    try {
      if (hasFieldChanges) {
        await update.mutateAsync({ contactId: contact.id, fields: dirtyPatch });
      }

      const [firstDetach, ...restDetach] = tagsToDetach;

      if (firstDetach !== undefined) {
        await detachTags.mutateAsync({
          contactIds: [contact.id],
          tagIds: [firstDetach, ...restDetach],
        });
      }

      const [firstAttach, ...restAttach] = tagsToAttach;

      if (firstAttach !== undefined) {
        await attachTags.mutateAsync({
          contactIds: [contact.id],
          tagIds: [firstAttach, ...restAttach],
        });
      }

      setSaving(false);
      onOpenChange(false);
      toasts.add({
        title: `Saved ${wrappableAddress(contact.email)}`,
      });
    } catch (error) {
      setSaving(false);

      if (error instanceof Error) {
        setSaveError(error);
      }
    }
  };

  const activeError = saveError ?? (update.isError ? update.error : null);

  const problem =
    activeError === null ? undefined : editContactFailureMessage(activeError);

  const hasCustomFields = customFields.length > 0;
  const busy = saving || update.isPending;

  return (
    <ActionDialog
      actionLabel="Save changes"
      busy={busy}
      description={editContactDescription(contact, hasCustomFields)}
      dismissLabel="Cancel"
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
            disabled={busy}
            organization={organization}
            staged={{
              onAttach: (tag) => {
                setSaveError(null);
                setStagedTags((current) => {
                  const base = current ?? contact.tags;

                  if (base.some((item) => item.id === tag.id)) {
                    return base;
                  }

                  return [...base, tag];
                });
              },
              onDetach: (tagId: TagId) => {
                setSaveError(null);
                setStagedTags((current) =>
                  (current ?? contact.tags).filter((item) => item.id !== tagId)
                );
              },
              tags: displayedTags,
            }}
            tags={tags}
            variant="embedded"
          />
        )}
        <form
          className={
            hasCustomFields || problem !== undefined
              ? "flex flex-col gap-5"
              : "hidden"
          }
          id={formId}
          noValidate
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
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

                setSaveError(null);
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
