import { AddressVerifier } from "@repo/core";
import type { AddressVerificationVendor } from "@repo/domain";
import { Effect, Layer } from "effect";

import { makeBouncerClient } from "./bouncer.ts";
import { makeMillionVerifierClient } from "./millionverifier.ts";
import { makeZeroBounceClient } from "./zerobounce.ts";

/**
 * Multi-vendor implementation of the vendor-neutral `AddressVerifier` port,
 * dispatching each request to its fixed-host adapter (ZeroBounce,
 * MillionVerifier, or Bouncer) through `OutboundGuard` (ADR 0010).
 */
export const addressVerifierLayer = Layer.effect(
  AddressVerifier,
  Effect.gen(function* buildMultiVendorAddressVerifier() {
    const clients = {
      bouncer: yield* makeBouncerClient,
      millionverifier: yield* makeMillionVerifierClient,
      zerobounce: yield* makeZeroBounceClient,
    } as const;

    const clientFor = (vendor: AddressVerificationVendor) => clients[vendor];

    return {
      validateCredentials: (vendor, apiKey) =>
        clientFor(vendor).validateCredentials(apiKey),
      verify: (vendor, apiKey, email) =>
        clientFor(vendor).verify(apiKey, email),
    };
  })
);
