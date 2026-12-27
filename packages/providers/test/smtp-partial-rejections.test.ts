import { once } from "node:events";
import { createServer } from "node:net";
import type { AddressInfo, Socket } from "node:net";

import { assert, describe, it } from "@effect/vitest";
import type { OutgoingEmail, SmtpSettings } from "@repo/core";
import {
  outboundGuardLayer,
  SendBounced,
  SendDeferred,
  SmtpProvider,
} from "@repo/core";
import { Effect, Layer, Option } from "effect";
import { AddressResolver, Dns } from "effect/net";

import { smtpProviderLayer } from "../src/smtp.ts";

const LOCAL_HOST = "local.test";
const END_OF_DATA = "\r\n.\r\n";

const everythingOk = (command: string) => {
  if (command === "EHLO" || command === "HELO") {
    return "250 local.test";
  }

  if (command === "QUIT") {
    return "221 Bye";
  }

  return "250 OK";
};

const rcptServer = (
  replies: Readonly<Record<string, string>>,
  mailFromReply?: string
) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const server = createServer((socket: Socket) => {
        let message: string | undefined;

        socket.write("220 local.test ESMTP\r\n");
        socket.on("data", (chunk) => {
          const text = chunk.toString();

          if (message !== undefined) {
            message += text;

            if (message.includes(END_OF_DATA)) {
              message = undefined;
              socket.write("250 2.0.0 OK queued\r\n");
            }

            return;
          }

          for (const line of text.split("\r\n").filter(Boolean)) {
            const command = line.split(" ")[0]?.toUpperCase() ?? "";

            if (command === "MAIL" && mailFromReply !== undefined) {
              socket.write(`${mailFromReply}\r\n`);
            } else if (command === "RCPT") {
              const match = /<(?<addr>[^>]+)>/u.exec(line);
              const addr = match?.groups?.addr?.toLowerCase() ?? "";
              socket.write(`${replies[addr] ?? "250 OK"}\r\n`);
            } else if (command === "DATA") {
              message = "";
              socket.write("354 Go ahead\r\n");
            } else {
              socket.write(`${everythingOk(command)}\r\n`);
            }
          }
        });
      }).listen(0, "127.0.0.1");

      await once(server, "listening");

      return server;
    }),
    (server) => Effect.sync(() => server.close())
  ).pipe(
    // SAFETY: a server listening on a TCP address reports it as an AddressInfo.
    Effect.map((server) => (server.address() as AddressInfo).port)
  );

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

const sendLocal = (port: number, email: OutgoingEmail) => {
  const settings: SmtpSettings = {
    credentials: Option.none(),
    server: { host: LOCAL_HOST, port, security: "none" },
  };

  return Effect.gen(function* sendOverLocalSmtp() {
    const provider = yield* SmtpProvider;

    return yield* provider.send(settings, email);
  }).pipe(Effect.provide(localSmtpLayer));
};

const emailTo = (to: string) =>
  ({
    from: { email: "news@acme.example", name: null },
    subject: "Hello",
    text: "Hello from Mailquilt",
    to,
  }) satisfies OutgoingEmail;

