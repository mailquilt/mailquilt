import nodePath from "node:path";

import {
  AppOriginIsolationMiddleware,
  extractRequestPathname,
  hasUnsafeRequest,
  isNonDashboardPath,
  isTokenPublicPath,
  OriginIsolationMiddleware,
  TOKEN_SAFE_NOT_FOUND_HEADERS,
} from "@repo/api";
import { JsonLoggingLive, scrubLogText, scrubUrl } from "@repo/core";
import { Cause, Duration, Effect, Exit, Layer, Option } from "effect";
import {
  HttpMiddleware,
  HttpPlatform,
  HttpRouter,
  HttpServerError,
  HttpServerRequest,
  HttpServerResponse,
  HttpStaticServer,
} from "effect/http";

/**
 * Maximum time the HTTP server waits for active connections to finish on
 * SIGTERM before closing them. Paired with immediate queue worker stop
 * (`offWork`), System Mailer drain (10s), and pg-boss stop (20s), total
 * shutdown stays within `compose.yaml`'s 45s `stop_grace_period`.
 */
export const HTTP_SHUTDOWN_TIMEOUT = Duration.seconds(10);

const scrubError = (error: Error) => {
  const scrubbed = new Error(scrubLogText(error.message));

  scrubbed.name = scrubLogText(error.name);
  scrubbed.stack = scrubLogText(
    error.stack ?? `${scrubbed.name}: ${scrubbed.message}`
  );

  return scrubbed;
};

const scrubFailureExit = <E>(
  response: HttpServerResponse.HttpServerResponse,
  cause: Cause.Cause<E>
) => {
  if (Cause.hasInterruptsOnly(cause)) {
    return Exit.failCause(
      Cause.fromReasons([...cause.reasons, Cause.makeDieReason(response)])
    );
  }

  const interruptReasons = cause.reasons.filter(Cause.isInterruptReason);

  const errorCause = Cause.fromReasons(
    cause.reasons.filter((reason) => !Cause.isInterruptReason(reason))
  );

  const scrubbedReasons = Cause.prettyErrors(errorCause, {
    includeCauseInStack: true,
  }).map((error) => Cause.makeDieReason(scrubError(error)));

  return Exit.failCause(
    Cause.fromReasons([
      ...scrubbedReasons,
      ...interruptReasons,
      Cause.makeDieReason(response),
    ])
  );
};

const isClientAbortOnly = <E>(cause: Cause.Cause<E>) =>
  cause.reasons.length > 0 &&
  cause.reasons.every(
    (reason) =>
      reason._tag === "Interrupt" &&
      reason.annotations.has(HttpServerError.ClientAbort.key)
  );

/**
 * Replacement for Effect's default `HttpMiddleware.logger`. Strips query
 * strings (including `;`-delimited parameters) and hashes from logged URLs and
 * scrubs every failure/defect cause through `scrubLogText` before logging and
 * before re-emitting to `HttpMiddleware.tracer`, so credentials, signed
 * tokens, password-reset path tokens, and email addresses never reach stdout,
 * OTLP logs, or OTLP trace spans.
 */
export const scrubbedHttpLogger = HttpMiddleware.make((httpApp) =>
  Effect.gen(function* logHttpRequest() {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const path = scrubUrl(request.url);

    return yield* Effect.withLogSpan(
      Effect.flatMap(Effect.exit(httpApp), (exit) => {
        if (Exit.isSuccess(exit)) {
          return Effect.log("Sent HTTP response").pipe(
            Effect.annotateLogs({
              "http.method": request.method,
              "http.status": exit.value.status,
              "http.url": path,
            }),
            Effect.andThen(exit)
          );
        }

        const [response, cause] = HttpServerError.causeResponseStripped(
          exit.cause
        );

        const annotations = {
          "http.method": request.method,
          "http.status": response.status,
          "http.url": path,
        };

        if (Option.isSome(cause) && !isClientAbortOnly(cause.value)) {
          return Effect.logError("HTTP request failed", {
            cause: scrubLogText(Cause.pretty(cause.value)),
          }).pipe(
            Effect.annotateLogs(annotations),
            Effect.andThen(scrubFailureExit(response, cause.value))
          );
        }

        return Effect.log("Sent HTTP response").pipe(
          Effect.annotateLogs(annotations),
          Effect.andThen(exit)
        );
      }),
      "http.span"
    );
  })
);

const SHARED_PUBLIC_STATIC_ASSETS = [
  {
    cacheControl: "no-cache",
    contentType: "text/css; charset=utf-8",
    fileName: "public-pages.css",
    routePath: "/public-pages.css",
  },
  {
    cacheControl: "no-cache",
    contentType: "image/svg+xml; charset=utf-8",
    fileName: "favicon.svg",
    routePath: "/favicon.svg",
  },
  {
    cacheControl: "no-cache",
    contentType: "image/png",
    fileName: "mailquilt-logo-dark.png",
    routePath: "/mailquilt-logo-dark.png",
  },
] as const;

