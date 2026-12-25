import { once } from "node:events";
import { createServer } from "node:net";
import type { AddressInfo, Socket } from "node:net";
import { createServer as createTlsServer } from "node:tls";

import { assert, describe, it, layer } from "@effect/vitest";
import type { OutgoingEmail, SmtpSettings } from "@repo/core";
import { OutboundGuard, outboundGuardLayer, SmtpProvider } from "@repo/core";
import type { SmtpSecurity } from "@repo/domain";
import {
  Duration,
  Effect,
  Exit,
  Fiber,
  Latch,
  Layer,
  Option,
  Redacted,
  Scope,
} from "effect";
import { AddressResolver, Dns, NetAddress } from "effect/net";
import { TestClock } from "effect/testing";

import { MAX_FAILURE_DETAIL_LENGTH } from "../src/failure-detail.ts";
import { classifySmtpSyncBounce, smtpProviderLayer } from "../src/smtp.ts";
import { providerContract } from "./contract.ts";
import {
  CERTIFICATE_HOST,
  MAILPIT_PASSWORD,
  MAILPIT_USERNAME,
  Mailpits,
  MailpitsLive,
} from "./mailpit.ts";
import type { Mailpit } from "./mailpit.ts";

const HOST_NOT_ON_CERTIFICATE = "other.test";

const LOCAL_HOST = "local.test";

const localServer = (onConnection: (socket: Socket) => void) =>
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

const credentials = (password: string) =>
  Option.some({
    password: Redacted.make(password),
    username: Redacted.make(MAILPIT_USERNAME),
  });

const settings = (
  mailpit: Mailpit,
  security: SmtpSecurity,
  options: Partial<Pick<SmtpSettings, "credentials">> & { host?: string } = {}
) =>
  ({
    credentials: options.credentials ?? Option.none(),
    server: {
      host: options.host ?? CERTIFICATE_HOST,
      port: mailpit.port,
      security,
    },
  }) satisfies SmtpSettings;

const emailTo = (to: string) =>
  ({
    from: { email: "news@acme.example", name: null },
    subject: "Hello",
    text: "Hello from Mailquilt",
    to,
  }) satisfies OutgoingEmail;

const withSmtpProvider = <A, E>(
  options: {
    readonly blockPrivateNetworks?: boolean;
    readonly greetingTimeout?: Duration.Duration;
  },
  use: (provider: typeof SmtpProvider.Service) => Effect.Effect<A, E>
) =>
  Effect.gen(function* runThroughAdapter() {
    const mailpits = yield* Mailpits;

    const providerOptions =
      options.greetingTimeout === undefined
        ? { trustedCertificates: mailpits.certificate }
        : {
            greetingTimeout: options.greetingTimeout,
            trustedCertificates: mailpits.certificate,
          };

    const adapter = smtpProviderLayer(providerOptions).pipe(
      Layer.provide(
        outboundGuardLayer({
          blockPrivateNetworks: options.blockPrivateNetworks ?? false,
        })
      ),
      Layer.provide(AddressResolver.layer()),
      Layer.provide(
        Dns.layerStatic({
          hosts: {
            [CERTIFICATE_HOST]: [mailpits.starttls.host],
            [HOST_NOT_ON_CERTIFICATE]: [mailpits.starttls.host],
            [LOCAL_HOST]: ["127.0.0.1"],
          },
        }).pipe(Layer.orDie)
      )
    );

    return yield* Effect.gen(function* useProvider() {
      const provider = yield* SmtpProvider;

      return yield* use(provider);
    }).pipe(Effect.provide(adapter));
  });

const sendWith = (
  smtp: SmtpSettings,
  email: OutgoingEmail,
  options: {
    readonly blockPrivateNetworks?: boolean;
    readonly greetingTimeout?: Duration.Duration;
  } = {}
) => withSmtpProvider(options, (provider) => provider.send(smtp, email));

const verifyWith = (
  smtp: SmtpSettings,
  options: {
    readonly blockPrivateNetworks?: boolean;
    readonly greetingTimeout?: Duration.Duration;
  } = {}
) => withSmtpProvider(options, (provider) => provider.verify(smtp));

const failedFor = (
  smtp: SmtpSettings,
  email: OutgoingEmail,
  options: { readonly blockPrivateNetworks?: boolean } = {}
) =>
  Effect.gen(function* sendFailedForGood() {
    const error = yield* sendWith(smtp, email, options).pipe(Effect.flip);

    if (error._tag !== "SendFailed") {
      return assert.fail(
        `Expected a plain SendFailed, got ${error._tag}: ${error.failed.detail}`
      );
    }

    return error;
  });

const failure = (
  smtp: SmtpSettings,
  to: string,
  options: { readonly blockPrivateNetworks?: boolean } = {}
) =>
  failedFor(smtp, emailTo(to), options).pipe(
    Effect.map((error) => error.reason)
  );

const deferredFor = (
  smtp: SmtpSettings,
  email: OutgoingEmail,
  options: { readonly greetingTimeout?: Duration.Duration } = {}
) =>
  Effect.gen(function* sendDeferred() {
    const error = yield* sendWith(smtp, email, options).pipe(Effect.flip);

    if (error._tag !== "SendDeferred") {
      const detail =
        error._tag === "SendBounced" ? error.failed.detail : error.detail;

      return assert.fail(`Expected a deferral, got ${detail}`);
    }

    return error;
  });

const deferral = (smtp: SmtpSettings, to: string) =>
  deferredFor(smtp, emailTo(to)).pipe(
    Effect.map((error) => error.failed.reason)
  );

const END_OF_DATA = "\r\n.\r\n";

const scriptedServer = (
  replyTo: (command: string) => string,
  afterMessage: (socket: Socket) => void
) =>
  localServer((socket) => {
    let message: string | undefined;

    socket.write("220 local.test ESMTP\r\n");
    socket.on("data", (chunk) => {
      if (message !== undefined) {
        message += chunk.toString();

        if (message.includes(END_OF_DATA)) {
          message = undefined;
          afterMessage(socket);
        }

        return;
      }

      for (const line of chunk.toString().split("\r\n").filter(Boolean)) {
        const command = line.split(" ")[0]?.toUpperCase() ?? "";

        if (command === "DATA") {
          message = "";
          socket.write("354 Go ahead\r\n");
        } else {
          socket.write(`${replyTo(command)}\r\n`);
        }
      }
    });
  });

const toLocal = (port: number) =>
  ({
    credentials: Option.none(),
    server: { host: LOCAL_HOST, port, security: "none" },
  }) satisfies SmtpSettings;

const localSmtpLayer = smtpProviderLayer().pipe(
  Layer.provide(outboundGuardLayer({ blockPrivateNetworks: false })),
  Layer.provide(AddressResolver.layer()),
  Layer.provide(
    Dns.layerStatic({
      hosts: {
        [LOCAL_HOST]: ["127.0.0.1"],
      },
    }).pipe(Layer.orDie)
  )
);

const sendLocal = (smtp: SmtpSettings, email: OutgoingEmail) =>
  Effect.gen(function* sendOverLocalSmtp() {
    const provider = yield* SmtpProvider;

    return yield* provider.send(smtp, email);
  }).pipe(Effect.provide(localSmtpLayer));

