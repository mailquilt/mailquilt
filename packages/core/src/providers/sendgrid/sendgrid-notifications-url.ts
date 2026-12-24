import type { OrganizationId, ProviderConnectionId } from "@repo/domain";
import { Effect } from "effect";

import { PublicUrl } from "../../instance/instance-config.ts";
import { SignedTokens } from "../../security/signed-tokens.ts";

/** Builds the permanent signed SendGrid Event Webhook URL for `(organizationId, providerConnectionId)`. */
export const buildSendGridNotificationsUrl = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) =>
  Effect.gen(function* buildUrl() {
    const tokens = yield* SignedTokens;
    const { origin } = yield* PublicUrl;

    const token = yield* tokens.sign(
      "sendgrid-notifications",
      [organizationId, providerConnectionId].join(".")
    );

    return `${origin}/api/webhooks/sendgrid?token=${token}`;
  });
