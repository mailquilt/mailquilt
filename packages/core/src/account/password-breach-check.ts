import { Context, Duration, Effect, Layer, Stream } from "effect";
import { Digest } from "effect/crypto";
import { HttpClient, HttpClientRequest } from "effect/http";

import { readBoundedResponseText } from "../shared/bounded-response.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import { encodeUtf8 } from "../shared/utf8.ts";

/**
 * The Have I Been Pwned k-anonymity range endpoint. Only the first 5
 * uppercase hex characters of a password's SHA-1 digest are sent.
 */
export const HIBP_RANGE_URL_PREFIX = "https://api.pwnedpasswords.com/range/";

const HIBP_TIMEOUT = Duration.seconds(5);
const SHA1_PREFIX_LENGTH = 5;
const LINE_SPLIT = /\r?\n/u;

/**
 * Computes the uppercase SHA-1 k-anonymity prefix (first 5 hex characters)
 * and remaining suffix for a password using Effect's WebCrypto `Digest`.
 */
export const hibpSha1PrefixAndSuffix = (password: string) =>
  Effect.gen(function* computePrefixAndSuffix() {
    const digest = yield* Digest.Digest;

    const hex = (yield* digest.digestHex(
      Digest.sha1,
      encodeUtf8(password)
    )).toUpperCase();

    return {
      prefix: hex.slice(0, SHA1_PREFIX_LENGTH),
      suffix: hex.slice(SHA1_PREFIX_LENGTH),
    };
  }).pipe(Effect.provide(Digest.layerWebCrypto));

/**
 * Parses a Have I Been Pwned range response body and returns the breach count
 * for `suffix`, or `0` when absent or padded (`:0`). Throws on a malformed
 * count for the matching suffix so the caller can fail open safely.
 */
export const parseHibpRangeCount = (body: string, suffix: string) => {
  const target = `${suffix.toUpperCase()}:`;

  for (const rawLine of body.split(LINE_SPLIT)) {
    const line = rawLine.trim();

    if (line.slice(0, target.length).toUpperCase() !== target) {
      continue;
    }

    const countText = line.slice(target.length);
    const count = Number(countText);

    if (
      !Number.isSafeInteger(count) ||
      count < 0 ||
      String(count) !== countText
    ) {
      throw new Error("Invalid password breach count");
    }

    return count;
  }

  return 0;
};

/**
 * Port: checks whether a candidate password appears in a known breach corpus
 * (Have I Been Pwned). Never fails the caller; network or API errors fail
 * open with a warning log so an upstream outage or offline self-host never
 * blocks sign-up or password reset.
 */
export class PasswordBreachChecker extends Context.Service<
  PasswordBreachChecker,
  {
    readonly isCompromised: (password: string) => Effect.Effect<boolean>;
  }
>()("@repo/core/PasswordBreachChecker") {}

/** A `PasswordBreachChecker` that never makes outbound requests and always allows passwords. */
export const passwordBreachCheckerDisabled = Layer.succeed(
  PasswordBreachChecker,
  {
    isCompromised: () => Effect.succeed(false),
  }
);

/**
 * Checks candidate passwords against Have I Been Pwned's k-anonymity range
 * API with `Add-Padding: true`. Only the 5-character SHA-1 prefix leaves the
 * server. Fails open with a warning log on network errors, timeouts, non-2xx
 * responses, or malformed responses.
 */
export const HibpPasswordBreachCheckerLive = Layer.effect(
  PasswordBreachChecker,
  Effect.gen(function* makeHibpChecker() {
    const http = yield* HttpClient.HttpClient;

    return {
      isCompromised: (password) =>
        Effect.gen(function* checkPassword() {
          const { prefix, suffix } = yield* hibpSha1PrefixAndSuffix(password);

          const request = HttpClientRequest.get(
            `${HIBP_RANGE_URL_PREFIX}${prefix}`
          ).pipe(
            HttpClientRequest.setHeader("Add-Padding", "true"),
            HttpClientRequest.setHeader("User-Agent", "Mailquilt")
          );

          const response = yield* http.execute(request);

          if (response.status < 200 || response.status >= 300) {
            yield* response.stream.pipe(
              Stream.take(1),
              Stream.runDrain,
              Effect.ignore
            );

            return yield* Effect.fail(
              new Error(`HIBP range check returned HTTP ${response.status}`)
            );
          }

          const body = yield* readBoundedResponseText(
            response,
            "HIBP range check"
          );

          return parseHibpRangeCount(body, suffix) > 0;
        }).pipe(
          Effect.timeout(HIBP_TIMEOUT),
          catchNonInterruptCause(() =>
            Effect.logWarning(
              "Password breach check failed; allowing password"
            ).pipe(Effect.as(false))
          )
        ),
    };
  })
);
