import { ListIdSchema } from "@repo/domain";
import { createFileRoute } from "@tanstack/react-router";
import { Schema } from "effect";

import { ListSettingsPage } from "../../../../audience/list-settings-page.tsx";
import { NeedsOrganization } from "../../../../audience/needs-organization.tsx";
import { Redirect } from "../../../../layout/redirect.tsx";
import { useOrganizations } from "../../../../organizations/organizations.tsx";

const isListId = Schema.is(ListIdSchema);

const ListSettings = () => {
  const { active } = useOrganizations();
  const { listId } = Route.useParams();

  if (!isListId(listId)) {
    return <Redirect replace to="/lists" />;
  }

  if (!active) {
    return <NeedsOrganization title="List settings" />;
  }

  return (
    <ListSettingsPage key={active.id} listId={listId} organization={active} />
  );
};

export const Route = createFileRoute("/_app/lists/$listId/")({
  component: ListSettings,
  head: () => ({ meta: [{ title: "List settings – Mailquilt" }] }),
});
