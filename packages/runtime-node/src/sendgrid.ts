import { sendGridProviderLayer } from "@repo/providers/sendgrid";
import { Layer } from "effect";

import { noRedirectFetchHttpClientLayer } from "./http-client.ts";
import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Sends through SendGrid's fixed Email API v3 (`api.sendgrid.com`) using the
 * platform's `fetch` without following redirects, checking `api.sendgrid.com`
 * through `OutboundGuard` before each request (ADR 0010).
 */
export const SendGridProviderLive = sendGridProviderLayer.pipe(
  Layer.provide(noRedirectFetchHttpClientLayer),
  Layer.provide(OutboundGuardFromEnv)
);
