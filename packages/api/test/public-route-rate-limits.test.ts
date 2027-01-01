import { readFileSync } from "node:fs";
import path from "node:path";

import { assert, describe, it } from "@effect/vitest";

const SRC_DIR = path.resolve(import.meta.dirname, "../src");

const ROUTE_POLICY = new Map<
  string,
  | { readonly kind: "rate-limited"; readonly marker: string }
  | { readonly kind: "exempt"; readonly reason: string }
>([
  ["archive/routes.ts", { kind: "rate-limited", marker: "consumeRateLimit" }],
  ["auth/routes.ts", { kind: "rate-limited", marker: "BetterAuth" }],
  ["confirm/routes.ts", { kind: "rate-limited", marker: "consumeRateLimit" }],
  [
    "images.ts",
    {
      kind: "exempt",
      reason: "GET/HEAD public immutable image asset serving",
    },
  ],
  [
    "legal/routes.ts",
    {
      kind: "exempt",
      reason: "Static precompressed legal and abuse-reporting pages",
    },
  ],
  ["mcp/routes.ts", { kind: "rate-limited", marker: "consumeRateLimit" }],
  [
    "metrics.ts",
    {
      kind: "exempt",
      reason: "Internal secret-protected Prometheus metrics endpoint",
    },
  ],
  [
    "onboarding-unsubscribe/routes.ts",
    { kind: "rate-limited", marker: "consumeRateLimit" },
  ],
  [
    "openapi.ts",
    { kind: "exempt", reason: "Static precompressed OpenAPI document" },
  ],
  [
    "preferences/routes.ts",
    { kind: "rate-limited", marker: "consumeRateLimit" },
  ],
  ["proofing/routes.ts", { kind: "rate-limited", marker: "consumeRateLimit" }],
  ["reconfirm/routes.ts", { kind: "rate-limited", marker: "consumeRateLimit" }],
  ["signup/routes.ts", { kind: "rate-limited", marker: "submitSignupForm" }],
  [
    "tracking/routes.ts",
    { kind: "rate-limited", marker: "makeInMemoryRateLimiter" },
  ],
  [
    "tracking/tls-allow.ts",
    {
      kind: "exempt",
      reason: "Internal Bearer-secret-protected reverse proxy TLS allow check",
    },
  ],
  [
    "unsubscribe/routes.ts",
    { kind: "rate-limited", marker: "consumeRateLimit" },
  ],
  [
    "webhooks/consent-manager.ts",
    { kind: "rate-limited", marker: "consumeRateLimit" },
  ],
  [
    "webhooks/creem.ts",
    {
      kind: "exempt",
      reason: "HMAC-SHA256 signed billing webhook with event deduplication",
    },
  ],
  [
    "webhooks/incoming.ts",
    { kind: "rate-limited", marker: "receiveIncomingWebhook" },
  ],
  [
    "webhooks/lettermint.ts",
    {
      kind: "exempt",
      reason:
        "HMAC-SHA256 signed Lettermint webhook with replay-ID deduplication",
    },
  ],
  [
    "webhooks/mailgun.ts",
    {
      kind: "exempt",
      reason: "Signed Mailgun webhook with replay-ID deduplication",
    },
  ],
  [
    "webhooks/postmark.ts",
    {
      kind: "exempt",
      reason: "Secret-verified Postmark webhook with replay-ID deduplication",
    },
  ],
  [
    "webhooks/sendgrid.ts",
    {
      kind: "exempt",
      reason: "ECDSA-verified SendGrid webhook with replay-ID deduplication",
    },
  ],
  [
    "webhooks/ses.ts",
    {
      kind: "exempt",
      reason: "SNS signature-verified webhook with replay-ID deduplication",
    },
  ],
  [
    "webhooks/smtp.ts",
    {
      kind: "exempt",
      reason:
        "HMAC-verified SMTP feedback webhook with replay-ID deduplication",
    },
  ],
]);

describe("public route rate-limit inventory", () => {
  it("accounts for every non-HttpApi route module mounted in ApiLive", () => {
    const apiSource = readFileSync(path.join(SRC_DIR, "api.ts"), "utf-8");
    const routeImports: string[] = [];

    for (const match of apiSource.matchAll(
      /from "\.\/(?<file>[^"]+\.ts)";/gu
    )) {
      const file = match.groups?.file ?? "";

      if (
        file.endsWith("routes.ts") ||
        file.startsWith("webhooks/") ||
        file === "images.ts" ||
        file === "metrics.ts" ||
        file === "openapi.ts" ||
        file === "tracking/tls-allow.ts"
      ) {
        routeImports.push(file);
      }
    }

    assert.isAbove(routeImports.length, 10);

    for (const file of routeImports) {
      const policy = ROUTE_POLICY.get(file);

      assert.isDefined(
        policy,
        `Public route module ${file} must declare a rate-limit policy or explicit exemption`
      );

      if (policy.kind === "rate-limited") {
        const source = readFileSync(path.join(SRC_DIR, file), "utf-8");

        assert.include(
          source,
          policy.marker,
          `${file} claims rate-limiting via ${policy.marker} but does not reference it`
        );
      } else {
        assert.isAbove(policy.reason.trim().length, 0);
      }
    }
  });
});
