import type { ContactImportId } from "@repo/domain";
import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";

import { ContactImportPage } from "../../../audience/imports/contact-import-page.tsx";
import { decodeContactImportSearch } from "../../../audience/imports/contact-import-search.ts";
import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";
import { useOrganizationScopedSearch } from "../../../organizations/use-organization-scoped-search.ts";

const EMPTY_SEARCH: ReturnType<typeof decodeContactImportSearch> = {};

const clearSearch = () => EMPTY_SEARCH;

const ContactImport = () => {
  const { active } = useOrganizations();
  const navigate = Route.useNavigate();

  // WARNING: an import belongs to one Organization; switching keeps the page, clears the URL, and holds back the old importId until the URL catches up.
  const search = useOrganizationScopedSearch({
    navigate,
    organizationId: active?.id,
    sanitize: clearSearch,
    search: Route.useSearch(),
  });

  if (!active) {
    return <NeedsOrganization title="Import contacts" />;
  }

  return (
    <ContactImportPage
      importId={search.importId}
      key={active.id}
      onImportIdChange={(importId: ContactImportId | undefined) =>
        navigate({
          search: importId === undefined ? {} : { importId },
        })
      }
      organization={active}
    />
  );
};

export const Route = createFileRoute("/_app/contacts/import")({
  // WARNING: the router keeps every key validateSearch leaves out, so an address with a part it drops is replaced with the cleaned one (ADR 0012).
  beforeLoad: ({ search }) => {
    const cleaned = decodeContactImportSearch(search);

    if (!deepEqual(cleaned, search)) {
      throw redirect({ search: cleaned, to: "/contacts/import" });
    }
  },
  component: ContactImport,
  head: () => ({ meta: [{ title: "Import contacts – Mailquilt" }] }),
  validateSearch: decodeContactImportSearch,
});
