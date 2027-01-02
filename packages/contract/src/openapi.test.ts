import type { ApiKeyScope } from "@repo/domain";
import { API_KEY_SCOPES } from "@repo/domain";
import { Option, Schema } from "effect";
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

const EXPECTED_BEARER_OPERATION_SCOPES: ReadonlyMap<
  string,
  readonly ApiKeyScope[]
> = new Map([
  ["analytics.growth", ["campaigns:read", "contacts:read", "lists:read"]],
  ["analytics.transactional", ["transactional:read"]],
  ["automations.archive", ["automations:write"]],
  ["automations.create", ["automations:write"]],
  ["automations.get", ["automations:read"]],
  ["automations.getRunSteps", ["automations:read"]],
  ["automations.getStepCounts", ["automations:read"]],
  ["automations.list", ["automations:read"]],
  ["automations.listRuns", ["automations:read", "contacts:read"]],
  ["automations.pause", ["automations:write"]],
  ["automations.publish", ["automations:write"]],
  ["automations.remove", ["automations:write"]],
  ["automations.resume", ["automations:write"]],
  ["automations.simulate", ["automations:read", "contacts:read"]],
  ["automations.testSend", ["automations:write"]],
  ["automations.update", ["automations:write"]],
  ["campaigns.cancel", ["campaigns:write"]],
  ["campaigns.cancelSchedule", ["campaigns:write"]],
  ["campaigns.countRecipients", ["campaigns:read"]],
  ["campaigns.create", ["campaigns:write"]],
  ["campaigns.createLiveReportLink", ["campaigns:write"]],
  ["campaigns.createProofingComment", ["campaigns:write"]],
  ["campaigns.createProofingLink", ["campaigns:write"]],
  ["campaigns.delete", ["campaigns:write"]],
  ["campaigns.deleteProofingComment", ["campaigns:write"]],
  ["campaigns.duplicate", ["campaigns:write"]],
  ["campaigns.get", ["campaigns:read"]],
  ["campaigns.getProofing", ["campaigns:read"]],
  ["campaigns.issues", ["campaigns:read", "contacts:read"]],
  ["campaigns.list", ["campaigns:read"]],
  ["campaigns.overview", ["campaigns:read"]],
  ["campaigns.pause", ["campaigns:write"]],
  ["campaigns.pickAbWinner", ["campaigns:write"]],
  ["campaigns.preflight", ["campaigns:read"]],
  ["campaigns.preview", ["campaigns:read", "contacts:read"]],
  ["campaigns.report", ["campaigns:read"]],
  ["campaigns.resolveProofingComment", ["campaigns:write"]],
  ["campaigns.resume", ["campaigns:write"]],
  ["campaigns.revokeLiveReportLink", ["campaigns:write"]],
  ["campaigns.revokeProofingLink", ["campaigns:write"]],
  ["campaigns.schedule", ["campaigns:write"]],
  ["campaigns.send", ["campaigns:write"]],
  ["campaigns.update", ["campaigns:write"]],
  ["campaigns.updateArchive", ["campaigns:write"]],
  ["contactFields.create", ["contacts:write"]],
  ["contactFields.get", ["contacts:read"]],
  ["contactFields.list", ["contacts:read"]],
  ["contactFields.remove", ["contacts:write"]],
  ["contactFields.update", ["contacts:write"]],
  ["contactImports.discard", ["contacts:write"]],
  ["contactImports.exportSkippedRows", ["contacts:read"]],
  ["contactImports.get", ["contacts:read"]],
  ["contactImports.list", ["contacts:read"]],
  ["contactImports.skippedRows", ["contacts:read"]],
  ["contactImports.start", ["contacts:write", "lists:write"]],
  ["contactImports.upload", ["contacts:write"]],
  ["contactImports.verificationEstimate", ["contacts:read"]],
  ["contacts.addTag", ["contacts:write", "tags:write"]],
  ["contacts.attachTags", ["contacts:write", "tags:write"]],
  ["contacts.consentEvents", ["contacts:read"]],
  ["contacts.create", ["contacts:write", "lists:write"]],
  ["contacts.detachTags", ["contacts:write", "tags:write"]],
  ["contacts.exportContact", ["contacts:read", "events:read"]],
  ["contacts.get", ["contacts:read"]],
  ["contacts.identify", ["contacts:write", "lists:write"]],
  ["contacts.list", ["contacts:read", "lists:read", "tags:read"]],
  ["contacts.remove", ["contacts:write"]],
  ["contacts.removeTag", ["contacts:write", "tags:write"]],
  ["contacts.timeline", ["contacts:read", "events:read", "transactional:read"]],
  ["contacts.sendReconfirmation", ["contacts:write"]],
  ["contacts.unsubscribe", ["contacts:write"]],
  ["contacts.updateSubscriptionConsent", ["contacts:write"]],
  ["contacts.update", ["contacts:write"]],
  ["contentBlocks.create", ["templates:write", "campaigns:write"]],
  ["contentBlocks.get", ["templates:read", "campaigns:read"]],
  ["contentBlocks.list", ["templates:read", "campaigns:read"]],
  ["contentBlocks.remove", ["templates:write", "campaigns:write"]],
  ["contentBlocks.sync", ["templates:write", "campaigns:write"]],
  ["contentBlocks.update", ["templates:write", "campaigns:write"]],
  ["contentBlocks.usage", ["templates:read", "campaigns:read"]],
  ["events.create", ["events:write"]],
  ["events.listForContact", ["events:read"]],
  ["events.listNames", ["events:read"]],
  ["events.track", ["events:write"]],
  ["images.list", ["campaigns:read"]],
  ["images.remove", ["campaigns:write"]],
  ["images.upload", ["campaigns:write"]],
  ["lists.addContacts", ["lists:write"]],
  ["lists.create", ["lists:write"]],
  ["lists.get", ["lists:read"]],
  ["lists.getSignupForm", ["lists:read"]],
  ["lists.list", ["lists:read"]],
  ["lists.remove", ["lists:write"]],
  ["lists.resendConfirmation", ["lists:write"]],
  ["lists.update", ["lists:write"]],
  ["lists.updateSignupForm", ["lists:write"]],
  ["segments.contacts", ["segments:read", "contacts:read"]],
  ["segments.create", ["segments:write"]],
  ["segments.get", ["segments:read"]],
  ["segments.list", ["segments:read"]],
  ["segments.preview", ["segments:read", "contacts:read"]],
  ["segments.remove", ["segments:write"]],
  ["segments.update", ["segments:write"]],
  ["suppressions.add", ["suppressions:write"]],
  ["suppressions.export", ["suppressions:read"]],
  ["suppressions.list", ["suppressions:read"]],
  ["suppressions.remove", ["suppressions:write"]],
  ["tags.create", ["tags:write"]],
  ["tags.get", ["tags:read"]],
  ["tags.list", ["tags:read"]],
  ["tags.remove", ["tags:write"]],
  ["tags.update", ["tags:write"]],
  ["templates.create", ["templates:write", "campaigns:write"]],
  ["templates.createCampaign", ["campaigns:write"]],
  ["templates.createProofingComment", ["templates:write", "campaigns:write"]],
  ["templates.createProofingLink", ["templates:write", "campaigns:write"]],
  ["templates.deleteProofingComment", ["templates:write", "campaigns:write"]],
  ["templates.get", ["templates:read", "campaigns:read"]],
  ["templates.getProofing", ["templates:read", "campaigns:read"]],
  ["templates.getVersion", ["templates:read", "campaigns:read"]],
  ["templates.import", ["templates:write", "campaigns:write"]],
  ["templates.list", ["templates:read", "campaigns:read"]],
  ["templates.listVersions", ["templates:read", "campaigns:read"]],
  ["templates.publish", ["templates:write", "campaigns:write"]],
  ["templates.remove", ["templates:write", "campaigns:write"]],
  ["templates.resolveProofingComment", ["templates:write", "campaigns:write"]],
  ["templates.revokeProofingLink", ["templates:write", "campaigns:write"]],
  ["templates.rollback", ["templates:write", "campaigns:write"]],
  ["templates.update", ["templates:write", "campaigns:write"]],
  ["transactional.cancel", ["transactional:send"]],
  ["transactional.get", ["transactional:read"]],
  ["transactional.list", ["transactional:read"]],
  ["transactional.replay", ["transactional:send"]],
  ["transactional.reschedule", ["transactional:send"]],
  ["transactional.send", ["transactional:send"]],
  ["transactional.sendBatch", ["transactional:send"]],
  ["outboundWebhooks.create", ["webhooks:write"]],
  ["outboundWebhooks.get", ["webhooks:read"]],
  ["outboundWebhooks.list", ["webhooks:read"]],
  ["outboundWebhooks.listDeliveries", ["webhooks:read"]],
  ["outboundWebhooks.remove", ["webhooks:write"]],
  ["outboundWebhooks.retryDelivery", ["webhooks:write"]],
  ["outboundWebhooks.rotateSecret", ["webhooks:write"]],
  ["outboundWebhooks.test", ["webhooks:write"]],
  ["outboundWebhooks.update", ["webhooks:write"]],
  ["sunsetPolicies.createWinBackAutomation", ["automations:write"]],
  ["sunsetPolicies.get", ["contacts:read"]],
  ["sunsetPolicies.preview", ["contacts:read", "lists:read", "tags:read"]],
  ["sunsetPolicies.update", ["contacts:write", "lists:read", "tags:read"]],
]);

