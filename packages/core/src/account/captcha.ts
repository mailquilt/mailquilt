import type { AuthCaptchaProvider, SignupFormChallenge } from "@repo/domain";
import {
  Config,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
  Stream,
} from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { DeploymentMode } from "../instance/instance-config.ts";
import { OutboundGuard } from "../security/outbound-guard.ts";
import { readBoundedResponseText } from "../shared/bounded-response.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";

/** Name of the hidden honeypot input rendered when no captcha widget is active. */
export const HONEYPOT_FIELD_NAME = "website";

/** Form field name Cloudflare Turnstile posts its response token in. */
export const TURNSTILE_RESPONSE_FIELD = "cf-turnstile-response";

/** Cloudflare Turnstile server-side verification host. */
export const TURNSTILE_VERIFY_HOST = "challenges.cloudflare.com";

/** Cloudflare Turnstile server-side verification endpoint. */
export const TURNSTILE_VERIFY_URL = `https://${TURNSTILE_VERIFY_HOST}/turnstile/v0/siteverify`;

/** Cloudflare Turnstile client widget script URL. */
export const TURNSTILE_SCRIPT_URL = `https://${TURNSTILE_VERIFY_HOST}/turnstile/v0/api.js`;

/** Form field name hCaptcha posts its response token in. */
export const HCAPTCHA_RESPONSE_FIELD = "h-captcha-response";

/** hCaptcha server-side verification host. */
export const HCAPTCHA_VERIFY_HOST = "api.hcaptcha.com";

/** hCaptcha server-side verification endpoint. */
export const HCAPTCHA_VERIFY_URL = `https://${HCAPTCHA_VERIFY_HOST}/siteverify`;

/** hCaptcha client widget script URL. */
export const HCAPTCHA_SCRIPT_URL = "https://js.hcaptcha.com/1/api.js";

const HTTPS_PORT = 443;

const SITEVERIFY_TIMEOUT = Duration.seconds(5);

const SiteverifyResponse = Schema.Struct({
  hostname: Schema.optional(Schema.String),
  success: Schema.Boolean,
});

const decodeSiteverifyResponse = Schema.decodeEffect(
  Schema.fromJsonString(SiteverifyResponse)
);

/** Third-party captcha provider identifier. */
export type CaptchaProviderKind = "turnstile" | "hcaptcha";

/** Bot-protection fields submitted alongside a public signup or auth form. */
export interface CaptchaSubmission {
  /** Optional expected hostname returned by `siteverify` (case-insensitive exact match). */
  readonly expectedHostname?: string | null | undefined;
  /** The honeypot field value posted in `website`, or empty when absent. */
  readonly honeypot: string;
  /** The submitter's IP address, when known, forwarded to the verifier. */
  readonly remoteIp: string | null;
  /** The captcha token posted by the active widget, or empty when absent. */
  readonly token: string;
}

/** Site and secret keys for Cloudflare Turnstile. */
export interface TurnstileConfig {
  readonly secretKey: Redacted.Redacted;
  readonly siteKey: string;
}

/** Site and secret keys for hCaptcha. */
export interface HCaptchaConfig {
  readonly secretKey: Redacted.Redacted;
  readonly siteKey: string;
}

/** Public site keys for configured third-party captcha providers. */
export interface CaptchaSiteKeys {
  readonly hcaptcha: string | null;
  readonly turnstile: string | null;
}

/** Multi-provider captcha configuration. */
export interface CaptchaMultiConfig {
  readonly authProvider: AuthCaptchaProvider;
  readonly hcaptcha?: HCaptchaConfig | undefined;
  readonly turnstile?: TurnstileConfig | undefined;
}

/**
 * Port: bot protection for auth routes and public signup forms. Supports
 * Cloudflare Turnstile and hCaptcha simultaneously so individual Lists can
 * select self-hosted ALTCHA, hCaptcha, Turnstile, or honeypot (self-hosted),
 * while `AUTH_CAPTCHA_PROVIDER` selects the active auth-route challenge.
 */
