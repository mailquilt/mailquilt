import { assert, describe, it, vi } from "@effect/vitest";
import {
  ConfigProvider,
  Effect,
  Exit,
  Fiber,
  Layer,
  Metric,
  Option,
  Redacted,
  Schema,
} from "effect";
import {
  HttpClient,
  HttpClientRequest,
  HttpMiddleware,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { TestClock, TestConsole } from "effect/testing";

import {
  decodeRequestBody,
  fakeHttpClient,
  fakeHttpResponse,
  fakeJsonResponse,
} from "../shared/test-http.ts";
import { MetricsConfig, MetricsConfigFromEnv } from "./metrics-config.ts";
import {
  classifyHttpRouteGroup,
  recordEmailSendMetrics,
  recordHttpRequestMetrics,
  recordQueueJobMetrics,
} from "./metrics.ts";
import {
  isQuietObservabilityPath,
  ObservabilityFromEnv,
  parseOtlpEndpoint,
  parseOtlpHeaders,
  parseOtlpTracesSampler,
} from "./observability.ts";

interface RecordedRequest {
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly url: string;
}

const LogLineSchema = Schema.fromJsonString(
  Schema.Struct({
    annotations: Schema.Record(Schema.String, Schema.String),
    level: Schema.String,
  })
);

const decodeLogLine = Schema.decodeUnknownSync(LogLineSchema);

const decompressRequestBody = (request: HttpClientRequest.HttpClientRequest) =>
  request.headers["content-encoding"] === "gzip"
    ? HttpMiddleware.decompression()(
        HttpServerRequest.HttpServerRequest.pipe(
          Effect.flatMap((req) => req.text),
          Effect.map((text) => HttpServerResponse.text(text))
        )
      ).pipe(
        Effect.provideService(
          HttpServerRequest.HttpServerRequest,
          HttpServerRequest.fromClientRequest(request)
        ),
        Effect.map((response) =>
          response.body._tag === "Uint8Array"
            ? Array.from(response.body.body, (byte) =>
                String.fromCodePoint(byte)
              ).join("")
            : ""
        ),
        Effect.orDie
      )
    : Effect.succeed(decodeRequestBody(request));

const makeRecordingHttpClient = () => {
  const requests: RecordedRequest[] = [];

  const client = HttpClient.make(
    (request: HttpClientRequest.HttpClientRequest) =>
      decompressRequestBody(request).pipe(
        Effect.map((body) => {
          requests.push({
            body,
            headers: { ...request.headers },
            url: request.url,
          });

          return fakeJsonResponse(request, 200, {});
        })
      )
  );

  return { client, requests };
};

const runTracedGet = (url: string) =>
  Effect.gen(function* run() {
    const router = yield* HttpRouter.HttpRouter;

    return yield* HttpMiddleware.tracer(router.asHttpEffect()).pipe(
      Effect.provideService(
        HttpServerRequest.HttpServerRequest,
        HttpServerRequest.fromClientRequest(HttpClientRequest.get(url))
      )
    );
  });

const readMetricsConfigWith = (env: Record<string, string>) =>
  Effect.gen(function* readMetrics() {
    return yield* MetricsConfig;
  }).pipe(
    Effect.provide(MetricsConfigFromEnv),
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
  );

describe("observability", () => {
  it.effect("parses OTLP endpoint and rejects invalid URLs", () =>
    Effect.gen(function* endpointParsing() {
      assert.isTrue(Option.isNone(yield* parseOtlpEndpoint(undefined)));
      assert.isTrue(Option.isNone(yield* parseOtlpEndpoint("   ")));

      const valid = yield* parseOtlpEndpoint("https://otlp.example.test/base");

      assert.strictEqual(
        Option.getOrNull(valid),
        "https://otlp.example.test/base"
      );

      const invalid = yield* parseOtlpEndpoint("ftp://otlp.example.test").pipe(
        Effect.flip
      );

      assert.include(invalid.message, "OTEL_EXPORTER_OTLP_ENDPOINT");
    })
  );

  it("parses OTLP headers with percent-encoding", () => {
    assert.isUndefined(parseOtlpHeaders(undefined));
    assert.isUndefined(parseOtlpHeaders("   "));
    assert.deepStrictEqual(
      parseOtlpHeaders("Authorization=Bearer%20secret%20token, x-tenant=acme"),
      {
        Authorization: "Bearer secret token",
        "x-tenant": "acme",
      }
    );
  });

  it.effect(
    "emits structured JSON logs by default and sends no OTLP requests when unset",
    () =>
      Effect.gen(function* defaultLogging() {
        const { client, requests } = makeRecordingHttpClient();

        const lines = yield* Effect.gen(function* run() {
          yield* Effect.logInfo("Started").pipe(
            Effect.annotateLogs({ component: "server" })
          );

          return yield* TestConsole.logLines;
        }).pipe(
          Effect.provide(
            ObservabilityFromEnv.pipe(
              Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
              Layer.provide(
                ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))
              )
            )
          ),
          Effect.provide(TestConsole.layer)
        );

        assert.strictEqual(requests.length, 0);
        assert.strictEqual(lines.length, 1);

        const parsed = decodeLogLine(String(lines[0]));

        assert.strictEqual(parsed.level, "INFO");
        assert.strictEqual(parsed.annotations.component, "server");
      })
  );

  it.effect(
    "exports traces, logs, and metrics over OTLP while keeping JSON console logs when OTEL_EXPORTER_OTLP_ENDPOINT is set",
    () =>
      Effect.gen(function* otlpEnabled() {
        const { client, requests } = makeRecordingHttpClient();

        const env = {
          MAILQUILT_VERSION: "v0.2.0",
          OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.example.test/collector/",
          OTEL_EXPORTER_OTLP_HEADERS: "Authorization=Bearer%20tok-123",
          OTEL_SERVICE_NAME: "mailquilt-test",
        };

        const lines = yield* Effect.gen(function* run() {
          yield* recordHttpRequestMetrics({
            durationMs: 12.5,
            method: "GET",
            routeGroup: "api",
            status: 200,
          });
          yield* recordEmailSendMetrics({
            durationMs: 42,
            outcome: "sent",
            provider: "smtp",
          });
          yield* recordQueueJobMetrics({
            durationMs: 18,
            outcome: "completed",
            queue: "send-transactional",
          });
          yield* Effect.logInfo("Handled request").pipe(
            Effect.withSpan("http.request")
          );

          return yield* TestConsole.logLines;
        }).pipe(
          Effect.provide(
            ObservabilityFromEnv.pipe(
              Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
              Layer.provide(
                ConfigProvider.layer(ConfigProvider.fromEnv({ env }))
              )
            )
          ),
          Effect.provideService(Metric.MetricRegistry, new Map()),
          Effect.provide(TestConsole.layer)
        );

        assert.isAtLeast(lines.length, 1);

        const firstLine = decodeLogLine(String(lines[0]));

        assert.strictEqual(firstLine.level, "INFO");

        const traceRequests = requests.filter(
          (request) =>
            request.url === "https://otlp.example.test/collector/v1/traces"
        );

        const logRequests = requests.filter(
          (request) =>
            request.url === "https://otlp.example.test/collector/v1/logs"
        );

        const metricRequests = requests.filter(
          (request) =>
            request.url === "https://otlp.example.test/collector/v1/metrics"
        );

        assert.isAtLeast(traceRequests.length, 1);
        assert.isAtLeast(logRequests.length, 1);
        assert.isAtLeast(metricRequests.length, 1);

        for (const request of requests) {
          assert.strictEqual(request.headers.authorization, "Bearer tok-123");
        }

        const traceBody = traceRequests
          .map((request) => request.body)
          .join("\n");

        const logBody = logRequests.map((request) => request.body).join("\n");

        const metricBody = metricRequests
          .map((request) => request.body)
          .join("\n");

        assert.include(traceBody, "mailquilt-test");
        assert.include(traceBody, "0.2.0");
        assert.include(traceBody, "http.request");

        assert.include(logBody, "mailquilt-test");
        assert.include(logBody, "0.2.0");
        assert.include(logBody, "Handled request");

        assert.include(metricBody, "mailquilt-test");
        assert.include(metricBody, "0.2.0");
        assert.include(metricBody, "mailquilt_http_requests_total");
        assert.include(metricBody, "mailquilt_http_request_duration_ms");
        assert.include(metricBody, "mailquilt_email_sends_total");
        assert.include(metricBody, "mailquilt_provider_send_duration_ms");
        assert.include(metricBody, "mailquilt_queue_jobs_total");
        assert.include(metricBody, "mailquilt_queue_job_duration_ms");
      })
  );

  it.effect(
    "exports nothing when OTEL_SDK_DISABLED=true even if endpoint is set",
    () =>
      Effect.gen(function* otlpDisabled() {
        const { client, requests } = makeRecordingHttpClient();

        const env = {
          OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.example.test",
          OTEL_SDK_DISABLED: "true",
        };

        yield* Effect.gen(function* run() {
          yield* recordHttpRequestMetrics({
            durationMs: 3,
            method: "GET",
            routeGroup: "health",
            status: 200,
          });
          yield* Effect.logInfo("No export").pipe(Effect.withSpan("noop"));
        }).pipe(
          Effect.provide(
            ObservabilityFromEnv.pipe(
              Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
              Layer.provide(
                ConfigProvider.layer(ConfigProvider.fromEnv({ env }))
              )
            )
          ),
          Effect.provideService(Metric.MetricRegistry, new Map()),
          Effect.provide(TestConsole.layer)
        );

        assert.strictEqual(requests.length, 0);
      })
  );

  it.effect(
    "dies on an invalid OTEL_EXPORTER_OTLP_ENDPOINT or OTEL_SDK_DISABLED",
    () =>
      Effect.gen(function* invalidEnv() {
        const { client } = makeRecordingHttpClient();

        const buildWith = (env: Record<string, string>) =>
          Effect.exit(
            Effect.void.pipe(
              Effect.provide(
                ObservabilityFromEnv.pipe(
                  Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
                  Layer.provide(
                    ConfigProvider.layer(ConfigProvider.fromEnv({ env }))
                  )
                )
              )
            )
          );

        const badEndpoint = yield* buildWith({
          OTEL_EXPORTER_OTLP_ENDPOINT: "not-a-url",
        });

        const badDisabled = yield* buildWith({
          OTEL_SDK_DISABLED: "yes",
        });

        assert.isTrue(Exit.isFailure(badEndpoint));
        assert.isTrue(Exit.isFailure(badDisabled));
      })
  );

  it.effect("survives malformed collector responses during OTLP export", () =>
    Effect.gen(function* collectorResilience() {
      const env = {
        OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.example.test",
        OTEL_SERVICE_NAME: "mailquilt-test",
      };

      const malformedFiber = yield* Effect.exit(
        Effect.gen(function* runCollectorError() {
          yield* Effect.logInfo("Erroring collector").pipe(
            Effect.withSpan("http.error")
          );
        }).pipe(
          Effect.provide(
            ObservabilityFromEnv.pipe(
              Layer.provide(
                fakeHttpClient((request) =>
                  Effect.succeed(
                    fakeHttpResponse(request, 503, "not-json{", {
                      headers: { "content-type": "text/plain" },
                    })
                  )
                )
              ),
              Layer.provide(
                ConfigProvider.layer(ConfigProvider.fromEnv({ env }))
              )
            )
          ),
          Effect.provide(TestConsole.layer)
        )
      ).pipe(Effect.forkChild);

      yield* TestClock.adjust("10 seconds");
      const malformedExit = yield* Fiber.join(malformedFiber);

      assert.isTrue(Exit.isSuccess(malformedExit));
    })
  );

  it.effect(
    "strips query and semicolon parameters and scrubs path tokens and 5xx ResponseErrors in exported OTLP HTTP server spans",
    () =>
      Effect.gen(function* redactedHttpSpans() {
        const { client, requests } = makeRecordingHttpClient();

        const env = {
          OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.example.test",
          OTEL_SERVICE_NAME: "mailquilt-test",
        };

        const responses = yield* Effect.all([
          runTracedGet(
            "https://app.example.test/webhooks/ses?token=SECRET_TOKEN&search=alice@example.com&code=OAUTH_CODE&state=OAUTH_STATE"
          ),
          runTracedGet("https://app.example.test/webhooks/ses?bob@example.com"),
          runTracedGet(
            "https://app.example.test/unsubscribe;token=1.semi.secret"
          ),
          runTracedGet(
            "https://app.example.test/api/auth/reset-password/reset_500_tok_888"
          ),
        ]).pipe(
          Effect.provide(
            Layer.mergeAll(
              HttpRouter.add(
                "GET",
                "/webhooks/ses",
                Effect.succeed(HttpServerResponse.empty({ status: 204 }))
              ),
              HttpRouter.add(
                "GET",
                "/unsubscribe",
                Effect.succeed(HttpServerResponse.empty({ status: 200 }))
              ),
              HttpRouter.add(
                "GET",
                "/api/auth/reset-password/:token",
                Effect.succeed(HttpServerResponse.empty({ status: 500 }))
              )
            ).pipe(Layer.provideMerge(HttpRouter.layer))
          ),
          Effect.provide(
            ObservabilityFromEnv.pipe(
              Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
              Layer.provide(
                ConfigProvider.layer(ConfigProvider.fromEnv({ env }))
              )
            )
          )
        );

        assert.deepStrictEqual(
          responses.map((response) => response.status),
          [204, 204, 200, 500]
        );

        const traceRequests = requests.filter(
          (request) => request.url === "https://otlp.example.test/v1/traces"
        );

        assert.isAtLeast(traceRequests.length, 1);

        const exportedPayload = traceRequests
          .map((request) => request.body)
          .join("\n");

        assert.include(exportedPayload, "/webhooks/ses");
        assert.include(exportedPayload, "/unsubscribe");
        assert.include(
          exportedPayload,
          "ResponseError (500 GET /api/auth/reset-password/[redacted])"
        );
        assert.notInclude(exportedPayload, '"url.query"');

        for (const secret of [
          "SECRET_TOKEN",
          "alice@example.com",
          "alice%40example.com",
          "bob@example.com",
          "OAUTH_CODE",
          "OAUTH_STATE",
          "1.semi.secret",
          "reset_500_tok_888",
        ]) {
          assert.notInclude(exportedPayload, secret);
        }
      })
  );

  it.effect(
    "loads optional METRICS_SECRET in MetricsConfigFromEnv (unset/blank disables, non-empty trims)",
    () =>
      Effect.gen(function* testMetricsConfigFromEnv() {
        const unset = yield* readMetricsConfigWith({});
        const empty = yield* readMetricsConfigWith({ METRICS_SECRET: "" });

        const whitespace = yield* readMetricsConfigWith({
          METRICS_SECRET: "   ",
        });

        const configured = yield* readMetricsConfigWith({
          METRICS_SECRET: "  prom-scrape-secret  ",
        });

        assert.isTrue(Option.isNone(unset.secret));
        assert.isTrue(Option.isNone(empty.secret));
        assert.isTrue(Option.isNone(whitespace.secret));
        assert.isTrue(Option.isSome(configured.secret));

        if (Option.isSome(configured.secret)) {
          assert.strictEqual(
            Redacted.value(configured.secret.value),
            "prom-scrape-secret"
          );
        }
      })
  );

  it("classifies HTTP paths into fixed low-cardinality route groups", () => {
    assert.strictEqual(classifyHttpRouteGroup("/health"), "health");
    assert.strictEqual(
      classifyHttpRouteGroup("/api/internal/metrics"),
      "internal"
    );
    assert.strictEqual(
      classifyHttpRouteGroup("/api/auth/sign-in/email"),
      "auth"
    );
    assert.strictEqual(classifyHttpRouteGroup("/api/webhooks/smtp"), "webhook");
    assert.strictEqual(classifyHttpRouteGroup("/webhooks/ses"), "webhook");
    assert.strictEqual(
      classifyHttpRouteGroup("/api/organizations/org_123/contacts"),
      "api"
    );
    assert.strictEqual(classifyHttpRouteGroup("/t/o"), "tracking_open");
    assert.strictEqual(classifyHttpRouteGroup("/t/c"), "tracking_click");
    assert.strictEqual(classifyHttpRouteGroup("/images/img_123"), "image");
    assert.strictEqual(
      classifyHttpRouteGroup("/unsubscribe/tok"),
      "public_page"
    );
    assert.strictEqual(classifyHttpRouteGroup("/public-pages.css"), "static");
    assert.strictEqual(classifyHttpRouteGroup("/mcp"), "mcp");
    assert.strictEqual(classifyHttpRouteGroup("/mcp/v1"), "mcp");
    assert.strictEqual(
      classifyHttpRouteGroup("/.well-known/oauth-authorization-server"),
      "oauth"
    );
  });

  it.effect(
    "parses OTEL_TRACES_SAMPLER / OTEL_TRACES_SAMPLER_ARG and rejects invalid values",
    () =>
      Effect.gen(function* testSamplerConfig() {
        assert.isUndefined(yield* parseOtlpTracesSampler(undefined, undefined));
        assert.deepStrictEqual(
          yield* parseOtlpTracesSampler("always_off", undefined),
          { parentBased: false, ratio: 0 }
        );
        assert.deepStrictEqual(
          yield* parseOtlpTracesSampler("parentbased_traceidratio", "0.25"),
          { parentBased: true, ratio: 0.25 }
        );
        assert.deepStrictEqual(
          yield* parseOtlpTracesSampler("traceidratio", undefined),
          { parentBased: false, ratio: 1 }
        );

        const badSampler = yield* parseOtlpTracesSampler(
          "jaeger_remote",
          undefined
        ).pipe(Effect.flip);

        assert.include(badSampler.message, "OTEL_TRACES_SAMPLER");

        const badArg = yield* parseOtlpTracesSampler(
          "traceidratio",
          "1.5"
        ).pipe(Effect.flip);

        assert.include(badArg.message, "OTEL_TRACES_SAMPLER_ARG");
      })
  );

  it.effect(
    "suppresses OTLP trace export when OTEL_TRACES_SAMPLER=always_off and excludes /health and /assets/* spans",
    () =>
      Effect.gen(function* testSamplerAndQuietPaths() {
        assert.isTrue(
          isQuietObservabilityPath("https://app.example.test/assets/app.css")
        );
        assert.isFalse(isQuietObservabilityPath("/api/organizations"));
        assert.isFalse(isQuietObservabilityPath("/healthz"));

        const { client: offClient, requests: offRequests } =
          makeRecordingHttpClient();

        yield* Effect.logInfo("Dropped span").pipe(
          Effect.withSpan("http.dropped"),
          Effect.provide(
            ObservabilityFromEnv.pipe(
              Layer.provide(Layer.succeed(HttpClient.HttpClient, offClient)),
              Layer.provide(
                ConfigProvider.layer(
                  ConfigProvider.fromEnv({
                    env: {
                      OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.example.test",
                      OTEL_TRACES_SAMPLER: "always_off",
                    },
                  })
                )
              )
            )
          ),
          Effect.provide(TestConsole.layer)
        );

        assert.strictEqual(
          offRequests.filter((request) => request.url.endsWith("/v1/traces"))
            .length,
          0
        );

        const { client: quietClient, requests: quietRequests } =
          makeRecordingHttpClient();

        yield* Effect.all([
          runTracedGet("https://app.example.test/health"),
          runTracedGet("https://app.example.test/assets/main-abc.js"),
          runTracedGet("https://app.example.test/api/ping"),
        ]).pipe(
          Effect.provide(
            Layer.mergeAll(
              HttpRouter.add(
                "GET",
                "/health",
                Effect.succeed(HttpServerResponse.empty({ status: 200 }))
              ),
              HttpRouter.add(
                "GET",
                "/assets/*",
                Effect.succeed(HttpServerResponse.empty({ status: 200 }))
              ),
              HttpRouter.add(
                "GET",
                "/api/ping",
                Effect.succeed(HttpServerResponse.empty({ status: 200 }))
              )
            ).pipe(Layer.provideMerge(HttpRouter.layer))
          ),
          Effect.provide(
            ObservabilityFromEnv.pipe(
              Layer.provide(Layer.succeed(HttpClient.HttpClient, quietClient)),
              Layer.provide(
                ConfigProvider.layer(
                  ConfigProvider.fromEnv({
                    env: {
                      OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.example.test",
                    },
                  })
                )
              )
            )
          )
        );

        const traceBodies = quietRequests
          .filter((request) => request.url.endsWith("/v1/traces"))
          .map((request) => request.body)
          .join("\n");

        assert.include(traceBodies, "/api/ping");
        assert.notInclude(traceBodies, "/health");
        assert.notInclude(traceBodies, "/assets/main-abc.js");

        assert.isTrue(isQuietObservabilityPath("/health"));
        assert.isTrue(isQuietObservabilityPath("/health?check=1"));
        assert.isTrue(isQuietObservabilityPath("/assets/app-123.js"));
        assert.isTrue(isQuietObservabilityPath("/t/o"));
        assert.isTrue(isQuietObservabilityPath("/t/o?token=1.abc.def"));
        assert.isTrue(isQuietObservabilityPath("/t/c?token=1.abc.def"));
        assert.isTrue(isQuietObservabilityPath("/images/org_1/img_1"));
        assert.isTrue(isQuietObservabilityPath("/public-pages.css"));
        assert.isTrue(
          isQuietObservabilityPath("/public-pages.abc123def456.css")
        );
        assert.isTrue(isQuietObservabilityPath("/favicon.svg"));
        assert.isTrue(isQuietObservabilityPath("/mailquilt-logo-dark.png"));
        assert.isTrue(
          isQuietObservabilityPath("/api/internal/tls-allow?domain=a.example")
        );
        assert.isFalse(isQuietObservabilityPath("/assets/"));
        assert.isFalse(isQuietObservabilityPath("/images/"));
        assert.isFalse(isQuietObservabilityPath("/public-pages."));
        assert.isFalse(isQuietObservabilityPath("/t/other"));
        assert.isFalse(isQuietObservabilityPath("/api/internal/metrics"));
        assert.isFalse(isQuietObservabilityPath("/assets/../api/contacts"));
        assert.isFalse(isQuietObservabilityPath("/images/../api/contacts"));
        assert.isFalse(
          isQuietObservabilityPath("/assets/%2e%2e/api/auth/sign-in/email")
        );
        assert.isFalse(isQuietObservabilityPath("/assets/..\\api\\contacts"));
        assert.isFalse(isQuietObservabilityPath("/health;../etc/passwd"));
        assert.isFalse(isQuietObservabilityPath("/health#frag"));
        assert.isFalse(isQuietObservabilityPath("/t/o;token=1"));
        assert.isFalse(isQuietObservabilityPath("/t/c#frag"));
      })
  );

  it.effect(
    "memoizes db.query.text scrubbing while preserving secret redaction across repeated spans",
    () =>
      Effect.gen(function* testMemoizedSqlScrubbing() {
        const { client, requests } = makeRecordingHttpClient();

        const sqlWithSecret =
          "SELECT * FROM contacts WHERE email = 'memo-alice@example.com' AND id = $1";

        const replaceAllSpy = vi.spyOn(String.prototype, "replaceAll");

        try {
          yield* Effect.forEach([1, 2, 3], () =>
            Effect.void.pipe(
              Effect.withSpan("sql.query", {
                attributes: {
                  "db.query.text": sqlWithSecret,
                },
              })
            )
          ).pipe(
            Effect.provide(
              ObservabilityFromEnv.pipe(
                Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
                Layer.provide(
                  ConfigProvider.layer(
                    ConfigProvider.fromEnv({
                      env: {
                        OTEL_EXPORTER_OTLP_ENDPOINT:
                          "https://otlp.example.test",
                      },
                    })
                  )
                )
              )
            ),
            Effect.provide(TestConsole.layer)
          );

          const emailRedactionCalls = replaceAllSpy.mock.calls.filter(
            ([, replacement]) => Object.is(replacement, "[redacted-email]")
          );

          assert.strictEqual(emailRedactionCalls.length, 1);
        } finally {
          replaceAllSpy.mockRestore();
        }

        const traceBody = requests
          .filter((request) => request.url.endsWith("/v1/traces"))
          .map((request) => request.body)
          .join("\n");

        assert.include(traceBody, "[redacted-email]");
        assert.notInclude(traceBody, "memo-alice@example.com");
      })
  );

  it.effect("gzip-compresses OTLP export payloads larger than 1 KiB", () =>
    Effect.gen(function* testGzipExport() {
      const { client, requests } = makeRecordingHttpClient();

      yield* Effect.forEach(Array.from({ length: 12 }), (_, index) =>
        Effect.void.pipe(
          Effect.withSpan(`batch.span.${index}`, {
            attributes: {
              detail: "x".repeat(120),
            },
          })
        )
      ).pipe(
        Effect.provide(
          ObservabilityFromEnv.pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: {
                    OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.example.test",
                  },
                })
              )
            )
          )
        ),
        Effect.provide(TestConsole.layer)
      );

      const traceRequests = requests.filter((request) =>
        request.url.endsWith("/v1/traces")
      );

      assert.isAtLeast(traceRequests.length, 1);
      assert.isTrue(
        traceRequests.some(
          (request) => request.headers["content-encoding"] === "gzip"
        )
      );
    })
  );

  it.effect(
    "scrubs whsec_ and mqa_/mqt_/mqr_ tokens plus nested array/object span attributes",
    () =>
      Effect.gen(function* testSecretAndNestedAttributeScrubbing() {
        const { client, requests } = makeRecordingHttpClient();

        yield* Effect.void.pipe(
          Effect.withSpan("audit.nested", {
            attributes: {
              items: ["mq_api123", "whsec_sig456", "mqa_code", "mqt_acc"],
              nested: {
                owner: "alice@example.com",
                refresh: "mqr_ref789",
              },
            },
          }),
          Effect.provide(
            ObservabilityFromEnv.pipe(
              Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
              Layer.provide(
                ConfigProvider.layer(
                  ConfigProvider.fromEnv({
                    env: {
                      OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.example.test",
                    },
                  })
                )
              )
            )
          ),
          Effect.provide(TestConsole.layer)
        );

        const traceBody = requests
          .filter((request) => request.url.endsWith("/v1/traces"))
          .map((request) => request.body)
          .join("\n");

        assert.notInclude(traceBody, "mq_api123");
        assert.notInclude(traceBody, "whsec_sig456");
        assert.notInclude(traceBody, "mqa_code");
        assert.notInclude(traceBody, "mqt_acc");
        assert.notInclude(traceBody, "mqr_ref789");
        assert.notInclude(traceBody, "alice@example.com");
      })
  );
});
