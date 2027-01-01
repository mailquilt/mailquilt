import { Banner } from "@cloudflare/kumo";
import type { Organization, Suppression } from "@repo/domain";
import { useId, useState } from "react";

import { matchApiError } from "../../api-errors.ts";
import { ActionDialog } from "../../layout/action-dialog.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import { useRemoveSuppression } from "../audience-api.ts";
import { wrappableAddress } from "../format.ts";

const removeSuppressionFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t remove the suppression. Check your connection, then try again.",
    overrides: {
      InsufficientScope:
        "You don’t have permission to remove suppressions in this organization.",
      OrganizationNotFound: "This organization is no longer available.",
      SuppressionNotRemovable:
        "This suppression came from a bounce, spam complaint, unsubscribed contact, or erased contact and can’t be removed.",
    },
  });

/**
 * Asks before removing a Suppression added by hand, and removes it. Its row
 * disappears with it, so the page takes focus through `onRemoved`. Not drawn
 * as destructive: the address can be Suppressed again at any time.
 */
export const RemoveSuppressionDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  onRemoved,
  open,
  organization,
  removedFocus,
  suppression,
}: {
  finalFocus: React.RefObject<HTMLElement | null>;
  /** `useDialog`'s `handleExited`, so it starts fresh after each close. */
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  /** Called once the Suppression is gone, while its row and this dialog go with it. */
  onRemoved: (email: string) => void;
  open: boolean;
  organization: Organization;
  /** Focused instead of `finalFocus` once the Suppression is removed, since this row is leaving the table. */
  removedFocus: React.RefObject<HTMLElement | null>;
  suppression: Suppression;
}) => {
  const remove = useRemoveSuppression(organization.id);
  const [removed, setRemoved] = useState(false);
  const toasts = useConfirmationToast();
  const formId = useId();

  const email = suppression.email ?? "";

  // WARNING: the removal takes away this row, and this dialog with it, before mutate's own callbacks would run; mutateAsync's promise still settles.
  const removeSuppression = async () => {
    if (remove.isPending) {
      return;
    }

    const gone = await remove
      .mutateAsync(suppression.id)
      .then(() => true)
      .catch(() => false);

    if (gone) {
      setRemoved(true);
      onOpenChange(false);
      onRemoved(email);
      toasts.add({
        description: `Campaigns no longer leave out ${wrappableAddress(email)}.`,
        title: "Suppression removed",
      });
    }
  };

  return (
    <ActionDialog
      actionLabel="Remove suppression"
      busy={remove.isPending}
      description={
        <>
          Campaigns will no longer leave out{" "}
          <span className="font-medium text-kumo-strong">
            {wrappableAddress(email)}
          </span>
          . You can suppress it again at any time.
        </>
      }
      finalFocus={removed ? removedFocus : finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Remove this suppression?"
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          removeSuppression();
        }}
      >
        {remove.isError ? (
          <Banner
            role="alert"
            title={removeSuppressionFailureMessage(remove.error)}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};
