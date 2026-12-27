import { receiveBillingWebhook, scrubLogText } from "@repo/core";
import { ByteSize, Cause, Effect, Result } from "effect";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import { rejectUnsupportedContentEncoding } from "./content-encoding.ts";

const MAX_CREEM_WEBHOOK_BODY_SIZE = ByteSize.kibibytes(256);

const jsonResponse = (status: number, body: Record<string, string>) =>
  HttpServerResponse.text(JSON.stringify(body), {
    contentType: "application/json",
    headers: {
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
    status,
  });

const receive = Effect.gen(function* handleCreemWebhook() {
  const request = yield* HttpServerRequest.HttpServerRequest;

  const unsupportedEncoding = yield* rejectUnsupportedContentEncoding(
    request,
    "Creem billing",
    { strictHeaders: true }
  );

  if (unsupportedEncoding !== null) {
    return unsupportedEncoding;
  }

  const body = yield* request.text.pipe(
    Effect.provideService(
      HttpIncomingMessage.MaxBodySize,
      MAX_CREEM_WEBHOOK_BODY_SIZE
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
        error: "Webhook payload exceeds the 256 KiB limit.",
      });
    }

    yield* Effect.logError(
      "A Creem billing webhook request body couldn't be read",
      scrubLogText(reason.message)
    );

    return jsonResponse(400, { error: "Webhook payload couldn't be read." });
  }

  const signature = request.headers["creem-signature"];

  return yield* receiveBillingWebhook(body.success, signature).pipe(
    Effect.map((status) => jsonResponse(200, { status })),
    Effect.catchTags({
      BillingNotConfigured: () =>
        Effect.succeed(
          jsonResponse(404, { error: "Billing webhooks are not enabled." })
        ),
      InvalidBillingWebhookPayload: (error) =>
        Effect.succeed(jsonResponse(400, { error: error.detail })),
      InvalidBillingWebhookSignature: () =>
        Effect.succeed(
          jsonResponse(401, { error: "Invalid webhook signature." })
        ),
    }),
    Effect.catchDefect((defect) =>
      Effect.logError(
        "A Creem billing webhook failed",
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
 * Signed Creem Merchant of Record webhook endpoint (`POST /api/webhooks/creem`).
 * Verifies the raw body against `CREEM_WEBHOOK_SECRET` using constant-time
 * HMAC-SHA256 and atomically deduplicates replayed events in
 * `billing_webhook_events` (ADR 0028). Returns 404 when `MAILQUILT_HOSTED=false`
 * or Creem credentials are not configured.
 */
export const CreemWebhookRoutes = HttpRouter.add(
  "POST",
  "/api/webhooks/creem",
  receive
);
