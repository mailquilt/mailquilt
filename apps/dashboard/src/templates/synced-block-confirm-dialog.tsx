import { Banner } from "@cloudflare/kumo";
import { DOCUMENT_VERSION } from "@mailquilt/core";
import type { Row } from "@mailquilt/core";
import { ContentBlockRow, InvalidTemplateContent } from "@repo/domain";
import type {
  ContentBlockId,
  OrganizationId,
  SyncContentBlockResult,
  SyncedBlockAffectedDraftValue,
} from "@repo/domain";
import { DateTime, Option, Schema } from "effect";
import { useId, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import {
  useSyncedBlockUsage,
  useSyncVisualContentBlock,
} from "./content-blocks-api.ts";

const decodeContentBlockRow = Schema.decodeUnknownOption(ContentBlockRow);

const syncErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Couldn’t update this synced block. Check your connection and try again.",
    overrides: {
      BillingAccountReadOnly:
        "This billing account is in read-only mode. Reactivate your plan to update synced blocks.",
      ContentBlockNotFound:
        "This synced block was deleted or no longer exists.",
      InvalidTemplateContent: (failure) =>
        failure instanceof InvalidTemplateContent && failure.detail !== ""
          ? failure.detail
          : "This synced block update couldn’t be applied to one of the drafts.",
    },
  });

const formatDraftUpdatedAt = (timestamp: DateTime.Utc) => {
  const date = DateTime.toDate(timestamp);

  return `Updated ${date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  })}`;
};

const AffectedDraftRow = ({
  draft,
}: {
  readonly draft: SyncedBlockAffectedDraftValue;
}) => {
  if (draft.kind === "campaign") {
    return (
      <li className="flex items-center justify-between gap-3 px-3.5 py-2.5">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-sm font-medium text-kumo-strong">
            {draft.subject === "" ? "Untitled campaign" : draft.subject}
          </span>
          <span className="text-xs text-kumo-subtle">
            {formatDraftUpdatedAt(draft.updatedAt)}
          </span>
        </div>
        <SquareChip>Campaign draft</SquareChip>
      </li>
    );
  }

  return (
    <li className="flex items-center justify-between gap-3 px-3.5 py-2.5">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm font-medium text-kumo-strong">
          {draft.name}
        </span>
        <span className="text-xs text-kumo-subtle">
          {draft.hasPublishedVersion
            ? "Published template (draft only)"
            : "Unpublished template draft"}
        </span>
      </div>
      <SquareChip>Template draft</SquareChip>
    </li>
  );
};

/** Pending synced visual row update waiting for user confirmation. */
export interface PendingSyncedBlockUpdate {
  readonly blockId: ContentBlockId;
  readonly blockName: string;
  readonly row: Row;
}

const syncedDialogCopy = (
  blockName: string,
  totalDrafts: number | undefined
) => {
  if (totalDrafts !== undefined && totalDrafts > 0) {
    const noun = totalDrafts === 1 ? "draft" : "drafts";

    return {
      confirmLabel: `Update ${totalDrafts} ${noun}`,
      description:
        "Every draft below will receive your updated block. Sent campaigns are never changed.",
      title: `Update “${blockName}” across ${totalDrafts} ${noun}?`,
    };
  }

  return {
    confirmLabel: "Update block",
    description:
      "Your saved block will be updated for future drafts. Sent campaigns are never changed.",
    title: `Update “${blockName}”?`,
  };
};

const UsageStatusNotice = ({
  error,
  isError,
  loading,
}: {
  readonly error: Error | null;
  readonly isError: boolean;
  readonly loading: boolean;
}) => {
  if (loading) {
    return (
      <p className="py-3 text-sm text-kumo-subtle">
        Checking drafts that use this block…
      </p>
    );
  }

  if (isError && error !== null) {
    return (
      <Banner role="alert" title={syncErrorMessage(error)} variant="error" />
    );
  }

  return null;
};

/**
 * Calm confirmation dialog shown when a user triggers "Update all" on a synced
 * visual row in `<mailquilt-editor>`. Lists every affected draft Campaign and
 * draft Template and makes explicit that sent campaigns are never modified.
 */
export const SyncedBlockConfirmDialog = ({
  dialogKey,
  finalFocus,
  onCompleted,
  onExited,
  onOpenChange,
  open,
  organizationId,
  pending,
}: {
  readonly dialogKey: string;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onCompleted: (result: SyncContentBlockResult) => void;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
  readonly pending: PendingSyncedBlockUpdate | null;
}) => {
  const formId = useId();

  const usageQuery = useSyncedBlockUsage(
    organizationId,
    pending?.blockId ?? null,
    { enabled: open && pending !== null }
  );

  const syncMutation = useSyncVisualContentBlock(organizationId);
  const [validationError, setValidationError] = useState<string | null>(null);
  const usageLoading = usageQuery.isPending || usageQuery.isFetching;
  const hideUsageData = usageLoading || usageQuery.isError;

  const blockName =
    (hideUsageData ? undefined : usageQuery.data?.blockName) ??
    pending?.blockName ??
    "block";

  const { confirmLabel, description, title } = syncedDialogCopy(
    blockName,
    hideUsageData ? undefined : usageQuery.data?.totalDrafts
  );

  const affectedDrafts = hideUsageData ? [] : (usageQuery.data?.drafts ?? []);

  const handleConfirm = (event: React.FormEvent) => {
    event.preventDefault();

    if (
      pending === null ||
      syncMutation.isPending ||
      usageLoading ||
      usageQuery.isError
    ) {
      return;
    }

    setValidationError(null);
    const decodedRow = decodeContentBlockRow(pending.row);

    if (Option.isNone(decodedRow)) {
      setValidationError(
        "This synced block couldn’t be validated. Keep it under 64 KB with valid email blocks."
      );

      return;
    }

    syncMutation.mutate(
      {
        blockId: pending.blockId,
        payload: {
          row: decodedRow.value,
          rowDocumentVersion: DOCUMENT_VERSION,
        },
      },
      {
        onSuccess: (result) => {
          onCompleted(result);
          onOpenChange(false);
        },
      }
    );
  };

  return (
    <ActionDialog
      actionDisabled={usageLoading || usageQuery.isError}
      actionLabel={confirmLabel}
      busy={syncMutation.isPending}
      busyLabel="Updating…"
      description={description}
      dismissLabel="Cancel"
      finalFocus={finalFocus}
      formId={formId}
      key={dialogKey}
      onExited={() => {
        setValidationError(null);
        syncMutation.reset();
        onExited();
      }}
      onOpenChange={onOpenChange}
      open={open}
      title={title}
    >
      <form
        className="flex min-w-0 flex-col gap-3"
        id={formId}
        onSubmit={handleConfirm}
      >
        <UsageStatusNotice
          error={usageQuery.error}
          isError={usageQuery.isError}
          loading={usageLoading}
        />

        {validationError === null ? null : (
          <Banner role="alert" title={validationError} variant="error" />
        )}

        {syncMutation.isError ? (
          <Banner
            role="alert"
            title={syncErrorMessage(syncMutation.error)}
            variant="error"
          />
        ) : null}

        {affectedDrafts.length > 0 ? (
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-kumo-subtle">
              Affected drafts
            </span>
            <ul className="max-h-60 divide-y divide-kumo-hairline overflow-y-auto overscroll-contain rounded-lg border border-kumo-line bg-kumo-base">
              {affectedDrafts.map((draft) => (
                <AffectedDraftRow draft={draft} key={draft.id} />
              ))}
            </ul>
          </div>
        ) : null}
      </form>
    </ActionDialog>
  );
};
