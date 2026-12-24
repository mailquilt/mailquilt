import type { OrganizationId, ProviderConnectionId } from "@repo/domain";
import { Effect } from "effect";

import { PublicUrl } from "../instance/instance-config.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import type { TokenPurpose } from "../security/signed-tokens.ts";

/** Builds a permanent signed provider webhook URL for `(organizationId, providerConnectionId)`. */
export const buildProviderWebhookUrl = (
  purpose: TokenPurpose,
  pathSegment: string,
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) =>
  Effect.gen(function* buildUrl() {
    const tokens = yield* SignedTokens;
    const { origin } = yield* PublicUrl;

    const token = yield* tokens.sign(
      purpose,
      [organizationId, providerConnectionId].join(".")
    );

    return `${origin}/api/webhooks/${pathSegment}?token=${token}`;
  });
