import { Banner, Checkbox, Input } from "@cloudflare/kumo";
import { ContactEmail, ListIdSchema } from "@repo/domain";
import type { ContactField, List, ListId, Organization } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Option, Predicate, Schema } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { ActionDialog } from "../layout/action-dialog.tsx";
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
} from "./list-copy.ts";

const NO_CUSTOM_FIELDS: readonly ContactField[] = [];

const MAX_LISTS_FOR_NEW_CONTACT = 100;

const LIST_FILTER_THRESHOLD = 5;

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
  const [listFilter, setListFilter] = useState("");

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
    setListFilter("");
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
              isApiErrorTag(error, "ContactAlreadyExists") &&
              stillTheSameAddress
            ) {
              form.setFieldMeta("email", (meta) => ({
                ...meta,
                errorMap: {
                  ...meta.errorMap,
                  onSubmit: {
                    message: `${organization.name} already has a contact with this address.`,
                  },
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
    create.isError && !isApiErrorTag(create.error, "ContactAlreadyExists");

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

              const query = listFilter.trim().toLowerCase();

              const visibleLists =
                query === ""
                  ? lists
                  : lists.filter((list) =>
                      list.name.toLowerCase().includes(query)
                    );

              return (
                <fieldset className="flex flex-col">
                  <legend className="text-base font-medium text-kumo-strong">
                    Subscribe to
                  </legend>
                  <p className="mt-0.5 mb-2 text-sm leading-4.5 text-kumo-subtle">
                    {addContactListsDescription(descriptionLists)}
                    {lists.length > MAX_LISTS_FOR_NEW_CONTACT
                      ? ` Choose up to ${formatCount(MAX_LISTS_FOR_NEW_CONTACT)} lists.`
                      : ""}
                  </p>
                  {lists.length > LIST_FILTER_THRESHOLD ? (
                    <Input
                      aria-label="Filter lists"
                      className="mb-2 w-full max-sm:text-lg pointer-coarse:text-lg"
                      onChange={(event) => setListFilter(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                        }
                      }}
                      placeholder="Filter lists…"
                      size="sm"
                      type="search"
                      value={listFilter}
                    />
                  ) : null}
                  {listError === undefined ? null : (
                    <p className="mb-2 text-sm text-kumo-danger" role="alert">
                      {listError}
                    </p>
                  )}
                  <ul className="-mx-1 flex max-h-44 flex-col overflow-y-auto px-1 wrap-anywhere">
                    {visibleLists.length === 0 ? (
                      <li className="border-y border-kumo-hairline py-3 text-sm text-kumo-subtle">
                        No lists match “{listFilter.trim()}”.
                      </li>
                    ) : (
                      visibleLists.map((list) => {
                        const isChecked = field.state.value.includes(list.id);

                        const atLimit =
                          !isChecked &&
                          field.state.value.length >= MAX_LISTS_FOR_NEW_CONTACT;

                        return (
                          <li
                            className="flex min-h-11 shrink-0 items-center gap-3 border-b border-kumo-hairline py-2 first:border-t"
                            key={list.id}
                          >
                            <Checkbox
                              checked={isChecked}
                              disabled={atLimit}
                              label={list.name}
                              onCheckedChange={(checked) => {
                                if (checked) {
                                  if (
                                    isChecked ||
                                    field.state.value.length >=
                                      MAX_LISTS_FOR_NEW_CONTACT
                                  ) {
                                    return;
                                  }

                                  field.handleChange([
                                    ...field.state.value,
                                    list.id,
                                  ]);
                                } else {
                                  field.handleChange(
                                    field.state.value.filter(
                                      (id) => id !== list.id
                                    )
                                  );
                                }
                              }}
                            />
                            <span className="ml-auto shrink-0 text-sm text-kumo-subtle tabular-nums">
                              {formatCount(list.subscriptions.subscribed)}{" "}
                              subscribed
                            </span>
                          </li>
                        );
                      })
                    )}
                  </ul>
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
