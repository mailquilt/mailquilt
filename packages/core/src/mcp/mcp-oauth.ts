import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import type {
  ApiKeyScope,
  McpOAuthGrantId,
  McpOAuthScope,
  OrganizationId,
  UserId,
} from "@repo/domain";
import {
  API_KEY_RATE_LIMIT,
  API_KEY_TOKEN_PREFIX,
  isValidPkceCodeChallenge,
  isValidPkceCodeVerifier,
  mapApiKeyScopesToMcpScopes,
  MCP_OAUTH_ACCESS_TOKEN_PREFIX,
  MCP_OAUTH_ACCESS_TOKEN_TTL_SECONDS,
  MCP_OAUTH_CODE_PREFIX,
  MCP_OAUTH_CODE_TTL_MINUTES,
  MCP_OAUTH_REFRESH_TOKEN_PREFIX,
  MCP_OAUTH_REFRESH_TOKEN_TTL_DAYS,
  McpOAuthAuthorizeDecisionResult,
  McpOAuthAuthorizePreview,
  McpOAuthInvalidClient,
  McpOAuthInvalidGrant,
  McpOAuthInvalidRequest,
  McpOAuthInvalidScope,
  OrganizationTwoFactorRequired,
  parseRequestedMcpScopes,
  SignInRequired,
  validateCimdClientId,
  validateMcpResourceUri,
  validateOAuthRedirectUri,
} from "@repo/domain";
import { DateTime, Duration, Effect, Option } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { PublicUrl } from "../instance/instance-config.ts";
import { ApiKeys, hashApiKeyToken } from "../organizations/api-keys.ts";
import { requireOrganizationNotSuspended } from "../organizations/organizations.ts";
import {
  recordSecurityEvent,
  withSecurityEventTransaction,
} from "../organizations/security-events.ts";
import { consumeRateLimit } from "../security/rate-limiter.ts";
import { McpCimdFetcher, McpOAuthStore } from "./mcp-ports.ts";

const OAUTH_SECRET_BYTES = 32;

const MCP_OAUTH_RATE_LIMIT_RULE = {
  max: API_KEY_RATE_LIMIT.max,
  window: Duration.minutes(API_KEY_RATE_LIMIT.minutes),
};

const generateOpaqueToken = (prefix: string) =>
  `${prefix}${randomBytes(OAUTH_SECRET_BYTES).toString("base64url")}`;

const computePkceS256Challenge = (codeVerifier: string) =>
  createHash("sha256").update(codeVerifier, "utf-8").digest("base64url");

const constantTimeEqualStrings = (a: string, b: string) => {
  const bufA = Buffer.from(a, "utf-8");
  const bufB = Buffer.from(b, "utf-8");

  if (bufA.byteLength !== bufB.byteLength) {
    return false;
  }

  return timingSafeEqual(bufA, bufB);
};

const appendQueryParams = (
  redirectUri: string,
  params: Readonly<Record<string, string | undefined>>
) => {
  const url = new URL(redirectUri);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") {
      url.searchParams.set(key, value);
    }
  }

  return url.toString();
};

