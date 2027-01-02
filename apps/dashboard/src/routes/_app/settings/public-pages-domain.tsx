import { createFileRoute } from "@tanstack/react-router";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { PublicPagesDomainPage } from "../../../domains/public-pages-domain-page.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";

const PublicPagesDomain = () => {
  const { active } = useOrganizations();

  if (!active) {
    return (
      <NeedsOrganization
        description="Public pages domains belong to an organization. Name yours on Home first."
        title="Public pages domain"
      />
    );
  }

  return <PublicPagesDomainPage key={active.id} organization={active} />;
};

export const Route = createFileRoute("/_app/settings/public-pages-domain")({
  component: PublicPagesDomain,
  head: () => ({ meta: [{ title: "Public pages domain – Mailquilt" }] }),
});
