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
  SmtpSettings,
  SyncBounceKind,
} from "@repo/core";
import type { SendFailureReason } from "@repo/domain";
import { SendFailed } from "@repo/domain";
import { Duration, Effect, Layer, Option, Redacted, Schema } from "effect";
import { NetAddress } from "effect/net";
import { createTransport } from "nodemailer";
import type { SMTPTransportOptions } from "nodemailer";

import { formatFailureDetail } from "./failure-detail.ts";

const CONNECTION_TIMEOUT = Duration.seconds(10);

const GREETING_TIMEOUT = Duration.seconds(10);

const SOCKET_TIMEOUT = Duration.seconds(30);

const MAX_SMTP_RESPONSE_BYTES = 16 * 1024;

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

const toSendFailed = (error: typeof NodemailerError.Type) => {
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
      "The SMTP server didn't accept the email."
    ),
    reason,
  });
};

const toSendFailure = (parsed: Option.Option<typeof NodemailerError.Type>) => {
  const error = Option.getOrElse(parsed, () => UNKNOWN_ERROR);

  const failed = toSendFailed(error);

  if (showsNotTaken(error)) {
    return error.responseCode === SERVICE_NOT_AVAILABLE
      ? new SendDeferred({ everyEmail: true, failed })
      : new SendDeferred({ failed });
  }

  const kind = classifySmtpSyncBounce(error);

  if (kind !== null) {
    return new SendBounced({
      failed: new SendFailed({ detail: failed.detail, reason: "rejected" }),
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

const transportFor = (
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

  return createTransport(transportOptions);
};

const messageFor = (email: OutgoingEmail) => {
  const message: Parameters<ReturnType<typeof createTransport>["sendMail"]>[0] =
    {
      from:
        email.from.name === null || email.from.name === ""
          ? email.from.email
          : { address: email.from.email, name: email.from.name },
      subject: email.subject,
      to: email.to,
    };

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

  if (email.envelopeFrom !== undefined) {
    message.envelope = { from: email.envelopeFrom, to: email.to };
  }

  return message;
};

/**
 * Sends through an SMTP server with Nodemailer. The host is checked
 * by the `OutboundGuard`, and the connection goes to the address it checked,
 * never to the host name again; TLS verifies the
 * certificate against the host name (ADR 0010). Each email opens its own connection, closed
 * afterwards. A connection waits at most 10 seconds to open and for the
 * server's greeting, and 30 seconds for any reply, and a whole send,
 * looking up the host included, at most 60 seconds; giving up, or the request being cancelled, closes the
 * connection. A 4xx reply, or a connection that never opened, fails with
 * `SendDeferred`, since the email can be tried again later; a recognized
 * recipient-level 5xx bounce fails with `SendBounced`; anything else,
 * such as a connection lost after the message was sent, fails with
 * `SendFailed`. Nothing is logged.
 */
export const smtpProviderLayer = (options: SmtpProviderOptions = {}) =>
  Layer.effect(
    SmtpProvider,
    Effect.gen(function* smtpProvider() {
      const guard = yield* OutboundGuard;

      return {
        send: (settings, email) =>
          Effect.gen(function* send() {
            const address = yield* guard
              .check(settings.server.host, settings.server.port)
              .pipe(Effect.mapError(refused));

            const transport = transportFor(settings, address, options);

            const sent = yield* Effect.tryPromise({
              catch: (error) => toSendFailure(parseNodemailerError(error)),
              try: (signal) =>
                transport.sendMail({ ...messageFor(email), signal }),
            }).pipe(Effect.ensuring(Effect.sync(() => transport.close())));

            return { messageId: sent.messageId };
          }).pipe(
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
          ),

        verify: (settings) =>
          Effect.gen(function* verify() {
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

            const transport = transportFor(settings, address, options);

            yield* Effect.tryPromise({
              catch: (error) =>
                toSendFailed(
                  Option.getOrElse(
                    parseNodemailerError(error),
                    () => UNKNOWN_ERROR
                  )
                ),
              try: () => transport.verify(),
            }).pipe(Effect.ensuring(Effect.sync(() => transport.close())));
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
