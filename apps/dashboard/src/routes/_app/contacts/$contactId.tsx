import { ContactIdSchema } from "@repo/domain";
import { createFileRoute } from "@tanstack/react-router";
import { Schema } from "effect";

import { ContactDetailPage } from "../../../audience/contact-detail-page.tsx";
import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { Redirect } from "../../../layout/redirect.tsx";
import { useOrganizations } from "../../../organizations/organizations.tsx";

const isContactId = Schema.is(ContactIdSchema);

const ContactDetail = () => {
  const { active } = useOrganizations();
  const { contactId } = Route.useParams();

  if (!isContactId(contactId)) {
    return <Redirect replace to="/contacts" />;
  }

  if (!active) {
    return <NeedsOrganization title="Contact" />;
  }

  return (
    <ContactDetailPage
      contactId={contactId}
      key={`${active.id}:${contactId}`}
      organization={active}
    />
  );
};

export const Route = createFileRoute("/_app/contacts/$contactId")({
  component: ContactDetail,
  head: () => ({ meta: [{ title: "Contact – Mailquilt" }] }),
});
