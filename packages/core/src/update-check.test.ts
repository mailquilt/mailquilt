import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  Duration,
  Effect,
  Inspectable,
  Layer,
  Option,
  Stream,
} from "effect";
import {
  Cookies,
  Headers,
  HttpClient,
  HttpClientError,
  HttpClientResponse,
  HttpIncomingMessage,
  UrlParams,
} from "effect/http";
import type { HttpClientRequest } from "effect/http";
import { TestClock } from "effect/testing";

import {
  isNewerVersion,
  makeUpdateCheckerLayer,
  parseReleaseVersion,
  UPDATE_CHECK_CACHE_TTL,
  UPDATE_CHECK_ERROR_TTL,
  UPDATE_CHECK_URL,
  UpdateChecker,
  UpdateCheckerFromEnv,
} from "./update-check.ts";

interface FakeReleaseBody {
  readonly html_url: string;
  readonly tag_name: string;
}

const fakeResponse = (
  request: HttpClientRequest.HttpClientRequest,
  status: number,
  body?: FakeReleaseBody,
  stream: Stream.Stream<
    Uint8Array,
    HttpClientError.HttpClientError
  > = Stream.empty
) => {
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
    json: Effect.succeed(
      body === undefined
        ? null
        : { html_url: body.html_url, tag_name: body.tag_name }
    ),
    pipe: request.pipe,
    remoteAddress: Option.none(),
    request,
    status,
    stream,
    text: Effect.succeed(body === undefined ? "" : JSON.stringify(body)),
    toJSON: request.toJSON,
    upgrade: unsupported,
    url: request.url,
    urlParamsBody: Effect.succeed(UrlParams.empty),
  };

  return response;
};

