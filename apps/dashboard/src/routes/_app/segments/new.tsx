import { createFileRoute } from "@tanstack/react-router";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { NewSegmentPage } from "../../../audience/segments/segment-builder-page.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";

const NewSegment = () => {
  const { active } = useOrganizations();

  if (!active) {
    return <NeedsOrganization title="New segment" />;
  }

  return <NewSegmentPage key={active.id} organization={active} />;
};

export const Route = createFileRoute("/_app/segments/new")({
  component: NewSegment,
  head: () => ({ meta: [{ title: "New segment – Mailquilt" }] }),
});
