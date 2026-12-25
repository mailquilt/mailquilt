import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  brotliCompressSync,
  brotliDecompressSync,
  gunzipSync,
  gzipSync,
} from "node:zlib";

import { BunHttpPlatform, BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import {
  API_CSP,
  API_ROUTER_CONFIG,
  DASHBOARD_CSP,
  SecurityHeadersMiddleware,
  WorkerProbeLive,
} from "@repo/api";
import {
  DatabaseHealth,
  ImageCacheConfigFromEnv,
  MetricsConfig,
  ObservabilityFromEnv,
  PublicPagesUrl,
  PublicUrl,
  RateLimiterConfigFromEnv,
  TelemetryConfigFromEnv,
} from "@repo/core";
import { DatabasePoolConfigFromEnv } from "@repo/runtime-node";
import {
  Cause,
  ConfigProvider,
  Effect,
  Exit,
  Layer,
  Logger,
  Option,
  Redacted,
  Schema,
} from "effect";
import {
  HttpClient,
  HttpClientResponse,
  HttpEffect,
  HttpRouter,
  HttpServer,
  HttpServerRequest,
  HttpServerRespondable,
  HttpServerResponse,
} from "effect/http";
import { OtlpSerialization, OtlpTracer } from "effect/observability";
import { TestConsole } from "effect/testing";

import {
  DEFAULT_RUNTIME_MODE,
  HttpCompressionMiddleware,
  makeDashboardLive,
  parseRuntimeMode,
  readRuntimeMode,
  resolvePublicPagesStylesheetPath,
  runBootSequence,
  scrubbedHttpLogger,
  withBootFailureLogging,
} from "./server.ts";

const LogEntrySchema = Schema.fromJsonString(
  Schema.Struct({
    annotations: Schema.optionalKey(
      Schema.Record(Schema.String, Schema.Unknown)
    ),
    level: Schema.String,
    message: Schema.Unknown,
  })
);

const decodeLogEntry = Schema.decodeUnknownSync(LogEntrySchema);

const OtlpAnyValueSchema = Schema.Struct({
  boolValue: Schema.optionalKey(Schema.Boolean),
  doubleValue: Schema.optionalKey(Schema.Number),
  intValue: Schema.optionalKey(Schema.Union([Schema.Number, Schema.String])),
  stringValue: Schema.optionalKey(Schema.String),
});

const OtlpAttributeSchema = Schema.Struct({
  key: Schema.String,
  value: OtlpAnyValueSchema,
});

const OtlpEventSchema = Schema.Struct({
  attributes: Schema.Array(OtlpAttributeSchema),
  name: Schema.String,
});

const OtlpSpanSchema = Schema.Struct({
  attributes: Schema.Array(OtlpAttributeSchema),
  events: Schema.Array(OtlpEventSchema),
  status: Schema.Struct({
    code: Schema.Number,
    message: Schema.optionalKey(Schema.String),
  }),
});

const OtlpTracePayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    resourceSpans: Schema.Array(
      Schema.Struct({
        scopeSpans: Schema.Array(
          Schema.Struct({
            spans: Schema.Array(OtlpSpanSchema),
          })
        ),
      })
    ),
  })
);

const decodeOtlpTracePayload = Schema.decodeUnknownSync(OtlpTracePayloadSchema);

const textDecoder = new TextDecoder();

const makeRecordingOtlpTracer = () => {
  const payloads: string[] = [];

  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      if (request.body._tag === "Uint8Array") {
        payloads.push(textDecoder.decode(request.body.body));
      }

      return HttpClientResponse.fromWeb(
        request,
        new Response("{}", {
          headers: { "content-type": "application/json" },
          status: 200,
        })
      );
    })
  );

  const layer = OtlpTracer.layer({
    resource: { serviceName: "mailquilt-test" },
    url: "https://otlp.example.test/v1/traces",
  }).pipe(
    Layer.provide(OtlpSerialization.layerJson),
    Layer.provide(Layer.succeed(HttpClient.HttpClient, client))
  );

  return { layer, payloads };
};

const makeRecordingObservability = () => {
  const tracePayloads: string[] = [];
  const logPayloads: string[] = [];

  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      if (request.body._tag === "Uint8Array") {
        const rawBytes =
          request.headers["content-encoding"] === "gzip"
            ? gunzipSync(request.body.body)
            : request.body.body;

        const body = textDecoder.decode(rawBytes);

        if (request.url.endsWith("/v1/traces")) {
          tracePayloads.push(body);
        } else if (request.url.endsWith("/v1/logs")) {
          logPayloads.push(body);
        }
      }

      return HttpClientResponse.fromWeb(
        request,
        new Response("{}", {
          headers: { "content-type": "application/json" },
          status: 200,
        })
      );
    })
  );

  const env = {
    OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.example.test",
    OTEL_SERVICE_NAME: "mailquilt-test",
  };

  const layer = ObservabilityFromEnv.pipe(
    Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
    Layer.provideMerge(TestConsole.layer)
  );

  return { layer, logPayloads, tracePayloads };
};

const respondOrForce500 = (
  successResponse: HttpServerResponse.HttpServerResponse
) =>
  Effect.gen(function* handleRoute() {
    const request = yield* HttpServerRequest.HttpServerRequest;

    if (request.headers["x-force-500"] === "1") {
      return HttpServerResponse.empty({ status: 500 });
    }

    return successResponse;
  });

class UpstreamGatewayError extends Error {
  readonly responseBody: string;
  readonly status: number;

  constructor(
    message: string,
    status: number,
    responseBody: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "UpstreamGatewayError";
    this.status = status;
    this.responseBody = responseBody;
  }