describe("update check", () => {
  it("parses release versions and compares them", () => {
    assert.strictEqual(
      Option.getOrNull(parseReleaseVersion("v0.1.0")),
      "0.1.0"
    );
    assert.strictEqual(Option.getOrNull(parseReleaseVersion("1.2.3")), "1.2.3");
    assert.isTrue(Option.isNone(parseReleaseVersion("dev")));
    assert.isTrue(Option.isNone(parseReleaseVersion("latest")));
    assert.isTrue(Option.isNone(parseReleaseVersion("0.1.0-rc.1")));
    assert.isTrue(Option.isNone(parseReleaseVersion(undefined)));

    assert.isTrue(isNewerVersion("0.1.0", "0.1.1"));
    assert.isTrue(isNewerVersion("0.1.9", "0.2.0"));
    assert.isTrue(isNewerVersion("0.9.9", "1.0.0"));
    assert.isFalse(isNewerVersion("0.2.0", "0.2.0"));
    assert.isFalse(isNewerVersion("0.2.0", "0.1.9"));
  });

  it.effect(
    "detects a newer release without sending version or telemetry headers, and caches for 24 hours",
    () =>
      Effect.gen(function* newerRelease() {
        const seenRequests: HttpClientRequest.HttpClientRequest[] = [];

        const fakeHttp = HttpClient.make((request) =>
          Effect.sync(() => {
            seenRequests.push(request);

            return fakeResponse(request, 200, {
              html_url:
                "https://github.com/mailquilt/mailquilt/releases/tag/v0.2.0",
              tag_name: "v0.2.0",
            });
          })
        );

        const checkerLayer = makeUpdateCheckerLayer({
          currentVersion: "v0.1.0",
          disabled: false,
        }).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, fakeHttp)));

        const result = yield* Effect.gen(function* run() {
          const checker = yield* UpdateChecker;
          const first = yield* checker.check;
          const second = yield* checker.check;

          yield* TestClock.adjust(UPDATE_CHECK_CACHE_TTL);
          const third = yield* checker.check;

          return { first, second, third };
        }).pipe(Effect.provide(checkerLayer));

        assert.strictEqual(result.first.currentVersion, "0.1.0");
        assert.strictEqual(result.first.latestVersion, "0.2.0");
        assert.strictEqual(
          result.first.releaseUrl,
          "https://github.com/mailquilt/mailquilt/releases/tag/v0.2.0"
        );
        assert.isTrue(result.first.updateAvailable);
        assert.deepStrictEqual(result.second, result.first);
        assert.deepStrictEqual(result.third, result.first);

        assert.strictEqual(seenRequests.length, 2);
        assert.strictEqual(seenRequests[0]?.url, UPDATE_CHECK_URL);
        assert.strictEqual(seenRequests[0]?.headers["user-agent"], "Mailquilt");
        assert.notInclude(JSON.stringify(seenRequests[0]?.headers), "0.1.0");
      })
  );

  it.effect("makes no outbound request when DISABLE_UPDATE_CHECK=true", () =>
    Effect.gen(function* disabledViaEnv() {
      let calls = 0;

      const fakeHttp = HttpClient.make((request) =>
        Effect.sync(() => {
          calls += 1;

          return fakeResponse(request, 500);
        })
      );

      const result = yield* Effect.gen(function* run() {
        const checker = yield* UpdateChecker;

        return yield* checker.check;
      }).pipe(
        Effect.provide(
          UpdateCheckerFromEnv.pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient, fakeHttp)),
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: {
                    DISABLE_UPDATE_CHECK: "true",
                    MAILQUILT_VERSION: "0.1.0",
                  },
                })
              )
            )
          )
        )
      );

      assert.strictEqual(calls, 0);
      assert.strictEqual(result.currentVersion, "0.1.0");
      assert.isNull(result.latestVersion);
      assert.isNull(result.releaseUrl);
      assert.isFalse(result.updateAvailable);
    })
  );

  it.effect("makes no outbound request on an unversioned build", () =>
    Effect.gen(function* unversionedBuild() {
      let calls = 0;

      const fakeHttp = HttpClient.make((request) =>
        Effect.sync(() => {
          calls += 1;

          return fakeResponse(request, 500);
        })
      );

      const result = yield* Effect.gen(function* run() {
        const checker = yield* UpdateChecker;

        return yield* checker.check;
      }).pipe(
        Effect.provide(
          makeUpdateCheckerLayer({
            currentVersion: "dev",
            disabled: false,
          }).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, fakeHttp)))
        )
      );

      assert.strictEqual(calls, 0);
      assert.isNull(result.currentVersion);
      assert.isFalse(result.updateAvailable);
    })
  );

  it.effect(
    "returns no update and backs off for 1 hour when GitHub is unreachable",
    () =>
      Effect.gen(function* offlineInstall() {
        let calls = 0;
        let drainedCount = 0;

        const fakeHttp = HttpClient.make((request) =>
          Effect.sync(() => {
            calls += 1;

            return fakeResponse(
              request,
              403,
              undefined,
              Stream.make(new Uint8Array([1, 2, 3])).pipe(
                Stream.ensuring(
                  Effect.sync(() => {
                    drainedCount += 1;
                  })
                )
              )
            );
          })
        );

        const checkerLayer = makeUpdateCheckerLayer({
          currentVersion: "0.1.0",
          disabled: false,
        }).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, fakeHttp)));

        const result = yield* Effect.gen(function* run() {
          const checker = yield* UpdateChecker;
          const first = yield* checker.check;
          yield* TestClock.adjust(Duration.minutes(30));
          const second = yield* checker.check;
          yield* TestClock.adjust(UPDATE_CHECK_ERROR_TTL);
          const third = yield* checker.check;

          return { first, second, third };
        }).pipe(Effect.provide(checkerLayer));

        assert.isFalse(result.first.updateAvailable);
        assert.isNull(result.first.latestVersion);
        assert.isFalse(result.second.updateAvailable);
        assert.isFalse(result.third.updateAvailable);
        assert.strictEqual(calls, 2);
        assert.strictEqual(drainedCount, 2);
      })
  );

  it.effect(
    "ignores release URLs outside the Mailquilt GitHub repository",
    () =>
      Effect.gen(function* untrustedUrl() {
        const fakeHttp = HttpClient.make((request) =>
          Effect.sync(() =>
            fakeResponse(request, 200, {
              html_url: "https://evil.example/phish",
              tag_name: "v0.3.0",
            })
          )
        );

        const result = yield* Effect.gen(function* run() {
          const checker = yield* UpdateChecker;

          return yield* checker.check;
        }).pipe(
          Effect.provide(
            makeUpdateCheckerLayer({
              currentVersion: "0.1.0",
              disabled: false,
            }).pipe(
              Layer.provide(Layer.succeed(HttpClient.HttpClient, fakeHttp))
            )
          )
        );

        assert.isTrue(result.updateAvailable);
        assert.strictEqual(result.latestVersion, "0.3.0");
        assert.isNull(result.releaseUrl);
      })
  );
});
