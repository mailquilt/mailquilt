import { createFileRoute } from "@tanstack/react-router";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { AUTOMATIONS_NEED_AN_ORGANIZATION } from "../../../automations/automation-search.ts";
import { AutomationsPage } from "../../../automations/automations-page.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";

const Automations = () => {
  const { active } = useOrganizations();

  if (!active) {
    return (
      <NeedsOrganization
        description={AUTOMATIONS_NEED_AN_ORGANIZATION}
        title="Automations"
      />
    );
  }

  return <AutomationsPage key={active.id} organization={active} />;
};

export const Route = createFileRoute("/_app/automations/")({
  component: Automations,
  head: () => ({ meta: [{ title: "Automations - Mailquilt" }] }),
});
