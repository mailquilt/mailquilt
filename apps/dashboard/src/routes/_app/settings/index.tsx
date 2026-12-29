import {
  CampaignIdSchema,
  McpApprovalRequestIdSchema,
  SecurityEventIdSchema,
  SecurityEventKindSchema,
} from "@repo/domain";
import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { flow, Schema } from "effect";

import { failedWithoutRealData, loadingFirstTime } from "../../../api.ts";
import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { useInstanceStatus } from "../../../instance/instance-api.ts";
import { LoadFailed } from "../../../layout/empty-state.tsx";
import { PageFrame } from "../../../layout/page-frame.tsx";
import { PageHeader } from "../../../layout/page-header.tsx";
import { PageAreaLoading } from "../../../layout/page-states.tsx";
import { TableRegion } from "../../../layout/table-region.tsx";
import { OrganizationSettingsPage } from "../../../organizations/organization-settings-page.tsx";
import type { OrganizationSettingsTab } from "../../../organizations/organization-settings-page.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";
import { useOrganizationScopedSearch } from "../../../organizations/use-organization-scoped-search.ts";
import { droppedIfInvalid, oneCursor } from "../../../search-in-url.ts";

const SettingsTabSchema = Schema.Literals([
  "general",
  "brand-kit",
  "members",
  "api-keys",
  "mcp-approvals",
  "mcp",
  "ai",
  "incoming-webhooks",
  "outbound-webhooks",
  "address-checks",
  "security",
  "billing",
]);

const OutboundWebhooksViewSchema = Schema.Literals([
  "endpoints",
  "deliveries",
  "provider-webhooks",
  "failed-jobs",
]);

const CheckoutStatusSchema = Schema.Literals(["success"]);

const SettingsSearch = Schema.Struct({
  after: Schema.optionalKey(droppedIfInvalid(SecurityEventIdSchema)),
  approvalId: Schema.optionalKey(droppedIfInvalid(McpApprovalRequestIdSchema)),
  before: Schema.optionalKey(droppedIfInvalid(SecurityEventIdSchema)),
  checkout: Schema.optionalKey(droppedIfInvalid(CheckoutStatusSchema)),
  kind: Schema.optionalKey(droppedIfInvalid(SecurityEventKindSchema)),
  returnToCampaign: Schema.optionalKey(droppedIfInvalid(CampaignIdSchema)),
  tab: Schema.optionalKey(droppedIfInvalid(SettingsTabSchema)),
  view: Schema.optionalKey(droppedIfInvalid(OutboundWebhooksViewSchema)),
});

type SettingsSearchValue = typeof SettingsSearch.Type;

const decodeSettingsSearch = Schema.decodeUnknownSync(SettingsSearch);

const securitySearch = (
  kind: SettingsSearchValue["kind"],
  cursor?: {
    readonly after?: typeof SecurityEventIdSchema.Type;
    readonly before?: typeof SecurityEventIdSchema.Type;
  }
) => {
  const result: SettingsSearchValue = {
    tab: "security",
    ...cursor,
  };

  if (kind !== undefined) {
    return { ...result, kind } satisfies SettingsSearchValue;
  }

  return result;
};

const securityFilterFromSearch = (search: SettingsSearchValue) => {
  const cursor = oneCursor(search);

  if (search.kind !== undefined) {
    return { ...cursor, kind: search.kind };
  }

  return cursor;
};

const normalizeSettingsSearch = (decoded: SettingsSearchValue) => {
  const returnPart =
    decoded.returnToCampaign === undefined
      ? {}
      : { returnToCampaign: decoded.returnToCampaign };

  let normalized: SettingsSearchValue;

  if (decoded.tab === "billing") {
    normalized =
      decoded.checkout === "success"
        ? { checkout: "success", tab: "billing" }
        : { tab: "billing" };
  } else if (
    decoded.tab === "mcp-approvals" ||
    decoded.tab === "mcp" ||
    decoded.tab === "ai"
  ) {
    normalized =
      decoded.approvalId === undefined
        ? { tab: "mcp-approvals" }
        : { approvalId: decoded.approvalId, tab: "mcp-approvals" };
  } else if (decoded.tab === "security") {
    normalized = securitySearch(decoded.kind, oneCursor(decoded));
  } else if (decoded.tab === undefined) {
    normalized = returnPart;
  } else if (decoded.tab === "general") {
    normalized = { ...returnPart, tab: "general" };
  } else if (decoded.tab === "outbound-webhooks") {
    normalized =
      decoded.view === undefined
        ? { tab: "outbound-webhooks" }
        : { tab: "outbound-webhooks", view: decoded.view };
  } else {
    normalized = { tab: decoded.tab };
  }

  return normalized;
};

