import { Banner } from "@cloudflare/kumo";
import { MAX_TAGS_PER_CONTACT, MAX_TAGS_PER_ORGANIZATION } from "@repo/domain";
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
  useCreateTag,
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
      TagAlreadyExists:
        "That tag already exists. Pick it from the list instead.",
      TagLimitReached: `Tag limit reached (${MAX_TAGS_PER_ORGANIZATION} of ${MAX_TAGS_PER_ORGANIZATION}). Delete an unused tag before creating another.`,
      TagNotFound:
        "One of the selected tags no longer exists. Reload the page, then try again.",
    },
  });

const effectiveContactFields = (
  baseFields: Contact["fields"] | undefined,
  savedFields: Readonly<Record<string, ContactFieldValue | null>>
) => {
  if (baseFields === undefined) {
    return {};
  }

  const entries: [string, ContactFieldValue][] = [];

  for (const [key, value] of Object.entries(baseFields)) {
    if (Object.hasOwn(savedFields, key)) {
      const override = savedFields[key];

      if (override !== null && override !== undefined) {
        entries.push([key, override]);
      }

      continue;
    }

    entries.push([key, value]);
  }

  for (const [key, value] of Object.entries(savedFields)) {
    if (value !== null && !Object.hasOwn(baseFields, key)) {
      entries.push([key, value]);
    }
  }

  return Object.fromEntries(entries);
};

