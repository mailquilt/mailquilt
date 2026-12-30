import { Banner, LinkButton } from "@cloudflare/kumo";
import {
  AbTestAudienceTooSmall,
  AbTestClickTrackingRequired,
  CampaignAudienceRequired,
  CampaignNotDraft,
  CampaignNotFound,
  CampaignSenderRequired,
  computeAbTestSplit,
  computeSampleSize,
  DnsLookupFailed,
  effectiveWarmupSampleSize,
  InvalidSegmentDefinition,
  NoSubscribedContacts,
  OrganizationSuspended,
  PlanVolumeLimitReached,
  PostalAddressRequired,
  ProviderConnectionNotFound,
  SendingDomainNotReady,
  SendingDomainRequired,
  TrackingDomainRequired,
} from "@repo/domain";
import type { Campaign, List, Organization, Segment } from "@repo/domain";
import { useQueryClient } from "@tanstack/react-query";
import { useId } from "react";

import { matchApiError, rateLimitedMessage } from "../api-errors.ts";
import { formatCount } from "../audience/format.ts";
import { invalidateAllBillingQueries } from "../billing/billing-api.ts";
import { planVolumeLimitMessage } from "../billing/billing-errors.ts";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { AudienceLines } from "./campaign-lists.tsx";
import { formatAbVariantList } from "./campaign-studio-state.ts";
import { useSendCampaign } from "./campaigns-api.ts";

/** Why the API wouldn't send it; each changes what the Campaign's page shows. */
export type SendRefusal =
  | "ab-clicks-required"
  | "ab-too-small"
  | "address"
  | "already"
  | "audience"
  | "connection"
  | "domain"
  | "domain-held"
  | "gone"
  | "nobody"
  | "sender"
  | "suspended"
  | "tracking-domain";

/** The refusal a failure to send or schedule is, if it is one. */
export const refusalOf = (failure: Error) => {
  if (failure instanceof AbTestAudienceTooSmall) {
    return "ab-too-small" satisfies SendRefusal;
  }

  if (failure instanceof AbTestClickTrackingRequired) {
    return "ab-clicks-required" satisfies SendRefusal;
  }

  if (failure instanceof CampaignNotDraft) {
    return "already" satisfies SendRefusal;
  }

  if (failure instanceof CampaignSenderRequired) {
    return "sender" satisfies SendRefusal;
  }

  if (failure instanceof CampaignAudienceRequired) {
    return "audience" satisfies SendRefusal;
  }

  if (failure instanceof ProviderConnectionNotFound) {
    return "connection" satisfies SendRefusal;
  }

  if (failure instanceof NoSubscribedContacts) {
    return "nobody" satisfies SendRefusal;
  }

  if (failure instanceof PostalAddressRequired) {
    return "address" satisfies SendRefusal;
  }

  if (failure instanceof SendingDomainRequired) {
    return "domain" satisfies SendRefusal;
  }

  if (failure instanceof SendingDomainNotReady) {
    return "domain-held" satisfies SendRefusal;
  }

  if (failure instanceof CampaignNotFound) {
    return "gone" satisfies SendRefusal;
  }

  if (failure instanceof OrganizationSuspended) {
    return "suspended" satisfies SendRefusal;
  }

  if (failure instanceof TrackingDomainRequired) {
    return "tracking-domain" satisfies SendRefusal;
  }
};

/**
 * Why a Campaign's Sending Domain couldn't be checked before it was sent or
 * scheduled, in words ending with `outcome`, if that's why it failed.
 */
export const dnsProblemOf = (failure: Error, outcome: string) =>
  failure instanceof DnsLookupFailed
    ? `Mailquilt couldn’t check its sending domain, because looking up ${failure.name} failed: ${failure.detail} Try again in a moment. ${outcome}`
    : undefined;

const problemOf = (failure: Error) =>
  matchApiError(failure, {
    fallback: (error) =>
      dnsProblemOf(error, "It hasn’t been sent.") ??
      "Mailquilt couldn’t reach its server. Check your connection, then try again. It won’t be sent twice.",
    overrides: {
      InvalidSegmentDefinition: (error) =>
        error instanceof InvalidSegmentDefinition && error.detail.trim() !== ""
          ? `${error.detail.trim()} It hasn’t been sent.`
          : "One of this campaign’s segments has unresolved rules. Update the segment first. It hasn’t been sent.",
      RateLimited: (error) =>
        `${rateLimitedMessage(error)} It hasn’t been sent.`,
      SignInRequired:
        "You’ve been signed out. Sign in again, then send it. It hasn’t been sent.",
    },
  });

