import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";

import { NeedsOrganization } from "../../audience/needs-organization.tsx";
import { readSuppressionSearch } from "../../audience/suppressions/suppression-search.ts";
import type { SuppressionSearch } from "../../audience/suppressions/suppression-search.ts";
import { SuppressionsPage } from "../../audience/suppressions/suppressions-page.tsx";
import { useOrganizations } from "../../organizations/organizations.tsx";
import { useOrganizationScopedSearch } from "../../organizations/use-organization-scoped-search.ts";

const EMPTY_SEARCH: SuppressionSearch = {};
const clearSearch = () => EMPTY_SEARCH;

const Suppressions = () => {
  const { active } = useOrganizations();
  const navigate = Route.useNavigate();

  // WARNING: cursors belong to one Organization; switching keeps the page, clears the URL, and holds back the old search until the URL catches up.
  const search = useOrganizationScopedSearch({
    navigate,
    organizationId: active?.id,
    sanitize: clearSearch,
    search: Route.useSearch(),
  });

  if (!active) {
    return (
      <NeedsOrganization
        description="Suppressions belong to an organization. Name yours on Home first."
        title="Suppressions"
      />
    );
  }

  return (
    <SuppressionsPage
      key={active.id}
      onSearch={(next: SuppressionSearch) => navigate({ search: next })}
      organization={active}
      search={search}
    />
  );
};

export const Route = createFileRoute("/_app/suppressions")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = readSuppressionSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/suppressions" });
    }
  },
  component: Suppressions,
  head: () => ({ meta: [{ title: "Suppressions – Mailquilt" }] }),
  validateSearch: readSuppressionSearch,
});
