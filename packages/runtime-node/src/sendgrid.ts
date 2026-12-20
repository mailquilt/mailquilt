import { sendGridProviderLayer } from "@repo/providers/sendgrid";
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";

import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Sends through SendGrid's fixed Email API v3 (`api.sendgrid.com`) using the
 * platform's `fetch` without following redirects, checking `api.sendgrid.com`
 * through `OutboundGuard` before each request (ADR 0010).
 */
export const SendGridProviderLive = sendGridProviderLayer.pipe(
  Layer.provide(
    Layer.fresh(FetchHttpClient.layer).pipe(
      Layer.provide(
        Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })
      )
    )
  ),
  Layer.provide(OutboundGuardFromEnv)
);
