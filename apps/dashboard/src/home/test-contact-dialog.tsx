import { Banner } from "@cloudflare/kumo";
import { ContactEmail } from "@repo/domain";
import type { Organization } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Schema } from "effect";
import { useId, useRef } from "react";

import { matchApiError } from "../api-errors.ts";
import {
  TEST_CONTACT_ERROR_TAG,
  useAddTestContact,
} from "../audience/audience-api.ts";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { useAccount } from "../layout/session-gates.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";

const TestContactForm = Schema.Struct({ email: ContactEmail });

const testContactErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t add that test contact. Check your connection, then try again.",
    overrides: {
      AddressBlocked:
        "This email address is blocked from receiving emails in this organization.",
      BillingAccountReadOnly:
        "This organization is read-only. Ask an owner or admin to check billing.",
      RateLimited: "Too many requests right now. Wait a moment and try again.",
      [TEST_CONTACT_ERROR_TAG]: (taggedError) => taggedError.message,
    },
  });

/**
 * Dialog (bottom sheet on phones `< 640px`) for adding a single test recipient
 * during Step 4. Idempotently creates or reuses a single-opt-in
 * `"Test recipients"` list and subscribes the entered address immediately.
 */
export const TestContactDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const account = useAccount();
  const addTestContact = useAddTestContact(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const form = useForm({
    defaultValues: { email: account.email },
    onSubmit: ({ value }) => {
      if (addTestContact.isPending) {
        return;
      }

      const { email } = Schema.decodeSync(TestContactForm)(value);

      addTestContact.mutate(email, {
        onSuccess: ({ contact, list }) => {
          toasts.add({
            title: `Added ${contact.email} to ${list.name}`,
          });
          onOpenChange(false);
        },
      });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(TestContactForm) },
  });

  return (
    <ActionDialog
      actionLabel="Add test contact"
      busy={addTestContact.isPending}
      description="Mailquilt will create or reuse a single-opt-in “Test recipients” list and subscribe this address immediately so you can send a test campaign right away."
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={inputRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Add a test contact"
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        <form.Field
          listeners={{
            onChange: () => {
              if (addTestContact.isError) {
                addTestContact.reset();
              }
            },
          }}
          name="email"
        >
          {(field) => (
            <FormField
              autoComplete="email"
              field={field}
              label="Email address"
              ref={inputRef}
              type="email"
            />
          )}
        </form.Field>
        {addTestContact.isError ? (
          <Banner
            role="alert"
            title={testContactErrorMessage(addTestContact.error)}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};