const EMPTY_SEGMENTS: readonly Segment[] = [];

const contacts = (count: number) =>
  `${formatCount(count)} ${count === 1 ? "contact" : "contacts"}`;

const sendDialogDescription = ({
  abTest,
  connectionName,
  count,
  day1WarmupCap,
  sampleSize,
}: {
  readonly abTest: Campaign["abTest"];
  readonly connectionName: string;
  readonly count: number | undefined;
  readonly day1WarmupCap: number | null;
  readonly sampleSize: number | null;
}) => {
  if (abTest !== null) {
    const windowText = `${abTest.evaluationWindowHours} ${abTest.evaluationWindowHours === 1 ? "hour" : "hours"}`;

    if (count !== undefined) {
      const split = computeAbTestSplit(
        count,
        abTest.samplePercent,
        abTest.variants.length
      );

      if (split.valid) {
        const winnerClause =
          abTest.winningMetric === "verified_human_ctr"
            ? `waits ${windowText}, then automatically sends the winner by verified human clicks to the remaining ${formatCount(split.holdoutCount)}`
            : `waits for you to pick a winner before sending to the remaining ${formatCount(split.holdoutCount)}`;

        const variantList = formatAbVariantList(
          abTest.variants.map((variant) => variant.id)
        );

        return `Mailquilt sends ${formatCount(split.perVariant)} ${variantList} emails through ${connectionName}, ${winnerClause}.`;
      }
    }

    return `Mailquilt sends the ${abTest.samplePercent}% A/B test split through ${connectionName}, then delivers the winning variant to the holdout audience.`;
  }

  const sampleActive = sampleSize !== null && count !== undefined;

  const warmupMultiDay =
    day1WarmupCap !== null && (count === undefined || count > day1WarmupCap);

  if (sampleActive && warmupMultiDay) {
    if (sampleSize === day1WarmupCap) {
      return `Mailquilt sends a ${formatCount(sampleSize)}-contact sample (Day 1’s full warm-up cap) through ${connectionName}, waits 30 minutes, then schedules Day 2 and later warm-up slices if bounce and complaint rates stay under limits.`;
    }

    return `Mailquilt sends a 5% sample (${formatCount(sampleSize)} contacts) through ${connectionName}, waits 30 minutes, then finishes Day 1 up to ${formatCount(day1WarmupCap)} contacts before ramping across later days if bounce and complaint rates stay under limits.`;
  }

  if (sampleActive) {
    const remaining = count - sampleSize;

    return `Mailquilt sends to a random 5% sample (${formatCount(sampleSize)} of ${formatCount(count)} contacts) through ${connectionName}, waits 30 minutes, and automatically sends the remaining ${formatCount(remaining)} if complaints stay under 0.08% and hard bounces under 2.0%.`;
  }

  if (warmupMultiDay) {
    return count === undefined
      ? `Mailquilt starts warm-up Day 1 (up to ${formatCount(day1WarmupCap)} contacts) through ${connectionName} and schedules each remaining daily slice automatically while auto-pause guardrails remain active.`
      : `Mailquilt sends Day 1 (up to ${formatCount(day1WarmupCap)} of ${formatCount(count)} contacts) through ${connectionName} and schedules each remaining daily slice automatically while auto-pause guardrails remain active.`;
  }

  if (count !== undefined) {
    return `It goes now, through ${connectionName}, to the ${contacts(count)} who would get it. You can pause or cancel it while it’s sending, though emails already delivered can’t be unsent.`;
  }

  return `It goes now, through ${connectionName}, to everyone subscribed to its lists, except anyone who is or was on a list it leaves out, stopped all marketing email or has a suppressed address. You can pause or cancel it while it’s sending, though emails already delivered can’t be unsent.`;
};

const SenderValue = ({ from }: { readonly from: Campaign["from"] }) => {
  if (from === null) {
    return <span className="text-kumo-subtle">Not set yet</span>;
  }

  return (
    <>
      {from.name === null ? null : <>{from.name} </>}
      <span className="text-kumo-subtle">{from.email}</span>
    </>
  );
};

const sendDialogCopyOf = (isAbTest: boolean, sampleSize: number | null) => {
  if (isAbTest) {
    return {
      actionLabel: "Start A/B test",
      dialogTitle: "Start this A/B test now?",
    };
  }

  if (sampleSize !== null) {
    return {
      actionLabel: "Start sample send",
      dialogTitle: `Send ${formatCount(sampleSize)}-contact sample first?`,
    };
  }

  return {
    actionLabel: "Send now",
    dialogTitle: "Send this campaign now?",
  };
};

