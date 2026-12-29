import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";

import { classifyAddress, EmailLinkChecker, OutboundGuard } from "@repo/core";
import type { LinkCheckItemResultValue } from "@repo/domain";
import { Duration, Effect, Layer } from "effect";
import { NetAddress } from "effect/net";

const LINK_PROBE_TIMEOUT_MS = 5000;
const LINK_PROBE_TIMEOUT = Duration.millis(LINK_PROBE_TIMEOUT_MS);
const LINK_URL_TOTAL_TIMEOUT = Duration.seconds(15);
const MAX_REDIRECT_HOPS = 3;
const LINK_CHECK_CONCURRENCY = 5;
const HTTP_PORT = 80;
const HTTPS_PORT = 443;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** Input to a pinned HTTP/HTTPS HEAD or header-only GET probe. */
export interface PinnedLinkProbeInput {
  readonly checkedIp: string;
  readonly family: 4 | 6;
  readonly hostname: string;
  readonly method: "GET" | "HEAD";
  readonly path: string;
  readonly port: number;
  readonly protocol: "http:" | "https:";
  readonly timeoutMs: number;
}

interface PinnedLinkProbeResponse {
  readonly location?: string | undefined;
  readonly status: number;
}

/** Pluggable low-level probe function (defaults to `nodePinnedLinkProbe`). */
export type PinnedLinkProbe = (
  input: PinnedLinkProbeInput
) => Effect.Effect<PinnedLinkProbeResponse, { readonly reason: string }>;

type NodeLookupDone = (
  err: NodeJS.ErrnoException | null,
  address:
    | string
    | readonly { readonly address: string; readonly family: number }[],
  family?: number
) => void;

const hasControlOrWhitespace = (value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index) ?? 0;

    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }

  return false;
};

const parsePublicHttpUrl = (rawUrl: string) => {
  if (
    rawUrl.length === 0 ||
    hasControlOrWhitespace(rawUrl) ||
    rawUrl.includes("\\")
  ) {
    return { ok: false as const, reason: "Invalid link URL." };
  }

  let parsed: URL;

  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false as const, reason: "Invalid link URL." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false as const,
      reason: "Only http:// and https:// links can be checked.",
    };
  }

  const protocol: "http:" | "https:" =
    parsed.protocol === "https:" ? "https:" : "http:";

  if (parsed.username !== "" || parsed.password !== "") {
    return {
      ok: false as const,
      reason: "Links with embedded credentials cannot be checked.",
    };
  }

  if (parsed.hostname.length === 0) {
    return { ok: false as const, reason: "Invalid link URL." };
  }

  const defaultPort = parsed.protocol === "https:" ? HTTPS_PORT : HTTP_PORT;

  const port = parsed.port === "" ? defaultPort : Number(parsed.port);

  if (!Number.isInteger(port) || port <= 0 || port > 65_535) {
    return { ok: false as const, reason: "Invalid link port." };
  }

  const rawHostname = parsed.hostname;

  const hostname =
    rawHostname.startsWith("[") && rawHostname.endsWith("]")
      ? rawHostname.slice(1, -1)
      : rawHostname;

  const path = `${parsed.pathname || "/"}${parsed.search}`;

  return {
    hostname,
    ok: true as const,
    path,
    port,
    protocol,
    url: parsed,
  };
};

const statusReasonFor = (status: number) => {
  if (status === 400) {
    return "Bad Request";
  }

  if (status === 401) {
    return "Unauthorized";
  }

  if (status === 403) {
    return "Forbidden";
  }

  if (status === 404) {
    return "Not Found";
  }

  if (status === 410) {
    return "Gone";
  }

  if (status === 429) {
    return "Too Many Requests";
  }

  if (status >= 500) {
    return "Server Error";
  }

  return `HTTP ${status}`;
};

/**
 * Low-level IP-pinned HTTP/HTTPS probe that resolves `lookup` strictly to the
 * `OutboundGuard`-checked IP, sets SNI + `rejectUnauthorized: true` for HTTPS,
 * and destroys the response and socket immediately after headers arrive so no
 * response body is buffered.
 */