const EXPECTED_SESSION_ONLY_OPERATIONS = [
  "account.confirmStepUp",
  "account.getOnboardingEmailPreferences",
  "account.getUiLocale",
  "account.stepUpStatus",
  "account.updateOnboardingEmailPreferences",
  "account.updateUiLocale",
  "apiKeys.create",
  "apiKeys.list",
  "apiKeys.revoke",
  "billing.createCheckout",
  "billing.createPortal",
  "billing.extendTrial",
  "billing.get",
  "billing.organizationsHealth",
  "billing.requestHighVolumeVerification",
  "billing.setOrganizationQuota",
  "billing.submitFeedback",
  "billing.updatePlan",
  "campaigns.testSend",
  "contactImports.liveLists",
  "contactImports.livePull",
  "contacts.export",
  "incomingWebhooks.create",
  "incomingWebhooks.get",
  "incomingWebhooks.list",
  "incomingWebhooks.listDeliveries",
  "incomingWebhooks.listSamples",
  "incomingWebhooks.remove",
  "incomingWebhooks.rotateSecret",
  "incomingWebhooks.update",
  "instance.listBillingAccounts",
  "instance.listOrganizations",
  "instance.sendSystemMailerTestEmail",
  "instance.setBillingAccountBeta",
  "instance.setBillingAccountHighVolumeVerification",
  "instance.settings",
  "instance.suspendOrganization",
  "instance.unsuspendOrganization",
  "instance.update",
  "instance.updateSignUp",
  "instance.updateSystemMailer",
  "instance.updateTelemetry",
  "integrations.completeAiWriting",
  "integrations.connectAddressVerification",
  "integrations.disconnectAddressVerification",
  "integrations.getAddressVerification",
  "integrations.getAiWriting",
  "integrations.removeAiWriting",
  "integrations.saveAiWriting",
  "integrations.testAiWriting",
  "integrations.updateAddressVerification",
  "invitations.accept",
  "invitations.acceptPending",
  "invitations.create",
  "invitations.list",
  "invitations.listPending",
  "invitations.resend",
  "invitations.revoke",
  "mcp.approveApproval",
  "mcp.decideAuthorize",
  "mcp.listApprovals",
  "mcp.listGrants",
  "mcp.previewAuthorize",
  "mcp.rejectApproval",
  "mcp.revokeGrant",
  "members.leave",
  "members.list",
  "members.remove",
  "members.updateRole",
  "operations.listFailedJobs",
  "operations.listIncomingWebhooks",
  "operations.retryFailedJob",
  "operations.retryIncomingWebhook",
  "organizationTransfers.accept",
  "organizationTransfers.cancel",
  "organizationTransfers.create",
  "organizationTransfers.getPending",
  "organizationTransfers.preview",
  "organizations.completeTrackingDomainConnect",
  "organizations.create",
  "organizations.delete",
  "organizations.get",
  "organizations.getAddressCheckSettings",
  "organizations.getConsentManagerSecret",
  "organizations.getPublicPagesDomain",
  "organizations.getTrackingDomainConnect",
  "organizations.getTwoFactorPolicy",
  "organizations.list",
  "organizations.publishPublicPagesDomainCloudflareDns",
  "organizations.publishTrackingDomainCloudflareDns",
  "organizations.removePublicPagesDomain",
  "organizations.rotateConsentManagerSecret",
  "organizations.sidebarCounts",
  "organizations.startTrackingDomainConnect",
  "organizations.updateAddressCheckSettings",
  "organizations.updateArchiveSettings",
  "organizations.updateBrandKit",
  "organizations.updateName",
  "organizations.updateOnboardingGoal",
  "organizations.updatePostalAddress",
  "organizations.updatePreferenceCenterSettings",
  "organizations.updatePublicPagesDomain",
  "organizations.updateRecipientSettings",
  "organizations.updateTrackingDomain",
  "organizations.updateTransactionalSettings",
  "organizations.updateTrackingPrivacyProfile",
  "organizations.updateTwoFactorPolicy",
  "organizations.verifyPublicPagesDomain",
  "organizations.verifyTrackingDomain",
  "providerConnections.configureMailgunWebhooks",
  "providerConnections.configurePostmarkWebhooks",
  "providerConnections.configureSendGridWebhooks",
  "providerConnections.create",
  "providerConnections.createPostmarkBroadcastStream",
  "providerConnections.createSesDomainIdentity",
  "providerConnections.createSesSetupSession",
  "automations.clone",
  "providerConnections.delete",
  "providerConnections.getSesSetupSession",
  "providerConnections.inspect",
  "providerConnections.lettermintNotificationsUrl",
  "providerConnections.list",
  "providerConnections.mailgunNotificationsUrl",
  "providerConnections.makeCampaignDefault",
  "providerConnections.makeTransactionalDefault",
  "providerConnections.pollSmtpBounceMailbox",
  "providerConnections.postmarkNotificationsUrl",
  "providerConnections.removeLettermintWebhookSecret",
  "providerConnections.removeSmtpBounceMailbox",
  "providerConnections.removeSmtpWebhookSecret",
  "providerConnections.runSesBouncePreflight",
  "providerConnections.saveLettermintWebhookSecret",
  "providerConnections.saveMailgunSigningKey",
  "providerConnections.savePostmarkWebhookSecret",
  "providerConnections.saveSendGridPublicKey",
  "providerConnections.saveSmtpBounceMailbox",
  "providerConnections.saveSmtpWebhookSecret",
  "providerConnections.sendGridNotificationsUrl",
  "providerConnections.sendTestEmail",
  "providerConnections.sesNotificationsUrl",
  "providerConnections.smtpNotificationsUrl",
  "providerConnections.update",
  "providerConnections.verifySmtpBounceMailbox",
  "securityEvents.list",
  "segments.clone",
  "sendingDomains.check",
  "sendingDomains.completeDomainConnect",
  "sendingDomains.create",
  "sendingDomains.get",
  "sendingDomains.getDomainConnect",
  "sendingDomains.list",
  "sendingDomains.publishCloudflareDns",
  "sendingDomains.remove",
  "sendingDomains.startDomainConnect",
  "sendingDomains.update",
  "templates.checkLinks",
  "templates.clone",
];