const validateAuthorizeParameters = (input: {
  readonly clientId: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: string;
  readonly redirectUri: string;
  readonly resource?: string | undefined;
  readonly responseType: string;
  readonly scope?: string | undefined;
  readonly state?: string | undefined;
}) =>
  Effect.gen(function* verifyAuthorizeParams() {
    if (input.responseType !== "code") {
      return yield* new McpOAuthInvalidRequest({
        detail: "Only response_type=code is supported.",
      });
    }

    if (input.codeChallengeMethod !== "S256") {
      return yield* new McpOAuthInvalidRequest({
        detail: "PKCE code_challenge_method=S256 is required.",
      });
    }

    if (!isValidPkceCodeChallenge(input.codeChallenge)) {
      return yield* new McpOAuthInvalidRequest({
        detail: "PKCE code_challenge must be a valid S256 base64url digest.",
      });
    }

    const publicUrl = yield* PublicUrl;

    const resourceCheck = validateMcpResourceUri(
      input.resource,
      publicUrl.origin
    );

    if (!resourceCheck.ok) {
      return yield* new McpOAuthInvalidRequest({
        detail: resourceCheck.detail,
      });
    }

    const clientCheck = validateCimdClientId(input.clientId);

    if (!clientCheck.ok) {
      return yield* new McpOAuthInvalidClient({ detail: clientCheck.detail });
    }

    const redirectCheck = validateOAuthRedirectUri(input.redirectUri);

    if (!redirectCheck.ok) {
      return yield* new McpOAuthInvalidClient({ detail: redirectCheck.detail });
    }

    const parsedScopes = parseRequestedMcpScopes(input.scope);

    if (!parsedScopes.ok) {
      return yield* new McpOAuthInvalidScope({ detail: parsedScopes.detail });
    }

    const cimdFetcher = yield* McpCimdFetcher;
    const document = yield* cimdFetcher.fetchMetadataDocument(input.clientId);

    if (!document.redirect_uris.includes(input.redirectUri)) {
      return yield* new McpOAuthInvalidClient({
        detail:
          "redirect_uri does not match any redirect_uris declared in the client metadata document.",
      });
    }

    if (document.scope !== undefined && document.scope.trim() !== "") {
      const allowedByDocument = new Set(
        document.scope.trim().split(/\s+/u).filter(Boolean)
      );

      const disallowed = parsedScopes.scopes.filter(
        (scope) => !allowedByDocument.has(scope)
      );

      if (disallowed.length > 0) {
        return yield* new McpOAuthInvalidScope({
          detail: `Requested scope (${disallowed.join(", ")}) exceeds scopes allowed by the client metadata document.`,
        });
      }
    }

    return {
      clientHost: clientCheck.host,
      document,
      redirectUri: input.redirectUri,
      scopes: parsedScopes.scopes,
      state:
        input.state === undefined || input.state === "" ? null : input.state,
    };
  });

/**
 * Validates an OAuth 2.1 + CIMD authorization request and returns verified
 * client metadata for the interactive human consent screen (`/oauth/authorize`).
 */
export const previewMcpAuthorization = (input: {
  readonly clientId: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: string;
  readonly redirectUri: string;
  readonly resource?: string | undefined;
  readonly responseType: string;
  readonly scope?: string | undefined;
  readonly state?: string | undefined;
}) =>
  Effect.gen(function* previewAuthorize() {
    const validated = yield* validateAuthorizeParameters(input);

    return new McpOAuthAuthorizePreview({
      clientHost: validated.clientHost,
      clientId: validated.document.client_id,
      clientName: validated.document.client_name,
      clientUri: validated.document.client_uri ?? null,
      redirectUri: validated.redirectUri,
      scopes: validated.scopes,
      state: validated.state,
    });
  });

/**
 * Denies an OAuth 2.1 authorization request after verifying CIMD + redirect_uri
 * so the returned redirect never acts as an open redirect.
 */
export const denyMcpAuthorization = (input: {
  readonly clientId: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: string;
  readonly redirectUri: string;
  readonly resource?: string | undefined;
  readonly responseType: string;
  readonly scope?: string | undefined;
  readonly state?: string | undefined;
}) =>
  Effect.gen(function* denyAuthorize() {
    const validated = yield* validateAuthorizeParameters(input);

    return new McpOAuthAuthorizeDecisionResult({
      redirectTo: appendQueryParams(validated.redirectUri, {
        error: "access_denied",
        error_description: "The user denied the authorization request.",
        state: validated.state ?? undefined,
      }),
    });
  });

/**
 * Approves an OAuth 2.1 authorization request inside the selected Organization,
 * issuing a single-use 5-minute `mqa_…` code (stored only as a SHA-256 hash)
 * and recording an `mcp_grant_created` security event.
 */
export const approveMcpAuthorization = (input: {
  readonly clientId: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: string;
  readonly organizationId: OrganizationId;
  readonly redirectUri: string;
  readonly resource?: string | undefined;
  readonly responseType: string;
  readonly scope?: string | undefined;
  readonly state?: string | undefined;
}) =>
  Effect.gen(function* approveAuthorize() {
    yield* requireOrganizationNotSuspended;
    const validated = yield* validateAuthorizeParameters(input);
    const user = yield* CurrentUser;
    const store = yield* McpOAuthStore;
    const now = yield* DateTime.now;

    const expiresAt = DateTime.add(now, {
      minutes: MCP_OAUTH_CODE_TTL_MINUTES,
    });

    const rawCode = generateOpaqueToken(MCP_OAUTH_CODE_PREFIX);
    const codeHash = yield* hashApiKeyToken(rawCode);

    yield* withSecurityEventTransaction(
      Effect.gen(function* persistCodeAndAudit() {
        yield* store.createAuthorizationCode({
          clientHost: validated.clientHost,
          clientId: validated.document.client_id,
          clientName: validated.document.client_name,
          codeChallenge: input.codeChallenge,
          codeHash,
          expiresAt,
          organizationId: input.organizationId,
          redirectUri: validated.redirectUri,
          scopes: validated.scopes,
          userId: user.id,
        });

        yield* recordSecurityEvent(
          "mcp_grant_created",
          `Authorized MCP client "${validated.document.client_name}" (${validated.clientHost}) with scopes: ${validated.scopes.join(", ")}.`
        );
      })
    );

    return new McpOAuthAuthorizeDecisionResult({
      redirectTo: appendQueryParams(validated.redirectUri, {
        code: rawCode,
        state: validated.state ?? undefined,
      }),
    });
  });

