import { MailquiltApi } from "@repo/contract";
import {
  lookupPublicPagesDomainHost,
  Organizations,
  PublicPagesUrl,
  PublicUrl,
  TrackingDomainCache,
} from "@repo/core";
import { EMAIL_LOGO_PATH, MAX_AUTOMATION_DRAFT_BYTES } from "@repo/domain";
import { ByteSize, Effect, Layer, Option } from "effect";
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { HttpApiBuilder } from "effect/http-api";

import { AccountHandlers } from "./account.ts";
import { AnalyticsHandlers } from "./analytics.ts";
import { ApiKeysHandlers } from "./api-keys.ts";
import { ArchiveRoutes } from "./archive/routes.ts";
import { DefaultBetterAuthMiddleware } from "./auth/better-auth.ts";
import { AuthRoutes } from "./auth/routes.ts";
import { AutomationsHandlers } from "./automations.ts";
import { BillingHandlers } from "./billing.ts";
import { CampaignsHandlers } from "./campaigns.ts";
import { ConfirmRoutes } from "./confirm/routes.ts";
import { ContactFieldsHandlers } from "./contact-fields.ts";
import { ContactImportsHandlers } from "./contact-imports.ts";
import { ContactsHandlers } from "./contacts.ts";
import { ContentBlocksHandlers } from "./content-blocks.ts";
import { EventsHandlers } from "./events.ts";
import {
  DefaultImageCacheMiddleware,
  ImageServeRoutes,
  ImagesHandlers,
} from "./images.ts";
import { IncomingWebhooksHandlers } from "./incoming-webhooks.ts";
import { InstanceHandlers } from "./instance.ts";
import { IntegrationsHandlers } from "./integrations.ts";
import { InvitationsHandlers } from "./invitations.ts";
import { LegalRoutes } from "./legal/routes.ts";
import { ListsHandlers } from "./lists.ts";
import { McpHandlers } from "./mcp/handlers.ts";
import { McpRoutes } from "./mcp/routes.ts";
import { MembersHandlers } from "./members.ts";
import { HttpMetricsMiddleware, MetricsRoutes } from "./metrics.ts";
import { OnboardingUnsubscribeRoutes } from "./onboarding-unsubscribe/routes.ts";
import { OpenApiRoutes } from "./openapi.ts";
import { OrganizationTransfersHandlers } from "./organization-transfers.ts";
import { OrganizationsHandlers } from "./organizations.ts";
import {
  OperationsHandlers,
  OutboundWebhooksHandlers,
} from "./outbound-webhooks.ts";
import { PreferencesRoutes } from "./preferences/routes.ts";
import { ProofingPublicRoutes } from "./proofing/routes.ts";
import { ProviderConnectionsHandlers } from "./provider-connections.ts";
import {
  customDomainNotFoundResponse,
  CustomPublicPagesHost,
} from "./public-pages/custom-domain.ts";
import { ReconfirmRoutes } from "./reconfirm/routes.ts";
import { extractRequestHostname, hostnameFromOrigin } from "./request-host.ts";
import { SecurityEventsHandlers } from "./security-events.ts";
import {
  extractRequestPathname,
  hasUnsafeRequest,
  isTokenPublicPath,
  matchesPathPrefix,
  SecurityHeadersMiddleware,
  TOKEN_SAFE_NOT_FOUND_HEADERS,
} from "./security-headers.ts";
import { SegmentsHandlers } from "./segments.ts";
import { SendingDomainsHandlers } from "./sending-domains.ts";
import {
  DefaultSignupPageCacheMiddleware,
  SignupRoutes,
} from "./signup/routes.ts";
import { SunsetPoliciesHandlers } from "./sunset-policies.ts";
import { SuppressionsHandlers } from "./suppressions.ts";
import { SystemHandlers } from "./system.ts";
import { TagsHandlers } from "./tags.ts";
import { TemplatesHandlers } from "./templates.ts";
import {
  DefaultTrackingDomainCacheMiddleware,
  DefaultTrackingRateLimiterMiddleware,
  TrackingRoutes,
} from "./tracking/routes.ts";
import { TlsAllowRoutes } from "./tracking/tls-allow.ts";
import { TransactionalHandlers } from "./transactional.ts";
import { UnsubscribeRoutes } from "./unsubscribe/routes.ts";
import { ConsentManagerWithdrawalRoutes } from "./webhooks/consent-manager.ts";
import { CreemWebhookRoutes } from "./webhooks/creem.ts";
import { IncomingWebhookIngestionRoutes } from "./webhooks/incoming.ts";
import { LettermintWebhookRoutes } from "./webhooks/lettermint.ts";
import { MailgunWebhookRoutes } from "./webhooks/mailgun.ts";
import { PostmarkWebhookRoutes } from "./webhooks/postmark.ts";
import { SendGridWebhookRoutes } from "./webhooks/sendgrid.ts";
import { SesWebhookRoutes } from "./webhooks/ses.ts";
import { SmtpWebhookRoutes } from "./webhooks/smtp.ts";

