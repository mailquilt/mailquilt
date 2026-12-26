import { Schema } from "effect";

/** No active MCP OAuth grant with this ID exists in the Organization. */
export class McpGrantNotFound extends Schema.TaggedError<McpGrantNotFound>()(
  "McpGrantNotFound",
  {}
) {}

/** No MCP approval request with this ID exists in the Organization. */
export class McpApprovalNotFound extends Schema.TaggedError<McpApprovalNotFound>()(
  "McpApprovalNotFound",
  {}
) {}

/** The MCP approval request has already been approved or rejected. */
export class McpApprovalAlreadyDecided extends Schema.TaggedError<McpApprovalAlreadyDecided>()(
  "McpApprovalAlreadyDecided",
  {
    status: Schema.Literals(["approved", "rejected", "expired"]),
  }
) {}

/** The MCP approval request expired before a human acted on it. */
export class McpApprovalExpired extends Schema.TaggedError<McpApprovalExpired>()(
  "McpApprovalExpired",
  {}
) {}

/**
 * The Campaign or Automation referenced by this MCP approval request was
 * modified after the approval request was created, invalidating approval.
 */
export class McpApprovalTargetModified extends Schema.TaggedError<McpApprovalTargetModified>()(
  "McpApprovalTargetModified",
  {}
) {}

/**
 * Only a signed-in human session may approve or reject an MCP approval
 * request. OAuth bearer tokens and API keys are always refused.
 */
export class McpHumanApprovalRequired extends Schema.TaggedError<McpHumanApprovalRequired>()(
  "McpHumanApprovalRequired",
  {}
) {}

/** An OAuth authorization or token request is malformed or missing PKCE S256. */
export class McpOAuthInvalidRequest extends Schema.TaggedError<McpOAuthInvalidRequest>()(
  "McpOAuthInvalidRequest",
  {
    detail: Schema.String,
  }
) {}

/** The CIMD client_id URL, fetched metadata document, or redirect_uri is invalid. */
export class McpOAuthInvalidClient extends Schema.TaggedError<McpOAuthInvalidClient>()(
  "McpOAuthInvalidClient",
  {
    detail: Schema.String,
  }
) {}

/** The authorization code or refresh token is invalid, expired, revoked, or already used. */
export class McpOAuthInvalidGrant extends Schema.TaggedError<McpOAuthInvalidGrant>()(
  "McpOAuthInvalidGrant",
  {
    detail: Schema.String,
  }
) {}

/** One or more requested OAuth scopes are unknown or disallowed (for example `mcp:approve`). */
export class McpOAuthInvalidScope extends Schema.TaggedError<McpOAuthInvalidScope>()(
  "McpOAuthInvalidScope",
  {
    detail: Schema.String,
  }
) {}
