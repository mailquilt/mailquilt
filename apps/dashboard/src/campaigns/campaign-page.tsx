import { Banner, Button, DropdownMenu, LinkButton } from "@cloudflare/kumo";
import {
  exceedsComplaintRateLimit,
  exceedsHardBounceRateLimit,
  formatComplaintRate,
  formatHardBounceRate,
  isAutoPauseReason,
  isFeedbackCapableConnection,
} from "@repo/domain";
import type {
  AutoPauseReason,
  Campaign,
  CampaignId,
  CampaignReport,
  List,
  MissedScheduleReason,
  Organization,
  ProviderConnection,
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
import {
  blockedBy,
  checkedWhen,
  domainOf,
  recordsOf,
  statusOf,
  warningsIn,
} from "../domains/dns-records.ts";
import { DomainStatusLabel } from "../domains/domain-status.tsx";
import { useSendingDomains } from "../domains/domains-api.ts";
import {
  CalendarIcon,
  CopyIcon,
  DotsThreeIcon,
  PaperPlaneTiltIcon,
  PauseIcon,
  PencilSimpleIcon,
  PlayIcon,
  TrashIcon,
} from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { useAccount } from "../layout/session-gates.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import { organizationsQueryKey } from "../organizations/organizations.tsx";
import { hasOrgRole } from "../organizations/roles.ts";
import { useProviderConnections } from "../providers/providers-api.ts";
import { formatMoment, formatSince } from "./campaign-dates.ts";
import {
  AudienceLines,
  audienceNamesOf,
  listSummary,
  listsInWords,
} from "./campaign-lists.tsx";
import {
  appendPreviewFooter,
  CampaignPreviewFrame,
} from "./campaign-preview.tsx";
import { CampaignProgress, stillToSend } from "./campaign-progress.tsx";
import {
  bounceDenominatorOf,
  CampaignHealthStrip,
  CampaignReportSection,
  shouldShowCampaignReport,
} from "./campaign-report.tsx";
import { CampaignBlock } from "./campaign-status.tsx";
import {
  campaignKey,
  useCampaign,
  useCampaignReport,
  useCancelSchedule,
  usePauseCampaign,
  useRecipientCount,
  useRefreshCampaignPages,
  useResumeCampaign,
} from "./campaigns-api.ts";
import { CancelCampaignDialog, movedOn } from "./cancel-campaign-dialog.tsx";
import { DeleteDraftDialog } from "./delete-draft-dialog.tsx";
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

const CRUMBS = [{ href: "/campaigns", label: "Campaigns" }];

const ABOUT_THE_PAGE = "Who a campaign goes to, who it’s from, and the email.";

const contacts = (count: number) =>
  `${formatCount(count)} ${count === 1 ? "contact" : "contacts"}`;

const sentTo = ({ recipients }: Campaign) =>
  recipients.failed === 0
    ? contacts(recipients.total)
    : `${formatCount(recipients.sent)} of ${contacts(recipients.total)}`;

const sentSoFar = ({ recipients }: Campaign) =>
  `${formatCount(recipients.sent)} of ${contacts(recipients.total)}`;

const isUnderway = ({ status }: Campaign) =>
  status === "sending" || status === "paused";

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
    if (campaign.status === "sending") {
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
  <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-4 gap-y-3 rounded-xl border border-kumo-hairline bg-kumo-elevated/40 px-5 py-4 text-base max-sm:grid-cols-1 max-sm:gap-y-2.5 max-sm:px-4">
    {rows.map(([term, value]) => (
      <div
        className="contents max-sm:flex max-sm:flex-col max-sm:gap-0.5"
        key={term}
      >
        <dt className="text-kumo-subtle max-sm:text-sm">{term}</dt>
        <dd className="min-w-0 break-words text-kumo-strong">{value}</dd>
      </div>
    ))}
  </dl>
);

type Problem =
  | "connection"
  | "nobody"
  | "address"
  | "domain"
  | "domain-held"
  | "suspended"
  | "tracking-domain"
  | "already";

const sendingDomainOf = (
  campaign: Campaign,
  domains: readonly SendingDomain[]
) => domains.find((domain) => domain.domain === domainOf(campaign.from.email));

const isUnsent = (campaign: Campaign) =>
  campaign.status === "draft" || campaign.status === "scheduled";

type FactRows = readonly (readonly [string, React.ReactNode])[];

type RecipientCount = UseQueryResult<number>;

// WARNING: one element for every state, so focus can move to it when Try again leaves the page; a new element per state would leave with it.
const GoesToNow = ({ count }: { count: RecipientCount }) => {
  let shown: React.ReactNode = contacts(count.data ?? 0);

  if (failedToCount(count)) {
    shown = (
      <>
        <Missing>Couldn’t count them</Missing>
        <TryAgain onRetry={() => count.refetch()} retrying={count.isFetching} />
      </>
    );
  } else if (count.isPlaceholderData) {
    shown = <span className="text-kumo-subtle">Counting again…</span>;
  } else if (count.data === 0) {
    shown = <Missing>No one now</Missing>;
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
  count: RecipientCount
) => {
  const unsent = isUnsent(campaign);

  const rows: (readonly [string, React.ReactNode])[] = [
    [
      {
        draft: "Sends to",
        scheduled: "Sends to",
        sending: "Sending to audience",
        paused: "Sending to audience",
        sent: "Sent to audience",
        cancelled: "Sent to audience",
      }[campaign.status],
      <AudienceLines
        key="to"
        listIds={campaign.listIds}
        lists={lists}
        segmentIds={campaign.segmentIds}
        segments={segments}
      />,
    ],
  ];

  if (
    campaign.excludedListIds.length > 0 ||
    campaign.excludedSegmentIds.length > 0
  ) {
    rows.push([
      unsent ? "Leaves out" : "Left out",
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
    rows.push(["Goes to now", <GoesToNow count={count} key="now" />]);
  } else if (campaign.status === "sending" || campaign.status === "paused") {
    rows.push(["Sending to", contacts(campaign.recipients.total)]);
  } else if (campaign.status === "cancelled") {
    rows.push(["Sent to", sentSoFar(campaign)]);
  } else {
    rows.push(["Sent to", sentTo(campaign)]);
  }

  return rows satisfies FactRows;
};

const FACT_LINK =
  "font-medium text-kumo-strong underline decoration-kumo-hairline underline-offset-4 hover:decoration-kumo-strong focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-kumo-focus";

const domainFact = (
  campaign: Campaign,
  domain: SendingDomain | undefined,
  canManage: boolean
) =>
  domain === undefined ? (
    <span className="flex flex-col gap-0.5">
      {canManage ? (
        <Link
          className={`${FACT_LINK} w-fit`}
          search={{
            domain: domainOf(campaign.from.email),
            returnToCampaign: campaign.id,
          }}
          to="/domains/new"
        >
          Add {domainOf(campaign.from.email)}
        </Link>
      ) : (
        <span className="font-medium text-kumo-strong">
          {domainOf(campaign.from.email)}
        </span>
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

const senderFacts = (
  campaign: Campaign,
  connection: ProviderConnection | undefined,
  domain: SendingDomain | undefined,
  canManage: boolean
) =>
  [
    [
      "From",
      <span className="block" key="from">
        {campaign.from.name ?? null}
        <span
          className={
            campaign.from.name === null
              ? "block"
              : "block text-sm text-kumo-subtle"
          }
        >
          {campaign.from.email}
        </span>
      </span>,
    ],
    ...(isUnsent(campaign)
      ? [["Sending domain", domainFact(campaign, domain, canManage)] as const]
      : []),
    [
      "Reply-to",
      campaign.replyTo ?? (
        <span className="text-kumo-subtle" key="reply-to-from">
          The from email
        </span>
      ),
    ],
    [
      isUnsent(campaign) ? "Goes through" : "Went through",
      connection === undefined ? (
        <Missing key="connection-deleted">The connection was deleted</Missing>
      ) : (
        connection.name
      ),
    ],
  ] satisfies FactRows;

const hasVerifiedTrackingDomain = (organization: Organization) =>
  organization.trackingDomain !== null &&
  organization.trackingDomainVerifiedAt !== null;

const hasMissedTrackingProblem = (
  campaign: Campaign,
  organization: Organization
) =>
  campaign.schedule?.missed === "tracking-domain-required" &&
  !hasVerifiedTrackingDomain(organization) &&
  (campaign.trackOpens || campaign.trackClicks);

const problemOf = (
  campaign: Campaign,
  connection: ProviderConnection | undefined,
  domain: SendingDomain | undefined,
  organization: Organization,
  count: number | undefined,
  refusal: SendRefusal | undefined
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
    refusal === "tracking-domain" ||
    hasMissedTrackingProblem(campaign, organization)
  ) {
    return "tracking-domain" satisfies Problem;
  }

  if (connection === undefined || refusal === "connection") {
    return "connection" satisfies Problem;
  }

  if (organization.postalAddress === null || refusal === "address") {
    return "address" satisfies Problem;
  }

  if (domain === undefined || refusal === "domain") {
    return "domain" satisfies Problem;
  }

  // WARNING: a domain not checked yet isn't held here; sending checks it, and refuses it then if it fails.
  if (statusOf(domain) === "blocked" || refusal === "domain-held") {
    return "domain-held" satisfies Problem;
  }

  if (count === 0 || refusal === "nobody") {
    return "nobody" satisfies Problem;
  }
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

const aboutTheEmail = (campaign: Campaign) => {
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

const alreadySentWhen = (campaign: Campaign) => {
  if (campaign.status === "sent" && campaign.sentAt !== null) {
    return `It was sent ${formatMoment(campaign.sentAt)}`;
  }

  if (campaign.sendingStartedAt === null) {
    return "It started sending";
  }

  return `It started sending ${formatMoment(campaign.sendingStartedAt)}`;
};

const nobodyWhy = (
  campaign: Campaign,
  lists: readonly List[],
  segments: readonly Segment[]
) => {
  const names = listsInWords(
    audienceNamesOf(campaign.listIds, campaign.segmentIds, lists, segments)
  );

  if (campaign.segmentIds.length > 0 && campaign.listIds.length === 0) {
    return `No subscribed contacts match ${names} right now (excluding anyone opted out, suppressed, or excluded). Update the segment rules, add contacts, or edit the draft to choose another audience.`;
  }

  const anyoneSubscribed = lists.some(
    (list) =>
      campaign.listIds.includes(list.id) && list.subscriptions.subscribed > 0
  );

  if (campaign.segmentIds.length === 0) {
    return anyoneSubscribed
      ? `Everyone subscribed to ${names} is or was on a list it leaves out, stopped all marketing email, or has a suppressed address. Add contacts, or edit the draft to choose other lists.`
      : `No contacts are subscribed to ${names}. Add some, or edit the draft to choose other lists.`;
  }

  return anyoneSubscribed
    ? `Everyone subscribed to ${names} is excluded, stopped all marketing email, or has a suppressed address. Add contacts, or edit the draft to choose another audience.`
    : `No contacts are subscribed to ${names}. Add some, or edit the draft to choose another audience.`;
};

const heldBecause = (domain: SendingDomain | undefined) => {
  const check = domain?.check;

  return domain === undefined || check === null || check === undefined
    ? "Its DKIM or DMARC records didn’t pass when it was last checked."
    : `When it was checked ${checkedWhen(check.checkedAt, DateTime.nowUnsafe())}, ${blockedBy(recordsOf(domain, []))} didn’t pass.`;
};

const ProblemBanner = ({
  campaign,
  domain,
  lists,
  organization,
  problem,
  segments,
}: {
  campaign: Campaign;
  domain: SendingDomain | undefined;
  lists: readonly List[];
  organization: Organization;
  problem: Problem;
  segments: readonly Segment[];
}) => {
  if (problem === "already") {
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
  }

  const canManage = hasOrgRole(organization.role, "admin");

  const unverifiedTrackingDomain =
    organization.trackingDomain !== null &&
    organization.trackingDomainVerifiedAt === null
      ? organization.trackingDomain
      : null;

  let trackingDomainDescription = canManage
    ? "Hosted installs require your organization’s own tracking domain before open or click tracking can be used. Configure a tracking domain in Organization settings, or edit the draft to turn off tracking."
    : "Hosted installs require your organization’s own tracking domain before open or click tracking can be used. Ask an organization admin or owner to configure one in Organization settings, or edit the draft to turn off tracking.";

  if (unverifiedTrackingDomain !== null) {
    trackingDomainDescription = canManage
      ? `Hosted installs require a verified tracking domain before open or click tracking can be used. Finish CNAME verification for ${unverifiedTrackingDomain} in Organization settings, or edit the draft to turn off tracking.`
      : `Hosted installs require a verified tracking domain before open or click tracking can be used. Ask an organization admin or owner to finish CNAME verification for ${unverifiedTrackingDomain} in Organization settings, or edit the draft to turn off tracking.`;
  }

  const blocked = {
    address: {
      description: canManage
        ? `Every campaign ends with ${organization.name}’s postal address, as anti-spam laws require. Add it once in Organization settings.`
        : `Every campaign ends with ${organization.name}’s postal address, as anti-spam laws require. Ask an organization admin or owner to add it in Organization settings.`,
      title: "Add a postal address before sending",
    },
    connection: {
      description:
        "The provider connection this draft went through was deleted. Edit the draft to choose another.",
      title: "Choose a provider connection before sending",
    },
    domain: {
      description: canManage
        ? `It’s from ${campaign.from.email}, and campaigns are sent only from a domain whose DNS records Mailquilt has checked. Add ${domainOf(campaign.from.email)}, then add the records it shows.`
        : `It’s from ${campaign.from.email}, and campaigns are sent only from a domain whose DNS records Mailquilt has checked. Ask an organization admin or owner to add ${domainOf(campaign.from.email)} and verify its DNS records.`,
      title: `Add ${domainOf(campaign.from.email)} before sending`,
    },
    "domain-held": {
      description: `${heldBecause(domain)} Gmail and Yahoo reject email like that, so it can’t be sent until they do.`,
      title: `${domainOf(campaign.from.email)} can’t send yet`,
    },
    nobody: {
      description: nobodyWhy(campaign, lists, segments),
      title: "No one to send to yet",
    },
    suspended: {
      description:
        "This organization has been suspended by an instance administrator and can’t send or schedule campaigns until it’s unsuspended. Contact your instance administrator.",
      title: "Sending for this organization is suspended",
    },
    "tracking-domain": {
      description: trackingDomainDescription,
      title:
        unverifiedTrackingDomain === null
          ? "Add a tracking domain before sending"
          : "Verify your tracking domain before sending",
    },
  }[problem];

  return (
    <Banner
      description={blocked.description}
      title={blocked.title}
      variant="alert"
    />
  );
};

const MISSED_AS_PROBLEM = {
  "no-provider-connection": "connection",
  "no-sending-domain": "domain",
  "no-subscribed-contacts": "nobody",
  "organization-suspended": "suspended",
  "sending-domain-not-ready": "domain-held",
  "tracking-domain-required": "tracking-domain",
} as const satisfies Record<MissedScheduleReason, Problem>;

const MISSED_WHY = {
  "no-provider-connection":
    "Its provider connection was deleted before then, so it went back to being a draft.",
  "no-sending-domain":
    "Its from address’s domain was no longer a sending domain then, so it went back to being a draft.",
  "no-subscribed-contacts":
    "No one would have got it then, so it went back to being a draft.",
  "organization-suspended":
    "Sending for this organization was suspended then, so it went back to being a draft.",
  "sending-domain-not-ready":
    "Its sending domain failed its DKIM or DMARC check then, so Gmail and Yahoo would have rejected it, and it went back to being a draft.",
  "tracking-domain-required":
    "This organization didn’t have a tracking domain configured then, so it went back to being a draft.",
} as const satisfies Record<MissedScheduleReason, string>;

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
  campaign,
  counted,
  lists,
  organization,
  schedule,
  segments,
  stillHolds,
}: {
  campaign: Campaign;
  counted: number | undefined;
  lists: readonly List[];
  organization: Organization;
  schedule: Schedule;
  segments: readonly Segment[];
  stillHolds: boolean;
}) => {
  const canManage = hasOrgRole(organization.role, "admin");
  const title = `It wasn’t sent at ${missedWhen(schedule)}`;

  const why = missedWhyFor(schedule.missed, organization);

  const unverifiedTrackingDomain =
    organization.trackingDomain !== null &&
    organization.trackingDomainVerifiedAt === null
      ? organization.trackingDomain
      : null;

  let missedTrackingAction = canManage
    ? "Configure a tracking domain in Organization settings or turn off tracking, then schedule it again or send it now."
    : "Ask an organization admin or owner to configure a tracking domain in Organization settings, or turn off tracking, then schedule it again or send it now.";

  if (unverifiedTrackingDomain !== null) {
    missedTrackingAction = canManage
      ? `Finish CNAME verification for ${unverifiedTrackingDomain} in Organization settings or turn off tracking, then schedule it again or send it now.`
      : `Ask an organization admin or owner to finish CNAME verification for ${unverifiedTrackingDomain} in Organization settings, or turn off tracking, then schedule it again or send it now.`;
  }

  if (stillHolds) {
    const what = {
      "no-provider-connection":
        "Edit it to choose another connection, then schedule it again or send it now.",
      "no-sending-domain": canManage
        ? `Add ${domainOf(campaign.from.email)} as a sending domain, then schedule it again or send it now.`
        : `Ask an organization admin or owner to add ${domainOf(campaign.from.email)} as a sending domain, then schedule it again or send it now.`,
      "no-subscribed-contacts": nobodyWhy(campaign, lists, segments),
      "organization-suspended":
        "Contact the instance administrator before scheduling or sending it again.",
      "sending-domain-not-ready":
        "Fix its DKIM and DMARC records, then schedule it again or send it now.",
      "tracking-domain-required": missedTrackingAction,
    }[schedule.missed ?? "no-subscribed-contacts"];

    return (
      <Banner description={`${why} ${what}`} title={title} variant="alert" />
    );
  }

  const now = nextAfterMissed(schedule, counted);

  return <Banner description={`${why} ${now}`} title={title} />;
};

const ScheduledProblemBanner = ({
  campaign,
  lists,
  organization,
  problem,
  schedule,
  segments,
}: {
  campaign: Campaign;
  lists: readonly List[];
  organization: Organization;
  problem: Exclude<Problem, "already">;
  schedule: Schedule;
  segments: readonly Segment[];
}) => {
  const canManage = hasOrgRole(organization.role, "admin");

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

  const said = {
    address: {
      description: canManage
        ? `Every campaign ends with ${organization.name}’s postal address, as anti-spam laws require. Add it once in Organization settings.`
        : `Every campaign ends with ${organization.name}’s postal address, as anti-spam laws require. Ask an organization admin or owner to add it in Organization settings.`,
      title: `It won’t be sent at ${missedWhen(schedule)} without a postal address`,
    },
    connection: {
      description:
        "Its provider connection was deleted. Cancel the schedule, then edit it to choose another, or it goes back to being a draft at its time.",
      title: `It won’t be sent at ${missedWhen(schedule)}`,
    },
    domain: {
      description: canManage
        ? `${domainOf(campaign.from.email)} isn’t a sending domain any more. Add it again, and pass its DNS checks, or it goes back to being a draft at its time.`
        : `${domainOf(campaign.from.email)} isn’t a sending domain any more. Ask an organization admin or owner to add it again and pass its DNS checks, or it goes back to being a draft at its time.`,
      title: `It won’t be sent at ${missedWhen(schedule)}`,
    },
    "domain-held": {
      description: `${domainOf(campaign.from.email)} didn’t pass its DKIM or DMARC check when it was last checked. Fix its DNS records, or it goes back to being a draft at its time.`,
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
  }[problem];

  return (
    <Banner description={said.description} title={said.title} variant="alert" />
  );
};

const missedStillHolds = (
  campaign: Campaign,
  missed: MissedScheduleReason | null,
  organization: Organization,
  problem: Problem | undefined
) => {
  if (missed === null) {
    return false;
  }

  if (missed === "organization-suspended") {
    return organization.suspendedAt !== null;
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
  campaign,
  counted,
  domain,
  lists,
  organization,
  problem,
  segments,
}: {
  campaign: Campaign;
  counted: number | undefined;
  domain: SendingDomain | undefined;
  lists: readonly List[];
  organization: Organization;
  problem: Problem | undefined;
  segments: readonly Segment[];
}) => {
  const { schedule } = campaign;

  if (
    campaign.status === "scheduled" &&
    schedule !== null &&
    problem !== undefined &&
    problem !== "already"
  ) {
    return (
      <ScheduledProblemBanner
        campaign={campaign}
        lists={lists}
        organization={organization}
        problem={problem}
        schedule={schedule}
        segments={segments}
      />
    );
  }

  const missed =
    campaign.status === "draft" ? (schedule?.missed ?? null) : null;

  const stillHolds = missedStillHolds(campaign, missed, organization, problem);

  if (
    schedule !== null &&
    missed !== null &&
    (problem === undefined || stillHolds)
  ) {
    return (
      <MissedBanner
        campaign={campaign}
        counted={counted}
        lists={lists}
        organization={organization}
        schedule={schedule}
        segments={segments}
        stillHolds={stillHolds}
      />
    );
  }

  return problem === undefined ? null : (
    <ProblemBanner
      campaign={campaign}
      domain={domain}
      lists={lists}
      organization={organization}
      problem={problem}
      segments={segments}
    />
  );
};

const EditLink = ({
  href,
  variant,
}: {
  href: string;
  variant: "primary" | "secondary";
}) => (
  <LinkButton href={href} icon={PencilSimpleIcon} variant={variant}>
    Edit
  </LinkButton>
);

const fixElsewhere = (
  problem: Problem,
  campaign: Campaign,
  domain: SendingDomain | undefined,
  canManage: boolean,
  organization: Organization
) => {
  const returnQuery = `returnToCampaign=${encodeURIComponent(campaign.id)}`;

  if (problem === "address") {
    return canManage
      ? { href: `/settings?${returnQuery}`, label: "Add postal address" }
      : undefined;
  }

  if (problem === "domain") {
    if (!canManage) {
      return;
    }

    const name = domainOf(campaign.from.email);

    return {
      href: `/domains/new?domain=${encodeURIComponent(name)}&${returnQuery}`,
      label: `Add ${name}`,
    };
  }

  if (problem === "domain-held" && domain !== undefined) {
    return {
      href: `/domains/${domain.id}?${returnQuery}`,
      label: "See its DNS records",
    };
  }

  if (problem === "tracking-domain") {
    if (!canManage) {
      return;
    }

    return {
      href: `/settings/tracking-domain?${returnQuery}`,
      label:
        organization.trackingDomain === null
          ? "Set up tracking domain"
          : "Verify tracking domain",
    };
  }
};

const canSendTest = (problem: Problem | undefined) =>
  problem === undefined ||
  problem === "nobody" ||
  problem === "address" ||
  problem === "tracking-domain";

const BlockedActions = ({
  editHref,
  fix,
}: {
  editHref: string;
  fix: { readonly href: string; readonly label: string } | undefined;
}) =>
  fix === undefined ? (
    <EditLink href={editHref} variant="primary" />
  ) : (
    <>
      <EditLink href={editHref} variant="secondary" />
      <LinkButton href={fix.href} variant="primary">
        {fix.label}
      </LinkButton>
    </>
  );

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

const stillHolds = (refused: Refused, loaded: Loaded) => {
  if (refused.reason === "already") {
    return true;
  }

  if (refused.reason === "tracking-domain") {
    const stillMissingTrackingDomain =
      !hasVerifiedTrackingDomain(loaded.organization) ||
      refused.organization === loaded.organization;

    const stillTracks =
      loaded.campaign.trackOpens ||
      loaded.campaign.trackClicks ||
      refused.campaign === loaded.campaign;

    return stillMissingTrackingDomain && stillTracks;
  }

  if (refused.reason === "address" || refused.reason === "suspended") {
    return refused.organization === loaded.organization;
  }

  if (refused.reason === "nobody") {
    return refused.countedAt === loaded.countedAt;
  }

  if (refused.reason === "domain" || refused.reason === "domain-held") {
    return refused.domains === loaded.domains;
  }

  return refused.connections === loaded.connections;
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
}) => (
  <DropdownMenu>
    <DropdownMenu.Trigger
      aria-busy={busy || undefined}
      className="mq-press inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-kumo-base text-kumo-strong shadow-xs ring ring-kumo-line hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint max-sm:flex-none"
      ref={triggerRef}
      render={<button aria-label="More campaign actions" type="button" />}
    >
      <DotsThreeIcon aria-hidden="true" className="size-5" weight="bold" />
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="end" className="min-w-44 rounded-xl">
      {children}
      <DropdownMenu.Item icon={CopyIcon} onClick={onDuplicate}>
        {busy ? "Duplicating…" : "Duplicate"}
      </DropdownMenu.Item>
      {onDelete === undefined ? null : (
        <>
          <DropdownMenu.Separator />
          <DropdownMenu.Item
            icon={TrashIcon}
            onClick={onDelete}
            variant="danger"
          >
            Delete draft
          </DropdownMenu.Item>
        </>
      )}
    </DropdownMenu.Content>
  </DropdownMenu>
);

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
      title: `Paused after 5% sample check: complaint rate reached ${rate} (limit: 0.2%)`,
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
      title: `Paused after 5% sample check: hard-bounce rate reached ${rate} (limit: 5%)`,
    };
  }

  return {
    description: `${pauseDetail ?? "The 5% sample did not pass deliverability checks."} The remaining ${formatCount(remaining)} ${remainingWords} never sent. Organization owners were notified.`,
    title: "Paused after 5% sample check",
  };
};

const autoPauseBannerCopy = (
  reason: AutoPauseReason,
  campaign: Campaign,
  report: CampaignReport | undefined
) => {
  const remaining = stillToSend(campaign);
  const hasReport = report !== undefined;
  const sent = report?.sent ?? campaign.recipients.sent;
  const bounceDenominator = bounceDenominatorOf(report, sent);
  const complained = report?.complained ?? 0;
  const hardBounced = report?.hardBounced ?? 0;

  if (reason === "complaint-rate") {
    if (!hasReport) {
      return {
        description: `${campaign.pauseDetail ?? "Spam complaints crossed the 0.2% auto-pause limit."} Organization owners were notified by email. Review the audience before resuming, or cancel the remaining ${formatCount(remaining)} ${remaining === 1 ? "contact" : "contacts"}.`,
        title: "Paused automatically: complaint rate exceeded 0.2% limit",
      };
    }

    const rate = formatComplaintRate(complained, sent);

    return {
      description: `${formatCount(complained)} spam ${complained === 1 ? "complaint" : "complaints"} arrived across ${formatCount(sent)} sent emails. Organization owners were notified by email. Review the audience before resuming, or cancel the remaining ${formatCount(remaining)} ${remaining === 1 ? "contact" : "contacts"}.`,
      title: `Paused automatically: complaint rate reached ${rate} (limit: 0.2%)`,
    };
  }

  if (reason === "hard-bounce-rate") {
    if (!hasReport) {
      return {
        description: `${campaign.pauseDetail ?? "Hard bounces crossed the 5% auto-pause limit."} Organization owners were notified by email. Clean invalid addresses before resuming, or cancel the remaining ${formatCount(remaining)} ${remaining === 1 ? "contact" : "contacts"}.`,
        title: "Paused automatically: hard-bounce rate exceeded 5% limit",
      };
    }

    const rate = formatHardBounceRate(hardBounced, bounceDenominator);

    const across =
      bounceDenominator === sent
        ? `${formatCount(sent)} sent emails`
        : `${formatCount(bounceDenominator)} attempted sends`;

    return {
      description: `${formatCount(hardBounced)} hard ${hardBounced === 1 ? "bounce" : "bounces"} arrived across ${across}. Organization owners were notified by email. Clean invalid addresses before resuming, or cancel the remaining ${formatCount(remaining)} ${remaining === 1 ? "contact" : "contacts"}.`,
      title: `Paused automatically: hard-bounce rate reached ${rate} (limit: 5%)`,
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
  campaign,
  cancelCampaign,
  cancellingSchedule,
  canManage,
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
  onPause,
  onResume,
  organization,
  pausing,
  problem,
  resumeButton,
  resuming,
  scheduleButton,
  sendButton,
  sendingDomain,
  sendTestButton,
}: {
  readonly campaign: Campaign;
  readonly cancelCampaign: React.ReactNode;
  readonly cancellingSchedule: boolean;
  readonly canManage: boolean;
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
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly organization: Organization;
  readonly pausing: boolean;
  readonly problem: Problem | undefined;
  readonly resumeButton: React.RefObject<HTMLButtonElement | null>;
  readonly resuming: boolean;
  readonly scheduleButton: React.RefObject<HTMLButtonElement | null>;
  readonly sendButton: React.RefObject<HTMLButtonElement | null>;
  readonly sendingDomain: SendingDomain | undefined;
  readonly sendTestButton: React.ReactNode;
}) => {
  if (campaign.status === "sending") {
    return (
      <>
        {cancelCampaign}
        <Button icon={PauseIcon} onClick={onPause} variant="secondary">
          {pausing ? "Pausing…" : "Pause"}
        </Button>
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
    let resumeLabel = "Resume";

    if (autoPaused) {
      resumeLabel = "Resume sending";
    } else if (resuming) {
      resumeLabel = "Resuming…";
    }

    return (
      <>
        {cancelCampaign}
        <Button
          disabled={organization.suspendedAt !== null}
          icon={PlayIcon}
          onClick={autoPaused ? onOpenResume : onResume}
          ref={resumeButton}
          variant="primary"
        >
          {resumeLabel}
        </Button>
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
        <Button onClick={onCancelSchedule} variant="secondary">
          {cancellingSchedule ? "Cancelling…" : "Cancel schedule"}
        </Button>
        <Button
          icon={CalendarIcon}
          onClick={onOpenSchedule}
          ref={scheduleButton}
          variant="secondary"
        >
          Change time
        </Button>
        <MoreCampaignActions
          busy={duplicating}
          onDuplicate={() => onDuplicate(moreActionsButton.current)}
          triggerRef={moreActionsButton}
        />
      </>
    );
  }

  if (campaign.status === "draft" && problem !== undefined) {
    return (
      <>
        {canSendTest(problem) ? sendTestButton : null}
        <BlockedActions
          editHref={editHref}
          fix={fixElsewhere(
            problem,
            campaign,
            sendingDomain,
            canManage,
            organization
          )}
        />
        <MoreCampaignActions
          busy={duplicating}
          onDelete={
            canWrite ? () => onOpenDelete(moreActionsButton.current) : undefined
          }
          onDuplicate={() => onDuplicate(moreActionsButton.current)}
          triggerRef={moreActionsButton}
        />
      </>
    );
  }

  if (campaign.status === "draft") {
    return (
      <>
        <EditLink href={editHref} variant="secondary" />
        {sendTestButton}
        <Button
          icon={PaperPlaneTiltIcon}
          onClick={onOpenSend}
          ref={sendButton}
          variant="primary"
        >
          Send now
        </Button>
        <MoreCampaignActions
          busy={duplicating}
          onDelete={
            canWrite ? () => onOpenDelete(scheduleButton.current) : undefined
          }
          onDuplicate={() => onDuplicate(scheduleButton.current)}
          triggerRef={scheduleButton}
        >
          <DropdownMenu.Item icon={CalendarIcon} onClick={onOpenSchedule}>
            Schedule
          </DropdownMenu.Item>
        </MoreCampaignActions>
      </>
    );
  }

  return (
    <Button
      aria-busy={duplicating || undefined}
      icon={CopyIcon}
      onClick={() => onDuplicate(duplicateButton.current)}
      ref={duplicateButton}
      variant="secondary"
    >
      {duplicating ? "Duplicating…" : "Duplicate"}
    </Button>
  );
};

const canAutoOpenTest = (campaign: Campaign, problem: Problem | undefined) =>
  campaign.status === "draft" &&
  (problem === undefined || canSendTest(problem));

const useOpenTestOnMount = ({
  canOpen,
  onOpen,
  onTestOpened,
  openTestOnMount,
}: {
  readonly canOpen: boolean;
  readonly onOpen: () => void;
  readonly onTestOpened?: () => void;
  readonly openTestOnMount?: boolean;
}) => {
  const handled = useRef(false);
  const canOpenRef = useRef(canOpen);
  const onOpenRef = useRef(onOpen);
  const onTestOpenedRef = useRef(onTestOpened);

  useLayoutEffect(() => {
    canOpenRef.current = canOpen;
    onOpenRef.current = onOpen;
    onTestOpenedRef.current = onTestOpened;
  });

  useEffect(() => {
    if (openTestOnMount !== true || handled.current) {
      return;
    }

    if (!canOpenRef.current) {
      handled.current = true;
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

const CampaignView = ({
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
  segments,
}: {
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
  segments: readonly Segment[];
}) => {
  const [refused, setRefused] = useState<Refused>();

  const loaded: Loaded = {
    campaign,
    connections,
    countedAt: count.dataUpdatedAt,
    domains,
    organization,
  };

  // WARNING: a count that failed to refresh, or one kept from other Lists, is no count; going by it would block or confirm a send on a number that isn't current.
  const counted =
    failedToCount(count) || count.isPlaceholderData ? undefined : count.data;

  const refusal = stillRefused(refused, loaded);

  const sending = useDialog();
  const scheduling = useDialog();
  const stopping = useDialog();
  const deleting = useDialog();
  const resumingGuardrail = useDialog();
  const testing = useDialog();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const sendButton = useRef<HTMLButtonElement>(null);
  const scheduleButton = useRef<HTMLButtonElement>(null);
  const resumeButton = useRef<HTMLButtonElement>(null);
  const testButton = useRef<HTMLButtonElement>(null);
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

  const inSampleCheck =
    campaign.status === "sending" &&
    campaign.sampleSize !== null &&
    campaign.sampleEvaluatedAt === null;

  const isAutoPaused =
    campaign.status === "paused" && isAutoPauseReason(campaign.pauseReason);

  const liveReport = useCampaignReport(
    organization.id,
    campaign.id,
    inSampleCheck || isAutoPaused || shouldShowCampaignReport(campaign),
    { poll: campaign.status === "sending" }
  );

  const sendingDomain = sendingDomainOf(campaign, domains);

  const problem = problemOf(
    campaign,
    connection,
    sendingDomain,
    organization,
    counted,
    refusal
  );

  const unsent = isUnsent(campaign);
  const canManage = hasOrgRole(organization.role, "admin");
  const canWrite = hasOrgRole(organization.role, "member");
  const editHref = `/campaigns/${campaign.id}/edit`;
  const toasts = useConfirmationToast();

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

  const shownStatus = useRef(campaign.status);

  // WARNING: when asking again moves the Campaign on (it finished, or someone else paused or cancelled it), the button that had focus goes with the old status; focus would drop to the page, so it moves to the status line, which says what changed.
  useEffect(() => {
    if (shownStatus.current === campaign.status) {
      return;
    }

    shownStatus.current = campaign.status;

    if (document.activeElement === document.body) {
      statusLine.current?.focus();
    }
  }, [campaign.status]);

  const shownProblem = useRef(problem);

  // WARNING: a problem found by asking again, such as its domain failing a check run elsewhere, puts what fixes it where Send now and Schedule were; focus would drop to the page with them, so it moves to the problem.
  useEffect(() => {
    if (shownProblem.current === problem) {
      return;
    }

    shownProblem.current = problem;

    if (problem !== undefined && document.activeElement === document.body) {
      if ((problemRegion.current?.childElementCount ?? 0) > 0) {
        problemRegion.current?.focus();
      } else {
        statusLine.current?.focus();
      }
    }
  }, [problem, shownProblem]);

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
          SendingDomainNotReady: `${domainOf(campaign.from.email)} hasn’t passed its DKIM and DMARC checks yet.`,
          SendingDomainRequired: `Add ${domainOf(campaign.from.email)} as a sending domain before resuming this campaign.`,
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
      Cancel campaign
    </Button>
  );

  useOpenTestOnMount({
    canOpen: canAutoOpenTest(campaign, problem),
    onOpen: () => {
      returnFocus.current = testButton.current;
      testing.setOpen(true);
    },
    onTestOpened,
    openTestOnMount,
  });

  const sendTestButton = (
    <Button
      onClick={() => {
        returnFocus.current = testButton.current;
        testing.setOpen(true);
      }}
      ref={testButton}
      variant="secondary"
    >
      Send test
    </Button>
  );

  const actions = (
    <CampaignHeaderActions
      campaign={campaign}
      cancelCampaign={cancelCampaign}
      cancellingSchedule={cancelling.isPending}
      canManage={canManage}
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
      onPause={pause}
      onResume={resume}
      organization={organization}
      pausing={pausing.isPending}
      problem={problem}
      resumeButton={resumeButton}
      resuming={resuming.isPending}
      scheduleButton={scheduleButton}
      sendButton={sendButton}
      sendingDomain={sendingDomain}
      sendTestButton={sendTestButton}
    />
  );

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          actions={actions}
          crumbs={CRUMBS}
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
        {inSampleCheck || isAutoPaused ? (
          <CampaignHealthStrip campaign={campaign} report={liveReport.data} />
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
            campaign={campaign}
            counted={counted}
            domain={sendingDomain}
            lists={lists}
            organization={organization}
            problem={problem}
            segments={segments}
          />
        </div>
        <div className={sectionsClass(unsent)}>
          <SettingsSection
            about={aboutTheAudience(campaign)}
            title={
              unsent || isUnderway(campaign) ? "Who gets it" : "Who got it"
            }
          >
            <Facts rows={audienceFacts(campaign, lists, segments, count)} />
          </SettingsSection>
          <SettingsSection
            about="Who it says it’s from, and the provider connection it goes out through."
            title="From"
          >
            <Facts
              rows={senderFacts(campaign, connection, sendingDomain, canManage)}
            />
          </SettingsSection>
          <SettingsSection about={aboutTheEmail(campaign)} title="Email">
            {unsent ? (
              <CampaignPreviewFrame
                campaignId={campaign.id}
                className="h-[38rem]"
                fit
                from={campaign.from}
                html={campaign.html}
                organization={organization}
                subject={campaign.subject}
                useServerPreview
              />
            ) : (
              <EmailPreview
                className="h-[38rem]"
                fit
                html={appendPreviewFooter(campaign.html, organization)}
              />
            )}
          </SettingsSection>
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
            description: `${sentSoFar(cancelled)} were sent it, and ${formatCount(stillToSend(cancelled))} were left unsent.`,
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
}) => (
  <PageFrame>
    <div className="mq-capped">
      <PageHeader
        crumbs={CRUMBS}
        description={ABOUT_THE_PAGE}
        title="Campaign"
      />
      <TableRegion label="Campaign">
        <LoadFailed
          onRetry={onRetry}
          retrying={retrying}
          title="This campaign didn’t load"
        />
      </TableRegion>
    </div>
  </PageFrame>
);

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
  const campaign = useCampaign(organization.id, campaignId, { poll: true });
  const connections = useProviderConnections(organization.id);
  const domains = useSendingDomains(organization.id);
  const lists = useLists(organization.id);
  const segments = useSegments(organization.id);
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

  const count = useRecipientCount(
    organization.id,
    audienceOf(campaign.data),
    unsent
  );

  const toasts = useConfirmationToast();
  const refreshPages = useRefreshCampaignPages(organization.id);
  const seenStatus = useRef(campaign.data?.status);
  const status = campaign.data?.status;
  const { refetch: countAgain } = count;
  const { refetch: checkedAgain } = domains;
  const { refetch: connectionsAgain } = connections;

  // WARNING: a scheduled Campaign that couldn't start at its time comes back as a draft; the count, domains, connections, and organization kept from while it waited would say who'd get it now and whether it can go, so they're asked for again. Declared before the effect below, which moves seenStatus on.
  useEffect(() => {
    if (seenStatus.current === "scheduled" && status === "draft") {
      countAgain();
      checkedAgain();
      connectionsAgain();
      void refreshOrganization();
    }
  }, [checkedAgain, connectionsAgain, countAgain, refreshOrganization, status]);

  // WARNING: only a send this page watched finish gets a toast; a Campaign opened already sent doesn't.
  useEffect(() => {
    const finished = seenStatus.current === "sending" && status === "sent";
    seenStatus.current = status;

    if (!finished || campaign.data === undefined || campaign.data === null) {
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
    refreshPages();
  }, [
    campaign.data,
    connections.data,
    lists.data,
    refreshPages,
    segments.data,
    status,
    toasts,
  ]);

  // WARNING: a draft's or scheduled Campaign's page waits for its recipient count too; drawn later, its "No one to send to yet" and Send now would change after the page appeared.
  const queries = [campaign, connections, domains, lists, segments];

  const waiting =
    queries.some((query) => loadingFirstTime(query)) ||
    (unsent && loadingFirstTime(count));

  if (waiting) {
    return <PageAreaLoading label="Loading the campaign" />;
  }

  if (campaign.data === null) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <PageHeader
            crumbs={CRUMBS}
            description={ABOUT_THE_PAGE}
            title="Campaign"
          />
          <TableRegion label="Campaign">
            <EmptyState
              actions={
                <LinkButton href="/campaigns" variant="primary">
                  Go to Campaigns
                </LinkButton>
              }
              description={`${organization.name} has no such campaign. It may belong to another organization, or the link is out of date.`}
              title="This campaign isn’t here"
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
    segments.data === undefined
  ) {
    return (
      <CampaignLoadError
        onRetry={() => {
          for (const query of queries) {
            if (query.isError) {
              query.refetch();
            }
          }
        }}
        retrying={queries.some((query) => query.isFetching)}
      />
    );
  }

  return (
    <CampaignView
      campaign={campaign.data}
      connections={connections.data}
      count={count}
      domains={domains.data}
      lists={lists.data}
      onMovedOn={async () => {
        // WARNING: the page says why its Pause or Cancel did nothing, so it doesn't also add its own "Sent to …" toast when asking again shows the Campaign finished.
        seenStatus.current = undefined;

        const now = await campaign.refetch();

        return now.data;
      }}
      onRefusal={() => {
        campaign.refetch();
        connections.refetch();
        domains.refetch();
        lists.refetch();
        segments.refetch();
        count.refetch();
        void refreshOrganization();
      }}
      onTestOpened={onTestOpened}
      openTestOnMount={openTestOnMount}
      organization={organization}
      segments={segments.data}
    />
  );
};
