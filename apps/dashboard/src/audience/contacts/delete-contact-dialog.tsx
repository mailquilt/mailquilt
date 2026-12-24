import { Banner } from "@cloudflare/kumo";
import type { Contact, Organization } from "@repo/domain";
import { useId } from "react";

import { matchApiError } from "../../api-errors.ts";
import { ActionDialog } from "../../layout/action-dialog.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import { useDeleteContact } from "../audience-api.ts";
import { wrappableAddress } from "../format.ts";

const deleteContactFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t delete this contact. Check your connection, then try again.",
    overrides: {
      InsufficientScope:
        "You don’t have permission to delete contacts in this organization.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const keepsPermanentSuppression = (contact: Contact) =>
  contact.optedOutAt !== null ||
  contact.subscriptions.some((sub) => sub.status === "unsubscribed");

/**
 * Confirms permanently deleting a Contact. Clearly explains send-history
 * anonymization and permanent Suppression preservation when the Contact has
 * opted out or unsubscribed from any List.
 */
export const DeleteContactDialog = ({
  contact,
  finalFocus,
  onDeleted,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  contact: Contact | undefined;
  finalFocus: React.RefObject<HTMLElement | null>;
  onDeleted?: () => void;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
}) => {
  const remove = useDeleteContact(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  const description =
    contact !== undefined && keepsPermanentSuppression(contact)
      ? "Subscriptions and custom fields are removed, and their email is cleared from past send records while campaign totals stay intact. Because this contact unsubscribed or opted out, Mailquilt keeps a permanent suppression for this address. This can’t be undone."
      : "Subscriptions and custom fields are removed, and their email is cleared from past send records while campaign totals stay intact. This can’t be undone.";

  return (
    <ActionDialog
      actionLabel="Delete contact"
      busy={remove.isPending}
      description={description}
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={
        contact === undefined ? "Delete contact?" : `Delete ${contact.email}?`
      }
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();

          if (contact === undefined || remove.isPending) {
            return;
          }

          remove.mutate(contact.id, {
            onSuccess: () => {
              onOpenChange(false);
              toasts.add({
                title: `Deleted ${wrappableAddress(contact.email)}`,
              });
              onDeleted?.();
            },
          });
        }}
      >
        {remove.isError ? (
          <Banner
            role="alert"
            title={deleteContactFailureMessage(remove.error)}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};
