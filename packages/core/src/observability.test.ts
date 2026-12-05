import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  Effect,
  Exit,
  Inspectable,
  Layer,
  Option,
  Schema,
  Stream,
} from "effect";
import {
  Cookies,
  Headers,
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
  HttpIncomingMessage,
  HttpMiddleware,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
  UrlParams,
} from "effect/http";
import { TestConsole } from "effect/testing";

import {
  flushObservability,
  ObservabilityFromEnv,
  parseOtlpEndpoint,
  parseOtlpHeaders,
} from "./observability.ts";

interface RecordedRequest {
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly url: string;
}

const decodeRequestBody = (request: HttpClientRequest.HttpClientRequest) => {
  if (request.body._tag === "Uint8Array") {
    return Array.from(request.body.body, (byte) =>
      String.fromCodePoint(byte)
    ).join("");
  }

  return "";
};

const LogLineSchema = Schema.fromJsonString(
  Schema.Struct({
    annotations: Schema.Record(Schema.String, Schema.String),
    level: Schema.String,
  })
);

const decodeLogLine = Schema.decodeUnknownSync(LogLineSchema);

const okResponse = (request: HttpClientRequest.HttpClientRequest) => {
  const unsupported = Effect.fail(
    new HttpClientError.HttpClientError({
      reason: new HttpClientError.DecodeError({
        cause: new Error("Unsupported in test response"),
        request,
        // SAFETY: DecodeError's response field is never read when unsupported is not triggered.
        response: undefined as never,
      }),
    })
  );

  const response: HttpClientResponse.HttpClientResponse = {
    [HttpClientResponse.TypeId]: HttpClientResponse.TypeId,
    [HttpIncomingMessage.TypeId]: HttpIncomingMessage.TypeId,
    [Inspectable.NodeInspectSymbol]: request[Inspectable.NodeInspectSymbol],
    arrayBuffer: Effect.succeed(new ArrayBuffer(0)),
    cookies: Cookies.empty,
    formData: unsupported,
    headers: Headers.empty,
    json: Effect.succeed({}),
    pipe: request.pipe,
    remoteAddress: Option.none(),
    request,
    status: 200,
    stream: Stream.empty,
    text: Effect.succeed(""),
    toJSON: request.toJSON,
    upgrade: unsupported,
    url: request.url,
    urlParamsBody: Effect.succeed(UrlParams.empty),
  };

  return response;
};

const makeRecordingHttpClient = () => {
  const requests: RecordedRequest[] = [];

  const client = HttpClient.make(
    (request: HttpClientRequest.HttpClientRequest) =>
      Effect.sync(() => {
        requests.push({
          body: decodeRequestBody(request),
          headers: { ...request.headers },
          url: request.url,
        });

        return okResponse(request);
      })
  );

  return { client, requests };
};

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
          yield* flushObservability;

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
    "exports traces and logs over OTLP while keeping JSON console logs when OTEL_EXPORTER_OTLP_ENDPOINT is set",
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
          yield* Effect.logInfo("Handled request").pipe(
            Effect.withSpan("http.request")
          );
          yield* flushObservability;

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
          Effect.provide(TestConsole.layer)
        );

        assert.isAtLeast(lines.length, 1);

        const firstLine = decodeLogLine(String(lines[0]));

        assert.strictEqual(firstLine.level, "INFO");

        const urls = requests.map((request) => request.url);

        assert.include(urls, "https://otlp.example.test/collector/v1/traces");
        assert.include(urls, "https://otlp.example.test/collector/v1/logs");

        for (const request of requests) {
          assert.strictEqual(request.headers.authorization, "Bearer tok-123");
        }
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
          yield* Effect.logInfo("No export").pipe(Effect.withSpan("noop"));
          yield* flushObservability;
        }).pipe(
          Effect.provide(
            ObservabilityFromEnv.pipe(
              Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
              Layer.provide(
                ConfigProvider.layer(ConfigProvider.fromEnv({ env }))
              )
            )
          ),
          Effect.provide(TestConsole.layer)
        );

        assert.strictEqual(requests.length, 0);
      })
  );

  it.effect("dies on an invalid OTEL_EXPORTER_OTLP_ENDPOINT", () =>
    Effect.gen(function* invalidEndpoint() {
      const { client } = makeRecordingHttpClient();

      const exit = yield* Effect.exit(
        Effect.void.pipe(
          Effect.provide(
            ObservabilityFromEnv.pipe(
              Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
              Layer.provide(
                ConfigProvider.layer(
                  ConfigProvider.fromEnv({
                    env: { OTEL_EXPORTER_OTLP_ENDPOINT: "not-a-url" },
                  })
                )
              )
            )
          )
        )
      );

      assert.isTrue(Exit.isFailure(exit));
    })
  );

  it.effect(
    "redacts URL query parameter values in exported OTLP HTTP server spans",
    () =>
      Effect.gen(function* redactedHttpSpans() {
        const { client, requests } = makeRecordingHttpClient();

        const env = {
          OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.example.test",
          OTEL_SERVICE_NAME: "mailquilt-test",
        };

        const serverRequest = HttpServerRequest.fromClientRequest(
          HttpClientRequest.get(
            "https://app.example.test/webhooks/ses?token=SECRET_TOKEN&search=alice@example.com&code=OAUTH_CODE&state=OAUTH_STATE"
          )
        );

        const response = yield* Effect.gen(function* run() {
          const router = yield* HttpRouter.HttpRouter;

          const result = yield* HttpMiddleware.tracer(
            router.asHttpEffect()
          ).pipe(
            Effect.provideService(
              HttpServerRequest.HttpServerRequest,
              serverRequest
            )
          );

          yield* flushObservability;

          return result;
        }).pipe(
          Effect.provide(
            HttpRouter.add(
              "GET",
              "/webhooks/ses",
              Effect.succeed(HttpServerResponse.empty({ status: 204 }))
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

        assert.strictEqual(response.status, 204);

        const traceRequests = requests.filter(
          (request) => request.url === "https://otlp.example.test/v1/traces"
        );

        assert.isAtLeast(traceRequests.length, 1);

        const exportedPayload = traceRequests
          .map((request) => request.body)
          .join("\n");

        assert.include(exportedPayload, "/webhooks/ses");
        assert.include(
          exportedPayload,
          "token=REDACTED&search=REDACTED&code=REDACTED&state=REDACTED"
        );

        for (const secret of [
          "SECRET_TOKEN",
          "alice@example.com",
          "alice%40example.com",
          "OAUTH_CODE",
          "OAUTH_STATE",
        ]) {
          assert.notInclude(exportedPayload, secret);
        }
      })
  );
});
