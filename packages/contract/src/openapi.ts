import type { ApiKeyScope } from "@repo/domain";
import { OpenApi } from "effect/http-api";

import { MailquiltApi } from "./api.ts";

const HTTP_METHODS = [
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
] as const satisfies readonly OpenApi.OpenAPISpecMethodName[];

interface ConditionalScopeRequirement {
  readonly scope: ApiKeyScope;
  readonly when: string;
}

interface ApiKeyOperationAuth {
  readonly scope: ApiKeyScope;
  readonly conditional?: readonly ConditionalScopeRequirement[];
}

const requireScope = (
  scope: ApiKeyScope,
  conditional?: readonly ConditionalScopeRequirement[]
) =>
  (conditional === undefined
    ? { scope }
    : { conditional, scope }) satisfies ApiKeyOperationAuth;

const API_KEY_OPERATION_SCOPES = new Map<string, ApiKeyOperationAuth>([
  ["campaigns.cancel", requireScope("campaigns:write")],
  ["campaigns.cancelSchedule", requireScope("campaigns:write")],
  ["campaigns.countRecipients", requireScope("campaigns:read")],
  ["campaigns.create", requireScope("campaigns:write")],
  ["campaigns.get", requireScope("campaigns:read")],
  ["campaigns.list", requireScope("campaigns:read")],
  ["campaigns.overview", requireScope("campaigns:read")],
  ["campaigns.pause", requireScope("campaigns:write")],
  [
    "campaigns.preview",
    requireScope("campaigns:read", [
      { scope: "contacts:read", when: "`contactId` is provided" },
    ]),
  ],
  ["campaigns.report", requireScope("campaigns:read")],
  ["campaigns.resume", requireScope("campaigns:write")],
  ["campaigns.schedule", requireScope("campaigns:write")],
  ["campaigns.send", requireScope("campaigns:write")],
  ["campaigns.update", requireScope("campaigns:write")],
  ["contactFields.create", requireScope("contacts:write")],
  ["contactFields.get", requireScope("contacts:read")],
  ["contactFields.list", requireScope("contacts:read")],
  ["contactFields.remove", requireScope("contacts:write")],
  ["contactFields.update", requireScope("contacts:write")],
  ["contactImports.get", requireScope("contacts:read")],
  ["contactImports.list", requireScope("contacts:read")],
  ["contactImports.skippedRows", requireScope("contacts:read")],
  [
    "contactImports.start",
    requireScope("contacts:write", [
      { scope: "lists:write", when: "`listIds` is non-empty" },
    ]),
  ],
  ["contactImports.upload", requireScope("contacts:write")],
  [
    "contacts.create",
    requireScope("contacts:write", [
      { scope: "lists:write", when: "`listIds` is non-empty" },
    ]),
  ],
  ["contacts.get", requireScope("contacts:read")],
  [
    "contacts.list",
    requireScope("contacts:read", [
      { scope: "lists:read", when: "`listId` is provided" },
    ]),
  ],
  ["contacts.update", requireScope("contacts:write")],
  ["images.list", requireScope("campaigns:read")],
  ["images.remove", requireScope("campaigns:write")],
  ["images.upload", requireScope("campaigns:write")],
  ["lists.addContacts", requireScope("lists:write")],
  ["lists.create", requireScope("lists:write")],
  ["lists.get", requireScope("lists:read")],
  ["lists.getSignupForm", requireScope("lists:read")],
  ["lists.list", requireScope("lists:read")],
  ["lists.update", requireScope("lists:write")],
  ["lists.updateSignupForm", requireScope("lists:write")],
  ["suppressions.add", requireScope("suppressions:write")],
  ["suppressions.list", requireScope("suppressions:read")],
  ["suppressions.remove", requireScope("suppressions:write")],
  ["templates.create", requireScope("campaigns:write")],
  ["templates.createCampaign", requireScope("campaigns:write")],
  ["templates.get", requireScope("campaigns:read")],
  ["templates.list", requireScope("campaigns:read")],
  ["templates.remove", requireScope("campaigns:write")],
  ["templates.update", requireScope("campaigns:write")],
]);

