import {
  receiveSendGridNotification,
  scrubLogText,
  verifySendGridNotificationsToken,
} from "@repo/core";
import { ByteSize, Cause, Effect, Result } from "effect";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import { tokenParam } from "../public-pages/responses.ts";
import { rejectUnsupportedContentEncoding } from "./content-encoding.ts";

const MAX_SENDGRID_BODY_SIZE = ByteSize.kibibytes(256);

const answer = (status: number, text: string) =>
  HttpServerResponse.text(text, { status });

const receive = Effect.gen(function* receiveSendGridWebhook() {
  const token = yield* tokenParam;

  if (token.length === 0) {
    return answer(404, "This notifications URL doesn't work.");
  }

  const verified = yield* verifySendGridNotificationsToken(token).pipe(
    Effect.result
  );

  if (Result.isFailure(verified)) {
    return answer(404, "This notifications URL doesn't work.");
  }

  const request = yield* HttpServerRequest.HttpServerRequest;

  const unsupportedEncoding = yield* rejectUnsupportedContentEncoding(
    request,
    "SendGrid"
  );

  if (unsupportedEncoding !== null) {
    return unsupportedEncoding;
  }

  const body = yield* request.arrayBuffer.pipe(
    Effect.provideService(
      HttpIncomingMessage.MaxBodySize,
      MAX_SENDGRID_BODY_SIZE
    ),
    Effect.result
  );

  if (Result.isFailure(body)) {
    const { reason } = body.failure;

    if (
      reason._tag === "RequestParseError" &&
      reason.reason === "BodyTooLarge"
    ) {
      return answer(413, "The message is larger than SendGrid sends.");
    }

    yield* Effect.logError(
      "A SendGrid webhook couldn't be read",
      scrubLogText(reason.message)
    );

    return answer(500, "The message couldn't be read. Send it again later.");
  }

  const signatureHeader =
    request.headers["x-twilio-email-event-webhook-signature"] ?? "";

  const timestampHeader =
    request.headers["x-twilio-email-event-webhook-timestamp"] ?? "";

  return yield* receiveSendGridNotification(verified.success, {
    rawBodyBytes: new Uint8Array(body.success),
    signatureHeader,
    timestampHeader,
  }).pipe(
    Effect.as(answer(200, "OK")),
    Effect.catchTags({
      InvalidSendGridWebhook: (error) =>
        Effect.logWarning(
          "Refused a SendGrid webhook",
          scrubLogText(error.detail)
        ).pipe(Effect.as(answer(403, "This isn't a webhook SendGrid signed."))),
      InvalidToken: () =>
        Effect.succeed(answer(404, "This notifications URL doesn't work.")),
    }),
    Effect.catchDefect((defect) =>
      Effect.logError(
        "A SendGrid webhook failed",
        scrubLogText(Cause.pretty(Cause.die(defect)))
      ).pipe(
        Effect.as(
          answer(500, "The message couldn't be recorded. Send it again later.")
        )
      )
    )
  );
});

/**
 * Where a SendGrid Provider Connection's Event Webhook posts bounces and
 * complaints (ADR 0019). The token in the query string names the connection
 * and every raw request body is verified against the connection's sealed ECDSA
 * P-256 verification key via `X-Twilio-Email-Event-Webhook-Signature` and
 * `X-Twilio-Email-Event-Webhook-Timestamp`.
 */
export const SendGridWebhookRoutes = HttpRouter.add(
  "POST",
  "/api/webhooks/sendgrid",
  receive
);
