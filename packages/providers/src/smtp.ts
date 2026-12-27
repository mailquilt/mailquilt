import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { rootCertificates } from "node:tls";
import type { ConnectionOptions } from "node:tls";
import { domainToASCII } from "node:url";

import {
  OutboundGuard,
  SendBounced,
  SendDeferred,
  SmtpProvider,
} from "@repo/core";
import type {
  HostLookupFailed,
  HostNotFound,
  OutboundBlocked,
  OutgoingEmail,
  RejectedRecipient,
  SmtpSettings,
  SyncBounceKind,
} from "@repo/core";
import type { SendFailureReason } from "@repo/domain";
import { SendFailed } from "@repo/domain";
import {
  Clock,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
} from "effect";
import type { Deferred, Exit } from "effect";
import { NetAddress } from "effect/net";
import { createTransport } from "nodemailer";
import type { SMTPPoolOptions, SMTPTransportOptions } from "nodemailer";
import SMTPConnection from "nodemailer/lib/smtp-connection";

import { formatFailureDetail } from "./failure-detail.ts";
import { singleFlight } from "./provider-http.ts";

const CONNECTION_TIMEOUT = Duration.seconds(10);

const GREETING_TIMEOUT = Duration.seconds(10);

const SOCKET_TIMEOUT = Duration.seconds(30);

const MAX_SMTP_RESPONSE_BYTES = 16 * 1024;

const MAX_POOLS = 64;

const POOL_MAX_CONNECTIONS = 4;

const POOL_MAX_MESSAGES = 100;

// WARNING: 1 requeue lets Nodemailer transparently retry a reused idle socket closed by the server before any message bytes are read, without retrying a broken server repeatedly.
const POOL_MAX_REQUEUES = 1;

const MAX_POOL_AGE_MS = 60_000;

const IDLE_TTL_MS = 30_000;

/** The longest one email may take to send, looking up the host included. */
export const SEND_TIMEOUT_SECONDS = 60;

const TRAILING_DOT = /\.$/u;

const REASON_BY_CODE = new Map<string, SendFailureReason>([
  ["EAUTH", "auth"],
  ["ECONNECTION", "unreachable"],
  ["EDNS", "host-not-found"],
  ["EENVELOPE", "rejected"],
  ["EMESSAGE", "rejected"],
  ["ENOAUTH", "auth"],
  ["EREQUIRETLS", "tls"],
  ["ESOCKET", "unreachable"],
  ["ETIMEDOUT", "unreachable"],
  ["ETLS", "tls"],
]);

const CERTIFICATE_OR_HANDSHAKE_CODE =
  /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|^ERR_TLS|^ERR_SSL/u;

// WARNING: `originalCode` holds the system's code Nodemailer replaced, such as a certificate error's; `message` quotes the server's reply.
const NodemailerError = Schema.Struct({
  code: Schema.optionalKey(Schema.String),
  command: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
  originalCode: Schema.optionalKey(Schema.String),
  recipient: Schema.optionalKey(Schema.String),
  rejected: Schema.optionalKey(Schema.Array(Schema.String)),
  rejectedErrors: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  response: Schema.optionalKey(Schema.String),
  responseCode: Schema.optionalKey(Schema.Number),
  syscall: Schema.optionalKey(Schema.String),
  timeoutType: Schema.optionalKey(Schema.String),
});

const parseNodemailerError = Schema.decodeUnknownOption(NodemailerError);

const UNKNOWN_ERROR: typeof NodemailerError.Type = {};

const BEFORE_GREETING_TIMEOUTS = new Set([
  "CONNECT_TIMEOUT",
  "GREETING_TIMEOUT",
  "UPGRADE_TIMEOUT",
]);

const SERVICE_NOT_AVAILABLE = 421;

const TRY_LATER_REPLY = { max: 499, min: 400 };

const PERMANENT_REPLY = { max: 599, min: 500 };

const isPermanentReply = (responseCode: number | undefined) =>
  responseCode !== undefined &&
  responseCode >= PERMANENT_REPLY.min &&
  responseCode <= PERMANENT_REPLY.max;