interface McpOAuthTokenResponse {
  readonly access_token: string;
  readonly expires_in: number;
  readonly refresh_token: string;
  readonly scope: string;
  readonly token_type: "Bearer";
}

/**
 * Exchanges a single-use `mqa_…` authorization code + PKCE `code_verifier` for
 * a 1-hour `mqt_…` access token and a 30-day rotating `mqr_…` refresh token.
 */
export const exchangeMcpAuthorizationCode = (input: {
  readonly clientId: string;
  readonly code: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
  readonly resource?: string | undefined;
}) =>
  Effect.gen(function* exchangeCode() {
    const publicUrl = yield* PublicUrl;

    const resourceCheck = validateMcpResourceUri(
      input.resource,
      publicUrl.origin
    );

    if (!resourceCheck.ok) {
      return yield* new McpOAuthInvalidRequest({
        detail: resourceCheck.detail,
      });
    }

    if (
      !input.code.startsWith(MCP_OAUTH_CODE_PREFIX) ||
      input.code.length <= MCP_OAUTH_CODE_PREFIX.length
    ) {
      return yield* new McpOAuthInvalidGrant({
        detail: "Invalid or expired authorization code.",
      });
    }

    if (!isValidPkceCodeVerifier(input.codeVerifier)) {
      return yield* new McpOAuthInvalidGrant({
        detail: "Invalid PKCE code_verifier.",
      });
    }

    const clientCheck = validateCimdClientId(input.clientId);

    if (!clientCheck.ok) {
      return yield* new McpOAuthInvalidClient({ detail: clientCheck.detail });
    }

    const store = yield* McpOAuthStore;
    const now = yield* DateTime.now;

    const codeHash = yield* hashApiKeyToken(input.code);
    const expectedChallenge = computePkceS256Challenge(input.codeVerifier);

    const consumed = yield* store.consumeAuthorizationCode({
      clientId: input.clientId,
      codeChallenge: expectedChallenge,
      codeHash,
      now,
      redirectUri: input.redirectUri,
    });

    if (Option.isNone(consumed)) {
      return yield* new McpOAuthInvalidGrant({
        detail: "Authorization code is invalid, expired, or already used.",
      });
    }

    const record = consumed.value;

    if (
      record.clientId !== input.clientId ||
      record.redirectUri !== input.redirectUri
    ) {
      return yield* new McpOAuthInvalidGrant({
        detail:
          "Authorization code does not match the client_id or redirect_uri.",
      });
    }

    if (!constantTimeEqualStrings(expectedChallenge, record.codeChallenge)) {
      return yield* new McpOAuthInvalidGrant({
        detail: "PKCE S256 code_verifier verification failed.",
      });
    }

    const accessToken = generateOpaqueToken(MCP_OAUTH_ACCESS_TOKEN_PREFIX);
    const refreshToken = generateOpaqueToken(MCP_OAUTH_REFRESH_TOKEN_PREFIX);

    const accessTokenExpiresAt = DateTime.add(now, {
      seconds: MCP_OAUTH_ACCESS_TOKEN_TTL_SECONDS,
    });

    const refreshTokenExpiresAt = DateTime.add(now, {
      days: MCP_OAUTH_REFRESH_TOKEN_TTL_DAYS,
    });

    const accessTokenHash = yield* hashApiKeyToken(accessToken);
    const refreshTokenHash = yield* hashApiKeyToken(refreshToken);

    yield* store.createTokenGrant({
      accessTokenExpiresAt,
      accessTokenHash,
      clientHost: record.clientHost,
      clientId: record.clientId,
      clientName: record.clientName,
      organizationId: record.organizationId,
      refreshTokenExpiresAt,
      refreshTokenHash,
      scopes: record.scopes,
      userId: record.userId,
    });

    return {
      access_token: accessToken,
      expires_in: MCP_OAUTH_ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refreshToken,
      scope: record.scopes.join(" "),
      token_type: "Bearer",
    } satisfies McpOAuthTokenResponse;
  });

