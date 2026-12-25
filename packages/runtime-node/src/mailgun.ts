import { mailgunProviderLayer } from "@repo/providers/mailgun";
import { Layer } from "effect";

import { noRedirectFetchHttpClientLayer } from "./http-client.ts";
import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Sends through Mailgun's fixed regional REST API using the platform's `fetch`
 * without following redirects, checking `api.mailgun.net` or
 * `api.eu.mailgun.net` through `OutboundGuard` before each request (ADR 0010).
 */
export const MailgunProviderLive = mailgunProviderLayer.pipe(
  Layer.provide(noRedirectFetchHttpClientLayer),
  Layer.provide(OutboundGuardFromEnv)
);
