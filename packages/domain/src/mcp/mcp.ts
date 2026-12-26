import { Option, Schema } from "effect";
import { HttpClientRequest } from "effect/http";

import {
  McpApprovalRequestIdSchema,
  McpOAuthGrantIdSchema,
  OrganizationIdSchema,
  UserIdSchema,
} from "../ids.ts";
import type { ApiKeyScope } from "../organizations/api-key.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** Prefix on MCP OAuth authorization codes (`mqa_…`, 5-minute single-use TTL). */
export const MCP_OAUTH_CODE_PREFIX = "mqa_";

/** Prefix on MCP OAuth access tokens (`mqt_…`, 1-hour TTL). */
export const MCP_OAUTH_ACCESS_TOKEN_PREFIX = "mqt_";

/** Prefix on MCP OAuth refresh tokens (`mqr_…`, 30-day rotating TTL). */
export const MCP_OAUTH_REFRESH_TOKEN_PREFIX = "mqr_";

/** Authorization code lifetime in minutes. */
export const MCP_OAUTH_CODE_TTL_MINUTES = 5;

/** Access token lifetime in seconds (1 hour). */
export const MCP_OAUTH_ACCESS_TOKEN_TTL_SECONDS = 3600;

/** Refresh token lifetime in days (30 days). */
export const MCP_OAUTH_REFRESH_TOKEN_TTL_DAYS = 30;

/** Human approval request lifetime in hours (24 hours). */
export const MCP_APPROVAL_TTL_HOURS = 24;

/** Maximum byte size of a fetched CIMD metadata document (32 KiB). */
export const MCP_CIMD_MAX_DOCUMENT_BYTES = 32 * 1024;

/** Maximum byte size of a JSON-RPC request body sent to `/mcp` (256 KiB). */
export const MCP_MAX_REQUEST_BODY_BYTES = 256 * 1024;

/** Default MCP protocol version advertised during `initialize`. */
export const MCP_PROTOCOL_VERSION = "2025-11-25";

/** Protocol versions accepted in `initialize` and `MCP-Protocol-Version` headers. */
export const MCP_SUPPORTED_PROTOCOL_VERSIONS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;

/**
 * OAuth scopes grantable to remote MCP clients. `mcp:approve` is intentionally
 * excluded and can never be granted to any OAuth token or API key.
 */
export const MCP_OAUTH_SCOPES = ["mcp:read", "mcp:write"] as const;

const MCP_OAUTH_DEFAULT_SCOPES = ["mcp:read"] as const;

const McpOAuthScopeSchema = Schema.Literals(MCP_OAUTH_SCOPES);

export type McpOAuthScope = typeof McpOAuthScopeSchema.Type;

/** Non-empty, deduplicated array of MCP OAuth scopes. */
export const McpOAuthScopes = Schema.NonEmptyArray(McpOAuthScopeSchema).check(
  Schema.makeFilter((scopes) => new Set(scopes).size === scopes.length, {
    message: "Each MCP scope may only be listed once.",
  })
);

const MCP_APPROVAL_ACTION_TYPES = [
  "campaign_start",
  "campaign_schedule",
  "automation_activate",
] as const;

const McpApprovalActionTypeSchema = Schema.Literals(MCP_APPROVAL_ACTION_TYPES);

export type McpApprovalActionType = typeof McpApprovalActionTypeSchema.Type;

const MCP_APPROVAL_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "expired",
] as const;

export const McpApprovalStatusSchema = Schema.Literals(MCP_APPROVAL_STATUSES);

const PKCE_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const PKCE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/u;
const MAX_CIMD_URL_LENGTH = 512;
const MAX_CLIENT_NAME_LENGTH = 120;
const MAX_REDIRECT_URIS = 20;
const MAX_APPROVAL_NOTE_LENGTH = 500;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

const hasControlOrSpace = (value: string) => {
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;

    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }

  return false;
};

const hasForbiddenCimdPathSegment = (raw: string) => {
  const rawPathIndex = raw.indexOf("/", "https://".length);
  const rawPath = rawPathIndex === -1 ? "" : raw.slice(rawPathIndex);

  for (const segment of rawPath.split("/")) {
    const lower = segment.toLowerCase();

    if (
      lower === "." ||
      lower === ".." ||
      lower.includes("%2e") ||
      lower.includes("%2f") ||
      lower.includes("%5c")
    ) {
      return true;
    }
  }

  return false;
};