const NON_BOUNCE_COMMANDS = new Set([
  "AUTH",
  "CONN",
  "EHLO",
  "HELO",
  "MAIL FROM",
  "STARTTLS",
]);

// WARNING: anchor enhanced status codes to the RFC 2034 / RFC 3463 position immediately after a 3-digit 5xx reply code so IPv4 addresses like `[10.5.1.1]` in policy replies never match.
const ENHANCED_STATUS_CODE =
  /(?:^|[\r\n]|\s)5\d\d[ -](?<code>5\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))(?=\s|$)/u;

const ENHANCED_BOUNCE_KINDS = new Map<string, SyncBounceKind>([
  ["5.1.1", "hard-bounce"],
  ["5.1.2", "hard-bounce"],
  ["5.1.3", "hard-bounce"],
  ["5.1.6", "hard-bounce"],
  ["5.1.10", "hard-bounce"],
  ["5.2.2", "soft-bounce"],
  ["5.3.1", "soft-bounce"],
]);

const POLICY_OR_SENDER_CUE =
  /policy|spam|blocked|blacklist|blocklist|denylist|reputation|relay|rcpthosts|auth|unauthorized|not permitted|administrative prohibition|verification failed|client host|spf|dmarc|dkim|forbidden|rate limit|sender|account quota|daily quota|sending quota|message size|too large|domain not verified|denied/iu;

const MAILBOX_QUOTA_CUE =
  /\b(?:mailbox\s+(?:is\s+)?full|over\s+quota|(?:recipient|user|mailbox)\s+quota\s+exceeded|insufficient\s+(?:system\s+)?storage|storage\s+allocation)\b/iu;

