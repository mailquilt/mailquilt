import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

import { NodeHttpServer, NodeRuntime } from "@effect/platform-node";
import {
  ApiLive,
  AuthConfigFromEnv,
  SecurityHeadersMiddleware,
} from "@repo/api";
import {
  CaptchaFromEnv,
  DeploymentModeFromEnv,
  EventRetentionFromEnv,
  HibpPasswordBreachCheckerLive,
  ObservabilityFromEnv,
  scrubLogText,
  SystemMailerAfterResponding,
  SystemMailerConfigFromEnv,
  SystemMailerLive,
  UpdateCheckerFromEnv,
} from "@repo/core";
import {
  CloudflareEmailProviderLive,
  DnsFromEnv,
  EmailLinksFromEnv,
  migrateOnBoot,
  PostgresPortsLive,
  QueueWorkersLive,
  SesNotificationsLive,
  SesProviderLive,
  SmtpProviderLive,
  StorageFromEnv,
} from "@repo/runtime-node";
import { Cause, Config, Context, Effect, Layer, Scope } from "effect";
import {
  FetchHttpClient,
  HttpRouter,
  HttpServerResponse,
  HttpStaticServer,
} from "effect/http";

const DASHBOARD_DIR = fileURLToPath(
  new URL("../../dashboard/dist/client", import.meta.url)
);

const HttpServerLive = Layer.unwrap(
  Effect.gen(function* httpServer() {
    const port = yield* Config.Port("PORT").pipe(Config.withDefault(3000));

    return NodeHttpServer.layer(createServer, { port });
  })
);

const DashboardLive = Layer.mergeAll(
  HttpRouter.add("GET", "/api/*", HttpServerResponse.empty({ status: 404 })),
  HttpRouter.add("GET", "/images/*", HttpServerResponse.empty({ status: 404 })),
  HttpStaticServer.layer({
    cacheControl: "no-cache",
    root: DASHBOARD_DIR,
    spa: true,
  }),
  HttpStaticServer.layer({
    cacheControl: "public, max-age=31536000, immutable",
    prefix: "/assets",
    root: `${DASHBOARD_DIR}/assets`,
  })
);

const ObservabilityLive = ObservabilityFromEnv.pipe(
  Layer.provide(FetchHttpClient.layer)
);

const UpdateCheckerLive = UpdateCheckerFromEnv.pipe(
  Layer.provide(FetchHttpClient.layer)
);

const PasswordBreachCheckerLive = HibpPasswordBreachCheckerLive.pipe(
  Layer.provide(FetchHttpClient.layer)
);

const CaptchaLive = CaptchaFromEnv.pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provideMerge(DeploymentModeFromEnv)
);

const StorageLive = StorageFromEnv.pipe(Layer.provide(FetchHttpClient.layer));

const PortsLive = SystemMailerAfterResponding.pipe(
  Layer.provide(SystemMailerLive),
  Layer.provideMerge(
    Layer.mergeAll(
      CaptchaLive,
      CloudflareEmailProviderLive,
      DnsFromEnv,
      EmailLinksFromEnv,
      EventRetentionFromEnv,
      PasswordBreachCheckerLive,
      PostgresPortsLive,
      SesNotificationsLive,
      SesProviderLive,
      SmtpProviderLive,
      StorageLive,
      SystemMailerConfigFromEnv,
      UpdateCheckerLive
    )
  )
);

const ServerLive = HttpRouter.serve(
  Layer.mergeAll(
    ApiLive.pipe(
      HttpRouter.provideRequest(
        Layer.mergeAll(
          Layer.effectContext(
            Effect.context<Layer.Success<typeof PortsLive>>().pipe(
              Effect.map(Context.omit(Scope.Scope))
            )
          ),
          AuthConfigFromEnv
        )
      )
    ),
    DashboardLive,
    SecurityHeadersMiddleware
  )
).pipe(Layer.provide(HttpServerLive));

const AppLive = ServerLive.pipe(
  Layer.provide(QueueWorkersLive),
  Layer.provide(PortsLive)
);

NodeRuntime.runMain(
  migrateOnBoot.pipe(
    Effect.andThen(Layer.launch(AppLive)),
    Effect.tapCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.void
        : Effect.logError("Server boot failed", {
            cause: scrubLogText(Cause.pretty(cause)),
          })
    ),
    Effect.provide(ObservabilityLive)
  )
);
