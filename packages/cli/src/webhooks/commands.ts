import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

import { getBooleanFlag, getStringFlag } from "../args.ts";
import {
  DEFAULT_WEBHOOK_HOST,
  DEFAULT_WEBHOOK_PORT,
  EXIT_CODES,
} from "../constants.ts";
import { parseJsonText } from "../json.ts";
import type { CliIo, GlobalFlags } from "../types.ts";
import {
  buildSyntheticWebhookPayload,
  inferWebhookEventType,
  isSmtpFeedbackEvent,
  MAILQUILT_DELIVERY_ID_HEADER,
  MAILQUILT_EVENT_HEADER,
  MAILQUILT_SIGNATURE_HEADER,
  MAILQUILT_TIMESTAMP_HEADER,
  redactHeadersForLog,
  signMailquiltWebhook,
  verifyWebhookSignature,
} from "./signatures.ts";
import type { SignatureVerificationResult } from "./signatures.ts";

const MAX_CAPTURED_DELIVERIES = 50;
const MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;
const WEBHOOK_FETCH_TIMEOUT_MS = 15_000;
const PORT_DIGITS_PATTERN = /^\d+$/u;

const isLoopbackHost = (host: string) => {
  const lower = host.trim().toLowerCase();

  const unwrapped =
    lower.startsWith("[") && lower.endsWith("]") ? lower.slice(1, -1) : lower;

  return (
    unwrapped === "127.0.0.1" ||
    unwrapped === "::1" ||
    unwrapped === "localhost"
  );
};

const formatListenHost = (host: string) =>
  host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;

const normalizeForwardUrl = (rawUrl: string) => {
  const trimmed = rawUrl.trim();

  if (trimmed.length === 0) {
    return { error: "Forward URL cannot be empty.", ok: false as const };
  }

  let parsed: URL;

  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      error: `Invalid forward URL: "${trimmed}". Use an http:// or https:// URL.`,
      ok: false as const,
    };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      error: `Unsupported URL protocol "${parsed.protocol}". Use http:// or https://.`,
      ok: false as const,
    };
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return {
      error: "Forward URL must not contain embedded credentials.",
      ok: false as const,
    };
  }

  return {
    ok: true as const,
    url: parsed.toString(),
  };
};

const toWebHeaders = (req: IncomingMessage) => {
  const headers = new Headers();

  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) {
      continue;
    }

    if (Array.isArray(value)) {
      for (const entry of value) {
        headers.append(key, entry);
      }
    } else {
      headers.set(key, value);
    }
  }

  return headers;
};

const readNodeBodyWithLimit = async (
  req: IncomingMessage,
  headers: Headers,
  maxBytes: number
) => {
  const contentLengthHeader = headers.get("content-length");

  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader);

    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      req.resume();

      return { ok: false as const };
    }
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));

    totalBytes += buf.byteLength;

    if (totalBytes > maxBytes) {
      req.resume();

      return { ok: false as const };
    }

    chunks.push(buf);
  }

  return {
    body: Buffer.concat(chunks, totalBytes).toString("utf-8"),
    ok: true as const,
  };
};

const sendWebResponse = async (res: ServerResponse, response: Response) => {
  const body = await response.text();
  const headers: Record<string, string> = {};

  for (const [key, value] of response.headers.entries()) {
    headers[key] = value;
  }

  res.writeHead(response.status, headers);
  res.end(body);
};

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "content-length",
  "host",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

/** Captured local webhook delivery record stored in the listener ring buffer. */
export interface CapturedWebhookDelivery {
  readonly eventType: string;
  readonly forwardError: string | null;
  readonly forwardLatencyMs: number | null;
  readonly forwardStatus: number | null;
  readonly headers: Readonly<Record<string, string>>;
  readonly id: string;
  readonly method: string;
  readonly path: string;
  readonly rawBody: string;
  readonly rawHeaders: readonly (readonly [string, string])[];
  readonly receivedAt: string;
  readonly signature: SignatureVerificationResult;
}

