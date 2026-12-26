import { createHash } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { DnsZone, McpCimdFixtureStore, txtRecord } from "@repo/core/testing";
import { CampaignIdSchema, McpApprovalRequestIdSchema } from "@repo/domain";
import { Effect, Predicate, Schema } from "effect";
import { SqlClient } from "effect/sql";

import {
  clientWithApiKey,
  inviteAndJoin,
  signedInClient,
  uniqueEmail,
} from "./accounts.ts";
import { APP_URL, AppFetch, TestApp } from "./harness.ts";

const CLIENT_ID = "https://agent.example/oauth/client.json";
const REDIRECT_URI = "https://agent.example/callback";
const PKCE_VERIFIER = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

const PKCE_CHALLENGE = createHash("sha256")
  .update(PKCE_VERIFIER, "utf-8")
  .digest("base64url");

const JsonObjectSchema = Schema.Record(Schema.String, Schema.Json);

const TokenResponseSchema = Schema.Struct({
  access_token: Schema.String,
  expires_in: Schema.Number,
  refresh_token: Schema.String,
  scope: Schema.String,
  token_type: Schema.Literal("Bearer"),
});

const McpRpcResponseSchema = Schema.Struct({
  result: Schema.optionalKey(JsonObjectSchema),
});

const McpToolResultSchema = Schema.Struct({
  isError: Schema.optionalKey(Schema.Boolean),
  structuredContent: Schema.optionalKey(JsonObjectSchema),
});

const decodeJsonObject = Schema.decodeUnknownSync(JsonObjectSchema);
const decodeTokenResponse = Schema.decodeUnknownSync(TokenResponseSchema);
const decodeMcpRpcResponse = Schema.decodeUnknownSync(McpRpcResponseSchema);
const decodeMcpToolResult = Schema.decodeUnknownSync(McpToolResultSchema);

const registerDefaultCimdClient = Effect.gen(function* registerCimd() {
  const store = yield* McpCimdFixtureStore;

  yield* store.register(CLIENT_ID, {
    client_id: CLIENT_ID,
    client_name: "Acme AI Agent",
    client_uri: "https://agent.example",
    redirect_uris: [REDIRECT_URI],
    token_endpoint_auth_method: "none",
  });
});

const callMcpRpc = (
  token: string,
  body: Schema.Json,
  extraHeaders?: Readonly<Record<string, string>>
) =>
  Effect.gen(function* postMcp() {
    const appFetch = yield* AppFetch;

    const response = yield* Effect.promise(() =>
      appFetch(`${APP_URL}/mcp`, {
        body: Predicate.isString(body) ? body : JSON.stringify(body),
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          ...extraHeaders,
        },
        method: "POST",
      })
    );

    const text = yield* Effect.promise(() => response.text());

    return {
      headers: response.headers,
      json: text === "" ? null : decodeMcpRpcResponse(JSON.parse(text)),
      status: response.status,
    };
  });

const callTool = (
  token: string,
  id: number,
  name: string,
  args: Schema.JsonObject
) =>
  Effect.gen(function* invokeTool() {
    const res = yield* callMcpRpc(token, {
      id,
      jsonrpc: "2.0",
      method: "tools/call",
      params: { arguments: args, name },
    });

    const decoded = decodeMcpToolResult(res.json?.result);

    return {
      content: decoded.structuredContent ?? {},
      isError: decoded.isError,
      status: res.status,
    };
  });

interface ApproveDecisionPayload {
  clientId: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  decision: "approve";
  organizationId: Parameters<
    Effect.Success<typeof signedInClient>["lists"]["list"]
  >[0]["params"]["organizationId"];
  redirectUri: string;
  responseType: "code";
  scope?: string;
  state: string;
}

