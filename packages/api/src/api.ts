import { MailquiltApi } from "@repo/contract";
import { PublicPagesUrl, PublicUrl } from "@repo/core";
import { ByteSize, Effect, Layer, Option } from "effect";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import { ApiKeysHandlers } from "./api-keys.ts";
import { AuthRoutes } from "./auth/routes.ts";
import { CampaignsHandlers } from "./campaigns.ts";
import { ConfirmRoutes } from "./confirm/routes.ts";
import { ContactFieldsHandlers } from "./contact-fields.ts";
import { ContactImportsHandlers } from "./contact-imports.ts";
import { ContactsHandlers } from "./contacts.ts";
import { ImageServeRoutes, ImagesHandlers } from "./images.ts";
import { InstanceHandlers } from "./instance.ts";
import { InvitationsHandlers } from "./invitations.ts";
import { LegalRoutes } from "./legal/routes.ts";
import { ListsHandlers } from "./lists.ts";
import { MembersHandlers } from "./members.ts";
import { OpenApiRoutes } from "./openapi.ts";
import { OrganizationsHandlers } from "./organizations.ts";
import { PreferencesRoutes } from "./preferences/routes.ts";
import { ProviderConnectionsHandlers } from "./provider-connections.ts";
import { SecurityEventsHandlers } from "./security-events.ts";
import {
  extractNormalizedPathname,
  isTokenPublicPath,
  matchesPathPrefix,
  SecurityHeadersMiddleware,
  TOKEN_SAFE_NOT_FOUND_HEADERS,
} from "./security-headers.ts";
import { SendingDomainsHandlers } from "./sending-domains.ts";
import { SignupRoutes } from "./signup/routes.ts";
import { SuppressionsHandlers } from "./suppressions.ts";
import { SystemHandlers } from "./system.ts";
import { TemplatesHandlers } from "./templates.ts";
import { TrackingRoutes } from "./tracking/routes.ts";
import { UnsubscribeRoutes } from "./unsubscribe/routes.ts";
import { SesWebhookRoutes } from "./webhooks/ses.ts";

const MAX_API_BODY_SIZE = ByteSize.kibibytes(64);

const PUBLIC_PAGES_ONLY_PREFIXES = [
  "/unsubscribe",
  "/preferences",
  "/confirm",
  "/subscribe",
  "/legal",
  "/abuse",
  "/images",
] as const;

const SHARED_PUBLIC_STATIC_PATHS = new Set([
  "/public-pages.css",
  "/favicon.svg",
]);

