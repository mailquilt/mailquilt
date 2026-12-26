import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { RequestListener } from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { assert, describe, it } from "@effect/vitest";
import { Effect, Predicate } from "effect";

import { nodePinnedHttpsRequest } from "../src/live-import-http.ts";

const CERT_HOST = "lists.test";

const makeTestCertificate = () => {
  const directory = mkdtempSync(path.join(tmpdir(), "live-import-tls-"));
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

const startTestHttpsServer = (handler: RequestListener) =>
  Effect.promise(async () => {
    const server = https.createServer(
      {
        cert: TEST_CERT.certificate,
        key: TEST_CERT.key,
      },
      handler
    );

    server.listen(0, "127.0.0.1");
    await once(server, "listening");

    const address = server.address();

    if (address === null || Predicate.isString(address)) {
      throw new Error("Expected TCP server address");
    }

    const { port } = address satisfies AddressInfo;

    return {
      close: () =>
        Effect.promise(async () => {
          server.closeAllConnections();
          server.close();
          await once(server, "close");
        }),
      port,
    };
  });

describe(nodePinnedHttpsRequest, () => {
  it.effect(
    "destroys socket immediately on non-2xx responses without draining body, fails immediately on truncated 200 streams, and reads complete 200 responses over pinned TLS",
    () =>
      Effect.gen(function* testPinnedHttpsLifecycle() {
        const non2xxClosed = Promise.withResolvers<undefined>();

        const server = yield* startTestHttpsServer((req, res) => {
          if (req.url === "/non-2xx") {
            res.on("close", () => {
              non2xxClosed.resolve(undefined);
            });
            res.writeHead(500, { "content-type": "text/plain" });
            res.write("error header chunk");

            return;
          }

          if (req.url === "/truncated-200") {
            res.writeHead(200, {
              "content-length": "1024",
              "content-type": "application/json",
            });
            res.write('{"partial":true');
            res.socket?.destroy();

            return;
          }

          res.writeHead(200, { "content-type": "application/json" });
          res.end('{"ok":true}');
        });

        try {
          const non2xx = yield* nodePinnedHttpsRequest({
            ca: TEST_CERT.certificate,
            checkedIp: "127.0.0.1",
            family: 4,
            headers: {},
            hostname: CERT_HOST,
            maxBytes: 4096,
            path: "/non-2xx",
            port: server.port,
            timeoutMs: 15_000,
            vendorLabel: "listmonk",
          });

          assert.deepStrictEqual(non2xx, { body: "", status: 500 });
          yield* Effect.promise(() => non2xxClosed.promise);

          const truncated = yield* Effect.flip(
            nodePinnedHttpsRequest({
              ca: TEST_CERT.certificate,
              checkedIp: "127.0.0.1",
              family: 4,
              headers: {},
              hostname: CERT_HOST,
              maxBytes: 4096,
              path: "/truncated-200",
              port: server.port,
              timeoutMs: 15_000,
              vendorLabel: "listmonk",
            })
          );

          assert.strictEqual(truncated._tag, "LiveImportFailed");
          assert.strictEqual(truncated.reason, "unreachable");

          const ok = yield* nodePinnedHttpsRequest({
            ca: TEST_CERT.certificate,
            checkedIp: "127.0.0.1",
            family: 4,
            headers: {},
            hostname: CERT_HOST,
            maxBytes: 4096,
            path: "/ok",
            port: server.port,
            timeoutMs: 15_000,
            vendorLabel: "listmonk",
          });

          assert.deepStrictEqual(ok, {
            body: '{"ok":true}',
            contentType: "application/json",
            status: 200,
          });
        } finally {
          yield* server.close();
        }
      })
  );
});
