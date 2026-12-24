import type { OrganizationId, ProviderConnectionId } from "@repo/domain";

import { buildProviderWebhookUrl } from "../provider-webhook-url.ts";

/** Builds the permanent signed Mailgun webhook URL for `(organizationId, providerConnectionId)`. */
export const buildMailgunNotificationsUrl = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) =>
  buildProviderWebhookUrl(
    "mailgun-notifications",
    "mailgun",
    organizationId,
    providerConnectionId
  );