/** Options for starting the local `webhooks listen` HTTP server. */
export interface WebhookListenerOptions {
  readonly fetchImpl: typeof fetch;
  readonly forwardUrl?: string | undefined;
  readonly host?: string | undefined;
  readonly json: boolean;
  readonly onEvent?: (delivery: CapturedWebhookDelivery) => void;
  readonly port: number;
  readonly replayEnabled?: boolean | undefined;
  readonly secret?: string | undefined;
  readonly stderr: (text: string) => void;
  readonly stdout: (text: string) => void;
}

const buildForwardHeaders = (
  rawHeaders: readonly (readonly [string, string])[]
) => {
  const forwarded = new Headers();

  for (const [key, value] of rawHeaders) {
    if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
      forwarded.set(key, value);
    }
  }

  return forwarded;
};

const forwardDelivery = async (input: {
  readonly fetchImpl: typeof fetch;
  readonly forwardUrl: string;
  readonly rawBody: string;
  readonly rawHeaders: readonly (readonly [string, string])[];
}) => {
  const startedAt = performance.now();

  try {
    const response = await input.fetchImpl(input.forwardUrl, {
      body: input.rawBody,
      headers: buildForwardHeaders(input.rawHeaders),
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(WEBHOOK_FETCH_TIMEOUT_MS),
    });

    const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));

    return {
      error: null,
      latencyMs,
      status: response.status,
    };
  } catch (error) {
    const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
    const reason = error instanceof Error ? error.message : String(error);

    return {
      error: reason,
      latencyMs,
      status: null,
    };
  }
};

const emitDeliveryLog = (
  options: WebhookListenerOptions,
  delivery: CapturedWebhookDelivery,
  replayed: boolean
) => {
  const summary = {
    eventType: delivery.eventType,
    forwardError: delivery.forwardError,
    forwardLatencyMs: delivery.forwardLatencyMs,
    forwardStatus: delivery.forwardStatus,
    headers: delivery.headers,
    id: delivery.id,
    method: delivery.method,
    path: delivery.path,
    receivedAt: delivery.receivedAt,
    replayed,
    signature: delivery.signature,
  };

  if (options.json) {
    options.stdout(`${JSON.stringify(summary)}\n`);

    return;
  }

  let forwardText = "";

  if (options.forwardUrl !== undefined) {
    forwardText =
      delivery.forwardStatus === null
        ? ` -> forward failed (${delivery.forwardError ?? "network error"})`
        : ` -> HTTP ${delivery.forwardStatus} (${delivery.forwardLatencyMs ?? 0}ms)`;
  }

  const prefix = replayed ? "[replay] " : "";

  options.stdout(
    `${prefix}[${delivery.receivedAt}] ${delivery.method} ${delivery.path} event=${delivery.eventType} sig=${delivery.signature.status}${forwardText} id=${delivery.id}\n`
  );
};

const handleReplayRequest = async (
  pathname: string,
  deliveries: readonly CapturedWebhookDelivery[],
  options: WebhookListenerOptions
) => {
  if (options.forwardUrl === undefined) {
    return Response.json(
      { error: "Cannot replay without --forward configured.", ok: false },
      { status: 400 }
    );
  }

  const requestedId = pathname.startsWith("/__mailquilt/replay/")
    ? pathname.slice("/__mailquilt/replay/".length)
    : undefined;

  const target =
    requestedId !== undefined && requestedId.length > 0
      ? deliveries.find((item) => item.id === requestedId)
      : deliveries.at(-1);

  if (target === undefined) {
    return Response.json(
      { error: "No matching captured delivery to replay.", ok: false },
      { status: 404 }
    );
  }

  const replayedResult = await forwardDelivery({
    fetchImpl: options.fetchImpl,
    forwardUrl: options.forwardUrl,
    rawBody: target.rawBody,
    rawHeaders: target.rawHeaders,
  });

  emitDeliveryLog(
    options,
    {
      ...target,
      forwardError: replayedResult.error,
      forwardLatencyMs: replayedResult.latencyMs,
      forwardStatus: replayedResult.status,
      receivedAt: new Date().toISOString(),
    },
    true
  );

  return Response.json({
    forwardError: replayedResult.error,
    forwardLatencyMs: replayedResult.latencyMs,
    forwardStatus: replayedResult.status,
    id: target.id,
    ok: replayedResult.error === null,
    replayed: true,
  });
};

