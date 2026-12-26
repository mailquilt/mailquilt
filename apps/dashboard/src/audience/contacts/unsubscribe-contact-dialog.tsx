import { Banner } from "@cloudflare/kumo";
import type { Contact, Organization, Subscription } from "@repo/domain";
import { useId } from "react";

import { matchApiError } from "../../api-errors.ts";
import { ActionDialog } from "../../layout/action-dialog.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import { useUnsubscribeContact } from "../audience-api.ts";

const unsubscribeFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t unsubscribe this contact. Check your connection, then try again.",
    overrides: {
      ContactNotFound:
        "This contact no longer exists. Reload the page, then try again.",
      InsufficientScope:
        "You don’t have permission to update contacts in this organization.",
      ListNotFound:
        "This list no longer exists. Reload the page, then try again.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

/**
 * Confirms manually unsubscribing a Contact from one List. Uses destructive
 * confirmation styling because an admin cannot undo this action—only the
 * contact can re-subscribe from their preferences link.
 */
export const UnsubscribeContactDialog = ({
  contact,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
  subscription,
}: {
  contact: Contact | undefined;
  finalFocus: React.RefObject<HTMLElement | null>;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
  subscription: Subscription | undefined;
}) => {
  const unsubscribe = useUnsubscribeContact(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  const dismissLabel =
    subscription?.status === "pending" ? "Cancel" : "Keep subscribed";

  return (
    <ActionDialog
      actionLabel="Unsubscribe"
      busy={unsubscribe.isPending}
      description={
        contact === undefined || subscription === undefined
          ? ""
          : `${contact.email} will stop getting campaigns sent to this list. Only they can re-subscribe from their preferences link.`
      }
      dismissLabel={dismissLabel}
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={
        subscription === undefined
          ? "Unsubscribe contact"
          : `Unsubscribe from ${subscription.listName}?`
      }
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();

          if (
            contact === undefined ||
            subscription === undefined ||
            unsubscribe.isPending
          ) {
            return;
          }

          unsubscribe.mutate(
            { contactId: contact.id, listId: subscription.listId },
            {
              onSuccess: () => {
                onOpenChange(false);
                toasts.add({
                  title: `Unsubscribed from ${subscription.listName}`,
                });
              },
            }
          );
        }}
      >
        {unsubscribe.isError ? (
          <Banner
            role="alert"
            title={unsubscribeFailureMessage(unsubscribe.error)}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};
