import { Buffer } from "node:buffer";
import { once } from "node:events";
import { createServer } from "node:net";

import { assert, describe, it } from "@effect/vitest";
import { OutboundGuard, SmtpProvider } from "@repo/core";
import { Effect, Layer, Option, Predicate, Redacted } from "effect";
import { NetAddress } from "effect/net";

import { smtpProviderLayer } from "../src/smtp.ts";

describe("SMTP credential redaction", () => {
  it.effect(
    "redacts base64-encoded AUTH LOGIN credentials and AUTH PLAIN tokens echoed in server errors",
    () =>
      Effect.gen(function* redactsEncodedCredentials() {
        const username = "smtp-user@acme.example";
        const password = "ultra-secret-smtp-password";
        const encodedUser = Buffer.from(username, "utf-8").toString("base64");
        const encodedPass = Buffer.from(password, "utf-8").toString("base64");

        const encodedPlain = Buffer.from(
          `\u0000${username}\u0000${password}`,
          "utf-8"
        ).toString("base64");

        const server = createServer((socket) => {
          socket.setEncoding("utf-8");
          let stage: "ehlo" | "auth-user" | "auth-pass" = "ehlo";
          let pending = "";

          socket.write("220 fake.smtp.test ESMTP\r\n");

          socket.on("data", (chunk: string) => {
            pending += chunk;

            for (;;) {
              const idx = pending.indexOf("\r\n");

              if (idx === -1) {
                break;
              }

              const line = pending.slice(0, idx);
              pending = pending.slice(idx + 2);

              if (stage === "ehlo" && /^EHLO\b/iu.test(line)) {
                socket.write("250-fake.smtp.test\r\n250 AUTH LOGIN\r\n");
              } else if (stage === "ehlo" && /^AUTH LOGIN\b/iu.test(line)) {
                stage = "auth-user";
                socket.write("334 VXNlcm5hbWU6\r\n");
              } else if (stage === "auth-user") {
                stage = "auth-pass";
                socket.write("334 UGFzc3dvcmQ6\r\n");
              } else if (stage === "auth-pass") {
                socket.write(
                  `535 5.7.8 Auth failed for ${encodedUser} ${encodedPass} ${encodedPlain} ${username} ${password}\r\n`
                );
              }
            }
          });
        });

        const port = yield* Effect.promise(async () => {
          server.listen(0, "127.0.0.1");
          await once(server, "listening");
          const address = server.address();

          if (address === null || Predicate.isString(address)) {
            throw new Error("Expected TCP server address");
          }

          return address.port;
        });

        try {
          const guardLayer = Layer.succeed(OutboundGuard, {
            check: (_host, targetPort) =>
              Effect.succeed(
                NetAddress.inetAddressFromIpStringUnsafe(
                  "127.0.0.1",
                  targetPort
                )
              ),
          });

          const error = yield* SmtpProvider.pipe(
            Effect.flatMap((smtp) =>
              smtp.verify({
                credentials: Option.some({
                  password: Redacted.make(password),
                  username: Redacted.make(username),
                }),
                server: {
                  host: "127.0.0.1",
                  port,
                  security: "none",
                },
              })
            ),
            Effect.flip,
            Effect.provide(smtpProviderLayer().pipe(Layer.provide(guardLayer)))
          );

          assert.strictEqual(error._tag, "SendFailed");
          assert.notInclude(error.detail, username);
          assert.notInclude(error.detail, password);
          assert.notInclude(error.detail, encodedUser);
          assert.notInclude(error.detail, encodedPass);
          assert.notInclude(error.detail, encodedPlain);
          assert.include(error.detail, "[redacted]");
        } finally {
          yield* Effect.promise(async () => {
            const closed = once(server, "close");

            server.close();
            await closed;
          });
        }
      })
  );
});