const bouncedLocal = (smtp: SmtpSettings, email: OutgoingEmail) =>
  Effect.gen(function* bounceOverLocalSmtp() {
    const error = yield* sendLocal(smtp, email).pipe(Effect.flip);

    if (error._tag !== "SendBounced") {
      const detail =
        error._tag === "SendDeferred" ? error.failed.detail : error.detail;

      return assert.fail(`Expected SendBounced, got ${error._tag}: ${detail}`);
    }

    return error;
  });

const failedLocal = (smtp: SmtpSettings, email: OutgoingEmail) =>
  Effect.gen(function* failOverLocalSmtp() {
    const error = yield* sendLocal(smtp, email).pipe(Effect.flip);

    if (error._tag !== "SendFailed") {
      return assert.fail(
        `Expected plain SendFailed, got ${error._tag}: ${error.failed.detail}`
      );
    }

    return error;
  });

const everythingOk = (command: string) =>
  command === "QUIT" ? "221 Bye" : "250 OK";

layer(MailpitsLive, { timeout: "2 minutes" })("SMTP Provider", (test) => {
  providerContract(
    test,
    Effect.gen(function* starttlsMailpit() {
      const { starttls } = yield* Mailpits;

      const smtp = settings(starttls, "starttls", {
        credentials: credentials(MAILPIT_PASSWORD),
      });

      const provide = Effect.provideService(Mailpits, yield* Mailpits);

      return {
        received: (to: string) =>
          starttls.received(to).pipe(
            Effect.map((emails) =>
              emails.map((email) => ({
                ...email,
                messageId: `<${email.messageId}>`,
              }))
            )
          ),
        send: (email: OutgoingEmail) => sendWith(smtp, email).pipe(provide),
      };
    })
  );

  test.effect("sends over TLS from the start, and without encryption", () =>
    Effect.gen(function* tlsAndPlain() {
      const { plain, tls } = yield* Mailpits;

      yield* sendWith(settings(tls, "tls"), emailTo("over-tls@example.com"));
      yield* sendWith(
        settings(plain, "none", { credentials: credentials("anything") }),
        emailTo("in-plain@example.com")
      );

      assert.lengthOf(yield* tls.received("over-tls@example.com"), 1);
      assert.lengthOf(yield* plain.received("in-plain@example.com"), 1);
    })
  );

  test.effect(
    "checks the certificate of a host written with a trailing dot",
    () =>
      Effect.gen(function* fullyQualifiedHost() {
        const { tls } = yield* Mailpits;

        yield* sendWith(
          settings(tls, "tls", { host: `${CERTIFICATE_HOST}.` }),
          emailTo("trailing-dot@example.com")
        );

        assert.lengthOf(yield* tls.received("trailing-dot@example.com"), 1);
      })
  );

  test.effect("says the server refused the credentials", () =>
    Effect.gen(function* wrongPassword() {
      const { starttls } = yield* Mailpits;

      assert.strictEqual(
        yield* failure(
          settings(starttls, "starttls", {
            credentials: credentials("wrong-password"),
          }),
          "wrong-password@example.com"
        ),
        "auth"
      );
    })
  );

  test.effect("says the server refused the recipient", () =>
    Effect.gen(function* refusedRecipient() {
      const { starttls } = yield* Mailpits;

      assert.strictEqual(
        yield* failure(
          settings(starttls, "starttls", {
            credentials: credentials(MAILPIT_PASSWORD),
          }),
          "ada@elsewhere.test"
        ),
        "rejected"
      );
    })
  );

  test.effect(
    "refuses STARTTLS on a server that doesn't offer it, rather than sending unencrypted",
    () =>
      Effect.gen(function* noStarttls() {
        const { plain } = yield* Mailpits;

        assert.strictEqual(
          yield* failure(
            settings(plain, "starttls"),
            "no-starttls@example.com"
          ),
          "tls"
        );
        assert.lengthOf(yield* plain.received("no-starttls@example.com"), 0);
      })
  );

  test.effect(
    "checks the certificate against the host name, though it connects to the checked address",
    () =>
      Effect.gen(function* wrongName() {
        const { starttls, tls } = yield* Mailpits;
        const smtpCredentials = credentials(MAILPIT_PASSWORD);

        assert.strictEqual(
          yield* failure(
            settings(starttls, "starttls", {
              credentials: smtpCredentials,
              host: HOST_NOT_ON_CERTIFICATE,
            }),
            "wrong-name@example.com"
          ),
          "tls"
        );
        assert.strictEqual(
          yield* failure(
            settings(tls, "tls", { host: HOST_NOT_ON_CERTIFICATE }),
            "wrong-name@example.com"
          ),
          "tls"
        );
      })
  );

  test.effect("never connects to a host the outbound guard blocks", () =>
    Effect.gen(function* blockedHost() {
      const { plain } = yield* Mailpits;

      assert.strictEqual(
        yield* failure(settings(plain, "none"), "blocked@example.com", {
          blockPrivateNetworks: true,
        }),
        "blocked"
      );
      assert.lengthOf(yield* plain.received("blocked@example.com"), 0);
    })
  );

  test.effect("says a host has no address", () =>
    Effect.gen(function* unknownHost() {
      const { plain } = yield* Mailpits;

      assert.strictEqual(
        yield* failure(
          settings(plain, "none", { host: "nowhere.test" }),
          "unknown-host@example.com"
        ),
        "host-not-found"
      );
    })
  );

  test.effect(
    "says a server that refuses the connection is unreachable, and that it can be tried again later",
    () =>
      Effect.gen(function* closedPort() {
        const { plain } = yield* Mailpits;

        assert.strictEqual(
          yield* deferral(
            {
              ...settings(plain, "none"),
              server: { host: CERTIFICATE_HOST, port: 1, security: "none" },
            },
            "closed-port@example.com"
          ),
          "unreachable"
        );
      })
  );

  test.effect(
    "says the email can be tried again later when the server answers that it can't take it now",
    () =>
      Effect.gen(function* busyMailbox() {
        const port = yield* scriptedServer(
          (command) =>
            command === "RCPT"
              ? "450 4.2.1 Mailbox busy, try again later"
              : everythingOk(command),
          (socket) => socket.write("250 OK\r\n")
        );

        assert.strictEqual(
          yield* deferral(toLocal(port), "busy@example.com"),
          "rejected"
        );
      })
  );

  test.effect(
    "never says to try again an email whose connection was lost after the message was sent, since the server may have taken it",
    () =>
      Effect.gen(function* lostAfterMessage() {
        const port = yield* scriptedServer(everythingOk, (socket) =>
          socket.destroy()
        );

        assert.strictEqual(
          yield* failure(toLocal(port), "lost@example.com"),
          "unreachable"
        );
      })
  );

  test.effect("never repeats what a server that isn't SMTP says", () =>
    Effect.gen(function* notSmtp() {
      const port = yield* localServer((socket) => {
        socket.end("SSH-2.0-OpenSSH_9.6 internal-host\r\n");
      });

      const error = yield* failedFor(
        toLocal(port),
        emailTo("not-smtp@example.com")
      );

      assert.strictEqual(error.reason, "unreachable");
      assert.notInclude(error.detail, "OpenSSH");
      assert.notInclude(error.detail, "internal-host");
    })
  );

  test.effect(
    "preserves the server's reply and marks the server unreachable on a 554 greeting refusal",
    () =>
      Effect.gen(function* refusedGreeting() {
        const port = yield* localServer((socket) => {
          socket.end("554 5.7.1 Your IP address is blocked\r\n");
        });

        const error = yield* failedFor(
          toLocal(port),
          emailTo("refused-greeting@example.com")
        );

        assert.strictEqual(error.reason, "unreachable");
        assert.include(error.detail, "554 5.7.1 Your IP address is blocked");
        assert.notInclude(error.detail, "didn't answer as an SMTP server");
      })
  );

  test.effect(
    "converts Unicode IDN hostnames to ASCII punycode for TLS SNI",
    () =>
      Effect.gen(function* punycodeSni() {
        let receivedServerName: string | undefined;

        const port = yield* Effect.acquireRelease(
          Effect.promise(async () => {
            const server = createTlsServer({
              SNICallback: (servername, finish) => {
                receivedServerName = servername;
                finish(new Error("stop handshake after capturing SNI"));
              },
            }).listen(0, "127.0.0.1");

            await once(server, "listening");

            return server;
          }),
          (server) => Effect.sync(() => server.close())
        ).pipe(
          // SAFETY: a server listening on a TCP address reports it as an AddressInfo.
          Effect.map((server) => (server.address() as AddressInfo).port)
        );

        const localGuard = Layer.succeed(OutboundGuard, {
          check: (_host, targetPort) =>
            Effect.succeed(
              NetAddress.inetAddressFromIpStringUnsafe("127.0.0.1", targetPort)
            ),
        });

        yield* Effect.gen(function* sendWithIdn() {
          const provider = yield* SmtpProvider;

          return yield* provider.send(
            {
              credentials: Option.none(),
              server: {
                host: "münchen.example.",
                port,
                security: "tls",
              },
            },
            emailTo("idn-sni@example.com")
          );
        }).pipe(
          Effect.provide(smtpProviderLayer().pipe(Layer.provide(localGuard))),
          Effect.flip
        );

        assert.strictEqual(receivedServerName, "xn--mnchen-3ya.example");
      })
  );

  test.effect(
    "defers every email and keeps the server's reply when the greeting answers 421",
    () =>
      Effect.gen(function* throttledGreeting() {
        const port = yield* localServer((socket) => {
          socket.end("421 4.7.0 Too many connections, try again later\r\n");
        });

        const error = yield* deferredFor(
          toLocal(port),
          emailTo("busy-greeting@example.com")
        );

        assert.strictEqual(error.everyEmail, true);
        assert.include(
          error.failed.detail,
          "421 4.7.0 Too many connections, try again later"
        );
        assert.notInclude(
          error.failed.detail,
          "didn't answer as an SMTP server"
        );
      })
  );

  test.effect(
    "defers every email when the server answers 421 to MAIL FROM, RCPT TO, or DATA",
    () =>
      Effect.gen(function* throttledEnvelope() {
        const mailPort = yield* scriptedServer(
          (command) =>
            command === "MAIL"
              ? "421 4.7.0 Closing transmission channel"
              : everythingOk(command),
          (socket) => socket.write("250 OK\r\n")
        );

        const rcptPort = yield* scriptedServer(
          (command) =>
            command === "RCPT"
              ? "421 4.7.0 Too many recipients right now"
              : everythingOk(command),
          (socket) => socket.write("250 OK\r\n")
        );

        const dataPort = yield* scriptedServer(everythingOk, (socket) => {
          socket.end(
            "421 4.7.0 Service not available, closing transmission channel\r\n"
          );
        });

        const mailError = yield* deferredFor(
          toLocal(mailPort),
          emailTo("mail-421@example.com")
        );

        const rcptError = yield* deferredFor(
          toLocal(rcptPort),
          emailTo("rcpt-421@example.com")
        );

        const dataError = yield* deferredFor(
          toLocal(dataPort),
          emailTo("data-421@example.com")
        );

        assert.strictEqual(mailError.everyEmail, true);
        assert.include(
          mailError.failed.detail,
          "421 4.7.0 Closing transmission channel"
        );

        assert.strictEqual(rcptError.everyEmail, true);
        assert.include(
          rcptError.failed.detail,
          "421 4.7.0 Too many recipients right now"
        );

        assert.strictEqual(dataError.everyEmail, true);
        assert.include(
          dataError.failed.detail,
          "421 4.7.0 Service not available, closing transmission channel"
        );
      })
  );

  test.effect(
    "defers the email when the STARTTLS handshake times out before sending",
    () =>
      Effect.gen(function* starttlsUpgradeTimeout() {
        const port = yield* localServer((socket) => {
          let upgraded = false;

          socket.write("220 local.test ESMTP\r\n");
          socket.on("data", (chunk) => {
            if (upgraded) {
              return;
            }

            for (const line of chunk.toString().split("\r\n").filter(Boolean)) {
              const command = line.split(" ")[0]?.toUpperCase() ?? "";

              if (command === "EHLO") {
                socket.write("250-local.test\r\n250 STARTTLS\r\n");
              } else if (command === "STARTTLS") {
                upgraded = true;
                socket.write("220 Ready to start TLS\r\n");
              }
            }
          });
        });

        const error = yield* deferredFor(
          {
            credentials: Option.none(),
            server: { host: LOCAL_HOST, port, security: "starttls" },
          },
          emailTo("slow-starttls@example.com"),
          { greetingTimeout: Duration.millis(100) }
        );

        assert.strictEqual(error.failed.reason, "unreachable");
      })
  );

  test.effect("counts looking up the host towards the 60 seconds", () =>
    Effect.gen(function* slowLookup() {
      const lookingUp = yield* Latch.make();

      const neverAnswers = Layer.succeed(OutboundGuard, {
        check: () => lookingUp.open.pipe(Effect.andThen(Effect.never)),
      });

      const sending = yield* Effect.gen(function* sendThroughProvider() {
        const provider = yield* SmtpProvider;

        return yield* provider.send(
          {
            credentials: Option.none(),
            server: { host: "slow-dns.test", port: 25, security: "none" },
          },
          emailTo("slow@example.com")
        );
      }).pipe(
        Effect.provide(smtpProviderLayer().pipe(Layer.provide(neverAnswers))),
        Effect.flip,
        Effect.forkChild
      );

      yield* lookingUp.await;
      yield* TestClock.adjust("61 seconds");

      const error = yield* Fiber.join(sending);

      assert.deepInclude(error, { _tag: "SendFailed", reason: "unreachable" });
    })
  );

  test.effect(
    "gives up on a server that stops answering, and closes the connection",
    () =>
      Effect.gen(function* silentServer() {
        const connected = yield* Latch.make();
        const closed = yield* Latch.make();

        const port = yield* localServer((socket) => {
          connected.openUnsafe();
          socket.on("close", () => closed.openUnsafe());
        });

        const sending = yield* sendWith(
          {
            credentials: Option.none(),
            server: { host: LOCAL_HOST, port, security: "none" },
          },
          emailTo("silent@example.com")
        ).pipe(Effect.flip, Effect.forkChild);

        yield* connected.await;
        yield* TestClock.adjust("61 seconds");

        const error = yield* Fiber.join(sending);
        yield* closed.await;

        assert.deepInclude(error, {
          _tag: "SendFailed",
          reason: "unreachable",
        });
      })
  );

  test.effect(
    "truncates oversized SMTP failure replies in bounce details",
    () =>
      Effect.gen(function* oversizedReply() {
        const port = yield* scriptedServer(
          (command) =>
            command === "RCPT"
              ? `550 5.1.1 Mailbox unavailable: ${"x".repeat(4096)}`
              : everythingOk(command),
          (socket) => socket.write("250 OK\r\n")
        );

        const error = yield* bouncedLocal(
          toLocal(port),
          emailTo("oversized-reply@example.com")
        );

        assert.strictEqual(error.kind, "hard-bounce");
        assert.strictEqual(error.failed.reason, "rejected");
        assert.isAtMost(error.failed.detail.length, MAX_FAILURE_DETAIL_LENGTH);
        assert.isTrue(error.failed.detail.endsWith("…"));
        assert.include(error.failed.detail, "550 5.1.1 Mailbox unavailable");
      })
  );

  test.effect(
    "closes the connection when an SMTP server sends a response larger than maxResponseSize",
    () =>
      Effect.gen(function* hugeResponse() {
        const lines = Array.from(
          { length: 20 },
          () => `550-${"x".repeat(1024)}`
        );

        const oversizedReply = `${lines.join("\r\n")}\r\n550 end`;

        const port = yield* scriptedServer(
          (command) =>
            command === "RCPT" ? oversizedReply : everythingOk(command),
          (socket) => socket.write("250 OK\r\n")
        );

        const error = yield* failedFor(
          toLocal(port),
          emailTo("huge-response@example.com")
        );

        assert.strictEqual(error.reason, "unreachable");
        assert.strictEqual(
          error.detail,
          "The server didn't answer as an SMTP server."
        );
      })
  );

  test.effect(
    "refuses verify and send with auth when credentials are set and the server doesn't advertise AUTH, without transmitting credentials",
    () =>
      Effect.gen(function* noAuthAdvertised() {
        const receivedChunks: string[] = [];

        const port = yield* localServer((socket) => {
          let message: string | undefined;

          socket.write("220 local.test ESMTP\r\n");
          socket.on("data", (chunk) => {
            const text = chunk.toString("utf-8");
            receivedChunks.push(text);

            if (message !== undefined) {
              message += text;

              if (message.includes(END_OF_DATA)) {
                message = undefined;
                socket.write("250 OK\r\n");
              }

              return;
            }

            for (const line of text.split("\r\n").filter(Boolean)) {
              const command = line.split(" ")[0]?.toUpperCase() ?? "";

              if (command === "EHLO") {
                socket.write("250-local.test\r\n250 PIPELINING\r\n");
              } else if (command === "DATA") {
                message = "";
                socket.write("354 Go ahead\r\n");
              } else if (command === "QUIT") {
                socket.write("221 Bye\r\n");
              } else {
                socket.write("250 OK\r\n");
              }
            }
          });
        });

        const secretPassword = "super-secret-password";

        const smtp: SmtpSettings = {
          credentials: credentials(secretPassword),
          server: { host: LOCAL_HOST, port, security: "none" },
        };

        const verifyError = yield* verifyWith(smtp).pipe(Effect.flip);

        const sendError = yield* failedFor(
          smtp,
          emailTo("no-auth@example.com")
        );

        assert.strictEqual(verifyError.reason, "auth");
        assert.strictEqual(sendError.reason, "auth");

        const transcript = receivedChunks.join("");

        const plainToken = Buffer.from(
          `\u0000${MAILPIT_USERNAME}\u0000${secretPassword}`,
          "utf-8"
        ).toString("base64");

        assert.notInclude(transcript.toUpperCase(), "AUTH");
        assert.notInclude(transcript.toUpperCase(), "MAIL FROM");
        assert.notInclude(transcript, secretPassword);
        assert.notInclude(transcript, plainToken);
      })
  );

  test.effect(
    "verifies an SMTP connection with valid credentials, rejects invalid credentials, and allows unauthenticated relays when no credentials are set",
    () =>
      Effect.gen(function* verifyConnections() {
        const { plain, starttls } = yield* Mailpits;

        yield* verifyWith(
          settings(starttls, "starttls", {
            credentials: credentials(MAILPIT_PASSWORD),
          })
        );

        const wrongPasswordError = yield* verifyWith(
          settings(starttls, "starttls", {
            credentials: credentials("wrong-password"),
          })
        ).pipe(Effect.flip);

        assert.strictEqual(wrongPasswordError.reason, "auth");

        yield* verifyWith(settings(plain, "none"));

        const nonAuthPort = yield* scriptedServer(
          (command) =>
            command === "EHLO"
              ? "250-local.test\r\n250 PIPELINING"
              : everythingOk(command),
          (socket) => socket.write("250 OK\r\n")
        );

        yield* verifyWith(toLocal(nonAuthPort));
      })
  );

  test.effect(
    "reuses an IP-pinned STARTTLS pool across multiple sends to Mailpit",
    () =>
      Effect.gen(function* pooledMailpitStarttls() {
        const mailpits = yield* Mailpits;
        const { starttls } = mailpits;
        let guardChecks = 0;

        const countingGuard = Layer.succeed(OutboundGuard, {
          check: (_host, targetPort) =>
            Effect.sync(() => {
              guardChecks += 1;

              return NetAddress.inetAddressFromIpStringUnsafe(
                starttls.host,
                targetPort
              );
            }),
        });

        const smtp = settings(starttls, "starttls", {
          credentials: credentials(MAILPIT_PASSWORD),
        });

        const recipients = Array.from(
          { length: 10 },
          (_unused, index) => `pooled-${index}@example.com`
        );

        yield* Effect.gen(function* sendBatch() {
          const provider = yield* SmtpProvider;

          for (const recipient of recipients) {
            yield* provider.send(smtp, emailTo(recipient));
          }
        }).pipe(
          Effect.provide(
            smtpProviderLayer({
              trustedCertificates: mailpits.certificate,
            }).pipe(Layer.provide(countingGuard))
          )
        );

        assert.strictEqual(guardChecks, 1);

        for (const recipient of recipients) {
          assert.lengthOf(yield* starttls.received(recipient), 1);
        }
      })
  );
});

