import {
  receivePostmarkNotification,
  scrubLogText,
  verifyPostmarkNotificationsToken,
} from "@repo/core";
import { ByteSize, Cause, Effect, Result } from "effect";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import { tokenParam } from "../public-pages/responses.ts";

const MAX_POSTMARK_BODY_SIZE = ByteSize.kibibytes(256);

const WEBHOOK_SECRET_HEADER = "x-mailquilt-webhook-secret";

const answer = (status: number, text: string) =>
  HttpServerResponse.text(text, { status });

const hasUnsupportedContentEncoding = (header: string | undefined) => {
  if (header === undefined) {
    return false;
  }

  const tokens = header
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);

  return tokens.some((encoding) => encoding !== "identity");
};

const receive = Effect.gen(function* receivePostmarkWebhook() {
  const token = yield* tokenParam;

  if (token.length === 0) {
    return answer(404, "This notifications URL doesn't work.");
  }

  const verified = yield* verifyPostmarkNotificationsToken(token).pipe(
    Effect.result
  );

  if (Result.isFailure(verified)) {
    return answer(404, "This notifications URL doesn't work.");
  }

  const request = yield* HttpServerRequest.HttpServerRequest;

  if (hasUnsupportedContentEncoding(request.headers["content-encoding"])) {
    yield* Effect.logWarning(
      "Refused a compressed Postmark webhook request",
      scrubLogText(request.headers["content-encoding"] ?? "")
    );

    return yield* HttpServerResponse.json(
      {
        error: "UnsupportedMediaType",
        message:
          "Compressed request bodies are not supported for Postmark webhooks.",
      },
      { status: 415 }
    ).pipe(Effect.orDie);
  }

  const secretHeader = request.headers[WEBHOOK_SECRET_HEADER];

  const body = yield* request.text.pipe(
    Effect.provideService(
      HttpIncomingMessage.MaxBodySize,
      MAX_POSTMARK_BODY_SIZE
    ),
    Effect.result
  );

  if (Result.isFailure(body)) {
    const { reason } = body.failure;

    if (
      reason._tag === "RequestParseError" &&
      reason.reason === "BodyTooLarge"
    ) {
      return answer(413, "The message is larger than Postmark sends.");
    }

    yield* Effect.logError(
      "A Postmark webhook couldn't be read",
      scrubLogText(reason.message)
    );

    return answer(500, "The message couldn't be read. Send it again later.");
  }

  return yield* receivePostmarkNotification(
    verified.success,
    body.success,
    secretHeader
  ).pipe(
    Effect.as(answer(200, "OK")),
    Effect.catchTags({
      InvalidPostmarkWebhook: (error) =>
        Effect.logWarning(
          "Refused a Postmark webhook",
          scrubLogText(error.detail)
        ).pipe(
          Effect.as(answer(403, "This isn't a verified Postmark webhook."))
        ),
      InvalidToken: () =>
        Effect.succeed(answer(404, "This notifications URL doesn't work.")),
    }),
    Effect.catchDefect((defect) =>
      Effect.logError(
        "A Postmark webhook failed",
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
 * Where a Postmark Provider Connection's webhooks post bounces and spam
 * complaints (ADR 0019). The token in the query string names the connection
 * and every payload is verified against the connection's sealed
 * `X-Mailquilt-Webhook-Secret` header in constant time.
 */
export const PostmarkWebhookRoutes = HttpRouter.add(
  "POST",
  "/api/webhooks/postmark",
  receive
);
