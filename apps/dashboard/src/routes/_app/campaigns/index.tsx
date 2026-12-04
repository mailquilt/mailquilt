import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import {
  CAMPAIGNS_NEED_AN_ORGANIZATION,
  readCampaignSearch,
} from "../../../campaigns/campaign-search.ts";
import type { CampaignSearch } from "../../../campaigns/campaign-search.ts";
import { CampaignsPage } from "../../../campaigns/campaigns-page.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";

const EMPTY_SEARCH: CampaignSearch = {};

const Campaigns = () => {
  const { active } = useOrganizations();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [shownFor, setShownFor] = useState(active?.id);
  const organizationChanged = shownFor !== active?.id;

  const searchIsEmpty = Object.values(search).every(
    (value) => value === undefined
  );

  if (organizationChanged && searchIsEmpty) {
    setShownFor(active?.id);
  }

  // WARNING: cursors belong to one Organization; switching keeps the page, clears the URL, and holds back the old search until the URL catches up.
  useEffect(() => {
    if (organizationChanged && !searchIsEmpty) {
      void navigate({ replace: true, search: {} });
    }
  }, [navigate, organizationChanged, searchIsEmpty]);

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
      search={organizationChanged ? EMPTY_SEARCH : search}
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
