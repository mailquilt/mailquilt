import type { ApiKeyScope } from "@repo/domain";
import { Option, Schema } from "effect";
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
  readonly allOf?: readonly [ApiKeyScope, ...ApiKeyScope[]];
  readonly anyOf?: readonly [ApiKeyScope, ...ApiKeyScope[]];
  readonly conditional?: readonly ConditionalScopeRequirement[];
  readonly scope?: ApiKeyScope;
}

const requireScope = (
  scope: ApiKeyScope,
  conditional?: readonly ConditionalScopeRequirement[]
) =>
  (conditional === undefined
    ? { scope }
    : { conditional, scope }) satisfies ApiKeyOperationAuth;

const requireAllScopes = (...allOf: readonly [ApiKeyScope, ...ApiKeyScope[]]) =>
  ({ allOf }) satisfies ApiKeyOperationAuth;

const requireAnyScope = (...anyOf: readonly [ApiKeyScope, ...ApiKeyScope[]]) =>
  ({ anyOf }) satisfies ApiKeyOperationAuth;

const API_KEY_OPERATION_SCOPES = new Map<string, ApiKeyOperationAuth>([
  [
    "analytics.growth",
    {
      allOf: ["campaigns:read", "contacts:read"],
      conditional: [{ scope: "lists:read", when: "`listId` is provided" }],
    },
  ],
  ["analytics.transactional", requireScope("transactional:read")],
  ["automations.archive", requireScope("automations:write")],
  ["automations.create", requireScope("automations:write")],
  ["automations.get", requireScope("automations:read")],
  ["automations.getRunSteps", requireScope("automations:read")],
  ["automations.getStepCounts", requireScope("automations:read")],
  ["automations.list", requireScope("automations:read")],
  [
    "automations.listRuns",
    requireAllScopes("automations:read", "contacts:read"),
  ],
  ["automations.pause", requireScope("automations:write")],
  ["automations.publish", requireScope("automations:write")],
  ["automations.remove", requireScope("automations:write")],
  ["automations.resume", requireScope("automations:write")],
  [
    "automations.simulate",
    requireAllScopes("automations:read", "contacts:read"),
  ],
  ["automations.testSend", requireScope("automations:write")],
  ["automations.update", requireScope("automations:write")],
  ["campaigns.cancel", requireScope("campaigns:write")],
  ["campaigns.cancelSchedule", requireScope("campaigns:write")],
  ["campaigns.countRecipients", requireScope("campaigns:read")],
  ["campaigns.create", requireScope("campaigns:write")],
  ["campaigns.createLiveReportLink", requireScope("campaigns:write")],
  ["campaigns.createProofingComment", requireScope("campaigns:write")],
  ["campaigns.createProofingLink", requireScope("campaigns:write")],
  ["campaigns.delete", requireScope("campaigns:write")],
  ["campaigns.deleteProofingComment", requireScope("campaigns:write")],
  ["campaigns.duplicate", requireScope("campaigns:write")],
  ["campaigns.get", requireScope("campaigns:read")],
  ["campaigns.getProofing", requireScope("campaigns:read")],
  ["campaigns.issues", requireAllScopes("campaigns:read", "contacts:read")],
  ["campaigns.list", requireScope("campaigns:read")],
  ["campaigns.overview", requireScope("campaigns:read")],
  ["campaigns.pause", requireScope("campaigns:write")],
  ["campaigns.pickAbWinner", requireScope("campaigns:write")],
  ["campaigns.preflight", requireScope("campaigns:read")],
  [
    "campaigns.preview",
    requireScope("campaigns:read", [
      { scope: "contacts:read", when: "`contactId` is provided" },
    ]),
  ],
  ["campaigns.report", requireScope("campaigns:read")],
  ["campaigns.resolveProofingComment", requireScope("campaigns:write")],
  ["campaigns.resume", requireScope("campaigns:write")],
  ["campaigns.revokeLiveReportLink", requireScope("campaigns:write")],
  ["campaigns.revokeProofingLink", requireScope("campaigns:write")],
  ["campaigns.schedule", requireScope("campaigns:write")],
  ["campaigns.send", requireScope("campaigns:write")],
  ["campaigns.update", requireScope("campaigns:write")],
  ["campaigns.updateArchive", requireScope("campaigns:write")],
  ["contactFields.create", requireScope("contacts:write")],
  ["contactFields.get", requireScope("contacts:read")],
  ["contactFields.list", requireScope("contacts:read")],
  ["contactFields.remove", requireScope("contacts:write")],
  ["contactFields.update", requireScope("contacts:write")],
  ["contactImports.discard", requireScope("contacts:write")],
  ["contactImports.exportSkippedRows", requireScope("contacts:read")],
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
  ["contactImports.verificationEstimate", requireScope("contacts:read")],
  ["contacts.addTag", requireAnyScope("contacts:write", "tags:write")],
  ["contacts.attachTags", requireAnyScope("contacts:write", "tags:write")],
  ["contacts.consentEvents", requireScope("contacts:read")],
  [
    "contacts.create",
    requireScope("contacts:write", [
      { scope: "lists:write", when: "`listIds` is non-empty" },
    ]),
  ],
  ["contacts.detachTags", requireAnyScope("contacts:write", "tags:write")],
  ["contacts.exportContact", requireAllScopes("contacts:read", "events:read")],
  ["contacts.get", requireScope("contacts:read")],
  [
    "contacts.identify",
    requireScope("contacts:write", [
      { scope: "lists:write", when: "`listIds` is non-empty" },
    ]),
  ],
  [
    "contacts.list",
    requireScope("contacts:read", [
      { scope: "lists:read", when: "`listId` is provided" },
      { scope: "tags:read", when: "`tagId` is provided" },
    ]),
  ],
  ["contacts.remove", requireScope("contacts:write")],
  ["contacts.removeTag", requireAnyScope("contacts:write", "tags:write")],
  [
    "contacts.timeline",
    requireScope("contacts:read", [
      { scope: "events:read", when: "`kind` is omitted or `events`" },
      {
        scope: "transactional:read",
        when: "`kind` is omitted, `sends`, or `engagement`",
      },
    ]),
  ],
  ["contacts.sendReconfirmation", requireScope("contacts:write")],
  ["contacts.unsubscribe", requireScope("contacts:write")],
  ["contacts.updateSubscriptionConsent", requireScope("contacts:write")],
  ["contacts.update", requireScope("contacts:write")],
  [
    "contentBlocks.create",
    requireAnyScope("templates:write", "campaigns:write"),
  ],
  ["contentBlocks.get", requireAnyScope("templates:read", "campaigns:read")],
  ["contentBlocks.list", requireAnyScope("templates:read", "campaigns:read")],
  [
    "contentBlocks.remove",
    requireAnyScope("templates:write", "campaigns:write"),
  ],
  [
    "contentBlocks.sync",
    requireAllScopes("templates:write", "campaigns:write"),
  ],
  [
    "contentBlocks.update",
    requireAnyScope("templates:write", "campaigns:write"),
  ],
  ["contentBlocks.usage", requireAllScopes("templates:read", "campaigns:read")],
  ["events.create", requireScope("events:write")],
  ["events.listForContact", requireScope("events:read")],
  ["events.listNames", requireScope("events:read")],
  ["events.track", requireScope("events:write")],
  ["images.list", requireScope("campaigns:read")],
  ["images.remove", requireScope("campaigns:write")],
  ["images.upload", requireScope("campaigns:write")],
  ["lists.addContacts", requireScope("lists:write")],
  ["lists.create", requireScope("lists:write")],
  ["lists.get", requireScope("lists:read")],
  ["lists.getSignupForm", requireScope("lists:read")],
  ["lists.list", requireScope("lists:read")],
  ["lists.remove", requireScope("lists:write")],
  ["lists.resendConfirmation", requireScope("lists:write")],
  ["lists.update", requireScope("lists:write")],
  ["lists.updateSignupForm", requireScope("lists:write")],
  ["segments.contacts", requireAllScopes("segments:read", "contacts:read")],
  ["segments.create", requireScope("segments:write")],
  ["segments.get", requireScope("segments:read")],
  ["segments.list", requireScope("segments:read")],
  ["segments.preview", requireAllScopes("segments:read", "contacts:read")],
  ["segments.remove", requireScope("segments:write")],
  ["segments.update", requireScope("segments:write")],
  ["sunsetPolicies.createWinBackAutomation", requireScope("automations:write")],
  ["sunsetPolicies.get", requireScope("contacts:read")],
  [
    "sunsetPolicies.preview",
    requireScope("contacts:read", [
      { scope: "lists:read", when: "`excludedListIds` is non-empty" },
      { scope: "tags:read", when: "`tagId` is provided" },
    ]),
  ],
  [
    "sunsetPolicies.update",
    requireScope("contacts:write", [
      { scope: "lists:read", when: "`excludedListIds` is non-empty" },
      { scope: "tags:read", when: "`tagId` is provided" },
    ]),
  ],
  ["suppressions.add", requireScope("suppressions:write")],
  ["suppressions.export", requireScope("suppressions:read")],
  ["suppressions.list", requireScope("suppressions:read")],
  ["suppressions.remove", requireScope("suppressions:write")],
  ["tags.create", requireScope("tags:write")],
  ["tags.get", requireScope("tags:read")],
  ["tags.list", requireScope("tags:read")],
  ["tags.remove", requireScope("tags:write")],
  ["tags.update", requireScope("tags:write")],
  ["templates.create", requireAnyScope("templates:write", "campaigns:write")],
  ["templates.createCampaign", requireScope("campaigns:write")],
  [
    "templates.createProofingComment",
    requireAnyScope("templates:write", "campaigns:write"),
  ],
  [
    "templates.createProofingLink",
    requireAnyScope("templates:write", "campaigns:write"),
  ],
  [
    "templates.deleteProofingComment",
    requireAnyScope("templates:write", "campaigns:write"),
  ],
  ["templates.get", requireAnyScope("templates:read", "campaigns:read")],
  [
    "templates.getProofing",
    requireAnyScope("templates:read", "campaigns:read"),
  ],
  ["templates.getVersion", requireAnyScope("templates:read", "campaigns:read")],
  ["templates.import", requireAnyScope("templates:write", "campaigns:write")],
  ["templates.list", requireAnyScope("templates:read", "campaigns:read")],
  [
    "templates.listVersions",
    requireAnyScope("templates:read", "campaigns:read"),
  ],
  ["templates.publish", requireAnyScope("templates:write", "campaigns:write")],
  ["templates.remove", requireAnyScope("templates:write", "campaigns:write")],
  [
    "templates.resolveProofingComment",
    requireAnyScope("templates:write", "campaigns:write"),
  ],
  [
    "templates.revokeProofingLink",
    requireAnyScope("templates:write", "campaigns:write"),
  ],
  ["templates.rollback", requireAnyScope("templates:write", "campaigns:write")],
  ["templates.update", requireAnyScope("templates:write", "campaigns:write")],
  ["transactional.cancel", requireScope("transactional:send")],
  ["transactional.get", requireScope("transactional:read")],
  ["transactional.list", requireScope("transactional:read")],
  ["transactional.replay", requireScope("transactional:send")],
  ["transactional.reschedule", requireScope("transactional:send")],
  ["transactional.send", requireScope("transactional:send")],
  ["transactional.sendBatch", requireScope("transactional:send")],
  ["outboundWebhooks.create", requireScope("webhooks:write")],
  ["outboundWebhooks.get", requireScope("webhooks:read")],
  ["outboundWebhooks.list", requireScope("webhooks:read")],
  ["outboundWebhooks.listDeliveries", requireScope("webhooks:read")],
  ["outboundWebhooks.remove", requireScope("webhooks:write")],
  ["outboundWebhooks.retryDelivery", requireScope("webhooks:write")],
  ["outboundWebhooks.rotateSecret", requireScope("webhooks:write")],
  ["outboundWebhooks.test", requireScope("webhooks:write")],
  ["outboundWebhooks.update", requireScope("webhooks:write")],
]);

const SESSION_ONLY_OPERATIONS = new Set([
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
  "members.list",
  "members.leave",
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
  "organizations.updateTwoFactorPolicy",
  "organizations.updateTrackingPrivacyProfile",
  "organizations.verifyPublicPagesDomain",
  "organizations.verifyTrackingDomain",
  "providerConnections.configureMailgunWebhooks",
  "providerConnections.configurePostmarkWebhooks",
  "providerConnections.configureSendGridWebhooks",
  "providerConnections.create",
  "providerConnections.createPostmarkBroadcastStream",
  "providerConnections.createSesDomainIdentity",
  "providerConnections.createSesSetupSession",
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
  "automations.clone",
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
]);

interface OperationMetadata {
  readonly description?: string;
  readonly summary: string;
}

