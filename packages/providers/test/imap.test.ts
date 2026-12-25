import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo, Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer as createTlsServer, TLSSocket } from "node:tls";
import type { TLSSocketOptions } from "node:tls";

import { assert, describe, it } from "@effect/vitest";
import type { ImapConnectionSettings, ImapFetchInput } from "@repo/core";
import { ImapClient, outboundGuardLayer } from "@repo/core";
import { Duration, Effect, Layer, Redacted } from "effect";
import { AddressResolver, Dns } from "effect/net";

import { imapClientLayer } from "../src/imap.ts";

const CERT_HOST = "imap.test";

const OTHER_HOST = "wrong.test";

const LOCAL_HOST = "local-imap.test";

const BLOCKED_HOST = "metadata.test";

const makeTestCertificate = () => {
  const directory = mkdtempSync(path.join(tmpdir(), "imap-tls-"));
  const certificate = path.join(directory, "cert.pem");
  const key = path.join(directory, "key.pem");

  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-days",
        "1",
        "-subj",
        `/CN=${CERT_HOST}`,
        "-addext",
        `subjectAltName=DNS:${CERT_HOST}`,
        "-keyout",
        key,
        "-out",
        certificate,
      ],
      { stdio: "ignore" }
    );

    return {
      certificate: readFileSync(certificate, "utf-8"),
      key: readFileSync(key, "utf-8"),
    };
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
};

const TEST_CERT = makeTestCertificate();

interface FakeMessage {
  readonly uid: number;
  readonly raw: Uint8Array;
  readonly size?: number;
}

interface FakeImapServerOptions {
  readonly mode: "none" | "tls" | "starttls";
  readonly advertiseStarttls?: boolean;
  readonly preAuthCaps?: readonly string[];
  readonly postAuthCaps?: readonly string[];
  readonly username?: string;
  readonly password?: string;
  readonly uidValidity?: number;
  readonly uidNext?: number;
  readonly messages?: readonly FakeMessage[];
  readonly acceptAnyLogin?: boolean;
  readonly searchReturnsMaxEvenIfBelow?: boolean;
  readonly rejectLoginText?: string;
  readonly interleaveFetchUntagged?: readonly string[];
}

interface ParsedCommand {
  readonly tag: string;
  readonly line: string;
  readonly literals: readonly Uint8Array[];
}

const LITERAL_TAIL = /\{(?<size>\d+)\}$/u;

const FETCH_RANGE_PATTERN = /BODY\.PEEK\[\]<(?<offset>\d+)\.(?<length>\d+)>/iu;

const makeLineReader = (initialSocket: Socket) => {
  let socket: Socket = initialSocket;
  let buffer = Buffer.alloc(0);
  let closed = false;
  let wake: (() => void) | undefined;

  const notify = () => {
    const fn = wake;
    wake = undefined;
    fn?.();
  };

  const onData = (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    notify();
  };

  const onClose = () => {
    closed = true;
    notify();
  };

  const attach = (target: Socket) => {
    target.on("data", onData);
    target.on("close", onClose);
    target.on("end", onClose);
    target.on("error", onClose);
  };

  const detach = (target: Socket) => {
    target.removeListener("data", onData);
    target.removeListener("close", onClose);
    target.removeListener("end", onClose);
    target.removeListener("error", onClose);
  };

  attach(socket);

  const wait = () =>
    Effect.runPromise(
      Effect.callback<true>((resume) => {
        wake = () => resume(Effect.succeed(true));

        return Effect.sync(() => {
          wake = undefined;
        });
      })
    );

  const readLine = async () => {
    const idx = buffer.indexOf("\r\n");

    if (idx !== -1) {
      const line = buffer.subarray(0, idx).toString("latin1");
      buffer = buffer.subarray(idx + 2);

      return line;
    }

    if (closed) {
      return null;
    }

    await wait();

    return readLine();
  };

  const readExact = async (count: number) => {
    if (buffer.length >= count) {
      const out = new Uint8Array(buffer.subarray(0, count));
      buffer = buffer.subarray(count);

      return out;
    }

    if (closed) {
      return null;
    }

    await wait();

    return readExact(count);
  };

  const readCommand = () => {
    const literals: Uint8Array[] = [];
    const parts: string[] = [];

    const step = async () => {
      const line = await readLine();

      if (line === null) {
        return null;
      }

      parts.push(line);
      const sizeText = LITERAL_TAIL.exec(line)?.groups?.size;

      if (sizeText === undefined) {
        const combined = parts.join("");
        const space = combined.indexOf(" ");

        return {
          line: space === -1 ? "" : combined.slice(space + 1),
          literals,
          tag: space === -1 ? "" : combined.slice(0, space),
        } satisfies ParsedCommand;
      }

      socket.write("+ Ready for literal data\r\n");
      const data = await readExact(Number(sizeText));

      if (data === null) {
        return null;
      }

      literals.push(data);

      return step();
    };

    return step();
  };

  const swapSocket = (next: Socket) => {
    detach(socket);
    socket = next;
    buffer = Buffer.alloc(0);
    closed = false;
    attach(next);
  };

  return {
    getSocket: () => socket,
    readCommand,
    readLine,
    swapSocket,
  };
};

const unquote = (value: string) =>
  value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;

