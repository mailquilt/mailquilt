import { createHash } from "node:crypto";

import {
  isTrackingHostAllowed,
  makeInMemoryRateLimiter,
  makeTrackingDomainCache,
  scrubLogText,
  TrackingDomainCache,
  TrackingRecorder,
  verifyClickToken,
  verifyOpenToken,
} from "@repo/core";
import type { RateLimitDecision, RateLimitRule } from "@repo/core";
import {
  Cause,
  Context,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
} from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { AuthConfig } from "../auth/config.ts";
import { clientIpFromHeaderOrPeer } from "../client-ip.ts";
import { tokenParam } from "../public-pages/responses.ts";
import { extractRequestHostname } from "../request-host.ts";
import { API_CSP } from "../security-headers.ts";

const TRACK_OPEN_IP_LIMIT = {
  max: 120,
  window: Duration.minutes(1),
} as const;

const TRACK_OPEN_TARGET_LIMIT = {
  max: 10,
  window: Duration.minutes(1),
} as const;

const TRACK_CLICK_IP_LIMIT = {
  max: 120,
  window: Duration.minutes(1),
} as const;

const TRACK_CLICK_TARGET_LIMIT = {
  max: 10,
  window: Duration.minutes(1),
} as const;

const trackingTargetKey = (
  kind: "open" | "click",
  target:
    | {
        readonly organizationId: string;
        readonly campaignId: string;
        readonly contactId: string;
        readonly url?: string;
      }
    | {
        readonly organizationId: string;
        readonly automationRunId: string;
        readonly automationStepId: string;
        readonly contactId: string;
        readonly url?: string;
      }
) => {
  const identity =
    "campaignId" in target
      ? `${target.organizationId}:c:${target.campaignId}:${target.contactId}:${target.url ?? ""}`
      : `${target.organizationId}:a:${target.automationRunId}:${target.automationStepId}:${target.contactId}:${target.url ?? ""}`;

  const digest = createHash("sha256")
    .update(identity)
    .digest("hex")
    .slice(0, 24);

  return `track-${kind}:target:${digest}`;
};

/**
 * Bounded in-memory rate limiter scoped to public tracking routes so
 * `GET /t/o` and `GET /t/c` never execute synchronous Postgres statements.
 */
export class TrackingRateLimiter extends Context.Service<
  TrackingRateLimiter,
  {
    readonly consume: (
      key: string,
      rule: RateLimitRule
    ) => Effect.Effect<RateLimitDecision>;
  }
>()("@repo/api/TrackingRateLimiter") {}

const shouldRecordTrackingEvent = (
  kind: "open" | "click",
  request: HttpServerRequest.HttpServerRequest,
  targetKey: string
) =>
  Effect.gen(function* checkTrackingRateLimits() {
    const maybeLimiter = yield* Effect.serviceOption(TrackingRateLimiter);

    if (Option.isNone(maybeLimiter)) {
      return true;
    }

    const limiter = maybeLimiter.value;
    const authConfig = yield* AuthConfig;

    const ip = Option.getOrNull(
      clientIpFromHeaderOrPeer(request, authConfig.clientIpHeader)
    );

    const targetLimit =
      kind === "open" ? TRACK_OPEN_TARGET_LIMIT : TRACK_CLICK_TARGET_LIMIT;

    const ipLimit =
      kind === "open" ? TRACK_OPEN_IP_LIMIT : TRACK_CLICK_IP_LIMIT;

    if (ip !== null) {
      const ipDecision = yield* limiter.consume(
        `track-${kind}:ip:${ip}`,
        ipLimit
      );

      if (!ipDecision.allowed) {
        return false;
      }
    }

    const targetDecision = yield* limiter.consume(targetKey, targetLimit);

    return targetDecision.allowed;
  }).pipe(
    Effect.catchDefect((defect) =>
      Effect.logWarning(
        `Tracking ${kind} rate limiter failed; skipping event recording`,
        scrubLogText(Cause.pretty(Cause.die(defect)))
      ).pipe(Effect.as(false))
    )
  );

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

const CANARY_HTML =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"></head><body></body></html>';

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

const openNotFound = () =>
  HttpServerResponse.empty({
    headers: NOT_FOUND_HEADERS,
    status: 404,
  });

const clickNotFound = () =>
  HttpServerResponse.text("This link doesn’t work.", {
    headers: NOT_FOUND_HEADERS,
    status: 404,
  });

