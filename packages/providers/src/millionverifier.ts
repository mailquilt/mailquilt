import { AddressVerifier } from "@repo/core";
import type { AddressVerificationVerdict } from "@repo/core";
import {
  AddressVerificationUnavailable,
  InvalidIntegrationApiKey,
} from "@repo/domain";
import { Effect, Layer, Option, Redacted, Schema } from "effect";

import {
  ADDRESS_VERIFICATION_TIMEOUT,
  isNonNegativeCreditCount,
  makeAddressVerifierRequester,
} from "./address-verifier-http.ts";

const MILLIONVERIFIER_HOST = "api.millionverifier.com";

const MILLIONVERIFIER_VERIFY_URL = `https://${MILLIONVERIFIER_HOST}/api/v3/`;

const MILLIONVERIFIER_CREDITS_URL = `https://${MILLIONVERIFIER_HOST}/api/v3/credits`;

const SERVER_TIMEOUT_SECONDS = "8";

/** Strict per-request timeout for MillionVerifier API calls. */
export const MILLIONVERIFIER_TIMEOUT = ADDRESS_VERIFICATION_TIMEOUT;

const INVALID_KEY_PATTERN =
  /invalid[\s_]*api[\s_]*key|api[\s_]*key[\s_]*not[\s_]*found|apikey_not_found|invalid_apikey|api[\s_]*key[\s_]*(?:disabled|inactive)/iu;

const CreditsResponseSchema = Schema.Struct({
  credits: Schema.optionalKey(
    Schema.NullOr(Schema.Union([Schema.String, Schema.Number]))
  ),
  error: Schema.optionalKey(Schema.NullOr(Schema.String)),
  result: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const VerifyResponseSchema = Schema.Struct({
  error: Schema.optionalKey(Schema.NullOr(Schema.String)),
  result: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const decodeCreditsResponse = Schema.decodeUnknownOption(
  Schema.fromJsonString(CreditsResponseSchema)
);

const decodeVerifyResponse = Schema.decodeUnknownOption(
  Schema.fromJsonString(VerifyResponseSchema)
);

const mapMillionVerifierResult = (raw: string) => {
  const normalized = raw.trim().toLowerCase();

  if (normalized === "ok") {
    return "valid" as const satisfies AddressVerificationVerdict;
  }

  if (normalized === "catch_all") {
    return "catch-all" as const satisfies AddressVerificationVerdict;
  }

  if (normalized === "invalid" || normalized === "disposable") {
    return "invalid" as const satisfies AddressVerificationVerdict;
  }

  return "unknown" as const satisfies AddressVerificationVerdict;
};

const parseCreditsBody = (text: string) => {
  const decoded = decodeCreditsResponse(text);

  if (Option.isNone(decoded)) {
    return Effect.fail(
      new AddressVerificationUnavailable({
        detail: "MillionVerifier returned an unreadable response.",
      })
    );
  }

  const body = decoded.value;

  if (
    body.error !== undefined &&
    body.error !== null &&
    body.error.trim().length > 0
  ) {
    if (INVALID_KEY_PATTERN.test(body.error)) {
      return Effect.fail(
        new InvalidIntegrationApiKey({
          detail: "MillionVerifier rejected that API key.",
        })
      );
    }

    return Effect.fail(
      new AddressVerificationUnavailable({
        detail: "MillionVerifier could not verify your API key right now.",
      })
    );
  }

  if (body.result?.trim().toLowerCase() === "error") {
    return Effect.fail(
      new AddressVerificationUnavailable({
        detail: "MillionVerifier could not verify your API key right now.",
      })
    );
  }

  if (isNonNegativeCreditCount(body.credits)) {
    return Effect.void;
  }

  return Effect.fail(
    new AddressVerificationUnavailable({
      detail: "MillionVerifier returned an unexpected response.",
    })
  );
};

const parseVerifyBody = (text: string) => {
  const decoded = decodeVerifyResponse(text);

  if (Option.isNone(decoded)) {
    return Effect.fail(
      new AddressVerificationUnavailable({
        detail: "MillionVerifier returned an unreadable verification response.",
      })
    );
  }

  const body = decoded.value;

  if (
    body.error !== undefined &&
    body.error !== null &&
    body.error.trim().length > 0
  ) {
    if (INVALID_KEY_PATTERN.test(body.error)) {
      return Effect.fail(
        new InvalidIntegrationApiKey({
          detail: "MillionVerifier rejected the configured API key.",
        })
      );
    }

    return Effect.fail(
      new AddressVerificationUnavailable({
        detail: "MillionVerifier could not complete verification right now.",
      })
    );
  }

  if (
    body.result === undefined ||
    body.result === null ||
    body.result.trim().length === 0
  ) {
    return Effect.fail(
      new AddressVerificationUnavailable({
        detail:
          "MillionVerifier returned a response without a verification result.",
      })
    );
  }

  if (body.result.trim().toLowerCase() === "error") {
    return Effect.fail(
      new AddressVerificationUnavailable({
        detail: "MillionVerifier could not complete verification right now.",
      })
    );
  }

  return Effect.succeed(mapMillionVerifierResult(body.result));
};

/**
 * Builds the MillionVerifier address verification client against
 * `https://api.millionverifier.com/api/v3/*` with `OutboundGuard` (ADR 0010),
 * `redirect: "manual"`, strict timeout, and bounded response reading.
 */
export const makeMillionVerifierClient = Effect.gen(
  function* buildMillionVerifierClient() {
    const requestMillionVerifier = yield* makeAddressVerifierRequester({
      host: MILLIONVERIFIER_HOST,
      timeout: MILLIONVERIFIER_TIMEOUT,
      vendorLabel: "MillionVerifier",
    });

    return {
      validateCredentials: (apiKey: Redacted.Redacted<string>) =>
        Effect.gen(function* validateMillionVerifierKey() {
          const params = new URLSearchParams({
            api: Redacted.value(apiKey),
          });

          const text = yield* requestMillionVerifier({
            url: `${MILLIONVERIFIER_CREDITS_URL}?${params.toString()}`,
          });

          yield* parseCreditsBody(text);
        }),

      verify: (apiKey: Redacted.Redacted<string>, email: string) =>
        Effect.gen(function* verifyMillionVerifierEmail() {
          const params = new URLSearchParams({
            api: Redacted.value(apiKey),
            email,
            timeout: SERVER_TIMEOUT_SECONDS,
          });

          const text = yield* requestMillionVerifier({
            url: `${MILLIONVERIFIER_VERIFY_URL}?${params.toString()}`,
          });

          return yield* parseVerifyBody(text);
        }),
    };
  }
);

/**
 * MillionVerifier implementation of the vendor-neutral `AddressVerifier` port.
 */
export const millionVerifierAddressVerifierLayer = Layer.effect(
  AddressVerifier,
  makeMillionVerifierClient.pipe(
    Effect.map((client) => ({
      validateCredentials: (_vendor, apiKey) =>
        client.validateCredentials(apiKey),
      verify: (_vendor, apiKey, email) => client.verify(apiKey, email),
    }))
  )
);