  [HttpServerRespondable.symbol]() {
    return Effect.succeed(
      HttpServerResponse.text(this.responseBody, { status: this.status })
    );
  }
}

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

  it("omits noisy access logs for healthy /health and /assets/* requests while preserving security headers and logging 5xx failures", async () => {
    const { layer: loggerLayer, lines } = recordingJsonLogger();

    const app = HttpRouter.toWebHandler(
      Layer.mergeAll(
        HttpRouter.add(
          "GET",
          "/health",
          respondOrForce500(HttpServerResponse.text("ok", { status: 200 }))
        ),
        HttpRouter.add(
          "GET",
          "/assets/*",
          HttpServerResponse.text("console.log(1)", { status: 200 })
        ),
        HttpRouter.add(
          "GET",
          "/t/o",
          respondOrForce500(HttpServerResponse.empty({ status: 200 }))
        ),
        HttpRouter.add(
          "GET",
          "/t/c",
          respondOrForce500(HttpServerResponse.empty({ status: 302 }))
        ),
        HttpRouter.add(
          "GET",
          "/images/*",
          respondOrForce500(HttpServerResponse.empty({ status: 200 }))
        ),
        HttpRouter.add(
          "GET",
          "/public-pages.abc123.css",
          respondOrForce500(HttpServerResponse.text("body{}", { status: 200 }))
        ),
        HttpRouter.add(
          "GET",
          "/favicon.svg",
          respondOrForce500(HttpServerResponse.text("<svg/>", { status: 200 }))
        ),
        HttpRouter.add(
          "GET",
          "/mailquilt-logo-dark.png",
          respondOrForce500(HttpServerResponse.empty({ status: 200 }))
        ),
        HttpRouter.add(
          "GET",
          "/api/internal/tls-allow",
          respondOrForce500(HttpServerResponse.empty({ status: 200 }))
        ),
        SecurityHeadersMiddleware,
        loggerLayer
      ).pipe(Layer.provide(HttpServer.layerServices)),
      { disableLogger: true, middleware: scrubbedHttpLogger }
    );

    try {
      const healthOk = await app.handler(
        new Request("https://mail.example.com/health")
      );

      assert.strictEqual(healthOk.status, 200);
      assert.strictEqual(healthOk.headers.get("x-frame-options"), "DENY");

      const assetOk = await app.handler(
        new Request("https://mail.example.com/assets/app-1234.js")
      );

      assert.strictEqual(assetOk.status, 200);
      assert.strictEqual(
        assetOk.headers.get("x-content-type-options"),
        "nosniff"
      );

      const quietResponses = await Promise.all(
        [
          "https://mail.example.com/t/o?token=secret",
          "https://mail.example.com/t/c?token=secret",
          "https://mail.example.com/images/org_1/img_1",
          "https://mail.example.com/public-pages.abc123.css",
          "https://mail.example.com/favicon.svg",
          "https://mail.example.com/mailquilt-logo-dark.png",
          "https://mail.example.com/api/internal/tls-allow?domain=track.example.com",
        ].map((quietUrl) => app.handler(new Request(quietUrl)))
      );

      for (const res of quietResponses) {
        assert.isBelow(res.status, 400);
      }

      assert.strictEqual(lines.length, 0);

      const healthFail = await app.handler(
        new Request("https://mail.example.com/health", {
          headers: { "x-force-500": "1" },
        })
      );

      assert.strictEqual(healthFail.status, 500);

      const openFail = await app.handler(
        new Request("https://mail.example.com/t/o?token=secret", {
          headers: { "x-force-500": "1" },
        })
      );

      assert.strictEqual(openFail.status, 500);
      assert.strictEqual(lines.length, 2);
      assert.include(lines[0] ?? "", "/health");
      assert.include(lines[1] ?? "", "/t/o");
      assert.notInclude(lines[1] ?? "", "secret");
    } finally {
      await app.dispose();
    }
  });

  it("logs 4xx RouteNotFound and RequestParseError at INFO instead of ERROR", async () => {
    const { layer: loggerLayer, lines } = recordingJsonLogger();

    const app = HttpRouter.toWebHandler(
      Layer.mergeAll(
        HttpRouter.add(
          "POST",
          "/parse",
          Effect.gen(function* parseBody() {
            const request = yield* HttpServerRequest.HttpServerRequest;

            yield* request.json;

            return HttpServerResponse.empty({ status: 204 });
          })
        ),
        loggerLayer
      ).pipe(Layer.provide(HttpServer.layerServices)),
      { disableLogger: true, middleware: scrubbedHttpLogger }
    );

    try {
      const notFound = await app.handler(
        new Request("https://mail.example.com/nope", { method: "POST" })
      );

      assert.strictEqual(notFound.status, 404);

      const badJson = await app.handler(
        new Request("https://mail.example.com/parse", {
          body: "{not-json",
          headers: { "content-type": "application/json" },
          method: "POST",
        })
      );

      assert.strictEqual(badJson.status, 400);
      assert.strictEqual(lines.length, 2);

      const decodeLogLine = Schema.decodeUnknownSync(
        Schema.Struct({
          level: Schema.optional(Schema.String),
          message: Schema.optional(Schema.String),
        })
      );

      for (const line of lines) {
        const entry = decodeLogLine(JSON.parse(line));

        assert.strictEqual(entry.level, "INFO");
        assert.strictEqual(entry.message, "Sent HTTP response");
      }
    } finally {
      await app.dispose();
    }
  });

  it("redacts password-reset path tokens and strips semicolon-delimited query tokens from HTTP access logs", async () => {
    const { layer: loggerLayer, lines } = recordingJsonLogger();

    const app = HttpRouter.toWebHandler(
      Layer.mergeAll(
        HttpRouter.add(
          "GET",
          "/api/auth/reset-password/:token",
          HttpServerResponse.empty({ status: 302 })
        ),
        HttpRouter.add(
          "POST",
          "/api/auth/reset-password",
          HttpServerResponse.empty({ status: 200 })
        ),
        HttpRouter.add(
          "GET",
          "/unsubscribe",
          HttpServerResponse.text("ok", { status: 200 })
        ),
        HttpRouter.add(
          "POST",
          "/api/webhooks/ses",
          HttpServerResponse.empty({ status: 204 })
        ),
        SecurityHeadersMiddleware,
        loggerLayer
      ).pipe(Layer.provide(HttpServer.layerServices)),
      { disableLogger: true, middleware: scrubbedHttpLogger }
    );

    try {
      const cases = [
        {
          expectedStatus: 302,
          expectedUrl: "/api/auth/reset-password/[redacted]",
          request: new Request(
            "https://mail.example.com/api/auth/reset-password/reset_tok_secret_123"
          ),
        },
        {
          expectedStatus: 302,
          expectedUrl: "/API/Auth/Reset-Password/[redacted]/",
          request: new Request(
            "https://mail.example.com/API/Auth/Reset-Password/Reset_Tok_Upper_456/"
          ),
        },
        {
          expectedStatus: 302,
          expectedUrl: "/api/auth/reset-password/[redacted]",
          request: new Request(
            "https://mail.example.com/api/auth/reset-password/reset_tok_semi_789;callbackURL=/reset-password"
          ),
        },
        {
          expectedStatus: 200,
          expectedUrl: "/api/auth/reset-password",
          request: new Request(
            "https://mail.example.com/api/auth/reset-password",
            { method: "POST" }
          ),
        },
        {
          expectedStatus: 200,
          expectedUrl: "/unsubscribe",
          request: new Request(
            "https://mail.example.com/unsubscribe;token=1.semicolon.secret"
          ),
        },
        {
          expectedStatus: 204,
          expectedUrl: "/api/webhooks/ses",
          request: new Request(
            "https://mail.example.com/api/webhooks/ses;token=1.webhook.secret",
            { method: "POST" }
          ),
        },
      ];

      const responses = await Promise.all(
        cases.map(async (entry) => ({
          ...entry,
          res: await app.handler(entry.request),
        }))
      );

      for (const { expectedStatus, res } of responses) {
        assert.strictEqual(res.status, expectedStatus);
      }

      assert.strictEqual(lines.length, cases.length);

      const loggedUrls = lines
        .map((line) => String(decodeLogEntry(line).annotations?.["http.url"]))
        .toSorted();

      assert.deepStrictEqual(
        loggedUrls,
        cases.map((entry) => entry.expectedUrl).toSorted()
      );

      const combinedLogs = lines.join("\n");

      for (const secret of [
        "reset_tok_secret_123",
        "Reset_Tok_Upper_456",
        "reset_tok_semi_789",
        "1.semicolon.secret",
        "1.webhook.secret",
        ";token=",
      ]) {
        assert.notInclude(combinedLogs, secret);
      }
    } finally {
      await app.dispose();
    }
  });

  it("scrubs secrets and emails from exported OTLP 5xx trace spans while preserving span error status and HTTP responses", async () => {
    const { layer: loggerLayer } = recordingJsonLogger();
    const { layer: tracerLayer, payloads } = makeRecordingOtlpTracer();

    const app = HttpRouter.toWebHandler(
      Layer.mergeAll(
        HttpRouter.add(
          "GET",
          "/boom-defect",
          Effect.die(
            new Error(
              "query failed for o'brien@example.com on postgres://admin:p4ss@db/mq with mq_live_secret"
            )
          )
        ),
        HttpRouter.add(
          "GET",
          "/boom-respondable",
          Effect.fail(
            new UpstreamGatewayError(
              "gateway failed for alice@example.com on postgres://user:s3cr3t@db/mq with mq_live_gateway",
              502,
              "upstream unavailable",
              { cause: new Error("nested bob@example.com") }
            )
          )
        ),
        SecurityHeadersMiddleware,
        loggerLayer,
        tracerLayer
      ).pipe(Layer.provide(HttpServer.layerServices)),
      { disableLogger: true, middleware: scrubbedHttpLogger }
    );

    try {
      const defectRes = await app.handler(
        new Request("https://mail.example.com/boom-defect")
      );

      assert.strictEqual(defectRes.status, 500);

      const gatewayRes = await app.handler(
        new Request("https://mail.example.com/boom-respondable")
      );

      assert.strictEqual(gatewayRes.status, 502);
      assert.strictEqual(await gatewayRes.text(), "upstream unavailable");

      const notFoundRes = await app.handler(
        new Request("https://mail.example.com/missing")
      );

      assert.strictEqual(notFoundRes.status, 404);

      await app.dispose();

      assert.isAtLeast(payloads.length, 1);

      const rawPayload = payloads.join("\n");

      for (const secret of [
        "o'brien@example.com",
        "p4ss",
        "mq_live_secret",
        "alice@example.com",
        "s3cr3t",
        "mq_live_gateway",
        "bob@example.com",
      ]) {
        assert.notInclude(rawPayload, secret);
      }

      const spans = payloads.flatMap((payload) =>
        decodeOtlpTracePayload(payload).resourceSpans.flatMap((resourceSpan) =>
          resourceSpan.scopeSpans.flatMap((scopeSpan) => scopeSpan.spans)
        )
      );

      assert.strictEqual(spans.length, 3);

      const findStatusCode = (span: (typeof spans)[number]) =>
        span.attributes.find(
          (attribute) => attribute.key === "http.response.status_code"
        )?.value.intValue;

      const defectSpan = spans.find((span) => findStatusCode(span) === 500);
      const gatewaySpan = spans.find((span) => findStatusCode(span) === 502);
      const notFoundSpan = spans.find((span) => findStatusCode(span) === 404);

      assert.isDefined(defectSpan);
      assert.isDefined(gatewaySpan);
      assert.isDefined(notFoundSpan);

      assert.strictEqual(defectSpan.status.code, 2);
      assert.include(defectSpan.status.message ?? "", "[redacted-email]");
      assert.include(
        defectSpan.status.message ?? "",
        "postgres://[redacted]@db/mq"
      );

      const defectException = defectSpan.events.find(
        (event) => event.name === "exception"
      );

      assert.isDefined(defectException);
      assert.include(
        defectException.attributes.find(
          (attribute) => attribute.key === "exception.message"
        )?.value.stringValue ?? "",
        "[redacted-email]"
      );
      assert.include(
        defectException.attributes.find(
          (attribute) => attribute.key === "exception.stacktrace"
        )?.value.stringValue ?? "",
        "postgres://[redacted]@db/mq"
      );

      assert.strictEqual(gatewaySpan.status.code, 2);

      const gatewayException = gatewaySpan.events.find(
        (event) => event.name === "exception"
      );

      assert.isDefined(gatewayException);
      assert.include(
        gatewayException.attributes.find(
          (attribute) => attribute.key === "exception.stacktrace"
        )?.value.stringValue ?? "",
        "[redacted-email]"
      );

      assert.strictEqual(notFoundSpan.status.code, 0);
    } finally {
      await app.dispose();
    }
  });

  it("scrubs password-reset path tokens, semicolon tokens, valueless query strings, and 5xx ResponseErrors from exported OTLP HTTP spans", async () => {
    const {
      layer: observabilityLayer,
      logPayloads,
      tracePayloads,
    } = makeRecordingObservability();

    const app = HttpRouter.toWebHandler(
      Layer.mergeAll(
        HttpRouter.add(
          "GET",
          "/api/auth/reset-password/:token",
          respondOrForce500(HttpServerResponse.empty({ status: 302 }))
        ),
        HttpRouter.add(
          "GET",
          "/unsubscribe",
          respondOrForce500(HttpServerResponse.text("ok", { status: 200 }))
        ),
        HttpRouter.add(
          "POST",
          "/api/webhooks/ses",
          respondOrForce500(HttpServerResponse.empty({ status: 204 }))
        ),
        HttpRouter.add(
          "GET",
          "/ok",
          respondOrForce500(HttpServerResponse.text("ok", { status: 200 }))
        ),
        SecurityHeadersMiddleware,
        observabilityLayer
      ).pipe(Layer.provide(HttpServer.layerServices)),
      { disableLogger: true, middleware: scrubbedHttpLogger }
    );

    try {
      const requests = [
        {
          expectedFull:
            "https://mail.example.com/api/auth/reset-password/[redacted]",
          expectedPath: "/api/auth/reset-password/[redacted]",
          expectedStatus: 302,
          request: new Request(
            "https://mail.example.com/api/auth/reset-password/reset_secret_tok_999",
            { headers: { host: "mail.example.com" } }
          ),
        },
        {
          expectedFull:
            "https://mail.example.com/API/Auth/Reset-Password/[redacted]/",
          expectedPath: "/API/Auth/Reset-Password/[redacted]/",
          expectedStatus: 302,
          request: new Request(
            "https://mail.example.com/API/Auth/Reset-Password/Reset_Upper_Tok_456/",
            { headers: { host: "mail.example.com" } }
          ),
        },
        {
          expectedFull: "https://mail.example.com/unsubscribe",
          expectedPath: "/unsubscribe",
          expectedStatus: 200,
          request: new Request(
            "https://mail.example.com/unsubscribe;token=1.semi.secret",
            { headers: { host: "mail.example.com" } }
          ),
        },
        {
          expectedFull: "https://mail.example.com/api/webhooks/ses",
          expectedPath: "/api/webhooks/ses",
          expectedStatus: 204,
          request: new Request(
            "https://mail.example.com/api/webhooks/ses;token=1.webhook.secret",
            { headers: { host: "mail.example.com" }, method: "POST" }
          ),
        },
        {
          expectedFull: "https://mail.example.com/ok",
          expectedPath: "/ok",
          expectedStatus: 200,
          request: new Request("https://mail.example.com/ok?bob@example.com", {
            headers: { host: "mail.example.com" },
          }),
        },
        {
          expectedFull: "https://mail.example.com/ok",
          expectedPath: "/ok",
          expectedStatus: 200,
          request: new Request(
            "https://mail.example.com/ok?alice%40example.com",
            { headers: { host: "mail.example.com" } }
          ),
        },
        {
          expectedErrorMessage:
            "ResponseError (500 GET /api/auth/reset-password/[redacted])",
          expectedFull:
            "https://mail.example.com/api/auth/reset-password/[redacted]",
          expectedPath: "/api/auth/reset-password/[redacted]",
          expectedStatus: 500,
          request: new Request(
            "https://mail.example.com/api/auth/reset-password/reset_500_tok_888",
            { headers: { host: "mail.example.com", "x-force-500": "1" } }
          ),
        },
        {
          expectedErrorMessage: "ResponseError (500 GET /unsubscribe)",
          expectedFull: "https://mail.example.com/unsubscribe",
          expectedPath: "/unsubscribe",
          expectedStatus: 500,
          request: new Request(
            "https://mail.example.com/unsubscribe;token=1.semi.500",
            { headers: { host: "mail.example.com", "x-force-500": "1" } }
          ),
        },
        {
          expectedErrorMessage: "ResponseError (500 POST /api/webhooks/ses)",
          expectedFull: "https://mail.example.com/api/webhooks/ses",
          expectedPath: "/api/webhooks/ses",
          expectedStatus: 500,
          request: new Request(
            "https://mail.example.com/api/webhooks/ses;token=1.webhook.500",
            {
              headers: { host: "mail.example.com", "x-force-500": "1" },
              method: "POST",
            }
          ),
        },
        {
          expectedErrorMessage: "ResponseError (500 GET /ok)",
          expectedFull: "https://mail.example.com/ok",
          expectedPath: "/ok",
          expectedStatus: 500,
          request: new Request(
            "https://mail.example.com/ok?charlie@example.com",
            { headers: { host: "mail.example.com", "x-force-500": "1" } }
          ),
        },
      ];

      const responses = await Promise.all(
        requests.map(async (entry) => ({
          expectedStatus: entry.expectedStatus,
          response: await app.handler(entry.request),
        }))
      );

      for (const { expectedStatus, response } of responses) {
        assert.strictEqual(response.status, expectedStatus);
      }

      await app.dispose();

      assert.isAtLeast(tracePayloads.length, 1);

      const rawExport = [...tracePayloads, ...logPayloads].join("\n");

      for (const secret of [
        "reset_secret_tok_999",
        "Reset_Upper_Tok_456",
        "1.semi.secret",
        "1.webhook.secret",
        "bob@example.com",
        "alice%40example.com",
        "alice@example.com",
        "reset_500_tok_888",
        "1.semi.500",
        "1.webhook.500",
        "charlie@example.com",
        ";token=",
      ]) {
        assert.notInclude(rawExport, secret);
      }

      const spans = tracePayloads.flatMap((payload) =>
        decodeOtlpTracePayload(payload).resourceSpans.flatMap((resourceSpan) =>
          resourceSpan.scopeSpans.flatMap((scopeSpan) => scopeSpan.spans)
        )
      );

      assert.strictEqual(spans.length, requests.length);

      const getStringAttr = (span: (typeof spans)[number], key: string) =>
        span.attributes.find((attribute) => attribute.key === key)?.value
          .stringValue;

      for (const span of spans) {
        assert.isUndefined(getStringAttr(span, "url.query"));
      }

      assert.deepStrictEqual(
        spans.map((span) => getStringAttr(span, "url.path") ?? "").toSorted(),
        requests.map((entry) => entry.expectedPath).toSorted()
      );

      assert.deepStrictEqual(
        spans.map((span) => getStringAttr(span, "url.full") ?? "").toSorted(),
        requests.map((entry) => entry.expectedFull).toSorted()
      );

      const resetSpan = spans.find(
        (span) =>
          getStringAttr(span, "url.path") ===
          "/api/auth/reset-password/[redacted]"
      );

      assert.isDefined(resetSpan);
      assert.strictEqual(
        getStringAttr(resetSpan, "http.route"),
        "/api/auth/reset-password/:token"
      );

      const errorSpans = spans.filter((span) => span.status.code === 2);

      const expectedErrorMessages = requests.flatMap((entry) =>
        entry.expectedErrorMessage === undefined
          ? []
          : [entry.expectedErrorMessage]
      );

      assert.strictEqual(errorSpans.length, expectedErrorMessages.length);
      assert.deepStrictEqual(
        errorSpans.map((span) => span.status.message ?? "").toSorted(),
        expectedErrorMessages.toSorted()
      );

      for (const span of errorSpans) {
        const expectedMessage = span.status.message ?? "";

        const exception = span.events.find(
          (event) => event.name === "exception"
        );

        assert.isDefined(exception);
        assert.strictEqual(
          exception.attributes.find(
            (attribute) => attribute.key === "exception.message"
          )?.value.stringValue,
          expectedMessage
        );
        assert.include(
          exception.attributes.find(
            (attribute) => attribute.key === "exception.stacktrace"
          )?.value.stringValue ?? "",
          expectedMessage
        );
      }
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
    writeFileSync(path.join(dir, "mailquilt-logo-dark.png"), "png-bytes");
    mkdirSync(path.join(dir, "assets"));
    writeFileSync(
      path.join(dir, "assets", "app.js"),
      "console.log('dashboard');"
    );
    writeFileSync(
      path.join(dir, "assets", "public-pages.css"),
      "/* private asset */"
    );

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
        Layer.provide(Layer.mergeAll(BunHttpPlatform.layer, BunServices.layer))
      ),
      { disableLogger: true, routerConfig: API_ROUTER_CONFIG }
    );

    try {
      const spaPaths = [
        "/",
        "/sign-in",
        "/campaigns/cmp_123",
        "/organizations/org_123",
      ];

      const spaResponses = await Promise.all(
        spaPaths.map(async (spaPath) => {
          const res = await app.handler(
            new Request(`https://app.mailquilt.test${spaPath}`, {
              headers: { accept: "text/html" },
            })
          );

          return { body: await res.text(), res, spaPath };
        })
      );

      assert.strictEqual(spaResponses.length, spaPaths.length);

      for (const { body, res, spaPath } of spaResponses) {
        assert.strictEqual(
          res.status,
          200,
          `expected 200 on app host for ${spaPath}`
        );
        assert.strictEqual(
          res.headers.get("content-security-policy"),
          DASHBOARD_CSP
        );
        assert.strictEqual(body, "<html>dashboard</html>");
      }

      const assetOnAppHost = await app.handler(
        new Request("https://app.mailquilt.test/assets/app.js")
      );

      assert.strictEqual(assetOnAppHost.status, 200);
      assert.strictEqual(
        assetOnAppHost.headers.get("cache-control"),
        "public, max-age=31536000, immutable"
      );
      assert.strictEqual(
        await assetOnAppHost.text(),
        "console.log('dashboard');"
      );

      const cssOnAppHost = await app.handler(
        new Request("https://app.mailquilt.test/public-pages.css")
      );

      assert.strictEqual(cssOnAppHost.status, 200);
      assert.strictEqual(await cssOnAppHost.text(), "body{}");

      const faviconOnAppHost = await app.handler(
        new Request("https://app.mailquilt.test/favicon.svg")
      );

      assert.strictEqual(faviconOnAppHost.status, 200);
      assert.strictEqual(await faviconOnAppHost.text(), "<svg/>");

      const logoOnAppHost = await app.handler(
        new Request("https://app.mailquilt.test/mailquilt-logo-dark.png")
      );

      assert.strictEqual(logoOnAppHost.status, 200);
      assert.include(
        logoOnAppHost.headers.get("content-type") ?? "",
        "image/png"
      );
      assert.strictEqual(
        logoOnAppHost.headers.get("cache-control"),
        "public, max-age=3600"
      );
      assert.strictEqual(await logoOnAppHost.text(), "png-bytes");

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
      assert.include(
        cssOnPublicHost.headers.get("content-type") ?? "",
        "text/css"
      );
      assert.strictEqual(
        cssOnPublicHost.headers.get("cache-control"),
        "public, max-age=300"
      );
      assert.strictEqual(await cssOnPublicHost.text(), "body{}");

      const hashedCssPath = resolvePublicPagesStylesheetPath(dir);

      assert.match(hashedCssPath, /^\/public-pages\.[a-f0-9]{12}\.css$/u);

      const hashedCssOnPublicHost = await app.handler(
        new Request(`https://pages.mailquilt.test${hashedCssPath}`, {
          headers: { "accept-encoding": "br, gzip" },
        })
      );

      assert.strictEqual(hashedCssOnPublicHost.status, 200);
      assert.strictEqual(
        hashedCssOnPublicHost.headers.get("cache-control"),
        "public, max-age=31536000, immutable"
      );
      assert.strictEqual(
        hashedCssOnPublicHost.headers.get("content-encoding"),
        "br"
      );
      assert.strictEqual(
        hashedCssOnPublicHost.headers.get("vary"),
        "Accept-Encoding"
      );

      const hashedCssEtag = hashedCssOnPublicHost.headers.get("etag");

      assert.isNotNull(hashedCssEtag);
      assert.strictEqual(
        brotliDecompressSync(
          new Uint8Array(await hashedCssOnPublicHost.arrayBuffer())
        ).toString("utf-8"),
        "body{}"
      );

      const hashedCssNotModified = await app.handler(
        new Request(`https://pages.mailquilt.test${hashedCssPath}`, {
          headers: {
            "accept-encoding": "gzip",
            "if-none-match": hashedCssEtag ?? "",
          },
        })
      );

      assert.strictEqual(hashedCssNotModified.status, 304);
      assert.strictEqual(
        hashedCssNotModified.headers.get("etag"),
        hashedCssEtag
      );
      assert.strictEqual(
        hashedCssNotModified.headers.get("vary"),
        "Accept-Encoding"
      );

      const gzipCss = await app.handler(
        new Request("https://pages.mailquilt.test/public-pages.css", {
          headers: { "accept-encoding": "gzip" },
        })
      );

      assert.strictEqual(gzipCss.status, 200);
      assert.strictEqual(gzipCss.headers.get("content-encoding"), "gzip");
      assert.strictEqual(
        gunzipSync(new Uint8Array(await gzipCss.arrayBuffer())).toString(
          "utf-8"
        ),
        "body{}"
      );

      const paddedGzipCss = await app.handler(
        new Request("https://pages.mailquilt.test/public-pages.css", {
          headers: { "accept-encoding": "gzip ; q=0.9 , br ; q=0" },
        })
      );

      assert.strictEqual(paddedGzipCss.status, 200);
      assert.strictEqual(paddedGzipCss.headers.get("content-encoding"), "gzip");

      const oversizedEncodingCss = await app.handler(
        new Request("https://pages.mailquilt.test/public-pages.css", {
          headers: {
            "accept-encoding": `a${" ".repeat(20_000)}b`,
          },
        })
      );

      assert.strictEqual(oversizedEncodingCss.status, 200);
      assert.isNull(oversizedEncodingCss.headers.get("content-encoding"));

      const assetEtag = assetOnAppHost.headers.get("etag");

      assert.isNotNull(assetEtag);

      const assetNotModified = await app.handler(
        new Request("https://app.mailquilt.test/assets/app.js", {
          headers: { "if-none-match": assetEtag ?? "" },
        })
      );

      assert.strictEqual(assetNotModified.status, 304);

      const faviconOnPublicHost = await app.handler(
        new Request("https://pages.mailquilt.test/favicon.svg")
      );

      assert.strictEqual(faviconOnPublicHost.status, 200);
      assert.include(
        faviconOnPublicHost.headers.get("content-type") ?? "",
        "image/svg+xml"
      );
      assert.strictEqual(
        faviconOnPublicHost.headers.get("cache-control"),
        "public, max-age=3600"
      );
      assert.strictEqual(await faviconOnPublicHost.text(), "<svg/>");

      const logoOnPublicHost = await app.handler(
        new Request("https://pages.mailquilt.test/mailquilt-logo-dark.png")
      );

      assert.strictEqual(logoOnPublicHost.status, 200);
      assert.include(
        logoOnPublicHost.headers.get("content-type") ?? "",
        "image/png"
      );
      assert.strictEqual(
        logoOnPublicHost.headers.get("cache-control"),
        "public, max-age=3600"
      );
      assert.strictEqual(
        logoOnPublicHost.headers.get("content-security-policy"),
        DASHBOARD_CSP
      );
      assert.strictEqual(
        logoOnPublicHost.headers.get("x-content-type-options"),
        "nosniff"
      );
      assert.strictEqual(
        logoOnPublicHost.headers.get("x-frame-options"),
        "DENY"
      );
      assert.strictEqual(await logoOnPublicHost.text(), "png-bytes");

      const publicHostDesyncPaths = [
        "/public-pages.css;x%2f..%2findex.html",
        "/favicon.svg;x%2f..%2findex.html",
        "/mailquilt-logo-dark.png;x%2f..%2findex.html",
        "/public-pages.css;x%2f..%2fassets/app.js",
        "/assets/app.js",
        "/assets/public-pages.css",
      ];

      const publicHostDesyncResponses = await Promise.all(
        publicHostDesyncPaths.map(async (desyncPath) => {
          const res = await app.handler(
            new Request(`https://pages.mailquilt.test${desyncPath}`, {
              headers: { accept: "text/html" },
            })
          );

          return { body: await res.text(), desyncPath, res };
        })
      );

      assert.strictEqual(
        publicHostDesyncResponses.length,
        publicHostDesyncPaths.length
      );

      for (const { body, desyncPath, res } of publicHostDesyncResponses) {
        assert.strictEqual(
          res.status,
          404,
          `expected 404 on public host for ${desyncPath}`
        );
        assert.strictEqual(
          res.headers.get("content-security-policy"),
          API_CSP,
          `expected API_CSP on public host for ${desyncPath}`
        );
        assert.strictEqual(body, "");
      }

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

      const appHostTokenBypasses = [
        "/%2funsubscribe?token=secret",
        "/%2Funsubscribe?token=secret",
        "/%5cunsubscribe?token=secret",
        "/unsubscribe;foo?token=secret",
        "/foo/..%2funsubscribe?token=secret",
      ];

      const appHostTokenBypassResponses = await Promise.all(
        appHostTokenBypasses.map(async (bypassPath) => {
          const res = await app.handler(
            new Request(`https://app.mailquilt.test${bypassPath}`, {
              headers: { accept: "text/html" },
            })
          );

          return { body: await res.text(), bypassPath, res };
        })
      );

      assert.strictEqual(
        appHostTokenBypassResponses.length,
        appHostTokenBypasses.length
      );

      for (const { body, bypassPath, res } of appHostTokenBypassResponses) {
        assert.strictEqual(
          res.status,
          404,
          `expected 404 on app host for ${bypassPath}`
        );
        assert.strictEqual(res.headers.get("cache-control"), "no-store");
        assert.strictEqual(res.headers.get("referrer-policy"), "no-referrer");
        assert.strictEqual(res.headers.get("x-robots-tag"), "noindex");
        assert.strictEqual(res.headers.get("content-security-policy"), API_CSP);
        assert.strictEqual(body, "");
      }

      const unsafeStaticPaths = ["/assets/..%2findex.html", "//assets/app.js"];

      const unsafeStaticResponses = await Promise.all(
        unsafeStaticPaths.map(async (unsafeStaticPath) => {
          const res = await app.handler(
            new Request(`https://app.mailquilt.test${unsafeStaticPath}`, {
              headers: { accept: "text/html" },
            })
          );

          return { body: await res.text(), res, unsafeStaticPath };
        })
      );

      assert.strictEqual(
        unsafeStaticResponses.length,
        unsafeStaticPaths.length
      );

      for (const { body, res, unsafeStaticPath } of unsafeStaticResponses) {
        assert.strictEqual(
          res.status,
          404,
          `expected 404 on app host for ${unsafeStaticPath}`
        );
        assert.strictEqual(res.headers.get("content-security-policy"), API_CSP);
        assert.strictEqual(body, "");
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

  it("serves build-time precompressed .br/.gz sidecars for /assets/* with variant-aware ETags and blocks direct .br/.gz requests", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mailquilt-precompressed-"));
    const bundleJs = `export const msg = "${"mailquilt-".repeat(250)}";`;
    const bundleBytes = Buffer.from(bundleJs, "utf-8");
    const bundleBr = brotliCompressSync(bundleBytes);
    const bundleGz = gzipSync(bundleBytes);

    writeFileSync(path.join(dir, "index.html"), "<html>dashboard</html>");
    mkdirSync(path.join(dir, "assets"));
    writeFileSync(path.join(dir, "assets", "bundle-123.js"), bundleBytes);
    writeFileSync(path.join(dir, "assets", "bundle-123.js.br"), bundleBr);
    writeFileSync(path.join(dir, "assets", "bundle-123.js.gz"), bundleGz);

    const origins = Layer.mergeAll(
      Layer.succeed(PublicUrl, { origin: "https://app.mailquilt.test" }),
      Layer.succeed(PublicPagesUrl, {
        origin: "https://pages.mailquilt.test",
        separateDomain: false,
      })
    );

    const app = HttpRouter.toWebHandler(
      Layer.mergeAll(
        makeDashboardLive(dir).pipe(Layer.provide(origins)),
        HttpCompressionMiddleware,
        SecurityHeadersMiddleware
      ).pipe(
        Layer.provide(Layer.mergeAll(BunHttpPlatform.layer, BunServices.layer))
      ),
      {
        disableLogger: true,
        middleware: scrubbedHttpLogger,
        routerConfig: API_ROUTER_CONFIG,
      }
    );

    try {
      const brRes = await app.handler(
        new Request("https://app.mailquilt.test/assets/bundle-123.js", {
          headers: { "accept-encoding": "br, gzip" },
        })
      );

      assert.strictEqual(brRes.status, 200);
      assert.strictEqual(brRes.headers.get("content-encoding"), "br");
      assert.strictEqual(brRes.headers.get("vary"), "Accept-Encoding");
      assert.strictEqual(
        brRes.headers.get("content-length"),
        String(bundleBr.byteLength)
      );
      assert.strictEqual(
        brRes.headers.get("cache-control"),
        "public, max-age=31536000, immutable"
      );

      const brEtag = brRes.headers.get("etag") ?? "";

      assert.include(brEtag, "-br");
      assert.strictEqual(
        brotliDecompressSync(
          new Uint8Array(await brRes.arrayBuffer())
        ).toString("utf-8"),
        bundleJs
      );

      const gzRes = await app.handler(
        new Request("https://app.mailquilt.test/assets/bundle-123.js", {
          headers: { "accept-encoding": "gzip" },
        })
      );

      assert.strictEqual(gzRes.status, 200);
      assert.strictEqual(gzRes.headers.get("content-encoding"), "gzip");
      assert.strictEqual(gzRes.headers.get("vary"), "Accept-Encoding");
      assert.strictEqual(
        gzRes.headers.get("content-length"),
        String(bundleGz.byteLength)
      );

      const gzEtag = gzRes.headers.get("etag") ?? "";

      assert.include(gzEtag, "-gzip");
      assert.notStrictEqual(brEtag, gzEtag);
      assert.strictEqual(
        gunzipSync(new Uint8Array(await gzRes.arrayBuffer())).toString("utf-8"),
        bundleJs
      );

      const br304 = await app.handler(
        new Request("https://app.mailquilt.test/assets/bundle-123.js", {
          headers: {
            "accept-encoding": "br",
            "if-none-match": brEtag,
          },
        })
      );

      assert.strictEqual(br304.status, 304);
      assert.strictEqual(br304.headers.get("vary"), "Accept-Encoding");
      assert.strictEqual(br304.headers.get("etag"), brEtag);

      const crossVariant200 = await app.handler(
        new Request("https://app.mailquilt.test/assets/bundle-123.js", {
          headers: {
            "accept-encoding": "gzip",
            "if-none-match": brEtag,
          },
        })
      );

      assert.strictEqual(crossVariant200.status, 200);
      assert.strictEqual(
        crossVariant200.headers.get("content-encoding"),
        "gzip"
      );

      const directBr = await app.handler(
        new Request("https://app.mailquilt.test/assets/bundle-123.js.br")
      );

      const directGz = await app.handler(
        new Request("https://app.mailquilt.test/assets/bundle-123.js.gz")
      );

      assert.strictEqual(directBr.status, 404);
      assert.strictEqual(directGz.status, 404);
    } finally {
      await app.dispose();
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("compresses eligible dynamic responses via HttpCompressionMiddleware while preserving security headers and skipping precompressed static assets", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mailquilt-compress-"));
    const cssText = "body{color:red}".repeat(200);
    const largeHtml = `<html><body>${"Mailquilt ".repeat(300)}</body></html>`;

    writeFileSync(path.join(dir, "index.html"), "<html>dashboard</html>");
    writeFileSync(path.join(dir, "public-pages.css"), cssText);

    const origins = Layer.mergeAll(
      Layer.succeed(PublicUrl, { origin: "https://app.mailquilt.test" }),
      Layer.succeed(PublicPagesUrl, {
        origin: "https://pages.mailquilt.test",
        separateDomain: false,
      })
    );

    const app = HttpRouter.toWebHandler(
      Layer.mergeAll(
        HttpRouter.add(
          "GET",
          "/dynamic-page",
          HttpServerResponse.text(largeHtml, {
            contentType: "text/html; charset=utf-8",
          })
        ),
        makeDashboardLive(dir).pipe(Layer.provide(origins)),
        HttpCompressionMiddleware,
        SecurityHeadersMiddleware
      ).pipe(
        Layer.provide(Layer.mergeAll(BunHttpPlatform.layer, BunServices.layer))
      ),
      {
        disableLogger: true,
        middleware: scrubbedHttpLogger,
        routerConfig: API_ROUTER_CONFIG,
      }
    );

    try {
      const dynamicRes = await app.handler(
        new Request("https://app.mailquilt.test/dynamic-page", {
          headers: { "accept-encoding": "gzip" },
        })
      );

      assert.strictEqual(dynamicRes.status, 200);
      assert.strictEqual(dynamicRes.headers.get("content-encoding"), "gzip");
      assert.strictEqual(
        dynamicRes.headers.get("x-content-type-options"),
        "nosniff"
      );
      assert.strictEqual(dynamicRes.headers.get("x-frame-options"), "DENY");
      assert.strictEqual(
        gunzipSync(new Uint8Array(await dynamicRes.arrayBuffer())).toString(
          "utf-8"
        ),
        largeHtml
      );

      const staticCssRes = await app.handler(
        new Request("https://app.mailquilt.test/public-pages.css", {
          headers: { "accept-encoding": "br, gzip" },
        })
      );

      assert.strictEqual(staticCssRes.status, 200);
      assert.strictEqual(staticCssRes.headers.get("content-encoding"), "br");
      assert.strictEqual(
        brotliDecompressSync(
          new Uint8Array(await staticCssRes.arrayBuffer())
        ).toString("utf-8"),
        cssText
      );
    } finally {
      await app.dispose();
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it.effect(
    "returns 404 with token-safe headers for malformed absolute-form and raw dot-segment targets on dashboard routes",
    () =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          const dir = mkdtempSync(path.join(tmpdir(), "mailquilt-dashboard-"));

          writeFileSync(path.join(dir, "index.html"), "<html>dashboard</html>");
          mkdirSync(path.join(dir, "assets"));
          writeFileSync(
            path.join(dir, "assets", "app.js"),
            "console.log('dashboard');"
          );

          return dir;
        }),
        (dir) =>
          Effect.scoped(
            Effect.gen(function* testRawUnsafeTargets() {
              const origins = Layer.mergeAll(
                Layer.succeed(PublicUrl, {
                  origin: "https://app.mailquilt.test",
                }),
                Layer.succeed(PublicPagesUrl, {
                  origin: "https://pages.mailquilt.test",
                  separateDomain: true,
                })
              );

              const dashboardRouter = Layer.mergeAll(
                makeDashboardLive(dir).pipe(Layer.provide(origins)),
                SecurityHeadersMiddleware
              ).pipe(
                Layer.provide(
                  Layer.mergeAll(
                    HttpServer.layerServices,
                    BunHttpPlatform.layer,
                    BunServices.layer
                  )
                ),
                Layer.provide(
                  Layer.succeed(HttpRouter.RouterConfig, API_ROUTER_CONFIG)
                )
              );

              const httpApp = yield* HttpRouter.toHttpEffect(dashboardRouter);

              const rawTargets = [
                "http://a:99999?a=/api/auth/get-session",
                "/assets/%2e%2e/index.html",
                "/assets/../index.html",
                "/./index.html",
                "/%2e/index.html",
                "/%2e%2e/unsubscribe?token=secret",
                "/\\unsubscribe?token=secret",
              ];

              for (const rawTarget of rawTargets) {
                let captured: HttpServerResponse.HttpServerResponse | undefined;

                const request = HttpServerRequest.fromWeb(
                  new Request("https://app.mailquilt.test/", {
                    headers: { accept: "text/html" },
                  })
                ).modify({ url: rawTarget });

                yield* HttpEffect.toHandled(httpApp, (_req, response) =>
                  Effect.sync(() => {
                    captured = response;
                  })
                ).pipe(
                  Effect.provideService(
                    HttpServerRequest.HttpServerRequest,
                    request
                  )
                );

                assert.isDefined(
                  captured,
                  `expected response for ${rawTarget}`
                );
                assert.strictEqual(
                  captured?.status,
                  404,
                  `expected 404 for raw target ${rawTarget}`
                );
                assert.strictEqual(
                  captured?.headers["content-security-policy"],
                  API_CSP
                );
                assert.strictEqual(
                  captured?.headers["cache-control"],
                  "no-store"
                );
                assert.strictEqual(
                  captured?.headers["referrer-policy"],
                  "no-referrer"
                );
              }
            })
          ),
        (dir) =>
          Effect.sync(() => {
            rmSync(dir, { force: true, recursive: true });
          })
      )
  );
});

const readModeWith = (env: Record<string, string>) =>
  readRuntimeMode.pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
  );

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

  it.effect(
    "parses MAILQUILT_RUNTIME_MODE case-insensitively and fails fast before migrations on invalid runtime mode or image cache env config",
    () =>
      Effect.gen(function* testRuntimeModeAndPreMigrationFailFast() {
        assert.strictEqual(yield* readModeWith({}), DEFAULT_RUNTIME_MODE);
        assert.strictEqual(
          yield* readModeWith({ MAILQUILT_RUNTIME_MODE: "   " }),
          "all"
        );
        assert.strictEqual(
          yield* readModeWith({ MAILQUILT_RUNTIME_MODE: "ALL" }),
          "all"
        );
        assert.strictEqual(
          yield* readModeWith({ MAILQUILT_RUNTIME_MODE: " Api " }),
          "api"
        );
        assert.strictEqual(
          yield* readModeWith({ MAILQUILT_RUNTIME_MODE: "\tWORKER\n" }),
          "worker"
        );

        for (const invalid of ["web", "both", "workers", "1", "true"]) {
          const exit = yield* parseRuntimeMode(invalid).pipe(Effect.exit);

          assert.isTrue(
            Exit.isFailure(exit),
            `Expected MAILQUILT_RUNTIME_MODE=${invalid} to fail`
          );
        }

        let migratedOnBadMode = false;

        const badModeExit = yield* readModeWith({
          MAILQUILT_RUNTIME_MODE: "invalid",
        }).pipe(
          Effect.flatMap(() =>
            runBootSequence({
              buildPorts: Layer.empty,
              migrate: Effect.sync(() => {
                migratedOnBadMode = true;
              }),
              run: Effect.void,
              startServer: Layer.empty,
              startWorkers: Layer.empty,
              validateConfig: Layer.empty,
            })
          ),
          Effect.exit
        );

        assert.isTrue(Exit.isFailure(badModeExit));
        assert.isFalse(migratedOnBadMode);

        let migratedOnBadImageCache = false;

        const badImageCacheExit = yield* runBootSequence({
          buildPorts: Layer.empty,
          migrate: Effect.sync(() => {
            migratedOnBadImageCache = true;
          }),
          run: Effect.void,
          startServer: Layer.empty,
          startWorkers: Layer.empty,
          validateConfig: ImageCacheConfigFromEnv.pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: { IMAGE_CACHE_MAX_BYTES: "-5" },
                })
              )
            )
          ),
        }).pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(badImageCacheExit));
        assert.isFalse(migratedOnBadImageCache);

        let migratedOnBadRedis = false;

        const badRedisExit = yield* runBootSequence({
          buildPorts: Layer.empty,
          migrate: Effect.sync(() => {
            migratedOnBadRedis = true;
          }),
          run: Effect.void,
          startServer: Layer.empty,
          startWorkers: Layer.empty,
          validateConfig: RateLimiterConfigFromEnv.pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: {
                    REDIS_URL: "http://default:supersecretpw@127.0.0.1:6379",
                  },
                })
              )
            )
          ),
        }).pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(badRedisExit));
        assert.isFalse(migratedOnBadRedis);

        if (Exit.isFailure(badRedisExit)) {
          assert.notInclude(Cause.pretty(badRedisExit.cause), "supersecretpw");
        }

        let migratedOnRedisBackendWithoutUrl = false;

        const missingRedisUrlExit = yield* runBootSequence({
          buildPorts: Layer.empty,
          migrate: Effect.sync(() => {
            migratedOnRedisBackendWithoutUrl = true;
          }),
          run: Effect.void,
          startServer: Layer.empty,
          startWorkers: Layer.empty,
          validateConfig: RateLimiterConfigFromEnv.pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: { RATE_LIMITER_BACKEND: "redis" },
                })
              )
            )
          ),
        }).pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(missingRedisUrlExit));
        assert.isFalse(migratedOnRedisBackendWithoutUrl);

        let migratedOnBadDirectUrl = false;

        const badDirectUrlExit = yield* runBootSequence({
          buildPorts: Layer.empty,
          migrate: Effect.sync(() => {
            migratedOnBadDirectUrl = true;
          }),
          run: Effect.void,
          startServer: Layer.empty,
          startWorkers: Layer.empty,
          validateConfig: DatabasePoolConfigFromEnv.pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: {
                    DATABASE_DIRECT_URL:
                      "http://mailquilt:supersecretpgpw@postgres:5432/mailquilt",
                  },
                })
              )
            )
          ),
        }).pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(badDirectUrlExit));
        assert.isFalse(migratedOnBadDirectUrl);

        if (Exit.isFailure(badDirectUrlExit)) {
          assert.notInclude(
            Cause.pretty(badDirectUrlExit.cause),
            "supersecretpgpw"
          );
        }

        let migratedOnBadPrepare = false;

        const badPrepareExit = yield* runBootSequence({
          buildPorts: Layer.empty,
          migrate: Effect.sync(() => {
            migratedOnBadPrepare = true;
          }),
          run: Effect.void,
          startServer: Layer.empty,
          startWorkers: Layer.empty,
          validateConfig: DatabasePoolConfigFromEnv.pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: {
                    DATABASE_PREPARE: "yes",
                  },
                })
              )
            )
          ),
        }).pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(badPrepareExit));
        assert.isFalse(migratedOnBadPrepare);

        let migratedOnBadTelemetryFlag = false;

        const badTelemetryFlagExit = yield* runBootSequence({
          buildPorts: Layer.empty,
          migrate: Effect.sync(() => {
            migratedOnBadTelemetryFlag = true;
          }),
          run: Effect.void,
          startServer: Layer.empty,
          startWorkers: Layer.empty,
          validateConfig: TelemetryConfigFromEnv.pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: { DISABLE_TELEMETRY: "yes" },
                })
              )
            )
          ),
        }).pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(badTelemetryFlagExit));
        assert.isFalse(migratedOnBadTelemetryFlag);

        let migratedOnBadTelemetryHost = false;

        const badTelemetryHostExit = yield* runBootSequence({
          buildPorts: Layer.empty,
          migrate: Effect.sync(() => {
            migratedOnBadTelemetryHost = true;
          }),
          run: Effect.void,
          startServer: Layer.empty,
          startWorkers: Layer.empty,
          validateConfig: TelemetryConfigFromEnv.pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: { POSTHOG_HOST: "http://us.i.posthog.com" },
                })
              )
            )
          ),
        }).pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(badTelemetryHostExit));
        assert.isFalse(migratedOnBadTelemetryHost);
      })
  );
});

