import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { NodeHttpPlatform, NodeServices } from "@effect/platform-node";
import { assert, describe, it } from "@effect/vitest";
import {
  API_CSP,
  API_ROUTER_CONFIG,
  DASHBOARD_CSP,
  SecurityHeadersMiddleware,
} from "@repo/api";
import { PublicPagesUrl, PublicUrl } from "@repo/core";
import { Effect, Exit, Layer, Logger, Schema } from "effect";
import { HttpRouter, HttpServer, HttpServerResponse } from "effect/http";

import {
  makeDashboardLive,
  runBootSequence,
  scrubbedHttpLogger,
  withBootFailureLogging,
} from "./server.ts";

const LogEntrySchema = Schema.fromJsonString(
  Schema.Struct({
    level: Schema.String,
    message: Schema.Unknown,
  })
);

const decodeLogEntry = Schema.decodeUnknownSync(LogEntrySchema);

const recordingJsonLogger = () => {
  const lines: string[] = [];
  const logger = Logger.formatJson.pipe(Logger.map((line) => lines.push(line)));

  return { layer: Logger.layer([logger]), lines };
};

describe("server boot failure logging", () => {
  it.effect(
    "logs once as scrubbed JSON when ObservabilityLive itself fails to build",
    () =>
      Effect.gen(function* testBrokenObservability() {
        const { layer: loggerLayer, lines } = recordingJsonLogger();

        const brokenObservability = Layer.effectDiscard(
          Effect.die(
            new Error(
              "bad OTLP config postgres://u:s3cr3t@db/mq for o'brien@example.com with Bearer tok_secret"
            )
          )
        );

        const exit = yield* withBootFailureLogging(
          Effect.void,
          brokenObservability,
          loggerLayer
        ).pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(exit));
        assert.strictEqual(lines.length, 1);

        const [line = ""] = lines;
        const parsed = decodeLogEntry(line);

        assert.strictEqual(parsed.level, "ERROR");
        assert.include(line, "Server boot failed");
        assert.notInclude(line, "s3cr3t");
        assert.notInclude(line, "o'brien@example.com");
        assert.notInclude(line, "tok_secret");
      })
  );

  it.effect(
    "logs once as scrubbed JSON when inner boot fails and stays silent on interrupt",
    () =>
      Effect.gen(function* testInnerBootFailure() {
        const { layer: loggerLayer, lines } = recordingJsonLogger();

        const exit = yield* withBootFailureLogging(
          Effect.die(new Error("boot failed for mq_live_999 ?token=1.abc.def")),
          Layer.empty,
          loggerLayer
        ).pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(exit));
        assert.strictEqual(lines.length, 1);

        const [line = ""] = lines;

        assert.include(line, "Server boot failed");
        assert.notInclude(line, "mq_live_999");
        assert.notInclude(line, "1.abc.def");

        const interruptExit = yield* withBootFailureLogging(
          Effect.interrupt,
          Layer.empty,
          loggerLayer
        ).pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(interruptExit));
        assert.strictEqual(lines.length, 1);
      })
  );
});

describe(scrubbedHttpLogger, () => {
  it("strips query tokens and scrubs secrets and emails from HTTP defect logs", async () => {
    const { layer: loggerLayer, lines } = recordingJsonLogger();

    const app = HttpRouter.toWebHandler(
      Layer.mergeAll(
        HttpRouter.add(
          "GET",
          "/ok",
          HttpServerResponse.text("ok", { status: 200 })
        ),
        HttpRouter.add(
          "GET",
          "/boom",
          Effect.die(
            new Error(
              "query failed for o'brien@example.com on postgres://admin:p4ss@db/mq with mq_live_secret"
            )
          )
        ),
        SecurityHeadersMiddleware,
        loggerLayer
      ).pipe(Layer.provide(HttpServer.layerServices)),
      { disableLogger: true, middleware: scrubbedHttpLogger }
    );

    try {
      const ok = await app.handler(
        new Request("https://mail.example.com/ok?token=1.secret.token")
      );

      assert.strictEqual(ok.status, 200);

      const boom = await app.handler(
        new Request("https://mail.example.com/boom?token=1.secret.token")
      );

      assert.strictEqual(boom.status, 500);
      assert.strictEqual(lines.length, 2);

      for (const line of lines) {
        assert.notInclude(line, "1.secret.token");
        assert.notInclude(line, "o'brien@example.com");
        assert.notInclude(line, "p4ss");
        assert.notInclude(line, "mq_live_secret");
      }

      assert.include(lines[0] ?? "", "Sent HTTP response");
      assert.include(lines[1] ?? "", "HTTP request failed");
    } finally {
      await app.dispose();
    }
  });
});