/** Validates a PKCE S256 `code_challenge` value (43–128 base64url chars). */
export const isValidPkceCodeChallenge = (value: string) =>
  PKCE_CHALLENGE_PATTERN.test(value);

/** Validates a PKCE `code_verifier` value (43–128 unreserved ASCII chars). */
export const isValidPkceCodeVerifier = (value: string) =>
  PKCE_VERIFIER_PATTERN.test(value);

/**
 * Validates that `clientId` is a strict `https://` CIMD metadata document URL
 * with a non-empty path, no embedded credentials, no query string, no fragment,
 * and no dot-segment traversal.
 */
export const validateCimdClientId = (raw: string) => {
  if (
    raw.length === 0 ||
    raw.length > MAX_CIMD_URL_LENGTH ||
    hasControlOrSpace(raw) ||
    raw.includes("\\") ||
    raw.includes("?") ||
    raw.includes("#")
  ) {
    return {
      detail:
        "client_id must be an https:// URL with a non-empty path and no query string, fragment, or whitespace.",
      ok: false,
    } as const;
  }

  const parsedOption = HttpClientRequest.toUrl(HttpClientRequest.get(raw));

  if (Option.isNone(parsedOption) || parsedOption.value.protocol !== "https:") {
    return {
      detail: "client_id must be a valid https:// URL.",
      ok: false,
    } as const;
  }

  const parsed = parsedOption.value;

  if (parsed.username !== "" || parsed.password !== "") {
    return {
      detail: "client_id must not contain embedded credentials.",
      ok: false,
    } as const;
  }

  if (parsed.hostname.length === 0) {
    return {
      detail: "client_id must include a hostname.",
      ok: false,
    } as const;
  }

  if (parsed.port !== "" && parsed.port !== "443") {
    return {
      detail: "client_id must use the standard HTTPS port (443).",
      ok: false,
    } as const;
  }

  if (parsed.pathname === "" || parsed.pathname === "/") {
    return {
      detail:
        "client_id must include a non-empty path to its metadata document.",
      ok: false,
    } as const;
  }

  if (hasForbiddenCimdPathSegment(raw)) {
    return {
      detail:
        "client_id path must not contain dot segments or encoded slashes.",
      ok: false,
    } as const;
  }

  return {
    host: parsed.host,
    ok: true,
    url: parsed,
  } as const;
};

/**
 * Validates an OAuth 2.1 `redirect_uri` per RFC 8252: either an `https://` URL
 * or a loopback `http://` URL on `127.0.0.1`, `localhost`, or `[::1]`, with no
 * fragment or embedded credentials.
 */
export const validateOAuthRedirectUri = (raw: string) => {
  if (
    raw.length === 0 ||
    raw.length > MAX_CIMD_URL_LENGTH ||
    hasControlOrSpace(raw) ||
    raw.includes("\\") ||
    raw.includes("#")
  ) {
    return {
      detail:
        "redirect_uri must be a valid https:// or loopback http:// URL without fragments.",
      ok: false,
    } as const;
  }

  const parsedOption = HttpClientRequest.toUrl(HttpClientRequest.get(raw));

  if (Option.isNone(parsedOption)) {
    return {
      detail: "redirect_uri is not a valid URL.",
      ok: false,
    } as const;
  }

  const parsed = parsedOption.value;

  if (parsed.username !== "" || parsed.password !== "") {
    return {
      detail: "redirect_uri must not contain embedded credentials.",
      ok: false,
    } as const;
  }

  if (parsed.hostname.length === 0) {
    return {
      detail: "redirect_uri must include a hostname.",
      ok: false,
    } as const;
  }

  if (parsed.protocol === "https:") {
    return { ok: true, url: parsed } as const;
  }

  if (
    parsed.protocol === "http:" &&
    LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())
  ) {
    return { ok: true, url: parsed } as const;
  }

  return {
    detail:
      "redirect_uri must use https:// or a loopback http:// (127.0.0.1, localhost, or [::1]) address.",
    ok: false,
  } as const;
};

