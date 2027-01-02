import { createFileRoute } from "@tanstack/react-router";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { SunsetPolicyPage } from "../../../audience/sunset/sunset-page.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";

const AutomatedSunset = () => {
  const { active } = useOrganizations();

  if (!active) {
    return <NeedsOrganization title="Automated sunset" />;
  }

  return <SunsetPolicyPage key={active.id} organization={active} />;
};

export const Route = createFileRoute("/_app/contacts/sunset")({
  component: AutomatedSunset,
  head: () => ({ meta: [{ title: "Automated sunset – Mailquilt" }] }),
});
