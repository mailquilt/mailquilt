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
  refresh_token: Schema.String,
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

const issueOAuthAuthorizationCode = (
  client: Effect.Success<ReturnType<typeof clientWithCookie>>,
  organizationId: OrganizationId
) =>
  Effect.gen(function* issueCode() {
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

    return code;
  });

const exchangeOAuthCode = (code: string) =>
  Effect.gen(function* exchangeCode() {
    const appFetch = yield* AppFetch;

    const form = new URLSearchParams({
      client_id: CLIENT_ID,
      code,
      code_verifier: PKCE_VERIFIER,
      grant_type: "authorization_code",
      redirect_uri: REDIRECT_URI,
    });

    return yield* Effect.promise(() =>
      appFetch(`${APP_URL}/api/oauth/token`, {
        body: form.toString(),
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          [TRUSTED_IP_HEADER]: uniqueIp(),
        },
        method: "POST",
      })
    );
  });

const refreshOAuthToken = (refreshToken: string) =>
  Effect.gen(function* rotateToken() {
    const appFetch = yield* AppFetch;

    const form = new URLSearchParams({
      client_id: CLIENT_ID,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });

    return yield* Effect.promise(() =>
      appFetch(`${APP_URL}/api/oauth/token`, {
        body: form.toString(),
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          [TRUSTED_IP_HEADER]: uniqueIp(),
        },
        method: "POST",
      })
    );
  });

const issueOAuthTokens = (
  client: Effect.Success<ReturnType<typeof clientWithCookie>>,
  organizationId: OrganizationId
) =>
  Effect.gen(function* issueTokens() {
    const code = yield* issueOAuthAuthorizationCode(client, organizationId);
    const tokenRes = yield* exchangeOAuthCode(code);

    assert.strictEqual(tokenRes.status, 200);

    return decodeTokenResponse(yield* Effect.promise(() => tokenRes.json()));
  });

