import { Context } from "effect";
import type { Option, Redacted } from "effect";

/**
 * Configuration for the internal reverse-proxy TLS allow endpoint
 * (`GET /api/internal/tls-allow`). When `secret` is `Option.none()` (i.e.
 * `TLS_ALLOW_SECRET` is unset), the endpoint stays disabled.
 */
export class TlsAllowConfig extends Context.Service<
  TlsAllowConfig,
  {
    readonly secret: Option.Option<Redacted.Redacted<string>>;
  }
>()("@repo/core/TlsAllowConfig") {}
