import { createHash } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { McpCimdFixtureStore } from "@repo/core/testing";
import type { OrganizationId } from "@repo/domain";
import { Effect, Schema } from "effect";

import {
  ageSessionsForEmail,
  clientWithApiKey,
  clientWithCookie,
  enableTwoFactorFor,
  inviteAndJoin,
  PASSWORD,
  send,
  signedInAccount,
  uniqueIp,
} from "./accounts.ts";
import { APP_URL, AppFetch, TestApp, TRUSTED_IP_HEADER } from "./harness.ts";

const CLIENT_ID = "https://agent.example/oauth/two-factor-client.json";
const REDIRECT_URI = "https://agent.example/callback";
const PKCE_VERIFIER = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

const PKCE_CHALLENGE = createHash("sha256")
  .update(PKCE_VERIFIER, "utf-8")
  .digest("base64url");

const TokenResponseSchema = Schema.Struct({
  access_token: Schema.String,
});

const McpErrorResponseSchema = Schema.Struct({
  error: Schema.String,
  organizationId: Schema.String,
});

const decodeTokenResponse = Schema.decodeUnknownSync(TokenResponseSchema);
const decodeMcpErrorResponse = Schema.decodeUnknownSync(McpErrorResponseSchema);

const registerCimdClient = Effect.gen(function* registerCimd() {
  const store = yield* McpCimdFixtureStore;

  yield* store.register(CLIENT_ID, {
    client_id: CLIENT_ID,
    client_name: "Two-Factor Test Agent",
    client_uri: "https://agent.example",
    redirect_uris: [REDIRECT_URI],
    token_endpoint_auth_method: "none",
  });
});

const issueOAuthAccessToken = (
  client: Effect.Success<ReturnType<typeof clientWithCookie>>,
  organizationId: OrganizationId
) =>
  Effect.gen(function* issueToken() {
    const appFetch = yield* AppFetch;

    const decision = yield* client.mcp.decideAuthorize({
      payload: {
        clientId: CLIENT_ID,
        codeChallenge: PKCE_CHALLENGE,
        codeChallengeMethod: "S256",
        decision: "approve",
        organizationId,
        redirectUri: REDIRECT_URI,
        responseType: "code",
        state: "two-factor-state",
      },
    });

    const code = new URL(decision.redirectTo).searchParams.get("code") ?? "";
    assert.isTrue(code.startsWith("mqa_"));

    const form = new URLSearchParams({
      client_id: CLIENT_ID,
      code,
      code_verifier: PKCE_VERIFIER,
      grant_type: "authorization_code",
      redirect_uri: REDIRECT_URI,
    });

    const tokenRes = yield* Effect.promise(() =>
      appFetch(`${APP_URL}/api/oauth/token`, {
        body: form.toString(),
        headers: { "content-type": "application/x-www-form-urlencoded" },
        method: "POST",
      })
    );

    assert.strictEqual(tokenRes.status, 200);

    return decodeTokenResponse(yield* Effect.promise(() => tokenRes.json()))
      .access_token;
  });

const callMcpInitialize = (token: string) =>
  Effect.gen(function* postMcp() {
    const appFetch = yield* AppFetch;

    const response = yield* Effect.promise(() =>
      appFetch(`${APP_URL}/mcp`, {
        body: JSON.stringify({
          id: 1,
          jsonrpc: "2.0",
          method: "initialize",
          params: {
            capabilities: {},
            clientInfo: { name: "test", version: "1.0.0" },
            protocolVersion: "2025-03-26",
          },
        }),
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        method: "POST",
      })
    );

    const text = yield* Effect.promise(() => response.text());

    return { status: response.status, text };
  });