const maxUidOf = (messages: readonly FakeMessage[]) => {
  let max = 0;

  for (const msg of messages) {
    if (msg.uid > max) {
      max = msg.uid;
    }
  }

  return max;
};

const parseUidList = (spec: string, messages: readonly FakeMessage[]) => {
  if (spec.includes(":")) {
    const [startRaw = "1", endRaw = "*"] = spec.split(":");
    const start = Number(startRaw);
    const maxUid = maxUidOf(messages);
    const end = endRaw === "*" ? maxUid : Number(endRaw);
    const matched: number[] = [];

    for (const msg of messages) {
      if (msg.uid >= start && msg.uid <= end) {
        matched.push(msg.uid);
      }
    }

    if (matched.length === 0 && endRaw === "*" && maxUid > 0) {
      return [maxUid];
    }

    return matched;
  }

  const wanted = new Set(spec.split(",").map(Number));
  const matched: number[] = [];

  for (const msg of messages) {
    if (wanted.has(msg.uid)) {
      matched.push(msg.uid);
    }
  }

  return matched;
};

const parseFetchRange = (clause: string) => {
  const groups = FETCH_RANGE_PATTERN.exec(clause)?.groups;

  if (groups?.offset === undefined || groups.length === undefined) {
    return null;
  }

  return {
    length: Number(groups.length),
    offset: Number(groups.offset),
  };
};

interface FakeSessionState {
  readonly commands: string[];
  readonly expectedPass: string;
  readonly expectedUser: string;
  readonly messages: readonly FakeMessage[];
  readonly options: FakeImapServerOptions;
  readonly reader: ReturnType<typeof makeLineReader>;
  readonly uidNext: number;
  readonly uidValidity: number;
  authenticated: boolean;
  upgraded: boolean;
}

const writeToFakeSocket = (
  state: FakeSessionState,
  data: string | Uint8Array
) => {
  const target = state.reader.getSocket();

  if (!target.destroyed) {
    target.write(data);
  }
};

const currentFakeCaps = (state: FakeSessionState) => {
  const base = state.upgraded
    ? [...(state.options.postAuthCaps ?? ["IMAP4rev1", "UIDPLUS"])]
    : [...(state.options.preAuthCaps ?? ["IMAP4rev1", "UIDPLUS"])];

  if (
    state.options.mode === "starttls" &&
    !state.upgraded &&
    (state.options.advertiseStarttls ?? true)
  ) {
    base.push("STARTTLS");
  }

  return base;
};

const handleLoginCommand = (state: FakeSessionState, cmd: ParsedCommand) => {
  const argsPart = cmd.line.slice("LOGIN ".length);
  const decoder = new TextDecoder("utf-8");

  let user: string;
  let pass: string;

  if (cmd.literals.length === 2) {
    user = decoder.decode(cmd.literals[0]);
    pass = decoder.decode(cmd.literals[1]);
  } else {
    const tokens = argsPart.trim().split(" ");
    user = unquote(tokens[0] ?? "");
    pass = unquote(tokens[1] ?? "");
  }

  if (
    state.options.acceptAnyLogin ||
    (user === state.expectedUser && pass === state.expectedPass)
  ) {
    state.authenticated = true;
    writeToFakeSocket(state, `${cmd.tag} OK LOGIN completed\r\n`);

    return;
  }

  writeToFakeSocket(
    state,
    `${cmd.tag} NO ${state.options.rejectLoginText ?? "Authentication failed"}\r\n`
  );
};

const handleFetchCommand = (state: FakeSessionState, cmd: ParsedCommand) => {
  const body = cmd.line.slice("UID FETCH ".length);
  const space = body.indexOf(" ");
  const uidSpec = space === -1 ? body : body.slice(0, space);
  const clause = space === -1 ? "" : body.slice(space + 1);
  const uids = parseUidList(uidSpec, state.messages);
  const byUid = new Map(state.messages.map((msg) => [msg.uid, msg]));

  for (const uid of uids) {
    const msg = byUid.get(uid);

    if (msg === undefined) {
      continue;
    }

    if (state.options.interleaveFetchUntagged !== undefined) {
      for (const line of state.options.interleaveFetchUntagged) {
        writeToFakeSocket(state, `${line}\r\n`);
      }
    }

    if (clause.toUpperCase().includes("RFC822.SIZE")) {
      const size = msg.size ?? msg.raw.byteLength;
      writeToFakeSocket(
        state,
        `* ${uid} FETCH (UID ${uid} RFC822.SIZE ${size})\r\n`
      );
      continue;
    }

    const range = parseFetchRange(clause);

    if (range !== null) {
      const slice = msg.raw.subarray(range.offset, range.offset + range.length);

      writeToFakeSocket(
        state,
        `* ${uid} FETCH (UID ${uid} BODY[]<${range.offset}> {${slice.byteLength}}\r\n`
      );
      writeToFakeSocket(state, slice);
      writeToFakeSocket(state, ")\r\n");
    }
  }

  writeToFakeSocket(state, `${cmd.tag} OK UID FETCH completed\r\n`);
};

