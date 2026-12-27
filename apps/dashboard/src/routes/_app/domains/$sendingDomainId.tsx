import { SendingDomainIdSchema } from "@repo/domain";
import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { Schema } from "effect";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { DomainPage } from "../../../domains/domain-page.tsx";
import {
  decodeDomainConnectReturnSearch,
  DOMAINS_NEED_AN_ORGANIZATION,
} from "../../../domains/domain-search.ts";
import { Redirect } from "../../../layout/redirect.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";
import { useOrganizationScopedSearch } from "../../../organizations/use-organization-scoped-search.ts";

const isSendingDomainId = Schema.is(SendingDomainIdSchema);

const EMPTY_SEARCH: ReturnType<typeof decodeDomainConnectReturnSearch> = {};

const clearSearch = () => EMPTY_SEARCH;

const Domain = () => {
  const { active } = useOrganizations();
  const { sendingDomainId } = Route.useParams();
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

  if (!isSendingDomainId(sendingDomainId)) {
    return <Redirect replace to="/domains" />;
  }

  if (!active) {
    return (
      <NeedsOrganization
        description={DOMAINS_NEED_AN_ORGANIZATION}
        title="Domain"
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
    <DomainPage
      domainConnectError={domainConnectErrorDescription ?? domainConnectError}
      domainConnectState={domainConnectState}
      key={active.id}
      onClearDomainConnectSearch={handleClearDomainConnectSearch}
      organization={active}
      returnToCampaign={returnToCampaign}
      sendingDomainId={sendingDomainId}
    />
  );
};

export const Route = createFileRoute("/_app/domains/$sendingDomainId")({
  beforeLoad: ({ params, search }) => {
    const cleaned = decodeDomainConnectReturnSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({
        params,
        search: cleaned,
        to: "/domains/$sendingDomainId",
      });
    }
  },
  component: Domain,
  head: () => ({ meta: [{ title: "Domain – Mailquilt" }] }),
  validateSearch: decodeDomainConnectReturnSearch,
});
