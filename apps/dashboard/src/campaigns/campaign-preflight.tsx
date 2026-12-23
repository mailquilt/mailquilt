import { Button, LayerCard, LinkButton } from "@cloudflare/kumo";
import {
  isFeedbackCapableConnection,
  SAMPLE_FIRST_MIN_RECIPIENTS,
} from "@repo/domain";
import type {
  Campaign,
  List,
  Organization,
  ProviderConnection,
  Segment,
  SendingDomain,
} from "@repo/domain";
import type { UseQueryResult } from "@tanstack/react-query";
import { DateTime } from "effect";
import { useRef, useState } from "react";

import { formatCount } from "../audience/format.ts";
import {
  blockedBy,
  checkedWhen,
  domainOf,
  recordsOf,
  statusOf,
  warningsIn,
} from "../domains/dns-records.ts";
import { CaretDownIcon, CheckIcon, LockSimpleIcon } from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { PostalAddressDialog } from "../organizations/postal-address-dialog.tsx";
import { hasOrgRole } from "../organizations/roles.ts";
import { audienceNamesOf, listsInWords } from "./campaign-lists.tsx";
import { failedToCount } from "./list-choice.tsx";
import type { SendRefusal } from "./send-campaign-dialog.tsx";

export type Problem =
  | "connection"
  | "nobody"
  | "address"
  | "domain"
  | "domain-held"
  | "suspended"
  | "tracking-domain"
  | "already";

type CheckMark = "pass" | "warn" | "fail";

type CheckAction =
  | {
      readonly href: string;
      readonly label: string;
    }
  | {
      readonly dialog: "postal-address";
      readonly label: string;
    };

interface PreflightCheck {
  readonly action?: CheckAction;
  readonly adminOnly?: boolean;
  readonly description: string;
  readonly id: string;
  readonly mark: CheckMark;
  readonly title: string;
}

const contacts = (count: number) =>
  `${formatCount(count)} ${count === 1 ? "contact" : "contacts"}`;

export const isTracked = (campaign: Campaign) =>
  campaign.trackOpens || campaign.trackClicks;

export const hasVerifiedTrackingDomain = (organization: Organization) =>
  organization.trackingDomain !== null &&
  organization.trackingDomainVerifiedAt !== null;

export const hasMissedTrackingProblem = (
  campaign: Campaign,
  organization: Organization
) =>
  campaign.schedule?.missed === "tracking-domain-required" &&
  !hasVerifiedTrackingDomain(organization) &&
  isTracked(campaign);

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

const hasNewlyImportedTarget = (campaign: Campaign, lists: readonly List[]) =>
  lists.some(
    (list) =>
      campaign.listIds.includes(list.id) &&
      list.lastImportedAt !== null &&
      (list.lastSentAt === null ||
        DateTime.isGreaterThan(list.lastImportedAt, list.lastSentAt))
  );

const unverifiedTrackingDomainOf = (organization: Organization) =>
  organization.trackingDomain !== null &&
  organization.trackingDomainVerifiedAt === null
    ? organization.trackingDomain
    : null;

const buildSuspendedCheck = (
  organization: Organization,
  refusal: SendRefusal | undefined
) => {
  if (organization.suspendedAt === null && refusal !== "suspended") {
    return;
  }

  return {
    description:
      "This organization has been suspended by an instance administrator and can’t send or schedule campaigns until it’s unsuspended. Contact your instance administrator.",
    id: "suspended",
    mark: "fail",
    title: "Sending for this organization is suspended",
  } satisfies PreflightCheck;
};

const trackingFailureDescription = (
  unverifiedDomain: string | null,
  canManage: boolean
) => {
  if (unverifiedDomain !== null) {
    return canManage
      ? `Hosted installs require a verified tracking domain before open or click tracking can be used. Finish CNAME verification for ${unverifiedDomain} in Organization settings, or edit the draft to turn off tracking.`
      : `Hosted installs require a verified tracking domain before open or click tracking can be used. Ask an organization admin or owner to finish CNAME verification for ${unverifiedDomain} in Organization settings, or edit the draft to turn off tracking.`;
  }

  return canManage
    ? "Hosted installs require your organization’s own tracking domain before open or click tracking can be used. Configure a tracking domain in Organization settings, or edit the draft to turn off tracking."
    : "Hosted installs require your organization’s own tracking domain before open or click tracking can be used. Ask an organization admin or owner to configure one in Organization settings, or edit the draft to turn off tracking.";
};

