import { mailgunProviderLayer } from "@repo/providers/mailgun";
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";

import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Sends through Mailgun's fixed regional REST API using the platform's `fetch`
 * without following redirects, checking `api.mailgun.net` or
 * `api.eu.mailgun.net` through `OutboundGuard` before each request (ADR 0010).
 */
export const MailgunProviderLive = mailgunProviderLayer.pipe(
  Layer.provide(
    Layer.fresh(FetchHttpClient.layer).pipe(
      Layer.provide(
        Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })
      )
    )
  ),
  Layer.provide(OutboundGuardFromEnv)
);
