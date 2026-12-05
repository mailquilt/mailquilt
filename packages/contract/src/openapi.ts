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

const API_KEY_OPERATION_SCOPES = new Map<string, string>([
  ["campaigns.cancel", "campaigns:write"],
  ["campaigns.cancelSchedule", "campaigns:write"],
  ["campaigns.countRecipients", "campaigns:read"],
  ["campaigns.create", "campaigns:write"],
  ["campaigns.get", "campaigns:read"],
  ["campaigns.list", "campaigns:read"],
  ["campaigns.pause", "campaigns:write"],
  ["campaigns.preview", "campaigns:read"],
  ["campaigns.report", "campaigns:read"],
  ["campaigns.resume", "campaigns:write"],
  ["campaigns.schedule", "campaigns:write"],
  ["campaigns.send", "campaigns:write"],
  ["campaigns.update", "campaigns:write"],
  ["contactFields.create", "contacts:write"],
  ["contactFields.get", "contacts:read"],
  ["contactFields.list", "contacts:read"],
  ["contactFields.remove", "contacts:write"],
  ["contactFields.update", "contacts:write"],
  ["contactImports.get", "contacts:read"],
  ["contactImports.list", "contacts:read"],
  ["contactImports.skippedRows", "contacts:read"],
  ["contactImports.start", "contacts:write"],
  ["contactImports.upload", "contacts:write"],
  ["contacts.create", "contacts:write"],
  ["contacts.get", "contacts:read"],
  ["contacts.list", "contacts:read"],
  ["contacts.update", "contacts:write"],
  ["images.list", "campaigns:read"],
  ["images.remove", "campaigns:write"],
  ["images.upload", "campaigns:write"],
  ["lists.addContacts", "lists:write"],
  ["lists.create", "lists:write"],
  ["lists.get", "lists:read"],
  ["lists.getSignupForm", "lists:read"],
  ["lists.list", "lists:read"],
  ["lists.update", "lists:write"],
  ["lists.updateSignupForm", "lists:write"],
  ["suppressions.add", "suppressions:write"],
  ["suppressions.list", "suppressions:read"],
  ["suppressions.remove", "suppressions:write"],
  ["templates.create", "campaigns:write"],
  ["templates.createCampaign", "campaigns:write"],
  ["templates.get", "campaigns:read"],
  ["templates.list", "campaigns:read"],
  ["templates.remove", "campaigns:write"],
  ["templates.update", "campaigns:write"],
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
  "invitations.accept",
  "invitations.create",
  "invitations.list",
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
  "providerConnections.delete",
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
  "sendingDomains.remove",
]);

const appendDescription = (existing: string | undefined, note: string) =>
  existing ? `${existing}\n\n${note}` : note;

const annotateOperation = (operation: OpenApi.OpenAPISpecOperation) => {
  const scope = API_KEY_OPERATION_SCOPES.get(operation.operationId);

  if (scope !== undefined) {
    return {
      ...operation,
      description: appendDescription(
        operation.description,
        `Requires a signed-in session or an Organization API key with the \`${scope}\` scope.`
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