const HARD_BOUNCE_PHRASE =
  /\b(?:user\s+unknown|unknown\s+user|no\s+such\s+(?:user|recipient|mailbox|person)|user\s+(?:not\s+found|doesn'?t\s+exist)|mailbox\s+(?:unavailable|not\s+found|disabled)|does\s+not\s+exist|doesn'?t\s+exist|invalid\s+(?:recipient|mailbox|address)|bad\s+destination|unroutable\s+address|recipient\s+(?:address\s+rejected|unknown|not\s+found))\b/iu;

const HARD_BOUNCE_REPLY_CODES = new Set([550, 551, 553]);

const QUOTA_REPLY_CODES = new Set([550, 552]);

const classifyWithoutEnhancedCode = (responseCode: number, text: string) => {
  if (POLICY_OR_SENDER_CUE.test(text)) {
    return null;
  }

  if (QUOTA_REPLY_CODES.has(responseCode) && MAILBOX_QUOTA_CUE.test(text)) {
    return "soft-bounce";
  }

  if (
    HARD_BOUNCE_REPLY_CODES.has(responseCode) &&
    HARD_BOUNCE_PHRASE.test(text)
  ) {
    return "hard-bounce";
  }

  return null;
};

const isBounceCandidate = ({
  code,
  command,
  responseCode,
}: typeof NodemailerError.Type) => {
  if (!isPermanentReply(responseCode)) {
    return false;
  }

  if (command !== undefined && NON_BOUNCE_COMMANDS.has(command)) {
    return false;
  }

  return (
    command === "RCPT TO" ||
    command === "DATA" ||
    (command === undefined && (code === "EENVELOPE" || code === "EMESSAGE"))
  );
};

/**
 * Classifies a Nodemailer SMTP error as a synchronous recipient-level hard or
 * soft bounce, or returns `null` when the failure is temporary, connection-,
 * auth-, sender-, policy-related, or ambiguous.
 */
export const classifySmtpSyncBounce = (error: typeof NodemailerError.Type) => {
  if (!isBounceCandidate(error) || error.responseCode === undefined) {
    return null;
  }

  const text = error.response ?? error.message ?? "";
  const enhancedCode = ENHANCED_STATUS_CODE.exec(text)?.groups?.code;

  if (enhancedCode !== undefined) {
    return ENHANCED_BOUNCE_KINDS.get(enhancedCode) ?? null;
  }

  const isRcptOrEnvelope =
    error.command === "RCPT TO" ||
    (error.command === undefined && error.code === "EENVELOPE");

  if (!isRcptOrEnvelope) {
    return null;
  }

  return classifyWithoutEnhancedCode(error.responseCode, text);
};

// WARNING: only a failure that shows the server never took the email may be tried again; a connection lost or timed out later may be after the server took it, and trying again would send it twice.
const showsNotTaken = ({
  code,
  responseCode,
  syscall,
  timeoutType = "",
}: typeof NodemailerError.Type) =>
  (responseCode !== undefined &&
    responseCode >= TRY_LATER_REPLY.min &&
    responseCode <= TRY_LATER_REPLY.max) ||
  syscall === "connect" ||
  (code === "ETIMEDOUT" && BEFORE_GREETING_TIMEOUTS.has(timeoutType));

const toSendFailed = (
  error: typeof NodemailerError.Type,
  secrets: readonly string[] = []
) => {
  const {
    code = "",
    command,
    message,
    originalCode = "",
    responseCode,
  } = error;

  const isConnectionProtocolError = code === "EPROTOCOL" && command === "CONN";

  let reason: SendFailureReason;

  if (CERTIFICATE_OR_HANDSHAKE_CODE.test(originalCode)) {
    reason = "tls";
  } else if (isConnectionProtocolError) {
    reason = "unreachable";
  } else {
    reason = REASON_BY_CODE.get(code) ?? "failed";
  }

  // WARNING: a greeting that isn't SMTP is another service's banner, such as SSH on a private network; never repeat it to the member. RFC 5321 421 and 5xx (554) greetings are genuine SMTP refusals whose reply helps the member diagnose blocks.
  if (
    isConnectionProtocolError &&
    responseCode !== SERVICE_NOT_AVAILABLE &&
    !isPermanentReply(responseCode)
  ) {
    return new SendFailed({
      detail: "The server didn't answer as an SMTP server.",
      reason,
    });
  }

  return new SendFailed({
    detail: formatFailureDetail(
      message,
      "The SMTP server didn't accept the email.",
      secrets
    ),
    reason,
  });
};

const extractRejectedRecipients = (
  rejected: readonly string[] | undefined,
  rejectedErrors: readonly unknown[] | undefined,
  secrets: readonly string[]
) => {
  if (rejected === undefined || rejected.length === 0) {
    const empty: readonly RejectedRecipient[] = [];

    return empty;
  }

  const errorsByLower = new Map<string, typeof NodemailerError.Type>();

  for (const raw of rejectedErrors ?? []) {
    const parsed = parseNodemailerError(raw);

    if (Option.isSome(parsed) && parsed.value.recipient !== undefined) {
      const lower = parsed.value.recipient.toLowerCase();

      if (!errorsByLower.has(lower)) {
        errorsByLower.set(lower, parsed.value);
      }
    }
  }

  const seen = new Set<string>();
  const results: RejectedRecipient[] = [];

  for (const email of rejected) {
    const lower = email.toLowerCase();

    if (seen.has(lower)) {
      continue;
    }

    seen.add(lower);

    const error = errorsByLower.get(lower);

    if (error === undefined) {
      results.push({
        bounceKind: null,
        detail: "The SMTP server rejected this recipient.",
        email,
      });
      continue;
    }

    results.push({
      bounceKind: classifySmtpSyncBounce(error),
      detail: formatFailureDetail(
        error.response ?? error.message,
        "The SMTP server rejected this recipient.",
        secrets
      ),
      email,
    });
  }

  return results;
};

const toSendFailure = (
  parsed: Option.Option<typeof NodemailerError.Type>,
  secrets: readonly string[] = []
) => {
  const error = Option.getOrElse(parsed, () => UNKNOWN_ERROR);

  const failed = toSendFailed(error, secrets);

  if (showsNotTaken(error)) {
    return error.responseCode === SERVICE_NOT_AVAILABLE
      ? new SendDeferred({ everyEmail: true, failed })
      : new SendDeferred({ failed });
  }

  const rejectedRecipients = extractRejectedRecipients(
    error.rejected,
    error.rejectedErrors,
    secrets
  );

  let kind = classifySmtpSyncBounce(error);

  if (rejectedRecipients.some((item) => item.bounceKind === "hard-bounce")) {
    kind = "hard-bounce";
  } else if (
    kind === null &&
    rejectedRecipients.some((item) => item.bounceKind === "soft-bounce")
  ) {
    kind = "soft-bounce";
  }

  if (kind !== null) {
    const bouncedFailed = new SendFailed({
      detail: failed.detail,
      reason: "rejected",
    });

    if (rejectedRecipients.length > 0) {
      return new SendBounced({
        failed: bouncedFailed,
        kind,
        rejectedRecipients,
      });
    }

    return new SendBounced({
      failed: bouncedFailed,
      kind,
    });
  }

  return failed;
};

const refused = (error: OutboundBlocked | HostNotFound | HostLookupFailed) => {
  if (error._tag === "OutboundBlocked") {
    return new SendFailed({
      detail: `${error.host} resolves to an address this deployment doesn't connect to.`,
      reason: "blocked",
    });
  }

  if (error._tag === "HostLookupFailed") {
    return new SendDeferred({
      failed: new SendFailed({
        detail: formatFailureDetail(
          `Couldn't look up ${error.host}: ${error.detail}`,
          `Couldn't look up ${error.host}.`
        ),
        reason: "unreachable",
      }),
    });
  }

  return new SendFailed({
    detail: `${error.host} has no address.`,
    reason: "host-not-found",
  });
};

/** Options for servers this deployment trusts beyond the public certificate authorities. */
export interface SmtpProviderOptions {
  /** How long to wait for the SMTP greeting and STARTTLS handshake before giving up. */
  readonly greetingTimeout?: Duration.Duration;
  /** PEM certificates to trust in addition to Node's own, such as a test server's. */
  readonly trustedCertificates?: string;
}

const sniServerName = (host: string) => {
  const stripped = host.replace(TRAILING_DOT, "");
  const ascii = domainToASCII(stripped);

  return ascii === "" ? stripped : ascii;
};

const tlsOptions = (host: string, options: SmtpProviderOptions) => {
  const tls: ConnectionOptions = { minVersion: "TLSv1.2" };

  // WARNING: the socket goes to the checked IP, so the certificate must be checked against the host name; Node takes no server name for an IP, and RFC 6066 SNI requires an ASCII A-label hostname.
  if (isIP(host) === 0) {
    const servername = sniServerName(host);

    if (servername !== "" && isIP(servername) === 0) {
      tls.servername = servername;
    }
  }

  if (options.trustedCertificates !== undefined) {
    tls.ca = [...rootCertificates, options.trustedCertificates];
  }

  return tls;
};

const AUTH_SUCCESS_REPLY = /^2\d\d(?:\s|-|$)/u;

type CustomAuthHandler = NonNullable<
  SMTPTransportOptions["customAuth"]
>[string];

// WARNING: Nodemailer skips login() when a server omits AUTH unless forceAuth is set, and falls back to PLAIN when no supported password mechanism is advertised; intercepting PLAIN lets us fail before transmitting credentials.
const plainAuth = async (ctx: Parameters<CustomAuthHandler>[0]) => {
  if (!ctx.authMethods.includes("PLAIN")) {
    ctx.reject(
      new Error(
        "The SMTP server doesn't advertise a supported authentication method."
      )
    );

    return;
  }

  const { pass, user } = ctx.auth.credentials;

  if (!user || !pass) {
    ctx.reject(new Error('Missing credentials for "PLAIN"'));

    return;
  }

  const token = Buffer.from(`\u0000${user}\u0000${pass}`, "utf-8").toString(
    "base64"
  );

  let response = await ctx.sendCommand(`AUTH PLAIN ${token}`);

  if (response.response.startsWith("334")) {
    response = await ctx.sendCommand("");
  }

  if (AUTH_SUCCESS_REPLY.test(response.response)) {
    ctx.resolve();

    return;
  }

  ctx.reject(new Error("Invalid login"));
};

const baseTransportOptions = (
  { credentials, server }: SmtpSettings,
  address: NetAddress.InetAddress,
  options: SmtpProviderOptions
) => {
  const hasCredentials = Option.isSome(credentials);

  const transportOptions: SMTPTransportOptions = {
    auth: credentials.pipe(
      Option.map(({ password, username }) => ({
        pass: Redacted.value(password),
        user: Redacted.value(username),
      })),
      Option.getOrUndefined
    ),
    connectionTimeout: Duration.toMillis(CONNECTION_TIMEOUT),
    forceAuth: hasCredentials,
    greetingTimeout: Duration.toMillis(
      options.greetingTimeout ?? GREETING_TIMEOUT
    ),
    host: NetAddress.formatIp(address.address),
    ignoreTLS: server.security === "none",
    logger: false,
    maxResponseSize: MAX_SMTP_RESPONSE_BYTES,
    port: address.port,
    requireTLS: server.security === "starttls",
    secure: server.security === "tls",
    socketTimeout: Duration.toMillis(SOCKET_TIMEOUT),
    tls: tlsOptions(server.host, options),
  };

  if (hasCredentials) {
    transportOptions.customAuth = { PLAIN: plainAuth };
  }

  return transportOptions;
};

const credentialsSecretsOf = (settings: SmtpSettings) =>
  Option.match(settings.credentials, {
    onNone: () => [] as const,
    onSome: ({ password, username }) => {
      const user = Redacted.value(username);
      const pass = Redacted.value(password);

      return [
        Buffer.from(`\u0000${user}\u0000${pass}`, "utf-8").toString("base64"),
        Buffer.from(pass, "utf-8").toString("base64"),
        Buffer.from(user, "utf-8").toString("base64"),
        pass,
        user,
      ];
    },
  });

const verifyWithConnection = (
  settings: SmtpSettings,
  address: NetAddress.InetAddress,
  options: SmtpProviderOptions,
  signal: AbortSignal
) =>
  // oxlint-disable-next-line promise/avoid-new -- SMTPConnection uses event/callback APIs; wrapping it lets verify() close the socket deterministically on timeout or abort.
  new Promise<void>((resolve, reject) => {
    const transportOptions = baseTransportOptions(settings, address, options);
    const connection = new SMTPConnection(transportOptions);
    let settled = false;

    const cleanup = () => {
      signal.removeEventListener("abort", onAbort);
    };

    const fail = (error: Error) => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      connection.close();
      reject(error);
    };

    const succeed = () => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      connection.quit();
      resolve();
    };

    const onAbort = () => {
      fail(
        signal.reason instanceof Error
          ? signal.reason
          : new Error("SMTP verify aborted")
      );
    };

    if (signal.aborted) {
      onAbort();

      return;
    }

    signal.addEventListener("abort", onAbort, { once: true });

    connection.on("error", fail);
    connection.once("end", () => {
      fail(new Error("Connection closed"));
    });

    connection.connect((connectError) => {
      if (settled) {
        return;
      }

      if (connectError) {
        fail(connectError);

        return;
      }

      const { auth } = transportOptions;

      if (auth && (connection.allowsAuth || transportOptions.forceAuth)) {
        connection.login(auth, (loginError) => {
          if (settled) {
            return;
          }

          if (loginError) {
            fail(loginError);

            return;
          }

          succeed();
        });

        return;
      }

      if (!auth && connection.allowsAuth && transportOptions.forceAuth) {
        const missingAuthError = Object.assign(
          new Error("Authentication info was not provided"),
          { code: "ENOAUTH" }
        );

        fail(missingAuthError);

        return;
      }

      succeed();
    });
  });

