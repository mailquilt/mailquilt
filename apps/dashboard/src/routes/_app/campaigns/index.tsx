import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import {
  CAMPAIGNS_NEED_AN_ORGANIZATION,
  readCampaignSearch,
} from "../../../campaigns/campaign-search.ts";
import type { CampaignSearch } from "../../../campaigns/campaign-search.ts";
import { CampaignsPage } from "../../../campaigns/campaigns-page.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";
import { useOrganizationScopedSearch } from "../../../organizations/use-organization-scoped-search.ts";

const EMPTY_SEARCH: CampaignSearch = {};
const clearSearch = () => EMPTY_SEARCH;

const Campaigns = () => {
  const { active } = useOrganizations();
  const navigate = Route.useNavigate();

  // WARNING: cursors belong to one Organization; switching keeps the page, clears the URL, and holds back the old search until the URL catches up.
  const search = useOrganizationScopedSearch({
    navigate,
    organizationId: active?.id,
    sanitize: clearSearch,
    search: Route.useSearch(),
  });

  if (!active) {
    return (
      <NeedsOrganization
        description={CAMPAIGNS_NEED_AN_ORGANIZATION}
        title="Campaigns"
      />
    );
  }

  return (
    <CampaignsPage
      key={active.id}
      onSearch={(next: CampaignSearch) => navigate({ search: next })}
      organization={active}
      search={search}
    />
  );
};

export const Route = createFileRoute("/_app/campaigns/")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = readCampaignSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/campaigns" });
    }
  },
  component: Campaigns,
  head: () => ({ meta: [{ title: "Campaigns – Mailquilt" }] }),
  validateSearch: readCampaignSearch,
});
