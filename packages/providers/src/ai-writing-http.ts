import { Buffer } from "node:buffer";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";

import { AiWritingClient, classifyAddress, OutboundGuard } from "@repo/core";
import type {
  AiWritingCompleteRequest,
  AiWritingConnectionTarget,
} from "@repo/core";
import {
  AI_WRITING_PROVIDER_INFO,
  AiCompleteResponse,
  AiWritingUnavailable,
  AiWritingUrlBlocked,
  InvalidIntegrationApiKey,
  parseAiWritingBaseUrl,
} from "@repo/domain";
import type { AiUsage, AiWritingProvider } from "@repo/domain";
import { Duration, Effect, Layer, Predicate, Redacted, Schema } from "effect";
import { NetAddress } from "effect/net";

const AI_REQUEST_TIMEOUT_MS = 30_000;
const AI_MAX_RESPONSE_BYTES = 512 * 1024;
const ANTHROPIC_API_VERSION = "2023-06-01";
const ANTHROPIC_TEST_MAX_TOKENS = 16;
const ANTHROPIC_COMPLETE_MAX_TOKENS = 4096;

type NodeLookupDone = (
  err: NodeJS.ErrnoException | null,
  address:
    | string
    | readonly { readonly address: string; readonly family: number }[],
  family?: number
) => void;

/** Input to one pinned HTTP/HTTPS POST request for AI writing completions. */
export interface PinnedAiPostInput {
  readonly body: string;
  readonly ca?: string | undefined;
  readonly checkedIp: string;
  readonly family: 4 | 6;
  readonly headers: Readonly<Record<string, string>>;
  readonly hostname: string;
  readonly maxResponseBytes: number;
  readonly path: string;
  readonly port: number;
  readonly protocol: "http:" | "https:";
  readonly timeoutMs: number;
}

interface PinnedAiPostResponse {
  readonly body: string;
  readonly status: number;
}

interface PinnedAiPostError {
  readonly kind: "network" | "response-too-large" | "timeout";
}

/** Pluggable pinned HTTP/HTTPS POST transport (defaults to `nodePinnedAiPost`). */
export type PinnedAiPost = (
  input: PinnedAiPostInput
) => Effect.Effect<PinnedAiPostResponse, PinnedAiPostError>;

const concatChunks = (chunks: readonly Uint8Array[], totalBytes: number) => {
  const combined = new Uint8Array(totalBytes);
  let offset = 0;

  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.length;
  }

  return combined;
};

/**
 * Low-level IP-pinned HTTP/HTTPS POST that resolves `lookup` strictly to the
 * `OutboundGuard`-checked IP, enforces TLS >= 1.2 + SNI on `https:`, never
 * follows redirects, enforces a strict timeout, and aborts immediately if the
 * response body exceeds `maxResponseBytes`.
 */
