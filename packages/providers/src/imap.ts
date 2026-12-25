import { Buffer } from "node:buffer";
import { createConnection, isIP } from "node:net";
import type { Socket } from "node:net";
import { connect as tlsConnect, rootCertificates } from "node:tls";
import type { ConnectionOptions, TLSSocket } from "node:tls";
import { domainToASCII } from "node:url";

import { ImapClient, OutboundGuard } from "@repo/core";
import type {
  HostLookupFailed,
  HostNotFound,
  ImapConnectionSettings,
  OutboundBlocked,
} from "@repo/core";
import type { SendFailureReason } from "@repo/domain";
import { SendFailed } from "@repo/domain";
import {
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
} from "effect";
import { NetAddress } from "effect/net";

import { formatFailureDetail } from "./failure-detail.ts";

const DEFAULT_GREETING_TIMEOUT = Duration.seconds(10);

const DEFAULT_COMMAND_TIMEOUT = Duration.seconds(30);

const DEFAULT_TOTAL_TIMEOUT = Duration.seconds(60);

const LOGOUT_TIMEOUT = Duration.seconds(2);

const MAX_LINE_BYTES = 64 * 1024;

const LITERAL_HEADROOM_BYTES = 64 * 1024;

const MAX_METADATA_COMMAND_BYTES = 64 * 1024;

const MAX_SEARCH_COMMAND_BYTES = 256 * 1024;

const MAX_METADATA_BUFFERED_BYTES = 256 * 1024;

const FETCH_BUFFERED_HEADROOM_BYTES = 256 * 1024;

const BUFFER_PAUSE_MARGIN_BYTES = 128 * 1024;

const MAX_METADATA_LITERALS_PER_RESPONSE = 4;

const MAX_FETCH_LITERALS_PER_RESPONSE = 4;

const MAX_METADATA_UNTAGGED_PER_COMMAND = 256;

const MAX_FETCH_UNTAGGED_PER_COMMAND = 2048;

const MAX_CONTINUATION_UNTAGGED = 32;

const MAX_CONTINUATION_BYTES = 64 * 1024;

const FETCH_BODY_CHUNK_SIZE = 10;

const MAX_BATCH_BODY_BYTES = 16 * 1024 * 1024;

const DEFAULT_INSPECT_MAX_LITERAL_BYTES = MAX_METADATA_COMMAND_BYTES;

const TRAILING_DOT = /\.$/u;

const CONTROL_CHARS = /[\r\n\0]/u;

const SAFE_QUOTED_ASCII = /^[\u0020-\u0021\u0023-\u005B\u005D-\u007E]*$/u;

const CERTIFICATE_OR_HANDSHAKE_CODE =
  /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|^ERR_TLS|^ERR_SSL/u;

const LITERAL_SUFFIX = /\{(?<size>\d+)\}$/u;

const BODY_LITERAL_SUFFIX = /\bBODY\[\](?:<\d+>)?\s+\{\d+\}$/iu;

const GREETING_OK = /^\*\s+OK(?:\s|$)/iu;

const UNTAGGED_BYE = /^\*\s+BYE(?:\s|$)/iu;

const UNTAGGED_NO_OR_BAD = /^\*\s+(?:NO|BAD)(?:\s|$)/iu;

const UNTAGGED_CAPABILITY = /^\*\s+CAPABILITY\s+(?<caps>.*)$/iu;

const INLINE_CAPABILITY = /\[CAPABILITY\s+(?<caps>[^\]]+)\]/iu;

const UNTAGGED_EXISTS = /^\*\s+(?<count>\d+)\s+EXISTS\b/iu;

const RESPONSE_UIDVALIDITY = /\[UIDVALIDITY\s+(?<value>\d+)\]/iu;

const RESPONSE_UIDNEXT = /\[UIDNEXT\s+(?<value>\d+)\]/iu;

const UNTAGGED_SEARCH = /^\*\s+SEARCH(?:\s+(?<uids>.*))?$/iu;

const UNTAGGED_FETCH = /^\*\s+\d+\s+FETCH\b/iu;

const FETCH_UID = /\bUID\s+(?<uid>\d+)\b/iu;

const FETCH_SIZE = /\bRFC822\.SIZE\s+(?<size>\d+)\b/iu;

const DIGITS_ONLY = /^\d+$/u;

const WHITESPACE = /\s+/u;

const MONTHS_UTC = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const SocketErrorSchema = Schema.Struct({
  code: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
});

const parseSocketError = Schema.decodeUnknownOption(SocketErrorSchema);

/** Options for tuning IMAP client timeouts and trusted TLS certificates. */
export interface ImapClientOptions {
  /** How long to wait for TCP connect, TLS handshake, and greeting. */
  readonly greetingTimeout?: Duration.Duration;
  /** How long to wait for a single IMAP command response. */
  readonly commandTimeout?: Duration.Duration;
  /** How long an entire `inspect` or `fetchNew` operation may take. */
  readonly totalTimeout?: Duration.Duration;
  /** PEM certificates to trust in addition to Node's own, such as a test server's. */
  readonly trustedCertificates?: string;
}

type ImapSegment =
  | { readonly kind: "line"; readonly text: string }
  | { readonly kind: "literal"; readonly bytes: Uint8Array };

interface TaggedResponse {
  readonly status: "OK" | "NO" | "BAD";
  readonly text: string;
  readonly untagged: readonly (readonly ImapSegment[])[];
}

type CommandPart =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "literal"; readonly literal: Uint8Array };

interface CommandBudget {
  readonly maxBufferedBytes: number;
  readonly maxCommandBytes: number;
  readonly maxLineBytes: number;
  readonly maxLiteralsPerResponse: number;
  readonly maxUntaggedPerCommand: number;
}

interface CommandTracker {
  bytes: number;
  untagged: number;
}

const METADATA_COMMAND_BUDGET: CommandBudget = {
  maxBufferedBytes: MAX_METADATA_BUFFERED_BYTES,
  maxCommandBytes: MAX_METADATA_COMMAND_BYTES,
  maxLineBytes: MAX_LINE_BYTES,
  maxLiteralsPerResponse: MAX_METADATA_LITERALS_PER_RESPONSE,
  maxUntaggedPerCommand: MAX_METADATA_UNTAGGED_PER_COMMAND,
};

