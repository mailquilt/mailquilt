import { Button } from "@cloudflare/kumo";
import type { ProofingStatus } from "@repo/domain";

import { formatMoment } from "../campaigns/campaign-dates.ts";
import { useT } from "../i18n/i18n-context.tsx";
import {
  BANNER_SINGLE_ACTION_CLASS,
  NoticeBanner,
} from "../layout/notice-banner.tsx";

const invalidationReasonKey = (
  reason: NonNullable<
    ProofingStatus["invalidatedApproval"]
  >["invalidatedReason"]
) => {
  if (reason === "content_block_synced") {
    return "proofingBannerReasonSyncedBlock" as const;
  }

  if (reason === "rolled_back") {
    return "proofingBannerReasonRollback" as const;
  }

  return "proofingBannerReasonEdit" as const;
};

const targetNounKey = (targetNoun: "campaign" | "draft" | "template") => {
  if (targetNoun === "campaign") {
    return "proofingBannerTargetCampaign" as const;
  }

  if (targetNoun === "template") {
    return "proofingBannerTargetTemplate" as const;
  }

  return "proofingBannerTargetDraft" as const;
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
  const tSending = useT("sending");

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

  const reasonText = tSending(
    invalidationReasonKey(invalidated.invalidatedReason)
  );

  const localizedTarget = tSending(targetNounKey(targetNoun));

  const shareActionLabel =
    currentVersionNumber === undefined
      ? tSending("proofingBannerShareUpdatedTarget", {
          target: localizedTarget,
        })
      : tSending("proofingBannerShareUpdatedVersion", {
          version: currentVersionNumber,
        });

  const nextVersionText =
    currentVersionNumber === undefined
      ? `this updated ${targetNoun}`
      : `updated v${currentVersionNumber}`;

  return (
    <div className={className}>
      <NoticeBanner
        actions={
          <Button
            className={BANNER_SINGLE_ACTION_CLASS}
            onClick={onOpenShare}
            size="sm"
            type="button"
            variant="primary"
          >
            {shareActionLabel}
          </Button>
        }
        description={`Approved by ${invalidated.approverName} ${formatMoment(invalidated.approvedAt)}. Share ${nextVersionText} to request a fresh sign-off before sending.`}
        title={tSending("proofingBannerTitle", {
          reason: reasonText,
          version: invalidated.versionNumber,
        })}
        variant="alert"
      />
    </div>
  );
};
