import { once } from "node:events";
import http from "node:http";

import { assert, describe, it } from "@effect/vitest";
import { AiWritingClient, outboundGuardLayer } from "@repo/core";
import { Effect, Layer, Predicate, Redacted, Result, Schema } from "effect";
import { Dns, NetAddress } from "effect/net";

import {
  aiWritingHttpLayer,
  nodePinnedAiPost,
} from "../src/ai-writing-http.ts";
import type {
  PinnedAiPost,
  PinnedAiPostInput,
} from "../src/ai-writing-http.ts";

const decodeOpenAiSentBody = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      messages: Schema.Array(
        Schema.Struct({ content: Schema.String, role: Schema.String })
      ),
      model: Schema.String,
    })
  )
);

const decodeAnthropicSentBody = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      max_tokens: Schema.Number,
      messages: Schema.Array(
        Schema.Struct({ content: Schema.String, role: Schema.String })
      ),
      model: Schema.String,
      system: Schema.String,
    })
  )
);

const makeDns = (records: Readonly<Record<string, readonly string[]>>) => {
  const dnsMap = new Map<
    string,
    readonly [NetAddress.IpAddress, ...NetAddress.IpAddress[]]
  >(
    Object.entries(records).map(([host, ips]) => {
      const parsed = ips.map((ip) =>
        ip.includes(":")
          ? Result.getOrThrow(NetAddress.ipv6FromString(ip))
          : Result.getOrThrow(NetAddress.ipv4FromString(ip))
      );

      const [first, ...rest] = parsed;

      if (first === undefined) {
        throw new Error(`Expected at least one IP for ${host}`);
      }

      return [host.toLowerCase(), [first, ...rest] as const];
    })
  );

  return Layer.succeed(
    Dns.Dns,
    Dns.make({
      lookup: (host) => {
        const addresses = dnsMap.get(host.toLowerCase());

        if (addresses === undefined) {
          return Effect.fail(
            new Dns.DnsError({
              hostname: host,
              method: "lookup",
              reason: "NotFound",
            })
          );
        }

        return Effect.succeed(addresses);
      },
    })
  );
};

const makeTestLayer = (options: {
  readonly allowPrivateHttp?: boolean;
  readonly blockPrivateNetworks: boolean;
  readonly dnsRecords?: Readonly<Record<string, readonly string[]>>;
  readonly maxResponseBytes?: number;
  readonly post: PinnedAiPost;
  readonly timeoutMs?: number;
}) => {
  const guardLayer = outboundGuardLayer({
    blockPrivateNetworks: options.blockPrivateNetworks,
  }).pipe(Layer.provide(makeDns(options.dnsRecords ?? {})));

  return aiWritingHttpLayer({
    allowPrivateHttp: options.allowPrivateHttp,
    maxResponseBytes: options.maxResponseBytes,
    post: options.post,
    timeoutMs: options.timeoutMs,
  }).pipe(Layer.provide(guardLayer));
};

