import {
  DeploymentMode,
  parseOptionalBooleanFlag,
  resolveBlockPrivateNetworks,
} from "@repo/core";
import { aiWritingHttpLayer } from "@repo/providers/ai-writing-http";
import { Config, Effect, Layer, Option } from "effect";

import { OutboundGuardFromEnv } from "./outbound-guard.ts";

/**
 * Live `AiWritingClient` Layer wired through `OutboundGuardFromEnv` (ADR 0010).
 * Allows cleartext `http://` strictly for local/private-network runners (e.g.
 * Ollama/vLLM) on self-hosted installs when `BLOCK_PRIVATE_NETWORKS` is off.
 */
export const AiWritingClientLive = Layer.unwrap(
  Effect.gen(function* buildAiWritingClientLive() {
    const rawBlockPrivateNetworks = yield* Config.option(
      Config.String("BLOCK_PRIVATE_NETWORKS")
    ).pipe(Effect.orDie);

    const blockPrivateNetworks = yield* parseOptionalBooleanFlag(
      "BLOCK_PRIVATE_NETWORKS",
      Option.getOrUndefined(rawBlockPrivateNetworks)
    );

    const { hosted } = yield* DeploymentMode;

    const effectiveBlockPrivate = resolveBlockPrivateNetworks({
      blockPrivateNetworks,
      hosted,
    });

    return aiWritingHttpLayer({
      allowPrivateHttp: !effectiveBlockPrivate,
    });
  })
).pipe(Layer.provide(OutboundGuardFromEnv));