export const nodePinnedAiPost: PinnedAiPost = (input) =>
  Effect.callback<PinnedAiPostResponse, PinnedAiPostError>((resume) => {
    let settled = false;

    const finish = (
      effect: Effect.Effect<PinnedAiPostResponse, PinnedAiPostError>
    ) => {
      if (settled) {
        return;
      }

      settled = true;
      resume(effect);
    };

    const lookup = (
      _host: string,
      options: { readonly all?: boolean },
      done: NodeLookupDone
    ) => {
      if (options.all === true) {
        done(null, [{ address: input.checkedIp, family: input.family }]);

        return;
      }

      done(null, input.checkedIp, input.family);
    };

    const bodyBuffer = Buffer.from(input.body, "utf-8");

    const headers = {
      accept: "application/json",
      "content-length": String(bodyBuffer.byteLength),
      "content-type": "application/json; charset=utf-8",
      "user-agent": "Mailquilt-AI/1.0",
      ...input.headers,
    };

    const onResponse = (res: http.IncomingMessage) => {
      const status = res.statusCode ?? 0;

      // WARNING: refuse redirects and discard non-2xx error bodies immediately before reading them so credentials are never forwarded and large/stalled error responses still map cleanly to their HTTP status.
      if (status < 200 || status >= 300) {
        finish(Effect.succeed({ body: "", status }));
        res.destroy();
        req.destroy();

        return;
      }

      const chunks: Uint8Array[] = [];
      let totalBytes = 0;

      res.on("data", (chunk: Buffer | Uint8Array | string) => {
        if (settled) {
          return;
        }

        const bytes = Predicate.isString(chunk)
          ? Buffer.from(chunk, "utf-8")
          : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);

        if (totalBytes + bytes.byteLength > input.maxResponseBytes) {
          finish(Effect.fail({ kind: "response-too-large" }));
          res.destroy();
          req.destroy();

          return;
        }

        chunks.push(bytes);
        totalBytes += bytes.byteLength;
      });

      res.on("end", () => {
        if (!res.complete) {
          finish(Effect.fail({ kind: "network" }));

          return;
        }

        const text =
          totalBytes === 0
            ? ""
            : new TextDecoder("utf-8").decode(concatChunks(chunks, totalBytes));

        finish(Effect.succeed({ body: text, status }));
      });

      res.on("error", () => {
        finish(Effect.fail({ kind: "network" }));
      });

      res.on("close", () => {
        if (!settled) {
          finish(Effect.fail({ kind: "network" }));
        }
      });
    };

    const req =
      input.protocol === "https:"
        ? https.request(
            {
              agent: false,
              ca: input.ca,
              headers,
              hostname: input.hostname,
              // SAFETY: Node's `https.RequestOptions["lookup"]` accepts both single-address and `{ all: true }` callbacks; Bun 1.5 calls `lookup` with `{ all: true }`.
              lookup: lookup as https.RequestOptions["lookup"],
              method: "POST",
              minVersion: "TLSv1.2",
              path: input.path,
              port: input.port,
              rejectUnauthorized: true,
              servername:
                isIP(input.hostname) === 0 ? input.hostname : undefined,
              timeout: input.timeoutMs,
            },
            onResponse
          )
        : http.request(
            {
              agent: false,
              headers,
              hostname: input.hostname,
              // SAFETY: Node's `http.RequestOptions["lookup"]` accepts both single-address and `{ all: true }` callbacks; Bun 1.5 calls `lookup` with `{ all: true }`.
              lookup: lookup as http.RequestOptions["lookup"],
              method: "POST",
              path: input.path,
              port: input.port,
              timeout: input.timeoutMs,
            },
            onResponse
          );

    req.on("timeout", () => {
      finish(Effect.fail({ kind: "timeout" }));
      req.destroy();
    });

    req.on("error", () => {
      finish(Effect.fail({ kind: "network" }));
    });

    req.write(bodyBuffer);
    req.end();

    return Effect.sync(() => {
      req.destroy();
    });
  });

const stripTrailingSlashes = (value: string) => {
  let end = value.length;

  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }

  return value.slice(0, end);
};

const joinWirePath = (
  wire: "openai-compatible" | "anthropic",
  basePath: string
) => {
  const clean = basePath === "/" ? "" : stripTrailingSlashes(basePath);

  if (wire === "anthropic") {
    if (clean.endsWith("/messages")) {
      return clean;
    }

    if (clean.endsWith("/v1")) {
      return `${clean}/messages`;
    }

    return `${clean}/v1/messages`;
  }

  if (clean.endsWith("/chat/completions")) {
    return clean;
  }

  return `${clean}/chat/completions`;
};

const OpenAiContentPartSchema = Schema.Struct({
  text: Schema.optionalKey(Schema.NullOr(Schema.String)),
  type: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const OpenAiResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    choices: Schema.Array(
      Schema.Struct({
        message: Schema.Struct({
          content: Schema.optionalKey(
            Schema.NullOr(
              Schema.Union([
                Schema.String,
                Schema.Array(OpenAiContentPartSchema),
              ])
            )
          ),
        }),
      })
    ),
    model: Schema.optionalKey(Schema.NullOr(Schema.String)),
    usage: Schema.optionalKey(
      Schema.NullOr(
        Schema.Struct({
          completion_tokens: Schema.optionalKey(Schema.NullOr(Schema.Number)),
          prompt_tokens: Schema.optionalKey(Schema.NullOr(Schema.Number)),
        })
      )
    ),
  })
);

const AnthropicBlockSchema = Schema.Struct({
  text: Schema.optionalKey(Schema.NullOr(Schema.String)),
  type: Schema.NullOr(Schema.String),
});

const AnthropicResponseSchema = Schema.fromJsonString(
  Schema.Struct({
    content: Schema.Array(AnthropicBlockSchema),
    model: Schema.optionalKey(Schema.NullOr(Schema.String)),
    usage: Schema.optionalKey(
      Schema.NullOr(
        Schema.Struct({
          input_tokens: Schema.optionalKey(Schema.NullOr(Schema.Number)),
          output_tokens: Schema.optionalKey(Schema.NullOr(Schema.Number)),
        })
      )
    ),
  })
);

const decodeOpenAiResponse = Schema.decodeUnknownOption(OpenAiResponseSchema);

const decodeAnthropicResponse = Schema.decodeUnknownOption(
  AnthropicResponseSchema
);