const buildDirtyFieldPatch = (
  currentFields: Readonly<Record<string, ContactFieldValue>>,
  patch: Readonly<Record<string, ContactFieldValue | null>>
) => {
  const dirtyPatch: Record<string, ContactFieldValue | null> = {};

  for (const [key, nextValue] of Object.entries(patch)) {
    const hadInitial = Object.hasOwn(currentFields, key);
    const initialValue = hadInitial ? currentFields[key] : undefined;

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

const formatEditContactError = (
  activeError: Error | null,
  completed: readonly string[]
) => {
  if (activeError === null) {
    return;
  }

  const baseMessage = editContactFailureMessage(activeError);

  return completed.length > 0
    ? `Saved ${completed.join(" and ")}, but couldn’t finish saving: ${baseMessage}`
    : baseMessage;
};

const removeTagName = (names: readonly string[], target: string) =>
  names.filter((item) => item.toLowerCase() !== target.toLowerCase());

const addTagName = (names: readonly string[], name: string) =>
  names.some((item) => item.toLowerCase() === name.toLowerCase())
    ? names
    : [...names, name];

const mergeCreatedTags = (
  base: readonly Contact["tags"][number][],
  createdTags: readonly Tag[]
) => {
  const next = [...base];

  for (const created of createdTags) {
    if (!next.some((item) => item.id === created.id)) {
      next.push({ id: created.id, name: created.name });
    }
  }

  return next;
};

const removeCreatedTagNames = (
  current: readonly string[],
  createdTags: readonly Tag[]
) => {
  let next = current;

  for (const created of createdTags) {
    next = removeTagName(next, created.name);
  }

  return next;
};

const applyEditContactMutations = async ({
  attachTags,
  completed,
  contact,
  createTag,
  detachTags,
  dirtyPatch,
  onCreatedTags,
  onFieldsSaved,
  stagedNewTagNames,
  tagsToAttach,
  tagsToDetach,
  update,
}: {
  readonly attachTags: ReturnType<typeof useAttachTagsBulk>;
  readonly completed: string[];
  readonly contact: Contact;
  readonly createTag: ReturnType<typeof useCreateTag>;
  readonly detachTags: ReturnType<typeof useDetachTagsBulk>;
  readonly dirtyPatch: Readonly<Record<string, ContactFieldValue | null>>;
  readonly onCreatedTags: (created: readonly Tag[]) => void;
  readonly onFieldsSaved: (
    savedPatch: Readonly<Record<string, ContactFieldValue | null>>
  ) => void;
  readonly stagedNewTagNames: readonly string[];
  readonly tagsToAttach: readonly TagId[];
  readonly tagsToDetach: readonly TagId[];
  readonly update: ReturnType<typeof useUpdateContact>;
}) => {
  if (Object.keys(dirtyPatch).length > 0) {
    await update.mutateAsync({ contactId: contact.id, fields: dirtyPatch });
    completed.push("custom fields");
    onFieldsSaved(dirtyPatch);
  }

  const [firstDetach, ...restDetach] = tagsToDetach;

  if (firstDetach !== undefined) {
    await detachTags.mutateAsync({
      contactIds: [contact.id],
      tagIds: [firstDetach, ...restDetach],
    });
    completed.push("removed tags");
  }

  const settledTags = await Promise.allSettled(
    stagedNewTagNames.map((name) => createTag.mutateAsync(name))
  );

  const createdTags: Tag[] = [];
  let firstTagError: unknown;
  let hasTagError = false;

  for (const result of settledTags) {
    if (result.status === "fulfilled") {
      createdTags.push(result.value);
    } else if (!hasTagError) {
      hasTagError = true;
      firstTagError = result.reason;
    }
  }

  if (createdTags.length > 0) {
    completed.push("new tags");
    onCreatedTags(createdTags);
  }

  if (hasTagError) {
    throw firstTagError;
  }

  const [firstAttach, ...restAttach] = [
    ...tagsToAttach,
    ...createdTags.map((created) => created.id),
  ];

  if (firstAttach !== undefined) {
    await attachTags.mutateAsync({
      contactIds: [contact.id],
      tagIds: [firstAttach, ...restAttach],
    });
  }
};

const useResetUpdateOnOpen = (
  open: boolean,
  contactId: Contact["id"] | undefined,
  updatePending: boolean,
  resetUpdate: () => void
) => {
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
};

const hasPendingTagChanges = (
  tagsToAttach: readonly TagId[],
  tagsToDetach: readonly TagId[],
  stagedNewTagNames: readonly string[]
) =>
  tagsToAttach.length > 0 ||
  tagsToDetach.length > 0 ||
  stagedNewTagNames.length > 0;

const editContactFormClassName = (
  hasCustomFields: boolean,
  problem: string | undefined
) =>
  hasCustomFields || problem !== undefined ? "flex flex-col gap-5" : "hidden";

const buildFormDrafts = (
  contact: Contact | undefined,
  currentFields: Contact["fields"],
  customFields: readonly ContactField[],
  edits: Readonly<Record<string, string>>
) =>
  contact === undefined
    ? {}
    : { ...draftsFromFields(customFields, currentFields), ...edits };

const appendUniqueTag = (
  base: readonly Contact["tags"][number][],
  tag: Contact["tags"][number]
) => (base.some((item) => item.id === tag.id) ? base : [...base, tag]);

const EditContactTagsSection = ({
  busy,
  contact,
  displayedTags,
  onClearError,
  organization,
  setStagedNewTagNames,
  setStagedTags,
  stagedNewTagNames,
  tags,
}: {
  readonly busy: boolean;
  readonly contact: Contact | undefined;
  readonly displayedTags: readonly Contact["tags"][number][];
  readonly onClearError: () => void;
  readonly organization: Organization;
  readonly setStagedNewTagNames: React.Dispatch<
    React.SetStateAction<readonly string[]>
  >;
  readonly setStagedTags: React.Dispatch<
    React.SetStateAction<readonly Contact["tags"][number][] | null>
  >;
  readonly stagedNewTagNames: readonly string[];
  readonly tags: readonly Tag[];
}) => {
  if (contact === undefined) {
    return null;
  }

  return (
    <ContactTagsCard
      contact={contact}
      disabled={busy}
      organization={organization}
      staged={{
        onAttach: (tag) => {
          onClearError();
          setStagedTags((current) =>
            appendUniqueTag(current ?? contact.tags, tag)
          );
        },
        onCreate: (name) => {
          onClearError();
          setStagedNewTagNames((current) => addTagName(current, name));
        },
        onDetach: (tagId: TagId) => {
          onClearError();
          setStagedTags((current) =>
            (current ?? contact.tags).filter((item) => item.id !== tagId)
          );
        },
        onRemovePendingNew: (name) => {
          onClearError();
          setStagedNewTagNames((current) => removeTagName(current, name));
        },
        pendingNewNames: stagedNewTagNames,
        tags: displayedTags,
      }}
      tags={tags}
      variant="embedded"
    />
  );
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
  const createTag = useCreateTag(organization.id);
  const { isPending: updatePending, reset: resetUpdate } = update;
  const toasts = useConfirmationToast();
  const formId = useId();
  const customFieldInputs = useRef<CustomFieldInputsHandle>(null);
  const [submissionAttempt, setSubmissionAttempt] = useState(0);
  const [saving, setSaving] = useState(false);

  const [saveError, setSaveError] = useState<{
    readonly completed: readonly string[];
    readonly error: Error;
  } | null>(null);

  const [edits, setEdits] = useState<Record<string, string>>({});

  const [savedFields, setSavedFields] = useState<
    Readonly<Record<string, ContactFieldValue | null>>
  >({});

  const [stagedTags, setStagedTags] = useState<
    readonly Contact["tags"][number][] | null
  >(null);

  const [stagedNewTagNames, setStagedNewTagNames] = useState<readonly string[]>(
    []
  );

  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const contactId = contact?.id;
  const [trackedContactId, setTrackedContactId] = useState(contactId);
  const [wasOpen, setWasOpen] = useState(open);

  if (trackedContactId !== contactId || (open && !wasOpen)) {
    setTrackedContactId(contactId);
    setWasOpen(open);
    setEdits({});
    setSavedFields({});
    setStagedTags(null);
    setStagedNewTagNames([]);
    setErrors({});
    setSaveError(null);
    setSubmissionAttempt(0);
  } else if (wasOpen !== open) {
    setWasOpen(open);
  }

  useResetUpdateOnOpen(open, contactId, updatePending, resetUpdate);

  const currentFields = effectiveContactFields(contact?.fields, savedFields);

  const displayedTags = stagedTags ?? contact?.tags ?? [];
  const drafts = buildFormDrafts(contact, currentFields, customFields, edits);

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

    const dirtyPatch = buildDirtyFieldPatch(currentFields, parsed.patch);

    const { tagsToAttach, tagsToDetach } = diffStagedTags(
      contact.tags,
      displayedTags
    );

    setErrors({});
    setSaveError(null);

    const hasFieldChanges = Object.keys(dirtyPatch).length > 0;

    const hasTagChanges = hasPendingTagChanges(
      tagsToAttach,
      tagsToDetach,
      stagedNewTagNames
    );

    if (!hasFieldChanges && !hasTagChanges) {
      onOpenChange(false);

      return;
    }

    setSaving(true);
    const completed: string[] = [];

    try {
      await applyEditContactMutations({
        attachTags,
        completed,
        contact,
        createTag,
        detachTags,
        dirtyPatch,
        onCreatedTags: (createdTags) => {
          setStagedNewTagNames((current) =>
            removeCreatedTagNames(current, createdTags)
          );
          setStagedTags((current) =>
            mergeCreatedTags(current ?? contact.tags, createdTags)
          );
        },
        onFieldsSaved: (savedPatch) => {
          setSavedFields((current) => ({ ...current, ...savedPatch }));
          setEdits({});
        },
        stagedNewTagNames,
        tagsToAttach,
        tagsToDetach,
        update,
      });

      setSaving(false);
      onOpenChange(false);
      toasts.add({
        title: `Saved ${wrappableAddress(contact.email)}`,
      });
    } catch (error) {
      setSaving(false);

      if (error instanceof Error) {
        setSaveError({ completed, error });
      }
    }
  };

  const activeError =
    saveError?.error ?? (update.isError ? update.error : null);

  const problem = formatEditContactError(
    activeError,
    saveError?.completed ?? []
  );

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
        <EditContactTagsSection
          busy={busy}
          contact={contact}
          displayedTags={displayedTags}
          onClearError={() => setSaveError(null)}
          organization={organization}
          setStagedNewTagNames={setStagedNewTagNames}
          setStagedTags={setStagedTags}
          stagedNewTagNames={stagedNewTagNames}
          tags={tags}
        />
        <form
          className={editContactFormClassName(hasCustomFields, problem)}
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
