import type { OrganizationId, ProviderConnectionId } from "@repo/domain";
import { Effect } from "effect";

import { PublicUrl } from "../../instance/instance-config.ts";
import { SignedTokens } from "../../security/signed-tokens.ts";

/** Builds the permanent signed Mailgun webhook URL for `(organizationId, providerConnectionId)`. */
export const buildMailgunNotificationsUrl = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) =>
  Effect.gen(function* buildUrl() {
    const tokens = yield* SignedTokens;
    const { origin } = yield* PublicUrl;

    const token = yield* tokens.sign(
      "mailgun-notifications",
      [organizationId, providerConnectionId].join(".")
    );

    return `${origin}/api/webhooks/mailgun?token=${token}`;
  });
