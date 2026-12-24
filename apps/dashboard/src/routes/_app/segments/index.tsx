import { createFileRoute } from "@tanstack/react-router";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { SegmentsPage } from "../../../audience/segments/segments-page.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";

const Segments = () => {
  const { active } = useOrganizations();

  if (!active) {
    return <NeedsOrganization title="Segments" />;
  }

  return <SegmentsPage key={active.id} organization={active} />;
};

export const Route = createFileRoute("/_app/segments/")({
  component: Segments,
  head: () => ({ meta: [{ title: "Segments – Mailquilt" }] }),
});
