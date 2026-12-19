import { AddressVerifier, OutboundGuard } from "@repo/core";
import type { AddressVerificationVerdict } from "@repo/core";
import {
  AddressVerificationUnavailable,
  InvalidIntegrationApiKey,
} from "@repo/domain";
import {
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
  Stream,
} from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import type { HttpClientResponse } from "effect/http";

const ZEROBOUNCE_HOST = "api.zerobounce.net";

const HTTPS_PORT = 443;

const ZEROBOUNCE_VALIDATE_URL = `https://${ZEROBOUNCE_HOST}/v2/validate`;

const ZEROBOUNCE_CREDITS_URL = `https://${ZEROBOUNCE_HOST}/v2/getcredits`;

/** Strict per-request timeout for ZeroBounce API calls. */
export const ZEROBOUNCE_TIMEOUT = Duration.seconds(10);

const MAX_RESPONSE_BYTES = 64 * 1024;

const INVALID_KEY_PATTERN = /invalid[\s_]+api[\s_]*key/iu;

const NON_NEGATIVE_INTEGER = /^\d+$/u;

const CreditsResponseSchema = Schema.Struct({
  Credits: Schema.optionalKey(Schema.Union([Schema.String, Schema.Number])),
  Error: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
});

const ValidateResponseSchema = Schema.Struct({
  error: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(Schema.String),
});

const decodeCreditsResponse = Schema.decodeUnknownOption(
  Schema.fromJsonString(CreditsResponseSchema)
);

const decodeValidateResponse = Schema.decodeUnknownOption(
  Schema.fromJsonString(ValidateResponseSchema)
);

const boundedBodyText = (response: HttpClientResponse.HttpClientResponse) =>
  response.stream.pipe(
    Stream.runFoldEffect(
      () => new Uint8Array(0),
      (read, chunk) =>
        read.length + chunk.length > MAX_RESPONSE_BYTES
          ? Effect.fail(
              new AddressVerificationUnavailable({
                detail: "ZeroBounce response exceeded maximum allowed size.",
              })
            )
          : Effect.succeed(Uint8Array.from([...read, ...chunk]))
    ),
    Effect.mapError((streamFailure) =>
      streamFailure._tag === "AddressVerificationUnavailable"
        ? streamFailure
        : new AddressVerificationUnavailable({
            detail: "ZeroBounce response stream ended unexpectedly.",
          })
    ),
    Effect.map((bytes) => new TextDecoder("utf-8").decode(bytes))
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

const isValidCreditCount = (value: string | number | undefined) => {
  if (value === undefined) {
    return false;
  }

  return NON_NEGATIVE_INTEGER.test(String(value).trim());
};

const isInvalidKeyCreditCount = (value: string | number | undefined) =>
  value !== undefined && String(value).trim() === "-1";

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

  if (errorText !== undefined && errorText.trim().length > 0) {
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

  if (isValidCreditCount(body.Credits)) {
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

  if (body.error !== undefined && body.error.trim().length > 0) {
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

  if (body.status === undefined || body.status.trim().length === 0) {
    return Effect.fail(
      new AddressVerificationUnavailable({
        detail: "ZeroBounce returned a response without a verification status.",
      })
    );
  }

  return Effect.succeed(mapZeroBounceStatus(body.status));
};

/**
 * ZeroBounce implementation of the vendor-neutral `AddressVerifier` port.
 * Connects strictly to ZeroBounce's fixed official endpoint
 * (`https://api.zerobounce.net/v2/*`) after checking `OutboundGuard` (ADR 0010),
 * refuses redirects, enforces a strict timeout, and never logs or echoes the
 * `Redacted` API key in any error message.
 */
export const zeroBounceAddressVerifierLayer = Layer.effect(
  AddressVerifier,
  Effect.gen(function* makeZeroBounceVerifier() {
    const http = yield* HttpClient.HttpClient;
    const guard = yield* OutboundGuard;

    // WARNING: never include raw `HttpClientError` messages in returned errors, as they can contain the request URL with the `api_key` query parameter.
    const requestZeroBounce = (url: string) =>
      Effect.gen(function* callZeroBounce() {
        yield* guard.check(ZEROBOUNCE_HOST, HTTPS_PORT).pipe(
          Effect.mapError(
            () =>
              new AddressVerificationUnavailable({
                detail: "ZeroBounce host was refused by the outbound guard.",
              })
          )
        );

        const request = HttpClientRequest.get(url).pipe(
          HttpClientRequest.setHeader("accept", "application/json")
        );

        const response = yield* http.execute(request).pipe(
          Effect.provideService(FetchHttpClient.RequestInit, {
            redirect: "manual",
          }),
          Effect.mapError(
            () =>
              new AddressVerificationUnavailable({
                detail: "ZeroBounce could not be reached.",
              })
          )
        );

        if (response.status === 401 || response.status === 403) {
          yield* response.stream.pipe(
            Stream.take(1),
            Stream.runDrain,
            Effect.ignore
          );

          return yield* new InvalidIntegrationApiKey({
            detail: "ZeroBounce rejected that API key.",
          });
        }

        if (response.status < 200 || response.status >= 300) {
          yield* response.stream.pipe(
            Stream.take(1),
            Stream.runDrain,
            Effect.ignore
          );

          return yield* new AddressVerificationUnavailable({
            detail: `ZeroBounce answered with HTTP ${response.status}.`,
          });
        }

        return yield* boundedBodyText(response);
      }).pipe(
        Effect.timeout(ZEROBOUNCE_TIMEOUT),
        Effect.catchTag("TimeoutError", () =>
          Effect.fail(
            new AddressVerificationUnavailable({
              detail: `ZeroBounce didn't answer within ${Duration.format(ZEROBOUNCE_TIMEOUT)}.`,
            })
          )
        )
      );

    return {
      validateCredentials: (_vendor, apiKey) =>
        Effect.gen(function* validateZeroBounceKey() {
          const params = new URLSearchParams({
            api_key: Redacted.value(apiKey),
          });

          const text = yield* requestZeroBounce(
            `${ZEROBOUNCE_CREDITS_URL}?${params.toString()}`
          );

          yield* parseCreditsBody(text);
        }),

      verify: (_vendor, apiKey, email) =>
        Effect.gen(function* verifyZeroBounceEmail() {
          const params = new URLSearchParams({
            api_key: Redacted.value(apiKey),
            email,
            ip_address: "",
          });

          const text = yield* requestZeroBounce(
            `${ZEROBOUNCE_VALIDATE_URL}?${params.toString()}`
          );

          return yield* parseValidateBody(text);
        }),
    };
  })
);
