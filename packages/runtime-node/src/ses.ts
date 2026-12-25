import { sesProviderLayer } from "@repo/providers/ses";
import { Layer } from "effect";

import { noRedirectFetchHttpClientLayer } from "./http-client.ts";
import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Sends through Amazon SES using the platform's `fetch` without following
 * redirects, checking AWS's fixed regional SES/STS hosts through
 * `OutboundGuard` (ADR 0010).
 */
export const SesProviderLive = sesProviderLayer.pipe(
  Layer.provide(noRedirectFetchHttpClientLayer),
  Layer.provide(OutboundGuardFromEnv)
);