const buildUsage = (
  inputTokens: number | null | undefined,
  outputTokens: number | null | undefined
) => {
  const input =
    inputTokens !== undefined &&
    inputTokens !== null &&
    Number.isFinite(inputTokens)
      ? inputTokens
      : undefined;

  const output =
    outputTokens !== undefined &&
    outputTokens !== null &&
    Number.isFinite(outputTokens)
      ? outputTokens
      : undefined;

  if (input === undefined && output === undefined) {
    return;
  }

  if (input !== undefined && output !== undefined) {
    return { inputTokens: input, outputTokens: output } satisfies AiUsage;
  }

  if (input !== undefined) {
    return { inputTokens: input } satisfies AiUsage;
  }

  if (output !== undefined) {
    return { outputTokens: output } satisfies AiUsage;
  }
};

const makeAiCompleteResponse = (
  text: string,
  model: string,
  usage: AiUsage | undefined
) => {
  if (usage === undefined) {
    return new AiCompleteResponse({ model, text });
  }

  return new AiCompleteResponse({ model, text, usage });
};

const parseOpenAiCompatibleResponse = (
  body: string,
  fallbackModel: string,
  providerLabel: string
) => {
  const decoded = decodeOpenAiResponse(body);

  if (decoded._tag === "None") {
    return Effect.fail(
      new AiWritingUnavailable({
        detail: `${providerLabel} returned an unexpected or invalid JSON response.`,
      })
    );
  }

  const [firstChoice] = decoded.value.choices;

  if (firstChoice === undefined) {
    return Effect.fail(
      new AiWritingUnavailable({
        detail: `${providerLabel} returned no completion message.`,
      })
    );
  }

  const rawContent = firstChoice.message.content;
  let text: string | null = null;

  if (Predicate.isString(rawContent)) {
    text = rawContent;
  } else if (Array.isArray(rawContent)) {
    const parts: string[] = [];

    for (const entry of rawContent) {
      if (
        (entry.type === undefined ||
          entry.type === null ||
          entry.type === "text" ||
          entry.type === "output_text") &&
        entry.text !== undefined &&
        entry.text !== null
      ) {
        parts.push(entry.text);
      }
    }

    if (parts.length > 0) {
      text = parts.join("");
    }
  }

  if (text === null) {
    return Effect.fail(
      new AiWritingUnavailable({
        detail: `${providerLabel} returned an empty completion.`,
      })
    );
  }

  const model = decoded.value.model ?? fallbackModel;

  const usage = buildUsage(
    decoded.value.usage?.prompt_tokens,
    decoded.value.usage?.completion_tokens
  );

  return Effect.succeed(makeAiCompleteResponse(text, model, usage));
};

const parseAnthropicResponse = (
  body: string,
  fallbackModel: string,
  providerLabel: string
) => {
  const decoded = decodeAnthropicResponse(body);

  if (decoded._tag === "None") {
    return Effect.fail(
      new AiWritingUnavailable({
        detail: `${providerLabel} returned an unexpected or invalid JSON response.`,
      })
    );
  }

  const parts: string[] = [];

  for (const block of decoded.value.content) {
    if (
      block.type === "text" &&
      block.text !== undefined &&
      block.text !== null
    ) {
      parts.push(block.text);
    }
  }

  if (parts.length === 0) {
    return Effect.fail(
      new AiWritingUnavailable({
        detail: `${providerLabel} returned an empty completion.`,
      })
    );
  }

  const model = decoded.value.model ?? fallbackModel;

  const usage = buildUsage(
    decoded.value.usage?.input_tokens,
    decoded.value.usage?.output_tokens
  );

  return Effect.succeed(makeAiCompleteResponse(parts.join(""), model, usage));
};

const buildWirePayload = (
  wire: "openai-compatible" | "anthropic",
  mode: "test" | "complete",
  request: {
    readonly model: string;
    readonly systemPrompt?: string | undefined;
    readonly userPrompt: string;
  }
) => {
  if (wire === "anthropic") {
    if (mode === "test") {
      return JSON.stringify({
        max_tokens: ANTHROPIC_TEST_MAX_TOKENS,
        messages: [{ content: request.userPrompt, role: "user" }],
        model: request.model,
      });
    }

    if (request.systemPrompt === undefined) {
      return JSON.stringify({
        max_tokens: ANTHROPIC_COMPLETE_MAX_TOKENS,
        messages: [{ content: request.userPrompt, role: "user" }],
        model: request.model,
      });
    }

    return JSON.stringify({
      max_tokens: ANTHROPIC_COMPLETE_MAX_TOKENS,
      messages: [{ content: request.userPrompt, role: "user" }],
      model: request.model,
      system: request.systemPrompt,
    });
  }

  const messages =
    request.systemPrompt === undefined
      ? [{ content: request.userPrompt, role: "user" }]
      : [
          { content: request.systemPrompt, role: "system" },
          { content: request.userPrompt, role: "user" },
        ];

  return JSON.stringify({
    messages,
    model: request.model,
  });
};

