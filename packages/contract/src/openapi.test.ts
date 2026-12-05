import type { OpenApi } from "effect/http-api";
import { describe, expect, it } from "vitest";

import { mailquiltOpenApiDocument } from "./openapi.ts";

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

const EXPECTED_BEARER_OPERATIONS = [
  "campaigns.cancel",
  "campaigns.cancelSchedule",
  "campaigns.countRecipients",
  "campaigns.create",
  "campaigns.get",
  "campaigns.list",
  "campaigns.pause",
  "campaigns.preview",
  "campaigns.report",
  "campaigns.resume",
  "campaigns.schedule",
  "campaigns.send",
  "campaigns.update",
  "contactFields.create",
  "contactFields.get",
  "contactFields.list",
  "contactFields.remove",
  "contactFields.update",
  "contactImports.get",
  "contactImports.list",
  "contactImports.skippedRows",
  "contactImports.start",
  "contactImports.upload",
  "contacts.create",
  "contacts.get",
  "contacts.list",
  "contacts.update",
  "images.list",
  "images.remove",
  "images.upload",
  "lists.addContacts",
  "lists.create",
  "lists.get",
  "lists.getSignupForm",
  "lists.list",
  "lists.update",
  "lists.updateSignupForm",
  "suppressions.add",
  "suppressions.list",
  "suppressions.remove",
  "templates.create",
  "templates.createCampaign",
  "templates.get",
  "templates.list",
  "templates.remove",
  "templates.update",
];

const EXPECTED_SESSION_ONLY_OPERATIONS = [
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
];

const EXPECTED_PUBLIC_OPERATIONS = [
  "health",
  "instance.setUp",
  "instance.status",
  "invitations.preview",
];

const collectOperations = (spec: OpenApi.OpenAPISpec) => {
  const operations = new Map<string, OpenApi.OpenAPISpecOperation>();

  for (const pathItem of Object.values(spec.paths)) {
    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];

      if (!operation) {
        continue;
      }

      operations.set(operation.operationId, operation);
    }
  }

  return operations;
};

describe("OpenAPI security metadata", () => {
  it("declares bearerAuth on API-key operations and omits it on session-only and public operations", () => {
    const spec = mailquiltOpenApiDocument();
    const operations = collectOperations(spec);

    expect(spec.components.securitySchemes).toHaveProperty("bearerAuth");
    expect(spec.security).toStrictEqual([]);

    const actualOperationIds = [...operations.keys()].toSorted();

    const expectedOperationIds = [
      ...EXPECTED_BEARER_OPERATIONS,
      ...EXPECTED_SESSION_ONLY_OPERATIONS,
      ...EXPECTED_PUBLIC_OPERATIONS,
    ].toSorted();

    expect(actualOperationIds).toStrictEqual(expectedOperationIds);

    for (const operationId of EXPECTED_BEARER_OPERATIONS) {
      expect(
        operations.get(operationId)?.security,
        `${operationId} should require bearerAuth`
      ).toStrictEqual([{ bearerAuth: [] }]);
    }

    for (const operationId of EXPECTED_SESSION_ONLY_OPERATIONS) {
      const operation = operations.get(operationId);

      expect(
        operation?.security,
        `${operationId} is session-only and must omit bearerAuth`
      ).toStrictEqual([]);
      expect(
        operation?.description,
        `${operationId} should document that it is session-only`
      ).toContain("Session-only");
    }

    for (const operationId of EXPECTED_PUBLIC_OPERATIONS) {
      expect(
        operations.get(operationId)?.security,
        `${operationId} is public and must omit bearerAuth`
      ).toStrictEqual([]);
    }
  });
});
