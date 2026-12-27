import { Banner, Button, LinkButton } from "@cloudflare/kumo";
import { OrganizationIdSchema } from "@repo/domain";
import type { McpOAuthScope, OrganizationId } from "@repo/domain";
import { useQuery } from "@tanstack/react-query";
import { Option, Schema } from "effect";
import { useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { callApi } from "../api.ts";
import { useRetryableSession } from "../auth/auth-client.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import {
  ArrowSquareOutIcon,
  LockSimpleIcon,
  WarningCircleIcon,
} from "../icons/icons.tsx";
import { AuthHeading, AuthLayout } from "../layout/auth-layout.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { PatchLoader } from "../layout/empty-state.tsx";
import { PageLoadFailed, PageLoading } from "../layout/page-states.tsx";
import { CardRadioGroup, Radio } from "../layout/radio.tsx";
import { Redirect } from "../layout/redirect.tsx";
import { useMcpAuthorizeDecision, useMcpAuthorizePreview } from "./mcp-api.ts";
import type {
  McpAuthorizeQueryParams,
  MutableAuthorizeDecisionPayload,
} from "./mcp-api.ts";
import { organizationsQueryKey } from "./organizations.tsx";
import { ROLE_LABELS } from "./roles.ts";

const SCOPE_DETAILS: Record<
  McpOAuthScope,
  { readonly description: string; readonly label: string }
> = {
  "mcp:read": {
    description:
      "Inspect domains, providers, delivery diagnostics, campaign preflight, and automation runs.",
    label: "Read workspace diagnostics",
  },
  "mcp:write": {
    description:
      "Create or edit drafts and submit bulk send or automation activation requests for approval.",
    label: "Edit drafts & request approvals",
  },
};

const authorizeErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "This OAuth authorization request could not be verified. Check the client configuration and try again.",
    overrides: {
      BillingAccountReadOnly:
        "This organization is currently read-only. Choose another organization or reactivate billing first.",
      McpOAuthInvalidClient: (err) =>
        err.message ||
        "The requesting client’s metadata document or redirect URI could not be verified.",
      McpOAuthInvalidRequest: (err) =>
        err.message ||
        "This authorization request is missing required PKCE S256 or OAuth 2.1 parameters.",
      McpOAuthInvalidScope: (err) =>
        err.message ||
        "The client requested an unsupported or disallowed scope.",
      OrganizationSuspended:
        "This organization is suspended and cannot authorize new MCP clients.",
    },
  });

const buildCurrentAuthorizeNextPath = (params: McpAuthorizeQueryParams) => {
  const search = new URLSearchParams();
  search.set("client_id", params.client_id);
  search.set("redirect_uri", params.redirect_uri);
  search.set("code_challenge", params.code_challenge);
  search.set("code_challenge_method", params.code_challenge_method);
  search.set("response_type", params.response_type);

  if (params.resource !== undefined && params.resource !== "") {
    search.set("resource", params.resource);
  }

  if (params.scope !== undefined && params.scope !== "") {
    search.set("scope", params.scope);
  }

  if (params.state !== undefined && params.state !== "") {
    search.set("state", params.state);
  }

  return `/oauth/authorize?${search.toString()}`;
};

const decodeOrgId = Schema.decodeUnknownOption(OrganizationIdSchema);

const navigateExternal = (targetUrl: string) => {
  globalThis.location.assign(targetUrl);
};

const hasMissingAuthorizeParams = (params: McpAuthorizeQueryParams) =>
  params.client_id === "" ||
  params.redirect_uri === "" ||
  params.code_challenge === "" ||
  params.code_challenge_method === "" ||
  params.response_type === "";

const buildDecisionRequest = (
  choice: "approve" | "deny",
  params: McpAuthorizeQueryParams,
  verified: { readonly clientId: string; readonly redirectUri: string },
  selectedOrgId: OrganizationId | ""
) => {
  const requestPayload: MutableAuthorizeDecisionPayload = {
    clientId: verified.clientId,
    codeChallenge: params.code_challenge,
    codeChallengeMethod: "S256",
    decision: choice,
    redirectUri: verified.redirectUri,
    responseType: "code",
  };

  if (choice === "approve" && selectedOrgId !== "") {
    requestPayload.organizationId = selectedOrgId;
  }

  if (params.resource !== undefined) {
    requestPayload.resource = params.resource;
  }

  if (params.scope !== undefined) {
    requestPayload.scope = params.scope;
  }

  if (params.state !== undefined) {
    requestPayload.state = params.state;
  }

  return requestPayload;
};

