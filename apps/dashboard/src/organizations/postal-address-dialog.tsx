import { Banner } from "@cloudflare/kumo";
import { PostalAddress, postalAddressLine } from "@repo/domain";
import type { Organization } from "@repo/domain";
import { useForm, useStore } from "@tanstack/react-form";
import { Schema } from "effect";
import { useId, useRef } from "react";

import { matchApiError } from "../api-errors.ts";
import { FormField } from "../forms/form-field.tsx";
import { submitForm } from "../forms/submit-form.ts";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useUpdatePostalAddress } from "./organizations.tsx";

const AddressForm = Schema.Struct({ postalAddress: PostalAddress });

/** Maps API errors from saving an Organization's postal address to user-facing copy. */
export const postalAddressErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t save the postal address. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can change the postal address.",
    },
  });

/** Live preview of the campaign footer showing how the typed postal address renders. */
export const PostalAddressFooterPreview = ({
  name,
  postalAddress,
}: {
  readonly name: string;
  readonly postalAddress: string;
}) => (
  <figure className="m-0 flex flex-col gap-2">
    <figcaption className="text-xs font-medium text-kumo-subtle">
      How it ends every campaign
    </figcaption>
    <div className="flex flex-col items-center gap-1.5 rounded-xl bg-kumo-recessed px-4 py-5 text-center text-sm text-pretty break-words text-kumo-subtle">
      <p>
        Don’t want these emails? <span className="underline">Unsubscribe</span>{" "}
        or <span className="underline">manage your preferences</span>
      </p>
      {postalAddress.trim() === "" ? (
        <p className="rounded-md border border-dashed border-(--mq-logo-slot) px-2.5 py-0.5">
          Your postal address goes here
        </p>
      ) : (
        <p className="max-w-full">{postalAddressLine(name, postalAddress)}</p>
      )}
    </div>
  </figure>
);

/**
 * Shared dialog (bottom sheet on phones `< 640px`) for adding or updating an
 * Organization's postal address in place without navigating away to Settings.
 */
export const PostalAddressDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  onSaved,
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSaved?: (saved: Organization) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const update = useUpdatePostalAddress(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const areaRef = useRef<HTMLTextAreaElement>(null);

  const form = useForm({
    defaultValues: { postalAddress: organization.postalAddress ?? "" },
    onSubmit: ({ value }) => {
      if (update.isPending) {
        return;
      }

      const { postalAddress } = Schema.decodeSync(AddressForm)(value);

      update.mutate(postalAddress, {
        onSuccess: (saved) => {
          toasts.add({ title: "Saved the postal address" });
          onSaved?.(saved);
          onOpenChange(false);
        },
      });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(AddressForm) },
  });

  const typed = useStore(form.store, (state) => state.values.postalAddress);

  return (
    <ActionDialog
      actionLabel="Save postal address"
      busy={update.isPending}
      description="Anti-spam laws ask every marketing email to include where you can be reached by post. Line breaks become commas in the footer."
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={areaRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Add postal address"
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
              if (update.isError) {
                update.reset();
              }
            },
          }}
          name="postalAddress"
        >
          {(field) => (
            <FormField
              areaRef={areaRef}
              className="resize-none"
              description="A street address, PO box or registered mailbox."
              field={field}
              label="Postal address"
              rows={3}
            />
          )}
        </form.Field>
        <PostalAddressFooterPreview
          name={organization.name}
          postalAddress={typed}
        />
        {update.isError ? (
          <Banner
            role="alert"
            title={postalAddressErrorMessage(update.error)}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};