const MAX_API_BODY_SIZE = ByteSize.kibibytes(64);

const MAX_CONTENT_API_BODY_SIZE = ByteSize.mebibytes(1);

const MAX_MULTILINGUAL_API_BODY_SIZE = ByteSize.mebibytes(8);

const MAX_AUTOMATION_API_BODY_SIZE = ByteSize.bytes(MAX_AUTOMATION_DRAFT_BYTES);

const MAX_TRANSACTIONAL_API_BODY_SIZE = ByteSize.mebibytes(15);

const TRANSACTIONAL_API_BODY_ROUTES: readonly {
  readonly method: "POST";
  readonly pattern: RegExp;
}[] = [
  {
    method: "POST",
    pattern: /^\/api\/organizations\/[^/]+\/transactional\/send(?:-batch)?$/u,
  },
];

const MULTILINGUAL_API_BODY_ROUTES: readonly {
  readonly method: "POST" | "PUT";
  readonly pattern: RegExp;
}[] = [
  { method: "POST", pattern: /^\/api\/organizations\/[^/]+\/campaigns$/u },
  {
    method: "PUT",
    pattern: /^\/api\/organizations\/[^/]+\/campaigns\/[^/]+$/u,
  },
  { method: "POST", pattern: /^\/api\/organizations\/[^/]+\/templates$/u },
  {
    method: "PUT",
    pattern: /^\/api\/organizations\/[^/]+\/templates\/[^/]+$/u,
  },
];

const AUTOMATION_API_BODY_ROUTES: readonly {
  readonly method: "POST" | "PUT";
  readonly pattern: RegExp;
}[] = [
  { method: "POST", pattern: /^\/api\/organizations\/[^/]+\/automations$/u },
  {
    method: "PUT",
    pattern: /^\/api\/organizations\/[^/]+\/automations\/[^/]+$/u,
  },
];

const CONTENT_API_BODY_ROUTES: readonly {
  readonly method: "POST" | "PUT";
  readonly pattern: RegExp;
}[] = [
  {
    method: "POST",
    pattern: /^\/api\/organizations\/[^/]+\/templates\/import$/u,
  },
  { method: "POST", pattern: /^\/api\/organizations\/[^/]+\/blocks$/u },
  {
    method: "PUT",
    pattern: /^\/api\/organizations\/[^/]+\/blocks\/[^/]+$/u,
  },
  {
    method: "POST",
    pattern: /^\/api\/organizations\/[^/]+\/blocks\/[^/]+\/sync$/u,
  },
  {
    method: "POST",
    pattern:
      /^\/api\/organizations\/[^/]+\/campaigns\/[^/]+\/(?:preflight|preview|test-send)$/u,
  },
  {
    method: "POST",
    pattern: /^\/api\/organizations\/[^/]+\/automations\/[^/]+\/test-send$/u,
  },
  {
    method: "POST",
    pattern: /^\/api\/organizations\/[^/]+\/ai\/complete$/u,
  },
];

const matchesBodySizeRoute = (
  routes: readonly {
    readonly method: "POST" | "PUT";
    readonly pattern: RegExp;
  }[],
  method: string,
  pathname: string
) =>
  routes.some(
    (route) => route.method === method && route.pattern.test(pathname)
  );

/**
 * Route-scoped middleware that selects the request body-size cap per API path
 * before parsing JSON payloads or authenticating the caller.
 */