const pooledTransportFor = (
  settings: SmtpSettings,
  address: NetAddress.InetAddress,
  options: SmtpProviderOptions
) => {
  const poolOptions: SMTPPoolOptions & { pool: true } = {
    ...baseTransportOptions(settings, address, options),
    idleTimeout: IDLE_TTL_MS,
    maxConnections: POOL_MAX_CONNECTIONS,
    maxMessages: POOL_MAX_MESSAGES,
    maxRequeues: POOL_MAX_REQUEUES,
    pool: true,
  };

  return createTransport(poolOptions);
};

const hashPoolParts = (...parts: readonly string[]) => {
  const hash = createHash("sha256");

  for (const part of parts) {
    hash.update(String(Buffer.byteLength(part, "utf-8")));
    hash.update(":");
    hash.update(part);
    hash.update("\0");
  }

  return hash.digest("hex");
};

const poolKeyFor = ({ credentials, server }: SmtpSettings) =>
  Option.match(credentials, {
    onNone: () =>
      hashPoolParts(server.host, String(server.port), server.security, "none"),
    onSome: ({ password, username }) =>
      hashPoolParts(
        server.host,
        String(server.port),
        server.security,
        "auth",
        Redacted.value(username),
        Redacted.value(password)
      ),
  });

const isRecipientOrMessageRejection = (
  failure: SendFailed | SendDeferred | SendBounced,
  error: typeof NodemailerError.Type
) => {
  if (failure._tag === "SendBounced") {
    return true;
  }

  if (error.responseCode === SERVICE_NOT_AVAILABLE) {
    return false;
  }

  const isRecipientCommand =
    error.command === "RCPT TO" ||
    error.command === "DATA" ||
    (error.command === undefined &&
      (error.code === "EENVELOPE" || error.code === "EMESSAGE"));

  if (!isRecipientCommand) {
    return false;
  }

  if (failure._tag === "SendDeferred") {
    return failure.everyEmail !== true && failure.failed.reason === "rejected";
  }

  return failure.reason === "rejected";
};

