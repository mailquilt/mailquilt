import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { decodeDomainConnectReturnSearch } from "../../../domains/domain-search.ts";
import { useOrganizations } from "../../../organizations/organizations.tsx";
import { TrackingDomainPage } from "../../../organizations/tracking-domain-page.tsx";
import { useOrganizationScopedSearch } from "../../../organizations/use-organization-scoped-search.ts";

const EMPTY_SEARCH: ReturnType<typeof decodeDomainConnectReturnSearch> = {};

const clearSearch = () => EMPTY_SEARCH;

const TrackingDomain = () => {
  const { active } = useOrganizations();
  const navigate = Route.useNavigate();

  const {
    error: domainConnectError,
    error_description: domainConnectErrorDescription,
    returnToCampaign,
    state: domainConnectState,
  } = useOrganizationScopedSearch({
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

  const handleClearDomainConnectSearch = () => {
    void navigate({
      replace: true,
      search: returnToCampaign === undefined ? {} : { returnToCampaign },
    });
  };

  return (
    <TrackingDomainPage
      domainConnectError={domainConnectErrorDescription ?? domainConnectError}
      domainConnectState={domainConnectState}
      key={active.id}
      onClearDomainConnectSearch={handleClearDomainConnectSearch}
      organization={active}
      returnToCampaign={returnToCampaign}
    />
  );
};

export const Route = createFileRoute("/_app/settings/tracking-domain")({
  beforeLoad: ({ search }) => {
    const cleaned = decodeDomainConnectReturnSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/settings/tracking-domain" });
    }
  },
  component: TrackingDomain,
  head: () => ({ meta: [{ title: "Tracking domain – Mailquilt" }] }),
  validateSearch: decodeDomainConnectReturnSearch,
});
