import { ListIdSchema } from "@repo/domain";
import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { flow, Schema } from "effect";
import { useEffect, useState } from "react";

import { ListDetailPage } from "../../../../audience/lists/list-detail-page.tsx";
import {
  consistentListDetailSearch,
  decodeListDetailSearch,
} from "../../../../audience/lists/list-detail-search.ts";
import type { ListDetailSearch } from "../../../../audience/lists/list-detail-search.ts";
import { NeedsOrganization } from "../../../../audience/needs-organization.tsx";
import { Redirect } from "../../../../layout/redirect.tsx";
import { useOrganizations } from "../../../../organizations/organizations.tsx";

const isListId = Schema.is(ListIdSchema);

const EMPTY_SEARCH: ListDetailSearch = {};

const ListDetail = () => {
  const { active } = useOrganizations();
  const { listId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [shownFor, setShownFor] = useState(active?.id);
  const organizationChanged = shownFor !== active?.id;

  const searchIsEmpty = Object.values(search).every(
    (value) => value === undefined
  );

  if (organizationChanged && searchIsEmpty) {
    setShownFor(active?.id);
  }

  useEffect(() => {
    if (organizationChanged && !searchIsEmpty) {
      void navigate({ replace: true, search: {} });
    }
  }, [navigate, organizationChanged, searchIsEmpty]);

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
      search={organizationChanged ? EMPTY_SEARCH : search}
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
