import { Effect, Inspectable, Layer, Option, Stream } from "effect";
import type { Schema } from "effect";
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

import { encodeUtf8 } from "./utf8.ts";

export interface FakeHttpResponseOptions {
  readonly headers?: Readonly<Record<string, string>>;
  readonly onStreamDrained?: () => void;
}

/** Decodes a fake `HttpClientRequest`'s `Uint8Array` body into a string. */
export const decodeRequestBody = (
  request: HttpClientRequest.HttpClientRequest
) => {
  if (request.body._tag === "Uint8Array") {
    return Array.from(request.body.body, (byte) =>
      String.fromCodePoint(byte)
    ).join("");
  }

  return "";
};

/** Builds a pure-Effect `HttpClientResponse` for core outbound client tests. */
export const fakeHttpResponse = (
  request: HttpClientRequest.HttpClientRequest,
  status: number,
  body = "",
  options?: FakeHttpResponseOptions
) => {
  const unsupported = Effect.suspend(() =>
    Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.DecodeError({
          cause: new Error("Unsupported in test response"),
          request,
          response,
        }),
      })
    )
  );

  const onStreamDrained = options?.onStreamDrained;

  const bodyStream =
    body.length === 0 ? Stream.empty : Stream.succeed(encodeUtf8(body));

  const stream =
    onStreamDrained === undefined
      ? bodyStream
      : Stream.ensuring(
          bodyStream,
          Effect.sync(() => {
            onStreamDrained();
          })
        );

  const response: HttpClientResponse.HttpClientResponse = {
    [HttpClientResponse.TypeId]: HttpClientResponse.TypeId,
    [HttpIncomingMessage.TypeId]: HttpIncomingMessage.TypeId,
    [Inspectable.NodeInspectSymbol]: request[Inspectable.NodeInspectSymbol],
    arrayBuffer: Effect.succeed(new ArrayBuffer(0)),
    cookies: Cookies.empty,
    formData: unsupported,
    headers: Headers.fromInput(options?.headers),
    json: Effect.suspend(() =>
      Effect.try({
        catch: (cause) =>
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.DecodeError({
              cause,
              request,
              response,
            }),
          }),
        try: () => JSON.parse(body),
      })
    ),
    pipe: request.pipe,
    remoteAddress: Option.none(),
    request,
    status,
    stream,
    text: Effect.succeed(body),
    toJSON: request.toJSON,
    upgrade: unsupported,
    url: request.url,
    urlParamsBody: Effect.succeed(UrlParams.empty),
  };

  return response;
};

/** Builds a JSON `HttpClientResponse` for core outbound client tests. */
export const fakeJsonResponse = (
  request: HttpClientRequest.HttpClientRequest,
  status: number,
  body: Schema.Json,
  headers?: Readonly<Record<string, string>>
) =>
  fakeHttpResponse(request, status, JSON.stringify(body), {
    headers: {
      "content-type": "application/json",
      ...headers,
    },
  });

/** Builds a fake `HttpClient` `Layer` from a request handler. */
export const fakeHttpClient = (
  handler: (
    request: HttpClientRequest.HttpClientRequest
  ) => Effect.Effect<
    HttpClientResponse.HttpClientResponse,
    HttpClientError.HttpClientError
  >
) => Layer.succeed(HttpClient.HttpClient, HttpClient.make(handler));
