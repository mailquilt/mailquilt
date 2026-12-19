import { IncomingWebhookIdSchema } from "@repo/domain";
import { createFileRoute } from "@tanstack/react-router";
import { Schema } from "effect";

import { NeedsOrganization } from "../../../../audience/needs-organization.tsx";
import { Redirect } from "../../../../layout/redirect.tsx";
import { IncomingWebhookDetailPage } from "../../../../organizations/incoming-webhook-page.tsx";
import { useOrganizations } from "../../../../organizations/organizations.tsx";

const isIncomingWebhookId = Schema.is(IncomingWebhookIdSchema);

const IncomingWebhookRoute = () => {
  const { active } = useOrganizations();
  const { webhookId } = Route.useParams();

  if (!isIncomingWebhookId(webhookId)) {
    return (
      <Redirect replace search={{ tab: "incoming-webhooks" }} to="/settings" />
    );
  }

  if (!active) {
    return (
      <NeedsOrganization
        description="Incoming webhooks belong to an organization. Name yours on Home first."
        title="Incoming webhook"
      />
    );
  }

  return (
    <IncomingWebhookDetailPage
      key={`${active.id}-${webhookId}`}
      organization={active}
      webhookId={webhookId}
    />
  );
};

export const Route = createFileRoute("/_app/settings/webhooks/$webhookId")({
  component: IncomingWebhookRoute,
  head: () => ({ meta: [{ title: "Incoming webhook – Mailquilt" }] }),
});
