import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { decodeCampaignReturnSearch } from "../../../domains/domain-search.ts";
import { useOrganizations } from "../../../organizations/organizations.tsx";
import { TrackingDomainPage } from "../../../organizations/tracking-domain-page.tsx";
import { useOrganizationScopedSearch } from "../../../organizations/use-organization-scoped-search.ts";

const EMPTY_SEARCH: ReturnType<typeof decodeCampaignReturnSearch> = {};

const clearSearch = () => EMPTY_SEARCH;

const TrackingDomain = () => {
  const { active } = useOrganizations();
  const navigate = Route.useNavigate();

  const { returnToCampaign } = useOrganizationScopedSearch({
    navigate,
    organizationId: active?.id,
    sanitize: clearSearch,
    search: Route.useSearch(),
  });

  if (!active) {
    return (
      <NeedsOrganization
        description="Tracking domains belong to an organization. Name yours on Home first."
        title="Tracking domain"
      />
    );
  }

  return (
    <TrackingDomainPage
      key={active.id}
      organization={active}
      returnToCampaign={returnToCampaign}
    />
  );
};

export const Route = createFileRoute("/_app/settings/tracking-domain")({
  beforeLoad: ({ search }) => {
    const cleaned = decodeCampaignReturnSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/settings/tracking-domain" });
    }
  },
  component: TrackingDomain,
  head: () => ({ meta: [{ title: "Tracking domain – Mailquilt" }] }),
  validateSearch: decodeCampaignReturnSearch,
});
