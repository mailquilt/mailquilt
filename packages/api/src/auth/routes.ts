import { ByteSize, Effect, Option } from "effect";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import { clientIpFromHeaderOrPeer } from "../client-ip.ts";
import { hasUnsafeRequest } from "../security-headers.ts";
import { AUTH_BASE_PATH, isAllowedAuthEndpoint } from "./allow-list.ts";
import { CLIENT_IP_HEADER, resolveBetterAuth } from "./better-auth.ts";
import { AuthConfig } from "./config.ts";

const AUTH_RESPONSE_HEADERS = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
} as const;

const notFound = HttpServerResponse.empty({
  headers: AUTH_RESPONSE_HEADERS,
  status: 404,
});

const MAX_AUTH_BODY_SIZE = ByteSize.kibibytes(64);

const forwardedHeaders = (
  request: HttpServerRequest.HttpServerRequest,
  ip: Option.Option<string>
) => {
  const headers = new Headers(Object.entries(request.headers));

  headers.delete(CLIENT_IP_HEADER);

  if (Option.isSome(ip)) {
    headers.set(CLIENT_IP_HEADER, ip.value);
  }

  return headers;
};

interface AuthHandler {
  readonly handleRequest?: (request: Request) => Effect.Effect<Response>;
  readonly handler: (request: Request) => Promise<Response>;
}

const makeAuthRequestHandler = <R>(
  getAuth: Effect.Effect<AuthHandler, never, R>
) =>
  Effect.gen(function* handleAuthRequest() {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const config = yield* AuthConfig;

    if (
      !request.url.startsWith("/") ||
      request.url.startsWith("//") ||
      hasUnsafeRequest(request)
    ) {
      return notFound;
    }

    const baseUrl = URL.parse(config.appUrl);

    if (baseUrl === null) {
      return notFound;
    }

    const url = URL.parse(request.url, baseUrl.origin);

    if (
      url === null ||
      url.origin !== baseUrl.origin ||
      !url.pathname.startsWith(AUTH_BASE_PATH)
    ) {
      return notFound;
    }

    const path = url.pathname.slice(AUTH_BASE_PATH.length);

    if (!isAllowedAuthEndpoint(request.method, path)) {
      return notFound;
    }

    const body =
      request.method === "GET"
        ? null
        : yield* request.arrayBuffer.pipe(
            Effect.provideService(
              HttpIncomingMessage.MaxBodySize,
              MAX_AUTH_BODY_SIZE
            )
          );

    const auth = yield* getAuth;

    const webRequest = new Request(url.href, {
      body,
      headers: forwardedHeaders(
        request,
        clientIpFromHeaderOrPeer(request, config.clientIpHeader)
      ),
      method: request.method,
    });

    const response =
      auth.handleRequest === undefined
        ? yield* Effect.promise(() => auth.handler(webRequest))
        : yield* auth.handleRequest(webRequest);

    return HttpServerResponse.setHeaders(
      HttpServerResponse.fromWeb(response),
      AUTH_RESPONSE_HEADERS
    );
  });

/**
 * Builds the `/api/auth/*` router layer with a custom Better Auth factory.
 */
export const makeAuthRoutes = <R>(
  getAuth: Effect.Effect<AuthHandler, never, R>
) =>
  HttpRouter.add("*", `${AUTH_BASE_PATH}/*`, makeAuthRequestHandler(getAuth));

/**
 * Better Auth under `/api/auth`, behind our allow list. A request for any
 * other Better Auth endpoint gets 404 here and never reaches Better Auth.
 */
export const AuthRoutes = makeAuthRoutes(resolveBetterAuth);
