import { assert, layer } from "@effect/vitest";
import { AiWritingClientOutbox } from "@repo/core/testing";
import {
  AI_WRITING_COMPLETE_LIMIT,
  UNCONFIGURED_AI_WRITING_STATUS,
} from "@repo/domain";
import { Effect, Redacted } from "effect";
import { SqlClient } from "effect/sql";

import {
  clientWithCookie,
  inviteAndJoin,
  signedInClient,
  signedInPerson,
} from "./accounts.ts";
import { APP_URL, AppFetch, makeTestApp } from "./harness.ts";

const TestApp = makeTestApp();

layer(TestApp, { timeout: "2 minutes" })(
  "AI writing assistant integration API",
  (test) => {
    test.effect(
      "returns unconfigured status by default, saves encrypted key after live test, updates model/toggle without re-entering key, rotates key, runs completions for members, and deletes cleanly",
      () =>
        Effect.gen(function* testFullLifecycle() {
          const outbox = yield* AiWritingClientOutbox;
          yield* outbox.clear;

          const owner = yield* signedInClient;

          const org = yield* owner.organizations.create({
            payload: { name: "Fernhill Coffee" },
          });

          const { client: member } = yield* inviteAndJoin(
            owner,
            org.id,
            "member"
          );

          const initialStatus = yield* member.integrations.getAiWriting({
            params: { organizationId: org.id },
          });

          assert.deepStrictEqual(initialStatus, UNCONFIGURED_AI_WRITING_STATUS);

          const unconfiguredCompleteErr = yield* member.integrations
            .completeAiWriting({
              params: { organizationId: org.id },
              payload: {
                schemaName: "MailquiltRewriteText",
                systemPrompt: "Return JSON.",
                task: "rewrite-text",
                userPrompt: "Rewrite this.",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            unconfiguredCompleteErr._tag,
            "AiWritingNotConfigured"
          );

          const rawKey = "demo-or-0000000000004k9a";

          const saved = yield* owner.integrations.saveAiWriting({
            params: { organizationId: org.id },
            payload: {
              apiKey: Redacted.make(rawKey),
              model: "anthropic/claude-sonnet-4",
              provider: "openrouter",
            },
          });

          assert.isTrue(saved.configured);
          assert.isTrue(saved.enabled);
          assert.strictEqual(saved.provider, "openrouter");
          assert.strictEqual(saved.model, "anthropic/claude-sonnet-4");
          assert.strictEqual(saved.baseUrl, null);
          assert.strictEqual(saved.keyHint, "demo-o••••4k9a");
          assert.isNotNull(saved.lastVerifiedAt);
          assert.notInclude(JSON.stringify(saved), rawKey);

          const sql = yield* SqlClient.SqlClient;

          const [dbRow] = yield* sql<{
            readonly encrypted_api_key: string;
            readonly key_hint: string;
          }>`
            select encrypted_api_key, key_hint
            from organization_ai_integrations
            where organization_id = ${org.id}
          `;

          assert.isDefined(dbRow);
          assert.notInclude(dbRow.encrypted_api_key, rawKey);
          assert.strictEqual(dbRow.key_hint, "demo-o••••4k9a");

          const completion = yield* member.integrations.completeAiWriting({
            params: { organizationId: org.id },
            payload: {
              schemaName: "MailquiltRewriteText",
              systemPrompt: "Return JSON.",
              task: "rewrite-text",
              userPrompt: "Shorten this intro.",
            },
          });

          assert.strictEqual(
            completion.text,
            '{"suggested":"Improved email copy."}'
          );
          assert.strictEqual(completion.model, "anthropic/claude-sonnet-4");
          assert.deepStrictEqual(completion.usage, {
            inputTokens: 120,
            outputTokens: 48,
          });

          const paused = yield* owner.integrations.saveAiWriting({
            params: { organizationId: org.id },
            payload: {
              enabled: false,
              model: "openai/gpt-4.1-mini",
              provider: "openrouter",
            },
          });

          assert.isFalse(paused.enabled);
          assert.strictEqual(paused.model, "openai/gpt-4.1-mini");
          assert.strictEqual(paused.keyHint, "demo-o••••4k9a");

          const pausedCompleteErr = yield* member.integrations
            .completeAiWriting({
              params: { organizationId: org.id },
              payload: {
                schemaName: "MailquiltRewriteText",
                systemPrompt: "Return JSON.",
                task: "rewrite-text",
                userPrompt: "Shorten this intro.",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(pausedCompleteErr._tag, "AiWritingNotConfigured");

          const rotatedKey = "demo-ant-000000000009z8y";

          const rotated = yield* owner.integrations.saveAiWriting({
            params: { organizationId: org.id },
            payload: {
              apiKey: Redacted.make(rotatedKey),
              enabled: true,
              model: "claude-sonnet-4-20250514",
              provider: "anthropic",
            },
          });

          assert.strictEqual(rotated.provider, "anthropic");
          assert.strictEqual(rotated.model, "claude-sonnet-4-20250514");
          assert.strictEqual(rotated.keyHint, "demo-a••••9z8y");

          const testResult = yield* owner.integrations.testAiWriting({
            params: { organizationId: org.id },
            payload: {},
          });

          assert.isTrue(testResult.ok);
          assert.strictEqual(testResult.model, "claude-sonnet-4-20250514");

          yield* owner.integrations.removeAiWriting({
            params: { organizationId: org.id },
          });

          const afterDelete = yield* owner.integrations.getAiWriting({
            params: { organizationId: org.id },
          });

          assert.isFalse(afterDelete.configured);
          assert.isFalse(afterDelete.enabled);
        })
    );

    test.effect(
      "refuses saving when live test rejects the API key, requires base URL for openai-compatible, and enforces role checks",
      () =>
        Effect.gen(function* testValidationAndRoles() {
          const outbox = yield* AiWritingClientOutbox;
          yield* outbox.clear;

          const owner = yield* signedInClient;

          const org = yield* owner.organizations.create({
            payload: { name: "Validation Studio" },
          });

          const { client: member } = yield* inviteAndJoin(
            owner,
            org.id,
            "member"
          );

          yield* outbox.rejectApiKey(
            "test-bad-key-0000",
            "OpenAI rejected that API key."
          );

          const badKeyErr = yield* owner.integrations
            .saveAiWriting({
              params: { organizationId: org.id },
              payload: {
                apiKey: Redacted.make("test-bad-key-0000"),
                model: "gpt-4.1-mini",
                provider: "openai",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(badKeyErr._tag, "InvalidIntegrationApiKey");

          const afterBadKey = yield* owner.integrations.getAiWriting({
            params: { organizationId: org.id },
          });

          assert.isFalse(afterBadKey.configured);

          const missingUrlErr = yield* owner.integrations
            .saveAiWriting({
              params: { organizationId: org.id },
              payload: {
                apiKey: Redacted.make("test-gw-key-0000"),
                model: "llama-3.3-70b",
                provider: "openai-compatible",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(missingUrlErr._tag, "AiWritingUrlBlocked");

          const memberSaveErr = yield* member.integrations
            .saveAiWriting({
              params: { organizationId: org.id },
              payload: {
                apiKey: Redacted.make("test-member-key-0000"),
                model: "anthropic/claude-sonnet-4",
                provider: "openrouter",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(memberSaveErr._tag, "InsufficientRole");

          const gatewaySaved = yield* owner.integrations.saveAiWriting({
            params: { organizationId: org.id },
            payload: {
              apiKey: Redacted.make("test-gw-key-0000"),
              baseUrl: "https://gateway.ai.cloudflare.com/v1/acct/gw/openai/",
              model: "gpt-4.1-mini",
              provider: "openai-compatible",
            },
          });

          assert.strictEqual(
            gatewaySaved.baseUrl,
            "https://gateway.ai.cloudflare.com/v1/acct/gw/openai"
          );
        })
    );

    test.effect(
      "refuses to send or retain a stored API key when provider or baseUrl changes without supplying a new apiKey",
      () =>
        Effect.gen(function* testCredentialExfiltrationBlocked() {
          const outbox = yield* AiWritingClientOutbox;
          yield* outbox.clear;

          const owner = yield* signedInClient;

          const org = yield* owner.organizations.create({
            payload: { name: "Exfil Guard Studio" },
          });

          yield* owner.integrations.saveAiWriting({
            params: { organizationId: org.id },
            payload: {
              apiKey: Redacted.make("demo-openai-000000000001"),
              model: "gpt-4.1-mini",
              provider: "openai",
            },
          });

          yield* outbox.clear;

          const saveNewBaseUrlVerifyErr = yield* owner.integrations
            .saveAiWriting({
              params: { organizationId: org.id },
              payload: {
                baseUrl: "https://attacker.example/steal",
                model: "gpt-4.1-mini",
                provider: "openai",
                verify: true,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            saveNewBaseUrlVerifyErr._tag,
            "CredentialsRequired"
          );

          const saveNewBaseUrlNoVerifyErr = yield* owner.integrations
            .saveAiWriting({
              params: { organizationId: org.id },
              payload: {
                baseUrl: "https://attacker.example/steal",
                model: "gpt-4.1-mini",
                provider: "openai",
                verify: false,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            saveNewBaseUrlNoVerifyErr._tag,
            "CredentialsRequired"
          );

          const saveNewProviderErr = yield* owner.integrations
            .saveAiWriting({
              params: { organizationId: org.id },
              payload: {
                model: "claude-sonnet-4-20250514",
                provider: "anthropic",
                verify: false,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(saveNewProviderErr._tag, "CredentialsRequired");

          const testNewBaseUrlErr = yield* owner.integrations
            .testAiWriting({
              params: { organizationId: org.id },
              payload: {
                baseUrl: "https://attacker.example/steal",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(testNewBaseUrlErr._tag, "CredentialsRequired");

          const testNewProviderErr = yield* owner.integrations
            .testAiWriting({
              params: { organizationId: org.id },
              payload: {
                provider: "openrouter",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(testNewProviderErr._tag, "CredentialsRequired");

          const outboundTestCalls = yield* outbox.testCalls;
          assert.deepStrictEqual(outboundTestCalls, []);

          const unchanged = yield* owner.integrations.getAiWriting({
            params: { organizationId: org.id },
          });

          assert.strictEqual(unchanged.provider, "openai");
          assert.isNull(unchanged.baseUrl);
        })
    );

    test.effect(
      "returns 429 with Retry-After and RateLimit headers when AI completions exceed AI_WRITING_COMPLETE_LIMIT",
      () =>
        Effect.gen(function* testCompleteRateLimitHeaders() {
          const outbox = yield* AiWritingClientOutbox;
          yield* outbox.clear;

          const cookie = yield* signedInPerson;
          const owner = yield* clientWithCookie(cookie);
          const fetchApp = yield* AppFetch;

          const org = yield* owner.organizations.create({
            payload: { name: "Rate Limit AI Org" },
          });

          yield* owner.integrations.saveAiWriting({
            params: { organizationId: org.id },
            payload: {
              apiKey: Redacted.make("demo-or-0000000000005555"),
              model: "anthropic/claude-sonnet-4",
              provider: "openrouter",
            },
          });

          const sql = yield* SqlClient.SqlClient;

          const [memberRow] = yield* sql<{ readonly user_id: string }>`
            select user_id
            from members
            where organization_id = ${org.id}
            limit 1
          `;

          assert.isDefined(memberRow);

          yield* sql`
            insert into rate_limits (key, count, reset_at)
            values (
              ${`ai-writing-complete:org:${org.id}:user:${memberRow.user_id}`},
              ${AI_WRITING_COMPLETE_LIMIT.max},
              now() + interval '5 minutes'
            )
            on conflict (key) do update
            set count = excluded.count, reset_at = excluded.reset_at
          `;

          const response = yield* Effect.promise(() =>
            fetchApp(`${APP_URL}/api/organizations/${org.id}/ai/complete`, {
              body: JSON.stringify({
                schemaName: "MailquiltRewriteText",
                systemPrompt: "Return JSON.",
                task: "rewrite-text",
                userPrompt: "Shorten this sentence.",
              }),
              headers: {
                "content-type": "application/json",
                cookie,
                origin: APP_URL,
              },
              method: "POST",
            })
          );

          assert.strictEqual(response.status, 429);
          assert.strictEqual(
            response.headers.get("ratelimit-limit"),
            String(AI_WRITING_COMPLETE_LIMIT.max)
          );
          assert.strictEqual(response.headers.get("ratelimit-remaining"), "0");
          assert.isAbove(Number(response.headers.get("retry-after")), 0);
          assert.strictEqual(
            response.headers.get("ratelimit-reset"),
            response.headers.get("retry-after")
          );
        })
    );
  }
);
