import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { NewCampaignPage } from "../../../campaigns/campaign-form-pages.tsx";
import {
  CAMPAIGNS_NEED_AN_ORGANIZATION,
  readNewCampaignSegmentSearch,
} from "../../../campaigns/campaign-search.ts";
import { useOrganizations } from "../../../organizations/organizations.tsx";
import { useOrganizationScopedSearch } from "../../../organizations/use-organization-scoped-search.ts";
import { readNewCampaignSearch } from "../../../templates/template-search.ts";

type NewCampaignSearch = ReturnType<typeof readNewCampaignSearch> &
  ReturnType<typeof readNewCampaignSegmentSearch>;

const EMPTY_SEARCH: NewCampaignSearch = {};
const clearSearch = () => EMPTY_SEARCH;

const validateNewCampaignSearch = (
  search: Parameters<typeof readNewCampaignSearch>[0]
) => {
  const templateSearch = readNewCampaignSearch(search);
  const segmentSearch = readNewCampaignSegmentSearch(search);

  return { ...templateSearch, ...segmentSearch };
};

const NewCampaign = () => {
  const { active } = useOrganizations();
  const navigate = Route.useNavigate();

  // WARNING: templateId and segmentId belong to one Organization; switching clears them synchronously so the new Organization never queries them.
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
        title="New campaign"
      />
    );
  }

  return (
    <NewCampaignPage
      key={`${active.id}:${search.templateId ?? ""}:${search.segmentId ?? ""}:${search.starter ?? ""}`}
      organization={active}
      segmentId={search.segmentId}
      starter={search.starter !== undefined}
      templateId={search.templateId}
    />
  );
};

export const Route = createFileRoute("/_app/campaigns/new")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = validateNewCampaignSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/campaigns/new" });
    }
  },
  component: NewCampaign,
  head: () => ({ meta: [{ title: "New campaign – Mailquilt" }] }),
  validateSearch: validateNewCampaignSearch,
});