const buildWireHeaders = (
  provider: AiWritingProvider,
  wire: "openai-compatible" | "anthropic",
  apiKey: Redacted.Redacted<string>
) => {
  const key = Redacted.value(apiKey);

  if (wire === "anthropic") {
    return {
      "anthropic-version": ANTHROPIC_API_VERSION,
      "x-api-key": key,
    } satisfies Readonly<Record<string, string>>;
  }

  if (provider === "openrouter") {
    return {
      authorization: `Bearer ${key}`,
      "x-title": "Mailquilt",
    } satisfies Readonly<Record<string, string>>;
  }

  return {
    authorization: `Bearer ${key}`,
  } satisfies Readonly<Record<string, string>>;
};

const mapHttpStatusError = (
  status: number,
  providerLabel: string,
  model: string
) => {
  if (status === 401 || status === 403) {
    return Effect.fail(
      new InvalidIntegrationApiKey({
        detail: `${providerLabel} rejected that API key.`,
      })
    );
  }

  if (status >= 300 && status < 400) {
    return Effect.fail(
      new AiWritingUnavailable({
        detail: `${providerLabel} returned a redirect (HTTP ${status}); redirects are refused.`,
      })
    );
  }

  if (status === 404) {
    return Effect.fail(
      new AiWritingUnavailable({
        detail: `${providerLabel} could not find model "${model}" or the endpoint path (HTTP 404).`,
      })
    );
  }

  if (status === 429) {
    return Effect.fail(
      new AiWritingUnavailable({
        detail: `${providerLabel} rate-limited the request (HTTP 429). Try again in a moment.`,
      })
    );
  }

  return Effect.fail(
    new AiWritingUnavailable({
      detail: `${providerLabel} answered with HTTP ${status}.`,
    })
  );
};

/**
 * Live `AiWritingClient` Layer with 2 wire adapters (`openai-compatible` and
 * `anthropic`) serving all 5 presets (`openrouter`, `openai-compatible`,
 * `openai`, `gemini`, `anthropic`) behind `OutboundGuard` (ADR 0010).
 *
 * - Enforces `https://` unless `allowPrivateHttp: true` (self-hosted installs
 *   with `BLOCK_PRIVATE_NETWORKS=false`), in which case `http://` is still
 *   restricted strictly to resolved `"loopback"` or `"private"` addresses.
 * - Connects directly to the `OutboundGuard`-checked IP (no DNS rebinding).
 * - Refuses all HTTP redirects (`3xx`) so API keys are never forwarded.
 * - Bounds timeout at 30 seconds and response bodies at 512 KiB.
 * - Never logs or echoes API keys, prompts, or raw upstream error bodies.
 */