const buildTrackingCheck = ({
  campaign,
  canManage,
  organization,
  refusal,
  returnQuery,
  trackingDomainRequired,
}: {
  readonly campaign: Campaign;
  readonly canManage: boolean;
  readonly organization: Organization;
  readonly refusal: SendRefusal | undefined;
  readonly returnQuery: string;
  readonly trackingDomainRequired: boolean;
}) => {
  const tracked = isTracked(campaign);
  const missed = hasMissedTrackingProblem(campaign, organization);

  const blocked =
    refusal === "tracking-domain" ||
    missed ||
    (trackingDomainRequired &&
      tracked &&
      !hasVerifiedTrackingDomain(organization));

  if (!tracked && !blocked) {
    return;
  }

  if (blocked) {
    const unverifiedDomain = unverifiedTrackingDomainOf(organization);

    return {
      action: canManage
        ? {
            href: `/settings/tracking-domain?${returnQuery}`,
            label:
              unverifiedDomain === null
                ? "Set up tracking domain"
                : "Verify tracking domain",
          }
        : undefined,
      adminOnly: !canManage,
      description: trackingFailureDescription(unverifiedDomain, canManage),
      id: "tracking-domain",
      mark: "fail",
      title:
        unverifiedDomain === null
          ? "Add a tracking domain before sending"
          : "Verify your tracking domain before sending",
    } satisfies PreflightCheck;
  }

  if (hasVerifiedTrackingDomain(organization)) {
    return {
      description: `${organization.trackingDomain} is verified for open and click tracking.`,
      id: "tracking-domain",
      mark: "pass",
      title: "Tracking domain",
    } satisfies PreflightCheck;
  }

  return {
    description: "Using this instance’s URL for open and click tracking.",
    id: "tracking-domain",
    mark: "pass",
    title: "Tracking domain",
  } satisfies PreflightCheck;
};

const buildConnectionCheck = ({
  canManage,
  connection,
  connectionsCount,
  editHref,
  refusal,
}: {
  readonly canManage: boolean;
  readonly connection: ProviderConnection | undefined;
  readonly connectionsCount: number;
  readonly editHref: string;
  readonly refusal: SendRefusal | undefined;
}) => {
  if (connection === undefined || refusal === "connection") {
    const noConnections = connectionsCount === 0;

    let action: CheckAction | undefined = {
      href: editHref,
      label: "Choose connection",
    };

    if (noConnections) {
      action = canManage
        ? { href: "/providers/new", label: "Connect provider" }
        : undefined;
    }

    return {
      action,
      adminOnly: noConnections && !canManage,
      description: noConnections
        ? "No provider connection is set up yet. Connect a sending provider before sending."
        : "The provider connection this draft went through was deleted. Edit the draft to choose another.",
      id: "connection",
      mark: "fail",
      title: "Choose a provider connection before sending",
    } satisfies PreflightCheck;
  }

  const feedbackNote = isFeedbackCapableConnection(connection)
    ? ", bounce & complaint feedback ready"
    : "";

  return {
    description: `${connection.name}${feedbackNote}`,
    id: "connection",
    mark: "pass",
    title: "Provider connection",
  } satisfies PreflightCheck;
};

const buildAddressCheck = ({
  canManage,
  organization,
  refusal,
}: {
  readonly canManage: boolean;
  readonly organization: Organization;
  readonly refusal: SendRefusal | undefined;
}) => {
  if (organization.postalAddress === null || refusal === "address") {
    return {
      action: canManage
        ? {
            dialog: "postal-address",
            label: "Add postal address",
          }
        : undefined,
      adminOnly: !canManage,
      description: canManage
        ? `Every campaign ends with ${organization.name}’s postal address, as anti-spam laws require. Add it once here.`
        : `Every campaign ends with ${organization.name}’s postal address, as anti-spam laws require. Ask an organization admin or owner to add it in Organization settings.`,
      id: "address",
      mark: "fail",
      title: "Add a postal address before sending",
    } satisfies PreflightCheck;
  }

  return {
    description: "Shown in the footer of every email.",
    id: "address",
    mark: "pass",
    title: "Postal address",
  } satisfies PreflightCheck;
};