const SEARCH_COMMAND_BUDGET: CommandBudget = {
  maxBufferedBytes: MAX_SEARCH_COMMAND_BYTES + BUFFER_PAUSE_MARGIN_BYTES,
  maxCommandBytes: MAX_SEARCH_COMMAND_BYTES,
  maxLineBytes: MAX_SEARCH_COMMAND_BYTES,
  maxLiteralsPerResponse: MAX_METADATA_LITERALS_PER_RESPONSE,
  maxUntaggedPerCommand: MAX_METADATA_UNTAGGED_PER_COMMAND,
};

const SIZE_FETCH_COMMAND_BUDGET: CommandBudget = {
  maxBufferedBytes: MAX_METADATA_BUFFERED_BYTES,
  maxCommandBytes: MAX_SEARCH_COMMAND_BYTES,
  maxLineBytes: MAX_LINE_BYTES,
  maxLiteralsPerResponse: MAX_METADATA_LITERALS_PER_RESPONSE,
  maxUntaggedPerCommand: MAX_FETCH_UNTAGGED_PER_COMMAND,
};

const bodyFetchBudget = (maxMessageBytes: number, chunkSize: number) => {
  const perMessageBytes = maxMessageBytes + LITERAL_HEADROOM_BYTES;
  const rawMax = chunkSize * perMessageBytes + MAX_SEARCH_COMMAND_BYTES;

  const batchCap =
    MAX_BATCH_BODY_BYTES +
    chunkSize * LITERAL_HEADROOM_BYTES +
    MAX_SEARCH_COMMAND_BYTES;

  return {
    maxBufferedBytes: maxMessageBytes + FETCH_BUFFERED_HEADROOM_BYTES,
    maxCommandBytes: chunkSize === 1 ? rawMax : Math.min(rawMax, batchCap),
    maxLineBytes: MAX_LINE_BYTES,
    maxLiteralsPerResponse: MAX_FETCH_LITERALS_PER_RESPONSE,
    maxUntaggedPerCommand: MAX_FETCH_UNTAGGED_PER_COMMAND,
  } satisfies CommandBudget;
};

const oversizedResponseError = () =>
  new SendFailed({
    detail: "The IMAP server sent an unexpectedly large response.",
    reason: "unreachable",
  });

const tooManyResponsesError = () =>
  new SendFailed({
    detail: "The IMAP server sent too many responses to a command.",
    reason: "unreachable",
  });

const pauseThresholdFor = (maxBufferedBytes: number) =>
  Math.max(MAX_LINE_BYTES, maxBufferedBytes - BUFFER_PAUSE_MARGIN_BYTES);

const mapOutboundError = (
  error: OutboundBlocked | HostNotFound | HostLookupFailed
) => {
  if (error._tag === "OutboundBlocked") {
    return new SendFailed({
      detail: `${error.host} resolves to an address this deployment doesn't connect to.`,
      reason: "blocked",
    });
  }

  if (error._tag === "HostLookupFailed") {
    return new SendFailed({
      detail: formatFailureDetail(
        `Couldn't look up ${error.host}: ${error.detail}`,
        `Couldn't look up ${error.host}.`
      ),
      reason: "unreachable",
    });
  }

  return new SendFailed({
    detail: `${error.host} has no address.`,
    reason: "host-not-found",
  });
};

const sniServerName = (host: string) => {
  const stripped = host.replace(TRAILING_DOT, "");
  const ascii = domainToASCII(stripped);

  return ascii === "" ? stripped : ascii;
};

const buildTlsOptions = (host: string, options: ImapClientOptions) => {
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

const socketErrorToSendFailed = (error: Error, fallback: string) => {
  const parsed = parseSocketError(error);
  const code = Option.isSome(parsed) ? (parsed.value.code ?? "") : "";

  const reason: SendFailureReason = CERTIFICATE_OR_HANDSHAKE_CODE.test(code)
    ? "tls"
    : "unreachable";

  return new SendFailed({
    detail: formatFailureDetail(error.message, fallback),
    reason,
  });
};

const textPart = (value: string) =>
  ({ kind: "text", value }) satisfies CommandPart;

const encodeImapString = (value: string) => {
  if (SAFE_QUOTED_ASCII.test(value)) {
    return textPart(`"${value}"`);
  }

  return {
    kind: "literal",
    literal: Buffer.from(value, "utf-8"),
  } satisfies CommandPart;
};

const formatImapDateUtc = (dateTime: DateTime.Utc) => {
  const date = DateTime.toDateUtc(dateTime);
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = MONTHS_UTC[date.getUTCMonth()] ?? "Jan";
  const year = date.getUTCFullYear();

  return `${day}-${month}-${year}`;
};

const redactSecret = (text: string, secrets: readonly string[]) => {
  let result = text;

  for (const secret of secrets) {
    if (secret.length > 0 && result.includes(secret)) {
      result = result.replaceAll(secret, "[redacted]");
    }
  }

  return result;
};

const collectCapabilitiesFromLine = (line: string, target: Set<string>) => {
  const raw =
    UNTAGGED_CAPABILITY.exec(line)?.groups?.caps ??
    INLINE_CAPABILITY.exec(line)?.groups?.caps;

  if (raw === undefined) {
    return;
  }

  for (const token of raw.trim().split(WHITESPACE)) {
    if (token.length > 0) {
      target.add(token.toUpperCase());
    }
  }
};

const firstLineText = (segments: readonly ImapSegment[]) => {
  const [first] = segments;

  return first?.kind === "line" ? first.text : "";
};

const joinedLineText = (segments: readonly ImapSegment[]) => {
  const parts: string[] = [];

  for (const segment of segments) {
    if (segment.kind === "line") {
      parts.push(segment.text);
    }
  }

  return parts.join(" ");
};

const parseTaggedLine = (tag: string, line: string) => {
  const prefix = `${tag} `;

  if (!line.startsWith(prefix)) {
    return null;
  }

  const rest = line.slice(prefix.length);
  const spaceIndex = rest.indexOf(" ");

  const rawKeyword = (
    spaceIndex === -1 ? rest : rest.slice(0, spaceIndex)
  ).toUpperCase();

  let status: "OK" | "NO" | "BAD";

  if (rawKeyword === "OK") {
    status = "OK";
  } else if (rawKeyword === "NO") {
    status = "NO";
  } else if (rawKeyword === "BAD") {
    status = "BAD";
  } else {
    return null;
  }

  return {
    status,
    text: spaceIndex === -1 ? "" : rest.slice(spaceIndex + 1).trim(),
  };
};

const findCrlfInBuffer = (chunks: readonly Buffer[], headOffset: number) => {
  let offset = 0;
  let previousWasCr = false;

  for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex += 1) {
    const chunk = chunks[chunkIndex];

    if (chunk === undefined) {
      continue;
    }

    const start = chunkIndex === 0 ? headOffset : 0;

    for (let i = start; i < chunk.length; i += 1) {
      const byte = chunk[i];

      if (previousWasCr && byte === 0x0a) {
        return offset - 1;
      }

      previousWasCr = byte === 0x0d;
      offset += 1;
    }
  }

  return -1;
};