describe(aiWritingHttpLayer, () => {
  it.effect(
    "sends OpenRouter completions over the openai-compatible wire with IP pinning and parses text + usage",
    () =>
      Effect.gen(function* testOpenRouter() {
        const calls: PinnedAiPostInput[] = [];

        const layer = makeTestLayer({
          blockPrivateNetworks: true,
          dnsRecords: { "openrouter.ai": ["93.184.216.34"] },
          post: (input) => {
            calls.push(input);

            return Effect.succeed({
              body: JSON.stringify({
                choices: [
                  {
                    message: {
                      content: '{"suggested":"Crisp subject line"}',
                    },
                  },
                ],
                model: "anthropic/claude-sonnet-4",
                usage: {
                  completion_tokens: 18,
                  prompt_tokens: 95,
                },
              }),
              status: 200,
            });
          },
        });

        const result = yield* Effect.gen(function* callComplete() {
          const client = yield* AiWritingClient;

          return yield* client.complete({
            apiKey: Redacted.make("test-or-key-aaaa"),
            baseUrl: null,
            model: "anthropic/claude-sonnet-4",
            provider: "openrouter",
            schemaName: "MailquiltRewriteText",
            systemPrompt: "Return JSON only.",
            task: "rewrite-text",
            userPrompt: "Shorten this sentence.",
          });
        }).pipe(Effect.provide(layer));

        assert.strictEqual(calls.length, 1);
        const [call] = calls;
        assert.isDefined(call);
        assert.strictEqual(call.checkedIp, "93.184.216.34");
        assert.strictEqual(call.hostname, "openrouter.ai");
        assert.strictEqual(call.protocol, "https:");
        assert.strictEqual(call.port, 443);
        assert.strictEqual(call.path, "/api/v1/chat/completions");
        assert.strictEqual(
          call.headers.authorization,
          "Bearer test-or-key-aaaa"
        );
        assert.strictEqual(call.headers["x-title"], "Mailquilt");

        const sentBody = decodeOpenAiSentBody(call.body);

        assert.strictEqual(sentBody.model, "anthropic/claude-sonnet-4");
        assert.deepStrictEqual(sentBody.messages, [
          { content: "Return JSON only.", role: "system" },
          { content: "Shorten this sentence.", role: "user" },
        ]);

        assert.strictEqual(result.text, '{"suggested":"Crisp subject line"}');
        assert.strictEqual(result.model, "anthropic/claude-sonnet-4");
        assert.deepStrictEqual(result.usage, {
          inputTokens: 95,
          outputTokens: 18,
        });
      })
  );

  it.effect(
    "sends Anthropic completions over the anthropic wire with x-api-key, anthropic-version, and system prompt",
    () =>
      Effect.gen(function* testAnthropic() {
        const calls: PinnedAiPostInput[] = [];

        const layer = makeTestLayer({
          blockPrivateNetworks: true,
          dnsRecords: { "api.anthropic.com": ["93.184.216.35"] },
          post: (input) => {
            calls.push(input);

            return Effect.succeed({
              body: JSON.stringify({
                content: [
                  { text: '{"suggested":"', type: "text" },
                  { text: 'Warm welcome email"}', type: "text" },
                ],
                model: "claude-sonnet-4-20250514",
                usage: {
                  input_tokens: 140,
                  output_tokens: 32,
                },
              }),
              status: 200,
            });
          },
        });

        const result = yield* Effect.gen(function* callAnthropic() {
          const client = yield* AiWritingClient;

          return yield* client.complete({
            apiKey: Redacted.make("test-ant-key-bbbb"),
            baseUrl: null,
            model: "claude-sonnet-4-20250514",
            provider: "anthropic",
            schemaName: "MailquiltRewriteText",
            systemPrompt: "Be concise.",
            task: "rewrite-text",
            userPrompt: "Rewrite the intro.",
          });
        }).pipe(Effect.provide(layer));

        assert.strictEqual(calls.length, 1);
        const [call] = calls;
        assert.isDefined(call);
        assert.strictEqual(call.hostname, "api.anthropic.com");
        assert.strictEqual(call.path, "/v1/messages");
        assert.strictEqual(call.headers["x-api-key"], "test-ant-key-bbbb");
        assert.strictEqual(call.headers["anthropic-version"], "2023-06-01");
        assert.isUndefined(call.headers.authorization);

        const sentBody = decodeAnthropicSentBody(call.body);

        assert.strictEqual(sentBody.model, "claude-sonnet-4-20250514");
        assert.strictEqual(sentBody.max_tokens, 4096);
        assert.strictEqual(sentBody.system, "Be concise.");
        assert.deepStrictEqual(sentBody.messages, [
          { content: "Rewrite the intro.", role: "user" },
        ]);

        assert.strictEqual(result.text, '{"suggested":"Warm welcome email"}');
        assert.deepStrictEqual(result.usage, {
          inputTokens: 140,
          outputTokens: 32,
        });
      })
  );

  it.effect(
    "supports custom AI Gateway base URLs for openai-compatible and requires a base URL",
    () =>
      Effect.gen(function* testGateway() {
        const calls: PinnedAiPostInput[] = [];

        const layer = makeTestLayer({
          blockPrivateNetworks: true,
          dnsRecords: { "gateway.ai.cloudflare.com": ["93.184.216.36"] },
          post: (input) => {
            calls.push(input);

            return Effect.succeed({
              body: JSON.stringify({
                choices: [{ message: { content: "OK" } }],
                model: "cf-model-1",
              }),
              status: 200,
            });
          },
        });

        const missingBaseUrl = yield* Effect.gen(function* testMissing() {
          const client = yield* AiWritingClient;

          return yield* client
            .validateEndpoint("openai-compatible", null)
            .pipe(Effect.flip);
        }).pipe(Effect.provide(layer));

        assert.strictEqual(missingBaseUrl._tag, "AiWritingUrlBlocked");

        const tested = yield* Effect.gen(function* testCustomGateway() {
          const client = yield* AiWritingClient;

          return yield* client.testConnection({
            apiKey: Redacted.make("test-gw-key-cccc"),
            baseUrl: "https://gateway.ai.cloudflare.com/v1/acct/gw/openai/",
            model: "cf-model-1",
            provider: "openai-compatible",
          });
        }).pipe(Effect.provide(layer));

        assert.strictEqual(tested.model, "cf-model-1");
        assert.strictEqual(
          calls[0]?.path,
          "/v1/acct/gw/openai/chat/completions"
        );
      })
  );

  it.effect(
    "joins wire paths cleanly across all 5 presets and parses array content parts while ignoring reasoning blocks",
    () =>
      Effect.gen(function* testAllPresetsAndArrayParts() {
        const calls: PinnedAiPostInput[] = [];

        const layer = makeTestLayer({
          blockPrivateNetworks: true,
          dnsRecords: {
            "api.anthropic.com": ["93.184.216.35"],
            "api.openai.com": ["93.184.216.37"],
            "gateway.example": ["93.184.216.38"],
            "generativelanguage.googleapis.com": ["93.184.216.39"],
          },
          post: (input) => {
            calls.push(input);

            if (input.headers["anthropic-version"] !== undefined) {
              return Effect.succeed({
                body: JSON.stringify({
                  content: [{ text: "OK", type: "text" }],
                  model: "claude-sonnet-4-20250514",
                }),
                status: 200,
              });
            }

            return Effect.succeed({
              body: JSON.stringify({
                choices: [
                  {
                    message: {
                      content: [
                        { text: "internal reasoning", type: "reasoning" },
                        { text: '{"suggested":"', type: "output_text" },
                        { text: 'Clean copy"}', type: "text" },
                      ],
                    },
                  },
                ],
                model: "gemini-2.5-flash",
              }),
              status: 200,
            });
          },
        });

        const geminiResult = yield* Effect.gen(function* callPresets() {
          const client = yield* AiWritingClient;

          const gemini = yield* client.complete({
            apiKey: Redacted.make("test-gemini-key-dddd"),
            baseUrl: null,
            model: "gemini-2.5-flash",
            provider: "gemini",
            schemaName: "MailquiltRewriteText",
            systemPrompt: "Return JSON.",
            task: "rewrite-text",
            userPrompt: "Polish this.",
          });

          yield* client.testConnection({
            apiKey: Redacted.make("test-openai-key-eeee"),
            baseUrl: "https://api.openai.com/v1/chat/completions",
            model: "gpt-4.1-mini",
            provider: "openai",
          });

          yield* client.testConnection({
            apiKey: Redacted.make("test-ant-key-ffff"),
            baseUrl: "https://gateway.example/v1/acct/gw/anthropic/",
            model: "claude-sonnet-4-20250514",
            provider: "anthropic",
          });

          yield* client.testConnection({
            apiKey: Redacted.make("test-ant-key-ffff"),
            baseUrl: "https://gateway.example/v1/",
            model: "claude-sonnet-4-20250514",
            provider: "anthropic",
          });

          return gemini;
        }).pipe(Effect.provide(layer));

        assert.strictEqual(geminiResult.text, '{"suggested":"Clean copy"}');
        assert.deepStrictEqual(
          calls.map((c) => c.path),
          [
            "/v1beta/openai/chat/completions",
            "/v1/chat/completions",
            "/v1/acct/gw/anthropic/v1/messages",
            "/v1/messages",
          ]
        );
      })
  );

  it.effect(
    "blocks loopback, private, IPv4-mapped IPv6, link-local, and cloud metadata IPs when blockPrivateNetworks is true",
    () =>
      Effect.gen(function* testSsrfHosted() {
        let called = false;

        const layer = makeTestLayer({
          allowPrivateHttp: false,
          blockPrivateNetworks: true,
          dnsRecords: {
            "internal.example": ["10.0.0.5"],
            "linklocal.example": ["fe80::1"],
            "local.example": ["127.0.0.1"],
            "mapped-local.example": ["::ffff:127.0.0.1"],
            "mapped-meta.example": ["::ffff:169.254.169.254"],
            "meta.example": ["169.254.169.254"],
          },
          post: () => {
            called = true;

            return Effect.succeed({ body: "{}", status: 200 });
          },
        });

        for (const baseUrl of [
          "https://internal.example/v1",
          "https://local.example/v1",
          "https://meta.example/v1",
          "https://mapped-local.example/v1",
          "https://mapped-meta.example/v1",
          "https://linklocal.example/v1",
          "https://[::ffff:127.0.0.1]/v1",
          "https://[::ffff:169.254.169.254]/v1",
          "http://127.0.0.1:11434/v1",
        ]) {
          const error = yield* Effect.gen(function* checkOne() {
            const client = yield* AiWritingClient;

            return yield* client
              .validateEndpoint("openai-compatible", baseUrl)
              .pipe(Effect.flip);
          }).pipe(Effect.provide(layer));

          assert.strictEqual(error._tag, "AiWritingUrlBlocked");
        }

        assert.isFalse(called);
      })
  );

  it.effect(
    "allows local HTTP Ollama when self-hosted private networks are allowed, while still blocking public HTTP and metadata IPs",
    () =>
      Effect.gen(function* testSelfHostedOllama() {
        const calls: PinnedAiPostInput[] = [];

        const layer = makeTestLayer({
          allowPrivateHttp: true,
          blockPrivateNetworks: false,
          dnsRecords: {
            "metadata.example": ["169.254.169.254"],
            "public.example": ["93.184.216.34"],
          },
          post: (input) => {
            calls.push(input);

            return Effect.succeed({
              body: JSON.stringify({
                choices: [{ message: { content: "OK" } }],
                model: "llama3.2",
              }),
              status: 200,
            });
          },
        });

        const ok = yield* Effect.gen(function* callOllama() {
          const client = yield* AiWritingClient;

          return yield* client.testConnection({
            apiKey: Redacted.make("ollama"),
            baseUrl: "http://127.0.0.1:11434/v1",
            model: "llama3.2",
            provider: "openai-compatible",
          });
        }).pipe(Effect.provide(layer));

        assert.strictEqual(ok.model, "llama3.2");
        assert.strictEqual(calls[0]?.protocol, "http:");
        assert.strictEqual(calls[0]?.checkedIp, "127.0.0.1");
        assert.strictEqual(calls[0]?.port, 11_434);

        const publicHttpErr = yield* Effect.gen(function* checkPublicHttp() {
          const client = yield* AiWritingClient;

          return yield* client
            .validateEndpoint("openai-compatible", "http://public.example/v1")
            .pipe(Effect.flip);
        }).pipe(Effect.provide(layer));

        assert.strictEqual(publicHttpErr._tag, "AiWritingUrlBlocked");

        const metadataErr = yield* Effect.gen(function* checkMetadata() {
          const client = yield* AiWritingClient;

          return yield* client
            .validateEndpoint("openai-compatible", "http://metadata.example/v1")
            .pipe(Effect.flip);
        }).pipe(Effect.provide(layer));

        assert.strictEqual(metadataErr._tag, "AiWritingUrlBlocked");
      })
  );

  it.effect(
    "refuses redirects, maps 401/403 to InvalidIntegrationApiKey, and handles oversized/timeout/malformed responses without leaking secrets",
    () =>
      Effect.gen(function* testErrors() {
        const dummyKey = "test-openai-key-000000000000";

        const runWithPost = (post: PinnedAiPost) =>
          Effect.gen(function* callOnce() {
            const client = yield* AiWritingClient;

            return yield* client
              .complete({
                apiKey: Redacted.make(dummyKey),
                baseUrl: null,
                model: "gpt-4.1-mini",
                provider: "openai",
                schemaName: "MailquiltRewriteText",
                systemPrompt: "System",
                task: "rewrite-text",
                userPrompt: "User",
              })
              .pipe(Effect.flip);
          }).pipe(
            Effect.provide(
              makeTestLayer({
                blockPrivateNetworks: true,
                dnsRecords: { "api.openai.com": ["93.184.216.34"] },
                post,
              })
            )
          );

        const redirectErr = yield* runWithPost(() =>
          Effect.succeed({ body: "", status: 302 })
        );

        assert.strictEqual(redirectErr._tag, "AiWritingUnavailable");
        assert.include(redirectErr.detail, "redirect");
        assert.notInclude(redirectErr.detail, dummyKey);

        const authErr = yield* runWithPost(() =>
          Effect.succeed({
            body: `{"error":{"message":"Incorrect API key provided: ${dummyKey}"}}`,
            status: 401,
          })
        );

        assert.strictEqual(authErr._tag, "InvalidIntegrationApiKey");
        assert.notInclude(authErr.detail, dummyKey);

        const emptyContentErr = yield* runWithPost(() =>
          Effect.succeed({
            body: JSON.stringify({ choices: [{ message: {} }] }),
            status: 200,
          })
        );

        assert.strictEqual(emptyContentErr._tag, "AiWritingUnavailable");
        assert.include(emptyContentErr.detail, "empty completion");

        const notFoundErr = yield* runWithPost(() =>
          Effect.succeed({ body: "not found", status: 404 })
        );

        assert.strictEqual(notFoundErr._tag, "AiWritingUnavailable");
        assert.include(notFoundErr.detail, "gpt-4.1-mini");

        const rateLimitedErr = yield* runWithPost(() =>
          Effect.succeed({ body: "rate limited", status: 429 })
        );

        assert.strictEqual(rateLimitedErr._tag, "AiWritingUnavailable");
        assert.include(rateLimitedErr.detail, "429");

        const badJsonErr = yield* runWithPost(() =>
          Effect.succeed({ body: "<html>bad gateway</html>", status: 200 })
        );

        assert.strictEqual(badJsonErr._tag, "AiWritingUnavailable");

        const tooLargeErr = yield* runWithPost(() =>
          Effect.fail({ kind: "response-too-large" })
        );

        assert.strictEqual(tooLargeErr._tag, "AiWritingUnavailable");
        assert.include(tooLargeErr.detail, "512 KiB");

        const timeoutErr = yield* runWithPost(() =>
          Effect.fail({ kind: "timeout" })
        );

        assert.strictEqual(timeoutErr._tag, "AiWritingUnavailable");
        assert.include(timeoutErr.detail, "timed out");
      })
  );

  it.effect(
    "decodes OpenAI-compatible and Anthropic 200 OK responses containing null optional fields",
    () =>
      Effect.gen(function* testNullableResponseFields() {
        const openAiLayer = makeTestLayer({
          blockPrivateNetworks: true,
          dnsRecords: { "vllm.example": ["93.184.216.40"] },
          post: () =>
            Effect.succeed({
              body: JSON.stringify({
                choices: [
                  {
                    message: {
                      content: [
                        { text: null, type: null },
                        { text: "Hello from vLLM", type: "text" },
                      ],
                    },
                  },
                ],
                model: null,
                usage: null,
              }),
              status: 200,
            }),
        });

        const openAiResult = yield* Effect.gen(function* callVllm() {
          const client = yield* AiWritingClient;

          return yield* client.complete({
            apiKey: Redacted.make("test-vllm-key-0000"),
            baseUrl: "https://vllm.example/v1",
            model: "local-llama",
            provider: "openai-compatible",
            schemaName: "MailquiltRewriteText",
            systemPrompt: "System",
            task: "rewrite-text",
            userPrompt: "User",
          });
        }).pipe(Effect.provide(openAiLayer));

        assert.strictEqual(openAiResult.text, "Hello from vLLM");
        assert.strictEqual(openAiResult.model, "local-llama");
        assert.isUndefined(openAiResult.usage);

        const openAiPartialUsageLayer = makeTestLayer({
          blockPrivateNetworks: true,
          dnsRecords: { "vllm.example": ["93.184.216.40"] },
          post: () =>
            Effect.succeed({
              body: JSON.stringify({
                choices: [{ message: { content: "Partial usage" } }],
                model: "local-llama-2",
                usage: {
                  completion_tokens: null,
                  prompt_tokens: 42,
                },
              }),
              status: 200,
            }),
        });

        const partialUsageResult = yield* Effect.gen(function* callPartial() {
          const client = yield* AiWritingClient;

          return yield* client.complete({
            apiKey: Redacted.make("test-vllm-key-0000"),
            baseUrl: "https://vllm.example/v1",
            model: "local-llama",
            provider: "openai-compatible",
            schemaName: "MailquiltRewriteText",
            systemPrompt: "System",
            task: "rewrite-text",
            userPrompt: "User",
          });
        }).pipe(Effect.provide(openAiPartialUsageLayer));

        assert.strictEqual(partialUsageResult.model, "local-llama-2");
        assert.deepStrictEqual(partialUsageResult.usage, { inputTokens: 42 });

        const anthropicLayer = makeTestLayer({
          blockPrivateNetworks: true,
          dnsRecords: { "api.anthropic.com": ["93.184.216.35"] },
          post: () =>
            Effect.succeed({
              body: JSON.stringify({
                content: [
                  { text: null, type: "thinking" },
                  { text: "Hello from Anthropic", type: "text" },
                ],
                model: null,
                usage: null,
              }),
              status: 200,
            }),
        });

        const anthropicResult = yield* Effect.gen(function* callAnt() {
          const client = yield* AiWritingClient;

          return yield* client.complete({
            apiKey: Redacted.make("test-ant-key-0000"),
            baseUrl: null,
            model: "claude-sonnet-4-20250514",
            provider: "anthropic",
            schemaName: "MailquiltRewriteText",
            systemPrompt: "System",
            task: "rewrite-text",
            userPrompt: "User",
          });
        }).pipe(Effect.provide(anthropicLayer));

        assert.strictEqual(anthropicResult.text, "Hello from Anthropic");
        assert.strictEqual(anthropicResult.model, "claude-sonnet-4-20250514");
        assert.isUndefined(anthropicResult.usage);
      })
  );

  it.effect(
    "nodePinnedAiPost refuses 302 redirects, short-circuits oversized non-2xx error bodies, and aborts oversized 200 responses over live loopback HTTP",
    () =>
      Effect.gen(function* testNodePinnedTransport() {
        const server = http.createServer((req, res) => {
          if (req.url === "/redirect") {
            res.writeHead(302, { location: "https://evil.example/steal" });
            res.end();

            return;
          }

          if (req.url === "/oversized-401") {
            res.writeHead(401, { "content-type": "application/json" });
            res.end("e".repeat(4096));

            return;
          }

          if (req.url === "/oversized") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end("x".repeat(4096));

            return;
          }

          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              choices: [{ message: { content: "OK" } }],
              model: "local-test",
            })
          );
        });

        server.listen(0, "127.0.0.1");
        yield* Effect.promise(() => once(server, "listening"));

        const address = server.address();

        if (address === null || Predicate.isString(address)) {
          server.close();

          throw new Error("Expected numeric loopback address");
        }

        try {
          const redirectResp = yield* nodePinnedAiPost({
            body: "{}",
            checkedIp: "127.0.0.1",
            family: 4,
            headers: { authorization: "Bearer test-key-aaaa" },
            hostname: "127.0.0.1",
            maxResponseBytes: 1024,
            path: "/redirect",
            port: address.port,
            protocol: "http:",
            timeoutMs: 5000,
          });

          assert.strictEqual(redirectResp.status, 302);
          assert.strictEqual(redirectResp.body, "");

          const oversized401Resp = yield* nodePinnedAiPost({
            body: "{}",
            checkedIp: "127.0.0.1",
            family: 4,
            headers: { authorization: "Bearer test-key-aaaa" },
            hostname: "127.0.0.1",
            maxResponseBytes: 512,
            path: "/oversized-401",
            port: address.port,
            protocol: "http:",
            timeoutMs: 5000,
          });

          assert.strictEqual(oversized401Resp.status, 401);
          assert.strictEqual(oversized401Resp.body, "");

          const oversizedErr = yield* nodePinnedAiPost({
            body: "{}",
            checkedIp: "127.0.0.1",
            family: 4,
            headers: {},
            hostname: "127.0.0.1",
            maxResponseBytes: 512,
            path: "/oversized",
            port: address.port,
            protocol: "http:",
            timeoutMs: 5000,
          }).pipe(Effect.flip);

          assert.strictEqual(oversizedErr.kind, "response-too-large");

          const okResp = yield* nodePinnedAiPost({
            body: "{}",
            checkedIp: "127.0.0.1",
            family: 4,
            headers: {},
            hostname: "127.0.0.1",
            maxResponseBytes: 4096,
            path: "/v1/chat/completions",
            port: address.port,
            protocol: "http:",
            timeoutMs: 5000,
          });

          assert.strictEqual(okResp.status, 200);
          assert.include(okResp.body, "local-test");
        } finally {
          server.close();
        }
      })
  );
});
