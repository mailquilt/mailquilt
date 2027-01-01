import {
  OutboundGuard,
  ProviderSuppressionSyncError,
  SendDeferred,
} from "@repo/core";
import { SendFailed } from "@repo/domain";
import { Cause, Clock, Deferred, Duration, Effect, Exit, Stream } from "effect";
import type {
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http";
import { FetchHttpClient } from "effect/http";

import { formatFailureDetail } from "./failure-detail.ts";

const MAX_RESPONSE_BYTES = 64 * 1024;

const OUTBOUND_GUARD_CACHE_TTL_MS = 60 * 1000;

/**
 * Deduplicates concurrent calls sharing the same key so only one fiber runs
 * `compute` at a time. Waiters share the leader's `Exit` (success, typed
 * failure, or defect); if the leader is interrupted, waiting fibers retry so
 * another fiber becomes the leader.
 */
export const singleFlight = <A, E>(
  inFlight: Map<string, Deferred.Deferred<Exit.Exit<A, E>>>,
  key: string,
  compute: Effect.Effect<A, E>
) =>
  Effect.gen(function* runSingleFlight() {
    let settled = false;

    while (!settled) {
      const existing = inFlight.get(key);

      if (existing !== undefined) {
        const exit = yield* Deferred.await(existing);

        if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) {
          continue;
        }

        settled = true;

        return yield* exit;
      }

      const leaderResult = yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* runLeader() {
          if (inFlight.has(key)) {
            return { _tag: "retry" as const };
          }

          const deferred = Deferred.makeUnsafe<Exit.Exit<A, E>>();

          inFlight.set(key, deferred);

          const exit = yield* Effect.exit(restore(compute));

          inFlight.delete(key);
          yield* Deferred.succeed(deferred, exit);

          return { _tag: "done" as const, exit };
        })
      );

      if (leaderResult._tag === "done") {
        settled = true;

        return yield* leaderResult.exit;
      }
    }

    return yield* Effect.die("Unreachable single-flight state");
  });

/**
 * Wraps `OutboundGuard.check` for a fixed vendor API host with a 60-second
 * positive TTL cache and single-flight deduplication keyed by `(host, port)`.
 * Refusals are never cached, and timestamps come from `Clock.currentTimeMillis`
 * so `TestClock` tests remain deterministic.
 *
 * Only for Mailquilt-pinned vendor API hosts (e.g. Mailgun, Postmark, SendGrid,
 * Cloudflare DNS, SES/STS). Customer-chosen hosts (SMTP/IMAP) must call
 * `OutboundGuard.check` uncached and pin the socket to the checked IP per
 * ADR 0010.
 */
export const makeCachedHostCheck = (vendorLabel: string) =>
  Effect.gen(function* buildCachedHostCheck() {
    const guard = yield* OutboundGuard;
    const allowedUntil = new Map<string, number>();

    const inFlight = new Map<
      string,
      Deferred.Deferred<Exit.Exit<void, SendFailed | SendDeferred>>
    >();

    return (host: string, port: number) =>
      Effect.gen(function* checkCachedHost() {
        const key = `${host}:${port}`;
        const nowMs = yield* Clock.currentTimeMillis;
        const expiresAtMs = allowedUntil.get(key);

        if (expiresAtMs !== undefined && nowMs < expiresAtMs) {
          return;
        }

        yield* singleFlight(
          inFlight,
          key,
          Effect.gen(function* verifyHost() {
            const lockedNowMs = yield* Clock.currentTimeMillis;
            const rechecked = allowedUntil.get(key);

            if (rechecked !== undefined && lockedNowMs < rechecked) {
              return;
            }

            yield* guard.check(host, port).pipe(
              Effect.catchTags({
                HostLookupFailed: (error) =>
                  Effect.fail(
                    new SendDeferred({
                      everyEmail: true,
                      failed: new SendFailed({
                        detail: formatFailureDetail(
                          `Couldn't look up ${error.host}: ${error.detail}`,
                          `Couldn't look up ${error.host}.`
                        ),
                        reason: "unreachable",
                      }),
                    })
                  ),
                HostNotFound: (error) =>
                  Effect.fail(
                    new SendFailed({
                      detail: `${error.host} has no address.`,
                      reason: "host-not-found",
                    })
                  ),
                OutboundBlocked: () =>
                  Effect.fail(
                    new SendFailed({
                      detail: `${vendorLabel} host was refused by the outbound guard.`,
                      reason: "blocked",
                    })
                  ),
              })
            );

            const checkedAtMs = yield* Clock.currentTimeMillis;

            allowedUntil.set(key, checkedAtMs + OUTBOUND_GUARD_CACHE_TTL_MS);
          })
        );
      });
  });

const emptyBodyAccumulator = () => {
  const chunks: Uint8Array[] = [];

  return { chunks, totalBytes: 0 };
};

const concatChunks = (chunks: readonly Uint8Array[], totalBytes: number) => {
  const combined = new Uint8Array(totalBytes);
  let offset = 0;

  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.length;
  }

  return combined;
};

