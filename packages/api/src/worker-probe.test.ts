import { assert, describe, it } from "@effect/vitest";
import { DatabaseHealth, MetricsConfig } from "@repo/core";
import { DatabaseUnreachable } from "@repo/domain";
import { Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServer } from "effect/http";

import { API_ROUTER_CONFIG } from "./api.ts";
import { API_CSP } from "./security-headers.ts";
import { WorkerProbeLive } from "./worker-probe.ts";

describe("WorkerProbeLive database readiness probe", () => {
  it("returns 503 DatabaseUnreachable with security headers when the database is unreachable", async () => {
    const app = HttpRouter.toWebHandler(
      WorkerProbeLive.pipe(
        HttpRouter.provideRequest(
          Layer.mergeAll(
            Layer.succeed(DatabaseHealth, {
              check: Effect.fail(new DatabaseUnreachable()),
            }),
            Layer.succeed(MetricsConfig, { secret: Option.none() })
          )
        ),
        Layer.provide(HttpServer.layerServices)
      ),
      { disableLogger: true, routerConfig: API_ROUTER_CONFIG }
    );

    try {
      const response = await app.handler(
        new Request("http://127.0.0.1:3000/health")
      );

      assert.strictEqual(response.status, 503);
      assert.strictEqual(
        response.headers.get("content-type"),
        "application/json"
      );
      assert.strictEqual(response.headers.get("x-frame-options"), "DENY");
      assert.strictEqual(
        response.headers.get("content-security-policy"),
        API_CSP
      );
      assert.deepStrictEqual(await response.json(), {
        _tag: "DatabaseUnreachable",
      });
    } finally {
      await app.dispose();
    }
  });
});
