import { zeroBounceAddressVerifierLayer } from "@repo/providers/zerobounce";
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";

import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Verifies addresses through ZeroBounce using the platform's `fetch` without
 * following redirects, checking `api.zerobounce.net` through `OutboundGuard`
 * before each request (ADR 0010).
 */
export const AddressVerifierLive = zeroBounceAddressVerifierLayer.pipe(
  Layer.provide(
    Layer.fresh(FetchHttpClient.layer).pipe(
      Layer.provide(
        Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })
      )
    )
  ),
  Layer.provide(OutboundGuardFromEnv)
);
