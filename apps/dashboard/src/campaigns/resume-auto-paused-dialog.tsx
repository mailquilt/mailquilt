import { Banner } from "@cloudflare/kumo";
import {
  formatComplaintRate,
  formatHardBounceRate,
  isAutoPauseReason,
  PlanVolumeLimitReached,
} from "@repo/domain";
import type {
  AutoPauseReason,
  Campaign,
  CampaignReport,
  Organization,
} from "@repo/domain";
import { useEffect, useId, useState } from "react";

import { matchApiError, rateLimitedMessage } from "../api-errors.ts";
import { formatCount } from "../audience/format.ts";
import { planVolumeLimitMessage } from "../billing/billing-errors.ts";
import { domainOf } from "../domains/dns-records.ts";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { stillToSend } from "./campaign-progress.tsx";
import { bounceDenominatorOf } from "./campaign-report.tsx";
import { useResumeCampaign } from "./campaigns-api.ts";
import { movedOn } from "./cancel-campaign-dialog.tsx";
import { dnsProblemOf } from "./send-campaign-dialog.tsx";

const sesTenantDisabledDialogCopy = (
  pauseDetail: string | null,
  remaining: number
) => {
  const detail = pauseDetail === null ? "" : ` (${pauseDetail})`;

  return {
    description: `This campaign paused because Amazon SES disabled sending for the provider connection’s tenant${detail}. Make sure the tenant is enabled or reinstated in AWS SES before resuming the remaining ${formatCount(remaining)} ${remaining === 1 ? "contact" : "contacts"}.`,
    title: "Resume after SES tenant pause?",
  };
};

const dialogCopyFor = (
  reason: AutoPauseReason,
  campaign: Campaign,
  report: CampaignReport | undefined
) => {
  const remaining = stillToSend(campaign);

  if (reason === "ses-tenant-disabled") {
    return sesTenantDisabledDialogCopy(campaign.pauseDetail, remaining);
  }

  const hasReport = report !== undefined;
  const sent = report?.sent ?? campaign.recipients.sent;
  const bounceDenominator = bounceDenominatorOf(report, sent);
  const complained = report?.complained ?? 0;
  const hardBounced = report?.hardBounced ?? 0;

  if (reason === "complaint-rate") {
    if (!hasReport) {
      return {
        description: `This campaign paused after crossing the 0.08% spam complaint limit. Resuming sends to the remaining ${formatCount(remaining)} ${remaining === 1 ? "contact" : "contacts"} and can hurt domain reputation.`,
        title: "Resume despite high complaint rate?",
      };
    }

    const rate = formatComplaintRate(complained, sent);

    return {
      description: `This campaign paused after hitting ${rate} complaints (${formatCount(complained)} of ${formatCount(sent)} sent), above the 0.08% limit. Resuming sends to the remaining ${formatCount(remaining)} ${remaining === 1 ? "contact" : "contacts"} and can hurt domain reputation.`,
      title: "Resume despite high complaint rate?",
    };
  }

  if (reason === "hard-bounce-rate") {
    if (!hasReport) {
      return {
        description: `This campaign paused after crossing the 2.0% hard-bounce limit. Resuming sends to the remaining ${formatCount(remaining)} ${remaining === 1 ? "contact" : "contacts"}.`,
        title: "Resume despite high hard-bounce rate?",
      };
    }

    const rate = formatHardBounceRate(hardBounced, bounceDenominator);

    const counted =
      bounceDenominator === sent
        ? `${formatCount(sent)} sent`
        : `${formatCount(bounceDenominator)} attempted sends`;

    return {
      description: `This campaign paused after hitting ${rate} hard bounces (${formatCount(hardBounced)} of ${counted}), above the 2.0% limit. Resuming sends to the remaining ${formatCount(remaining)} ${remaining === 1 ? "contact" : "contacts"}.`,
      title: "Resume despite high hard-bounce rate?",
    };
  }

  const detail =
    campaign.pauseDetail === null ? "" : ` (${campaign.pauseDetail})`;

  return {
    description: `The 5% sample exceeded deliverability limits${detail}. Resuming dispatches all remaining ${formatCount(remaining)} ${remaining === 1 ? "contact" : "contacts"}.`,
    title: `Send remaining ${formatCount(remaining)} ${remaining === 1 ? "contact" : "contacts"} anyway?`,
  };
};

