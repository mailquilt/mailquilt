import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { flow } from "effect";
import { useEffect, useState } from "react";

import {
  consistentSearch,
  decodeContactSearch,
} from "../../../audience/contacts/contact-search.ts";
import type { ContactSearch } from "../../../audience/contacts/contact-search.ts";
import { ContactsPage } from "../../../audience/contacts/contacts-page.tsx";
import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";

const EMPTY_SEARCH: ContactSearch = {};

const Contacts = () => {
  const { active } = useOrganizations();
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

  // WARNING: a List and cursors belong to one Organization; switching keeps the page, clears the URL, and holds back the old search until the URL catches up.
  useEffect(() => {
    if (organizationChanged && !searchIsEmpty) {
      void navigate({ replace: true, search: {} });
    }
  }, [navigate, organizationChanged, searchIsEmpty]);

  if (!active) {
    return <NeedsOrganization title="Contacts" />;
  }

  return (
    <ContactsPage
      key={active.id}
      onSearch={(next: ContactSearch) => navigate({ search: next })}
      organization={active}
      search={organizationChanged ? EMPTY_SEARCH : search}
    />
  );
};

const readSearch = flow(decodeContactSearch, consistentSearch);

export const Route = createFileRoute("/_app/contacts/")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = readSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/contacts" });
    }
  },
  component: Contacts,
  head: () => ({ meta: [{ title: "Contacts – Mailquilt" }] }),
  validateSearch: readSearch,
});
