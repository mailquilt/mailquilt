import { AddressVerifier } from "@repo/core";
import type { AddressVerificationVerdict } from "@repo/core";
import {
  AddressVerificationUnavailable,
  InvalidIntegrationApiKey,
} from "@repo/domain";
import { Effect, Layer, Option, Redacted, Schema } from "effect";

import {
  ADDRESS_VERIFICATION_TIMEOUT,
  isHeaderSafeApiKey,
  isNonNegativeCreditCount,
  makeAddressVerifierRequester,
} from "./address-verifier-http.ts";

const BOUNCER_HOST = "api.usebouncer.com";

const BOUNCER_VERIFY_URL = `https://${BOUNCER_HOST}/v1.1/email/verify`;

const BOUNCER_CREDITS_URL = `https://${BOUNCER_HOST}/v1.1/credits`;

const SERVER_TIMEOUT_SECONDS = "8";

/** Strict per-request timeout for Bouncer API calls. */
export const BOUNCER_TIMEOUT = ADDRESS_VERIFICATION_TIMEOUT;

const YesNoFlag = Schema.NullOr(Schema.Union([Schema.String, Schema.Boolean]));

const CreditsResponseSchema = Schema.Struct({
  credits: Schema.optionalKey(
    Schema.NullOr(Schema.Union([Schema.String, Schema.Number]))
  ),
});

const VerifyResponseSchema = Schema.Struct({
  account: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        disabled: Schema.optionalKey(YesNoFlag),
      })
    )
  ),
  domain: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        acceptAll: Schema.optionalKey(YesNoFlag),
        disposable: Schema.optionalKey(YesNoFlag),
      })
    )
  ),
  reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  status: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const decodeCreditsResponse = Schema.decodeUnknownOption(
  Schema.fromJsonString(CreditsResponseSchema)
);

const decodeVerifyResponse = Schema.decodeUnknownOption(
  Schema.fromJsonString(VerifyResponseSchema)
);

const isYesFlag = (value: string | boolean | null | undefined) => {
  if (value === true) {
    return true;
  }

  if (value === false || value === undefined || value === null) {
    return false;
  }

  return value.trim().toLowerCase() === "yes";
};

const mapBouncerVerdict = (body: typeof VerifyResponseSchema.Type) => {
  const status = (body.status ?? "").trim().toLowerCase();

  if (status === "deliverable") {
    return "valid" as const satisfies AddressVerificationVerdict;
  }

  if (status === "undeliverable") {
    return "invalid" as const satisfies AddressVerificationVerdict;
  }

  if (status === "risky") {
    if (
      isYesFlag(body.domain?.disposable) ||
      isYesFlag(body.account?.disabled)
    ) {
      return "invalid" as const satisfies AddressVerificationVerdict;
    }

    const reason = (body.reason ?? "").trim().toLowerCase();

    if (isYesFlag(body.domain?.acceptAll) || reason === "accept_all") {
      return "catch-all" as const satisfies AddressVerificationVerdict;
    }

    return "unknown" as const satisfies AddressVerificationVerdict;
  }

  return "unknown" as const satisfies AddressVerificationVerdict;
};

const parseCreditsBody = (text: string) => {
  const decoded = decodeCreditsResponse(text);

  if (Option.isNone(decoded)) {
    return Effect.fail(
      new AddressVerificationUnavailable({
        detail: "Bouncer returned an unreadable response.",
      })
    );
  }

  if (isNonNegativeCreditCount(decoded.value.credits)) {
    return Effect.void;
  }

  return Effect.fail(
    new AddressVerificationUnavailable({
      detail: "Bouncer returned an unexpected response.",
    })
  );
};

const parseVerifyBody = (text: string) => {
  const decoded = decodeVerifyResponse(text);

  if (Option.isNone(decoded)) {
    return Effect.fail(
      new AddressVerificationUnavailable({
        detail: "Bouncer returned an unreadable verification response.",
      })
    );
  }

  const body = decoded.value;

  if (
    body.status === undefined ||
    body.status === null ||
    body.status.trim().length === 0
  ) {
    return Effect.fail(
      new AddressVerificationUnavailable({
        detail: "Bouncer returned a response without a verification status.",
      })
    );
  }

  return Effect.succeed(mapBouncerVerdict(body));
};

const authHeader = (apiKey: Redacted.Redacted<string>) => {
  const raw = Redacted.value(apiKey);

  if (!isHeaderSafeApiKey(raw)) {
    return Effect.fail(
      new InvalidIntegrationApiKey({
        detail: "Bouncer API key contains invalid characters.",
      })
    );
  }

  return Effect.succeed({ "x-api-key": raw });
};

/**
 * Builds the Bouncer address verification client against
 * `https://api.usebouncer.com/v1.1/*` (EU-hosted) using header-only `x-api-key`
 * authentication, `OutboundGuard` (ADR 0010), `redirect: "manual"`, strict
 * timeout, and bounded response reading.
 */
export const makeBouncerClient = Effect.gen(function* buildBouncerClient() {
  const requestBouncer = yield* makeAddressVerifierRequester({
    host: BOUNCER_HOST,
    timeout: BOUNCER_TIMEOUT,
    vendorLabel: "Bouncer",
  });

  return {
    validateCredentials: (apiKey: Redacted.Redacted<string>) =>
      Effect.gen(function* validateBouncerKey() {
        const headers = yield* authHeader(apiKey);

        const text = yield* requestBouncer({
          headers,
          url: BOUNCER_CREDITS_URL,
        });

        yield* parseCreditsBody(text);
      }),

    verify: (apiKey: Redacted.Redacted<string>, email: string) =>
      Effect.gen(function* verifyBouncerEmail() {
        const headers = yield* authHeader(apiKey);

        const params = new URLSearchParams({
          email,
          timeout: SERVER_TIMEOUT_SECONDS,
        });

        const text = yield* requestBouncer({
          headers,
          url: `${BOUNCER_VERIFY_URL}?${params.toString()}`,
        });

        return yield* parseVerifyBody(text);
      }),
  };
});

/**
 * Bouncer implementation of the vendor-neutral `AddressVerifier` port.
 */
export const bouncerAddressVerifierLayer = Layer.effect(
  AddressVerifier,
  makeBouncerClient.pipe(
    Effect.map((client) => ({
      validateCredentials: (_vendor, apiKey) =>
        client.validateCredentials(apiKey),
      verify: (_vendor, apiKey, email) => client.verify(apiKey, email),
    }))
  )
);