const handleSearchCommand = (
  state: FakeSessionState,
  cmd: ParsedCommand,
  upper: string
) => {
  let uids: readonly number[];

  if (upper.startsWith("UID SEARCH UID ")) {
    const spec = cmd.line.slice("UID SEARCH UID ".length).trim();

    uids =
      state.options.searchReturnsMaxEvenIfBelow === false
        ? parseUidList(spec, state.messages).filter(
            (uid) => uid >= Number(spec.split(":")[0] ?? "1")
          )
        : parseUidList(spec, state.messages);
  } else {
    uids = state.messages.map((msg) => msg.uid);
  }

  writeToFakeSocket(
    state,
    uids.length === 0 ? "* SEARCH\r\n" : `* SEARCH ${uids.join(" ")}\r\n`
  );
  writeToFakeSocket(state, `${cmd.tag} OK UID SEARCH completed\r\n`);
};

const handleStarttlsCommand = async (
  state: FakeSessionState,
  cmd: ParsedCommand
) => {
  if (state.options.mode !== "starttls" || state.upgraded) {
    writeToFakeSocket(state, `${cmd.tag} BAD STARTTLS unavailable\r\n`);

    return;
  }

  writeToFakeSocket(state, `${cmd.tag} OK Begin TLS negotiation now\r\n`);

  const tlsOptions: TLSSocketOptions = {
    cert: TEST_CERT.certificate,
    isServer: true,
    key: TEST_CERT.key,
  };

  const tlsSocket = new TLSSocket(state.reader.getSocket(), tlsOptions);
  await once(tlsSocket, "secure");
  state.upgraded = true;
  state.reader.swapSocket(tlsSocket);
};

const handleAuthPlainCommand = async (
  state: FakeSessionState,
  cmd: ParsedCommand
) => {
  writeToFakeSocket(state, "+ \r\n");
  const line = await state.reader.readLine();

  if (line === null) {
    return false;
  }

  const decoded = Buffer.from(line.trim(), "base64").toString("utf-8");
  const [, user = "", pass = ""] = decoded.split("\u0000");

  if (user === state.expectedUser && pass === state.expectedPass) {
    state.authenticated = true;
    writeToFakeSocket(state, `${cmd.tag} OK AUTHENTICATE completed\r\n`);
  } else {
    writeToFakeSocket(state, `${cmd.tag} NO AUTHENTICATE failed\r\n`);
  }

  return true;
};

const dispatchFakeCommand = async (
  state: FakeSessionState,
  cmd: ParsedCommand
) => {
  state.commands.push(cmd.line);
  const upper = cmd.line.toUpperCase();

  if (upper === "CAPABILITY") {
    writeToFakeSocket(
      state,
      `* CAPABILITY ${currentFakeCaps(state).join(" ")}\r\n`
    );
    writeToFakeSocket(state, `${cmd.tag} OK CAPABILITY completed\r\n`);

    return true;
  }

  if (upper === "STARTTLS") {
    await handleStarttlsCommand(state, cmd);

    return true;
  }

  if (upper.startsWith("LOGIN ")) {
    handleLoginCommand(state, cmd);

    return true;
  }

  if (upper === "AUTHENTICATE PLAIN") {
    return handleAuthPlainCommand(state, cmd);
  }

  if (upper.startsWith("EXAMINE ")) {
    if (!state.authenticated) {
      writeToFakeSocket(state, `${cmd.tag} NO Not authenticated\r\n`);

      return true;
    }

    writeToFakeSocket(state, `* ${state.messages.length} EXISTS\r\n`);
    writeToFakeSocket(
      state,
      `* OK [UIDVALIDITY ${state.uidValidity}] UIDs valid\r\n`
    );
    writeToFakeSocket(
      state,
      `* OK [UIDNEXT ${state.uidNext}] Predicted next UID\r\n`
    );
    writeToFakeSocket(state, `${cmd.tag} OK [READ-ONLY] EXAMINE completed\r\n`);

    return true;
  }

  if (
    upper.startsWith("UID SEARCH UID ") ||
    upper.startsWith("UID SEARCH SINCE ")
  ) {
    handleSearchCommand(state, cmd, upper);

    return true;
  }

  if (upper.startsWith("UID FETCH ")) {
    handleFetchCommand(state, cmd);

    return true;
  }

  if (upper === "LOGOUT") {
    writeToFakeSocket(state, "* BYE Logging out\r\n");
    writeToFakeSocket(state, `${cmd.tag} OK LOGOUT completed\r\n`);
    state.reader.getSocket().end();

    return false;
  }

  writeToFakeSocket(state, `${cmd.tag} BAD Unknown command\r\n`);

  return true;
};

const runFakeSessionLoop = async (state: FakeSessionState) => {
  const cmd = await state.reader.readCommand();

  if (cmd === null) {
    return true;
  }

  const keepGoing = await dispatchFakeCommand(state, cmd);

  if (keepGoing) {
    await runFakeSessionLoop(state);
  }

  return true;
};

const handleFakeImapSession = async (
  initialSocket: Socket,
  options: FakeImapServerOptions,
  commands: string[]
) => {
  const messages = options.messages ?? [];

  const state: FakeSessionState = {
    authenticated: false,
    commands,
    expectedPass: options.password ?? "secret-pass",
    expectedUser: options.username ?? "bounces@example.com",
    messages,
    options,
    reader: makeLineReader(initialSocket),
    uidNext: options.uidNext ?? maxUidOf(messages) + 1,
    uidValidity: options.uidValidity ?? 100,
    upgraded: options.mode === "tls",
  };

  writeToFakeSocket(state, "* OK Fake IMAP ready\r\n");
  await runFakeSessionLoop(state);
};

