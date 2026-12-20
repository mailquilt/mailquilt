import { mailtrapProviderLayer } from "@repo/providers/mailtrap";
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";

import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Sends through Mailtrap's fixed Bulk or Transactional REST API using the
 * platform's `fetch` without following redirects, checking
 * `bulk.api.mailtrap.io`, `send.api.mailtrap.io`, or `mailtrap.io` through
 * `OutboundGuard` before each request (ADR 0010).
 */
export const MailtrapProviderLive = mailtrapProviderLayer.pipe(
  Layer.provide(
    Layer.fresh(FetchHttpClient.layer).pipe(
      Layer.provide(
        Layer.succeed(FetchHttpClient.RequestInit, { redirect: "manual" })
      )
    )
  ),
  Layer.provide(OutboundGuardFromEnv)
);