type PooledTransport = ReturnType<typeof pooledTransportFor>;

interface PooledEntry {
  readonly createdAtMs: number;
  inFlight: number;
  lastUsedAtMs: number;
  retired: boolean;
  readonly transport: PooledTransport;
}

const isPoolExpired = (entry: PooledEntry, nowMs: number) =>
  nowMs - entry.createdAtMs >= MAX_POOL_AGE_MS ||
  nowMs - entry.lastUsedAtMs >= IDLE_TTL_MS;

const messageFor = (email: OutgoingEmail) => {
  const message: Parameters<ReturnType<typeof createTransport>["sendMail"]>[0] =
    {
      disableFileAccess: true,
      disableUrlAccess: true,
      from:
        email.from.name === null || email.from.name === ""
          ? email.from.email
          : { address: email.from.email, name: email.from.name },
      subject: email.subject,
      to: email.to,
    };

  if (email.cc !== undefined && email.cc.length > 0) {
    message.cc = [...email.cc];
  }

  if (email.bcc !== undefined && email.bcc.length > 0) {
    message.bcc = [...email.bcc];
  }

  if (email.text !== undefined) {
    message.text = email.text;
  }

  if (email.html !== undefined) {
    message.html = email.html;
  }

  if (email.replyTo !== undefined) {
    message.replyTo = email.replyTo;
  }

  if (email.headers !== undefined) {
    message.headers = { ...email.headers };
  }

  if (email.attachments !== undefined && email.attachments.length > 0) {
    message.attachments = email.attachments.map((attachment) => {
      const item: NonNullable<typeof message.attachments>[number] = {
        content: attachment.contentBase64,
        contentDisposition: attachment.disposition,
        contentType: attachment.contentType,
        encoding: "base64",
        filename: attachment.filename,
      };

      if (attachment.disposition === "inline") {
        item.cid = attachment.contentId ?? attachment.filename;
      }

      return item;
    });
  }

  if (email.envelopeFrom !== undefined) {
    const allRecipients = [email.to, ...(email.cc ?? []), ...(email.bcc ?? [])];

    message.envelope = {
      from: email.envelopeFrom,
      to: allRecipients.length === 1 ? email.to : allRecipients,
    };
  }

  return message;
};