/** Validated Client ID Metadata Document (CIMD) returned by a client's `client_id` URL. */
export class CimdMetadataDocument extends Schema.Class<CimdMetadataDocument>(
  "CimdMetadataDocument"
)({
  client_id: Schema.NonEmptyString,
  client_name: Schema.Trim.pipe(
    Schema.check(
      Schema.isNonEmpty({ message: "client_name must be non-empty." }),
      Schema.isMaxLength(MAX_CLIENT_NAME_LENGTH, {
        message: `client_name must be at most ${MAX_CLIENT_NAME_LENGTH} characters.`,
      }),
      noNulCharacters
    )
  ),
  client_uri: Schema.optionalKey(Schema.NullOr(Schema.String)),
  redirect_uris: Schema.NonEmptyArray(Schema.NonEmptyString).check(
    Schema.isMaxLength(MAX_REDIRECT_URIS, {
      message: `redirect_uris may contain at most ${MAX_REDIRECT_URIS} entries.`,
    })
  ),
  scope: Schema.optionalKey(Schema.String),
  token_endpoint_auth_method: Schema.optionalKey(Schema.String),
}) {}

const decodeCimdDocument = Schema.decodeUnknownOption(CimdMetadataDocument);

const normalizeOptionalHttpsUri = (raw: string | null | undefined) => {
  if (raw === undefined || raw === null || raw.trim() === "") {
    return null;
  }

  const trimmed = raw.trim();

  if (
    trimmed.length > MAX_CIMD_URL_LENGTH ||
    hasControlOrSpace(trimmed) ||
    trimmed.includes("\\")
  ) {
    return null;
  }

  const parsedOption = HttpClientRequest.toUrl(HttpClientRequest.get(trimmed));

  if (Option.isNone(parsedOption)) {
    return null;
  }

  const parsed = parsedOption.value;

  if (
    parsed.protocol !== "https:" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.hostname.length === 0
  ) {
    return null;
  }

  return parsed.href;
};

/**
 * Validates a fetched CIMD JSON object against the requested `client_id`:
 * exact `client_id` match, non-empty `client_name`, public-client auth method,
 * and every `redirect_uris` entry passing RFC 8252 validation.
 */
export const validateCimdMetadataDocument = (
  expectedClientId: string,
  raw: Schema.Json
) => {
  const decoded = decodeCimdDocument(raw);

  if (decoded._tag === "None") {
    return {
      detail:
        "Client metadata document must include client_id, client_name, and redirect_uris.",
      ok: false,
    } as const;
  }

  const doc = decoded.value;

  if (doc.client_id !== expectedClientId) {
    return {
      detail:
        "Client metadata document client_id does not match request client_id.",
      ok: false,
    } as const;
  }

  if (
    doc.token_endpoint_auth_method !== undefined &&
    doc.token_endpoint_auth_method !== "none"
  ) {
    return {
      detail:
        "Only public OAuth clients with token_endpoint_auth_method 'none' are supported.",
      ok: false,
    } as const;
  }

  for (const uri of doc.redirect_uris) {
    const check = validateOAuthRedirectUri(uri);

    if (!check.ok) {
      return {
        detail: `Client metadata document contains an invalid redirect_uri: ${check.detail}`,
        ok: false,
      } as const;
    }
  }

  const baseDoc = {
    client_id: doc.client_id,
    client_name: doc.client_name,
    client_uri: normalizeOptionalHttpsUri(doc.client_uri),
    redirect_uris: doc.redirect_uris,
    token_endpoint_auth_method: "none",
  };

  return {
    document: new CimdMetadataDocument(
      doc.scope === undefined ? baseDoc : { ...baseDoc, scope: doc.scope }
    ),
    ok: true,
  } as const;
};

const VALID_SCOPE_MAP: ReadonlyMap<string, McpOAuthScope> = new Map(
  MCP_OAUTH_SCOPES.map((scope) => [scope, scope])
);

/**
 * Parses a space-delimited OAuth `scope` parameter. Omitting or leaving `scope`
 * blank defaults to `["mcp:read"]`. Unknown or disallowed scopes (including
 * `mcp:approve`) are rejected.
 */
