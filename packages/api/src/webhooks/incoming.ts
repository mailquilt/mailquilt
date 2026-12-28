import {
  receiveIncomingWebhook,
  scrubLogText,
  verifyIncomingWebhookToken,
} from "@repo/core";
import { MAX_INCOMING_WEBHOOK_BODY_BYTES } from "@repo/domain";
import { ByteSize, Cause, Effect, Result } from "effect";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import { rejectUnsupportedContentEncoding } from "./content-encoding.ts";

const MAX_WEBHOOK_BODY_SIZE = ByteSize.bytes(MAX_INCOMING_WEBHOOK_BODY_BYTES);

const jsonResponse = (
  status: number,
  body: Record<string, string>,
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

const receive = Effect.gen(function* handleIncomingWebhook() {
  const params = yield* HttpRouter.params;
  const token = params.token ?? "";

  if (token.length === 0) {
    return jsonResponse(404, { error: "Webhook not found." });
  }

  const verified = yield* verifyIncomingWebhookToken(token).pipe(Effect.result);

  if (Result.isFailure(verified)) {
    return jsonResponse(404, { error: "Webhook not found." });
  }

  const request = yield* HttpServerRequest.HttpServerRequest;

  const unsupportedEncoding = yield* rejectUnsupportedContentEncoding(
    request,
    "incoming",
    { strictHeaders: true }
  );

  if (unsupportedEncoding !== null) {
    return unsupportedEncoding;
  }

  const body = yield* request.text.pipe(
    Effect.provideService(
      HttpIncomingMessage.MaxBodySize,
      MAX_WEBHOOK_BODY_SIZE
    ),
    Effect.result
  );

  if (Result.isFailure(body)) {
    const { reason } = body.failure;

    if (
      reason._tag === "RequestParseError" &&
      reason.reason === "BodyTooLarge"
    ) {
      return jsonResponse(413, {
        error: "Webhook payload exceeds the 64 KiB limit.",
      });
    }

    yield* Effect.logError(
      "An incoming webhook request body couldn't be read",
      scrubLogText(reason.message)
    );

    return jsonResponse(400, { error: "Webhook payload couldn't be read." });
  }

  return yield* receiveIncomingWebhook(
    verified.success,
    body.success,
    request.headers
  ).pipe(
    Effect.map((outcome) => jsonResponse(200, { status: outcome.status })),
    Effect.catchTags({
      IncomingWebhookDisabled: () =>
        Effect.succeed(jsonResponse(404, { error: "Webhook not found." })),
      InvalidIncomingWebhookPayload: (error) =>
        Effect.succeed(jsonResponse(400, { error: error.detail })),
      InvalidIncomingWebhookSignature: () =>
        Effect.succeed(
          jsonResponse(401, { error: "Invalid webhook signature." })
        ),
      RateLimited: (error) =>
        Effect.succeed(
          jsonResponse(
            429,
            { error: "Too many webhook requests. Try again later." },
            { "Retry-After": String(error.retryAfterSeconds) }
          )
        ),
    }),
    Effect.catchDefect((defect) =>
      Effect.logError(
        "An incoming webhook request failed",
        scrubLogText(Cause.pretty(Cause.die(defect)))
      ).pipe(
        Effect.as(
          jsonResponse(500, { error: "Webhook couldn't be processed." })
        )
      )
    )
  );
});

/**
 * Signed public ingestion route for Organization Incoming Webhooks
 * (`POST /api/webhooks/incoming/:token`). Enforces a 64 KiB request body limit,
 * per-webhook rate limiting, constant-time signature verification across all
 * 9 modes, sample payload capture, and safe JSON-path mapping.
 */
export const IncomingWebhookIngestionRoutes = HttpRouter.add(
  "POST",
  "/api/webhooks/incoming/:token",
  receive
);
