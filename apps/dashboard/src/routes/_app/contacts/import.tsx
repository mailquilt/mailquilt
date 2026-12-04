import type { ContactImportId } from "@repo/domain";
import { createFileRoute, deepEqual, redirect } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { ContactImportPage } from "../../../audience/contact-import-page.tsx";
import { decodeContactImportSearch } from "../../../audience/contact-import-search.ts";
import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";

const ContactImport = () => {
  const { active } = useOrganizations();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const shownFor = useRef(active?.id);

  // WARNING: an import belongs to one Organization; switching keeps the page but must drop its ID.
  useEffect(() => {
    if (shownFor.current !== active?.id) {
      shownFor.current = active?.id;
      navigate({ replace: true, search: {} });
    }
  }, [active?.id, navigate]);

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
