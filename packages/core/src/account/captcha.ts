import type { SignupFormChallenge } from "@repo/domain";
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
import { HttpClient, HttpClientRequest } from "effect/http";

import { DeploymentMode } from "../instance/instance-config.ts";
import { readBoundedResponseText } from "../shared/bounded-response.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";

/** Name of the hidden honeypot input rendered when Turnstile isn't configured. */
export const HONEYPOT_FIELD_NAME = "website";

/** Form field name Cloudflare Turnstile posts its response token in. */
export const TURNSTILE_RESPONSE_FIELD = "cf-turnstile-response";

/** Cloudflare Turnstile server-side verification endpoint. */
export const TURNSTILE_VERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** Cloudflare Turnstile client widget script URL. */
export const TURNSTILE_SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js";

const TURNSTILE_TIMEOUT = Duration.seconds(5);

const TurnstileVerifyResponse = Schema.Struct({
  success: Schema.Boolean,
});

const decodeTurnstileResponse = Schema.decodeEffect(
  Schema.fromJsonString(TurnstileVerifyResponse)
);

/** Bot-protection fields submitted alongside a public signup form. */
export interface CaptchaSubmission {
  /** The Turnstile token posted in `cf-turnstile-response`, or empty when absent. */
  readonly token: string;
  /** The honeypot field value posted in `website`, or empty when absent. */
  readonly honeypot: string;
  /** The submitter's IP address, when known, forwarded to Turnstile. */
  readonly remoteIp: string | null;
}

/** Turnstile site and secret keys. */
export interface TurnstileConfig {
  readonly siteKey: string;
  readonly secretKey: Redacted.Redacted;
}

/**
 * Port: bot protection for public signup forms. Uses Cloudflare Turnstile when
 * configured (`TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`), and a hidden
 * honeypot field otherwise.
 */
export class Captcha extends Context.Service<
  Captcha,
  {
    /** What the hosted signup page and embeddable form render. */
    readonly challenge: SignupFormChallenge;
    /** Returns `true` when the submission passes the active bot check. */
    readonly verify: (submission: CaptchaSubmission) => Effect.Effect<boolean>;
  }
>()("@repo/core/Captcha") {}

/** Honeypot-based `Captcha` adapter: passes only when the hidden field is left empty. */
export const HoneypotCaptchaLive = Layer.succeed(Captcha, {
  challenge: {
    fieldName: HONEYPOT_FIELD_NAME,
    kind: "honeypot",
  },
  verify: (submission) => Effect.succeed(submission.honeypot.trim() === ""),
});

/**
 * Cloudflare Turnstile `Captcha` adapter. Verifies `cf-turnstile-response`
 * against Turnstile's `siteverify` API with a 5-second timeout and fails
 * closed with a warning log on upstream errors.
 */
export const turnstileCaptchaLayer = (config: TurnstileConfig) =>
  Layer.effect(
    Captcha,
    Effect.gen(function* makeTurnstileCaptcha() {
      const http = yield* HttpClient.HttpClient;

      return {
        challenge: {
          kind: "turnstile" as const,
          siteKey: config.siteKey,
        },
        verify: (submission) => {
          const token = submission.token.trim();

          if (token === "") {
            return Effect.succeed(false);
          }

          return Effect.gen(function* verifyTurnstile() {
            const fields: [string, string][] = [
              ["secret", Redacted.value(config.secretKey)],
              ["response", token],
            ];

            if (submission.remoteIp !== null && submission.remoteIp !== "") {
              fields.push(["remoteip", submission.remoteIp]);
            }

            const request = HttpClientRequest.post(TURNSTILE_VERIFY_URL).pipe(
              HttpClientRequest.bodyUrlParams(fields)
            );

            const response = yield* http.execute(request);

            if (response.status < 200 || response.status >= 300) {
              yield* response.stream.pipe(
                Stream.take(1),
                Stream.runDrain,
                Effect.ignore
              );

              return yield* Effect.fail(
                new Error(
                  `Turnstile siteverify returned HTTP ${response.status}`
                )
              );
            }

            const body = yield* readBoundedResponseText(
              response,
              "Turnstile siteverify"
            );

            const parsed = yield* decodeTurnstileResponse(body);

            return parsed.success;
          }).pipe(
            Effect.timeout(TURNSTILE_TIMEOUT),
            catchNonInterruptCause(() =>
              Effect.logWarning(
                "Turnstile verification failed; rejecting signup submission"
              ).pipe(Effect.as(false))
            )
          );
        },
      };
    })
  );

/**
 * Validates optional Turnstile environment variables (`TURNSTILE_SITE_KEY` and
 * `TURNSTILE_SECRET_KEY`). Dies if only one is set, or if `hosted` is `true`
 * and Turnstile is not configured.
 */
export const parseOptionalTurnstile = (
  siteKey: string | undefined,
  secretKey: string | undefined,
  hosted: boolean
) => {
  const trimmedSiteKey = siteKey?.trim() ?? "";
  const trimmedSecretKey = secretKey?.trim() ?? "";

  if (trimmedSiteKey === "" && trimmedSecretKey === "") {
    if (hosted) {
      return Effect.die(
        new Error(
          "MAILQUILT_HOSTED=true requires TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY"
        )
      );
    }

    return Effect.succeed(Option.none<TurnstileConfig>());
  }

  if (trimmedSiteKey === "" || trimmedSecretKey === "") {
    return Effect.die(
      new Error(
        "Set both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY, or neither"
      )
    );
  }

  return Effect.succeed(
    Option.some({
      secretKey: Redacted.make(trimmedSecretKey),
      siteKey: trimmedSiteKey,
    })
  );
};

/**
 * Builds `Captcha` from `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` and
 * `DeploymentMode`: Turnstile when configured, honeypot otherwise. On hosted
 * (`MAILQUILT_HOSTED=true`), missing Turnstile keys stop startup.
 */
export const CaptchaFromEnv = Layer.unwrap(
  Effect.gen(function* captchaFromEnv() {
    const { hosted } = yield* DeploymentMode;

    const siteKey = yield* Config.option(
      Config.String("TURNSTILE_SITE_KEY")
    ).pipe(Effect.orDie);

    const secretKey = yield* Config.option(
      Config.Redacted("TURNSTILE_SECRET_KEY")
    ).pipe(Effect.orDie);

    const turnstile = yield* parseOptionalTurnstile(
      Option.getOrUndefined(siteKey),
      secretKey.pipe(Option.map(Redacted.value), Option.getOrUndefined),
      hosted
    );

    return Option.match(turnstile, {
      onNone: () => HoneypotCaptchaLive,
      onSome: (config) => turnstileCaptchaLayer(config),
    });
  })
);
