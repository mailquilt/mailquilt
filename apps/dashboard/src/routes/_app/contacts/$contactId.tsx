import { ContactIdSchema } from "@repo/domain";
import { createFileRoute } from "@tanstack/react-router";
import { Schema } from "effect";

import { contactQueryOptions } from "../../../audience/audience-api.ts";
import { ContactDetailPage } from "../../../audience/contacts/contact-detail-page.tsx";
import { NeedsOrganization } from "../../../audience/needs-organization.tsx";
import { Redirect } from "../../../layout/redirect.tsx";
import {
  resolveCachedActiveOrganizationId,
  useOrganizations,
} from "../../../organizations/organizations.tsx";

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
  loader: ({ context, params }) => {
    const queryClient = context?.queryClient;

    if (queryClient === undefined || !isContactId(params.contactId)) {
      return;
    }

    const organizationId = resolveCachedActiveOrganizationId(queryClient);

    if (organizationId === null) {
      return;
    }

    void queryClient
      .ensureQueryData(contactQueryOptions(organizationId, params.contactId))
      .catch(() => null);
  },
});