export class Captcha extends Context.Service<
  Captcha,
  {
    /** Active captcha provider used for hosted auth routes (`turnstile`, `hcaptcha`, or `none`). */
    readonly authProvider: AuthCaptchaProvider;
    /** What hosted auth pages and legacy default signup forms render. */
    readonly challenge: SignupFormChallenge;
    /** Public site keys for configured third-party captcha providers (never secrets). */
    readonly siteKeys: CaptchaSiteKeys;
    /** Returns `true` when the submission passes the active auth bot check. */
    readonly verify: (submission: CaptchaSubmission) => Effect.Effect<boolean>;
    /** Returns `true` when the submission passes the named provider check (fails closed if unconfigured). */
    readonly verifyProvider: (
      provider: CaptchaProviderKind,
      submission: CaptchaSubmission
    ) => Effect.Effect<boolean>;
  }
>()("@repo/core/Captcha") {}

const matchesExpectedHostname = (
  actual: string | undefined,
  expected: string | null | undefined
) => {
  const trimmedExpected = expected?.trim() ?? "";

  if (trimmedExpected === "") {
    return true;
  }

  return (
    actual !== undefined &&
    actual.trim().toLowerCase() === trimmedExpected.toLowerCase()
  );
};

const makeSiteverifyVerifier =
  (params: {
    readonly guard: {
      readonly check: (
        host: string,
        port: number
      ) => Effect.Effect<unknown, unknown>;
    };
    readonly host: string;
    readonly http: HttpClient.HttpClient;
    readonly includeSiteKey: boolean;
    readonly label: string;
    readonly secretKey: Redacted.Redacted;
    readonly siteKey: string;
    readonly url: string;
  }) =>
  (submission: CaptchaSubmission) => {
    const token = submission.token.trim();

    if (token === "") {
      return Effect.succeed(false);
    }

    return Effect.gen(function* verifyWithProvider() {
      yield* params.guard.check(params.host, HTTPS_PORT);

      const fields: [string, string][] = [
        ["secret", Redacted.value(params.secretKey)],
        ["response", token],
      ];

      if (params.includeSiteKey) {
        fields.push(["sitekey", params.siteKey]);
      }

      if (submission.remoteIp !== null && submission.remoteIp !== "") {
        fields.push(["remoteip", submission.remoteIp]);
      }

      const request = HttpClientRequest.post(params.url).pipe(
        HttpClientRequest.bodyUrlParams(fields)
      );

      const response = yield* params.http.execute(request).pipe(
        Effect.provideService(FetchHttpClient.RequestInit, {
          redirect: "manual",
        })
      );

      if (response.status < 200 || response.status >= 300) {
        yield* response.stream.pipe(
          Stream.take(1),
          Stream.runDrain,
          Effect.ignore
        );

        return yield* Effect.fail(
          new Error(
            `${params.label} siteverify returned HTTP ${response.status}`
          )
        );
      }

      const body = yield* readBoundedResponseText(
        response,
        `${params.label} siteverify`
      );

      const parsed = yield* decodeSiteverifyResponse(body);

      if (!parsed.success) {
        return false;
      }

      return matchesExpectedHostname(
        parsed.hostname,
        submission.expectedHostname
      );
    }).pipe(
      Effect.timeout(SITEVERIFY_TIMEOUT),
      catchNonInterruptCause(() =>
        Effect.logWarning(
          `${params.label} verification failed; rejecting submission`
        ).pipe(Effect.as(false))
      )
    );
  };

const honeypotVerify = (submission: CaptchaSubmission) =>
  Effect.succeed(submission.honeypot.trim() === "");

const honeypotChallenge: SignupFormChallenge = {
  fieldName: HONEYPOT_FIELD_NAME,
  kind: "honeypot",
};

/** Honeypot-based `Captcha` adapter: passes only when the hidden field is left empty. */
export const HoneypotCaptchaLive = Layer.succeed(Captcha, {
  authProvider: "none",
  challenge: honeypotChallenge,
  siteKeys: { hcaptcha: null, turnstile: null },
  verify: honeypotVerify,
  verifyProvider: () => Effect.succeed(false),
});

/**
 * Multi-provider `Captcha` layer supporting simultaneous Cloudflare Turnstile
 * and hCaptcha configuration with `OutboundGuard`-checked `siteverify` calls,
 * `redirect: "manual"`, 5-second timeout, and fail-closed verification.
 */