const makeSharedPublicStaticRoutes = (root: string) =>
  Layer.effectDiscard(
    Effect.gen(function* registerSharedPublicStaticFiles() {
      const router = yield* HttpRouter.HttpRouter;
      const platform = yield* HttpPlatform.HttpPlatform;

      for (const asset of SHARED_PUBLIC_STATIC_ASSETS) {
        const filePath = nodePath.resolve(root, asset.fileName);

        const handler = Effect.gen(function* serveStaticAsset() {
          const request = yield* HttpServerRequest.HttpServerRequest;

          return yield* platform
            .fileResponse(filePath, {
              contentType: asset.contentType,
              headers: { "cache-control": asset.cacheControl },
            })
            .pipe(
              Effect.catch((error) =>
                error.reason._tag === "NotFound"
                  ? Effect.succeed(HttpServerResponse.empty({ status: 404 }))
                  : Effect.fail(
                      new HttpServerError.HttpServerError({
                        reason: new HttpServerError.InternalError({
                          cause: error,
                          request,
                        }),
                      })
                    )
              )
            );
        });

        yield* router.add("GET", asset.routePath, handler);
      }
    })
  );

const DashboardPathGuardMiddleware = HttpRouter.middleware((httpEffect) =>
  Effect.gen(function* guardReservedPrefixes() {
    const request = yield* HttpServerRequest.HttpServerRequest;

    if (hasUnsafeRequest(request)) {
      return HttpServerResponse.empty({
        headers: TOKEN_SAFE_NOT_FOUND_HEADERS,
        status: 404,
      });
    }

    const pathname = extractRequestPathname(request);

    if (isNonDashboardPath(pathname)) {
      return HttpServerResponse.empty({
        headers: isTokenPublicPath(pathname)
          ? TOKEN_SAFE_NOT_FOUND_HEADERS
          : undefined,
        status: 404,
      });
    }

    return yield* httpEffect;
  })
).layer;

/**
 * Static and SPA dashboard routes, guarded so unknown subpaths or wrong HTTP
 * methods under API, image, and token-bearing public prefixes (`/unsubscribe/*`,
 * `/preferences/*`, `/confirm/*`, `/subscribe/*`, `/t/*`, `/legal/*`,
 * `/abuse/*`) return 404 with token-safe headers instead of falling back to the
 * dashboard `index.html`. Shared public assets (`/public-pages.css`,
 * `/favicon.svg`, and `/mailquilt-logo-dark.png`) are served by exact
 * single-file routes so `PUBLIC_PAGES_URL` never reaches wildcard
 * `HttpStaticServer`.
 */
export const makeDashboardLive = (root: string) =>
  Layer.mergeAll(
    makeSharedPublicStaticRoutes(root).pipe(
      Layer.provide(OriginIsolationMiddleware)
    ),
    Layer.mergeAll(
      HttpStaticServer.layer({
        cacheControl: "no-cache",
        root,
        spa: true,
      }),
      HttpStaticServer.layer({
        cacheControl: "public, max-age=31536000, immutable",
        prefix: "/assets",
        root: `${root}/assets`,
      })
    ).pipe(
      Layer.provide(DashboardPathGuardMiddleware),
      Layer.provide(AppOriginIsolationMiddleware)
    )
  );

/**
 * Runs server boot under `observability` and catches any boot failure —
 * including when `observability` itself fails to build — logging it once as
 * scrubbed JSON via `JsonLoggingLive`. Pair with
 * `NodeRuntime.runMain(effect, { disableErrorReporting: true })` so Effect
 * does not print a second unscrubbed copy to stderr.
 */
export const withBootFailureLogging = <A, E, R, EO, RO>(
  boot: Effect.Effect<A, E, R>,
  observability: Layer.Layer<R, EO, RO>,
  fallbackLogging: Layer.Layer<never> = JsonLoggingLive
) =>
  boot.pipe(
    Effect.provide(observability),
    Effect.tapCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.void
        : Effect.logError("Server boot failed", {
            cause: scrubLogText(Cause.pretty(cause)),
          })
    ),
    Effect.provide(fallbackLogging)
  );

/**
 * Orchestrates server startup and shutdown in strict order:
 *
 * 1. Validate all environment configuration layers before running migrations.
 * 2. Run database migrations (`migrate`).
 * 3. Build runtime ports (database pool, pg-boss, System Mailer).
 * 4. Bind and start the HTTP server before starting queue workers.
 * 5. Start queue workers last so SIGTERM stops worker polling first, then
 *    drains HTTP, System Mailer, and pg-boss inside the container grace period.
 */
export const runBootSequence = <C, P, EC, EM, EP, ES, EW>(steps: {
  readonly validateConfig: Layer.Layer<C, EC>;
  readonly migrate: Effect.Effect<void, EM>;
  readonly buildPorts: Layer.Layer<P, EP, NoInfer<C>>;
  readonly startServer: Layer.Layer<never, ES, NoInfer<C | P>>;
  readonly startWorkers: Layer.Layer<never, EW, NoInfer<C | P>>;
  readonly run?: Effect.Effect<void> | undefined;
}) =>
  Effect.scoped(
    Effect.gen(function* boot() {
      const configContext = yield* Layer.build(steps.validateConfig);

      yield* steps.migrate;

      const portsContext = yield* Layer.build(steps.buildPorts).pipe(
        Effect.provide(configContext)
      );

      const allContext = Layer.mergeAll(
        Layer.succeedContext(configContext),
        Layer.succeedContext(portsContext)
      );

      yield* Layer.build(steps.startServer).pipe(Effect.provide(allContext));
      yield* Layer.build(steps.startWorkers).pipe(Effect.provide(allContext));
      yield* steps.run ?? Effect.never;
    })
  );
