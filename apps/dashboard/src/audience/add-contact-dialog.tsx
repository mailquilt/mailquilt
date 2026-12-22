import { Banner } from "@cloudflare/kumo";
import { ContactEmail, ListIdSchema } from "@repo/domain";
import type { ContactField, List, ListId, Organization } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Option, Predicate, Schema } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { SearchablePickerList } from "../layout/searchable-picker.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useCreateContact } from "./audience-api.ts";
import {
  CustomFieldInputs,
  draftsFromFields,
  firstInvalidFieldKey,
  parseCustomFieldDrafts,
} from "./contact-field-inputs.tsx";
import type { CustomFieldInputsHandle } from "./contact-field-inputs.tsx";
import { formatCount, sentenceEnd, wrappableAddress } from "./format.ts";
import {
  addContactListsDescription,
  addedContactListsDescription,
  listPickerDetail,
} from "./list-copy.ts";

const NO_CUSTOM_FIELDS: readonly ContactField[] = [];

const MAX_LISTS_FOR_NEW_CONTACT = 100;

const FieldIssue = Schema.Struct({ message: Schema.String });

const decodeFieldIssue = Schema.decodeUnknownOption(FieldIssue);

const NewContact = Schema.Struct({
  email: ContactEmail,
  listIds: Schema.Array(ListIdSchema).check(
    Schema.isMaxLength(MAX_LISTS_FOR_NEW_CONTACT, {
      message: `Choose up to ${MAX_LISTS_FOR_NEW_CONTACT} lists when adding a contact.`,
    })
  ),
});

const selectedLists = (lists: readonly List[], ids: readonly string[]) =>
  lists.filter((list) => ids.includes(list.id));

const addressBlockedMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "This email address was blocked by your organization’s address check rules.",
    overrides: {
      AddressBlocked: (failure) => {
        if (
          Predicate.hasProperty(failure, "detail") &&
          Predicate.isString(failure.detail)
        ) {
          const detail = failure.detail.trim();

          if (detail !== "") {
            return detail;
          }
        }

        return "This email address was blocked by your organization’s address check rules.";
      },
    },
  });

const addContactFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t add the contact. Check your connection, then try again.",
    overrides: {
      InsufficientScope:
        "You don’t have permission to add contacts to this organization.",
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

        return "One of the custom field values isn’t valid. Check the fields and try again.";
      },
      ListNotFound:
        "One of the lists you chose no longer exists. Reload the page, then try again.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

/**
 * Adds one Contact, optionally subscribed to Lists, which start as
 * `preselected` (the List the table is filtered by), and with optional custom
 * field values. An address the Organization already has is reported on the
 * field, whatever its case. Give it `useDialog`'s `key` and `handleExited`, so
 * each opening starts empty.
 */