export const multiProviderCaptchaLayer = (config: CaptchaMultiConfig) =>
  Layer.effect(
    Captcha,
    Effect.gen(function* makeMultiProviderCaptcha() {
      const http = yield* HttpClient.HttpClient;
      const guard = yield* OutboundGuard;

      const verifyTurnstile =
        config.turnstile === undefined
          ? undefined
          : makeSiteverifyVerifier({
              guard,
              host: TURNSTILE_VERIFY_HOST,
              http,
              includeSiteKey: false,
              label: "Turnstile",
              secretKey: config.turnstile.secretKey,
              siteKey: config.turnstile.siteKey,
              url: TURNSTILE_VERIFY_URL,
            });

      const verifyHCaptcha =
        config.hcaptcha === undefined
          ? undefined
          : makeSiteverifyVerifier({
              guard,
              host: HCAPTCHA_VERIFY_HOST,
              http,
              includeSiteKey: true,
              label: "hCaptcha",
              secretKey: config.hcaptcha.secretKey,
              siteKey: config.hcaptcha.siteKey,
              url: HCAPTCHA_VERIFY_URL,
            });

      let challenge: SignupFormChallenge = honeypotChallenge;

      if (
        config.authProvider === "turnstile" &&
        config.turnstile !== undefined
      ) {
        challenge = {
          kind: "turnstile",
          siteKey: config.turnstile.siteKey,
        };
      } else if (
        config.authProvider === "hcaptcha" &&
        config.hcaptcha !== undefined
      ) {
        challenge = {
          kind: "hcaptcha",
          siteKey: config.hcaptcha.siteKey,
        };
      }

      const verifyProvider = (
        provider: CaptchaProviderKind,
        submission: CaptchaSubmission
      ) => {
        if (provider === "turnstile") {
          return verifyTurnstile === undefined
            ? Effect.succeed(false)
            : verifyTurnstile(submission);
        }

        return verifyHCaptcha === undefined
          ? Effect.succeed(false)
          : verifyHCaptcha(submission);
      };

      const verify = (submission: CaptchaSubmission) => {
        if (config.authProvider === "turnstile") {
          return verifyProvider("turnstile", submission);
        }

        if (config.authProvider === "hcaptcha") {
          return verifyProvider("hcaptcha", submission);
        }

        return honeypotVerify(submission);
      };

      return {
        authProvider: config.authProvider,
        challenge,
        siteKeys: {
          hcaptcha: config.hcaptcha?.siteKey ?? null,
          turnstile: config.turnstile?.siteKey ?? null,
        },
        verify,
        verifyProvider,
      };
    })
  );

/**
 * Cloudflare Turnstile `Captcha` adapter. Verifies `cf-turnstile-response`
 * against Turnstile's `siteverify` API through `OutboundGuard` with a
 * 5-second timeout and fails closed on upstream errors.
 */
export const turnstileCaptchaLayer = (config: TurnstileConfig) =>
  multiProviderCaptchaLayer({
    authProvider: "turnstile",
    turnstile: config,
  });

/**
 * hCaptcha `Captcha` adapter. Verifies `h-captcha-response` against hCaptcha's
 * `siteverify` API (including `sitekey`) through `OutboundGuard` with a
 * 5-second timeout and fails closed on upstream errors.
 */
export const hcaptchaCaptchaLayer = (config: HCaptchaConfig) =>
  multiProviderCaptchaLayer({
    authProvider: "hcaptcha",
    hcaptcha: config,
  });

const parseOptionalKeyPair = (
  siteKey: string | undefined,
  secretKey: string | undefined,
  siteKeyEnv: string,
  secretKeyEnv: string
) => {
  const trimmedSiteKey = siteKey?.trim() ?? "";
  const trimmedSecretKey = secretKey?.trim() ?? "";

  if (trimmedSiteKey === "" && trimmedSecretKey === "") {
    return Effect.succeed(Option.none<TurnstileConfig>());
  }

  if (trimmedSiteKey === "" || trimmedSecretKey === "") {
    return Effect.die(
      new Error(`Set both ${siteKeyEnv} and ${secretKeyEnv}, or neither`)
    );
  }

  return Effect.succeed(
    Option.some({
      secretKey: Redacted.make(trimmedSecretKey),
      siteKey: trimmedSiteKey,
    })
  );
};

