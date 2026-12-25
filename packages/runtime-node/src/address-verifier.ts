import { addressVerifierLayer } from "@repo/providers/address-verifier";
import { Layer } from "effect";

import { noRedirectFetchHttpClientLayer } from "./http-client.ts";
import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Verifies addresses through the Organization's configured BYO vendor
 * (ZeroBounce, MillionVerifier, or Bouncer) using the platform's `fetch`
 * without following redirects, checking each vendor's fixed official host
 * through `OutboundGuard` before every request (ADR 0010).
 */
export const AddressVerifierLive = addressVerifierLayer.pipe(
  Layer.provide(noRedirectFetchHttpClientLayer),
  Layer.provide(OutboundGuardFromEnv)
);