const startFakeImapServer = (options: FakeImapServerOptions) => {
  const commands: string[] = [];

  return Effect.acquireRelease(
    Effect.promise(async () => {
      const server =
        options.mode === "tls"
          ? createTlsServer(
              {
                cert: TEST_CERT.certificate,
                key: TEST_CERT.key,
              },
              (socket) => {
                void handleFakeImapSession(socket, options, commands);
              }
            )
          : createServer((socket) => {
              void handleFakeImapSession(socket, options, commands);
            });

      server.listen(0, "127.0.0.1");
      await once(server, "listening");

      return server;
    }),
    (server) => Effect.sync(() => server.close())
  ).pipe(
    Effect.map((server) => ({
      commands,
      // SAFETY: a server listening on a TCP address reports it as an AddressInfo.
      port: (server.address() as AddressInfo).port,
    }))
  );
};

const startRawServer = (onConnection: (socket: Socket) => void) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const server = createServer(onConnection).listen(0, "127.0.0.1");
      await once(server, "listening");

      return server;
    }),
    (server) => Effect.sync(() => server.close())
  ).pipe(
    // SAFETY: a server listening on a TCP address reports it as an AddressInfo.
    Effect.map((server) => (server.address() as AddressInfo).port)
  );

const makeTestLayer = (options?: {
  readonly blockPrivateNetworks?: boolean;
  readonly greetingTimeout?: Duration.Duration;
  readonly commandTimeout?: Duration.Duration;
  readonly totalTimeout?: Duration.Duration;
}) =>
  imapClientLayer({
    commandTimeout: options?.commandTimeout ?? Duration.seconds(5),
    greetingTimeout: options?.greetingTimeout ?? Duration.seconds(5),
    totalTimeout: options?.totalTimeout ?? Duration.seconds(10),
    trustedCertificates: TEST_CERT.certificate,
  }).pipe(
    Layer.provide(
      outboundGuardLayer({
        blockPrivateNetworks: options?.blockPrivateNetworks ?? false,
      })
    ),
    Layer.provide(AddressResolver.layer()),
    Layer.provide(
      Dns.layerStatic({
        hosts: {
          [BLOCKED_HOST]: ["169.254.169.254"],
          [CERT_HOST]: ["127.0.0.1"],
          [LOCAL_HOST]: ["127.0.0.1"],
          [OTHER_HOST]: ["127.0.0.1"],
        },
      }).pipe(Layer.orDie)
    )
  );

const settingsFor = (
  port: number,
  security: ImapConnectionSettings["security"],
  overrides?: Partial<ImapConnectionSettings>
) =>
  ({
    credentials: {
      password: Redacted.make("secret-pass"),
      username: Redacted.make("bounces@example.com"),
    },
    folder: "INBOX",
    host: security === "none" ? LOCAL_HOST : CERT_HOST,
    port,
    security,
    ...overrides,
  }) satisfies ImapConnectionSettings;

const inspectWith = (
  settings: ImapConnectionSettings,
  options?: Parameters<typeof makeTestLayer>[0]
) =>
  Effect.gen(function* runInspect() {
    const client = yield* ImapClient;

    return yield* client.inspect(settings);
  }).pipe(Effect.provide(makeTestLayer(options)));

const fetchNewWith = (
  input: ImapFetchInput,
  options?: Parameters<typeof makeTestLayer>[0]
) =>
  Effect.gen(function* runFetch() {
    const client = yield* ImapClient;

    return yield* client.fetchNew(input);
  }).pipe(Effect.provide(makeTestLayer(options)));

