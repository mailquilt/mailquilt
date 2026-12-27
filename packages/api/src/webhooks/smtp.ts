import {
  receiveSmtpNotification,
  scrubLogText,
  SMTP_WEBHOOK_SIGNATURE_HEADER,
  SMTP_WEBHOOK_TIMESTAMP_HEADER,
  verifySmtpNotificationsToken,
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

const MAX_SMTP_BODY_SIZE = ByteSize.kibibytes(256);

const answer = (status: number, text: string) =>
  HttpServerResponse.text(text, { status });

const receive = Effect.gen(function* receiveSmtpWebhook() {
  const token = yield* tokenParam;

  if (token.length === 0) {
    return answer(404, "This notifications URL doesn't work.");
  }

  const verified = yield* verifySmtpNotificationsToken(token).pipe(
    Effect.result
  );

  if (Result.isFailure(verified)) {
    return answer(404, "This notifications URL doesn't work.");
  }

  const request = yield* HttpServerRequest.HttpServerRequest;

  const unsupportedEncoding = yield* rejectUnsupportedContentEncoding(
    request,
    "SMTP"
  );

  if (unsupportedEncoding !== null) {
    return unsupportedEncoding;
  }

  const body = yield* request.text.pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, MAX_SMTP_BODY_SIZE),
    Effect.result
  );

  if (Result.isFailure(body)) {
    const { reason } = body.failure;

    if (
      reason._tag === "RequestParseError" &&
      reason.reason === "BodyTooLarge"
    ) {
      return answer(
        413,
        "The message is larger than SMTP feedback webhooks accept."
      );
    }

    yield* Effect.logError(
      "An SMTP webhook couldn't be read",
      scrubLogText(reason.message)
    );

    return answer(500, "The message couldn't be read. Send it again later.");
  }

  const signatureHeader = request.headers[SMTP_WEBHOOK_SIGNATURE_HEADER];
  const timestampHeader = request.headers[SMTP_WEBHOOK_TIMESTAMP_HEADER];

  return yield* receiveSmtpNotification(verified.success, {
    rawBody: body.success,
    signatureHeader,
    timestampHeader,
  }).pipe(
    Effect.as(answer(200, "OK")),
    Effect.catchTags({
      InvalidSmtpWebhook: (error) =>
        Effect.logWarning(
          "Refused an SMTP webhook",
          scrubLogText(error.detail)
        ).pipe(
          Effect.as(answer(403, "This isn't a valid signed SMTP webhook."))
        ),
      InvalidToken: () =>
        Effect.succeed(answer(404, "This notifications URL doesn't work.")),
    }),
    Effect.catchDefect((defect) =>
      Effect.logError(
        "An SMTP webhook failed",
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
 * Where an SMTP Provider Connection's signed feedback webhook posts bounces and
 * complaints (ADR 0030). The token in the query string names the connection and
 * every payload is verified against the connection's sealed HMAC-SHA-256
 * signing secret via `X-Mailquilt-Timestamp` and `X-Mailquilt-Signature`.
 */
export const SmtpWebhookRoutes = HttpRouter.add(
  "POST",
  "/api/webhooks/smtp",
  receive
);