const withCommandTimeout = <A, E>(
  effect: Effect.Effect<A, E>,
  timeout: Duration.Duration
) =>
  effect.pipe(
    Effect.timeoutOrElse({
      duration: timeout,
      orElse: () =>
        Effect.fail(
          new SendFailed({
            detail: "The IMAP server took too long to answer.",
            reason: "unreachable",
          })
        ),
    })
  );

const createImapConnection = (
  socket: Socket | TLSSocket,
  maxLiteralBytes: number
) => {
  let currentSocket: Socket | TLSSocket = socket;
  let chunks: Buffer[] = [];
  let headOffset = 0;
  let bufferedBytes = 0;
  let currentMaxBufferedBytes = MAX_METADATA_BUFFERED_BYTES;
  let paused = false;
  let ended = false;
  let failure: SendFailed | undefined;
  let waiter: (() => void) | undefined;
  let tagCounter = 0;

  const wake = () => {
    const pending = waiter;
    waiter = undefined;
    pending?.();
  };

  const handleError = (error: Error) => {
    failure ??= socketErrorToSendFailed(
      error,
      "The connection to the IMAP server failed."
    );
    ended = true;
    wake();
  };

  const handleClose = () => {
    ended = true;
    wake();
  };

  const detachAllListeners = (
    target: Socket | TLSSocket,
    onData: (chunk: Buffer) => void
  ) => {
    target.removeListener("data", onData);
    target.removeListener("error", handleError);
    target.removeListener("end", handleClose);
    target.removeListener("close", handleClose);
  };

  const handleData = (chunk: Buffer) => {
    if (chunk.length === 0) {
      return;
    }

    bufferedBytes += chunk.length;

    if (bufferedBytes > currentMaxBufferedBytes) {
      failure ??= oversizedResponseError();
      ended = true;
      detachAllListeners(currentSocket, handleData);
      currentSocket.destroy();
      wake();

      return;
    }

    chunks.push(chunk);

    if (
      !paused &&
      bufferedBytes >= pauseThresholdFor(currentMaxBufferedBytes)
    ) {
      paused = true;
      currentSocket.pause();
    }

    wake();
  };

  const attachListeners = (target: Socket | TLSSocket) => {
    target.on("data", handleData);
    target.on("error", handleError);
    target.on("end", handleClose);
    target.on("close", handleClose);
  };

  const detachListeners = (target: Socket | TLSSocket) => {
    detachAllListeners(target, handleData);
  };

  const failAndDestroy = (error: SendFailed) => {
    failure ??= error;
    ended = true;
    detachListeners(currentSocket);
    currentSocket.destroy();
    wake();

    return error;
  };

  attachListeners(currentSocket);

  const waitForEvent = Effect.callback<true>((resume) => {
    waiter = () => resume(Effect.succeed(true));

    return Effect.sync(() => {
      waiter = undefined;
    });
  });

  const checkReadableError = () => {
    if (failure !== undefined) {
      return failure;
    }

    if (ended) {
      return new SendFailed({
        detail: "The IMAP server closed the connection unexpectedly.",
        reason: "unreachable",
      });
    }

    return null;
  };

  const consumeBytes = (count: number) => {
    const out = Buffer.allocUnsafe(count);
    let written = 0;

    while (written < count) {
      const [head] = chunks;

      if (head === undefined) {
        break;
      }

      const available = head.length - headOffset;
      const take = Math.min(available, count - written);

      head.copy(out, written, headOffset, headOffset + take);
      written += take;
      headOffset += take;
      bufferedBytes -= take;

      if (headOffset >= head.length) {
        chunks.shift();
        headOffset = 0;
      }
    }

    if (paused && bufferedBytes < pauseThresholdFor(currentMaxBufferedBytes)) {
      paused = false;
      currentSocket.resume();
    }

    return out;
  };

  const readLine = (budget: CommandBudget, tracker: CommandTracker) =>
    Effect.gen(function* readImapLine() {
      for (;;) {
        const crlfIndex = findCrlfInBuffer(chunks, headOffset);

        if (crlfIndex !== -1) {
          if (crlfIndex > budget.maxLineBytes) {
            return yield* failAndDestroy(
              new SendFailed({
                detail:
                  "The IMAP server sent a line that exceeded the size limit.",
                reason: "unreachable",
              })
            );
          }

          if (tracker.bytes + crlfIndex + 2 > budget.maxCommandBytes) {
            return yield* failAndDestroy(oversizedResponseError());
          }

          const lineBytes = consumeBytes(crlfIndex);
          consumeBytes(2);
          tracker.bytes += crlfIndex + 2;

          return lineBytes.toString("latin1");
        }

        if (bufferedBytes > budget.maxLineBytes) {
          return yield* failAndDestroy(
            new SendFailed({
              detail:
                "The IMAP server sent a line that exceeded the size limit.",
              reason: "unreachable",
            })
          );
        }

        if (tracker.bytes + bufferedBytes >= budget.maxCommandBytes) {
          return yield* failAndDestroy(oversizedResponseError());
        }

        const readErr = checkReadableError();

        if (readErr !== null) {
          return yield* readErr;
        }

        yield* waitForEvent;
      }
    });

  const readExact = (
    count: number,
    budget: CommandBudget,
    tracker: CommandTracker
  ) =>
    Effect.gen(function* readImapLiteral() {
      if (tracker.bytes + count > budget.maxCommandBytes) {
        return yield* failAndDestroy(oversizedResponseError());
      }

      for (;;) {
        if (bufferedBytes >= count) {
          const bytes = new Uint8Array(consumeBytes(count));
          tracker.bytes += count;

          return bytes;
        }

        const readErr = checkReadableError();

        if (readErr !== null) {
          return yield* readErr;
        }

        yield* waitForEvent;
      }
    });

  const readResponse = (budget: CommandBudget, tracker: CommandTracker) =>
    Effect.gen(function* readImapResponse() {
      const segments: ImapSegment[] = [];
      let literals = 0;

      for (;;) {
        const text = yield* readLine(budget, tracker);
        segments.push({ kind: "line", text });

        const sizeText = LITERAL_SUFFIX.exec(text)?.groups?.size;

        if (sizeText === undefined) {
          return segments;
        }

        literals += 1;

        if (literals > budget.maxLiteralsPerResponse) {
          return yield* failAndDestroy(oversizedResponseError());
        }

        const size = Number(sizeText);

        if (
          !Number.isSafeInteger(size) ||
          size < 0 ||
          size > maxLiteralBytes ||
          tracker.bytes + size > budget.maxCommandBytes
        ) {
          return yield* failAndDestroy(
            new SendFailed({
              detail:
                "The IMAP server sent a response that exceeded the size limit.",
              reason: "unreachable",
            })
          );
        }

        const bytes =
          size === 0
            ? new Uint8Array(0)
            : yield* readExact(size, budget, tracker);

        segments.push({ bytes, kind: "literal" });
      }
    });

  const withBudget = <A, E>(budget: CommandBudget, run: Effect.Effect<A, E>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const previous = currentMaxBufferedBytes;
        currentMaxBufferedBytes = budget.maxBufferedBytes;

        if (
          paused &&
          bufferedBytes < pauseThresholdFor(currentMaxBufferedBytes)
        ) {
          paused = false;
          currentSocket.resume();
        }

        return previous;
      }),
      () => run,
      (previous) =>
        Effect.sync(() => {
          currentMaxBufferedBytes = previous;

          if (!ended && bufferedBytes > currentMaxBufferedBytes) {
            failAndDestroy(oversizedResponseError());
          }
        })
    );

  const writeRaw = (data: string | Uint8Array) =>
    Effect.callback<true, SendFailed>((resume) => {
      if (currentSocket.destroyed) {
        resume(
          Effect.fail(
            failure ??
              new SendFailed({
                detail: "The connection to the IMAP server was closed.",
                reason: "unreachable",
              })
          )
        );

        return;
      }

      const target = currentSocket;

      const onError = (error: Error) => {
        target.removeListener("drain", onDrain);
        resume(
          Effect.fail(
            socketErrorToSendFailed(
              error,
              "Couldn't send data to the IMAP server."
            )
          )
        );
      };

      const onDrain = () => {
        target.removeListener("error", onError);
        resume(Effect.succeed(true));
      };

      target.once("error", onError);

      const accepted = target.write(data);

      if (accepted) {
        target.removeListener("error", onError);
        resume(Effect.succeed(true));

        return;
      }

      target.once("drain", onDrain);

      return Effect.sync(() => {
        target.removeListener("error", onError);
        target.removeListener("drain", onDrain);
      });
    });

  const collectUntilTag = (
    tag: string,
    budget: CommandBudget,
    tracker: CommandTracker,
    initialUntagged: readonly (readonly ImapSegment[])[] = []
  ) =>
    Effect.gen(function* collectResponses() {
      const untagged = [...initialUntagged];

      for (;;) {
        const segments = yield* readResponse(budget, tracker);
        const line = firstLineText(segments);

        if (UNTAGGED_BYE.test(line)) {
          return yield* failAndDestroy(
            new SendFailed({
              detail: "The IMAP server closed the connection.",
              reason: "unreachable",
            })
          );
        }

        const tagged = parseTaggedLine(tag, line);

        if (tagged !== null) {
          return {
            status: tagged.status,
            text: tagged.text,
            untagged,
          } satisfies TaggedResponse;
        }

        tracker.untagged += 1;

        if (tracker.untagged > budget.maxUntaggedPerCommand) {
          return yield* failAndDestroy(tooManyResponsesError());
        }

        untagged.push(segments);
      }
    });

  const awaitLiteralContinuation = (
    tag: string,
    untagged: (readonly ImapSegment[])[],
    budget: CommandBudget,
    tracker: CommandTracker
  ) =>
    Effect.gen(function* waitForContinuation() {
      const continuationBudget: CommandBudget = {
        ...budget,
        maxCommandBytes: Math.min(
          budget.maxCommandBytes,
          MAX_CONTINUATION_BYTES
        ),
        maxUntaggedPerCommand: MAX_CONTINUATION_UNTAGGED,
      };

      let seenBeforeContinuation = 0;

      for (;;) {
        const segments = yield* readResponse(continuationBudget, tracker);
        const line = firstLineText(segments);

        if (line.startsWith("+")) {
          return null;
        }

        if (UNTAGGED_BYE.test(line)) {
          return yield* failAndDestroy(
            new SendFailed({
              detail: "The IMAP server closed the connection.",
              reason: "unreachable",
            })
          );
        }

        const earlyTagged = parseTaggedLine(tag, line);

        if (earlyTagged !== null) {
          return {
            status: earlyTagged.status,
            text: earlyTagged.text,
            untagged,
          } satisfies TaggedResponse;
        }

        seenBeforeContinuation += 1;
        tracker.untagged += 1;

        if (
          seenBeforeContinuation > MAX_CONTINUATION_UNTAGGED ||
          tracker.untagged > budget.maxUntaggedPerCommand
        ) {
          return yield* failAndDestroy(tooManyResponsesError());
        }

        untagged.push(segments);
      }
    });

  const sendCommand = (
    parts: readonly CommandPart[],
    timeout: Duration.Duration,
    budget: CommandBudget = METADATA_COMMAND_BUDGET
  ) => {
    tagCounter += 1;
    const tag = `A${String(tagCounter).padStart(4, "0")}`;

    return withBudget(
      budget,
      withCommandTimeout(
        Effect.gen(function* executeCommand() {
          const untagged: (readonly ImapSegment[])[] = [];
          const tracker: CommandTracker = { bytes: 0, untagged: 0 };

          yield* writeRaw(`${tag} `);

          for (const part of parts) {
            if (part.kind === "text") {
              yield* writeRaw(part.value);
              continue;
            }

            yield* writeRaw(`{${part.literal.byteLength}}\r\n`);

            const early = yield* awaitLiteralContinuation(
              tag,
              untagged,
              budget,
              tracker
            );

            if (early !== null) {
              return early;
            }

            yield* writeRaw(part.literal);
          }

          yield* writeRaw("\r\n");

          return yield* collectUntilTag(tag, budget, tracker, untagged);
        }),
        timeout
      )
    );
  };

  const sendAuthenticatePlain = (
    token: string,
    timeout: Duration.Duration,
    budget: CommandBudget = METADATA_COMMAND_BUDGET
  ) => {
    tagCounter += 1;
    const tag = `A${String(tagCounter).padStart(4, "0")}`;

    return withBudget(
      budget,
      withCommandTimeout(
        Effect.gen(function* executePlainAuth() {
          const untagged: (readonly ImapSegment[])[] = [];
          const tracker: CommandTracker = { bytes: 0, untagged: 0 };

          yield* writeRaw(`${tag} AUTHENTICATE PLAIN\r\n`);

          const early = yield* awaitLiteralContinuation(
            tag,
            untagged,
            budget,
            tracker
          );

          if (early !== null) {
            return early;
          }

          yield* writeRaw(`${token}\r\n`);

          return yield* collectUntilTag(tag, budget, tracker, untagged);
        }),
        timeout
      )
    );
  };

  const upgradeToTls = (
    tlsOptions: ConnectionOptions,
    timeout: Duration.Duration
  ) =>
    Effect.gen(function* startTlsUpgrade() {
      if (bufferedBytes > 0) {
        return yield* new SendFailed({
          detail: "The IMAP server sent unexpected data before STARTTLS.",
          reason: "tls",
        });
      }

      const plainSocket = currentSocket;
      detachListeners(plainSocket);

      const upgraded = yield* Effect.callback<TLSSocket, SendFailed>(
        (resume) => {
          const tlsSocket = tlsConnect({ ...tlsOptions, socket: plainSocket });

          const onError = (error: Error) => {
            tlsSocket.removeListener("secureConnect", onSecureConnect);
            tlsSocket.destroy();
            resume(
              Effect.fail(
                new SendFailed({
                  detail: formatFailureDetail(
                    error.message,
                    "Couldn't upgrade the IMAP connection to TLS."
                  ),
                  reason: "tls",
                })
              )
            );
          };

          const onSecureConnect = () => {
            tlsSocket.removeListener("error", onError);
            resume(Effect.succeed(tlsSocket));
          };

          tlsSocket.once("error", onError);
          tlsSocket.once("secureConnect", onSecureConnect);

          return Effect.sync(() => {
            tlsSocket.removeListener("error", onError);
            tlsSocket.removeListener("secureConnect", onSecureConnect);
            tlsSocket.destroy();
            plainSocket.destroy();
          });
        }
      ).pipe(
        Effect.timeoutOrElse({
          duration: timeout,
          orElse: () =>
            Effect.fail(
              new SendFailed({
                detail: "The IMAP STARTTLS handshake timed out.",
                reason: "tls",
              })
            ),
        })
      );

      chunks = [];
      headOffset = 0;
      bufferedBytes = 0;
      paused = false;
      ended = false;
      failure = undefined;
      currentSocket = upgraded;
      attachListeners(upgraded);
    });

  const destroy = () => {
    ended = true;
    detachListeners(currentSocket);
    currentSocket.destroy();
    wake();
  };

  return {
    destroy,
    readResponse: (timeout: Duration.Duration) =>
      withBudget(
        METADATA_COMMAND_BUDGET,
        withCommandTimeout(
          readResponse(METADATA_COMMAND_BUDGET, { bytes: 0, untagged: 0 }),
          timeout
        )
      ),
    sendAuthenticatePlain,
    sendCommand,
    upgradeToTls,
  };
};

