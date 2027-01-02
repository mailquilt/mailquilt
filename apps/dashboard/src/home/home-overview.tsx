import { Button, LinkButton } from "@cloudflare/kumo";
import { hasRole } from "@repo/domain";
import type {
  ApiKey,
  CampaignOverview,
  CampaignSummary,
  List,
  Organization,
  ProviderConnection,
  SendingDomain,
  TransactionalMessage,
  TransactionalMessageStatus,
} from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { Array as Arr, DateTime, Order } from "effect";
import { useRef, useState } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import {
  useContactPage,
  useLists,
  useSuppressionPage,
} from "../audience/audience-api.ts";
import type { ContactSearch } from "../audience/contacts/contact-search.ts";
import {
  formatCappedCount,
  formatCount,
  formatDay,
} from "../audience/format.ts";
import type { SuppressionSearch } from "../audience/suppressions/suppression-search.ts";
import { useAutomations } from "../automations/automations-api.ts";
import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import { formatSince, formatTime } from "../campaigns/campaign-dates.ts";
import type { CampaignSearch } from "../campaigns/campaign-search.ts";
import { CampaignBlock } from "../campaigns/campaign-status.tsx";
import {
  useCampaignOverview,
  useCampaignPage,
} from "../campaigns/campaigns-api.ts";
import {
  blockedBy,
  recordsOf,
  statusOf,
  warningsIn,
} from "../domains/dns-records.ts";
import { DomainStatusLabel } from "../domains/domain-status.tsx";
import { useSendingDomains } from "../domains/domains-api.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { EN_BASE_CATALOGS } from "../i18n/namespaces.ts";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import { PlusIcon, XIcon } from "../icons/icons.tsx";
import { useInstanceStatus } from "../instance/instance-api.ts";
import {
  SupportMailquiltStrip,
  dismissSupportPrompt,
  isSupportPromptDismissed,
  shouldShowSupportPrompt,
} from "../instance/support-mailquilt.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { LoadFailed } from "../layout/empty-state.tsx";
import {
  BANNER_SINGLE_ACTION_CLASS,
  NoticeBanner,
} from "../layout/notice-banner.tsx";
import { readOrgStorage, writeOrgStorage } from "../layout/org-storage.ts";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { useOptionalAccount } from "../layout/session-gates.tsx";
import { useApiKeys } from "../organizations/api-keys-api.ts";
import { useMembers } from "../organizations/members-api.ts";
import { PostalAddressDialog } from "../organizations/postal-address-dialog.tsx";
import { useProviderConnections } from "../providers/providers-api.ts";
import { useTransactionalPage } from "../transactional/transactional-api.ts";
import type { TransactionalSearch } from "../transactional/transactional-search.ts";

const EMPTY_CONTACT_SEARCH: ContactSearch = {};
const EMPTY_CAMPAIGN_SEARCH: CampaignSearch = {};
const EMPTY_SUPPRESSION_SEARCH: SuppressionSearch = {};
const EMPTY_TRANSACTIONAL_SEARCH: TransactionalSearch = {};

const MAX_RECENT_CAMPAIGNS = 5;
const MAX_RECENT_TRANSACTIONAL = 5;
const MAX_API_KEYS = 3;
const MAX_LISTS = 5;
const MAX_DOMAINS = 4;
const ONE_HUNDRED = 100;
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;
const THIRTY_DAYS_MS = 30 * MS_PER_DAY;

const OPTIONAL_QUERY_OPTIONS = {
  refetchOnWindowFocus: false,
  retryWhenFailed: false,
  staleTime: 30_000,
} as const;

const LIST_STATUSES = ["subscribed", "pending", "unsubscribed"] as const;

const ROW_LINK =
  "inline-flex min-h-6 items-center rounded-sm text-base font-medium break-words text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-kumo-focus";

const WHATS_NEXT_STORAGE_PREFIX = "mailquilt.home-whats-next-dismissed.";

const isWhatsNextDismissed = (organizationId: string) =>
  readOrgStorage(organizationId, WHATS_NEXT_STORAGE_PREFIX) === "1";

const dismissWhatsNext = (organizationId: string) =>
  writeOrgStorage(organizationId, WHATS_NEXT_STORAGE_PREFIX, "1");

const formatShortAgo = (
  value: DateTime.Utc,
  t: NamespaceTranslator<"homeAuth">
) => {
  const diff = Math.max(0, Date.now() - DateTime.toEpochMillis(value));

  if (diff < MS_PER_MINUTE) {
    return t("homeJustNow");
  }

  if (diff < MS_PER_HOUR) {
    return t("homeAgoMinutes", { count: Math.floor(diff / MS_PER_MINUTE) });
  }

  if (diff < MS_PER_DAY) {
    return t("homeAgoHours", { count: Math.floor(diff / MS_PER_HOUR) });
  }

  if (diff < THIRTY_DAYS_MS) {
    return t("homeAgoDays", { count: Math.floor(diff / MS_PER_DAY) });
  }

  return formatDay(value);
};

const SECTION_LINK =
  "inline-flex min-h-7 shrink-0 items-center rounded-sm text-sm font-medium text-kumo-subtle underline decoration-kumo-line underline-offset-4 hover:text-kumo-strong hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus";

const listTotalOf = (list: List) =>
  list.subscriptions.subscribed +
  list.subscriptions.pending +
  list.subscriptions.unsubscribed;

const listShare = (count: number, biggest: number) =>
  `${biggest === 0 ? 0 : (count / biggest) * ONE_HUNDRED}%`;

const deliveryRate = (sent: number, total: number) =>
  total === 0 ? "0%" : `${((sent / total) * ONE_HUNDRED).toFixed(1)}%`;

const isDeliveredCampaign = (campaign: CampaignSummary) =>
  campaign.status === "sent" ||
  campaign.status === "sending" ||
  campaign.status === "paused" ||
  campaign.status === "cancelled";

const RateSummary = ({
  connection,
}: {
  readonly connection: ProviderConnection;
}) => {
  const t = useT("homeAuth");

  if (connection.emailsPerMinute === null) {
    return <Breakable value={connection.from.email} />;
  }

  return (
    <>
      {t("homeRatePerMinute", {
        rate: formatCount(connection.emailsPerMinute),
      })}
      <Breakable value={connection.from.email} />
    </>
  );
};

const listTailOf = (
  campaign: CampaignSummary,
  listNames: ReadonlyMap<string, string>
) => {
  const firstListId = campaign.listIds.at(0);

  if (firstListId === undefined) {
    return;
  }

  const firstList = listNames.get(firstListId);

  if (firstList === undefined) {
    return;
  }

  if (campaign.listIds.length > 1) {
    return `${firstList} +${campaign.listIds.length - 1}`;
  }

  return firstList;
};

const activeStatusLabel = (
  status: CampaignSummary["status"],
  t: NamespaceTranslator<"homeAuth">
) => {
  if (status === "preparing") {
    return t("homeCampaignStatusPreparing");
  }

  if (status === "sending") {
    return t("homeCampaignStatusSending");
  }

  return status === "paused"
    ? t("homeCampaignStatusPaused")
    : t("homeCampaignStatusCancelled");
};

