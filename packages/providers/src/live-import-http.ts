import { Buffer } from "node:buffer";
import https from "node:https";
import { isIP } from "node:net";

import type { OutboundGuard } from "@repo/core";
import type { LiveImportPlatform } from "@repo/domain";
import {
  InvalidCsvFile,
  LiveImportFailed,
  MAX_CSV_IMPORT_BYTES,
  MAX_CSV_IMPORT_CELL_LENGTH,
  MAX_CSV_IMPORT_COLUMNS,
  MAX_CSV_IMPORT_ROWS,
} from "@repo/domain";
import { Duration, Effect, Predicate, Stream } from "effect";
import { FetchHttpClient, HttpClientRequest } from "effect/http";
import type { HttpClientResponse, HttpClient } from "effect/http";
import { NetAddress } from "effect/net";

const LIVE_IMPORT_REQUEST_TIMEOUT = Duration.seconds(15);

/** Overall timeout bounding a single live-API contact pull across all pages. */
export const LIVE_IMPORT_PULL_TIMEOUT = Duration.seconds(120);

const MAX_LIVE_IMPORT_PAGE_BYTES = 4 * 1024 * 1024;

/** Maximum remote pages fetched per pull (covers 100k rows at 500–1000/page). */
export const MAX_LIVE_IMPORT_PAGES = 200;

/** Maximum remote pages fetched during list/form/tag discovery. */
export const MAX_LIVE_IMPORT_LIST_PAGES = 10;

