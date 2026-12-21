import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import {
  decodeCampaignReturnSearch,
  DOMAINS_NEED_AN_ORGANIZATION,
} from "../../../domains/domain-search.ts";
import { DomainsPage } from "../../../domains/domains-page.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";
import { useOrganizationScopedSearch } from "../../../organizations/use-organization-scoped-search.ts";

const EMPTY_SEARCH: ReturnType<typeof decodeCampaignReturnSearch> = {};

const clearSearch = () => EMPTY_SEARCH;

const Domains = () => {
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
        description={DOMAINS_NEED_AN_ORGANIZATION}
        title="Domains"
      />
    );
  }

  return (
    <DomainsPage
      key={active.id}
      organization={active}
      returnToCampaign={returnToCampaign}
    />
  );
};

export const Route = createFileRoute("/_app/domains/")({
  beforeLoad: ({ search }) => {
    const cleaned = decodeCampaignReturnSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/domains" });
    }
  },
  component: Domains,
  head: () => ({ meta: [{ title: "Domains – Mailquilt" }] }),
  validateSearch: decodeCampaignReturnSearch,
});