const trackOpen = Effect.gen(function* handleTrackOpen() {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const token = yield* tokenParam;
  const requestHostname = extractRequestHostname(request);

  return yield* verifyOpenToken(token).pipe(
    Effect.flatMap((target) =>
      isTrackingHostAllowed(target, requestHostname).pipe(
        Effect.flatMap((allowed) => {
          if (!allowed) {
            return Effect.succeed(openNotFound());
          }

          return Effect.gen(function* recordOpenEvent() {
            const shouldRecord = yield* shouldRecordTrackingEvent(
              "open",
              request,
              trackingTargetKey("open", target)
            );

            if (shouldRecord) {
              const recorder = yield* TrackingRecorder;
              const receivedAt = yield* DateTime.now;
              const userAgent = request.headers["user-agent"] ?? null;

              yield* recorder
                .recordOpen(target, { receivedAt, userAgent })
                .pipe(
                  Effect.catchDefect((defect) =>
                    logTrackingFailure("open", Cause.die(defect))
                  )
                );
            }

            return HttpServerResponse.uint8Array(TRANSPARENT_GIF, {
              contentType: "image/gif",
              headers: PIXEL_HEADERS,
              status: 200,
            });
          });
        })
      )
    ),
    Effect.catchTag("InvalidToken", () => Effect.succeed(openNotFound()))
  );
});

const trackClick = Effect.gen(function* handleTrackClick() {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const token = yield* tokenParam;
  const requestHostname = extractRequestHostname(request);

  return yield* verifyClickToken(token).pipe(
    Effect.flatMap((target) =>
      isTrackingHostAllowed(target, requestHostname).pipe(
        Effect.flatMap((allowed) => {
          if (!allowed) {
            return Effect.succeed(clickNotFound());
          }

          return Effect.gen(function* recordClickEvent() {
            const shouldRecord = yield* shouldRecordTrackingEvent(
              "click",
              request,
              trackingTargetKey("click", target)
            );

            if (shouldRecord) {
              const recorder = yield* TrackingRecorder;
              const receivedAt = yield* DateTime.now;

              const signals = {
                asn: request.headers["x-mailquilt-asn"] ?? null,
                ja4: request.headers["x-mailquilt-ja4"] ?? null,
                purpose: request.headers.purpose ?? null,
                secPurpose: request.headers["sec-purpose"] ?? null,
                userAgent: request.headers["user-agent"] ?? null,
                xMoz: request.headers["x-moz"] ?? null,
                xPurpose: request.headers["x-purpose"] ?? null,
              };

              yield* recorder
                .recordClick(target, { receivedAt, signals })
                .pipe(
                  Effect.catchDefect((defect) =>
                    logTrackingFailure("click", Cause.die(defect))
                  )
                );
            }

            if (target.canary === true) {
              return HttpServerResponse.text(CANARY_HTML, {
                contentType: "text/html; charset=utf-8",
                headers: REDIRECT_HEADERS,
                status: 200,
              });
            }

            return HttpServerResponse.redirect(target.url, {
              headers: REDIRECT_HEADERS,
              status: 302,
            });
          });
        })
      )
    ),
    Effect.catchTag("InvalidToken", () => Effect.succeed(clickNotFound()))
  );
});

/**
 * Route-scoped middleware that provides a shared bounded `TrackingDomainCache`
 * per router instance unless a caller already supplied one in request context.
 */
export const DefaultTrackingDomainCacheMiddleware = HttpRouter.middleware(
  Effect.sync(() => {
    const cache = makeTrackingDomainCache();

    return <E, R>(
      httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
    ) =>
      Effect.serviceOption(TrackingDomainCache).pipe(
        Effect.flatMap((existing) =>
          Option.isSome(existing)
            ? httpEffect
            : httpEffect.pipe(Effect.provideService(TrackingDomainCache, cache))
        )
      );
  })
).layer;

/**
 * Route-scoped middleware that provides a shared bounded in-memory
 * `TrackingRateLimiter` per router instance unless a caller already supplied
 * one in request context.
 */
export const DefaultTrackingRateLimiterMiddleware = HttpRouter.middleware(
  Effect.sync(() => {
    const limiter = makeInMemoryRateLimiter();

    return <E, R>(
      httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
    ) =>
      Effect.serviceOption(TrackingRateLimiter).pipe(
        Effect.flatMap((existing) =>
          Option.isSome(existing)
            ? httpEffect
            : httpEffect.pipe(
                Effect.provideService(TrackingRateLimiter, limiter)
              )
        )
      );
  })
).layer;

/**
 * Public open-tracking pixel (`GET /t/o`) and click-tracking redirect
 * (`GET /t/c`) endpoints. Neither requires a session or cookies; each relies
 * solely on its HMAC-signed token (ADR 0016).
 */
export const TrackingRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/t/o", trackOpen),
  HttpRouter.add("GET", "/t/c", trackClick)
);
