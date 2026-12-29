import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";

import { readNewCampaignSegmentSearch } from "../../../../campaigns/campaign-search.ts";
import { readNewCampaignSearch } from "../../../../templates/template-search.ts";

const validateNewCampaignSearch = (
  search: Parameters<typeof readNewCampaignSearch>[0]
) => {
  const templateSearch = readNewCampaignSearch(search);
  const segmentSearch = readNewCampaignSegmentSearch(search);

  return { ...templateSearch, ...segmentSearch };
};

export const Route = createFileRoute("/_app/campaigns/_studio/new")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = validateNewCampaignSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/campaigns/new" });
    }
  },
  component: () => null,
  head: () => ({ meta: [{ title: "New campaign – Mailquilt" }] }),
  validateSearch: validateNewCampaignSearch,
});
