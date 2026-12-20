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

const ZEROBOUNCE_HOST = "api.zerobounce.net";

const ZEROBOUNCE_VALIDATE_URL = `https://${ZEROBOUNCE_HOST}/v2/validate`;

const ZEROBOUNCE_CREDITS_URL = `https://${ZEROBOUNCE_HOST}/v2/getcredits`;

/** Strict per-request timeout for ZeroBounce API calls. */
export const ZEROBOUNCE_TIMEOUT = ADDRESS_VERIFICATION_TIMEOUT;

const INVALID_KEY_PATTERN = /invalid[\s_]+api[\s_]*key/iu;

const CreditsResponseSchema = Schema.Struct({
  Credits: Schema.optionalKey(
    Schema.NullOr(Schema.Union([Schema.String, Schema.Number]))
  ),
  Error: Schema.optionalKey(Schema.NullOr(Schema.String)),
  error: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const ValidateResponseSchema = Schema.Struct({
  error: Schema.optionalKey(Schema.NullOr(Schema.String)),
  status: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const decodeCreditsResponse = Schema.decodeUnknownOption(
  Schema.fromJsonString(CreditsResponseSchema)
);

const decodeValidateResponse = Schema.decodeUnknownOption(
  Schema.fromJsonString(ValidateResponseSchema)
);

const mapZeroBounceStatus = (raw: string) => {
  const normalized = raw.trim().toLowerCase();

  if (normalized === "valid") {
    return "valid" as const satisfies AddressVerificationVerdict;
  }

  if (normalized === "catch-all") {
    return "catch-all" as const satisfies AddressVerificationVerdict;
  }

  if (
    normalized === "invalid" ||
    normalized === "spamtrap" ||
    normalized === "abuse" ||
    normalized === "do_not_mail"
  ) {
    return "invalid" as const satisfies AddressVerificationVerdict;
  }

  return "unknown" as const satisfies AddressVerificationVerdict;
};

const isInvalidKeyCreditCount = (value: string | number | null | undefined) =>
  value !== undefined && value !== null && String(value).trim() === "-1";

const parseCreditsBody = (text: string) => {
  const decoded = decodeCreditsResponse(text);

  if (Option.isNone(decoded)) {
    return Effect.fail(
      new AddressVerificationUnavailable({
        detail: "ZeroBounce returned an unreadable response.",
      })
    );
  }

  const body = decoded.value;
  const errorText = body.Error ?? body.error;

  if (
    errorText !== undefined &&
    errorText !== null &&
    errorText.trim().length > 0
  ) {
    if (INVALID_KEY_PATTERN.test(errorText)) {
      return Effect.fail(
        new InvalidIntegrationApiKey({
          detail: "ZeroBounce rejected that API key.",
        })
      );
    }

    return Effect.fail(
      new AddressVerificationUnavailable({
        detail: "ZeroBounce could not verify your API key right now.",
      })
    );
  }

  if (isInvalidKeyCreditCount(body.Credits)) {
    return Effect.fail(
      new InvalidIntegrationApiKey({
        detail: "ZeroBounce rejected that API key.",
      })
    );
  }

  if (isNonNegativeCreditCount(body.Credits)) {
    return Effect.void;
  }

  return Effect.fail(
    new AddressVerificationUnavailable({
      detail: "ZeroBounce returned an unexpected response.",
    })
  );
};

const parseValidateBody = (text: string) => {
  const decoded = decodeValidateResponse(text);

  if (Option.isNone(decoded)) {
    return Effect.fail(
      new AddressVerificationUnavailable({
        detail: "ZeroBounce returned an unreadable verification response.",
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
          detail: "ZeroBounce rejected the configured API key.",
        })
      );
    }

    return Effect.fail(
      new AddressVerificationUnavailable({
        detail: "ZeroBounce could not complete verification right now.",
      })
    );
  }

  if (
    body.status === undefined ||
    body.status === null ||
    body.status.trim().length === 0
  ) {
    return Effect.fail(
      new AddressVerificationUnavailable({
        detail: "ZeroBounce returned a response without a verification status.",
      })
    );
  }

  return Effect.succeed(mapZeroBounceStatus(body.status));
};

/**
 * Builds the ZeroBounce address verification client against
 * `https://api.zerobounce.net/v2/*` with `OutboundGuard` (ADR 0010),
 * `redirect: "manual"`, strict timeout, and bounded response reading.
 */
export const makeZeroBounceClient = Effect.gen(
  function* buildZeroBounceClient() {
    const requestZeroBounce = yield* makeAddressVerifierRequester({
      host: ZEROBOUNCE_HOST,
      timeout: ZEROBOUNCE_TIMEOUT,
      vendorLabel: "ZeroBounce",
    });

    return {
      validateCredentials: (apiKey: Redacted.Redacted<string>) =>
        Effect.gen(function* validateZeroBounceKey() {
          const params = new URLSearchParams({
            api_key: Redacted.value(apiKey),
          });

          const text = yield* requestZeroBounce({
            url: `${ZEROBOUNCE_CREDITS_URL}?${params.toString()}`,
          });

          yield* parseCreditsBody(text);
        }),

      verify: (apiKey: Redacted.Redacted<string>, email: string) =>
        Effect.gen(function* verifyZeroBounceEmail() {
          const params = new URLSearchParams({
            api_key: Redacted.value(apiKey),
            email,
            ip_address: "",
          });

          const text = yield* requestZeroBounce({
            url: `${ZEROBOUNCE_VALIDATE_URL}?${params.toString()}`,
          });

          return yield* parseValidateBody(text);
        }),
    };
  }
);

/**
 * ZeroBounce implementation of the vendor-neutral `AddressVerifier` port.
 */
export const zeroBounceAddressVerifierLayer = Layer.effect(
  AddressVerifier,
  makeZeroBounceClient.pipe(
    Effect.map((client) => ({
      validateCredentials: (_vendor, apiKey) =>
        client.validateCredentials(apiKey),
      verify: (_vendor, apiKey, email) => client.verify(apiKey, email),
    }))
  )
);
