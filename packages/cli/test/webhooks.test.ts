import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { runCli } from "../src/cli.ts";
import { EXIT_CODES } from "../src/constants.ts";
import { isJsonObject, parseJsonText } from "../src/json.ts";
import { startWebhookListener } from "../src/webhooks/commands.ts";
import {
  MAILQUILT_SIGNATURE_HEADER,
  MAILQUILT_TIMESTAMP_HEADER,
  signMailquiltWebhook,
  verifyWebhookSignature,
} from "../src/webhooks/signatures.ts";
import { createTestIo } from "./helpers.ts";

describe("mailquilt webhooks listen & trigger", () => {
  it("verifies canonical single-header and legacy two-header HMAC-SHA256 webhook signatures", () => {
    const secret = "whsec_aaaa_aaaa_aaaa";
    const body = JSON.stringify({ type: "contact.created" });
    const now = 1_766_700_000;
    const signed = signMailquiltWebhook(secret, body, now);

    const canonicalHeaders = new Headers({
      [MAILQUILT_SIGNATURE_HEADER]: signed.signature,
    });

    const v1Part = signed.signature.split(",")[1] ?? "";

    const legacyTwoHeader = new Headers({
      [MAILQUILT_SIGNATURE_HEADER]: v1Part,
      [MAILQUILT_TIMESTAMP_HEADER]: signed.timestamp,
    });

    const tamperedHeaders = new Headers({
      [MAILQUILT_SIGNATURE_HEADER]: `t=${signed.timestamp},v1=${"0".repeat(64)}`,
    });

    expect({
      canonicalValid: verifyWebhookSignature({
        headers: canonicalHeaders,
        nowSeconds: now + 5,
        rawBody: body,
        secret,
      }),
      expired: verifyWebhookSignature({
        headers: canonicalHeaders,
        nowSeconds: now + 3600,
        rawBody: body,
        secret,
      }).status,
      invalid: verifyWebhookSignature({
        headers: tamperedHeaders,
        nowSeconds: now,
        rawBody: body,
        secret,
      }).status,
      legacyValid: verifyWebhookSignature({
        headers: legacyTwoHeader,
        nowSeconds: now + 5,
        rawBody: body,
        secret,
      }),
      missing: verifyWebhookSignature({
        headers: new Headers(),
        nowSeconds: now,
        rawBody: body,
        secret,
      }).status,
    }).toStrictEqual({
      canonicalValid: {
        reason: null,
        scheme: "mailquilt-v1",
        status: "verified",
      },
      expired: "expired",
      invalid: "invalid",
      legacyValid: {
        reason: null,
        scheme: "mailquilt-v1",
        status: "verified",
      },
      missing: "missing",
    });
  });

  it("listens on an ephemeral localhost port, verifies HMAC, redacts secrets, forwards raw body, supports trigger and replay", async () => {
    const secret = "whsec_bbbb_bbbb_bbbb";

    const receivedByTarget: {
      readonly body: string;
      readonly signature: string | null;
      readonly timestamp: string | null;
    }[] = [];

    const targetServer = Bun.serve({
      async fetch(request) {
        const body = await request.text();

        receivedByTarget.push({
          body,
          signature: request.headers.get(MAILQUILT_SIGNATURE_HEADER),
          timestamp: request.headers.get(MAILQUILT_TIMESTAMP_HEADER),
        });

        return Response.json({ accepted: true }, { status: 202 });
      },
      hostname: "127.0.0.1",
      port: 0,
    });

    let listenerStdout = "";
    let listenerStderr = "";
    const targetUrl = `http://127.0.0.1:${targetServer.port}/hooks`;

    const listener = startWebhookListener({
      fetchImpl: fetch,
      forwardUrl: targetUrl,
      host: "127.0.0.1",
      json: true,
      port: 0,
      replayEnabled: true,
      secret,
      stderr: (chunk) => {
        listenerStderr += chunk;
      },
      stdout: (chunk) => {
        listenerStdout += chunk;
      },
    });

    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-wh-"));

    try {
      const triggerIo = createTestIo({ cwd: tempDir, homeDir: tempDir });

      const triggerExit = await runCli(
        [
          "webhooks",
          "trigger",
          "hard-bounce",
          "--forward",
          `${listener.url}/mailquilt-hook`,
          "--secret",
          secret,
          "--recipient",
          "bounced@example.com",
          "--json",
        ],
        triggerIo.io
      );

      const triggerParsed = parseJsonText(triggerIo.getStdout());

      const triggerSummary =
        triggerParsed.ok && isJsonObject(triggerParsed.value)
          ? triggerParsed.value
          : null;

      const deliveries = listener.getDeliveries();
      const [firstDelivery] = deliveries;

      const authHeaderResponse = await fetch(`${listener.url}/with-auth`, {
        body: JSON.stringify({ type: "contact.subscribed" }),
        headers: {
          Authorization: "Bearer test_aaaa_aaaa",
          "Content-Type": "application/json",
        },
        method: "POST",
      });

      const replayResponse = await fetch(
        `${listener.url}/__mailquilt/replay/${firstDelivery?.id ?? ""}`,
        { method: "POST" }
      );

      expect({
        authHeaderStatus: authHeaderResponse.status,
        deliveryEventType: firstDelivery?.eventType,
        deliveryForwardStatus: firstDelivery?.forwardStatus,
        deliveryRedactedSigHeader:
          firstDelivery?.headers[MAILQUILT_SIGNATURE_HEADER],
        deliverySigStatus: firstDelivery?.signature.status,
        leakedAuthToken: listenerStdout.includes("test_aaaa_aaaa"),
        leakedSecretInListener: listenerStdout.includes(secret),
        leakedSecretInTrigger: triggerIo.getStdout().includes(secret),
        listenerStderr,
        replayedBodyMatches:
          receivedByTarget[2]?.body === receivedByTarget[0]?.body,
        replayStatus: replayResponse.status,
        targetBodyHasRecipient:
          receivedByTarget[0]?.body.includes("bounced@example.com") ?? false,
        targetCount: receivedByTarget.length,
        targetHasCanonicalSig: /^t=\d+,v1=[0-9a-f]{64}$/u.test(
          receivedByTarget[0]?.signature ?? ""
        ),
        targetHasTimestamp: receivedByTarget[0]?.timestamp !== null,
        triggerExit,
        triggerOk: triggerSummary?.ok,
        triggerSigned: triggerSummary?.signed,
        triggerStatus: triggerSummary?.status,
      }).toStrictEqual({
        authHeaderStatus: 200,
        deliveryEventType: "hard-bounce",
        deliveryForwardStatus: 202,
        deliveryRedactedSigHeader: "[REDACTED]",
        deliverySigStatus: "verified",
        leakedAuthToken: false,
        leakedSecretInListener: false,
        leakedSecretInTrigger: false,
        listenerStderr: "",
        replayedBodyMatches: true,
        replayStatus: 200,
        targetBodyHasRecipient: true,
        targetCount: 3,
        targetHasCanonicalSig: true,
        targetHasTimestamp: false,
        triggerExit: EXIT_CODES.OK,
        triggerOk: true,
        triggerSigned: true,
        triggerStatus: 200,
      });
    } finally {
      await listener.stop();
      await targetServer.stop(true);
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("enforces 1 MiB body limit, rejects empty host or non-loopback --replay, and preserves --forward trailing slashes", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "mq-cli-wh-guard-"));

    let listenerLog = "";

    const listener = startWebhookListener({
      fetchImpl: fetch,
      host: "127.0.0.1",
      json: true,
      port: 0,
      replayEnabled: false,
      stderr: (chunk) => {
        listenerLog += chunk;
      },
      stdout: (chunk) => {
        listenerLog += chunk;
      },
    });

    try {
      const oversizedPayload = "a".repeat(1024 * 1024 + 1);

      const oversizedResponse = await fetch(`${listener.url}/oversized`, {
        body: oversizedPayload,
        headers: { "Content-Type": "text/plain" },
        method: "POST",
      });

      const emptyHostIo = createTestIo({ cwd: tempDir, homeDir: tempDir });

      const emptyHostExit = await runCli(
        ["webhooks", "listen", "--host", "   "],
        emptyHostIo.io
      );

      const remoteReplayIo = createTestIo({ cwd: tempDir, homeDir: tempDir });

      const remoteReplayExit = await runCli(
        ["webhooks", "listen", "--host", "0.0.0.0", "--replay"],
        remoteReplayIo.io
      );

      let capturedUrl = "";
      let capturedRedirect: RequestInit["redirect"] | undefined;
      let capturedHasSignal = false;

      const spyImpl = (input: Request | string | URL, init?: RequestInit) => {
        capturedUrl = input instanceof Request ? input.url : String(input);
        capturedRedirect = init?.redirect;
        capturedHasSignal = init?.signal instanceof AbortSignal;

        return Promise.resolve(Response.json({ ok: true }, { status: 200 }));
      };

      // SAFETY: Mock fetch satisfies the fetch signature for CLI webhook trigger tests.
      const spyFetch = spyImpl as typeof fetch;

      const triggerIo = createTestIo({
        cwd: tempDir,
        fetchImpl: spyFetch,
        homeDir: tempDir,
      });

      const triggerExit = await runCli(
        [
          "webhooks",
          "trigger",
          "contact.created",
          "--forward",
          "http://127.0.0.1:4040/hooks/",
          "--json",
        ],
        triggerIo.io
      );

      expect({
        bufferedAfterOversized: listener.getDeliveries().length,
        capturedHasSignal,
        capturedRedirect,
        capturedUrl,
        emptyHostExit,
        listenerLogEmpty: listenerLog.length === 0,
        oversizedStatus: oversizedResponse.status,
        remoteReplayExit,
        remoteReplayMentionsLoopback: remoteReplayIo
          .getStderr()
          .toLowerCase()
          .includes("loopback"),
        triggerExit,
      }).toStrictEqual({
        bufferedAfterOversized: 0,
        capturedHasSignal: true,
        capturedRedirect: "manual",
        capturedUrl: "http://127.0.0.1:4040/hooks/",
        emptyHostExit: EXIT_CODES.USAGE,
        listenerLogEmpty: true,
        oversizedStatus: 413,
        remoteReplayExit: EXIT_CODES.USAGE,
        remoteReplayMentionsLoopback: true,
        triggerExit: EXIT_CODES.OK,
      });
    } finally {
      await listener.stop();
      rmSync(tempDir, { force: true, recursive: true });
    }
  });
});
