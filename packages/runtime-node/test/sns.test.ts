import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { assert, describe, it } from "@effect/vitest";
import { deploymentModeLayer, SesNotifications } from "@repo/core";
import { ConfigProvider, Effect, Layer } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";

import { SesNotificationsLive } from "../src/sns.ts";

interface RecordedFetchCall {
  readonly redirect: globalThis.RequestInit["redirect"];
  readonly url: string;
}

const SUBSCRIBE_URL =
  "https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription&TopicArn=arn:aws:sns:eu-west-1:123456789012:ses-feedback&Token=2336412f37";

const SIBLING_URL = "https://sibling.example/check";

const localRedirectServer = () =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const paths: string[] = [];

      const server = createServer((req, res) => {
        const path = req.url ?? "/";

        paths.push(path);

        if (path === "/sns") {
          res.writeHead(302, { location: "/sns-redirected" });
          res.end();

          return;
        }

        if (path === "/sns-redirected") {
          res.writeHead(200, { "content-type": "text/xml" });
          res.end("<ConfirmSubscriptionResponse/>");

          return;
        }

        if (path === "/sibling") {
          res.writeHead(302, { location: "/sibling-redirected" });
          res.end();

          return;
        }

        res.writeHead(200, { "content-type": "text/plain" });
        res.end("ok");
      }).listen(0, "127.0.0.1");

      await once(server, "listening");

      return { paths, server };
    }),
    ({ server }) =>
      Effect.sync(() => {
        server.closeAllConnections();
        server.close();
      })
  ).pipe(
    Effect.map(({ paths, server }) => {
      // SAFETY: a server listening on a TCP address reports it as an AddressInfo.
      const { port } = server.address() as AddressInfo;

      return { baseUrl: `http://127.0.0.1:${port}`, paths };
    })
  );

const makeRecordingFetch = (baseUrl: string) => {
  const calls: RecordedFetchCall[] = [];

  const fetchImpl: typeof globalThis.fetch = Object.assign(
    (input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);

      calls.push({ redirect: init?.redirect, url });

      const route = url.startsWith("https://sns.eu-west-1.amazonaws.com/")
        ? "/sns"
        : "/sibling";

      return globalThis.fetch(`${baseUrl}${route}`, init);
    },
    { preconnect: globalThis.fetch.preconnect }
  );

  return { calls, fetchImpl };
};

describe("SesNotificationsLive fetch isolation", () => {
  it.effect.each([
    {
      makeLayer: () =>
        Layer.mergeAll(FetchHttpClient.layer, SesNotificationsLive),
      name: "when merged after sibling HTTP clients",
    },
    {
      makeLayer: () =>
        Layer.mergeAll(SesNotificationsLive, FetchHttpClient.layer),
      name: "when merged before sibling HTTP clients",
    },
  ])("sets redirect: manual only on SNS fetches $name", ({ makeLayer }) =>
    Effect.scoped(
      Effect.gen(function* verifyRedirectIsolation() {
        const { baseUrl, paths } = yield* localRedirectServer();
        const { calls, fetchImpl } = makeRecordingFetch(baseUrl);

        const result = yield* Effect.gen(function* callBothClients() {
          const sns = yield* SesNotifications;
          const http = yield* HttpClient.HttpClient;

          const snsError = yield* sns
            .confirmSubscription(SUBSCRIBE_URL)
            .pipe(Effect.flip);

          const siblingResponse = yield* http.get(SIBLING_URL);

          return { siblingStatus: siblingResponse.status, snsError };
        }).pipe(
          Effect.provide(
            makeLayer().pipe(Layer.provide(deploymentModeLayer(false)))
          ),
          Effect.provide(
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))
          ),
          Effect.provideService(FetchHttpClient.Fetch, fetchImpl)
        );

        assert.strictEqual(result.snsError._tag, "SnsUnreachable");
        assert.strictEqual(result.siblingStatus, 200);

        assert.strictEqual(calls.length, 2);

        const snsCall = calls.find((call) => call.url === SUBSCRIBE_URL);
        const siblingCall = calls.find((call) => call.url === SIBLING_URL);

        assert.isDefined(snsCall);
        assert.isDefined(siblingCall);
        assert.strictEqual(snsCall.redirect, "manual");
        assert.isUndefined(siblingCall.redirect);
        assert.notInclude(paths, "/sns-redirected");
        assert.include(paths, "/sibling-redirected");
      })
    )
  );
});