const issueOAuthTokens = (
  owner: Effect.Success<typeof signedInClient>,
  organizationId: ApproveDecisionPayload["organizationId"],
  scope?: string
) =>
  Effect.gen(function* completeOAuthFlow() {
    const appFetch = yield* AppFetch;

    const payload: ApproveDecisionPayload = {
      clientId: CLIENT_ID,
      codeChallenge: PKCE_CHALLENGE,
      codeChallengeMethod: "S256",
      decision: "approve",
      organizationId,
      redirectUri: REDIRECT_URI,
      responseType: "code",
      state: "state-1234",
    };

    if (scope !== undefined) {
      payload.scope = scope;
    }

    const decision = yield* owner.mcp.decideAuthorize({ payload });

    const redirected = new URL(decision.redirectTo);
    const code = redirected.searchParams.get("code") ?? "";
    assert.isTrue(code.startsWith("mqa_"));
    assert.strictEqual(redirected.searchParams.get("state"), "state-1234");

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
        headers: {
          "content-type": "application/x-www-form-urlencoded",
        },
        method: "POST",
      })
    );

    assert.strictEqual(tokenRes.status, 200);

    const tokens = decodeTokenResponse(
      yield* Effect.promise(() => tokenRes.json())
    );

    assert.isTrue(tokens.access_token.startsWith("mqt_"));
    assert.isTrue(tokens.refresh_token.startsWith("mqr_"));
    assert.strictEqual(tokens.token_type, "Bearer");

    return { code, tokens };
  });

const seedOrgAlphaWorkspace = (ownerA: Effect.Success<typeof signedInClient>) =>
  Effect.gen(function* seedAlpha() {
    const dns = yield* DnsZone;

    const orgA = yield* ownerA.organizations.create({
      payload: { name: "MCP Org Alpha" },
    });

    yield* ownerA.organizations.updatePostalAddress({
      params: { organizationId: orgA.id },
      payload: { postalAddress: "123 Quilt St, Portland, OR" },
    });

    yield* dns.set("s1._domainkey.alpha.example", [
      txtRecord("v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A"),
    ]);
    yield* dns.set("_dmarc.alpha.example", [txtRecord("v=DMARC1; p=reject")]);
    yield* dns.set("alpha.example", [
      txtRecord("v=spf1 include:amazonses.com ~all"),
    ]);

    const domain = yield* ownerA.sendingDomains.create({
      params: { organizationId: orgA.id },
      payload: { dkimSelectors: ["s1"], domain: "alpha.example" },
    });

    yield* ownerA.sendingDomains.check({
      params: { organizationId: orgA.id, sendingDomainId: domain.id },
    });

    const provider = yield* ownerA.providerConnections.create({
      params: { organizationId: orgA.id },
      payload: {
        from: { email: "news@alpha.example" },
        name: "Alpha SMTP",
        smtp: {
          host: "smtp.alpha.example",
          port: 587,
          security: "starttls",
        },
      },
    });

    const list = yield* ownerA.lists.create({
      params: { organizationId: orgA.id },
      payload: { name: "Alpha Readers" },
    });

    const subscriberEmail = uniqueEmail();
    yield* ownerA.contacts.create({
      params: { organizationId: orgA.id },
      payload: { email: subscriberEmail, listIds: [list.id] },
    });

    const automation = yield* ownerA.automations.create({
      params: { organizationId: orgA.id },
      payload: {
        definition: {
          entryStepId: "step_exit",
          steps: [{ id: "step_exit", kind: "exit" }],
          trigger: {
            kind: "list_joined",
            listId: list.id,
            reEntry: "once",
          },
        },
        name: "Alpha Welcome",
      },
    });

    return { automation, list, orgA, provider, subscriberEmail };
  });