const makeProbeHandler = (secret: Option.Option<Redacted.Redacted<string>>) =>
  HttpRouter.toWebHandler(
    WorkerProbeLive.pipe(
      HttpRouter.provideRequest(
        Layer.mergeAll(
          Layer.succeed(DatabaseHealth, {
            check: Effect.void,
          }),
          Layer.succeed(MetricsConfig, { secret })
        )
      ),
      Layer.provide(HttpServer.layerServices)
    ),
    {
      disableLogger: true,
      middleware: scrubbedHttpLogger,
      routerConfig: API_ROUTER_CONFIG,
    }
  );

describe("WorkerProbeLive minimal HTTP probe server", () => {
  it("exposes only GET /health and GET /api/internal/metrics and returns 404 on every other route", async () => {
    const metricsSecret = "worker-probe-secret-32-characters";

    const disabledMetricsApp = makeProbeHandler(Option.none());

    try {
      const disabledMetrics = await disabledMetricsApp.handler(
        new Request("http://127.0.0.1:3000/api/internal/metrics", {
          headers: { authorization: `Bearer ${metricsSecret}` },
        })
      );

      assert.strictEqual(disabledMetrics.status, 404);
      assert.strictEqual(
        disabledMetrics.headers.get("content-security-policy"),
        API_CSP
      );
      assert.strictEqual(
        disabledMetrics.headers.get("cache-control"),
        "no-store"
      );
    } finally {
      await disabledMetricsApp.dispose();
    }

    const app = makeProbeHandler(Option.some(Redacted.make(metricsSecret)));

    try {
      const healthyRes = await app.handler(
        new Request("http://127.0.0.1:3000/health")
      );

      assert.strictEqual(healthyRes.status, 200);
      assert.strictEqual(
        healthyRes.headers.get("content-type"),
        "application/json"
      );
      assert.strictEqual(healthyRes.headers.get("x-frame-options"), "DENY");
      assert.strictEqual(
        healthyRes.headers.get("x-content-type-options"),
        "nosniff"
      );
      assert.strictEqual(
        healthyRes.headers.get("content-security-policy"),
        API_CSP
      );
      assert.deepStrictEqual(await healthyRes.json(), {
        database: "connected",
      });

      const unauthenticatedMetrics = await app.handler(
        new Request("http://127.0.0.1:3000/api/internal/metrics")
      );

      assert.strictEqual(unauthenticatedMetrics.status, 401);
      assert.strictEqual(
        unauthenticatedMetrics.headers.get("www-authenticate"),
        "Bearer"
      );

      const wrongSecretMetrics = await app.handler(
        new Request("http://127.0.0.1:3000/api/internal/metrics", {
          headers: { authorization: "Bearer wrong-secret" },
        })
      );

      assert.strictEqual(wrongSecretMetrics.status, 401);

      const okMetrics = await app.handler(
        new Request("http://127.0.0.1:3000/api/internal/metrics", {
          headers: { authorization: `Bearer ${metricsSecret}` },
        })
      );

      assert.strictEqual(okMetrics.status, 200);
      assert.strictEqual(
        okMetrics.headers.get("content-type"),
        "text/plain; version=0.0.4; charset=utf-8"
      );
      assert.strictEqual(okMetrics.headers.get("cache-control"), "no-store");
      assert.strictEqual(okMetrics.headers.get("x-frame-options"), "DENY");
      assert.strictEqual(
        okMetrics.headers.get("content-security-policy"),
        API_CSP
      );
      const metricsBody = await okMetrics.text();

      assert.include(metricsBody, "mailquilt_http_requests_total");
      assert.notInclude(metricsBody, metricsSecret);

      const blockedRequests = [
        new Request("http://127.0.0.1:3000/"),
        new Request("http://127.0.0.1:3000/sign-in"),
        new Request("http://127.0.0.1:3000/api/organizations"),
        new Request("http://127.0.0.1:3000/api/auth/get-session"),
        new Request(
          "http://127.0.0.1:3000/api/internal/tls-allow?domain=a.test"
        ),
        new Request("http://127.0.0.1:3000/t/o?token=abc"),
        new Request("http://127.0.0.1:3000/t/c?token=abc"),
        new Request("http://127.0.0.1:3000/unsubscribe?token=abc"),
        new Request("http://127.0.0.1:3000/images/org_1/img_1"),
        new Request("http://127.0.0.1:3000/api/webhooks/ses", {
          method: "POST",
        }),
        new Request("http://127.0.0.1:3000/health", { method: "POST" }),
      ];

      const blockedResponses = await Promise.all(
        blockedRequests.map(async (request) => ({
          method: request.method,
          res: await app.handler(request),
          url: request.url,
        }))
      );

      assert.strictEqual(blockedResponses.length, blockedRequests.length);

      for (const { method, res, url } of blockedResponses) {
        assert.strictEqual(
          res.status,
          404,
          `expected 404 on worker probe for ${method} ${url}`
        );
        assert.strictEqual(res.headers.get("content-security-policy"), API_CSP);
        assert.strictEqual(res.headers.get("x-frame-options"), "DENY");
      }
    } finally {
      await app.dispose();
    }
  });
});