type ImapConnection = ReturnType<typeof createImapConnection>;

const openSocket = (
  ip: string,
  port: number,
  security: ImapConnectionSettings["security"],
  tlsOptions: ConnectionOptions,
  timeout: Duration.Duration
) => {
  if (security === "tls") {
    return Effect.callback<Socket | TLSSocket, SendFailed>((resume) => {
      const socket = tlsConnect({ host: ip, port, ...tlsOptions });

      const onError = (error: Error) => {
        socket.removeListener("secureConnect", onSecureConnect);
        socket.destroy();
        resume(
          Effect.fail(
            socketErrorToSendFailed(
              error,
              "Couldn't establish a TLS connection to the IMAP server."
            )
          )
        );
      };

      const onSecureConnect = () => {
        socket.removeListener("error", onError);
        resume(Effect.succeed(socket));
      };

      socket.once("error", onError);
      socket.once("secureConnect", onSecureConnect);

      return Effect.sync(() => {
        socket.removeListener("error", onError);
        socket.removeListener("secureConnect", onSecureConnect);
        socket.destroy();
      });
    }).pipe(
      Effect.timeoutOrElse({
        duration: timeout,
        orElse: () =>
          Effect.fail(
            new SendFailed({
              detail:
                "The IMAP server took too long to complete the TLS handshake.",
              reason: "unreachable",
            })
          ),
      })
    );
  }

  return Effect.callback<Socket | TLSSocket, SendFailed>((resume) => {
    const socket = createConnection({ host: ip, port });

    const onError = (error: Error) => {
      socket.removeListener("connect", onConnect);
      socket.destroy();
      resume(
        Effect.fail(
          socketErrorToSendFailed(error, "Couldn't connect to the IMAP server.")
        )
      );
    };

    const onConnect = () => {
      socket.removeListener("error", onError);
      resume(Effect.succeed(socket));
    };

    socket.once("error", onError);
    socket.once("connect", onConnect);

    return Effect.sync(() => {
      socket.removeListener("error", onError);
      socket.removeListener("connect", onConnect);
      socket.destroy();
    });
  }).pipe(
    Effect.timeoutOrElse({
      duration: timeout,
      orElse: () =>
        Effect.fail(
          new SendFailed({
            detail: "The IMAP server took too long to accept the connection.",
            reason: "unreachable",
          })
        ),
    })
  );
};

