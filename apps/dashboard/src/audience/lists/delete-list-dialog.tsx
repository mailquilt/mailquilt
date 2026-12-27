import { Banner } from "@cloudflare/kumo";
import {
  ListInUseAutomationSchema,
  ListInUseCampaignSchema,
  ListInUseIncomingWebhookSchema,
  ListInUseSegmentSchema,
} from "@repo/domain";
import type {
  BlockingAutomationStatus,
  BlockingCampaignStatus,
  List,
  ListInUseAutomation,
  ListInUseCampaign,
  ListInUseIncomingWebhook,
  ListInUseSegment,
  Organization,
} from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { Option, Predicate, Schema } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../../api-errors.ts";
import { CampaignBlock } from "../../campaigns/campaign-status.tsx";
import { ActionDialog } from "../../layout/action-dialog.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import { useDeleteList } from "../audience-api.ts";

const BlockingAutomationsSchema = Schema.Array(ListInUseAutomationSchema);
const BlockingCampaignsSchema = Schema.Array(ListInUseCampaignSchema);

const BlockingIncomingWebhooksSchema = Schema.Array(
  ListInUseIncomingWebhookSchema
);

const BlockingSegmentsSchema = Schema.Array(ListInUseSegmentSchema);

const decodeBlockingAutomations = Schema.decodeUnknownOption(
  BlockingAutomationsSchema
);

const decodeBlockingCampaigns = Schema.decodeUnknownOption(
  BlockingCampaignsSchema
);

const decodeBlockingIncomingWebhooks = Schema.decodeUnknownOption(
  BlockingIncomingWebhooksSchema
);

const decodeBlockingSegments = Schema.decodeUnknownOption(
  BlockingSegmentsSchema
);

const BLOCKING_AUTOMATION_STATUS_COPY: Record<
  BlockingAutomationStatus,
  string
> = {
  active: "Active automation",
  paused: "Paused automation",
};

const BLOCKING_STATUS_COPY: Record<BlockingCampaignStatus, string> = {
  paused: "Paused",
  preparing: "Preparing to send",
  scheduled: "Scheduled",
  sending: "Sending now",
};

interface ListBlockers {
  readonly automations: readonly ListInUseAutomation[];
  readonly campaigns: readonly ListInUseCampaign[];
  readonly incomingWebhooks: readonly ListInUseIncomingWebhook[];
  readonly segments: readonly ListInUseSegment[];
}

const extractBlockers = (error: Error) => {
  if (!isApiErrorTag(error, "ListInUse")) {
    return;
  }

  const automations = Predicate.hasProperty(error, "automations")
    ? Option.getOrUndefined(decodeBlockingAutomations(error.automations))
    : [];

  const campaigns = Predicate.hasProperty(error, "campaigns")
    ? Option.getOrUndefined(decodeBlockingCampaigns(error.campaigns))
    : [];

  const incomingWebhooks = Predicate.hasProperty(error, "incomingWebhooks")
    ? Option.getOrUndefined(
        decodeBlockingIncomingWebhooks(error.incomingWebhooks)
      )
    : [];

  const segments = Predicate.hasProperty(error, "segments")
    ? Option.getOrUndefined(decodeBlockingSegments(error.segments))
    : [];

  if (
    automations === undefined ||
    campaigns === undefined ||
    incomingWebhooks === undefined ||
    segments === undefined
  ) {
    return;
  }

  return { automations, campaigns, incomingWebhooks, segments };
};

const blockedDescription = (blockers: ListBlockers) => {
  const kinds: string[] = [];

  if (blockers.campaigns.length > 0) {
    kinds.push("active campaigns");
  }

  if (blockers.segments.length > 0) {
    kinds.push("saved segments");
  }

  if (blockers.automations.length > 0) {
    kinds.push("active or paused automations");
  }

  if (blockers.incomingWebhooks.length > 0) {
    kinds.push("incoming webhooks");
  }

  if (kinds.length > 1) {
    const last = kinds.pop();

    return `This list is still used by ${kinds.join(", ")} and ${last}. Finish, update, or archive them first, then try deleting this list again.`;
  }

  if (blockers.incomingWebhooks.length > 0) {
    return "Incoming webhooks still map contacts to this list. Update or remove those webhooks first, then try deleting this list again.";
  }

  if (blockers.automations.length > 0) {
    return "Active or paused automations still trigger on this list. Archive them or change their trigger first, then try deleting this list again.";
  }

  if (blockers.segments.length > 0) {
    return "Saved segments still reference this list in their rules. Update or delete those segments first, then try deleting this list again.";
  }

  return "Active campaigns still use this list. Cancel them or wait until they finish sending, then try deleting it again.";
};

