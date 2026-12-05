import {
  recordVerifiedClick,
  recordVerifiedOpen,
  scrubLogText,
  verifyClickToken,
  verifyOpenToken,
} from "@repo/core";
import { Cause, Effect, Layer } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

import { tokenParam } from "../public-pages/responses.ts";
import { API_CSP } from "../security-headers.ts";

const TRANSPARENT_GIF = new Uint8Array([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00,
  0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00,
  0x00, 0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x01,
  0x44, 0x00, 0x3b,
]);

const PIXEL_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  "Content-Security-Policy": API_CSP,
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
} as const;

const REDIRECT_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": API_CSP,
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
} as const;

const NOT_FOUND_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": API_CSP,
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
} as const;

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