const readGreeting = (conn: ImapConnection, timeout: Duration.Duration) =>
  Effect.gen(function* inspectGreeting() {
    const segments = yield* conn.readResponse(timeout);
    const line = firstLineText(segments);

    if (GREETING_OK.test(line)) {
      const caps = new Set<string>();
      collectCapabilitiesFromLine(line, caps);

      return caps;
    }

    if (UNTAGGED_BYE.test(line)) {
      return yield* new SendFailed({
        detail: "The IMAP server closed the connection.",
        reason: "unreachable",
      });
    }

    if (UNTAGGED_NO_OR_BAD.test(line)) {
      return yield* new SendFailed({
        detail: "The IMAP server refused the connection.",
        reason: "unreachable",
      });
    }

    return yield* new SendFailed({
      detail: "The server didn't answer as an IMAP server.",
      reason: "unreachable",
    });
  });

const fetchCapabilities = (
  conn: ImapConnection,
  commandTimeout: Duration.Duration,
  initial: ReadonlySet<string>
) =>
  Effect.gen(function* readCapabilities() {
    const response = yield* conn.sendCommand(
      [textPart("CAPABILITY")],
      commandTimeout
    );

    if (response.status !== "OK") {
      return yield* new SendFailed({
        detail: formatFailureDetail(
          response.text,
          "The IMAP server didn't answer CAPABILITY."
        ),
        reason: "unreachable",
      });
    }

    const caps = new Set<string>(initial);

    for (const segments of response.untagged) {
      collectCapabilitiesFromLine(firstLineText(segments), caps);
    }

    collectCapabilitiesFromLine(response.text, caps);

    return caps;
  });