const buildDomainCheck = ({
  campaign,
  canManage,
  domain,
  refusal,
  returnQuery,
}: {
  readonly campaign: Campaign;
  readonly canManage: boolean;
  readonly domain: SendingDomain | undefined;
  readonly refusal: SendRefusal | undefined;
  readonly returnQuery: string;
}) => {
  const name = domainOf(campaign.from.email);

  if (domain === undefined || refusal === "domain") {
    return {
      action: canManage
        ? {
            href: `/domains/new?domain=${encodeURIComponent(name)}&${returnQuery}`,
            label: `Add ${name}`,
          }
        : undefined,
      adminOnly: !canManage,
      description: canManage
        ? `It’s from ${campaign.from.email}, and campaigns are sent only from a domain whose DNS records Mailquilt has checked. Add ${name}, then add the records it shows.`
        : `It’s from ${campaign.from.email}, and campaigns are sent only from a domain whose DNS records Mailquilt has checked. Ask an organization admin or owner to add ${name} and verify its DNS records.`,
      id: "domain",
      mark: "fail",
      title: `Add ${name} before sending`,
    } satisfies PreflightCheck;
  }

  const status = statusOf(domain);

  if (status === "blocked" || refusal === "domain-held") {
    return {
      action: {
        href: `/domains/${domain.id}?${returnQuery}`,
        label: "See its DNS records",
      },
      description: `${heldBecause(domain)} Gmail and Yahoo reject email like that, so it can’t be sent until they do.`,
      id: "domain",
      mark: "fail",
      title: `${name} can’t send yet`,
    } satisfies PreflightCheck;
  }

  const warnings = warningsIn(recordsOf(domain, []));

  if (status === "warning" && warnings > 0) {
    return {
      action: canManage
        ? {
            href: `/domains/${domain.id}?${returnQuery}`,
            label: "Review DNS",
          }
        : undefined,
      description: `${domain.domain} is ready, with ${warnings} ${warnings === 1 ? "warning" : "warnings"} (re-checked when you send).`,
      id: "domain",
      mark: "warn",
      title: "Sending domain",
    } satisfies PreflightCheck;
  }

  return {
    description:
      status === "unchecked"
        ? `${domain.domain}: DNS records checked when you send.`
        : `${domain.domain} passed DKIM and DMARC checks.`,
    id: "domain",
    mark: "pass",
    title: "Sending domain",
  } satisfies PreflightCheck;
};

const buildAudienceCheck = ({
  campaign,
  count,
  counted,
  editHref,
  lists,
  refusal,
  segments,
}: {
  readonly campaign: Campaign;
  readonly count: UseQueryResult<number>;
  readonly counted: number | undefined;
  readonly editHref: string;
  readonly lists: readonly List[];
  readonly refusal: SendRefusal | undefined;
  readonly segments: readonly Segment[];
}) => {
  if (counted === 0 || refusal === "nobody") {
    return {
      action: { href: editHref, label: "Choose audience" },
      description: nobodyWhy(campaign, lists, segments),
      id: "audience",
      mark: "fail",
      title: "No one to send to yet",
    } satisfies PreflightCheck;
  }

  if (counted === undefined) {
    return {
      description: failedToCount(count)
        ? "Couldn’t count recipients right now; checked again when you send."
        : "Counting recipients…",
      id: "audience",
      mark: "warn",
      title: "Audience",
    } satisfies PreflightCheck;
  }

  return {
    description: `${contacts(counted)} will receive this campaign.`,
    id: "audience",
    mark: "pass",
    title: "Audience",
  } satisfies PreflightCheck;
};

const buildSampleRecommendation = ({
  campaign,
  connection,
  counted,
  editHref,
  lists,
}: {
  readonly campaign: Campaign;
  readonly connection: ProviderConnection | undefined;
  readonly counted: number | undefined;
  readonly editHref: string;
  readonly lists: readonly List[];
}) => {
  if (
    campaign.sampleFirst ||
    connection === undefined ||
    !isFeedbackCapableConnection(connection)
  ) {
    return;
  }

  if (counted !== undefined && counted < SAMPLE_FIRST_MIN_RECIPIENTS) {
    return;
  }

  if (!hasNewlyImportedTarget(campaign, lists)) {
    return;
  }

  return {
    action: { href: editHref, label: "Enable in Edit" },
    description:
      "A targeted list was imported since your last send. Sending a 5% sample first protects your sender reputation.",
    id: "sample-first",
    mark: "warn",
    title: "Consider Sample-first sending",
  } satisfies PreflightCheck;
};

