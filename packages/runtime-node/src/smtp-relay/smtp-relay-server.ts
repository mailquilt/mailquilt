import { Buffer } from "node:buffer";
import { once } from "node:events";
import { createServer } from "node:net";
import type { AddressInfo, Server, Socket } from "node:net";
import { createSecureContext, TLSSocket } from "node:tls";
import type { SecureContext } from "node:tls";

import {
  asApiKeyByHash,
  PublicUrl,
  RateLimiter,
  requireBillingAccountWritable,
  scrubLogText,
  sendTransactionalMessageRequest,
  verifyScopedApiKeyToken,
} from "@repo/core";
import type {
  ApiKeys,
  Organizations,
  ProviderConnections,
  Queue,
  RateLimitRule,
  SendingDomains,
  Templates,
  TransactionalMessages,
  VerifiedApiKeySession,
} from "@repo/core";
import { MailAddress } from "@repo/domain";
import { Cause, Duration, Effect, Exit, Layer, Option, Schema } from "effect";
import type { Dns } from "effect/net";

import { isRateLimitBackendFailure } from "../rate-limiter-redis.ts";
import type { SmtpRelaySettings } from "./config.ts";
import { SmtpRelayConfig } from "./config.ts";
import { MAX_SMTP_RELAY_RECIPIENTS, parseSmtpMessage } from "./mime-parser.ts";

const MAX_COMMAND_LINE_BYTES = 4096;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;
const SERVER_CLOSE_TIMEOUT_MS = 1000;
const HARD_CLOSE_TIMEOUT_MS = 250;

const DOT_LF_BYTES = Uint8Array.from([46, 10]);
const CR_BYTES = Uint8Array.from([13]);

const DEFAULT_AUTH_ATTEMPT_LIMIT: RateLimitRule = {
  max: 60,
  window: Duration.minutes(1),
};

const DEFAULT_AUTH_FAIL_LIMIT: RateLimitRule = {
  max: 10,
  window: Duration.minutes(15),
};

const MAIL_FROM_SIZE_PARAM = /\bSIZE=(?<bytes>\d+)\b/iu;
const isMailAddress = Schema.is(MailAddress);

const TaggedRelayErrorSchema = Schema.Struct({
  _tag: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  domain: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.String),
});

const decodeTaggedRelayError = Schema.decodeUnknownOption(
  TaggedRelayErrorSchema
);

/** Services required by the SMTP relay to authenticate API keys and queue Transactional Messages. */
export type SmtpRelayServices =
  | ApiKeys
  | Dns.Dns
  | Organizations
  | ProviderConnections
  | Queue
  | RateLimiter
  | SendingDomains
  | Templates
  | TransactionalMessages;

interface RunningSmtpRelayServer {
  readonly activeConnections: () => number;
  readonly host: string;
  readonly port: number;
}

type SessionMode =
  | "command"
  | "auth-plain"
  | "auth-login-user"
  | "auth-login-pass"
  | "data";

type DataParseState = "line-start" | "after-dot" | "after-dot-cr" | "body";

interface SmtpSession {
  auth: VerifiedApiKeySession | null;
  authUsername: string | null;
  closed: boolean;
  closeTimer: ReturnType<typeof setTimeout> | null;
  dataChunks: Uint8Array[];
  dataLastByteWasCr: boolean;
  dataPrevEndedCrLf: boolean;
  dataState: DataParseState;
  dataTotalBytes: number;
  draining: boolean;
  handshakeTimer: ReturnType<typeof setTimeout> | null;
  helo: string | null;
  inFlightData: Promise<undefined> | null;
  lineBuffer: Buffer;
  mailFrom: string | null;
  mode: SessionMode;
  readonly rawSocket: Socket;
  rcptTo: string[];
  readonly remoteIp: string;
  socket: Socket | TLSSocket;
  tlsActive: boolean;
  tlsHandshakeComplete: boolean;
  upgradingTls: boolean;
}

const normalizeRemoteIp = (raw: string | undefined) => {
  const trimmed = raw?.trim().toLowerCase() ?? "";

  if (trimmed.length === 0) {
    return "unknown";
  }

  if (trimmed.startsWith("::ffff:")) {
    const mapped = trimmed.slice(7);

    if (mapped.includes(".")) {
      return mapped;
    }
  }

  return trimmed;
};

const sanitizeSmtpText = (value: string) => {
  let out = "";

  for (const ch of value) {
    if (out.length >= 200) {
      break;
    }

    const code = ch.codePointAt(0) ?? 0;

    if (code >= 0x20 && code <= 0x7e) {
      out += ch;
    } else if (code === 10 || code === 13 || code === 9) {
      out += " ";
    }
  }

  return out.trim() || "Message rejected";
};

const parseEnvelopeAddress = (rawArg: string, allowEmpty: boolean) => {
  const trimmed = rawArg.trim();

  if (trimmed.startsWith("<")) {
    const gt = trimmed.indexOf(">", 1);

    if (gt === -1) {
      return { ok: false as const };
    }

    const afterGt = trimmed[gt + 1];

    if (afterGt !== undefined && afterGt !== " " && afterGt !== "\t") {
      return { ok: false as const };
    }

    const addr = trimmed.slice(1, gt).trim();
    const rest = trimmed.slice(gt + 1).trim();

    if (addr === "") {
      return allowEmpty
        ? { address: "", ok: true as const, params: rest }
        : { ok: false as const };
    }

    if (!isMailAddress(addr)) {
      return { ok: false as const };
    }

    return { address: addr, ok: true as const, params: rest };
  }

  if (trimmed.includes("<") || trimmed.includes(">")) {
    return { ok: false as const };
  }

  const spaceIndex = trimmed.indexOf(" ");
  const candidate = spaceIndex === -1 ? trimmed : trimmed.slice(0, spaceIndex);
  const rest = spaceIndex === -1 ? "" : trimmed.slice(spaceIndex + 1).trim();

  if (candidate === "") {
    return allowEmpty
      ? { address: "", ok: true as const, params: rest }
      : { ok: false as const };
  }

  if (!isMailAddress(candidate)) {
    return { ok: false as const };
  }

  return { address: candidate, ok: true as const, params: rest };
};

