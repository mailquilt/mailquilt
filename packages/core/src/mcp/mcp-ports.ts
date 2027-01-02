import type {
  BillingAccountId,
  CimdMetadataDocument,
  InsufficientRole,
  McpApprovalActionType,
  McpApprovalAlreadyDecided,
  McpApprovalExpired,
  McpApprovalNotFound,
  McpApprovalPayload,
  McpApprovalRequest,
  McpApprovalRequestId,
  McpGrantNotFound,
  McpOAuthCodeId,
  McpOAuthGrant,
  McpOAuthGrantId,
  McpOAuthInvalidClient,
  McpOAuthScope,
  OrganizationId,
  OrganizationNotFound,
  Role,
  UserId,
} from "@repo/domain";
import { Context } from "effect";
import type { DateTime, Effect, Option } from "effect";

import type { CurrentUser } from "../account/current-user.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";

/** Port: fetches and validates a remote CIMD OAuth client metadata document over IP-pinned SSRF-safe HTTPS. */
export class McpCimdFetcher extends Context.Service<
  McpCimdFetcher,
  {
    readonly fetchMetadataDocument: (
      clientId: string
    ) => Effect.Effect<CimdMetadataDocument, McpOAuthInvalidClient>;
  }
>()("@repo/core/McpCimdFetcher") {}

/** Consumed single-use OAuth authorization code record. */
export interface ConsumedMcpOAuthCode {
  readonly clientHost: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly codeChallenge: string;
  readonly id: McpOAuthCodeId;
  readonly organizationId: OrganizationId;
  readonly redirectUri: string;
  readonly scopes: readonly [McpOAuthScope, ...McpOAuthScope[]];
  readonly userId: UserId;
}

/** Active OAuth grant resolved from a bearer access token hash. */
export interface ActiveMcpOAuthGrant {
  readonly billingAccountId?: BillingAccountId | null | undefined;
  readonly billingReadOnly?: boolean | undefined;
  readonly clientHost: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly id: McpOAuthGrantId;
  readonly organizationId: OrganizationId;
  readonly organizationName?: string | undefined;
  readonly requireTwoFactor?: boolean | undefined;
  readonly role?: Role | undefined;
  readonly scopes: readonly [McpOAuthScope, ...McpOAuthScope[]];
  readonly suspended?: boolean | undefined;
  readonly twoFactorEnabled?: boolean | undefined;
  readonly userId: UserId;
}

/** Rotated OAuth token grant returned after a refresh-token exchange. */
export interface RotatedMcpOAuthGrant {
  readonly clientHost: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly id: McpOAuthGrantId;
  readonly organizationId: OrganizationId;
  readonly scopes: readonly [McpOAuthScope, ...McpOAuthScope[]];
  readonly userId: UserId;
}

