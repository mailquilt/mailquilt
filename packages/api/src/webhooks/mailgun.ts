import {
  receiveMailgunNotification,
  scrubLogText,
  verifyMailgunNotificationsToken,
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

const MAX_MAILGUN_BODY_SIZE = ByteSize.kibibytes(256);

const answer = (status: number, text: string) =>
  HttpServerResponse.text(text, { status });

const receive = Effect.gen(function* receiveMailgunWebhook() {
  const token = yield* tokenParam;

  if (token.length === 0) {
    return answer(404, "This notifications URL doesn't work.");
  }

  const verified = yield* verifyMailgunNotificationsToken(token).pipe(
    Effect.result
  );

  if (Result.isFailure(verified)) {
    return answer(404, "This notifications URL doesn't work.");
  }

  const request = yield* HttpServerRequest.HttpServerRequest;

  const unsupportedEncoding = yield* rejectUnsupportedContentEncoding(
    request,
    "Mailgun"
  );

  if (unsupportedEncoding !== null) {
    return unsupportedEncoding;
  }

  const body = yield* request.text.pipe(
    Effect.provideService(
      HttpIncomingMessage.MaxBodySize,
      MAX_MAILGUN_BODY_SIZE
    ),
    Effect.result
  );

  if (Result.isFailure(body)) {
    const { reason } = body.failure;

    if (
      reason._tag === "RequestParseError" &&
      reason.reason === "BodyTooLarge"
    ) {
      return answer(413, "The message is larger than Mailgun sends.");
    }

    yield* Effect.logError(
      "A Mailgun webhook couldn't be read",
      scrubLogText(reason.message)
    );

    return answer(500, "The message couldn't be read. Send it again later.");
  }

  return yield* receiveMailgunNotification(verified.success, body.success).pipe(
    Effect.as(answer(200, "OK")),
    Effect.catchTags({
      InvalidMailgunWebhook: (error) =>
        Effect.logWarning(
          "Refused a Mailgun webhook",
          scrubLogText(error.detail)
        ).pipe(Effect.as(answer(403, "This isn't a webhook Mailgun signed."))),
      InvalidToken: () =>
        Effect.succeed(answer(404, "This notifications URL doesn't work.")),
    }),
    Effect.catchDefect((defect) =>
      Effect.logError(
        "A Mailgun webhook failed",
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
 * Where a Mailgun Provider Connection's webhooks post bounces and complaints
 * (ADR 0019). The token in the query string names the connection and every
 * payload is verified against the connection's sealed HTTP webhook signing key
 * via HMAC-SHA256.
 */
export const MailgunWebhookRoutes = HttpRouter.add(
  "POST",
  "/api/webhooks/mailgun",
  receive
);