const authenticate = (
  conn: ImapConnection,
  credentials: ImapConnectionSettings["credentials"],
  capabilities: ReadonlySet<string>,
  commandTimeout: Duration.Duration
) =>
  Effect.gen(function* signIn() {
    const username = Redacted.value(credentials.username);
    const password = Redacted.value(credentials.password);

    if (CONTROL_CHARS.test(username) || CONTROL_CHARS.test(password)) {
      return yield* new SendFailed({
        detail:
          "IMAP credentials cannot contain line breaks or NUL characters.",
        reason: "auth",
      });
    }

    let response: TaggedResponse;
    const secretsToRedact = [password, username];

    if (capabilities.has("LOGINDISABLED")) {
      if (!capabilities.has("AUTH=PLAIN")) {
        return yield* new SendFailed({
          detail: "The IMAP server doesn't offer a supported sign-in method.",
          reason: "auth",
        });
      }

      const token = Buffer.from(
        `\u0000${username}\u0000${password}`,
        "utf-8"
      ).toString("base64");

      secretsToRedact.unshift(token);
      response = yield* conn.sendAuthenticatePlain(token, commandTimeout);
    } else {
      response = yield* conn.sendCommand(
        [
          textPart("LOGIN "),
          encodeImapString(username),
          textPart(" "),
          encodeImapString(password),
        ],
        commandTimeout
      );
    }

    if (response.status !== "OK") {
      const safeText = redactSecret(response.text, secretsToRedact);

      return yield* new SendFailed({
        detail: formatFailureDetail(
          safeText,
          "The IMAP server rejected the credentials."
        ),
        reason: "auth",
      });
    }
  });

const examineFolder = (
  conn: ImapConnection,
  folder: string,
  commandTimeout: Duration.Duration
) =>
  Effect.gen(function* openReadOnly() {
    if (CONTROL_CHARS.test(folder)) {
      return yield* new SendFailed({
        detail:
          "IMAP folder names cannot contain line breaks or NUL characters.",
        reason: "failed",
      });
    }

    const response = yield* conn.sendCommand(
      [textPart("EXAMINE "), encodeImapString(folder)],
      commandTimeout
    );

    if (response.status !== "OK") {
      return yield* new SendFailed({
        detail: formatFailureDetail(
          response.text,
          "Couldn't open the IMAP folder."
        ),
        reason: "failed",
      });
    }

    let messageCount = 0;
    let uidValidity: number | undefined;
    let uidNext: number | undefined;

    const inspectLine = (line: string) => {
      const existsCount = UNTAGGED_EXISTS.exec(line)?.groups?.count;

      if (existsCount !== undefined) {
        messageCount = Number(existsCount);
      }

      const validityValue = RESPONSE_UIDVALIDITY.exec(line)?.groups?.value;

      if (validityValue !== undefined) {
        uidValidity = Number(validityValue);
      }

      const nextValue = RESPONSE_UIDNEXT.exec(line)?.groups?.value;

      if (nextValue !== undefined) {
        uidNext = Number(nextValue);
      }
    };

    for (const segments of response.untagged) {
      inspectLine(firstLineText(segments));
    }

    inspectLine(response.text);

    if (uidValidity === undefined || !Number.isSafeInteger(uidValidity)) {
      return yield* new SendFailed({
        detail: "The IMAP server didn't report a mailbox UIDVALIDITY.",
        reason: "unreachable",
      });
    }

    return {
      messageCount,
      uidNext:
        uidNext !== undefined && Number.isSafeInteger(uidNext) ? uidNext : 0,
      uidValidity,
    };
  });

const parseSearchUids = (untagged: readonly (readonly ImapSegment[])[]) => {
  const uids = new Set<number>();

  for (const segments of untagged) {
    const list =
      UNTAGGED_SEARCH.exec(firstLineText(segments))?.groups?.uids?.trim() ?? "";

    if (list.length === 0) {
      continue;
    }

    for (const token of list.split(WHITESPACE)) {
      if (DIGITS_ONLY.test(token)) {
        const uid = Number(token);

        if (Number.isSafeInteger(uid) && uid > 0) {
          uids.add(uid);
        }
      }
    }
  }

  return [...uids].toSorted((a, b) => a - b);
};

const searchCandidateUids = (
  conn: ImapConnection,
  commandTimeout: Duration.Duration,
  cursor: {
    readonly uidValidity: number | null;
    readonly serverUidValidity: number;
    readonly lastUid: number;
    readonly yesterday: DateTime.Utc;
  }
) =>
  Effect.gen(function* findCandidateUids() {
    const isResetOrFirstRun =
      cursor.uidValidity === null ||
      cursor.uidValidity !== cursor.serverUidValidity;

    const command = isResetOrFirstRun
      ? `UID SEARCH SINCE ${formatImapDateUtc(cursor.yesterday)}`
      : `UID SEARCH UID ${Math.max(0, cursor.lastUid) + 1}:*`;

    const response = yield* conn.sendCommand(
      [textPart(command)],
      commandTimeout,
      SEARCH_COMMAND_BUDGET
    );

    if (response.status !== "OK") {
      return yield* new SendFailed({
        detail: formatFailureDetail(
          response.text,
          "Couldn't search the IMAP mailbox for new messages."
        ),
        reason: "failed",
      });
    }

    const all = parseSearchUids(response.untagged);

    return isResetOrFirstRun ? all : all.filter((uid) => uid > cursor.lastUid);
  });

