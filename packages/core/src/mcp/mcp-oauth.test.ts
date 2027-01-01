import { createHash } from "node:crypto";

import { assert, describe, it } from "@effect/vitest";
import {
  MCP_OAUTH_CODE_PREFIX,
  McpOAuthCodeIdSchema,
  McpOAuthGrantIdSchema,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import type { McpOAuthScope } from "@repo/domain";
import { Effect, Exit, Layer, Option } from "effect";
import type { DateTime } from "effect";

import { PublicUrl } from "../instance/instance-config.ts";
import { hashApiKeyToken } from "../organizations/api-keys.ts";
import { exchangeMcpAuthorizationCode } from "./mcp-oauth.ts";
import { McpOAuthStore } from "./mcp-ports.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02q");
const CODE_ID = McpOAuthCodeIdSchema.make("mpc_01h455vb4pex5vsknk084sn02q");
const GRANT_ID = McpOAuthGrantIdSchema.make("mpg_01h455vb4pex5vsknk084sn02q");
const ORIGIN = "https://app.mailquilt.example";
const CLIENT_ID = "https://client.example/oauth/metadata.json";
const REDIRECT_URI = "https://client.example/oauth/callback";
const AUTH_CODE = `${MCP_OAUTH_CODE_PREFIX}test-single-use-code-value-0001`;
const VALID_VERIFIER = "a".repeat(64);
const WRONG_VERIFIER = "b".repeat(64);
const SCOPES: readonly [McpOAuthScope, ...McpOAuthScope[]] = ["mcp:read"];

const sha256Base64Url = (value: string) =>
  createHash("sha256").update(value, "utf-8").digest("base64url");

const makeInMemoryStore = (codeHash: string) => {
  let usedAt: DateTime.Utc | null = null;
  const createdGrants: string[] = [];

  const layer = Layer.mergeAll(
    Layer.succeed(PublicUrl, { origin: ORIGIN }),
    Layer.mock(McpOAuthStore, {
      consumeAuthorizationCode: (input) =>
        Effect.sync(() => {
          if (
            usedAt !== null ||
            input.codeHash !== codeHash ||
            input.clientId !== CLIENT_ID ||
            input.redirectUri !== REDIRECT_URI ||
            input.codeChallenge !== sha256Base64Url(VALID_VERIFIER)
          ) {
            return Option.none();
          }

          usedAt = input.now;

          return Option.some({
            clientHost: "client.example",
            clientId: CLIENT_ID,
            clientName: "Test Client",
            codeChallenge: sha256Base64Url(VALID_VERIFIER),
            id: CODE_ID,
            organizationId: ORG_ID,
            redirectUri: REDIRECT_URI,
            scopes: SCOPES,
            userId: USER_ID,
          });
        }),
      createTokenGrant: (input) =>
        Effect.sync(() => {
          createdGrants.push(input.accessTokenHash);

          return GRANT_ID;
        }),
      exchangeAuthorizationCodeForGrant: (input) =>
        Effect.sync(() => {
          if (
            usedAt !== null ||
            input.codeHash !== codeHash ||
            input.clientId !== CLIENT_ID ||
            input.redirectUri !== REDIRECT_URI ||
            input.codeChallenge !== sha256Base64Url(VALID_VERIFIER)
          ) {
            return Option.none();
          }

          usedAt = input.now;
          createdGrants.push(input.accessTokenHash);

          return Option.some({
            clientHost: "client.example",
            clientId: CLIENT_ID,
            clientName: "Test Client",
            codeChallenge: sha256Base64Url(VALID_VERIFIER),
            id: CODE_ID,
            organizationId: ORG_ID,
            redirectUri: REDIRECT_URI,
            scopes: SCOPES,
            userId: USER_ID,
          });
        }),
    })
  );

  return {
    createdGrants,
    isUsed: () => usedAt !== null,
    layer,
  };
};

describe(exchangeMcpAuthorizationCode, () => {
  it.effect(
    "does not burn an authorization code on mismatched PKCE verifier, client_id, or redirect_uri",
    () =>
      Effect.gen(function* verifyNoBurnOnMismatch() {
        const codeHash = yield* hashApiKeyToken(AUTH_CODE);
        const store = makeInMemoryStore(codeHash);

        const wrongVerifierExit = yield* exchangeMcpAuthorizationCode({
          clientId: CLIENT_ID,
          code: AUTH_CODE,
          codeVerifier: WRONG_VERIFIER,
          redirectUri: REDIRECT_URI,
        }).pipe(Effect.provide(store.layer), Effect.exit);

        assert.isTrue(Exit.isFailure(wrongVerifierExit));
        assert.isFalse(store.isUsed());

        const wrongClientExit = yield* exchangeMcpAuthorizationCode({
          clientId: "https://attacker.example/oauth/metadata.json",
          code: AUTH_CODE,
          codeVerifier: VALID_VERIFIER,
          redirectUri: REDIRECT_URI,
        }).pipe(Effect.provide(store.layer), Effect.exit);

        assert.isTrue(Exit.isFailure(wrongClientExit));
        assert.isFalse(store.isUsed());

        const wrongRedirectExit = yield* exchangeMcpAuthorizationCode({
          clientId: CLIENT_ID,
          code: AUTH_CODE,
          codeVerifier: VALID_VERIFIER,
          redirectUri: "https://attacker.example/callback",
        }).pipe(Effect.provide(store.layer), Effect.exit);

        assert.isTrue(Exit.isFailure(wrongRedirectExit));
        assert.isFalse(store.isUsed());

        const validResponse = yield* exchangeMcpAuthorizationCode({
          clientId: CLIENT_ID,
          code: AUTH_CODE,
          codeVerifier: VALID_VERIFIER,
          redirectUri: REDIRECT_URI,
        }).pipe(Effect.provide(store.layer));

        assert.strictEqual(validResponse.token_type, "Bearer");
        assert.isTrue(store.isUsed());
        assert.strictEqual(store.createdGrants.length, 1);

        const replayExit = yield* exchangeMcpAuthorizationCode({
          clientId: CLIENT_ID,
          code: AUTH_CODE,
          codeVerifier: VALID_VERIFIER,
          redirectUri: REDIRECT_URI,
        }).pipe(Effect.provide(store.layer), Effect.exit);

        assert.isTrue(Exit.isFailure(replayExit));
      })
  );
});
