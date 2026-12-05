import { NodeDns } from "@effect/platform-node";
import {
  DeploymentMode,
  outboundGuardLayer,
  parseOptionalBooleanFlag,
  resolveBlockPrivateNetworks,
} from "@repo/core";
import { Config, Effect, Layer, Option } from "effect";

/**
 * The outbound guard on the system's resolver. `BLOCK_PRIVATE_NETWORKS`
 * (off by default on self-hosted installs) stops connections to private
 * networks and loopback too (ADR 0010). On hosted installs
 * (`MAILQUILT_HOSTED=true`), private networks are always blocked.
 */
export const OutboundGuardFromEnv = Layer.unwrap(
  Effect.gen(function* outboundGuardFromEnv() {
    const rawBlockPrivateNetworks = yield* Config.option(
      Config.String("BLOCK_PRIVATE_NETWORKS")
    ).pipe(Effect.orDie);

    const blockPrivateNetworks = yield* parseOptionalBooleanFlag(
      "BLOCK_PRIVATE_NETWORKS",
      Option.getOrUndefined(rawBlockPrivateNetworks)
    );

    const { hosted } = yield* DeploymentMode;

    return outboundGuardLayer({
      blockPrivateNetworks: resolveBlockPrivateNetworks({
        blockPrivateNetworks,
        hosted,
      }),
    });
  })
).pipe(Layer.provide(NodeDns.layer));