export const AddContactDialog = ({
  customFields = NO_CUSTOM_FIELDS,
  finalFocus,
  lists,
  onExited,
  onOpenChange,
  open,
  organization,
  preselected,
}: {
  customFields?: readonly ContactField[];
  finalFocus: React.RefObject<HTMLElement | null>;
  lists: readonly List[];
  /** `useDialog`'s `handleExited`, so it starts fresh after each close. */
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
  preselected: readonly ListId[];
}) => {
  const create = useCreateContact(organization.id);
  const { isPending: createPending, reset: resetCreate } = create;
  const toasts = useConfirmationToast();
  const formId = useId();
  const emailField = useRef<HTMLInputElement>(null);
  const customFieldInputs = useRef<CustomFieldInputsHandle>(null);
  const [submissionAttempt, setSubmissionAttempt] = useState(0);

  const [fieldDrafts, setFieldDrafts] = useState<Record<string, string>>(() =>
    draftsFromFields(customFields)
  );

  const [fieldErrors, setFieldErrors] = useState<
    Readonly<Record<string, string>>
  >({});

  const [wasOpen, setWasOpen] = useState(open);

  if (open && !wasOpen) {
    setWasOpen(true);
    setFieldDrafts(draftsFromFields(customFields));
    setFieldErrors({});
    setSubmissionAttempt(0);
  } else if (!open && wasOpen) {
    setWasOpen(false);
  }

  const blank: typeof NewContact.Encoded = { email: "", listIds: preselected };

  const form = useForm({
    defaultValues: blank,
    onSubmit: ({ value }) => {
      if (create.isPending) {
        return;
      }

      const { email, listIds } = Schema.decodeSync(NewContact)(value);

      const parsedFields = parseCustomFieldDrafts(customFields, fieldDrafts, {
        includeCleared: false,
      });

      if (!parsedFields.ok) {
        setSubmissionAttempt((count) => count + 1);
        setFieldErrors(parsedFields.errors);

        const firstInvalid = firstInvalidFieldKey(
          customFields,
          parsedFields.errors
        );

        if (firstInvalid !== undefined) {
          customFieldInputs.current?.focusField(firstInvalid);
        }

        return;
      }

      setFieldErrors({});
      const hasFields = Object.keys(parsedFields.patch).length > 0;

      create.mutate(
        hasFields
          ? { email, fields: parsedFields.patch, listIds }
          : { email, listIds },
        {
          onError: (error) => {
            const stillTheSameAddress =
              form.getFieldValue("email") === value.email;

            if (
              (isApiErrorTag(error, "ContactAlreadyExists") ||
                isApiErrorTag(error, "AddressBlocked")) &&
              stillTheSameAddress
            ) {
              const message = isApiErrorTag(error, "ContactAlreadyExists")
                ? `${organization.name} already has a contact with this address.`
                : addressBlockedMessage(error);

              form.setFieldMeta("email", (meta) => ({
                ...meta,
                errorMap: {
                  ...meta.errorMap,
                  onSubmit: { message },
                },
              }));
              emailField.current?.focus();
            }
          },
          onSuccess: (contact) => {
            const chosenLists = selectedLists(lists, listIds);
            onOpenChange(false);
            toasts.add({
              description: addedContactListsDescription(
                chosenLists,
                contact.subscriptions
              ),
              title: `Added ${wrappableAddress(contact.email)}`,
            });
          },
        }
      );
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(NewContact) },
  });

  const prevOpenRef = useRef(open);
  const preselectedRef = useRef(preselected);

  useEffect(() => {
    preselectedRef.current = preselected;
  }, [preselected]);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;

    if (justOpened) {
      form.reset({ email: "", listIds: preselectedRef.current });

      if (!createPending) {
        resetCreate();
      }
    }
  }, [createPending, form, open, resetCreate]);

  const clearCreateError = () => {
    if (create.isError) {
      create.reset();
    }
  };

  const failedOtherwise =
    create.isError &&
    !isApiErrorTag(create.error, "ContactAlreadyExists") &&
    !isApiErrorTag(create.error, "AddressBlocked");

  return (
    <ActionDialog
      actionLabel="Add contact"
      busy={create.isPending}
      description={`Only add people who agreed to get email from ${sentenceEnd(organization.name)}`}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={emailField}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Add a contact"
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        {failedOtherwise ? (
          <Banner
            role="alert"
            title={addContactFailureMessage(create.error)}
            variant="error"
          />
        ) : null}
        <form.Field listeners={{ onChange: clearCreateError }} name="email">
          {(field) => (
            <FormField
              autoComplete="off"
              className="w-full"
              field={field}
              inputMode="email"
              label="Email address"
              placeholder="name@example.com"
              ref={emailField}
              size="base"
              type="email"
            />
          )}
        </form.Field>
        {lists.length === 0 ? null : (
          <form.Field listeners={{ onChange: clearCreateError }} name="listIds">
            {(field) => {
              const chosenLists = selectedLists(lists, field.state.value);

              const descriptionLists =
                chosenLists.length > 0 ? chosenLists : lists;

              const listError = Option.getOrUndefined(
                Option.map(
                  decodeFieldIssue(field.state.meta.errors.at(0)),
                  (issue) => issue.message
                )
              );

              const selectedIds = new Set(field.state.value);
              const atLimit = selectedIds.size >= MAX_LISTS_FOR_NEW_CONTACT;

              const listOptions = lists.map((list) => {
                const isChecked = selectedIds.has(list.id);

                return {
                  detail: listPickerDetail(list),
                  disabled: !isChecked && atLimit,
                  id: list.id,
                  label: list.name,
                };
              });

              const toggleList = (id: string) => {
                const matched = lists.find((item) => item.id === id);

                if (matched === undefined) {
                  return;
                }

                if (selectedIds.has(matched.id)) {
                  field.handleChange(
                    field.state.value.filter((item) => item !== matched.id)
                  );

                  return;
                }

                if (field.state.value.length >= MAX_LISTS_FOR_NEW_CONTACT) {
                  return;
                }

                field.handleChange([...field.state.value, matched.id]);
              };

              return (
                <fieldset className="flex flex-col gap-2">
                  <legend className="text-base font-medium text-kumo-strong">
                    Subscribe to
                  </legend>
                  <p className="text-sm leading-4.5 text-kumo-subtle">
                    {addContactListsDescription(descriptionLists)}
                    {lists.length > MAX_LISTS_FOR_NEW_CONTACT
                      ? ` Choose up to ${formatCount(MAX_LISTS_FOR_NEW_CONTACT)} lists.`
                      : ""}
                  </p>
                  {listError === undefined ? null : (
                    <p className="text-sm text-kumo-danger" role="alert">
                      {listError}
                    </p>
                  )}
                  <SearchablePickerList
                    emptyMessage="No matching lists"
                    invalid={listError !== undefined}
                    itemPlural="lists"
                    itemSingular="list"
                    label="Lists"
                    maxHeight={176}
                    mode="multiple"
                    onSelect={toggleList}
                    options={listOptions}
                    searchPlaceholder="Search lists"
                    values={field.state.value}
                  />
                  {field.state.value.length === 0 ? null : (
                    <div className="flex items-center justify-between text-xs text-kumo-subtle">
                      <span className="tabular-nums">
                        {formatCount(field.state.value.length)}{" "}
                        {field.state.value.length === 1 ? "list" : "lists"}{" "}
                        selected
                      </span>
                      <button
                        className="inline-flex min-h-6 cursor-pointer items-center rounded px-1.5 font-medium text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-kumo-focus"
                        onClick={() => field.handleChange([])}
                        type="button"
                      >
                        Clear selection
                      </button>
                    </div>
                  )}
                </fieldset>
              );
            }}
          </form.Field>
        )}
        <CustomFieldInputs
          definitions={customFields}
          drafts={fieldDrafts}
          errors={fieldErrors}
          onChange={(key, value) => {
            clearCreateError();
            setFieldDrafts((current) => ({ ...current, [key]: value }));
            setFieldErrors((current) =>
              Object.fromEntries(
                Object.entries(current).filter(([entryKey]) => entryKey !== key)
              )
            );
          }}
          ref={customFieldInputs}
          submissionAttempt={submissionAttempt}
        />
      </form>
    </ActionDialog>
  );
};