export const ApiBodySizeMiddleware = HttpRouter.middleware(
  Effect.sync(
    () =>
      <E, R>(
        httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
      ) =>
        Effect.gen(function* selectApiBodySize() {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const pathname = extractRequestPathname(request);

          let limit = MAX_API_BODY_SIZE;

          if (
            matchesBodySizeRoute(
              TRANSACTIONAL_API_BODY_ROUTES,
              request.method,
              pathname
            )
          ) {
            limit = MAX_TRANSACTIONAL_API_BODY_SIZE;
          } else if (
            matchesBodySizeRoute(
              MULTILINGUAL_API_BODY_ROUTES,
              request.method,
              pathname
            )
          ) {
            limit = MAX_MULTILINGUAL_API_BODY_SIZE;
          } else if (
            matchesBodySizeRoute(
              AUTOMATION_API_BODY_ROUTES,
              request.method,
              pathname
            )
          ) {
            limit = MAX_AUTOMATION_API_BODY_SIZE;
          } else if (
            matchesBodySizeRoute(
              CONTENT_API_BODY_ROUTES,
              request.method,
              pathname
            )
          ) {
            limit = MAX_CONTENT_API_BODY_SIZE;
          }

          return yield* httpEffect.pipe(
            Effect.provideService(HttpIncomingMessage.MaxBodySize, limit)
          );
        })
  )
).layer;

/**
 * `HttpRouter` configuration shared by the server and test harnesses.
 * Matching static path segments case-sensitively keeps `FindMyWay` aligned
 * with RFC 3986 path semantics and middleware route classification.
 */
export const API_ROUTER_CONFIG = {
  caseSensitive: true,
  maxParamLength: 256,
} as const;

const PUBLIC_PAGES_ONLY_PREFIXES = [
  "/archive",
  "/unsubscribe",
  "/onboarding-unsubscribe",
  "/preferences",
  "/confirm",
  "/reconfirm",
  "/subscribe",
  "/proof",
  "/report",
  "/legal",
  "/abuse",
  "/images",
] as const;

const SHARED_PUBLIC_STATIC_PATHS = new Set([
  "/public-pages.css",
  "/favicon.svg",
  "/robots.txt",
  EMAIL_LOGO_PATH,
]);

const HASHED_PUBLIC_PAGES_CSS = /^\/public-pages\.[a-f0-9]{12}\.css$/u;

const HASHED_PUBLIC_SIGNUP_TYPO_JS =
  /^\/public-signup-typo\.[a-f0-9]{12}\.js$/u;

const HASHED_PUBLIC_SIGNUP_ALTCHA_JS =
  /^\/public-signup-altcha\.[a-f0-9]{12}\.js$/u;

const HASHED_PUBLIC_SIGNUP_HCAPTCHA_JS =
  /^\/public-signup-hcaptcha\.[a-f0-9]{12}\.js$/u;

const isSharedPublicStaticPath = (pathname: string) =>
  SHARED_PUBLIC_STATIC_PATHS.has(pathname) ||
  HASHED_PUBLIC_PAGES_CSS.test(pathname) ||
  HASHED_PUBLIC_SIGNUP_TYPO_JS.test(pathname) ||
  HASHED_PUBLIC_SIGNUP_ALTCHA_JS.test(pathname) ||
  HASHED_PUBLIC_SIGNUP_HCAPTCHA_JS.test(pathname);

interface OriginHostnames {
  readonly appHostname: string | null;
  readonly publicPagesHostname: string | null;
  readonly separateDomain: boolean;
}

const CUSTOM_PUBLIC_PAGES_ALLOWED_PREFIXES = [
  "/subscribe",
  "/preferences",
  "/unsubscribe",
  "/confirm",
  "/reconfirm",
  "/archive",
] as const;

const isAllowedOnCustomPublicPagesDomain = (pathname: string) =>
  isSharedPublicStaticPath(pathname) ||
  CUSTOM_PUBLIC_PAGES_ALLOWED_PREFIXES.some((prefix) =>
    matchesPathPrefix(pathname, prefix)
  );

