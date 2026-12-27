import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import type { Types } from "effect";

import { NeedsOrganization } from "../../audience/needs-organization.tsx";
import { useOrganizations } from "../../organizations/organizations.tsx";
import { useOrganizationScopedSearch } from "../../organizations/use-organization-scoped-search.ts";
import { TransactionalLookupPage } from "../../transactional/transactional-lookup-page.tsx";
import { readTransactionalSearch } from "../../transactional/transactional-search.ts";
import type { TransactionalSearch } from "../../transactional/transactional-search.ts";

const clearOrganizationScoped = ({
  days,
  from,
  search,
  status,
  tab,
  to,
}: TransactionalSearch) => {
  if (tab === "analytics") {
    const kept: Types.Mutable<TransactionalSearch> = { tab: "analytics" };

    if (from !== undefined && to !== undefined) {
      kept.from = from;
      kept.to = to;
    } else if (days !== undefined && days !== "30") {
      kept.days = days;
    }

    return kept;
  }

  const kept: Types.Mutable<TransactionalSearch> = {};

  if (search !== undefined) {
    kept.search = search;
  }

  if (status !== undefined) {
    kept.status = status;
  }

  return kept;
};

const Transactional = () => {
  const { active } = useOrganizations();
  const navigate = Route.useNavigate();

  // WARNING: cursors, template IDs, and message IDs belong to one Organization; switching keeps search/status filters and holds back stale IDs until the URL catches up.
  const search = useOrganizationScopedSearch({
    navigate,
    organizationId: active?.id,
    sanitize: clearOrganizationScoped,
    search: Route.useSearch(),
  });

  if (!active) {
    return <NeedsOrganization title="Transactional" />;
  }

  return (
    <TransactionalLookupPage
      key={active.id}
      onSearch={(next: TransactionalSearch) => {
        void navigate({
          search: next,
        });
      }}
      organization={active}
      search={search}
    />
  );
};

export const Route = createFileRoute("/_app/transactional")({
  beforeLoad: ({ search }) => {
    const cleaned = readTransactionalSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({
        search: cleaned,
        to: "/transactional",
      });
    }
  },
  component: Transactional,
  head: () => ({ meta: [{ title: "Transactional – Mailquilt" }] }),
  validateSearch: readTransactionalSearch,
});
