import { ListIdSchema } from "@repo/domain";
import { createFileRoute } from "@tanstack/react-router";
import { Schema } from "effect";

import { SignupFormPage } from "../../../../audience/lists/signup-form-page.tsx";
import { NeedsOrganization } from "../../../../audience/needs-organization.tsx";
import { Redirect } from "../../../../layout/redirect.tsx";
import { useOrganizations } from "../../../../organizations/organizations.tsx";

const isListId = Schema.is(ListIdSchema);

const ListSignupForm = () => {
  const { active } = useOrganizations();
  const { listId } = Route.useParams();

  if (!isListId(listId)) {
    return <Redirect replace to="/lists" />;
  }

  if (!active) {
    return <NeedsOrganization title="Signup form" />;
  }

  return (
    <SignupFormPage key={active.id} listId={listId} organization={active} />
  );
};

export const Route = createFileRoute("/_app/lists/$listId/signup-form")({
  component: ListSignupForm,
  head: () => ({ meta: [{ title: "Signup form – Mailquilt" }] }),
});
