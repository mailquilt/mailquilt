import {
  LETTERMINT_WEBHOOK_SIGNATURE_HEADER,
  receiveLettermintNotification,
  scrubLogText,
  verifyLettermintNotificationsToken,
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

const MAX_LETTERMINT_BODY_SIZE = ByteSize.kibibytes(256);

const answer = (status: number, text: string) =>
  HttpServerResponse.text(text, { status });

const receive = Effect.gen(function* receiveLettermintWebhook() {
  const token = yield* tokenParam;

  if (token.length === 0) {
    return answer(404, "This notifications URL doesn't work.");
  }

  const verified = yield* verifyLettermintNotificationsToken(token).pipe(
    Effect.result
  );

  if (Result.isFailure(verified)) {
    return answer(404, "This notifications URL doesn't work.");
  }

  const request = yield* HttpServerRequest.HttpServerRequest;

  const unsupportedEncoding = yield* rejectUnsupportedContentEncoding(
    request,
    "Lettermint"
  );

  if (unsupportedEncoding !== null) {
    return unsupportedEncoding;
  }

  const signatureHeader = request.headers[LETTERMINT_WEBHOOK_SIGNATURE_HEADER];

  const body = yield* request.text.pipe(
    Effect.provideService(
      HttpIncomingMessage.MaxBodySize,
      MAX_LETTERMINT_BODY_SIZE
    ),
    Effect.result
  );

  if (Result.isFailure(body)) {
    const { reason } = body.failure;

    if (
      reason._tag === "RequestParseError" &&
      reason.reason === "BodyTooLarge"
    ) {
      return answer(413, "The message is larger than Lettermint sends.");
    }

    yield* Effect.logError(
      "A Lettermint webhook couldn't be read",
      scrubLogText(reason.message)
    );

    return answer(500, "The message couldn't be read. Send it again later.");
  }

  return yield* receiveLettermintNotification(
    verified.success,
    body.success,
    signatureHeader
  ).pipe(
    Effect.as(answer(200, "OK")),
    Effect.catchTags({
      InvalidLettermintWebhook: (error) =>
        Effect.logWarning(
          "Refused a Lettermint webhook",
          scrubLogText(error.detail)
        ).pipe(
          Effect.as(answer(401, "This isn't a verified Lettermint webhook."))
        ),
      InvalidToken: () =>
        Effect.succeed(answer(404, "This notifications URL doesn't work.")),
    }),
    Effect.catchDefect((defect) =>
      Effect.logError(
        "A Lettermint webhook failed",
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
 * Where a Lettermint Provider Connection's webhooks post bounces and spam
 * complaints (ADR 0019, ADR 0032, ADR 0039). The signed URL token names the
 * connection and every payload is verified against the connection's sealed
 * HMAC-SHA256 signing secret via `X-Lettermint-Signature` within a ±5 minute
 * replay window before durable enqueue into `webhook-feedback`.
 */
export const LettermintWebhookRoutes = HttpRouter.add(
  "POST",
  "/api/webhooks/lettermint",
  receive
);
