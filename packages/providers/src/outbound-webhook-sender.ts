import { Buffer } from "node:buffer";
import https from "node:https";
import { isIP } from "node:net";

import { OutboundGuard, OutboundWebhookSender } from "@repo/core";
import type { OutboundWebhookSendOutcome } from "@repo/core";
import {
  OUTBOUND_WEBHOOK_REQUEST_TIMEOUT_MS,
  OUTBOUND_WEBHOOK_RESPONSE_SNIPPET_MAX_BYTES,
  OutboundWebhookUrlBlocked,
  parseOutboundWebhookUrl,
} from "@repo/domain";
import { Duration, Effect, Layer, Predicate } from "effect";
import { NetAddress } from "effect/net";

type NodeLookupDone = (
  err: NodeJS.ErrnoException | null,
  address:
    | string
    | readonly { readonly address: string; readonly family: number }[],
  family?: number
) => void;

/** Input to one pinned HTTPS POST request bound to an `OutboundGuard`-checked IP. */
export interface PinnedWebhookPostInput {
  readonly body: string;
  readonly ca?: string | undefined;
  readonly checkedIp: string;
  readonly family: 4 | 6;
  readonly headers: Readonly<Record<string, string>>;
  readonly hostname: string;
  readonly maxResponseBytes: number;
  readonly path: string;
  readonly port: number;
  readonly timeoutMs: number;
}

/** Pluggable pinned HTTPS POST transport (defaults to `nodePinnedWebhookPost`). */
export type PinnedWebhookPost = (
  input: PinnedWebhookPostInput
) => Effect.Effect<OutboundWebhookSendOutcome>;

const concatChunks = (chunks: readonly Uint8Array[], totalBytes: number) => {
  const combined = new Uint8Array(totalBytes);
  let offset = 0;

  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.length;
  }

  return combined;
};

const nodePinnedWebhookPost: PinnedWebhookPost = (input) =>
  Effect.callback<OutboundWebhookSendOutcome>((resume) => {
    let settled = false;

    const finish = (outcome: OutboundWebhookSendOutcome) => {
      if (settled) {
        return;
      }

      settled = true;
      resume(Effect.succeed(outcome));
    };

    const lookup = (
      _host: string,
      options: { readonly all?: boolean },
      done: NodeLookupDone
    ) => {
      if (options.all === true) {
        done(null, [{ address: input.checkedIp, family: input.family }]);

        return;
      }

      done(null, input.checkedIp, input.family);
    };

    const bodyBuffer = Buffer.from(input.body, "utf-8");

    const req = https.request(
      {
        agent: false,
        ca: input.ca,
        headers: {
          "content-length": String(bodyBuffer.byteLength),
          "content-type": "application/json; charset=utf-8",
          "user-agent": "Mailquilt-Webhooks/1.0",
          ...input.headers,
        },
        hostname: input.hostname,
        // SAFETY: Node's `https.RequestOptions["lookup"]` overloads accept both single-address and `{ all: true }` callbacks; Bun 1.5 calls `lookup` with `{ all: true }`.
        lookup: lookup as https.RequestOptions["lookup"],
        method: "POST",
        minVersion: "TLSv1.2",
        path: input.path,
        port: input.port,
        rejectUnauthorized: true,
        servername: isIP(input.hostname) === 0 ? input.hostname : undefined,
        timeout: input.timeoutMs,
      },
      (res) => {
        const status = res.statusCode ?? 0;

        const normalizedStatus =
          Number.isInteger(status) && status >= 100 && status <= 599
            ? status
            : null;

        const chunks: Uint8Array[] = [];
        let totalBytes = 0;

        const finalize = () => {
          const snippet =
            totalBytes === 0
              ? null
              : new TextDecoder("utf-8").decode(
                  concatChunks(chunks, totalBytes)
                );

          if (status >= 200 && status < 300) {
            finish({
              httpStatus: status,
              ok: true,
              responseSnippet: snippet,
            });

            return;
          }

          let errorMessage = "Endpoint returned an invalid HTTP status.";

          if (status >= 300 && status < 400) {
            errorMessage = `Endpoint returned redirect HTTP ${status}; redirects are not followed.`;
          } else if (normalizedStatus !== null) {
            errorMessage = `Endpoint answered with HTTP ${normalizedStatus}.`;
          }

          finish({
            errorMessage,
            httpStatus: normalizedStatus,
            ok: false,
            responseSnippet: snippet,
          });
        };

        let intentionallyTruncated = false;

        res.on("data", (chunk: Buffer | Uint8Array | string) => {
          if (settled) {
            return;
          }

          const bytes = Predicate.isString(chunk)
            ? Buffer.from(chunk, "utf-8")
            : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);

          const remaining = input.maxResponseBytes - totalBytes;

          if (remaining <= 0) {
            intentionallyTruncated = true;
            finalize();
            req.destroy();

            return;
          }

          if (bytes.byteLength >= remaining) {
            chunks.push(bytes.subarray(0, remaining));
            totalBytes += remaining;
            intentionallyTruncated = true;
            finalize();
            req.destroy();

            return;
          }

          chunks.push(bytes);
          totalBytes += bytes.byteLength;
        });

        res.on("end", () => {
          if (!intentionallyTruncated && !res.complete) {
            finish({
              errorMessage: "Webhook response stream ended unexpectedly.",
              httpStatus: normalizedStatus,
              ok: false,
              responseSnippet: null,
            });

            return;
          }

          finalize();
        });

        res.on("error", () => {
          finish({
            errorMessage: "Webhook response stream ended unexpectedly.",
            httpStatus: normalizedStatus,
            ok: false,
            responseSnippet: null,
          });
        });

        res.on("close", () => {
          if (!settled) {
            if (!intentionallyTruncated && !res.complete) {
              finish({
                errorMessage: "Webhook response stream ended unexpectedly.",
                httpStatus: normalizedStatus,
                ok: false,
                responseSnippet: null,
              });

              return;
            }

            finalize();
          }
        });
      }
    );

    req.on("timeout", () => {
      req.destroy();
      finish({
        errorMessage: "Webhook endpoint timed out after 10 seconds.",
        httpStatus: null,
        ok: false,
        responseSnippet: null,
      });
    });

    req.on("error", () => {
      finish({
        errorMessage:
          "Webhook endpoint could not be reached. Check the HTTPS URL and TLS certificate.",
        httpStatus: null,
        ok: false,
        responseSnippet: null,
      });
    });

    req.write(bodyBuffer);
    req.end();

    return Effect.sync(() => {
      req.destroy();
    });
  });

