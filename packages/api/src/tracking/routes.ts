import {
  recordVerifiedClick,
  recordVerifiedOpen,
  verifyClickToken,
  verifyOpenToken,
} from "@repo/core";
import { Cause, Effect, Layer } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

import { tokenParam } from "../public-pages/responses.ts";

const TRANSPARENT_GIF = new Uint8Array([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00,
  0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00,
  0x00, 0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x01,
  0x44, 0x00, 0x3b,
]);

const PIXEL_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
} as const;

const REDIRECT_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
} as const;

const NOT_FOUND_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
} as const;

const URL_CREDENTIALS_PATTERN =
  /(?<scheme>[a-z][a-z0-9+.-]*:\/\/)(?:[^/\s@]+)@/giu;

const BEARER_TOKEN_PATTERN = /\bBearer\s+\S+/giu;

const API_KEY_PATTERN = /\bmq_[A-Za-z0-9_-]+/gu;

const AWS_CREDENTIAL_PATTERN = /\bCredential=[^\s,/"]+/giu;

const TOKEN_QUERY_PATTERN = /(?<param>[?&]token=)[^&\s"']+/giu;

const EMAIL_ADDRESS_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;

const scrubLogText = (text: string) =>
  text
    .replaceAll(URL_CREDENTIALS_PATTERN, "$<scheme>[redacted]@")
    .replaceAll(BEARER_TOKEN_PATTERN, "Bearer [redacted]")
    .replaceAll(API_KEY_PATTERN, "[redacted]")
    .replaceAll(AWS_CREDENTIAL_PATTERN, "Credential=[redacted]")
    .replaceAll(TOKEN_QUERY_PATTERN, "$<param>[redacted]")
    .replaceAll(EMAIL_ADDRESS_PATTERN, "[redacted-email]");

const logTrackingFailure = (
  kind: "open" | "click",
  cause: Cause.Cause<unknown>
) =>
  Effect.logError(
    `Recording a tracking ${kind} event failed`,
    scrubLogText(Cause.pretty(cause))
  );

const trackOpen = Effect.gen(function* handleTrackOpen() {
  const token = yield* tokenParam;

  return yield* verifyOpenToken(token).pipe(
    Effect.flatMap((target) =>
      recordVerifiedOpen(target).pipe(
        Effect.catchDefect((defect) =>
          logTrackingFailure("open", Cause.die(defect))
        ),
        Effect.as(
          HttpServerResponse.uint8Array(TRANSPARENT_GIF, {
            contentType: "image/gif",
            headers: PIXEL_HEADERS,
            status: 200,
          })
        )
      )
    ),
    Effect.catchTag("InvalidToken", () =>
      Effect.succeed(
        HttpServerResponse.empty({
          headers: NOT_FOUND_HEADERS,
          status: 404,
        })
      )
    )
  );
});

const trackClick = Effect.gen(function* handleTrackClick() {
  const token = yield* tokenParam;

  return yield* verifyClickToken(token).pipe(
    Effect.flatMap((target) =>
      recordVerifiedClick(target).pipe(
        Effect.catchDefect((defect) =>
          logTrackingFailure("click", Cause.die(defect))
        ),
        Effect.as(
          HttpServerResponse.redirect(target.url, {
            headers: REDIRECT_HEADERS,
            status: 302,
          })
        )
      )
    ),
    Effect.catchTag("InvalidToken", () =>
      Effect.succeed(
        HttpServerResponse.text("This link doesn’t work.", {
          headers: NOT_FOUND_HEADERS,
          status: 404,
        })
      )
    )
  );
});

/**
 * Public open-tracking pixel (`GET /t/o`) and click-tracking redirect
 * (`GET /t/c`) endpoints. Neither requires a session or cookies; each relies
 * solely on its HMAC-signed token (ADR 0016).
 */
export const TrackingRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/t/o", trackOpen),
  HttpRouter.add("GET", "/t/c", trackClick)
);