const OPERATION_METADATA = new Map<string, OperationMetadata>([
  [
    "account.stepUpStatus",
    {
      description:
        "Returns which re-authentication methods (`hasPassword` and linked `socialProviders`) the signed-in user can use to refresh their recent sign-in window.",
      summary: "Get step-up re-authentication methods",
    },
  ],
  [
    "mcp.previewAuthorize",
    {
      description:
        "Validates a remote MCP OAuth 2.1 + PKCE S256 authorization request by fetching and verifying the client's CIMD metadata document over IP-pinned HTTPS.",
      summary: "Preview MCP OAuth consent details",
    },
  ],
  [
    "mcp.decideAuthorize",
    {
      description:
        "Records a signed-in user's Approve or Deny decision on `/oauth/authorize`, issuing a single-use 5-minute `mqa_…` authorization code on approval.",
      summary: "Approve or deny MCP OAuth authorization",
    },
  ],
  [
    "mcp.listGrants",
    {
      description:
        "Lists active and revoked MCP OAuth token grants for an Organization. Requires admin or owner role.",
      summary: "List MCP OAuth grants",
    },
  ],
  [
    "mcp.revokeGrant",
    {
      description:
        "Immediately revokes an MCP OAuth grant (`mpg_…`) and records an `mcp_grant_revoked` security event. Requires admin or owner role.",
      summary: "Revoke an MCP OAuth grant",
    },
  ],
  [
    "mcp.listApprovals",
    {
      description:
        "Lists pending, approved, rejected, and expired human-gated MCP approval requests (`mpa_…`) for an Organization. Requires admin or owner role.",
      summary: "List MCP human approval requests",
    },
  ],
  [
    "mcp.approveApproval",
    {
      description:
        "Approves a pending MCP approval request as a signed-in human owner or admin and immediately executes the requested Campaign start/schedule or Automation activation. OAuth tokens and API keys are always refused with 403 McpHumanApprovalRequired.",
      summary: "Approve and execute an MCP request",
    },
  ],
  [
    "mcp.rejectApproval",
    {
      description:
        "Rejects a pending MCP approval request as a signed-in human owner or admin. OAuth tokens and API keys are always refused with 403 McpHumanApprovalRequired.",
      summary: "Reject an MCP approval request",
    },
  ],
  [
    "account.confirmStepUp",
    {
      description:
        "Verifies the signed-in user's current password and refreshes the active session's `created_at` timestamp so sensitive actions can proceed without leaving the page. Rate-limited to 10 attempts per 15 minutes per user and 20 per IP.",
      summary: "Confirm step-up re-authentication",
    },
  ],
  [
    "account.getOnboardingEmailPreferences",
    {
      description:
        "Returns whether the signed-in user receives hosted onboarding lifecycle emails (Welcome, Stalled Setup, Trial Ending). Returns `hosted: false` and `enabled: false` on self-hosted installs.",
      summary: "Get onboarding email preferences",
    },
  ],
  [
    "account.updateOnboardingEmailPreferences",
    {
      description:
        "Enables or disables hosted onboarding lifecycle emails for the signed-in user. No-op returning `hosted: false, enabled: false` on self-hosted installs.",
      summary: "Update onboarding email preferences",
    },
  ],
  [
    "account.getUiLocale",
    {
      description:
        "Returns the signed-in user's preferred dashboard UI locale (`en`, `de`, `fr`, `es`, `it`, `pt`), or `null` when following browser language.",
      summary: "Get dashboard interface language",
    },
  ],
  [
    "account.updateUiLocale",
    {
      description:
        "Updates the signed-in user's personal dashboard UI locale (`en`, `de`, `fr`, `es`, `it`, `pt`), or clears it to `null` to follow browser language. Never affects Organization recipient email or public-page locales.",
      summary: "Update dashboard interface language",
    },
  ],
  [
    "billing.get",
    {
      description:
        "Returns hosted Billing Account details for the Organization, or `hosted: false, billingAccount: null` on self-hosted installs.",
      summary: "Get Organization billing",
    },
  ],
  [
    "billing.createCheckout",
    {
      description:
        "Creates a Creem checkout session URL for the Organization's hosted Billing Account (Billing Account owner only).",
      summary: "Create billing checkout session",
    },
  ],
  [
    "billing.createPortal",
    {
      description:
        "Creates a Creem customer billing portal URL for the Organization's hosted Billing Account (Billing Account owner only).",
      summary: "Create billing portal session",
    },
  ],
  [
    "billing.updatePlan",
    {
      description:
        "Updates an active hosted subscription's Plan, billing interval, extra Organizations, extra 1M burst packs, or extra 10M send-volume blocks (Billing Account owner only).",
      summary: "Update billing Plan and add-ons",
    },
  ],
  [
    "billing.requestHighVolumeVerification",
    {
      description:
        "Records an owner's request for one-time >10M/month high-volume account verification so instance admins see pending requests (Billing Account owner only).",
      summary: "Request high-volume verification",
    },
  ],
  [
    "billing.extendTrial",
    {
      description:
        "Grants a one-time 7-day extension to an eligible hosted trial that has not yet sent an email or subscribed (Billing Account owner only).",
      summary: "Extend trial by 7 days",
    },
  ],
  [
    "billing.organizationsHealth",
    {
      description:
        "Returns multi-Organization deliverability health, paused campaigns, DNS/DMARC status, SES tenant status, and monthly quota usage across the caller's hosted Billing Account (Billing Account owner only).",
      summary: "Get Billing Account organizations health",
    },
  ],
  [
    "billing.setOrganizationQuota",
    {
      description:
        "Sets or clears an Organization's optional monthly soft alert threshold and hard send cap within the caller's hosted Billing Account (Billing Account owner only).",
      summary: "Set Organization monthly send quota",
    },
  ],
  [
    "billing.submitFeedback",
    {
      description:
        "Records voluntary trial-expiry or pre-cancellation feedback from a hosted Billing Account owner (allowed while read-only after trial expiry).",
      summary: "Submit billing feedback",
    },
  ],
  [
    "instance.listBillingAccounts",
    {
      description:
        "Returns one cursor-paginated page of hosted Billing Accounts on this install, newest first by ID, with optional status and substring search filters (instance admin only).",
      summary: "List Billing Accounts",
    },
  ],
  [
    "instance.setBillingAccountBeta",
    {
      description:
        "Enables or disables comped `beta` status and its optional monthly send cap on a hosted Billing Account (instance admin only).",
      summary: "Set Billing Account beta status",
    },
  ],
  [
    "instance.setBillingAccountHighVolumeVerification",
    {
      description:
        "Sets or clears `high_volume_verified_at` on a hosted Billing Account to gate >10M/month send-volume block purchases (instance admin only).",
      summary: "Set Billing Account high-volume verification",
    },
  ],
  [
    "incomingWebhooks.list",
    {
      description:
        "Returns all Incoming Webhooks configured for the Organization (newest first). Signing secrets are never returned. Requires admin or owner role.",
      summary: "List Incoming Webhooks",
    },
  ],
  [
    "incomingWebhooks.get",
    {
      description:
        "Returns one Incoming Webhook's configuration, signed ingestion URL, and JSON-path mapping (never its signing secret). Requires admin or owner role.",
      summary: "Get an Incoming Webhook",
    },
  ],
  [
    "incomingWebhooks.create",
    {
      description:
        "Creates a new Incoming Webhook, encrypts its write-only signing secret at rest, and records an incoming_webhook_created security event. Requires admin or owner role.",
      summary: "Create an Incoming Webhook",
    },
  ],
  [
    "incomingWebhooks.update",
    {
      description:
        "Updates an Incoming Webhook's name, verification mode, header, enabled state, capture toggle, or JSON-path mapping. Requires admin or owner role.",
      summary: "Update an Incoming Webhook",
    },
  ],
  [
    "incomingWebhooks.rotateSecret",
    {
      description:
        "Replaces an Incoming Webhook's sealed write-only signing secret and records an incoming_webhook_secret_rotated security event. Requires admin or owner role.",
      summary: "Rotate an Incoming Webhook signing secret",
    },
  ],
  [
    "incomingWebhooks.remove",
    {
      description:
        "Deletes an Incoming Webhook and its captured sample payloads, recording an incoming_webhook_deleted security event. Requires admin or owner role.",
      summary: "Delete an Incoming Webhook",
    },
  ],
  [
    "incomingWebhooks.listSamples",
    {
      description:
        "Returns up to the 5 most recent non-expired captured sample payloads (24-hour TTL, auth headers scrubbed) for visual JSON-path mapping. Requires admin or owner role.",
      summary: "List Incoming Webhook captured samples",
    },
  ],
  [
    "incomingWebhooks.listDeliveries",
    {
      description:
        "Returns up to the 20 most recent delivery diagnostic entries (`processed`, `captured`, `skipped`, `auth_failed`, or `invalid_json`) without secrets, signatures, or raw payload bodies. Requires admin or owner role.",
      summary: "List Incoming Webhook recent deliveries",
    },
  ],
  [
    "outboundWebhooks.list",
    {
      description:
        "Lists all configured Outbound Webhook endpoints for the Organization (signing secrets are never returned). Requires admin or owner role (or a scoped API key).",
      summary: "List Outbound Webhooks",
    },
  ],
  [
    "outboundWebhooks.create",
    {
      description:
        "Creates an HTTPS-only Outbound Webhook endpoint (up to 10 per Organization), validates the host through the outbound guard, seals a generated `whsec_…` HMAC-SHA256 signing secret at rest, and returns the secret once. Requires admin or owner role (or a scoped API key).",
      summary: "Create an Outbound Webhook",
    },
  ],
  [
    "outboundWebhooks.get",
    {
      description:
        "Returns one Outbound Webhook endpoint without its signing secret. Requires admin or owner role (or a scoped API key).",
      summary: "Get an Outbound Webhook",
    },
  ],
  [
    "outboundWebhooks.update",
    {
      description:
        "Updates an Outbound Webhook endpoint's URL, description, subscribed events, or enabled state, re-checking any changed URL through the outbound guard. Requires admin or owner role (or a scoped API key).",
      summary: "Update an Outbound Webhook",
    },
  ],
  [
    "outboundWebhooks.remove",
    {
      description:
        "Deletes an Outbound Webhook endpoint and its delivery history. Requires admin or owner role (or a scoped API key).",
      summary: "Delete an Outbound Webhook",
    },
  ],
  [
    "outboundWebhooks.rotateSecret",
    {
      description:
        "Generates and seals a new `whsec_…` HMAC-SHA256 signing secret for the Outbound Webhook endpoint, returning the new secret once. Requires admin or owner role (or a scoped API key).",
      summary: "Rotate Outbound Webhook signing secret",
    },
  ],
  [
    "outboundWebhooks.test",
    {
      description:
        "Enqueues a signed `webhook.test` ping delivery to the Outbound Webhook endpoint so you can verify signature validation and reachability. Requires admin or owner role (or a scoped API key).",
      summary: "Send Outbound Webhook test ping",
    },
  ],
  [
    "outboundWebhooks.listDeliveries",
    {
      description:
        "Lists cursor-paginated Outbound Webhook delivery attempts for the Organization, filterable by endpoint or status, with scrubbed HTTP status codes and response snippets. Requires admin or owner role (or a scoped API key).",
      summary: "List Outbound Webhook deliveries",
    },
  ],
  [
    "outboundWebhooks.retryDelivery",
    {
      description:
        "Safely re-enqueues a failed Outbound Webhook delivery with a fresh retry budget. Requires admin or owner role (or a scoped API key).",
      summary: "Retry a failed Outbound Webhook delivery",
    },
  ],
  [
    "operations.listIncomingWebhooks",
    {
      description:
        "Lists cursor-paginated incoming Provider delivery-feedback webhook logs (Amazon SES, Postmark, Mailgun, SendGrid, Lettermint, and SMTP) strictly scoped to the Organization. Requires admin or owner role.",
      summary: "List incoming Provider Webhook deliveries",
    },
  ],
  [
    "operations.retryIncomingWebhook",
    {
      description:
        "Safely re-enqueues a failed incoming Provider feedback webhook delivery using its stored verified payload. Requires admin or owner role.",
      summary: "Retry a failed incoming Provider Webhook delivery",
    },
  ],
  [
    "operations.listFailedJobs",
    {
      description:
        "Lists recent failed or stalled Organization jobs across Transactional Messages, paused Campaigns, failed Contact Imports, failed Outbound Webhook deliveries, and failed incoming Provider Webhooks. Requires admin or owner role.",
      summary: "List failed and stalled Organization jobs",
    },
  ],
  [
    "operations.retryFailedJob",
    {
      description:
        "Safely retries one failed or stalled Organization job through the existing replay, resume, or re-enqueue path while respecting suppressions, billing limits, and 0-day body redaction. Requires admin or owner role.",
      summary: "Retry a failed Organization job",
    },
  ],
  [
    "organizations.list",
    {
      description:
        "Returns every Organization the signed-in user belongs to, along with their role.",
      summary: "List Organizations",
    },
  ],
  [
    "organizations.create",
    {
      description:
        "Creates a new Organization and makes the signed-in user its owner.",
      summary: "Create an Organization",
    },
  ],
  [
    "organizations.get",
    {
      description:
        "Returns details for a single Organization the signed-in user belongs to.",
      summary: "Get an Organization",
    },
  ],
  [
    "organizations.sidebarCounts",
    {
      description:
        "Returns the navigation badge counts for all Organization resources in a single request, capping large collections (`campaigns`, `contacts`, `suppressions`, `templates`) at 10,000.",
      summary: "Get Organization sidebar counts",
    },
  ],
  [
    "organizations.delete",
    {
      description:
        "Permanently deletes an Organization and all of its data. Requires owner role and a sign-in within the last 10 minutes.",
      summary: "Delete an Organization",
    },
  ],
  [
    "organizations.updateName",
    {
      description: "Renames an Organization. Requires admin or owner role.",
      summary: "Rename an Organization",
    },
  ],
  [
    "organizations.updateOnboardingGoal",
    {
      description:
        "Sets or clears the Organization's optional onboarding goal. Requires admin or owner role.",
      summary: "Update onboarding goal",
    },
  ],
  [
    "organizations.updatePostalAddress",
    {
      description:
        "Sets or updates the physical postal address included in every Campaign footer. Requires admin or owner role.",
      summary: "Update postal address",
    },
  ],
  [
    "organizations.updateRecipientSettings",
    {
      description:
        "Sets the Organization's recipient-facing locale (for email footers, confirmation emails, and public pages) and optional statutory legal footer lines. Requires admin or owner role.",
      summary: "Update recipient language and legal footer",
    },
  ],
  [
    "organizations.updateTransactionalSettings",
    {
      description:
        "Sets the Organization's default Transactional Message body retention window (`0–365` days; `0` enables immediate redact-on-delivery for OTPs, password resets, and sensitive payloads while retaining delivery metadata). Requires admin or owner role.",
      summary: "Update transactional body retention",
    },
  ],
  [
    "organizations.updatePreferenceCenterSettings",
    {
      description:
        "Configures the Organization's cookieless Preference Center settings: selectable Snooze duration presets (`7`, `14`, `30`, `60`, or `90` days), whether the email frequency selector is displayed, and whether the Brand Kit logo appears on recipient public pages. Requires admin or owner role.",
      summary: "Update Preference Center settings",
    },
  ],
  [
    "organizations.updateBrandKit",
    {
      description:
        "Sets or clears the Organization's Brand Kit (logo URL, hex colors, allowlisted email font stack, footer address, and up to 6 https:// social links) applied as defaults in Markdown and visual email renderers. Requires admin or owner role.",
      summary: "Update Organization Brand Kit",
    },
  ],
  [
    "organizations.updateArchiveSettings",
    {
      description:
        "Enables or configures the Organization's opt-in server-rendered public web archive (`/archive/:slug`) and RSS 2.0 feed (`/archive/:slug/rss.xml`). Disabled by default. Requires admin or owner role.",
      summary: "Update public web archive settings",
    },
  ],
  [
    "campaigns.preflight",
    {
      description:
        "Runs deterministic, zero-external-fetch preflight checks (Gmail 102 KiB clipping size, link audit, image alt/ratio audit, spam heuristics, and Liquid syntax) against a Campaign or unsaved draft overrides.",
      summary: "Run Campaign preflight audit",
    },
  ],
  [
    "contentBlocks.list",
    {
      description:
        "Lists Saved Reusable Content Blocks (`blk_…`, up to 100 per Organization), newest first, optionally filtered by category.",
      summary: "List Saved Content Blocks",
    },
  ],
  [
    "contentBlocks.create",
    {
      description:
        "Creates a Saved Reusable Content Block (`blk_…`) up to 64 KiB and 100 blocks per Organization.",
      summary: "Create a Saved Content Block",
    },
  ],
  [
    "contentBlocks.get",
    {
      description: "Returns a single Saved Reusable Content Block by ID.",
      summary: "Get a Saved Content Block",
    },
  ],
  [
    "contentBlocks.update",
    {
      description:
        "Updates a Saved Reusable Content Block's name, category, format, and content.",
      summary: "Update a Saved Content Block",
    },
  ],
  [
    "contentBlocks.remove",
    {
      description:
        "Deletes a Saved Reusable Content Block from the Organization.",
      summary: "Delete a Saved Content Block",
    },
  ],
  [
    "contentBlocks.usage",
    {
      description:
        'Lists draft Campaigns and draft Templates in the Organization that reference a synced visual block (`kind: "visual_row"`). Sent, sending, scheduled, paused, and cancelled Campaigns are never included.',
      summary: "Preview drafts using a synced visual block",
    },
  ],
  [
    "contentBlocks.sync",
    {
      description:
        'Updates a synced visual block (`kind: "visual_row"`), increments its version, and propagates the updated Row across every matching draft Campaign and draft Template in the Organization in one transaction, re-rendering HTML and plain text while leaving sent Campaigns and published Template versions untouched.',
      summary: "Update and propagate a synced visual block across drafts",
    },
  ],
  [
    "organizations.updateTrackingDomain",
    {
      description:
        "Sets or clears the Organization's custom open- and click-tracking domain, resetting prior DNS verification state when changed. Requires admin or owner role.",
      summary: "Update tracking domain",
    },
  ],
  [
    "organizations.verifyTrackingDomain",
    {
      description:
        "Resolves live DNS CNAME records for the Organization's configured Tracking Domain against the install's expected CNAME target and persists verification state. Requires admin or owner role.",
      summary: "Verify tracking domain CNAME",
    },
  ],
  [
    "organizations.publishTrackingDomainCloudflareDns",
    {
      description:
        "Previews or creates the Tracking Domain CNAME record in Cloudflare DNS (`proxied: false`, non-destructive) using a one-time API token that is never stored, then re-checks DNS. Requires admin or owner role and is rate-limited to 10 requests per 10 minutes per user.",
      summary: "Publish tracking domain CNAME to Cloudflare DNS",
    },
  ],
  [
    "organizations.getPublicPagesDomain",
    {
      description:
        "Reads the Organization's custom public pages domain configuration, verification status, latest DNS diagnostics, and expected CNAME target.",
      summary: "Get public pages domain status",
    },
  ],
  [
    "organizations.updatePublicPagesDomain",
    {
      description:
        "Sets or clears the Organization's custom public pages domain (`/subscribe/*`, `/preferences`, `/unsubscribe`, `/confirm`, `/reconfirm`, `/archive/*`), resetting prior DNS verification state when changed. Requires admin or owner role.",
      summary: "Update public pages domain",
    },
  ],
  [
    "organizations.removePublicPagesDomain",
    {
      description:
        "Removes the Organization's custom public pages domain and reverts public page URLs back to the install's default public pages origin. Requires admin or owner role.",
      summary: "Remove public pages domain",
    },
  ],
  [
    "organizations.verifyPublicPagesDomain",
    {
      description:
        "Resolves live DNS CNAME records for the Organization's configured public pages domain against the install's expected CNAME target and persists verification state. Requires admin or owner role.",
      summary: "Verify public pages domain CNAME",
    },
  ],
  [
    "organizations.publishPublicPagesDomainCloudflareDns",
    {
      description:
        "Previews or creates the Public Pages Domain CNAME record in Cloudflare DNS (`proxied: false`, non-destructive) using a one-time API token that is never stored, then re-checks DNS. Requires admin or owner role and is rate-limited to 10 requests per 10 minutes per user.",
      summary: "Publish public pages domain CNAME to Cloudflare DNS",
    },
  ],
  [
    "organizations.getTrackingDomainConnect",
    {
      description:
        "Checks whether the Organization's configured Tracking Domain supports Domain Connect Sync UX for credential-free 1-click CNAME setup. Returns `{ available: false, providerName: null }` when Domain Connect is not configured or unsupported. Requires admin or owner role.",
      summary: "Check Domain Connect availability for tracking domain",
    },
  ],
  [
    "organizations.startTrackingDomainConnect",
    {
      description:
        "Generates an RSA-SHA256 signed Domain Connect Sync UX redirect URL with an origin-bound `redirect_uri` and HMAC-signed `state` token for the Organization's configured Tracking Domain CNAME. Requires admin or owner role.",
      summary: "Start Domain Connect setup for tracking domain",
    },
  ],
  [
    "organizations.completeTrackingDomainConnect",
    {
      description:
        "Verifies the HMAC-signed Domain Connect return `state` token against the signed-in user, Organization, and Tracking Domain, then runs a live DNS CNAME check without blindly marking DNS verified. Requires admin or owner role.",
      summary: "Complete Domain Connect setup for tracking domain",
    },
  ],
  [
    "organizations.getAddressCheckSettings",
    {
      description:
        "Returns the Organization's built-in email address check policy (`mx`, `disposableSignup`, `disposableImport`, `role`). Readable by all Members.",
      summary: "Get address check settings",
    },
  ],
  [
    "organizations.updateAddressCheckSettings",
    {
      description:
        "Updates the Organization's built-in email address check policy (`block`, `flag`, or `off` per check; syntax is always enforced and recipient SMTP servers on port 25 are never probed). Requires admin or owner role.",
      summary: "Update address check settings",
    },
  ],
  [
    "organizations.getConsentManagerSecret",
    {
      description:
        "Returns write-only status (`configured` and short non-secret `prefix`) for the Organization's Consent Manager webhook signing secret. Never returns the plaintext secret. Requires admin or owner role.",
      summary: "Get Consent Manager secret status",
    },
  ],
  [
    "organizations.rotateConsentManagerSecret",
    {
      description:
        "Generates, seals, and saves a new Consent Manager HMAC-SHA256 webhook signing secret, returning the plaintext secret once. Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Rotate Consent Manager webhook secret",
    },
  ],
  [
    "organizations.getTwoFactorPolicy",
    {
      description:
        "Returns the Organization's two-factor authentication enforcement policy together with enrolled and total member counts. Readable by all Members.",
      summary: "Get two-factor authentication policy",
    },
  ],
  [
    "organizations.updateTwoFactorPolicy",
    {
      description:
        "Enables or disables Organization-required two-factor authentication for browser sessions and MCP OAuth grants (API keys remain exempt). Requires owner or admin role, a sign-in within the last 10 minutes, and enrolled 2FA on the caller's own account when enabling.",
      summary: "Update two-factor authentication policy",
    },
  ],
  [
    "organizations.updateTrackingPrivacyProfile",
    {
      description:
        "Updates the Organization's default tracking privacy profile (`standard` or `strict_default_off` for Quebec Law 25 and French CNIL compliance). Under `strict_default_off`, open-tracking pixels and individualized click redirects stay off unless a Contact explicitly opts in. Requires owner or admin role.",
      summary: "Update tracking privacy profile",
    },
  ],
  [
    "apiKeys.list",
    {
      description:
        "Lists all API keys for the Organization without returning their secret tokens. Requires admin or owner role.",
      summary: "List API keys",
    },
  ],
  [
    "apiKeys.create",
    {
      description:
        "Creates a scoped Organization API key (`mq_...`) and returns the plaintext token once. Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Create an API key",
    },
  ],
  [
    "apiKeys.revoke",
    {
      description:
        "Immediately revokes an Organization API key so further requests with it are rejected. Requires admin or owner role.",
      summary: "Revoke an API key",
    },
  ],
  [
    "members.list",
    {
      description: "Lists all Members of the Organization and their roles.",
      summary: "List Members",
    },
  ],
  [
    "members.updateRole",
    {
      description:
        "Changes a Member's role (`owner`, `admin`, or `member`), preserving at least one owner. Requires owner role and a sign-in within the last 10 minutes.",
      summary: "Update a Member's role",
    },
  ],
  [
    "members.leave",
    {
      description:
        "Removes the signed-in user's own membership from the Organization while preserving at least one owner and the hosted Billing Account owner. Exempt from Organization-required 2FA enforcement so unenrolled members can leave.",
      summary: "Leave Organization",
    },
  ],
  [
    "members.remove",
    {
      description:
        "Removes a Member from the Organization while preserving at least one owner. Requires owner role and a sign-in within the last 10 minutes.",
      summary: "Remove a Member",
    },
  ],
  [
    "invitations.list",
    {
      description:
        "Lists pending invitations for the Organization. Requires owner role.",
      summary: "List invitations",
    },
  ],
  [
    "invitations.create",
    {
      description:
        "Creates an Organization invitation and emails a 7-day signed link through the System Mailer. Requires owner role and a sign-in within the last 10 minutes.",
      summary: "Create an invitation",
    },
  ],
  [
    "invitations.resend",
    {
      description:
        "Resends a pending Organization invitation with a fresh 7-day signed link through the System Mailer. Requires owner role and a sign-in within the last 10 minutes.",
      summary: "Resend an invitation",
    },
  ],
  [
    "invitations.revoke",
    {
      description:
        "Revokes a pending Organization invitation so its token can no longer be redeemed. Requires owner role.",
      summary: "Revoke an invitation",
    },
  ],
  [
    "invitations.preview",
    {
      description:
        "Public endpoint that validates a signed invitation token and returns the Organization name, assigned role, and expiry without revealing personal data.",
      summary: "Preview an invitation",
    },
  ],
  [
    "invitations.accept",
    {
      description:
        "Redeems a signed invitation token for a signed-in user whose email matches the invitation.",
      summary: "Accept an invitation",
    },
  ],
  [
    "invitations.acceptNewAccount",
    {
      description:
        "Public endpoint that atomically creates a verified account bound to an invitation's email address, joins the Organization, and consumes the token.",
      summary: "Create account from invitation",
    },
  ],
  [
    "invitations.listPending",
    {
      description:
        "Lists pending Organization invitations addressed to the signed-in user's verified email address.",
      summary: "List your pending invitations",
    },
  ],
  [
    "organizationTransfers.getPending",
    {
      description:
        "Returns the active pending ownership transfer for the Organization, or `null` if none exists. Hosted-only; requires Organization owner and Billing Account owner.",
      summary: "Get pending ownership transfer",
    },
  ],
  [
    "organizationTransfers.create",
    {
      description:
        "Initiates a hosted Organization ownership transfer to another Billing Account owner and emails a 7-day signed confirmation link through the System Mailer. Requires Organization owner, Billing Account owner, and a sign-in within the last 10 minutes.",
      summary: "Initiate ownership transfer",
    },
  ],
  [
    "organizationTransfers.cancel",
    {
      description:
        "Cancels a pending Organization ownership transfer so its link can no longer be accepted. Hosted-only; requires Organization owner and Billing Account owner.",
      summary: "Cancel ownership transfer",
    },
  ],
  [
    "organizationTransfers.preview",
    {
      description:
        "Validates a signed ownership transfer token for the signed-in receiving Billing Account owner and returns the transfer preview, receiving Organization usage, and any blocking condition.",
      summary: "Preview ownership transfer",
    },
  ],
  [
    "organizationTransfers.accept",
    {
      description:
        "Atomically transfers the Organization to the signed-in receiving owner's Billing Account, clears per-Organization send quotas, updates owner memberships while preserving all other members and data, and records an audit event.",
      summary: "Accept ownership transfer",
    },
  ],
  [
    "invitations.acceptPending",
    {
      description:
        "Accepts one of the signed-in verified user's pending Organization invitations in-app.",
      summary: "Accept a pending invitation",
    },
  ],
  [
    "contactFields.list",
    {
      description:
        "Lists all typed Contact custom field definitions in the Organization.",
      summary: "List Contact fields",
    },
  ],
  [
    "contactFields.create",
    {
      description:
        "Defines a new typed Contact custom field (`text`, `number`, `date`, or `boolean`, up to 100 per Organization). Its `key` and `type` are immutable after creation.",
      summary: "Create a Contact field",
    },
  ],
  [
    "contactFields.get",
    {
      description: "Returns a single Contact custom field definition by ID.",
      summary: "Get a Contact field",
    },
  ],
  [
    "contactFields.update",
    {
      description: "Renames a Contact custom field's display name.",
      summary: "Rename a Contact field",
    },
  ],
  [
    "contactFields.remove",
    {
      description:
        "Deletes a Contact custom field definition and cascades removal of all stored values for it.",
      summary: "Delete a Contact field",
    },
  ],
  [
    "contactImports.list",
    {
      description:
        "Returns a cursor-paged list of Contact import jobs, newest first.",
      summary: "List Contact imports",
    },
  ],
  [
    "contactImports.upload",
    {
      description:
        "Streams a CSV file or Mailchimp export ZIP archive (up to 10 MiB, 100 columns, 100,000 rows) with optional `sourcePlatform` (`csv`, `mailchimp`, `klaviyo`, `beehiiv`, `brevo`, `kit`, `substack`, `sendy`, or `listmonk`) to stage a Contact import and inspect detected files, consent breakdown, and sample rows.",
      summary: "Upload a Contact import file",
    },
  ],
  [
    "contactImports.liveLists",
    {
      description:
        "Session-only. Uses ephemeral Mailchimp, Kit v4, or listmonk API credentials (never persisted or logged) to list selectable remote audiences, forms, tags, or lists before pulling contacts.",
      summary: "Discover live import sources",
    },
  ],
  [
    "contactImports.livePull",
    {
      description:
        "Session-only. Uses ephemeral Mailchimp, Kit v4, or listmonk API credentials (never persisted or logged) to pull contacts and consent/suppression dispositions from the selected remote source into a staged `pending_mapping` Contact import ready for Step 2 mapping.",
      summary: "Pull contacts from a live API",
    },
  ],
  [
    "contactImports.get",
    {
      description:
        "Returns a Contact import job's status, source platform, detected files, consent preview summary, headers, sample rows, and processing counts (`created`, `updated`, `skipped`, `tagged`, `unsubscribed`, `pending`, `optedOut`, and `suppressed`).",
      summary: "Get a Contact import",
    },
  ],
  [
    "contactImports.discard",
    {
      description:
        "Discards a `pending_mapping` Contact import and deletes its staged rows. Refuses with `409 ContactImportNotStartable` if the import has already started or finished.",
      summary: "Discard a pending Contact import",
    },
  ],
  [
    "contactImports.start",
    {
      description:
        "Maps import columns to `email`, Contact custom fields, optional platform `tagsColumn` or listmonk JSON `attributesColumn`, selects target Lists and optional `optOutUnsubscribed`, and enqueues the background import job.",
      summary: "Start a Contact import",
    },
  ],
  [
    "contactImports.skippedRows",
    {
      description:
        "Returns a cursor-paged list of rows skipped during a Contact import along with their validation reasons.",
      summary: "List skipped import rows",
    },
  ],
  [
    "contactImports.exportSkippedRows",
    {
      description:
        "Streams a formula-escaped CSV export of every skipped row for a Contact import, ordered by row number ascending.",
      summary: "Export skipped import rows as CSV",
    },
  ],
  [
    "contactImports.verificationEstimate",
    {
      description:
        "Computes the exact pre-import count of unique valid addresses in a staged Contact import that will be sent to the Organization's configured third-party address verification vendor, accounting for deduplication, 90-day result caching, and `onlyUnmailed`.",
      summary: "Estimate import address verification",
    },
  ],
  [
    "integrations.getAddressVerification",
    {
      description:
        "Returns the Organization's configured third-party address verification Integration (`null` when disconnected) without returning its write-only API key. Readable by all Members.",
      summary: "Get address verification integration",
    },
  ],
  [
    "integrations.connectAddressVerification",
    {
      description:
        "Validates and connects a customer-owned third-party address verification Integration (ZeroBounce, MillionVerifier, or Bouncer), encrypting the write-only API key at rest. Requires admin or owner role.",
      summary: "Connect address verification integration",
    },
  ],
  [
    "integrations.updateAddressVerification",
    {
      description:
        "Updates an existing address verification Integration's master toggle, import/signup policies, or rotated API key (re-validating the new key before saving). Requires admin or owner role.",
      summary: "Update address verification integration",
    },
  ],
  [
    "integrations.disconnectAddressVerification",
    {
      description:
        "Disconnects the Organization's third-party address verification Integration and deletes its sealed API key while keeping existing Contact verification flags and timestamps intact. Requires admin or owner role.",
      summary: "Disconnect address verification integration",
    },
  ],
  [
    "integrations.getAiWriting",
    {
      description:
        "Returns non-secret status for the Organization's optional AI writing assistant (provider, model ID, custom base URL, masked key hint, enabled flag, and last verification timestamp). Never returns the stored API key. Readable by all Members.",
      summary: "Get AI writing integration status",
    },
  ],
  [
    "integrations.saveAiWriting",
    {
      description:
        "Configures, updates, or rotates the Organization's optional AI writing provider key and model ID (OpenRouter, OpenAI-compatible / AI Gateway, OpenAI, Google Gemini, or Anthropic). Validates the endpoint through `OutboundGuard`, verifies live when saving or rotating an API key, and seals the write-only key at rest. Requires admin or owner role.",
      summary: "Save AI writing integration",
    },
  ],
  [
    "integrations.testAiWriting",
    {
      description:
        "Runs a minimal live connectivity check against the Organization's stored AI writing integration (or candidate credentials in the request body) through `OutboundGuard`. Updates `lastVerifiedAt` when testing the stored configuration unchanged. Requires admin or owner role.",
      summary: "Test AI writing connection",
    },
  ],
  [
    "integrations.removeAiWriting",
    {
      description:
        "Deletes the Organization's AI writing integration and its sealed API key, immediately hiding all AI controls across visual editors. Permitted while read-only as a defensive credential removal. Requires admin or owner role.",
      summary: "Remove AI writing integration",
    },
  ],
  [
    "integrations.completeAiWriting",
    {
      description:
        "Proxies one bounded `@mailquilt/ai` writing completion through the Organization's enabled AI provider behind `OutboundGuard` (rate-limited per Organization member, never returning or logging credentials). Readable and callable by Members when enabled.",
      summary: "Run AI writing completion",
    },
  ],
  [
    "contacts.list",
    {
      description:
        "Returns a cursor-paged list of Contacts (50 per page, newest first) with optional email search, List/Subscription status filters, Tag filter (`tagId`), and typed custom field filters.",
      summary: "List Contacts",
    },
  ],
  [
    "contacts.create",
    {
      description:
        "Creates a Contact in the Organization with optional custom field values and initial List Subscriptions.",
      summary: "Create a Contact",
    },
  ],
  [
    "contacts.export",
    {
      description:
        "Streams a formula-escaped CSV export of Contacts matching the supplied filters (including `tagId`). Requires a sign-in within the last 10 minutes.",
      summary: "Export Contacts as CSV",
    },
  ],
  [
    "contacts.get",
    {
      description:
        "Returns a single Contact with its custom fields, Subscriptions (with List names and statuses), Tags, Opt-out state, Suppression state, and engagement summary.",
      summary: "Get a Contact",
    },
  ],
  [
    "contacts.consentEvents",
    {
      description:
        "Returns the append-only consent audit log for a single Contact, newest first, including action, source, List reference, and recorded proof (trusted client IP and scrubbed User-Agent on public recipient actions).",
      summary: "List Contact consent events",
    },
  ],
  [
    "contacts.timeline",
    {
      description:
        "Returns a cursor-paged chronological Activity Timeline for a single Contact uniting Campaign, Automation, and Transactional sends, opens, classified link clicks, bounces, complaints, consent changes, and Contact Events, newest first.",
      summary: "List Contact activity timeline",
    },
  ],
  [
    "contacts.identify",
    {
      description:
        "Segment-compatible `/identify` upsert: creates or updates a Contact by `email`, `traits.email`, or `userId`, maps matching `traits` onto Organization custom fields (ignoring unknown traits), and optionally subscribes to `listIds` without ever lifting an Opt-out or re-subscribing an unsubscribed Contact.",
      summary: "Identify (upsert) a Contact (Segment-compatible)",
    },
  ],
  [
    "contacts.exportContact",
    {
      description:
        "Downloads a single-Contact GDPR JSON export containing the Contact's profile, custom fields, Tags, Subscriptions, Opt-out and Suppression status, engagement summary, full consent history, retained delivery events, and retained Contact Events. Does not require a recent sign-in.",
      summary: "Export a Contact's data (JSON)",
    },
  ],
  [
    "contacts.update",
    {
      description:
        "Updates a Contact's email address (rejecting case-insensitive duplicates with `409 ContactAlreadyExists` while preserving Subscriptions, custom fields, and Opt-out) and/or merges updates to custom field values (`null` clears a field; omitted keys stay unchanged).",
      summary: "Update a Contact",
    },
  ],
  [
    "contacts.sendReconfirmation",
    {
      description:
        "Sends a cookieless HMAC-signed CASL re-confirmation email for an active implied-consent Subscription so the recipient can upgrade to express consent.",
      summary: "Send a consent re-confirmation email",
    },
  ],
  [
    "contacts.updateSubscriptionConsent",
    {
      description:
        "Updates a Subscription's legal basis and optional CASL expiry timestamp (for example upgrading an implied Subscription to `express` and clearing `consentExpiresAt`).",
      summary: "Update Subscription consent",
    },
  ],
  [
    "contacts.unsubscribe",
    {
      description:
        "Manually unsubscribes a Contact from one List, transitioning a `subscribed` or `pending` Subscription to `unsubscribed` without re-subscribing already unsubscribed Contacts or lifting an Opt-out.",
      summary: "Unsubscribe a Contact from a List",
    },
  ],
  [
    "contacts.remove",
    {
      description:
        "Permanently deletes a Contact, cascading Subscriptions, Tags, custom field values, engagement summary, confirmation deliveries, and automation deliveries. Anonymizes `campaign_recipients.email` and matching `contact_import_skipped_rows.email` to `NULL` while preserving Campaign totals and delivery events, clears plaintext email from any existing Suppression rows, and retains a non-removable keyed HMAC-SHA256 Suppression hash (`email: null, erased: true`) when an Opt-out, unsubscribe, or existing Suppression applies.",
      summary: "Delete a Contact",
    },
  ],
  [
    "contacts.addTag",
    {
      description:
        "Attaches an existing Tag to a single Contact (up to 50 Tags per Contact; idempotent if already attached).",
      summary: "Attach a Tag to a Contact",
    },
  ],
  [
    "contacts.removeTag",
    {
      description:
        "Detaches an existing Tag from a single Contact (idempotent if not attached).",
      summary: "Detach a Tag from a Contact",
    },
  ],
  [
    "contacts.attachTags",
    {
      description:
        "Attaches one or more existing Tags to up to 50 Contacts in one atomic set-based operation, enforcing the 50 Tags/Contact limit.",
      summary: "Bulk attach Tags to Contacts",
    },
  ],
  [
    "contacts.detachTags",
    {
      description:
        "Detaches one or more existing Tags from up to 50 Contacts in one atomic set-based operation.",
      summary: "Bulk detach Tags from Contacts",
    },
  ],
  [
    "events.create",
    {
      description:
        "Records a named Contact Event (`evt_…`) with optional shallow JSON properties (up to 32 keys, primitive values, max 4 KiB). Identifies the Contact by `contactId` or `email` (atomically auto-creating an unknown `email` with zero List Subscriptions), and deduplicates replays for 24 hours per Organization when `idempotencyKey` is provided.",
      summary: "Record a Contact Event",
    },
  ],
  [
    "events.track",
    {
      description:
        "Segment-compatible `/track` event ingestion alias: normalizes Segment `event` names (e.g. `Order Completed` → `order_completed`), resolves the Contact by `contactId`, `email`, `properties.email`, or `userId` (including `user_id` custom field lookup), accepts optional `timestamp` for Segment wire compatibility while recording server receipt time, deduplicates `messageId` for 24 hours, and triggers matching Automations and Segments.",
      summary: "Track a Contact Event (Segment-compatible)",
    },
  ],
  [
    "events.listNames",
    {
      description:
        "Returns distinct Event names and top-level property keys observed in retained Contact Events or mapped on Incoming Webhooks for the Organization (up to 200 names, 25 keys per name), ordered by most recent occurrence.",
      summary: "List Event names",
    },
  ],
  [
    "events.listForContact",
    {
      description:
        "Returns a cursor-paged list of retained Events for one Contact (50 per page, newest first).",
      summary: "List Contact Events",
    },
  ],
  [
    "automations.list",
    {
      description:
        "Returns all Automations in the Organization with their status, Trigger kind, and latest published version summary.",
      summary: "List Automations",
    },
  ],
  [
    "automations.create",
    {
      description:
        "Creates a new draft Automation (`aut_…`) after validating its acyclic Step graph (max 50 Steps across `send`, `wait`, `wait_for_event`, `branch`, `ab_split`, `add_tag`, `remove_tag`, `add_to_list`, `remove_from_list`, `update_field`, and `exit`; optional Exit-on-Event `goal`; per Send Step: optional single-line preheader up to 200 characters, `event.*` and Contact merge tags, max 256 KiB rendered HTML, 512 KiB visual document, 256 KiB plain text, and 900 KiB combined within the 4 MiB Automation draft JSON body limit) and referenced Lists, Tags, custom fields, and Provider Connections.",
      summary: "Create an Automation",
    },
  ],
  [
    "automations.get",
    {
      description:
        "Returns one Automation with its editable draft definition and latest immutable published version (`auv_…`), if published.",
      summary: "Get an Automation",
    },
  ],
  [
    "automations.update",
    {
      description:
        "Updates an Automation's editable draft without mutating any published version; in-flight Runs remain pinned to the version they started on. Archived Automations cannot be edited.",
      summary: "Update an Automation draft",
    },
  ],
  [
    "automations.remove",
    {
      description:
        "Deletes a draft Automation that has never been published (`409 AutomationNotDraft` for published, paused, or archived Automations).",
      summary: "Delete a draft Automation",
    },
  ],
  [
    "automations.publish",
    {
      description:
        "Validates the Automation's DAG, Sending Domain DNS (15-minute cache), Organization postal address, and tracking domain (when Send Steps exist), and freezes a new immutable `automation_versions` row (`auv_…`). Publishing a `draft` Automation sets it `active`; publishing a `paused` Automation keeps it `paused` until explicitly resumed.",
      summary: "Publish an Automation",
    },
  ],
  [
    "automations.pause",
    {
      description:
        "Pauses an active Automation: halts new Trigger enrollments and transitions waiting/running Runs to `paused` so waits stay frozen until resumed.",
      summary: "Pause an Automation",
    },
  ],
  [
    "automations.resume",
    {
      description:
        "Resumes a paused Automation: re-activates Triggers, moves paused Runs back to `waiting`/`running`, and reschedules or immediately catches up elapsed waits.",
      summary: "Resume an Automation",
    },
  ],
  [
    "automations.archive",
    {
      description:
        "Archives an Automation: permanently stops Triggers and exits all running, waiting, or paused Runs cleanly.",
      summary: "Archive an Automation",
    },
  ],
  [
    "automations.listRuns",
    {
      description:
        "Returns a cursor-paged list of Automation Runs (`aur_…`, 50 per page, newest first), filterable by `status`, `versionId`, `stepId`, and Contact `email` substring, along with published `versions` summaries.",
      summary: "List Automation Runs",
    },
  ],
  [
    "automations.getRunSteps",
    {
      description:
        "Returns the executed Step history (`automation_run_steps`) for a single Automation Run, ordered chronologically.",
      summary: "Get Automation Run step history",
    },
  ],
  [
    "automations.getStepCounts",
    {
      description:
        "Returns per-step aggregate counts (`entered`, `waiting`, `sent`, `exited`, `failed`) for the latest published version or a chosen `versionId`.",
      summary: "Get Automation per-step counts",
    },
  ],
  [
    "automations.simulate",
    {
      description:
        "Runs a read-only dry-run trace of an Automation's draft or latest published version for a single Contact without creating Runs, mutating state, or sending email. Accepts optional sample `eventProperties` to render `event.*` merge tags and evaluate event conditions, plus optional `goalEventMet` and `waitForEventOutcome` simulation toggles.",
      summary: "Simulate an Automation for a Contact",
    },
  ],
  [
    "automations.testSend",
    {
      description:
        "Sends a test copy of an Automation `send` step through its configured Provider Connection (or the Organization default). Defaults `to` to the signed-in user's email when called over a session, allows a custom recipient under the test-email rate limit (10 per 10 minutes), and honors optional overrides for unsaved builder edits.",
      summary: "Send a test email for an Automation step",
    },
  ],
  [
    "automations.clone",
    {
      description:
        "Clones an Automation into another Organization where the signed-in user is an admin or owner (session-only; requires the same Billing Account on hosted installs). Always creates a draft with zero active runs, remaps matching Lists, Tags, custom fields, verified Sending Domains, and Provider Connections by exact name/key, clears unmatched references to safe placeholders, duplicates referenced internal images into destination storage, and returns a structured resolution checklist.",
      summary: "Clone an Automation to another Organization",
    },
  ],
  [
    "suppressions.list",
    {
      description:
        "Returns a cursor-paged list of Suppressions in the Organization, newest first. GDPR-erased rows return `email: null`, `erased: true`, and a non-reversible truncated `keyedHashPrefix`.",
      summary: "List Suppressions",
    },
  ],
  [
    "suppressions.export",
    {
      description:
        "Streams a formula-escaped CSV export of Suppressions matching the supplied `reason` and `search` filters, newest first. GDPR-erased keyed-hash rows export as `[erased:hmac:…]` with no plaintext email.",
      summary: "Export Suppressions as CSV",
    },
  ],
  [
    "suppressions.add",
    {
      description:
        "Adds up to 250 manual Suppressions in one request; addresses already Suppressed keep their existing reason.",
      summary: "Add manual Suppressions",
    },
  ],
  [
    "suppressions.remove",
    {
      description:
        "Removes a non-erased `manual` Suppression. Bounce, complaint, deleted-unsubscribed, and GDPR-erased keyed-hash Suppressions cannot be removed (`409 SuppressionNotRemovable`).",
      summary: "Remove a manual Suppression",
    },
  ],
  [
    "lists.list",
    {
      description:
        "Returns all Lists in the Organization with their Subscription counts and double opt-in settings.",
      summary: "List Lists",
    },
  ],
  [
    "lists.create",
    {
      description:
        "Creates a new List with optional double opt-in and confirmation email settings.",
      summary: "Create a List",
    },
  ],
  [
    "lists.get",
    {
      description: "Returns details for a single List by ID.",
      summary: "Get a List",
    },
  ],
  [
    "lists.update",
    {
      description:
        "Updates a List's name, double opt-in mode, and confirmation email settings.",
      summary: "Update a List",
    },
  ],
  [
    "lists.remove",
    {
      description:
        "Deletes a List, cascading its Subscriptions, signup form, and draft/sent/cancelled Campaign links while keeping Contacts intact. Refuses with `409 ListInUse` when referenced by any `scheduled`, `preparing`, `sending`, or `paused` Campaign, any saved Segment rule, any `active` or `paused` Automation Trigger, or any Incoming Webhook mapping.",
      summary: "Delete a List",
    },
  ],
  [
    "lists.addContacts",
    {
      description:
        "Subscribes up to 50 Contacts to a List (`pending` when double opt-in is enabled, `subscribed` otherwise) without overwriting existing Subscriptions.",
      summary: "Add Contacts to a List",
    },
  ],
  [
    "lists.resendConfirmation",
    {
      description:
        "Queues a fresh double opt-in confirmation email for a Contact whose Subscription to the List is still `pending`. Refuses with `409 SubscriptionNotPending` otherwise.",
      summary: "Resend double opt-in confirmation",
    },
  ],
  [
    "lists.getSignupForm",
    {
      description:
        "Returns the public signup form configuration and published slug for a List.",
      summary: "Get List signup form",
    },
  ],
  [
    "lists.updateSignupForm",
    {
      description:
        "Enables, disables, or updates the public signup form copy (heading, description, button label, success message) and slug for a List.",
      summary: "Update List signup form",
    },
  ],
  [
    "segments.list",
    {
      description:
        "Returns all saved Segments in the Organization, ordered by most recently updated first.",
      summary: "List Segments",
    },
  ],
  [
    "segments.create",
    {
      description:
        "Creates a saved Segment with a two-level rule tree (max depth 2, up to 25 predicates) after validating referenced Campaigns, Lists, Tags, and custom fields.",
      summary: "Create a Segment",
    },
  ],
  [
    "segments.preview",
    {
      description:
        "Evaluates an unsaved Segment rule tree live in one parameterized SQL query and returns one cursor-paged page of matching Contacts with total and emailable counts.",
      summary: "Preview Segment rules",
    },
  ],
  [
    "segments.get",
    {
      description: "Returns a single saved Segment and its rule tree by ID.",
      summary: "Get a Segment",
    },
  ],
  [
    "segments.update",
    {
      description:
        "Replaces a saved Segment's name and rule tree after validating referenced Campaigns, Lists, Tags, and custom fields.",
      summary: "Update a Segment",
    },
  ],
  [
    "segments.remove",
    {
      description:
        "Deletes a Segment, cascading draft/sent/cancelled Campaign links. Refuses with `409 SegmentInUse` when referenced by any `scheduled`, `preparing`, `sending`, or `paused` Campaign.",
      summary: "Delete a Segment",
    },
  ],
  [
    "segments.contacts",
    {
      description:
        "Evaluates a saved Segment live in one parameterized SQL query and returns one cursor-paged page of matching Contacts with total and emailable counts.",
      summary: "List Contacts matching a Segment",
    },
  ],
  [
    "segments.clone",
    {
      description:
        "Clones a Segment into another Organization where the signed-in user is an admin or owner (session-only; requires the same Billing Account on hosted installs). Remaps matching Lists, Tags, and custom fields by exact name/key, clears unmatched or Organization-private Campaign references to fail-closed placeholders, and returns a structured resolution checklist.",
      summary: "Clone a Segment to another Organization",
    },
  ],
  [
    "sunsetPolicies.get",
    {
      description:
        "Returns the Organization's Automated Sunset Policy configuration (or safe disabled defaults when not yet configured) along with the 20 most recent daily evaluation runs.",
      summary: "Get Sunset Policy and recent runs",
    },
  ],
  [
    "sunsetPolicies.update",
    {
      description:
        "Creates or updates the Organization's Automated Sunset Policy after validating same-Organization Tag and excluded List ownership. Enabling a policy whose live dry-run matches strictly more than 50% of subscribed Contacts returns `409 SunsetBlastRadiusConfirmationRequired` unless `confirmBlastRadius: true` is supplied.",
      summary: "Update Sunset Policy",
    },
  ],
  [
    "sunsetPolicies.preview",
    {
      description:
        "Computes a live read-only dry-run preview against `contact_engagement`, `contacts`, `subscriptions`, and `contact_sunset_warnings` (without scanning `delivery_events`) showing matching inactive Contacts, share of subscribed Contacts, win-back window count, snoozed skips, and sample Contacts.",
      summary: "Preview Sunset Policy impact",
    },
  ],
  [
    "sunsetPolicies.createWinBackAutomation",
    {
      description:
        "Creates a draft Automation triggered by `mailquilt.sunset_warning` with a starter win-back email step and returns its ID so the operator can customize and publish it.",
      summary: "Create starter sunset win-back Automation",
    },
  ],
  [
    "tags.list",
    {
      description:
        "Returns all Tags in the Organization with their Contact counts, sorted alphabetically.",
      summary: "List Tags",
    },
  ],
  [
    "tags.create",
    {
      description:
        "Creates a new Organization-scoped Tag (1–64 trimmed characters, case-insensitive unique, up to 500 per Organization).",
      summary: "Create a Tag",
    },
  ],
  [
    "tags.get",
    {
      description: "Returns a single Tag by ID with its Contact count.",
      summary: "Get a Tag",
    },
  ],
  [
    "tags.update",
    {
      description: "Renames a Tag (case-insensitive unique per Organization).",
      summary: "Rename a Tag",
    },
  ],
  [
    "tags.remove",
    {
      description:
        "Deletes a Tag and detaches it from all Contacts without changing any List Subscriptions. Refuses with `409 TagInUse` when referenced by any Incoming Webhook mapping or an enabled `tag_only` Sunset Policy.",
      summary: "Delete a Tag",
    },
  ],
  [
    "providerConnections.list",
    {
      description:
        "Lists all Provider Connections in the Organization without returning stored credentials.",
      summary: "List Provider Connections",
    },
  ],
  [
    "providerConnections.create",
    {
      description:
        "Creates an Amazon SES, Mailgun, Postmark, SendGrid, Lettermint, or SMTP Provider Connection with encrypted write-only credentials. Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Create a Provider Connection",
    },
  ],
  [
    "providerConnections.update",
    {
      description:
        "Updates a Provider Connection's sender, rate limit, or credentials. Changing an SMTP server, access-key SES Region, Mailgun region/domain, Postmark Message Stream, or switching providers requires re-entering credentials; IAM-role SES Region and Role ARN cannot be changed in place. Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Update a Provider Connection",
    },
  ],
  [
    "providerConnections.delete",
    {
      description:
        "Deletes a Provider Connection. Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Delete a Provider Connection",
    },
  ],
  [
    "providerConnections.makeCampaignDefault",
    {
      description:
        "Sets this Provider Connection as the Organization's default for new Campaigns. Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Set default Campaign Provider",
    },
  ],
  [
    "providerConnections.makeTransactionalDefault",
    {
      description:
        "Sets this Provider Connection as the Organization's default for Transactional Messages. Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Set default Transactional Provider",
    },
  ],
  [
    "providerConnections.runSesBouncePreflight",
    {
      description:
        "Sends a signed probe email through an Amazon SES Provider Connection to bounce@simulator.amazonses.com and records pending preflight state until the resulting SNS bounce lands in Mailquilt's feedback pipeline. Requires admin or owner role.",
      summary: "Run SES bounce-loop preflight",
    },
  ],
  [
    "providerConnections.sesNotificationsUrl",
    {
      description:
        "Returns the signed Amazon SNS webhook URL for an Amazon SES Provider Connection's bounce and complaint notifications. Requires admin or owner role.",
      summary: "Get SES notifications URL",
    },
  ],
  [
    "providerConnections.mailgunNotificationsUrl",
    {
      description:
        "Returns the signed Mailgun webhook URL for a Mailgun Provider Connection's bounce and complaint notifications. Requires admin or owner role.",
      summary: "Get Mailgun notifications URL",
    },
  ],
  [
    "providerConnections.configureMailgunWebhooks",
    {
      description:
        "Automatically registers or repairs Mailgun bounce and complaint webhooks for a Mailgun Provider Connection and seals its HTTP webhook signing key. Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Configure Mailgun webhooks",
    },
  ],
  [
    "providerConnections.saveMailgunSigningKey",
    {
      description:
        "Saves a Mailgun HTTP webhook signing key manually for a Mailgun Provider Connection (used with narrow send-only Domain Sending Keys). Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Save Mailgun webhook signing key",
    },
  ],
  [
    "providerConnections.createPostmarkBroadcastStream",
    {
      description:
        "Creates a new Postmark Broadcast Message Stream using a Server API token during onboarding. Requires admin or owner role.",
      summary: "Create Postmark Broadcast stream",
    },
  ],
  [
    "providerConnections.postmarkNotificationsUrl",
    {
      description:
        "Returns the signed Postmark webhook URL for a Postmark Provider Connection's bounce and spam complaint notifications. Requires admin or owner role.",
      summary: "Get Postmark notifications URL",
    },
  ],
  [
    "providerConnections.configurePostmarkWebhooks",
    {
      description:
        "Automatically registers or repairs Postmark bounce and spam complaint webhooks for a Postmark Provider Connection and seals its generated webhook secret header. Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Configure Postmark webhooks",
    },
  ],
  [
    "providerConnections.savePostmarkWebhookSecret",
    {
      description:
        "Saves a Postmark webhook secret header value manually for a Postmark Provider Connection. Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Save Postmark webhook secret",
    },
  ],
  [
    "providerConnections.sendGridNotificationsUrl",
    {
      description:
        "Returns the signed SendGrid Event Webhook URL for a SendGrid Provider Connection's bounce and complaint notifications. Requires admin or owner role.",
      summary: "Get SendGrid notifications URL",
    },
  ],
  [
    "providerConnections.configureSendGridWebhooks",
    {
      description:
        "Automatically registers or repairs a dedicated ECDSA-signed SendGrid Event Webhook for a SendGrid Provider Connection and seals its ECDSA verification key. Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Configure SendGrid Event Webhook",
    },
  ],
  [
    "providerConnections.saveSendGridPublicKey",
    {
      description:
        "Saves a SendGrid Event Webhook ECDSA verification key manually for a SendGrid Provider Connection (used with narrow send-only API keys or single-webhook SendGrid plans). Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Save SendGrid webhook verification key",
    },
  ],
  [
    "providerConnections.lettermintNotificationsUrl",
    {
      description:
        "Returns the signed Lettermint webhook URL for a Lettermint Provider Connection's bounce and spam complaint notifications. Requires admin or owner role.",
      summary: "Get Lettermint notifications URL",
    },
  ],
  [
    "providerConnections.saveLettermintWebhookSecret",
    {
      description:
        "Saves or rotates the HMAC-SHA256 webhook signing secret (X-Lettermint-Signature) for a Lettermint Provider Connection and unlocks Sample-first sending. Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Save Lettermint webhook signing secret",
    },
  ],
  [
    "providerConnections.removeLettermintWebhookSecret",
    {
      description:
        "Removes the sealed HMAC-SHA256 webhook signing secret from a Lettermint Provider Connection. Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Remove Lettermint webhook signing secret",
    },
  ],
  [
    "providerConnections.createSesSetupSession",
    {
      description:
        "Starts a 24-hour guided 1-click AWS CloudFormation setup session and returns a pre-filled launch link with a reserved SNS webhook URL. Requires admin or owner role.",
      summary: "Start guided SES setup session",
    },
  ],
  [
    "providerConnections.getSesSetupSession",
    {
      description:
        "Checks the state of a guided Amazon SES CloudFormation setup session, including whether SNS has confirmed its subscription. Requires admin or owner role.",
      summary: "Get guided SES setup session",
    },
  ],
  [
    "providerConnections.inspect",
    {
      description:
        "Verifies Provider credentials before saving—running an SMTP handshake, checking Amazon SES quotas and identities, discovering Mailgun domains and DKIM selectors, listing Postmark server Message Streams, inspecting SendGrid API key scopes and authenticated domains, or validating a Lettermint API token. Requires admin or owner role.",
      summary: "Inspect Provider credentials",
    },
  ],
  [
    "providerConnections.createSesDomainIdentity",
    {
      description:
        "Creates a domain identity in Amazon SES (with optional custom MAIL FROM subdomain) using an existing SES Provider Connection. Requires admin or owner role.",
      summary: "Create SES domain identity",
    },
  ],
  [
    "providerConnections.sendTestEmail",
    {
      description:
        "Sends a test email through a Provider Connection's default sender (rate-limited to 10 per 10 minutes per user). Requires admin or owner role.",
      summary: "Send Provider test email",
    },
  ],
  [
    "providerConnections.saveSmtpBounceMailbox",
    {
      description:
        "Creates or updates an SMTP Provider Connection's IMAP bounce and complaint mailbox after live verification, encrypting its credentials at rest. Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Save SMTP bounce mailbox",
    },
  ],
  [
    "providerConnections.removeSmtpBounceMailbox",
    {
      description:
        "Removes an SMTP Provider Connection's IMAP bounce and complaint mailbox and its sealed credentials. Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Remove SMTP bounce mailbox",
    },
  ],
  [
    "providerConnections.verifySmtpBounceMailbox",
    {
      description:
        "Verifies connectivity to an IMAP bounce and complaint mailbox without saving credentials (rate-limited to 20 per 10 minutes per user). Requires admin or owner role.",
      summary: "Verify SMTP bounce mailbox",
    },
  ],
  [
    "providerConnections.pollSmtpBounceMailbox",
    {
      description:
        "Triggers an immediate poll of an SMTP Provider Connection's configured IMAP bounce and complaint mailbox (rate-limited to 10 per 10 minutes per user). Requires admin or owner role.",
      summary: "Poll SMTP bounce mailbox",
    },
  ],
  [
    "providerConnections.smtpNotificationsUrl",
    {
      description:
        "Returns the signed webhook URL for receiving bounce and complaint notifications on an SMTP Provider Connection. Requires admin or owner role.",
      summary: "Get SMTP notifications URL",
    },
  ],
  [
    "providerConnections.saveSmtpWebhookSecret",
    {
      description:
        "Saves or rotates an SMTP Provider Connection's write-only HMAC-SHA256 webhook signing secret, encrypted at rest. Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Save SMTP webhook signing secret",
    },
  ],
  [
    "providerConnections.removeSmtpWebhookSecret",
    {
      description:
        "Removes an SMTP Provider Connection's sealed webhook signing secret. Requires admin or owner role and a sign-in within the last 10 minutes.",
      summary: "Remove SMTP webhook signing secret",
    },
  ],
  [
    "securityEvents.list",
    {
      description:
        "Returns a cursor-paged list of Organization security events retained for 365 days by default (configurable `90`–`3650` days via `SECURITY_LOG_RETENTION_DAYS`). Requires owner role.",
      summary: "List security events",
    },
  ],
  [
    "sendingDomains.list",
    {
      description:
        "Lists all Sending Domains configured for the Organization and their last DNS check results.",
      summary: "List Sending Domains",
    },
  ],
  [
    "sendingDomains.create",
    {
      description:
        "Adds a Sending Domain with its DKIM selectors and optional custom return path. Requires admin or owner role.",
      summary: "Add a Sending Domain",
    },
  ],
  [
    "sendingDomains.get",
    {
      description:
        "Returns a Sending Domain along with its DKIM selectors, return path, detected DNS host, and latest DNS check.",
      summary: "Get a Sending Domain",
    },
  ],
  [
    "sendingDomains.update",
    {
      description:
        "Updates a Sending Domain's DKIM selectors or custom return path. Requires admin or owner role.",
      summary: "Update a Sending Domain",
    },
  ],
  [
    "sendingDomains.check",
    {
      description:
        "Runs live DNS lookups for DKIM, DMARC, SPF, and return-path MX records and stores the result. Requires admin or owner role.",
      summary: "Check Sending Domain DNS",
    },
  ],
  [
    "sendingDomains.publishCloudflareDns",
    {
      description:
        "Previews or applies missing DNS records to Cloudflare using a one-time ephemeral API token that is never stored (`proxied: false`, never overwrites existing DMARC, SPF, or apex MX). Requires admin or owner role.",
      summary: "Publish DNS records to Cloudflare",
    },
  ],
  [
    "sendingDomains.getDomainConnect",
    {
      description:
        "Checks whether this Sending Domain's DNS provider advertises Domain Connect Sync UX for credential-free 1-click DNS setup. Returns `{ available: false, providerName: null }` when Domain Connect is unconfigured or unsupported. Requires admin or owner role.",
      summary: "Check Domain Connect availability for Sending Domain",
    },
  ],
  [
    "sendingDomains.startDomainConnect",
    {
      description:
        "Generates an RSA-SHA256 signed Domain Connect Sync UX redirect URL for missing DKIM, DMARC, additive SPF (`SPFM`), and optional return-path records with an origin-bound `redirect_uri` and HMAC-signed `state` token. Requires admin or owner role.",
      summary: "Start Domain Connect setup for Sending Domain",
    },
  ],
  [
    "sendingDomains.completeDomainConnect",
    {
      description:
        "Verifies the HMAC-signed Domain Connect return `state` token against the signed-in user, Organization, and Sending Domain, then runs a live DNS check without blindly marking DNS verified. Requires admin or owner role.",
      summary: "Complete Domain Connect setup for Sending Domain",
    },
  ],
  [
    "sendingDomains.remove",
    {
      description:
        "Removes a Sending Domain from the Organization. Campaigns can no longer send from it. Requires admin or owner role.",
      summary: "Remove a Sending Domain",
    },
  ],
  [
    "campaigns.list",
    {
      description:
        "Returns a cursor-paged list of Campaigns in the Organization, newest first.",
      summary: "List Campaigns",
    },
  ],
  [
    "campaigns.create",
    {
      description:
        "Creates a new draft Campaign in `visual`, `markdown`, or `html` format (defaulting to `html`). Drafts may be saved flexibly without a sender (`from: null`), Provider Connection, or target Lists/Segments yet (up to 20 included/excluded Lists and 10 included/excluded Segments; optional single-line preheader up to 200 characters; rendered HTML capped at 256 KiB UTF-8 JSON and visual document at 512 KiB / 900 KiB combined within the 8 MiB Campaign draft JSON body limit), with optional open/click tracking and Sample-first sending on feedback-capable Provider Connections.",
      summary: "Create a Campaign",
    },
  ],
  [
    "campaigns.overview",
    {
      description:
        "Returns aggregate Campaign counts and recent delivery overview metrics for the Organization.",
      summary: "Get Campaign overview",
    },
  ],
  [
    "campaigns.updateArchive",
    {
      description:
        "Toggles whether a Campaign is published to the Organization's public web archive and RSS feed (with an optional custom lowercase issue slug). Drafts marked published appear automatically once sent; only sent Campaigns belonging to an Organization with its public archive enabled are served publicly.",
      summary: "Update Campaign public archive status",
    },
  ],
  [
    "analytics.growth",
    {
      description:
        "Returns Organization-scoped daily subscriber growth, unsubscribes, opt-outs, suppressions, net growth, delivery and engagement trends (including verified human clicks vs. filtered bot/NHI clicks), and top sent Campaigns over either a custom `[from, to]` date range (up to 365 days) or a rolling 7-, 30-, or 90-day window bucketed in the requested IANA time zone (`tz`, defaulting to `UTC`), optionally filtered to a single List.",
      summary: "Get audience growth and engagement analytics",
    },
  ],
  [
    "analytics.transactional",
    {
      description:
        "Returns Organization-scoped daily live transactional send volume (excluding sandbox dry-runs and unsent scheduled/cancelled messages), 7-day rolling averages, delivery rate, failures, hard bounces, zero-issue day count, and top templates by volume over either a custom `[from, to]` date range (up to 365 days) or a rolling 7-, 30-, or 90-day window bucketed in the requested IANA time zone (`tz`, defaulting to `UTC`).",
      summary: "Get live transactional delivery analytics",
    },
  ],
  [
    "campaigns.countRecipients",
    {
      description:
        "Counts deduplicated eligible recipients for a set of included and excluded Lists and Segments using the exact query used when sending.",
      summary: "Count Campaign recipients",
    },
  ],
  [
    "campaigns.get",
    {
      description: "Returns a single Campaign by ID.",
      summary: "Get a Campaign",
    },
  ],
  [
    "campaigns.report",
    {
      description:
        "Returns delivery and engagement totals for a Campaign (`sent`, `failed`, `delivered`, `bounced`, `hardBounced`, `softBounced`, `complained`, `unsubscribed`, `opened`, `clicked`, `humanClicked`, `botClicks`, `reviewClicks`, `feedbackTracked`, and `opensInflatedByPrivacyProtection`), per-mailbox-provider breakdown (`ispBreakdown`), and per-link click aggregates (`links`, ordered by `uniqueHumanClicks` descending, then `uniqueClicks` descending, then `totalClicks` descending, then `url` ascending).",
      summary: "Get Campaign report",
    },
  ],
  [
    "campaigns.issues",
    {
      description:
        "Returns a cursor-paged list of recipients affected by a delivery issue (`hard-bounce`, `soft-bounce`, `complaint`, or `failed`) for a Campaign, ordered by `contactId` descending, including any recorded reason, current Suppression state, and timestamp.",
      summary: "List Campaign delivery issues",
    },
  ],
  [
    "campaigns.update",
    {
      description:
        "Updates a draft Campaign (`visual`, `markdown`, or `html`), incrementing its `revision`. Accepts an optional `expectedRevision` for optimistic concurrency control (`409 CampaignRevisionConflict` on mismatch). Campaigns that are scheduled, preparing, sending, paused, sent, or cancelled cannot be edited.",
      summary: "Update a Campaign",
    },
  ],
  [
    "campaigns.delete",
    {
      description:
        "Deletes a draft Campaign permanently, cascading its audience links. Campaigns that are scheduled, preparing, sending, paused, sent, or cancelled cannot be deleted (`CampaignNotDraft`).",
      summary: "Delete a draft Campaign",
    },
  ],
  [
    "campaigns.duplicate",
    {
      description:
        "Duplicates any Campaign (draft, scheduled, preparing, sending, paused, sent, or cancelled) into a fresh independent draft copy with ` (copy)` appended to its subject, resetting schedule and delivery fields and clearing a deleted Provider Connection.",
      summary: "Duplicate a Campaign",
    },
  ],
  [
    "campaigns.send",
    {
      description:
        "Requires at least one target List or Segment (`CampaignAudienceRequired`) and a configured `from` address (`CampaignSenderRequired`), runs live DKIM/DMARC verification on the From domain, verifies the Organization's postal address, snapshots eligible recipients, and starts background delivery.",
      summary: "Send a Campaign now",
    },
  ],
  [
    "campaigns.schedule",
    {
      description:
        "Schedules a draft Campaign for a future minute in an IANA time zone (or reschedules an already scheduled Campaign) after requiring a target audience (`CampaignAudienceRequired`), `from` address (`CampaignSenderRequired`), Sending Domain, and prerequisites.",
      summary: "Schedule a Campaign",
    },
  ],
  [
    "campaigns.cancelSchedule",
    {
      description:
        "Cancels a Campaign's schedule (or clears a missed-schedule notice) and returns it to draft.",
      summary: "Cancel a Campaign schedule",
    },
  ],
  [
    "campaigns.pause",
    {
      description:
        "Pauses a sending Campaign before its next unclaimed recipient email.",
      summary: "Pause a Campaign",
    },
  ],
  [
    "campaigns.resume",
    {
      description:
        "Resumes a paused Campaign (re-queueing remaining batches after a manual or automatic pause, and recording an explicit auto-pause override when resuming an auto-paused Campaign) after re-checking its Sending Domain.",
      summary: "Resume a Campaign",
    },
  ],
  [
    "campaigns.cancel",
    {
      description:
        "Permanently cancels a preparing, sending, or paused Campaign; preparation halts and unsent recipients are left unsent.",
      summary: "Cancel a Campaign",
    },
  ],
  [
    "campaigns.pickAbWinner",
    {
      description:
        "Manually locks the winning variant for a sending A/B test Campaign and immediately releases holdout delivery.",
      summary: "Pick A/B test winner",
    },
  ],
  [
    "campaigns.preview",
    {
      description:
        "Renders a Campaign's HTML, plain-text part, and subject with merge tags resolved (optionally for a specific Contact) and the required footer appended.",
      summary: "Preview a Campaign",
    },
  ],
  [
    "campaigns.testSend",
    {
      description:
        "Sends a preview test email of a Campaign through its Provider Connection (rate-limited to 10 per 10 minutes per user).",
      summary: "Send Campaign test email",
    },
  ],
  [
    "campaigns.getProofing",
    {
      description:
        "Returns a Campaign's active client proofing and live report links, numbered proofing versions, review comments, and approval status.",
      summary: "Get Campaign proofing and share status",
    },
  ],
  [
    "campaigns.createProofingLink",
    {
      description:
        "Creates or returns the active revocable zero-seat client proofing link for a draft Campaign and ensures an initial proofing version snapshot exists.",
      summary: "Create Campaign client proofing link",
    },
  ],
  [
    "campaigns.revokeProofingLink",
    {
      description:
        "Immediately revokes the active client proofing link for a Campaign while preserving its version, comment, and approval history.",
      summary: "Revoke Campaign client proofing link",
    },
  ],
  [
    "campaigns.createLiveReportLink",
    {
      description:
        "Creates or returns the active revocable read-only live report link for a Campaign that has started sending. The shared report exposes strictly aggregate metrics with zero Contact PII.",
      summary: "Create Campaign live report link",
    },
  ],
  [
    "campaigns.revokeLiveReportLink",
    {
      description:
        "Immediately revokes the active signed live report link for a Campaign.",
      summary: "Revoke Campaign live report link",
    },
  ],
  [
    "campaigns.createProofingComment",
    {
      description:
        "Posts an authenticated team comment or reply anchored to the email, a row, or a visual block on a Campaign.",
      summary: "Post Campaign review comment",
    },
  ],
  [
    "campaigns.resolveProofingComment",
    {
      description: "Resolves or reopens a Campaign review comment thread.",
      summary: "Resolve or reopen Campaign comment",
    },
  ],
  [
    "campaigns.deleteProofingComment",
    {
      description: "Deletes a Campaign review comment or thread.",
      summary: "Delete Campaign comment",
    },
  ],
  [
    "templates.list",
    {
      description:
        "Returns a cursor-paged list of reusable Templates (`visual`, `mjml`, `markdown`, or `html`), newest first.",
      summary: "List Templates",
    },
  ],
  [
    "templates.create",
    {
      description:
        "Creates a reusable Template storing its editor document or source alongside rendered HTML and generated plain text (up to 256 KiB rendered HTML, 512 KiB visual document or MJML source, 256 KiB plain text, and 900 KiB combined UTF-8 JSON within the 8 MiB content-route JSON body limit).",
      summary: "Create a Template",
    },
  ],
  [
    "templates.import",
    {
      description:
        "Sanitizes and converts legacy Mailchimp, Klaviyo, or generic HTML/MJML template source into Mailquilt's Liquid syntax (up to 256 KiB HTML or 512 KiB MJML within the 1 MiB content-route JSON body limit). Supports `dryRun: true` to inspect conversion warnings without creating a Template, or save mode returning both the created draft Template and the conversion report.",
      summary: "Import an HTML or MJML Template",
    },
  ],
  [
    "templates.checkLinks",
    {
      description:
        "Checks up to 25 `http://` or `https://` email links server-side for Check Mode through Mailquilt's IP-pinned SSRF-safe outbound guard (`HEAD` with bounded `GET` fallback on `405`/`501`, max 3 re-validated redirects, 5-second timeout, zero response body buffering). Session-only; rate-limited to 20 requests per 10 minutes per user.",
      summary: "Check email links for broken destinations",
    },
  ],
  [
    "templates.get",
    {
      description: "Returns a single Template by ID.",
      summary: "Get a Template",
    },
  ],
  [
    "templates.update",
    {
      description:
        "Updates a Template draft without altering live published Transactional sends or Campaigns previously created from it. Accepts an optional `expectedRevision` for optimistic concurrency control (`409 TemplateRevisionConflict` on mismatch).",
      summary: "Update a Template",
    },
  ],
  [
    "templates.publish",
    {
      description:
        "Snapshots the Template's current draft (format, subject, source, HTML, plain text, and `requiredVariables`) into a new immutable published version (`tpv_…`) used by live Transactional Messages. Accepts an optional `note` and `expectedRevision`.",
      summary: "Publish a Template version",
    },
  ],
  [
    "templates.listVersions",
    {
      description:
        "Returns a cursor-paged list of immutable published versions (`tpv_…`) for a Template, newest first.",
      summary: "List Template versions",
    },
  ],
  [
    "templates.getVersion",
    {
      description:
        "Returns the full immutable snapshot for one published Template version (`tpv_…`).",
      summary: "Get a Template version",
    },
  ],
  [
    "templates.rollback",
    {
      description:
        "Copies a historical immutable Template version (`tpv_…`) back into the editable draft, and optionally publishes a new immutable version from it (`publish: true`) without ever mutating past versions.",
      summary: "Roll back a Template to a version",
    },
  ],
  [
    "templates.remove",
    {
      description:
        "Deletes a Template without affecting existing Campaigns created from it.",
      summary: "Delete a Template",
    },
  ],
  [
    "templates.createCampaign",
    {
      description:
        "Creates an independent draft Campaign copying the Template's rendered HTML (and default subject when omitted), with optional single-line `preheader`.",
      summary: "Create Campaign from Template",
    },
  ],
  [
    "templates.clone",
    {
      description:
        "Clones a Template into another Organization where the signed-in user is an admin or owner (session-only; requires the same Billing Account on hosted installs). Creates an unpublished draft copy, preserves locked brand regions, strips cross-Organization synced row links, duplicates referenced internal images into destination storage, and returns a structured resolution checklist.",
      summary: "Clone a Template to another Organization",
    },
  ],
  [
    "templates.getProofing",
    {
      description:
        "Returns a Template's active client proofing link, numbered proofing versions, review comments, and approval status.",
      summary: "Get Template proofing and share status",
    },
  ],
  [
    "templates.createProofingLink",
    {
      description:
        "Creates or returns the active revocable zero-seat client proofing link for a Template and ensures an initial proofing version snapshot exists.",
      summary: "Create Template client proofing link",
    },
  ],
  [
    "templates.revokeProofingLink",
    {
      description:
        "Immediately revokes the active client proofing link for a Template while preserving its version, comment, and approval history.",
      summary: "Revoke Template client proofing link",
    },
  ],
  [
    "templates.createProofingComment",
    {
      description:
        "Posts an authenticated team comment or reply anchored to the email, a row, or a visual block on a Template.",
      summary: "Post Template review comment",
    },
  ],
  [
    "templates.resolveProofingComment",
    {
      description: "Resolves or reopens a Template review comment thread.",
      summary: "Resolve or reopen Template comment",
    },
  ],
  [
    "templates.deleteProofingComment",
    {
      description: "Deletes a Template review comment or thread.",
      summary: "Delete Template comment",
    },
  ],
  [
    "transactional.send",
    {
      description:
        "Validates a Transactional Message synchronously (suspension, optional 24-hour `Idempotency-Key` header, Template or inline Liquid rendering, attachments & inline CID images, `cc`/`bcc`, safe custom headers, bounce/complaint Suppressions across all recipients, and 15-minute cached Sending Domain DKIM/DMARC), persists it, and enqueues or schedules (`sendAt`) delivery on `send-transactional` before returning `202 Accepted`. Pass `sandbox: true` for dry-run validation without Provider dispatch, billing metering, or requiring a default Provider Connection or verified Sending Domain, and optional `bodyRetentionDays` (`0–365`) to override the Organization default.",
      summary: "Send a Transactional Message",
    },
  ],
  [
    "transactional.sendBatch",
    {
      description:
        "Validates 1–100 Transactional Messages synchronously with optional per-item `idempotencyKey`, persists them in one transaction, and enqueues immediate and scheduled sends onto `send-transactional` before returning `202 Accepted`.",
      summary: "Send a batch of Transactional Messages",
    },
  ],
  [
    "transactional.list",
    {
      description:
        "Returns a cursor-paged list of Transactional Messages in the Organization, newest first, optionally filtered by `search`, `status`, or `templateId`.",
      summary: "List Transactional Messages",
    },
  ],
  [
    "transactional.get",
    {
      description:
        "Returns delivery status (`scheduled`, `queued`, `sending`, `sent`, `failed`, `cancelled`, or `sandbox`), recipient/attachment metadata, redaction status, timestamps, provider message ID, and failure or bounce/complaint details for one Transactional Message.",
      summary: "Get a Transactional Message",
    },
  ],
  [
    "transactional.reschedule",
    {
      description:
        "Moves a `scheduled` Transactional Message to a new future UTC `sendAt` timestamp (up to 30 days ahead), making the prior delayed queue job a no-op.",
      summary: "Reschedule a Transactional Message",
    },
  ],
  [
    "transactional.cancel",
    {
      description:
        "Cancels a `scheduled` Transactional Message (`scheduled` → `cancelled`) so its delayed queue job becomes a no-op. Idempotent on already-cancelled messages.",
      summary: "Cancel a scheduled Transactional Message",
    },
  ],
  [
    "transactional.replay",
    {
      description:
        "Creates and enqueues a new Transactional Message (`trx_…`) copying a `failed` message whose body has not been redacted (`409 TransactionalBodyRedacted` if already redacted).",
      summary: "Replay a failed Transactional Message",
    },
  ],
  [
    "images.list",
    {
      description:
        "Returns a cursor-paged list of uploaded images in the Organization, newest first.",
      summary: "List images",
    },
  ],
  [
    "images.upload",
    {
      description:
        "Uploads a PNG, JPEG, GIF, or WebP image (up to 5 MiB, validated via magic bytes; SVG rejected) to the configured local disk or S3-compatible image store.",
      summary: "Upload an image",
    },
  ],
  [
    "images.remove",
    {
      description:
        "Deletes an uploaded image's metadata and file from local disk or S3-compatible storage.",
      summary: "Delete an image",
    },
  ],
  [
    "instance.status",
    {
      description:
        "Public endpoint reporting whether first-run setup is complete, sign-up policy, OAuth providers, and Turnstile site key.",
      summary: "Get instance status",
    },
  ],
  [
    "instance.setUp",
    {
      description:
        "Public one-time first-run setup endpoint that creates the instance admin and closes permanently with `409 SetupClosed`.",
      summary: "Complete first-run setup",
    },
  ],
  [
    "instance.settings",
    {
      description:
        "Returns instance-wide settings including sign-up policy, System Mailer status, and telemetry settings. Requires instance admin.",
      summary: "Get instance settings",
    },
  ],
  [
    "instance.updateSignUp",
    {
      description:
        "Changes whether new accounts are invite-only or open on this install. Requires instance admin.",
      summary: "Update sign-up policy",
    },
  ],
  [
    "instance.updateSystemMailer",
    {
      description:
        "Configures the instance's System Mailer (SMTP, Amazon SES, Mailgun, Postmark, SendGrid, or Lettermint) unless overridden by `SYSTEM_MAILER_*` environment variables. Requires instance admin.",
      summary: "Update System Mailer",
    },
  ],
  [
    "instance.sendSystemMailerTestEmail",
    {
      description:
        "Sends a test email through the active System Mailer (environment or saved settings). Rate-limited per user and restricted to the instance admin.",
      summary: "Send System Mailer test email",
    },
  ],
  [
    "instance.updateTelemetry",
    {
      description:
        "Toggles anonymous server-side usage telemetry unless disabled by `DISABLE_TELEMETRY=true` or `DO_NOT_TRACK=1`. Requires instance admin.",
      summary: "Update telemetry setting",
    },
  ],
  [
    "instance.update",
    {
      description:
        "Checks whether a newer Mailquilt release is available on GitHub (cached in memory; disabled by `DISABLE_UPDATE_CHECK=true`). Requires instance admin.",
      summary: "Check for updates",
    },
  ],
  [
    "instance.listOrganizations",
    {
      description:
        "Lists all Organizations on the install with their suspension status. Requires instance admin.",
      summary: "List all Organizations",
    },
  ],
  [
    "instance.suspendOrganization",
    {
      description:
        "Suspends an Organization, blocking all outbound sending paths and public signup forms. Requires instance admin.",
      summary: "Suspend an Organization",
    },
  ],
  [
    "instance.unsuspendOrganization",
    {
      description:
        "Lifts a suspension on an Organization. Requires instance admin.",
      summary: "Unsuspend an Organization",
    },
  ],
  [
    "health",
    {
      description:
        "Public health check verifying the server process and PostgreSQL connectivity for container orchestrators and reverse proxies.",
      summary: "Health check",
    },
  ],
]);

