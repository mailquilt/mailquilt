import { addressVerifierLayer } from "@repo/providers/address-verifier";
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";

import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Verifies addresses through the Organization's configured BYO vendor
 * (ZeroBounce, MillionVerifier, or Bouncer) using the platform's `fetch`
 * without following redirects, checking each vendor's fixed official host
 * through `OutboundGuard` before every request (ADR 0010).
 */
export const AddressVerifierLive = addressVerifierLayer.pipe(
  Layer.provide(
    Layer.fresh(FetchHttpClient.layer).pipe(
      Layer.provide(
        Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })
      )
    )
  ),
  Layer.provide(OutboundGuardFromEnv)
);
