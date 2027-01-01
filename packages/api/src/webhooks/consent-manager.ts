import {
  asApiKeyOf,
  consumeRateLimit,
  processConsentManagerWithdrawal,
  processVerifiedConsentManagerWithdrawal,
  scrubLogText,
  verifyConsentManagerWebhook,
} from "@repo/core";
import {
  CONSENT_MANAGER_SIGNATURE_HEADER,
  CONSENT_MANAGER_TIMESTAMP_HEADER,
  ConsentManagerWithdrawalReceipt,
  ConsentManagerWithdrawalRequest,
  MAX_CONSENT_MANAGER_WITHDRAWAL_BODY_BYTES,
  OrganizationIdSchema,
} from "@repo/domain";
import {
  ByteSize,
  Cause,
  Duration,
  Effect,
  Option,
  Result,
  Schema,
} from "effect";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import { AuthConfig } from "../auth/config.ts";
import { attachRateLimitHeaders } from "../auth/rate-limit-headers.ts";
import { clientIpFromHeaderOrPeer } from "../client-ip.ts";
import { rejectUnsupportedContentEncoding } from "./content-encoding.ts";

const MAX_BODY_SIZE = ByteSize.bytes(MAX_CONSENT_MANAGER_WITHDRAWAL_BODY_BYTES);

const BEARER_HEADER = /^bearer\s+(?<token>\S+)$/iu;

const HMAC_WITHDRAWAL_IP_LIMIT = {
  max: 120,
  window: Duration.minutes(1),
} as const;

const HMAC_WITHDRAWAL_LIMIT = {
  max: 120,
  window: Duration.minutes(1),
} as const;

const STRICT_UTF8_DECODER = new TextDecoder("utf-8", {
  fatal: true,
  ignoreBOM: true,
});

const decodeOrganizationId = Schema.decodeUnknownOption(OrganizationIdSchema);

const ConsentManagerWithdrawalReceiptJson = Schema.toCodecJson(
  ConsentManagerWithdrawalReceipt
);

const encodeReceipt = Schema.encodeSync(ConsentManagerWithdrawalReceiptJson);

const decodePayload = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.toCodecJson(ConsentManagerWithdrawalRequest))
);

const jsonResponse = (
  status: number,
  body:
    | { readonly error: string }
    | typeof ConsentManagerWithdrawalReceiptJson.Encoded,
  extraHeaders?: Record<string, string>
) =>
  HttpServerResponse.text(JSON.stringify(body), {
    contentType: "application/json",
    headers: {
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      ...extraHeaders,
    },
    status,
  });

const hasHmacHeaders = (
  headers: Readonly<Record<string, string | undefined>>
) =>
  headers[CONSENT_MANAGER_SIGNATURE_HEADER] !== undefined ||
  headers[CONSENT_MANAGER_TIMESTAMP_HEADER] !== undefined;

