import { assert, describe, it } from "@effect/vitest";
import {
  ConfigProvider,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
} from "effect";
import type { HttpClientRequest } from "effect/http";
import { TestClock } from "effect/testing";

import {
  fakeHttpClient,
  fakeHttpResponse,
  fakeJsonResponse,
} from "../shared/test-http.ts";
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

const checkUpdateWith = (http: ReturnType<typeof fakeHttpClient>) =>
  Effect.gen(function* run() {
    const checker = yield* UpdateChecker;

    return yield* checker.check;
  }).pipe(
    Effect.provide(
      makeUpdateCheckerLayer({
        currentVersion: "0.1.0",
        disabled: false,
      }).pipe(Layer.provide(http))
    )
  );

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

        const fakeHttp = fakeHttpClient((request) =>
          Effect.sync(() => {
            seenRequests.push(request);

            return fakeJsonResponse(request, 200, {
              html_url:
                "https://github.com/mailquilt/mailquilt/releases/tag/v0.2.0",
              tag_name: "v0.2.0",
            });
          })
        );

        const checkerLayer = makeUpdateCheckerLayer({
          currentVersion: "v0.1.0",
          disabled: false,
        }).pipe(Layer.provide(fakeHttp));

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
        assert.strictEqual(
          seenRequests[0]?.headers.accept,
          "application/vnd.github+json"
        );
        assert.strictEqual(seenRequests[0]?.headers["user-agent"], "Mailquilt");
        assert.notInclude(JSON.stringify(seenRequests[0]?.headers), "0.1.0");
      })
  );

  it.effect(
    "UpdateCheckerFromEnv honors DISABLE_UPDATE_CHECK=true and dies on invalid flag values",
    () =>
      Effect.gen(function* disabledViaEnv() {
        let calls = 0;

        const fakeHttp = fakeHttpClient((request) =>
          Effect.sync(() => {
            calls += 1;

            return fakeHttpResponse(request, 500);
          })
        );

        const runWithEnv = (env: Record<string, string>) =>
          Effect.gen(function* run() {
            const checker = yield* UpdateChecker;

            return yield* checker.check;
          }).pipe(
            Effect.provide(
              UpdateCheckerFromEnv.pipe(
                Layer.provide(fakeHttp),
                Layer.provide(
                  ConfigProvider.layer(ConfigProvider.fromEnv({ env }))
                )
              )
            )
          );

        const result = yield* runWithEnv({
          DISABLE_UPDATE_CHECK: "true",
          MAILQUILT_VERSION: "0.1.0",
        });

        assert.strictEqual(calls, 0);
        assert.strictEqual(result.currentVersion, "0.1.0");
        assert.isNull(result.latestVersion);
        assert.isNull(result.releaseUrl);
        assert.isFalse(result.updateAvailable);

        const invalidExit = yield* Effect.exit(
          runWithEnv({
            DISABLE_UPDATE_CHECK: "yes",
            MAILQUILT_VERSION: "0.1.0",
          })
        );

        assert.isTrue(Exit.isFailure(invalidExit));
      })
  );

  it.effect("makes no outbound request on an unversioned build", () =>
    Effect.gen(function* unversionedBuild() {
      let calls = 0;

      const fakeHttp = fakeHttpClient((request) =>
        Effect.sync(() => {
          calls += 1;

          return fakeHttpResponse(request, 500);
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
          }).pipe(Layer.provide(fakeHttp))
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

        const fakeHttp = fakeHttpClient((request) =>
          Effect.sync(() => {
            calls += 1;

            return fakeHttpResponse(request, 403, "rate limited", {
              onStreamDrained: () => {
                drainedCount += 1;
              },
            });
          })
        );

        const checkerLayer = makeUpdateCheckerLayer({
          currentVersion: "0.1.0",
          disabled: false,
        }).pipe(Layer.provide(fakeHttp));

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
    "times out a hung GitHub request after 5 seconds and caches the 1-hour error backoff",
    () =>
      Effect.gen(function* timeoutAndBackoff() {
        let calls = 0;

        const fakeHttp = fakeHttpClient(() =>
          Effect.suspend(() => {
            calls += 1;

            return Effect.never;
          })
        );

        const checkerLayer = makeUpdateCheckerLayer({
          currentVersion: "0.1.0",
          disabled: false,
        }).pipe(Layer.provide(fakeHttp));

        const result = yield* Effect.gen(function* run() {
          const checker = yield* UpdateChecker;
          const firstFiber = yield* checker.check.pipe(Effect.forkChild);

          yield* TestClock.adjust("6 seconds");
          const first = yield* Fiber.join(firstFiber);

          yield* TestClock.adjust(Duration.minutes(30));
          const second = yield* checker.check;

          yield* TestClock.adjust(UPDATE_CHECK_ERROR_TTL);
          const thirdFiber = yield* checker.check.pipe(Effect.forkChild);
          yield* TestClock.adjust("6 seconds");
          const third = yield* Fiber.join(thirdFiber);

          return { first, second, third };
        }).pipe(Effect.provide(checkerLayer));

        assert.isFalse(result.first.updateAvailable);
        assert.isNull(result.first.latestVersion);
        assert.isFalse(result.second.updateAvailable);
        assert.isFalse(result.third.updateAvailable);
        assert.strictEqual(calls, 2);
      })
  );

  it.effect(
    "returns no update when GitHub returns malformed JSON, unexpected schema, or a non-semver tag",
    () =>
      Effect.gen(function* malformedResponses() {
        const badJson = yield* checkUpdateWith(
          fakeHttpClient((request) =>
            Effect.succeed(
              fakeHttpResponse(request, 200, "not-json{", {
                headers: { "content-type": "application/json" },
              })
            )
          )
        );

        const badSchema = yield* checkUpdateWith(
          fakeHttpClient((request) =>
            Effect.succeed(fakeJsonResponse(request, 200, { unexpected: true }))
          )
        );

        const nonSemver = yield* checkUpdateWith(
          fakeHttpClient((request) =>
            Effect.succeed(
              fakeJsonResponse(request, 200, {
                html_url:
                  "https://github.com/mailquilt/mailquilt/releases/tag/nightly",
                tag_name: "nightly",
              })
            )
          )
        );

        for (const result of [badJson, badSchema, nonSemver]) {
          assert.strictEqual(result.currentVersion, "0.1.0");
          assert.isNull(result.latestVersion);
          assert.isNull(result.releaseUrl);
          assert.isFalse(result.updateAvailable);
        }
      })
  );

  it.effect(
    "ignores release URLs outside the Mailquilt GitHub repository",
    () =>
      Effect.gen(function* untrustedUrl() {
        const fakeHttp = fakeHttpClient((request) =>
          Effect.sync(() =>
            fakeJsonResponse(request, 200, {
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
            }).pipe(Layer.provide(fakeHttp))
          )
        );

        assert.isTrue(result.updateAvailable);
        assert.strictEqual(result.latestVersion, "0.3.0");
        assert.isNull(result.releaseUrl);
      })
  );
});