const resolveAuthProvider = (
  rawProvider: string | undefined,
  hasTurnstile: boolean,
  hasHCaptcha: boolean,
  hosted: boolean
) => {
  const normalized = rawProvider?.trim().toLowerCase() ?? "";

  let resolved: AuthCaptchaProvider;

  if (normalized === "") {
    if (hasTurnstile) {
      resolved = "turnstile";
    } else if (hasHCaptcha) {
      resolved = "hcaptcha";
    } else {
      resolved = "none";
    }
  } else if (
    normalized === "turnstile" ||
    normalized === "hcaptcha" ||
    normalized === "none"
  ) {
    resolved = normalized;
  } else {
    return Effect.die(
      new Error(
        `Invalid AUTH_CAPTCHA_PROVIDER "${rawProvider?.trim()}". Expected "turnstile", "hcaptcha", or "none".`
      )
    );
  }

  if (resolved === "turnstile" && !hasTurnstile) {
    return Effect.die(
      new Error(
        "AUTH_CAPTCHA_PROVIDER=turnstile requires TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY"
      )
    );
  }

  if (resolved === "hcaptcha" && !hasHCaptcha) {
    return Effect.die(
      new Error(
        "AUTH_CAPTCHA_PROVIDER=hcaptcha requires HCAPTCHA_SITE_KEY and HCAPTCHA_SECRET_KEY"
      )
    );
  }

  if (hosted && resolved === "none") {
    return Effect.die(
      new Error(
        "MAILQUILT_HOSTED=true requires a captcha provider (set TURNSTILE_SITE_KEY/TURNSTILE_SECRET_KEY or HCAPTCHA_SITE_KEY/HCAPTCHA_SECRET_KEY)"
      )
    );
  }

  return Effect.succeed(resolved);
};

/**
 * Builds `Captcha` from `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`,
 * `HCAPTCHA_SITE_KEY`, `HCAPTCHA_SECRET_KEY`, `AUTH_CAPTCHA_PROVIDER`, and
 * `DeploymentMode`. Preserves existing Turnstile precedence when both
 * providers are configured and `AUTH_CAPTCHA_PROVIDER` is unset. Fails fast on
 * partial key pairs, invalid `AUTH_CAPTCHA_PROVIDER`, or missing keys on hosted.
 */
export const CaptchaFromEnv = Layer.unwrap(
  Effect.gen(function* captchaFromEnv() {
    const { hosted } = yield* DeploymentMode;

    const turnstileSiteKey = yield* Config.option(
      Config.String("TURNSTILE_SITE_KEY")
    ).pipe(Effect.orDie);

    const turnstileSecretKey = yield* Config.option(
      Config.Redacted("TURNSTILE_SECRET_KEY")
    ).pipe(Effect.orDie);

    const hcaptchaSiteKey = yield* Config.option(
      Config.String("HCAPTCHA_SITE_KEY")
    ).pipe(Effect.orDie);

    const hcaptchaSecretKey = yield* Config.option(
      Config.Redacted("HCAPTCHA_SECRET_KEY")
    ).pipe(Effect.orDie);

    const rawAuthProvider = yield* Config.option(
      Config.String("AUTH_CAPTCHA_PROVIDER")
    ).pipe(Effect.orDie);

    const turnstile = yield* parseOptionalKeyPair(
      Option.getOrUndefined(turnstileSiteKey),
      turnstileSecretKey.pipe(
        Option.map(Redacted.value),
        Option.getOrUndefined
      ),
      "TURNSTILE_SITE_KEY",
      "TURNSTILE_SECRET_KEY"
    );

    const hcaptcha = yield* parseOptionalKeyPair(
      Option.getOrUndefined(hcaptchaSiteKey),
      hcaptchaSecretKey.pipe(Option.map(Redacted.value), Option.getOrUndefined),
      "HCAPTCHA_SITE_KEY",
      "HCAPTCHA_SECRET_KEY"
    );

    const authProvider = yield* resolveAuthProvider(
      Option.getOrUndefined(rawAuthProvider),
      Option.isSome(turnstile),
      Option.isSome(hcaptcha),
      hosted
    );

    if (Option.isNone(turnstile) && Option.isNone(hcaptcha)) {
      return HoneypotCaptchaLive;
    }

    return multiProviderCaptchaLayer({
      authProvider,
      hcaptcha: Option.getOrUndefined(hcaptcha),
      turnstile: Option.getOrUndefined(turnstile),
    });
  })
);