/**
 * Reads an HTTP response body into UTF-8 text in O(N) time by buffering chunks
 * and concatenating once, failing as soon as the byte count exceeds `maxBytes`
 * (defaults to 64 KiB).
 */
export const boundedBodyText = (
  response: HttpClientResponse.HttpClientResponse,
  vendorLabel: string,
  maxBytes = MAX_RESPONSE_BYTES
) =>
  response.stream.pipe(
    Stream.runFoldEffect(emptyBodyAccumulator, (state, chunk) => {
      const nextTotal = state.totalBytes + chunk.length;

      if (nextTotal > maxBytes) {
        return Effect.fail(
          new SendFailed({
            detail: `${vendorLabel} response exceeded maximum allowed size.`,
            reason: "failed",
          })
        );
      }

      state.chunks.push(chunk);

      return Effect.succeed({
        chunks: state.chunks,
        totalBytes: nextTotal,
      });
    }),
    Effect.mapError((streamFailure) =>
      streamFailure._tag === "SendFailed"
        ? streamFailure
        : new SendFailed({
            detail: `${vendorLabel} response stream ended unexpectedly.`,
            reason: "failed",
          })
    ),
    Effect.map(({ chunks, totalBytes }) =>
      new TextDecoder("utf-8").decode(concatChunks(chunks, totalBytes))
    )
  );

/**
 * Cleanly drains an unused HTTP response body up to 64 KiB so HTTP/1.1
 * keep-alive connections remain reusable, while skipping stream allocation
 * completely for 204/304 responses and `Content-Length: 0` empty bodies.
 */
export const drainResponse = (
  response: HttpClientResponse.HttpClientResponse
) => {
  if (
    response.status === 204 ||
    response.status === 304 ||
    response.headers["content-length"]?.trim() === "0"
  ) {
    return Effect.void;
  }

  return response.stream.pipe(
    Stream.runFoldEffect(
      () => 0,
      (bytesRead, chunk) => {
        const nextBytes = bytesRead + chunk.length;

        if (nextBytes > MAX_RESPONSE_BYTES) {
          return Effect.fail("drain-cap" as const);
        }

        return Effect.succeed(nextBytes);
      }
    ),
    Effect.ignore
  );
};

/**
 * Classifies a non-2xx HTTP status from a provider's send endpoint into a
 * `SendFailed` or `SendDeferred` outcome while preserving vendor-specific
 * wording.
 */
export const classifyProviderSendStatus = (
  status: number,
  options: {
    readonly authDetail: string;
    readonly rejectedSuffix?: string;
    readonly vendorLabel: string;
  }
) => {
  if (status === 401 || status === 403) {
    return new SendFailed({
      detail: options.authDetail,
      reason: "auth",
    });
  }

  if (status === 429) {
    return new SendDeferred({
      everyEmail: true,
      failed: new SendFailed({
        detail: `${options.vendorLabel} rate limited the send request.`,
        reason: "unavailable",
      }),
    });
  }

  if (status === 503) {
    return new SendDeferred({
      everyEmail: true,
      failed: new SendFailed({
        detail: `${options.vendorLabel} is temporarily unavailable.`,
        reason: "unavailable",
      }),
    });
  }

  if (status === 500 || status === 502 || status === 504) {
    return new SendFailed({
      detail: `${options.vendorLabel} answered with HTTP ${status}.`,
      reason: "failed",
    });
  }

  if (status >= 400 && status < 500) {
    const suffix = options.rejectedSuffix ?? "";

    return new SendFailed({
      detail: `${options.vendorLabel} rejected the message (HTTP ${status})${suffix}.`,
      reason: "rejected",
    });
  }

  return new SendFailed({
    detail: `${options.vendorLabel} answered with HTTP ${status}.`,
    reason: "failed",
  });
};

/**
 * Classifies a non-2xx HTTP status from a provider's account-inspection or
 * webhook-management endpoint into a `SendFailed` outcome.
 */
export const classifyProviderInspectStatus = (
  status: number,
  options: {
    readonly authDetail: string;
    readonly vendorLabel: string;
  }
) => {
  if (status === 401 || status === 403) {
    return new SendFailed({
      detail: options.authDetail,
      reason: "auth",
    });
  }

  if (status === 429 || status === 503) {
    return new SendFailed({
      detail: `${options.vendorLabel} is temporarily unavailable.`,
      reason: "unavailable",
    });
  }

  return new SendFailed({
    detail: `${options.vendorLabel} answered with HTTP ${status}.`,
    reason: "failed",
  });
};

const MAX_RETRY_AFTER_SECONDS = 3600;

const INTEGER_SECONDS = /^\d+$/u;

