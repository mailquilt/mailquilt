import { postmarkProviderLayer } from "@repo/providers/postmark";
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";

import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Sends through Postmark's fixed REST API (`api.postmarkapp.com`) using the
 * platform's `fetch` without following redirects, checking
 * `api.postmarkapp.com` through `OutboundGuard` before each request (ADR 0010).
 */
export const PostmarkProviderLive = postmarkProviderLayer.pipe(
  Layer.provide(
    Layer.fresh(FetchHttpClient.layer).pipe(
      Layer.provide(
        Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })
      )
    )
  ),
  Layer.provide(OutboundGuardFromEnv)
);
