import type { AiTaskKind, AiWritingProvider } from "@repo/domain";
import {
  AI_WRITING_PROVIDER_INFO,
  AiCompleteResponse,
  AiWritingUnavailable,
  AiWritingUrlBlocked,
  InvalidIntegrationApiKey,
  parseAiWritingBaseUrl,
} from "@repo/domain";
import { Context, Effect, Layer, Redacted, Ref } from "effect";

import { AiWritingClient } from "./ai-writing-provider.ts";

/** One testConnection call recorded by `RecordingAiWritingClientLive`. */
export interface RecordedAiTestCall {
  readonly apiKey: string;
  readonly baseUrl: string | null;
  readonly model: string;
  readonly provider: AiWritingProvider;
}

/** One complete call recorded by `RecordingAiWritingClientLive`. */
export interface RecordedAiCompleteCall {
  readonly apiKey: string;
  readonly baseUrl: string | null;
  readonly model: string;
  readonly provider: AiWritingProvider;
  readonly schemaName: string;
  readonly systemPrompt: string;
  readonly task: AiTaskKind;
  readonly userPrompt: string;
}

type ScriptedAiFailure =
  | { readonly detail: string; readonly kind: "invalid-key" }
  | { readonly detail: string; readonly kind: "unavailable" }
  | { readonly detail: string; readonly kind: "url-blocked" };

interface AiWritingOutboxState {
  readonly completeCalls: readonly RecordedAiCompleteCall[];
  readonly completeFailure: ScriptedAiFailure | null;
  readonly completeText: string;
  readonly rejectedKeys: ReadonlyMap<string, string>;
  readonly testCalls: readonly RecordedAiTestCall[];
  readonly testFailure: ScriptedAiFailure | null;
}

const INITIAL_STATE: AiWritingOutboxState = {
  completeCalls: [],
  completeFailure: null,
  completeText: '{"suggested":"Improved email copy."}',
  rejectedKeys: new Map(),
  testCalls: [],
  testFailure: null,
};

/** Test control and recording service for the fake `AiWritingClient` port. */
export class AiWritingClientOutbox extends Context.Service<
  AiWritingClientOutbox,
  {
    readonly clear: Effect.Effect<void>;
    readonly completeCalls: Effect.Effect<readonly RecordedAiCompleteCall[]>;
    readonly failComplete: (
      failure: ScriptedAiFailure | null
    ) => Effect.Effect<void>;
    readonly failTest: (
      failure: ScriptedAiFailure | null
    ) => Effect.Effect<void>;
    readonly rejectApiKey: (
      apiKey: string,
      detail?: string
    ) => Effect.Effect<void>;
    readonly setCompleteText: (text: string) => Effect.Effect<void>;
    readonly testCalls: Effect.Effect<readonly RecordedAiTestCall[]>;
  }
>()("@repo/core/testing/AiWritingClientOutbox") {}

const failScripted = (failure: ScriptedAiFailure) => {
  if (failure.kind === "invalid-key") {
    return Effect.fail(
      new InvalidIntegrationApiKey({ detail: failure.detail })
    );
  }

  if (failure.kind === "url-blocked") {
    return Effect.fail(new AiWritingUrlBlocked({ detail: failure.detail }));
  }

  return Effect.fail(new AiWritingUnavailable({ detail: failure.detail }));
};

/** Fake `AiWritingClient` Layer that records test & completion calls in memory. */
export const RecordingAiWritingClientLive = Layer.effectContext(
  Effect.gen(function* recordingAiWritingClient() {
    const state = yield* Ref.make<AiWritingOutboxState>(INITIAL_STATE);

    return Context.make(AiWritingClient, {
      complete: (request) =>
        Effect.gen(function* recordComplete() {
          const rawKey = Redacted.value(request.apiKey);

          const current = yield* Ref.modify(state, (prev) => [
            prev,
            {
              ...prev,
              completeCalls: [
                ...prev.completeCalls,
                {
                  apiKey: rawKey,
                  baseUrl: request.baseUrl,
                  model: request.model,
                  provider: request.provider,
                  schemaName: request.schemaName,
                  systemPrompt: request.systemPrompt,
                  task: request.task,
                  userPrompt: request.userPrompt,
                },
              ],
            },
          ]);

          const rejectedDetail = current.rejectedKeys.get(rawKey);

          if (rejectedDetail !== undefined) {
            return yield* new InvalidIntegrationApiKey({
              detail: rejectedDetail,
            });
          }

          if (current.completeFailure !== null) {
            return yield* failScripted(current.completeFailure);
          }

          return new AiCompleteResponse({
            model: request.model,
            text: current.completeText,
            usage: {
              inputTokens: 120,
              outputTokens: 48,
            },
          });
        }),
      testConnection: (target) =>
        Effect.gen(function* recordTest() {
          const rawKey = Redacted.value(target.apiKey);

          const current = yield* Ref.modify(state, (prev) => [
            prev,
            {
              ...prev,
              testCalls: [
                ...prev.testCalls,
                {
                  apiKey: rawKey,
                  baseUrl: target.baseUrl,
                  model: target.model,
                  provider: target.provider,
                },
              ],
            },
          ]);

          const rejectedDetail = current.rejectedKeys.get(rawKey);

          if (rejectedDetail !== undefined) {
            return yield* new InvalidIntegrationApiKey({
              detail: rejectedDetail,
            });
          }

          if (current.testFailure !== null) {
            return yield* failScripted(current.testFailure);
          }

          return { model: target.model };
        }),
      validateEndpoint: (provider, baseUrl) =>
        Effect.gen(function* validate() {
          if (baseUrl === null) {
            if (AI_WRITING_PROVIDER_INFO[provider].requiresBaseUrl) {
              return yield* new AiWritingUrlBlocked({
                detail:
                  "Enter a base URL for OpenAI-compatible or AI Gateway providers.",
              });
            }

            return null;
          }

          const parsed = parseAiWritingBaseUrl(baseUrl, { allowHttp: true });

          if (!parsed.ok) {
            return yield* new AiWritingUrlBlocked({ detail: parsed.reason });
          }

          return parsed.normalizedUrl;
        }),
    }).pipe(
      Context.add(AiWritingClientOutbox, {
        clear: Ref.set(state, INITIAL_STATE),
        completeCalls: Ref.get(state).pipe(
          Effect.map((current) => current.completeCalls)
        ),
        failComplete: (failure) =>
          Ref.update(state, (prev) => ({ ...prev, completeFailure: failure })),
        failTest: (failure) =>
          Ref.update(state, (prev) => ({ ...prev, testFailure: failure })),
        rejectApiKey: (apiKey, detail = "Provider rejected that API key.") =>
          Ref.update(state, (prev) => {
            const next = new Map(prev.rejectedKeys);

            next.set(apiKey, detail);

            return { ...prev, rejectedKeys: next };
          }),
        setCompleteText: (text) =>
          Ref.update(state, (prev) => ({ ...prev, completeText: text })),
        testCalls: Ref.get(state).pipe(
          Effect.map((current) => current.testCalls)
        ),
      })
    );
  })
);