describe("SMTP synchronous bounce classification", () => {
  it.effect("classifies RCPT TO 550 5.1.1 as a hard bounce", () =>
    Effect.gen(function* rcptHardBounce() {
      const port = yield* scriptedServer(
        (command) =>
          command === "RCPT" ? "550 5.1.1 User unknown" : everythingOk(command),
        (socket) => socket.write("250 OK\r\n")
      );

      const error = yield* bouncedLocal(
        toLocal(port),
        emailTo("unknown@example.com")
      );

      assert.strictEqual(error.kind, "hard-bounce");
      assert.strictEqual(error.failed.reason, "rejected");
    })
  );

  it.effect("classifies RCPT TO 550 5.1.2 as a hard bounce", () =>
    Effect.gen(function* rcptBadHost() {
      const port = yield* scriptedServer(
        (command) =>
          command === "RCPT"
            ? "550 5.1.2 Bad destination host"
            : everythingOk(command),
        (socket) => socket.write("250 OK\r\n")
      );

      const error = yield* bouncedLocal(
        toLocal(port),
        emailTo("bad-host@example.invalid")
      );

      assert.strictEqual(error.kind, "hard-bounce");
      assert.strictEqual(error.failed.reason, "rejected");
    })
  );

  it.effect("classifies RCPT TO 552 5.2.2 as a soft bounce", () =>
    Effect.gen(function* rcptMailboxFull() {
      const port = yield* scriptedServer(
        (command) =>
          command === "RCPT" ? "552 5.2.2 Mailbox full" : everythingOk(command),
        (socket) => socket.write("250 OK\r\n")
      );

      const error = yield* bouncedLocal(
        toLocal(port),
        emailTo("full@example.com")
      );

      assert.strictEqual(error.kind, "soft-bounce");
      assert.strictEqual(error.failed.reason, "rejected");
    })
  );

  it.effect("leaves RCPT TO 550 5.7.1 relay denial as plain SendFailed", () =>
    Effect.gen(function* rcptRelayDenied() {
      const port = yield* scriptedServer(
        (command) =>
          command === "RCPT"
            ? "550 5.7.1 Relay access denied"
            : everythingOk(command),
        (socket) => socket.write("250 OK\r\n")
      );

      const error = yield* failedLocal(
        toLocal(port),
        emailTo("relay@example.com")
      );

      assert.strictEqual(error.reason, "rejected");
    })
  );

  it.effect("leaves MAIL FROM 550 5.1.1 rejection as plain SendFailed", () =>
    Effect.gen(function* mailFromRejected() {
      const port = yield* scriptedServer(
        (command) =>
          command === "MAIL"
            ? "550 5.1.1 Sender rejected"
            : everythingOk(command),
        (socket) => socket.write("250 OK\r\n")
      );

      const error = yield* failedLocal(
        toLocal(port),
        emailTo("sender-fail@example.com")
      );

      assert.strictEqual(error.reason, "rejected");
    })
  );

  it.effect("classifies DATA end 550 5.1.1 rejection as a hard bounce", () =>
    Effect.gen(function* dataEndHardBounce() {
      const port = yield* scriptedServer(everythingOk, (socket) => {
        socket.write("550 5.1.1 Recipient rejected\r\n");
      });

      const error = yield* bouncedLocal(
        toLocal(port),
        emailTo("data-reject@example.com")
      );

      assert.strictEqual(error.kind, "hard-bounce");
      assert.strictEqual(error.failed.reason, "rejected");
    })
  );

  it.effect(
    "classifies plain 550 User unknown on RCPT TO as hard bounce and plain 550 Relay denied as SendFailed",
    () =>
      Effect.gen(function* plainRcptReplies() {
        const unknownPort = yield* scriptedServer(
          (command) =>
            command === "RCPT" ? "550 User unknown" : everythingOk(command),
          (socket) => socket.write("250 OK\r\n")
        );

        const relayPort = yield* scriptedServer(
          (command) =>
            command === "RCPT" ? "550 Relay denied" : everythingOk(command),
          (socket) => socket.write("250 OK\r\n")
        );

        const bounced = yield* bouncedLocal(
          toLocal(unknownPort),
          emailTo("plain-unknown@example.com")
        );

        assert.strictEqual(bounced.kind, "hard-bounce");
        assert.strictEqual(bounced.failed.reason, "rejected");

        const failed = yield* failedLocal(
          toLocal(relayPort),
          emailTo("plain-relay@example.com")
        );

        assert.strictEqual(failed.reason, "rejected");
      })
  );

  it.effect(
    "sends custom envelopeFrom as MAIL FROM while keeping the From header intact",
    () =>
      Effect.gen(function* customEnvelopeFrom() {
        const commands: string[] = [];
        let receivedData = "";

        const port = yield* localServer((socket) => {
          let message: string | undefined;

          socket.write("220 local.test ESMTP\r\n");
          socket.on("data", (chunk) => {
            const text = chunk.toString();

            if (message !== undefined) {
              message += text;

              if (message.includes(END_OF_DATA)) {
                receivedData = message;
                message = undefined;
                socket.write("250 OK\r\n");
              }

              return;
            }

            for (const line of text.split("\r\n").filter(Boolean)) {
              commands.push(line);
              const command = line.split(" ")[0]?.toUpperCase() ?? "";

              if (command === "DATA") {
                message = "";
                socket.write("354 Go ahead\r\n");
              } else {
                socket.write(`${everythingOk(command)}\r\n`);
              }
            }
          });
        });

        yield* sendLocal(toLocal(port), {
          ...emailTo("member@example.com"),
          envelopeFrom: "bounce+tok@feedback.acme.example",
        });

        const mailFromCommand = commands.find((line) =>
          line.toUpperCase().startsWith("MAIL FROM:")
        );

        assert.strictEqual(
          mailFromCommand,
          "MAIL FROM:<bounce+tok@feedback.acme.example>"
        );
        assert.include(receivedData, "From: news@acme.example");
      })
  );

  it("classifies enhanced status codes, non-bounce commands, and plain quota replies", () => {
    const cases: readonly {
      readonly name: string;
      readonly error: Parameters<typeof classifySmtpSyncBounce>[0];
      readonly expected: ReturnType<typeof classifySmtpSyncBounce>;
    }[] = [
      {
        error: {
          command: "RCPT TO",
          response: "550 5.1.3 Bad destination mailbox address syntax",
          responseCode: 550,
        },
        expected: "hard-bounce",
        name: "5.1.3 bad syntax",
      },
      {
        error: {
          command: "RCPT TO",
          response: "550 5.1.6 Mailbox has moved",
          responseCode: 550,
        },
        expected: "hard-bounce",
        name: "5.1.6 moved mailbox",
      },
      {
        error: {
          command: "RCPT TO",
          response: "550 5.1.10 Recipient address has null MX",
          responseCode: 550,
        },
        expected: "hard-bounce",
        name: "5.1.10 null MX",
      },
      {
        error: {
          command: "DATA",
          response: "552 5.3.1 Mail system full",
          responseCode: 552,
        },
        expected: "soft-bounce",
        name: "5.3.1 mail system full",
      },
      {
        error: {
          command: "RCPT TO",
          response: "550 5.1.7 Bad sender mailbox address syntax",
          responseCode: 550,
        },
        expected: null,
        name: "5.1.7 bad sender",
      },
      {
        error: {
          command: "RCPT TO",
          response: "550 5.7.26 Unauthenticated email",
          responseCode: 550,
        },
        expected: null,
        name: "5.7.26 policy/auth",
      },
      {
        error: {
          command: "CONN",
          response: "554 5.1.1 Rejected",
          responseCode: 554,
        },
        expected: null,
        name: "CONN 554",
      },
      {
        error: {
          command: "RCPT TO",
          response: "552 Mailbox full",
          responseCode: 552,
        },
        expected: "soft-bounce",
        name: "plain 552 quota",
      },
      {
        error: {
          command: "RCPT TO",
          response: "550 Client [10.5.1.1] blocked",
          responseCode: 550,
        },
        expected: null,
        name: "IPv4 containing 5.1.1 must not match enhanced status code",
      },
      {
        error: {
          command: "RCPT TO",
          response: "550 Rejected from 203.5.1.2",
          responseCode: 550,
        },
        expected: null,
        name: "IPv4 containing 5.1.2 must not match enhanced status code",
      },
      {
        error: {
          command: "RCPT TO",
          response:
            "553 sorry, that domain isn't in my list of allowed rcpthosts",
          responseCode: 553,
        },
        expected: null,
        name: "qmail rcpthosts refusal stays SendFailed",
      },
      {
        error: {
          command: "RCPT TO",
          response: "550 Administrative prohibition",
          responseCode: 550,
        },
        expected: null,
        name: "Exim administrative prohibition stays SendFailed",
      },
      {
        error: {
          command: "RCPT TO",
          response: "550 Sender daily quota exceeded",
          responseCode: 550,
        },
        expected: null,
        name: "sender daily quota stays SendFailed",
      },
      {
        error: {
          command: "RCPT TO",
          response: "552 Message size exceeds fixed maximum message size",
          responseCode: 552,
        },
        expected: null,
        name: "plain 552 message size stays SendFailed",
      },
      {
        error: {
          command: "RCPT TO",
          response: "550 Zugriff verweigert",
          responseCode: 550,
        },
        expected: null,
        name: "ambiguous non-English 550 stays SendFailed",
      },
      {
        error: {
          command: "RCPT TO",
          response:
            "550-5.1.1 The email account that you tried to reach does not exist\r\n550 5.1.1 Please check the recipient address",
          responseCode: 550,
        },
        expected: "hard-bounce",
        name: "multi-line 550-5.1.1 enhanced code",
      },
      {
        error: {
          command: "RCPT TO",
          response: "550 Recipient quota exceeded",
          responseCode: 550,
        },
        expected: "soft-bounce",
        name: "plain 550 recipient quota exceeded",
      },
      {
        error: {
          command: "RCPT TO",
          response: "550 Mailbox unavailable",
          responseCode: 550,
        },
        expected: "hard-bounce",
        name: "plain 550 allowlisted mailbox unavailable",
      },
    ];

    for (const testCase of cases) {
      assert.strictEqual(
        classifySmtpSyncBounce(testCase.error),
        testCase.expected,
        testCase.name
      );
    }
  });
});