const decodePlainCredentials = (base64Value: string) => {
  const trimmed = base64Value.trim();

  if (trimmed.length === 0) {
    return null;
  }

  const raw = Buffer.from(trimmed, "base64").toString("utf-8");
  const parts = raw.split("\0");

  if (parts.length !== 3) {
    return null;
  }

  const [, username = "", password = ""] = parts;

  if (username.trim().length === 0 || password.length === 0) {
    return null;
  }

  return { password, username };
};

const mapRelayErrorToSmtpReply = (
  error: typeof TaggedRelayErrorSchema.Type
) => {
  switch (error._tag) {
    case "SignInRequired":
    case "InsufficientScope": {
      return "535 5.7.8 Authentication credentials invalid";
    }

    case "RateLimited": {
      return "451 4.7.0 Rate limit exceeded, try again later";
    }

    case "OrganizationSuspended": {
      return "550 5.7.1 Organization is suspended";
    }

    case "BillingAccountReadOnly": {
      return "550 5.7.1 Billing account is read-only";
    }

    case "PlanVolumeLimitReached": {
      return "451 4.7.1 Monthly send volume limit reached";
    }

    case "RecipientSuppressed": {
      const reason = sanitizeSmtpText(error.reason ?? "suppressed");

      return `550 5.7.1 Recipient address is suppressed (${reason})`;
    }

    case "SendingDomainRequired": {
      const domain = sanitizeSmtpText(error.domain ?? "unknown");

      return `550 5.7.1 Sender domain "${domain}" is not a verified sending domain for this organization`;
    }

    case "SendingDomainNotReady": {
      const domain = sanitizeSmtpText(error.domain ?? "unknown");

      return `550 5.7.1 Sender domain "${domain}" failed DKIM or DMARC verification`;
    }

    case "ProviderConnectionNotFound": {
      return "550 5.7.1 No default transactional provider connection is configured";
    }

    case "DnsLookupFailed": {
      return "451 4.4.3 Temporary DNS lookup failure verifying sender domain";
    }

    case "InvalidTemplateContent": {
      const detail = sanitizeSmtpText(
        error.detail ?? "Invalid message content"
      );

      return `554 5.6.0 ${detail}`;
    }

    default: {
      return "451 4.3.0 Temporary local processing error, please try again later";
    }
  }
};

const writeReply = (session: SmtpSession, line: string) => {
  if (session.closed || session.socket.destroyed || !session.socket.writable) {
    return;
  }

  session.socket.write(`${line}\r\n`);
};

const clearSessionTimers = (session: SmtpSession) => {
  if (session.closeTimer !== null) {
    clearTimeout(session.closeTimer);
    session.closeTimer = null;
  }

  if (session.handshakeTimer !== null) {
    clearTimeout(session.handshakeTimer);
    session.handshakeTimer = null;
  }
};

const rejectTransientSocket = (socket: Socket, line: string) => {
  let done = false;

  const finish = () => {
    if (done) {
      return;
    }

    done = true;
    clearTimeout(timer);

    if (!socket.destroyed) {
      socket.destroy();
    }
  };

  const timer = setTimeout(finish, HARD_CLOSE_TIMEOUT_MS);

  timer.unref();
  socket.on("error", finish);
  socket.on("close", finish);

  if (!socket.destroyed && socket.writable) {
    socket.end(`${line}\r\n`, finish);
  } else {
    finish();
  }
};

const resetTransaction = (session: SmtpSession) => {
  session.mailFrom = null;
  session.rcptTo = [];
  session.dataChunks = [];
  session.dataLastByteWasCr = false;
  session.dataPrevEndedCrLf = true;
  session.dataState = "line-start";
  session.dataTotalBytes = 0;
};

const sleepMs = (ms: number) =>
  Effect.runPromise(Effect.sleep(Duration.millis(ms)));

const closeTcpServer = (tcpServer: Server) => {
  const { promise, resolve } = Promise.withResolvers<undefined>();

  tcpServer.close(() => {
    resolve(undefined);
  });

  return promise;
};

/**
 * Starts a scoped TCP (+ optional STARTTLS) SMTP submission server that
 * authenticates `mq_…` API keys (`transactional:send` scope) and routes parsed
 * RFC 5322 / MIME messages directly through `sendTransactionalMessageRequest`.
 */
