import { NodeAddressResolver, NodeDns } from "@effect/platform-node";
import { outboundGuardLayer, resolveBlockPrivateNetworks } from "@repo/core";
import { Config, Effect, Layer } from "effect";

/**
 * The outbound guard on the system's resolver. `BLOCK_PRIVATE_NETWORKS`
 * (off by default on self-hosted installs) stops connections to private
 * networks and loopback too (ADR 0010). On hosted installs
 * (`MAILQUILT_HOSTED=true`), private networks are always blocked.
 */
export const OutboundGuardFromEnv = Layer.unwrap(
  Effect.gen(function* outboundGuardFromEnv() {
    const blockPrivateNetworks = yield* Config.Boolean(
      "BLOCK_PRIVATE_NETWORKS"
    ).pipe(Config.withDefault(false));

    const hosted = yield* Config.Boolean("MAILQUILT_HOSTED").pipe(
      Config.withDefault(false)
    );

    return outboundGuardLayer({
      blockPrivateNetworks: resolveBlockPrivateNetworks({
        blockPrivateNetworks,
        hosted,
      }),
    });
  })
).pipe(Layer.provide(NodeAddressResolver.layer), Layer.provide(NodeDns.layer));
