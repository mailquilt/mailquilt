import type {
  McpApprovalRequestId,
  McpOAuthGrantId,
  OrganizationId,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Effect } from "effect";

import { isApiErrorTag } from "../api-errors.ts";
import { callApi } from "../api.ts";
import { invalidateAllBillingQueries } from "../billing/billing-api.ts";
import { invalidateSidebarCounts } from "./sidebar-counts-api.ts";

const mcpGrantsKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "mcp", "grants"] as const;

const mcpApprovalsKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "mcp", "approvals"] as const;

export interface McpAuthorizeQueryParams {
  readonly client_id: string;
  readonly code_challenge: string;
  readonly code_challenge_method: string;
  readonly redirect_uri: string;
  readonly resource?: string | undefined;
  readonly response_type: string;
  readonly scope?: string | undefined;
  readonly state?: string | undefined;
}

interface MutableAuthorizePreviewQuery {
  client_id: string;
  code_challenge: string;
  code_challenge_method: string;
  redirect_uri: string;
  resource?: string;
  response_type: string;
  scope?: string;
  state?: string;
}

const buildAuthorizePreviewQuery = (query: McpAuthorizeQueryParams) => {
  const result: MutableAuthorizePreviewQuery = {
    client_id: query.client_id,
    code_challenge: query.code_challenge,
    code_challenge_method: query.code_challenge_method,
    redirect_uri: query.redirect_uri,
    response_type: query.response_type,
  };

  if (query.resource !== undefined) {
    result.resource = query.resource;
  }

  if (query.scope !== undefined) {
    result.scope = query.scope;
  }

  if (query.state !== undefined) {
    result.state = query.state;
  }

  return result;
};

export interface MutableAuthorizeDecisionPayload {
  clientId: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  decision: "approve" | "deny";
  organizationId?: OrganizationId;
  redirectUri: string;
  resource?: string;
  responseType: "code";
  scope?: string;
  state?: string;
}

const buildAuthorizeDecisionPayload = (payload: {
  readonly clientId: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: "S256";
  readonly decision: "approve" | "deny";
  readonly organizationId?: OrganizationId | undefined;
  readonly redirectUri: string;
  readonly resource?: string | undefined;
  readonly responseType: "code";
  readonly scope?: string | undefined;
  readonly state?: string | undefined;
}) => {
  const body: MutableAuthorizeDecisionPayload = {
    clientId: payload.clientId,
    codeChallenge: payload.codeChallenge,
    codeChallengeMethod: payload.codeChallengeMethod,
    decision: payload.decision,
    redirectUri: payload.redirectUri,
    responseType: payload.responseType,
  };

  if (payload.organizationId !== undefined) {
    body.organizationId = payload.organizationId;
  }

  if (payload.resource !== undefined) {
    body.resource = payload.resource;
  }

  if (payload.scope !== undefined) {
    body.scope = payload.scope;
  }

  if (payload.state !== undefined) {
    body.state = payload.state;
  }

  return body;
};

export const useMcpAuthorizePreview = (
  query: McpAuthorizeQueryParams,
  enabled: boolean
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }: { readonly signal: AbortSignal }) =>
      callApi(
        (client) =>
          client.mcp.previewAuthorize({
            query: buildAuthorizePreviewQuery(query),
          }),
        signal
      ),
    queryKey: [
      "mcp",
      "authorize",
      "preview",
      query.client_id,
      query.redirect_uri,
      query.code_challenge,
      query.code_challenge_method,
      query.response_type,
      query.resource ?? "",
      query.scope ?? "",
      query.state ?? "",
    ] as const,
    retry: false,
  });

export const useMcpAuthorizeDecision = () =>
  useMutation({
    mutationFn: (payload: {
      readonly clientId: string;
      readonly codeChallenge: string;
      readonly codeChallengeMethod: "S256";
      readonly decision: "approve" | "deny";
      readonly organizationId?: OrganizationId | undefined;
      readonly redirectUri: string;
      readonly resource?: string | undefined;
      readonly responseType: "code";
      readonly scope?: string | undefined;
      readonly state?: string | undefined;
    }) =>
      callApi((client) =>
        client.mcp.decideAuthorize({
          payload: buildAuthorizeDecisionPayload(payload),
        })
      ),
  });

export const useMcpGrants = (organizationId: OrganizationId, enabled = true) =>
  useQuery({
    enabled,
    queryFn: ({ signal }: { readonly signal: AbortSignal }) =>
      callApi(
        (client) => client.mcp.listGrants({ params: { organizationId } }),
        signal
      ),
    queryKey: mcpGrantsKey(organizationId),
  });

export const useRevokeMcpGrant = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (grantId: McpOAuthGrantId) =>
      callApi((client) =>
        client.mcp
          .revokeGrant({ params: { grantId, organizationId } })
          .pipe(Effect.catchTag("McpGrantNotFound", () => Effect.void))
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: mcpGrantsKey(organizationId),
      });
    },
  });
};

export const useMcpApprovals = (
  organizationId: OrganizationId,
  enabled = true
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }: { readonly signal: AbortSignal }) =>
      callApi(
        (client) => client.mcp.listApprovals({ params: { organizationId } }),
        signal
      ),
    queryKey: mcpApprovalsKey(organizationId),
  });

export const useApproveMcpApproval = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      approvalId,
      note,
    }: {
      readonly approvalId: McpApprovalRequestId;
      readonly note?: string | null | undefined;
    }) =>
      callApi((client) =>
        client.mcp.approveApproval({
          params: { approvalId, organizationId },
          payload: note ? { note } : {},
        })
      ),
    onError: (error) => {
      if (isApiErrorTag(error, "PlanVolumeLimitReached")) {
        void invalidateAllBillingQueries(queryClient);
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: mcpApprovalsKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: ["organizations", organizationId, "campaigns"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["organizations", organizationId, "automations"],
      });
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

export const useRejectMcpApproval = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      approvalId,
      note,
    }: {
      readonly approvalId: McpApprovalRequestId;
      readonly note?: string | null | undefined;
    }) =>
      callApi((client) =>
        client.mcp.rejectApproval({
          params: { approvalId, organizationId },
          payload: note ? { note } : {},
        })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: mcpApprovalsKey(organizationId),
      });
    },
  });
};
