import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { flow } from "effect";

import {
  consistentSearch,
  decodeContactSearch,
} from "../../../audience/contacts/contact-search.ts";
import type { ContactSearch } from "../../../audience/contacts/contact-search.ts";
import { ContactsPage } from "../../../audience/contacts/contacts-page.tsx";
import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";
import { useOrganizationScopedSearch } from "../../../organizations/use-organization-scoped-search.ts";

const EMPTY_SEARCH: ContactSearch = {};
const clearSearch = () => EMPTY_SEARCH;

const Contacts = () => {
  const { active } = useOrganizations();
  const navigate = Route.useNavigate();

  // WARNING: a List and cursors belong to one Organization; switching keeps the page, clears the URL, and holds back the old search until the URL catches up.
  const search = useOrganizationScopedSearch({
    navigate,
    organizationId: active?.id,
    sanitize: clearSearch,
    search: Route.useSearch(),
  });

  if (!active) {
    return <NeedsOrganization title="Contacts" />;
  }

  return (
    <ContactsPage
      key={active.id}
      onSearch={(
        next: ContactSearch,
        options?: { readonly replace?: boolean }
      ) => navigate({ replace: options?.replace, search: next })}
      organization={active}
      search={search}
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