export const aiWritingHttpLayer = (options?: {
  readonly allowPrivateHttp?: boolean | undefined;
  readonly ca?: string | undefined;
  readonly maxResponseBytes?: number | undefined;
  readonly post?: PinnedAiPost | undefined;
  readonly timeoutMs?: number | undefined;
}) => {
  const allowPrivateHttp = options?.allowPrivateHttp ?? false;
  const maxResponseBytes = options?.maxResponseBytes ?? AI_MAX_RESPONSE_BYTES;
  const post = options?.post ?? nodePinnedAiPost;
  const timeoutMs = options?.timeoutMs ?? AI_REQUEST_TIMEOUT_MS;

  return Layer.effect(
    AiWritingClient,
    Effect.gen(function* makeAiWritingClient() {
      const guard = yield* OutboundGuard;

      const resolveAndCheckEndpoint = (
        provider: AiWritingProvider,
        customBaseUrl: string | null
      ) =>
        Effect.gen(function* checkEndpoint() {
          const info = AI_WRITING_PROVIDER_INFO[provider];
          const effectiveRaw = customBaseUrl ?? info.defaultBaseUrl;

          if (effectiveRaw === null) {
            return yield* new AiWritingUrlBlocked({
              detail:
                "Enter a base URL for OpenAI-compatible or AI Gateway providers.",
            });
          }

          const parsed = parseAiWritingBaseUrl(effectiveRaw, {
            allowHttp: allowPrivateHttp,
          });

          if (!parsed.ok) {
            return yield* new AiWritingUrlBlocked({ detail: parsed.reason });
          }

          const checked = yield* guard.check(parsed.hostname, parsed.port).pipe(
            Effect.catchTags({
              HostLookupFailed: () =>
                Effect.fail(
                  new AiWritingUrlBlocked({
                    detail: `Couldn't look up ${info.label} host.`,
                  })
                ),
              HostNotFound: () =>
                Effect.fail(
                  new AiWritingUrlBlocked({
                    detail: `${info.label} host has no DNS address.`,
                  })
                ),
              OutboundBlocked: () =>
                Effect.fail(
                  new AiWritingUrlBlocked({
                    detail:
                      "That provider host resolves to a private, loopback, or restricted network address.",
                  })
                ),
            })
          );

          const addressClass = classifyAddress(checked.address);

          if (
            parsed.protocol === "http:" &&
            addressClass !== "loopback" &&
            addressClass !== "private"
          ) {
            return yield* new AiWritingUrlBlocked({
              detail:
                "Cleartext http:// endpoints are only allowed for local or private-network runners; use https:// for public hosts.",
            });
          }

          const family: 4 | 6 = NetAddress.isIpv6Address(checked.address)
            ? 6
            : 4;

          return {
            checkedIp: NetAddress.formatIp(checked.address),
            family,
            info,
            normalizedCustomBaseUrl:
              customBaseUrl === null ? null : parsed.normalizedUrl,
            parsed,
          };
        });

      const executeWireCall = (
        target: AiWritingConnectionTarget,
        mode: "test" | "complete",
        prompt: {
          readonly systemPrompt?: string | undefined;
          readonly userPrompt: string;
        }
      ) =>
        Effect.gen(function* sendAiRequest() {
          const endpoint = yield* resolveAndCheckEndpoint(
            target.provider,
            target.baseUrl
          );

          const { wire } = endpoint.info;
          const providerLabel = endpoint.info.label;
          const path = joinWirePath(wire, endpoint.parsed.path);

          const body = buildWirePayload(wire, mode, {
            model: target.model,
            systemPrompt: prompt.systemPrompt,
            userPrompt: prompt.userPrompt,
          });

          const headers = buildWireHeaders(
            target.provider,
            wire,
            target.apiKey
          );

          const response = yield* post({
            body,
            ca: options?.ca,
            checkedIp: endpoint.checkedIp,
            family: endpoint.family,
            headers,
            hostname: endpoint.parsed.hostname,
            maxResponseBytes,
            path,
            port: endpoint.parsed.port,
            protocol: endpoint.parsed.protocol,
            timeoutMs,
          }).pipe(
            Effect.timeout(Duration.millis(timeoutMs + 500)),
            Effect.catchTag("TimeoutError", () =>
              Effect.fail({ kind: "timeout" } satisfies PinnedAiPostError)
            ),
            Effect.mapError((failure) => {
              if (failure.kind === "timeout") {
                return new AiWritingUnavailable({
                  detail: `${providerLabel} timed out after ${Math.round(timeoutMs / 1000)} seconds.`,
                });
              }

              if (failure.kind === "response-too-large") {
                return new AiWritingUnavailable({
                  detail: `${providerLabel} response exceeded the ${Math.round(maxResponseBytes / 1024)} KiB limit.`,
                });
              }

              return new AiWritingUnavailable({
                detail: `${providerLabel} could not be reached. Check the base URL and network connection.`,
              });
            })
          );

          if (response.status < 200 || response.status >= 300) {
            return yield* mapHttpStatusError(
              response.status,
              providerLabel,
              target.model
            );
          }

          if (wire === "anthropic") {
            return yield* parseAnthropicResponse(
              response.body,
              target.model,
              providerLabel
            );
          }

          return yield* parseOpenAiCompatibleResponse(
            response.body,
            target.model,
            providerLabel
          );
        });

      return {
        complete: (request: AiWritingCompleteRequest) =>
          executeWireCall(request, "complete", {
            systemPrompt: request.systemPrompt,
            userPrompt: request.userPrompt,
          }),
        testConnection: (target: AiWritingConnectionTarget) =>
          executeWireCall(target, "test", {
            userPrompt: "Reply with the single word OK.",
          }).pipe(
            Effect.map((result) => ({
              model: result.model ?? target.model,
            }))
          ),
        validateEndpoint: (provider, baseUrl) =>
          resolveAndCheckEndpoint(provider, baseUrl).pipe(
            Effect.map((resolved) => resolved.normalizedCustomBaseUrl)
          ),
      };
    })
  );
};
