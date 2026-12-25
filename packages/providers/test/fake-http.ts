import {
  HostLookupFailed,
  HostNotFound,
  OutboundBlocked,
  OutboundGuard,
} from "@repo/core";
import { Context, Effect, Layer, Option, Ref } from "effect";
import type { HttpBody } from "effect/http";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientError,
  HttpClientResponse,
} from "effect/http";
import { NetAddress } from "effect/net";

export interface RecordedHttpRequest {
  readonly body: readonly (readonly [string, string])[] | string | null;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly method: string;
  readonly redirect: globalThis.RequestInit["redirect"];
  readonly url: string;
}

export type PlannedHttpResponse =
  | {
      readonly body: string | ReadableStream<Uint8Array> | null;
      readonly headers?: Readonly<Record<string, string>>;
      readonly status: number;
    }
  | "never"
  | "connect-error"
  | "read-error";

export type PlannedHostFailure = "blocked" | "lookup-failed" | "not-found";

export class FakeHttp extends Context.Service<
  FakeHttp,
  {
    readonly blockHost: (host: string) => Effect.Effect<void>;
    readonly checkedHosts: Effect.Effect<readonly string[]>;
    readonly enqueue: (
      ...responses: readonly PlannedHttpResponse[]
    ) => Effect.Effect<void>;
    readonly failNextHostCheck: (
      failure: PlannedHostFailure
    ) => Effect.Effect<void>;
    readonly requests: Effect.Effect<readonly RecordedHttpRequest[]>;
  }
>()("test/FakeHttp") {}

const readRequestBody = (body: HttpBody.HttpBody) => {
  if (body._tag === "FormData") {
    const entries: [string, string][] = [];

    for (const [key, value] of body.formData.entries()) {
      entries.push([key, value instanceof File ? "[file]" : value]);
    }

    return entries;
  }

  if (body._tag === "Uint8Array") {
    return new TextDecoder("utf-8").decode(body.body);
  }

  return null;
};

export interface FakeHttpOptions {
  readonly defaultResponse?: () => Response;
  readonly ip?: string;
  readonly leakedSecret?: string;
}

export const makeFakeHttpLayer = (options: FakeHttpOptions = {}) =>
  Layer.effectContext(
    Effect.gen(function* setupFakeHttp() {
      const requests = yield* Ref.make<readonly RecordedHttpRequest[]>([]);
      const checkedHosts = yield* Ref.make<readonly string[]>([]);
      const blockedHosts = yield* Ref.make<ReadonlySet<string>>(new Set());

      const plannedHostFailure = yield* Ref.make(
        Option.none<PlannedHostFailure>()
      );

      const queue = yield* Ref.make<readonly PlannedHttpResponse[]>([]);
      const ip = options.ip ?? "203.0.113.42";

      const secretSuffix =
        options.leakedSecret === undefined ? "" : ` ${options.leakedSecret}`;

      const http = HttpClient.make((request) =>
        Effect.gen(function* handleRequest() {
          const requestInit = yield* Effect.serviceOption(
            FetchHttpClient.RequestInit
          );

          yield* Ref.update(requests, (list) => [
            ...list,
            {
              body: readRequestBody(request.body),
              headers: request.headers,
              method: request.method,
              redirect: Option.getOrUndefined(requestInit)?.redirect,
              url: request.url,
            },
          ]);

          const next = yield* Ref.modify(queue, (items) => {
            const [head, ...tail] = items;

            return [head, tail] as const;
          });

          if (next === undefined) {
            return HttpClientResponse.fromWeb(
              request,
              options.defaultResponse?.() ?? Response.json({})
            );
          }

          if (next === "never") {
            return yield* Effect.never;
          }

          if (next === "connect-error") {
            const cause = Object.assign(
              new Error(`connect ECONNREFUSED ${request.url}${secretSuffix}`),
              { code: "ECONNREFUSED", syscall: "connect" }
            );

            return yield* new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({ cause, request }),
            });
          }

          if (next === "read-error") {
            const cause = Object.assign(
              new Error(`read ETIMEDOUT ${request.url}${secretSuffix}`),
              { code: "ETIMEDOUT", syscall: "read" }
            );

            return yield* new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({ cause, request }),
            });
          }

          const init: ResponseInit =
            next.headers === undefined
              ? { status: next.status }
              : { headers: next.headers, status: next.status };

          return HttpClientResponse.fromWeb(
            request,
            new Response(next.body, init)
          );
        })
      );

      const guard = OutboundGuard.of({
        check: (host, port) =>
          Effect.gen(function* checkOutboundHost() {
            yield* Ref.update(checkedHosts, (hosts) => [...hosts, host]);

            const hostFailure = yield* Ref.getAndSet(
              plannedHostFailure,
              Option.none()
            );

            if (Option.isSome(hostFailure)) {
              if (hostFailure.value === "blocked") {
                return yield* new OutboundBlocked({ host });
              }

              if (hostFailure.value === "not-found") {
                return yield* new HostNotFound({ host });
              }

              return yield* new HostLookupFailed({
                detail: "DNS timeout (ETIMEOUT)",
                host,
              });
            }

            if ((yield* Ref.get(blockedHosts)).has(host)) {
              return yield* new OutboundBlocked({ host });
            }

            return NetAddress.inetAddressFromIpStringUnsafe(ip, port);
          }),
      });

      const fake = FakeHttp.of({
        blockHost: (host) =>
          Ref.update(blockedHosts, (set) => new Set([...set, host])),
        checkedHosts: Ref.get(checkedHosts),
        enqueue: (...responses) =>
          Ref.update(queue, (items) => [...items, ...responses]),
        failNextHostCheck: (failure) =>
          Ref.set(plannedHostFailure, Option.some(failure)),
        requests: Ref.get(requests),
      });

      return Context.make(HttpClient.HttpClient, http).pipe(
        Context.add(OutboundGuard, guard),
        Context.add(FakeHttp, fake)
      );
    })
  );