const readSettingsSearch = flow(decodeSettingsSearch, normalizeSettingsSearch);

const clearOrganizationCursors = (search: SettingsSearchValue) => {
  if (search.tab === undefined) {
    return {} satisfies SettingsSearchValue;
  }

  if (search.tab === "security") {
    return securitySearch(search.kind);
  }

  return { tab: search.tab } satisfies SettingsSearchValue;
};

const resolveActiveSettingsTab = (tab: SettingsSearchValue["tab"]) => {
  if (tab === undefined || tab === "billing") {
    return "general" satisfies OrganizationSettingsTab;
  }

  if (tab === "mcp" || tab === "ai") {
    return "mcp-approvals" satisfies OrganizationSettingsTab;
  }

  return tab satisfies OrganizationSettingsTab;
};

const Settings = () => {
  const { active } = useOrganizations();
  const instanceStatus = useInstanceStatus();
  const navigate = Route.useNavigate();
  const rawSearch = Route.useSearch();

  // WARNING: security-log cursors belong to one Organization; switching keeps the tab, clears cursors in the URL, and holds them back until the URL catches up.
  const search = useOrganizationScopedSearch({
    navigate,
    organizationId: active?.id,
    sanitize: clearOrganizationCursors,
    search: rawSearch,
  });

  const activeTab = resolveActiveSettingsTab(search.tab);

  const hosted = instanceStatus.data?.hosted === true;

  if (!active) {
    return (
      <NeedsOrganization
        description="Settings belong to an organization. Name yours on Home first."
        title="Settings"
      />
    );
  }

  if (loadingFirstTime(instanceStatus)) {
    return <PageAreaLoading label="Loading settings" />;
  }

  if (failedWithoutRealData(instanceStatus)) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <PageHeader
            description="Manage organization details, team access, API keys, and tracking."
            title="Settings"
          />
          <div className="mt-6">
            <TableRegion label="Settings">
              <LoadFailed
                onRetry={() => {
                  void instanceStatus.refetch();
                }}
                retrying={instanceStatus.isFetching}
                title="Settings didn’t load"
              />
            </TableRegion>
          </div>
        </div>
      </PageFrame>
    );
  }

  const { returnToCampaign } = search;

  return (
    <OrganizationSettingsPage
      activeTab={activeTab}
      highlightedApprovalId={
        search.tab === "mcp-approvals" ? search.approvalId : undefined
      }
      hosted={hosted}
      key={active.id}
      onDeleted={() => {
        void navigate({ to: "/" });
      }}
      onOutboundWebhooksViewChange={(view) => {
        void navigate({
          search:
            view === "endpoints"
              ? { tab: "outbound-webhooks" }
              : { tab: "outbound-webhooks", view },
          to: "/settings",
        });
      }}
      onSecurityFilterChange={(filter) => {
        void navigate({
          search: securitySearch(filter.kind, oneCursor(filter)),
          to: "/settings",
        });
      }}
      onSecurityPage={(cursor) => {
        void navigate({
          search: securitySearch(search.kind, oneCursor(cursor)),
          to: "/settings",
        });
      }}
      onTabChange={(tab) => {
        const nextSearch: SettingsSearchValue =
          tab === "general" ? {} : { tab };

        if (returnToCampaign !== undefined && tab === "general") {
          void navigate({
            search: { returnToCampaign },
            to: "/settings",
          });

          return;
        }

        void navigate({
          search: nextSearch,
          to: "/settings",
        });
      }}
      organization={active}
      outboundWebhooksView={search.view}
      publicPagesOrigin={instanceStatus.data?.publicPagesOrigin ?? null}
      returnToCampaign={returnToCampaign}
      securityFilter={
        search.tab === "security" ? securityFilterFromSearch(search) : {}
      }
      trackingCnameTarget={instanceStatus.data?.trackingCnameTarget}
    />
  );
};

export const Route = createFileRoute("/_app/settings/")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = readSettingsSearch(search);

    if (cleaned.tab === "billing") {
      throw redirect({
        replace: true,
        search: cleaned.checkout === "success" ? { checkout: "success" } : {},
        to: "/billing",
      });
    }

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/settings" });
    }
  },
  component: Settings,
  head: () => ({ meta: [{ title: "Settings – Mailquilt" }] }),
  validateSearch: readSettingsSearch,
});