const lookupCustomPublicPagesHostWithFallback = (
  hostname: string,
  capturedOrganizations: Option.Option<typeof Organizations.Service>,
  capturedTrackingCache: Option.Option<typeof TrackingDomainCache.Service>
) =>
  Effect.gen(function* resolveCustomHost() {
    let effect = lookupPublicPagesDomainHost(hostname);

    const requestOrganizations = yield* Effect.serviceOption(Organizations);

    if (
      Option.isNone(requestOrganizations) &&
      Option.isSome(capturedOrganizations)
    ) {
      effect = effect.pipe(
        Effect.provideService(Organizations, capturedOrganizations.value)
      );
    }

    const requestCache = yield* Effect.serviceOption(TrackingDomainCache);

    if (Option.isNone(requestCache) && Option.isSome(capturedTrackingCache)) {
      effect = effect.pipe(
        Effect.provideService(TrackingDomainCache, capturedTrackingCache.value)
      );
    }

    return yield* effect;
  });

const resolveOriginHostnames = (
  appOrigin: string,
  publicPagesOrigin: string,
  separateDomain: boolean
) =>
  ({
    appHostname: separateDomain ? hostnameFromOrigin(appOrigin) : null,
    publicPagesHostname: separateDomain
      ? hostnameFromOrigin(publicPagesOrigin)
      : null,
    separateDomain,
  }) satisfies OriginHostnames;