interface MockSmtpServerOptions {
  readonly afterMessage?: (socket: Socket, messageIndex: number) => void;
  readonly onConnection?: (socket: Socket, connectionIndex: number) => void;
  readonly replyTo?: (
    line: string,
    command: string,
    connectionIndex: number
  ) => string;
}

const mockPoolingServer = (options: MockSmtpServerOptions = {}) =>
  Effect.gen(function* startMockServer() {
    let connections = 0;
    let openSockets = 0;
    let messageIndex = 0;
    const closedSockets: Latch.Latch[] = [];

    const port = yield* localServer((socket) => {
      connections += 1;
      openSockets += 1;
      const connectionIndex = connections;
      const closed = Latch.makeUnsafe();

      closedSockets.push(closed);
      options.onConnection?.(socket, connectionIndex);

      socket.on("close", () => {
        openSockets -= 1;
        closed.openUnsafe();
      });

      let message: string | undefined;

      socket.write("220 local.test ESMTP\r\n");

      socket.on("data", (chunk) => {
        if (message !== undefined) {
          message += chunk.toString();

          if (message.includes(END_OF_DATA)) {
            message = undefined;
            messageIndex += 1;

            if (options.afterMessage === undefined) {
              socket.write("250 OK\r\n");
            } else {
              options.afterMessage(socket, messageIndex);
            }
          }

          return;
        }

        for (const line of chunk.toString().split("\r\n").filter(Boolean)) {
          const command = line.split(" ")[0]?.toUpperCase() ?? "";

          if (command === "DATA") {
            message = "";
            socket.write("354 Go ahead\r\n");
          } else if (options.replyTo === undefined) {
            socket.write(`${everythingOk(command)}\r\n`);
          } else {
            socket.write(
              `${options.replyTo(line, command, connectionIndex)}\r\n`
            );
          }
        }
      });
    });

    return {
      closedSocketAt: (index: number) => closedSockets[index],
      connections: () => connections,
      openSockets: () => openSockets,
      port,
    };
  });