const buildPreflightChecks = ({
  campaign,
  connection,
  connectionsCount,
  count,
  counted,
  domain,
  editHref,
  lists,
  organization,
  refusal,
  segments,
  trackingDomainRequired,
}: Omit<CampaignPreflightProps, "problem">) => {
  const canManage = hasOrgRole(organization.role, "admin");
  const returnQuery = `returnToCampaign=${encodeURIComponent(campaign.id)}`;
  const checks: PreflightCheck[] = [];

  const suspended = buildSuspendedCheck(organization, refusal);

  if (suspended !== undefined) {
    checks.push(suspended);
  }

  const tracking = buildTrackingCheck({
    campaign,
    canManage,
    organization,
    refusal,
    returnQuery,
    trackingDomainRequired,
  });

  if (tracking !== undefined) {
    checks.push(tracking);
  }

  checks.push(
    buildConnectionCheck({
      canManage,
      connection,
      connectionsCount,
      editHref,
      refusal,
    }),
    buildAddressCheck({ canManage, organization, refusal }),
    buildDomainCheck({ campaign, canManage, domain, refusal, returnQuery }),
    buildAudienceCheck({
      campaign,
      count,
      counted,
      editHref,
      lists,
      refusal,
      segments,
    })
  );

  const sampleRecommendation = buildSampleRecommendation({
    campaign,
    connection,
    counted,
    editHref,
    lists,
  });

  if (sampleRecommendation !== undefined) {
    checks.push(sampleRecommendation);
  }

  return checks;
};

