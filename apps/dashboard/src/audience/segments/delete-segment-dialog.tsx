import { Banner } from "@cloudflare/kumo";
import { ListInUseCampaignSchema } from "@repo/domain";
import type {
  BlockingCampaignStatus,
  ListInUseCampaign,
  Organization,
  Segment,
} from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { Option, Predicate, Schema } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../../api-errors.ts";
import { CampaignBlock } from "../../campaigns/campaign-status.tsx";
import { ActionDialog } from "../../layout/action-dialog.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import { useDeleteSegment } from "../audience-api.ts";

const BlockingCampaignsSchema = Schema.Array(ListInUseCampaignSchema);

const decodeBlockingCampaigns = Schema.decodeUnknownOption(
  BlockingCampaignsSchema
);

const BLOCKING_STATUS_COPY: Record<BlockingCampaignStatus, string> = {
  paused: "Paused",
  preparing: "Preparing to send",
  scheduled: "Scheduled",
  sending: "Sending now",
};

const extractBlockingCampaigns = (error: Error) => {
  if (
    !isApiErrorTag(error, "SegmentInUse") ||
    !Predicate.hasProperty(error, "campaigns")
  ) {
    return;
  }

  return Option.getOrUndefined(decodeBlockingCampaigns(error.campaigns));
};

const deleteSegmentFailureMessage = (error: Error, name: string) =>
  matchApiError(error, {
    fallback: `Mailquilt couldn’t delete ${name}. Check your connection, then try again.`,
    overrides: {
      InsufficientScope:
        "You don’t have permission to delete segments in this organization.",
      OrganizationNotFound: "This organization is no longer available.",
      SegmentInUse:
        "This segment is still used by active campaigns. Cancel or finish them first, then try deleting again.",
      SegmentNotFound:
        "This segment no longer exists. Someone may have already deleted it.",
    },
  });

/**
 * Confirms before hard-deleting a Segment. When the API refuses with
 * `409 SegmentInUse`, switches to a blocked state naming and linking each
 * active Campaign (`scheduled`, `sending`, or `paused`) that must finish or
 * be cancelled first.
 */
export const DeleteSegmentDialog = ({
  finalFocus,
  onDeleted,
  onExited,
  onOpenChange,
  open,
  organization,
  segment,
}: {
  finalFocus: React.RefObject<HTMLElement | null>;
  onDeleted?: (deleted: Segment) => void;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
  segment: Segment | undefined;
}) => {
  const remove = useDeleteSegment(organization.id);
  const { isPending: removePending, reset: resetRemove } = remove;
  const toasts = useConfirmationToast();
  const formId = useId();

  const [blockingCampaigns, setBlockingCampaigns] = useState<
    readonly ListInUseCampaign[] | undefined
  >();

  const prevOpenRef = useRef(open);
  const prevSegmentIdRef = useRef(segment?.id);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    const segmentChanged = segment?.id !== prevSegmentIdRef.current;
    prevOpenRef.current = open;
    prevSegmentIdRef.current = segment?.id;

    if (justOpened || (open && segmentChanged)) {
      setBlockingCampaigns(undefined);

      if (!removePending) {
        resetRemove();
      }
    }
  }, [open, removePending, resetRemove, segment?.id]);

  const segmentName = segment?.name ?? "this segment";
  const isBlocked = blockingCampaigns !== undefined;

  const deleteSegment = async () => {
    if (segment === undefined || remove.isPending) {
      return;
    }

    try {
      await remove.mutateAsync(segment.id);
      onOpenChange(false);
      onDeleted?.(segment);
      toasts.add({ title: `Deleted ${segment.name}` });
    } catch (error) {
      if (error instanceof Error) {
        const blockers = extractBlockingCampaigns(error);

        if (blockers !== undefined) {
          setBlockingCampaigns(blockers);
        }
      }
    }
  };

  const unexpectedError = remove.isError && !isBlocked;

  const blockedDescription =
    blockingCampaigns?.length === 1
      ? "This segment is used by 1 active campaign. Cancel or finish it first, then try deleting again."
      : `This segment is used by ${blockingCampaigns?.length ?? 0} active campaigns. Cancel or finish them first, then try deleting again.`;

  return (
    <ActionDialog
      actionLabel={isBlocked ? undefined : "Delete segment"}
      busy={remove.isPending}
      description={
        isBlocked
          ? blockedDescription
          : "Contacts and lists stay untouched. Draft campaigns that use this segment will no longer reference it. This can’t be undone."
      }
      destructive={!isBlocked}
      dismissLabel={isBlocked ? "Close" : "Cancel"}
      finalFocus={finalFocus}
      formId={isBlocked ? undefined : formId}
      keepRootMounted
      onExited={() => {
        setBlockingCampaigns(undefined);
        onExited?.();
      }}
      onOpenChange={onOpenChange}
      open={open}
      title={
        isBlocked ? `Can’t delete “${segmentName}”` : `Delete “${segmentName}”?`
      }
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
                <div className="flex items-start gap-2 font-medium wrap-anywhere text-kumo-strong">
                  <span className="flex h-lh shrink-0 items-center">
                    <CampaignBlock status={campaign.status} />
                  </span>
                  <span>{campaign.subject}</span>
                </div>
                <p className="mt-0.5 text-xs text-kumo-subtle">
                  {BLOCKING_STATUS_COPY[campaign.status]}
                </p>
              </div>
              <Link
                aria-label={`Open ${campaign.subject}`}
                className="inline-flex min-h-6 shrink-0 items-center px-1 text-sm font-medium text-kumo-subtle underline underline-offset-2 hover:text-kumo-strong focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-kumo-focus"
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
            void deleteSegment();
          }}
        >
          {unexpectedError ? (
            <Banner
              role="alert"
              title={deleteSegmentFailureMessage(remove.error, segmentName)}
              variant="error"
            />
          ) : null}
        </form>
      )}
    </ActionDialog>
  );
};