/**
 * Live `OutboundWebhookSender` adapter backed by `OutboundGuard` (uncached
 * DNS lookup + IP classification on both save and delivery) and pinned HTTPS
 * POST (ADR 0010).
 */
export const outboundWebhookSenderLayer = (options?: {
  readonly ca?: string;
  readonly post?: PinnedWebhookPost;
}) => {
  const post = options?.post ?? nodePinnedWebhookPost;

  return Layer.effect(
    OutboundWebhookSender,
    Effect.gen(function* makeOutboundWebhookSender() {
      const guard = yield* OutboundGuard;

      const checkUrl = (url: string) =>
        Effect.gen(function* checkOutboundUrl() {
          const parsed = parseOutboundWebhookUrl(url);

          if (parsed === null) {
            return yield* new OutboundWebhookUrlBlocked({
              detail:
                "Enter a valid https:// URL without embedded credentials.",
            });
          }

          const checked = yield* guard.check(parsed.hostname, parsed.port).pipe(
            Effect.catchTags({
              HostLookupFailed: () =>
                Effect.fail(
                  new OutboundWebhookUrlBlocked({
                    detail: "Couldn't look up that webhook host.",
                  })
                ),
              HostNotFound: () =>
                Effect.fail(
                  new OutboundWebhookUrlBlocked({
                    detail: "That webhook host has no DNS address.",
                  })
                ),
              OutboundBlocked: () =>
                Effect.fail(
                  new OutboundWebhookUrlBlocked({
                    detail:
                      "That webhook host resolves to a private, loopback, or restricted network address.",
                  })
                ),
            })
          );

          const family: 4 | 6 = NetAddress.isIpv6Address(checked.address)
            ? 6
            : 4;

          return {
            checkedIp: NetAddress.formatIp(checked.address),
            family,
            parsed,
          };
        });

      return {
        send: (request) =>
          checkUrl(request.url).pipe(
            Effect.flatMap(({ checkedIp, family, parsed }) =>
              post({
                body: request.body,
                ca: options?.ca,
                checkedIp,
                family,
                headers: {
                  "x-mailquilt-delivery-id": request.deliveryId,
                  "x-mailquilt-event": request.eventType,
                  "x-mailquilt-signature": request.signatureHeader,
                },
                hostname: parsed.hostname,
                maxResponseBytes: OUTBOUND_WEBHOOK_RESPONSE_SNIPPET_MAX_BYTES,
                path: parsed.path,
                port: parsed.port,
                timeoutMs: OUTBOUND_WEBHOOK_REQUEST_TIMEOUT_MS,
              }).pipe(
                Effect.timeout(
                  Duration.millis(OUTBOUND_WEBHOOK_REQUEST_TIMEOUT_MS + 500)
                ),
                Effect.catchTag("TimeoutError", () =>
                  Effect.succeed({
                    errorMessage:
                      "Webhook endpoint timed out after 10 seconds.",
                    httpStatus: null,
                    ok: false,
                    responseSnippet: null,
                  } satisfies OutboundWebhookSendOutcome)
                )
              )
            ),
            Effect.catchTag("OutboundWebhookUrlBlocked", (blocked) =>
              Effect.succeed({
                errorMessage: blocked.detail,
                httpStatus: null,
                ok: false,
                responseSnippet: null,
              } satisfies OutboundWebhookSendOutcome)
            )
          ),
        validateUrl: (url) => checkUrl(url).pipe(Effect.asVoid),
      };
    })
  );
};