const deleteListFailureMessage = (error: Error, name: string) =>
  matchApiError(error, {
    fallback: `Mailquilt couldn’t delete ${name}. Check your connection, then try again.`,
    overrides: {
      InsufficientScope:
        "You don’t have permission to delete lists in this organization.",
      ListInUse:
        "This list is still in use. Finish, update, or remove the items using it, then try deleting it again.",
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

  const [blockers, setBlockers] = useState<ListBlockers | undefined>();

  const prevOpenRef = useRef(open);
  const prevListIdRef = useRef(list?.id);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    const listChanged = list?.id !== prevListIdRef.current;
    prevOpenRef.current = open;
    prevListIdRef.current = list?.id;

    if (justOpened || (open && listChanged)) {
      setBlockers(undefined);

      if (!removePending) {
        resetRemove();
      }
    }
  }, [list?.id, open, removePending, resetRemove]);

  const listName = list?.name ?? "this list";
  const isBlocked = blockers !== undefined;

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
        const found = extractBlockers(error);

        if (found !== undefined) {
          setBlockers(found);
        }
      }
    }
  };

  const unexpectedError = remove.isError && !isBlocked;

  return (
    <ActionDialog
      actionLabel={isBlocked ? undefined : "Delete list"}
      busy={remove.isPending}
      description={
        isBlocked
          ? blockedDescription(blockers)
          : "Contacts themselves stay in your organization. Subscriptions to this list and its signup form are permanently removed. This can’t be undone."
      }
      destructive={!isBlocked}
      dismissLabel={isBlocked ? "Close" : "Cancel"}
      finalFocus={finalFocus}
      formId={isBlocked ? undefined : formId}
      keepRootMounted
      onExited={() => {
        setBlockers(undefined);
        onExited?.();
      }}
      onOpenChange={onOpenChange}
      open={open}
      title={isBlocked ? `Can’t delete ${listName} yet` : `Delete ${listName}?`}
    >
      {isBlocked ? (
        <div className="flex flex-col gap-3">
          {blockers.campaigns.length === 0 ? null : (
            <ul
              aria-label="Blocking campaigns"
              className="divide-y divide-kumo-hairline overflow-hidden rounded-lg border border-kumo-hairline bg-kumo-base"
            >
              {blockers.campaigns.map((campaign) => (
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
          )}
          {blockers.segments.length === 0 ? null : (
            <ul
              aria-label="Blocking segments"
              className="divide-y divide-kumo-hairline overflow-hidden rounded-lg border border-kumo-hairline bg-kumo-base"
            >
              {blockers.segments.map((segment) => (
                <li
                  className="flex items-center justify-between gap-4 px-3.5 py-2.5 max-sm:flex-col max-sm:items-start max-sm:gap-2"
                  key={segment.id}
                >
                  <div className="min-w-0">
                    <p className="font-medium wrap-anywhere text-kumo-strong">
                      {segment.name}
                    </p>
                    <p className="mt-0.5 text-xs text-kumo-subtle">Segment</p>
                  </div>
                  <Link
                    aria-label={`Open ${segment.name}`}
                    className="inline-flex min-h-6 shrink-0 items-center px-1 text-sm font-medium text-kumo-subtle underline underline-offset-2 hover:text-kumo-strong focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-kumo-focus"
                    onClick={() => onOpenChange(false)}
                    params={{ segmentId: segment.id }}
                    to="/segments/$segmentId"
                  >
                    Open
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {blockers.automations.length === 0 ? null : (
            <ul
              aria-label="Blocking automations"
              className="divide-y divide-kumo-hairline overflow-hidden rounded-lg border border-kumo-hairline bg-kumo-base"
            >
              {blockers.automations.map((automation) => (
                <li
                  className="flex items-center justify-between gap-4 px-3.5 py-2.5 max-sm:flex-col max-sm:items-start max-sm:gap-2"
                  key={automation.id}
                >
                  <div className="min-w-0">
                    <p className="font-medium wrap-anywhere text-kumo-strong">
                      {automation.name}
                    </p>
                    <p className="mt-0.5 text-xs text-kumo-subtle">
                      {BLOCKING_AUTOMATION_STATUS_COPY[automation.status]}
                    </p>
                  </div>
                  <Link
                    aria-label={`Open ${automation.name}`}
                    className="inline-flex min-h-6 shrink-0 items-center px-1 text-sm font-medium text-kumo-subtle underline underline-offset-2 hover:text-kumo-strong focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-kumo-focus"
                    onClick={() => onOpenChange(false)}
                    params={{ automationId: automation.id }}
                    to="/automations/$automationId"
                  >
                    Open
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {blockers.incomingWebhooks.length === 0 ? null : (
            <ul
              aria-label="Blocking incoming webhooks"
              className="divide-y divide-kumo-hairline overflow-hidden rounded-lg border border-kumo-hairline bg-kumo-base"
            >
              {blockers.incomingWebhooks.map((webhook) => (
                <li
                  className="flex items-center justify-between gap-4 px-3.5 py-2.5 max-sm:flex-col max-sm:items-start max-sm:gap-2"
                  key={webhook.id}
                >
                  <div className="min-w-0">
                    <p className="font-medium wrap-anywhere text-kumo-strong">
                      {webhook.name}
                    </p>
                    <p className="mt-0.5 text-xs text-kumo-subtle">
                      Incoming webhook
                    </p>
                  </div>
                  <Link
                    aria-label={`Open ${webhook.name}`}
                    className="inline-flex min-h-6 shrink-0 items-center px-1 text-sm font-medium text-kumo-subtle underline underline-offset-2 hover:text-kumo-strong focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-kumo-focus"
                    onClick={() => onOpenChange(false)}
                    params={{ webhookId: webhook.id }}
                    to="/settings/webhooks/$webhookId"
                  >
                    Open
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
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
