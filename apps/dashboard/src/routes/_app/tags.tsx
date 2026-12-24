import { createFileRoute } from "@tanstack/react-router";

import { NeedsOrganization } from "../../audience/needs-organization.tsx";
import { TagsPage } from "../../audience/tags/tags-page.tsx";
import { useOrganizations } from "../../organizations/organizations.tsx";

const Tags = () => {
  const { active } = useOrganizations();

  if (!active) {
    return <NeedsOrganization title="Tags" />;
  }

  return <TagsPage key={active.id} organization={active} />;
};

export const Route = createFileRoute("/_app/tags")({
  component: Tags,
  head: () => ({ meta: [{ title: "Tags – Mailquilt" }] }),
});
