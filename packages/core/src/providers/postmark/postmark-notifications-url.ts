import type { OrganizationId, ProviderConnectionId } from "@repo/domain";

import { buildProviderWebhookUrl } from "../provider-webhook-url.ts";

/** Builds the permanent signed Postmark webhook URL for `(organizationId, providerConnectionId)`. */
export const buildPostmarkNotificationsUrl = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) =>
  buildProviderWebhookUrl(
    "postmark-notifications",
    "postmark",
    organizationId,
    providerConnectionId
  );
