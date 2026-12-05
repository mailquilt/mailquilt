import { Config, Context, Effect, Layer, Option } from "effect";

import { parseOptionalBooleanFlag } from "./env-flags.ts";

/**
 * Whether this install runs as Mailquilt's multi-tenant hosted service
 * (`hosted: true`) or as a self-hosted deployment (`hosted: false`).
 *
 * On hosted, Turnstile is required and new Lists default to double opt-in
 * (members can still turn double opt-in off per List).
 */
export class DeploymentMode extends Context.Service<
  DeploymentMode,
  {
    readonly hosted: boolean;
  }
>()("@repo/core/DeploymentMode") {}

/** Builds a `DeploymentMode` Layer for a known hosted/self-hosted setting. */
export const deploymentModeLayer = (hosted: boolean) =>
  Layer.succeed(DeploymentMode, { hosted });

/** Reads `MAILQUILT_HOSTED` from the environment; defaults to self-hosted (`false`). */
export const DeploymentModeFromEnv = Layer.effect(
  DeploymentMode,
  Effect.gen(function* readDeploymentMode() {
    const rawHosted = yield* Config.option(
      Config.String("MAILQUILT_HOSTED")
    ).pipe(Effect.orDie);

    const hosted = yield* parseOptionalBooleanFlag(
      "MAILQUILT_HOSTED",
      Option.getOrUndefined(rawHosted)
    );

    return { hosted };
  })
);
