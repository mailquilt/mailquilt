import { CampaignIdSchema } from "@repo/domain";
import { createFileRoute } from "@tanstack/react-router";
import { Schema } from "effect";

import { NeedsOrganization } from "../../../../../audience/needs-organization.tsx";
import { EditCampaignPage } from "../../../../../campaigns/campaign-form-pages.tsx";
import { CAMPAIGNS_NEED_AN_ORGANIZATION } from "../../../../../campaigns/campaign-search.ts";
import { campaignQueryOptions } from "../../../../../campaigns/campaigns-api.ts";
import { Redirect } from "../../../../../layout/redirect.tsx";
import {
  resolveCachedActiveOrganizationId,
  useOrganizations,
} from "../../../../../organizations/organizations.tsx";

const isCampaignId = Schema.is(CampaignIdSchema);

const EditCampaign = () => {
  const { active } = useOrganizations();
  const { campaignId } = Route.useParams();

  if (!isCampaignId(campaignId)) {
    return <Redirect replace to="/campaigns" />;
  }

  if (!active) {
    return (
      <NeedsOrganization
        description={CAMPAIGNS_NEED_AN_ORGANIZATION}
        title="Edit draft"
      />
    );
  }

  return (
    <EditCampaignPage
      campaignId={campaignId}
      key={`${active.id}/${campaignId}`}
      organization={active}
    />
  );
};

export const Route = createFileRoute(
  "/_app/campaigns/_studio/$campaignId/edit"
)({
  component: EditCampaign,
  head: () => ({ meta: [{ title: "Edit draft – Mailquilt" }] }),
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
});
