import { assert, layer } from "@effect/vitest";
import { INVITATION_PREVIEW_LIMIT } from "@repo/domain";
import { Effect } from "effect";

import { send, uniqueIp } from "./accounts.ts";
import { TestApp, TRUSTED_IP_HEADER } from "./harness.ts";

layer(TestApp, { timeout: "2 minutes" })(
  "Invitation preview IP rate limit",
  (test) => {
    test.effect(
      "enforces 30/min/IP on GET /api/invitations/preview with RateLimit and Retry-After headers",
      () =>
        Effect.gen(function* rateLimitInvitationPreview() {
          const ip = uniqueIp();

          for (
            let attempt = 0;
            attempt < INVITATION_PREVIEW_LIMIT.max;
            attempt += 1
          ) {
            const response = yield* send(
              "GET",
              "/api/invitations/preview?token=invalid-token",
              { headers: { [TRUSTED_IP_HEADER]: ip } }
            );

            assert.strictEqual(response.status, 404);
            assert.strictEqual(
              response.headers.get("ratelimit-limit"),
              String(INVITATION_PREVIEW_LIMIT.max)
            );
            assert.isNotNull(response.headers.get("ratelimit-remaining"));
            assert.isNotNull(response.headers.get("ratelimit-reset"));
          }

          const limited = yield* send(
            "GET",
            "/api/invitations/preview?token=invalid-token",
            { headers: { [TRUSTED_IP_HEADER]: ip } }
          );

          assert.strictEqual(limited.status, 429);
          assert.strictEqual(
            limited.headers.get("ratelimit-limit"),
            String(INVITATION_PREVIEW_LIMIT.max)
          );
          assert.strictEqual(limited.headers.get("ratelimit-remaining"), "0");
          assert.isNotNull(limited.headers.get("ratelimit-reset"));
          assert.isNotNull(limited.headers.get("retry-after"));
        })
    );
  }
);