export const startSmtpRelayServer = (options: {
  readonly authAttemptLimit?: RateLimitRule | undefined;
  readonly authFailLimit?: RateLimitRule | undefined;
  readonly config: SmtpRelaySettings;
  readonly hostname?: string | undefined;
  readonly shutdownTimeoutMs?: number | undefined;
}) =>
  Effect.gen(function* startRelay() {
    const context = yield* Effect.context<SmtpRelayServices>();
    const runEffect = Effect.runPromiseWith(context);
    const hostname = sanitizeSmtpText(options.hostname ?? "mailquilt");

    const authAttemptLimit =
      options.authAttemptLimit ?? DEFAULT_AUTH_ATTEMPT_LIMIT;

    const authFailLimit = options.authFailLimit ?? DEFAULT_AUTH_FAIL_LIMIT;

    const shutdownTimeoutMs =
      options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;

    const { config } = options;

    const secureContext: SecureContext | null =
      config.tls === null
        ? null
        : createSecureContext({
            cert: config.tls.cert,
            key: config.tls.key,
            minVersion: "TLSv1.2",
          });

    const activeSessions = new Set<SmtpSession>();
    const inFlightDataTasks = new Set<Promise<undefined>>();
    let shuttingDown = false;

    const destroySession = (session: SmtpSession) => {
      session.closed = true;
      clearSessionTimers(session);
      activeSessions.delete(session);

      if (!session.socket.destroyed) {
        session.socket.destroy();
      }

      if (
        session.rawSocket !== session.socket &&
        !session.rawSocket.destroyed
      ) {
        session.rawSocket.destroy();
      }
    };

    const closeSessionWithReply = (session: SmtpSession, line: string) => {
      if (session.closed) {
        return;
      }

      session.closed = true;
      activeSessions.delete(session);

      if (session.handshakeTimer !== null) {
        clearTimeout(session.handshakeTimer);
        session.handshakeTimer = null;
      }

      if (session.tlsActive && !session.tlsHandshakeComplete) {
        destroySession(session);

        return;
      }

      if (!session.socket.destroyed && session.socket.writable) {
        const timer = setTimeout(() => {
          destroySession(session);
        }, HARD_CLOSE_TIMEOUT_MS);

        timer.unref();
        session.closeTimer = timer;
        session.socket.end(`${line}\r\n`, () => {
          destroySession(session);
        });
      } else {
        destroySession(session);
      }
    };

    const isIpLockedOut = async (ip: string) => {
      const exit = await runEffect(
        Effect.exit(
          Effect.gen(function* peekAuthFailures() {
            const limiter = yield* RateLimiter;

            if (limiter.peek === undefined) {
              return false;
            }

            const decision = yield* limiter.peek(
              `smtp-relay-auth-fail:${ip}`,
              authFailLimit
            );

            if (isRateLimitBackendFailure(decision)) {
              return yield* Effect.fail(
                new Error("Rate limiter backend unavailable")
              );
            }

            return !decision.allowed;
          })
        )
      );

      if (Exit.isSuccess(exit)) {
        return { locked: exit.value, ok: true as const };
      }

      await runEffect(
        Effect.logError("SMTP relay lockout check failed unexpectedly", {
          cause: scrubLogText(Cause.pretty(exit.cause)),
        })
      );

      return { ok: false as const };
    };

    const consumeAuthAttempt = async (ip: string) => {
      const exit = await runEffect(
        Effect.exit(
          Effect.gen(function* consumeAttempt() {
            const limiter = yield* RateLimiter;

            const decision = yield* limiter.consume(
              `smtp-relay-auth-attempt:${ip}`,
              authAttemptLimit
            );

            if (isRateLimitBackendFailure(decision)) {
              return yield* Effect.fail(
                new Error("Rate limiter backend unavailable")
              );
            }

            return decision;
          })
        )
      );

      if (Exit.isSuccess(exit)) {
        return { allowed: exit.value.allowed, ok: true as const };
      }

      await runEffect(
        Effect.logError(
          "SMTP relay auth attempt rate limit failed unexpectedly",
          {
            cause: scrubLogText(Cause.pretty(exit.cause)),
          }
        )
      );

      return { ok: false as const };
    };

    const recordAuthFailure = async (ip: string) => {
      const exit = await runEffect(
        Effect.exit(
          Effect.gen(function* consumeAuthFailure() {
            const limiter = yield* RateLimiter;

            const decision = yield* limiter.consume(
              `smtp-relay-auth-fail:${ip}`,
              authFailLimit
            );

            if (isRateLimitBackendFailure(decision)) {
              return yield* Effect.fail(
                new Error("Rate limiter backend unavailable")
              );
            }

            return decision;
          })
        )
      );

      if (Exit.isFailure(exit)) {
        await runEffect(
          Effect.logError(
            "SMTP relay auth failure tracking failed unexpectedly",
            {
              cause: scrubLogText(Cause.pretty(exit.cause)),
            }
          )
        );

        return "backend-error" as const;
      }

      return exit.value.allowed ? ("ok" as const) : ("locked" as const);
    };

    const failAuthentication = async (session: SmtpSession) => {
      const outcome = await recordAuthFailure(session.remoteIp);

      if (outcome === "backend-error") {
        writeReply(
          session,
          "451 4.3.0 Temporary local processing error, please try again later"
        );
      } else if (outcome === "locked") {
        closeSessionWithReply(
          session,
          "421 4.7.0 Too many authentication failures, closing connection"
        );
      } else {
        writeReply(session, "535 5.7.8 Authentication credentials invalid");
      }
    };

    const authenticateCredentials = async (
      session: SmtpSession,
      username: string,
      password: string
    ) => {
      const lockout = await isIpLockedOut(session.remoteIp);

      if (!lockout.ok) {
        writeReply(
          session,
          "451 4.3.0 Temporary local processing error, please try again later"
        );

        return;
      }

      if (lockout.locked) {
        closeSessionWithReply(
          session,
          "421 4.7.0 Too many authentication failures, closing connection"
        );

        return;
      }

      if (username.trim().length === 0 || password.length === 0) {
        await failAuthentication(session);

        return;
      }

      const exit = await runEffect(
        Effect.exit(verifyScopedApiKeyToken(password, ["transactional:send"]))
      );

      if (Exit.isSuccess(exit)) {
        session.auth = exit.value;
        writeReply(session, "235 2.7.0 Authentication successful");

        return;
      }

      const failure = Cause.findErrorOption(exit.cause);

      if (Option.isSome(failure)) {
        const decodedError = decodeTaggedRelayError(failure.value);

        if (
          Option.isSome(decodedError) &&
          (decodedError.value._tag === "SignInRequired" ||
            decodedError.value._tag === "InsufficientScope")
        ) {
          await failAuthentication(session);

          return;
        }
      }

      await runEffect(
        Effect.logError("SMTP relay authentication failed unexpectedly", {
          cause: scrubLogText(Cause.pretty(exit.cause)),
        })
      );

      writeReply(
        session,
        "451 4.3.0 Temporary local processing error, please try again later"
      );
    };

    const processSubmittedData = async (
      session: SmtpSession,
      rawMessage: Uint8Array,
      mailFrom: string,
      rcptTo: readonly string[]
    ) => {
      if (session.auth === null) {
        writeReply(session, "530 5.7.0 Authentication required");

        return;
      }

      const parsed = parseSmtpMessage(rawMessage, { mailFrom, rcptTo });

      if (!parsed.ok) {
        writeReply(
          session,
          `${parsed.error.code} ${parsed.error.enhancedCode} ${sanitizeSmtpText(parsed.error.detail)}`
        );

        return;
      }

      const { tokenHash } = session.auth;

      const exit = await runEffect(
        Effect.exit(
          requireBillingAccountWritable.pipe(
            Effect.andThen(
              sendTransactionalMessageRequest(parsed.value.payload, undefined, {
                literalContent: true,
                text: parsed.value.text,
              })
            ),
            asApiKeyByHash(tokenHash, ["transactional:send"])
          )
        )
      );

      if (Exit.isSuccess(exit)) {
        writeReply(session, `250 2.0.0 Queued ${exit.value.id}`);

        return;
      }

      const failure = Cause.findErrorOption(exit.cause);

      if (Option.isSome(failure)) {
        const decodedError = decodeTaggedRelayError(failure.value);

        if (Option.isSome(decodedError)) {
          if (
            decodedError.value._tag === "SignInRequired" ||
            decodedError.value._tag === "InsufficientScope"
          ) {
            session.auth = null;
          }

          writeReply(session, mapRelayErrorToSmtpReply(decodedError.value));

          return;
        }
      }

      await runEffect(
        Effect.logError("SMTP relay message submission failed unexpectedly", {
          cause: scrubLogText(Cause.pretty(exit.cause)),
        })
      );

      writeReply(
        session,
        "451 4.3.0 Temporary local processing error, please try again later"
      );
    };

    const upgradeToTls = (session: SmtpSession) => {
      if (secureContext === null) {
        writeReply(session, "454 4.7.0 TLS not available");

        return;
      }

      if (session.tlsActive) {
        writeReply(session, "503 5.5.1 TLS already active");

        return;
      }

      const { rawSocket } = session;

      session.upgradingTls = true;
      rawSocket.removeAllListeners("data");
      rawSocket.removeAllListeners("timeout");
      rawSocket.removeAllListeners("close");
      rawSocket.removeAllListeners("error");
      rawSocket.pause();

      const onPreTlsAbort = () => {
        destroySession(session);
      };

      rawSocket.on("error", onPreTlsAbort);
      rawSocket.on("close", onPreTlsAbort);
      rawSocket.on("timeout", onPreTlsAbort);
      rawSocket.setTimeout(config.idleTimeoutMs);

      rawSocket.write("220 2.0.0 Ready to start TLS\r\n", (writeError) => {
        if (
          (writeError !== undefined && writeError !== null) ||
          session.closed ||
          rawSocket.destroyed
        ) {
          destroySession(session);

          return;
        }

        rawSocket.removeListener("timeout", onPreTlsAbort);
        rawSocket.setTimeout(0);

        const tlsSocket = new TLSSocket(rawSocket, {
          isServer: true,
          minVersion: "TLSv1.2",
          secureContext,
        });

        session.socket = tlsSocket;
        session.tlsActive = true;
        session.tlsHandshakeComplete = false;
        session.upgradingTls = false;
        session.helo = null;
        session.auth = null;
        session.authUsername = null;
        session.mode = "command";
        session.lineBuffer = Buffer.alloc(0);
        resetTransaction(session);

        const handshakeTimer = setTimeout(() => {
          if (!session.tlsHandshakeComplete) {
            destroySession(session);
          }
        }, config.idleTimeoutMs);

        handshakeTimer.unref();
        session.handshakeTimer = handshakeTimer;

        tlsSocket.once("secure", () => {
          session.tlsHandshakeComplete = true;

          if (session.handshakeTimer !== null) {
            clearTimeout(session.handshakeTimer);
            session.handshakeTimer = null;
          }
        });

        attachSocketListeners(session, tlsSocket);
        rawSocket.resume();
        tlsSocket.resume();
      });
    };

    const handleAuthContinuation = async (
      session: SmtpSession,
      rawLine: string
    ) => {
      if (session.mode === "auth-plain") {
        session.mode = "command";

        if (rawLine.trim() === "*") {
          writeReply(session, "501 5.7.0 Authentication cancelled");

          return;
        }

        const creds = decodePlainCredentials(rawLine);

        if (creds === null) {
          await failAuthentication(session);

          return;
        }

        await authenticateCredentials(session, creds.username, creds.password);

        return;
      }

      if (session.mode === "auth-login-user") {
        if (rawLine.trim() === "*") {
          session.mode = "command";
          session.authUsername = null;
          writeReply(session, "501 5.7.0 Authentication cancelled");

          return;
        }

        session.authUsername = Buffer.from(rawLine.trim(), "base64").toString(
          "utf-8"
        );
        session.mode = "auth-login-pass";
        writeReply(session, "334 UGFzc3dvcmQ6");

        return;
      }

      const username = session.authUsername ?? "";

      session.mode = "command";
      session.authUsername = null;

      if (rawLine.trim() === "*") {
        writeReply(session, "501 5.7.0 Authentication cancelled");

        return;
      }

      const password = Buffer.from(rawLine.trim(), "base64").toString("utf-8");

      await authenticateCredentials(session, username, password);
    };

    const handleEhlo = (session: SmtpSession, arg: string) => {
      if (arg.length === 0) {
        writeReply(session, "501 5.5.4 Syntax: EHLO hostname");

        return;
      }

      session.helo = arg;
      resetTransaction(session);

      const lines = [
        `250-${hostname}`,
        `250-SIZE ${config.maxMessageBytes}`,
        "250-8BITMIME",
      ];

      if (secureContext !== null && !session.tlsActive) {
        lines.push("250-STARTTLS");
      }

      if (!config.requireTls || session.tlsActive) {
        lines.push("250-AUTH PLAIN LOGIN");
      }

      lines.push("250 ENHANCEDSTATUSCODES");
      writeReply(session, lines.join("\r\n"));
    };

    const handleAuthCommand = async (session: SmtpSession, arg: string) => {
      if (config.requireTls && !session.tlsActive) {
        writeReply(session, "530 5.7.0 Must issue a STARTTLS command first");

        return;
      }

      if (session.helo === null) {
        writeReply(session, "503 5.5.1 Send EHLO/HELO first");

        return;
      }

      if (session.auth !== null) {
        writeReply(session, "503 5.5.1 Already authenticated");

        return;
      }

      const lockout = await isIpLockedOut(session.remoteIp);

      if (!lockout.ok) {
        writeReply(
          session,
          "451 4.3.0 Temporary local processing error, please try again later"
        );

        return;
      }

      if (lockout.locked) {
        closeSessionWithReply(
          session,
          "421 4.7.0 Too many authentication failures, closing connection"
        );

        return;
      }

      const attempt = await consumeAuthAttempt(session.remoteIp);

      if (!attempt.ok) {
        writeReply(
          session,
          "451 4.3.0 Temporary local processing error, please try again later"
        );

        return;
      }

      if (!attempt.allowed) {
        closeSessionWithReply(
          session,
          "421 4.7.0 Too many authentication attempts, closing connection"
        );

        return;
      }

      const parts = arg.split(/\s+/u).filter((part) => part.length > 0);
      const [rawMechanism = "", initialResponse] = parts;
      const mechanism = rawMechanism.toUpperCase();

      if (mechanism === "PLAIN") {
        if (initialResponse === undefined || initialResponse === "=") {
          session.mode = "auth-plain";
          writeReply(session, "334 ");

          return;
        }

        const creds = decodePlainCredentials(initialResponse);

        if (creds === null) {
          await failAuthentication(session);

          return;
        }

        await authenticateCredentials(session, creds.username, creds.password);

        return;
      }

      if (mechanism === "LOGIN") {
        if (initialResponse !== undefined && initialResponse !== "=") {
          session.authUsername = Buffer.from(
            initialResponse,
            "base64"
          ).toString("utf-8");
          session.mode = "auth-login-pass";
          writeReply(session, "334 UGFzc3dvcmQ6");

          return;
        }

        session.mode = "auth-login-user";
        writeReply(session, "334 VXNlcm5hbWU6");

        return;
      }

      writeReply(session, "504 5.5.4 Unrecognized authentication type");
    };

    const checkSessionAuthenticated = (session: SmtpSession) => {
      if (config.requireTls && !session.tlsActive) {
        writeReply(session, "530 5.7.0 Must issue a STARTTLS command first");

        return false;
      }

      if (session.helo === null) {
        writeReply(session, "503 5.5.1 Send EHLO/HELO first");

        return false;
      }

      if (session.auth === null) {
        writeReply(session, "530 5.7.0 Authentication required");

        return false;
      }

      return true;
    };

    const handleMailCommand = (session: SmtpSession, arg: string) => {
      if (!checkSessionAuthenticated(session)) {
        return;
      }

      if (session.mailFrom !== null) {
        writeReply(session, "503 5.5.1 Sender already specified");

        return;
      }

      if (!arg.toUpperCase().startsWith("FROM:")) {
        writeReply(session, "501 5.5.4 Syntax: MAIL FROM:<address>");

        return;
      }

      const parsed = parseEnvelopeAddress(arg.slice(5), true);

      if (!parsed.ok) {
        writeReply(session, "501 5.1.7 Invalid sender address");

        return;
      }

      const sizeMatch = MAIL_FROM_SIZE_PARAM.exec(parsed.params);

      if (sizeMatch?.groups?.bytes !== undefined) {
        const declaredBytes = Number(sizeMatch.groups.bytes);

        if (
          !Number.isSafeInteger(declaredBytes) ||
          declaredBytes > config.maxMessageBytes
        ) {
          writeReply(
            session,
            "552 5.3.4 Message size exceeds fixed maximum message size"
          );

          return;
        }
      }

      resetTransaction(session);
      session.mailFrom = parsed.address;
      writeReply(session, "250 2.1.0 Ok");
    };

    const handleRcptCommand = (session: SmtpSession, arg: string) => {
      if (!checkSessionAuthenticated(session)) {
        return;
      }

      if (session.mailFrom === null) {
        writeReply(session, "503 5.5.1 Need MAIL command");

        return;
      }

      if (!arg.toUpperCase().startsWith("TO:")) {
        writeReply(session, "501 5.5.4 Syntax: RCPT TO:<address>");

        return;
      }

      const parsed = parseEnvelopeAddress(arg.slice(3), false);

      if (!parsed.ok) {
        writeReply(session, "501 5.1.3 Invalid recipient address");

        return;
      }

      const lower = parsed.address.toLowerCase();

      if (session.rcptTo.some((item) => item.toLowerCase() === lower)) {
        writeReply(session, "250 2.1.5 Ok");

        return;
      }

      if (session.rcptTo.length >= MAX_SMTP_RELAY_RECIPIENTS) {
        writeReply(
          session,
          `550 5.5.3 Too many recipients (maximum ${MAX_SMTP_RELAY_RECIPIENTS})`
        );

        return;
      }

      session.rcptTo.push(parsed.address);
      writeReply(session, "250 2.1.5 Ok");
    };

    const handleDataCommand = (session: SmtpSession) => {
      if (!checkSessionAuthenticated(session)) {
        return;
      }

      if (session.mailFrom === null || session.rcptTo.length === 0) {
        writeReply(session, "503 5.5.1 Need MAIL and RCPT commands");

        return;
      }

      session.mode = "data";
      session.dataChunks = [];
      session.dataLastByteWasCr = false;
      session.dataPrevEndedCrLf = true;
      session.dataState = "line-start";
      session.dataTotalBytes = 0;
      writeReply(session, "354 End data with <CR><LF>.<CR><LF>");
    };

    const handleSessionControlCommand = (
      session: SmtpSession,
      verb: string,
      arg: string
    ) => {
      switch (verb) {
        case "HELO": {
          if (arg.length === 0) {
            writeReply(session, "501 5.5.4 Syntax: HELO hostname");

            return true;
          }

          session.helo = arg;
          resetTransaction(session);
          writeReply(session, `250 ${hostname}`);

          return true;
        }

        case "STARTTLS": {
          if (arg.length > 0) {
            writeReply(session, "501 5.5.4 Syntax: STARTTLS");

            return true;
          }

          upgradeToTls(session);

          return true;
        }

        case "RSET": {
          resetTransaction(session);
          writeReply(session, "250 2.0.0 Ok");

          return true;
        }

        case "NOOP": {
          writeReply(session, "250 2.0.0 Ok");

          return true;
        }

        case "VRFY": {
          writeReply(session, "252 2.5.2 Cannot VRFY user");

          return true;
        }

        case "QUIT": {
          closeSessionWithReply(session, "221 2.0.0 Bye");

          return true;
        }

        default: {
          return false;
        }
      }
    };

    const handleCommandLine = async (session: SmtpSession, rawLine: string) => {
      if (session.closed) {
        return;
      }

      if (
        session.mode === "auth-plain" ||
        session.mode === "auth-login-user" ||
        session.mode === "auth-login-pass"
      ) {
        await handleAuthContinuation(session, rawLine);

        return;
      }

      const trimmed = rawLine.trim();

      if (trimmed.length === 0) {
        writeReply(session, "500 5.5.2 Empty command");

        return;
      }

      const spaceIndex = trimmed.indexOf(" ");

      const verb = (
        spaceIndex === -1 ? trimmed : trimmed.slice(0, spaceIndex)
      ).toUpperCase();

      const arg = spaceIndex === -1 ? "" : trimmed.slice(spaceIndex + 1).trim();

      if (handleSessionControlCommand(session, verb, arg)) {
        return;
      }

      switch (verb) {
        case "EHLO": {
          handleEhlo(session, arg);

          return;
        }

        case "AUTH": {
          await handleAuthCommand(session, arg);

          return;
        }

        case "MAIL": {
          handleMailCommand(session, arg);

          return;
        }

        case "RCPT": {
          handleRcptCommand(session, arg);

          return;
        }

        case "DATA": {
          handleDataCommand(session);

          return;
        }

        default: {
          writeReply(session, "502 5.5.1 Command not implemented");
        }
      }
    };

    const appendDataBytes = (session: SmtpSession, bytes: Uint8Array) => {
      if (bytes.byteLength === 0) {
        return true;
      }

      session.dataTotalBytes += bytes.byteLength;

      if (session.dataTotalBytes > config.maxMessageBytes) {
        resetTransaction(session);
        session.mode = "command";
        closeSessionWithReply(
          session,
          "552 5.3.4 Message size exceeds fixed maximum message size"
        );

        return false;
      }

      session.dataChunks.push(bytes);

      return true;
    };

    const finishDataSubmission = (
      session: SmtpSession,
      trailing: Uint8Array
    ) => {
      const rawMessage = Buffer.concat(session.dataChunks);
      const mailFrom = session.mailFrom ?? "";
      const rcptTo = [...session.rcptTo];

      resetTransaction(session);
      session.mode = "command";

      if (trailing.byteLength > 0) {
        session.lineBuffer = Buffer.concat([session.lineBuffer, trailing]);
      }

      const { promise: donePromise, resolve: resolveDone } =
        Promise.withResolvers<undefined>();

      session.inFlightData = donePromise;
      inFlightDataTasks.add(donePromise);

      return processSubmittedData(
        session,
        rawMessage,
        mailFrom,
        rcptTo
      ).finally(() => {
        session.inFlightData = null;
        inFlightDataTasks.delete(donePromise);
        resolveDone(undefined);
      });
    };

    const consumeDataBuffer = (session: SmtpSession, chunk: Buffer) => {
      let pos = 0;
      let emitStart = -1;

      const flushSpan = (endPos: number) => {
        if (emitStart === -1 || endPos <= emitStart) {
          emitStart = -1;

          return true;
        }

        const slice = Buffer.from(chunk.subarray(emitStart, endPos));

        emitStart = -1;

        return appendDataBytes(session, slice);
      };

      while (pos < chunk.length) {
        const byte = chunk[pos] ?? 0;

        if (session.dataState === "line-start") {
          if (byte === 46 && session.dataPrevEndedCrLf) {
            if (!flushSpan(pos)) {
              return null;
            }

            session.dataState = "after-dot";
            pos += 1;
            continue;
          }

          if (emitStart === -1) {
            emitStart = pos;
          }

          if (byte === 10) {
            session.dataPrevEndedCrLf = false;
            session.dataLastByteWasCr = false;
            pos += 1;
            continue;
          }

          session.dataState = "body";
          session.dataLastByteWasCr = byte === 13;
          pos += 1;
          continue;
        }

        if (session.dataState === "after-dot") {
          if (byte === 13) {
            session.dataState = "after-dot-cr";
            pos += 1;
            continue;
          }

          if (byte === 10) {
            if (!appendDataBytes(session, DOT_LF_BYTES)) {
              return null;
            }

            session.dataPrevEndedCrLf = false;
            session.dataLastByteWasCr = false;
            session.dataState = "line-start";
            pos += 1;
            continue;
          }

          session.dataState = "body";
          session.dataLastByteWasCr = false;
          emitStart = pos;
          pos += 1;
          continue;
        }

        if (session.dataState === "after-dot-cr") {
          if (byte === 10) {
            return finishDataSubmission(session, chunk.subarray(pos + 1));
          }

          if (!appendDataBytes(session, CR_BYTES)) {
            return null;
          }

          session.dataState = "body";
          session.dataLastByteWasCr = byte === 13;
          emitStart = pos;
          pos += 1;
          continue;
        }

        if (emitStart === -1) {
          emitStart = pos;
        }

        const nlIndex = chunk.indexOf(10, pos);

        if (nlIndex === -1) {
          session.dataLastByteWasCr = chunk.at(-1) === 13;
          pos = chunk.length;
          break;
        }

        const endedCrLf =
          nlIndex > pos ? chunk[nlIndex - 1] === 13 : session.dataLastByteWasCr;

        session.dataPrevEndedCrLf = endedCrLf;
        session.dataLastByteWasCr = false;
        session.dataState = "line-start";
        pos = nlIndex + 1;
      }

      flushSpan(pos);

      return null;
    };

    const processNextFrame = async (session: SmtpSession) => {
      if (session.closed || session.upgradingTls || session.socket.destroyed) {
        return false;
      }

      if (session.mode === "data") {
        if (session.lineBuffer.length === 0) {
          return false;
        }

        const chunk = session.lineBuffer;
        session.lineBuffer = Buffer.alloc(0);
        const dataTask = consumeDataBuffer(session, chunk);

        if (dataTask !== null) {
          await dataTask;

          if (shuttingDown) {
            closeSessionWithReply(session, "421 4.3.2 Service shutting down");

            return false;
          }
        }

        return true;
      }

      const nlIndex = session.lineBuffer.indexOf(10);

      if (nlIndex === -1) {
        if (session.lineBuffer.length > MAX_COMMAND_LINE_BYTES) {
          session.lineBuffer = Buffer.alloc(0);
          closeSessionWithReply(session, "500 5.5.2 Command line too long");
        }

        return false;
      }

      if (nlIndex > MAX_COMMAND_LINE_BYTES) {
        session.lineBuffer = Buffer.alloc(0);
        closeSessionWithReply(session, "500 5.5.2 Command line too long");

        return false;
      }

      const hasTrailingCr =
        nlIndex > 0 && session.lineBuffer[nlIndex - 1] === 13;

      const lineBytes = hasTrailingCr
        ? session.lineBuffer.subarray(0, nlIndex - 1)
        : session.lineBuffer.subarray(0, nlIndex);

      session.lineBuffer = session.lineBuffer.subarray(nlIndex + 1);

      if (!hasTrailingCr || lineBytes.includes(13)) {
        writeReply(session, "500 5.5.2 Bare LF/CR not allowed");

        return true;
      }

      const line = lineBytes.toString("utf-8");

      await handleCommandLine(session, line);

      if (session.upgradingTls) {
        session.lineBuffer = Buffer.alloc(0);

        return false;
      }

      return true;
    };

    const pumpFrames = async (session: SmtpSession) => {
      let progressed = true;

      while (progressed) {
        // oxlint-disable-next-line no-await-in-loop -- SMTP commands and DATA frames on one TCP stream must execute strictly sequentially.
        progressed = await processNextFrame(session);
      }
    };

    const drainSession = (session: SmtpSession) => {
      if (session.draining || session.closed || session.upgradingTls) {
        return;
      }

      session.draining = true;
      session.socket.pause();

      void pumpFrames(session)
        .catch(() => {
          closeSessionWithReply(
            session,
            "451 4.3.0 Temporary local processing error"
          );
        })
        .finally(() => {
          session.draining = false;

          if (
            !session.closed &&
            !session.upgradingTls &&
            !session.socket.destroyed
          ) {
            const hasMoreWork =
              session.lineBuffer.length > 0 &&
              (session.mode === "data" || session.lineBuffer.includes(10));

            if (hasMoreWork) {
              drainSession(session);
            } else {
              session.socket.resume();
            }
          }
        });
    };

    const onSocketData = (session: SmtpSession, chunk: Buffer) => {
      if (session.closed || session.upgradingTls) {
        return;
      }

      session.lineBuffer =
        session.lineBuffer.length > 0
          ? Buffer.concat([session.lineBuffer, chunk])
          : chunk;

      drainSession(session);
    };

    const attachSocketListeners = (
      session: SmtpSession,
      socket: Socket | TLSSocket
    ) => {
      socket.setTimeout(config.idleTimeoutMs);

      socket.on("timeout", () => {
        if (session.tlsActive && !session.tlsHandshakeComplete) {
          destroySession(session);

          return;
        }

        closeSessionWithReply(session, "421 4.4.2 Connection timed out");
      });

      socket.on("data", (chunk: Buffer) => {
        onSocketData(session, chunk);
      });

      socket.on("error", () => {
        destroySession(session);
      });

      socket.on("close", () => {
        destroySession(session);
      });
    };

    const handleConnection = (socket: Socket) => {
      if (shuttingDown) {
        rejectTransientSocket(socket, "421 4.3.2 Service shutting down");

        return;
      }

      if (activeSessions.size >= config.maxConnections) {
        rejectTransientSocket(
          socket,
          "421 4.7.0 Too many connections, try again later"
        );

        return;
      }

      const session: SmtpSession = {
        auth: null,
        authUsername: null,
        closed: false,
        closeTimer: null,
        dataChunks: [],
        dataLastByteWasCr: false,
        dataPrevEndedCrLf: true,
        dataState: "line-start",
        dataTotalBytes: 0,
        draining: false,
        handshakeTimer: null,
        helo: null,
        inFlightData: null,
        lineBuffer: Buffer.alloc(0),
        mailFrom: null,
        mode: "command",
        rawSocket: socket,
        rcptTo: [],
        remoteIp: normalizeRemoteIp(socket.remoteAddress),
        socket,
        tlsActive: false,
        tlsHandshakeComplete: false,
        upgradingTls: false,
      };

      activeSessions.add(session);
      attachSocketListeners(session, socket);
      writeReply(session, `220 ${hostname} ESMTP Mailquilt`);
    };

    const server: Server = yield* Effect.acquireRelease(
      Effect.promise(async () => {
        const tcpServer = createServer(handleConnection);

        tcpServer.listen(config.port, config.host);
        await once(tcpServer, "listening");

        tcpServer.on("error", (err) => {
          void runEffect(
            Effect.logError("SMTP relay TCP server error", {
              reason: scrubLogText(err.message),
            })
          );
        });

        return tcpServer;
      }),
      (tcpServer) =>
        Effect.promise(async () => {
          shuttingDown = true;

          const closeServerPromise = closeTcpServer(tcpServer);
          const inFlight: Promise<unknown>[] = [...inFlightDataTasks];

          for (const session of activeSessions) {
            if (session.inFlightData !== null) {
              continue;
            }

            if (session.mode === "data") {
              inFlight.push(once(session.socket, "close"));
            } else {
              closeSessionWithReply(session, "421 4.3.2 Service shutting down");
            }
          }

          const shutdownDeadline = Date.now() + shutdownTimeoutMs;

          if (inFlight.length > 0) {
            await Promise.race([
              Promise.allSettled(inFlight),
              sleepMs(shutdownTimeoutMs),
            ]);
          }

          const flushWaits: Promise<unknown>[] = [];

          for (const session of activeSessions) {
            session.closed = true;
            clearSessionTimers(session);

            if (!session.socket.destroyed && session.socket.writable) {
              const finishWait = Promise.race([
                once(session.socket, "finish"),
                once(session.socket, "close"),
              ]).catch(() => null);

              session.socket.end();
              flushWaits.push(finishWait);
            }
          }

          const remainingFlushMs = Math.max(0, shutdownDeadline - Date.now());

          if (flushWaits.length > 0 && remainingFlushMs > 0) {
            await Promise.race([
              Promise.allSettled(flushWaits),
              sleepMs(remainingFlushMs),
            ]);
          }

          for (const session of activeSessions) {
            destroySession(session);
          }

          activeSessions.clear();
          await Promise.race([
            closeServerPromise,
            sleepMs(SERVER_CLOSE_TIMEOUT_MS),
          ]);
        })
    );

    // SAFETY: a TCP server that emitted "listening" always reports an AddressInfo object.
    const address = server.address() as AddressInfo;

    return {
      activeConnections: () => activeSessions.size,
      host: address.address,
      port: address.port,
    } satisfies RunningSmtpRelayServer;
  });