/**
 * Asks before sending a draft, saying how many it goes to now and which Lists
 * it goes to and leaves out, and sends it. It stays open, with Send now busy, until the API has taken it, and a
 * second press does nothing. A failure to reach the server stays in the
 * dialog to try again: sending is one transaction, so it can't go out
 * twice. A refusal that changes what the page shows, such as no one being
 * subscribed, is handed to the page through `onRefused`.
 */
export const SendCampaignDialog = ({
  campaign,
  connectionName,
  count,
  feedbackCapable = false,
  finalFocus,
  lists,
  onExited,
  onOpenChange,
  onRefused,
  onSent,
  open,
  organization,
  segments = EMPTY_SEGMENTS,
}: {
  campaign: Campaign;
  connectionName: string;
  /** How many it goes to now; undefined when it couldn't be counted. */
  count: number | undefined;
  /** True when the Campaign's Provider Connection reports bounce and complaint feedback. */
  feedbackCapable?: boolean;
  finalFocus: React.RefObject<HTMLElement | null>;
  lists: readonly List[];
  onExited: () => void;
  onOpenChange: (open: boolean) => void;
  onRefused: (refusal: SendRefusal) => void;
  onSent: () => void;
  open: boolean;
  organization: Organization;
  segments?: readonly Segment[];
}) => {
  const send = useSendCampaign(organization.id, campaign.id);
  const queryClient = useQueryClient();
  const formId = useId();
  const failure = send.error;

  const sampleSize =
    campaign.sampleFirst && feedbackCapable && count !== undefined
      ? effectiveWarmupSampleSize(computeSampleSize(count), campaign.warmupRamp)
      : null;

  const sampleActive = sampleSize !== null && count !== undefined;

  const volumeLimitError =
    failure instanceof PlanVolumeLimitReached ? failure : null;

  const problem =
    failure === null ||
    volumeLimitError !== null ||
    refusalOf(failure) !== undefined
      ? undefined
      : problemOf(failure);

  const sendNow = () => {
    if (send.isPending) {
      return;
    }

    send.mutate(undefined, {
      onError: (error) => {
        if (error instanceof PlanVolumeLimitReached) {
          void invalidateAllBillingQueries(queryClient);

          return;
        }

        const refusal = refusalOf(error);

        if (refusal !== undefined) {
          onRefused(refusal);
        }
      },
      onSuccess: onSent,
    });
  };

  const isAbTest = campaign.abTest !== null;

  const description = sendDialogDescription({
    abTest: campaign.abTest,
    connectionName,
    count,
    day1WarmupCap: campaign.warmupRamp?.dailyLimits[0] ?? null,
    sampleSize,
  });

  const { actionLabel, dialogTitle } = sendDialogCopyOf(
    isAbTest,
    sampleActive ? sampleSize : null
  );

  return (
    <ActionDialog
      actionLabel={actionLabel}
      busy={send.isPending}
      description={description}
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={dialogTitle}
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          sendNow();
        }}
      >
        {volumeLimitError === null ? null : (
          <Banner role="alert" variant="error">
            <div className="flex flex-col items-start gap-2.5">
              <p className="text-sm leading-snug text-pretty">
                {planVolumeLimitMessage(volumeLimitError)}
              </p>
              <LinkButton href="/billing" size="sm" variant="secondary">
                Go to Billing
              </LinkButton>
            </div>
          </Banner>
        )}
        {problem === undefined ? null : (
          <Banner role="alert" title={problem} variant="error" />
        )}
        <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-base">
          <dt className="text-kumo-subtle">Subject</dt>
          <dd className="font-medium text-pretty break-words text-kumo-strong">
            {campaign.subject}
          </dd>
          <dt className="text-kumo-subtle">From</dt>
          <dd className="break-words text-kumo-default">
            <SenderValue from={campaign.from} />
          </dd>
          <dt className="text-kumo-subtle">Sends to</dt>
          <dd className="text-kumo-default">
            <AudienceLines
              listIds={campaign.listIds}
              lists={lists}
              segmentIds={campaign.segmentIds}
              segments={segments}
            />
          </dd>
          {campaign.excludedListIds.length === 0 &&
          campaign.excludedSegmentIds.length === 0 ? null : (
            <>
              <dt className="text-kumo-subtle">Leaves out</dt>
              <dd className="text-kumo-default">
                <AudienceLines
                  listIds={campaign.excludedListIds}
                  lists={lists}
                  segmentIds={campaign.excludedSegmentIds}
                  segments={segments}
                />
              </dd>
            </>
          )}
        </dl>
      </form>
    </ActionDialog>
  );
};
