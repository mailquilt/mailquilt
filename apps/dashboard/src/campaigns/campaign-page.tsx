import { Banner, Button, DropdownMenu, LinkButton } from "@cloudflare/kumo";
import {
  AB_TEST_DEFAULT_SAMPLE_PERCENT,
  exceedsComplaintRateLimit,
  exceedsHardBounceRateLimit,
  formatComplaintRate,
  formatHardBounceRate,
  formatWarmupRampSchedule,
  isAutoPauseReason,
  isFeedbackCapableConnection,
  isRtlLocale,
  minimumRecipientsForAbTest,
  PlanVolumeLimitReached,
  RECIPIENT_LOCALE_INFO,
  SAMPLE_FIRST_MIN_RECIPIENTS,
  hasRole,
} from "@repo/domain";
import type {
  AbVariantId,
  AutoPauseReason,
  Campaign,
  CampaignAbState,
  CampaignAbTest,
  CampaignId,
  CampaignReport,
  List,
  MissedScheduleReason,
  Organization,
  OrganizationBilling,
  ProviderConnection,
  RecipientLocale,
  Segment,
  SendingDomain,
} from "@repo/domain";
import { useQueryClient } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { DateTime } from "effect";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { matchApiError } from "../api-errors.ts";
import { loadingFirstTime } from "../api.ts";
import { useLists, useSegments } from "../audience/audience-api.ts";
import { formatCount, sentenceEnd } from "../audience/format.ts";
import { useOrganizationBilling } from "../billing/billing-api.ts";
import { planVolumeLimitMessage } from "../billing/billing-errors.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import {
  domainOf,
  recordsOf,
  statusOf,
  warningsIn,
} from "../domains/dns-records.ts";
import { DomainStatusLabel } from "../domains/domain-status.tsx";
import { useSendingDomains } from "../domains/domains-api.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { BdiLocaleName } from "../i18n/locale-ui.tsx";
import {
  CalendarIcon,
  CopyIcon,
  DotsThreeIcon,
  LinkIcon,
  PaperPlaneTiltIcon,
  PauseIcon,
  PencilSimpleIcon,
  PlayIcon,
  TrashIcon,
} from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import { useDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { useAccount } from "../layout/session-gates.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { Tabs } from "../layout/tabs.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import { organizationsQueryKey } from "../organizations/organizations.tsx";
import { InvalidatedApprovalBanner } from "../proofing/invalidated-approval-banner.tsx";
import { useProofingStatus } from "../proofing/proofing-api.ts";
import { ShareProofingDialog } from "../proofing/share-proofing-dialog.tsx";
import { useProviderConnections } from "../providers/providers-api.ts";
import { CampaignArchiveSection } from "./campaign-archive-section.tsx";
import { formatMoment, formatSince } from "./campaign-dates.ts";
import {
  AudienceLines,
  audienceNamesOf,
  listSummary,
  listsInWords,
} from "./campaign-lists.tsx";
import {
  CampaignPreflight,
  hasMissedTrackingProblem,
  hasVerifiedTrackingDomain,
  isTracked,
  resolveTrialCap,
} from "./campaign-preflight.tsx";
import type { Problem, TrialCapInfo } from "./campaign-preflight.tsx";
import {
  appendPreviewFooter,
  CampaignPreviewFrame,
} from "./campaign-preview.tsx";
import { CampaignProgress, stillToSend } from "./campaign-progress.tsx";
import {
  bounceDenominatorOf,
  CampaignReportSection,
  shouldShowCampaignReport,
} from "./campaign-report.tsx";
import { CampaignBlock } from "./campaign-status.tsx";
import {
  campaignKey,
  invalidateCampaignReportAndIssues,
  useCampaign,
  useCampaignReport,
  useCancelSchedule,
  usePauseCampaign,
  useRecipientCount,
  useRecipientSnoozedExcluded,
  useRefreshCampaignPages,
  useResumeCampaign,
} from "./campaigns-api.ts";
import { CancelCampaignDialog, movedOn } from "./cancel-campaign-dialog.tsx";
import { DeleteDraftDialog } from "./delete-draft-dialog.tsx";
import { EmailPreflightCard } from "./email-preflight-card.tsx";
import type { EmailPreflightVariant } from "./email-preflight-card.tsx";
import { EmailPreview } from "./email-preview.tsx";
import { failedToCount, TryAgain } from "./list-choice.tsx";
import { ResumeAutoPausedDialog } from "./resume-auto-paused-dialog.tsx";
import { SampleFirstCard } from "./sample-first-card.tsx";
import { ScheduleCampaignDialog } from "./schedule-campaign-dialog.tsx";
import {
  cityOf,
  clockIn,
  inZone,
  longDayIn,
  viewerClock,
  viewerZone,
} from "./schedule-time.ts";
import {
  dnsProblemOf,
  refusalOf,
  SendCampaignDialog,
} from "./send-campaign-dialog.tsx";
import type { SendRefusal } from "./send-campaign-dialog.tsx";
import { SendTestCampaignDialog } from "./send-test-campaign-dialog.tsx";
import { useDuplicateCampaignAction } from "./use-duplicate-campaign.ts";
import { WarmupProgressCard } from "./warmup-progress-card.tsx";

const contacts = (count: number) =>
  `${formatCount(count)} ${count === 1 ? "contact" : "contacts"}`;

const sentTo = ({ recipients }: Campaign) =>
  recipients.failed === 0
    ? contacts(recipients.total)
    : `${formatCount(recipients.sent)} of ${contacts(recipients.total)}`;

const sentSoFar = ({ recipients }: Campaign) =>
  `${formatCount(recipients.sent)} of ${contacts(recipients.total)}`;

const isUnderway = ({ status }: Campaign) =>
  status === "preparing" || status === "sending" || status === "paused";

type Schedule = NonNullable<Campaign["schedule"]>;

const scheduledDay = ({ at, timeZone }: Schedule) =>
  `${longDayIn(at, timeZone)} at ${clockIn(at, timeZone)}`;

const scheduledWords = (schedule: Schedule) => {
  const yours = viewerClock(schedule.at, schedule.timeZone);

  return yours === undefined
    ? scheduledDay(schedule)
    : `${scheduledDay(schedule)} in ${cityOf(schedule.timeZone)} (${yours} for you)`;
};

const scheduledWhere = ({ at, timeZone }: Schedule) => {
  const yours = viewerClock(at, timeZone);

  return yours === undefined
    ? `In ${cityOf(viewerZone())}, your time zone.`
    : `In ${cityOf(timeZone)}. That’s ${yours} for you.`;
};

const missedWhen = ({ at, timeZone }: Schedule) =>
  `${clockIn(at, timeZone)} on ${longDayIn(at, timeZone)}${inZone(timeZone)}`;

const Strong = ({ children }: { children: React.ReactNode }) => (
  <strong className="font-medium text-kumo-strong">{children}</strong>
);

const abSendingWords = (campaign: Campaign) => {
  if (campaign.abTest === null || campaign.abState === null) {
    return null;
  }

  const { abState, abTest } = campaign;

  if (abState.phase === "testing") {
    return (
      <>
        <Strong>Sending A/B test</Strong>,{" "}
        {formatCount(campaign.recipients.sent)} of{" "}
        {formatCount(abState.testCount)} test contacts sent.
      </>
    );
  }

  if (abState.phase === "awaiting_winner") {
    if (abTest.winningMetric === "manual") {
      const holdoutLabel =
        abState.holdoutCount === 1
          ? "1 holdout contact won’t"
          : `${formatCount(abState.holdoutCount)} holdout contacts won’t`;

      return (
        <>
          <Strong>Waiting for you to pick a winner</Strong>. {holdoutLabel} send
          until you choose one below.
        </>
      );
    }

    if (abState.evaluationAt !== null) {
      return (
        <>
          <Strong>Waiting to pick A/B winner</Strong>. Evaluating verified human
          clicks at {formatMoment(abState.evaluationAt)} before sending{" "}
          {contacts(abState.holdoutCount)} in the holdout.
        </>
      );
    }

    return (
      <>
        <Strong>Waiting to pick A/B winner</Strong>. Holding{" "}
        {contacts(abState.holdoutCount)} until the{" "}
        {abTest.evaluationWindowHours}h test window finishes.
      </>
    );
  }

  if (abState.phase === "sending_holdout") {
    const winnerLabel =
      abState.winnerVariantId === null
        ? "the winner"
        : `Variant ${abState.winnerVariantId}`;

    return (
      <>
        <Strong>Sending {winnerLabel} to holdout</Strong>,{" "}
        {formatCount(campaign.recipients.sent)} of{" "}
        {formatCount(campaign.recipients.total)} sent. It carries on if you
        close this page.
      </>
    );
  }

  if (abState.phase === "halted") {
    return (
      <>
        <Strong>A/B test halted</Strong>,{" "}
        {formatCount(campaign.recipients.sent)} of{" "}
        {formatCount(campaign.recipients.total)} sent.
      </>
    );
  }

  return null;
};

const warmupSendingWords = (campaign: Campaign) => {
  if (campaign.warmupRamp === null || campaign.warmupDay === null) {
    return null;
  }

  if (campaign.warmupNextSliceAt !== null) {
    return (
      <>
        <Strong>Waiting for Day {campaign.warmupDay + 1}</Strong>,{" "}
        {formatCount(campaign.recipients.sent)} of{" "}
        {formatCount(campaign.recipients.total)} sent so far. Next slice{" "}
        {formatMoment(campaign.warmupNextSliceAt)}.
      </>
    );
  }

  if (campaign.warmupCurrentDayLimit !== null) {
    return (
      <>
        <Strong>Sending warm-up Day {campaign.warmupDay}</Strong>,{" "}
        {formatCount(campaign.warmupDaySentCount)} of{" "}
        {formatCount(campaign.warmupCurrentDayLimit)} sent today (
        {formatCount(campaign.recipients.sent)} of{" "}
        {formatCount(campaign.recipients.total)} total).
      </>
    );
  }

  return (
    <>
      <Strong>Sending warm-up Day {campaign.warmupDay}</Strong>,{" "}
      {formatCount(campaign.recipients.sent)} of{" "}
      {formatCount(campaign.recipients.total)} sent.
    </>
  );
};

const statusWords = (campaign: Campaign, connectionName: string) => {
  if (campaign.status === "sent") {
    const when =
      campaign.sentAt === null ? "" : ` ${formatMoment(campaign.sentAt)}`;

    const { failed } = campaign.recipients;

    return (
      <>
        <Strong>Sent</Strong> to {sentTo(campaign)}
        {when}.
        {failed === 0 ? null : (
          <span className="text-kumo-subtle">
            {" "}
            {formatCount(failed)} couldn’t be sent through {connectionName}.
          </span>
        )}
      </>
    );
  }

  if (campaign.status === "preparing") {
    if (campaign.recipients.total > 0) {
      return (
        <>
          <Strong>Preparing recipients</Strong>, with{" "}
          {contacts(campaign.recipients.total)} prepared so far. Sending starts
          automatically once the audience is ready.
        </>
      );
    }

    return (
      <>
        <Strong>Preparing recipients</Strong>. Sending starts automatically once
        the audience is ready.
      </>
    );
  }

  if (campaign.status === "sending") {
    if (campaign.sampleSize !== null && campaign.sampleEvaluatedAt === null) {
      if (campaign.sampleEvaluateAt !== null) {
        return (
          <>
            <Strong>Checking 5% sample</Strong>,{" "}
            {formatCount(campaign.recipients.sent)} of{" "}
            {formatCount(campaign.recipients.total)} sent.
          </>
        );
      }

      return (
        <>
          <Strong>Sending 5% sample</Strong>,{" "}
          {formatCount(campaign.recipients.sent)} of{" "}
          {formatCount(campaign.sampleSize)} sample contacts sent.
        </>
      );
    }

    const abWords = abSendingWords(campaign);

    if (abWords !== null) {
      return abWords;
    }

    const warmupWords = warmupSendingWords(campaign);

    if (warmupWords !== null) {
      return warmupWords;
    }

    const since =
      campaign.sendingStartedAt === null
        ? ""
        : ` since ${formatSince(campaign.sendingStartedAt)}`;

    return (
      <>
        <Strong>Sending</Strong> to {contacts(campaign.recipients.total)}
        {since}. It carries on if you close this page.
      </>
    );
  }

  if (campaign.status === "paused") {
    if (isAutoPauseReason(campaign.pauseReason)) {
      return (
        <>
          <Strong>Paused automatically</Strong>,{" "}
          {formatCount(campaign.recipients.sent)} of{" "}
          {formatCount(campaign.recipients.total)} sent.
        </>
      );
    }

    return (
      <>
        <Strong>Paused</Strong>, with {sentSoFar(campaign)} sent it and{" "}
        {formatCount(stillToSend(campaign))} waiting until you resume it.
      </>
    );
  }

  if (campaign.status === "cancelled") {
    if (campaign.recipients.total === 0) {
      return (
        <>
          <Strong>Cancelled</Strong> before any emails were sent.
        </>
      );
    }

    return (
      <>
        <Strong>Cancelled</Strong>, with {sentSoFar(campaign)} sent it and{" "}
        {formatCount(stillToSend(campaign))} left unsent.
      </>
    );
  }

  if (campaign.status === "scheduled" && campaign.schedule !== null) {
    return (
      <>
        <Strong>Scheduled</Strong> for {scheduledWords(campaign.schedule)}.
        Nothing has been sent, and it can’t be edited until you cancel the
        schedule.
      </>
    );
  }

  return (
    <>
      <Strong>Draft</Strong>, created {formatMoment(campaign.createdAt)}.
      Nothing has been sent.
    </>
  );
};

const StatusLine = ({
  campaign,
  connectionName,
  ref,
}: {
  campaign: Campaign;
  connectionName: string;
  ref: React.RefObject<HTMLSpanElement | null>;
}) => {
  const sendingHeight = useRef<number>(undefined);
  const [heldHeight, setHeldHeight] = useState<number>();

  // WARNING: on a narrow screen "Sending … It carries on if you close this page." takes more lines than "Sent …", so the line keeps the height it had while sending, or everything below would jump as it finishes; a resize lets it go.
  useLayoutEffect(() => {
    if (campaign.status === "preparing" || campaign.status === "sending") {
      sendingHeight.current = ref.current?.offsetHeight;
    } else if (campaign.status === "sent") {
      setHeldHeight(sendingHeight.current);
    }
  }, [campaign.status, ref]);

  useEffect(() => {
    if (heldHeight === undefined) {
      return;
    }

    const release = () => setHeldHeight(undefined);

    window.addEventListener("resize", release, { once: true });

    return () => window.removeEventListener("resize", release);
  }, [heldHeight]);

  const held: Record<string, string> | undefined =
    heldHeight === undefined
      ? undefined
      : { "--mq-held-height": `${heldHeight}px` };

  return (
    <span
      className="flex min-h-(--mq-held-height) items-start gap-2 outline-none"
      ref={ref}
      style={held}
      tabIndex={-1}
    >
      <span className="flex h-lh items-center">
        <CampaignBlock live status={campaign.status} />
      </span>
      <span className="min-w-0 break-words">
        {statusWords(campaign, connectionName)}
      </span>
    </span>
  );
};

const Missing = ({ children }: { children: React.ReactNode }) => (
  <span className="inline-flex items-center gap-2 text-kumo-subtle">
    <CampaignBlock status="draft" />
    {children}
  </span>
);

const Facts = ({ rows }: { rows: FactRows }) => (
  <dl className="divide-y divide-kumo-hairline text-base">
    {rows.map(([term, value]) => (
      <div
        className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-x-4 py-3 max-sm:grid-cols-1 max-sm:gap-y-0.5"
        key={term}
      >
        <dt className="text-kumo-subtle max-sm:text-sm">{term}</dt>
        <dd className="min-w-0 break-words text-kumo-strong">{value}</dd>
      </div>
    ))}
  </dl>
);

const sendingDomainOf = (
  campaign: Campaign,
  domains: readonly SendingDomain[]
) => {
  const email = campaign.from?.email;

  if (email === undefined) {
    return;
  }

  return domains.find((domain) => domain.domain === domainOf(email));
};

const isUnsent = (campaign: Campaign) =>
  campaign.status === "draft" || campaign.status === "scheduled";

type FactRows = readonly (readonly [string, React.ReactNode])[];

type RecipientCount = UseQueryResult<number>;

// WARNING: one element for every state, so focus can move to it when Try again leaves the page; a new element per state would leave with it.
const GoesToNow = ({
  count,
  hasTargets,
}: {
  count: RecipientCount;
  hasTargets: boolean;
}) => {
  const tSending = useT("sending");
  let shown: React.ReactNode = contacts(count.data ?? 0);

  if (!hasTargets) {
    shown = <Missing>{tSending("campaignsFactNoOneNow")}</Missing>;
  } else if (failedToCount(count)) {
    shown = (
      <>
        <Missing>{tSending("campaignsFactCouldntCount")}</Missing>
        <TryAgain onRetry={() => count.refetch()} retrying={count.isFetching} />
      </>
    );
  } else if (count.isPlaceholderData) {
    shown = (
      <span className="text-kumo-subtle">
        {tSending("campaignsFactCountingAgain")}
      </span>
    );
  } else if (count.data === 0) {
    shown = <Missing>{tSending("campaignsFactNoOneNow")}</Missing>;
  }

  return (
    <span
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 outline-none"
      tabIndex={-1}
    >
      {shown}
    </span>
  );
};

const audienceFacts = (
  campaign: Campaign,
  lists: readonly List[],
  segments: readonly Segment[],
  count: RecipientCount,
  tSending: ReturnType<typeof useT<"sending">>
) => {
  const unsent = isUnsent(campaign);

  const rows: (readonly [string, React.ReactNode])[] = [
    [
      {
        cancelled: tSending("campaignsFactSentToAudience"),
        draft: tSending("campaignsFactSendsTo"),
        paused: tSending("campaignsFactSendingToAudience"),
        preparing: tSending("campaignsFactPreparingAudience"),
        scheduled: tSending("campaignsFactSendsTo"),
        sending: tSending("campaignsFactSendingToAudience"),
        sent: tSending("campaignsFactSentToAudience"),
      }[campaign.status],
      campaign.status === "draft" &&
      campaign.listIds.length === 0 &&
      campaign.segmentIds.length === 0 ? (
        <Missing key="to">{tSending("campaignsFactNotChosenYet")}</Missing>
      ) : (
        <AudienceLines
          key="to"
          listIds={campaign.listIds}
          lists={lists}
          segmentIds={campaign.segmentIds}
          segments={segments}
        />
      ),
    ],
  ];

  if (
    campaign.excludedListIds.length > 0 ||
    campaign.excludedSegmentIds.length > 0
  ) {
    rows.push([
      unsent
        ? tSending("campaignsFactLeavesOut")
        : tSending("campaignsFactLeftOut"),
      <AudienceLines
        key="out"
        listIds={campaign.excludedListIds}
        lists={lists}
        segmentIds={campaign.excludedSegmentIds}
        segments={segments}
      />,
    ]);
  }

  if (unsent) {
    const hasTargets = campaign.listIds.length + campaign.segmentIds.length > 0;

    rows.push([
      tSending("campaignsFactGoesToNow"),
      <GoesToNow count={count} hasTargets={hasTargets} key="now" />,
    ]);
  } else if (campaign.status === "preparing") {
    rows.push([
      "Prepared so far",
      campaign.recipients.total > 0
        ? contacts(campaign.recipients.total)
        : "Starting…",
    ]);
  } else if (campaign.status === "sending" || campaign.status === "paused") {
    rows.push(["Sending to", contacts(campaign.recipients.total)]);
  } else if (campaign.status === "cancelled") {
    rows.push([
      "Sent to",
      campaign.recipients.total === 0 ? "None" : sentSoFar(campaign),
    ]);
  } else {
    rows.push(["Sent to", sentTo(campaign)]);
  }

  return rows satisfies FactRows;
};

const FACT_LINK =
  "font-medium text-kumo-strong underline decoration-kumo-hairline underline-offset-4 hover:decoration-current focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-kumo-focus";

const domainFact = (
  campaign: Campaign,
  domain: SendingDomain | undefined,
  canManage: boolean
) => {
  if (campaign.from === null) {
    return <Missing>Choose a From address first</Missing>;
  }

  const emailDomain = domainOf(campaign.from.email);

  return domain === undefined ? (
    <span className="flex flex-col gap-0.5">
      {canManage ? (
        <Link
          className={`${FACT_LINK} w-fit`}
          search={{
            domain: emailDomain,
            returnToCampaign: campaign.id,
          }}
          to="/domains/new"
        >
          Add {emailDomain}
        </Link>
      ) : (
        <span className="font-medium text-kumo-strong">{emailDomain}</span>
      )}
      <Missing>Not a sending domain yet</Missing>
    </span>
  ) : (
    <span className="flex flex-col gap-0.5">
      <Link
        className={`${FACT_LINK} w-fit`}
        params={{ sendingDomainId: domain.id }}
        search={{ returnToCampaign: campaign.id }}
        to="/domains/$sendingDomainId"
      >
        {domain.domain}
      </Link>
      <DomainStatusLabel
        status={statusOf(domain)}
        warnings={warningsIn(recordsOf(domain, []))}
      />
    </span>
  );
};

const missingConnectionText = (
  campaign: Campaign,
  connectionsCount: number
) => {
  if (campaign.status !== "draft" || campaign.providerConnectionId !== null) {
    return "The connection was deleted";
  }

  return connectionsCount === 0 ? "No provider connected" : "Not chosen yet";
};

const senderFacts = (
  campaign: Campaign,
  connection: ProviderConnection | undefined,
  connectionsCount: number,
  domain: SendingDomain | undefined,
  canManage: boolean
) =>
  [
    [
      "From",
      campaign.from === null ? (
        <Missing key="from">Not set yet</Missing>
      ) : (
        <span className="block" key="from">
          {campaign.from.name ?? null}
          <span
            className={
              campaign.from.name === null
                ? "block"
                : "block text-sm text-kumo-subtle"
            }
          >
            <Breakable value={campaign.from.email} />
          </span>
        </span>
      ),
    ],
    ...(isUnsent(campaign)
      ? [["Sending domain", domainFact(campaign, domain, canManage)] as const]
      : []),
    [
      "Reply-to",
      campaign.replyTo === null ? (
        <span className="text-kumo-subtle" key="reply-to-from">
          The from email
        </span>
      ) : (
        <Breakable key="reply-to-value" value={campaign.replyTo} />
      ),
    ],
    [
      isUnsent(campaign) ? "Goes through" : "Went through",
      connection === undefined ? (
        <Missing key="connection-missing">
          {missingConnectionText(campaign, connectionsCount)}
        </Missing>
      ) : (
        connection.name
      ),
    ],
  ] satisfies FactRows;

const trackingDomainFact = (
  campaign: Campaign,
  organization: Organization,
  canManage: boolean,
  trackingDomainRequired: boolean
) => {
  const { trackingDomain } = organization;

  if (hasVerifiedTrackingDomain(organization)) {
    return canManage ? (
      <Link
        className={`${FACT_LINK} w-fit`}
        search={{ returnToCampaign: campaign.id }}
        to="/settings/tracking-domain"
      >
        {trackingDomain} (Verified)
      </Link>
    ) : (
      `${trackingDomain} (Verified)`
    );
  }

  if (trackingDomain !== null) {
    return canManage ? (
      <Link
        className={`${FACT_LINK} w-fit`}
        search={{ returnToCampaign: campaign.id }}
        to="/settings/tracking-domain"
      >
        {trackingDomain} (Not verified yet)
      </Link>
    ) : (
      `${trackingDomain} (Not verified yet)`
    );
  }

  if (trackingDomainRequired) {
    return canManage ? (
      <Link
        className={`${FACT_LINK} w-fit`}
        search={{ returnToCampaign: campaign.id }}
        to="/settings/tracking-domain"
      >
        Not configured (required)
      </Link>
    ) : (
      "Not configured (required)"
    );
  }

  return "Instance URL";
};

const sampleFirstFact = (
  campaign: Campaign,
  connection: ProviderConnection | undefined,
  counted: number | undefined,
  unsent: boolean
) => {
  if (!campaign.sampleFirst) {
    return "Off";
  }

  if (campaign.sampleSize !== null) {
    return `On (5% sample, ${contacts(campaign.sampleSize)})`;
  }

  if (connection !== undefined && !isFeedbackCapableConnection(connection)) {
    return "Skipped (connection doesn’t report bounces)";
  }

  if (
    unsent &&
    counted !== undefined &&
    counted < SAMPLE_FIRST_MIN_RECIPIENTS
  ) {
    return `Skipped (fewer than ${contacts(SAMPLE_FIRST_MIN_RECIPIENTS)})`;
  }

  if (
    !unsent &&
    campaign.status !== "preparing" &&
    campaign.recipients.total < SAMPLE_FIRST_MIN_RECIPIENTS
  ) {
    return `Skipped (fewer than ${contacts(SAMPLE_FIRST_MIN_RECIPIENTS)})`;
  }

  return "On (5% sample, 30-minute health check)";
};

const warmupRampFact = (campaign: Campaign, counted: number | undefined) => {
  if (campaign.warmupRamp === null) {
    return "Off";
  }

  const presetLabels = {
    aggressive: "Aggressive",
    conservative: "Conservative",
    custom: "Custom",
    standard: "Standard",
  } as const;

  const presetLabel = presetLabels[campaign.warmupRamp.preset];

  const schedule = formatWarmupRampSchedule(
    campaign.warmupRamp.dailyLimits,
    isUnsent(campaign) ? counted : undefined
  );

  return `${presetLabel} (${schedule}; ${campaign.warmupRamp.intervalHours} hours between slices)`;
};

const abTestFact = (
  abTest: CampaignAbTest | null,
  abState: CampaignAbState | null
) => {
  if (abTest === null) {
    return null;
  }

  const axisLabel =
    abTest.axis === "subject_preheader"
      ? "Subject & preheader"
      : "Email content";

  const metricLabel =
    abTest.winningMetric === "verified_human_ctr"
      ? `Verified human clicks after ${abTest.evaluationWindowHours}h`
      : "Manual winner selection";

  const winnerClause =
    abState?.winnerVariantId !== null && abState?.winnerVariantId !== undefined
      ? `; Variant ${abState.winnerVariantId} won`
      : "";

  return `${axisLabel} (${abTest.samplePercent}% split, ${metricLabel}${winnerClause})`;
};

const deliveryAndTrackingFacts = (
  campaign: Campaign,
  connection: ProviderConnection | undefined,
  organization: Organization,
  counted: number | undefined,
  canManage: boolean,
  trackingDomainRequired: boolean
) => {
  const abFact = abTestFact(campaign.abTest, campaign.abState);

  const rows: (readonly [string, React.ReactNode])[] = [
    ...(abFact === null ? [] : ([["A/B test", abFact]] as const)),
    [
      "Sample-first",
      sampleFirstFact(campaign, connection, counted, isUnsent(campaign)),
    ],
    ["Warm-up ramp", warmupRampFact(campaign, counted)],
    ["Open tracking", campaign.trackOpens ? "On" : "Off"],
    ["Click tracking", campaign.trackClicks ? "On" : "Off"],
  ];

  if (isTracked(campaign)) {
    rows.push([
      "Tracking domain",
      trackingDomainFact(
        campaign,
        organization,
        canManage,
        trackingDomainRequired
      ),
    ]);
  }

  return rows satisfies FactRows;
};

const hasTrackingDomainProblem = (
  campaign: Campaign,
  organization: Organization,
  refusal: SendRefusal | undefined,
  trackingDomainRequired: boolean
) =>
  refusal === "tracking-domain" ||
  hasMissedTrackingProblem(campaign, organization) ||
  (trackingDomainRequired &&
    isTracked(campaign) &&
    !hasVerifiedTrackingDomain(organization));

const exceedsTrialCap = (
  campaign: Campaign,
  trialCap: TrialCapInfo | undefined,
  count: number | undefined
) =>
  isUnsent(campaign) &&
  trialCap !== undefined &&
  count !== undefined &&
  count > trialCap.remaining;

const isMissingLettermintBroadcastRoute = (
  connection: ProviderConnection | undefined
) =>
  connection?.provider === "lettermint" &&
  connection.lettermint.broadcastRoute === null;

const domainAndAudienceProblemOf = (
  campaign: Campaign,
  domain: SendingDomain | undefined,
  count: number | undefined,
  refusal: SendRefusal | undefined,
  trialCap: TrialCapInfo | undefined
) => {
  if (campaign.from === null || refusal === "sender") {
    return "sender" satisfies Problem;
  }

  if (domain === undefined || refusal === "domain") {
    return "domain" satisfies Problem;
  }

  // WARNING: only a fresh server refusal holds the domain client-side; stale stored checks stay advisory so Send/Schedule trigger a live DNS lookup per ADR 0020.
  if (refusal === "domain-held") {
    return "domain-held" satisfies Problem;
  }

  if (
    (campaign.listIds.length === 0 && campaign.segmentIds.length === 0) ||
    refusal === "audience"
  ) {
    return "audience" satisfies Problem;
  }

  if (count === 0 || refusal === "nobody") {
    return "nobody" satisfies Problem;
  }

  if (refusal === "ab-too-small") {
    return "ab-too-small" satisfies Problem;
  }

  if (refusal === "ab-clicks-required") {
    return "ab-clicks-required" satisfies Problem;
  }

  if (campaign.abTest !== null) {
    const minNeeded = minimumRecipientsForAbTest(
      campaign.abTest.samplePercent,
      campaign.abTest.variants.length
    );

    if (count !== undefined && count < minNeeded) {
      return "ab-too-small" satisfies Problem;
    }

    if (
      campaign.abTest.winningMetric === "verified_human_ctr" &&
      !campaign.trackClicks
    ) {
      return "ab-clicks-required" satisfies Problem;
    }
  }

  if (exceedsTrialCap(campaign, trialCap, count)) {
    return "trial-cap" satisfies Problem;
  }
};

const problemOf = (
  campaign: Campaign,
  connection: ProviderConnection | undefined,
  domain: SendingDomain | undefined,
  organization: Organization,
  count: number | undefined,
  refusal: SendRefusal | undefined,
  trackingDomainRequired: boolean,
  trialCap: TrialCapInfo | undefined
) => {
  // WARNING: CampaignNotDraft also answers a Campaign someone else scheduled; once it has loaded as scheduled, the page says so in its status line, not as "already sending".
  if (refusal === "already" && campaign.status !== "scheduled") {
    return "already" satisfies Problem;
  }

  if (
    (isUnsent(campaign) || campaign.status === "paused") &&
    (organization.suspendedAt !== null || refusal === "suspended")
  ) {
    return "suspended" satisfies Problem;
  }

  if (!isUnsent(campaign)) {
    return;
  }

  if (
    hasTrackingDomainProblem(
      campaign,
      organization,
      refusal,
      trackingDomainRequired
    )
  ) {
    return "tracking-domain" satisfies Problem;
  }

  if (connection === undefined || refusal === "connection") {
    return "connection" satisfies Problem;
  }

  if (isMissingLettermintBroadcastRoute(connection)) {
    return "lettermint-broadcast-route" satisfies Problem;
  }

  if (organization.postalAddress === null || refusal === "address") {
    return "address" satisfies Problem;
  }

  return domainAndAudienceProblemOf(campaign, domain, count, refusal, trialCap);
};

const aboutTheAudience = (campaign: Campaign) => {
  if (campaign.status === "scheduled") {
    return "Everyone subscribed to its lists when it starts, once each, except anyone who is or was on a list it leaves out, stopped all marketing email or has a suppressed address. If no one is by then, it isn’t sent and goes back to being a draft.";
  }

  if (isUnderway(campaign)) {
    return "Everyone subscribed to its lists when it started sending, once each, except anyone who is or was on a list it leaves out, stopped all marketing email or has a suppressed address. Anyone who subscribed later doesn’t get it.";
  }

  if (campaign.status === "cancelled") {
    return "The contacts it was going to when it started sending, once each. It was cancelled before it reached them all.";
  }

  return campaign.status === "draft"
    ? "Everyone subscribed to its lists at the moment you send, once each, except anyone who is or was on a list it leaves out, stopped all marketing email or has a suppressed address."
    : "The contacts it went to when it was sent, once each. Anyone who subscribed later doesn’t get it.";
};

const resolveCampaignEmailVariants = (campaign: Campaign) => {
  if (campaign.abTest === null) {
    return [
      {
        html: campaign.html,
        id: "A" as const,
        locale: campaign.defaultLocale,
        preheader: campaign.preheader,
        subject: campaign.subject,
      },
    ];
  }

  return campaign.abTest.variants.map((variant) => ({
    html: variant.id === "A" ? campaign.html : (variant.html ?? campaign.html),
    id: variant.id,
    locale: campaign.defaultLocale,
    preheader: variant.id === "A" ? campaign.preheader : variant.preheader,
    subject: variant.id === "A" ? campaign.subject : variant.subject,
  }));
};

const resolveCampaignLocaleEntries = (campaign: Campaign) => [
  {
    html: campaign.html,
    isDefault: true,
    locale: campaign.defaultLocale,
    preheader: campaign.preheader,
    subject: campaign.subject,
  },
  ...campaign.localeVariants.map((variant) => ({
    html: variant.html,
    isDefault: false,
    locale: variant.locale,
    preheader: variant.preheader,
    subject: variant.subject,
  })),
];

const resolveCampaignPreflightVariants = (campaign: Campaign) => {
  if (campaign.abTest !== null) {
    return resolveCampaignEmailVariants(
      campaign
    ) satisfies readonly EmailPreflightVariant[];
  }

  if (campaign.localeVariants.length === 0) {
    return;
  }

  return resolveCampaignLocaleEntries(campaign).map((entry) => ({
    html: entry.html,
    id: entry.locale,
    label: `${RECIPIENT_LOCALE_INFO[entry.locale].englishName} (${entry.locale.toUpperCase()})`,
    locale: entry.locale,
    preheader: entry.preheader,
    subject: entry.subject,
  })) satisfies readonly EmailPreflightVariant[];
};

const aboutTheEmail = (campaign: Campaign) => {
  if (campaign.abTest !== null) {
    if (campaign.status === "scheduled") {
      return "Each variant exactly as it’s sent, in a preview that runs no scripts. To change it, cancel the schedule, then edit it.";
    }

    if (isUnderway(campaign)) {
      return "Each variant as it goes out, in a preview that runs no scripts. Its footer shows your postal address as it is now.";
    }

    return campaign.status === "draft"
      ? "Each variant exactly as it’s sent, in a preview that runs no scripts."
      : "Each variant as it went out, in a preview that runs no scripts. Its footer shows your postal address as it is now.";
  }

  if (campaign.status === "scheduled") {
    return "The email exactly as it’s sent, in a preview that runs no scripts. To change it, cancel the schedule, then edit it.";
  }

  if (isUnderway(campaign)) {
    return "The email as it goes out, in a preview that runs no scripts. Its footer shows your postal address as it is now.";
  }

  return campaign.status === "draft"
    ? "The email exactly as it’s sent, in a preview that runs no scripts."
    : "The email as it went out, in a preview that runs no scripts. Its footer shows your postal address as it is now.";
};

const CampaignEmailEnvelopeMeta = ({
  preheader,
  rtlDir,
  subject,
}: {
  readonly preheader: string | null;
  readonly rtlDir: "rtl" | undefined;
  readonly subject: string;
}) => (
  <div className="flex flex-col gap-0.5 text-sm">
    <p className="text-kumo-strong">
      <span className="text-kumo-subtle">Subject: </span>
      <bdi dir={rtlDir}>{subject}</bdi>
    </p>
    {preheader === null || preheader.trim() === "" ? null : (
      <p className="text-kumo-subtle">
        <span>Preview text: </span>
        <bdi dir={rtlDir}>{preheader}</bdi>
      </p>
    )}
  </div>
);

const CampaignEmailLocaleSwitcher = ({
  activeEntry,
  entries,
  onSelectLocale,
  rtlDir,
  unsent,
}: {
  readonly activeEntry: ReturnType<typeof resolveCampaignLocaleEntries>[number];
  readonly entries: ReturnType<typeof resolveCampaignLocaleEntries>;
  readonly onSelectLocale: (locale: RecipientLocale) => void;
  readonly rtlDir: "rtl" | undefined;
  readonly unsent: boolean;
}) => (
  <div className="mb-4 flex flex-col gap-2.5">
    <div className="flex flex-wrap items-center gap-2.5">
      <div className="-m-px w-fit max-w-[calc(100%+2px)] self-start overflow-x-auto p-px">
        <Tabs
          className="w-fit self-start"
          onValueChange={(value) => {
            const match = entries.find((entry) => entry.locale === value);

            if (match !== undefined) {
              onSelectLocale(match.locale);
            }
          }}
          tabs={entries.map((entry) => ({
            label: (
              <span className="inline-flex items-center gap-1.5">
                <span className="font-mono text-xs uppercase">
                  {entry.locale}
                </span>
                <BdiLocaleName locale={entry.locale} />
              </span>
            ),
            value: entry.locale,
          }))}
          value={activeEntry.locale}
        />
      </div>
      {activeEntry.isDefault ? <SquareChip>Default</SquareChip> : null}
      {isRtlLocale(activeEntry.locale) ? (
        <SquareChip tone="strong">RTL</SquareChip>
      ) : null}
    </div>
    {unsent ? null : (
      <CampaignEmailEnvelopeMeta
        preheader={activeEntry.preheader}
        rtlDir={rtlDir}
        subject={activeEntry.subject}
      />
    )}
  </div>
);

const CampaignEmailAbSwitcher = ({
  activeVariant,
  isWinningVariant,
  onSelectVariant,
  rtlDir,
  unsent,
  variants,
}: {
  readonly activeVariant: ReturnType<
    typeof resolveCampaignEmailVariants
  >[number];
  readonly isWinningVariant: boolean;
  readonly onSelectVariant: (variantId: AbVariantId) => void;
  readonly rtlDir: "rtl" | undefined;
  readonly unsent: boolean;
  readonly variants: ReturnType<typeof resolveCampaignEmailVariants>;
}) => (
  <div className="mb-4 flex flex-col gap-2.5">
    <div className="flex flex-wrap items-center gap-2.5">
      <div className="-m-px w-fit max-w-[calc(100%+2px)] self-start overflow-x-auto p-px">
        <Tabs
          className="w-fit self-start"
          onValueChange={(value) => {
            const match = variants.find((variant) => variant.id === value);

            if (match !== undefined) {
              onSelectVariant(match.id);
            }
          }}
          tabs={variants.map((variant) => ({
            label: `Variant ${variant.id}`,
            value: variant.id,
          }))}
          value={activeVariant.id}
        />
      </div>
      {isWinningVariant ? <SquareChip>Winner</SquareChip> : null}
    </div>
    {unsent ? null : (
      <CampaignEmailEnvelopeMeta
        preheader={activeVariant.preheader}
        rtlDir={rtlDir}
        subject={activeVariant.subject}
      />
    )}
  </div>
);

const resolveActiveCampaignEmailContent = ({
  campaign,
  localeEntries,
  picked,
  pickedLocale,
  variants,
  winnerVariantId,
}: {
  readonly campaign: Campaign;
  readonly localeEntries: ReturnType<typeof resolveCampaignLocaleEntries>;
  readonly picked: {
    readonly campaignId: Campaign["id"];
    readonly variantId: AbVariantId;
    readonly winnerVariantId: AbVariantId | null;
  } | null;
  readonly pickedLocale: {
    readonly campaignId: Campaign["id"];
    readonly locale: RecipientLocale;
  } | null;
  readonly variants: ReturnType<typeof resolveCampaignEmailVariants>;
  readonly winnerVariantId: AbVariantId | null;
}) => {
  const defaultVariantId = winnerVariantId ?? "A";

  const candidateId =
    picked !== null &&
    picked.campaignId === campaign.id &&
    picked.winnerVariantId === winnerVariantId
      ? picked.variantId
      : defaultVariantId;

  const activeVariant =
    variants.find((variant) => variant.id === candidateId) ?? variants[0];

  const candidateLocale =
    pickedLocale !== null && pickedLocale.campaignId === campaign.id
      ? pickedLocale.locale
      : campaign.defaultLocale;

  const activeLocaleEntry =
    localeEntries.find((entry) => entry.locale === candidateLocale) ??
    localeEntries[0];

  if (activeVariant === undefined || activeLocaleEntry === undefined) {
    return null;
  }

  const hasMultipleVariants = campaign.abTest !== null && variants.length > 1;

  const hasMultipleLocales =
    campaign.abTest === null && campaign.localeVariants.length > 0;

  const activeContent = hasMultipleLocales ? activeLocaleEntry : activeVariant;
  const activeLocale = activeContent.locale;

  return {
    activeContent,
    activeLocale,
    activeLocaleEntry,
    activeVariant,
    hasMultipleLocales,
    hasMultipleVariants,
    rtlDir: isRtlLocale(activeLocale) ? ("rtl" as const) : undefined,
  };
};

const CampaignEmailSection = ({
  campaign,
  organization,
  unsent,
}: {
  readonly campaign: Campaign;
  readonly organization: Organization;
  readonly unsent: boolean;
}) => {
  const tSending = useT("sending");
  const variants = resolveCampaignEmailVariants(campaign);
  const localeEntries = resolveCampaignLocaleEntries(campaign);
  const winnerVariantId = campaign.abState?.winnerVariantId ?? null;

  const [picked, setPicked] = useState<{
    readonly campaignId: Campaign["id"];
    readonly variantId: AbVariantId;
    readonly winnerVariantId: AbVariantId | null;
  } | null>(null);

  const [pickedLocale, setPickedLocale] = useState<{
    readonly campaignId: Campaign["id"];
    readonly locale: RecipientLocale;
  } | null>(null);

  const resolved = resolveActiveCampaignEmailContent({
    campaign,
    localeEntries,
    picked,
    pickedLocale,
    variants,
    winnerVariantId,
  });

  if (resolved === null) {
    return null;
  }

  const {
    activeContent,
    activeLocale,
    activeLocaleEntry,
    activeVariant,
    hasMultipleLocales,
    hasMultipleVariants,
    rtlDir,
  } = resolved;

  return (
    <SettingsSection
      about={aboutTheEmail(campaign)}
      title={tSending("campaignsSectionEmailTitle")}
    >
      {hasMultipleVariants ? (
        <CampaignEmailAbSwitcher
          activeVariant={activeVariant}
          isWinningVariant={winnerVariantId === activeVariant.id}
          onSelectVariant={(variantId) =>
            setPicked({
              campaignId: campaign.id,
              variantId,
              winnerVariantId,
            })
          }
          rtlDir={rtlDir}
          unsent={unsent}
          variants={variants}
        />
      ) : null}
      {hasMultipleLocales ? (
        <CampaignEmailLocaleSwitcher
          activeEntry={activeLocaleEntry}
          entries={localeEntries}
          onSelectLocale={(locale) =>
            setPickedLocale({
              campaignId: campaign.id,
              locale,
            })
          }
          rtlDir={rtlDir}
          unsent={unsent}
        />
      ) : null}
      {unsent ? (
        <CampaignPreviewFrame
          campaignId={campaign.id}
          className="h-[38rem]"
          fit
          from={campaign.from}
          html={activeContent.html}
          locale={activeLocale}
          organization={organization}
          preheader={activeContent.preheader}
          subject={activeContent.subject}
          useServerPreview
          variantId={hasMultipleVariants ? activeVariant.id : undefined}
        />
      ) : (
        <EmailPreview
          className="h-[38rem]"
          fit
          html={appendPreviewFooter(
            activeContent.html,
            organization,
            activeLocale
          )}
          locale={activeLocale}
        />
      )}
    </SettingsSection>
  );
};

const alreadySentWhen = (campaign: Campaign) => {
  if (campaign.status === "sent" && campaign.sentAt !== null) {
    return `It was sent ${formatMoment(campaign.sentAt)}`;
  }

  if (campaign.sendingStartedAt === null) {
    return "It started sending";
  }

  return `It started sending ${formatMoment(campaign.sendingStartedAt)}`;
};

const AlreadySentBanner = ({
  campaign,
  organization,
}: {
  campaign: Campaign;
  organization: Organization;
}) => {
  const when = alreadySentWhen(campaign);

  const startedOnSchedule =
    campaign.status !== "draft" && campaign.schedule !== null;

  return (
    <Banner
      description={
        startedOnSchedule
          ? `${when}, at the time it was scheduled for.`
          : `${when}, from another tab or by someone else in ${sentenceEnd(organization.name)} It wasn’t sent again.`
      }
      title={
        campaign.status === "sent"
          ? "This campaign had already been sent"
          : "This campaign was already sending"
      }
    />
  );
};

const isBillingReadOnly = (billing: OrganizationBilling | undefined) =>
  billing?.hosted === true &&
  billing.billingAccount?.organizationReadOnly === true;

const isVolumeLimitReached = (billing: OrganizationBilling | undefined) => {
  if (billing?.hosted !== true || billing.usage === null) {
    return false;
  }

  const { combinedAllowance, combinedSentCount, monthlyAllowance, sentCount } =
    billing.usage;

  if (sentCount >= monthlyAllowance) {
    return true;
  }

  return (
    combinedAllowance !== null &&
    combinedSentCount !== null &&
    combinedSentCount >= combinedAllowance
  );
};

const MISSED_AS_PROBLEM = {
  "ab-test-audience-too-small": "ab-too-small",
  "no-provider-connection": "connection",
  "no-sending-domain": "domain",
  "no-subscribed-contacts": "nobody",
  "organization-suspended": "suspended",
  "sending-domain-not-ready": "domain-held",
  "tracking-domain-required": "tracking-domain",
} as const satisfies Record<
  Exclude<
    MissedScheduleReason,
    "billing-read-only" | "plan-volume-limit-reached"
  >,
  Problem
>;

const MISSED_WHY = {
  "ab-test-audience-too-small":
    "Fewer contacts than needed for the A/B test split would have received it then, so it went back to being a draft.",
  "billing-read-only":
    "This billing account was read-only then, so it went back to being a draft.",
  "no-provider-connection":
    "Its provider connection was deleted before then, so it went back to being a draft.",
  "no-sending-domain":
    "Its from address’s domain was no longer a sending domain then, so it went back to being a draft.",
  "no-subscribed-contacts":
    "No one would have got it then, so it went back to being a draft.",
  "organization-suspended":
    "Sending for this organization was suspended then, so it went back to being a draft.",
  "plan-volume-limit-reached":
    "This organization had reached its monthly send cap then, so it went back to being a draft.",
  "sending-domain-not-ready":
    "Its sending domain failed its DKIM or DMARC check then, so Gmail and Yahoo would have rejected it, and it went back to being a draft.",
  "tracking-domain-required":
    "This organization didn’t have a tracking domain configured then, so it went back to being a draft.",
} as const satisfies Record<MissedScheduleReason, string>;

const missedStillHoldsAction = (
  reason: MissedScheduleReason | null,
  organization: Organization,
  billing: OrganizationBilling | undefined
) => {
  const isBillingOwner =
    hasRole(organization.role, "owner") &&
    billing?.billingAccount?.isBillingAccountOwner === true;

  if (reason === "billing-read-only") {
    return isBillingOwner
      ? "Reactivate your plan in Billing before scheduling it again or sending it now."
      : "Ask the billing account owner to reactivate the plan in Billing before scheduling it again or sending it now.";
  }

  if (reason === "plan-volume-limit-reached") {
    return isBillingOwner
      ? "Upgrade your plan or add capacity in Billing, or wait for the next billing period, before scheduling it again or sending it now."
      : "Ask the billing account owner to upgrade the plan or add capacity in Billing, or wait for the next billing period, before scheduling it again or sending it now.";
  }

  return "Fix the item below to schedule it again or send it now.";
};

const nextAfterMissed = (schedule: Schedule, counted: number | undefined) =>
  schedule.missed === "no-subscribed-contacts" && counted !== undefined
    ? `${contacts(counted)} would get it now: schedule it again, or send it now.`
    : "Schedule it again, or send it now.";

const missedWhyFor = (
  reason: MissedScheduleReason | null,
  organization: Organization
) => {
  if (reason === null) {
    return "";
  }

  if (reason === "tracking-domain-required") {
    if (organization.trackingDomain === null) {
      return "This organization didn’t have a tracking domain configured then, so it went back to being a draft.";
    }

    if (organization.trackingDomainVerifiedAt === null) {
      return `This organization’s tracking domain (${organization.trackingDomain}) wasn’t verified yet then, so it went back to being a draft.`;
    }

    return "This organization didn’t have a verified tracking domain then, so it went back to being a draft.";
  }

  return MISSED_WHY[reason];
};

const MissedBanner = ({
  billing,
  counted,
  organization,
  schedule,
  stillHolds,
}: {
  billing: OrganizationBilling | undefined;
  counted: number | undefined;
  organization: Organization;
  schedule: Schedule;
  stillHolds: boolean;
}) => {
  const title = `It wasn’t sent at ${missedWhen(schedule)}`;

  const why = missedWhyFor(schedule.missed, organization);

  if (stillHolds) {
    return (
      <Banner
        description={`${why} ${missedStillHoldsAction(schedule.missed, organization, billing)}`}
        title={title}
      />
    );
  }

  const now = nextAfterMissed(schedule, counted);

  return <Banner description={`${why} ${now}`} title={title} />;
};

const scheduledDomainDescription = (
  from: Campaign["from"],
  canManage: boolean
) => {
  if (from === null) {
    return "Choose a From address on a verified sending domain before sending.";
  }

  const host = domainOf(from.email);

  return canManage
    ? `${host} isn’t a sending domain any more. Add it again, and pass its DNS checks, or it goes back to being a draft at its time.`
    : `${host} isn’t a sending domain any more. Ask an organization admin or owner to add it again and pass its DNS checks, or it goes back to being a draft at its time.`;
};

const scheduledDomainHeldDescription = (from: Campaign["from"]) =>
  from === null
    ? "Choose a From address on a verified sending domain before sending."
    : `${domainOf(from.email)} didn’t pass its DKIM or DMARC check when it was last checked. Fix its DNS records, or it goes back to being a draft at its time.`;

const ScheduledProblemBanner = ({
  campaign,
  connection,
  lists,
  organization,
  problem,
  schedule,
  segments,
  trialCap,
}: {
  campaign: Campaign;
  connection: ProviderConnection | undefined;
  lists: readonly List[];
  organization: Organization;
  problem: Exclude<Problem, "already">;
  schedule: Schedule;
  segments: readonly Segment[];
  trialCap?: TrialCapInfo;
}) => {
  const canManage = hasRole(organization.role, "admin");

  const unverifiedTrackingDomain =
    organization.trackingDomain !== null &&
    organization.trackingDomainVerifiedAt === null
      ? organization.trackingDomain
      : null;

  let scheduledTrackingDescription = canManage
    ? "Configure a tracking domain in Organization settings or cancel the schedule and turn off tracking, or it goes back to being a draft at its time."
    : "Ask an organization admin or owner to configure a tracking domain in Organization settings, or cancel the schedule and turn off tracking, or it goes back to being a draft at its time.";

  if (unverifiedTrackingDomain !== null) {
    scheduledTrackingDescription = canManage
      ? `Finish CNAME verification for ${unverifiedTrackingDomain} in Organization settings or cancel the schedule and turn off tracking, or it goes back to being a draft at its time.`
      : `Ask an organization admin or owner to finish CNAME verification for ${unverifiedTrackingDomain} in Organization settings, or cancel the schedule and turn off tracking, or it goes back to being a draft at its time.`;
  }

  const isBillingOwner =
    hasRole(organization.role, "owner") &&
    trialCap?.isBillingAccountOwner === true;

  let trialCapMessage = {
    description: isBillingOwner
      ? "You’ve used all your free trial sends. Choose a plan in Billing before then, or it goes back to being a draft at its time."
      : "You’ve used all your free trial sends. Ask the billing account owner to choose a plan in Billing before then, or it goes back to being a draft at its time.",
    title: `It won’t be sent at ${missedWhen(schedule)}`,
  };

  if (trialCap !== undefined && trialCap.remaining > 0) {
    const trialUnit = trialCap.remaining === 1 ? "trial send" : "trial sends";

    trialCapMessage = {
      description: isBillingOwner
        ? `You have ${formatCount(trialCap.remaining)} ${trialUnit} left, which is below this campaign’s audience. It will still start at ${missedWhen(schedule)} while sends remain. Choose a plan in Billing or reduce the audience before then.`
        : `You have ${formatCount(trialCap.remaining)} ${trialUnit} left, which is below this campaign’s audience. It will still start at ${missedWhen(schedule)} while sends remain. Ask the billing account owner to choose a plan in Billing or reduce the audience before then.`,
      title: "Exceeds your remaining trial sends",
    };
  }

  const said = {
    "ab-clicks-required": {
      description:
        "Click tracking is turned off while this A/B test is set to pick a winner by verified human clicks. Turn click tracking back on or switch the winning metric to manual before then, or it goes back to being a draft at its time.",
      title: `It won’t be sent at ${missedWhen(schedule)}`,
    },
    "ab-too-small": {
      description: `An A/B test needs at least ${campaign.abTest === null ? minimumRecipientsForAbTest(AB_TEST_DEFAULT_SAMPLE_PERCENT, 2) : minimumRecipientsForAbTest(campaign.abTest.samplePercent, campaign.abTest.variants.length)} subscribed recipients so every variant and the holdout have enough contacts. Add contacts or turn off A/B testing before then, or it goes back to being a draft at its time.`,
      title: `It won’t be sent at ${missedWhen(schedule)}`,
    },
    address: {
      description: canManage
        ? `Every campaign ends with ${organization.name}’s postal address, as anti-spam laws require. Add it once in Organization settings.`
        : `Every campaign ends with ${organization.name}’s postal address, as anti-spam laws require. Ask an organization admin or owner to add it in Organization settings.`,
      title: `It won’t be sent at ${missedWhen(schedule)} without a postal address`,
    },
    audience: {
      description:
        "Choose at least one list or segment in the draft before it can send.",
      title: `It won’t be sent at ${missedWhen(schedule)}`,
    },
    connection: {
      description:
        "Its provider connection was deleted. Cancel the schedule, then edit it to choose another, or it goes back to being a draft at its time.",
      title: `It won’t be sent at ${missedWhen(schedule)}`,
    },
    domain: {
      description: scheduledDomainDescription(campaign.from, canManage),
      title: `It won’t be sent at ${missedWhen(schedule)}`,
    },
    "domain-held": {
      description: scheduledDomainHeldDescription(campaign.from),
      title: `It won’t be sent at ${missedWhen(schedule)}`,
    },
    sender: {
      description: "Choose a From email address before it can send.",
      title: `It won’t be sent at ${missedWhen(schedule)}`,
    },
    "lettermint-broadcast-route": {
      description: canManage
        ? `${connection?.name ?? "Its Lettermint connection"} has no Broadcast route configured. Configure a Broadcast route in Providers or cancel the schedule and choose another connection, or it goes back to being a draft at its time.`
        : `${connection?.name ?? "Its Lettermint connection"} has no Broadcast route configured. Ask an organization admin or owner to configure a Broadcast route or cancel the schedule and choose another connection, or it goes back to being a draft at its time.`,
      title: `It won’t be sent at ${missedWhen(schedule)}`,
    },
    nobody: {
      description: `If no one is subscribed to ${listsInWords(audienceNamesOf(campaign.listIds, campaign.segmentIds, lists, segments))} by then, it isn’t sent and goes back to being a draft. Add contacts, or cancel the schedule and edit it to choose another audience.`,
      title: "No one would get it now",
    },
    suspended: {
      description:
        "Sending for this organization is suspended. Contact your instance administrator before then, or it goes back to being a draft at its time.",
      title: `It won’t be sent at ${missedWhen(schedule)}`,
    },
    "tracking-domain": {
      description: scheduledTrackingDescription,
      title: `It won’t be sent at ${missedWhen(schedule)}`,
    },
    "trial-cap": trialCapMessage,
  }[problem];

  return (
    <Banner description={said.description} title={said.title} variant="alert" />
  );
};

const missedStillHolds = (
  campaign: Campaign,
  missed: MissedScheduleReason | null,
  organization: Organization,
  problem: Problem | undefined,
  billing: OrganizationBilling | undefined,
  domain: SendingDomain | undefined
) => {
  if (missed === null) {
    return false;
  }

  if (missed === "billing-read-only") {
    return isBillingReadOnly(billing);
  }

  if (missed === "plan-volume-limit-reached") {
    return isVolumeLimitReached(billing);
  }

  if (missed === "organization-suspended") {
    return organization.suspendedAt !== null;
  }

  if (missed === "sending-domain-not-ready") {
    return (
      problem === "domain-held" ||
      (domain !== undefined && statusOf(domain) === "blocked")
    );
  }

  if (missed === "tracking-domain-required") {
    return (
      !hasVerifiedTrackingDomain(organization) &&
      (campaign.trackOpens || campaign.trackClicks)
    );
  }

  return problem !== undefined && problem === MISSED_AS_PROBLEM[missed];
};

// WARNING: one banner at most: a missed schedule's note takes the place of the problem that made it miss while that problem still holds, but a different problem since then is the one to show.
const PageBanner = ({
  billing,
  campaign,
  connection,
  connectionsCount,
  count,
  counted,
  domain,
  editHref,
  lists,
  organization,
  problem,
  publicPagesOrigin,
  refusal,
  segments,
  snoozedExcluded,
  trackingDomainRequired,
  transactionalDefault,
  trialCap,
}: {
  billing?: OrganizationBilling;
  campaign: Campaign;
  connection: ProviderConnection | undefined;
  connectionsCount: number;
  count: RecipientCount;
  counted: number | undefined;
  domain: SendingDomain | undefined;
  editHref: string;
  lists: readonly List[];
  organization: Organization;
  problem: Problem | undefined;
  publicPagesOrigin?: string | null;
  refusal: SendRefusal | undefined;
  segments: readonly Segment[];
  snoozedExcluded?: number | undefined;
  trackingDomainRequired: boolean;
  transactionalDefault?: ProviderConnection | undefined;
  trialCap?: TrialCapInfo;
}) => {
  const { schedule } = campaign;

  let scheduledProblem: Exclude<Problem, "already"> | undefined;

  if (problem !== undefined && problem !== "already") {
    scheduledProblem = problem;
  } else if (domain !== undefined && statusOf(domain) === "blocked") {
    scheduledProblem = "domain-held";
  }

  if (
    campaign.status === "scheduled" &&
    schedule !== null &&
    scheduledProblem !== undefined
  ) {
    return (
      <ScheduledProblemBanner
        campaign={campaign}
        connection={connection}
        lists={lists}
        organization={organization}
        problem={scheduledProblem}
        schedule={schedule}
        segments={segments}
        trialCap={trialCap}
      />
    );
  }

  if (problem === "already") {
    return (
      <AlreadySentBanner campaign={campaign} organization={organization} />
    );
  }

  if (campaign.status !== "draft") {
    return null;
  }

  const missed = schedule?.missed ?? null;

  const stillHolds = missedStillHolds(
    campaign,
    missed,
    organization,
    problem,
    billing,
    domain
  );

  const showMissed =
    schedule !== null &&
    missed !== null &&
    (problem === undefined || stillHolds);

  return (
    <div className="flex flex-col gap-3">
      {showMissed ? (
        <MissedBanner
          billing={billing}
          counted={counted}
          organization={organization}
          schedule={schedule}
          stillHolds={stillHolds}
        />
      ) : null}
      <CampaignPreflight
        campaign={campaign}
        connection={connection}
        connectionsCount={connectionsCount}
        count={count}
        counted={counted}
        domain={domain}
        editHref={editHref}
        lists={lists}
        organization={organization}
        problem={problem}
        publicPagesOrigin={publicPagesOrigin}
        refusal={refusal}
        segments={segments}
        snoozedExcluded={snoozedExcluded}
        trackingDomainRequired={trackingDomainRequired}
        transactionalDefault={transactionalDefault}
        trialCap={trialCap}
      />
      <EmailPreflightCard
        html={campaign.html}
        locale={campaign.defaultLocale}
        organization={organization}
        preheader={campaign.preheader}
        publicPagesOrigin={publicPagesOrigin}
        subject={campaign.subject}
        trackClicks={campaign.trackClicks}
        trackOpens={campaign.trackOpens}
        variantKind={
          campaign.abTest === null && campaign.localeVariants.length > 0
            ? "locale"
            : "ab"
        }
        variants={resolveCampaignPreflightVariants(campaign)}
      />
    </div>
  );
};

const EditLink = ({
  href,
  variant,
}: {
  href: string;
  variant: "primary" | "secondary";
}) => {
  const tCommon = useT("common");

  return (
    <LinkButton href={href} icon={PencilSimpleIcon} variant={variant}>
      {tCommon("edit")}
    </LinkButton>
  );
};

const testSendBlockerOf = ({
  connection,
  domain,
  from,
  organization,
  refusal,
}: {
  readonly connection: ProviderConnection | undefined;
  readonly domain: SendingDomain | undefined;
  readonly from: Campaign["from"];
  readonly organization: Organization;
  readonly refusal: SendRefusal | undefined;
}) => {
  if (organization.suspendedAt !== null || refusal === "suspended") {
    return "suspended" as const;
  }

  if (connection === undefined || refusal === "connection") {
    return "connection" as const;
  }

  if (isMissingLettermintBroadcastRoute(connection)) {
    return "lettermint-broadcast-route" as const;
  }

  if (from === null || refusal === "sender") {
    return "sender" as const;
  }

  if (domain === undefined || refusal === "domain") {
    return "domain" as const;
  }

  if (refusal === "domain-held") {
    return "domain-held" as const;
  }

  return null;
};

interface Loaded {
  readonly campaign: Campaign;
  readonly connections: readonly ProviderConnection[];
  readonly countedAt: number;
  readonly domains: readonly SendingDomain[];
  readonly organization: Organization;
}

interface Refused extends Loaded {
  readonly reason: SendRefusal;
}

const assertNeverRefusal = (reason: never): never => reason;

const domainHeldStillHolds = (refused: Refused, loaded: Loaded) => {
  if (refused.domains === loaded.domains) {
    return true;
  }

  if (loaded.campaign.from === null) {
    return false;
  }

  const fromEmail = domainOf(loaded.campaign.from.email);

  const matching = loaded.domains.find(
    (candidate) => candidate.domain.toLowerCase() === fromEmail
  );

  return matching !== undefined && statusOf(matching) === "blocked";
};

const trackingDomainStillHolds = (refused: Refused, loaded: Loaded) => {
  const stillMissingTrackingDomain =
    !hasVerifiedTrackingDomain(loaded.organization) ||
    refused.organization === loaded.organization;

  const stillTracks =
    loaded.campaign.trackOpens ||
    loaded.campaign.trackClicks ||
    refused.campaign === loaded.campaign;

  return stillMissingTrackingDomain && stillTracks;
};

const stillHolds = (refused: Refused, loaded: Loaded) => {
  switch (refused.reason) {
    case "already": {
      return loaded.campaign.status === "draft"
        ? loaded.campaign === refused.campaign
        : true;
    }

    case "tracking-domain": {
      return trackingDomainStillHolds(refused, loaded);
    }

    case "address":
    case "suspended": {
      return refused.organization === loaded.organization;
    }

    case "nobody":
    case "ab-too-small": {
      return refused.countedAt === loaded.countedAt;
    }

    case "ab-clicks-required":
    case "sender":
    case "audience": {
      return refused.campaign === loaded.campaign;
    }

    case "domain": {
      return refused.domains === loaded.domains;
    }

    case "domain-held": {
      return domainHeldStillHolds(refused, loaded);
    }

    case "connection": {
      return refused.connections === loaded.connections;
    }

    case "gone": {
      return true;
    }

    default: {
      return assertNeverRefusal(refused.reason);
    }
  }
};

// WARNING: a refusal other than "already sent" or "tracking-domain" holds only until what it was about loads again (the recipient count, the connections, or the Organization for its postal address); after that the page goes by them, or Lists that gained subscribers would stay blocked. Organization doesn't say whether the install is hosted, so a tracking-domain refusal holds until a tracking domain is set or tracking is turned off on the Campaign.
const stillRefused = (refused: Refused | undefined, loaded: Loaded) =>
  refused !== undefined && stillHolds(refused, loaded)
    ? refused.reason
    : undefined;

const movedOnMessage = (now: Campaign | null | undefined, tried: string) => {
  if (now?.status === "sent") {
    return {
      description: `Every email had been sent or tried before it could be ${tried}.`,
      title: "It had already finished sending",
    };
  }

  if (now?.status === "cancelled") {
    return {
      description:
        "It was cancelled from another tab or by someone else, so the emails it hadn’t sent won’t be.",
      title: "It had already been cancelled",
    };
  }

  return {
    description: "The page now shows where it stands.",
    title: "It had already changed",
  };
};

const sectionsClass = (unsent: boolean) =>
  unsent ? "flex flex-col" : "flex flex-col border-t border-kumo-hairline pt-6";

const scheduleResetKeyOf = (campaign: Campaign) =>
  campaign.schedule === null
    ? campaign.status
    : `${campaign.status}:${DateTime.toEpochMillis(campaign.schedule.at)}:${campaign.schedule.timeZone}:${campaign.schedule.missed ?? ""}`;

const MoreCampaignActions = ({
  busy,
  children,
  onDelete,
  onDuplicate,
  triggerRef,
}: {
  readonly busy: boolean;
  readonly children?: React.ReactNode;
  readonly onDelete?: () => void;
  readonly onDuplicate: () => void;
  readonly triggerRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  const tSending = useT("sending");

  return (
    <DropdownMenu>
      <DropdownMenu.Trigger
        aria-busy={busy || undefined}
        className="mq-press inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-kumo-base text-kumo-strong shadow-xs ring ring-kumo-line hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint max-sm:flex-none"
        ref={triggerRef}
        render={
          <button
            aria-label={tSending("campaignsStudioMoreActionsAria")}
            type="button"
          />
        }
      >
        <DotsThreeIcon aria-hidden="true" className="size-5" weight="bold" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" className="min-w-44 rounded-xl">
        {children}
        <DropdownMenu.Item
          disabled={busy}
          icon={CopyIcon}
          onClick={onDuplicate}
        >
          {busy
            ? tSending("campaignsActionDuplicating")
            : tSending("campaignsActionDuplicate")}
        </DropdownMenu.Item>
        {onDelete === undefined ? null : (
          <>
            <DropdownMenu.Separator />
            <DropdownMenu.Item
              icon={TrashIcon}
              onClick={onDelete}
              variant="danger"
            >
              {tSending("campaignsActionDeleteDraft")}
            </DropdownMenu.Item>
          </>
        )}
      </DropdownMenu.Content>
    </DropdownMenu>
  );
};

const sampleFailedBannerCopy = ({
  bounceDenominator,
  complained,
  hardBounced,
  hasReport,
  pauseDetail,
  remaining,
  sent,
}: {
  readonly bounceDenominator: number;
  readonly complained: number;
  readonly hardBounced: number;
  readonly hasReport: boolean;
  readonly pauseDetail: string | null;
  readonly remaining: number;
  readonly sent: number;
}) => {
  const remainingWords = remaining === 1 ? "contact was" : "contacts were";

  if (hasReport && exceedsComplaintRateLimit(complained, sent)) {
    const rate = formatComplaintRate(complained, sent);

    return {
      description: `${formatCount(complained)} of ${formatCount(sent)} sample recipients complained during the 30-minute check. The remaining ${formatCount(remaining)} ${remainingWords} never sent. Organization owners were notified.`,
      title: `Paused after 5% sample check: complaint rate reached ${rate} (limit: 0.08%)`,
    };
  }

  if (hasReport && exceedsHardBounceRateLimit(hardBounced, bounceDenominator)) {
    const rate = formatHardBounceRate(hardBounced, bounceDenominator);

    const sampleScope =
      bounceDenominator === sent
        ? `${formatCount(sent)} sample recipients`
        : `${formatCount(bounceDenominator)} attempted sample sends`;

    return {
      description: `${formatCount(hardBounced)} of ${sampleScope} hard-bounced during the 30-minute check. The remaining ${formatCount(remaining)} ${remainingWords} never sent. Organization owners were notified.`,
      title: `Paused after 5% sample check: hard-bounce rate reached ${rate} (limit: 2.0%)`,
    };
  }

  return {
    description: `${pauseDetail ?? "The 5% sample did not pass deliverability checks."} The remaining ${formatCount(remaining)} ${remainingWords} never sent. Organization owners were notified.`,
    title: "Paused after 5% sample check",
  };
};

const sesTenantDisabledBannerCopy = (
  pauseDetail: string | null,
  remaining: number
) => ({
  description: `${pauseDetail ?? "Amazon SES disabled sending for this provider connection’s tenant."} Organization owners were notified by email. Reinstate the tenant in AWS SES before resuming, or cancel the remaining ${formatCount(remaining)} ${remaining === 1 ? "contact" : "contacts"}.`,
  title: "Paused automatically: Amazon SES tenant sending disabled",
});

const complaintRateBannerCopy = (
  campaign: Campaign,
  report: CampaignReport | undefined,
  remaining: number
) => {
  const remainingLabel = `${formatCount(remaining)} ${remaining === 1 ? "contact" : "contacts"}`;

  if (report === undefined) {
    return {
      description: `${campaign.pauseDetail ?? "Spam complaints crossed the 0.08% auto-pause limit."} Organization owners were notified by email. Review the audience before resuming, or cancel the remaining ${remainingLabel}.`,
      title: "Paused automatically: complaint rate exceeded 0.08% limit",
    };
  }

  const rate = formatComplaintRate(report.complained, report.sent);

  return {
    description: `${formatCount(report.complained)} spam ${report.complained === 1 ? "complaint" : "complaints"} arrived across ${formatCount(report.sent)} sent emails. Organization owners were notified by email. Review the audience before resuming, or cancel the remaining ${remainingLabel}.`,
    title: `Paused automatically: complaint rate reached ${rate} (limit: 0.08%)`,
  };
};

const autoPauseBannerCopy = (
  reason: AutoPauseReason,
  campaign: Campaign,
  report: CampaignReport | undefined
) => {
  const remaining = stillToSend(campaign);

  if (reason === "ses-tenant-disabled") {
    return sesTenantDisabledBannerCopy(campaign.pauseDetail, remaining);
  }

  if (reason === "complaint-rate") {
    return complaintRateBannerCopy(campaign, report, remaining);
  }

  const hasReport = report !== undefined;
  const sent = report?.sent ?? campaign.recipients.sent;
  const bounceDenominator = bounceDenominatorOf(report, sent);
  const complained = report?.complained ?? 0;
  const hardBounced = report?.hardBounced ?? 0;

  if (reason === "hard-bounce-rate") {
    if (!hasReport) {
      return {
        description: `${campaign.pauseDetail ?? "Hard bounces crossed the 2.0% auto-pause limit."} Organization owners were notified by email. Clean invalid addresses before resuming, or cancel the remaining ${formatCount(remaining)} ${remaining === 1 ? "contact" : "contacts"}.`,
        title: "Paused automatically: hard-bounce rate exceeded 2.0% limit",
      };
    }

    const rate = formatHardBounceRate(hardBounced, bounceDenominator);

    const across =
      bounceDenominator === sent
        ? `${formatCount(sent)} sent emails`
        : `${formatCount(bounceDenominator)} attempted sends`;

    return {
      description: `${formatCount(hardBounced)} hard ${hardBounced === 1 ? "bounce" : "bounces"} arrived across ${across}. Organization owners were notified by email. Clean invalid addresses before resuming, or cancel the remaining ${formatCount(remaining)} ${remaining === 1 ? "contact" : "contacts"}.`,
      title: `Paused automatically: hard-bounce rate reached ${rate} (limit: 2.0%)`,
    };
  }

  return sampleFailedBannerCopy({
    bounceDenominator,
    complained,
    hardBounced,
    hasReport,
    pauseDetail: campaign.pauseDetail,
    remaining,
    sent,
  });
};

const AutoPauseBanner = ({
  campaign,
  report,
}: {
  readonly campaign: Campaign;
  readonly report: CampaignReport | undefined;
}) => {
  if (
    campaign.status !== "paused" ||
    !isAutoPauseReason(campaign.pauseReason)
  ) {
    return null;
  }

  const copy = autoPauseBannerCopy(campaign.pauseReason, campaign, report);

  return (
    <div className="mb-5">
      <Banner
        description={copy.description}
        role="alert"
        title={copy.title}
        variant="error"
      />
    </div>
  );
};

const CampaignHeaderActions = ({
  allowSendTest,
  campaign,
  cancelCampaign,
  cancellingSchedule,
  canWrite,
  duplicating,
  duplicateButton,
  editHref,
  moreActionsButton,
  onCancelSchedule,
  onDuplicate,
  onOpenDelete,
  onOpenResume,
  onOpenSchedule,
  onOpenSend,
  onOpenShare,
  onOpenTest,
  onPause,
  onResume,
  organization,
  pausing,
  problem,
  resumeButton,
  resuming,
  scheduleButton,
  sendButton,
  shareButton,
}: {
  readonly allowSendTest: boolean;
  readonly campaign: Campaign;
  readonly cancelCampaign: React.ReactNode;
  readonly cancellingSchedule: boolean;
  readonly canWrite: boolean;
  readonly duplicating: boolean;
  readonly duplicateButton: React.RefObject<HTMLButtonElement | null>;
  readonly editHref: string;
  readonly moreActionsButton: React.RefObject<HTMLButtonElement | null>;
  readonly onCancelSchedule: () => void;
  readonly onDuplicate: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenDelete: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenResume: () => void;
  readonly onOpenSchedule: () => void;
  readonly onOpenSend: () => void;
  readonly onOpenShare: () => void;
  readonly onOpenTest: (trigger: HTMLButtonElement | null) => void;
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly organization: Organization;
  readonly pausing: boolean;
  readonly problem: Problem | undefined;
  readonly resumeButton: React.RefObject<HTMLButtonElement | null>;
  readonly resuming: boolean;
  readonly scheduleButton: React.RefObject<HTMLButtonElement | null>;
  readonly sendButton: React.RefObject<HTMLButtonElement | null>;
  readonly shareButton: React.RefObject<HTMLButtonElement | null>;
}) => {
  const tSending = useT("sending");

  const shareAction = (
    <Button
      icon={LinkIcon}
      onClick={onOpenShare}
      ref={shareButton}
      type="button"
      variant="secondary"
    >
      {tSending("campaignsActionShare")}
    </Button>
  );

  if (campaign.status === "preparing") {
    return (
      <>
        {cancelCampaign}
        <MoreCampaignActions
          busy={duplicating}
          onDuplicate={() => onDuplicate(moreActionsButton.current)}
          triggerRef={moreActionsButton}
        />
      </>
    );
  }

  if (campaign.status === "sending") {
    return (
      <>
        {shareAction}
        {cancelCampaign}
        <BusyButton
          busy={pausing}
          busyLabel={
            <>
              <PauseIcon aria-hidden="true" className="size-4" />
              {tSending("campaignsActionPausing")}
            </>
          }
          onClick={onPause}
          variant="secondary"
        >
          <PauseIcon aria-hidden="true" className="size-4" />
          {tSending("campaignsActionPause")}
        </BusyButton>
        <MoreCampaignActions
          busy={duplicating}
          onDuplicate={() => onDuplicate(moreActionsButton.current)}
          triggerRef={moreActionsButton}
        />
      </>
    );
  }

  if (campaign.status === "paused") {
    const autoPaused = isAutoPauseReason(campaign.pauseReason);

    return (
      <>
        {shareAction}
        {cancelCampaign}
        <BusyButton
          busy={!autoPaused && resuming}
          busyLabel={
            <>
              <PlayIcon aria-hidden="true" className="size-4" />
              {tSending("campaignsActionResuming")}
            </>
          }
          disabled={organization.suspendedAt !== null}
          onClick={autoPaused ? onOpenResume : onResume}
          ref={resumeButton}
          variant="primary"
        >
          <PlayIcon aria-hidden="true" className="size-4" />
          {autoPaused
            ? tSending("campaignsActionResumeSending")
            : tSending("campaignsActionResume")}
        </BusyButton>
        <MoreCampaignActions
          busy={duplicating}
          onDuplicate={() => onDuplicate(moreActionsButton.current)}
          triggerRef={moreActionsButton}
        />
      </>
    );
  }

  if (campaign.status === "scheduled") {
    return (
      <>
        <BusyButton
          busy={cancellingSchedule}
          busyLabel={tSending("campaignsActionCancelling")}
          onClick={onCancelSchedule}
          variant="secondary"
        >
          {tSending("campaignsActionCancelSchedule")}
        </BusyButton>
        <Button
          icon={CalendarIcon}
          onClick={onOpenSchedule}
          ref={scheduleButton}
          variant="secondary"
        >
          {tSending("campaignsActionChangeTime")}
        </Button>
        <MoreCampaignActions
          busy={duplicating}
          onDuplicate={() => onDuplicate(moreActionsButton.current)}
          triggerRef={moreActionsButton}
        />
      </>
    );
  }

  if (campaign.status === "draft") {
    const blocked = problem !== undefined;

    return (
      <>
        {shareAction}
        <EditLink href={editHref} variant="secondary" />
        <Button
          disabled={blocked}
          icon={CalendarIcon}
          onClick={onOpenSchedule}
          ref={scheduleButton}
          variant="secondary"
        >
          {tSending("campaignsActionSchedule")}
        </Button>
        <Button
          disabled={blocked}
          icon={PaperPlaneTiltIcon}
          onClick={onOpenSend}
          ref={sendButton}
          variant="primary"
        >
          {tSending("campaignsActionSendNow")}
        </Button>
        <MoreCampaignActions
          busy={duplicating}
          onDelete={
            canWrite ? () => onOpenDelete(moreActionsButton.current) : undefined
          }
          onDuplicate={() => onDuplicate(moreActionsButton.current)}
          triggerRef={moreActionsButton}
        >
          {allowSendTest ? (
            <DropdownMenu.Item
              icon={PaperPlaneTiltIcon}
              onClick={() => onOpenTest(moreActionsButton.current)}
            >
              {tSending("campaignsActionSendTest")}
            </DropdownMenu.Item>
          ) : null}
        </MoreCampaignActions>
      </>
    );
  }

  return (
    <>
      {shouldShowCampaignReport(campaign) ? shareAction : null}
      <BusyButton
        busy={duplicating}
        busyLabel={
          <>
            <CopyIcon aria-hidden="true" className="size-4" />
            {tSending("campaignsActionDuplicating")}
          </>
        }
        onClick={() => onDuplicate(duplicateButton.current)}
        ref={duplicateButton}
        variant="secondary"
      >
        <CopyIcon aria-hidden="true" className="size-4" />
        {tSending("campaignsActionDuplicate")}
      </BusyButton>
    </>
  );
};

const sendTestBlockedReason = (
  campaign: Campaign,
  blocker:
    | "connection"
    | "domain"
    | "domain-held"
    | "lettermint-broadcast-route"
    | "sender"
    | "suspended"
    | null
) => {
  if (campaign.status !== "draft") {
    return "Only draft campaigns can send a test email.";
  }

  if (blocker === "suspended") {
    return "Sending for this organization is suspended, so test emails are disabled.";
  }

  if (blocker === "connection") {
    return "Choose a provider connection before sending a test email.";
  }

  if (blocker === "lettermint-broadcast-route") {
    return "Configure a Broadcast route on this Lettermint connection before sending a test email.";
  }

  if (blocker === "sender") {
    return "Choose a From address before sending a test email.";
  }

  if (blocker === "domain") {
    return campaign.from === null
      ? "Choose a From address on a verified sending domain before sending a test email."
      : `Add ${domainOf(campaign.from.email)} as a sending domain before sending a test email.`;
  }

  if (blocker === "domain-held") {
    return campaign.from === null
      ? "Choose a From address on a verified sending domain before sending a test email."
      : `${domainOf(campaign.from.email)} hasn’t passed its DKIM and DMARC checks yet, so a test email can’t be sent.`;
  }

  return "This campaign isn’t ready to send a test email right now.";
};

const useOpenTestOnMount = ({
  canOpen,
  onBlocked,
  onOpen,
  onTestOpened,
  openTestOnMount,
}: {
  readonly canOpen: boolean;
  readonly onBlocked: () => void;
  readonly onOpen: () => void;
  readonly onTestOpened?: () => void;
  readonly openTestOnMount?: boolean;
}) => {
  const handled = useRef(false);
  const canOpenRef = useRef(canOpen);
  const onBlockedRef = useRef(onBlocked);
  const onOpenRef = useRef(onOpen);
  const onTestOpenedRef = useRef(onTestOpened);

  useLayoutEffect(() => {
    canOpenRef.current = canOpen;
    onBlockedRef.current = onBlocked;
    onOpenRef.current = onOpen;
    onTestOpenedRef.current = onTestOpened;
  });

  useEffect(() => {
    if (openTestOnMount !== true || handled.current) {
      return;
    }

    if (!canOpenRef.current) {
      handled.current = true;
      onBlockedRef.current();
      onTestOpenedRef.current?.();

      return;
    }

    const frame = requestAnimationFrame(() => {
      handled.current = true;
      onOpenRef.current();
      onTestOpenedRef.current?.();
    });

    return () => cancelAnimationFrame(frame);
  }, [openTestOnMount]);
};

const focusProblemRegion = (
  problemRegion: React.RefObject<HTMLDivElement | null>,
  statusLine: React.RefObject<HTMLSpanElement | null>
) => {
  if ((problemRegion.current?.childElementCount ?? 0) > 0) {
    problemRegion.current?.focus();
  } else {
    statusLine.current?.focus();
  }
};

const useProblemFocus = ({
  problem,
  problemRegion,
  scheduleButton,
  sendButton,
  statusLine,
}: {
  readonly problem: Problem | undefined;
  readonly problemRegion: React.RefObject<HTMLDivElement | null>;
  readonly scheduleButton: React.RefObject<HTMLButtonElement | null>;
  readonly sendButton: React.RefObject<HTMLButtonElement | null>;
  readonly statusLine: React.RefObject<HTMLSpanElement | null>;
}) => {
  const shownProblem = useRef(problem);

  // WARNING: a problem found by asking again disables Send now and Schedule; focus moves off them (or off body once the browser blurs a disabled button) to the checklist so keyboard focus isn't lost.
  useEffect(() => {
    if (shownProblem.current === problem) {
      return;
    }

    shownProblem.current = problem;

    const focusLost =
      document.activeElement === document.body ||
      document.activeElement === sendButton.current ||
      document.activeElement === scheduleButton.current;

    if (problem !== undefined && focusLost) {
      focusProblemRegion(problemRegion, statusLine);
    }
  }, [problem, problemRegion, scheduleButton, sendButton, statusLine]);
};

const useStatusFocus = (
  status: Campaign["status"],
  statusLine: React.RefObject<HTMLSpanElement | null>
) => {
  const shownStatus = useRef(status);

  // WARNING: when asking again moves the Campaign on (it finished, or someone else paused or cancelled it), the button that had focus goes with the old status; focus would drop to the page, so it moves to the status line, which says what changed.
  useEffect(() => {
    if (shownStatus.current === status) {
      return;
    }

    shownStatus.current = status;

    if (document.activeElement === document.body) {
      statusLine.current?.focus();
    }
  }, [status, statusLine]);
};

const isInSampleCheck = (campaign: Campaign) =>
  campaign.status === "sending" &&
  campaign.sampleSize !== null &&
  campaign.sampleEvaluatedAt === null;

const isAutoPausedCampaign = (campaign: Campaign) =>
  campaign.status === "paused" && isAutoPauseReason(campaign.pauseReason);

const countedOf = (count: RecipientCount) =>
  failedToCount(count) || count.isPlaceholderData ? undefined : count.data;

const CampaignView = ({
  billing,
  campaign,
  connections,
  count,
  domains,
  lists,
  onMovedOn,
  onRefusal,
  onTestOpened,
  openTestOnMount,
  organization,
  publicPagesOrigin,
  segments,
  snoozedExcluded,
  trackingDomainRequired,
  trialCap,
}: {
  billing?: OrganizationBilling;
  campaign: Campaign;
  connections: readonly ProviderConnection[];
  count: RecipientCount;
  domains: readonly SendingDomain[];
  lists: readonly List[];
  onMovedOn: () => Promise<Campaign | null | undefined>;
  onRefusal: () => void;
  onTestOpened?: () => void;
  openTestOnMount?: boolean;
  organization: Organization;
  publicPagesOrigin?: string | null;
  segments: readonly Segment[];
  snoozedExcluded?: number | undefined;
  trackingDomainRequired: boolean;
  trialCap?: TrialCapInfo;
}) => {
  const tSending = useT("sending");
  const [refused, setRefused] = useState<Refused>();

  const loaded: Loaded = {
    campaign,
    connections,
    countedAt: count.dataUpdatedAt,
    domains,
    organization,
  };

  // WARNING: a count that failed to refresh, or one kept from other Lists, is no count; going by it would block or confirm a send on a number that isn't current. A draft with no targeted lists or segments reaches nobody.
  const hasTargets = campaign.listIds.length + campaign.segmentIds.length > 0;
  const counted = hasTargets ? countedOf(count) : 0;

  const refusal = stillRefused(refused, loaded);

  const sending = useDialog();
  const scheduling = useDialog();
  const stopping = useDialog();
  const deleting = useDialog();
  const resumingGuardrail = useDialog();
  const sharing = useDialog();
  const testing = useDialog();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const sendButton = useRef<HTMLButtonElement>(null);
  const scheduleButton = useRef<HTMLButtonElement>(null);
  const shareButton = useRef<HTMLButtonElement>(null);
  const resumeButton = useRef<HTMLButtonElement>(null);
  const moreActionsButton = useRef<HTMLButtonElement>(null);
  const duplicateButton = useRef<HTMLButtonElement>(null);
  const statusLine = useRef<HTMLSpanElement>(null);
  const problemRegion = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const connection = connections.find(
    (candidate) => candidate.id === campaign.providerConnectionId
  );

  const connectionName = connection?.name ?? "the provider";

  const feedbackCapable =
    connection !== undefined && isFeedbackCapableConnection(connection);

  const inSampleCheck = isInSampleCheck(campaign);

  const isAutoPaused = isAutoPausedCampaign(campaign);

  const liveReport = useCampaignReport(
    organization.id,
    campaign.id,
    inSampleCheck || isAutoPaused || shouldShowCampaignReport(campaign),
    { poll: campaign.status === "sending" }
  );

  const proofingTarget = { campaignId: campaign.id, kind: "campaign" as const };

  const proofingStatus = useProofingStatus(organization.id, proofingTarget, {
    enabled: campaign.status === "draft",
  });

  const sendingDomain = sendingDomainOf(campaign, domains);

  const problem = problemOf(
    campaign,
    connection,
    sendingDomain,
    organization,
    counted,
    refusal,
    trackingDomainRequired,
    trialCap
  );

  const testSendBlocker = testSendBlockerOf({
    connection,
    domain: sendingDomain,
    from: campaign.from,
    organization,
    refusal,
  });

  const allowSendTest = testSendBlocker === null;

  const unsent = isUnsent(campaign);
  const canManage = hasRole(organization.role, "admin");
  const canWrite = hasRole(organization.role, "member");
  const editHref = `/campaigns/${campaign.id}/edit`;
  const toasts = useConfirmationToast();

  const sendTestBlocked = useProblemToast(
    `send-test-blocked-${campaign.id}`,
    `${campaign.status}:${testSendBlocker ?? "ok"}`
  );

  const cancelling = useCancelSchedule(organization.id, campaign.id);

  const cancelProblem = useProblemToast(
    `cancel-schedule-${campaign.id}`,
    scheduleResetKeyOf(campaign)
  );

  const pausing = usePauseCampaign(organization.id, campaign.id);
  const resuming = useResumeCampaign(organization.id, campaign.id);

  const duplicating = useDuplicateCampaignAction(organization.id, {
    resetKey: campaign.id,
    toastId: `duplicate-campaign-${campaign.id}`,
  });

  const moveProblem = useProblemToast(
    `pause-or-resume-${campaign.id}`,
    campaign.status
  );

  const cancelCampaignButton = useRef<HTMLButtonElement>(null);

  const refuse = (reason: SendRefusal) => {
    setRefused({ ...loaded, reason });
    onRefusal();
  };

  const openSchedule = () => {
    returnFocus.current = scheduleButton.current;
    scheduling.setOpen(true);
  };

  const cancelSchedule = () => {
    const was = campaign.schedule;

    if (cancelling.isPending || was === null) {
      return;
    }

    cancelling.mutate(undefined, {
      onError: (error) => {
        const reason = refusalOf(error);

        if (reason !== undefined) {
          cancelProblem.clear();
          refuse(reason);

          return;
        }

        cancelProblem.show({
          description: matchApiError(error, {
            fallback:
              "Mailquilt couldn’t reach its server. Check your connection, then try again.",
            overrides: {
              SignInRequired:
                "You’ve been signed out. Sign in again, then cancel it.",
            },
          }),
          title: "It’s still scheduled",
        });
      },
      onSuccess: () => {
        cancelProblem.clear();
        setRefused(undefined);
        toasts.add({
          description: `It was set for ${missedWhen(was)}. It’s a draft again, and nothing was sent.`,
          title: "Schedule cancelled",
        });
        statusLine.current?.focus();
      },
    });
  };

  useStatusFocus(campaign.status, statusLine);

  useProblemFocus({
    problem,
    problemRegion,
    scheduleButton,
    sendButton,
    statusLine,
  });

  // WARNING: problemRegion uses empty:hidden (display: none when empty); if a refusal refetch clears its banner before a dialog finishes closing, move returnFocus to statusLine so focus never drops to document.body.
  useLayoutEffect(() => {
    if (
      returnFocus.current === problemRegion.current &&
      (problemRegion.current?.childElementCount ?? 0) === 0
    ) {
      returnFocus.current = statusLine.current;
    }
  });

  const sayMovedOn = async (tried: string) => {
    moveProblem.clear();
    toasts.add(movedOnMessage(await onMovedOn(), tried));
    statusLine.current?.focus();
  };

  const moveFailed = (error: Error, tried: string) => {
    if (movedOn(error)) {
      sayMovedOn(tried);

      return;
    }

    moveProblem.show({
      description: matchApiError(error, {
        fallback: (failure) =>
          dnsProblemOf(failure, "It’s still paused.") ??
          "Mailquilt couldn’t reach its server. Check your connection, then try again.",
        overrides: {
          PlanVolumeLimitReached: (failure) =>
            failure instanceof PlanVolumeLimitReached
              ? planVolumeLimitMessage(failure)
              : "Your monthly send cap has been reached. Review Billing to upgrade or add capacity.",
          SendingDomainNotReady:
            campaign.from === null
              ? "The campaign’s sending domain hasn’t passed its DKIM and DMARC checks yet."
              : `${domainOf(campaign.from.email)} hasn’t passed its DKIM and DMARC checks yet.`,
          SendingDomainRequired:
            campaign.from === null
              ? "Add a sending domain before resuming this campaign."
              : `Add ${domainOf(campaign.from.email)} as a sending domain before resuming this campaign.`,
          SignInRequired: `You’ve been signed out. Sign in again, then ${tried === "paused" ? "pause" : "resume"} it.`,
        },
      }),
      title:
        campaign.status === "paused"
          ? "It’s still paused"
          : "It’s still sending",
    });
  };

  const pause = () => {
    if (pausing.isPending) {
      return;
    }

    pausing.mutate(undefined, {
      onError: (error) => moveFailed(error, "paused"),
      onSuccess: (paused) => {
        moveProblem.clear();
        toasts.add({
          description: `${formatCount(stillToSend(paused))} wait until you resume it.`,
          title: "Paused",
        });
        statusLine.current?.focus();
      },
    });
  };

  const resume = () => {
    if (resuming.isPending) {
      return;
    }

    resuming.mutate(undefined, {
      onError: (error) => moveFailed(error, "resumed"),
      onSuccess: (resumed) => {
        moveProblem.clear();
        toasts.add({
          description: `Sending to the ${formatCount(stillToSend(resumed))} it hasn’t reached yet.`,
          title: "Sending again",
        });
        statusLine.current?.focus();
      },
    });
  };

  const cancelCampaign = (
    <Button
      onClick={() => {
        returnFocus.current = cancelCampaignButton.current;
        stopping.setOpen(true);
      }}
      ref={cancelCampaignButton}
      variant="secondary"
    >
      {tSending("campaignsActionCancelCampaign")}
    </Button>
  );

  useOpenTestOnMount({
    canOpen: campaign.status === "draft" && allowSendTest,
    onBlocked: () => {
      sendTestBlocked.show({
        description: sendTestBlockedReason(campaign, testSendBlocker),
        title: "Can’t send a test email",
      });
    },
    onOpen: () => {
      returnFocus.current = moreActionsButton.current;
      testing.setOpen(true);
    },
    onTestOpened,
    openTestOnMount,
  });

  const actions = (
    <CampaignHeaderActions
      allowSendTest={allowSendTest}
      campaign={campaign}
      cancelCampaign={cancelCampaign}
      cancellingSchedule={cancelling.isPending}
      canWrite={canWrite}
      duplicateButton={duplicateButton}
      duplicating={duplicating.isPending}
      editHref={editHref}
      moreActionsButton={moreActionsButton}
      onCancelSchedule={cancelSchedule}
      onDuplicate={(trigger) => duplicating.duplicate(campaign.id, trigger)}
      onOpenDelete={(trigger) => {
        returnFocus.current = trigger;
        deleting.setOpen(true);
      }}
      onOpenResume={() => {
        returnFocus.current = resumeButton.current;
        resumingGuardrail.setOpen(true);
      }}
      onOpenSchedule={openSchedule}
      onOpenSend={() => {
        returnFocus.current = sendButton.current;
        sending.setOpen(true);
      }}
      onOpenShare={() => {
        returnFocus.current = shareButton.current;
        sharing.setOpen(true);
      }}
      onOpenTest={(trigger) => {
        returnFocus.current = trigger;
        testing.setOpen(true);
      }}
      onPause={pause}
      onResume={resume}
      organization={organization}
      pausing={pausing.isPending}
      problem={problem}
      resumeButton={resumeButton}
      resuming={resuming.isPending}
      scheduleButton={scheduleButton}
      sendButton={sendButton}
      shareButton={shareButton}
    />
  );

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          actions={actions}
          crumbs={[
            { href: "/campaigns", label: tSending("campaignsPageTitle") },
          ]}
          description={
            <StatusLine
              campaign={campaign}
              connectionName={connectionName}
              ref={statusLine}
            />
          }
          title={campaign.subject}
          titleRunsToActions
        />
        {unsent ||
        campaign.status === "sent" ||
        inSampleCheck ||
        isAutoPaused ? null : (
          <CampaignProgress campaign={campaign} />
        )}
        <AutoPauseBanner campaign={campaign} report={liveReport.data} />
        <SampleFirstCard
          campaign={campaign}
          connectionName={connectionName}
          report={liveReport.data}
        />
        <WarmupProgressCard campaign={campaign} />
        {campaign.status === "draft" ? (
          <InvalidatedApprovalBanner
            className="mb-6"
            onOpenShare={() => {
              returnFocus.current = shareButton.current;
              sharing.setOpen(true);
            }}
            status={proofingStatus.data}
            targetNoun="campaign"
          />
        ) : null}
        <CampaignReportSection
          campaign={campaign}
          canManage={canManage}
          connection={connection}
          organizationId={organization.id}
          reportQuery={liveReport}
        />
        <div
          className="outline-none empty:hidden [&:not(:empty)]:mb-7 [&>*]:w-full"
          ref={problemRegion}
          tabIndex={-1}
        >
          <PageBanner
            billing={billing}
            campaign={campaign}
            connection={connection}
            connectionsCount={connections.length}
            count={count}
            counted={counted}
            domain={sendingDomain}
            editHref={editHref}
            lists={lists}
            organization={organization}
            problem={problem}
            publicPagesOrigin={publicPagesOrigin}
            refusal={refusal}
            segments={segments}
            snoozedExcluded={snoozedExcluded}
            trackingDomainRequired={trackingDomainRequired}
            transactionalDefault={connections.find(
              (candidate) => candidate.defaultForTransactional
            )}
            trialCap={trialCap}
          />
        </div>
        <div className={sectionsClass(unsent)}>
          <SettingsSection
            about={aboutTheAudience(campaign)}
            title={
              unsent || isUnderway(campaign)
                ? tSending("campaignsSectionWhoGetsIt")
                : tSending("campaignsSectionWhoGotIt")
            }
          >
            <Facts
              rows={audienceFacts(campaign, lists, segments, count, tSending)}
            />
          </SettingsSection>
          <SettingsSection
            about={tSending("campaignsSectionFromAbout")}
            title={tSending("campaignsSectionFromTitle")}
          >
            <Facts
              rows={senderFacts(
                campaign,
                connection,
                connections.length,
                sendingDomain,
                canManage
              )}
            />
          </SettingsSection>
          <SettingsSection
            about={tSending("campaignsSectionDeliveryAbout")}
            title={tSending("campaignsSectionDeliveryTitle")}
          >
            <Facts
              rows={deliveryAndTrackingFacts(
                campaign,
                connection,
                organization,
                counted,
                canManage,
                trackingDomainRequired
              )}
            />
          </SettingsSection>
          <CampaignArchiveSection
            campaign={campaign}
            organization={organization}
            publicPagesOrigin={publicPagesOrigin}
          />
          <CampaignEmailSection
            campaign={campaign}
            organization={organization}
            unsent={unsent}
          />
        </div>
      </div>
      <SendCampaignDialog
        campaign={campaign}
        connectionName={connectionName}
        count={counted}
        feedbackCapable={feedbackCapable}
        finalFocus={returnFocus}
        key={sending.key}
        lists={lists}
        onExited={sending.handleExited}
        onOpenChange={sending.handleOpenChange}
        onRefused={(reason) => {
          refuse(reason);
          returnFocus.current =
            reason === "gone" ? statusLine.current : problemRegion.current;
          sending.setOpen(false);
        }}
        onSent={() => {
          setRefused(undefined);
          returnFocus.current = statusLine.current;
          sending.setOpen(false);
        }}
        open={sending.open}
        organization={organization}
        segments={segments}
      />
      <ResumeAutoPausedDialog
        campaign={campaign}
        finalFocus={returnFocus}
        key={resumingGuardrail.key}
        onExited={resumingGuardrail.handleExited}
        onOpenChange={resumingGuardrail.handleOpenChange}
        onOutdated={() => {
          returnFocus.current = statusLine.current;
          resumingGuardrail.setOpen(false);
        }}
        onRefused={() => {
          returnFocus.current = statusLine.current;
          resumingGuardrail.setOpen(false);
          sayMovedOn("resumed");
        }}
        onResumed={(resumed) => {
          moveProblem.clear();
          toasts.add({
            description: `Sending to the ${formatCount(stillToSend(resumed))} it hasn’t reached yet.`,
            title: "Sending again",
          });
          returnFocus.current = statusLine.current;
          resumingGuardrail.setOpen(false);
        }}
        open={resumingGuardrail.open}
        organization={organization}
        report={liveReport.data}
      />
      <CancelCampaignDialog
        campaign={campaign}
        finalFocus={returnFocus}
        key={stopping.key}
        onCancelled={(cancelled) => {
          moveProblem.clear();
          toasts.add({
            description:
              cancelled.recipients.total === 0 ||
              (campaign.status === "preparing" &&
                cancelled.recipients.sent === 0)
                ? "No emails were sent."
                : `${sentSoFar(cancelled)} were sent it, and ${formatCount(stillToSend(cancelled))} were left unsent.`,
            title: "Campaign cancelled",
          });
          returnFocus.current = statusLine.current;
          stopping.setOpen(false);
        }}
        onExited={stopping.handleExited}
        onOpenChange={stopping.handleOpenChange}
        onOutdated={() => {
          returnFocus.current = statusLine.current;
          stopping.setOpen(false);
        }}
        onRefused={() => {
          returnFocus.current = statusLine.current;
          stopping.setOpen(false);
          sayMovedOn("cancelled");
        }}
        open={stopping.open}
        organization={organization}
      />
      <ScheduleCampaignDialog
        campaign={campaign}
        connectionName={connectionName}
        count={counted}
        finalFocus={returnFocus}
        key={scheduling.key}
        onExited={scheduling.handleExited}
        onOpenChange={scheduling.handleOpenChange}
        onOutdated={() => {
          returnFocus.current = statusLine.current;
          scheduling.setOpen(false);
        }}
        onRefused={(reason) => {
          refuse(reason);
          returnFocus.current =
            reason === "gone" ||
            (reason === "already" && campaign.status === "scheduled")
              ? statusLine.current
              : problemRegion.current;
          scheduling.setOpen(false);
        }}
        onScheduled={(scheduled) => {
          setRefused(undefined);

          if (scheduled.schedule !== null) {
            toasts.add({
              description: scheduledWhere(scheduled.schedule),
              title: `${campaign.status === "scheduled" ? "Moved to" : "Scheduled for"} ${scheduledDay(scheduled.schedule)}`,
            });
          }

          returnFocus.current = statusLine.current;
          scheduling.setOpen(false);
        }}
        open={scheduling.open}
        organization={organization}
      />
      <SendTestCampaignDialog
        campaign={campaign}
        connectionName={connectionName}
        finalFocus={returnFocus}
        key={testing.key}
        onExited={testing.handleExited}
        onOpenChange={testing.handleOpenChange}
        open={testing.open}
        organization={organization}
      />
      <ShareProofingDialog
        canManage={canWrite}
        finalFocus={returnFocus}
        key={sharing.key}
        mode={campaign.status === "draft" ? "proofing" : "live_report"}
        onExited={sharing.handleExited}
        onOpenChange={sharing.handleOpenChange}
        open={sharing.open}
        organizationId={organization.id}
        target={proofingTarget}
      />
      <DeleteDraftDialog
        campaign={campaign}
        finalFocus={returnFocus}
        key={deleting.key}
        onDeleted={(deleted) => {
          toasts.add({ title: `Deleted draft “${deleted.subject}”` });

          const finishDelete = async () => {
            await navigate({ replace: true, to: "/campaigns" });
            queryClient.removeQueries({
              queryKey: campaignKey(organization.id, deleted.id),
              type: "inactive",
            });
            document
              .querySelector<HTMLElement>("#main")
              ?.focus({ preventScroll: true });
          };

          void finishDelete();
        }}
        onExited={deleting.handleExited}
        onOpenChange={deleting.handleOpenChange}
        open={deleting.open}
        organizationId={organization.id}
      />
    </PageFrame>
  );
};

const sentToastDescription = (
  campaign: Campaign,
  connections: readonly ProviderConnection[] | undefined,
  lists: readonly List[] | undefined,
  segments: readonly Segment[] | undefined
) => {
  const name = connections?.find(
    (candidate) => candidate.id === campaign.providerConnectionId
  )?.name;

  if (lists === undefined || segments === undefined || name === undefined) {
    return;
  }

  return `${listSummary(audienceNamesOf(campaign.listIds, campaign.segmentIds, lists, segments))}, through ${name}`;
};

const EMPTY_AUDIENCE = {
  excludedListIds: [],
  excludedSegmentIds: [],
  listIds: [],
  segmentIds: [],
} as const;

const audienceOf = (campaign: Campaign | null | undefined) =>
  campaign === undefined || campaign === null
    ? EMPTY_AUDIENCE
    : {
        excludedListIds: campaign.excludedListIds,
        excludedSegmentIds: campaign.excludedSegmentIds,
        listIds: campaign.listIds,
        segmentIds: campaign.segmentIds,
      };

const CampaignLoadError = ({
  onRetry,
  retrying,
}: {
  onRetry: () => void;
  retrying: boolean;
}) => {
  const tSending = useT("sending");

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          crumbs={[
            { href: "/campaigns", label: tSending("campaignsPageTitle") },
          ]}
          description={tSending("campaignsDetailDescription")}
          title={tSending("campaignsDetailTitleFallback")}
        />
        <TableRegion label={tSending("campaignsDetailTitleFallback")}>
          <LoadFailed
            onRetry={onRetry}
            retrying={retrying}
            title={tSending("campaignsDetailLoadFailedTitle")}
          />
        </TableRegion>
      </div>
    </PageFrame>
  );
};

