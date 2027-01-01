import { CaptchaFromEnv } from "@repo/core";
import { Layer } from "effect";

import { noRedirectFetchHttpClientLayer } from "./http-client.ts";
import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Multi-provider `Captcha` adapter (`TURNSTILE_*`, `HCAPTCHA_*`, and
 * `AUTH_CAPTCHA_PROVIDER`) routed through `OutboundGuardFromEnv` with
 * `redirect: "manual"` (ADR 0010).
 */
export const CaptchaLive = CaptchaFromEnv.pipe(
  Layer.provide(OutboundGuardFromEnv),
  Layer.provide(noRedirectFetchHttpClientLayer)
);