const fetchSizes = (
  conn: ImapConnection,
  uids: readonly number[],
  commandTimeout: Duration.Duration
) =>
  Effect.gen(function* readMessageSizes() {
    const response = yield* conn.sendCommand(
      [textPart(`UID FETCH ${uids.join(",")} (UID RFC822.SIZE)`)],
      commandTimeout,
      SIZE_FETCH_COMMAND_BUDGET
    );

    if (response.status !== "OK") {
      return yield* new SendFailed({
        detail: formatFailureDetail(
          response.text,
          "Couldn't read message sizes from the IMAP mailbox."
        ),
        reason: "failed",
      });
    }

    const sizes = new Map<number, number>();

    for (const segments of response.untagged) {
      if (!UNTAGGED_FETCH.test(firstLineText(segments))) {
        continue;
      }

      const line = joinedLineText(segments);
      const uidText = FETCH_UID.exec(line)?.groups?.uid;
      const sizeText = FETCH_SIZE.exec(line)?.groups?.size;

      if (uidText === undefined || sizeText === undefined) {
        continue;
      }

      const uid = Number(uidText);
      const size = Number(sizeText);

      if (Number.isSafeInteger(uid) && Number.isSafeInteger(size)) {
        sizes.set(uid, size);
      }
    }

    return sizes;
  });

const extractBodyLiteral = (segments: readonly ImapSegment[]) => {
  for (let i = 0; i < segments.length - 1; i += 1) {
    const current = segments[i];
    const next = segments[i + 1];

    if (
      current?.kind === "line" &&
      next?.kind === "literal" &&
      BODY_LITERAL_SUFFIX.test(current.text)
    ) {
      return next.bytes;
    }
  }

  return null;
};

const fetchBodies = (
  conn: ImapConnection,
  uids: readonly number[],
  maxMessageBytes: number,
  commandTimeout: Duration.Duration
) =>
  Effect.gen(function* readMessageBodies() {
    const response = yield* conn.sendCommand(
      [
        textPart(
          `UID FETCH ${uids.join(",")} (UID BODY.PEEK[]<0.${maxMessageBytes}>)`
        ),
      ],
      commandTimeout,
      bodyFetchBudget(maxMessageBytes, uids.length)
    );

    if (response.status !== "OK") {
      return yield* new SendFailed({
        detail: formatFailureDetail(
          response.text,
          "Couldn't fetch messages from the IMAP mailbox."
        ),
        reason: "failed",
      });
    }

    const bodies = new Map<number, Uint8Array>();

    for (const segments of response.untagged) {
      if (!UNTAGGED_FETCH.test(firstLineText(segments))) {
        continue;
      }

      const uidText = FETCH_UID.exec(joinedLineText(segments))?.groups?.uid;

      if (uidText === undefined) {
        continue;
      }

      const uid = Number(uidText);
      const body = extractBodyLiteral(segments);

      if (Number.isSafeInteger(uid) && body !== null) {
        bodies.set(uid, body);
      }
    }

    return bodies;
  });

const safeLogout = (conn: ImapConnection) =>
  conn
    .sendCommand([textPart("LOGOUT")], LOGOUT_TIMEOUT)
    .pipe(Effect.ignore, Effect.ensuring(Effect.sync(() => conn.destroy())));

const connectAndExamine = (
  address: NetAddress.InetAddress,
  settings: ImapConnectionSettings,
  options: ImapClientOptions,
  maxLiteralBytes: number
) =>
  Effect.gen(function* openAndExamine() {
    const greetingTimeout = options.greetingTimeout ?? DEFAULT_GREETING_TIMEOUT;
    const commandTimeout = options.commandTimeout ?? DEFAULT_COMMAND_TIMEOUT;
    const tlsOptions = buildTlsOptions(settings.host, options);

    const socket = yield* openSocket(
      NetAddress.formatIp(address.address),
      address.port,
      settings.security,
      tlsOptions,
      greetingTimeout
    );

    const conn = createImapConnection(socket, maxLiteralBytes);

    return yield* Effect.gen(function* negotiate() {
      const greetingCaps = yield* readGreeting(conn, greetingTimeout);

      let capabilities = yield* fetchCapabilities(
        conn,
        commandTimeout,
        greetingCaps
      );

      if (settings.security === "starttls") {
        if (!capabilities.has("STARTTLS")) {
          return yield* new SendFailed({
            detail: "The IMAP server doesn't offer STARTTLS.",
            reason: "tls",
          });
        }

        const starttlsResponse = yield* conn.sendCommand(
          [textPart("STARTTLS")],
          commandTimeout
        );

        if (starttlsResponse.status !== "OK") {
          return yield* new SendFailed({
            detail: formatFailureDetail(
              starttlsResponse.text,
              "The IMAP server refused STARTTLS."
            ),
            reason: "tls",
          });
        }

        yield* conn.upgradeToTls(tlsOptions, greetingTimeout);
        capabilities = yield* fetchCapabilities(
          conn,
          commandTimeout,
          new Set()
        );
      }

      yield* authenticate(
        conn,
        settings.credentials,
        capabilities,
        commandTimeout
      );

      const status = yield* examineFolder(
        conn,
        settings.folder,
        commandTimeout
      );

      return { commandTimeout, conn, status };
    }).pipe(
      Effect.onError(() => Effect.sync(() => conn.destroy())),
      Effect.onInterrupt(() => Effect.sync(() => conn.destroy()))
    );
  });

const buildBatchMessages = (
  batchUids: readonly number[],
  oversizedUids: ReadonlySet<number>,
  bodies: ReadonlyMap<number, Uint8Array>
) => {
  const messages: {
    readonly oversized: boolean;
    readonly raw: Uint8Array;
    readonly uid: number;
  }[] = [];

  for (const uid of batchUids) {
    if (oversizedUids.has(uid)) {
      messages.push({ oversized: true, raw: new Uint8Array(0), uid });
      continue;
    }

    const raw = bodies.get(uid);

    if (raw !== undefined) {
      messages.push({ oversized: false, raw, uid });
    }
  }

  return messages;
};