/**
 * Sends through an SMTP server with Nodemailer. The host is checked
 * by the `OutboundGuard`, and every connection goes to the address it checked,
 * never to the host name again; TLS verifies the certificate against the host
 * name (ADR 0010). `send` reuses a bounded LRU set of IP-pinned SMTP pools
 * keyed by SHA-256 of server and credentials (up to 64 pools, 4 connections
 * and 100 messages per pool, 60-second max age, 30-second idle TTL), evicting
 * and closing a pool on server/connection/auth/TLS failures and closing all
 * pools when the Layer scope shuts down. `verify` always opens a fresh
 * one-shot connection. A connection waits at most 10 seconds to open and for
 * the server's greeting, and 30 seconds for any reply, and a whole send,
 * looking up the host included, at most 60 seconds; giving up, or the request
 * being cancelled, closes the connection. A 4xx reply, or a connection that
 * never opened, fails with `SendDeferred`, since the email can be tried again
 * later; a recognized recipient-level 5xx bounce fails with `SendBounced`;
 * anything else, such as a connection lost after the message was sent, fails
 * with `SendFailed`. Nothing is logged.
 */
export const smtpProviderLayer = (options: SmtpProviderOptions = {}) =>
  Layer.effect(
    SmtpProvider,
    Effect.gen(function* smtpProvider() {
      const guard = yield* OutboundGuard;
      const pools = new Map<string, PooledEntry>();
      const drainingPools = new Set<PooledEntry>();

      const poolInFlight = new Map<
        string,
        Deferred.Deferred<Exit.Exit<PooledEntry, SendFailed | SendDeferred>>
      >();

      let layerClosed = false;

      const retirePool = (key: string, entry: PooledEntry) => {
        if (pools.get(key) === entry) {
          pools.delete(key);
        }

        if (entry.retired) {
          return;
        }

        entry.retired = true;

        if (entry.inFlight === 0) {
          entry.transport.close();
        } else {
          drainingPools.add(entry);
        }
      };

      const releaseEntry = (entry: PooledEntry) => {
        entry.inFlight -= 1;

        if (entry.inFlight === 0 && entry.retired) {
          drainingPools.delete(entry);
          entry.transport.close();
        }
      };

      const sweepExpiredPools = (nowMs: number) => {
        for (const [key, entry] of pools) {
          if (isPoolExpired(entry, nowMs)) {
            retirePool(key, entry);
          }
        }
      };

      const createPoolEntry = (settings: SmtpSettings, key: string) =>
        Effect.gen(function* buildPool() {
          const existing = pools.get(key);
          const nowBeforeCheck = yield* Clock.currentTimeMillis;

          if (
            existing !== undefined &&
            !existing.retired &&
            !isPoolExpired(existing, nowBeforeCheck)
          ) {
            return existing;
          }

          const address = yield* guard
            .check(settings.server.host, settings.server.port)
            .pipe(Effect.mapError(refused));

          const createdAtMs = yield* Clock.currentTimeMillis;

          sweepExpiredPools(createdAtMs);

          const transport = pooledTransportFor(settings, address, options);

          const entry: PooledEntry = {
            createdAtMs,
            inFlight: 0,
            lastUsedAtMs: createdAtMs,
            retired: layerClosed,
            transport,
          };

          if (layerClosed) {
            transport.close({ force: true });

            return entry;
          }

          const prior = pools.get(key);

          if (prior !== undefined) {
            retirePool(key, prior);
          }

          while (pools.size >= MAX_POOLS) {
            const oldestKey = pools.keys().next().value;

            if (oldestKey === undefined) {
              break;
            }

            const oldestEntry = pools.get(oldestKey);

            if (oldestEntry === undefined) {
              pools.delete(oldestKey);
            } else {
              retirePool(oldestKey, oldestEntry);
            }
          }

          pools.set(key, entry);

          return entry;
        });

      const withPoolEntry = <A, E>(
        settings: SmtpSettings,
        key: string,
        run: (entry: PooledEntry) => Effect.Effect<A, E>
      ) =>
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* borrowAndUse() {
            let claimed: PooledEntry | undefined;

            while (claimed === undefined) {
              if (layerClosed) {
                return yield* Effect.fail(
                  new SendFailed({
                    detail: "The SMTP provider has shut down.",
                    reason: "unreachable",
                  })
                );
              }

              const nowMs = yield* Clock.currentTimeMillis;

              sweepExpiredPools(nowMs);

              const existing = pools.get(key);

              if (existing !== undefined && !existing.retired) {
                pools.delete(key);
                pools.set(key, existing);
                existing.inFlight += 1;
                existing.lastUsedAtMs = nowMs;
                claimed = existing;
                break;
              }

              const created = yield* restore(
                singleFlight(poolInFlight, key, createPoolEntry(settings, key))
              );

              if (layerClosed) {
                return yield* Effect.fail(
                  new SendFailed({
                    detail: "The SMTP provider has shut down.",
                    reason: "unreachable",
                  })
                );
              }

              const afterMs = yield* Clock.currentTimeMillis;

              if (!created.retired && !isPoolExpired(created, afterMs)) {
                created.inFlight += 1;
                created.lastUsedAtMs = afterMs;
                claimed = created;
              }
            }

            const entry = claimed;

            return yield* restore(run(entry)).pipe(
              Effect.ensuring(Effect.sync(() => releaseEntry(entry)))
            );
          })
        );

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          layerClosed = true;

          for (const entry of pools.values()) {
            entry.retired = true;
            entry.transport.close({ force: true });
          }

          pools.clear();

          for (const entry of drainingPools) {
            entry.transport.close({ force: true });
          }

          drainingPools.clear();
        })
      );

      return {
        send: (settings, email) => {
          const key = poolKeyFor(settings);
          const secrets = credentialsSecretsOf(settings);

          return withPoolEntry(settings, key, (entry) =>
            Effect.gen(function* dispatchMail() {
              const sent = yield* Effect.tryPromise({
                catch: (error) => {
                  const parsed = parseNodemailerError(error);

                  const rawError = Option.getOrElse(
                    parsed,
                    () => UNKNOWN_ERROR
                  );

                  const failure = toSendFailure(parsed, secrets);

                  if (!isRecipientOrMessageRejection(failure, rawError)) {
                    retirePool(key, entry);
                  }

                  return failure;
                },
                try: (signal) =>
                  entry.transport.sendMail({ ...messageFor(email), signal }),
              });

              entry.lastUsedAtMs = yield* Clock.currentTimeMillis;

              const rejectedRecipients = extractRejectedRecipients(
                sent.rejected,
                sent.rejectedErrors,
                secrets
              );

              return rejectedRecipients.length > 0
                ? { messageId: sent.messageId, rejectedRecipients }
                : { messageId: sent.messageId };
            }).pipe(
              Effect.onInterrupt(() =>
                Effect.sync(() => retirePool(key, entry))
              )
            )
          ).pipe(
            Effect.timeoutOrElse({
              duration: Duration.seconds(SEND_TIMEOUT_SECONDS),
              orElse: () =>
                Effect.fail(
                  new SendFailed({
                    detail: `The server took longer than ${SEND_TIMEOUT_SECONDS} seconds to take the email.`,
                    reason: "unreachable",
                  })
                ),
            })
          );
        },

        verify: (settings) =>
          Effect.gen(function* verify() {
            const secrets = credentialsSecretsOf(settings);

            const address = yield* guard
              .check(settings.server.host, settings.server.port)
              .pipe(
                Effect.mapError((error) => {
                  const mapped = refused(error);

                  return mapped._tag === "SendDeferred"
                    ? mapped.failed
                    : mapped;
                })
              );

            yield* Effect.tryPromise({
              catch: (error) =>
                toSendFailed(
                  Option.getOrElse(
                    parseNodemailerError(error),
                    () => UNKNOWN_ERROR
                  ),
                  secrets
                ),
              try: (signal) =>
                verifyWithConnection(settings, address, options, signal),
            });
          }).pipe(
            Effect.timeoutOrElse({
              duration: Duration.seconds(SEND_TIMEOUT_SECONDS),
              orElse: () =>
                Effect.fail(
                  new SendFailed({
                    detail: `The server didn't answer within ${SEND_TIMEOUT_SECONDS} seconds.`,
                    reason: "unreachable",
                  })
                ),
            })
          ),
      };
    })
  );
