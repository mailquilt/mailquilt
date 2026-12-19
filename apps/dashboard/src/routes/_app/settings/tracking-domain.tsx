import { createFileRoute } from "@tanstack/react-router";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";
import { TrackingDomainPage } from "../../../organizations/tracking-domain-page.tsx";

const TrackingDomain = () => {
  const { active } = useOrganizations();

  if (!active) {
    return (
      <NeedsOrganization
        description="Tracking domains belong to an organization. Name yours on Home first."
        title="Tracking domain"
      />
    );
  }

  return <TrackingDomainPage key={active.id} organization={active} />;
};

export const Route = createFileRoute("/_app/settings/tracking-domain")({
  component: TrackingDomain,
  head: () => ({ meta: [{ title: "Tracking domain – Mailquilt" }] }),
});
