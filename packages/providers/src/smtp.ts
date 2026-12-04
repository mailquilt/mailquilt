import { connect, isIP } from "node:net";
import { connect as tlsConnect, rootCertificates } from "node:tls";
import type { ConnectionOptions } from "node:tls";

import { OutboundGuard, SendDeferred, SmtpProvider } from "@repo/core";
import type {
  HostLookupFailed,
  HostNotFound,
  OutboundBlocked,
  OutgoingEmail,
  SmtpSettings,
} from "@repo/core";
import type { SendFailureReason } from "@repo/domain";
import { SendFailed } from "@repo/domain";
import { Duration, Effect, Layer, Option, Redacted, Schema } from "effect";
import { NetAddress } from "effect/net";
import { createTransport } from "nodemailer";
import type { SMTPTransportGetSocket } from "nodemailer/lib/smtp-transport";

const CONNECTION_TIMEOUT = Duration.seconds(10);

const GREETING_TIMEOUT = Duration.seconds(10);

const SOCKET_TIMEOUT = Duration.seconds(30);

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
  originalCode: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
  responseCode: Schema.optionalKey(Schema.Number),
  syscall: Schema.optionalKey(Schema.String),
  timeoutType: Schema.optionalKey(Schema.String),
});

const parseNodemailerError = Schema.decodeUnknownOption(NodemailerError);

const UNKNOWN_ERROR: typeof NodemailerError.Type = {};

const BEFORE_GREETING_TIMEOUTS = new Set([
  "CONNECT_TIMEOUT",
  "GREETING_TIMEOUT",
]);

const TRY_LATER_REPLY = { max: 499, min: 400 };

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
  const { code = "", command, message, originalCode = "" } = error;

  const reason = CERTIFICATE_OR_HANDSHAKE_CODE.test(originalCode)
    ? "tls"
    : (REASON_BY_CODE.get(code) ?? "failed");

  // WARNING: a greeting that isn't SMTP is another service's banner, such as SSH on a private network; never repeat it to the member.
  if (code === "EPROTOCOL" && command === "CONN") {
    return new SendFailed({
      detail: "The server didn't answer as an SMTP server.",
      reason,
    });
  }

  return new SendFailed({
    detail: message ?? "The SMTP server didn't accept the email.",
    reason,
  });
};

const toSendFailure = (parsed: Option.Option<typeof NodemailerError.Type>) => {
  const error = Option.getOrElse(parsed, () => UNKNOWN_ERROR);

  const failed = toSendFailed(error);

  return showsNotTaken(error) ? new SendDeferred({ failed }) : failed;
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
        detail: `Couldn't look up ${error.host}: ${error.detail}`,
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
  /** PEM certificates to trust in addition to Node's own, such as a test server's. */
  readonly trustedCertificates?: string;
  /**
   * Opens the connection by the host name, once the guard has checked it,
   * instead of to the address it checked. Only for Workers, whose
   * `connect()` can start TLS only on a socket opened by name (ADR 0010).
   */
  readonly connectByHostName?: boolean;
}

const tlsOptions = (host: string, options: SmtpProviderOptions) => {
  const tls: ConnectionOptions = { minVersion: "TLSv1.2" };

  // WARNING: the socket goes to the checked IP, so the certificate must be checked against the host name; Node takes no server name for an IP.
  if (isIP(host) === 0) {
    tls.servername = host.replace(TRAILING_DOT, "");
  }

  if (options.trustedCertificates !== undefined) {
    tls.ca = [...rootCertificates, options.trustedCertificates];
  }

  return tls;
};

const openedByName = (
  server: SmtpSettings["server"],
  port: number,
  options: SmtpProviderOptions
) => {
  const host = server.host.replace(TRAILING_DOT, "");

  // WARNING: on Workers, Nodemailer's TLS from the start fails, whether it opens the socket or upgrades a fresh one; a TLS socket opened by name works.
  const getSocket: SMTPTransportGetSocket = (_options, handOver) => {
    handOver(
      null,
      server.security === "tls"
        ? {
            connection: tlsConnect({
              ...tlsOptions(server.host, options),
              host,
              port,
            }),
            secured: true,
          }
        : { connection: connect(port, host) }
    );
  };

  return getSocket;
};

const transportFor = (
  { credentials, server }: SmtpSettings,
  address: NetAddress.InetAddress,
  options: SmtpProviderOptions
) =>
  createTransport({
    auth: credentials.pipe(
      Option.map(({ password, username }) => ({
        pass: Redacted.value(password),
        user: Redacted.value(username),
      })),
      Option.getOrUndefined
    ),
    connectionTimeout: Duration.toMillis(CONNECTION_TIMEOUT),
    getSocket:
      options.connectByHostName === true
        ? openedByName(server, address.port, options)
        : undefined,
    greetingTimeout: Duration.toMillis(GREETING_TIMEOUT),
    host: NetAddress.formatIp(address.address),
    ignoreTLS: server.security === "none",
    logger: false,
    port: address.port,
    requireTLS: server.security === "starttls",
    secure: server.security === "tls",
    socketTimeout: Duration.toMillis(SOCKET_TIMEOUT),
    tls: tlsOptions(server.host, options),
  });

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

  // WARNING: the bounce address is only the envelope sender (MAIL FROM), never a header; the receiving server writes it as Return-Path.
  if (email.bounceAddress !== undefined) {
    message.envelope = { from: email.bounceAddress, to: email.to };
  }

  return message;
};

/**
 * Sends through an SMTP server with Nodemailer, on Node and on Workers, whose
 * `node:net` and `node:tls` run on `connect()`. The host is checked
 * by the `OutboundGuard`, and the connection goes to the address it checked,
 * never to the host name again, unless `connectByHostName`; TLS verifies the
 * certificate against the host name (ADR 0010). Each email opens its own connection, closed
 * afterwards. A connection waits at most 10 seconds to open and for the
 * server's greeting, and 30 seconds for any reply, and a whole send,
 * looking up the host included, at most 60 seconds; giving up, or the request being cancelled, closes the
 * connection. A 4xx reply, or a connection that never opened, fails with
 * `SendDeferred`, since the email can be tried again later; anything else,
 * such as a connection lost after the message was sent, fails with
 * `SendFailed`. Nothing is logged. On Workers, `trustedCertificates` can't be
 * used, and port 25 is blocked.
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
      };
    })
  );