const receive = Effect.gen(function* handleConsentManagerWithdrawal() {
  const params = yield* HttpRouter.params;
  const orgIdOption = decodeOrganizationId(params.organizationId ?? "");

  if (Option.isNone(orgIdOption)) {
    return jsonResponse(404, { error: "Organization not found." });
  }

  const organizationId = orgIdOption.value;
  const request = yield* HttpServerRequest.HttpServerRequest;

  const unsupportedEncoding = yield* rejectUnsupportedContentEncoding(
    request,
    "Consent Manager",
    { strictHeaders: true }
  );

  if (unsupportedEncoding !== null) {
    return unsupportedEncoding;
  }

  const rawBytes = yield* request.arrayBuffer.pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, MAX_BODY_SIZE),
    Effect.result
  );

  if (Result.isFailure(rawBytes)) {
    const { reason } = rawBytes.failure;

    if (
      reason._tag === "RequestParseError" &&
      reason.reason === "BodyTooLarge"
    ) {
      return jsonResponse(413, {
        error: "Withdrawal payload exceeds the 64 KiB limit.",
      });
    }

    yield* Effect.logError(
      "A Consent Manager withdrawal request body couldn't be read",
      scrubLogText(reason.message)
    );

    return jsonResponse(400, { error: "Withdrawal payload couldn't be read." });
  }

  let rawBody: string;

  try {
    rawBody = STRICT_UTF8_DECODER.decode(new Uint8Array(rawBytes.success));
  } catch {
    return jsonResponse(400, {
      error: "Withdrawal payload must be valid UTF-8.",
    });
  }

  const { authorization } = request.headers;
  const hmacAttempt = hasHmacHeaders(request.headers);

  if (hmacAttempt) {
    return yield* Effect.gen(function* handleHmacWithdrawal() {
      const authConfig = yield* AuthConfig;

      const clientIp = Option.getOrElse(
        clientIpFromHeaderOrPeer(request, authConfig.clientIpHeader),
        () => "unknown"
      );

      const ipLimited = yield* consumeRateLimit(
        `consent-manager:hmac-ip:${clientIp}`,
        HMAC_WITHDRAWAL_IP_LIMIT
      ).pipe(Effect.result);

      if (Result.isFailure(ipLimited)) {
        return jsonResponse(
          429,
          { error: "Too many withdrawal requests. Try again later." },
          { "Retry-After": String(ipLimited.failure.retryAfterSeconds) }
        );
      }

      const valid = yield* verifyConsentManagerWebhook({
        headers: request.headers,
        organizationId,
        rawBody,
      });

      if (!valid) {
        return jsonResponse(401, { error: "Invalid webhook signature." });
      }

      const orgLimited = yield* consumeRateLimit(
        `consent-manager:hmac:${organizationId}`,
        HMAC_WITHDRAWAL_LIMIT
      ).pipe(Effect.result);

      if (Result.isFailure(orgLimited)) {
        return jsonResponse(
          429,
          { error: "Too many withdrawal requests. Try again later." },
          { "Retry-After": String(orgLimited.failure.retryAfterSeconds) }
        );
      }

      const outcome = yield* processVerifiedConsentManagerWithdrawal({
        headers: request.headers,
        organizationId,
        parsePayload: decodePayload,
        rawBody,
      });

      if (outcome._tag === "InvalidPayload") {
        return jsonResponse(400, {
          error:
            "Invalid withdrawal payload. Provide consentManagerId with externalRef, or email.",
        });
      }

      if (outcome._tag === "InvalidOccurredAt") {
        return jsonResponse(400, {
          error: "occurredAt cannot be more than 5 minutes in the future.",
        });
      }

      return jsonResponse(200, encodeReceipt(outcome.receipt));
    }).pipe(
      Effect.catchDefect((defect) =>
        Effect.logError(
          "A Consent Manager withdrawal request failed",
          scrubLogText(Cause.pretty(Cause.die(defect)))
        ).pipe(
          Effect.as(
            jsonResponse(500, { error: "Withdrawal couldn't be processed." })
          )
        )
      )
    );
  }

  if (authorization === undefined) {
    return jsonResponse(401, {
      error: "Authenticate with an HMAC signature or a contacts:write API key.",
    });
  }

  if (request.headers.origin !== undefined) {
    return jsonResponse(401, {
      error: "API keys cannot be used from a browser origin.",
    });
  }

  const match = BEARER_HEADER.exec(authorization.trim());
  const token = match?.groups?.token;

  if (token === undefined) {
    return jsonResponse(401, { error: "Invalid Authorization header." });
  }

  const parsed = decodePayload(rawBody);

  if (Option.isNone(parsed)) {
    return jsonResponse(400, {
      error:
        "Invalid withdrawal payload. Provide consentManagerId with externalRef, or email.",
    });
  }

  return yield* processConsentManagerWithdrawal(parsed.value).pipe(
    asApiKeyOf(
      organizationId,
      ["contacts:write"],
      token,
      attachRateLimitHeaders
    ),
    Effect.map((outcome) =>
      outcome._tag === "InvalidOccurredAt"
        ? jsonResponse(400, {
            error: "occurredAt cannot be more than 5 minutes in the future.",
          })
        : jsonResponse(200, encodeReceipt(outcome.receipt))
    ),
    Effect.catchTags({
      InsufficientScope: () =>
        Effect.succeed(
          jsonResponse(403, { error: "API key requires contacts:write scope." })
        ),
      OrganizationNotFound: () =>
        Effect.succeed(jsonResponse(404, { error: "Organization not found." })),
      RateLimited: (error) =>
        Effect.succeed(
          jsonResponse(
            429,
            { error: "Too many withdrawal requests. Try again later." },
            { "Retry-After": String(error.retryAfterSeconds) }
          )
        ),
      SignInRequired: () =>
        Effect.succeed(jsonResponse(401, { error: "Invalid API key." })),
    }),
    Effect.catchDefect((defect) =>
      Effect.logError(
        "A Consent Manager withdrawal request failed",
        scrubLogText(Cause.pretty(Cause.die(defect)))
      ).pipe(
        Effect.as(
          jsonResponse(500, { error: "Withdrawal couldn't be processed." })
        )
      )
    )
  );
});

/**
 * Extensible DPDPA Rule 4 Consent Manager withdrawal endpoint
 * (`POST /api/organizations/:organizationId/consent/withdrawals`).
 * Accepts either HMAC-SHA256 (`x-mailquilt-signature` + `x-mailquilt-timestamp`
 * with a ±5-minute replay window) or a scoped Organization API key
 * (`contacts:write`).
 */
export const ConsentManagerWithdrawalRoutes = HttpRouter.add(
  "POST",
  "/api/organizations/:organizationId/consent/withdrawals",
  receive
);