const isTrackedUnsent = (campaign: Campaign | null | undefined) =>
  campaign !== undefined &&
  campaign !== null &&
  isUnsent(campaign) &&
  (campaign.trackOpens || campaign.trackClicks);

const retryFailedQueries = (
  queries: readonly Pick<UseQueryResult, "isError" | "refetch">[]
) => {
  for (const query of queries) {
    if (query.isError) {
      query.refetch();
    }
  }
};

const hasCampaignTargets = (campaign: Campaign | null | undefined) =>
  campaign !== undefined &&
  campaign !== null &&
  campaign.listIds.length + campaign.segmentIds.length > 0;

const campaignNeedsArchiveOrigin = (
  campaign: Campaign | null | undefined,
  organization: Organization
) =>
  campaign !== undefined &&
  campaign !== null &&
  campaign.publishedToArchive &&
  organization.publicArchiveEnabled;

const isMissingInstanceStatus = (
  campaign: Campaign | null | undefined,
  organization: Organization,
  hasInstanceStatus: boolean
) =>
  (isTrackedUnsent(campaign) ||
    campaignNeedsArchiveOrigin(campaign, organization)) &&
  !hasInstanceStatus;

const campaignPageQueries = ({
  campaign,
  connections,
  domains,
  instanceStatus,
  lists,
  needInstanceStatus,
  segments,
}: {
  readonly campaign: UseQueryResult<Campaign | null>;
  readonly connections: UseQueryResult<unknown>;
  readonly domains: UseQueryResult<unknown>;
  readonly instanceStatus: UseQueryResult<unknown>;
  readonly lists: UseQueryResult<unknown>;
  readonly needInstanceStatus: boolean;
  readonly segments: UseQueryResult<unknown>;
}) =>
  needInstanceStatus
    ? [campaign, connections, domains, lists, segments, instanceStatus]
    : [campaign, connections, domains, lists, segments];