describe("IMAP client", () => {
  it.effect(
    "inspects a mailbox over plain TCP, implicit TLS, and STARTTLS",
    () =>
      Effect.scoped(
        Effect.gen(function* inspectModes() {
          const sampleRaw = new TextEncoder().encode("Subject: test\r\n\r\nhi");

          const plain = yield* startFakeImapServer({
            messages: [{ raw: sampleRaw, uid: 10 }],
            mode: "none",
            uidNext: 11,
            uidValidity: 42,
          });

          const tls = yield* startFakeImapServer({
            messages: [
              { raw: sampleRaw, uid: 1 },
              { raw: sampleRaw, uid: 2 },
            ],
            mode: "tls",
            uidNext: 3,
            uidValidity: 77,
          });

          const starttls = yield* startFakeImapServer({
            messages: [{ raw: sampleRaw, uid: 5 }],
            mode: "starttls",
            uidNext: 6,
            uidValidity: 99,
          });

          assert.deepStrictEqual(
            yield* inspectWith(settingsFor(plain.port, "none")),
            {
              messageCount: 1,
              uidNext: 11,
              uidValidity: 42,
            }
          );

          assert.deepStrictEqual(
            yield* inspectWith(settingsFor(tls.port, "tls")),
            {
              messageCount: 2,
              uidNext: 3,
              uidValidity: 77,
            }
          );

          assert.deepStrictEqual(
            yield* inspectWith(settingsFor(starttls.port, "starttls")),
            {
              messageCount: 1,
              uidNext: 6,
              uidValidity: 99,
            }
          );

          const starttlsIndex = starttls.commands.indexOf("STARTTLS");
          assert.isAtLeast(starttlsIndex, 0);
          assert.strictEqual(
            starttls.commands[starttlsIndex + 1],
            "CAPABILITY"
          );
        })
      )
  );

  it.effect(
    "refuses STARTTLS when the server doesn't advertise it without falling back to cleartext",
    () =>
      Effect.scoped(
        Effect.gen(function* starttlsRefused() {
          const server = yield* startFakeImapServer({
            advertiseStarttls: false,
            mode: "starttls",
          });

          const error = yield* inspectWith(
            settingsFor(server.port, "starttls")
          ).pipe(Effect.flip);

          assert.strictEqual(error.reason, "tls");
          assert.isFalse(
            server.commands.some((cmd) => cmd.toUpperCase().startsWith("LOGIN"))
          );
        })
      )
  );

  it.effect(
    "checks TLS certificates against the host name rather than the checked IP",
    () =>
      Effect.scoped(
        Effect.gen(function* wrongCertHost() {
          const server = yield* startFakeImapServer({ mode: "tls" });

          const error = yield* inspectWith(
            settingsFor(server.port, "tls", { host: OTHER_HOST })
          ).pipe(Effect.flip);

          assert.strictEqual(error.reason, "tls");
        })
      )
  );

  it.effect(
    "maps rejected credentials to auth and authenticates with AUTH=PLAIN when LOGINDISABLED",
    () =>
      Effect.scoped(
        Effect.gen(function* authCases() {
          const rejectServer = yield* startFakeImapServer({
            mode: "none",
            password: "different-password",
            rejectLoginText: "Bad password secret-pass",
          });

          const authError = yield* inspectWith(
            settingsFor(rejectServer.port, "none")
          ).pipe(Effect.flip);

          assert.strictEqual(authError.reason, "auth");
          assert.notInclude(authError.detail, "secret-pass");

          const plainAuthServer = yield* startFakeImapServer({
            mode: "tls",
            postAuthCaps: ["IMAP4rev1", "LOGINDISABLED", "AUTH=PLAIN"],
            preAuthCaps: ["IMAP4rev1", "LOGINDISABLED", "AUTH=PLAIN"],
            uidNext: 2,
            uidValidity: 12,
          });

          assert.deepStrictEqual(
            yield* inspectWith(settingsFor(plainAuthServer.port, "tls")),
            {
              messageCount: 0,
              uidNext: 2,
              uidValidity: 12,
            }
          );

          assert.isTrue(
            plainAuthServer.commands.includes("AUTHENTICATE PLAIN")
          );
        })
      )
  );

  it.effect(
    "sends special-character credentials as RFC 3501 synchronizing literals",
    () =>
      Effect.scoped(
        Effect.gen(function* literalCredentials() {
          const specialUser = 'bounce"user\\test';
          const specialPass = 'p@"ss\\word café';

          const server = yield* startFakeImapServer({
            mode: "none",
            password: specialPass,
            uidNext: 1,
            uidValidity: 55,
            username: specialUser,
          });

          const status = yield* inspectWith(
            settingsFor(server.port, "none", {
              credentials: {
                password: Redacted.make(specialPass),
                username: Redacted.make(specialUser),
              },
            })
          );

          assert.strictEqual(status.uidValidity, 55);
        })
      )
  );

  it.live(
    "sanitizes non-IMAP banners, enforces SSRF blocking, host lookup errors, and greeting timeouts",
    () =>
      Effect.scoped(
        Effect.gen(function* transportErrors() {
          const sshPort = yield* startRawServer((socket) => {
            socket.end("SSH-2.0-OpenSSH_9.6 internal-host\r\n");
          });

          const bannerError = yield* inspectWith(
            settingsFor(sshPort, "none")
          ).pipe(Effect.flip);

          assert.strictEqual(bannerError.reason, "unreachable");
          assert.notInclude(bannerError.detail, "OpenSSH");
          assert.notInclude(bannerError.detail, "internal-host");

          const blockedError = yield* inspectWith(
            settingsFor(sshPort, "none", { host: BLOCKED_HOST }),
            { blockPrivateNetworks: true }
          ).pipe(Effect.flip);

          assert.strictEqual(blockedError.reason, "blocked");

          const missingHostError = yield* inspectWith(
            settingsFor(sshPort, "none", { host: "nowhere.invalid" })
          ).pipe(Effect.flip);

          assert.strictEqual(missingHostError.reason, "host-not-found");

          const silentPort = yield* startRawServer(() => {});

          const timeoutError = yield* inspectWith(
            settingsFor(silentPort, "none"),
            { greetingTimeout: Duration.millis(120) }
          ).pipe(Effect.flip);

          assert.strictEqual(timeoutError.reason, "unreachable");
        })
      )
  );

  it.effect(
    "fetches incremental binary DSN/ARF literals read-only, filters N:* boundary UIDs, skips oversized messages, chunks batches, and recovers UIDVALIDITY resets",
    () =>
      Effect.scoped(
        Effect.gen(function* fetchNewBehavior() {
          const dsnBytes = new Uint8Array([
            ...new TextEncoder().encode(
              "Content-Type: multipart/report\r\n\r\nUID 999 inside body\r\n"
            ),
            0x00,
            0xff,
            0x0d,
            0x0a,
          ]);

          const arfBytes = new TextEncoder().encode(
            "Content-Type: message/feedback-report\r\n\r\nFeedback-Type: abuse\r\n"
          );

          const server = yield* startFakeImapServer({
            messages: [
              { raw: dsnBytes, uid: 10 },
              { raw: arfBytes, uid: 12 },
              {
                raw: new Uint8Array([1, 2, 3]),
                size: 5000,
                uid: 15,
              },
              { raw: arfBytes, uid: 18 },
            ],
            mode: "none",
            uidNext: 19,
            uidValidity: 200,
          });

          const boundaryBatch = yield* fetchNewWith({
            lastUid: 18,
            maxMessageBytes: 1024,
            maxMessages: 10,
            settings: settingsFor(server.port, "none"),
            uidValidity: 200,
          });

          assert.deepStrictEqual(boundaryBatch, {
            hasMore: false,
            highestSeenUid: 18,
            messages: [],
            uidValidity: 200,
          });

          const chunk = yield* fetchNewWith({
            lastUid: 10,
            maxMessageBytes: 1024,
            maxMessages: 2,
            settings: settingsFor(server.port, "none"),
            uidValidity: 200,
          });

          assert.strictEqual(chunk.uidValidity, 200);
          assert.strictEqual(chunk.hasMore, true);
          assert.strictEqual(chunk.highestSeenUid, 15);
          assert.lengthOf(chunk.messages, 2);
          assert.deepStrictEqual(chunk.messages[0], {
            oversized: false,
            raw: arfBytes,
            uid: 12,
          });
          assert.deepStrictEqual(chunk.messages[1], {
            oversized: true,
            raw: new Uint8Array(0),
            uid: 15,
          });

          assert.isTrue(
            server.commands.some((cmd) => cmd.startsWith('EXAMINE "INBOX"'))
          );
          assert.isFalse(
            server.commands.some((cmd) =>
              /^(?:SELECT|STORE|EXPUNGE)\b/iu.test(cmd)
            )
          );
          assert.isFalse(
            server.commands.some(
              (cmd) => cmd.includes("BODY.PEEK") && cmd.includes("15")
            )
          );

          const resetBatch = yield* fetchNewWith({
            lastUid: 999,
            maxMessageBytes: 1024,
            maxMessages: 1,
            settings: settingsFor(server.port, "none"),
            uidValidity: 199,
          });

          assert.strictEqual(resetBatch.uidValidity, 200);
          assert.strictEqual(resetBatch.hasMore, true);
          assert.strictEqual(resetBatch.highestSeenUid, 10);
          assert.deepStrictEqual(resetBatch.messages[0]?.raw, dsnBytes);
          assert.isTrue(
            server.commands.some((cmd) =>
              /^UID SEARCH SINCE \d{2}-[A-Z][a-z]{2}-\d{4}$/u.test(cmd)
            )
          );
        })
      )
  );

  it.effect(
    "fails fast when a hostile server floods untagged lines or chained literals on CAPABILITY",
    () =>
      Effect.scoped(
        Effect.gen(function* hostileCapabilityResponses() {
          const padding = "x".repeat(128);

          const floodPort = yield* startRawServer((socket) => {
            const reader = makeLineReader(socket);
            let stopped = false;

            const stop = () => {
              stopped = true;
            };

            socket.on("close", stop);
            socket.on("error", stop);

            socket.write("* OK Fake IMAP ready\r\n");

            const respond = async () => {
              const cmd = await reader.readCommand();

              if (cmd === null || stopped) {
                return;
              }

              const flood = () => {
                for (let i = 0; i < 64; i += 1) {
                  if (stopped || socket.destroyed) {
                    return;
                  }

                  socket.write(`* OK ${padding}\r\n`);
                }

                if (!stopped && !socket.destroyed) {
                  setImmediate(flood);
                }
              };

              flood();
            };

            void respond();
          });

          const floodError = yield* inspectWith(
            settingsFor(floodPort, "none")
          ).pipe(Effect.flip);

          assert.strictEqual(floodError.reason, "unreachable");

          const literalChainPort = yield* startRawServer((socket) => {
            const reader = makeLineReader(socket);
            socket.write("* OK Fake IMAP ready\r\n");

            const respond = async () => {
              const cmd = await reader.readCommand();

              if (cmd === null) {
                return;
              }

              socket.write(
                "* OK {4}\r\nabcd {4}\r\nefgh {4}\r\nijkl {4}\r\nmnop {4}\r\nqrst\r\n"
              );
              socket.write(`${cmd.tag} OK CAPABILITY completed\r\n`);
            };

            void respond();
          });

          const literalError = yield* inspectWith(
            settingsFor(literalChainPort, "none")
          ).pipe(Effect.flip);

          assert.strictEqual(literalError.reason, "unreachable");
        })
      )
  );

  it.effect(
    "rejects pre-STARTTLS buffered data injected in the same TCP packet (CVE-2011-0411)",
    () =>
      Effect.scoped(
        Effect.gen(function* starttlsInjection() {
          const port = yield* startRawServer((socket) => {
            const reader = makeLineReader(socket);
            socket.write("* OK Fake IMAP ready\r\n");

            const loop = async () => {
              const cmd = await reader.readCommand();

              if (cmd === null) {
                return;
              }

              if (cmd.line.toUpperCase() === "CAPABILITY") {
                socket.write(
                  `* CAPABILITY IMAP4rev1 STARTTLS\r\n${cmd.tag} OK CAPABILITY completed\r\n`
                );
                await loop();

                return;
              }

              if (cmd.line.toUpperCase() === "STARTTLS") {
                socket.write(
                  `${cmd.tag} OK Begin TLS\r\n* CAPABILITY INJECTED\r\n`
                );
              }
            };

            void loop();
          });

          const error = yield* inspectWith(settingsFor(port, "starttls")).pipe(
            Effect.flip
          );

          assert.strictEqual(error.reason, "tls");
        })
      )
  );

  it.effect(
    "redacts the AUTHENTICATE PLAIN base64 token, username, and password when echoed on failure",
    () =>
      Effect.scoped(
        Effect.gen(function* redactPlainToken() {
          const expectedToken = Buffer.from(
            "\u0000bounces@example.com\u0000secret-pass",
            "utf-8"
          ).toString("base64");

          const port = yield* startRawServer((socket) => {
            const reader = makeLineReader(socket);
            socket.write(
              "* OK [CAPABILITY IMAP4rev1 LOGINDISABLED AUTH=PLAIN] ready\r\n"
            );

            const loop = async () => {
              const cmd = await reader.readCommand();

              if (cmd === null) {
                return;
              }

              if (cmd.line.toUpperCase() === "CAPABILITY") {
                socket.write(
                  `* CAPABILITY IMAP4rev1 LOGINDISABLED AUTH=PLAIN\r\n${cmd.tag} OK done\r\n`
                );
                await loop();

                return;
              }

              if (cmd.line.toUpperCase() === "AUTHENTICATE PLAIN") {
                socket.write("+ \r\n");
                const tokenLine = await reader.readLine();
                socket.write(
                  `${cmd.tag} NO Rejected token ${(tokenLine ?? "").trim()} for bounces@example.com / secret-pass\r\n`
                );
              }
            };

            void loop();
          });

          const error = yield* inspectWith(settingsFor(port, "none")).pipe(
            Effect.flip
          );

          assert.strictEqual(error.reason, "auth");
          assert.notInclude(error.detail, expectedToken);
          assert.notInclude(error.detail, "bounces@example.com");
          assert.notInclude(error.detail, "secret-pass");
        })
      )
  );

  it.effect(
    "handles high-bit unsigned 32-bit UID and UIDVALIDITY values above 2^31 - 1",
    () =>
      Effect.scoped(
        Effect.gen(function* highBitUids() {
          const raw = new TextEncoder().encode("Subject: high-bit\r\n\r\nok");

          const server = yield* startFakeImapServer({
            messages: [{ raw, uid: 3_000_000_005 }],
            mode: "none",
            uidNext: 3_000_000_006,
            uidValidity: 3_000_000_001,
          });

          const status = yield* inspectWith(settingsFor(server.port, "none"));

          assert.deepStrictEqual(status, {
            messageCount: 1,
            uidNext: 3_000_000_006,
            uidValidity: 3_000_000_001,
          });

          const batch = yield* fetchNewWith({
            lastUid: 3_000_000_004,
            maxMessageBytes: 1024,
            maxMessages: 10,
            settings: settingsFor(server.port, "none"),
            uidValidity: 3_000_000_001,
          });

          assert.strictEqual(batch.uidValidity, 3_000_000_001);
          assert.strictEqual(batch.highestSeenUid, 3_000_000_005);
          assert.strictEqual(batch.hasMore, false);
          assert.deepStrictEqual(batch.messages, [
            { oversized: false, raw, uid: 3_000_000_005 },
          ]);
        })
      )
  );

  it.effect(
    "handles zero-byte {0} literals and interleaved EXISTS/EXPUNGE responses during UID FETCH",
    () =>
      Effect.scoped(
        Effect.gen(function* zeroLiteralAndInterleaved() {
          const nonEmpty = new TextEncoder().encode("Subject: ok\r\n\r\nhi");

          const server = yield* startFakeImapServer({
            interleaveFetchUntagged: ["* 5 EXISTS", "* 2 EXPUNGE"],
            messages: [
              { raw: new Uint8Array(0), uid: 1 },
              { raw: nonEmpty, uid: 2 },
            ],
            mode: "none",
            uidNext: 3,
            uidValidity: 300,
          });

          const batch = yield* fetchNewWith({
            lastUid: 0,
            maxMessageBytes: 1024,
            maxMessages: 10,
            settings: settingsFor(server.port, "none"),
            uidValidity: 300,
          });

          assert.strictEqual(batch.hasMore, false);
          assert.strictEqual(batch.highestSeenUid, 2);
          assert.deepStrictEqual(batch.messages, [
            { oversized: false, raw: new Uint8Array(0), uid: 1 },
            { oversized: false, raw: nonEmpty, uid: 2 },
          ]);
        })
      )
  );

  it.effect(
    "chunks body fetches across multiple UID FETCH commands and enforces the 16 MiB batch body budget",
    () =>
      Effect.scoped(
        Effect.gen(function* chunkedAndBudgetedFetch() {
          const messages: FakeMessage[] = [];

          for (let uid = 1; uid <= 12; uid += 1) {
            messages.push({
              raw: new TextEncoder().encode(`msg-${uid}`),
              uid,
            });
          }

          const chunkServer = yield* startFakeImapServer({
            messages,
            mode: "none",
            uidNext: 13,
            uidValidity: 400,
          });

          const chunked = yield* fetchNewWith({
            lastUid: 0,
            maxMessageBytes: 1024,
            maxMessages: 20,
            settings: settingsFor(chunkServer.port, "none"),
            uidValidity: 400,
          });

          assert.strictEqual(chunked.hasMore, false);
          assert.strictEqual(chunked.highestSeenUid, 12);
          assert.lengthOf(chunked.messages, 12);
          assert.deepStrictEqual(
            chunked.messages.map((msg) => msg.uid),
            [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
          );

          const bodyCommands = chunkServer.commands.filter((cmd) =>
            cmd.includes("BODY.PEEK")
          );

          assert.deepStrictEqual(bodyCommands, [
            "UID FETCH 1,2,3,4,5,6,7,8,9,10 (UID BODY.PEEK[]<0.1024>)",
            "UID FETCH 11,12 (UID BODY.PEEK[]<0.1024>)",
          ]);

          const tenMiB = 10 * 1024 * 1024;

          const budgetServer = yield* startFakeImapServer({
            messages: [
              { raw: new Uint8Array([1]), size: tenMiB, uid: 10 },
              { raw: new Uint8Array([2]), size: tenMiB, uid: 20 },
              { raw: new Uint8Array([3]), size: tenMiB, uid: 30 },
            ],
            mode: "none",
            uidNext: 31,
            uidValidity: 401,
          });

          const budgeted = yield* fetchNewWith({
            lastUid: 0,
            maxMessageBytes: 12 * 1024 * 1024,
            maxMessages: 10,
            settings: settingsFor(budgetServer.port, "none"),
            uidValidity: 401,
          });

          assert.strictEqual(budgeted.hasMore, true);
          assert.strictEqual(budgeted.highestSeenUid, 10);
          assert.deepStrictEqual(
            budgeted.messages.map((msg) => msg.uid),
            [10]
          );
          assert.deepStrictEqual(
            budgetServer.commands.filter((cmd) => cmd.includes("BODY.PEEK")),
            [`UID FETCH 10 (UID BODY.PEEK[]<0.${12 * 1024 * 1024}>)`]
          );
        })
      )
  );

  it.effect(
    "reads single-line UID SEARCH responses larger than 64 KiB within the 256 KiB SEARCH budget",
    () =>
      Effect.scoped(
        Effect.gen(function* largeSearchLine() {
          const messages: FakeMessage[] = [];

          for (let uid = 10_000_001; uid <= 10_009_001; uid += 1) {
            messages.push({
              raw: new Uint8Array([1]),
              size: 1,
              uid,
            });
          }

          const server = yield* startFakeImapServer({
            messages,
            mode: "none",
            uidNext: 10_009_002,
            uidValidity: 500,
          });

          const batch = yield* fetchNewWith({
            lastUid: 10_000_000,
            maxMessageBytes: 1024,
            maxMessages: 2,
            settings: settingsFor(server.port, "none"),
            uidValidity: 500,
          });

          assert.strictEqual(batch.hasMore, true);
          assert.deepStrictEqual(
            batch.messages.map((msg) => msg.uid),
            [10_000_001, 10_000_002]
          );
        })
      )
  );

  it.effect(
    "fails fast without hanging when an oversized UID SEARCH line arrives in exact 16 KiB chunks totaling 256 KiB",
    () =>
      Effect.scoped(
        Effect.gen(function* oversizedChunkedSearchLine() {
          const port = yield* startRawServer((socket) => {
            socket.write("* OK ready\r\n");

            let buf = "";

            socket.on("data", (chunk) => {
              buf += chunk.toString("latin1");

              while (buf.includes("\r\n")) {
                const idx = buf.indexOf("\r\n");
                const line = buf.slice(0, idx);
                buf = buf.slice(idx + 2);
                const tag = line.split(" ")[0] ?? "";

                if (line.includes("CAPABILITY")) {
                  socket.write("* CAPABILITY IMAP4rev1\r\n");
                  socket.write(`${tag} OK capability\r\n`);
                } else if (line.includes("LOGIN")) {
                  socket.write(`${tag} OK logged in\r\n`);
                } else if (line.includes("EXAMINE")) {
                  socket.write("* OK [UIDVALIDITY 501] ok\r\n");
                  socket.write("* OK [UIDNEXT 50000] ok\r\n");
                  socket.write(`${tag} OK examine\r\n`);
                } else if (line.includes("UID SEARCH")) {
                  const prefix = "* SEARCH ";
                  const chunkSize = 16_384;

                  const firstChunk =
                    prefix + "1".repeat(chunkSize - prefix.length);

                  const nextChunk = "1".repeat(chunkSize);

                  socket.write(firstChunk);

                  for (let i = 1; i < 16; i += 1) {
                    socket.write(nextChunk);
                  }
                }
              }
            });
          });

          const error = yield* fetchNewWith(
            {
              lastUid: 0,
              maxMessageBytes: 1024,
              maxMessages: 2,
              settings: settingsFor(port, "none"),
              uidValidity: 501,
            },
            { commandTimeout: Duration.seconds(5) }
          ).pipe(Effect.flip);

          assert.strictEqual(error.reason, "unreachable");
          assert.include(error.detail, "unexpectedly large response");
        })
      )
  );
});