layer(TestApp, { timeout: "2 minutes" })(
  "organization-required two-factor policy",
  (test) => {
    test.effect(
      "enforces self-lockout guard, step-up guard, non-member secrecy, fail-closed sessions and MCP OAuth, API key and self-leave exemptions, and security events",
      () =>
        Effect.gen(function* verifyOrgTwoFactorEndToEnd() {
          yield* registerCimdClient;

          const ownerAccount = yield* signedInAccount;
          const ownerClient = yield* clientWithCookie(ownerAccount.cookie);

          const org = yield* ownerClient.organizations.create({
            payload: { name: "Fernhill Coffee" },
          });

          const params = { organizationId: org.id };

          const apiKey = yield* ownerClient.apiKeys.create({
            params,
            payload: {
              name: "Worker key",
              scopes: ["lists:read"],
            },
          });

          const outsiderAccount = yield* signedInAccount;

          const outsiderClient = yield* clientWithCookie(
            outsiderAccount.cookie
          );

          const adminMember = yield* inviteAndJoin(
            ownerClient,
            org.id,
            "admin"
          );

          const nonTwoFactorMember = yield* inviteAndJoin(
            ownerClient,
            org.id,
            "member"
          );

          const nonMemberGet = yield* Effect.flip(
            outsiderClient.organizations.getTwoFactorPolicy({ params })
          );

          assert.strictEqual(nonMemberGet._tag, "OrganizationNotFound");

          const selfLockout = yield* Effect.flip(
            ownerClient.organizations.updateTwoFactorPolicy({
              params,
              payload: { requireTwoFactor: true },
            })
          );

          assert.strictEqual(selfLockout._tag, "TwoFactorEnrollmentRequired");

          const enrolledOwner = yield* enableTwoFactorFor(ownerAccount.cookie);
          const enrolledAdmin = yield* enableTwoFactorFor(adminMember.cookie);

          yield* ageSessionsForEmail(ownerAccount.email, 15);

          const staleSignIn = yield* Effect.flip(
            enrolledOwner.client.organizations.updateTwoFactorPolicy({
              params,
              payload: { requireTwoFactor: true },
            })
          );

          assert.strictEqual(staleSignIn._tag, "RecentSignInRequired");

          const enabledPolicy =
            yield* enrolledAdmin.client.organizations.updateTwoFactorPolicy({
              params,
              payload: { requireTwoFactor: true },
            });

          assert.strictEqual(enabledPolicy.requireTwoFactor, true);
          assert.strictEqual(enabledPolicy.enrolledMemberCount, 2);
          assert.strictEqual(enabledPolicy.totalMemberCount, 3);

          const nonMemberAfterEnable = yield* Effect.flip(
            outsiderClient.organizations.getTwoFactorPolicy({ params })
          );

          assert.strictEqual(nonMemberAfterEnable._tag, "OrganizationNotFound");

          const blockedLists = yield* Effect.flip(
            nonTwoFactorMember.client.lists.list({ params })
          );

          assert.strictEqual(
            blockedLists._tag,
            "OrganizationTwoFactorRequired"
          );

          const blockedPolicy = yield* Effect.flip(
            nonTwoFactorMember.client.organizations.getTwoFactorPolicy({
              params,
            })
          );

          assert.strictEqual(
            blockedPolicy._tag,
            "OrganizationTwoFactorRequired"
          );

          const memberOrganizations =
            yield* nonTwoFactorMember.client.organizations.list();

          assert.isTrue(memberOrganizations.some((item) => item.id === org.id));

          const apiKeyClient = yield* clientWithApiKey(apiKey.token);
          const listsViaApiKey = yield* apiKeyClient.lists.list({ params });
          assert.isArray(listsViaApiKey);

          const oauthToken = yield* issueOAuthAccessToken(
            enrolledAdmin.client,
            org.id
          );

          const disabled = yield* send("POST", "/api/auth/two-factor/disable", {
            body: { password: PASSWORD },
            headers: {
              cookie: enrolledAdmin.cookie,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          });

          assert.strictEqual(disabled.status, 200);

          const mcpBlocked = yield* callMcpInitialize(oauthToken);
          assert.strictEqual(mcpBlocked.status, 403);

          const mcpError = decodeMcpErrorResponse(JSON.parse(mcpBlocked.text));
          assert.strictEqual(
            mcpError.error,
            "organization_two_factor_required"
          );
          assert.strictEqual(mcpError.organizationId, org.id);

          const ownerLeaveDenied = yield* Effect.flip(
            enrolledOwner.client.members.leave({ params })
          );

          assert.strictEqual(ownerLeaveDenied._tag, "LastOwnerRequired");

          yield* nonTwoFactorMember.client.members.leave({ params });

          const afterLeave =
            yield* enrolledOwner.client.organizations.getTwoFactorPolicy({
              params,
            });

          assert.strictEqual(afterLeave.totalMemberCount, 2);

          yield* ageSessionsForEmail(ownerAccount.email, 0);

          const disabledPolicy =
            yield* enrolledOwner.client.organizations.updateTwoFactorPolicy({
              params,
              payload: { requireTwoFactor: false },
            });

          assert.strictEqual(disabledPolicy.requireTwoFactor, false);

          const events = yield* enrolledOwner.client.securityEvents.list({
            params,
            query: {},
          });

          const kinds = new Set(events.events.map((event) => event.kind));
          assert.isTrue(kinds.has("organization_two_factor_required_enabled"));
          assert.isTrue(kinds.has("organization_two_factor_required_disabled"));
        })
    );
  }
);