const campaignSubline = (
  campaign: CampaignSummary,
  providerNames: ReadonlyMap<string, string>,
  listNames: ReadonlyMap<string, string>,
  t: NamespaceTranslator<"homeAuth">
) => {
  const providerName =
    campaign.providerConnectionId === null
      ? undefined
      : providerNames.get(campaign.providerConnectionId);

  const listTail = listTailOf(campaign, listNames);

  if (campaign.status === "scheduled" && campaign.schedule !== null) {
    const day = formatDay(campaign.schedule.at);
    const time = formatTime(campaign.schedule.at);

    return listTail === undefined
      ? t("homeCampaignSublineScheduled", { day, time })
      : t("homeCampaignSublineScheduledList", { day, list: listTail, time });
  }

  if (campaign.status === "draft") {
    const day = formatDay(campaign.createdAt);

    return listTail === undefined
      ? t("homeCampaignSublineDraft", { day })
      : t("homeCampaignSublineDraftList", { day, list: listTail });
  }

  if (campaign.status === "sent" && campaign.sentAt !== null) {
    const day = formatDay(campaign.sentAt);

    return providerName === undefined
      ? t("homeCampaignSublineSent", { day })
      : t("homeCampaignSublineSentProvider", { day, provider: providerName });
  }

  const status = activeStatusLabel(campaign.status, t);

  const when =
    campaign.sendingStartedAt === null
      ? formatDay(campaign.createdAt)
      : formatSince(campaign.sendingStartedAt);

  return providerName === undefined
    ? t("homeCampaignSublineActive", { status, when })
    : t("homeCampaignSublineActiveProvider", {
        provider: providerName,
        status,
        when,
      });
};

const scheduleSummary = (
  nextScheduled: CampaignOverview["nextScheduled"],
  draftCount: number,
  t: NamespaceTranslator<"homeAuth">
) => {
  if (nextScheduled !== null) {
    return {
      detail: `${formatTime(nextScheduled.schedule.at)}, ${nextScheduled.subject}`,
      label: t("homeNextScheduledLabel"),
      value: formatDay(nextScheduled.schedule.at),
    };
  }

  return {
    detail:
      draftCount === 0
        ? t("homeDraftsDetailEmpty")
        : t("homeDraftsDetailReady"),
    label: t("homeDraftsLabel"),
    value: formatCount(draftCount),
  };
};

const domainSummary = (
  blockedCount: number,
  totalCount: number,
  readyCount: number,
  t: NamespaceTranslator<"homeAuth">
) => {
  if (blockedCount > 0) {
    return blockedCount === 1
      ? t("homeDomainNeedsFixesOne", { count: formatCount(blockedCount) })
      : t("homeDomainNeedsFixesMany", { count: formatCount(blockedCount) });
  }

  if (totalCount === 0) {
    return t("homeDomainNoneAdded");
  }

  const uncheckedCount = Math.max(0, totalCount - readyCount - blockedCount);

  if (uncheckedCount > 0) {
    return uncheckedCount === 1
      ? t("homeDomainUncheckedOne", { count: formatCount(uncheckedCount) })
      : t("homeDomainUncheckedMany", { count: formatCount(uncheckedCount) });
  }

  return t("homeDomainAllPassing");
};

const MissingProviderBanner = ({
  canManage,
}: {
  readonly canManage: boolean;
}) => {
  const t = useT("homeAuth");

  return (
    <NoticeBanner
      actions={
        canManage ? (
          <LinkButton
            className={`text-kumo-strong ${BANNER_SINGLE_ACTION_CLASS}`}
            href="/providers/new"
            size="sm"
            variant="secondary"
          >
            {t("homeConnectProvider")}
          </LinkButton>
        ) : undefined
      }
      description={
        canManage
          ? t("homeMissingProviderDescriptionManage")
          : t("homeMissingProviderDescriptionMember")
      }
      title={t("homeMissingProviderTitle")}
      variant="alert"
    />
  );
};