/**
 * Rotates an active 30-day `mqr_…` refresh token atomically into a fresh
 * `mqt_…` access token and a fresh `mqr_…` refresh token.
 */
export const refreshMcpOAuthToken = (input: {
  readonly clientId: string;
  readonly refreshToken: string;
  readonly resource?: string | undefined;
}) =>
  Effect.gen(function* refreshGrant() {
    const publicUrl = yield* PublicUrl;

    const resourceCheck = validateMcpResourceUri(
      input.resource,
      publicUrl.origin
    );

    if (!resourceCheck.ok) {
      return yield* new McpOAuthInvalidRequest({
        detail: resourceCheck.detail,
      });
    }

    if (
      !input.refreshToken.startsWith(MCP_OAUTH_REFRESH_TOKEN_PREFIX) ||
      input.refreshToken.length <= MCP_OAUTH_REFRESH_TOKEN_PREFIX.length
    ) {
      return yield* new McpOAuthInvalidGrant({
        detail: "Invalid or expired refresh token.",
      });
    }

    const clientCheck = validateCimdClientId(input.clientId);

    if (!clientCheck.ok) {
      return yield* new McpOAuthInvalidClient({ detail: clientCheck.detail });
    }

    const store = yield* McpOAuthStore;
    const now = yield* DateTime.now;
    const nextAccessToken = generateOpaqueToken(MCP_OAUTH_ACCESS_TOKEN_PREFIX);

    const nextRefreshToken = generateOpaqueToken(
      MCP_OAUTH_REFRESH_TOKEN_PREFIX
    );

    const nextAccessTokenHash = yield* hashApiKeyToken(nextAccessToken);
    const nextRefreshTokenHash = yield* hashApiKeyToken(nextRefreshToken);
    const refreshTokenHash = yield* hashApiKeyToken(input.refreshToken);

    const rotated = yield* store.rotateRefreshToken({
      clientId: input.clientId,
      nextAccessTokenExpiresAt: DateTime.add(now, {
        seconds: MCP_OAUTH_ACCESS_TOKEN_TTL_SECONDS,
      }),
      nextAccessTokenHash,
      nextRefreshTokenExpiresAt: DateTime.add(now, {
        days: MCP_OAUTH_REFRESH_TOKEN_TTL_DAYS,
      }),
      nextRefreshTokenHash,
      now,
      refreshTokenHash,
    });

    if (Option.isNone(rotated)) {
      return yield* new McpOAuthInvalidGrant({
        detail:
          "Refresh token is invalid, expired, revoked, or already rotated.",
      });
    }

    return {
      access_token: nextAccessToken,
      expires_in: MCP_OAUTH_ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: nextRefreshToken,
      scope: rotated.value.scopes.join(" "),
      token_type: "Bearer",
    } satisfies McpOAuthTokenResponse;
  });

/** Revokes an MCP OAuth access or refresh token (RFC 7009 idempotent). */
export const revokeMcpOAuthToken = (
  rawToken: string,
  clientId?: string | undefined
) =>
  Effect.gen(function* revokeOpaqueToken() {
    const trimmed = rawToken.trim();

    if (trimmed === "") {
      return;
    }

    const trimmedClientId = clientId?.trim();
    const store = yield* McpOAuthStore;
    const now = yield* DateTime.now;
    const tokenHash = yield* hashApiKeyToken(trimmed);

    yield* store.revokeByTokenHash(
      tokenHash,
      now,
      trimmedClientId === "" ? undefined : trimmedClientId
    );
  });

/** Authenticated principal for an incoming `/mcp` request. */
export interface AuthenticatedMcpCaller {
  readonly apiKeyScopes?: readonly ApiKeyScope[] | undefined;
  readonly authKind: "api_key" | "oauth";
  readonly billingReadOnly: boolean;
  readonly clientId: string;
  readonly clientName: string;
  readonly grantId?: McpOAuthGrantId | undefined;
  readonly organizationId: OrganizationId;
  readonly rateLimitKey: string;
  readonly scopes: readonly McpOAuthScope[];
  readonly suspended: boolean;
  readonly userId: UserId | null;
}