const takeNextFetchPlan = (
  batchUids: readonly number[],
  startIndex: number,
  sizes: ReadonlyMap<number, number>,
  maxMessageBytes: number,
  fetchedBodyBytes: number
) => {
  const chunkFetchUids: number[] = [];
  const oversizedUids: number[] = [];
  let plannedBytes = fetchedBodyBytes;
  let index = startIndex;
  let stoppedForBudget = false;

  while (
    index < batchUids.length &&
    chunkFetchUids.length < FETCH_BODY_CHUNK_SIZE
  ) {
    const uid = batchUids[index];

    if (uid === undefined) {
      index += 1;
      continue;
    }

    const size = sizes.get(uid);

    if (size === undefined) {
      index += 1;
      continue;
    }

    if (size > maxMessageBytes) {
      oversizedUids.push(uid);
      index += 1;
      continue;
    }

    const hasFetchedBody = fetchedBodyBytes > 0 || chunkFetchUids.length > 0;

    if (hasFetchedBody && plannedBytes + size > MAX_BATCH_BODY_BYTES) {
      stoppedForBudget = true;
      break;
    }

    chunkFetchUids.push(uid);
    plannedBytes += size;
    index += 1;
  }

  return {
    chunkFetchUids,
    nextIndex: index,
    oversizedUids,
    stoppedForBudget,
  };
};

const fetchBatchInChunks = (
  conn: ImapConnection,
  batchUids: readonly number[],
  sizes: ReadonlyMap<number, number>,
  maxMessageBytes: number,
  commandTimeout: Duration.Duration
) =>
  Effect.gen(function* readChunks() {
    const bodies = new Map<number, Uint8Array>();
    const oversizedUids = new Set<number>();
    let fetchedBodyBytes = 0;
    let index = 0;
    let stoppedForBudget = false;

    while (index < batchUids.length) {
      const plan = takeNextFetchPlan(
        batchUids,
        index,
        sizes,
        maxMessageBytes,
        fetchedBodyBytes
      );

      for (const uid of plan.oversizedUids) {
        oversizedUids.add(uid);
      }

      if (plan.chunkFetchUids.length > 0) {
        const chunkBodies = yield* fetchBodies(
          conn,
          plan.chunkFetchUids,
          maxMessageBytes,
          commandTimeout
        );

        for (const [uid, bytes] of chunkBodies) {
          bodies.set(uid, bytes);
          fetchedBodyBytes += bytes.byteLength;
        }
      }

      index = plan.nextIndex;

      if (plan.stoppedForBudget) {
        stoppedForBudget = true;
        break;
      }
    }

    const includedUids = batchUids.slice(0, index);
    const messages = buildBatchMessages(includedUids, oversizedUids, bodies);

    return { includedUids, messages, stoppedForBudget };
  });

/**
 * Zero-dependency, Bun 1.5 AOT-safe read-only IMAP client for polling RFC 3464
 * DSN bounces and RFC 5965 ARF complaints (ADR 0029, ADR 0030).
 *
 * Every host is checked by `OutboundGuard`, and connections go strictly to the
 * checked IP with explicit SNI and TLS 1.2 minimum (ADR 0010). Folders are
 * always opened with `EXAMINE` and messages fetched with bounded `BODY.PEEK`.
 */
export const imapClientLayer = (options: ImapClientOptions = {}) => {
  const totalTimeout = options.totalTimeout ?? DEFAULT_TOTAL_TIMEOUT;

  const totalTimeoutSeconds = Math.max(
    1,
    Math.ceil(Duration.toSeconds(totalTimeout))
  );

  return Layer.effect(
    ImapClient,
    Effect.gen(function* imapClient() {
      const guard = yield* OutboundGuard;

      const withSession = <A>(
        settings: ImapConnectionSettings,
        maxLiteralBytes: number,
        run: (session: {
          readonly commandTimeout: Duration.Duration;
          readonly conn: ImapConnection;
          readonly status: {
            readonly messageCount: number;
            readonly uidNext: number;
            readonly uidValidity: number;
          };
        }) => Effect.Effect<A, SendFailed>,
        timeoutMessage: string
      ) =>
        Effect.gen(function* runSession() {
          const address = yield* guard
            .check(settings.host, settings.port)
            .pipe(Effect.mapError(mapOutboundError));

          return yield* Effect.acquireUseRelease(
            connectAndExamine(address, settings, options, maxLiteralBytes),
            run,
            (session) => safeLogout(session.conn)
          );
        }).pipe(
          Effect.timeoutOrElse({
            duration: totalTimeout,
            orElse: () =>
              Effect.fail(
                new SendFailed({
                  detail: timeoutMessage,
                  reason: "unreachable",
                })
              ),
          })
        );

      return {
        fetchNew: (input) =>
          Effect.gen(function* fetchNew() {
            const now = yield* DateTime.now;
            const yesterday = DateTime.subtractDuration(now, Duration.days(1));

            const maxLiteralBytes =
              input.maxMessageBytes + LITERAL_HEADROOM_BYTES;

            return yield* withSession(
              input.settings,
              maxLiteralBytes,
              ({ commandTimeout, conn, status }) =>
                Effect.gen(function* runFetchNew() {
                  const candidateUids = yield* searchCandidateUids(
                    conn,
                    commandTimeout,
                    {
                      lastUid: input.lastUid,
                      serverUidValidity: status.uidValidity,
                      uidValidity: input.uidValidity,
                      yesterday,
                    }
                  );

                  const batchUids = candidateUids.slice(0, input.maxMessages);
                  const hasMore = candidateUids.length > input.maxMessages;

                  if (batchUids.length === 0) {
                    const highestSeenUid =
                      input.uidValidity === status.uidValidity
                        ? input.lastUid
                        : Math.max(0, status.uidNext - 1);

                    return {
                      hasMore: false,
                      highestSeenUid,
                      messages: [],
                      uidValidity: status.uidValidity,
                    };
                  }

                  const sizes = yield* fetchSizes(
                    conn,
                    batchUids,
                    commandTimeout
                  );

                  const { includedUids, messages, stoppedForBudget } =
                    yield* fetchBatchInChunks(
                      conn,
                      batchUids,
                      sizes,
                      input.maxMessageBytes,
                      commandTimeout
                    );

                  const highestSeenUid = stoppedForBudget
                    ? (messages.at(-1)?.uid ??
                      includedUids.at(-1) ??
                      Math.max(0, input.lastUid))
                    : (includedUids.at(-1) ?? Math.max(0, input.lastUid));

                  return {
                    hasMore: hasMore || stoppedForBudget,
                    highestSeenUid,
                    messages,
                    uidValidity: status.uidValidity,
                  };
                }),
              `The IMAP mailbox poll took longer than ${totalTimeoutSeconds} seconds.`
            );
          }),

        inspect: (settings) =>
          withSession(
            settings,
            DEFAULT_INSPECT_MAX_LITERAL_BYTES,
            ({ status }) => Effect.succeed(status),
            `The IMAP server didn't answer within ${totalTimeoutSeconds} seconds.`
          ),
      };
    })
  );
};
