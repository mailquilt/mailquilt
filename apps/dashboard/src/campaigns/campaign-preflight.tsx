import { Button, LayerCard, LinkButton } from "@cloudflare/kumo";
import {
  AB_TEST_DEFAULT_SAMPLE_PERCENT,
  checkMarketingTransactionalDomainOverlap,
  evaluateSendingDomainBulkReadiness,
  isFeedbackCapableConnection,
  lintAppleIntelligenceOpening,
  minimumRecipientsForAbTest,
  RECIPIENT_LOCALE_INFO,
  SAMPLE_FIRST_MIN_RECIPIENTS,
  hasRole,
} from "@repo/domain";
import type {
  Campaign,
  List,
  Organization,
  OrganizationBilling,
  ProviderConnection,
  RecipientLocale,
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
  domainLiveCheckAdvisory,
  domainOf,
  recordsOf,
  separateSubdomainPhrase,
  statusOf,
} from "../domains/dns-records.ts";
import { useT } from "../i18n/i18n-context.tsx";
import {
  ArrowSquareOutIcon,
  CaretDownIcon,
  CheckIcon,
  CopyIcon,
  LockSimpleIcon,
} from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { PostalAddressDialog } from "../organizations/postal-address-dialog.tsx";
import {
  copySesRequestTemplate,
  isSesSandboxConnection,
  sesAccountConsoleUrl,
} from "../providers/ses-sandbox.ts";
import { getTransactionalOnlySmtpPreset } from "../providers/smtp-presets.ts";
import { audienceNamesOf, listsInWords } from "./campaign-lists.tsx";
import { estimateForOrganization, formatClipKiB } from "./email-clip-meter.tsx";
import { failedToCount } from "./list-choice.tsx";
import type { SendRefusal } from "./send-campaign-dialog.tsx";

export type Problem =
  | "ab-clicks-required"
  | "ab-too-small"
  | "address"
  | "already"
  | "audience"
  | "connection"
  | "domain"
  | "domain-held"
  | "lettermint-broadcast-route"
  | "nobody"
  | "sender"
  | "suspended"
  | "tracking-domain"
  | "trial-cap";

/** Remaining trial send capacity derived from a hosted trialing Billing Account. */
export interface TrialCapInfo {
  readonly allowance: number;
  readonly isBillingAccountOwner: boolean;
  readonly remaining: number;
  readonly sentCount: number;
}

/** Extracts remaining trial send capacity only for hosted Organizations currently on a trial. */
export const resolveTrialCap = (billing: OrganizationBilling | undefined) => {
  if (
    billing === undefined ||
    !billing.hosted ||
    billing.billingAccount?.status !== "trialing" ||
    billing.usage === null
  ) {
    return;
  }

  const allowance =
    billing.usage.combinedAllowance ?? billing.usage.monthlyAllowance;

  const sentCount = billing.usage.combinedSentCount ?? billing.usage.sentCount;

  return {
    allowance,
    isBillingAccountOwner: billing.billingAccount.isBillingAccountOwner,
    remaining: Math.max(0, allowance - sentCount),
    sentCount,
  } satisfies TrialCapInfo;
};

type CheckMark = "pass" | "warn" | "fail";

type CheckAction =
  | {
      readonly external?: boolean;
      readonly href: string;
      readonly label: string;
    }
  | {
      readonly dialog: "postal-address";
      readonly label: string;
    }
  | {
      readonly kind: "edit-email";
      readonly label: string;
    }
  | {
      readonly kind: "open-settings";
      readonly label: string;
    }
  | {
      readonly domain: string;
      readonly kind: "copy-ses-template";
      readonly label: string;
      readonly organizationName: string;
      readonly region: string;
      readonly snsConfigured: boolean;
    };