const isCampaignPageWaiting = ({
  billing,
  count,
  hasTargets,
  hostedUnsent,
  queries,
  unsent,
}: {
  readonly billing: UseQueryResult<unknown>;
  readonly count: UseQueryResult<unknown>;
  readonly hasTargets: boolean;
  readonly hostedUnsent: boolean;
  readonly queries: readonly UseQueryResult<unknown>[];
  readonly unsent: boolean;
}) =>
  queries.some((query) => loadingFirstTime(query)) ||
  (unsent && hasTargets && loadingFirstTime(count)) ||
  (hostedUnsent && loadingFirstTime(billing));

/**
 * One Campaign, read-only, in the same sections as its form: who it goes to,
 * who it's from and through which connection, and the email as it's sent.
 * A draft is sent from here, after a confirmation; while it sends, the page
 * asks again every couple of seconds, and its one status line moves on to
 * Sent, with a toast if the page was open when it finished. Whatever stops a
 * draft from being sent is said above its sections, with Edit in Send now's
 * place.
 */
export const CampaignPage = ({
  campaignId,
  onTestOpened,
  openTestOnMount,
  organization,
}: {
  campaignId: CampaignId;
  onTestOpened?: () => void;
  openTestOnMount?: boolean;
  organization: Organization;
}) => {
  const tSending = useT("sending");
  const campaign = useCampaign(organization.id, campaignId, { poll: true });
  const connections = useProviderConnections(organization.id);
  const domains = useSendingDomains(organization.id);
  const lists = useLists(organization.id);
  const segments = useSegments(organization.id);
  const instanceStatus = useInstanceStatus();
  const account = useAccount();
  const queryClient = useQueryClient();

  const refreshOrganization = useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: organizationsQueryKey(account.id),
      }),
    [account.id, queryClient]
  );

  const unsent =
    campaign.data !== undefined &&
    campaign.data !== null &&
    isUnsent(campaign.data);

  const hostedUnsent = unsent && instanceStatus.data?.hosted === true;

  const billing = useOrganizationBilling(organization.id, {
    enabled: hostedUnsent,
  });

  const hasTargets = hasCampaignTargets(campaign.data);

  const audience = audienceOf(campaign.data);

  const count = useRecipientCount(organization.id, audience, unsent);

  const snoozedExcluded = useRecipientSnoozedExcluded(
    organization.id,
    audience
  );

  const toasts = useConfirmationToast();
  const refreshPages = useRefreshCampaignPages(organization.id);
  const seenStatus = useRef(campaign.data?.status);
  const suppressFinishedToast = useRef(false);
  const status = campaign.data?.status;
  const { refetch: billingAgain } = billing;
  const { refetch: countAgain } = count;
  const { refetch: checkedAgain } = domains;
  const { refetch: connectionsAgain } = connections;

  // WARNING: a scheduled Campaign that couldn't start at its time comes back as a draft; the count, domains, connections, billing, and organization kept from while it waited would say who'd get it now and whether it can go, so they're asked for again. Declared before the effect below, which moves seenStatus on.
  useEffect(() => {
    if (seenStatus.current === "scheduled" && status === "draft") {
      countAgain();
      checkedAgain();
      connectionsAgain();

      if (hostedUnsent) {
        billingAgain();
      }

      void refreshOrganization();
    }
  }, [
    billingAgain,
    checkedAgain,
    connectionsAgain,
    countAgain,
    hostedUnsent,
    refreshOrganization,
    status,
  ]);

  // WARNING: only a send this page watched finish gets a toast; a Campaign opened already sent doesn't.
  useEffect(() => {
    const previous = seenStatus.current;

    const leftSending =
      previous !== status &&
      (previous === "preparing" ||
        previous === "sending" ||
        previous === "paused") &&
      (status === "sent" || status === "paused" || status === "cancelled");

    const finished =
      (previous === "preparing" || previous === "sending") && status === "sent";

    const movedToSending = previous === "preparing" && status === "sending";
    seenStatus.current = status;

    if (leftSending) {
      invalidateCampaignReportAndIssues(
        queryClient,
        organization.id,
        campaignId
      );
    }

    if (movedToSending) {
      refreshPages();
    }

    if (!finished || campaign.data === undefined || campaign.data === null) {
      return;
    }

    refreshPages();

    if (suppressFinishedToast.current) {
      suppressFinishedToast.current = false;

      return;
    }

    toasts.add({
      description: sentToastDescription(
        campaign.data,
        connections.data,
        lists.data,
        segments.data
      ),
      title: `Sent to ${sentTo(campaign.data)}`,
    });
  }, [
    campaign.data,
    campaignId,
    connections.data,
    lists.data,
    organization.id,
    queryClient,
    refreshPages,
    segments.data,
    status,
    toasts,
  ]);

  const needsArchiveOrigin = campaignNeedsArchiveOrigin(
    campaign.data,
    organization
  );

  // WARNING: a draft's or scheduled Campaign's page waits for its recipient count, instance hosted mode (and billing on hosted installs) so readiness and Send now / Schedule never flip after the page draws; archive-published campaigns also wait for instanceStatus so publicPagesOrigin is known before showing or copying /archive/* links.
  const queries = campaignPageQueries({
    campaign,
    connections,
    domains,
    instanceStatus,
    lists,
    needInstanceStatus: unsent || needsArchiveOrigin,
    segments,
  });

  const waiting = isCampaignPageWaiting({
    billing,
    count,
    hasTargets,
    hostedUnsent,
    queries,
    unsent,
  });

  if (waiting) {
    return <PageAreaLoading label={tSending("campaignsDetailLoadingLabel")} />;
  }

  if (campaign.data === null) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <PageHeader
            crumbs={[
              { href: "/campaigns", label: tSending("campaignsPageTitle") },
            ]}
            description={tSending("campaignsDetailDescription")}
            title={tSending("campaignsDetailTitleFallback")}
          />
          <TableRegion label={tSending("campaignsDetailTitleFallback")}>
            <EmptyState
              actions={
                <LinkButton href="/campaigns" variant="primary">
                  {tSending("campaignsActionGoToCampaigns")}
                </LinkButton>
              }
              description={`${organization.name} has no such campaign. It may belong to another organization, or the link is out of date.`}
              title={tSending("campaignsDetailNotFoundTitle")}
            />
          </TableRegion>
        </div>
      </PageFrame>
    );
  }

  if (
    campaign.data === undefined ||
    connections.data === undefined ||
    domains.data === undefined ||
    lists.data === undefined ||
    segments.data === undefined ||
    isMissingInstanceStatus(
      campaign.data,
      organization,
      instanceStatus.data !== undefined
    )
  ) {
    return (
      <CampaignLoadError
        onRetry={() => retryFailedQueries(queries)}
        retrying={queries.some((query) => query.isFetching)}
      />
    );
  }

  return (
    <CampaignView
      billing={billing.data}
      campaign={campaign.data}
      connections={connections.data}
      count={count}
      domains={domains.data}
      lists={lists.data}
      onMovedOn={async () => {
        // WARNING: the page says why its Pause or Cancel did nothing, so it suppresses only the duplicate "Sent to …" toast while still running report/issues invalidation when status leaves sending.
        suppressFinishedToast.current = true;

        const now = await campaign.refetch();

        if (now.data?.status !== "sent") {
          suppressFinishedToast.current = false;
        }

        return now.data;
      }}
      onRefusal={() => {
        campaign.refetch();
        connections.refetch();
        domains.refetch();
        lists.refetch();
        segments.refetch();

        if (hasTargets) {
          count.refetch();
        }

        if (hostedUnsent) {
          billing.refetch();
        }

        void refreshOrganization();
      }}
      onTestOpened={onTestOpened}
      openTestOnMount={openTestOnMount}
      organization={organization}
      publicPagesOrigin={instanceStatus.data?.publicPagesOrigin ?? null}
      segments={segments.data}
      snoozedExcluded={snoozedExcluded.data}
      trackingDomainRequired={instanceStatus.data?.hosted === true}
      trialCap={resolveTrialCap(billing.data)}
    />
  );
};
