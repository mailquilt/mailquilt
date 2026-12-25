import { OutboundGuard, SendDeferred } from "@repo/core";
import { SendFailed } from "@repo/domain";
import { Cause, Clock, Deferred, Effect, Exit, Stream } from "effect";
import type { HttpClientResponse } from "effect/http";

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
