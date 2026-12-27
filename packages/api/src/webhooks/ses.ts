import {
  receiveSesNotification,
  scrubLogText,
  verifySesNotificationsToken,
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

// WARNING: SNS's 256 KB limit is on the Message, which its envelope wraps and escapes again, doubling each quote and backslash; 1 MiB holds the largest one, and one refused for size is never sent again.
const MAX_SNS_BODY_SIZE = ByteSize.mebibytes(1);

const answer = (status: number, text: string) =>
  HttpServerResponse.text(text, { status });

const receive = Effect.gen(function* receiveSesWebhook() {
  const token = yield* tokenParam;

  if (token.length === 0) {
    return answer(404, "This notifications URL doesn't work.");
  }

  const verified = yield* verifySesNotificationsToken(token).pipe(
    Effect.result
  );

  if (Result.isFailure(verified)) {
    return answer(404, "This notifications URL doesn't work.");
  }

  const request = yield* HttpServerRequest.HttpServerRequest;

  const unsupportedEncoding = yield* rejectUnsupportedContentEncoding(
    request,
    "SES"
  );

  if (unsupportedEncoding !== null) {
    return unsupportedEncoding;
  }

  const body = yield* request.text.pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, MAX_SNS_BODY_SIZE),
    Effect.result
  );

  if (Result.isFailure(body)) {
    const { reason } = body.failure;

    if (
      reason._tag === "RequestParseError" &&
      reason.reason === "BodyTooLarge"
    ) {
      return answer(413, "The message is larger than SNS sends.");
    }

    yield* Effect.logError(
      "An SES notification couldn't be read",
      scrubLogText(reason.message)
    );

    return answer(500, "The message couldn't be read. Send it again later.");
  }

  return yield* receiveSesNotification(verified.success, body.success).pipe(
    Effect.as(answer(200, "OK")),
    Effect.catchTags({
      InvalidSnsMessage: (error) =>
        Effect.logWarning(
          "Refused an SES notification",
          scrubLogText(error.detail)
        ).pipe(Effect.as(answer(403, "This isn't a message SNS signed."))),
      InvalidToken: () =>
        Effect.succeed(answer(404, "This notifications URL doesn't work.")),
      SnsUnreachable: (error) =>
        Effect.logError(
          "An SES notification couldn't be checked",
          scrubLogText(error.detail)
        ).pipe(
          Effect.as(
            answer(502, "SNS couldn't be reached. Send it again later.")
          )
        ),
    }),
    Effect.catchDefect((defect) =>
      Effect.logError(
        "An SES notification failed",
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
 * Where an SES Provider Connection's SNS topic posts bounces and complaints
 * (ADR 0019). The token in the query string names the connection and is
 * the only credential; every message must also carry SNS's signature. A
 * message is answered 200 once recorded, or ignored, so SNS stops sending
 * it, and 5xx when it should send it again.
 */
export const SesWebhookRoutes = HttpRouter.add(
  "POST",
  "/api/webhooks/ses",
  receive
);
