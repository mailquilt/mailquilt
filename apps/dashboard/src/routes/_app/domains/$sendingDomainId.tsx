import { SendingDomainIdSchema } from "@repo/domain";
import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { Schema } from "effect";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { DomainPage } from "../../../domains/domain-page.tsx";
import {
  decodeCampaignReturnSearch,
  DOMAINS_NEED_AN_ORGANIZATION,
} from "../../../domains/domain-search.ts";
import { Redirect } from "../../../layout/redirect.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";
import { useOrganizationScopedSearch } from "../../../organizations/use-organization-scoped-search.ts";

const isSendingDomainId = Schema.is(SendingDomainIdSchema);

const EMPTY_SEARCH: ReturnType<typeof decodeCampaignReturnSearch> = {};

const clearSearch = () => EMPTY_SEARCH;

const Domain = () => {
  const { active } = useOrganizations();
  const { sendingDomainId } = Route.useParams();
  const navigate = Route.useNavigate();

  const { returnToCampaign } = useOrganizationScopedSearch({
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

  return (
    <DomainPage
      key={active.id}
      organization={active}
      returnToCampaign={returnToCampaign}
      sendingDomainId={sendingDomainId}
    />
  );
};

export const Route = createFileRoute("/_app/domains/$sendingDomainId")({
  beforeLoad: ({ params, search }) => {
    const cleaned = decodeCampaignReturnSearch(search);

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
  validateSearch: decodeCampaignReturnSearch,
});