const parseRetryAfterSeconds = (header: string | undefined, nowMs: number) => {
  if (header === undefined) {
    return null;
  }

  const trimmed = header.trim();

  if (trimmed === "") {
    return null;
  }

  if (INTEGER_SECONDS.test(trimmed)) {
    const parsed = Math.trunc(Number(trimmed));

    if (!Number.isFinite(parsed) || parsed <= 0) {
      return null;
    }

    return Math.min(parsed, MAX_RETRY_AFTER_SECONDS);
  }

  const targetMs = Date.parse(trimmed);

  if (Number.isNaN(targetMs)) {
    return null;
  }

  const diffSeconds = Math.ceil((targetMs - nowMs) / 1000);

  if (diffSeconds <= 0) {
    return null;
  }

  return Math.min(diffSeconds, MAX_RETRY_AFTER_SECONDS);
};

/**
 * Classifies a non-2xx HTTP status from a provider's suppression-sync endpoint
 * into a `ProviderSuppressionSyncError` without exposing raw response bodies,
 * credentials, or recipient addresses.
 */
export const classifySuppressionSyncStatus = (
  status: number,
  vendorLabel: string,
  retryAfterHeader: string | undefined,
  nowMs: number
) => {
  const retryAfterSeconds = parseRetryAfterSeconds(retryAfterHeader, nowMs);

  if (status === 429) {
    return new ProviderSuppressionSyncError({
      detail: `${vendorLabel} rate limited suppression sync (HTTP 429).`,
      retryAfterSeconds,
      retryable: true,
      statusCode: status,
    });
  }

  if (status >= 500 && status <= 599) {
    return new ProviderSuppressionSyncError({
      detail: `${vendorLabel} returned HTTP ${status} while syncing a suppression.`,
      retryAfterSeconds,
      retryable: true,
      statusCode: status,
    });
  }

  if (status === 401 || status === 403) {
    return new ProviderSuppressionSyncError({
      detail: `${vendorLabel} rejected suppression sync credentials (HTTP ${status}).`,
      retryAfterSeconds: null,
      retryable: false,
      statusCode: status,
    });
  }

  return new ProviderSuppressionSyncError({
    detail: `${vendorLabel} rejected suppression sync (HTTP ${status}).`,
    retryAfterSeconds: null,
    retryable: false,
    statusCode: status,
  });
};

/**
 * Maps an `OutboundGuard` / cached host-check failure into a
 * `ProviderSuppressionSyncError` (`unreachable` / DNS errors retryable,
 * `blocked` / `host-not-found` permanent).
 */
export const toSuppressionSyncHostError = (
  error: SendFailed | SendDeferred,
  vendorLabel: string
) => {
  const failed = error._tag === "SendDeferred" ? error.failed : error;

  return new ProviderSuppressionSyncError({
    detail: `${vendorLabel} host check failed while syncing a suppression.`,
    retryAfterSeconds: null,
    retryable:
      failed.reason === "unreachable" || failed.reason === "unavailable",
    statusCode: null,
  });
};

/**
 * Executes a suppression-sync HTTP request through `OutboundGuard` with
 * `redirect: "manual"`, bounded response draining, strict timeout, and
 * `Retry-After`-aware classification into `ProviderSuppressionSyncError`.
 */
export const executeSuppressionSyncRequest = (options: {
  readonly checkHost: Effect.Effect<void, SendFailed | SendDeferred>;
  readonly http: HttpClient.HttpClient;
  readonly onSuccess?: (
    response: HttpClientResponse.HttpClientResponse
  ) => Effect.Effect<void, ProviderSuppressionSyncError>;
  readonly request: HttpClientRequest.HttpClientRequest;
  readonly timeout: Duration.Duration;
  readonly vendorLabel: string;
}) =>
  Effect.gen(function* runSuppressionSyncRequest() {
    yield* options.checkHost.pipe(
      Effect.mapError((error) =>
        toSuppressionSyncHostError(error, options.vendorLabel)
      )
    );

    const response = yield* options.http.execute(options.request).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, {
        redirect: "manual",
      }),
      Effect.mapError(
        () =>
          new ProviderSuppressionSyncError({
            detail: `${options.vendorLabel} could not be reached while syncing a suppression.`,
            retryAfterSeconds: null,
            retryable: true,
            statusCode: null,
          })
      )
    );

    if (response.status >= 200 && response.status < 300) {
      if (options.onSuccess !== undefined) {
        return yield* options.onSuccess(response);
      }

      yield* drainResponse(response);

      return;
    }

    yield* drainResponse(response);

    const nowMs = yield* Clock.currentTimeMillis;

    return yield* classifySuppressionSyncStatus(
      response.status,
      options.vendorLabel,
      response.headers["retry-after"],
      nowMs
    );
  }).pipe(
    Effect.timeout(options.timeout),
    Effect.catchTag("TimeoutError", () =>
      Effect.fail(
        new ProviderSuppressionSyncError({
          detail: `${options.vendorLabel} did not answer within ${Duration.format(options.timeout)} while syncing a suppression.`,
          retryAfterSeconds: null,
          retryable: true,
          statusCode: null,
        })
      )
    )
  );
