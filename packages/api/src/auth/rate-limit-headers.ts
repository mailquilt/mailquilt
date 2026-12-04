import { Effect } from "effect";
import { HttpEffect, HttpServerResponse } from "effect/http";

export interface RateLimitHeaderInfo {
  readonly limit: number;
  readonly remaining: number;
  readonly resetSeconds: number;
  readonly retryAfterSeconds?: number | undefined;
}

/**
 * Attaches `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`, and
 * (when denied) `Retry-After` headers to the outgoing HTTP response.
 */
export const attachRateLimitHeaders = (info: RateLimitHeaderInfo) =>
  HttpEffect.appendPreResponseHandler((_request, response) =>
    Effect.succeed(
      HttpServerResponse.setHeaders(
        response,
        info.retryAfterSeconds === undefined
          ? {
              "RateLimit-Limit": String(info.limit),
              "RateLimit-Remaining": String(info.remaining),
              "RateLimit-Reset": String(info.resetSeconds),
            }
          : {
              "RateLimit-Limit": String(info.limit),
              "RateLimit-Remaining": String(info.remaining),
              "RateLimit-Reset": String(info.resetSeconds),
              "Retry-After": String(info.retryAfterSeconds),
            }
      )
    )
  );
