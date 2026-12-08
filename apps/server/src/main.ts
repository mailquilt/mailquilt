import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

import { NodeHttpServer, NodeRuntime } from "@effect/platform-node";
import {
  API_ROUTER_CONFIG,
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
  SesSetupConfigFromEnv,
  SystemMailerAfterResponding,
  SystemMailerConfigFromEnv,
  SystemMailerLive,
  UpdateCheckerFromEnv,
} from "@repo/core";
import {
  CloudflareDnsLive,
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
import { Config, Context, Effect, Layer, Scope } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";

import {
  HTTP_SHUTDOWN_TIMEOUT,
  makeDashboardLive,
  runBootSequence,
  scrubbedHttpLogger,
  withBootFailureLogging,
} from "./server.ts";

const DASHBOARD_DIR = fileURLToPath(
  new URL("../../dashboard/dist/client", import.meta.url)
);

class ServerPort extends Context.Service<ServerPort, number>()(
  "server/ServerPort"
) {}

const ServerPortFromEnv = Layer.effect(
  ServerPort,
  Effect.gen(function* readServerConfig() {
    yield* Config.Redacted("DATABASE_URL");

    return yield* Config.Port("PORT").pipe(Config.withDefault(3000));
  })
);

const HttpServerLive = Layer.unwrap(
  Effect.gen(function* httpServer() {
    const port = yield* ServerPort;

    return NodeHttpServer.layer(createServer, {
      gracefulShutdownTimeout: HTTP_SHUTDOWN_TIMEOUT,
      port,
    });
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

const CaptchaLive = CaptchaFromEnv.pipe(Layer.provide(FetchHttpClient.layer));

const StorageLive = StorageFromEnv.pipe(Layer.provide(FetchHttpClient.layer));

const ConfigLive = Layer.mergeAll(
  AuthConfigFromEnv,
  CaptchaLive,
  CloudflareDnsLive,
  CloudflareEmailProviderLive,
  DnsFromEnv,
  EmailLinksFromEnv,
  EventRetentionFromEnv,
  PasswordBreachCheckerLive,
  ServerPortFromEnv,
  SesNotificationsLive,
  SesProviderLive.pipe(Layer.provideMerge(SesSetupConfigFromEnv)),
  SmtpProviderLive,
  StorageLive,
  SystemMailerConfigFromEnv,
  UpdateCheckerLive
).pipe(Layer.provideMerge(DeploymentModeFromEnv));

const RuntimePortsLive = SystemMailerAfterResponding.pipe(
  Layer.provide(SystemMailerLive),
  Layer.provideMerge(PostgresPortsLive)
);

type RequestPorts =
  | Layer.Success<typeof ConfigLive>
  | Layer.Success<typeof RuntimePortsLive>;

const ServerLive = HttpRouter.serve(
  Layer.mergeAll(
    ApiLive.pipe(
      HttpRouter.provideRequest(
        Layer.effectContext(
          Effect.context<RequestPorts>().pipe(
            Effect.map(Context.omit(Scope.Scope))
          )
        )
      )
    ),
    makeDashboardLive(DASHBOARD_DIR),
    SecurityHeadersMiddleware
  ),
  {
    disableLogger: true,
    middleware: scrubbedHttpLogger,
    routerConfig: API_ROUTER_CONFIG,
  }
).pipe(Layer.provide(HttpServerLive));

const boot = runBootSequence({
  buildPorts: RuntimePortsLive,
  migrate: migrateOnBoot,
  startServer: ServerLive,
  startWorkers: QueueWorkersLive,
  validateConfig: ConfigLive,
});

NodeRuntime.runMain(withBootFailureLogging(boot, ObservabilityLive), {
  disableErrorReporting: true,
});
