import { createFileRoute } from "@tanstack/react-router";

import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";
import { NewTemplatePage } from "../../../templates/template-editor-page.tsx";
import { TEMPLATES_NEED_AN_ORGANIZATION } from "../../../templates/template-search.ts";

const NewTemplate = () => {
  const { active } = useOrganizations();

  if (!active) {
    return (
      <NeedsOrganization
        description={TEMPLATES_NEED_AN_ORGANIZATION}
        title="New template"
      />
    );
  }

  return <NewTemplatePage key={active.id} organization={active} />;
};

export const Route = createFileRoute("/_app/templates/new")({
  component: NewTemplate,
  head: () => ({ meta: [{ title: "New template – Mailquilt" }] }),
});
