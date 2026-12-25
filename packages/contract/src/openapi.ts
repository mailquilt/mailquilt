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
  ["campaigns.delete", requireScope("campaigns:write")],
  ["campaigns.duplicate", requireScope("campaigns:write")],
  ["campaigns.get", requireScope("campaigns:read")],
  ["campaigns.issues", requireAllScopes("campaigns:read", "contacts:read")],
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
  ["contactImports.discard", requireScope("contacts:write")],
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
    "contacts.list",
    requireScope("contacts:read", [
      { scope: "lists:read", when: "`listId` is provided" },
      { scope: "tags:read", when: "`tagId` is provided" },
    ]),
  ],
  ["contacts.remove", requireScope("contacts:write")],
  ["contacts.removeTag", requireAnyScope("contacts:write", "tags:write")],
  ["contacts.unsubscribe", requireScope("contacts:write")],
  ["contacts.update", requireScope("contacts:write")],
  ["events.create", requireScope("events:write")],
  ["events.listForContact", requireScope("events:read")],
  ["events.listNames", requireScope("events:read")],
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
  ["suppressions.add", requireScope("suppressions:write")],
  ["suppressions.list", requireScope("suppressions:read")],
  ["suppressions.remove", requireScope("suppressions:write")],
  ["tags.create", requireScope("tags:write")],
  ["tags.get", requireScope("tags:read")],
  ["tags.list", requireScope("tags:read")],
  ["tags.remove", requireScope("tags:write")],
  ["tags.update", requireScope("tags:write")],
  ["templates.create", requireScope("campaigns:write")],
  ["templates.createCampaign", requireScope("campaigns:write")],
  ["templates.get", requireScope("campaigns:read")],
  ["templates.list", requireScope("campaigns:read")],
  ["templates.remove", requireScope("campaigns:write")],
  ["templates.update", requireScope("campaigns:write")],
  ["transactional.get", requireScope("transactional:read")],
  ["transactional.list", requireScope("transactional:read")],
  ["transactional.send", requireScope("transactional:send")],
]);