export const parseRequestedMcpScopes = (rawScope: string | undefined) => {
  const trimmed = rawScope?.trim() ?? "";

  if (trimmed === "") {
    return {
      ok: true,
      scopes: [...MCP_OAUTH_DEFAULT_SCOPES] satisfies readonly [
        McpOAuthScope,
        ...McpOAuthScope[],
      ],
    } as const;
  }

  const tokens = trimmed.split(/\s+/u).filter((token) => token.length > 0);
  const seen = new Set<McpOAuthScope>();

  for (const token of tokens) {
    const matched = VALID_SCOPE_MAP.get(token);

    if (matched === undefined) {
      return {
        detail:
          token === "mcp:approve"
            ? "Scope 'mcp:approve' cannot be granted to OAuth tokens. High-impact actions require human approval in the Mailquilt dashboard."
            : `Unsupported OAuth scope '${token}'. Supported scopes are: ${MCP_OAUTH_SCOPES.join(", ")}.`,
        ok: false,
      } as const;
    }

    seen.add(matched);
  }

  const ordered: McpOAuthScope[] = [];

  for (const scope of MCP_OAUTH_SCOPES) {
    if (seen.has(scope)) {
      ordered.push(scope);
    }
  }

  const [first, ...rest] = ordered;

  if (first === undefined) {
    return {
      ok: true,
      scopes: [...MCP_OAUTH_DEFAULT_SCOPES] satisfies readonly [
        McpOAuthScope,
        ...McpOAuthScope[],
      ],
    } as const;
  }

  return {
    ok: true,
    scopes: [first, ...rest] satisfies readonly [
      McpOAuthScope,
      ...McpOAuthScope[],
    ],
  } as const;
};

const API_KEY_READ_SCOPES: ReadonlySet<ApiKeyScope> = new Set([
  "contacts:read",
  "lists:read",
  "segments:read",
  "tags:read",
  "events:read",
  "campaigns:read",
  "templates:read",
  "suppressions:read",
  "transactional:read",
  "automations:read",
]);

const API_KEY_MCP_WRITE_SCOPES: ReadonlySet<ApiKeyScope> = new Set([
  "campaigns:write",
  "templates:write",
  "automations:write",
]);

/**
 * Derives effective MCP scopes for a Mailquilt `mq_…` API key fallback bearer
 * token. Read-only API keys receive only `mcp:read`; keys with draft/write
 * scopes additionally receive `mcp:write`. Neither ever receives `mcp:approve`.
 */
export const mapApiKeyScopesToMcpScopes = (
  apiKeyScopes: readonly ApiKeyScope[]
) => {
  const scopes: McpOAuthScope[] = [];

  if (
    apiKeyScopes.some(
      (scope) =>
        API_KEY_READ_SCOPES.has(scope) || API_KEY_MCP_WRITE_SCOPES.has(scope)
    )
  ) {
    scopes.push("mcp:read");
  }

  if (apiKeyScopes.some((scope) => API_KEY_MCP_WRITE_SCOPES.has(scope))) {
    scopes.push("mcp:write");
  }

  return scopes;
};

/**
 * Validates an optional RFC 8707 `resource` indicator against this Mailquilt
 * instance's canonical MCP resource URI (`${appOrigin}/mcp`).
 */
export const validateMcpResourceUri = (
  rawResource: string | undefined,
  appOrigin: string
) => {
  if (rawResource === undefined || rawResource.trim() === "") {
    return { ok: true } as const;
  }

  const trimmed = rawResource.trim();
  const expected = `${appOrigin}/mcp`;

  if (trimmed === expected) {
    return { ok: true } as const;
  }

  return {
    detail: `OAuth resource indicator must match '${expected}'.`,
    ok: false,
  } as const;
};

const McpCampaignStartPayloadSchema = Schema.Struct({
  campaignName: Schema.String,
  fromEmail: Schema.String,
  kind: Schema.Literal("campaign_start"),
  preflightSummary: Schema.String,
  recipientCount: Schema.Int,
  snapshotDigest: Schema.NonEmptyString,
  subject: Schema.String,
});

const McpCampaignSchedulePayloadSchema = Schema.Struct({
  campaignName: Schema.String,
  fromEmail: Schema.String,
  kind: Schema.Literal("campaign_schedule"),
  preflightSummary: Schema.String,
  recipientCount: Schema.Int,
  sendAt: Schema.DateTimeUtc,
  snapshotDigest: Schema.NonEmptyString,
  subject: Schema.String,
  timeZone: Schema.String,
});

const McpAutomationActivatePayloadSchema = Schema.Struct({
  automationName: Schema.String,
  kind: Schema.Literal("automation_activate"),
  preflightSummary: Schema.String,
  snapshotDigest: Schema.NonEmptyString,
  stepCount: Schema.Int,
  triggerSummary: Schema.String,
});