const issueOAuthAccessToken = (
  client: Effect.Success<ReturnType<typeof clientWithCookie>>,
  organizationId: OrganizationId
) =>
  issueOAuthTokens(client, organizationId).pipe(
    Effect.map((tokens) => tokens.access_token)
  );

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

    test.effect(
      "prevents sole-owner 2FA lockout on policy enable, owner leave/demotion/removal, and blocks unenrolled MCP OAuth token exchange/rotation and departed-member token resurrection",
      () =>
        Effect.gen(function* verifyTwoFactorHardeningEndToEnd() {
          yield* registerCimdClient;

          const soleOwnerAccount = yield* signedInAccount;

          const soleOwnerClient = yield* clientWithCookie(
            soleOwnerAccount.cookie
          );

          const org = yield* soleOwnerClient.organizations.create({
            payload: { name: "Hardened Bakery" },
          });

          const params = { organizationId: org.id };

          const adminMember = yield* inviteAndJoin(
            soleOwnerClient,
            org.id,
            "admin"
          );

          const enrolledAdmin = yield* enableTwoFactorFor(adminMember.cookie);

          const noEnrolledOwnerErr = yield* Effect.flip(
            enrolledAdmin.client.organizations.updateTwoFactorPolicy({
              params,
              payload: { requireTwoFactor: true },
            })
          );

          assert.strictEqual(
            noEnrolledOwnerErr._tag,
            "TwoFactorEnrollmentRequired"
          );

          const enrolledOwner = yield* enableTwoFactorFor(
            soleOwnerAccount.cookie
          );

          const unenrolledCoOwner = yield* inviteAndJoin(
            enrolledOwner.client,
            org.id,
            "owner"
          );

          const unenrolledMember = yield* inviteAndJoin(
            enrolledOwner.client,
            org.id,
            "member"
          );

          const pendingCodeBeforePolicy = yield* issueOAuthAuthorizationCode(
            unenrolledMember.client,
            org.id
          );

          const prePolicyTokens = yield* issueOAuthTokens(
            unenrolledMember.client,
            org.id
          );

          yield* enrolledAdmin.client.organizations.updateTwoFactorPolicy({
            params,
            payload: { requireTwoFactor: true },
          });

          const codeExchangeBlocked = yield* exchangeOAuthCode(
            pendingCodeBeforePolicy
          );

          assert.strictEqual(codeExchangeBlocked.status, 400);

          const grantsBeforeRefresh =
            yield* enrolledOwner.client.mcp.listGrants({ params });

          const memberGrantBefore = grantsBeforeRefresh.find(
            (grant) => grant.userEmail === unenrolledMember.email
          );

          assert.isDefined(memberGrantBefore);

          const refreshBlocked = yield* refreshOAuthToken(
            prePolicyTokens.refresh_token
          );

          assert.strictEqual(refreshBlocked.status, 400);

          const grantsAfterRefresh = yield* enrolledOwner.client.mcp.listGrants(
            { params }
          );

          const memberGrantAfter = grantsAfterRefresh.find(
            (grant) => grant.id === memberGrantBefore?.id
          );

          assert.strictEqual(
            memberGrantAfter?.lastUsedAt,
            memberGrantBefore?.lastUsedAt
          );

          const membersList = yield* enrolledOwner.client.members.list({
            params,
          });

          const enrolledOwnerRow = membersList.find(
            (member) => member.email === soleOwnerAccount.email
          );

          const unenrolledMemberRow = membersList.find(
            (member) => member.email === unenrolledMember.email
          );

          assert.isDefined(enrolledOwnerRow);
          assert.isDefined(unenrolledMemberRow);

          const lastEnrolledOwnerLeaveErr = yield* Effect.flip(
            enrolledOwner.client.members.leave({ params })
          );

          assert.strictEqual(
            lastEnrolledOwnerLeaveErr._tag,
            "LastOwnerRequired"
          );

          if (enrolledOwnerRow !== undefined) {
            const lastEnrolledOwnerDemoteErr = yield* Effect.flip(
              enrolledOwner.client.members.updateRole({
                params: { ...params, memberId: enrolledOwnerRow.id },
                payload: { role: "admin" },
              })
            );

            assert.strictEqual(
              lastEnrolledOwnerDemoteErr._tag,
              "LastOwnerRequired"
            );

            const lastEnrolledOwnerRemoveErr = yield* Effect.flip(
              enrolledOwner.client.members.remove({
                params: { ...params, memberId: enrolledOwnerRow.id },
              })
            );

            assert.strictEqual(
              lastEnrolledOwnerRemoveErr._tag,
              "LastOwnerRequired"
            );
          }

          yield* unenrolledCoOwner.client.members.leave({ params });

          if (unenrolledMemberRow !== undefined) {
            yield* enrolledOwner.client.members.remove({
              params: { ...params, memberId: unenrolledMemberRow.id },
            });
          }

          const grantsAfterRemove = yield* enrolledOwner.client.mcp.listGrants({
            params,
          });

          const revokedMemberGrant = grantsAfterRemove.find(
            (grant) => grant.id === memberGrantBefore?.id
          );

          assert.isDefined(revokedMemberGrant);
          assert.isNotNull(revokedMemberGrant?.revokedAt);

          const departedEnrolledAdmin = yield* issueOAuthTokens(
            enrolledAdmin.client,
            org.id
          );

          const departedAdminPendingCode = yield* issueOAuthAuthorizationCode(
            enrolledAdmin.client,
            org.id
          );

          yield* enrolledAdmin.client.members.leave({ params });

          const grantsAfterAdminLeave =
            yield* enrolledOwner.client.mcp.listGrants({ params });

          const adminGrants = grantsAfterAdminLeave.filter(
            (grant) => grant.userEmail === adminMember.email
          );

          assert.isAbove(adminGrants.length, 0);
          assert.isTrue(adminGrants.every((grant) => grant.revokedAt !== null));

          const reinvited = yield* enrolledOwner.client.invitations.create({
            params,
            payload: { email: adminMember.email, role: "admin" },
          });

          yield* enrolledAdmin.client.invitations.acceptPending({
            params: { invitationId: reinvited.id },
          });

          const resurrectedMcp = yield* callMcpInitialize(
            departedEnrolledAdmin.access_token
          );

          assert.strictEqual(resurrectedMcp.status, 401);

          const resurrectedRefresh = yield* refreshOAuthToken(
            departedEnrolledAdmin.refresh_token
          );

          assert.strictEqual(resurrectedRefresh.status, 400);

          const resurrectedCode = yield* exchangeOAuthCode(
            departedAdminPendingCode
          );

          assert.strictEqual(resurrectedCode.status, 400);
        })
    );
  }
);