const INVALID_HOST_HEADER_CHARS = /[\s/@?#\\]/u;

const hostnameFromOrigin = (origin: string) =>
  URL.parse(origin)?.hostname.toLowerCase() ?? null;

const extractRequestHostname = (
  request: HttpServerRequest.HttpServerRequest
) => {
  const hostHeader = request.headers.host;

  if (hostHeader !== undefined && hostHeader.trim() !== "") {
    const trimmed = hostHeader.trim();

    if (INVALID_HOST_HEADER_CHARS.test(trimmed)) {
      return null;
    }

    return URL.parse(`http://${trimmed}`)?.hostname.toLowerCase() ?? null;
  }

  return URL.parse(request.originalUrl)?.hostname.toLowerCase() ?? null;
};

/**
 * Enforces host-based routing isolation when `PUBLIC_PAGES_URL` is configured
 * on a distinct hostname (`separateDomain: true`):
 *
 * - Public pages (`/unsubscribe`, `/preferences`, `/confirm`, `/subscribe`,
 *   `/legal`, `/abuse`) and `/images/*` are served only on `PUBLIC_PAGES_URL`.
 * - Tracking routes (`/t/*`) are refused on `APP_URL` and allowed on
 *   `PUBLIC_PAGES_URL` or custom Organization tracking domains.
 * - Shared static assets linked by public pages (`/public-pages.css`,
 *   `/favicon.svg`) are allowed on both hosts.
 * - `/health` is refused on `PUBLIC_PAGES_URL` (remaining reachable on
 *   `APP_URL` and container loopback for health checks).
 * - `/api/*` and dashboard SPA routes are served only on `APP_URL`.
 */
export const isHostAllowedForRequest = (
  request: HttpServerRequest.HttpServerRequest,
  origins: {
    readonly appOrigin: string;
    readonly publicPagesOrigin: string;
    readonly separateDomain: boolean;
  }
) => {
  if (!origins.separateDomain) {
    return true;
  }

  const appHostname = hostnameFromOrigin(origins.appOrigin);
  const publicPagesHostname = hostnameFromOrigin(origins.publicPagesOrigin);
  const requestHostname = extractRequestHostname(request);
  const pathname = extractNormalizedPathname(request.url);

  if (pathname === "/health") {
    return requestHostname !== publicPagesHostname;
  }

  if (SHARED_PUBLIC_STATIC_PATHS.has(pathname)) {
    return (
      requestHostname !== null &&
      (requestHostname === appHostname ||
        requestHostname === publicPagesHostname)
    );
  }

  if (
    PUBLIC_PAGES_ONLY_PREFIXES.some((prefix) =>
      matchesPathPrefix(pathname, prefix)
    )
  ) {
    return requestHostname !== null && requestHostname === publicPagesHostname;
  }

  if (matchesPathPrefix(pathname, "/t")) {
    return requestHostname !== null && requestHostname !== appHostname;
  }

  return requestHostname !== null && requestHostname === appHostname;
};

const hostMismatchNotFound = (pathname: string) =>
  HttpServerResponse.empty({
    headers: isTokenPublicPath(pathname)
      ? TOKEN_SAFE_NOT_FOUND_HEADERS
      : undefined,
    status: 404,
  });

const OriginIsolationRouteMiddleware = HttpRouter.middleware((httpEffect) =>
  Effect.gen(function* enforceApiHostIsolation() {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const publicUrl = yield* Effect.serviceOption(PublicUrl);
    const publicPagesUrl = yield* Effect.serviceOption(PublicPagesUrl);

    if (
      Option.isSome(publicUrl) &&
      Option.isSome(publicPagesUrl) &&
      !isHostAllowedForRequest(request, {
        appOrigin: publicUrl.value.origin,
        publicPagesOrigin: publicPagesUrl.value.origin,
        separateDomain: publicPagesUrl.value.separateDomain,
      })
    ) {
      return hostMismatchNotFound(extractNormalizedPathname(request.url));
    }

    return yield* httpEffect;
  })
).layer;

/**
 * Route-scoped middleware that enforces `PUBLIC_PAGES_URL` host isolation for
 * sibling routes (such as the dashboard static/SPA server) using `PublicUrl`
 * and `PublicPagesUrl` from the server's layer context.
 */
export const OriginIsolationMiddleware = HttpRouter.middleware(
  Effect.gen(function* makeOriginIsolationMiddleware() {
    const publicUrl = yield* PublicUrl;
    const publicPagesUrl = yield* PublicPagesUrl;

    const origins = {
      appOrigin: publicUrl.origin,
      publicPagesOrigin: publicPagesUrl.origin,
      separateDomain: publicPagesUrl.separateDomain,
    };

    return <E, R>(
      httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
    ) =>
      Effect.gen(function* enforceHostIsolation() {
        const request = yield* HttpServerRequest.HttpServerRequest;

        if (!isHostAllowedForRequest(request, origins)) {
          return hostMismatchNotFound(extractNormalizedPathname(request.url));
        }

        return yield* httpEffect;
      });
  })
).layer;

/**
 * Every route the app serves: the public API, Better Auth behind our allow
 * list, the unsubscribe and preferences pages links in emails open, and the
 * webhook SES's bounces and complaints arrive at. The ports its use cases call are request requirements: each
 * runtime provides them per request. A request body larger than 64 KiB is
 * refused with 413, before anyone is signed in: at once when its
 * `Content-Length` says so, or else as soon as more than 64 KiB of it has
 * arrived.
 */
export const ApiLive = Layer.mergeAll(
  Layer.mergeAll(
    HttpApiBuilder.layer(MailquiltApi).pipe(
      Layer.provide(
        Layer.mergeAll(
          ApiKeysHandlers,
          CampaignsHandlers,
          ContactFieldsHandlers,
          ContactImportsHandlers,
          ContactsHandlers,
          ImagesHandlers,
          InstanceHandlers,
          InvitationsHandlers,
          ListsHandlers,
          MembersHandlers,
          OrganizationsHandlers,
          ProviderConnectionsHandlers,
          SecurityEventsHandlers,
          SendingDomainsHandlers,
          SuppressionsHandlers,
          SystemHandlers,
          TemplatesHandlers
        )
      ),
      HttpRouter.provideRequest(
        Layer.succeed(HttpIncomingMessage.MaxBodySize, MAX_API_BODY_SIZE)
      )
    ),
    AuthRoutes,
    ConfirmRoutes,
    ImageServeRoutes,
    LegalRoutes,
    OpenApiRoutes,
    PreferencesRoutes,
    SesWebhookRoutes,
    SignupRoutes,
    TrackingRoutes,
    UnsubscribeRoutes
  ).pipe(Layer.provide(OriginIsolationRouteMiddleware)),
  SecurityHeadersMiddleware
);