/**
 * Authenticates an MCP Bearer token: either an OAuth `mqt_…` access token or
 * a Mailquilt `mq_…` API key fallback. Enforces per-grant / per-key rate
 * limiting and updates `lastUsedAt`.
 */
export const authenticateMcpBearerToken = (rawToken: string) =>
  Effect.gen(function* authenticateMcpToken() {
    if (
      rawToken.startsWith(MCP_OAUTH_ACCESS_TOKEN_PREFIX) &&
      rawToken.length > MCP_OAUTH_ACCESS_TOKEN_PREFIX.length
    ) {
      const store = yield* McpOAuthStore;
      const now = yield* DateTime.now;

      const tokenHash = yield* hashApiKeyToken(rawToken);

      const found = yield* store.findActiveGrantByAccessTokenHash(
        tokenHash,
        now
      );

      if (Option.isNone(found)) {
        return yield* new SignInRequired();
      }

      const grant = found.value;

      if (grant.requireTwoFactor === true && grant.twoFactorEnabled !== true) {
        const detail =
          "This organization requires two-factor authentication. Enroll 2FA on your account before using MCP OAuth tokens.";

        return yield* grant.organizationName === undefined
          ? new OrganizationTwoFactorRequired({
              detail,
              organizationId: grant.organizationId,
            })
          : new OrganizationTwoFactorRequired({
              detail,
              organizationId: grant.organizationId,
              organizationName: grant.organizationName,
            });
      }

      const rateLimitKey = `mcp-grant:${grant.id}`;
      yield* consumeRateLimit(rateLimitKey, MCP_OAUTH_RATE_LIMIT_RULE);
      yield* store.touchGrantLastUsed(grant.id, now);

      return {
        authKind: "oauth",
        billingReadOnly: grant.billingReadOnly === true,
        clientId: grant.clientId,
        clientName: grant.clientName,
        grantId: grant.id,
        organizationId: grant.organizationId,
        rateLimitKey,
        scopes: grant.scopes,
        suspended: grant.suspended === true,
        userId: grant.userId,
      } satisfies AuthenticatedMcpCaller;
    }

    if (
      rawToken.startsWith(API_KEY_TOKEN_PREFIX) &&
      rawToken.length > API_KEY_TOKEN_PREFIX.length
    ) {
      const apiKeys = yield* ApiKeys;
      const tokenHash = yield* hashApiKeyToken(rawToken);
      const found = yield* apiKeys.findActiveByHash(tokenHash);

      if (Option.isNone(found)) {
        return yield* new SignInRequired();
      }

      const key = found.value;
      const rateLimitKey = `api-key:${key.id}`;
      yield* consumeRateLimit(rateLimitKey, MCP_OAUTH_RATE_LIMIT_RULE);

      const now = yield* DateTime.now;
      yield* apiKeys.touchLastUsed(key.id, now);

      return {
        apiKeyScopes: key.scopes,
        authKind: "api_key",
        billingReadOnly: key.billingReadOnly === true,
        clientId: `api-key:${key.id}`,
        clientName: "Mailquilt API key",
        organizationId: key.organizationId,
        rateLimitKey,
        scopes: mapApiKeyScopesToMcpScopes(key.scopes),
        suspended: key.suspended === true,
        userId: null,
      } satisfies AuthenticatedMcpCaller;
    }

    return yield* new SignInRequired();
  });

/** Lists MCP OAuth grants for the current Organization, newest first. */
export const listMcpGrants = Effect.gen(function* listOrgGrants() {
  const store = yield* McpOAuthStore;

  return yield* store.listOrganizationGrants;
});

/** Revokes an MCP OAuth grant in the current Organization and records a security event. */
export const revokeMcpGrant = (id: McpOAuthGrantId) =>
  Effect.gen(function* revokeOrgGrant() {
    const store = yield* McpOAuthStore;

    yield* withSecurityEventTransaction(
      Effect.gen(function* revokeAndAudit() {
        const revoked = yield* store.revokeOrganizationGrant(id);

        yield* recordSecurityEvent(
          "mcp_grant_revoked",
          `Revoked MCP OAuth grant for "${revoked.clientName}" (${revoked.clientHost}).`
        );
      })
    );
  });