const isAllowedReplayRequest = (headers: Headers, url: URL) => {
  const rawHost = headers.get("host")?.trim();

  if (
    rawHost === undefined ||
    rawHost.length === 0 ||
    rawHost.includes("/") ||
    rawHost.includes("?") ||
    rawHost.includes("#") ||
    rawHost.includes("@")
  ) {
    return false;
  }

  let parsedHost: URL;

  try {
    parsedHost = new URL(`http://${rawHost}`);
  } catch {
    return false;
  }

  if (!isLoopbackHost(parsedHost.hostname)) {
    return false;
  }

  const secFetchSite = headers.get("sec-fetch-site");

  if (secFetchSite !== null) {
    const normalizedSite = secFetchSite.trim().toLowerCase();

    if (normalizedSite !== "same-origin" && normalizedSite !== "none") {
      return false;
    }
  }

  const origin = headers.get("origin");

  if (origin !== null && origin.trim().length > 0) {
    let parsedOrigin: URL;

    try {
      parsedOrigin = new URL(origin.trim());
    } catch {
      return false;
    }

    if (
      (parsedOrigin.protocol !== "http:" &&
        parsedOrigin.protocol !== "https:") ||
      parsedOrigin.host.toLowerCase() !== parsedHost.host.toLowerCase() ||
      parsedOrigin.origin !== url.origin
    ) {
      return false;
    }
  }

  return true;
};