const isHostAllowedForRequest = (
  request: HttpServerRequest.HttpServerRequest,
  origins: OriginHostnames
) => {
  if (!origins.separateDomain) {
    return true;
  }

  const { appHostname, publicPagesHostname } = origins;
  const requestHostname = extractRequestHostname(request);
  const pathname = extractRequestPathname(request);

  if (
    pathname === "/health" ||
    pathname === "/api/internal/tls-allow" ||
    pathname === "/api/internal/metrics"
  ) {
    return requestHostname !== null && requestHostname !== publicPagesHostname;
  }

  if (isSharedPublicStaticPath(pathname)) {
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

const unsafeTargetNotFound = HttpServerResponse.empty({
  headers: TOKEN_SAFE_NOT_FOUND_HEADERS,
  status: 404,
});

const hostMismatchNotFound = (pathname: string) =>
  HttpServerResponse.empty({
    headers: isTokenPublicPath(pathname)
      ? TOKEN_SAFE_NOT_FOUND_HEADERS
      : undefined,
    status: 404,
  });

const OriginIsolationRouteMiddleware = HttpRouter.middleware(
  Effect.sync(() => {
    let cachedAppOrigin: string | undefined;
    let cachedPublicPagesOrigin: string | undefined;
    let cachedSeparateDomain = false;
    let cachedOrigins: OriginHostnames | undefined;

    const getOrigins = (
      appOrigin: string,
      publicPagesOrigin: string,
      separateDomain: boolean
    ) => {
      if (
        cachedOrigins === undefined ||
        cachedAppOrigin !== appOrigin ||
        cachedPublicPagesOrigin !== publicPagesOrigin ||
        cachedSeparateDomain !== separateDomain
      ) {
        cachedAppOrigin = appOrigin;
        cachedPublicPagesOrigin = publicPagesOrigin;
        cachedSeparateDomain = separateDomain;
        cachedOrigins = resolveOriginHostnames(
          appOrigin,
          publicPagesOrigin,
          separateDomain
        );
      }

      return cachedOrigins;
    };

    return <E, R>(
      httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
    ) =>
      Effect.gen(function* enforceApiHostIsolation() {
        const request = yield* HttpServerRequest.HttpServerRequest;

        if (hasUnsafeRequest(request)) {
          return unsafeTargetNotFound;
        }

        const publicUrl = yield* Effect.serviceOption(PublicUrl);
        const publicPagesUrl = yield* Effect.serviceOption(PublicPagesUrl);

        if (Option.isSome(publicUrl) && Option.isSome(publicPagesUrl)) {
          const appHost = hostnameFromOrigin(publicUrl.value.origin);

          const publicPagesHost = hostnameFromOrigin(
            publicPagesUrl.value.origin
          );

          const requestHost = extractRequestHostname(request);
          const pathname = extractRequestPathname(request);

          if (
            requestHost !== null &&
            requestHost !== appHost &&
            requestHost !== publicPagesHost
          ) {
            const customHost = yield* lookupPublicPagesDomainHost(requestHost);

            if (customHost.kind === "inactive") {
              return customDomainNotFoundResponse;
            }

            if (customHost.kind === "active") {
              if (!isAllowedOnCustomPublicPagesDomain(pathname)) {
                return customDomainNotFoundResponse;
              }

              return yield* httpEffect.pipe(
                Effect.provideService(
                  CustomPublicPagesHost,
                  Option.some({
                    hostname: requestHost,
                    organizationId: customHost.organizationId,
                  })
                )
              );
            }
          }

          if (
            !isHostAllowedForRequest(
              request,
              getOrigins(
                publicUrl.value.origin,
                publicPagesUrl.value.origin,
                publicPagesUrl.value.separateDomain
              )
            )
          ) {
            return hostMismatchNotFound(pathname);
          }
        }

        return yield* httpEffect;
      });
  })
).layer;

/**
 * Route-scoped middleware that enforces `PUBLIC_PAGES_URL` host isolation for
 * sibling routes (such as shared static public assets) using `PublicUrl` and
 * `PublicPagesUrl` from the server's layer context.
 */
export const OriginIsolationMiddleware = HttpRouter.middleware(
  Effect.gen(function* makeOriginIsolationMiddleware() {
    const publicUrl = yield* PublicUrl;
    const publicPagesUrl = yield* PublicPagesUrl;
    const capturedOrganizations = yield* Effect.serviceOption(Organizations);

    const capturedTrackingCache =
      yield* Effect.serviceOption(TrackingDomainCache);

    const appHost = hostnameFromOrigin(publicUrl.origin);
    const publicPagesHost = hostnameFromOrigin(publicPagesUrl.origin);

    const origins = resolveOriginHostnames(
      publicUrl.origin,
      publicPagesUrl.origin,
      publicPagesUrl.separateDomain
    );

    return <E, R>(
      httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
    ) =>
      Effect.gen(function* enforceHostIsolation() {
        const request = yield* HttpServerRequest.HttpServerRequest;

        if (hasUnsafeRequest(request)) {
          return unsafeTargetNotFound;
        }

        const requestHost = extractRequestHostname(request);
        const pathname = extractRequestPathname(request);

        if (
          requestHost !== null &&
          requestHost !== appHost &&
          requestHost !== publicPagesHost
        ) {
          const customHost = yield* lookupCustomPublicPagesHostWithFallback(
            requestHost,
            capturedOrganizations,
            capturedTrackingCache
          );

          if (customHost.kind === "inactive") {
            return customDomainNotFoundResponse;
          }

          if (customHost.kind === "active") {
            if (!isAllowedOnCustomPublicPagesDomain(pathname)) {
              return customDomainNotFoundResponse;
            }

            return yield* httpEffect.pipe(
              Effect.provideService(
                CustomPublicPagesHost,
                Option.some({
                  hostname: requestHost,
                  organizationId: customHost.organizationId,
                })
              )
            );
          }
        }

        if (!isHostAllowedForRequest(request, origins)) {
          return hostMismatchNotFound(pathname);
        }

        return yield* httpEffect;
      });
  })
).layer;

/**
 * Route-scoped middleware for app-only routes (such as the dashboard SPA and
 * hashed `/assets/*` bundles) that rejects unsafe request targets, refuses any
 * custom `public_pages_domain` host, and when `PUBLIC_PAGES_URL` is a separate
 * domain refuses every non-`APP_URL` host so neither `PUBLIC_PAGES_URL` nor a
 * custom public pages domain can ever reach wildcard static serving.
 */
export const AppOriginIsolationMiddleware = HttpRouter.middleware(
  Effect.gen(function* makeAppOriginIsolationMiddleware() {
    const publicUrl = yield* PublicUrl;
    const publicPagesUrl = yield* PublicPagesUrl;
    const capturedOrganizations = yield* Effect.serviceOption(Organizations);

    const capturedTrackingCache =
      yield* Effect.serviceOption(TrackingDomainCache);

    const appHostname = hostnameFromOrigin(publicUrl.origin);

    return <E, R>(
      httpEffect: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>
    ) =>
      Effect.gen(function* enforceAppHostIsolation() {
        const request = yield* HttpServerRequest.HttpServerRequest;

        if (hasUnsafeRequest(request)) {
          return unsafeTargetNotFound;
        }

        const requestHost = extractRequestHostname(request);

        if (
          publicPagesUrl.separateDomain &&
          (appHostname === null || requestHost !== appHostname)
        ) {
          return customDomainNotFoundResponse;
        }

        if (requestHost !== null && requestHost !== appHostname) {
          const customHost = yield* lookupCustomPublicPagesHostWithFallback(
            requestHost,
            capturedOrganizations,
            capturedTrackingCache
          );

          if (customHost.kind !== "none") {
            return customDomainNotFoundResponse;
          }
        }

        return yield* httpEffect;
      });
  })
).layer;

/**
 * Every route the app serves: the public API, Better Auth behind our allow
 * list, the unsubscribe and preferences pages links in emails open, and the
 * webhook SES's bounces and complaints arrive at. The ports its use cases call are request requirements: each
 * runtime provides them per request. Ordinary JSON API routes refuse request
 * bodies larger than 64 KiB with 413 before anyone is signed in, single-email
 * content routes (template imports, blocks, campaign/automation test-send,
 * preview, preflight, and AI completions) accept up to 1 MiB, Automation
 * create/update routes accept up to 4 MiB (`MAX_AUTOMATION_DRAFT_BYTES`),
 * Campaign and Template create/update routes accept up to 8 MiB (covering
 * multi-variant A/B content drafts and up to 20 multilingual locale variants),
 * and Transactional send/batch routes accept up to 15 MiB without weakening
 * the global cap.
 */
export const ApiLive = Layer.mergeAll(
  Layer.mergeAll(
    HttpApiBuilder.layer(MailquiltApi).pipe(
      Layer.provide(
        Layer.mergeAll(
          AccountHandlers,
          AnalyticsHandlers,
          ApiKeysHandlers,
          AutomationsHandlers,
          BillingHandlers,
          CampaignsHandlers,
          ContactFieldsHandlers,
          ContactImportsHandlers,
          ContactsHandlers,
          ContentBlocksHandlers,
          EventsHandlers,
          ImagesHandlers,
          IncomingWebhooksHandlers,
          InstanceHandlers,
          IntegrationsHandlers,
          InvitationsHandlers,
          ListsHandlers,
          McpHandlers,
          MembersHandlers,
          OperationsHandlers,
          OrganizationTransfersHandlers,
          OrganizationsHandlers,
          OutboundWebhooksHandlers,
          ProviderConnectionsHandlers,
          SecurityEventsHandlers,
          SegmentsHandlers,
          SendingDomainsHandlers,
          SunsetPoliciesHandlers,
          SuppressionsHandlers,
          SystemHandlers,
          TagsHandlers,
          TemplatesHandlers,
          TransactionalHandlers
        )
      ),
      Layer.provide(ApiBodySizeMiddleware)
    ),
    AuthRoutes,
    ArchiveRoutes,
    ConfirmRoutes,
    ReconfirmRoutes,
    ImageServeRoutes,
    LegalRoutes,
    McpRoutes,
    MetricsRoutes,
    OnboardingUnsubscribeRoutes,
    OpenApiRoutes,
    PreferencesRoutes,
    ProofingPublicRoutes,
    CreemWebhookRoutes,
    ConsentManagerWithdrawalRoutes,
    IncomingWebhookIngestionRoutes,
    LettermintWebhookRoutes,
    MailgunWebhookRoutes,
    PostmarkWebhookRoutes,
    SendGridWebhookRoutes,
    SesWebhookRoutes,
    SmtpWebhookRoutes,
    SignupRoutes,
    TlsAllowRoutes,
    TrackingRoutes,
    UnsubscribeRoutes
  ).pipe(
    Layer.provide(DefaultBetterAuthMiddleware),
    Layer.provide(DefaultImageCacheMiddleware),
    Layer.provide(DefaultSignupPageCacheMiddleware),
    Layer.provide(DefaultTrackingDomainCacheMiddleware),
    Layer.provide(DefaultTrackingRateLimiterMiddleware),
    Layer.provide(OriginIsolationRouteMiddleware)
  ),
  HttpMetricsMiddleware,
  SecurityHeadersMiddleware
);
