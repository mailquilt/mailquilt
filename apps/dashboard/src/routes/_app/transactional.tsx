import {
  createFileRoute,
  deepEqual,
  redirect,
  useNavigate,
} from "@tanstack/react-router";

import { NeedsOrganization } from "../../audience/needs-organization.tsx";
import { useOrganizations } from "../../organizations/organizations.tsx";
import { TransactionalLookupPage } from "../../transactional/transactional-lookup-page.tsx";
import { readTransactionalSearch } from "../../transactional/transactional-search.ts";

const Transactional = () => {
  const { active } = useOrganizations();
  const { messageId } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });

  if (!active) {
    return <NeedsOrganization title="Transactional" />;
  }

  return (
    <TransactionalLookupPage
      key={active.id}
      messageId={messageId}
      onLookup={(nextId) => {
        void navigate({
          replace: true,
          search: nextId === undefined ? {} : { messageId: nextId },
        });
      }}
      organization={active}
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
