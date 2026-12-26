import { lettermintProviderLayer } from "@repo/providers/lettermint";
import { Layer } from "effect";

import { noRedirectFetchHttpClientLayer } from "./http-client.ts";
import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Sends through Lettermint's EU-sovereign REST API (`api.lettermint.co`) using
 * the platform's `fetch` without following redirects, checking
 * `api.lettermint.co` through `OutboundGuard` before each request (ADR 0010).
 */
export const LettermintProviderLive = lettermintProviderLayer.pipe(
  Layer.provide(noRedirectFetchHttpClientLayer),
  Layer.provide(OutboundGuardFromEnv)
);
