import { Button } from "@cloudflare/kumo";
import type { ProofingStatus } from "@repo/domain";

import { formatMoment } from "../campaigns/campaign-dates.ts";
import { BANNER_ACTION_CLASS, NoticeBanner } from "../layout/notice-banner.tsx";

const invalidationReasonPhrase = (
  reason: NonNullable<
    ProofingStatus["invalidatedApproval"]
  >["invalidatedReason"]
) => {
  if (reason === "content_block_synced") {
    return "a synced block update";
  }

  if (reason === "rolled_back") {
    return "a template rollback";
  }

  return "a recent edit";
};

/**
 * Calm warning banner shown directly below `StudioTopBar` (or above Campaign
 * sections) when a previously signed-off proofing version was invalidated by
 * edits and requires a fresh client sign-off on the latest version.
 */
export const InvalidatedApprovalBanner = ({
  className,
  onOpenShare,
  status,
  targetNoun = "draft",
}: {
  readonly className?: string;
  readonly onOpenShare: () => void;
  readonly status: ProofingStatus | null | undefined;
  readonly targetNoun?: "campaign" | "draft" | "template";
}) => {
  if (
    status === null ||
    status === undefined ||
    status.latestApproval !== null ||
    status.invalidatedApproval === null
  ) {
    return null;
  }

  const invalidated = status.invalidatedApproval;
  const currentVersionNumber = status.currentVersion?.versionNumber;
  const reasonText = invalidationReasonPhrase(invalidated.invalidatedReason);

  const shareActionLabel =
    currentVersionNumber === undefined
      ? `Share updated ${targetNoun}`
      : `Share updated v${currentVersionNumber}`;

  const nextVersionText =
    currentVersionNumber === undefined
      ? `this updated ${targetNoun}`
      : `updated v${currentVersionNumber}`;

  return (
    <div className={className}>
      <NoticeBanner
        actions={
          <>
            <Button
              className={BANNER_ACTION_CLASS}
              onClick={onOpenShare}
              size="sm"
              type="button"
              variant="secondary"
            >
              View history
            </Button>
            <Button
              className={BANNER_ACTION_CLASS}
              onClick={onOpenShare}
              size="sm"
              type="button"
              variant="primary"
            >
              {shareActionLabel}
            </Button>
          </>
        }
        description={`Approved by ${invalidated.approverName} ${formatMoment(invalidated.approvedAt)}. Share ${nextVersionText} to request a fresh sign-off before sending.`}
        title={`Client approval on v${invalidated.versionNumber} was cleared by ${reasonText}`}
        variant="alert"
      />
    </div>
  );
};