const EXPECTED_PUBLIC_OPERATIONS = [
  "health",
  "instance.setUp",
  "instance.status",
  "invitations.acceptNewAccount",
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

const mentionedScopes = (description: string | undefined) =>
  API_KEY_SCOPES.filter((scope) =>
    (description ?? "").includes(`\`${scope}\``)
  );

describe("OpenAPI security metadata", () => {
  it("declares bearerAuth and exact scopes on API-key operations and omits them on session-only and public operations", () => {
    const spec = mailquiltOpenApiDocument();
    const operations = collectOperations(spec);

    expect(spec.components.securitySchemes).toHaveProperty("bearerAuth");
    expect(spec.components.securitySchemes.cookieAuth).toMatchObject({
      in: "cookie",
      name: "__Secure-mailquilt.session_token",
      type: "apiKey",
    });
    expect(spec.security).toStrictEqual([]);

    const actualOperationIds = [...operations.keys()].toSorted();

    const expectedOperationIds = [
      ...EXPECTED_BEARER_OPERATION_SCOPES.keys(),
      ...EXPECTED_SESSION_ONLY_OPERATIONS,
      ...EXPECTED_PUBLIC_OPERATIONS,
    ].toSorted();

    expect(actualOperationIds).toStrictEqual(expectedOperationIds);

    for (const [
      operationId,
      expectedScopes,
    ] of EXPECTED_BEARER_OPERATION_SCOPES) {
      const operation = operations.get(operationId);

      expect(
        operation?.security,
        `${operationId} should require bearerAuth`
      ).toStrictEqual([{ bearerAuth: [] }]);

      for (const scope of expectedScopes) {
        expect(
          operation?.description,
          `${operationId} should document the ${scope} scope`
        ).toContain(`\`${scope}\``);
      }

      expect(
        mentionedScopes(operation?.description).toSorted(),
        `${operationId} should document only its expected scopes`
      ).toStrictEqual([...expectedScopes].toSorted());

      expect(
        operation?.description ?? "",
        `${operationId} accepts API keys and must not be marked Session-only`
      ).not.toContain("Session-only");
    }

    for (const operationId of EXPECTED_SESSION_ONLY_OPERATIONS) {
      const operation = operations.get(operationId);

      expect(
        operation?.security,
        `${operationId} is session-only and must require cookieAuth`
      ).toStrictEqual([{ cookieAuth: [] }]);
      expect(
        operation?.description,
        `${operationId} should document that it is session-only`
      ).toContain("Session-only");
      expect(
        mentionedScopes(operation?.description),
        `${operationId} is session-only and must not document API key scopes`
      ).toStrictEqual([]);
    }

    for (const operationId of EXPECTED_PUBLIC_OPERATIONS) {
      const operation = operations.get(operationId);

      expect(
        operation?.security,
        `${operationId} is public and must omit bearerAuth`
      ).toStrictEqual([]);
      expect(
        operation?.description ?? "",
        `${operationId} is public and must omit Session-only`
      ).not.toContain("Session-only");
      expect(
        mentionedScopes(operation?.description),
        `${operationId} is public and must not document API key scopes`
      ).toStrictEqual([]);
    }
  });

  it("exposes listId (and not list) in the OpenAPI query parameters for listing Contacts", () => {
    const spec = mailquiltOpenApiDocument();

    const queryParams = (
      spec.paths["/api/organizations/{organizationId}/contacts"]?.get
        ?.parameters ?? []
    )
      .filter((parameter) => parameter.in === "query")
      .map((parameter) => parameter.name);

    expect(queryParams).toContain("listId");
    expect(queryParams).not.toContain("list");
  });

  it("requires contacts:read on every API-key read endpoint whose response returns Contact email addresses", () => {
    const spec = mailquiltOpenApiDocument();

    const JsonSchemaNode = Schema.Struct({
      $ref: Schema.optionalKey(Schema.String),
      allOf: Schema.optionalKey(Schema.Array(Schema.Json)),
      anyOf: Schema.optionalKey(Schema.Array(Schema.Json)),
      items: Schema.optionalKey(Schema.Json),
      oneOf: Schema.optionalKey(Schema.Array(Schema.Json)),
      properties: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
    });

    const decodeNode = Schema.decodeUnknownOption(JsonSchemaNode);

    const decodeSchemaRecord = Schema.decodeUnknownOption(
      Schema.Record(Schema.String, Schema.Json)
    );

    const decodeResponses = Schema.decodeUnknownOption(
      Schema.Struct({
        responses: Schema.optionalKey(
          Schema.Record(
            Schema.String,
            Schema.Struct({
              content: Schema.optionalKey(
                Schema.Record(
                  Schema.String,
                  Schema.Struct({ schema: Schema.optionalKey(Schema.Json) })
                )
              ),
            })
          )
        ),
      })
    );

    const schemas: Readonly<Record<string, Schema.Json>> = Option.getOrElse(
      decodeSchemaRecord(spec.components.schemas),
      () => ({})
    );

    const findContactEmailFields = (
      rawNode: Schema.Json,
      path: string,
      seen: ReadonlySet<string>,
      acc: string[]
    ) => {
      const decoded = decodeNode(rawNode);

      if (Option.isNone(decoded)) {
        return;
      }

      const node = decoded.value;

      if (node.$ref !== undefined) {
        const refName = node.$ref.replace("#/components/schemas/", "");

        if (seen.has(refName)) {
          return;
        }

        const nextSeen = new Set(seen);
        nextSeen.add(refName);
        const referenced = schemas[refName];

        if (referenced !== undefined) {
          findContactEmailFields(referenced, path, nextSeen, acc);
        }

        return;
      }

      if (node.properties !== undefined) {
        for (const [key, value] of Object.entries(node.properties)) {
          const nextPath = `${path}.${key}`;

          if (
            (key === "email" ||
              key === "contactEmail" ||
              key === "recipientEmail") &&
            !nextPath.endsWith(".from.email")
          ) {
            acc.push(nextPath);
          }

          findContactEmailFields(value, nextPath, seen, acc);
        }
      }

      if (node.items !== undefined) {
        findContactEmailFields(node.items, `${path}[]`, seen, acc);
      }

      for (const branch of [node.anyOf, node.oneOf, node.allOf]) {
        if (branch === undefined) {
          continue;
        }

        for (const sub of branch) {
          findContactEmailFields(sub, path, seen, acc);
        }
      }
    };

    const checkedOperations: string[] = [];
    const exemptOperations = new Set(["suppressions.list"]);

    for (const [operationId, operation] of collectOperations(spec)) {
      const usesBearer =
        operation.security?.some((req) => "bearerAuth" in req) === true;

      if (!usesBearer || exemptOperations.has(operationId)) {
        continue;
      }

      const scopes = mentionedScopes(operation.description);

      if (scopes.includes("contacts:write")) {
        continue;
      }

      const emailFields: string[] = [];
      const decodedOp = decodeResponses(operation);

      const responses = Option.isSome(decodedOp)
        ? (decodedOp.value.responses ?? {})
        : {};

      for (const [status, response] of Object.entries(responses)) {
        if (!status.startsWith("2")) {
          continue;
        }

        const responseSchema = response.content?.["application/json"]?.schema;

        if (responseSchema !== undefined) {
          findContactEmailFields(responseSchema, "", new Set(), emailFields);
        }
      }

      if (emailFields.length === 0) {
        continue;
      }

      checkedOperations.push(operationId);
      expect(
        scopes,
        `${operationId} returns Contact email fields (${emailFields.join(", ")}) and must require contacts:read`
      ).toContain("contacts:read");
    }

    expect(checkedOperations).toContain("campaigns.issues");
    expect(checkedOperations).toContain("automations.listRuns");
    expect(checkedOperations.length).toBeGreaterThanOrEqual(8);
  });

  it("provides a non-empty summary and description for every operation and display metadata for every tag", () => {
    const spec = mailquiltOpenApiDocument();
    const operations = collectOperations(spec);

    expect(operations.size).toBeGreaterThan(0);

    for (const [operationId, operation] of operations) {
      expect(
        operation.summary?.trim(),
        `${operationId} should have a non-empty summary`
      ).toBeTruthy();
      expect(
        operation.description?.trim(),
        `${operationId} should have a non-empty description`
      ).toBeTruthy();
    }

    expect(spec.tags.length).toBeGreaterThan(0);

    for (const tag of spec.tags) {
      expect(
        tag.description?.trim(),
        `tag ${tag.name} should have a non-empty description`
      ).toBeTruthy();
      expect(
        tag.description ?? "",
        `tag ${tag.name} must not leak internal ADR numbers`
      ).not.toMatch(/\bADR\s+\d+\b/u);
    }
  });

  it("annotates every parameter, 429 response header, and component schema without leaking internal ADR numbers", () => {
    const spec = mailquiltOpenApiDocument();
    const operations = collectOperations(spec);
    const decodeStringExample = Schema.decodeUnknownOption(Schema.String);

    const decodePattern = Schema.decodeUnknownOption(
      Schema.Struct({ pattern: Schema.String })
    );

    const decodeDescription = Schema.decodeUnknownOption(
      Schema.Struct({ description: Schema.String })
    );

    const patternMismatches: string[] = [];
    const missingRateLimitHeaders: string[] = [];

    for (const [operationId, operation] of operations) {
      expect(
        operation.description ?? "",
        `${operationId} must not leak internal ADR numbers`
      ).not.toMatch(/\bADR\s+\d+\b/u);

      for (const parameter of operation.parameters) {
        expect(
          parameter.description?.trim(),
          `${operationId} parameter ${parameter.in}:${parameter.name} should have a non-empty description`
        ).toBeTruthy();

        const example = "example" in parameter ? parameter.example : undefined;

        expect(
          example,
          `${operationId} parameter ${parameter.in}:${parameter.name} should have an example`
        ).toBeDefined();

        const stringExample = decodeStringExample(example);
        const pattern = decodePattern(parameter.schema);

        if (
          Option.isSome(stringExample) &&
          Option.isSome(pattern) &&
          !new RegExp(pattern.value.pattern, "u").test(stringExample.value)
        ) {
          patternMismatches.push(
            `${operationId} ${parameter.in}:${parameter.name} example "${stringExample.value}" failed ${pattern.value.pattern}`
          );
        }
      }

      const { 429: rateLimited } = operation.responses;

      if (
        rateLimited !== undefined &&
        (rateLimited.headers?.["Retry-After"] === undefined ||
          rateLimited.headers?.["RateLimit-Limit"] === undefined)
      ) {
        missingRateLimitHeaders.push(operationId);
      }
    }

    expect(patternMismatches).toStrictEqual([]);
    expect(missingRateLimitHeaders).toStrictEqual([]);

    for (const [name, schema] of Object.entries(spec.components.schemas)) {
      const decoded = decodeDescription(schema);

      const description = Option.isSome(decoded)
        ? decoded.value.description.trim()
        : "";

      expect(
        description,
        `component schema ${name} should have a non-empty description`
      ).toBeTruthy();
    }
  });

  it("matches every error schema description status code to its OpenAPI response statuses", () => {
    const spec = mailquiltOpenApiDocument();
    const operations = collectOperations(spec);

    const decodeDescription = Schema.decodeUnknownOption(
      Schema.Struct({ description: Schema.String })
    );

    const decodeRefNode = Schema.decodeUnknownOption(
      Schema.Struct({
        $ref: Schema.optionalKey(Schema.String),
        allOf: Schema.optionalKey(Schema.Array(Schema.Json)),
        anyOf: Schema.optionalKey(Schema.Array(Schema.Json)),
        oneOf: Schema.optionalKey(Schema.Array(Schema.Json)),
      })
    );

    const collectRefNames = (rawNode: Schema.Json, out: Set<string>) => {
      const decoded = decodeRefNode(rawNode);

      if (Option.isNone(decoded)) {
        return;
      }

      const node = decoded.value;

      if (node.$ref !== undefined) {
        out.add(node.$ref.replace("#/components/schemas/", ""));
      }

      for (const branch of [node.anyOf, node.oneOf, node.allOf]) {
        if (branch === undefined) {
          continue;
        }

        for (const item of branch) {
          collectRefNames(item, out);
        }
      }
    };

    const abVariantDescription = decodeDescription(
      spec.components.schemas.CampaignAbVariantNotFoundEncoded
    );

    const abVariantText = Option.isSome(abVariantDescription)
      ? abVariantDescription.value.description
      : "";

    expect(abVariantText).toContain("`400`");
    expect(abVariantText).not.toContain("`404`");

    const returnedStatusPattern = /^Returned with `(?<status>\d{3})`/u;
    const statusesBySchema = new Map<string, Set<string>>();

    for (const operation of operations.values()) {
      for (const [status, response] of Object.entries(operation.responses)) {
        const schema = decodeRefNode(
          response.content?.["application/json"]?.schema
        );

        if (Option.isNone(schema)) {
          continue;
        }

        const refNames = new Set<string>();
        collectRefNames(schema.value, refNames);

        for (const refName of refNames) {
          const existing = statusesBySchema.get(refName) ?? new Set<string>();
          existing.add(status);
          statusesBySchema.set(refName, existing);
        }
      }
    }

    const statusMismatches: string[] = [];

    for (const [name, schema] of Object.entries(spec.components.schemas)) {
      const decoded = decodeDescription(schema);

      if (Option.isNone(decoded)) {
        continue;
      }

      const documentedStatus = returnedStatusPattern.exec(
        decoded.value.description
      )?.groups?.status;

      if (documentedStatus === undefined) {
        continue;
      }

      const actualStatuses = statusesBySchema.get(name);

      if (actualStatuses === undefined) {
        statusMismatches.push(
          `${name} documents ${documentedStatus} but is never referenced in any response`
        );
      } else if (!actualStatuses.has(documentedStatus)) {
        statusMismatches.push(
          `${name} documents ${documentedStatus} but is returned with ${[...actualStatuses].join(", ")}`
        );
      }
    }

    expect(statusMismatches).toStrictEqual([]);
  });

  it("enforces v0.13 contract invariants for revocations, rate limits, and unsupported suppression sync", () => {
    const spec = mailquiltOpenApiDocument();
    const operations = collectOperations(spec);

    for (const operationId of [
      "campaigns.revokeProofingLink",
      "campaigns.revokeLiveReportLink",
      "templates.revokeProofingLink",
    ]) {
      const response403 = operations.get(operationId)?.responses["403"];

      expect(JSON.stringify(response403)).not.toContain(
        "BillingAccountReadOnly"
      );
    }

    for (const operationId of [
      "invitations.preview",
      "contacts.sendReconfirmation",
    ]) {
      const response429 = operations.get(operationId)?.responses["429"];

      expect(response429, `${operationId} must declare 429`).toBeDefined();
      expect(response429?.headers?.["Retry-After"]).toBeDefined();
      expect(response429?.headers?.["RateLimit-Limit"]).toBeDefined();
    }

    for (const operationId of [
      "providerConnections.create",
      "providerConnections.update",
    ]) {
      const requestBodyJson = JSON.stringify(
        operations.get(operationId)?.requestBody
      );

      expect(requestBodyJson).toContain('"enum":[false]');
    }
  });
});
