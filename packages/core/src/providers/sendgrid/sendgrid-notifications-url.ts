import type { OrganizationId, ProviderConnectionId } from "@repo/domain";

import { buildProviderWebhookUrl } from "../provider-webhook-url.ts";

/** Builds the permanent signed SendGrid Event Webhook URL for `(organizationId, providerConnectionId)`. */
export const buildSendGridNotificationsUrl = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) =>
  buildProviderWebhookUrl(
    "sendgrid-notifications",
    "sendgrid",
    organizationId,
    providerConnectionId
  );
