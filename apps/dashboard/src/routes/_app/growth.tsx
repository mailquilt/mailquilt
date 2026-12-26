import { GrowthAnalyticsWindowParamSchema, ListIdSchema } from "@repo/domain";
import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { flow, Schema } from "effect";
import type { Types } from "effect";

import { GrowthAnalyticsPage } from "../../analytics/growth-analytics-page.tsx";
import type { GrowthAnalyticsSearch } from "../../analytics/growth-analytics-page.tsx";
import { NeedsOrganization } from "../../audience/needs-organization.tsx";
import { useOrganizations } from "../../organizations/organizations.tsx";
import { useOrganizationScopedSearch } from "../../organizations/use-organization-scoped-search.ts";
import { coercedString, droppedIfInvalid } from "../../search-in-url.ts";

const GrowthSearchSchema = Schema.Struct({
  days: Schema.optionalKey(
    droppedIfInvalid(coercedString(GrowthAnalyticsWindowParamSchema))
  ),
  listId: Schema.optionalKey(droppedIfInvalid(ListIdSchema)),
});

type DecodedGrowthSearch = typeof GrowthSearchSchema.Type;

const decodeGrowthSearch = Schema.decodeUnknownSync(GrowthSearchSchema);

const normalizeGrowthSearch = (decoded: DecodedGrowthSearch) => {
  const next: Types.Mutable<GrowthAnalyticsSearch> = {};

  if (decoded.days !== undefined && decoded.days !== "30") {
    next.days = decoded.days;
  }

  if (decoded.listId !== undefined) {
    next.listId = decoded.listId;
  }

  return next;
};

const readGrowthSearch = flow(decodeGrowthSearch, normalizeGrowthSearch);

const clearListFilter = (search: GrowthAnalyticsSearch) => {
  const next: Types.Mutable<GrowthAnalyticsSearch> = {};

  if (search.days !== undefined && search.days !== "30") {
    next.days = search.days;
  }

  return next;
};

const GrowthRouteComponent = () => {
  const { active } = useOrganizations();
  const navigate = Route.useNavigate();

  // WARNING: listId belongs to one Organization; switching keeps the rolling window, clears listId in the URL, and holds back the old filter until the URL catches up.
  const search = useOrganizationScopedSearch({
    navigate,
    organizationId: active?.id,
    sanitize: clearListFilter,
    search: Route.useSearch(),
  });

  if (!active) {
    return (
      <NeedsOrganization
        description="Growth analytics belong to an organization. Name yours on Home first."
        title="Growth & engagement"
      />
    );
  }

  return (
    <GrowthAnalyticsPage
      key={active.id}
      onSearch={(next) => {
        void navigate({ search: next, to: "/growth" });
      }}
      organization={active}
      search={search}
    />
  );
};

export const Route = createFileRoute("/_app/growth")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = readGrowthSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/growth" });
    }
  },
  component: GrowthRouteComponent,
  head: () => ({ meta: [{ title: "Growth & engagement – Mailquilt" }] }),
  validateSearch: readGrowthSearch,
});
