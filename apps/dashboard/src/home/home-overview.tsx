import { Badge, Banner, LayerCard, LinkButton } from "@cloudflare/kumo";
import type {
  CampaignOverview,
  CampaignSummary,
  List,
  Organization,
  ProviderConnection,
  SendingDomain,
} from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { Array as Arr, Order } from "effect";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import {
  useContactPage,
  useLists,
  useSuppressionPage,
} from "../audience/audience-api.ts";
import type { ContactSearch } from "../audience/contact-search.ts";
import { formatCount, formatDay } from "../audience/format.ts";
import type { SuppressionSearch } from "../audience/suppression-search.ts";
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
import { PlusIcon, WarningIcon } from "../icons/icons.tsx";
import { LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { hasOrgRole } from "../organizations/roles.ts";
import { useProviderConnections } from "../providers/providers-api.ts";

const EMPTY_CONTACT_SEARCH: ContactSearch = {};
const EMPTY_CAMPAIGN_SEARCH: CampaignSearch = {};
const EMPTY_SUPPRESSION_SEARCH: SuppressionSearch = {};

const MAX_RECENT_CAMPAIGNS = 5;
const MAX_LISTS = 5;
const MAX_DOMAINS = 4;
const ONE_HUNDRED = 100;

const SECTION_LINK =
  "text-xs font-medium text-kumo-subtle hover:text-kumo-strong hover:underline underline-offset-3";

const plural = (count: number, one: string, many: string) =>
  `${formatCount(count)} ${count === 1 ? one : many}`;

const deliveryRate = (sent: number, total: number) =>
  total === 0 ? "0%" : `${((sent / total) * ONE_HUNDRED).toFixed(1)}%`;

const isDeliveredCampaign = (campaign: CampaignSummary) =>
  campaign.status === "sent" ||
  campaign.status === "sending" ||
  campaign.status === "paused" ||
  campaign.status === "cancelled";

const rateSummary = (connection: ProviderConnection) =>
  connection.emailsPerMinute === null
    ? connection.from.email
    : `${formatCount(connection.emailsPerMinute)} / min · ${connection.from.email}`;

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

const activeStatusLabel = (status: CampaignSummary["status"]) => {
  if (status === "sending") {
    return "Sending";
  }

  return status === "paused" ? "Paused" : "Cancelled";
};

const campaignSubline = (
  campaign: CampaignSummary,
  providerNames: ReadonlyMap<string, string>,
  listNames: ReadonlyMap<string, string>
) => {
  const providerName =
    campaign.providerConnectionId === null
      ? undefined
      : providerNames.get(campaign.providerConnectionId);

  const listTail = listTailOf(campaign, listNames);

  if (campaign.status === "scheduled" && campaign.schedule !== null) {
    const when = `${formatDay(campaign.schedule.at)} at ${formatTime(campaign.schedule.at)}`;

    return listTail === undefined
      ? `Scheduled · ${when}`
      : `Scheduled · ${when} · ${listTail}`;
  }

  if (campaign.status === "draft") {
    const created = formatDay(campaign.createdAt);

    return listTail === undefined
      ? `Draft · ${created}`
      : `Draft · ${created} · ${listTail}`;
  }

  if (campaign.status === "sent" && campaign.sentAt !== null) {
    const sent = `Sent ${formatDay(campaign.sentAt)}`;

    return providerName === undefined ? sent : `${sent} · ${providerName}`;
  }

  const label = activeStatusLabel(campaign.status);

  const when =
    campaign.sendingStartedAt === null
      ? formatDay(campaign.createdAt)
      : formatSince(campaign.sendingStartedAt);

  return providerName === undefined
    ? `${label} · ${when}`
    : `${label} · ${when} · ${providerName}`;
};

const scheduleSummary = (
  nextScheduled: CampaignOverview["nextScheduled"],
  draftCount: number
) => {
  if (nextScheduled !== null) {
    return {
      detail: `${formatTime(nextScheduled.schedule.at)} · ${nextScheduled.subject}`,
      label: "Next scheduled",
      value: formatDay(nextScheduled.schedule.at),
    };
  }

  return {
    detail: draftCount === 0 ? "No drafts waiting" : "Ready to edit or send",
    label: "Drafts",
    value: formatCount(draftCount),
  };
};

const domainSummary = (blockedCount: number, totalCount: number) => {
  if (blockedCount > 0) {
    return `${plural(blockedCount, "domain needs", "domains need")} DNS fixes`;
  }

  return totalCount === 0 ? "No domains added" : "All domains passing";
};

const MissingProviderBanner = ({
  canManage,
}: {
  readonly canManage: boolean;
}) => (
  <Banner icon={<WarningIcon />} variant="alert">
    <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="leading-snug font-medium">
          No sending provider connected
        </p>
        <p className="text-sm leading-snug">
          {canManage
            ? "Connect a sending provider so campaigns and test emails can send."
            : "Ask an organization admin or owner to connect a sending provider before sending campaigns."}
        </p>
      </div>
      {canManage ? (
        <LinkButton href="/providers/new" size="sm" variant="secondary">
          Connect provider
        </LinkButton>
      ) : null}
    </div>
  </Banner>
);

const MissingPostalAddressBanner = ({
  canManage,
}: {
  readonly canManage: boolean;
}) => (
  <Banner icon={<WarningIcon />} variant="alert">
    <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="leading-snug font-medium">
          Postal address required before sending
        </p>
        <p className="text-sm leading-snug">
          {canManage
            ? "Add your organization’s postal address in Settings. Campaigns can’t be sent without it."
            : "Ask an organization admin or owner to add a postal address in Settings before sending campaigns."}
        </p>
      </div>
      {canManage ? (
        <LinkButton href="/settings" size="sm" variant="secondary">
          Add postal address
        </LinkButton>
      ) : null}
    </div>
  </Banner>
);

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
  if (domainCount === 0) {
    return (
      <Banner icon={<WarningIcon />} variant="alert">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="leading-snug font-medium">No sending domain added</p>
            <p className="text-sm leading-snug">
              {canManage
                ? "Add and verify a sending domain with passing DKIM and DMARC records so campaigns can send."
                : "Ask an organization admin or owner to add and verify a sending domain before sending campaigns."}
            </p>
          </div>
          {canManage ? (
            <LinkButton href="/domains/new" size="sm" variant="secondary">
              Add sending domain
            </LinkButton>
          ) : null}
        </div>
      </Banner>
    );
  }

  const first = blocked.at(0);

  if (first === undefined) {
    return null;
  }

  const single = blocked.length === 1;
  const failing = single ? blockedBy(recordsOf(first, connections)) : "";

  const title = single
    ? `${first.domain} needs DNS fixes`
    : `${formatCount(blocked.length)} sending domains need DNS fixes`;

  const description = single
    ? `Fix ${failing === "" ? "its DKIM and DMARC records" : failing} so campaigns from ${first.domain} can send.`
    : "Campaigns from domains failing DKIM or DMARC checks are held until their DNS records pass.";

  return (
    <Banner icon={<WarningIcon />} variant="alert">
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="leading-snug font-medium">{title}</p>
          <p className="text-sm leading-snug">{description}</p>
        </div>
        <LinkButton
          href={single ? `/domains/${first.id}` : "/domains"}
          size="sm"
          variant="secondary"
        >
          Fix DNS records
        </LinkButton>
      </div>
    </Banner>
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
  <div className="flex min-w-0 flex-col gap-1 px-5 py-4 max-sm:px-4 max-sm:py-3.5">
    <span className="text-xs font-medium text-kumo-subtle">{label}</span>
    <span className="font-display text-2xl leading-tight font-semibold text-kumo-strong tabular-nums max-sm:text-xl">
      {value}
    </span>
    <span
      className={`truncate text-xs ${detailTone === "danger" ? "font-medium text-kumo-danger" : "text-kumo-subtle"}`}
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
  if (campaign.status === "draft") {
    return (
      <LinkButton
        href={`/campaigns/${campaign.id}`}
        size="sm"
        variant="secondary"
      >
        Open draft
      </LinkButton>
    );
  }

  if (isDeliveredCampaign(campaign)) {
    return (
      <div className="shrink-0 text-right tabular-nums">
        <p className="text-sm font-medium text-kumo-strong">
          {formatCount(campaign.recipients.sent)} /{" "}
          {formatCount(campaign.recipients.total)}
        </p>
        <p className="text-xs text-kumo-subtle">
          {deliveryRate(campaign.recipients.sent, campaign.recipients.total)}{" "}
          sent
        </p>
      </div>
    );
  }

  if (campaign.schedule === null) {
    return null;
  }

  return (
    <div className="shrink-0 text-right tabular-nums">
      <p className="text-sm font-medium text-kumo-strong">
        {formatDay(campaign.schedule.at)}
      </p>
      <p className="text-xs text-kumo-subtle">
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
  const subline = campaignSubline(campaign, providerNames, listNames);

  return (
    <li className="flex items-center justify-between gap-4 border-b border-kumo-hairline px-4 py-3.5 last:border-b-0 max-sm:flex-wrap max-sm:gap-2.5">
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <span className="flex h-lh shrink-0 items-center">
          <CampaignBlock status={campaign.status} />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <Link
            className="truncate text-sm font-medium text-kumo-strong hover:underline"
            params={{ campaignId: campaign.id }}
            to="/campaigns/$campaignId"
          >
            {campaign.subject}
          </Link>
          <span className="truncate text-xs text-kumo-subtle">{subline}</span>
        </div>
      </div>

      <CampaignRowRight campaign={campaign} />
    </li>
  );
};

const ListsRailCard = ({ lists }: { readonly lists: readonly List[] }) => {
  const sorted = Arr.sort(
    lists,
    Order.mapInput(Order.Number, (list: List) => -list.subscriptions.subscribed)
  ).slice(0, MAX_LISTS);

  const maxSubscribed = Math.max(
    1,
    ...sorted.map((list) => list.subscriptions.subscribed)
  );

  return (
    <LayerCard>
      <LayerCard.Secondary className="justify-between">
        <h2 className="font-display text-sm font-semibold text-kumo-strong">
          Lists
        </h2>
        <Link className={SECTION_LINK} to="/lists">
          Manage lists
        </Link>
      </LayerCard.Secondary>
      <LayerCard.Primary className="gap-0 p-0">
        {sorted.length === 0 ? (
          <p className="px-4 py-5 text-sm text-kumo-subtle">
            No lists created yet.
          </p>
        ) : (
          <ul className="divide-y divide-kumo-hairline">
            {sorted.map((list) => {
              const widthPct = Math.round(
                (list.subscriptions.subscribed / maxSubscribed) * ONE_HUNDRED
              );

              // SAFETY: CSS custom property used by the arbitrary width utility.
              const shareStyle = {
                "--mq-share": `${Math.max(widthPct, list.subscriptions.subscribed > 0 ? 4 : 0)}%`,
              } as React.CSSProperties;

              return (
                <li className="flex flex-col gap-1.5 px-4 py-3" key={list.id}>
                  <div className="flex items-baseline justify-between gap-3">
                    <Link
                      className="min-w-0 truncate text-sm font-medium text-kumo-strong hover:underline"
                      params={{ listId: list.id }}
                      to="/lists/$listId"
                    >
                      {list.name}
                    </Link>
                    <span className="shrink-0 text-xs text-kumo-subtle tabular-nums">
                      {formatCount(list.subscriptions.subscribed)}
                    </span>
                  </div>
                  <div
                    aria-hidden="true"
                    className="h-1.5 w-full overflow-hidden rounded-quilt bg-kumo-recessed"
                  >
                    <div
                      className="h-full w-(--mq-share) rounded-quilt bg-(--mq-block-ink)"
                      style={shareStyle}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </LayerCard.Primary>
    </LayerCard>
  );
};

const SendingSetupCard = ({
  connections,
  domains,
}: {
  readonly connections: readonly ProviderConnection[];
  readonly domains: readonly SendingDomain[];
}) => {
  const defaultProvider =
    connections.find((connection) => connection.defaultForCampaigns) ??
    connections.at(0);

  const visibleDomains = domains.slice(0, MAX_DOMAINS);

  return (
    <LayerCard>
      <LayerCard.Secondary className="justify-between">
        <h2 className="font-display text-sm font-semibold text-kumo-strong">
          Sending setup
        </h2>
        <Link className={SECTION_LINK} to="/domains">
          Domains
        </Link>
      </LayerCard.Secondary>
      <LayerCard.Primary className="gap-0 p-0">
        {defaultProvider === undefined && visibleDomains.length === 0 ? (
          <p className="px-4 py-5 text-sm text-kumo-subtle">
            No sending provider or domains configured yet.
          </p>
        ) : (
          <ul className="divide-y divide-kumo-hairline">
            {defaultProvider === undefined ? null : (
              <li className="flex items-start justify-between gap-3 px-4 py-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <Link
                    className="truncate text-sm font-medium text-kumo-strong hover:underline"
                    to="/providers"
                  >
                    {defaultProvider.name}
                  </Link>
                  <span className="truncate text-xs text-kumo-subtle">
                    {rateSummary(defaultProvider)}
                  </span>
                </div>
                {defaultProvider.defaultForCampaigns ||
                defaultProvider.defaultForTransactional ? (
                  <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                    {defaultProvider.defaultForCampaigns ? (
                      <Badge variant="secondary">Campaigns default</Badge>
                    ) : null}
                    {defaultProvider.defaultForTransactional ? (
                      <Badge variant="outline">Transactional default</Badge>
                    ) : null}
                  </div>
                ) : null}
              </li>
            )}

            {visibleDomains.map((domain) => {
              const status = statusOf(domain);
              const warnings = warningsIn(recordsOf(domain, connections));

              return (
                <li
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3"
                  key={domain.id}
                >
                  <Link
                    className="min-w-0 truncate text-sm font-medium text-kumo-strong hover:underline"
                    params={{ sendingDomainId: domain.id }}
                    to="/domains/$sendingDomainId"
                  >
                    {domain.domain}
                  </Link>
                  <span className="shrink-0">
                    <DomainStatusLabel status={status} warnings={warnings} />
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </LayerCard.Primary>
    </LayerCard>
  );
};

const EMPTY_DELIVERED = {
  campaigns: 0,
  sent: 0,
  total: 0,
} as const;

const deliveredDetailOf = (delivered: CampaignOverview["delivered"]) =>
  delivered.campaigns === 0
    ? "No sends yet"
    : `${deliveryRate(delivered.sent, delivered.total)} across ${plural(delivered.campaigns, "campaign", "campaigns")}`;

const audienceDetailOf = (listCount: number, suppressedTotal: number) =>
  suppressedTotal > 0
    ? `${plural(listCount, "list", "lists")} · ${formatCount(suppressedTotal)} suppressed`
    : plural(listCount, "list", "lists");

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
  domains,
  lists,
  suppressedTotal,
}: {
  readonly campaignOverview: CampaignOverview | undefined;
  readonly campaigns:
    | {
        readonly campaigns: readonly CampaignSummary[];
        readonly total: number;
      }
    | undefined;
  readonly connections: readonly ProviderConnection[];
  readonly contactsTotal: number;
  readonly domains: readonly SendingDomain[];
  readonly lists: readonly List[];
  readonly suppressedTotal: number;
}) => {
  const campaignList = campaigns?.campaigns ?? [];

  const campaignTotal =
    campaignOverview?.total ?? campaigns?.total ?? campaignList.length;

  const delivered = campaignOverview?.delivered ?? EMPTY_DELIVERED;
  const nextScheduled = campaignOverview?.nextScheduled ?? null;
  const draftCount = campaignOverview?.drafts ?? 0;
  const { blocked: blockedDomains, readyCount } = domainHealthOf(domains);

  return {
    audienceDetail: audienceDetailOf(lists.length, suppressedTotal),
    blockedDomains,
    campaignTotal,
    connections,
    contactTotal: contactsTotal,
    delivered,
    deliveredDetail: deliveredDetailOf(delivered),
    domainDetail: domainSummary(blockedDomains.length, domains.length),
    domains,
    listNames: new Map(lists.map((list) => [list.id, list.name])),
    lists,
    providerNames: new Map(
      connections.map((connection) => [connection.id, connection.name])
    ),
    readyCount,
    recentCampaigns: campaignList.slice(0, MAX_RECENT_CAMPAIGNS),
    schedule: scheduleSummary(nextScheduled, draftCount),
  };
};

/**
 * Post-onboarding Home dashboard shown once all five setup steps are complete:
 * unified 4-metric overview strip, conditional DNS alert banner, recent
 * campaigns list, and lists + sending infrastructure rail, all backed by the
 * Organization's existing API endpoints.
 */
export const HomeOverview = ({
  firstName,
  organization,
}: {
  readonly firstName: string;
  readonly organization: Organization;
}) => {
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

  const queries = [
    contacts,
    campaigns,
    campaignOverview,
    listsQuery,
    suppressions,
    connectionsQuery,
    domainsQuery,
  ] as const;

  const loading = queries.some(isWaitingForQuery);
  const failedWithoutData = queries.some(failedWithoutRealData);

  if (loading) {
    return <PageAreaLoading label="Loading your overview" />;
  }

  if (failedWithoutData) {
    return (
      <PageFrame>
        <PageHeader
          description={`Welcome back, ${firstName}. Here’s how your audience and recent sends stand.`}
          title={organization.name}
          titleDetail="Overview"
        />
        <LoadFailed
          onRetry={() => retryErroredQueries(queries)}
          retrying={queries.some((query) => query.isFetching)}
          title="Your overview didn’t load"
        />
      </PageFrame>
    );
  }

  const {
    audienceDetail,
    blockedDomains,
    campaignTotal,
    connections,
    contactTotal,
    delivered,
    deliveredDetail,
    domainDetail,
    domains,
    listNames,
    lists,
    providerNames,
    readyCount,
    recentCampaigns,
    schedule,
  } = overviewDataOf({
    campaignOverview: campaignOverview.data,
    campaigns: campaigns.data,
    connections: connectionsQuery.data ?? [],
    contactsTotal: contacts.data?.total ?? 0,
    domains: domainsQuery.data ?? [],
    lists: listsQuery.data ?? [],
    suppressedTotal: suppressions.data?.total ?? 0,
  });

  const canManage = hasOrgRole(organization.role, "admin");

  return (
    <PageFrame>
      <PageHeader
        actions={
          <>
            <LinkButton href="/contacts/import" variant="secondary">
              Import CSV
            </LinkButton>
            <LinkButton href="/campaigns/new" icon={PlusIcon} variant="primary">
              New campaign
            </LinkButton>
          </>
        }
        description={`Welcome back, ${firstName}. Here’s how your audience and recent sends stand.`}
        title={organization.name}
        titleDetail="Overview"
      />

      <div className="flex flex-col gap-6">
        {connections.length === 0 ? (
          <MissingProviderBanner canManage={canManage} />
        ) : null}
        {organization.postalAddress === null ? (
          <MissingPostalAddressBanner canManage={canManage} />
        ) : null}
        <DomainAlertBanner
          blocked={blockedDomains}
          canManage={canManage}
          connections={connections}
          domainCount={domains.length}
        />

        <LayerCard className="overflow-hidden">
          <div className="grid grid-cols-2 divide-y divide-kumo-hairline lg:grid-cols-4 lg:divide-x lg:divide-y-0">
            <KpiCell
              detail={audienceDetail}
              label="Audience"
              value={formatCount(contactTotal)}
            />
            <div className="border-l border-kumo-hairline lg:border-l-0">
              <KpiCell
                detail={deliveredDetail}
                label="Emails sent"
                value={formatCount(delivered.sent)}
              />
            </div>
            <KpiCell
              detail={schedule.detail}
              label={schedule.label}
              value={schedule.value}
            />
            <div className="border-l border-kumo-hairline lg:border-l-0">
              <KpiCell
                detail={domainDetail}
                detailTone={blockedDomains.length > 0 ? "danger" : "subtle"}
                label="Sending domains"
                value={`${formatCount(readyCount)} / ${formatCount(domains.length)}`}
              />
            </div>
          </div>
        </LayerCard>

        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
          <LayerCard>
            <LayerCard.Secondary className="justify-between">
              <h2 className="font-display text-sm font-semibold text-kumo-strong">
                Recent campaigns
              </h2>
              <Link className={SECTION_LINK} to="/campaigns">
                View all {formatCount(campaignTotal)}
              </Link>
            </LayerCard.Secondary>
            <LayerCard.Primary className="gap-0 p-0">
              {recentCampaigns.length === 0 ? (
                <p className="px-4 py-6 text-sm text-kumo-subtle">
                  No campaigns yet.
                </p>
              ) : (
                <ul>
                  {recentCampaigns.map((campaign) => (
                    <RecentCampaignRow
                      campaign={campaign}
                      key={campaign.id}
                      listNames={listNames}
                      providerNames={providerNames}
                    />
                  ))}
                </ul>
              )}
            </LayerCard.Primary>
          </LayerCard>

          <div className="flex flex-col gap-6">
            <ListsRailCard lists={lists} />
            <SendingSetupCard connections={connections} domains={domains} />
          </div>
        </div>
      </div>
    </PageFrame>
  );
};