/** Starts a local HTTP server for receiving, verifying, logging, forwarding, and replaying webhooks. */
export const startWebhookListener = async (options: WebhookListenerOptions) => {
  const deliveries: CapturedWebhookDelivery[] = [];
  const host = (options.host ?? DEFAULT_WEBHOOK_HOST).trim();
  const replayEnabled = options.replayEnabled ?? false;

  if (host.length === 0) {
    throw new Error("--host cannot be empty.");
  }

  if (replayEnabled && !isLoopbackHost(host)) {
    throw new Error(
      `--replay is only permitted on loopback hosts (127.0.0.1, ::1, localhost) to prevent unauthenticated remote SSRF; refusing host "${host}".`
    );
  }

  let listenOrigin = `http://${formatListenHost(host)}:${options.port}`;

  const handleRequest = async (req: IncomingMessage) => {
    const method = (req.method ?? "GET").toUpperCase();
    const headers = toWebHeaders(req);
    const rawTarget = req.url ?? "/";

    let url: URL;

    try {
      url = new URL(rawTarget, listenOrigin);
    } catch {
      return Response.json(
        { error: "Invalid request URL.", ok: false },
        { status: 400 }
      );
    }

    if (method === "GET" && url.pathname === "/health") {
      return Response.json({
        bufferedDeliveries: deliveries.length,
        ok: true,
      });
    }

    if (
      replayEnabled &&
      method === "POST" &&
      (url.pathname === "/__mailquilt/replay" ||
        url.pathname.startsWith("/__mailquilt/replay/"))
    ) {
      if (!isAllowedReplayRequest(headers, url)) {
        return Response.json(
          {
            error:
              "Replay endpoint rejected cross-origin or non-loopback request.",
            ok: false,
          },
          { status: 403 }
        );
      }

      return await handleReplayRequest(url.pathname, deliveries, options);
    }

    if (method !== "POST") {
      return Response.json(
        { error: "Only POST webhook deliveries are accepted.", ok: false },
        { status: 405 }
      );
    }

    const bodyResult = await readNodeBodyWithLimit(
      req,
      headers,
      MAX_WEBHOOK_BODY_BYTES
    );

    if (!bodyResult.ok) {
      return Response.json(
        {
          error: `Webhook payload exceeds maximum size of ${MAX_WEBHOOK_BODY_BYTES} bytes.`,
          ok: false,
        },
        { status: 413 }
      );
    }

    const rawBody = bodyResult.body;
    const rawHeaders = [...headers.entries()];

    const signature = verifyWebhookSignature({
      headers,
      rawBody,
      secret: options.secret,
    });

    const eventType = inferWebhookEventType(headers, rawBody);

    let forwardStatus: number | null = null;
    let forwardLatencyMs: number | null = null;
    let forwardError: string | null = null;

    if (options.forwardUrl !== undefined) {
      const forwarded = await forwardDelivery({
        fetchImpl: options.fetchImpl,
        forwardUrl: options.forwardUrl,
        rawBody,
        rawHeaders,
      });

      forwardStatus = forwarded.status;
      forwardLatencyMs = forwarded.latencyMs;
      forwardError = forwarded.error;
    }

    const delivery: CapturedWebhookDelivery = {
      eventType,
      forwardError,
      forwardLatencyMs,
      forwardStatus,
      headers: redactHeadersForLog(headers),
      id: `whd_local_${randomUUID().replaceAll("-", "").slice(0, 12)}`,
      method,
      path: url.pathname,
      rawBody,
      rawHeaders,
      receivedAt: new Date().toISOString(),
      signature,
    };

    deliveries.push(delivery);

    if (deliveries.length > MAX_CAPTURED_DELIVERIES) {
      deliveries.shift();
    }

    emitDeliveryLog(options, delivery, false);
    options.onEvent?.(delivery);

    return Response.json({
      eventType: delivery.eventType,
      forwardError: delivery.forwardError,
      forwardLatencyMs: delivery.forwardLatencyMs,
      forwardStatus: delivery.forwardStatus,
      id: delivery.id,
      ok: true,
      receivedAt: delivery.receivedAt,
      signature: delivery.signature.status,
    });
  };

  const server = createServer((req, res) => {
    handleRequest(req)
      .then((response) => sendWebResponse(res, response))
      .catch(() => {
        if (!res.headersSent) {
          res.writeHead(500, { "content-type": "application/json" });
          res.end(
            JSON.stringify({ error: "Internal listener error.", ok: false })
          );
        }
      });
  });

  const listenDone = Promise.withResolvers<undefined>();

  const onError = (error: Error) => {
    server.off("listening", onListening);
    listenDone.reject(error);
  };

  const onListening = () => {
    server.off("error", onError);
    listenDone.resolve(undefined);
  };

  server.once("error", onError);
  server.once("listening", onListening);
  server.listen(options.port, host);
  await listenDone.promise;

  const address = server.address();

  const resolvedPort = address instanceof Object ? address.port : options.port;

  const listenUrl = `http://${formatListenHost(host)}:${resolvedPort}`;

  listenOrigin = listenUrl;

  return {
    getDeliveries: () => [...deliveries],
    port: resolvedPort,
    stop: async () => {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
    url: listenUrl,
  };
};

const parsePortFlag = (rawPort: string | undefined) => {
  if (rawPort === undefined) {
    return { ok: true as const, port: DEFAULT_WEBHOOK_PORT };
  }

  if (!PORT_DIGITS_PATTERN.test(rawPort)) {
    return {
      error: `Invalid --port "${rawPort}". Expected an integer between 0 and 65535.`,
      ok: false as const,
    };
  }

  const parsed = Number(rawPort);

  if (!Number.isSafeInteger(parsed) || parsed > 65_535) {
    return {
      error: `Invalid --port "${rawPort}". Expected an integer between 0 and 65535.`,
      ok: false as const,
    };
  }

  return { ok: true as const, port: parsed };
};

/** Runs `mailquilt webhooks listen [--port 4040] [--host 127.0.0.1] [--forward URL] [--secret SECRET] [--replay]`. */
export const runWebhooksListen = async (
  flags: ReadonlyMap<string, string | boolean>,
  globalFlags: GlobalFlags,
  io: CliIo
) => {
  const portResult = parsePortFlag(getStringFlag(flags, "port"));

  if (!portResult.ok) {
    io.stderr(`Error: ${portResult.error}\n`);

    return EXIT_CODES.USAGE;
  }

  const rawHost = getStringFlag(flags, "host");
  const host = rawHost === undefined ? DEFAULT_WEBHOOK_HOST : rawHost.trim();

  if (host.length === 0) {
    io.stderr("Error: --host cannot be empty.\n");

    return EXIT_CODES.USAGE;
  }

  const rawForward = getStringFlag(flags, "forward");
  let forwardUrl: string | undefined;

  if (rawForward !== undefined) {
    const checked = normalizeForwardUrl(rawForward);

    if (!checked.ok) {
      io.stderr(`Error: ${checked.error}\n`);

      return EXIT_CODES.USAGE;
    }

    forwardUrl = checked.url;
  }

  const secret = getStringFlag(flags, "secret");
  const replayEnabled = getBooleanFlag(flags, "replay");

  if (replayEnabled && !isLoopbackHost(host)) {
    io.stderr(
      `Error: --replay is only permitted on loopback hosts (127.0.0.1, ::1, localhost) to prevent unauthenticated remote SSRF; refusing --host "${host}".\n`
    );

    return EXIT_CODES.USAGE;
  }

  const listener = await startWebhookListener({
    fetchImpl: io.fetchImpl,
    forwardUrl,
    host,
    json: globalFlags.json,
    port: portResult.port,
    replayEnabled,
    secret,
    stderr: io.stderr,
    stdout: io.stdout,
  });

  if (globalFlags.json) {
    io.stdout(
      `${JSON.stringify({
        event: "listening",
        forwardUrl: forwardUrl ?? null,
        replayEnabled,
        secretConfigured: secret !== undefined && secret.length > 0,
        url: listener.url,
      })}\n`
    );
  } else {
    io.stdout(`Listening for Mailquilt webhooks on ${listener.url}\n`);

    if (forwardUrl !== undefined) {
      io.stdout(`Forwarding deliveries to ${forwardUrl}\n`);
    }

    if (secret !== undefined && secret.length > 0) {
      io.stdout(
        "HMAC-SHA256 verification enabled (X-Mailquilt-Signature / X-Mailquilt-Timestamp).\n"
      );
    }

    if (replayEnabled) {
      io.stdout(
        `Replay endpoint enabled at POST ${listener.url}/__mailquilt/replay[/:id]\n`
      );
    }

    io.stdout("Press Ctrl+C to stop.\n");
  }

  const { promise, resolve } = Promise.withResolvers<undefined>();

  const shutdown = () => {
    process.off("SIGINT", shutdown);
    process.off("SIGTERM", shutdown);
    resolve(undefined);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await promise;
  await listener.stop();

  return EXIT_CODES.OK;
};

const buildTriggerHeaders = (input: {
  readonly deliveryId: string;
  readonly eventType: string;
  readonly isSmtp: boolean;
  readonly rawBody: string;
  readonly secret: string | undefined;
}) => {
  const headers = new Headers({
    "Content-Type": "application/json",
    [MAILQUILT_EVENT_HEADER]: input.eventType,
  });

  if (!input.isSmtp) {
    headers.set(MAILQUILT_DELIVERY_ID_HEADER, input.deliveryId);
  }

  if (input.secret === undefined || input.secret.length === 0) {
    return { headers, signed: false, timestamp: null };
  }

  const signedResult = signMailquiltWebhook(
    input.secret,
    input.rawBody,
    Math.floor(Date.now() / 1000)
  );

  if (input.isSmtp) {
    headers.set(MAILQUILT_TIMESTAMP_HEADER, signedResult.timestamp);
    headers.set(MAILQUILT_SIGNATURE_HEADER, signedResult.v1Signature);
  } else {
    headers.set(MAILQUILT_SIGNATURE_HEADER, signedResult.signature);
  }

  return { headers, signed: true, timestamp: signedResult.timestamp };
};

/** Runs `mailquilt webhooks trigger <event-type> --forward <url> [--secret <secret>] [--recipient <email>] [--payload <json>]`. */
export const runWebhooksTrigger = async (
  eventType: string | undefined,
  flags: ReadonlyMap<string, string | boolean>,
  globalFlags: GlobalFlags,
  io: CliIo
) => {
  const trimmedEvent = eventType?.trim();

  if (trimmedEvent === undefined || trimmedEvent.length === 0) {
    io.stderr(
      "Error: Usage: mailquilt webhooks trigger <event-type> --forward <url> [--secret <secret>]\n"
    );

    return EXIT_CODES.USAGE;
  }

  const rawForward = getStringFlag(flags, "forward");

  if (rawForward === undefined) {
    io.stderr(
      "Error: Missing required --forward <url> flag for `mailquilt webhooks trigger`.\n"
    );

    return EXIT_CODES.USAGE;
  }

  const checkedUrl = normalizeForwardUrl(rawForward);

  if (!checkedUrl.ok) {
    io.stderr(`Error: ${checkedUrl.error}\n`);

    return EXIT_CODES.USAGE;
  }

  const recipient =
    getStringFlag(flags, "recipient")?.trim() ?? "developer@example.com";

  const isSmtp = isSmtpFeedbackEvent(trimmedEvent);
  const deliveryId = `owd_test_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
  const rawCustomPayload = getStringFlag(flags, "payload");
  let rawBody: string;

  if (rawCustomPayload === undefined) {
    rawBody = JSON.stringify(
      buildSyntheticWebhookPayload({
        deliveryId,
        eventType: trimmedEvent,
        organizationId: globalFlags.org ?? io.env.MAILQUILT_ORG_ID,
        recipient,
      })
    );
  } else {
    const parsedPayload = parseJsonText(rawCustomPayload);

    if (!parsedPayload.ok) {
      io.stderr(`Error: Invalid JSON in --payload: ${parsedPayload.error}\n`);

      return EXIT_CODES.USAGE;
    }

    rawBody = JSON.stringify(parsedPayload.value);
  }

  const { headers, signed, timestamp } = buildTriggerHeaders({
    deliveryId,
    eventType: trimmedEvent,
    isSmtp,
    rawBody,
    secret: getStringFlag(flags, "secret"),
  });

  const startedAt = performance.now();
  let response: Response;

  try {
    response = await io.fetchImpl(checkedUrl.url, {
      body: rawBody,
      headers,
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(WEBHOOK_FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);

    if (globalFlags.json) {
      io.stdout(
        `${JSON.stringify(
          {
            error: reason,
            eventType: trimmedEvent,
            forwardUrl: checkedUrl.url,
            ok: false,
            signed,
          },
          null,
          2
        )}\n`
      );
    }

    io.stderr(
      `Error: Failed to deliver synthetic event to ${checkedUrl.url}: ${reason}\n`
    );

    return EXIT_CODES.ERROR;
  }

  const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
  const responseText = await response.text();
  const { ok, status } = response;

  const summary = {
    eventType: trimmedEvent,
    forwardUrl: checkedUrl.url,
    latencyMs,
    ok,
    responseBody: responseText.slice(0, 512),
    signed,
    status,
    timestamp,
  };

  if (globalFlags.json) {
    io.stdout(`${JSON.stringify(summary, null, 2)}\n`);

    return ok ? EXIT_CODES.OK : EXIT_CODES.ERROR;
  }

  const signLabel = signed ? "signed (HMAC-SHA256)" : "unsigned";

  io.stdout(
    `Triggered "${trimmedEvent}" -> ${checkedUrl.url} [${signLabel}] HTTP ${status} (${latencyMs}ms)\n`
  );

  if (!ok) {
    io.stderr(`Target responded with HTTP ${status}.\n`);

    return EXIT_CODES.ERROR;
  }

  return EXIT_CODES.OK;
};
