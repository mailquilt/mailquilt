import { createFileRoute } from "@tanstack/react-router";

import { ContactImportPage } from "../../../audience/contact-import-page.tsx";
import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";

const ContactImport = () => {
  const { active } = useOrganizations();

  if (!active) {
    return <NeedsOrganization title="Import contacts" />;
  }

  return <ContactImportPage key={active.id} organization={active} />;
};

export const Route = createFileRoute("/_app/contacts/import")({
  component: ContactImport,
  head: () => ({ meta: [{ title: "Import contacts – Mailquilt" }] }),
});