export const nodePinnedLinkProbe: PinnedLinkProbe = (input) =>
  Effect.callback<PinnedLinkProbeResponse, { readonly reason: string }>(
    (resume) => {
      let settled = false;

      const finish = (
        effect: Effect.Effect<
          PinnedLinkProbeResponse,
          { readonly reason: string }
        >
      ) => {
        if (settled) {
          return;
        }

        settled = true;
        resume(effect);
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

      const onResponse = (res: http.IncomingMessage) => {
        const status = res.statusCode ?? 0;
        const rawLocation = res.headers.location;

        const location = Array.isArray(rawLocation)
          ? rawLocation[0]
          : rawLocation;

        // WARNING: mark settled before destroying sockets so a synchronous `error` event from `req.destroy()` cannot overwrite the received HTTP status.
        finish(Effect.succeed({ location, status }));
        res.destroy();
        req.destroy();
      };

      const headers = {
        accept: "text/html,application/xhtml+xml,*/*;q=0.8",
        "user-agent": "Mailquilt-LinkCheck/1.0",
      };

      const req =
        input.protocol === "https:"
          ? https.request(
              {
                agent: false,
                headers,
                hostname: input.hostname,
                // SAFETY: Node's `https.RequestOptions["lookup"]` accepts both single-address and `{ all: true }` callbacks; Bun 1.5 calls `lookup` with `{ all: true }`.
                lookup: lookup as https.RequestOptions["lookup"],
                method: input.method,
                minVersion: "TLSv1.2",
                path: input.path,
                port: input.port,
                rejectUnauthorized: true,
                servername:
                  isIP(input.hostname) === 0 ? input.hostname : undefined,
                timeout: input.timeoutMs,
              },
              onResponse
            )
          : http.request(
              {
                agent: false,
                headers,
                hostname: input.hostname,
                // SAFETY: Node's `http.RequestOptions["lookup"]` accepts both single-address and `{ all: true }` callbacks; Bun 1.5 calls `lookup` with `{ all: true }`.
                lookup: lookup as http.RequestOptions["lookup"],
                method: input.method,
                path: input.path,
                port: input.port,
                timeout: input.timeoutMs,
              },
              onResponse
            );

      req.on("timeout", () => {
        finish(Effect.fail({ reason: "Timed out." }));
        req.destroy();
      });

      req.on("error", () => {
        finish(Effect.fail({ reason: "Could not reach destination." }));
      });

      req.end();

      return Effect.sync(() => {
        req.destroy();
      });
    }
  );

const probeHop = (
  guard: OutboundGuard["Service"],
  pinnedProbe: PinnedLinkProbe,
  rawUrl: string
) =>
  Effect.gen(function* runHop() {
    const parsed = parsePublicHttpUrl(rawUrl);

    if (!parsed.ok) {
      return { kind: "done" as const, ok: false, reason: parsed.reason };
    }

    const checked = yield* guard.check(parsed.hostname, parsed.port).pipe(
      Effect.catchTags({
        HostLookupFailed: () =>
          Effect.fail({ reason: "Could not resolve hostname." }),
        HostNotFound: () => Effect.fail({ reason: "Domain not found." }),
        OutboundBlocked: () =>
          Effect.fail({ reason: "Blocked private or unsafe destination." }),
      }),
      Effect.result
    );

    if (checked._tag === "Failure") {
      return {
        kind: "done" as const,
        ok: false,
        reason: checked.failure.reason,
      };
    }

    if (classifyAddress(checked.success.address) !== "public") {
      return {
        kind: "done" as const,
        ok: false,
        reason: "Blocked private or unsafe destination.",
      };
    }

    const checkedIp = NetAddress.formatIp(checked.success.address);

    const family: 4 | 6 = NetAddress.isIpv6Address(checked.success.address)
      ? 6
      : 4;

    const runMethod = (method: "GET" | "HEAD") =>
      pinnedProbe({
        checkedIp,
        family,
        hostname: parsed.hostname,
        method,
        path: parsed.path,
        port: parsed.port,
        protocol: parsed.protocol,
        timeoutMs: LINK_PROBE_TIMEOUT_MS,
      }).pipe(
        Effect.timeout(LINK_PROBE_TIMEOUT),
        Effect.catchTag("TimeoutError", () =>
          Effect.fail({ reason: "Timed out." })
        ),
        Effect.result
      );

    let probeResult = yield* runMethod("HEAD");

    if (
      probeResult._tag === "Success" &&
      (probeResult.success.status === 405 || probeResult.success.status === 501)
    ) {
      probeResult = yield* runMethod("GET");
    }

    if (probeResult._tag === "Failure") {
      return {
        kind: "done" as const,
        ok: false,
        reason: probeResult.failure.reason,
      };
    }

    const { location, status } = probeResult.success;

    if (REDIRECT_STATUSES.has(status) && location !== undefined) {
      const trimmedLocation = location.trim();

      if (
        trimmedLocation.length === 0 ||
        hasControlOrWhitespace(trimmedLocation) ||
        trimmedLocation.includes("\\")
      ) {
        return {
          kind: "done" as const,
          ok: false,
          reason: "Invalid redirect target.",
          status,
        };
      }

      let nextParsed: URL;

      try {
        nextParsed = new URL(trimmedLocation, parsed.url);
      } catch {
        return {
          kind: "done" as const,
          ok: false,
          reason: "Invalid redirect target.",
          status,
        };
      }

      if (parsed.protocol === "https:" && nextParsed.protocol === "http:") {
        return {
          kind: "done" as const,
          ok: false,
          reason: "Redirect downgraded from https:// to http://.",
          status,
        };
      }

      return {
        kind: "redirect" as const,
        nextUrl: nextParsed.toString(),
        status,
      };
    }

    if (status >= 200 && status < 300) {
      return { kind: "done" as const, ok: true, status };
    }

    return {
      kind: "done" as const,
      ok: false,
      reason: statusReasonFor(status),
      status,
    };
  });

/**
 * SSRF-safe server-side email link checker (ADR 0010):
 * - Allows only `http:` and `https:` URLs without embedded credentials.
 * - Resolves every hop through `OutboundGuard` and requires `classifyAddress === "public"`
 *   even on self-hosted installs (blocking loopback, RFC1918, link-local, and cloud metadata).
 * - Connects directly to the checked IP via `nodePinnedLinkProbe` with `HEAD` -> `GET`
 *   fallback on `405`/`501`, max 3 re-validated redirects, 5-second timeout, and zero body buffering.
 */
export const emailLinkCheckerLayer = (options?: {
  readonly pinnedProbe?: PinnedLinkProbe | undefined;
}) => {
  const pinnedProbe = options?.pinnedProbe ?? nodePinnedLinkProbe;

  return Layer.effect(
    EmailLinkChecker,
    Effect.gen(function* makeEmailLinkChecker() {
      const guard = yield* OutboundGuard;

      const checkSingleUrl = (originalUrl: string) =>
        Effect.gen(function* followHops() {
          let currentUrl = originalUrl;

          for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
            const outcome = yield* probeHop(guard, pinnedProbe, currentUrl);

            if (outcome.kind === "done") {
              if (
                outcome.reason !== undefined &&
                outcome.status !== undefined
              ) {
                return {
                  ok: outcome.ok,
                  reason: outcome.reason,
                  status: outcome.status,
                  url: originalUrl,
                } satisfies LinkCheckItemResultValue;
              }

              if (outcome.reason !== undefined) {
                return {
                  ok: outcome.ok,
                  reason: outcome.reason,
                  url: originalUrl,
                } satisfies LinkCheckItemResultValue;
              }

              return {
                ok: outcome.ok,
                status: outcome.status,
                url: originalUrl,
              } satisfies LinkCheckItemResultValue;
            }

            if (hop === MAX_REDIRECT_HOPS) {
              return {
                ok: false,
                reason: "Too many redirects.",
                status: outcome.status,
                url: originalUrl,
              } satisfies LinkCheckItemResultValue;
            }

            currentUrl = outcome.nextUrl;
          }

          return {
            ok: false,
            reason: "Too many redirects.",
            url: originalUrl,
          } satisfies LinkCheckItemResultValue;
        }).pipe(
          Effect.timeout(LINK_URL_TOTAL_TIMEOUT),
          Effect.catchTag("TimeoutError", () =>
            Effect.succeed({
              ok: false,
              reason: "Timed out.",
              url: originalUrl,
            } satisfies LinkCheckItemResultValue)
          )
        );

      return {
        checkUrls: (urls) =>
          Effect.forEach(urls, checkSingleUrl, {
            concurrency: LINK_CHECK_CONCURRENCY,
          }),
      };
    })
  );
};
