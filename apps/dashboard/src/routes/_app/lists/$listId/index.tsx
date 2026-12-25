import { ListIdSchema } from "@repo/domain";
import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { flow, Schema } from "effect";

import { ListDetailPage } from "../../../../audience/lists/list-detail-page.tsx";
import {
  consistentListDetailSearch,
  decodeListDetailSearch,
} from "../../../../audience/lists/list-detail-search.ts";
import type { ListDetailSearch } from "../../../../audience/lists/list-detail-search.ts";
import { NeedsOrganization } from "../../../../audience/needs-organization.tsx";
import { Redirect } from "../../../../layout/redirect.tsx";
import { useOrganizations } from "../../../../organizations/organizations.tsx";
import { useOrganizationScopedSearch } from "../../../../organizations/use-organization-scoped-search.ts";

const isListId = Schema.is(ListIdSchema);

const EMPTY_SEARCH: ListDetailSearch = {};
const clearSearch = () => EMPTY_SEARCH;

const ListDetail = () => {
  const { active } = useOrganizations();
  const { listId } = Route.useParams();
  const navigate = Route.useNavigate();

  const search = useOrganizationScopedSearch({
    navigate,
    organizationId: active?.id,
    sanitize: clearSearch,
    search: Route.useSearch(),
  });

  if (!isListId(listId)) {
    return <Redirect replace to="/lists" />;
  }

  if (!active) {
    return <NeedsOrganization title="List" />;
  }

  return (
    <ListDetailPage
      key={`${active.id}:${listId}`}
      listId={listId}
      onSearch={(next: ListDetailSearch) => navigate({ search: next })}
      organization={active}
      search={search}
    />
  );
};

const readSearch = flow(decodeListDetailSearch, consistentListDetailSearch);

export const Route = createFileRoute("/_app/lists/$listId/")({
  beforeLoad: ({ params, search }) => {
    const cleaned = readSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({
        params: { listId: params.listId },
        search: cleaned,
        to: "/lists/$listId",
      });
    }
  },
  component: ListDetail,
  head: () => ({ meta: [{ title: "List – Mailquilt" }] }),
  validateSearch: readSearch,
});