const PreflightMark = ({ mark }: { readonly mark: CheckMark }) => {
  if (mark === "pass") {
    return (
      <span
        aria-hidden="true"
        className="flex size-5 shrink-0 items-center justify-center rounded-quilt bg-(--mq-block-ink) text-kumo-inverse"
      >
        <CheckIcon className="size-3.5" weight="bold" />
      </span>
    );
  }

  if (mark === "warn") {
    return (
      <span
        aria-hidden="true"
        className="flex size-5 shrink-0 items-center justify-center rounded-quilt bg-kumo-tint font-display text-xs font-semibold text-(--mq-warn)"
      >
        !
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className="relative flex size-5 shrink-0 items-center justify-center font-display text-xs font-semibold text-kumo-danger"
    >
      <svg
        aria-hidden="true"
        className="absolute inset-0 size-5"
        focusable="false"
        viewBox="0 0 20 20"
      >
        <rect
          className="stroke-current"
          fill="none"
          height="17"
          rx="2.2"
          strokeDasharray="3.5 2.5"
          strokeWidth="1.75"
          width="17"
          x="1.5"
          y="1.5"
        />
      </svg>
      <span>!</span>
    </span>
  );
};

const MARK_SR_LABEL: Record<CheckMark, string> = {
  fail: "Action required: ",
  pass: "Passed: ",
  warn: "Warning: ",
};

const PreflightRow = ({
  check,
  onAddPostalAddress,
  postalTriggerRef,
}: {
  readonly check: PreflightCheck;
  readonly onAddPostalAddress: () => void;
  readonly postalTriggerRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  let trailing: React.ReactNode = null;

  if (check.action !== undefined) {
    trailing =
      "href" in check.action ? (
        <LinkButton
          href={check.action.href}
          size="sm"
          variant={check.mark === "fail" ? "primary" : "secondary"}
        >
          {check.action.label}
        </LinkButton>
      ) : (
        <Button
          onClick={onAddPostalAddress}
          ref={postalTriggerRef}
          size="sm"
          type="button"
          variant={check.mark === "fail" ? "primary" : "secondary"}
        >
          {check.action.label}
        </Button>
      );
  } else if (check.adminOnly === true) {
    trailing = (
      <span className="inline-flex items-center gap-1.5 text-sm text-kumo-subtle">
        <LockSimpleIcon aria-hidden="true" className="size-4 shrink-0" />
        Ask an organization admin
      </span>
    );
  }

  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-3">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="flex h-lh items-center">
          <PreflightMark mark={check.mark} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-base font-medium text-kumo-strong">
            <span className="sr-only">{MARK_SR_LABEL[check.mark]}</span>
            {check.title}
          </p>
          <p className="mt-0.5 text-sm text-pretty text-kumo-subtle">
            {check.description}
          </p>
        </div>
      </div>
      {trailing === null ? null : (
        <div className="flex shrink-0 items-center sm:pt-0.5">{trailing}</div>
      )}
    </li>
  );
};

interface CampaignPreflightProps {
  readonly campaign: Campaign;
  readonly connection: ProviderConnection | undefined;
  readonly connectionsCount: number;
  readonly count: UseQueryResult<number>;
  readonly counted: number | undefined;
  readonly domain: SendingDomain | undefined;
  readonly editHref: string;
  readonly lists: readonly List[];
  readonly organization: Organization;
  readonly problem: Problem | undefined;
  readonly refusal: SendRefusal | undefined;
  readonly segments: readonly Segment[];
  readonly trackingDomainRequired: boolean;
}

const summaryText = (passed: number, warnings: number) => {
  const base = `${passed} ${passed === 1 ? "check" : "checks"} passed`;

  if (warnings === 0) {
    return base;
  }

  return `${base}, ${warnings} ${warnings === 1 ? "note" : "notes"}`;
};

/**
 * Unified draft readiness checklist ordered by `docs/agents/decisions.md`
 * precedence: organization suspension, tracking domain, provider connection,
 * postal address, sending domain, audience, and optional recommendations.
 * Renders as `Before you send` when blocked, or a collapsible `Ready to send`
 * strip when all required checks pass.
 */
export const CampaignPreflight = ({
  problem,
  ...rest
}: CampaignPreflightProps) => {
  const [expanded, setExpanded] = useState<boolean | undefined>(undefined);
  const postalDialog = useDialog();
  const postalTriggerRef = useRef<HTMLButtonElement | null>(null);

  if (problem === "already") {
    return null;
  }

  const checks = buildPreflightChecks(rest);
  const handleAddPostalAddress = () => postalDialog.setOpen(true);

  let blockers = 0;
  let warnings = 0;
  let passed = 0;

  for (const check of checks) {
    if (check.mark === "fail") {
      blockers += 1;
    } else if (check.mark === "warn") {
      warnings += 1;
    } else {
      passed += 1;
    }
  }

  const dialog = (
    <PostalAddressDialog
      finalFocus={postalTriggerRef}
      key={postalDialog.key}
      onExited={postalDialog.handleExited}
      onOpenChange={postalDialog.handleOpenChange}
      open={postalDialog.open}
      organization={rest.organization}
    />
  );

  if (blockers > 0) {
    return (
      <section aria-label="Before you send">
        <LayerCard>
          <LayerCard.Secondary className="my-0 flex-wrap justify-between gap-2 px-4 py-2.5 text-base">
            <span className="font-semibold text-kumo-strong">
              Before you send
            </span>
            <span className="text-sm text-kumo-danger tabular-nums">
              {blockers} {blockers === 1 ? "item" : "items"} to fix
            </span>
          </LayerCard.Secondary>
          <LayerCard.Primary className="p-0">
            <ul className="divide-y divide-kumo-hairline">
              {checks.map((check) => (
                <PreflightRow
                  check={check}
                  key={check.id}
                  onAddPostalAddress={handleAddPostalAddress}
                  postalTriggerRef={postalTriggerRef}
                />
              ))}
            </ul>
          </LayerCard.Primary>
        </LayerCard>
        {dialog}
      </section>
    );
  }

  const isOpen = expanded ?? warnings > 0;

  return (
    <section aria-label="Ready to send">
      <LayerCard>
        <LayerCard.Secondary className="my-0 p-0">
          <button
            aria-expanded={isOpen}
            className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-left text-base focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-kumo-focus"
            onClick={() => setExpanded(!isOpen)}
            type="button"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <PreflightMark mark="pass" />
              <span className="font-semibold text-kumo-strong">
                Ready to send
              </span>
              <span className="text-sm text-kumo-subtle tabular-nums">
                {summaryText(passed, warnings)}
              </span>
            </span>
            <CaretDownIcon
              aria-hidden="true"
              className={`size-4 shrink-0 text-kumo-subtle transition-transform duration-150 motion-reduce:transition-none ${isOpen ? "rotate-180" : ""}`}
            />
          </button>
        </LayerCard.Secondary>
        {isOpen ? (
          <LayerCard.Primary className="p-0">
            <ul className="divide-y divide-kumo-hairline">
              {checks.map((check) => (
                <PreflightRow
                  check={check}
                  key={check.id}
                  onAddPostalAddress={handleAddPostalAddress}
                  postalTriggerRef={postalTriggerRef}
                />
              ))}
            </ul>
          </LayerCard.Primary>
        ) : null}
      </LayerCard>
      {dialog}
    </section>
  );
};