/** Port: persistence for MCP OAuth authorization codes and hashed access/refresh token grants. */
export class McpOAuthStore extends Context.Service<
  McpOAuthStore,
  {
    readonly createAuthorizationCode: (input: {
      readonly clientHost: string;
      readonly clientId: string;
      readonly clientName: string;
      readonly codeChallenge: string;
      readonly codeHash: string;
      readonly expiresAt: DateTime.Utc;
      readonly organizationId: OrganizationId;
      readonly redirectUri: string;
      readonly scopes: readonly [McpOAuthScope, ...McpOAuthScope[]];
      readonly userId: UserId;
    }) => Effect.Effect<McpOAuthCodeId>;
    readonly consumeAuthorizationCode: (input: {
      readonly clientId: string;
      readonly codeChallenge: string;
      readonly codeHash: string;
      readonly now: DateTime.Utc;
      readonly redirectUri: string;
    }) => Effect.Effect<Option.Option<ConsumedMcpOAuthCode>>;
    /**
     * Atomically consumes a single-use authorization code and inserts the
     * resulting OAuth token grant inside one transaction serialized against
     * Organization membership removal, suspension, and 2FA policy changes.
     */
    readonly exchangeAuthorizationCodeForGrant: (input: {
      readonly accessTokenExpiresAt: DateTime.Utc;
      readonly accessTokenHash: string;
      readonly clientId: string;
      readonly codeChallenge: string;
      readonly codeHash: string;
      readonly now: DateTime.Utc;
      readonly redirectUri: string;
      readonly refreshTokenExpiresAt: DateTime.Utc;
      readonly refreshTokenHash: string;
    }) => Effect.Effect<Option.Option<ConsumedMcpOAuthCode>>;
    readonly createTokenGrant: (input: {
      readonly accessTokenExpiresAt: DateTime.Utc;
      readonly accessTokenHash: string;
      readonly clientHost: string;
      readonly clientId: string;
      readonly clientName: string;
      readonly organizationId: OrganizationId;
      readonly refreshTokenExpiresAt: DateTime.Utc;
      readonly refreshTokenHash: string;
      readonly scopes: readonly [McpOAuthScope, ...McpOAuthScope[]];
      readonly userId: UserId;
    }) => Effect.Effect<McpOAuthGrantId>;
    readonly findActiveGrantByAccessTokenHash: (
      accessTokenHash: string,
      now: DateTime.Utc
    ) => Effect.Effect<Option.Option<ActiveMcpOAuthGrant>>;
    readonly rotateRefreshToken: (input: {
      readonly clientId: string;
      readonly nextAccessTokenExpiresAt: DateTime.Utc;
      readonly nextAccessTokenHash: string;
      readonly nextRefreshTokenExpiresAt: DateTime.Utc;
      readonly nextRefreshTokenHash: string;
      readonly now: DateTime.Utc;
      readonly refreshTokenHash: string;
    }) => Effect.Effect<Option.Option<RotatedMcpOAuthGrant>>;
    readonly revokeByTokenHash: (
      tokenHash: string,
      now: DateTime.Utc,
      clientId?: string | undefined
    ) => Effect.Effect<void>;
    readonly touchGrantLastUsed: (
      id: McpOAuthGrantId,
      at: DateTime.Utc
    ) => Effect.Effect<void>;
    readonly listOrganizationGrants: Effect.Effect<
      readonly McpOAuthGrant[],
      never,
      CurrentOrganization
    >;
    readonly revokeOrganizationGrant: (
      id: McpOAuthGrantId
    ) => Effect.Effect<
      McpOAuthGrant,
      McpGrantNotFound | OrganizationNotFound | InsufficientRole,
      CurrentOrganization | CurrentUser
    >;
  }
>()("@repo/core/McpOAuthStore") {}

/**
 * Transactional guard passed by human-approval execution into `startSending`,
 * `schedule`, or `publish` so the target's SHA-256 snapshot digest is verified
 * under row lock and the approval row flips to `approved` inside the same
 * Postgres transaction as the target transition.
 */
export interface ApprovalCommitGuard<Target, E = never> {
  readonly claim: Effect.Effect<void, E, CurrentOrganization>;
  readonly onTargetChanged: Effect.Effect<never, E>;
  readonly verifyDigest: (target: Target) => Effect.Effect<void, E>;
}

/** Port: persistence for human-gated MCP approval requests (`mpa_…`). */
export class McpApprovals extends Context.Service<
  McpApprovals,
  {
    readonly create: (input: {
      readonly actionType: McpApprovalActionType;
      readonly clientId: string;
      readonly clientName: string;
      readonly expiresAt: DateTime.Utc;
      readonly payload: McpApprovalPayload;
      readonly requestedByUserId: UserId | null;
      readonly targetId: string;
    }) => Effect.Effect<McpApprovalRequest, never, CurrentOrganization>;
    readonly get: (
      id: McpApprovalRequestId,
      now: DateTime.Utc
    ) => Effect.Effect<
      McpApprovalRequest,
      McpApprovalNotFound,
      CurrentOrganization
    >;
    readonly list: (
      now: DateTime.Utc
    ) => Effect.Effect<
      readonly McpApprovalRequest[],
      never,
      CurrentOrganization
    >;
    readonly claimForApproval: (input: {
      readonly decidedByUserId: UserId;
      readonly id: McpApprovalRequestId;
      readonly note: string | null;
      readonly now: DateTime.Utc;
    }) => Effect.Effect<
      McpApprovalRequest,
      | McpApprovalNotFound
      | McpApprovalAlreadyDecided
      | McpApprovalExpired
      | InsufficientRole
      | OrganizationNotFound,
      CurrentOrganization
    >;
    readonly reject: (input: {
      readonly decidedByUserId: UserId;
      readonly id: McpApprovalRequestId;
      readonly note: string | null;
      readonly now: DateTime.Utc;
    }) => Effect.Effect<
      McpApprovalRequest,
      | McpApprovalNotFound
      | McpApprovalAlreadyDecided
      | McpApprovalExpired
      | InsufficientRole
      | OrganizationNotFound,
      CurrentOrganization
    >;
  }
>()("@repo/core/McpApprovals") {}