/**
 * Destructive confirmation dialog opened before resuming an automatically
 * paused Campaign so nobody accidentally blasts into a bounce or complaint
 * spike.
 */
export const ResumeAutoPausedDialog = ({
  campaign,
  finalFocus,
  onExited,
  onOpenChange,
  onOutdated,
  onRefused,
  onResumed,
  open,
  organization,
  report,
}: {
  readonly campaign: Campaign;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onOutdated: () => void;
  readonly onRefused: () => void;
  readonly onResumed: (resumed: Campaign) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly report: CampaignReport | undefined;
}) => {
  const resume = useResumeCampaign(organization.id, campaign.id);
  const formId = useId();

  const autoPaused =
    campaign.status === "paused" && isAutoPauseReason(campaign.pauseReason);

  const { isPending, isSuccess } = resume;

  useEffect(() => {
    if (open && !autoPaused && !isPending && !isSuccess) {
      onOutdated();
    }
  }, [autoPaused, isPending, isSuccess, onOutdated, open]);

  const [lastReason, setLastReason] = useState<AutoPauseReason>(() =>
    isAutoPauseReason(campaign.pauseReason)
      ? campaign.pauseReason
      : "complaint-rate"
  );

  if (
    isAutoPauseReason(campaign.pauseReason) &&
    campaign.pauseReason !== lastReason
  ) {
    setLastReason(campaign.pauseReason);
  }

  const reason: AutoPauseReason = isAutoPauseReason(campaign.pauseReason)
    ? campaign.pauseReason
    : lastReason;

  const copy = dialogCopyFor(reason, campaign, report);

  const confirmResume = () => {
    if (resume.isPending) {
      return;
    }

    resume.mutate(undefined, {
      onError: (error) => {
        if (movedOn(error)) {
          onRefused();
        }
      },
      onSuccess: onResumed,
    });
  };

  const problem =
    resume.error === null || movedOn(resume.error)
      ? null
      : matchApiError(resume.error, {
          fallback: (failure) =>
            dnsProblemOf(failure, "It’s still paused.") ??
            "Mailquilt couldn’t reach its server. Check your connection, then try again. It’s still paused.",
          overrides: {
            PlanVolumeLimitReached: (failure) =>
              failure instanceof PlanVolumeLimitReached
                ? planVolumeLimitMessage(failure)
                : "Your monthly send cap has been reached. Review Billing to upgrade or add capacity.",
            RateLimited: (error) =>
              `${rateLimitedMessage(error)} It’s still paused.`,
            SendingDomainNotReady:
              campaign.from === null
                ? "The campaign’s sending domain hasn’t passed its DKIM and DMARC checks yet."
                : `${domainOf(campaign.from.email)} hasn’t passed its DKIM and DMARC checks yet.`,
            SendingDomainRequired:
              campaign.from === null
                ? "Add a sending domain before resuming this campaign."
                : `Add ${domainOf(campaign.from.email)} as a sending domain before resuming this campaign.`,
            SignInRequired:
              "You’ve been signed out. Sign in again, then resume it. It’s still paused.",
            TrackingDomainRequired:
              "Hosted installs require your organization’s own tracking domain before resuming a campaign with tracking enabled.",
          },
        });

  return (
    <ActionDialog
      actionLabel="Resume sending"
      busy={resume.isPending}
      description={copy.description}
      destructive
      dismissLabel="Keep paused"
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={copy.title}
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          confirmResume();
        }}
      >
        {problem === null ? null : (
          <Banner role="alert" title={problem} variant="error" />
        )}
      </form>
    </ActionDialog>
  );
};
