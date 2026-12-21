import { Banner } from "@cloudflare/kumo";
import type { CampaignSummary, OrganizationId } from "@repo/domain";
import { useId } from "react";

import { matchApiError } from "../api-errors.ts";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { useDeleteCampaign } from "./campaigns-api.ts";

const deleteDraftErrorMessage = (error: Error | null) => {
  if (error === null) {
    return null;
  }

  return matchApiError(error, {
    fallback:
      "Mailquilt couldn’t delete this draft. Check your connection, then try again.",
    overrides: {
      BillingAccountReadOnly:
        "This billing account is read-only. Update billing before deleting drafts.",
      CampaignNotDraft:
        "This campaign was scheduled or has started sending, so it can’t be deleted now.",
      CampaignNotFound: "This draft was already deleted.",
      SignInRequired:
        "You’ve been signed out. Sign in again, then delete this draft.",
    },
  });
};

type DraftTarget = Pick<CampaignSummary, "id" | "subject">;

/**
 * Destructive confirmation dialog for permanently deleting a draft Campaign.
 * Refuses non-draft conflicts cleanly in-place with an accessible error banner.
 */
export const DeleteDraftDialog = ({
  campaign,
  finalFocus,
  onDeleted,
  onExited,
  onOpenChange,
  open,
  organizationId,
}: {
  readonly campaign: DraftTarget | null;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onDeleted: (deleted: DraftTarget) => void;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
}) => {
  const remove = useDeleteCampaign(organizationId);
  const formId = useId();

  const handleDelete = () => {
    if (campaign === null || remove.isPending) {
      return;
    }

    remove.mutate(campaign.id, {
      onSuccess: () => {
        onDeleted(campaign);
      },
    });
  };

  const problem = deleteDraftErrorMessage(remove.error);

  return (
    <ActionDialog
      actionLabel="Delete draft"
      busy={remove.isPending}
      description="Nothing has been sent. Deleting this draft removes it permanently and can’t be undone."
      destructive
      dismissLabel="Keep draft"
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={
        campaign === null ? "Delete draft" : `Delete “${campaign.subject}”?`
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          handleDelete();
        }}
      >
        {problem === null ? null : (
          <Banner role="alert" title={problem} variant="error" />
        )}
      </form>
    </ActionDialog>
  );
};