const HTTPS_PORT = 443;
const FILENAME_SAFE_SLUG = /[^a-z0-9]+/gu;
const CSV_NEEDS_QUOTING = /[",\r\n]/u;

/** Input to a pinned HTTPS GET call bound to an `OutboundGuard`-checked IP. */
export interface PinnedHttpsRequestInput {
  readonly ca?: string;
  readonly checkedIp: string;
  readonly family: 4 | 6;
  readonly headers: Readonly<Record<string, string>>;
  readonly hostname: string;
  readonly maxBytes: number;
  readonly path: string;
  readonly port: number;
  readonly timeoutMs: number;
  readonly vendorLabel: string;
}

/** Response returned by a pinned HTTPS GET call. */
export interface PinnedHttpsResponse {
  readonly body: string;
  readonly contentType?: string | undefined;
  readonly status: number;
}

/** Pluggable pinned HTTPS transport (defaults to `nodePinnedHttpsRequest`). */
export type PinnedHttpsRequest = (
  input: PinnedHttpsRequestInput
) => Effect.Effect<PinnedHttpsResponse, LiveImportFailed>;

const classifyLiveImportStatus = (status: number, vendorLabel: string) => {
  if (status === 401 || status === 403) {
    return new LiveImportFailed({
      detail: `${vendorLabel} rejected those credentials. Check your API key or token and permissions.`,
      reason: "auth",
    });
  }

  if (status === 404) {
    return new LiveImportFailed({
      detail: `${vendorLabel} could not find that resource. Check the selected list and try again.`,
      reason: "not-found",
    });
  }

  if (status === 429) {
    return new LiveImportFailed({
      detail: `${vendorLabel} rate limited the request. Wait a moment and try again.`,
      reason: "rate-limited",
    });
  }

  if (status >= 300 && status < 400) {
    return new LiveImportFailed({
      detail: `${vendorLabel} returned an unexpected redirect.`,
      reason: "failed",
    });
  }

  return new LiveImportFailed({
    detail: `${vendorLabel} answered with HTTP ${status}.`,
    reason: "failed",
  });
};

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

const readBoundedResponseText = (
  response: HttpClientResponse.HttpClientResponse,
  vendorLabel: string,
  maxBytes: number
) =>
  response.stream.pipe(
    Stream.runFoldEffect(emptyBodyAccumulator, (state, chunk) => {
      const nextTotal = state.totalBytes + chunk.length;

      if (nextTotal > maxBytes) {
        return Effect.fail(
          new LiveImportFailed({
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
    Effect.mapError((failure) =>
      failure._tag === "LiveImportFailed"
        ? failure
        : new LiveImportFailed({
            detail: `${vendorLabel} response stream ended unexpectedly.`,
            reason: "failed",
          })
    ),
    Effect.map(({ chunks, totalBytes }) =>
      new TextDecoder("utf-8").decode(concatChunks(chunks, totalBytes))
    )
  );

const drainSmallBody = (response: HttpClientResponse.HttpClientResponse) =>
  response.stream.pipe(Stream.take(1), Stream.runDrain, Effect.ignore);

/**
 * Performs an HTTPS GET against a Mailquilt-allowlisted official vendor host
 * (`*.api.mailchimp.com` or `api.kit.com`), checking `OutboundGuard`,
 * disabling redirects (`redirect: "manual"`), bounding response bytes, and
 * enforcing a per-request timeout without leaking credentials in errors.
 */
export const fetchOfficialApiText = (
  http: HttpClient.HttpClient,
  guard: OutboundGuard["Service"],
  input: {
    readonly headers: Readonly<Record<string, string>>;
    readonly host: string;
    readonly url: string;
    readonly vendorLabel: string;
  }
) =>
  Effect.gen(function* runOfficialRequest() {
    yield* guard.check(input.host, HTTPS_PORT).pipe(
      Effect.catchTags({
        HostLookupFailed: () =>
          Effect.fail(
            new LiveImportFailed({
              detail: `Couldn't look up ${input.vendorLabel} host.`,
              reason: "unreachable",
            })
          ),
        HostNotFound: () =>
          Effect.fail(
            new LiveImportFailed({
              detail: `${input.vendorLabel} host has no address.`,
              reason: "unreachable",
            })
          ),
        OutboundBlocked: () =>
          Effect.fail(
            new LiveImportFailed({
              detail: `${input.vendorLabel} host was refused by the outbound guard.`,
              reason: "blocked",
            })
          ),
      })
    );

    let request = HttpClientRequest.get(input.url).pipe(
      HttpClientRequest.setHeader("accept", "application/json")
    );

    for (const [name, value] of Object.entries(input.headers)) {
      request = HttpClientRequest.setHeader(request, name, value);
    }

    const response = yield* http.execute(request).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, {
        redirect: "manual",
      }),
      Effect.mapError(
        () =>
          new LiveImportFailed({
            detail: `${input.vendorLabel} could not be reached.`,
            reason: "unreachable",
          })
      )
    );

    if (response.status < 200 || response.status >= 300) {
      yield* drainSmallBody(response);

      return yield* Effect.fail(
        classifyLiveImportStatus(response.status, input.vendorLabel)
      );
    }

    return yield* readBoundedResponseText(
      response,
      input.vendorLabel,
      MAX_LIVE_IMPORT_PAGE_BYTES
    );
  }).pipe(
    Effect.timeout(LIVE_IMPORT_REQUEST_TIMEOUT),
    Effect.catchTag("TimeoutError", () =>
      Effect.fail(
        new LiveImportFailed({
          detail: `${input.vendorLabel} didn't answer within ${Duration.format(LIVE_IMPORT_REQUEST_TIMEOUT)}.`,
          reason: "unreachable",
        })
      )
    )
  );

type NodeLookupDone = (
  err: NodeJS.ErrnoException | null,
  address:
    | string
    | readonly { readonly address: string; readonly family: number }[],
  family?: number
) => void;

/**
 * Executes an HTTPS GET using `node:https` pinned directly to the
 * `OutboundGuard`-checked IP address (ADR 0010): TCP connects only to
 * `checkedIp` via a custom `lookup` hook while TLS verifies the certificate
 * against `hostname` (SNI + `checkServerIdentity`) and `Host` carries the
 * original hostname. Redirects are never followed and response bytes and
 * duration are strictly bounded.
 */
export const nodePinnedHttpsRequest: PinnedHttpsRequest = (input) =>
  Effect.callback<PinnedHttpsResponse, LiveImportFailed>((resume) => {
    let settled = false;

    const finish = (
      effect: Effect.Effect<PinnedHttpsResponse, LiveImportFailed>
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

    const req = https.request(
      {
        agent: false,
        ca: input.ca,
        headers: {
          accept: "application/json",
          ...input.headers,
        },
        hostname: input.hostname,
        // SAFETY: Node's `https.RequestOptions["lookup"]` overloads accept both single-address and `{ all: true }` callbacks; Bun 1.5 calls `lookup` with `{ all: true }`.
        lookup: lookup as https.RequestOptions["lookup"],
        method: "GET",
        minVersion: "TLSv1.2",
        path: input.path,
        port: input.port,
        rejectUnauthorized: true,
        servername: isIP(input.hostname) === 0 ? input.hostname : undefined,
        timeout: input.timeoutMs,
      },
      (res) => {
        const status = res.statusCode ?? 0;

        if (status < 200 || status >= 300) {
          settled = true;
          req.destroy();
          resume(Effect.succeed({ body: "", status }));

          return;
        }

        const chunks: Uint8Array[] = [];
        let totalBytes = 0;

        res.on("data", (chunk: Buffer | Uint8Array | string) => {
          if (settled) {
            return;
          }

          const bytes = Predicate.isString(chunk)
            ? Buffer.from(chunk, "utf-8")
            : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);

          totalBytes += bytes.byteLength;

          if (totalBytes > input.maxBytes) {
            settled = true;
            req.destroy();
            resume(
              Effect.fail(
                new LiveImportFailed({
                  detail: `${input.vendorLabel} response exceeded maximum allowed size.`,
                  reason: "failed",
                })
              )
            );

            return;
          }

          chunks.push(bytes);
        });

        res.on("end", () => {
          if (!res.complete) {
            finish(
              Effect.fail(
                new LiveImportFailed({
                  detail: `${input.vendorLabel} response stream ended unexpectedly.`,
                  reason: "unreachable",
                })
              )
            );

            return;
          }

          const body = new TextDecoder("utf-8").decode(
            concatChunks(chunks, totalBytes)
          );

          const rawContentType = res.headers["content-type"];

          const contentType = Array.isArray(rawContentType)
            ? rawContentType[0]
            : rawContentType;

          finish(Effect.succeed({ body, contentType, status }));
        });

        res.on("error", () => {
          finish(
            Effect.fail(
              new LiveImportFailed({
                detail: `${input.vendorLabel} response stream ended unexpectedly.`,
                reason: "unreachable",
              })
            )
          );
        });

        res.on("close", () => {
          if (!settled) {
            finish(
              Effect.fail(
                new LiveImportFailed({
                  detail: `${input.vendorLabel} response stream ended unexpectedly.`,
                  reason: "unreachable",
                })
              )
            );
          }
        });
      }
    );

    req.on("timeout", () => {
      finish(
        Effect.fail(
          new LiveImportFailed({
            detail: `${input.vendorLabel} didn't answer in time.`,
            reason: "unreachable",
          })
        )
      );
      req.destroy();
    });

    req.on("error", () => {
      finish(
        Effect.fail(
          new LiveImportFailed({
            detail: `${input.vendorLabel} could not be reached. Check the HTTPS URL and TLS certificate.`,
            reason: "unreachable",
          })
        )
      );
    });

    req.end();

    return Effect.sync(() => {
      req.destroy();
    });
  });

/**
 * Checks a customer-supplied listmonk host through `OutboundGuard` (uncached,
 * ADR 0010) and executes a pinned HTTPS GET against the checked IP address.
 */
export const fetchPinnedHttpsText = (
  guard: OutboundGuard["Service"],
  pinnedHttps: PinnedHttpsRequest,
  input: {
    readonly headers: Readonly<Record<string, string>>;
    readonly hostname: string;
    readonly path: string;
    readonly port: number;
    readonly vendorLabel: string;
  }
) =>
  Effect.gen(function* runPinnedRequest() {
    const checked = yield* guard.check(input.hostname, input.port).pipe(
      Effect.catchTags({
        HostLookupFailed: () =>
          Effect.fail(
            new LiveImportFailed({
              detail: `Couldn't look up ${input.vendorLabel} host.`,
              reason: "unreachable",
            })
          ),
        HostNotFound: () =>
          Effect.fail(
            new LiveImportFailed({
              detail: `${input.vendorLabel} host has no address.`,
              reason: "unreachable",
            })
          ),
        OutboundBlocked: () =>
          Effect.fail(
            new LiveImportFailed({
              detail: `${input.vendorLabel} host was refused by the outbound guard.`,
              reason: "blocked",
            })
          ),
      })
    );

    const checkedIp = NetAddress.formatIp(checked.address);
    const family: 4 | 6 = NetAddress.isIpv6Address(checked.address) ? 6 : 4;

    const response = yield* pinnedHttps({
      checkedIp,
      family,
      headers: input.headers,
      hostname: input.hostname,
      maxBytes: MAX_LIVE_IMPORT_PAGE_BYTES,
      path: input.path,
      port: input.port,
      timeoutMs: Duration.toMillis(LIVE_IMPORT_REQUEST_TIMEOUT),
      vendorLabel: input.vendorLabel,
    });

    if (response.status < 200 || response.status >= 300) {
      return yield* Effect.fail(
        classifyLiveImportStatus(response.status, input.vendorLabel)
      );
    }

    return response.body;
  }).pipe(
    Effect.timeout(LIVE_IMPORT_REQUEST_TIMEOUT),
    Effect.catchTag("TimeoutError", () =>
      Effect.fail(
        new LiveImportFailed({
          detail: `${input.vendorLabel} didn't answer within ${Duration.format(LIVE_IMPORT_REQUEST_TIMEOUT)}.`,
          reason: "unreachable",
        })
      )
    )
  );

const escapeCsvCell = (raw: string) => {
  const cleaned = raw.replaceAll("\0", "").slice(0, MAX_CSV_IMPORT_CELL_LENGTH);

  if (CSV_NEEDS_QUOTING.test(cleaned)) {
    return `"${cleaned.replaceAll('"', '""')}"`;
  }

  return cleaned;
};

/**
 * Serializes normalized pulled rows into UTF-8 CSV bytes enforcing the exact
 * same column, row, and byte limits as CSV file uploads.
 */
export const serializeLiveImportCsv = (
  headers: readonly string[],
  rows: readonly (readonly string[])[]
) => {
  if (rows.length === 0) {
    return Effect.fail(
      new InvalidCsvFile({
        detail: "That source has no contacts to import.",
      })
    );
  }

  if (headers.length === 0 || headers.length > MAX_CSV_IMPORT_COLUMNS) {
    return Effect.fail(
      new InvalidCsvFile({
        detail: `Import exceeds the maximum of ${MAX_CSV_IMPORT_COLUMNS} columns.`,
      })
    );
  }

  if (rows.length > MAX_CSV_IMPORT_ROWS) {
    return Effect.fail(
      new InvalidCsvFile({
        detail: `Import exceeds the maximum of ${MAX_CSV_IMPORT_ROWS} rows. Narrow your source list or export a CSV file.`,
      })
    );
  }

  const encoder = new TextEncoder();
  const lines: string[] = [headers.map(escapeCsvCell).join(",")];
  let byteCount = encoder.encode(lines[0] ?? "").byteLength + 1;

  for (const row of rows) {
    const line = row.map(escapeCsvCell).join(",");

    byteCount += encoder.encode(line).byteLength + 1;

    if (byteCount > MAX_CSV_IMPORT_BYTES) {
      return Effect.fail(
        new InvalidCsvFile({
          detail:
            "Pulled contacts exceed the 10 MB import size limit. Narrow your source list or split the import.",
        })
      );
    }

    lines.push(line);
  }

  const csvBytes = encoder.encode(`${lines.join("\n")}\n`);

  if (csvBytes.byteLength > MAX_CSV_IMPORT_BYTES) {
    return Effect.fail(
      new InvalidCsvFile({
        detail:
          "Pulled contacts exceed the 10 MB import size limit. Narrow your source list or split the import.",
      })
    );
  }

  return Effect.succeed(csvBytes);
};

const trimEdgeDashes = (value: string) => {
  let start = 0;
  let end = value.length;

  while (start < end && value[start] === "-") {
    start += 1;
  }

  while (end > start && value[end - 1] === "-") {
    end -= 1;
  }

  return value.slice(start, end);
};

/**
 * Builds a clean staged display filename (for example `mailchimp-newsletter.csv`)
 * that never collides with Mailchimp's filename-only disposition prefixes.
 */
export const buildLiveImportFilename = (
  platform: LiveImportPlatform,
  sourceName: string | undefined,
  sourceId: string
) => {
  const rawLabel =
    sourceName !== undefined && sourceName.trim() !== ""
      ? sourceName.trim()
      : sourceId;

  const slug = trimEdgeDashes(
    rawLabel.toLowerCase().replaceAll(FILENAME_SAFE_SLUG, "-")
  ).slice(0, 80);

  return `${platform}-${slug === "" ? "api-import" : slug}.csv`;
};

/** Formats a string array into Mailchimp-style quoted comma-separated tags. */
export const formatQuotedTags = (tags: readonly string[]) => {
  const seen = new Set<string>();
  const quoted: string[] = [];

  for (const raw of tags) {
    const trimmed = raw.replaceAll("\0", "").trim();

    if (trimmed === "") {
      continue;
    }

    const lower = trimmed.toLowerCase();

    if (seen.has(lower)) {
      continue;
    }

    seen.add(lower);
    quoted.push(`"${trimmed.replaceAll('"', '""')}"`);
  }

  return quoted.join(",");
};