/** Persisted JSONB payload describing a pending or decided human approval request. */
export const McpApprovalPayloadSchema = Schema.Union([
  McpCampaignStartPayloadSchema,
  McpCampaignSchedulePayloadSchema,
  McpAutomationActivatePayloadSchema,
]);

export type McpApprovalPayload = typeof McpApprovalPayloadSchema.Type;

/** One MCP OAuth grant (`mpg_…`) visible to Organization owners and admins. */
export class McpOAuthGrant extends Schema.Class<McpOAuthGrant>("McpOAuthGrant")(
  {
    accessTokenExpiresAt: Schema.DateTimeUtc,
    clientHost: Schema.NonEmptyString,
    clientId: Schema.NonEmptyString,
    clientName: Schema.NonEmptyString,
    createdAt: Schema.DateTimeUtc,
    id: McpOAuthGrantIdSchema,
    lastUsedAt: Schema.NullOr(Schema.DateTimeUtc),
    refreshTokenExpiresAt: Schema.DateTimeUtc,
    revokedAt: Schema.NullOr(Schema.DateTimeUtc),
    scopes: McpOAuthScopes,
    userEmail: Schema.NullOr(Schema.String),
    userId: UserIdSchema,
  }
) {}

/** One human approval request (`mpa_…`) created by an MCP write tool. */
export class McpApprovalRequest extends Schema.Class<McpApprovalRequest>(
  "McpApprovalRequest"
)({
  actionType: McpApprovalActionTypeSchema,
  clientId: Schema.NonEmptyString,
  clientName: Schema.NonEmptyString,
  createdAt: Schema.DateTimeUtc,
  decidedAt: Schema.NullOr(Schema.DateTimeUtc),
  decidedByUserId: Schema.NullOr(UserIdSchema),
  decisionNote: Schema.NullOr(Schema.String),
  expiresAt: Schema.DateTimeUtc,
  id: McpApprovalRequestIdSchema,
  payload: McpApprovalPayloadSchema,
  requestedByUserId: Schema.NullOr(UserIdSchema),
  status: McpApprovalStatusSchema,
  targetId: Schema.NonEmptyString,
}) {}

/** Verified CIMD metadata and OAuth parameters shown on `/oauth/authorize`. */
export class McpOAuthAuthorizePreview extends Schema.Class<McpOAuthAuthorizePreview>(
  "McpOAuthAuthorizePreview"
)({
  clientHost: Schema.NonEmptyString,
  clientId: Schema.NonEmptyString,
  clientName: Schema.NonEmptyString,
  clientUri: Schema.NullOr(Schema.String),
  redirectUri: Schema.NonEmptyString,
  scopes: McpOAuthScopes,
  state: Schema.NullOr(Schema.String),
}) {}

/** Payload posted by the dashboard `/oauth/authorize` consent screen. */
export const McpOAuthAuthorizeDecisionInput = Schema.Struct({
  clientId: Schema.NonEmptyString,
  codeChallenge: Schema.NonEmptyString,
  codeChallengeMethod: Schema.Literal("S256"),
  decision: Schema.Literals(["approve", "deny"]),
  organizationId: Schema.optionalKey(OrganizationIdSchema),
  redirectUri: Schema.NonEmptyString,
  resource: Schema.optionalKey(Schema.String),
  responseType: Schema.Literal("code"),
  scope: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(Schema.String),
});

/** Redirect target returned after the user approves or denies an OAuth request. */
export class McpOAuthAuthorizeDecisionResult extends Schema.Class<McpOAuthAuthorizeDecisionResult>(
  "McpOAuthAuthorizeDecisionResult"
)({
  redirectTo: Schema.NonEmptyString,
}) {}

const McpApprovalDecisionNote = Schema.Trim.pipe(
  Schema.check(
    Schema.isMaxLength(MAX_APPROVAL_NOTE_LENGTH, {
      message: `Decision note must be at most ${MAX_APPROVAL_NOTE_LENGTH} characters.`,
    }),
    noNulCharacters
  )
);

/** Optional payload posted when approving or rejecting an MCP approval request. */
export const McpApprovalDecisionInput = Schema.Struct({
  note: Schema.optionalKey(Schema.NullOr(McpApprovalDecisionNote)),
});