const TAG_DESCRIPTIONS = new Map<string, string>([
  [
    "account",
    "Signed-in account self-service endpoints for in-place step-up re-authentication and hosted onboarding email preferences.",
  ],
  [
    "organizations",
    "Top-level tenant boundaries owning Contacts, Lists, Templates, Campaigns, Provider Connections, and settings.",
  ],
  [
    "billing",
    "Hosted Billing Accounts (`bac_…`), Plans (`starter`, `pro`, `agency`, `scale`), checkout/portal sessions, and add-on management.",
  ],
  [
    "apiKeys",
    "Scoped server-to-server Bearer tokens (`mq_...`) managed by Organization admins and owners.",
  ],
  [
    "mcp",
    "Remote OAuth 2.1 (CIMD) MCP client consent, Organization token grants, and mandatory human approval gates for high-impact Campaign and Automation actions.",
  ],
  [
    "members",
    "Organization team Members and their roles (`owner`, `admin`, `member`).",
  ],
  [
    "invitations",
    "Signed 7-day Organization invitations delivered through the System Mailer and in-app pending invites.",
  ],
  [
    "organizationTransfers",
    "Hosted 1-click Organization ownership transfers across Billing Accounts with step-up re-authentication, 7-day signed confirmation links, and atomic billing handoff.",
  ],
  [
    "contactFields",
    "Typed Organization-level custom field definitions (`text`, `number`, `date`, `boolean`) attached to Contacts.",
  ],
  [
    "contactImports",
    "Two-step background Contact imports from CSV files, Mailchimp export ZIP archives, and switcher exports (Klaviyo, Beehiiv, Brevo, Kit, Substack, Sendy, listmonk; up to 10 MiB and 100,000 rows) with column mapping, consent previews, and skipped-row reports.",
  ],
  [
    "contacts",
    "Individual people identified by unique case-insensitive email addresses within an Organization.",
  ],
  [
    "events",
    "Named Contact facts (`evt_…`) reported via the API or Incoming Webhooks with shallow JSON properties, 24-hour idempotency deduplication, and monthly retention partitioning.",
  ],
  [
    "suppressions",
    "Organization-wide sending blocks from hard bounces, repeated soft bounces, complaints, or manual additions.",
  ],
  [
    "sunsetPolicies",
    "Automated per-Organization list-hygiene Sunset Policies that warn and unsubscribe, opt out, or tag long-inactive Contacts using verified-human engagement signals.",
  ],
  [
    "lists",
    "Named consent groups with per-List double opt-in settings, editable confirmation emails, and public signup forms.",
  ],
  [
    "segments",
    "Saved two-level rule trees over Contacts (email, custom fields, Tags, List Subscriptions, Opt-outs, engagement, address flags, and Events) evaluated live in SQL.",
  ],
  [
    "tags",
    "Flat Organization-scoped labels on Contacts (up to 500 per Organization, 50 per Contact) with no consent meaning.",
  ],
  [
    "providerConnections",
    "Encrypted credentials, rate limits, domain and stream discovery, and webhook/guided setup for Amazon SES, Mailgun, Postmark, SendGrid, Lettermint, and SMTP.",
  ],
  [
    "securityEvents",
    "Organization security audit trail retained for 365 days by default (configurable via `SECURITY_LOG_RETENTION_DAYS`) and visible to Organization owners.",
  ],
  [
    "sendingDomains",
    "Domains authenticated via live DKIM, DMARC, SPF, and return-path DNS checks, with optional ephemeral Cloudflare DNS publishing.",
  ],
  [
    "campaigns",
    "One-time emails targeting included and excluded Lists and Segments with live DNS checks, scheduling, pause/resume/cancel, previews, and reports.",
  ],
  [
    "analytics",
    "Organization-scoped rolling 7-, 30-, and 90-day audience growth, churn, email engagement (verified human clicks vs. bot/NHI clicks), and top Campaign performance analytics.",
  ],
  [
    "transactional",
    "Application-triggered Transactional Messages (including optional `cc`/`bcc` recipients and `sendBatch` requests) validated synchronously and delivered on a dedicated high-priority queue with 24-hour idempotency keys and bounce and complaint feedback across Amazon SES, Mailgun, Postmark, SendGrid, Lettermint, and SMTP.",
  ],
  [
    "templates",
    "Reusable visual, Markdown, MJML, and raw HTML email designs copied independently into Campaigns.",
  ],
  [
    "contentBlocks",
    "Organization-scoped Saved Reusable Content Blocks (`blk_…`) insertable into Templates and Campaigns in one click.",
  ],
  [
    "images",
    "Magic-byte-validated PNG, JPEG, GIF, and WebP assets stored in built-in local disk storage or an optional S3-compatible object store.",
  ],
  [
    "instance",
    "First-run setup and instance-admin settings for sign-up policy, System Mailer, telemetry, updates, Organization suspensions, and hosted Billing Account controls (beta access and high-volume verification).",
  ],
  [
    "integrations",
    "Optional customer-owned third-party integrations (ZeroBounce, MillionVerifier, and Bouncer address verification) with sealed write-only credentials.",
  ],
  [
    "incomingWebhooks",
    "Signed Organization endpoints (`whk_…`) with HMAC presets, visual JSON-path mapping, and rolling 5-sample capture buffers.",
  ],
  [
    "outboundWebhooks",
    "Signed Outbound Webhooks (`owh_…`) and delivery attempts (`owd_…`) with HMAC-SHA256 signing, bounded retries, and IP-pinned HTTPS delivery.",
  ],
  [
    "operations",
    "Organization operational visibility and 1-click safe retry across incoming Provider Webhooks and failed or stalled background jobs.",
  ],
  [
    "automations",
    "Core Automations (`aut_…`, `auv_…`, `aur_…`): acyclic immutable versioned multi-step flows with Triggers, waits, branches, tagging, custom field updates, and send-time consent checks.",
  ],
  ["system", "Process and database health endpoints."],
]);