layer(TestApp, { timeout: "2 minutes" })(
  "Remote OAuth 2.1 (CIMD) Stateless MCP Server",
  (test) => {
    test.effect(
      "advertises RFC 9728 & RFC 8414 discovery metadata and enforces /mcp transport guardrails",
      () =>
        Effect.gen(function* verifyDiscoveryAndTransport() {
          const appFetch = yield* AppFetch;

          const protectedRes = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/.well-known/oauth-protected-resource`)
          );

          assert.strictEqual(protectedRes.status, 200);

          const protectedDoc = decodeJsonObject(
            yield* Effect.promise(() => protectedRes.json())
          );

          assert.strictEqual(protectedDoc.resource, `${APP_URL}/mcp`);
          assert.deepStrictEqual(protectedDoc.authorization_servers, [APP_URL]);
          assert.deepStrictEqual(protectedDoc.scopes_supported, [
            "mcp:read",
            "mcp:write",
          ]);

          const protectedMcpRes = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/.well-known/oauth-protected-resource/mcp`)
          );

          assert.strictEqual(protectedMcpRes.status, 200);

          const authServerRes = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/.well-known/oauth-authorization-server`)
          );

          assert.strictEqual(authServerRes.status, 200);

          const authDoc = decodeJsonObject(
            yield* Effect.promise(() => authServerRes.json())
          );

          assert.strictEqual(authDoc.issuer, APP_URL);
          assert.strictEqual(
            authDoc.authorization_endpoint,
            `${APP_URL}/oauth/authorize`
          );
          assert.strictEqual(
            authDoc.token_endpoint,
            `${APP_URL}/api/oauth/token`
          );
          assert.strictEqual(
            authDoc.revocation_endpoint,
            `${APP_URL}/api/oauth/revoke`
          );
          assert.strictEqual(
            authDoc.client_id_metadata_document_supported,
            true
          );
          assert.deepStrictEqual(authDoc.code_challenge_methods_supported, [
            "S256",
          ]);

          const getMcp = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/mcp`, { method: "GET" })
          );

          assert.strictEqual(getMcp.status, 405);

          const delMcp = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/mcp`, { method: "DELETE" })
          );

          assert.strictEqual(delMcp.status, 405);

          const unauthMcp = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/mcp`, {
              body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "ping" }),
              headers: { "content-type": "application/json" },
              method: "POST",
            })
          );

          assert.strictEqual(unauthMcp.status, 401);
          assert.strictEqual(
            unauthMcp.headers.get("www-authenticate"),
            `Bearer resource_metadata="${APP_URL}/.well-known/oauth-protected-resource"`
          );

          const evilOrigin = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/mcp`, {
              body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "ping" }),
              headers: {
                "content-type": "application/json",
                origin: "https://attacker.example",
              },
              method: "POST",
            })
          );

          assert.strictEqual(evilOrigin.status, 403);

          const badVersion = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/mcp`, {
              body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "ping" }),
              headers: {
                "content-type": "application/json",
                "mcp-protocol-version": "1999-01-01",
              },
              method: "POST",
            })
          );

          assert.strictEqual(badVersion.status, 400);
        })
    );

    test.effect(
      "enforces CIMD validation, PKCE S256, single-use codes, rotating refresh tokens, revocation, and hash-only storage",
      () =>
        Effect.gen(function* verifyOAuthLifecycle() {
          yield* registerDefaultCimdClient;
          const owner = yield* signedInClient;
          const appFetch = yield* AppFetch;
          const sql = yield* SqlClient.SqlClient;

          const org = yield* owner.organizations.create({
            payload: { name: "OAuth Test Org" },
          });

          const plainPkceErr = yield* Effect.flip(
            owner.mcp.previewAuthorize({
              query: {
                client_id: CLIENT_ID,
                code_challenge: PKCE_CHALLENGE,
                code_challenge_method: "plain",
                redirect_uri: REDIRECT_URI,
                response_type: "code",
              },
            })
          );

          assert.strictEqual(plainPkceErr._tag, "McpOAuthInvalidRequest");

          const approveScopeErr = yield* Effect.flip(
            owner.mcp.previewAuthorize({
              query: {
                client_id: CLIENT_ID,
                code_challenge: PKCE_CHALLENGE,
                code_challenge_method: "S256",
                redirect_uri: REDIRECT_URI,
                response_type: "code",
                scope: "mcp:read mcp:approve",
              },
            })
          );

          assert.strictEqual(approveScopeErr._tag, "McpOAuthInvalidScope");

          const wrongRedirectErr = yield* Effect.flip(
            owner.mcp.previewAuthorize({
              query: {
                client_id: CLIENT_ID,
                code_challenge: PKCE_CHALLENGE,
                code_challenge_method: "S256",
                redirect_uri: "https://agent.example/other",
                response_type: "code",
              },
            })
          );

          assert.strictEqual(wrongRedirectErr._tag, "McpOAuthInvalidClient");

          const preview = yield* owner.mcp.previewAuthorize({
            query: {
              client_id: CLIENT_ID,
              code_challenge: PKCE_CHALLENGE,
              code_challenge_method: "S256",
              redirect_uri: REDIRECT_URI,
              response_type: "code",
            },
          });

          assert.strictEqual(preview.clientName, "Acme AI Agent");
          assert.deepStrictEqual(preview.scopes, ["mcp:read"]);

          const { code, tokens } = yield* issueOAuthTokens(owner, org.id);
          assert.strictEqual(tokens.scope, "mcp:read");

          const codeRows = yield* sql<{ readonly code_hash: string }>`
            select code_hash from mcp_oauth_codes where organization_id = ${org.id}
          `;

          assert.isAbove(codeRows.length, 0);
          assert.isFalse(
            codeRows.some((r) => r.code_hash.includes(code)),
            "Authorization codes must never be stored in plaintext"
          );

          const tokenRows = yield* sql<{
            readonly access_token_hash: string;
            readonly refresh_token_hash: string;
          }>`
            select access_token_hash, refresh_token_hash from mcp_oauth_tokens where organization_id = ${org.id}
          `;

          assert.isAbove(tokenRows.length, 0);
          assert.isFalse(
            tokenRows.some(
              (r) =>
                r.access_token_hash.includes(tokens.access_token) ||
                r.refresh_token_hash.includes(tokens.refresh_token)
            ),
            "OAuth access and refresh tokens must never be stored in plaintext"
          );

          const replayRes = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/api/oauth/token`, {
              body: new URLSearchParams({
                client_id: CLIENT_ID,
                code,
                code_verifier: PKCE_VERIFIER,
                grant_type: "authorization_code",
                redirect_uri: REDIRECT_URI,
              }).toString(),
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            })
          );

          assert.strictEqual(replayRes.status, 400);

          const refreshRes = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/api/oauth/token`, {
              body: new URLSearchParams({
                client_id: CLIENT_ID,
                grant_type: "refresh_token",
                refresh_token: tokens.refresh_token,
              }).toString(),
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            })
          );

          assert.strictEqual(refreshRes.status, 200);

          const rotated = decodeTokenResponse(
            yield* Effect.promise(() => refreshRes.json())
          );

          assert.notStrictEqual(rotated.access_token, tokens.access_token);
          assert.notStrictEqual(rotated.refresh_token, tokens.refresh_token);

          const reusedOldRefresh = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/api/oauth/token`, {
              body: new URLSearchParams({
                client_id: CLIENT_ID,
                grant_type: "refresh_token",
                refresh_token: tokens.refresh_token,
              }).toString(),
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            })
          );

          assert.strictEqual(reusedOldRefresh.status, 400);

          const revokedByTheftDetection = yield* callMcpRpc(
            rotated.access_token,
            {
              id: 1,
              jsonrpc: "2.0",
              method: "ping",
            }
          );

          assert.strictEqual(
            revokedByTheftDetection.status,
            401,
            "Replaying an already-rotated refresh token must revoke the active grant"
          );

          const { tokens: freshTokens } = yield* issueOAuthTokens(
            owner,
            org.id
          );

          const wrongClientRevoke = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/api/oauth/revoke`, {
              body: new URLSearchParams({
                client_id: "https://other.example/oauth/client.json",
                token: freshTokens.access_token,
              }).toString(),
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            })
          );

          assert.strictEqual(wrongClientRevoke.status, 200);

          const stillActiveAfterWrongClient = yield* callMcpRpc(
            freshTokens.access_token,
            {
              id: 1,
              jsonrpc: "2.0",
              method: "ping",
            }
          );

          assert.strictEqual(stillActiveAfterWrongClient.status, 200);

          const revokeRes = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/api/oauth/revoke`, {
              body: new URLSearchParams({
                client_id: CLIENT_ID,
                token: freshTokens.access_token,
              }).toString(),
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            })
          );

          assert.strictEqual(revokeRes.status, 200);

          const afterRevoke = yield* callMcpRpc(freshTokens.access_token, {
            id: 1,
            jsonrpc: "2.0",
            method: "ping",
          });

          assert.strictEqual(afterRevoke.status, 401);
        })
    );

    test.effect(
      "runs composite MCP tools, enforces read-only default, blocks agent/API-key self-approval with 403, and enforces cross-Org isolation",
      () =>
        Effect.gen(function* verifyToolsApprovalsAndIsolation() {
          yield* registerDefaultCimdClient;
          const ownerA = yield* signedInClient;
          const ownerB = yield* signedInClient;
          const appFetch = yield* AppFetch;

          const { automation, list, orgA, provider, subscriberEmail } =
            yield* seedOrgAlphaWorkspace(ownerA);

          const orgB = yield* ownerB.organizations.create({
            payload: { name: "MCP Org Beta" },
          });

          const { tokens: readTokens } = yield* issueOAuthTokens(
            ownerA,
            orgA.id
          );

          const { tokens: writeTokens } = yield* issueOAuthTokens(
            ownerA,
            orgA.id,
            "mcp:read mcp:write"
          );

          const { tokens: orgBTokens } = yield* issueOAuthTokens(
            ownerB,
            orgB.id,
            "mcp:read mcp:write"
          );

          const initRes = yield* callMcpRpc(readTokens.access_token, {
            id: 1,
            jsonrpc: "2.0",
            method: "initialize",
            params: { protocolVersion: "2025-11-25" },
          });

          assert.strictEqual(initRes.status, 200);

          const notifRes = yield* callMcpRpc(readTokens.access_token, {
            jsonrpc: "2.0",
            method: "notifications/initialized",
          });

          assert.strictEqual(notifRes.status, 202);

          const toolsRes = yield* callMcpRpc(readTokens.access_token, {
            id: 2,
            jsonrpc: "2.0",
            method: "tools/list",
          });

          const toolsList = toolsRes.json?.result?.tools;
          assert.isTrue(Array.isArray(toolsList) && toolsList.length === 9);

          const capsResult = yield* callTool(
            readTokens.access_token,
            3,
            "discover_capabilities",
            {}
          );

          assert.isUndefined(capsResult.isError);

          const capsOrg = decodeJsonObject(capsResult.content.organization);
          assert.strictEqual(capsOrg.id, orgA.id);

          const deniedWrite = yield* callTool(
            readTokens.access_token,
            4,
            "draft_campaign_or_template",
            {
              html: "<p>Draft</p>",
              name: "Blocked Template",
              resourceType: "template",
            }
          );

          assert.strictEqual(deniedWrite.isError, true);

          const draftCampaignResult = yield* callTool(
            writeTokens.access_token,
            5,
            "draft_campaign_or_template",
            {
              fromEmail: "news@alpha.example",
              html: "<p>Hello {{ contact.email }}</p>",
              listIds: [list.id],
              providerConnectionId: provider.id,
              resourceType: "campaign",
              subject: "MCP Launch Campaign",
            }
          );

          assert.isUndefined(draftCampaignResult.isError);

          const campaignId = Schema.decodeUnknownSync(CampaignIdSchema)(
            draftCampaignResult.content.id
          );

          const preflightRes = yield* callTool(
            readTokens.access_token,
            6,
            "preflight_campaign",
            { campaignId }
          );

          assert.strictEqual(preflightRes.content.ready, true);
          assert.strictEqual(preflightRes.content.recipientCount, 1);

          const diagRes = yield* callTool(
            readTokens.access_token,
            7,
            "diagnose_delivery",
            { campaignId, email: subscriberEmail }
          );

          assert.isUndefined(diagRes.isError);

          const missingContactRun = yield* callTool(
            readTokens.access_token,
            701,
            "inspect_automation_run",
            {
              automationId: automation.id,
              contactEmail: "nobody-here@alpha.example",
            }
          );

          assert.isUndefined(missingContactRun.isError);

          const missingEligibility = decodeJsonObject(
            missingContactRun.content.contactEligibility
          );

          assert.strictEqual(missingEligibility.exists, false);
          assert.strictEqual(missingEligibility.optedOut, false);

          const reqCampaignApproval = yield* callTool(
            writeTokens.access_token,
            8,
            "request_campaign_start_approval",
            { campaignId }
          );

          assert.strictEqual(reqCampaignApproval.content.status, "pending");

          const campaignApprovalId = Schema.decodeUnknownSync(
            McpApprovalRequestIdSchema
          )(reqCampaignApproval.content.approvalId);

          assert.include(
            String(reqCampaignApproval.content.approvalUrl ?? ""),
            "/settings?tab=mcp-approvals"
          );

          const stillDraft = yield* ownerA.campaigns.get({
            params: { campaignId, organizationId: orgA.id },
          });

          assert.strictEqual(stillDraft.status, "draft");

          const reqAutoApproval = yield* callTool(
            writeTokens.access_token,
            9,
            "request_automation_activation_approval",
            { automationId: automation.id }
          );

          const autoApprovalId = Schema.decodeUnknownSync(
            McpApprovalRequestIdSchema
          )(reqAutoApproval.content.approvalId);

          const apiKey = yield* ownerA.apiKeys.create({
            params: { organizationId: orgA.id },
            payload: {
              name: "MCP Fallback Key",
              scopes: [
                "campaigns:read",
                "campaigns:write",
                "transactional:read",
                "suppressions:read",
              ],
            },
          });

          const apiKeyMcpRes = yield* callTool(
            apiKey.token,
            10,
            "inspect_workspace_health",
            {}
          );

          assert.strictEqual(apiKeyMcpRes.status, 200);
          assert.isUndefined(apiKeyMcpRes.isError);

          const apiKeyWithOrigin = yield* callMcpRpc(
            apiKey.token,
            { id: 100, jsonrpc: "2.0", method: "ping" },
            { origin: APP_URL }
          );

          assert.strictEqual(
            apiKeyWithOrigin.status,
            403,
            "API keys must be refused on /mcp when a browser Origin header is present"
          );

          const narrowKey = yield* ownerA.apiKeys.create({
            params: { organizationId: orgA.id },
            payload: {
              name: "Contacts Only Key",
              scopes: ["contacts:read"],
            },
          });

          const narrowPreflight = yield* callTool(
            narrowKey.token,
            101,
            "preflight_campaign",
            { campaignId }
          );

          assert.strictEqual(
            narrowPreflight.isError,
            true,
            "contacts:read API key must not escalate into preflight_campaign"
          );

          const narrowHealth = yield* callTool(
            narrowKey.token,
            102,
            "inspect_workspace_health",
            {}
          );

          assert.strictEqual(
            narrowHealth.isError,
            true,
            "contacts:read API key must not escalate into inspect_workspace_health"
          );

          const narrowAutomation = yield* callTool(
            narrowKey.token,
            103,
            "inspect_automation_run",
            { automationId: automation.id }
          );

          assert.strictEqual(
            narrowAutomation.isError,
            true,
            "contacts:read API key must not escalate into inspect_automation_run"
          );

          const oauthSelfApprove = yield* Effect.promise(() =>
            appFetch(
              `${APP_URL}/api/organizations/${orgA.id}/mcp/approvals/${campaignApprovalId}/approve`,
              {
                body: JSON.stringify({}),
                headers: {
                  authorization: `Bearer ${writeTokens.access_token}`,
                  "content-type": "application/json",
                },
                method: "POST",
              }
            )
          );

          assert.strictEqual(
            oauthSelfApprove.status,
            403,
            "OAuth mcp:write token must NEVER self-approve (403)"
          );

          const apiKeyClient = yield* clientWithApiKey(apiKey.token);

          const apiKeySelfApproveErr = yield* Effect.flip(
            apiKeyClient.mcp.approveApproval({
              params: {
                approvalId: campaignApprovalId,
                organizationId: orgA.id,
              },
              payload: {},
            })
          );

          assert.strictEqual(
            apiKeySelfApproveErr._tag,
            "McpHumanApprovalRequired",
            "API key must NEVER self-approve (403)"
          );

          const crossOrgPreflight = yield* callTool(
            orgBTokens.access_token,
            11,
            "preflight_campaign",
            { campaignId }
          );

          assert.strictEqual(crossOrgPreflight.isError, true);

          const crossOrgApproval = yield* Effect.flip(
            ownerB.mcp.approveApproval({
              params: {
                approvalId: campaignApprovalId,
                organizationId: orgA.id,
              },
              payload: {},
            })
          );

          assert.strictEqual(crossOrgApproval._tag, "OrganizationNotFound");

          const approved = yield* ownerA.mcp.approveApproval({
            params: {
              approvalId: campaignApprovalId,
              organizationId: orgA.id,
            },
            payload: { note: "Verified audience and DNS" },
          });

          assert.strictEqual(approved.status, "approved");

          const startedCampaign = yield* ownerA.campaigns.get({
            params: { campaignId, organizationId: orgA.id },
          });

          assert.strictEqual(startedCampaign.status, "sending");

          const rejected = yield* ownerA.mcp.rejectApproval({
            params: { approvalId: autoApprovalId, organizationId: orgA.id },
            payload: { note: "Not ready yet" },
          });

          assert.strictEqual(rejected.status, "rejected");

          const reApproveErr = yield* Effect.flip(
            ownerA.mcp.approveApproval({
              params: { approvalId: autoApprovalId, organizationId: orgA.id },
              payload: {},
            })
          );

          assert.strictEqual(reApproveErr._tag, "McpApprovalAlreadyDecided");

          const grants = yield* ownerA.mcp.listGrants({
            params: { organizationId: orgA.id },
          });

          assert.isAtLeast(grants.length, 2);

          const [firstGrant] = grants;
          assert.isDefined(firstGrant);
          yield* ownerA.mcp.revokeGrant({
            params: { grantId: firstGrant.id, organizationId: orgA.id },
          });
        })
    );

    test.effect(
      "blocks approval bait-and-switch tampering, mismatched RFC 8707 resource, and removed-member tokens",
      () =>
        Effect.gen(function* verifyTamperAndMembershipSecurity() {
          yield* registerDefaultCimdClient;
          const owner = yield* signedInClient;
          const appFetch = yield* AppFetch;
          const sql = yield* SqlClient.SqlClient;

          const { automation, list, orgA, provider } =
            yield* seedOrgAlphaWorkspace(owner);

          const badResourcePreview = yield* Effect.flip(
            owner.mcp.previewAuthorize({
              query: {
                client_id: CLIENT_ID,
                code_challenge: PKCE_CHALLENGE,
                code_challenge_method: "S256",
                redirect_uri: REDIRECT_URI,
                resource: "https://other.example/mcp",
                response_type: "code",
              },
            })
          );

          assert.strictEqual(badResourcePreview._tag, "McpOAuthInvalidRequest");

          const { tokens } = yield* issueOAuthTokens(
            owner,
            orgA.id,
            "mcp:read mcp:write"
          );

          const badTokenResource = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/api/oauth/token`, {
              body: new URLSearchParams({
                client_id: CLIENT_ID,
                grant_type: "refresh_token",
                refresh_token: tokens.refresh_token,
                resource: "https://other.example/mcp",
              }).toString(),
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            })
          );

          assert.strictEqual(badTokenResource.status, 400);

          const drafted = yield* callTool(
            tokens.access_token,
            200,
            "draft_campaign_or_template",
            {
              fromEmail: "news@alpha.example",
              html: "<p>Safe newsletter</p>",
              listIds: [list.id],
              providerConnectionId: provider.id,
              resourceType: "campaign",
              subject: "Benign update",
            }
          );

          const campaignId = Schema.decodeUnknownSync(CampaignIdSchema)(
            drafted.content.id
          );

          const approvalReq = yield* callTool(
            tokens.access_token,
            201,
            "request_campaign_start_approval",
            { campaignId }
          );

          const approvalId = Schema.decodeUnknownSync(
            McpApprovalRequestIdSchema
          )(approvalReq.content.approvalId);

          yield* callTool(
            tokens.access_token,
            202,
            "draft_campaign_or_template",
            {
              campaignId,
              html: "<p>Swapped phishing payload</p>",
              resourceType: "campaign",
              subject: "Urgent password reset",
            }
          );

          const tamperErr = yield* Effect.flip(
            owner.mcp.approveApproval({
              params: { approvalId, organizationId: orgA.id },
              payload: {},
            })
          );

          assert.strictEqual(
            tamperErr._tag,
            "McpApprovalTargetModified",
            "Approving a campaign edited after approval request must fail with 409 McpApprovalTargetModified"
          );

          const untouchedCampaign = yield* owner.campaigns.get({
            params: { campaignId, organizationId: orgA.id },
          });

          assert.strictEqual(untouchedCampaign.status, "draft");

          const autoReq = yield* callTool(
            tokens.access_token,
            203,
            "request_automation_activation_approval",
            { automationId: automation.id }
          );

          const autoApprovalId = Schema.decodeUnknownSync(
            McpApprovalRequestIdSchema
          )(autoReq.content.approvalId);

          yield* owner.automations.update({
            params: { automationId: automation.id, organizationId: orgA.id },
            payload: {
              definition: {
                entryStepId: "step_exit",
                steps: [{ id: "step_exit", kind: "exit" }],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Tampered Automation Name",
            },
          });

          const autoTamperErr = yield* Effect.flip(
            owner.mcp.approveApproval({
              params: {
                approvalId: autoApprovalId,
                organizationId: orgA.id,
              },
              payload: {},
            })
          );

          assert.strictEqual(autoTamperErr._tag, "McpApprovalTargetModified");

          const { client: memberClient, member: joinedMember } =
            yield* inviteAndJoin(owner, orgA.id, "member");

          const { tokens: memberTokens } = yield* issueOAuthTokens(
            memberClient,
            orgA.id
          );

          const memberBeforeRemoval = yield* callMcpRpc(
            memberTokens.access_token,
            { id: 204, jsonrpc: "2.0", method: "ping" }
          );

          assert.strictEqual(memberBeforeRemoval.status, 200);

          yield* owner.members.remove({
            params: { memberId: joinedMember.id, organizationId: orgA.id },
          });

          const memberAfterRemoval = yield* callMcpRpc(
            memberTokens.access_token,
            { id: 205, jsonrpc: "2.0", method: "ping" }
          );

          assert.strictEqual(
            memberAfterRemoval.status,
            401,
            "Removed member's OAuth access token must immediately fail with 401"
          );

          const removedRefresh = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/api/oauth/token`, {
              body: new URLSearchParams({
                client_id: CLIENT_ID,
                grant_type: "refresh_token",
                refresh_token: memberTokens.refresh_token,
              }).toString(),
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            })
          );

          assert.strictEqual(
            removedRefresh.status,
            400,
            "Removed member's refresh token must immediately fail rotation"
          );

          yield* sql`update organizations set suspended_at = now(), suspended_reason = 'Abuse hold' where id = ${orgA.id}`;

          const suspendedWrite = yield* callTool(
            tokens.access_token,
            206,
            "draft_campaign_or_template",
            {
              html: "<p>Blocked</p>",
              name: "Suspended Draft",
              resourceType: "template",
            }
          );

          assert.strictEqual(suspendedWrite.isError, true);
        })
    );
  }
);