const BlockedAuthorizeView = ({
  description,
  message,
  title,
}: {
  readonly description: string;
  readonly message: string;
  readonly title: string;
}) => (
  <AuthLayout>
    <AuthHeading description={description}>{title}</AuthHeading>
    <Banner icon={<WarningCircleIcon />} variant="error">
      {message}
    </Banner>
    <div className="mt-6">
      <LinkButton
        className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
        href="/"
      >
        Back to Mailquilt
      </LinkButton>
    </div>
  </AuthLayout>
);

const resolveSelectedOrgId = (
  chosenOrg: {
    readonly orgId: OrganizationId;
    readonly userId: string;
  } | null,
  currentUserId: string | undefined,
  orgList: readonly { readonly id: OrganizationId }[]
) => {
  if (chosenOrg !== null && chosenOrg.userId === currentUserId) {
    return chosenOrg.orgId;
  }

  return orgList[0]?.id ?? "";
};

const AuthorizeOrganizationsFailed = ({
  busy,
  onRetry,
}: {
  readonly busy: boolean;
  readonly onRetry: () => void;
}) => (
  <AuthLayout>
    <AuthHeading description="Mailquilt couldn’t load your organizations.">
      Authorize MCP client
    </AuthHeading>
    <Banner icon={<WarningCircleIcon />} variant="error">
      Check your connection and try loading your organizations again.
    </Banner>
    <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
      <BusyButton
        busy={busy}
        busyLabel="Retrying…"
        className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
        onClick={onRetry}
        type="button"
        variant="primary"
      >
        Try again
      </BusyButton>
      <LinkButton
        className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
        href="/"
        variant="secondary"
      >
        Back to Mailquilt
      </LinkButton>
    </div>
  </AuthLayout>
);