const SESSION_ONLY_OPERATIONS = new Set([
  "account.confirmStepUp",
  "account.getOnboardingEmailPreferences",
  "account.stepUpStatus",
  "account.updateOnboardingEmailPreferences",
  "apiKeys.create",
  "apiKeys.list",
  "apiKeys.revoke",
  "billing.createCheckout",
  "billing.createPortal",
  "billing.extendTrial",
  "billing.get",
  "billing.requestHighVolumeVerification",
  "billing.updatePlan",
  "campaigns.testSend",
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
  "integrations.connectAddressVerification",
  "integrations.disconnectAddressVerification",
  "integrations.getAddressVerification",
  "integrations.updateAddressVerification",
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
  "organizations.getAddressCheckSettings",
  "organizations.list",
  "organizations.publishTrackingDomainCloudflareDns",
  "organizations.sidebarCounts",
  "organizations.updateAddressCheckSettings",
  "organizations.updateName",
  "organizations.updateOnboardingGoal",
  "organizations.updatePostalAddress",
  "organizations.updateTrackingDomain",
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
  "providerConnections.list",
  "providerConnections.mailgunNotificationsUrl",
  "providerConnections.makeCampaignDefault",
  "providerConnections.makeTransactionalDefault",
  "providerConnections.pollSmtpBounceMailbox",
  "providerConnections.postmarkNotificationsUrl",
  "providerConnections.removeSmtpBounceMailbox",
  "providerConnections.removeSmtpWebhookSecret",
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
  "sendingDomains.check",
  "sendingDomains.create",
  "sendingDomains.get",
  "sendingDomains.list",
  "sendingDomains.publishCloudflareDns",
  "sendingDomains.remove",
  "sendingDomains.update",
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
        "Updates an active hosted subscription's Plan, billing interval, extra Organizations, or extra 10M send-volume blocks (Billing Account owner only).",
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
    "instance.listBillingAccounts",
    {
      description:
        "Lists every hosted Billing Account on this install for instance-admin oversight.",
      summary: "List all Billing Accounts",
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
        "Creates a new Incoming Webhook, seals its write-only signing secret under ADR 0009, and records an incoming_webhook_created security event. Requires admin or owner role.",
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
        "Returns a cursor-paged list of Contact CSV import jobs, newest first.",
      summary: "List Contact imports",
    },
  ],
  [
    "contactImports.upload",
    {
      description:
        "Streams a CSV file or Mailchimp export ZIP archive (up to 10 MiB, 100 columns, 100,000 rows) with optional `sourcePlatform` (`csv`, `mailchimp`, `kit`, `substack`, `sendy`, or `listmonk`) to stage a Contact import and inspect detected files, consent breakdown, and sample rows.",
      summary: "Upload a Contact import file",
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
        "Returns a cursor-paged list of rows skipped during a Contact CSV import along with their validation reasons.",
      summary: "List skipped import rows",
    },
  ],
  [
    "contactImports.verificationEstimate",
    {
      description:
        "Computes the exact pre-import count of unique valid addresses in a staged CSV import that will be sent to the Organization's configured third-party address verification vendor, accounting for deduplication, 90-day result caching, and `onlyUnmailed`.",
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
        "Validates and connects a customer-owned third-party address verification Integration (ZeroBounce, MillionVerifier, or Bouncer), sealing the write-only API key under ADR 0009. Requires admin or owner role.",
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
        "Permanently deletes a Contact, cascading Subscriptions, Tags, custom field values, engagement summary, and confirmation deliveries. Anonymizes `campaign_recipients.email` to `NULL` while preserving Campaign totals and delivery events, and atomically records a non-removable `unsubscribed` Suppression if the Contact had an Opt-out or any unsubscribed Subscription.",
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
        "Creates a new draft Automation (`aut_…`) after validating its acyclic Step graph (max 50 Steps, max 60 KiB HTML per Send Step) and referenced Lists, Tags, custom fields, and Provider Connections.",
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
        "Runs a read-only dry-run trace of an Automation's draft or latest published version for a single Contact without creating Runs, mutating state, or sending email.",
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
    "suppressions.list",
    {
      description:
        "Returns a cursor-paged list of Suppressed email addresses in the Organization, newest first.",
      summary: "List Suppressions",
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
        "Removes a `manual` Suppression. Bounce, complaint, and deleted-unsubscribed Suppressions cannot be removed (`409 SuppressionNotRemovable`).",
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
        "Creates a saved Segment with a two-level rule tree (max depth 2, up to 25 predicates) after validating referenced Lists, Tags, and custom fields.",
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
        "Replaces a saved Segment's name and rule tree after validating referenced Lists, Tags, and custom fields.",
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
        "Deletes a Tag and detaches it from all Contacts without changing any List Subscriptions. Refuses with `409 TagInUse` when referenced by any Incoming Webhook mapping.",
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
        "Creates an Amazon SES, Mailgun, Postmark, SendGrid, or SMTP Provider Connection with encrypted write-only credentials. Requires admin or owner role and a sign-in within the last 10 minutes.",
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
        "Verifies Provider credentials before saving—running an SMTP handshake, checking Amazon SES quotas and identities, discovering Mailgun domains and DKIM selectors, listing Postmark server Message Streams, or inspecting SendGrid API key scopes and authenticated domains. Requires admin or owner role.",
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
        "Creates or updates an SMTP Provider Connection's IMAP bounce and complaint mailbox after live verification, sealing credentials under ADR 0009. Requires admin or owner role and a sign-in within the last 10 minutes.",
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
        "Saves or rotates an SMTP Provider Connection's HMAC-SHA256 webhook signing secret under ADR 0009. Requires admin or owner role and a sign-in within the last 10 minutes.",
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
        "Returns a cursor-paged list of Organization security events retained for 90 days. Requires owner role.",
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
        "Creates a new draft Campaign targeting up to 20 included Lists, 20 excluded Lists, 10 included Segments, and 10 excluded Segments (at least one included List or Segment required; HTML capped at 60 KiB UTF-8 JSON), with optional open/click tracking and Sample-first sending on feedback-capable Provider Connections (Amazon SES, Mailgun/Postmark/SendGrid with webhooks configured, or SMTP with an IMAP bounce mailbox or feedback webhook signing secret).",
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
        "Returns delivery and engagement totals for a Campaign (`sent`, `failed`, `delivered`, `bounced`, `hardBounced`, `softBounced`, `complained`, `unsubscribed`, `opened`, `clicked`, `feedbackTracked`, and `opensInflatedByPrivacyProtection`) along with per-link click aggregates (`links`, ordered by `uniqueClicks` descending, then `totalClicks` descending, then `url` ascending).",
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
        "Updates a draft Campaign. Campaigns that are scheduled, preparing, sending, paused, sent, or cancelled cannot be edited.",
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
        "Runs live DKIM/DMARC verification on the From domain, verifies the Organization's postal address, snapshots eligible recipients, and starts background delivery.",
      summary: "Send a Campaign now",
    },
  ],
  [
    "campaigns.schedule",
    {
      description:
        "Schedules a draft Campaign for a future minute in an IANA time zone (or reschedules an already scheduled Campaign) after verifying its Sending Domain and prerequisites.",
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
    "templates.list",
    {
      description:
        "Returns a cursor-paged list of reusable Templates (`visual`, `mjml`, or `html`), newest first.",
      summary: "List Templates",
    },
  ],
  [
    "templates.create",
    {
      description:
        "Creates a reusable Template storing its editor document or source alongside rendered HTML and generated plain text (60 KiB combined budget).",
      summary: "Create a Template",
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
        "Updates a Template without altering any Campaigns previously created from it.",
      summary: "Update a Template",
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
        "Creates an independent draft Campaign copying the Template's rendered HTML (and default subject when omitted).",
      summary: "Create Campaign from Template",
    },
  ],
  [
    "transactional.send",
    {
      description:
        "Validates a single-recipient Transactional Message synchronously (suspension, optional 24-hour `Idempotency-Key` header, Template or inline merge-tag rendering, bounce/complaint Suppressions while ignoring Subscriptions and Opt-outs, and 15-minute cached Sending Domain DKIM/DMARC) and enqueues it onto the high-priority `send-transactional` queue before returning `202 Accepted`.",
      summary: "Send a Transactional Message",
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
        "Returns delivery status (`queued`, `sending`, `sent`, or `failed`), timestamps, provider message ID, and failure or bounce/complaint details for one Transactional Message.",
      summary: "Get a Transactional Message",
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
        "Uploads a PNG, JPEG, GIF, or WebP image (up to 5 MiB, validated via magic bytes; SVG rejected) to the configured S3-compatible store.",
      summary: "Upload an image",
    },
  ],
  [
    "images.remove",
    {
      description:
        "Deletes an uploaded image's metadata and object from S3-compatible storage.",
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
        "Configures the instance's System Mailer (SMTP, Amazon SES, Mailgun, Postmark, or SendGrid) unless overridden by `SYSTEM_MAILER_*` environment variables. Requires instance admin.",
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
    "Signed-in account self-service endpoints for in-place step-up re-authentication.",
  ],
  [
    "organizations",
    "Top-level tenant boundaries owning Contacts, Lists, Templates, Campaigns, Provider Connections, and settings.",
  ],
  [
    "billing",
    "Hosted Billing Accounts (`bac_…`), Plans (`pro`, `scale`, `agency`), checkout/portal sessions, and add-on management (ADR 0028).",
  ],
  [
    "apiKeys",
    "Scoped server-to-server Bearer tokens (`mq_...`) managed by Organization admins and owners.",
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
    "contactFields",
    "Typed Organization-level custom field definitions (`text`, `number`, `date`, `boolean`) attached to Contacts.",
  ],
  [
    "contactImports",
    "Two-step background CSV Contact imports (up to 10 MiB and 100,000 rows) with column mapping and skipped-row reports.",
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
    "Encrypted credentials, rate limits, domain and stream discovery, and webhook/guided setup for Amazon SES, Mailgun, Postmark, SendGrid, and SMTP.",
  ],
  [
    "securityEvents",
    "90-day Organization security audit trail visible to Organization owners.",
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
    "transactional",
    "Application-triggered single-recipient Transactional Messages validated synchronously and delivered on a dedicated high-priority queue with 24-hour idempotency keys and Amazon SES / Mailgun / Postmark / SendGrid bounce and complaint feedback.",
  ],
  [
    "templates",
    "Reusable visual, MJML, and raw HTML email designs copied independently into Campaigns.",
  ],
  [
    "images",
    "Magic-byte-validated PNG, JPEG, GIF, and WebP assets stored in an S3-compatible object store.",
  ],
  [
    "instance",
    "First-run setup and instance-admin settings for sign-up policy, System Mailer, telemetry, updates, and suspensions.",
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
    "automations",
    "Core Automations (`aut_…`, `auv_…`, `aur_…`): acyclic immutable versioned multi-step flows with Triggers, waits, branches, tagging, custom field updates, and send-time consent checks.",
  ],
  ["system", "Process and database health endpoints."],
]);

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
  const updated: OpenApi.OpenAPISpecOperation = { ...operation };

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
    updated.description = appendDescription(
      baseDescription,
      "Session-only endpoint. Requires a signed-in browser session; API keys are rejected with 401 SignInRequired."
    );
    updated.security = [];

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
    tags: annotateTags(spec.tags),
  } satisfies OpenApi.OpenAPISpec;
};
