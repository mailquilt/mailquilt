import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { NewCampaignPage } from "../../../campaigns/campaign-form-pages.tsx";
import { CAMPAIGNS_NEED_AN_ORGANIZATION } from "../../../campaigns/campaign-search.ts";
import { useOrganizations } from "../../../organizations/organizations.tsx";
import { readNewCampaignSearch } from "../../../templates/template-search.ts";

const NewCampaign = () => {
  const { active } = useOrganizations();
  const search = Route.useSearch();

  if (!active) {
    return (
      <NeedsOrganization
        description={CAMPAIGNS_NEED_AN_ORGANIZATION}
        title="New campaign"
      />
    );
  }

  return (
    <NewCampaignPage
      key={`${active.id}:${search.templateId ?? ""}`}
      organization={active}
      templateId={search.templateId}
    />
  );
};

export const Route = createFileRoute("/_app/campaigns/new")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = readNewCampaignSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/campaigns/new" });
    }
  },
  component: NewCampaign,
  head: () => ({ meta: [{ title: "New campaign – Mailquilt" }] }),
  validateSearch: readNewCampaignSearch,
});