const SESSION_ONLY_OPERATIONS = new Set([
  "apiKeys.create",
  "apiKeys.list",
  "apiKeys.revoke",
  "campaigns.testSend",
  "contacts.export",
  "instance.listOrganizations",
  "instance.settings",
  "instance.suspendOrganization",
  "instance.unsuspendOrganization",
  "instance.update",
  "instance.updateSignUp",
  "instance.updateSystemMailer",
  "instance.updateTelemetry",
  "invitations.accept",
  "invitations.acceptPending",
  "invitations.create",
  "invitations.list",
  "invitations.listPending",
  "invitations.resend",
  "invitations.revoke",
  "members.list",
  "members.remove",
  "members.updateRole",
  "organizations.create",
  "organizations.delete",
  "organizations.get",
  "organizations.list",
  "organizations.updatePostalAddress",
  "organizations.updateTrackingDomain",
  "providerConnections.create",
  "providerConnections.createSesDomainIdentity",
  "providerConnections.createSesSetupSession",
  "providerConnections.delete",
  "providerConnections.getSesSetupSession",
  "providerConnections.inspect",
  "providerConnections.list",
  "providerConnections.makeCampaignDefault",
  "providerConnections.sendTestEmail",
  "providerConnections.sesNotificationsUrl",
  "providerConnections.update",
  "securityEvents.list",
  "sendingDomains.check",
  "sendingDomains.create",
  "sendingDomains.get",
  "sendingDomains.list",
  "sendingDomains.publishCloudflareDns",
  "sendingDomains.remove",
  "sendingDomains.update",
]);

const appendDescription = (existing: string | undefined, note: string) =>
  existing ? `${existing}\n\n${note}` : note;

const describeApiKeyAuth = (auth: ApiKeyOperationAuth) => {
  const base = `Requires a signed-in session or an Organization API key with the \`${auth.scope}\` scope.`;

  if (auth.conditional === undefined || auth.conditional.length === 0) {
    return base;
  }

  const extras = auth.conditional.map(
    (entry) => `Also requires the \`${entry.scope}\` scope when ${entry.when}.`
  );

  return `${base} ${extras.join(" ")}`;
};

const annotateOperation = (operation: OpenApi.OpenAPISpecOperation) => {
  const auth = API_KEY_OPERATION_SCOPES.get(operation.operationId);

  if (auth !== undefined) {
    return {
      ...operation,
      description: appendDescription(
        operation.description,
        describeApiKeyAuth(auth)
      ),
      security: [{ bearerAuth: [] }],
    };
  }

  if (SESSION_ONLY_OPERATIONS.has(operation.operationId)) {
    return {
      ...operation,
      description: appendDescription(
        operation.description,
        "Session-only endpoint. Requires a signed-in browser session; API keys are rejected with 401 SignInRequired."
      ),
      security: [],
    };
  }

  return operation;
};

const annotatePaths = (paths: OpenApi.OpenAPISpecPaths) => {
  const updated: OpenApi.OpenAPISpecPaths = {};

  for (const [path, pathItem] of Object.entries(paths)) {
    const nextItem: OpenApi.OpenAPISpecPathItem = { ...pathItem };

    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];

      if (!operation) {
        continue;
      }

      nextItem[method] = annotateOperation(operation);
    }

    updated[path] = nextItem;
  }

  return updated;
};

/**
 * Generates the OpenAPI 3.1 document for `MailquiltApi`, including the
 * `bearerAuth` HTTP security scheme for `mq_…` API keys and per-operation
 * security metadata distinguishing API-key operations from session-only
 * and public operations.
 */
export const mailquiltOpenApiDocument = () => {
  const spec = OpenApi.fromApi(MailquiltApi);

  return {
    ...spec,
    components: {
      ...spec.components,
      securitySchemes: {
        ...spec.components.securitySchemes,
        bearerAuth: {
          bearerFormat: "mq_...",
          description:
            "Organization-scoped API key prefixed with `mq_`. Server-to-server only (no CORS); rate-limited to 600 requests per minute per key. Only operations declaring `bearerAuth` accept API keys; session-only endpoints reject API keys with `401 SignInRequired`.",
          scheme: "bearer",
          type: "http",
        },
      },
    },
    paths: annotatePaths(spec.paths),
  } satisfies OpenApi.OpenAPISpec;
};