const SAMPLE_ULID = "01h455vb4pex5vsknk084sn02q";
const PREFIXED_ID_PATTERN = /^\^(?<prefix>[a-z]+)_/u;
const ENCODED_SUFFIX = /Encoded$/u;
const NOT_FOUND_SUFFIX = /NotFoundEncoded$/u;
const ALREADY_EXISTS_SUFFIX = /AlreadyExistsEncoded$/u;
const PAGE_SUFFIX = /PageEncoded$/u;
const CAMEL_CASE_BOUNDARY = /(?<lower>[a-z0-9])(?<upper>[A-Z])/gu;

interface ParameterAnnotation {
  readonly description: string;
  readonly example: unknown;
}

interface AnnotatedOpenAPISpecParameter extends OpenApi.OpenAPISpecParameter {
  example?: unknown;
}

const PARAMETER_METADATA = new Map<string, ParameterAnnotation>([
  [
    "header:idempotency-key",
    {
      description:
        "Optional client-generated idempotency key deduplicated per Organization for 24 hours so retries do not send duplicate emails.",
      example: "welcome-order-1042",
    },
  ],
  [
    "path:apiKeyId",
    {
      description: "Organization API key identifier (`key_…`).",
      example: `key_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:approvalId",
    {
      description: "MCP human approval request identifier (`mpa_…`).",
      example: `mpa_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:grantId",
    {
      description: "MCP OAuth grant identifier (`mpg_…`).",
      example: `mpg_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:automationId",
    {
      description: "Automation identifier (`aut_…`).",
      example: `aut_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:billingAccountId",
    {
      description: "Hosted Billing Account identifier (`bac_…`).",
      example: `bac_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:blockId",
    {
      description: "Saved Content Block identifier (`blk_…`).",
      example: `blk_${SAMPLE_ULID}`,
    },
  ],
  [
    "query:category",
    {
      description:
        "Optional Saved Content Block category filter (`header`, `footer`, `cta`, `callout`, `signature`, or `custom`).",
      example: "cta",
    },
  ],
  [
    "path:campaignId",
    {
      description: "Campaign identifier (`cmp_…`).",
      example: `cmp_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:contactFieldId",
    {
      description: "Contact custom field definition identifier (`fld_…`).",
      example: `fld_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:contactId",
    {
      description: "Contact identifier (`cnt_…`).",
      example: `cnt_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:imageId",
    {
      description: "Uploaded image identifier (`img_…`).",
      example: `img_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:importId",
    {
      description: "Contact import job identifier (`imp_…`).",
      example: `imp_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:invitationId",
    {
      description: "Organization invitation identifier (`inv_…`).",
      example: `inv_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:transferId",
    {
      description: "Organization ownership transfer identifier (`otr_…`).",
      example: `otr_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:listId",
    {
      description: "List identifier (`lst_…`).",
      example: `lst_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:memberId",
    {
      description: "Organization Member identifier (`mem_…`).",
      example: `mem_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:messageId",
    {
      description: "Transactional Message identifier (`trx_…`).",
      example: `trx_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:organizationId",
    {
      description: "Organization identifier (`org_…`).",
      example: `org_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:targetOrganizationId",
    {
      description:
        "Target Organization identifier (`org_…`) belonging to the caller's hosted Billing Account.",
      example: `org_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:outboundDeliveryId",
    {
      description: "Outbound Webhook delivery identifier (`owd_…`).",
      example: `owd_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:outboundWebhookId",
    {
      description: "Outbound Webhook endpoint identifier (`owh_…`).",
      example: `owh_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:providerDeliveryId",
    {
      description: "Incoming Provider Webhook delivery identifier (`pwd_…`).",
      example: `pwd_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:providerConnectionId",
    {
      description: "Provider Connection identifier (`pcn_…`).",
      example: `pcn_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:runId",
    {
      description: "Automation Run identifier (`aur_…`).",
      example: `aur_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:segmentId",
    {
      description: "Saved Segment identifier (`seg_…`).",
      example: `seg_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:sendingDomainId",
    {
      description: "Sending Domain identifier (`sdm_…`).",
      example: `sdm_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:setupSessionId",
    {
      description:
        "Guided Amazon SES CloudFormation setup session identifier (`pss_…`).",
      example: `pss_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:suppressionId",
    {
      description: "Suppression record identifier (`sup_…`).",
      example: `sup_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:commentId",
    {
      description: "Proofing review comment identifier (`pfc_…`).",
      example: `pfc_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:tagId",
    {
      description: "Tag identifier (`tag_…`).",
      example: `tag_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:templateId",
    {
      description: "Template identifier (`tpl_…`).",
      example: `tpl_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:versionId",
    {
      description: "Published Template version identifier (`tpv_…`).",
      example: `tpv_${SAMPLE_ULID}`,
    },
  ],
  [
    "path:webhookId",
    {
      description: "Incoming Webhook identifier (`whk_…`).",
      example: `whk_${SAMPLE_ULID}`,
    },
  ],
  [
    "query:email",
    {
      description:
        "Case-insensitive substring filter matched against Contact email addresses.",
      example: "ada@example.com",
    },
  ],
  [
    "query:emailColumn",
    {
      description:
        "Zero-based column index in the uploaded CSV containing recipient email addresses.",
      example: "0",
    },
  ],
  [
    "query:emailFrequency",
    {
      description:
        "Optional recipient email frequency filter (`all`, `weekly`, or `monthly`) matching Contacts who selected that cadence.",
      example: "weekly",
    },
  ],
  [
    "query:excludedListIds",
    {
      description:
        "Up to 20 List IDs (`lst_…`) whose Contacts with any Subscription status (`subscribed`, `pending`, or `unsubscribed`) are excluded from the recipient count.",
      example: [`lst_${SAMPLE_ULID}`],
    },
  ],
  [
    "query:excludedSegmentIds",
    {
      description:
        "Up to 10 Segment IDs (`seg_…`) whose matching Contacts are excluded from the recipient count.",
      example: [`seg_${SAMPLE_ULID}`],
    },
  ],
  [
    "query:fieldKey",
    {
      description:
        "Custom field `key` to filter Contacts by (pair with `fieldOp` and, except for `exists`, `fieldValue`).",
      example: "plan",
    },
  ],
  [
    "query:fieldOp",
    {
      description:
        "Comparison operator applied to `fieldKey` (`eq`, `contains`, `gt`, `gte`, `lt`, `lte`, or `exists`).",
      example: "eq",
    },
  ],
  [
    "query:fieldValue",
    {
      description:
        "Comparison value for `fieldKey` and `fieldOp` (omitted when `fieldOp` is `exists`).",
      example: "pro",
    },
  ],
  [
    "query:filename",
    {
      description: "Original filename of the uploaded file.",
      example: "subscribers.csv",
    },
  ],
  [
    "query:kind",
    {
      description:
        "Filter audit trail entries to a single security event kind.",
      example: "api_key_created",
    },
  ],
  [
    "query:days",
    {
      description:
        "Rolling window in days for growth and engagement aggregation (`7`, `30`, or `90`; defaults to `30` when `from` and `to` are omitted).",
      example: "30",
    },
  ],
  [
    "query:list",
    {
      description:
        "Backwards-compatible alias for `listId` (`lst_…`) filtering exported Contacts to one List.",
      example: `lst_${SAMPLE_ULID}`,
    },
  ],
  [
    "query:listId",
    {
      description:
        "Filter Contacts to those with a Subscription on this List (`lst_…`).",
      example: `lst_${SAMPLE_ULID}`,
    },
  ],
  [
    "query:listIds",
    {
      description:
        "Up to 20 List IDs (`lst_…`) whose subscribed Contacts are included in the recipient count.",
      example: [`lst_${SAMPLE_ULID}`],
    },
  ],
  [
    "query:outboundWebhookId",
    {
      description:
        "Filter Outbound Webhook deliveries to a single endpoint (`owh_…`).",
      example: `owh_${SAMPLE_ULID}`,
    },
  ],
  [
    "query:provider",
    {
      description:
        "Filter incoming Provider Webhook deliveries by sending provider (`ses`, `postmark`, `mailgun`, `sendgrid`, `lettermint`, or `smtp`).",
      example: "ses",
    },
  ],
  [
    "query:reason",
    {
      description:
        "Filter Suppressions by reason (`hard-bounce`, `soft-bounce`, `complaint`, `unsubscribed`, or `manual`).",
      example: "hard-bounce",
    },
  ],
  [
    "query:search",
    {
      description:
        "Case-insensitive substring filter matched against Contact email addresses.",
      example: "ada@example.com",
    },
  ],
  [
    "query:segmentIds",
    {
      description:
        "Up to 10 Segment IDs (`seg_…`) whose matching Contacts are included in the recipient count.",
      example: [`seg_${SAMPLE_ULID}`],
    },
  ],
  [
    "query:sourcePlatform",
    {
      description:
        "Optional source platform hint (`csv`, `mailchimp`, `klaviyo`, `beehiiv`, `brevo`, `kit`, `substack`, `sendy`, or `listmonk`) for preset column and consent detection.",
      example: "mailchimp",
    },
  ],
  [
    "query:status",
    {
      description:
        "Filter Contacts by List Subscription status (`subscribed`, `pending`, or `unsubscribed`). Requires `listId`.",
      example: "subscribed",
    },
  ],
  [
    "query:stepId",
    {
      description:
        "Filter Automation Runs currently at or last executed on this Step ID.",
      example: "send_welcome",
    },
  ],
  [
    "query:tagId",
    {
      description: "Filter Contacts to those carrying this Tag (`tag_…`).",
      example: `tag_${SAMPLE_ULID}`,
    },
  ],
  [
    "query:templateId",
    {
      description:
        "Filter Transactional Messages rendered from this Template (`tpl_…`).",
      example: `tpl_${SAMPLE_ULID}`,
    },
  ],
  [
    "query:token",
    {
      description: "Signed invitation token from the invitation email link.",
      example: "inv_tok_example",
    },
  ],
  [
    "query:client_id",
    {
      description:
        "HTTPS URL of the MCP client’s Client ID Metadata Document (CIMD).",
      example: "https://claude.ai/oauth/mcp-client.json",
    },
  ],
  [
    "query:code_challenge",
    {
      description:
        "Base64url-encoded SHA-256 PKCE code challenge (43–128 characters).",
      example: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    },
  ],
  [
    "query:code_challenge_method",
    {
      description: "PKCE challenge method; only `S256` is accepted.",
      example: "S256",
    },
  ],
  [
    "query:redirect_uri",
    {
      description:
        "Exact redirect URI listed in the client’s verified CIMD `redirect_uris` array.",
      example: "https://claude.ai/api/mcp/auth_callback",
    },
  ],
  [
    "query:resource",
    {
      description:
        "Optional RFC 8707 resource indicator; when provided, must match this Mailquilt instance’s `/mcp` endpoint URL.",
      example: "https://mailquilt.example.com/mcp",
    },
  ],
  [
    "query:response_type",
    {
      description: "OAuth 2.1 authorization response type; must be `code`.",
      example: "code",
    },
  ],
  [
    "query:scope",
    {
      description:
        "Optional space-separated OAuth scopes (`mcp:read`, `mcp:write`); defaults to `mcp:read`.",
      example: "mcp:read",
    },
  ],
  [
    "query:state",
    {
      description:
        "Optional opaque CSRF state string echoed back to the client’s redirect URI.",
      example: "state-1234",
    },
  ],
  [
    "query:type",
    {
      description:
        "Filter Campaign delivery issues by category (`hard-bounce`, `soft-bounce`, `complaint`, or `failed`).",
      example: "hard-bounce",
    },
  ],
  [
    "query:versionId",
    {
      description:
        "Filter to a specific published Automation version (`auv_…`); defaults to the latest published version when omitted on step counts.",
      example: `auv_${SAMPLE_ULID}`,
    },
  ],
]);

const OPERATION_PARAMETER_OVERRIDES = new Map<string, ParameterAnnotation>([
  [
    "analytics.growth:query:from",
    {
      description:
        "Inclusive start calendar date (`YYYY-MM-DD`) in `tz`. Must be provided together with `to`, on or before `to`, with an inclusive span of at most 365 days.",
      example: "2026-03-01",
    },
  ],
  [
    "analytics.growth:query:listId",
    {
      description:
        "Optional List ID (`lst_…`) belonging to the Organization to scope subscriber growth, engagement series, and top Campaigns to a single List.",
      example: `lst_${SAMPLE_ULID}`,
    },
  ],
  [
    "analytics.growth:query:to",
    {
      description:
        "Inclusive end calendar date (`YYYY-MM-DD`) in `tz`. Must be provided together with `from` and cannot be in the future.",
      example: "2026-03-31",
    },
  ],
  [
    "analytics.growth:query:tz",
    {
      description:
        "IANA time zone identifier used for calendar day boundaries and daily bucketing (for example `UTC`, `Asia/Kolkata`, or `America/New_York`; defaults to `UTC`).",
      example: "America/New_York",
    },
  ],
  [
    "analytics.transactional:query:days",
    {
      description:
        "Rolling window in days for live transactional delivery aggregation (`7`, `30`, or `90`; defaults to `30` when `from` and `to` are omitted).",
      example: "30",
    },
  ],
  [
    "analytics.transactional:query:from",
    {
      description:
        "Inclusive start calendar date (`YYYY-MM-DD`) in `tz`. Must be provided together with `to`, on or before `to`, with an inclusive span of at most 365 days.",
      example: "2026-03-01",
    },
  ],
  [
    "analytics.transactional:query:to",
    {
      description:
        "Inclusive end calendar date (`YYYY-MM-DD`) in `tz`. Must be provided together with `from` and cannot be in the future.",
      example: "2026-03-31",
    },
  ],
  [
    "analytics.transactional:query:tz",
    {
      description:
        "IANA time zone identifier used for calendar day boundaries and daily bucketing (for example `UTC`, `Asia/Kolkata`, or `America/New_York`; defaults to `UTC`).",
      example: "America/New_York",
    },
  ],
  [
    "instance.listBillingAccounts:query:after",
    {
      description:
        "Return the older page immediately after this Billing Account cursor ID (`bac_…`). Cannot be combined with `before`.",
      example: `bac_${SAMPLE_ULID}`,
    },
  ],
  [
    "instance.listBillingAccounts:query:before",
    {
      description:
        "Return the newer page immediately before this Billing Account cursor ID (`bac_…`). Cannot be combined with `after`.",
      example: `bac_${SAMPLE_ULID}`,
    },
  ],
  [
    "instance.listBillingAccounts:query:q",
    {
      description:
        "Case-insensitive substring search matching owner email, Billing Account ID (`bac_…`), or billing status label.",
      example: "maya@northstar.studio",
    },
  ],
  [
    "instance.listBillingAccounts:query:status",
    {
      description:
        "Optional lifecycle status filter (`trialing`, `beta`, `active`, `past_due`, `read_only`, or `verification_requested`).",
      example: "verification_requested",
    },
  ],
  [
    "contactImports.upload:query:filename",
    {
      description:
        "Original filename of the uploaded CSV file or Mailchimp export ZIP archive.",
      example: "subscribers.csv",
    },
  ],
  [
    "images.upload:query:filename",
    {
      description:
        "Original filename of the uploaded PNG, JPEG, GIF, or WebP image.",
      example: "hero-banner.png",
    },
  ],
  [
    "campaigns.list:query:search",
    {
      description:
        "Case-insensitive substring filter matched against Campaign subjects.",
      example: "Spring launch",
    },
  ],
  [
    "templates.list:query:search",
    {
      description:
        "Case-insensitive substring filter matched against Template names and subjects.",
      example: "Welcome",
    },
  ],
  [
    "suppressions.list:query:search",
    {
      description:
        "Case-insensitive substring filter matched against suppressed email addresses.",
      example: "bounced@example.com",
    },
  ],
  [
    "suppressions.export:query:search",
    {
      description:
        "Case-insensitive substring filter matched against suppressed email addresses.",
      example: "bounced@example.com",
    },
  ],
  [
    "transactional.list:query:search",
    {
      description:
        "Case-insensitive substring filter matched against recipient email addresses, subjects, or message IDs.",
      example: "ada@example.com",
    },
  ],
  [
    "automations.listRuns:query:status",
    {
      description:
        "Filter Automation Runs by execution status (`running`, `waiting`, `paused`, `completed`, `exited`, or `failed`).",
      example: "waiting",
    },
  ],
  [
    "transactional.list:query:status",
    {
      description:
        "Filter Transactional Messages by delivery status (`scheduled`, `queued`, `sending`, `sent`, `failed`, `cancelled`, or `sandbox`).",
      example: "sent",
    },
  ],
  [
    "outboundWebhooks.listDeliveries:query:status",
    {
      description:
        "Filter Outbound Webhook deliveries by status (`pending`, `delivered`, `retrying`, or `failed`).",
      example: "failed",
    },
  ],
  [
    "operations.listIncomingWebhooks:query:status",
    {
      description:
        "Filter incoming Provider Webhook deliveries by status (`accepted`, `processed`, `rejected`, or `failed`).",
      example: "processed",
    },
  ],
  [
    "organizationTransfers.preview:query:token",
    {
      description:
        "Signed Organization ownership transfer token from the transfer email link.",
      example: "xfr_tok_example",
    },
  ],
  [
    "contacts.timeline:query:cursor",
    {
      description:
        "Opaque composite cursor returned in `nextCursor` from the previous timeline page.",
      example: "2026-12-14T09:18:00.123456Z~de:4096",
    },
  ],
  [
    "contacts.timeline:query:kind",
    {
      description:
        "Optional activity category filter (`all`, `sends`, `engagement`, `consent`, or `events`). Defaults to `all`.",
      example: "engagement",
    },
  ],
  [
    "contacts.timeline:query:limit",
    {
      description:
        "Maximum number of timeline items to return on this page (1–50, default 25).",
      example: "25",
    },
  ],
]);

const RATE_LIMITED_RESPONSE_HEADERS = {
  "RateLimit-Limit": {
    description:
      "Maximum number of requests permitted in the current rate-limit window.",
    required: false,
    schema: { type: "integer" },
  },
  "RateLimit-Remaining": {
    description:
      "Remaining requests available in the current rate-limit window (`0` when rate-limited).",
    required: false,
    schema: { type: "integer" },
  },
  "RateLimit-Reset": {
    description:
      "Seconds remaining until the current rate-limit window resets.",
    required: false,
    schema: { type: "integer" },
  },
  "Retry-After": {
    description: "Seconds to wait before retrying the request.",
    required: true,
    schema: { type: "integer" },
  },
} satisfies Record<string, OpenApi.OpenAPISpecHeader>;

const SCHEMA_DESCRIPTIONS = new Map<string, string>([
  [
    "AddressCheckSettings",
    "Organization policy controlling built-in email address checks (`mx`, `disposableSignup`, `disposableImport`, `role`).",
  ],
  [
    "AddressVerificationIntegrationEncoded",
    "Configured third-party address verification Integration (ZeroBounce, MillionVerifier, or Bouncer) without its write-only API key.",
  ],
  [
    "AddressVerificationSettings",
    "Policy flags controlling when the connected third-party address verification vendor runs on imports and public signups.",
  ],
  [
    "ApiKeyEncoded",
    "Organization API key metadata without the secret token (returned only on creation).",
  ],
  [
    "AutomationDefinition",
    "Validated immutable Automation Trigger and acyclic Step graph.",
  ],
  [
    "AutomationDefinitionDraft",
    "Editable Automation Trigger and Step graph draft validated on save.",
  ],
  [
    "AutomationDraft",
    "Request payload for creating or updating an Automation draft.",
  ],
  [
    "AutomationEncoded",
    "Automation resource with its editable draft definition and latest immutable published version.",
  ],
  [
    "AutomationRunEncoded",
    "Single Contact execution instance of a published Automation version.",
  ],
  [
    "AutomationRunStepEncoded",
    "Chronological step execution record inside an Automation Run.",
  ],
  [
    "AutomationSimulationRequest",
    "Request payload for dry-running an Automation against a single Contact.",
  ],
  [
    "AutomationSimulationResultEncoded",
    "Dry-run trace of Steps an Automation would execute for a Contact without sending email or mutating state.",
  ],
  [
    "AutomationStepCountEncoded",
    "Aggregate per-step entry, waiting, sent, exited, and failed counts for an Automation version.",
  ],
  [
    "AutomationSummaryEncoded",
    "Summary view of an Automation returned in list responses.",
  ],
  [
    "AutomationVersionEncoded",
    "Immutable published snapshot of an Automation definition pinned to in-flight Runs.",
  ],
  [
    "BillingAccountEncoded",
    "Hosted Billing Account summary, active Plan, trial state, and add-on quantities.",
  ],
  [
    "BillingAccountReadOnlyEncoded",
    "Returned with `403` when a hosted Billing Account is past due or cancelled and mutating writes are frozen.",
  ],
  [
    "OrganizationTransferAlreadyPendingEncoded",
    "Returned with `409` when an active pending Organization ownership transfer already exists for the Organization.",
  ],
  [
    "OrganizationTransferEncoded",
    "Hosted Organization ownership transfer request metadata visible to the source Billing Account owner.",
  ],
  [
    "OrganizationTransferNotEligibleEncoded",
    "Returned with `422` when the requested receiving email cannot currently accept an Organization ownership transfer (non-enumerating).",
  ],
  [
    "OrganizationTransferNotFoundEncoded",
    "Returned with `404` when no matching active Organization ownership transfer exists or the signed transfer token is invalid, expired, cancelled, or belongs to a different account.",
  ],
  [
    "OrganizationTransferPreviewEncoded",
    "Authenticated summary of a pending Organization ownership transfer shown to the receiving Billing Account owner before accepting.",
  ],
  [
    "OrganizationTransferTargetUnavailableEncoded",
    "Returned with `409` when accepting an Organization ownership transfer is blocked by Billing Account status or Organization suspension.",
  ],
  [
    "CampaignAbVariantNotFoundEncoded",
    "Returned with `400` when the requested variant ID is not part of this A/B Campaign.",
  ],
  [
    "CampaignDeliveryIssueEncoded",
    "Recipient-level bounce, complaint, or delivery failure recorded for a Campaign.",
  ],
  [
    "CampaignEncoded",
    "Full Campaign record including subject, content, audience Lists and Segments, schedule, and delivery state.",
  ],
  [
    "CampaignIspBreakdownEncoded",
    "Per-mailbox-provider (`gmail`, `outlook`, `yahoo`, `apple`, `other`) delivery, bounce, complaint, and click counts for a Campaign.",
  ],
  [
    "CampaignOverviewEncoded",
    "Aggregate Campaign counts and recent delivery overview metrics for an Organization.",
  ],
  [
    "CampaignPreviewEncoded",
    "Rendered Campaign subject, HTML, and plain-text output with merge tags and required footer applied.",
  ],
  [
    "CampaignReportEncoded",
    "Aggregate delivery, engagement, privacy-protection open flag, per-mailbox-provider (`ispBreakdown`) deliverability metrics, and per-link click totals for a Campaign.",
  ],
  [
    "CampaignSummaryEncoded",
    "Summary view of a Campaign returned in paginated list responses.",
  ],
  [
    "ConsentEventEncoded",
    "Append-only consent audit entry recording a Contact's opt-in, opt-out, or Subscription transition.",
  ],
  [
    "ContactEncoded",
    "Contact profile including email address, custom fields, List Subscriptions, Tags, Suppression state, and engagement summary.",
  ],
  [
    "ContactTimelinePageEncoded",
    "Cursor-paged chronological slice of a Contact's Activity Timeline across sends, opens, clicks, bounces, complaints, consent changes, and Contact Events.",
  ],
  [
    "SegmentIdentifyPayload",
    "Segment-compatible HTTP API `/identify` payload mapping `email`, `userId`, `traits`, and optional `listIds` onto a Mailquilt Contact.",
  ],
  [
    "SegmentTrackPayload",
    "Segment-compatible HTTP API `/track` payload mapping `event`, `email`/`userId`, `properties`, and `messageId` onto a Mailquilt Contact Event (`timestamp` is accepted for Segment wire compatibility while server receipt time is stored).",
  ],
  [
    "ContactEventEncoded",
    "Recorded Contact Event (`evt_…`) with name, shallow JSON properties, and timestamp.",
  ],
  [
    "ContactFieldEncoded",
    "Organization-level typed custom field definition (`text`, `number`, `date`, or `boolean`).",
  ],
  [
    "ContactGdprExportEncoded",
    "Complete single-Contact JSON export containing profile, consent history, delivery events, and retained Events.",
  ],
  [
    "ContactImportEncoded",
    "Contact import job status, detected source files, consent preview, headers, sample rows, and processing counts.",
  ],
  [
    "ContactImportSkippedRowEncoded",
    "Row skipped during a Contact import along with its 1-based row number and validation reason.",
  ],
  [
    "ContactImportSummaryEncoded",
    "Summary view of a Contact import job returned in paginated list responses.",
  ],
  [
    "CreatedApiKeyEncoded",
    "Newly created API key metadata together with its one-time plaintext `mq_…` bearer token.",
  ],
  [
    "HealthEncoded",
    "Server liveness and PostgreSQL readiness status returned by `/health`.",
  ],
  [
    "ImageEncoded",
    "Uploaded image asset metadata, content type, byte size, and public URL.",
  ],
  [
    "IncomingWebhookDeliveryEncoded",
    "Diagnostic log entry for a recent Incoming Webhook HTTP delivery without secrets or raw payload bodies.",
  ],
  [
    "IncomingWebhookEncoded",
    "Incoming Webhook configuration, ingestion URL, verification mode, and JSON-path mapping without its signing secret.",
  ],
  [
    "IncomingWebhookSampleEncoded",
    "Scrubbed sample HTTP payload captured during Incoming Webhook setup for visual JSON-path mapping.",
  ],
  [
    "InstanceSettingsEncoded",
    "Instance-wide configuration for sign-up policy, System Mailer, and anonymous telemetry.",
  ],
  [
    "InstanceStatusEncoded",
    "Public instance bootstrap status, sign-up policy, enabled OAuth providers, and Turnstile site key.",
  ],
  [
    "InsufficientRoleEncoded",
    "Returned with `403` when the signed-in Member's Organization role lacks permission for the operation.",
  ],
  [
    "InsufficientScopeEncoded",
    "Returned with `403` when the Organization API key does not grant the required scope.",
  ],
  [
    "InvitationEncoded",
    "Pending Organization invitation addressed to an email address with its assigned role and expiry.",
  ],
  [
    "ListEncoded",
    "Consent List with Subscription counts, double opt-in mode, and confirmation email settings.",
  ],
  [
    "MailgunConnectionEncoded",
    "Mailgun Provider Connection configuration without stored API keys or webhook signing secrets.",
  ],
  [
    "MemberEncoded",
    "Organization Member profile and assigned role (`owner`, `admin`, or `member`).",
  ],
  [
    "OnboardingEmailPreferencesEncoded",
    "Signed-in user's hosted onboarding lifecycle email preference state.",
  ],
  [
    "OrganizationBillingEncoded",
    "Hosted Billing Account state and current-period usage returned for an Organization.",
  ],
  [
    "OrganizationEncoded",
    "Organization tenant settings including name, role, postal address, and Tracking Domain state.",
  ],
  [
    "PostmarkConnectionEncoded",
    "Postmark Provider Connection configuration without stored Server API tokens or webhook secrets.",
  ],
  [
    "RateLimitedEncoded",
    "Returned with `429` when a per-key, per-user, or per-IP rate limit is exceeded; inspect `Retry-After` and `RateLimit-*` headers.",
  ],
  [
    "RecentSignInRequiredEncoded",
    "Returned with `403` when a sensitive action requires step-up re-authentication within the last 10 minutes.",
  ],
  [
    "RecordEventPayload",
    "Request payload for recording a named Contact Event (`evt_…`) with shallow JSON properties.",
  ],
  [
    "SecurityEventEncoded",
    "Organization security audit log entry retained for 365 days by default (configurable via `SECURITY_LOG_RETENTION_DAYS`).",
  ],
  [
    "SegmentDefinition",
    "Two-level boolean rule tree evaluated live against Contacts in SQL.",
  ],
  ["SegmentDraft", "Request payload for creating or updating a saved Segment."],
  [
    "SegmentEncoded",
    "Saved Segment definition with its name, rule tree, and timestamps.",
  ],
  [
    "SegmentPreviewRequest",
    "Request payload for live-evaluating an unsaved Segment rule tree.",
  ],
  [
    "SendGridConnectionEncoded",
    "SendGrid Provider Connection configuration without stored API keys or ECDSA verification keys.",
  ],
  [
    "SendingDomainEncoded",
    "Sending Domain with DKIM selectors, return path, detected DNS host, and latest DNS check results.",
  ],
  [
    "SesConnectionEncoded",
    "Amazon SES Provider Connection configuration without stored AWS credentials.",
  ],
  [
    "SignInRequiredEncoded",
    "Returned with `401` when credentials are missing, invalid, revoked, or an API key is sent to a session-only endpoint.",
  ],
  [
    "SignupFormEncoded",
    "Public List signup form copy, enabled state, and published slug.",
  ],
  [
    "SmtpConnectionEncoded",
    "SMTP Provider Connection configuration without stored SMTP, IMAP, or webhook secrets.",
  ],
  [
    "StepId",
    "Unique identifier for a Step within an Automation graph (1–64 alphanumeric, `_`, or `-` characters).",
  ],
  [
    "SuppressionEncoded",
    "Organization-wide Suppression record with reason, creation timestamp, and either plaintext `email` or GDPR-erased keyed-hash metadata (`email: null`, `erased: true`, truncated `keyedHashPrefix`).",
  ],
  ["TagEncoded", "Organization-scoped Tag label and attached Contact count."],
  [
    "TemplateEncoded",
    "Reusable email Template (`visual`, `mjml`, `markdown`, or `html`) with editor source and rendered HTML/plain-text bodies.",
  ],
  [
    "TransactionalAnalyticsEncoded",
    "Organization-scoped live transactional delivery analytics payload with summary KPIs, daily volume/issue buckets, and top templates.",
  ],
  [
    "TransactionalAnalyticsSummaryEncoded",
    "Aggregate live transactional KPIs (`sent`, `delivered`, `deliveryRate`, `failed`, `hardBounced`, `averagePerDay`, `zeroIssueDays`) over the requested window.",
  ],
  [
    "TransactionalDailyBucketEncoded",
    "One calendar day of live transactional send volume, accepted deliveries, failures, hard bounces, and 7-day rolling average.",
  ],
  [
    "TransactionalTemplateBreakdownEncoded",
    "Live transactional volume and delivery outcomes grouped by Template (`templateId: null` for inline sends).",
  ],
  [
    "TransactionalMessageAcceptedEncoded",
    "Accepted Transactional Message receipt returned with `202 Accepted` once queued for delivery.",
  ],
  [
    "TransactionalMessageEncoded",
    "Transactional Message record with delivery status, provider message ID, timestamps, and bounce/failure details.",
  ],
]);

const humanizeSchemaName = (name: string) =>
  name
    .replace(ENCODED_SUFFIX, "")
    .replaceAll(CAMEL_CASE_BOUNDARY, "$<lower> $<upper>");

const describeSchemaByName = (name: string) => {
  const explicit = SCHEMA_DESCRIPTIONS.get(name);

  if (explicit !== undefined) {
    return explicit;
  }

  if (NOT_FOUND_SUFFIX.test(name)) {
    const resource = name
      .replace(NOT_FOUND_SUFFIX, "")
      .replaceAll(CAMEL_CASE_BOUNDARY, "$<lower> $<upper>");

    return `Returned with \`404\` when the requested ${resource} does not exist in this scope.`;
  }

  if (ALREADY_EXISTS_SUFFIX.test(name)) {
    const resource = name
      .replace(ALREADY_EXISTS_SUFFIX, "")
      .replaceAll(CAMEL_CASE_BOUNDARY, "$<lower> $<upper>");

    return `Returned with \`409\` when a conflicting ${resource} already exists.`;
  }

  if (PAGE_SUFFIX.test(name)) {
    const resource = name
      .replace(PAGE_SUFFIX, "")
      .replaceAll(CAMEL_CASE_BOUNDARY, "$<lower> $<upper>");

    return `Cursor-paginated page of ${resource} records with next/previous pagination cursors.`;
  }

  return `${humanizeSchemaName(name)} schema.`;
};

const decodePatternField = Schema.decodeUnknownOption(
  Schema.Struct({ pattern: Schema.String })
);

const decodeDescriptionField = Schema.decodeUnknownOption(
  Schema.Struct({ description: Schema.String })
);

const extractCursorExample = (
  operationId: string,
  parameter: OpenApi.OpenAPISpecParameter
) => {
  if (operationId === "contactImports.skippedRows") {
    return "50";
  }

  const patternField = decodePatternField(parameter.schema);

  if (Option.isSome(patternField)) {
    const match = PREFIXED_ID_PATTERN.exec(patternField.value.pattern);

    if (match?.groups?.prefix !== undefined) {
      return `${match.groups.prefix}_${SAMPLE_ULID}`;
    }
  }

  return `cnt_${SAMPLE_ULID}`;
};

const lookupParameterAnnotation = (
  operationId: string,
  parameter: OpenApi.OpenAPISpecParameter
) => {
  if (
    parameter.in === "query" &&
    (parameter.name === "after" || parameter.name === "before")
  ) {
    const example = extractCursorExample(operationId, parameter);

    if (operationId === "contactImports.skippedRows") {
      return {
        description:
          parameter.name === "after"
            ? "Forward pagination cursor (1-based CSV row number); returns skipped rows after this row number. Cannot be combined with `before`."
            : "Backward pagination cursor (1-based CSV row number); returns skipped rows before this row number. Cannot be combined with `after`.",
        example,
      } satisfies ParameterAnnotation;
    }

    return {
      description:
        parameter.name === "after"
          ? "Forward pagination cursor (last item ID from the previous page); returns the next page of older records. Cannot be combined with `before`."
          : "Backward pagination cursor (first item ID from the current page); returns the previous page of newer records. Cannot be combined with `after`.",
      example,
    } satisfies ParameterAnnotation;
  }

  return (
    OPERATION_PARAMETER_OVERRIDES.get(
      `${operationId}:${parameter.in}:${parameter.name}`
    ) ?? PARAMETER_METADATA.get(`${parameter.in}:${parameter.name}`)
  );
};

const annotateParameter = (
  operationId: string,
  parameter: OpenApi.OpenAPISpecParameter
) => {
  const annotation = lookupParameterAnnotation(operationId, parameter);

  if (annotation === undefined) {
    return parameter;
  }

  const updated: AnnotatedOpenAPISpecParameter = { ...parameter };

  if (updated.description === undefined || updated.description.trim() === "") {
    updated.description = annotation.description;
  }

  if (updated.example === undefined) {
    updated.example = annotation.example;
  }

  return updated;
};

const annotateResponses = (responses: OpenApi.OpenAPISpecResponses) => {
  const { 429: rateLimited } = responses;

  if (rateLimited === undefined) {
    return responses;
  }

  return {
    ...responses,
    429: {
      ...rateLimited,
      headers: {
        ...RATE_LIMITED_RESPONSE_HEADERS,
        ...rateLimited.headers,
      },
    },
  };
};

const annotateSchemas = (schemas: OpenApi.OpenAPIComponents["schemas"]) => {
  const updated: OpenApi.OpenAPIComponents["schemas"] = {};

  for (const [name, schema] of Object.entries(schemas)) {
    const existing = decodeDescriptionField(schema);

    const existingDescription = Option.isSome(existing)
      ? existing.value.description.trim()
      : "";

    updated[name] =
      existingDescription.length > 0
        ? schema
        : {
            ...schema,
            description: describeSchemaByName(name),
          };
  }

  return updated;
};

const appendDescription = (existing: string | undefined, note: string) =>
  existing ? `${existing}\n\n${note}` : note;

const describeApiKeyAuth = (auth: ApiKeyOperationAuth) => {
  let base: string;

  if (auth.allOf !== undefined && auth.allOf.length > 0) {
    base = `Requires a signed-in session or an Organization API key with the ${auth.allOf.map((scope) => `\`${scope}\``).join(" and ")} scopes.`;
  } else if (auth.anyOf !== undefined && auth.anyOf.length > 0) {
    base = `Requires a signed-in session or an Organization API key with the ${auth.anyOf.map((scope) => `\`${scope}\``).join(" or ")} scope.`;
  } else {
    base = `Requires a signed-in session or an Organization API key with the \`${auth.scope}\` scope.`;
  }

  if (auth.conditional === undefined || auth.conditional.length === 0) {
    return base;
  }

  const extras = auth.conditional.map(
    (entry) => `Also requires the \`${entry.scope}\` scope when ${entry.when}.`
  );

  return `${base} ${extras.join(" ")}`;
};

const annotateOperation = (operation: OpenApi.OpenAPISpecOperation) => {
  const metadata = OPERATION_METADATA.get(operation.operationId);
  const summary = metadata?.summary ?? operation.summary;

  const baseDescription =
    metadata?.description === undefined
      ? operation.description
      : appendDescription(operation.description, metadata.description);

  const auth = API_KEY_OPERATION_SCOPES.get(operation.operationId);

  const updated: OpenApi.OpenAPISpecOperation = {
    ...operation,
    parameters: operation.parameters.map((parameter) =>
      annotateParameter(operation.operationId, parameter)
    ),
    responses: annotateResponses(operation.responses),
  };

  if (summary !== undefined) {
    updated.summary = summary;
  }

  if (auth !== undefined) {
    updated.description = appendDescription(
      baseDescription,
      describeApiKeyAuth(auth)
    );
    updated.security = [{ bearerAuth: [] }];

    return updated;
  }

  if (SESSION_ONLY_OPERATIONS.has(operation.operationId)) {
    const isHumanApproval =
      operation.operationId === "mcp.approveApproval" ||
      operation.operationId === "mcp.rejectApproval";

    updated.description = appendDescription(
      baseDescription,
      isHumanApproval
        ? "Session-only endpoint. Requires a signed-in human owner or admin browser session; OAuth tokens and API keys are rejected with 403 McpHumanApprovalRequired."
        : "Session-only endpoint. Requires a signed-in browser session; API keys are rejected with 401 SignInRequired."
    );
    updated.security = [{ cookieAuth: [] }];

    return updated;
  }

  if (baseDescription !== undefined) {
    updated.description = baseDescription;
  }

  return updated;
};

const annotateTags = (tags: readonly OpenApi.OpenAPISpecTag[]) =>
  tags.map((tag) => {
    const description = TAG_DESCRIPTIONS.get(tag.name) ?? tag.description;
    const updated: OpenApi.OpenAPISpecTag = { ...tag };

    if (description !== undefined) {
      updated.description = description;
    }

    return updated;
  });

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
 * `bearerAuth` HTTP security scheme for `mq_…` API keys, the `cookieAuth`
 * session cookie scheme, parameter documentation/examples, rate-limit headers,
 * and schema descriptions.
 */
export const mailquiltOpenApiDocument = () => {
  const spec = OpenApi.fromApi(MailquiltApi);

  return {
    ...spec,
    components: {
      ...spec.components,
      schemas: annotateSchemas(spec.components.schemas),
      securitySchemes: {
        ...spec.components.securitySchemes,
        bearerAuth: {
          bearerFormat: "mq_...",
          description:
            "Organization-scoped API key prefixed with `mq_`. Server-to-server only (no CORS); rate-limited to 600 requests per minute per key. Only operations declaring `bearerAuth` accept API keys; session-only endpoints reject API keys with `401 SignInRequired`.",
          scheme: "bearer",
          type: "http",
        },
        cookieAuth: {
          description:
            "Signed browser session cookie (`__Secure-mailquilt.session_token`, `HttpOnly`, `Secure`, `SameSite=Lax`) issued on sign-in. Required on session-only endpoints (which reject API keys with `401 SignInRequired`) and also accepted on `bearerAuth` endpoints from same-origin browser sessions.",
          in: "cookie",
          name: "__Secure-mailquilt.session_token",
          type: "apiKey",
        },
      },
    },
    paths: annotatePaths(spec.paths),
    tags: annotateTags(spec.tags),
  } satisfies OpenApi.OpenAPISpec;
};