const MissingPostalAddressBanner = ({
  canManage,
  onAdd,
  triggerRef,
}: {
  readonly canManage: boolean;
  readonly onAdd: () => void;
  readonly triggerRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  const t = useT("homeAuth");

  return (
    <NoticeBanner
      actions={
        canManage ? (
          <Button
            className={`text-kumo-strong ${BANNER_SINGLE_ACTION_CLASS}`}
            onClick={onAdd}
            ref={triggerRef}
            size="sm"
            type="button"
            variant="secondary"
          >
            {t("homeAddPostalAddress")}
          </Button>
        ) : undefined
      }
      description={
        canManage
          ? t("homeMissingPostalDescriptionManage")
          : t("homeMissingPostalDescriptionMember")
      }
      title={t("homeMissingPostalTitle")}
      variant="alert"
    />
  );
};

const DomainAlertBanner = ({
  blocked,
  canManage,
  connections,
  domainCount,
}: {
  readonly blocked: readonly SendingDomain[];
  readonly canManage: boolean;
  readonly connections: readonly ProviderConnection[];
  readonly domainCount: number;
}) => {
  const t = useT("homeAuth");

  if (domainCount === 0) {
    return (
      <NoticeBanner
        actions={
          canManage ? (
            <LinkButton
              className={`text-kumo-strong ${BANNER_SINGLE_ACTION_CLASS}`}
              href="/domains/new"
              size="sm"
              variant="secondary"
            >
              {t("homeAddSendingDomain")}
            </LinkButton>
          ) : undefined
        }
        description={
          canManage
            ? t("homeDomainBannerNoneDescriptionManage")
            : t("homeDomainBannerNoneDescriptionMember")
        }
        title={t("homeDomainBannerNoneTitle")}
        variant="alert"
      />
    );
  }

  const first = blocked.at(0);

  if (first === undefined) {
    return null;
  }

  const single = blocked.length === 1;
  const failing = single ? blockedBy(recordsOf(first, connections)) : "";

  const title = single ? (
    <>
      <Breakable value={first.domain} />
      {t("homeDomainBannerSingleTitleSuffix")}
    </>
  ) : (
    t("homeDomainBannerManyTitle", { count: formatCount(blocked.length) })
  );

  const description = single ? (
    <>
      {t("homeDomainBannerSingleDescriptionBefore", {
        failing:
          failing === "" ? t("homeDomainBannerSingleFallbackFailing") : failing,
      })}
      <Breakable value={first.domain} />
      {t("homeDomainBannerSingleDescriptionAfter")}
    </>
  ) : (
    t("homeDomainBannerManyDescription")
  );

  return (
    <NoticeBanner
      actions={
        <LinkButton
          className={`text-kumo-strong ${BANNER_SINGLE_ACTION_CLASS}`}
          href={single ? `/domains/${first.id}` : "/domains"}
          size="sm"
          variant="secondary"
        >
          {t("homeFixDnsRecords")}
        </LinkButton>
      }
      description={description}
      title={title}
      variant="alert"
    />
  );
};

const KpiCell = ({
  detail,
  detailTone = "subtle",
  label,
  value,
}: {
  readonly detail: string;
  readonly detailTone?: "danger" | "subtle";
  readonly label: string;
  readonly value: string;
}) => (
  <div className="mq-ledger-cell">
    <span className="text-sm font-medium text-kumo-subtle">{label}</span>
    <span className="font-display text-display font-semibold break-words text-kumo-strong tabular-nums max-sm:text-2xl max-sm:leading-tight">
      {value}
    </span>
    <span
      className={`text-sm leading-snug break-words ${detailTone === "danger" ? "font-medium text-kumo-danger" : "text-kumo-subtle"}`}
    >
      {detail}
    </span>
  </div>
);

const CampaignRowRight = ({
  campaign,
}: {
  readonly campaign: CampaignSummary;
}) => {
  const t = useT("homeAuth");

  if (campaign.status === "draft") {
    return (
      <LinkButton
        href={`/campaigns/${campaign.id}`}
        size="sm"
        variant="secondary"
      >
        {t("homeOpenDraft")}
      </LinkButton>
    );
  }

  if (campaign.status === "preparing") {
    return (
      <div className="shrink-0 text-right tabular-nums">
        <p className="text-base text-kumo-subtle">
          {campaign.recipients.total > 0
            ? formatCount(campaign.recipients.total)
            : t("homeCampaignRowPreparing")}
        </p>
        {campaign.recipients.total > 0 ? (
          <p className="text-sm text-kumo-subtle">
            {t("homeCampaignRowPrepared")}
          </p>
        ) : null}
      </div>
    );
  }

  if (isDeliveredCampaign(campaign)) {
    return (
      <div className="shrink-0 text-right tabular-nums">
        <p className="text-base text-kumo-subtle">
          {formatCount(campaign.recipients.sent)} /{" "}
          {formatCount(campaign.recipients.total)}
        </p>
        <p className="text-sm text-kumo-subtle">
          {t("homeCampaignRowSentRate", {
            rate: deliveryRate(
              campaign.recipients.sent,
              campaign.recipients.total
            ),
          })}
        </p>
      </div>
    );
  }

  if (campaign.schedule === null) {
    return null;
  }

  return (
    <div className="shrink-0 text-right tabular-nums">
      <p className="text-base text-kumo-subtle">
        {formatDay(campaign.schedule.at)}
      </p>
      <p className="text-sm text-kumo-subtle">
        {formatTime(campaign.schedule.at)}
      </p>
    </div>
  );
};

const RecentCampaignRow = ({
  campaign,
  listNames,
  providerNames,
}: {
  readonly campaign: CampaignSummary;
  readonly listNames: ReadonlyMap<string, string>;
  readonly providerNames: ReadonlyMap<string, string>;
}) => {
  const t = useT("homeAuth");
  const subline = campaignSubline(campaign, providerNames, listNames, t);

  return (
    <li className="flex items-center justify-between gap-4 border-b border-kumo-hairline py-3.5 last:border-b-0 max-sm:flex-wrap max-sm:gap-2.5">
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <span className="flex h-lh shrink-0 items-center">
          <CampaignBlock status={campaign.status} />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <Link
            className={ROW_LINK}
            params={{ campaignId: campaign.id }}
            to="/campaigns/$campaignId"
          >
            {campaign.subject}
          </Link>
          <span className="text-sm leading-snug break-words text-kumo-subtle">
            {subline}
          </span>
        </div>
      </div>

      <CampaignRowRight campaign={campaign} />
    </li>
  );
};

const ListMakeUp = ({
  biggest,
  list,
}: {
  readonly biggest: number;
  readonly list: List;
}) => {
  if (listTotalOf(list) === 0) {
    return null;
  }

  return (
    <span aria-hidden="true" className="mq-makeup">
      {LIST_STATUSES.map((status) =>
        list.subscriptions[status] === 0 ? null : (
          <i
            data-status={status}
            key={status}
            // SAFETY: CSS custom property used by .mq-makeup in styles.css.
            style={
              {
                "--mq-share": listShare(list.subscriptions[status], biggest),
              } as React.CSSProperties
            }
          />
        )
      )}
    </span>
  );
};

const ListsSection = ({ lists }: { readonly lists: readonly List[] }) => {
  const t = useT("homeAuth");

  const sorted = Arr.sort(
    lists,
    Order.mapInput(Order.Number, (list: List) => -list.subscriptions.subscribed)
  ).slice(0, MAX_LISTS);

  const biggest = Math.max(0, ...sorted.map(listTotalOf));

  return (
    <section aria-labelledby="home-lists-heading" className="min-w-0">
      <div className="flex items-baseline justify-between gap-4 pb-3">
        <h2
          className="font-display text-display-xs font-semibold text-kumo-strong"
          id="home-lists-heading"
        >
          {t("homeListsHeading")}
        </h2>
        <Link className={SECTION_LINK} to="/lists">
          {t("homeManageLink")}
        </Link>
      </div>
      {sorted.length === 0 ? (
        <p className="border-t border-kumo-hairline py-5 text-base text-kumo-subtle">
          {t("homeListsEmpty")}
        </p>
      ) : (
        <ul className="border-t border-kumo-hairline">
          {sorted.map((list) => (
            <li
              className="flex flex-col gap-2 border-b border-kumo-hairline py-3.5 last:border-b-0"
              key={list.id}
            >
              <div className="flex items-baseline justify-between gap-3">
                <Link
                  className="inline-flex min-h-6 min-w-0 items-center truncate rounded-sm text-base font-medium text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-kumo-focus"
                  params={{ listId: list.id }}
                  to="/lists/$listId"
                >
                  {list.name}
                </Link>
                <span className="shrink-0 text-sm text-kumo-subtle tabular-nums">
                  {formatCount(list.subscriptions.subscribed)}
                </span>
              </div>
              <ListMakeUp biggest={biggest} list={list} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

const DefaultProviderChips = ({
  connection,
}: {
  readonly connection: ProviderConnection;
}) => {
  const t = useT("homeAuth");

  if (connection.defaultForCampaigns && connection.defaultForTransactional) {
    return (
      <div className="flex max-w-full min-w-0 flex-wrap justify-start gap-1.5 sm:justify-end">
        <SquareChip tone="strong">{t("homeDefaultChip")}</SquareChip>
      </div>
    );
  }

  if (!connection.defaultForCampaigns && !connection.defaultForTransactional) {
    return null;
  }

  return (
    <div className="flex max-w-full min-w-0 flex-wrap justify-start gap-1.5 sm:justify-end">
      {connection.defaultForCampaigns ? (
        <SquareChip tone="strong">{t("homeDefaultChipCampaigns")}</SquareChip>
      ) : null}
      {connection.defaultForTransactional ? (
        <SquareChip>{t("homeDefaultChipTransactional")}</SquareChip>
      ) : null}
    </div>
  );
};

const SendingSetupSection = ({
  connections,
  domains,
  preferTransactional = false,
}: {
  readonly connections: readonly ProviderConnection[];
  readonly domains: readonly SendingDomain[];
  readonly preferTransactional?: boolean;
}) => {
  const t = useT("homeAuth");

  const defaultProvider = preferTransactional
    ? (connections.find((connection) => connection.defaultForTransactional) ??
      connections.find((connection) => connection.defaultForCampaigns) ??
      connections.at(0))
    : (connections.find((connection) => connection.defaultForCampaigns) ??
      connections.at(0));

  const visibleDomains = domains.slice(0, MAX_DOMAINS);

  return (
    <section aria-labelledby="home-sending-setup-heading" className="min-w-0">
      <div className="flex items-baseline justify-between gap-4 pb-3">
        <h2
          className="font-display text-display-xs font-semibold text-kumo-strong"
          id="home-sending-setup-heading"
        >
          {t("homeSendingSetupHeading")}
        </h2>
        <Link className={SECTION_LINK} to="/domains">
          {t("homeDomainsLink")}
        </Link>
      </div>
      {defaultProvider === undefined && visibleDomains.length === 0 ? (
        <p className="border-t border-kumo-hairline py-5 text-base text-kumo-subtle">
          {t("homeSendingSetupEmpty")}
        </p>
      ) : (
        <ul className="border-t border-kumo-hairline">
          {defaultProvider === undefined ? null : (
            <li className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 border-b border-kumo-hairline py-3.5 last:border-b-0">
              <div className="flex min-w-0 flex-col gap-0.5">
                <Link className={ROW_LINK} to="/providers">
                  {defaultProvider.name}
                </Link>
                <span className="text-sm break-words text-kumo-subtle">
                  <RateSummary connection={defaultProvider} />
                </span>
              </div>
              <DefaultProviderChips connection={defaultProvider} />
            </li>
          )}

          {visibleDomains.map((domain) => {
            const status = statusOf(domain);
            const warnings = warningsIn(recordsOf(domain, connections));

            return (
              <li
                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-kumo-hairline py-3.5 last:border-b-0"
                key={domain.id}
              >
                <Link
                  className={ROW_LINK}
                  params={{ sendingDomainId: domain.id }}
                  to="/domains/$sendingDomainId"
                >
                  <Breakable value={domain.domain} />
                </Link>
                <span className="shrink-0">
                  <DomainStatusLabel status={status} warnings={warnings} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};

interface WhatsNextItem {
  readonly description: string;
  readonly id: string;
  readonly search?: { readonly tab: "members" };
  readonly title: string;
  readonly to: "/automations" | "/settings" | "/settings/tracking-domain";
}

const whatsNextGridClass = (count: number) => {
  if (count === 1) {
    return "grid-cols-1";
  }

  if (count === 2) {
    return "grid-cols-1 sm:grid-cols-2 sm:divide-x sm:divide-y-0";
  }

  return "grid-cols-1 md:grid-cols-3 md:divide-x md:divide-y-0";
};

const WhatsNextStrip = ({
  items,
  onDismiss,
}: {
  readonly items: readonly WhatsNextItem[];
  readonly onDismiss: () => void;
}) => {
  const t = useT("homeAuth");

  if (items.length === 0) {
    return null;
  }

  return (
    <section
      aria-labelledby="home-whats-next-heading"
      className="overflow-hidden rounded-lg border border-kumo-hairline bg-kumo-recessed"
    >
      <div className="flex items-start justify-between gap-3 px-5 py-3.5 max-sm:px-4 sm:items-center">
        <div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2.5">
          <h2
            className="text-sm font-semibold text-kumo-strong"
            id="home-whats-next-heading"
          >
            {t("homeWhatsNextHeading")}
          </h2>
          <p className="text-sm text-kumo-subtle">
            {t("homeWhatsNextSubheading")}
          </p>
        </div>
        <Button
          aria-label={t("homeWhatsNextDismissAria")}
          className="size-8 shrink-0 justify-center px-0 max-sm:size-10"
          onClick={onDismiss}
          size="xs"
          type="button"
          variant="ghost"
        >
          <XIcon aria-hidden="true" className="size-4" />
        </Button>
      </div>
      <div
        className={`grid divide-y divide-kumo-hairline border-t border-kumo-hairline ${whatsNextGridClass(items.length)}`}
      >
        {items.map((item) => (
          <Link
            className="group flex min-h-11 min-w-0 items-start gap-2.5 px-5 py-3.5 hover:bg-kumo-base focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-kumo-focus max-sm:px-4"
            key={item.id}
            search={item.search}
            to={item.to}
          >
            <span className="flex h-lh shrink-0 items-center text-sm">
              <QuiltStatusBlock tone="slot" />
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm font-semibold text-kumo-strong group-hover:underline">
                {item.title}
              </span>
              <span className="text-sm leading-snug text-kumo-subtle">
                {item.description}
              </span>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
};

interface TransactionalStatusMeta {
  readonly isError: boolean;
  readonly label: string;
  readonly pulse?: boolean;
  readonly tone: "accent" | "danger" | "grey" | "ink" | "slot" | "slot-warn";
}

type TransactionalStatusLabelKey =
  | "homeTransactionalStatusBounced"
  | "homeTransactionalStatusCancelled"
  | "homeTransactionalStatusDelivered"
  | "homeTransactionalStatusFailed"
  | "homeTransactionalStatusQueued"
  | "homeTransactionalStatusSandbox"
  | "homeTransactionalStatusScheduled"
  | "homeTransactionalStatusSending";

const TRANSACTIONAL_STATUS_CONFIG: Record<
  TransactionalMessageStatus,
  {
    readonly isError: boolean;
    readonly labelKey: TransactionalStatusLabelKey;
    readonly pulse?: boolean;
    readonly tone: "accent" | "danger" | "grey" | "ink" | "slot" | "slot-warn";
  }
> = {
  cancelled: {
    isError: false,
    labelKey: "homeTransactionalStatusCancelled",
    tone: "grey",
  },
  failed: {
    isError: true,
    labelKey: "homeTransactionalStatusFailed",
    tone: "danger",
  },
  queued: {
    isError: false,
    labelKey: "homeTransactionalStatusQueued",
    tone: "slot",
  },
  sandbox: {
    isError: false,
    labelKey: "homeTransactionalStatusSandbox",
    tone: "grey",
  },
  scheduled: {
    isError: false,
    labelKey: "homeTransactionalStatusScheduled",
    tone: "slot-warn",
  },
  sending: {
    isError: false,
    labelKey: "homeTransactionalStatusSending",
    pulse: true,
    tone: "accent",
  },
  sent: {
    isError: false,
    labelKey: "homeTransactionalStatusDelivered",
    tone: "ink",
  },
};

export const transactionalStatusMeta = (
  message: Pick<TransactionalMessage, "hardBouncedAt" | "status">,
  t?: NamespaceTranslator<"homeAuth">
) => {
  const resolve = (key: TransactionalStatusLabelKey) =>
    t ? t(key) : EN_BASE_CATALOGS.homeAuth[key];

  if (message.hardBouncedAt !== null) {
    return {
      isError: true,
      label: resolve("homeTransactionalStatusBounced"),
      tone: "danger",
    } satisfies TransactionalStatusMeta;
  }

  const config = TRANSACTIONAL_STATUS_CONFIG[message.status];

  if (config.pulse === undefined) {
    return {
      isError: config.isError,
      label: resolve(config.labelKey),
      tone: config.tone,
    } satisfies TransactionalStatusMeta;
  }

  return {
    isError: config.isError,
    label: resolve(config.labelKey),
    pulse: config.pulse,
    tone: config.tone,
  } satisfies TransactionalStatusMeta;
};

const transactionalTimestampLabel = (
  message: TransactionalMessage,
  t: NamespaceTranslator<"homeAuth">
) => {
  if (message.status === "scheduled" && message.scheduledFor !== null) {
    return t("homeTransactionalScheduledAt", {
      day: formatDay(message.scheduledFor),
      time: formatTime(message.scheduledFor),
    });
  }

  if (message.status === "cancelled") {
    return formatShortAgo(message.cancelledAt ?? message.createdAt, t);
  }

  if (message.status === "sandbox") {
    return formatShortAgo(message.createdAt, t);
  }

  return formatShortAgo(
    message.failedAt ?? message.sentAt ?? message.createdAt,
    t
  );
};

const RecentTransactionalRow = ({
  message,
}: {
  readonly message: TransactionalMessage;
}) => {
  const t = useT("homeAuth");
  const status = transactionalStatusMeta(message, t);
  const timestampLabel = transactionalTimestampLabel(message, t);

  return (
    <li className="flex items-center justify-between gap-4 border-b border-kumo-hairline py-3.5 last:border-b-0 max-sm:flex-wrap max-sm:gap-2.5">
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <span className="flex h-lh shrink-0 items-center">
          <QuiltStatusBlock pulse={status.pulse} tone={status.tone} />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <Link
            className={ROW_LINK}
            search={{ messageId: message.id }}
            to="/transactional"
          >
            {message.subject}
          </Link>
          <span className="text-sm leading-snug break-words text-kumo-subtle">
            <Breakable value={message.to} />
          </span>
        </div>
      </div>

      <div className="shrink-0 text-right tabular-nums">
        <p
          className={`text-sm font-medium ${status.isError ? "text-kumo-danger" : "text-kumo-strong"}`}
        >
          {status.label}
        </p>
        <p className="text-sm text-kumo-subtle">{timestampLabel}</p>
      </div>
    </li>
  );
};

const ApiAccessSection = ({
  apiKeys,
  failed,
}: {
  readonly apiKeys: readonly ApiKey[] | undefined;
  readonly failed: boolean;
}) => {
  const t = useT("homeAuth");
  const activeKeys = (apiKeys ?? []).filter((key) => key.revokedAt === null);
  const shown = activeKeys.slice(0, MAX_API_KEYS);

  if (failed || apiKeys === undefined) {
    if (!failed) {
      return null;
    }

    return (
      <section aria-labelledby="home-api-access-heading" className="min-w-0">
        <div className="flex items-baseline justify-between gap-4 pb-3">
          <h2
            className="font-display text-display-xs font-semibold text-kumo-strong"
            id="home-api-access-heading"
          >
            {t("homeApiAccessHeading")}
          </h2>
          <Link
            className={SECTION_LINK}
            search={{ tab: "api-keys" }}
            to="/settings"
          >
            {t("homeManageLink")}
          </Link>
        </div>
        <p className="border-t border-kumo-hairline py-5 text-sm text-kumo-subtle">
          {t("homeApiKeysLoadFailed")}
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby="home-api-access-heading" className="min-w-0">
      <div className="flex items-baseline justify-between gap-4 pb-3">
        <h2
          className="font-display text-display-xs font-semibold text-kumo-strong"
          id="home-api-access-heading"
        >
          {t("homeApiAccessHeading")}
        </h2>
        <Link
          className={SECTION_LINK}
          search={{ tab: "api-keys" }}
          to="/settings"
        >
          {t("homeManageLink")}
        </Link>
      </div>
      {activeKeys.length === 0 ? (
        <div className="border-t border-kumo-hairline py-5">
          <p className="text-sm text-kumo-subtle">{t("homeApiKeysNone")}</p>
          <Link
            className="mt-2 inline-flex min-h-6 items-center text-sm font-medium text-kumo-strong underline underline-offset-3 focus-visible:outline-2 focus-visible:outline-kumo-focus"
            search={{ tab: "api-keys" }}
            to="/settings"
          >
            {t("homeCreateApiKey")}
          </Link>
        </div>
      ) : (
        <div className="border-t border-kumo-hairline">
          <p className="pt-3 text-sm text-kumo-subtle">
            {activeKeys.length === 1
              ? t("homeActiveKeyOne", { count: formatCount(activeKeys.length) })
              : t("homeActiveKeyMany", {
                  count: formatCount(activeKeys.length),
                })}
          </p>
          <ul>
            {shown.map((apiKey) => (
              <li
                className="flex flex-col gap-0.5 border-b border-kumo-hairline py-3 last:border-b-0"
                key={apiKey.id}
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate text-base font-medium text-kumo-strong">
                    {apiKey.name}
                  </span>
                  <span className="shrink-0 text-sm text-kumo-subtle tabular-nums">
                    {apiKey.lastUsedAt === null
                      ? t("homeKeyNeverUsed")
                      : t("homeKeyUsedAgo", {
                          when: formatShortAgo(apiKey.lastUsedAt, t),
                        })}
                  </span>
                </div>
                <span className="mq-inline-mono text-xs text-kumo-subtle">
                  {apiKey.prefix}…
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};

const transactionalStatsOf = (
  messages: readonly TransactionalMessage[],
  hasMorePages: boolean
) => {
  const cutoff = Date.now() - THIRTY_DAYS_MS;
  let sent30d = 0;
  let failed30d = 0;

  for (const message of messages) {
    if (DateTime.toEpochMillis(message.createdAt) < cutoff) {
      continue;
    }

    if (message.hardBouncedAt !== null || message.status === "failed") {
      failed30d += 1;
    } else if (message.status === "sent") {
      sent30d += 1;
    }
  }

  return {
    failed30d,
    hasMorePages,
    sent30d,
    settled30d: sent30d + failed30d,
  };
};

const EMPTY_DELIVERED = {
  campaigns: 0,
  sent: 0,
  total: 0,
} as const;

const deliveredDetailOf = (
  delivered: CampaignOverview["delivered"],
  t: NamespaceTranslator<"homeAuth">
) => {
  if (delivered.campaigns === 0) {
    return t("homeNoSendsYet");
  }

  const campaigns =
    delivered.campaigns === 1
      ? t("homeCampaignCountOne", { count: formatCount(delivered.campaigns) })
      : t("homeCampaignCountMany", { count: formatCount(delivered.campaigns) });

  return t("homeDeliveredAcross", {
    campaigns,
    rate: deliveryRate(delivered.sent, delivered.total),
  });
};

const audienceDetailOf = (
  listCount: number,
  suppressedTotal: number,
  t: NamespaceTranslator<"homeAuth">,
  suppressedTotalCapped = false
) => {
  const lists =
    listCount === 1
      ? t("homeListCountOne", { count: formatCount(listCount) })
      : t("homeListCountMany", { count: formatCount(listCount) });

  return suppressedTotal > 0
    ? t("homeAudienceWithSuppressed", {
        lists,
        suppressed: formatCappedCount(suppressedTotal, suppressedTotalCapped),
      })
    : lists;
};

const domainHealthOf = (domains: readonly SendingDomain[]) => {
  const blocked: SendingDomain[] = [];
  let readyCount = 0;

  for (const domain of domains) {
    const status = statusOf(domain);

    if (status === "blocked") {
      blocked.push(domain);
    } else if (status === "ready" || status === "warning") {
      readyCount += 1;
    }
  }

  return { blocked, readyCount };
};

const isWaitingForQuery = (query: {
  readonly errorUpdatedAt: number;
  readonly isPending: boolean;
  readonly isPlaceholderData: boolean;
}) =>
  loadingFirstTime(query) ||
  (query.isPlaceholderData && query.errorUpdatedAt === 0);

const retryErroredQueries = (
  queries: readonly {
    readonly isError: boolean;
    readonly refetch: () => Promise<object>;
  }[]
) => {
  for (const query of queries) {
    if (query.isError) {
      void query.refetch();
    }
  }
};

const overviewDataOf = ({
  campaignOverview,
  campaigns,
  connections,
  contactsTotal,
  contactsTotalCapped,
  domains,
  lists,
  suppressedTotal,
  suppressedTotalCapped,
  t,
}: {
  readonly campaignOverview: CampaignOverview | undefined;
  readonly campaigns:
    | {
        readonly campaigns: readonly CampaignSummary[];
        readonly total: number;
        readonly totalCapped?: boolean | undefined;
      }
    | undefined;
  readonly connections: readonly ProviderConnection[];
  readonly contactsTotal: number;
  readonly contactsTotalCapped: boolean;
  readonly domains: readonly SendingDomain[];
  readonly lists: readonly List[];
  readonly suppressedTotal: number;
  readonly suppressedTotalCapped: boolean;
  readonly t: NamespaceTranslator<"homeAuth">;
}) => {
  const campaignList = campaigns?.campaigns ?? [];

  const campaignTotal =
    campaignOverview?.total ?? campaigns?.total ?? campaignList.length;

  const campaignTotalCapped =
    campaignOverview === undefined && campaigns?.totalCapped === true;

  const delivered = campaignOverview?.delivered ?? EMPTY_DELIVERED;
  const nextScheduled = campaignOverview?.nextScheduled ?? null;
  const draftCount = campaignOverview?.drafts ?? 0;
  const { blocked: blockedDomains, readyCount } = domainHealthOf(domains);

  return {
    audienceDetail: audienceDetailOf(
      lists.length,
      suppressedTotal,
      t,
      suppressedTotalCapped
    ),
    blockedDomains,
    campaignTotal,
    campaignTotalCapped,
    connections,
    contactTotal: contactsTotal,
    contactTotalCapped: contactsTotalCapped,
    delivered,
    deliveredDetail: deliveredDetailOf(delivered, t),
    domainDetail: domainSummary(
      blockedDomains.length,
      domains.length,
      readyCount,
      t
    ),
    domains,
    listNames: new Map(lists.map((list) => [list.id, list.name])),
    lists,
    providerNames: new Map(
      connections.map((connection) => [connection.id, connection.name])
    ),
    readyCount,
    recentCampaigns: campaignList.slice(0, MAX_RECENT_CAMPAIGNS),
    schedule: scheduleSummary(nextScheduled, draftCount, t),
  };
};

const whatsNextItemsFor = ({
  automations,
  canManage,
  members,
  organization,
  t,
}: {
  readonly automations: readonly object[] | undefined;
  readonly canManage: boolean;
  readonly members: readonly object[] | undefined;
  readonly organization: Organization;
  readonly t: NamespaceTranslator<"homeAuth">;
}) => {
  const items: WhatsNextItem[] = [];

  if (automations !== undefined && automations.length === 0) {
    items.push({
      description: t("homeWhatsNextAutomationsDesc"),
      id: "automations",
      title: t("homeWhatsNextAutomationsTitle"),
      to: "/automations",
    });
  }

  if (organization.trackingDomain === null && canManage) {
    items.push({
      description: t("homeWhatsNextTrackingDesc"),
      id: "tracking-domain",
      title: t("homeWhatsNextTrackingTitle"),
      to: "/settings/tracking-domain",
    });
  }

  if (
    organization.role === "owner" &&
    members !== undefined &&
    members.length <= 1
  ) {
    items.push({
      description: t("homeWhatsNextMembersDesc"),
      id: "members",
      search: { tab: "members" },
      title: t("homeWhatsNextMembersTitle"),
      to: "/settings",
    });
  }

  return items;
};

const useSupportPrompt = ({
  focusRef,
  hasDeliveredEmail,
  hosted,
  instanceAdmin,
  whatsNextActive,
  whatsNextPending,
}: {
  readonly focusRef: React.RefObject<HTMLHeadingElement | null>;
  readonly hasDeliveredEmail: boolean;
  readonly hosted: boolean | undefined;
  readonly instanceAdmin: boolean;
  readonly whatsNextActive: boolean;
  readonly whatsNextPending: boolean;
}) => {
  const [dismissed, setDismissed] = useState(isSupportPromptDismissed);

  const visible = shouldShowSupportPrompt({
    dismissed: dismissed || isSupportPromptDismissed(),
    hasDeliveredEmail,
    hosted,
    instanceAdmin,
    whatsNextActive,
    whatsNextPending,
  });

  const handleDismiss = () => {
    dismissSupportPrompt();
    setDismissed(true);
    focusRef.current?.focus();
  };

  return { handleDismiss, visible };
};

const TransactionalHomeOverview = ({
  apiKeys,
  apiKeysFailed,
  blockedDomains,
  canManage,
  connections,
  domainDetail,
  domains,
  hosted,
  instanceAdmin,
  organization,
  readyCount,
  transactionalPage,
}: {
  readonly apiKeys: readonly ApiKey[] | undefined;
  readonly apiKeysFailed: boolean;
  readonly blockedDomains: readonly SendingDomain[];
  readonly canManage: boolean;
  readonly connections: readonly ProviderConnection[];
  readonly domainDetail: string;
  readonly domains: readonly SendingDomain[];
  readonly hosted: boolean | undefined;
  readonly instanceAdmin: boolean;
  readonly organization: Organization;
  readonly readyCount: number;
  readonly transactionalPage:
    | {
        readonly messages: readonly TransactionalMessage[];
        readonly next: string | null;
      }
    | undefined;
}) => {
  const t = useT("homeAuth");
  const recentTransactionalHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const txMessages = transactionalPage?.messages ?? [];

  const txStats = transactionalStatsOf(
    txMessages,
    transactionalPage?.next !== null && transactionalPage?.next !== undefined
  );

  const recentTransactional = txMessages.slice(0, MAX_RECENT_TRANSACTIONAL);

  const supportPrompt = useSupportPrompt({
    focusRef: recentTransactionalHeadingRef,
    hasDeliveredEmail: txMessages.some(
      (message) => message.status === "sent" && message.hardBouncedAt === null
    ),
    hosted,
    instanceAdmin,
    whatsNextActive: false,
    whatsNextPending: false,
  });

  const deliveryRateValue =
    txStats.settled30d === 0
      ? "—"
      : deliveryRate(txStats.sent30d, txStats.settled30d);

  const sliceDetail = txStats.hasMorePages ? t("homeLatest50In30d") : null;

  return (
    <PageFrame>
      <PageHeader
        actions={
          <>
            {canManage ? (
              <LinkButton href="/settings?tab=api-keys" variant="secondary">
                {t("homeApiKeysButton")}
              </LinkButton>
            ) : null}
            <LinkButton href="/transactional" variant="primary">
              {t("homeSendTestEmail")}
            </LinkButton>
          </>
        }
        description={t("homeDescriptionTransactional")}
        title={organization.name}
        titleDetail={t("homeOverviewTitleDetail")}
      />

      <div className="flex flex-col gap-6">
        {connections.length === 0 ? (
          <MissingProviderBanner canManage={canManage} />
        ) : null}
        <DomainAlertBanner
          blocked={blockedDomains}
          canManage={canManage}
          connections={connections}
          domainCount={domains.length}
        />

        <div className="mq-ledger-open">
          <KpiCell
            detail={sliceDetail ?? t("homeViaHttpApi")}
            label={
              txStats.hasMorePages
                ? t("homeSentRecentLabel")
                : t("homeSent30dLabel")
            }
            value={formatCount(txStats.sent30d)}
          />
          <KpiCell
            detail={sliceDetail ?? t("homeLast30Days")}
            label={t("homeDeliveryRateLabel")}
            value={deliveryRateValue}
          />
          <KpiCell
            detail={sliceDetail ?? t("homeFailedDetail")}
            label={t("homeFailedLabel")}
            value={formatCount(txStats.failed30d)}
          />
          <KpiCell
            detail={domainDetail}
            detailTone={blockedDomains.length > 0 ? "danger" : "subtle"}
            label={t("homeSendingDomainsLabel")}
            value={`${formatCount(readyCount)} / ${formatCount(domains.length)}`}
          />
        </div>

        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] lg:gap-11">
          <section
            aria-labelledby="home-recent-transactional-heading"
            className="min-w-0"
          >
            <div className="flex items-baseline justify-between gap-4 pb-3">
              <h2
                className="font-display text-display-xs font-semibold text-kumo-strong outline-none"
                id="home-recent-transactional-heading"
                ref={recentTransactionalHeadingRef}
                tabIndex={-1}
              >
                {t("homeRecentTransactionalHeading")}
              </h2>
              <Link className={SECTION_LINK} to="/transactional">
                {t("homeViewAllMessages")}
              </Link>
            </div>
            {recentTransactional.length === 0 ? (
              <p className="border-t border-kumo-hairline py-6 text-base text-kumo-subtle">
                {t("homeNoTransactionalYet")}
              </p>
            ) : (
              <ul className="border-t border-kumo-hairline">
                {recentTransactional.map((message) => (
                  <RecentTransactionalRow key={message.id} message={message} />
                ))}
              </ul>
            )}
          </section>

          <div className="flex min-w-0 flex-col gap-8">
            {canManage ? (
              <ApiAccessSection apiKeys={apiKeys} failed={apiKeysFailed} />
            ) : null}
            <SendingSetupSection
              connections={connections}
              domains={domains}
              preferTransactional
            />
          </div>
        </div>

        {supportPrompt.visible ? (
          <SupportMailquiltStrip onDismiss={supportPrompt.handleDismiss} />
        ) : null}
      </div>
    </PageFrame>
  );
};

const CampaignHomeOverview = ({
  automations,
  canManage,
  data,
  hosted,
  instanceAdmin,
  members,
  organization,
  showPostalBanner,
  whatsNextPending,
}: {
  readonly automations: readonly object[] | undefined;
  readonly canManage: boolean;
  readonly data: ReturnType<typeof overviewDataOf>;
  readonly hosted: boolean | undefined;
  readonly instanceAdmin: boolean;
  readonly members: readonly object[] | undefined;
  readonly organization: Organization;
  readonly showPostalBanner: boolean;
  readonly whatsNextPending: boolean;
}) => {
  const t = useT("homeAuth");
  const postalDialog = useDialog();
  const postalTriggerRef = useRef<HTMLButtonElement | null>(null);
  const recentCampaignsHeadingRef = useRef<HTMLHeadingElement | null>(null);

  const [dismissedWhatsNextFor, setDismissedWhatsNextFor] = useState<
    ReadonlySet<string>
  >(() =>
    isWhatsNextDismissed(organization.id)
      ? new Set([organization.id])
      : new Set()
  );

  const whatsNextItems = whatsNextItemsFor({
    automations,
    canManage,
    members,
    organization,
    t,
  });

  const showWhatsNext =
    !dismissedWhatsNextFor.has(organization.id) &&
    !isWhatsNextDismissed(organization.id) &&
    whatsNextItems.length > 0;

  const supportPrompt = useSupportPrompt({
    focusRef: recentCampaignsHeadingRef,
    hasDeliveredEmail: data.delivered.sent > 0,
    hosted,
    instanceAdmin,
    whatsNextActive: showWhatsNext,
    whatsNextPending,
  });

  const handleDismissWhatsNext = () => {
    dismissWhatsNext(organization.id);
    setDismissedWhatsNextFor((current) => {
      const next = new Set(current);
      next.add(organization.id);

      return next;
    });
    recentCampaignsHeadingRef.current?.focus();
  };

  return (
    <PageFrame>
      <PageHeader
        actions={
          <>
            <LinkButton href="/contacts/import" variant="secondary">
              {t("homeImportCsv")}
            </LinkButton>
            <LinkButton href="/campaigns/new" icon={PlusIcon} variant="primary">
              {t("homeNewCampaign")}
            </LinkButton>
          </>
        }
        description={t("homeCampaignDescription")}
        title={organization.name}
        titleDetail={t("homeOverviewTitleDetail")}
      />

      <div className="flex flex-col gap-6">
        {data.connections.length === 0 ? (
          <MissingProviderBanner canManage={canManage} />
        ) : null}
        {showPostalBanner ? (
          <MissingPostalAddressBanner
            canManage={canManage}
            onAdd={() => postalDialog.setOpen(true)}
            triggerRef={postalTriggerRef}
          />
        ) : null}
        <DomainAlertBanner
          blocked={data.blockedDomains}
          canManage={canManage}
          connections={data.connections}
          domainCount={data.domains.length}
        />

        <div className="mq-ledger-open">
          <KpiCell
            detail={data.audienceDetail}
            label={t("homeAudienceLabel")}
            value={formatCappedCount(
              data.contactTotal,
              data.contactTotalCapped
            )}
          />
          <KpiCell
            detail={data.deliveredDetail}
            label={t("homeEmailsSentLabel")}
            value={formatCount(data.delivered.sent)}
          />
          <KpiCell
            detail={data.schedule.detail}
            label={data.schedule.label}
            value={data.schedule.value}
          />
          <KpiCell
            detail={data.domainDetail}
            detailTone={data.blockedDomains.length > 0 ? "danger" : "subtle"}
            label={t("homeSendingDomainsLabel")}
            value={`${formatCount(data.readyCount)} / ${formatCount(data.domains.length)}`}
          />
        </div>

        {showWhatsNext ? (
          <WhatsNextStrip
            items={whatsNextItems}
            onDismiss={handleDismissWhatsNext}
          />
        ) : null}

        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] lg:gap-11">
          <section
            aria-labelledby="home-recent-campaigns-heading"
            className="min-w-0"
          >
            <div className="flex items-baseline justify-between gap-4 pb-3">
              <h2
                className="font-display text-display-xs font-semibold text-kumo-strong outline-none"
                id="home-recent-campaigns-heading"
                ref={recentCampaignsHeadingRef}
                tabIndex={-1}
              >
                {t("homeRecentCampaignsHeading")}
              </h2>
              <Link className={SECTION_LINK} to="/campaigns">
                {t("homeViewAllCount", {
                  count: formatCappedCount(
                    data.campaignTotal,
                    data.campaignTotalCapped
                  ),
                })}
              </Link>
            </div>
            {data.recentCampaigns.length === 0 ? (
              <p className="border-t border-kumo-hairline py-6 text-base text-kumo-subtle">
                {t("homeNoCampaignsYet")}
              </p>
            ) : (
              <ul className="border-t border-kumo-hairline">
                {data.recentCampaigns.map((campaign) => (
                  <RecentCampaignRow
                    campaign={campaign}
                    key={campaign.id}
                    listNames={data.listNames}
                    providerNames={data.providerNames}
                  />
                ))}
              </ul>
            )}
          </section>

          <div className="flex min-w-0 flex-col gap-8">
            <ListsSection lists={data.lists} />
            <SendingSetupSection
              connections={data.connections}
              domains={data.domains}
            />
          </div>
        </div>

        {supportPrompt.visible ? (
          <SupportMailquiltStrip onDismiss={supportPrompt.handleDismiss} />
        ) : null}
      </div>
      <PostalAddressDialog
        finalFocus={postalTriggerRef}
        key={postalDialog.key}
        onExited={postalDialog.handleExited}
        onOpenChange={postalDialog.handleOpenChange}
        open={postalDialog.open}
        organization={organization}
      />
    </PageFrame>
  );
};

const overviewModeOf = (
  organization: Organization,
  campaignTotalKnown: number | undefined,
  transactionalTotal: number
) => {
  const isTransactionalGoal =
    organization.onboardingGoal === "transactional_api";

  return {
    isTransactionalGoal,
    isTransactionalMode:
      campaignTotalKnown === 0 &&
      (isTransactionalGoal || transactionalTotal > 0),
  };
};

const overviewQueryDefaults = ({
  connections,
  contactsTotal,
  contactsTotalCapped,
  domains,
  lists,
  suppressedTotal,
  suppressedTotalCapped,
}: {
  readonly connections: readonly ProviderConnection[] | undefined;
  readonly contactsTotal: number | undefined;
  readonly contactsTotalCapped: boolean | undefined;
  readonly domains: readonly SendingDomain[] | undefined;
  readonly lists: readonly List[] | undefined;
  readonly suppressedTotal: number | undefined;
  readonly suppressedTotalCapped: boolean | undefined;
}) => ({
  connections: connections ?? [],
  contactsTotal: contactsTotal ?? 0,
  contactsTotalCapped: contactsTotalCapped === true,
  domains: domains ?? [],
  lists: lists ?? [],
  suppressedTotal: suppressedTotal ?? 0,
  suppressedTotalCapped: suppressedTotalCapped === true,
});

const shouldTrackTransactional = (
  campaignTotalKnown: number | undefined,
  isTransactionalMode: boolean
) => campaignTotalKnown === 0 || isTransactionalMode;

const isOverviewLoading = ({
  apiKeysWaiting,
  coreLoading,
  transactionalWaiting,
}: {
  readonly apiKeysWaiting: boolean;
  readonly coreLoading: boolean;
  readonly transactionalWaiting: boolean;
}) => coreLoading || transactionalWaiting || apiKeysWaiting;

const isWhatsNextPending = ({
  automationsPending,
  enabled,
  isOwner,
  membersPending,
}: {
  readonly automationsPending: boolean;
  readonly enabled: boolean;
  readonly isOwner: boolean;
  readonly membersPending: boolean;
}) => enabled && (automationsPending || (isOwner && membersPending));

const useHomeOverviewData = (organization: Organization) => {
  const canManage = hasRole(organization.role, "admin");
  const contacts = useContactPage(organization.id, EMPTY_CONTACT_SEARCH);
  const campaigns = useCampaignPage(organization.id, EMPTY_CAMPAIGN_SEARCH);
  const campaignOverview = useCampaignOverview(organization.id);
  const listsQuery = useLists(organization.id);

  const suppressions = useSuppressionPage(
    organization.id,
    EMPTY_SUPPRESSION_SEARCH
  );

  const connectionsQuery = useProviderConnections(organization.id);
  const domainsQuery = useSendingDomains(organization.id);

  const campaignTotalKnown =
    campaignOverview.data?.total ?? campaigns.data?.total;

  const isGoalTx = organization.onboardingGoal === "transactional_api";

  const transactionalQuery = useTransactionalPage(
    organization.id,
    EMPTY_TRANSACTIONAL_SEARCH,
    {
      enabled:
        (isGoalTx && campaignTotalKnown === undefined) ||
        campaignTotalKnown === 0,
      retryWhenFailed: false,
    }
  );

  const { isTransactionalGoal, isTransactionalMode } = overviewModeOf(
    organization,
    campaignTotalKnown,
    transactionalQuery.data?.total ?? 0
  );

  const apiKeysQuery = useApiKeys(
    organization.id,
    canManage && isTransactionalMode,
    { retryWhenFailed: false }
  );

  const waitingForTransactional =
    campaignTotalKnown === 0 && isWaitingForQuery(transactionalQuery);

  const waitingForApiKeys =
    canManage && isTransactionalMode && isWaitingForQuery(apiKeysQuery);

  const shouldLoadWhatsNext =
    campaignTotalKnown !== undefined &&
    !waitingForTransactional &&
    !isTransactionalMode;

  const automationsQuery = useAutomations(organization.id, {
    enabled: shouldLoadWhatsNext,
    ...OPTIONAL_QUERY_OPTIONS,
  });

  const membersQuery = useMembers(organization.id, {
    enabled: shouldLoadWhatsNext && organization.role === "owner",
    ...OPTIONAL_QUERY_OPTIONS,
  });

  const coreQueries = [
    contacts,
    campaigns,
    campaignOverview,
    listsQuery,
    suppressions,
    connectionsQuery,
    domainsQuery,
  ] as const;

  const queries = shouldTrackTransactional(
    campaignTotalKnown,
    isTransactionalMode
  )
    ? [...coreQueries, transactionalQuery]
    : coreQueries;

  const defaults = overviewQueryDefaults({
    connections: connectionsQuery.data,
    contactsTotal: contacts.data?.total,
    contactsTotalCapped: contacts.data?.totalCapped,
    domains: domainsQuery.data,
    lists: listsQuery.data,
    suppressedTotal: suppressions.data?.total,
    suppressedTotalCapped: suppressions.data?.totalCapped,
  });

  const whatsNextPending = isWhatsNextPending({
    automationsPending: automationsQuery.isPending,
    enabled: shouldLoadWhatsNext,
    isOwner: organization.role === "owner",
    membersPending: membersQuery.isPending,
  });

  return {
    apiKeys: apiKeysQuery.data,
    apiKeysFailed: apiKeysQuery.isError,
    automations: automationsQuery.data,
    campaignOverview: campaignOverview.data,
    campaigns: campaigns.data,
    canManage,
    ...defaults,
    failed: queries.some(failedWithoutRealData),
    isTransactionalGoal,
    isTransactionalMode,
    loading: isOverviewLoading({
      apiKeysWaiting: waitingForApiKeys,
      coreLoading: coreQueries.some(isWaitingForQuery),
      transactionalWaiting: waitingForTransactional,
    }),
    members: membersQuery.data,
    queries,
    transactionalPage: transactionalQuery.data,
    whatsNextPending,
  };
};

/**
 * Post-onboarding Home dashboard shown once all five setup steps are complete:
 * open hairline ledger strip, conditional alert banners, and open editorial
 * sections for recent sends, lists or API access, and sending setup, all
 * backed by the Organization's existing API endpoints.
 */
export const HomeOverview = ({
  organization,
}: {
  readonly organization: Organization;
}) => {
  const t = useT("homeAuth");
  const account = useOptionalAccount();
  const instanceAdmin = account?.instanceAdmin === true;
  const instanceStatus = useInstanceStatus({ enabled: instanceAdmin });
  const hosted = instanceStatus.data?.hosted;

  const state = useHomeOverviewData(organization);

  if (state.loading) {
    return <PageAreaLoading label={t("homeLoadingLabel")} />;
  }

  if (state.failed) {
    return (
      <PageFrame>
        <PageHeader
          description={
            state.isTransactionalGoal
              ? t("homeDescriptionTransactional")
              : t("homeCampaignDescription")
          }
          title={organization.name}
          titleDetail={t("homeOverviewTitleDetail")}
        />
        <LoadFailed
          onRetry={() => retryErroredQueries(state.queries)}
          retrying={state.queries.some((query) => query.isFetching)}
          title={t("homeLoadFailedTitle")}
        />
      </PageFrame>
    );
  }

  const data = overviewDataOf({
    campaignOverview: state.campaignOverview,
    campaigns: state.campaigns,
    connections: state.connections,
    contactsTotal: state.contactsTotal,
    contactsTotalCapped: state.contactsTotalCapped,
    domains: state.domains,
    lists: state.lists,
    suppressedTotal: state.suppressedTotal,
    suppressedTotalCapped: state.suppressedTotalCapped,
    t,
  });

  if (state.isTransactionalMode) {
    return (
      <TransactionalHomeOverview
        apiKeys={state.apiKeys}
        apiKeysFailed={state.apiKeysFailed}
        blockedDomains={data.blockedDomains}
        canManage={state.canManage}
        connections={data.connections}
        domainDetail={data.domainDetail}
        domains={data.domains}
        hosted={hosted}
        instanceAdmin={instanceAdmin}
        organization={organization}
        readyCount={data.readyCount}
        transactionalPage={state.transactionalPage}
      />
    );
  }

  return (
    <CampaignHomeOverview
      automations={state.automations}
      canManage={state.canManage}
      data={data}
      hosted={hosted}
      instanceAdmin={instanceAdmin}
      members={state.members}
      organization={organization}
      showPostalBanner={
        organization.postalAddress === null &&
        (!state.isTransactionalGoal || data.campaignTotal > 0)
      }
      whatsNextPending={state.whatsNextPending}
    />
  );
};