const hostnameFromPublicUrl = (rawOrigin: string) => {
  try {
    return new URL(rawOrigin).hostname;
  } catch {
    return "mailquilt";
  }
};

/**
 * Runtime layer that starts the optional SMTP submission relay when
 * `SmtpRelayConfig` is configured (`SMTP_RELAY_PORT` set), and is a complete
 * no-op when disabled. Drains in-flight `DATA` submissions on SIGTERM.
 */
export const SmtpRelayServerLive = Layer.effectDiscard(
  Effect.gen(function* bootSmtpRelay() {
    const configOption = yield* SmtpRelayConfig;

    if (Option.isNone(configOption)) {
      return;
    }

    const config = configOption.value;
    const publicUrl = yield* Effect.serviceOption(PublicUrl);

    const hostname = Option.match(publicUrl, {
      onNone: () => "mailquilt",
      onSome: (url) => hostnameFromPublicUrl(url.origin),
    });

    if (!config.requireTls) {
      yield* Effect.logWarning(
        "SMTP relay is accepting plaintext AUTH without mandatory STARTTLS. Restrict access to loopback or a trusted internal Docker network, or configure SMTP_RELAY_TLS_CERT_FILE and SMTP_RELAY_TLS_KEY_FILE."
      ).pipe(
        Effect.annotateLogs({
          host: config.host,
          port: config.port,
          tlsConfigured: config.tls !== null,
        })
      );
    }

    const running = yield* startSmtpRelayServer({
      config,
      hostname,
    });

    yield* Effect.log("SMTP relay server listening").pipe(
      Effect.annotateLogs({
        host: running.host,
        maxConnections: config.maxConnections,
        maxMessageBytes: config.maxMessageBytes,
        port: running.port,
        requireTls: config.requireTls,
        tlsConfigured: config.tls !== null,
      })
    );
  })
);
