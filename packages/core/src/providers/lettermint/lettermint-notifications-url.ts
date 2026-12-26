import type { OrganizationId, ProviderConnectionId } from "@repo/domain";

import { buildProviderWebhookUrl } from "../provider-webhook-url.ts";

/** Builds the permanent signed Lettermint webhook URL for `(organizationId, providerConnectionId)`. */
export const buildLettermintNotificationsUrl = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) =>
  buildProviderWebhookUrl(
    "lettermint-notifications",
    "lettermint",
    organizationId,
    providerConnectionId
  );
