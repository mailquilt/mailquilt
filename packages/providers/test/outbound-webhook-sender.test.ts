import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { RequestListener } from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { outboundGuardLayer, OutboundWebhookSender } from "@repo/core";
import {
  OUTBOUND_WEBHOOK_RESPONSE_SNIPPET_MAX_BYTES,
  OutboundWebhookDeliveryIdSchema,
} from "@repo/domain";
import { Effect, Layer, Predicate, Result } from "effect";
import { Dns, NetAddress } from "effect/net";
import { describe, expect, it } from "vitest";

import { outboundWebhookSenderLayer } from "../src/outbound-webhook-sender.ts";
import type { PinnedWebhookPostInput } from "../src/outbound-webhook-sender.ts";

const CERT_HOST = "hooks.test";

const makeTestCertificate = () => {
  const directory = mkdtempSync(path.join(tmpdir(), "outbound-webhook-tls-"));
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

const startHttpsServer = async (handler: RequestListener) => {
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

  return {
    close: async () => {
      server.close();
      await once(server, "close");
    },
    port: (address satisfies AddressInfo).port,
  };
};

const DELIVERY_ID = OutboundWebhookDeliveryIdSchema.make(
  "owd_01h455vb4pex5vsknk084sn02q"
);

const staticDnsLayer = (hosts: Readonly<Record<string, readonly string[]>>) =>
  Layer.succeed(
    Dns.Dns,
    Dns.make({
      lookup: (hostname) => {
        const ips = hosts[hostname.toLowerCase()];

        if (ips === undefined || ips.length === 0) {
          return Effect.fail(
            new Dns.DnsError({
              hostname,
              method: "lookup",
              reason: "NotFound",
            })
          );
        }

        return Effect.succeed(
          ips.map((ip) => Result.getOrThrow(NetAddress.ipv4FromString(ip)))
        );
      },
      resolve: () => Effect.succeed([]),
    })
  );

describe(outboundWebhookSenderLayer, () => {
  it("pins HTTPS POST delivery to the OutboundGuard-checked IP and passes signed headers", async () => {
    const captured: PinnedWebhookPostInput[] = [];

    const layer = outboundWebhookSenderLayer({
      post: (input) =>
        Effect.sync(() => {
          captured.push(input);

          return {
            httpStatus: 200,
            ok: true,
            responseSnippet: '{"received":true}',
          };
        }),
    }).pipe(
      Layer.provide(outboundGuardLayer({ blockPrivateNetworks: true })),
      Layer.provide(
        staticDnsLayer({
          "hooks.example.com": ["93.184.216.34"],
        })
      )
    );

    const outcome = await Effect.runPromise(
      Effect.gen(function* runSend() {
        const sender = yield* OutboundWebhookSender;

        yield* sender.validateUrl("https://hooks.example.com/events");

        return yield* sender.send({
          body: '{"event":"webhook.test"}',
          deliveryId: DELIVERY_ID,
          eventType: "webhook.test",
          signatureHeader: "t=1700000000,v1=aaaaaaaaaaaaaaaa",
          url: "https://hooks.example.com/events?env=prod",
        });
      }).pipe(Effect.provide(layer))
    );

    expect(outcome).toStrictEqual({
      httpStatus: 200,
      ok: true,
      responseSnippet: '{"received":true}',
    });
    expect(captured).toHaveLength(1);
    expect({
      checkedIp: captured[0]?.checkedIp,
      deliveryId: captured[0]?.headers["x-mailquilt-delivery-id"],
      event: captured[0]?.headers["x-mailquilt-event"],
      hostname: captured[0]?.hostname,
      path: captured[0]?.path,
      signature: captured[0]?.headers["x-mailquilt-signature"],
    }).toStrictEqual({
      checkedIp: "93.184.216.34",
      deliveryId: DELIVERY_ID,
      event: "webhook.test",
      hostname: "hooks.example.com",
      path: "/events?env=prod",
      signature: "t=1700000000,v1=aaaaaaaaaaaaaaaa",
    });
  });

  it("blocks private, loopback, and metadata IPs at both validateUrl and send time", async () => {
    let calledPost = false;

    const layer = outboundWebhookSenderLayer({
      post: () =>
        Effect.sync(() => {
          calledPost = true;

          return { httpStatus: 200, ok: true, responseSnippet: null };
        }),
    }).pipe(
      Layer.provide(outboundGuardLayer({ blockPrivateNetworks: true })),
      Layer.provide(
        staticDnsLayer({
          "internal.example.com": ["10.0.0.5"],
          "rebind.example.com": ["169.254.169.254"],
        })
      )
    );

    const result = await Effect.runPromise(
      Effect.gen(function* runBlocked() {
        const sender = yield* OutboundWebhookSender;

        const validateBlocked = yield* sender
          .validateUrl("https://internal.example.com/hook")
          .pipe(Effect.flip);

        const sendBlocked = yield* sender.send({
          body: "{}",
          deliveryId: DELIVERY_ID,
          eventType: "webhook.test",
          signatureHeader: "t=1700000000,v1=aaaaaaaaaaaaaaaa",
          url: "https://rebind.example.com/hook",
        });

        return { sendBlocked, validateBlocked };
      }).pipe(Effect.provide(layer))
    );

    expect(calledPost).toBeFalsy();
    expect(result.validateBlocked._tag).toBe("OutboundWebhookUrlBlocked");
    expect(result.sendBlocked.ok).toBeFalsy();
  });

  it("finalizes >4 KiB 200 OK responses as delivered before destroying the request", async () => {
    const largeBody = "a".repeat(
      OUTBOUND_WEBHOOK_RESPONSE_SNIPPET_MAX_BYTES * 8
    );

    const server = await startHttpsServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(largeBody);
    });

    try {
      const layer = outboundWebhookSenderLayer({
        ca: TEST_CERT.certificate,
      }).pipe(
        Layer.provide(outboundGuardLayer({ blockPrivateNetworks: false })),
        Layer.provide(
          staticDnsLayer({
            [CERT_HOST]: ["127.0.0.1"],
          })
        )
      );

      const outcome = await Effect.runPromise(
        Effect.gen(function* sendLargeResponse() {
          const sender = yield* OutboundWebhookSender;

          return yield* sender.send({
            body: '{"event":"webhook.test"}',
            deliveryId: DELIVERY_ID,
            eventType: "webhook.test",
            signatureHeader: "t=1700000000,v1=aaaaaaaaaaaaaaaa",
            url: `https://${CERT_HOST}:${server.port}/large`,
          });
        }).pipe(Effect.provide(layer))
      );

      expect(outcome.ok).toBeTruthy();
      expect(outcome.httpStatus).toBe(200);
      expect(outcome.responseSnippet?.length).toBe(
        OUTBOUND_WEBHOOK_RESPONSE_SNIPPET_MAX_BYTES
      );
    } finally {
      await server.close();
    }
  });

  it("records ok: false when a 200 OK response stream aborts before completing", async () => {
    const server = await startHttpsServer((_req, res) => {
      res.writeHead(200, {
        "content-length": "1024",
        "content-type": "text/plain",
      });
      res.write("partial");
      res.socket?.destroy();
    });

    try {
      const layer = outboundWebhookSenderLayer({
        ca: TEST_CERT.certificate,
      }).pipe(
        Layer.provide(outboundGuardLayer({ blockPrivateNetworks: false })),
        Layer.provide(
          staticDnsLayer({
            [CERT_HOST]: ["127.0.0.1"],
          })
        )
      );

      const outcome = await Effect.runPromise(
        Effect.gen(function* sendTruncatedResponse() {
          const sender = yield* OutboundWebhookSender;

          return yield* sender.send({
            body: '{"event":"webhook.test"}',
            deliveryId: DELIVERY_ID,
            eventType: "webhook.test",
            signatureHeader: "t=1700000000,v1=aaaaaaaaaaaaaaaa",
            url: `https://${CERT_HOST}:${server.port}/truncated`,
          });
        }).pipe(Effect.provide(layer))
      );

      expect(outcome).toStrictEqual({
        errorMessage: "Webhook response stream ended unexpectedly.",
        httpStatus: 200,
        ok: false,
        responseSnippet: null,
      });
    } finally {
      await server.close();
    }
  });
});