const countingLocalGuard = (
  onCheck?: (host: string, port: number) => Effect.Effect<void>
) => {
  let checks = 0;

  const layerInstance = Layer.succeed(OutboundGuard, {
    check: (host, targetPort) =>
      Effect.gen(function* checkLocal() {
        checks += 1;

        if (onCheck !== undefined) {
          yield* onCheck(host, targetPort);
        }

        return NetAddress.inetAddressFromIpStringUnsafe(
          "127.0.0.1",
          targetPort
        );
      }),
  });

  return {
    checks: () => checks,
    layer: layerInstance,
  };
};

describe("SMTP connection pooling", () => {
  it.effect(
    "reuses a pooled connection across sends while keeping verify unpooled",
    () =>
      Effect.gen(function* reuseAndVerify() {
        const server = yield* mockPoolingServer();
        const guard = countingLocalGuard();
        const smtp = toLocal(server.port);

        yield* Effect.gen(function* runSends() {
          const provider = yield* SmtpProvider;

          yield* provider.send(smtp, emailTo("one@example.com"));
          yield* provider.send(smtp, emailTo("two@example.com"));
          yield* provider.send(smtp, emailTo("three@example.com"));

          assert.strictEqual(guard.checks(), 1);
          assert.strictEqual(server.connections(), 1);

          yield* provider.verify(smtp);

          assert.strictEqual(guard.checks(), 2);
          assert.strictEqual(server.connections(), 2);
        }).pipe(
          Effect.provide(smtpProviderLayer().pipe(Layer.provide(guard.layer)))
        );
      })
  );

  it.effect(
    "isolates pools across host, port, security, username, and password changes",
    () =>
      Effect.gen(function* keyIsolation() {
        const serverA = yield* mockPoolingServer({
          replyTo: (_line, command) => {
            if (command === "EHLO") {
              return "250-local.test\r\n250 AUTH PLAIN";
            }

            if (command === "AUTH") {
              return "235 Authentication successful";
            }

            return everythingOk(command);
          },
        });

        const serverB = yield* mockPoolingServer();
        const guard = countingLocalGuard();

        const base: SmtpSettings = {
          credentials: Option.some({
            password: Redacted.make("pass-1"),
            username: Redacted.make("user-1"),
          }),
          server: {
            host: "a.local.test",
            port: serverA.port,
            security: "none",
          },
        };

        const differentPassword: SmtpSettings = {
          ...base,
          credentials: Option.some({
            password: Redacted.make("pass-2"),
            username: Redacted.make("user-1"),
          }),
        };

        const differentUsername: SmtpSettings = {
          ...base,
          credentials: Option.some({
            password: Redacted.make("pass-1"),
            username: Redacted.make("user-2"),
          }),
        };

        const unauthenticated: SmtpSettings = {
          ...base,
          credentials: Option.none(),
        };

        const differentHost: SmtpSettings = {
          ...unauthenticated,
          server: { ...unauthenticated.server, host: "b.local.test" },
        };

        const differentPort: SmtpSettings = {
          ...unauthenticated,
          server: { ...unauthenticated.server, port: serverB.port },
        };

        const differentSecurity: SmtpSettings = {
          ...unauthenticated,
          server: { ...unauthenticated.server, security: "starttls" },
        };

        yield* Effect.gen(function* runVariants() {
          const provider = yield* SmtpProvider;

          yield* provider.send(base, emailTo("a@example.com"));
          yield* provider.send(base, emailTo("a2@example.com"));
          assert.strictEqual(guard.checks(), 1);

          yield* provider.send(differentPassword, emailTo("b@example.com"));
          assert.strictEqual(guard.checks(), 2);

          yield* provider.send(differentUsername, emailTo("c@example.com"));
          assert.strictEqual(guard.checks(), 3);

          yield* provider.send(unauthenticated, emailTo("d@example.com"));
          assert.strictEqual(guard.checks(), 4);

          yield* provider.send(differentHost, emailTo("e@example.com"));
          assert.strictEqual(guard.checks(), 5);

          yield* provider.send(differentPort, emailTo("f@example.com"));
          assert.strictEqual(guard.checks(), 6);

          const starttlsError = yield* provider
            .send(differentSecurity, emailTo("g@example.com"))
            .pipe(Effect.flip);

          assert.strictEqual(starttlsError._tag, "SendFailed");
          assert.strictEqual(guard.checks(), 7);
        }).pipe(
          Effect.provide(smtpProviderLayer().pipe(Layer.provide(guard.layer)))
        );
      })
  );

  it.effect(
    "deduplicates concurrent cold-key pool creation with single-flight guard check",
    () =>
      Effect.gen(function* singleFlightColdPool() {
        const server = yield* mockPoolingServer();
        const checkStarted = yield* Latch.make();
        const releaseCheck = yield* Latch.make();

        const guard = countingLocalGuard(() =>
          checkStarted.open.pipe(Effect.andThen(releaseCheck.await))
        );

        const smtp = toLocal(server.port);

        yield* Effect.gen(function* sendConcurrently() {
          const provider = yield* SmtpProvider;

          const first = yield* provider
            .send(smtp, emailTo("c1@example.com"))
            .pipe(Effect.forkChild);

          yield* checkStarted.await;

          const others = yield* Effect.forEach(
            ["c2@example.com", "c3@example.com", "c4@example.com"],
            (recipient) =>
              provider.send(smtp, emailTo(recipient)).pipe(Effect.forkChild)
          );

          yield* Effect.yieldNow;
          yield* releaseCheck.open;

          yield* Fiber.join(first);

          for (const fiber of others) {
            yield* Fiber.join(fiber);
          }

          assert.strictEqual(guard.checks(), 1);
        }).pipe(
          Effect.provide(smtpProviderLayer().pipe(Layer.provide(guard.layer)))
        );
      })
  );

  it.effect(
    "expires active pools after 60 seconds max age and idle pools after 30 seconds",
    () =>
      Effect.gen(function* poolExpiry() {
        const server = yield* mockPoolingServer();
        const guard = countingLocalGuard();
        const smtp = toLocal(server.port);

        yield* Effect.gen(function* testMaxAgeAndIdle() {
          const provider = yield* SmtpProvider;

          yield* provider.send(smtp, emailTo("t0@example.com"));
          assert.strictEqual(guard.checks(), 1);
          assert.strictEqual(server.connections(), 1);

          yield* TestClock.adjust("20 seconds");
          yield* provider.send(smtp, emailTo("t20@example.com"));
          assert.strictEqual(guard.checks(), 1);
          assert.strictEqual(server.connections(), 1);

          yield* TestClock.adjust("20 seconds");
          yield* provider.send(smtp, emailTo("t40@example.com"));
          assert.strictEqual(guard.checks(), 1);
          assert.strictEqual(server.connections(), 1);

          yield* TestClock.adjust("21 seconds");
          yield* provider.send(smtp, emailTo("t61@example.com"));

          const firstClosed = server.closedSocketAt(0);

          assert.isDefined(firstClosed);
          yield* firstClosed.await;
          assert.strictEqual(guard.checks(), 2);
          assert.strictEqual(server.connections(), 2);

          yield* TestClock.adjust("31 seconds");
          yield* provider.send(smtp, emailTo("idle-expired@example.com"));

          const secondClosed = server.closedSocketAt(1);

          assert.isDefined(secondClosed);
          yield* secondClosed.await;
          assert.strictEqual(guard.checks(), 3);
          assert.strictEqual(server.connections(), 3);
        }).pipe(
          Effect.provide(smtpProviderLayer().pipe(Layer.provide(guard.layer)))
        );
      })
  );

  it.effect(
    "evicts and closes the pool on server or auth errors while keeping it alive on recipient SendBounced",
    () =>
      Effect.gen(function* errorEvictionVsBounce() {
        let shouldDropNextMessage = false;

        const server = yield* mockPoolingServer({
          afterMessage: (socket) => {
            if (shouldDropNextMessage) {
              shouldDropNextMessage = false;
              socket.destroy();

              return;
            }

            socket.write("250 OK\r\n");
          },
          replyTo: (line, command) => {
            if (command === "RCPT" && line.includes("bounce@example.com")) {
              return "550 5.1.1 User unknown";
            }

            return everythingOk(command);
          },
        });

        const guard = countingLocalGuard();
        const smtp = toLocal(server.port);

        yield* Effect.gen(function* runErrorCases() {
          const provider = yield* SmtpProvider;

          yield* provider.send(smtp, emailTo("ok-1@example.com"));
          assert.strictEqual(guard.checks(), 1);

          const bounced = yield* provider
            .send(smtp, emailTo("bounce@example.com"))
            .pipe(Effect.flip);

          if (bounced._tag !== "SendBounced") {
            return assert.fail(`Expected SendBounced, got ${bounced._tag}`);
          }

          assert.strictEqual(bounced.kind, "hard-bounce");

          yield* provider.send(smtp, emailTo("ok-2@example.com"));
          assert.strictEqual(guard.checks(), 1);

          shouldDropNextMessage = true;

          const dropped = yield* provider
            .send(smtp, emailTo("drop@example.com"))
            .pipe(Effect.flip);

          if (dropped._tag !== "SendFailed") {
            return assert.fail(`Expected SendFailed, got ${dropped._tag}`);
          }

          assert.strictEqual(dropped.reason, "unreachable");

          yield* provider.send(smtp, emailTo("recovered@example.com"));
          assert.strictEqual(guard.checks(), 2);
        }).pipe(
          Effect.provide(smtpProviderLayer().pipe(Layer.provide(guard.layer)))
        );

        let allowAuth = false;

        const authServer = yield* mockPoolingServer({
          replyTo: (_line, command) => {
            if (command === "EHLO") {
              return "250-local.test\r\n250 AUTH PLAIN";
            }

            if (command === "AUTH") {
              return allowAuth
                ? "235 Authentication successful"
                : "535 5.7.8 Authentication failed";
            }

            return everythingOk(command);
          },
        });

        const authGuard = countingLocalGuard();

        const authSmtp: SmtpSettings = {
          credentials: Option.some({
            password: Redacted.make("secret"),
            username: Redacted.make("sender"),
          }),
          server: { host: LOCAL_HOST, port: authServer.port, security: "none" },
        };

        yield* Effect.gen(function* runAuthEviction() {
          const provider = yield* SmtpProvider;

          const authFailed = yield* provider
            .send(authSmtp, emailTo("auth-fail@example.com"))
            .pipe(Effect.flip);

          if (authFailed._tag !== "SendFailed") {
            return assert.fail(`Expected SendFailed, got ${authFailed._tag}`);
          }

          assert.strictEqual(authFailed.reason, "auth");
          assert.strictEqual(authGuard.checks(), 1);

          allowAuth = true;

          yield* provider.send(authSmtp, emailTo("auth-ok@example.com"));
          assert.strictEqual(authGuard.checks(), 2);
        }).pipe(
          Effect.provide(
            smtpProviderLayer().pipe(Layer.provide(authGuard.layer))
          )
        );
      })
  );

  it.effect("evicts the least recently used pool when exceeding 64 pools", () =>
    Effect.gen(function* lruEviction() {
      const server = yield* mockPoolingServer({
        replyTo: (_line, command) => {
          if (command === "EHLO") {
            return "250-local.test\r\n250 AUTH PLAIN";
          }

          if (command === "AUTH") {
            return "235 Authentication successful";
          }

          return everythingOk(command);
        },
      });

      const guard = countingLocalGuard();

      const settingsForIndex = (index: number) =>
        ({
          credentials: Option.some({
            password: Redacted.make(`pass-${index}`),
            username: Redacted.make(`user-${index}`),
          }),
          server: { host: LOCAL_HOST, port: server.port, security: "none" },
        }) satisfies SmtpSettings;

      yield* Effect.gen(function* fillAndEvict() {
        const provider = yield* SmtpProvider;

        const indices = Array.from({ length: 64 }, (_unused, index) => index);

        for (const index of indices) {
          yield* provider.send(
            settingsForIndex(index),
            emailTo(`u${index}@example.com`)
          );
        }

        assert.strictEqual(guard.checks(), 64);

        yield* provider.send(
          settingsForIndex(0),
          emailTo("touch-0@example.com")
        );
        assert.strictEqual(guard.checks(), 64);

        yield* provider.send(settingsForIndex(64), emailTo("u64@example.com"));
        assert.strictEqual(guard.checks(), 65);

        const evictedClosed = server.closedSocketAt(1);

        assert.isDefined(evictedClosed);
        yield* evictedClosed.await;

        yield* provider.send(
          settingsForIndex(0),
          emailTo("still-warm-0@example.com")
        );
        assert.strictEqual(guard.checks(), 65);

        yield* provider.send(
          settingsForIndex(1),
          emailTo("reopened-1@example.com")
        );
        assert.strictEqual(guard.checks(), 66);
      }).pipe(
        Effect.provide(smtpProviderLayer().pipe(Layer.provide(guard.layer)))
      );
    })
  );

  it.effect(
    "closes all pooled transports cleanly when the Layer scope shuts down",
    () =>
      Effect.gen(function* scopeReleaseClosesPools() {
        const server = yield* mockPoolingServer();
        const guard = countingLocalGuard();
        const scope = yield* Scope.make();

        const services = yield* Layer.buildWithScope(
          smtpProviderLayer().pipe(Layer.provide(guard.layer)),
          scope
        );

        const provider = yield* Effect.service(SmtpProvider).pipe(
          Effect.provide(services)
        );

        yield* provider.send(toLocal(server.port), emailTo("open@example.com"));
        assert.strictEqual(server.openSockets(), 1);

        const firstClosed = server.closedSocketAt(0);

        assert.isDefined(firstClosed);

        yield* Scope.close(scope, Exit.void);
        yield* firstClosed.await;
        assert.strictEqual(server.openSockets(), 0);
      })
  );

  it.effect(
    "redacts SMTP username and password from SendFailed.detail when echoed by the server",
    () =>
      Effect.gen(function* redactsCredentialsFromError() {
        const secretUser = "user-aaaaaaaa";
        const secretPass = "pass-aaaaaaaa";

        const port = yield* scriptedServer(
          (command) => {
            if (command === "EHLO") {
              return "250-local.test\r\n250 AUTH PLAIN";
            }

            if (command === "AUTH") {
              return `535 Authentication failed for ${secretUser} using ${secretPass}`;
            }

            return everythingOk(command);
          },
          (socket) => socket.write("250 OK\r\n")
        );

        const guard = countingLocalGuard();

        const smtp: SmtpSettings = {
          credentials: Option.some({
            password: Redacted.make(secretPass),
            username: Redacted.make(secretUser),
          }),
          server: { host: LOCAL_HOST, port, security: "none" },
        };

        const error = yield* Effect.gen(function* sendWithEchoedCreds() {
          const provider = yield* SmtpProvider;

          return yield* provider.send(smtp, emailTo("alice@example.com"));
        }).pipe(
          Effect.provide(smtpProviderLayer().pipe(Layer.provide(guard.layer))),
          Effect.flip
        );

        assert.strictEqual(error._tag, "SendFailed");

        if (error._tag === "SendFailed") {
          assert.notInclude(error.detail, secretUser);
          assert.notInclude(error.detail, secretPass);
        }
      })
  );

  it.effect(
    "closes the underlying SMTPConnection socket when verify() is cancelled mid-handshake",
    () =>
      Effect.gen(function* verifyClosesSocketOnCancel() {
        const connected = yield* Latch.make();
        const closed = yield* Latch.make();

        const port = yield* localServer((socket) => {
          socket.once("close", () => {
            Effect.runSync(closed.open);
          });
          Effect.runSync(connected.open);
        });

        const guard = countingLocalGuard();

        const fiber = yield* Effect.gen(function* runVerify() {
          const provider = yield* SmtpProvider;

          return yield* provider.verify(toLocal(port));
        }).pipe(
          Effect.provide(smtpProviderLayer().pipe(Layer.provide(guard.layer))),
          Effect.forkChild
        );

        yield* connected.await;
        yield* Fiber.interrupt(fiber);
        yield* closed.await;
      })
  );
});