interface PreflightCheck {
  readonly action?: CheckAction;
  readonly actions?: readonly CheckAction[];
  readonly adminOnly?: boolean;
  readonly description: string;
  readonly id: string;
  readonly mark: CheckMark;
  readonly ownerOnly?: boolean;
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
  if (campaign.listIds.length === 0 && campaign.segmentIds.length === 0) {
    return "The lists or segments this draft targeted were deleted. Edit the draft to choose an audience before sending.";
  }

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

const editOrSettingsAction = (
  editHref: string,
  hasSettingsHandler: boolean,
  label: string
) =>
  (hasSettingsHandler
    ? { kind: "open-settings", label }
    : { href: editHref, label }) satisfies CheckAction;

const buildConnectionCheck = ({
  campaign,
  canManage,
  connection,
  connectionsCount,
  editHref,
  hasSettingsHandler,
  refusal,
}: {
  readonly campaign: Campaign;
  readonly canManage: boolean;
  readonly connection: ProviderConnection | undefined;
  readonly connectionsCount: number;
  readonly editHref: string;
  readonly hasSettingsHandler: boolean;
  readonly refusal: SendRefusal | undefined;
}) => {
  if (campaign.providerConnectionId === null) {
    const noConnections = connectionsCount === 0;

    let action: CheckAction | undefined = editOrSettingsAction(
      editHref,
      hasSettingsHandler,
      hasSettingsHandler ? "Open settings" : "Edit draft"
    );

    if (noConnections) {
      action = canManage
        ? { href: "/providers/new", label: "Connect a provider" }
        : undefined;
    }

    return {
      action,
      adminOnly: noConnections && !canManage,
      description: noConnections
        ? "Connect a sending provider before sending this campaign."
        : "Choose a sending provider before sending this campaign.",
      id: "connection",
      mark: "fail",
      title: noConnections
        ? "No sending provider connected"
        : "No sending provider chosen",
    } satisfies PreflightCheck;
  }

  if (connection === undefined || refusal === "connection") {
    const noConnections = connectionsCount === 0;

    let action: CheckAction | undefined = editOrSettingsAction(
      editHref,
      hasSettingsHandler,
      "Choose connection"
    );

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

  if (
    connection.provider === "lettermint" &&
    connection.lettermint.broadcastRoute === null
  ) {
    return {
      action: canManage
        ? {
            href: `/providers/${connection.id}/edit`,
            label: "Configure Broadcast route",
          }
        : editOrSettingsAction(
            editHref,
            hasSettingsHandler,
            "Choose another provider"
          ),
      description: `${connection.name} has no Broadcast route configured. Lettermint marketing Campaigns require a dedicated Broadcast route separate from your Transactional route.`,
      id: "lettermint-broadcast-route",
      mark: "fail",
      title: "Lettermint Broadcast route missing",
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
  editHref,
  hasSettingsHandler,
  refusal,
  returnQuery,
}: {
  readonly campaign: Campaign;
  readonly canManage: boolean;
  readonly domain: SendingDomain | undefined;
  readonly editHref: string;
  readonly hasSettingsHandler: boolean;
  readonly refusal: SendRefusal | undefined;
  readonly returnQuery: string;
}) => {
  if (campaign.from === null || refusal === "sender") {
    return {
      action: editOrSettingsAction(
        editHref,
        hasSettingsHandler,
        "Choose sender"
      ),
      description:
        "Choose a From email address on a verified sending domain before sending this campaign.",
      id: "domain",
      mark: "fail",
      title: "Add a From address before sending",
    } satisfies PreflightCheck;
  }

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

  if (refusal === "domain-held") {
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

  if (status === "blocked") {
    return {
      action: {
        href: `/domains/${domain.id}?${returnQuery}`,
        label: "See its DNS records",
      },
      description: domainLiveCheckAdvisory(domain.domain, "blocked"),
      id: "domain",
      mark: "warn",
      title: "Sending domain",
    } satisfies PreflightCheck;
  }

  const spfHandledSeparately =
    domain.check !== null && domain.check.spf.problem !== null;

  const domainWarnings = recordsOf(domain, []).filter(
    (record) =>
      record.mark === "warn" && !(spfHandledSeparately && record.key === "spf")
  ).length;

  if (status === "warning" && domainWarnings > 0) {
    return {
      action: canManage
        ? {
            href: `/domains/${domain.id}?${returnQuery}`,
            label: "Review DNS",
          }
        : undefined,
      description: `${domain.domain} is ready, with ${domainWarnings} ${domainWarnings === 1 ? "warning" : "warnings"} (re-checked when you send).`,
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

const buildSpfBulkCheck = ({
  canManage,
  counted,
  domain,
  returnQuery,
}: {
  readonly canManage: boolean;
  readonly counted: number | undefined;
  readonly domain: SendingDomain | undefined;
  readonly returnQuery: string;
}) => {
  if (domain === undefined || domain.check === null) {
    return;
  }

  const readiness = evaluateSendingDomainBulkReadiness(domain.check, counted);

  if (readiness.spfProblem === null) {
    return;
  }

  const spfTarget = readiness.spfName ?? domain.returnPath ?? domain.domain;
  const multiple = readiness.spfProblem === "several";

  let title = multiple
    ? `Multiple SPF records on ${spfTarget}`
    : `Missing SPF record on ${spfTarget}`;

  if (readiness.isBulkSend && counted !== undefined) {
    title = multiple
      ? `Multiple SPF records will break bulk delivery (${formatCount(counted)} recipients)`
      : `SPF required for bulk delivery (${formatCount(counted)} recipients)`;
  }

  const description = multiple
    ? `Multiple TXT records starting with v=spf1 cause an SPF PermError. Microsoft Outlook.com (550 5.7.515) and Gmail (550 5.7.27) reject bulk sends (>5,000/day) without one valid SPF record alongside DKIM and DMARC (at least p=none).`
    : `Microsoft Outlook.com (550 5.7.515) and Gmail (550 5.7.27) require valid SPF alongside DKIM and DMARC (at least p=none) for bulk senders over 5,000 emails/day. Add SPF on ${spfTarget} before scaling volume.`;

  return {
    action: canManage
      ? {
          href: `/domains/${domain.id}?${returnQuery}`,
          label: "Fix SPF record",
        }
      : {
          href: `/domains/${domain.id}?${returnQuery}`,
          label: "See its DNS records",
        },
    description,
    id: "spf-bulk",
    mark: "warn",
    title,
  } satisfies PreflightCheck;
};

const buildTransactionalOnlyProviderCheck = ({
  connection,
  editHref,
  hasSettingsHandler,
}: {
  readonly connection: ProviderConnection | undefined;
  readonly editHref: string;
  readonly hasSettingsHandler: boolean;
}) => {
  if (connection?.provider !== "smtp") {
    return;
  }

  const preset = getTransactionalOnlySmtpPreset(connection.smtp.host);

  if (preset === undefined) {
    return;
  }

  return {
    action: editOrSettingsAction(
      editHref,
      hasSettingsHandler,
      "Choose another provider"
    ),
    description: `${connection.name} uses ${preset.label} (${preset.host}). ${preset.transactionalOnlyReason ?? "This relay is transactional only."}`,
    id: "transactional-only-provider",
    mark: "warn",
    title: `${preset.label} is transactional only`,
  } satisfies PreflightCheck;
};

const buildSharedDomainCheck = ({
  campaign,
  editHref,
  hasSettingsHandler,
  transactionalDefault,
}: {
  readonly campaign: Campaign;
  readonly editHref: string;
  readonly hasSettingsHandler: boolean;
  readonly transactionalDefault: ProviderConnection | undefined;
}) => {
  if (transactionalDefault === undefined || campaign.from === null) {
    return;
  }

  const overlap = checkMarketingTransactionalDomainOverlap({
    campaignFromEmail: campaign.from.email,
    transactionalFromEmail: transactionalDefault.from.email,
  });

  if (overlap === null) {
    return;
  }

  const title =
    overlap.kind === "same-address"
      ? `Same From address as transactional mail (${overlap.email})`
      : `Same From domain as transactional mail (${overlap.domain})`;

  return {
    action: editOrSettingsAction(
      editHref,
      hasSettingsHandler,
      hasSettingsHandler ? "Open settings" : "Edit draft"
    ),
    description: `Your transactional default (${transactionalDefault.name}, ${transactionalDefault.from.email}) also sends from ${overlap.domain}. ${separateSubdomainPhrase(overlap.domain)} protects transactional receipts and password resets from Gmail’s Manage Subscriptions unsubscribes.`,
    id: "shared-domain",
    mark: "warn",
    title,
  } satisfies PreflightCheck;
};

const buildAbAudienceCheck = ({
  campaign,
  counted,
  editHref,
  hasSettingsHandler,
  refusal,
}: {
  readonly campaign: Campaign;
  readonly counted: number | undefined;
  readonly editHref: string;
  readonly hasSettingsHandler: boolean;
  readonly refusal: SendRefusal | undefined;
}) => {
  const minAbNeeded =
    campaign.abTest === null
      ? minimumRecipientsForAbTest(AB_TEST_DEFAULT_SAMPLE_PERCENT, 2)
      : minimumRecipientsForAbTest(
          campaign.abTest.samplePercent,
          campaign.abTest.variants.length
        );

  if (
    refusal === "ab-too-small" ||
    (campaign.abTest !== null && counted !== undefined && counted < minAbNeeded)
  ) {
    const description =
      campaign.abTest === null
        ? `An A/B test needs at least ${contacts(minAbNeeded)} (currently ${counted === undefined ? "below minimum" : contacts(counted)}).`
        : `An A/B test with a ${campaign.abTest.samplePercent}% split needs at least ${contacts(minAbNeeded)} (currently ${counted === undefined ? "below minimum" : contacts(counted)}).`;

    return {
      action: editOrSettingsAction(
        editHref,
        hasSettingsHandler,
        hasSettingsHandler ? "Open settings" : "Edit draft"
      ),
      description,
      id: "audience",
      mark: "fail",
      title: "Audience is too small for A/B testing",
    } satisfies PreflightCheck;
  }

  if (
    refusal === "ab-clicks-required" ||
    (campaign.abTest !== null &&
      campaign.abTest.winningMetric === "verified_human_ctr" &&
      !campaign.trackClicks)
  ) {
    return {
      action: editOrSettingsAction(
        editHref,
        hasSettingsHandler,
        hasSettingsHandler ? "Open settings" : "Edit draft"
      ),
      description:
        "Enable click tracking to pick an A/B winner by verified human clicks, or switch to manual winner selection.",
      id: "audience",
      mark: "fail",
      title: "Click tracking required for automatic A/B winner",
    } satisfies PreflightCheck;
  }

  return null;
};

const formatSnoozedExcludedNote = (snoozedExcluded: number | undefined) => {
  if (snoozedExcluded === undefined || snoozedExcluded <= 0) {
    return null;
  }

  return `${formatCount(snoozedExcluded)} snoozed ${snoozedExcluded === 1 ? "Contact" : "Contacts"} excluded`;
};

const buildAudienceCheck = ({
  campaign,
  count,
  counted,
  editHref,
  hasSettingsHandler,
  lists,
  refusal,
  segments,
  snoozedExcluded,
}: {
  readonly campaign: Campaign;
  readonly count: UseQueryResult<number>;
  readonly counted: number | undefined;
  readonly editHref: string;
  readonly hasSettingsHandler: boolean;
  readonly lists: readonly List[];
  readonly refusal: SendRefusal | undefined;
  readonly segments: readonly Segment[];
  readonly snoozedExcluded?: number | undefined;
}) => {
  const snoozedNote = formatSnoozedExcludedNote(snoozedExcluded);

  if (
    (campaign.listIds.length === 0 && campaign.segmentIds.length === 0) ||
    refusal === "audience"
  ) {
    return {
      action: editOrSettingsAction(
        editHref,
        hasSettingsHandler,
        "Choose audience"
      ),
      description:
        "Choose at least one list or segment in Settings before sending this campaign.",
      id: "audience",
      mark: "fail",
      title: "Choose an audience before sending",
    } satisfies PreflightCheck;
  }

  if (counted === 0 || refusal === "nobody") {
    const baseDescription = nobodyWhy(campaign, lists, segments);

    return {
      action: editOrSettingsAction(
        editHref,
        hasSettingsHandler,
        "Choose audience"
      ),
      description:
        snoozedNote === null
          ? baseDescription
          : `${baseDescription} (${snoozedNote}).`,
      id: "audience",
      mark: "fail",
      title: "No one to send to yet",
    } satisfies PreflightCheck;
  }

  const abCheck = buildAbAudienceCheck({
    campaign,
    counted,
    editHref,
    hasSettingsHandler,
    refusal,
  });

  if (abCheck !== null) {
    return abCheck;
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
    description:
      snoozedNote === null
        ? `${contacts(counted)} will receive this campaign.`
        : `${contacts(counted)} will receive this campaign (${snoozedNote}).`,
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
  hasSettingsHandler,
  lists,
}: {
  readonly campaign: Campaign;
  readonly connection: ProviderConnection | undefined;
  readonly counted: number | undefined;
  readonly editHref: string;
  readonly hasSettingsHandler: boolean;
  readonly lists: readonly List[];
}) => {
  if (
    campaign.abTest !== null ||
    campaign.sampleFirst ||
    connection === undefined ||
    !isFeedbackCapableConnection(connection)
  ) {
    return;
  }

  if (counted === undefined || counted < SAMPLE_FIRST_MIN_RECIPIENTS) {
    return;
  }

  if (!hasNewlyImportedTarget(campaign, lists)) {
    return;
  }

  return {
    action: editOrSettingsAction(
      editHref,
      hasSettingsHandler,
      hasSettingsHandler ? "Enable in Settings" : "Enable in Edit"
    ),
    description:
      "A targeted list was imported since your last send. Sending a 5% sample first protects your sender reputation.",
    id: "sample-first",
    mark: "warn",
    title: "Consider Sample-first sending",
  } satisfies PreflightCheck;
};

const buildTrialCapCheck = ({
  counted,
  isOwner,
  trialCap,
}: {
  readonly counted: number | undefined;
  readonly isOwner: boolean;
  readonly trialCap: TrialCapInfo | undefined;
}) => {
  if (
    trialCap === undefined ||
    counted === undefined ||
    counted <= trialCap.remaining
  ) {
    return;
  }

  const recipientWord = counted === 1 ? "recipient" : "recipients";
  let description = `${formatCount(counted)} ${recipientWord} exceeds your ${formatCount(trialCap.remaining)} remaining trial sends.`;

  if (trialCap.remaining === 0) {
    description = `You’ve used all ${formatCount(trialCap.allowance)} trial sends. Choose a plan to send to ${contacts(counted)}.`;
  } else if (trialCap.sentCount === 0) {
    description = `${formatCount(counted)} ${recipientWord} exceeds your ${formatCount(trialCap.remaining)}-send trial limit.`;
  }

  const canChoosePlan = isOwner && trialCap.isBillingAccountOwner;

  return {
    action: canChoosePlan
      ? { href: "/billing", label: "Choose a plan" }
      : undefined,
    description,
    id: "trial-cap",
    mark: "fail",
    ownerOnly: !canChoosePlan,
    title: "Exceeds free trial send limit",
  } satisfies PreflightCheck;
};

const buildSesSandboxCheck = ({
  campaign,
  connection,
  organization,
}: {
  readonly campaign: Campaign;
  readonly connection: ProviderConnection | undefined;
  readonly organization: Organization;
}) => {
  if (!isSesSandboxConnection(connection) || campaign.from === null) {
    return;
  }

  const { region } = connection.ses;
  const domain = domainOf(campaign.from.email);
  const snsConfigured = connection.ses.snsConfirmedAt !== null;

  return {
    actions: [
      {
        domain,
        kind: "copy-ses-template",
        label: "Copy 5-part AWS brief",
        organizationName: organization.name,
        region,
        snsConfigured,
      },
      {
        external: true,
        href: sesAccountConsoleUrl(region),
        label: "Open AWS console",
      },
    ],
    description:
      "Only verified addresses will receive this campaign until AWS grants production access.",
    id: "ses-sandbox",
    mark: "warn",
    title: "Amazon SES is in Sandbox mode",
  } satisfies PreflightCheck;
};

const CLIP_STATUS_RANK = {
  clipping: 2,
  ok: 0,
  warning: 1,
} as const;

type CampaignVariantKind = "ab" | "locale" | "single";

interface CampaignVariantContent {
  readonly html: string;
  readonly kind: CampaignVariantKind;
  readonly locale: RecipientLocale;
  readonly preheader: string | null;
  readonly variantId: string | null;
}

const formatCampaignVariantLabel = (
  kind: CampaignVariantKind,
  variantId: string | null,
  locale: RecipientLocale
) => {
  if (kind === "single" || variantId === null) {
    return null;
  }

  if (kind === "locale") {
    return `${RECIPIENT_LOCALE_INFO[locale].englishName} (${variantId})`;
  }

  return `Variant ${variantId}`;
};

const campaignVariantContents = (campaign: Campaign) => {
  if (campaign.abTest?.axis !== "content") {
    if (campaign.localeVariants.length > 0) {
      return [
        {
          html: campaign.html,
          kind: "locale" as const,
          locale: campaign.defaultLocale,
          preheader: campaign.preheader,
          variantId: campaign.defaultLocale.toUpperCase(),
        },
        ...campaign.localeVariants.map((variant) => ({
          html: variant.html,
          kind: "locale" as const,
          locale: variant.locale,
          preheader: variant.preheader,
          variantId: variant.locale.toUpperCase(),
        })),
      ] satisfies readonly CampaignVariantContent[];
    }

    return [
      {
        html: campaign.html,
        kind: "single" as const,
        locale: campaign.defaultLocale,
        preheader: campaign.preheader,
        variantId: null,
      },
    ] satisfies readonly CampaignVariantContent[];
  }

  return campaign.abTest.variants.map((variant) => ({
    html: variant.id === "A" ? campaign.html : (variant.html ?? ""),
    kind: "ab" as const,
    locale: campaign.defaultLocale,
    preheader:
      variant.id === "A" ? campaign.preheader : (variant.preheader ?? null),
    variantId: variant.id,
  })) satisfies readonly CampaignVariantContent[];
};

/** Evaluates Gmail clip size across all Campaign content variants and returns the worst case. */
export const worstVariantClipEstimate = ({
  campaign,
  organization,
  publicPagesOrigin,
}: {
  readonly campaign: Campaign;
  readonly organization: Organization;
  readonly publicPagesOrigin: string | null | undefined;
}) => {
  let worst: {
    readonly estimate: ReturnType<typeof estimateForOrganization>;
    readonly html: string;
    readonly kind: CampaignVariantKind;
    readonly locale: RecipientLocale;
    readonly preheader: string | null;
    readonly variantId: string | null;
  } | null = null;

  for (const variant of campaignVariantContents(campaign)) {
    if (variant.html.trim() === "") {
      continue;
    }

    const estimate = estimateForOrganization({
      html: variant.html,
      locale: variant.locale,
      organization,
      preheader: variant.preheader,
      publicPagesOrigin,
      targetKind: "campaign",
      trackClicks: campaign.trackClicks,
      trackOpens: campaign.trackOpens,
    });

    if (
      worst === null ||
      CLIP_STATUS_RANK[estimate.status] >
        CLIP_STATUS_RANK[worst.estimate.status] ||
      (CLIP_STATUS_RANK[estimate.status] ===
        CLIP_STATUS_RANK[worst.estimate.status] &&
        estimate.totalBytes > worst.estimate.totalBytes)
    ) {
      worst = {
        estimate,
        html: variant.html,
        kind: variant.kind,
        locale: variant.locale,
        preheader: variant.preheader,
        variantId: variant.variantId,
      };
    }
  }

  return worst;
};

const buildEditEmailAction = (
  editHref: string,
  hasEditEmailHandler: boolean
) =>
  hasEditEmailHandler
    ? ({ kind: "edit-email", label: "Edit email" } satisfies CheckAction)
    : ({ href: editHref, label: "Edit email" } satisfies CheckAction);

const buildGmailClipCheck = ({
  campaign,
  editHref,
  hasEditEmailHandler,
  organization,
  publicPagesOrigin,
}: {
  readonly campaign: Campaign;
  readonly editHref: string;
  readonly hasEditEmailHandler: boolean;
  readonly organization: Organization;
  readonly publicPagesOrigin: string | null | undefined;
}) => {
  const worst = worstVariantClipEstimate({
    campaign,
    organization,
    publicPagesOrigin,
  });

  if (worst === null || worst.estimate.status === "ok") {
    return;
  }

  const { estimate, kind, locale, variantId } = worst;
  const sizeLabel = formatClipKiB(estimate.totalBytes);
  const variantLabel = formatCampaignVariantLabel(kind, variantId, locale);
  const targetLabel = variantLabel ?? "this email";

  const trackingDetail =
    estimate.clickTrackingDeltaBytes > 0
      ? ` Click tracking across ${estimate.trackedLinkCount} ${estimate.trackedLinkCount === 1 ? "link" : "links"} adds about ${formatClipKiB(estimate.clickTrackingDeltaBytes)}.`
      : "";

  const action = buildEditEmailAction(editHref, hasEditEmailHandler);

  if (estimate.status === "clipping") {
    return {
      action,
      description: `Gmail clips messages over 102 KB and hides footers and unsubscribe links behind a “View entire message” link.${trackingDetail}`,
      id: "gmail-clip",
      mark: "warn",
      title: `Gmail will clip ${targetLabel} (~${sizeLabel})`,
    } satisfies PreflightCheck;
  }

  return {
    action,
    description: `Gmail clips messages over 102 KB and hides footers and unsubscribe links.${trackingDetail}`,
    id: "gmail-clip",
    mark: "warn",
    title:
      variantLabel === null
        ? `Approaching Gmail’s 102 KB clip limit (~${sizeLabel})`
        : `Approaching Gmail’s 102 KB clip limit on ${variantLabel} (~${sizeLabel})`,
  } satisfies PreflightCheck;
};

const buildAppleIntelligenceCheck = ({
  campaign,
  editHref,
  hasEditEmailHandler,
}: {
  readonly campaign: Campaign;
  readonly editHref: string;
  readonly hasEditEmailHandler: boolean;
}) => {
  const variantFindings: {
    readonly kind: CampaignVariantKind;
    readonly locale: RecipientLocale;
    readonly variantId: string | null;
    readonly warnings: ReturnType<typeof lintAppleIntelligenceOpening>;
  }[] = [];

  for (const variant of campaignVariantContents(campaign)) {
    const warnings = lintAppleIntelligenceOpening(variant.html);

    if (warnings.length > 0) {
      variantFindings.push({
        kind: variant.kind,
        locale: variant.locale,
        variantId: variant.variantId,
        warnings,
      });
    }
  }

  if (variantFindings.length === 0) {
    return;
  }

  const action = buildEditEmailAction(editHref, hasEditEmailHandler);

  if (variantFindings.length === 1) {
    const [only] = variantFindings;

    if (only === undefined) {
      return;
    }

    const label = formatCampaignVariantLabel(
      only.kind,
      only.variantId,
      only.locale
    );

    const prefix =
      label === null || (only.kind === "ab" && only.variantId === "A")
        ? ""
        : `${label}: `;

    if (only.warnings.length === 1) {
      const [warning] = only.warnings;

      if (warning === undefined) {
        return;
      }

      return {
        action,
        description: warning.message,
        id: "apple-intelligence",
        mark: "warn",
        title: `${prefix}${warning.title}`,
      } satisfies PreflightCheck;
    }

    return {
      action,
      description: only.warnings.map((warning) => warning.message).join(" "),
      id: "apple-intelligence",
      mark: "warn",
      title:
        label === null
          ? "Apple Mail may summarize this email poorly"
          : `Apple Mail may summarize ${label} poorly`,
    } satisfies PreflightCheck;
  }

  const description = variantFindings
    .map((item) => {
      const label =
        formatCampaignVariantLabel(item.kind, item.variantId, item.locale) ??
        "Email";

      return `${label}: ${item.warnings.map((warning) => warning.message).join(" ")}`;
    })
    .join(" ");

  const allLocale = variantFindings.every((item) => item.kind === "locale");

  return {
    action,
    description,
    id: "apple-intelligence",
    mark: "warn",
    title: allLocale
      ? "Apple Mail may summarize multiple languages poorly"
      : "Apple Mail may summarize A/B variants poorly",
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
  onEditEmail,
  onOpenSettings,
  organization,
  publicPagesOrigin,
  refusal,
  segments,
  snoozedExcluded,
  trackingDomainRequired,
  transactionalDefault,
  trialCap,
}: Omit<CampaignPreflightProps, "problem">) => {
  const canManage = hasRole(organization.role, "admin");
  const isOwner = hasRole(organization.role, "owner");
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

  const hasSettingsHandler = onOpenSettings !== undefined;
  const hasEditEmailHandler = onEditEmail !== undefined;

  checks.push(
    buildConnectionCheck({
      campaign,
      canManage,
      connection,
      connectionsCount,
      editHref,
      hasSettingsHandler,
      refusal,
    }),
    buildAddressCheck({ canManage, organization, refusal }),
    buildDomainCheck({
      campaign,
      canManage,
      domain,
      editHref,
      hasSettingsHandler,
      refusal,
      returnQuery,
    }),
    buildAudienceCheck({
      campaign,
      count,
      counted,
      editHref,
      hasSettingsHandler,
      lists,
      refusal,
      segments,
      snoozedExcluded,
    })
  );

  const trialCapCheck = buildTrialCapCheck({ counted, isOwner, trialCap });

  if (trialCapCheck !== undefined) {
    checks.push(trialCapCheck);
  }

  const spfBulkCheck = buildSpfBulkCheck({
    canManage,
    counted,
    domain,
    returnQuery,
  });

  if (spfBulkCheck !== undefined) {
    checks.push(spfBulkCheck);
  }

  const transactionalOnlyCheck = buildTransactionalOnlyProviderCheck({
    connection,
    editHref,
    hasSettingsHandler,
  });

  if (transactionalOnlyCheck !== undefined) {
    checks.push(transactionalOnlyCheck);
  }

  const sharedDomainCheck = buildSharedDomainCheck({
    campaign,
    editHref,
    hasSettingsHandler,
    transactionalDefault,
  });

  if (sharedDomainCheck !== undefined) {
    checks.push(sharedDomainCheck);
  }

  const sesSandbox = buildSesSandboxCheck({
    campaign,
    connection,
    organization,
  });

  if (sesSandbox !== undefined) {
    checks.push(sesSandbox);
  }

  const sampleRecommendation = buildSampleRecommendation({
    campaign,
    connection,
    counted,
    editHref,
    hasSettingsHandler,
    lists,
  });

  if (sampleRecommendation !== undefined) {
    checks.push(sampleRecommendation);
  }

  const gmailClip = buildGmailClipCheck({
    campaign,
    editHref,
    hasEditEmailHandler,
    organization,
    publicPagesOrigin,
  });

  if (gmailClip !== undefined) {
    checks.push(gmailClip);
  }

  const appleLint = buildAppleIntelligenceCheck({
    campaign,
    editHref,
    hasEditEmailHandler,
  });

  if (appleLint !== undefined) {
    checks.push(appleLint);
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

const CopySesTemplateButton = ({
  domain,
  label,
  organizationName,
  region,
  snsConfigured,
}: Extract<CheckAction, { readonly kind: "copy-ses-template" }>) => {
  const toasts = useConfirmationToast();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copySesRequestTemplate({
      domain,
      hasPreview: false,
      organizationName,
      region,
      snsConfigured,
      toasts,
    });

    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <Button
      className="h-9 max-sm:w-full max-sm:justify-center"
      icon={copied ? CheckIcon : CopyIcon}
      onClick={() => {
        handleCopy();
      }}
      size="base"
      type="button"
      variant="secondary"
    >
      {copied ? "Copied" : label}
    </Button>
  );
};

const PreflightActionButton = ({
  action,
  mark,
  onAddPostalAddress,
  onEditEmail,
  onOpenSettings,
  postalTriggerRef,
}: {
  readonly action: CheckAction;
  readonly mark: CheckMark;
  readonly onAddPostalAddress: () => void;
  readonly onEditEmail?: (() => void) | undefined;
  readonly onOpenSettings?: (() => void) | undefined;
  readonly postalTriggerRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  if ("kind" in action) {
    if (action.kind === "edit-email") {
      return (
        <Button
          className="h-9 max-sm:w-full max-sm:justify-center"
          onClick={() => onEditEmail?.()}
          size="base"
          type="button"
          variant={mark === "fail" ? "primary" : "secondary"}
        >
          {action.label}
        </Button>
      );
    }

    if (action.kind === "open-settings") {
      return (
        <Button
          className="h-9 max-sm:w-full max-sm:justify-center"
          onClick={() => onOpenSettings?.()}
          size="base"
          type="button"
          variant={mark === "fail" ? "primary" : "secondary"}
        >
          {action.label}
        </Button>
      );
    }

    return <CopySesTemplateButton {...action} />;
  }

  if ("href" in action) {
    if (action.external === true) {
      return (
        <LinkButton
          className="h-9 max-sm:w-full max-sm:justify-center"
          href={action.href}
          rel="noopener noreferrer"
          size="base"
          target="_blank"
          variant={mark === "fail" ? "primary" : "secondary"}
        >
          {action.label}
          <ArrowSquareOutIcon
            aria-hidden="true"
            className="size-3.5 shrink-0"
          />
          <span className="sr-only"> (opens in a new tab)</span>
        </LinkButton>
      );
    }

    return (
      <LinkButton
        className="h-9 max-sm:w-full max-sm:justify-center"
        href={action.href}
        size="base"
        variant={mark === "fail" ? "primary" : "secondary"}
      >
        {action.label}
      </LinkButton>
    );
  }

  return (
    <Button
      className="h-9 max-sm:w-full max-sm:justify-center"
      onClick={onAddPostalAddress}
      ref={postalTriggerRef}
      size="base"
      type="button"
      variant={mark === "fail" ? "primary" : "secondary"}
    >
      {action.label}
    </Button>
  );
};

const PreflightRow = ({
  check,
  onAddPostalAddress,
  onEditEmail,
  onOpenSettings,
  postalTriggerRef,
}: {
  readonly check: PreflightCheck;
  readonly onAddPostalAddress: () => void;
  readonly onEditEmail?: (() => void) | undefined;
  readonly onOpenSettings?: (() => void) | undefined;
  readonly postalTriggerRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  const tSending = useT("sending");

  const actionList =
    check.actions ?? (check.action === undefined ? [] : [check.action]);

  let trailing: React.ReactNode = null;

  if (actionList.length > 0) {
    trailing = (
      <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:flex-col max-sm:items-stretch">
        {actionList.map((action) => (
          <PreflightActionButton
            action={action}
            key={action.label}
            mark={check.mark}
            onAddPostalAddress={onAddPostalAddress}
            onEditEmail={onEditEmail}
            onOpenSettings={onOpenSettings}
            postalTriggerRef={postalTriggerRef}
          />
        ))}
      </div>
    );
  } else if (check.ownerOnly === true) {
    trailing = (
      <span className="inline-flex items-center gap-1.5 text-sm text-kumo-subtle">
        <LockSimpleIcon aria-hidden="true" className="size-4 shrink-0" />
        {tSending("campaignsPreflightAskOwner")}
      </span>
    );
  } else if (check.adminOnly === true) {
    trailing = (
      <span className="inline-flex items-center gap-1.5 text-sm text-kumo-subtle">
        <LockSimpleIcon aria-hidden="true" className="size-4 shrink-0" />
        {tSending("campaignsPreflightAskAdmin")}
      </span>
    );
  }

  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-4 py-3.5 max-sm:flex-col max-sm:items-stretch">
      <div className="flex max-w-full min-w-60 flex-1 items-start gap-3 max-sm:min-w-0">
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
        <div className="flex max-w-full shrink-0 items-center max-sm:w-full sm:pt-0.5">
          {trailing}
        </div>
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
  readonly defaultExpanded?: boolean | undefined;
  readonly domain: SendingDomain | undefined;
  readonly editHref: string;
  readonly lists: readonly List[];
  readonly onEditEmail?: (() => void) | undefined;
  readonly onOpenSettings?: (() => void) | undefined;
  readonly organization: Organization;
  readonly problem: Problem | undefined;
  readonly publicPagesOrigin?: string | null;
  readonly refusal: SendRefusal | undefined;
  readonly segments: readonly Segment[];
  readonly snoozedExcluded?: number | undefined;
  readonly trackingDomainRequired: boolean;
  readonly transactionalDefault?: ProviderConnection | undefined;
  readonly trialCap?: TrialCapInfo;
}

export const CampaignPreflight = ({
  defaultExpanded = false,
  onEditEmail,
  onOpenSettings,
  problem,
  ...rest
}: CampaignPreflightProps) => {
  const tSending = useT("sending");
  const [expanded, setExpanded] = useState(defaultExpanded);
  const postalDialog = useDialog();
  const postalTriggerRef = useRef<HTMLButtonElement | null>(null);

  if (problem === "already") {
    return null;
  }

  const passedChecksText = (count: number) =>
    count === 1
      ? tSending("campaignsPreflightCheckPassedOne")
      : tSending("campaignsPreflightCheckPassedMany", { count });

  const summaryLineText = (passedCount: number, warningCount: number) => {
    const base = passedChecksText(passedCount);

    if (warningCount === 0) {
      return base;
    }

    const notesText =
      warningCount === 1
        ? tSending("campaignsPreflightNoteOne")
        : tSending("campaignsPreflightNoteMany", { count: warningCount });

    return `${base}, ${notesText}`;
  };

  const togglePassedText = (passedCount: number, isExpanded: boolean) => {
    if (isExpanded) {
      return passedCount === 1
        ? tSending("campaignsPreflightHidePassedOne")
        : tSending("campaignsPreflightHidePassedMany", { count: passedCount });
    }

    return passedCount === 1
      ? tSending("campaignsPreflightShowPassedOne")
      : tSending("campaignsPreflightShowPassedMany", { count: passedCount });
  };

  const checks = buildPreflightChecks({ ...rest, onEditEmail, onOpenSettings });
  const handleAddPostalAddress = () => postalDialog.setOpen(true);

  const nonPassingChecks: PreflightCheck[] = [];
  const passedChecks: PreflightCheck[] = [];
  let blockers = 0;
  let warnings = 0;

  for (const check of checks) {
    if (check.mark === "fail") {
      blockers += 1;
      nonPassingChecks.push(check);
    } else if (check.mark === "warn") {
      warnings += 1;
      nonPassingChecks.push(check);
    } else {
      passedChecks.push(check);
    }
  }

  const passed = passedChecks.length;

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
    const visibleChecks = expanded ? checks : nonPassingChecks;

    return (
      <section aria-label={tSending("campaignsPreflightBeforeYouSend")}>
        <LayerCard>
          <LayerCard.Secondary className="my-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2.5 text-base">
            <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
              <PreflightMark mark="fail" />
              <span className="font-semibold text-kumo-strong">
                {tSending("campaignsPreflightBeforeYouSend")}
              </span>
              <span className="text-sm text-kumo-danger tabular-nums">
                {blockers === 1
                  ? tSending("campaignsPreflightItemToFixOne")
                  : tSending("campaignsPreflightItemToFixMany", {
                      count: blockers,
                    })}
              </span>
              {passed > 0 ? (
                <span className="text-sm text-kumo-subtle tabular-nums">
                  {passedChecksText(passed)}
                </span>
              ) : null}
            </span>
            {passed > 0 ? (
              <button
                aria-expanded={expanded}
                className="inline-flex min-h-6 cursor-pointer items-center gap-1.5 rounded-sm text-sm font-medium text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                onClick={() => setExpanded(!expanded)}
                type="button"
              >
                {togglePassedText(passed, expanded)}
                <CaretDownIcon
                  aria-hidden="true"
                  className={`size-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`}
                />
              </button>
            ) : null}
          </LayerCard.Secondary>
          <LayerCard.Primary className="p-0">
            <ul className="divide-y divide-kumo-hairline">
              {visibleChecks.map((check) => (
                <PreflightRow
                  check={check}
                  key={check.id}
                  onAddPostalAddress={handleAddPostalAddress}
                  onEditEmail={onEditEmail}
                  onOpenSettings={onOpenSettings}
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

  if (warnings > 0) {
    const visibleChecks = expanded ? checks : nonPassingChecks;

    return (
      <section aria-label={tSending("campaignsPreflightReadyToSend")}>
        <LayerCard>
          <LayerCard.Secondary className="my-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2.5 text-base">
            <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
              <PreflightMark mark="warn" />
              <span className="font-semibold text-kumo-strong">
                {tSending("campaignsPreflightReadyToSend")}
              </span>
              <span className="text-sm text-kumo-subtle tabular-nums">
                {summaryLineText(passed, warnings)}
              </span>
            </span>
            {passed > 0 ? (
              <button
                aria-expanded={expanded}
                className="inline-flex min-h-6 cursor-pointer items-center gap-1.5 rounded-sm text-sm font-medium text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                onClick={() => setExpanded(!expanded)}
                type="button"
              >
                {togglePassedText(passed, expanded)}
                <CaretDownIcon
                  aria-hidden="true"
                  className={`size-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`}
                />
              </button>
            ) : null}
          </LayerCard.Secondary>
          <LayerCard.Primary className="p-0">
            <ul className="divide-y divide-kumo-hairline">
              {visibleChecks.map((check) => (
                <PreflightRow
                  check={check}
                  key={check.id}
                  onAddPostalAddress={handleAddPostalAddress}
                  onEditEmail={onEditEmail}
                  onOpenSettings={onOpenSettings}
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

  return (
    <section aria-label={tSending("campaignsPreflightReadyToSend")}>
      <LayerCard>
        <LayerCard.Secondary className="my-0 p-0">
          <button
            aria-expanded={expanded}
            className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-left text-base focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-kumo-focus"
            onClick={() => setExpanded(!expanded)}
            type="button"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <PreflightMark mark="pass" />
              <span className="font-semibold text-kumo-strong">
                {tSending("campaignsPreflightReadyToSend")}
              </span>
              <span className="text-sm text-kumo-subtle tabular-nums">
                {summaryLineText(passed, warnings)}
              </span>
            </span>
            <CaretDownIcon
              aria-hidden="true"
              className={`size-4 shrink-0 text-kumo-subtle transition-transform duration-150 motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`}
            />
          </button>
        </LayerCard.Secondary>
        {expanded ? (
          <LayerCard.Primary className="p-0">
            <ul className="divide-y divide-kumo-hairline">
              {checks.map((check) => (
                <PreflightRow
                  check={check}
                  key={check.id}
                  onAddPostalAddress={handleAddPostalAddress}
                  onEditEmail={onEditEmail}
                  onOpenSettings={onOpenSettings}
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
