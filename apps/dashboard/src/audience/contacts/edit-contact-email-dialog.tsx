import { Banner, Input } from "@cloudflare/kumo";
import { ContactEmail } from "@repo/domain";
import type { Contact, Organization } from "@repo/domain";
import { Option, Predicate, Schema } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../../api-errors.ts";
import { ActionDialog } from "../../layout/action-dialog.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import { useUpdateContact } from "../audience-api.ts";
import { wrappableAddress } from "../format.ts";

const DUPLICATE_EMAIL_ERROR =
  "Another contact already uses this email address. Mailquilt doesn’t merge contacts.";

const decodeContactEmail = Schema.decodeUnknownOption(ContactEmail);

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

const editEmailFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t update the email address. Check your connection, then try again.",
    overrides: {
      ContactNotFound:
        "This contact no longer exists. Reload the page, then try again.",
      InsufficientScope:
        "You don’t have permission to update contacts in this organization.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

/**
 * Edits a Contact's email address in place. Rejects case-insensitive duplicates
 * on the field itself rather than silently merging Contacts. Give it
 * `useDialog`'s `key` and `handleExited` so each opening starts from the
 * Contact's current address.
 */
export const EditContactEmailDialog = ({
  contact,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  contact: Contact;
  finalFocus: React.RefObject<HTMLElement | null>;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
}) => {
  const update = useUpdateContact(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const inputId = useId();
  const labelId = `${inputId}-label`;
  const errorId = `${inputId}-error`;
  const emailInput = useRef<HTMLInputElement>(null);

  const [value, setValue] = useState(contact.email);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [submissionAttempt, setSubmissionAttempt] = useState(0);
  const [trackedContactId, setTrackedContactId] = useState(contact.id);
  const [wasOpen, setWasOpen] = useState(open);

  const {
    error: updateError,
    isError: hasUpdateError,
    isPending: updatePending,
    reset: resetUpdate,
  } = update;

  if (trackedContactId !== contact.id || (open && !wasOpen)) {
    setTrackedContactId(contact.id);
    setWasOpen(open);
    setValue(contact.email);
    setFieldError(undefined);
    setSubmissionAttempt(0);
  } else if (wasOpen !== open) {
    setWasOpen(open);
  }

  const prevOpenRef = useRef(open);
  const prevContactIdRef = useRef(contact.id);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    const contactChanged = contact.id !== prevContactIdRef.current;
    prevOpenRef.current = open;
    prevContactIdRef.current = contact.id;

    if ((justOpened || (open && contactChanged)) && !updatePending) {
      resetUpdate();
    }
  }, [contact.id, open, resetUpdate, updatePending]);

  const isDuplicateError =
    hasUpdateError && isApiErrorTag(updateError, "ContactAlreadyExists");

  const isAddressBlockedError =
    hasUpdateError && isApiErrorTag(updateError, "AddressBlocked");

  useEffect(() => {
    if (isDuplicateError || isAddressBlockedError) {
      emailInput.current?.focus();
    }
  }, [isAddressBlockedError, isDuplicateError]);

  let inlineError: string | undefined;

  if (isDuplicateError) {
    inlineError = DUPLICATE_EMAIL_ERROR;
  } else if (isAddressBlockedError) {
    inlineError = addressBlockedMessage(updateError);
  } else {
    inlineError = fieldError;
  }

  const bannerError =
    hasUpdateError && !isDuplicateError && !isAddressBlockedError
      ? editEmailFailureMessage(updateError)
      : undefined;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (update.isPending) {
      return;
    }

    const trimmed = value.trim();

    if (trimmed === "") {
      setSubmissionAttempt((count) => count + 1);
      setFieldError("Enter an email address.");
      emailInput.current?.focus();

      return;
    }

    const parsed = decodeContactEmail(trimmed);

    if (Option.isNone(parsed)) {
      setSubmissionAttempt((count) => count + 1);
      setFieldError("Enter a valid email address.");
      emailInput.current?.focus();

      return;
    }

    setFieldError(undefined);

    if (parsed.value === contact.email) {
      onOpenChange(false);

      return;
    }

    update.mutate(
      { contactId: contact.id, email: parsed.value },
      {
        onSuccess: (updated) => {
          onOpenChange(false);
          toasts.add({
            title: `Updated email to ${wrappableAddress(updated.email)}`,
          });
        },
      }
    );
  };

  return (
    <ActionDialog
      actionLabel="Save email"
      busy={update.isPending}
      description="Subscriptions, custom fields, and opt-out stay on this contact. Past campaign records and any existing suppressions remain attached to the previous email address."
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={emailInput}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Edit email address"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        {bannerError === undefined ? null : (
          <Banner role="alert" title={bannerError} variant="error" />
        )}
        <div className="flex flex-col gap-1">
          <label
            className="text-base font-medium text-kumo-strong"
            htmlFor={inputId}
            id={labelId}
          >
            Email address
          </label>
          <Input
            aria-describedby={inlineError === undefined ? undefined : errorId}
            aria-invalid={inlineError !== undefined || undefined}
            aria-labelledby={labelId}
            autoComplete="email"
            className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
            id={inputId}
            onChange={(event) => {
              setValue(event.currentTarget.value);

              if (fieldError !== undefined) {
                setFieldError(undefined);
              }

              if (update.isError) {
                update.reset();
              }
            }}
            ref={emailInput}
            type="email"
            value={value}
          />
          {inlineError === undefined ? null : (
            <p
              className="text-sm text-kumo-danger"
              id={errorId}
              key={submissionAttempt}
              role="alert"
            >
              {inlineError}
            </p>
          )}
        </div>
      </form>
    </ActionDialog>
  );
};