describe("SMTP multi-recipient partial rejections", () => {
  it.effect(
    "surfaces rejected cc and bcc recipients with bounce classifications when primary to is accepted",
    () =>
      Effect.gen(function* partialCcBccRejections() {
        const port = yield* rcptServer({
          "bad-cc@example.com": "550 5.1.1 User unknown",
          "full-bcc@example.com": "552 5.2.2 Mailbox full",
          "ok@example.com": "250 OK",
          "policy@example.com": "550 5.7.1 Blocked by policy",
        });

        const sent = yield* sendLocal(port, {
          ...emailTo("ok@example.com"),
          bcc: ["full-bcc@example.com", "policy@example.com"],
          cc: ["bad-cc@example.com"],
        });

        assert.isString(sent.messageId);
        assert.deepStrictEqual(
          sent.rejectedRecipients?.map((item) => ({
            bounceKind: item.bounceKind,
            email: item.email,
          })),
          [
            { bounceKind: "hard-bounce", email: "bad-cc@example.com" },
            { bounceKind: "soft-bounce", email: "full-bcc@example.com" },
            { bounceKind: null, email: "policy@example.com" },
          ]
        );
        assert.include(sent.rejectedRecipients?.[0]?.detail ?? "", "550 5.1.1");
      })
  );

  it.effect(
    "surfaces rejected primary to recipient without failing when a cc recipient is accepted",
    () =>
      Effect.gen(function* rejectedPrimaryToWithAcceptedCc() {
        const port = yield* rcptServer({
          "cc-ok@example.com": "250 OK",
          "to-bad@example.com": "550 5.1.1 No such user",
        });

        const sent = yield* sendLocal(port, {
          ...emailTo("to-bad@example.com"),
          cc: ["cc-ok@example.com"],
        });

        assert.isString(sent.messageId);
        assert.deepStrictEqual(
          sent.rejectedRecipients?.map((item) => ({
            bounceKind: item.bounceKind,
            email: item.email,
          })),
          [{ bounceKind: "hard-bounce", email: "to-bad@example.com" }]
        );
      })
  );

  it.effect(
    "attaches per-recipient bounce classifications to SendBounced when every recipient is rejected",
    () =>
      Effect.gen(function* allRecipientsRejected() {
        const port = yield* rcptServer({
          "cc-bad@example.com": "550 5.1.1 User unknown",
          "to-bad@example.com": "550 5.1.1 User unknown",
        });

        const error = yield* Effect.flip(
          sendLocal(port, {
            ...emailTo("to-bad@example.com"),
            cc: ["cc-bad@example.com"],
          })
        );

        assert.instanceOf(error, SendBounced);
        assert.strictEqual(error.kind, "hard-bounce");
        assert.deepStrictEqual(
          error.rejectedRecipients?.map((item) => ({
            bounceKind: item.bounceKind,
            email: item.email,
          })),
          [
            { bounceKind: "hard-bounce", email: "to-bad@example.com" },
            { bounceKind: "hard-bounce", email: "cc-bad@example.com" },
          ]
        );
      })
  );

  it.effect(
    "preserves hard-bounce SendBounced classification when a later rejected recipient returns a non-bounce policy 550",
    () =>
      Effect.gen(function* mixedAllRejectedLastPolicy() {
        const port = yield* rcptServer({
          "cc-policy@example.com": "550 5.7.1 Blocked by policy",
          "to-bad@example.com": "550 5.1.1 User unknown",
        });

        const error = yield* Effect.flip(
          sendLocal(port, {
            ...emailTo("to-bad@example.com"),
            cc: ["cc-policy@example.com"],
          })
        );

        assert.instanceOf(error, SendBounced);
        assert.strictEqual(error.kind, "hard-bounce");
        assert.deepStrictEqual(
          error.rejectedRecipients?.map((item) => ({
            bounceKind: item.bounceKind,
            email: item.email,
          })),
          [
            { bounceKind: "hard-bounce", email: "to-bad@example.com" },
            { bounceKind: null, email: "cc-policy@example.com" },
          ]
        );
      })
  );

  it.effect(
    "defers every email when the server returns a 4xx reply to MAIL FROM",
    () =>
      Effect.gen(function* mailFromFourXx() {
        const port = yield* rcptServer(
          {},
          "451 4.7.0 Sender throttled, try again later"
        );

        const error = yield* Effect.flip(
          sendLocal(port, emailTo("mail-451@example.com"))
        );

        assert.instanceOf(error, SendDeferred);
        assert.strictEqual(error.everyEmail, true);
        assert.include(error.failed.detail, "451 4.7.0 Sender throttled");
      })
  );
});
