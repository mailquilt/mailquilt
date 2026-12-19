import { Banner } from "@cloudflare/kumo";
import { ListInUseCampaignSchema } from "@repo/domain";
import type {
  BlockingCampaignStatus,
  List,
  ListInUseCampaign,
  Organization,
} from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { Option, Predicate, Schema } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import { CampaignBlock } from "../campaigns/campaign-status.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useDeleteList } from "./audience-api.ts";

const BlockingCampaignsSchema = Schema.Array(ListInUseCampaignSchema);

const decodeBlockingCampaigns = Schema.decodeUnknownOption(
  BlockingCampaignsSchema
);

const BLOCKING_STATUS_COPY: Record<BlockingCampaignStatus, string> = {
  paused: "Paused",
  scheduled: "Scheduled",
  sending: "Sending now",
};

const extractBlockingCampaigns = (error: Error) => {
  if (
    !isApiErrorTag(error, "ListInUse") ||
    !Predicate.hasProperty(error, "campaigns")
  ) {
    return;
  }

  return Option.getOrUndefined(decodeBlockingCampaigns(error.campaigns));
};

const deleteListFailureMessage = (error: Error, name: string) =>
  matchApiError(error, {
    fallback: `Mailquilt couldn’t delete ${name}. Check your connection, then try again.`,
    overrides: {
      InsufficientScope:
        "You don’t have permission to delete lists in this organization.",
      ListNotFound:
        "This list no longer exists. Someone may have already deleted it.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

/**
 * Confirms before hard-deleting a List. When the API refuses with `409 ListInUse`,
 * switches to a clear blocked state naming and linking each active Campaign
 * (`scheduled`, `sending`, or `paused`) that must finish or be cancelled first.
 */
export const DeleteListDialog = ({
  finalFocus,
  list,
  onDeleted,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  finalFocus: React.RefObject<HTMLElement | null>;
  list: List | undefined;
  /** Called after deletion succeeds so the caller can navigate or move focus. */
  onDeleted?: (deleted: List) => void;
  /** `useDialog`'s `handleExited`, so it starts fresh after each close. */
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
}) => {
  const remove = useDeleteList(organization.id);
  const { isPending: removePending, reset: resetRemove } = remove;
  const toasts = useConfirmationToast();
  const formId = useId();

  const [blockingCampaigns, setBlockingCampaigns] = useState<
    readonly ListInUseCampaign[] | undefined
  >();

  const prevOpenRef = useRef(open);
  const prevListIdRef = useRef(list?.id);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    const listChanged = list?.id !== prevListIdRef.current;
    prevOpenRef.current = open;
    prevListIdRef.current = list?.id;

    if (justOpened || (open && listChanged)) {
      setBlockingCampaigns(undefined);

      if (!removePending) {
        resetRemove();
      }
    }
  }, [list?.id, open, removePending, resetRemove]);

  const listName = list?.name ?? "this list";
  const isBlocked = blockingCampaigns !== undefined;

  const deleteList = async () => {
    if (list === undefined || remove.isPending) {
      return;
    }

    try {
      await remove.mutateAsync(list.id);
      onOpenChange(false);
      onDeleted?.(list);
      toasts.add({ title: `Deleted ${list.name}` });
    } catch (error) {
      if (error instanceof Error) {
        const blockers = extractBlockingCampaigns(error);

        if (blockers !== undefined) {
          setBlockingCampaigns(blockers);
        }
      }
    }
  };

  const unexpectedError =
    remove.isError && !isApiErrorTag(remove.error, "ListInUse");

  return (
    <ActionDialog
      actionLabel={isBlocked ? undefined : "Delete list"}
      busy={remove.isPending}
      description={
        isBlocked
          ? "Active campaigns still use this list. Cancel them or wait until they finish sending, then try deleting it again."
          : "Contacts themselves stay in your organization. Subscriptions to this list and its signup form are permanently removed. This can’t be undone."
      }
      destructive={!isBlocked}
      dismissLabel={isBlocked ? "Close" : "Cancel"}
      finalFocus={finalFocus}
      formId={isBlocked ? undefined : formId}
      onExited={() => {
        setBlockingCampaigns(undefined);
        onExited?.();
      }}
      onOpenChange={onOpenChange}
      open={open}
      title={isBlocked ? `Can’t delete ${listName} yet` : `Delete ${listName}?`}
    >
      {isBlocked ? (
        <ul
          aria-label="Blocking campaigns"
          className="divide-y divide-kumo-hairline overflow-hidden rounded-lg border border-kumo-hairline bg-kumo-base"
        >
          {blockingCampaigns.map((campaign) => (
            <li
              className="flex items-center justify-between gap-4 px-3.5 py-2.5 max-sm:flex-col max-sm:items-start max-sm:gap-2"
              key={campaign.id}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 font-medium wrap-anywhere text-kumo-strong">
                  <CampaignBlock status={campaign.status} />
                  <span>{campaign.subject}</span>
                </div>
                <p className="mt-0.5 text-xs text-kumo-subtle">
                  {BLOCKING_STATUS_COPY[campaign.status]}
                </p>
              </div>
              <Link
                className="shrink-0 text-sm font-medium text-kumo-subtle underline underline-offset-2 hover:text-kumo-strong focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-kumo-focus"
                onClick={() => onOpenChange(false)}
                params={{ campaignId: campaign.id }}
                to="/campaigns/$campaignId"
              >
                Open
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <form
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();
            void deleteList();
          }}
        >
          {unexpectedError ? (
            <Banner
              role="alert"
              title={deleteListFailureMessage(remove.error, listName)}
              variant="error"
            />
          ) : null}
        </form>
      )}
    </ActionDialog>
  );
};
