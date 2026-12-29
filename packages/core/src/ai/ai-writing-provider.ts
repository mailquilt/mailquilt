import type {
  AiCompleteResponse,
  AiTaskKind,
  AiWritingProvider,
  AiWritingUnavailable,
  AiWritingUrlBlocked,
  InvalidIntegrationApiKey,
} from "@repo/domain";
import { Context } from "effect";
import type { Effect, Redacted } from "effect";

/** Connection parameters for an outbound AI writing request. */
export interface AiWritingConnectionTarget {
  readonly apiKey: Redacted.Redacted<string>;
  readonly baseUrl: string | null;
  readonly model: string;
  readonly provider: AiWritingProvider;
}

/** Completion request forwarded to an AI writing wire adapter. */
export interface AiWritingCompleteRequest extends AiWritingConnectionTarget {
  readonly jsonSchema?: unknown;
  readonly schemaName: string;
  readonly systemPrompt: string;
  readonly task: AiTaskKind;
  readonly userPrompt: string;
}

/**
 * Outbound AI provider port backed by two wire adapters (`openai-compatible`
 * and `anthropic`) behind `OutboundGuard` (ADR 0010). API keys are passed
 * strictly as `Redacted` values and never returned or logged.
 */
export class AiWritingClient extends Context.Service<
  AiWritingClient,
  {
    /** Validates and normalizes the target endpoint URL through `OutboundGuard` before saving. */
    readonly validateEndpoint: (
      provider: AiWritingProvider,
      baseUrl: string | null
    ) => Effect.Effect<string | null, AiWritingUrlBlocked>;
    /** Verifies credentials and model access against the upstream provider with a minimal prompt. */
    readonly testConnection: (
      target: AiWritingConnectionTarget
    ) => Effect.Effect<
      { readonly model: string },
      InvalidIntegrationApiKey | AiWritingUnavailable | AiWritingUrlBlocked
    >;
    /** Executes one bounded AI writing completion for `@mailquilt/ai`. */
    readonly complete: (
      request: AiWritingCompleteRequest
    ) => Effect.Effect<
      AiCompleteResponse,
      InvalidIntegrationApiKey | AiWritingUnavailable | AiWritingUrlBlocked
    >;
  }
>()("@repo/core/AiWritingClient") {}
