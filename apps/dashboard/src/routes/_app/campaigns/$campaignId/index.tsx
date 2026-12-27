import { CampaignIdSchema } from "@repo/domain";
import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { Schema } from "effect";

import { NeedsOrganization } from "../../../../audience/needs-organization.tsx";
import { CampaignPage } from "../../../../campaigns/campaign-page.tsx";
import {
  CAMPAIGNS_NEED_AN_ORGANIZATION,
  readCampaignDetailSearch,
} from "../../../../campaigns/campaign-search.ts";
import { campaignQueryOptions } from "../../../../campaigns/campaigns-api.ts";
import { Redirect } from "../../../../layout/redirect.tsx";
import {
  resolveCachedActiveOrganizationId,
  useOrganizations,
} from "../../../../organizations/organizations.tsx";

const isCampaignId = Schema.is(CampaignIdSchema);

const OneCampaign = () => {
  const { active } = useOrganizations();
  const { campaignId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();

  if (!isCampaignId(campaignId)) {
    return <Redirect replace to="/campaigns" />;
  }

  if (!active) {
    return (
      <NeedsOrganization
        description={CAMPAIGNS_NEED_AN_ORGANIZATION}
        title="Campaign"
      />
    );
  }

  const openTest = search.sendTest === 1 || search.sendTest === "1";

  return (
    <CampaignPage
      campaignId={campaignId}
      key={`${active.id}/${campaignId}`}
      onTestOpened={
        openTest
          ? () => {
              void navigate({ replace: true, search: {} });
            }
          : undefined
      }
      openTestOnMount={openTest}
      organization={active}
    />
  );
};

export const Route = createFileRoute("/_app/campaigns/$campaignId/")({
  beforeLoad: ({ params, search }) => {
    const cleaned = readCampaignDetailSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({
        params,
        search: cleaned,
        to: "/campaigns/$campaignId",
      });
    }
  },
  component: OneCampaign,
  head: () => ({ meta: [{ title: "Campaign – Mailquilt" }] }),
  loader: ({ context, params }) => {
    const queryClient = context?.queryClient;

    if (queryClient === undefined || !isCampaignId(params.campaignId)) {
      return;
    }

    const organizationId = resolveCachedActiveOrganizationId(queryClient);

    if (organizationId === null) {
      return;
    }

    void queryClient
      .ensureQueryData(campaignQueryOptions(organizationId, params.campaignId))
      .catch(() => null);
  },
  validateSearch: readCampaignDetailSearch,
});