describe("makeDashboardLive prefix guard and hosted origin isolation", () => {
  it("returns 404 with token-safe headers on unknown public subpaths and isolates dashboard SPA from PUBLIC_PAGES_URL", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mailquilt-dashboard-"));

    writeFileSync(path.join(dir, "index.html"), "<html>dashboard</html>");
    writeFileSync(path.join(dir, "public-pages.css"), "body{}");
    writeFileSync(path.join(dir, "favicon.svg"), "<svg/>");

    const origins = Layer.mergeAll(
      Layer.succeed(PublicUrl, { origin: "https://app.mailquilt.test" }),
      Layer.succeed(PublicPagesUrl, {
        origin: "https://pages.mailquilt.test",
        separateDomain: true,
      })
    );

    const app = HttpRouter.toWebHandler(
      Layer.mergeAll(
        makeDashboardLive(dir).pipe(Layer.provide(origins)),
        SecurityHeadersMiddleware
      ).pipe(
        Layer.provide(
          Layer.mergeAll(NodeHttpPlatform.layer, NodeServices.layer)
        )
      ),
      { disableLogger: true, routerConfig: API_ROUTER_CONFIG }
    );

    try {
      const spaOnAppHost = await app.handler(
        new Request("https://app.mailquilt.test/organizations/org_123", {
          headers: { accept: "text/html" },
        })
      );

      assert.strictEqual(spaOnAppHost.status, 200);
      assert.strictEqual(
        spaOnAppHost.headers.get("content-security-policy"),
        DASHBOARD_CSP
      );

      const spaOnPublicHost = await app.handler(
        new Request("https://pages.mailquilt.test/organizations/org_123", {
          headers: { accept: "text/html" },
        })
      );

      assert.strictEqual(spaOnPublicHost.status, 404);
      assert.strictEqual(
        spaOnPublicHost.headers.get("content-security-policy"),
        API_CSP
      );

      const cssOnPublicHost = await app.handler(
        new Request("https://pages.mailquilt.test/public-pages.css")
      );

      assert.strictEqual(cssOnPublicHost.status, 200);

      const publicPrefixes = [
        "/unsubscribe/all?token=secret",
        "/unsubscribe/unknown?token=secret",
        "/Unsubscribe/bad?token=secret",
        "/%75nsubscribe/bad?token=secret",
        "/unsubscribe;token=secret",
        "/preferences/subscribe?token=secret",
        "/confirm/unknown?token=secret",
        "/subscribe?token=secret",
        "/Subscribe/acme",
        "/subscribe/a/b",
        "/t/unknown?token=secret",
        "/T/c?token=secret",
        "/legal/unknown",
        "/abuse/unknown",
        "/%75nsubscribe/%ZZ?token=secret",
      ];

      const responses = await Promise.all(
        publicPrefixes.map(async (prefixPath) => ({
          prefixPath,
          res: await app.handler(
            new Request(`https://pages.mailquilt.test${prefixPath}`, {
              headers: { accept: "text/html" },
            })
          ),
        }))
      );

      assert.strictEqual(responses.length, publicPrefixes.length);

      for (const { prefixPath, res } of responses) {
        assert.strictEqual(res.status, 404, `expected 404 for ${prefixPath}`);
        assert.strictEqual(res.headers.get("cache-control"), "no-store");
        assert.strictEqual(res.headers.get("referrer-policy"), "no-referrer");
        assert.strictEqual(res.headers.get("x-robots-tag"), "noindex");
        assert.strictEqual(res.headers.get("content-security-policy"), API_CSP);
      }

      const appHostPublicFallbacks = [
        "/Unsubscribe/bad?token=secret",
        "/%75nsubscribe?token=secret",
        "/unsubscribe;token=secret",
        "/T/c?token=secret",
        "/Subscribe/acme",
        "/Images/org_1/img_1",
        "/%69mages/org_1/img_1",
        "//images/org_1/img_1",
        "/images//org_1/img_1",
      ];

      const appHostFallbackResponses = await Promise.all(
        appHostPublicFallbacks.map(async (fallbackPath) => ({
          fallbackPath,
          res: await app.handler(
            new Request(`https://app.mailquilt.test${fallbackPath}`, {
              headers: { accept: "text/html" },
            })
          ),
        }))
      );

      assert.strictEqual(
        appHostFallbackResponses.length,
        appHostPublicFallbacks.length
      );

      for (const { fallbackPath, res } of appHostFallbackResponses) {
        assert.strictEqual(
          res.status,
          404,
          `expected 404 on app host for ${fallbackPath}`
        );
        assert.strictEqual(
          res.headers.get("content-security-policy"),
          API_CSP,
          `expected API_CSP on app host for ${fallbackPath}`
        );
      }

      const malformedOnAppHost = await app.handler(
        new Request("https://app.mailquilt.test/%ZZ", {
          headers: { accept: "text/html" },
        })
      );

      assert.strictEqual(malformedOnAppHost.status, 404);
    } finally {
      await app.dispose();
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("runBootSequence ordering and shutdown finalization", () => {
  it.effect(
    "validates config before migrating, binds server before starting workers, and stops workers before server and ports on shutdown",
    () =>
      Effect.gen(function* testBootOrder() {
        const events: string[] = [];

        const makeStepLayer = (name: string) =>
          Layer.effectDiscard(
            Effect.acquireRelease(
              Effect.sync(() => {
                events.push(`start:${name}`);
              }),
              () =>
                Effect.sync(() => {
                  events.push(`stop:${name}`);
                })
            )
          );

        yield* runBootSequence({
          buildPorts: makeStepLayer("ports"),
          migrate: Effect.sync(() => {
            events.push("migrate");
          }),
          run: Effect.sync(() => {
            events.push("running");
          }),
          startServer: makeStepLayer("server"),
          startWorkers: makeStepLayer("workers"),
          validateConfig: makeStepLayer("config"),
        });

        assert.deepStrictEqual(events, [
          "start:config",
          "migrate",
          "start:ports",
          "start:server",
          "start:workers",
          "running",
          "stop:workers",
          "stop:server",
          "stop:ports",
          "stop:config",
        ]);

        const configFailEvents: string[] = [];

        const configFailExit = yield* runBootSequence({
          buildPorts: Layer.empty,
          migrate: Effect.sync(() => {
            configFailEvents.push("migrate");
          }),
          run: Effect.void,
          startServer: Layer.empty,
          startWorkers: Layer.empty,
          validateConfig: Layer.effectDiscard(
            Effect.die(new Error("invalid env"))
          ),
        }).pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(configFailExit));
        assert.deepStrictEqual(configFailEvents, []);

        const bindFailEvents: string[] = [];

        const bindFailExit = yield* runBootSequence({
          buildPorts: Layer.effectDiscard(
            Effect.sync(() => {
              bindFailEvents.push("ports");
            })
          ),
          migrate: Effect.sync(() => {
            bindFailEvents.push("migrate");
          }),
          run: Effect.void,
          startServer: Layer.effectDiscard(Effect.die(new Error("EADDRINUSE"))),
          startWorkers: Layer.effectDiscard(
            Effect.sync(() => {
              bindFailEvents.push("workers");
            })
          ),
          validateConfig: Layer.empty,
        }).pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(bindFailExit));
        assert.deepStrictEqual(bindFailEvents, ["migrate", "ports"]);
      })
  );
});
