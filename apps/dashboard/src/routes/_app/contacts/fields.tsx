import { createFileRoute } from "@tanstack/react-router";

import { CustomFieldsPage } from "../../../audience/contacts/custom-fields-page.tsx";
import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";

const CustomFields = () => {
  const { active } = useOrganizations();

  if (!active) {
    return <NeedsOrganization title="Custom fields" />;
  }

  return <CustomFieldsPage key={active.id} organization={active} />;
};

export const Route = createFileRoute("/_app/contacts/fields")({
  component: CustomFields,
  head: () => ({ meta: [{ title: "Custom fields – Mailquilt" }] }),
});