export const McpOAuthAuthorizePage = ({
  onRedirect = navigateExternal,
  params,
}: {
  readonly onRedirect?: (targetUrl: string) => void;
  readonly params: McpAuthorizeQueryParams;
}) => {
  const session = useRetryableSession();
  const currentUserId = session.data?.user?.id;
  const signedIn = currentUserId !== undefined;
  const missingRequired = hasMissingAuthorizeParams(params);

  const preview = useMcpAuthorizePreview(params, signedIn && !missingRequired);

  const organizations = useQuery({
    enabled: signedIn,
    queryFn: ({ signal }) =>
      callApi((client) => client.organizations.list(), signal),
    queryKey:
      currentUserId === undefined
        ? (["organizations", "none"] as const)
        : organizationsQueryKey(currentUserId),
  });

  const decision = useMcpAuthorizeDecision();

  const [chosenOrg, setChosenOrg] = useState<{
    readonly orgId: OrganizationId;
    readonly userId: string;
  } | null>(null);

  const orgList = organizations.data ?? [];

  const selectedOrgId = resolveSelectedOrgId(chosenOrg, currentUserId, orgList);

  if (session.isLoadingFirstTime) {
    return <PageLoading />;
  }

  if (session.isFailed) {
    return (
      <PageLoadFailed
        description="Check your connection, then try again."
        onRetry={() => session.retry()}
        retrying={session.isRetrying}
        title="Mailquilt couldn’t check your session"
      />
    );
  }

  if (!signedIn) {
    return (
      <Redirect
        search={{ next: buildCurrentAuthorizeNextPath(params) }}
        to="/sign-in"
      />
    );
  }

  if (missingRequired) {
    return (
      <BlockedAuthorizeView
        description="This OAuth authorization link is incomplete."
        message="Required OAuth 2.1 parameters (client_id, redirect_uri, response_type, code_challenge, and code_challenge_method=S256) are missing. Restart the connection from your MCP client."
        title="Invalid authorization request"
      />
    );
  }

  if (preview.isPending || organizations.isPending) {
    return (
      <AuthLayout>
        <AuthHeading description="Verifying client metadata document and redirect URI.">
          Authorize MCP client
        </AuthHeading>
        <div className="flex items-center justify-center py-8">
          <output aria-label="Loading">
            <PatchLoader />
          </output>
        </div>
      </AuthLayout>
    );
  }

  if (preview.isError) {
    return (
      <BlockedAuthorizeView
        description="Mailquilt could not verify the requesting MCP client."
        message={authorizeErrorMessage(preview.error)}
        title="Authorization blocked"
      />
    );
  }

  if (organizations.isError) {
    return (
      <AuthorizeOrganizationsFailed
        busy={organizations.isFetching}
        onRetry={() => {
          void organizations.refetch();
        }}
      />
    );
  }

  const verified = preview.data;
  const hasWriteScope = verified.scopes.includes("mcp:write");

  const handleDecision = (choice: "approve" | "deny") => {
    if (decision.isPending) {
      return;
    }

    if (choice === "approve" && selectedOrgId === "") {
      return;
    }

    decision.mutate(
      buildDecisionRequest(choice, params, verified, selectedOrgId),
      {
        onSuccess: (result) => {
          onRedirect(result.redirectTo);
        },
      }
    );
  };

  return (
    <AuthLayout compact>
      <AuthHeading
        compact
        description="Review the verified client identity, target organization, and requested scopes before granting access."
      >
        Authorize {verified.clientName}
      </AuthHeading>

      <div className="space-y-4">
        <div className="rounded-lg border border-kumo-hairline bg-kumo-recessed px-3.5 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium text-kumo-strong">
              <LockSimpleIcon className="size-4 text-kumo-subtle" />
              <span>Verified client host</span>
            </div>
            <SquareChip className="mq-inline-mono">
              {verified.clientHost}
            </SquareChip>
          </div>
          <p className="mt-1 text-xs break-all text-kumo-subtle">
            {verified.clientId}
          </p>
          {verified.clientUri === null ? null : (
            <a
              className="mt-1.5 inline-flex min-h-6 items-center gap-1 text-xs font-medium text-kumo-strong underline decoration-kumo-hairline underline-offset-4 hover:decoration-kumo-line"
              href={verified.clientUri}
              rel="noopener noreferrer"
              target="_blank"
            >
              Visit client site
              <ArrowSquareOutIcon className="size-3.5" />
            </a>
          )}
        </div>

        <section aria-label="Requested scopes">
          <h2 className="text-sm font-medium text-kumo-strong">
            Requested permissions
          </h2>
          <ul className="mt-1.5 divide-y divide-kumo-hairline rounded-lg border border-kumo-hairline bg-kumo-base">
            {verified.scopes.map((scope) => {
              const info = SCOPE_DETAILS[scope];

              return (
                <li className="p-3" key={scope}>
                  <div className="flex flex-wrap items-center gap-2">
                    <SquareChip
                      className="mq-inline-mono"
                      tone={scope === "mcp:write" ? "strong" : "default"}
                    >
                      {scope}
                    </SquareChip>
                    <span className="text-sm font-medium text-kumo-strong">
                      {info.label}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-kumo-subtle">
                    {info.description}
                  </p>
                </li>
              );
            })}
          </ul>
          <p className="mt-1.5 text-xs text-kumo-subtle">
            {hasWriteScope
              ? "Human approval gate stays active: bulk campaign sends and live automation activations still require separate approval in Settings."
              : "Read-only access: this client cannot edit drafts, start campaigns, or change automations."}
          </p>
        </section>

        <section aria-label="Organization">
          {orgList.length === 0 ? (
            <Banner icon={<WarningCircleIcon />} variant="alert">
              You don’t belong to an organization yet. Create an organization on
              Home before authorizing an MCP client.
            </Banner>
          ) : (
            <CardRadioGroup
              legend="Choose organization"
              onValueChange={(value) => {
                const parsed = decodeOrgId(value);

                if (Option.isSome(parsed) && currentUserId !== undefined) {
                  setChosenOrg({ orgId: parsed.value, userId: currentUserId });
                }
              }}
              value={selectedOrgId}
            >
              {orgList.map((org) => (
                <Radio.Item
                  description={`Your role: ${ROLE_LABELS[org.role]}`}
                  key={org.id}
                  label={org.name}
                  value={org.id}
                />
              ))}
            </CardRadioGroup>
          )}
        </section>

        {decision.isError ? (
          <Banner icon={<WarningCircleIcon />} variant="error">
            {authorizeErrorMessage(decision.error)}
          </Banner>
        ) : null}

        <div className="flex flex-col-reverse gap-2.5 pt-1 sm:flex-row sm:items-center sm:justify-end">
          <Button
            className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
            disabled={decision.isPending}
            onClick={() => {
              handleDecision("deny");
            }}
            type="button"
            variant="secondary"
          >
            Deny
          </Button>
          <BusyButton
            busy={decision.isPending}
            busyLabel="Authorizing…"
            className="max-sm:h-11 max-sm:w-full max-sm:justify-center"
            disabled={orgList.length === 0 || selectedOrgId === ""}
            onClick={() => {
              handleDecision("approve");
            }}
            type="button"
            variant="primary"
          >
            Approve access
          </BusyButton>
        </div>
      </div>
    </AuthLayout>
  );
};
