import type {
  ApiKeyScope,
  Campaign,
  CampaignId,
  McpApprovalPayload,
  McpOAuthScope,
  Organization,
  ProviderConnection,
  ProviderConnectionId,
  RecipientLocale,
  SendingDomain,
  CampaignLocaleVariantInputValue,
  TemplateLocaleVariantInputValue,
} from "@repo/domain";
import {
  AutomationIdSchema,
  AutomationRunIdSchema,
  CampaignDraft,
  CampaignIdSchema,
  estimateDeliveredEmailSize,
  findUnresolvedAutomationReference,
  findUnresolvedSegmentReference,
  GMAIL_CLIP_LIMIT_BYTES,
  hasRole,
  isContactSnoozed,
  isFeedbackCapableConnection,
  isSubscriptionConsentExpired,
  lintAppleIntelligenceOpening,
  ListIdSchema,
  MCP_APPROVAL_TTL_HOURS,
  McpApprovalRequestIdSchema,
  minimumRecipientsForAbTest,
  ProviderConnectionIdSchema,
  SegmentIdSchema,
  TemplateDraft,
  TemplateIdSchema,
  TemplateUpdateDraft,
  TransactionalMessageIdSchema,
  validateAutomationDefinition,
  validateLiquidSyntax,
} from "@repo/domain";
import { Cause, DateTime, Effect, Option, Predicate, Schema } from "effect";

import {
  getAutomation,
  getAutomationRunSteps,
  listAutomationRuns,
} from "../automations/automations.ts";
import {
  countRecipients,
  createCampaign,
  getCampaign,
  getCampaignDeliveryIssues,
  getCampaignOverview,
  getCampaignReport,
  listCampaigns,
  updateCampaign,
} from "../campaigns/campaigns.ts";
import { listContacts } from "../contacts/contacts.ts";
import { Segments } from "../contacts/segments.ts";
import { listSuppressions, Suppressions } from "../contacts/suppressions.ts";
import { DeploymentMode, PublicUrl } from "../instance/instance-config.ts";
import { listLists } from "../lists/lists.ts";
import { CurrentMembership } from "../organizations/current-membership.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { listProviderConnections } from "../providers/provider-connections.ts";
import { listSendingDomains } from "../sending-domains/sending-domains.ts";
import { SunsetPolicies } from "../sunset/sunset-policies.ts";
import {
  createTemplate,
  getTemplate,
  updateTemplate,
} from "../templates/templates.ts";
import {
  getTransactionalMessage,
  listTransactionalMessages,
} from "../transactional/transactional-messages.ts";
import {
  computeAutomationApprovalDigest,
  computeCampaignApprovalDigest,
} from "./mcp-approvals.ts";
import type { AuthenticatedMcpCaller } from "./mcp-oauth.ts";
import { McpApprovals } from "./mcp-ports.ts";

interface McpToolDescriptor {
  readonly annotations: {
    readonly destructiveHint: boolean;
    readonly idempotentHint: boolean;
    readonly openWorldHint: boolean;
    readonly readOnlyHint: boolean;
  };
  readonly description: string;
  readonly inputSchema: Schema.JsonObject;
  readonly name: string;
  readonly requiredScope: McpOAuthScope;
}

interface McpResourceDescriptor {
  readonly description: string;
  readonly mimeType: string;
  readonly name: string;
  readonly uri: string;
}

interface McpToolCallResult {
  readonly content: readonly {
    readonly text: string;
    readonly type: "text";
  }[];
  readonly isError?: boolean | undefined;
  readonly structuredContent?: Schema.JsonObject | undefined;
}

const MCP_TOOLS: readonly McpToolDescriptor[] = [
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: true,
    },
    description:
      "Compact overview of Mailquilt workspace capabilities, connected providers, sending domains, available composite MCP tools, and REST/CLI pointers.",
    inputSchema: {
      additionalProperties: false,
      properties: {},
      type: "object",
    },
    name: "discover_capabilities",
    requiredScope: "mcp:read",
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: true,
    },
    description:
      "Cross-correlates Contact status, Suppression records, recent Transactional sends, Campaign delivery issues, and Sending Domain / Provider health into one structured root-cause report.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        campaignId: {
          description: "Optional Campaign ID (cmp_…) to inspect.",
          type: "string",
        },
        email: {
          description: "Optional recipient email address to diagnose.",
          type: "string",
        },
        transactionalMessageId: {
          description: "Optional Transactional Message ID (trx_…) to inspect.",
          type: "string",
        },
      },
      type: "object",
    },
    name: "diagnose_delivery",
    requiredScope: "mcp:read",
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: true,
    },
    description:
      "Runs a full Campaign preflight: Sending Domain DKIM/DMARC/SPF readiness, Provider Connection & feedback/Broadcast readiness, postal address, recipient count, Liquid syntax validation, Gmail 102 KiB clip estimate, and Apple Mail opening lint.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        campaignId: {
          description: "Campaign ID (cmp_…) to preflight.",
          type: "string",
        },
      },
      required: ["campaignId"],
      type: "object",
    },
    name: "preflight_campaign",
    requiredScope: "mcp:read",
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: true,
    },
    description:
      "Inspects an Automation's status, step graph, recent runs, failure reasons, wait timers, and optional Contact eligibility.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        automationId: {
          description: "Automation ID (aut_…) to inspect.",
          type: "string",
        },
        contactEmail: {
          description: "Optional Contact email to check status/suppressions.",
          type: "string",
        },
        runId: {
          description: "Optional Automation Run ID (aur_…) for step trace.",
          type: "string",
        },
      },
      required: ["automationId"],
      type: "object",
    },
    name: "inspect_automation_run",
    requiredScope: "mcp:read",
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: true,
    },
    description:
      "Composite workspace health snapshot covering Sending Domains, Provider Connections, active/paused Campaigns, recent failed Transactional sends, and Suppression totals.",
    inputSchema: {
      additionalProperties: false,
      properties: {},
      type: "object",
    },
    name: "inspect_workspace_health",
    requiredScope: "mcp:read",
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
      readOnlyHint: false,
    },
    description:
      "Creates or updates a draft Template or draft Campaign. Strictly draft-only: never sends bulk email or publishes live changes. Requires mcp:write.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        campaignId: {
          description: "Existing draft Campaign ID (cmp_…) to update.",
          type: "string",
        },
        excludedListIds: {
          items: { type: "string" },
          type: "array",
        },
        excludedSegmentIds: {
          items: { type: "string" },
          type: "array",
        },
        fromEmail: { type: "string" },
        fromName: { type: "string" },
        html: { type: "string" },
        listIds: {
          items: { type: "string" },
          type: "array",
        },
        name: { type: "string" },
        preheader: { type: "string" },
        providerConnectionId: { type: "string" },
        resourceType: {
          enum: ["template", "campaign"],
          type: "string",
        },
        sampleFirst: { type: "boolean" },
        segmentIds: {
          items: { type: "string" },
          type: "array",
        },
        subject: { type: "string" },
        templateId: {
          description: "Existing Template ID (tpl_…) to update.",
          type: "string",
        },
      },
      required: ["resourceType"],
      type: "object",
    },
    name: "draft_campaign_or_template",
    requiredScope: "mcp:write",
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
      readOnlyHint: false,
    },
    description:
      "Validates a draft Campaign and creates a pending Human Approval Request (mpa_…, 24h TTL) with a Dashboard approval URL. Refuses to start or schedule any bulk Campaign directly. Requires mcp:write.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        campaignId: {
          description: "Draft Campaign ID (cmp_…) to request approval for.",
          type: "string",
        },
        sendAt: {
          description:
            "Optional ISO-8601 UTC timestamp to request scheduling instead of immediate start.",
          type: "string",
        },
        timeZone: {
          description: "Optional IANA time zone when sendAt is specified.",
          type: "string",
        },
      },
      required: ["campaignId"],
      type: "object",
    },
    name: "request_campaign_start_approval",
    requiredScope: "mcp:write",
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
      readOnlyHint: false,
    },
    description:
      "Validates an Automation definition and creates a pending Human Approval Request (mpa_…, 24h TTL) with a Dashboard approval URL. Refuses to activate any live Automation directly. Requires mcp:write.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        automationId: {
          description: "Automation ID (aut_…) to request activation for.",
          type: "string",
        },
      },
      required: ["automationId"],
      type: "object",
    },
    name: "request_automation_activation_approval",
    requiredScope: "mcp:write",
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: true,
    },
    description:
      "Checks whether a human owner/admin has approved, rejected, or let an MCP approval request (mpa_…) expire.",
    inputSchema: {
      additionalProperties: false,
      properties: {
        approvalId: {
          description: "Approval Request ID (mpa_…).",
          type: "string",
        },
      },
      required: ["approvalId"],
      type: "object",
    },
    name: "get_approval_status",
    requiredScope: "mcp:read",
  },
] as const;

const MCP_RESOURCES: readonly McpResourceDescriptor[] = [
  {
    description:
      "Workspace capabilities, connected providers, sending domains, and progressive tool/REST/CLI discovery map.",
    mimeType: "application/json",
    name: "Workspace Capabilities",
    uri: "mailquilt://workspace/capabilities",
  },
  {
    description:
      "Live workspace deliverability health across domains, providers, campaigns, failed transactional sends, and suppressions.",
    mimeType: "application/json",
    name: "Workspace Health",
    uri: "mailquilt://workspace/health",
  },
] as const;

const JsonObjectSchema = Schema.Record(Schema.String, Schema.Json);

const decodeJsonObject = Schema.decodeUnknownOption(JsonObjectSchema);

const toJsonObject = (value: Schema.JsonObject) => value;

const okToolResult = (data: Schema.JsonObject) =>
  ({
    content: [{ text: JSON.stringify(data, null, 2), type: "text" }],
    structuredContent: data,
  }) satisfies McpToolCallResult;

const errorToolResult = (
  code: string,
  message: string,
  extra?: Schema.JsonObject
) =>
  ({
    content: [
      {
        text: JSON.stringify({ error: code, message, ...extra }, null, 2),
        type: "text",
      },
    ],
    isError: true,
  }) satisfies McpToolCallResult;

const hasExplicitArg = (obj: Schema.JsonObject, key: string) =>
  Object.hasOwn(obj, key) && obj[key] !== undefined;

const optionalString = (obj: Schema.JsonObject, key: string) => {
  const val = obj[key];

  return Predicate.isString(val) && val.trim() !== "" ? val.trim() : undefined;
};

const optionalBoolean = (obj: Schema.JsonObject, key: string) => {
  const val = obj[key];

  return Predicate.isBoolean(val) ? val : undefined;
};

const optionalStringArray = (obj: Schema.JsonObject, key: string) => {
  if (!hasExplicitArg(obj, key)) {
    return;
  }

  const val = obj[key];

  if (!Array.isArray(val)) {
    return null;
  }

  const out: string[] = [];

  for (const item of val) {
    if (!Predicate.isString(item)) {
      return null;
    }

    out.push(item);
  }

  return out;
};

const extractEmailDomain = (email: string) => {
  const at = email.lastIndexOf("@");

  return at === -1 ? "" : email.slice(at + 1).toLowerCase();
};

const decodeId = <A>(
  schema: Schema.Codec<A, string, never, never>,
  value: string
) => Schema.decodeUnknownOption(schema)(value);

const parseIdList = <A>(
  schema: Schema.Codec<A, string, never, never>,
  values: readonly string[] | null | undefined
) => {
  if (values === undefined) {
    return;
  }

  if (values === null) {
    return null;
  }

  const out: A[] = [];

  for (const value of values) {
    const parsed = decodeId(schema, value);

    if (Option.isNone(parsed)) {
      return null;
    }

    out.push(parsed.value);
  }

  return out;
};

const hasAllApiKeyScopes = (
  caller: AuthenticatedMcpCaller,
  requiredApiKeyScopes: readonly ApiKeyScope[]
) => {
  if (caller.authKind !== "api_key") {
    return true;
  }

  const granted = caller.apiKeyScopes ?? [];

  return requiredApiKeyScopes.every((scope) => granted.includes(scope));
};

const hasAnyApiKeyScope = (
  caller: AuthenticatedMcpCaller,
  acceptedApiKeyScopes: readonly ApiKeyScope[]
) => {
  if (caller.authKind !== "api_key") {
    return true;
  }

  const granted = caller.apiKeyScopes ?? [];

  return acceptedApiKeyScopes.some((scope) => granted.includes(scope));
};

const hasWriteScope = (
  caller: AuthenticatedMcpCaller,
  requiredApiKeyScopes?: readonly ApiKeyScope[]
) => {
  if (!caller.scopes.includes("mcp:write")) {
    return false;
  }

  if (
    caller.authKind === "api_key" &&
    requiredApiKeyScopes !== undefined &&
    requiredApiKeyScopes.length > 0
  ) {
    return hasAnyApiKeyScope(caller, requiredApiKeyScopes);
  }

  return true;
};

const MAX_MCP_SCAN_PAGES = 20;

const collectActiveAndPausedCampaigns = Effect.gen(
  function* scanCampaignStatuses() {
    const active: {
      readonly id: CampaignId;
      readonly status: "sending" | "preparing";
      readonly subject: string;
    }[] = [];

    const paused: {
      readonly id: CampaignId;
      readonly pauseReason: Campaign["pauseReason"];
      readonly status: "paused";
      readonly subject: string;
    }[] = [];

    let after: CampaignId | undefined;

    for (let pageIndex = 0; pageIndex < MAX_MCP_SCAN_PAGES; pageIndex += 1) {
      const page = yield* listCampaigns(after === undefined ? {} : { after });

      for (const c of page.campaigns) {
        if (c.status === "sending" || c.status === "preparing") {
          active.push({ id: c.id, status: c.status, subject: c.subject });
        } else if (c.status === "paused") {
          paused.push({
            id: c.id,
            pauseReason: c.pauseReason,
            status: c.status,
            subject: c.subject,
          });
        }
      }

      if (page.next === null || page.next === after) {
        break;
      }

      after = page.next;
    }

    return { active, paused };
  }
);

const findExactContactByEmail = (email: string) =>
  Effect.gen(function* scanContactsForExactEmail() {
    let after: Parameters<typeof listContacts>[0]["after"];

    for (let pageIndex = 0; pageIndex < MAX_MCP_SCAN_PAGES; pageIndex += 1) {
      const page = yield* listContacts(
        after === undefined ? { search: email } : { after, search: email }
      );

      const match = page.contacts.find((c) => c.email.toLowerCase() === email);

      if (match !== undefined) {
        return match;
      }

      if (page.next === null || page.next === after) {
        break;
      }

      after = page.next;
    }

    return null;
  });

const findPlaintextSuppressionByEmail = (email: string) =>
  Effect.gen(function* scanSuppressionsForExactEmail() {
    let after: Parameters<typeof listSuppressions>[0]["after"];

    for (let pageIndex = 0; pageIndex < MAX_MCP_SCAN_PAGES; pageIndex += 1) {
      const page = yield* listSuppressions(
        after === undefined ? { search: email } : { after, search: email }
      );

      const match = page.suppressions.find(
        (s) => s.email !== null && s.email.toLowerCase() === email
      );

      if (match !== undefined) {
        return match;
      }

      if (page.next === null || page.next === after) {
        break;
      }

      after = page.next;
    }

    return null;
  });

const findExactSuppressionByEmail = (email: string) =>
  Effect.gen(function* lookupExactSuppressionByEmail() {
    const suppressions = yield* Suppressions;

    if (suppressions.reasonByEmail !== undefined) {
      const reason = yield* suppressions.reasonByEmail(email);

      if (reason === null) {
        return null;
      }

      const plaintextMatch = yield* findPlaintextSuppressionByEmail(email);

      if (plaintextMatch !== null) {
        return {
          createdAt: plaintextMatch.createdAt,
          email: plaintextMatch.email,
          erased: false,
          id: plaintextMatch.id,
          reason,
        };
      }

      return {
        createdAt: null,
        email: null,
        erased: true,
        id: null,
        reason,
      };
    }

    const plaintextMatch = yield* findPlaintextSuppressionByEmail(email);

    if (plaintextMatch === null) {
      return null;
    }

    return {
      createdAt: plaintextMatch.createdAt,
      email: plaintextMatch.email,
      erased: plaintextMatch.erased,
      id: plaintextMatch.id,
      reason: plaintextMatch.reason,
    };
  });

const findExactTransactionalByEmail = (email: string) =>
  Effect.gen(function* scanTransactionalForExactEmail() {
    let after: Parameters<typeof listTransactionalMessages>[0]["after"];

    const results: {
      readonly createdAt: string;
      readonly failureDetail: string | null;
      readonly failureReason: string | null;
      readonly id: string;
      readonly status: string;
      readonly subject: string;
      readonly to: string;
    }[] = [];

    for (let pageIndex = 0; pageIndex < MAX_MCP_SCAN_PAGES; pageIndex += 1) {
      const page = yield* listTransactionalMessages(
        after === undefined ? { search: email } : { after, search: email }
      );

      for (const m of page.messages) {
        if (m.to.toLowerCase() === email) {
          results.push({
            createdAt: DateTime.formatIso(m.createdAt),
            failureDetail: m.failureDetail,
            failureReason: m.failureReason,
            id: m.id,
            status: m.status,
            subject: m.subject,
            to: m.to,
          });

          if (results.length >= 10) {
            return results;
          }
        }
      }

      if (page.next === null || page.next === after) {
        break;
      }

      after = page.next;
    }

    return results;
  });

const isToolAvailableForCaller = (
  caller: AuthenticatedMcpCaller,
  tool: McpToolDescriptor
) => {
  if (!caller.scopes.includes(tool.requiredScope)) {
    return false;
  }

  if (caller.authKind !== "api_key") {
    return true;
  }

  switch (tool.name) {
    case "preflight_campaign": {
      return hasAnyApiKeyScope(caller, ["campaigns:read"]);
    }

    case "inspect_automation_run": {
      return hasAnyApiKeyScope(caller, ["automations:read"]);
    }

    case "inspect_workspace_health": {
      return hasAllApiKeyScopes(caller, [
        "campaigns:read",
        "transactional:read",
        "suppressions:read",
      ]);
    }

    case "diagnose_delivery": {
      return hasAnyApiKeyScope(caller, [
        "contacts:read",
        "transactional:read",
        "campaigns:read",
      ]);
    }

    case "get_approval_status": {
      return hasAnyApiKeyScope(caller, [
        "campaigns:read",
        "campaigns:write",
        "automations:read",
        "automations:write",
      ]);
    }

    case "draft_campaign_or_template": {
      return hasAnyApiKeyScope(caller, ["templates:write", "campaigns:write"]);
    }

    case "request_campaign_start_approval": {
      return hasAnyApiKeyScope(caller, ["campaigns:write"]);
    }

    case "request_automation_activation_approval": {
      return hasAnyApiKeyScope(caller, ["automations:write"]);
    }

    default: {
      return true;
    }
  }
};

const buildApprovalUrl = (origin: string, approvalId: string) =>
  `${origin}/settings?tab=mcp-approvals&approvalId=${encodeURIComponent(approvalId)}`;

const evaluateDomainPreflight = (
  fromDomain: string,
  matchingDomain: SendingDomain | null,
  blockers: string[],
  warnings: string[]
) => {
  if (matchingDomain === null) {
    blockers.push(
      `From domain '${fromDomain}' is not added as a Sending Domain in this Organization.`
    );

    return;
  }

  if (matchingDomain.check === null) {
    warnings.push(
      `Sending Domain '${matchingDomain.domain}' has not been DNS-checked yet; Mailquilt will run a live DKIM/DMARC check on send.`
    );

    return;
  }

  if (matchingDomain.check.status === "blocked") {
    blockers.push(
      `Sending Domain '${matchingDomain.domain}' DNS status is '${matchingDomain.check.status}' (DKIM and DMARC must pass).`
    );

    return;
  }

  if (matchingDomain.check.dmarc.status === "warn") {
    warnings.push(
      `Sending Domain '${matchingDomain.domain}' DMARC check is '${matchingDomain.check.dmarc.status}'${matchingDomain.check.dmarc.policy === "none" ? " (p=none monitor-only policy)" : ""} — consider moving to p=quarantine or p=reject once delivery reports look clean.`
    );
  }

  if (matchingDomain.check.spf.status !== "pass") {
    warnings.push(
      `Sending Domain '${matchingDomain.domain}' SPF check is '${matchingDomain.check.spf.status}' — Outlook.com and Gmail require valid SPF for bulk sending.`
    );
  }

  if (
    matchingDomain.check.returnPath !== null &&
    matchingDomain.check.returnPath.status === "warn"
  ) {
    warnings.push(
      `Sending Domain '${matchingDomain.domain}' return-path check is '${matchingDomain.check.returnPath.status}' — verify custom return-path alignment.`
    );
  }
};

const evaluateProviderPreflight = (
  provider: ProviderConnection | null,
  blockers: string[],
  warnings: string[]
) => {
  if (provider === null) {
    blockers.push("No Provider Connection is selected on this Campaign.");

    return false;
  }

  const feedbackCapable = isFeedbackCapableConnection(provider);

  if (!feedbackCapable) {
    warnings.push(
      `Provider '${provider.name}' does not have bounce/complaint feedback configured; sample-first and live auto-pause guardrails are inactive.`
    );
  }

  if (
    provider.provider === "postmark" &&
    provider.postmark?.streamType !== "broadcast"
  ) {
    warnings.push(
      `Postmark connection '${provider.name}' uses a transactional stream; bulk Campaigns should use a Postmark Broadcast stream.`
    );
  }

  if (
    provider.provider === "ses" &&
    provider.ses?.productionAccessEnabled === false
  ) {
    warnings.push(
      `Amazon SES connection '${provider.name}' is still in Sandbox mode (200 emails/day to verified addresses).`
    );
  }

  return feedbackCapable;
};

const evaluateContentPreflight = (
  campaign: Campaign,
  org: Organization,
  warnings: string[]
) => {
  const liquidDiagnostics: string[] = [];
  let maxEstimatedBytes = 0;

  const inspectVariant = (input: {
    readonly html: string;
    readonly inspectHtml: boolean;
    readonly label: string | null;
    readonly locale: RecipientLocale;
    readonly preheader: string | null;
    readonly subject: string;
  }) => {
    const prefix = input.label === null ? "" : `${input.label} `;
    const subjectLiquid = validateLiquidSyntax(input.subject);

    const preheaderLiquid =
      input.preheader === null
        ? { diagnostics: [] }
        : validateLiquidSyntax(input.preheader);

    const htmlLiquid = input.inspectHtml
      ? validateLiquidSyntax(input.html)
      : { diagnostics: [] };

    for (const diagnostic of subjectLiquid.diagnostics) {
      liquidDiagnostics.push(`${prefix}subject: ${diagnostic.message}`);
    }

    for (const diagnostic of preheaderLiquid.diagnostics) {
      liquidDiagnostics.push(`${prefix}preheader: ${diagnostic.message}`);
    }

    if (input.inspectHtml) {
      for (const diagnostic of htmlLiquid.diagnostics) {
        liquidDiagnostics.push(`${prefix}html: ${diagnostic.message}`);
      }
    }

    const sizeEstimate = estimateDeliveredEmailSize({
      addressLine: org.postalAddress,
      html: input.html,
      legalFooter: org.legalFooter,
      locale: input.locale,
      preheader: input.preheader,
      trackClicks: campaign.trackClicks,
      trackOpens: campaign.trackOpens,
    });

    if (sizeEstimate.totalBytes > maxEstimatedBytes) {
      maxEstimatedBytes = sizeEstimate.totalBytes;
    }

    if (sizeEstimate.totalBytes >= GMAIL_CLIP_LIMIT_BYTES) {
      warnings.push(
        `${input.label === null ? "Estimated" : `${input.label} estimated`} delivered HTML is ${(sizeEstimate.totalBytes / 1024).toFixed(1)} KiB (exceeds Gmail's 102 KiB clip limit).`
      );
    }

    if (input.inspectHtml) {
      const appleWarnings = lintAppleIntelligenceOpening(input.html);

      if (appleWarnings.length > 0) {
        warnings.push(
          `${input.label === null ? "Apple" : `${input.label} Apple`} Mail opening lint: ${appleWarnings.map((w) => w.message).join("; ")}`
        );
      }
    }
  };

  if (campaign.abTest === null) {
    inspectVariant({
      html: campaign.html,
      inspectHtml: true,
      label: null,
      locale: campaign.defaultLocale,
      preheader: campaign.preheader,
      subject: campaign.subject,
    });
  } else {
    for (const variant of campaign.abTest.variants) {
      const isPrimary = variant.id === "A";

      const variantHtml =
        campaign.abTest.axis === "content" && variant.html !== null
          ? variant.html
          : campaign.html;

      const variantPreheader = isPrimary
        ? campaign.preheader
        : (variant.preheader ?? null);

      inspectVariant({
        html: variantHtml,
        inspectHtml: isPrimary || campaign.abTest.axis === "content",
        label: isPrimary ? null : `Variant ${variant.id}`,
        locale: campaign.defaultLocale,
        preheader: variantPreheader,
        subject: variant.subject,
      });
    }
  }

  for (const localeVariant of campaign.localeVariants) {
    inspectVariant({
      html: localeVariant.html,
      inspectHtml: true,
      label: `Locale ${localeVariant.locale}`,
      locale: localeVariant.locale,
      preheader: localeVariant.preheader,
      subject: localeVariant.subject,
    });
  }

  if (liquidDiagnostics.length > 0) {
    warnings.push(
      `Liquid syntax diagnostics (${liquidDiagnostics.length}): ${liquidDiagnostics.slice(0, 3).join("; ")}`
    );
  }

  return {
    estimatedBytes: maxEstimatedBytes,
    liquidDiagnostics,
  };
};

const evaluateTrackingDomainPreflight = (
  orgs: typeof Organizations.Service,
  hosted: boolean,
  requiresTracking: boolean,
  blockers: string[]
) =>
  Effect.gen(function* checkHostedTrackingDomain() {
    if (!hosted || !requiresTracking) {
      return;
    }

    const trackingState = yield* orgs.trackingDomain;

    if (
      Option.isNone(trackingState) ||
      trackingState.value.domain === null ||
      trackingState.value.verifiedAt === null
    ) {
      blockers.push(
        "A verified custom Tracking Domain is required when open or click tracking is enabled on hosted installs."
      );
    }
  });

const evaluateAbTestPreflight = (
  campaign: Campaign,
  recipients: number,
  blockers: string[]
) => {
  if (campaign.abTest === null) {
    return;
  }

  if (
    campaign.abTest.winningMetric === "verified_human_ctr" &&
    !campaign.trackClicks
  ) {
    blockers.push(
      "Click tracking must be enabled when an A/B test uses Verified Human CTR to pick a winner."
    );
  }

  const minimumAbRecipients = minimumRecipientsForAbTest(
    campaign.abTest.samplePercent,
    campaign.abTest.variants.length
  );

  const hasAudienceSource =
    campaign.listIds.length > 0 || campaign.segmentIds.length > 0;

  if (hasAudienceSource && recipients > 0 && recipients < minimumAbRecipients) {
    blockers.push(
      `A/B test requires at least ${minimumAbRecipients} eligible recipients (found ${recipients}).`
    );
  }
};

const evaluateAudiencePreflight = (
  campaign: Campaign,
  recipients: number,
  blockers: string[]
) => {
  if (campaign.listIds.length === 0 && campaign.segmentIds.length === 0) {
    blockers.push("Choose at least one target list or segment before sending.");

    return;
  }

  if (recipients === 0) {
    blockers.push(
      "No subscribed, non-suppressed Contacts match the Campaign audience."
    );
  }
};

const evaluateSegmentReferencesPreflight = (
  campaign: Campaign,
  blockers: string[]
) =>
  Effect.gen(function* checkReferencedSegments() {
    const referencedSegmentIds = [
      ...new Set([...campaign.segmentIds, ...campaign.excludedSegmentIds]),
    ];

    if (referencedSegmentIds.length === 0) {
      return;
    }

    const segments = yield* Effect.serviceOption(Segments);

    if (Option.isNone(segments)) {
      return;
    }

    for (const segmentId of referencedSegmentIds) {
      const segmentOption = yield* segments.value
        .get(segmentId)
        .pipe(Effect.option);

      if (Option.isSome(segmentOption)) {
        const unresolved = findUnresolvedSegmentReference(
          segmentOption.value.definition
        );

        if (unresolved !== null) {
          blockers.push(
            `Segment '${segmentOption.value.name}' (${segmentId}) has an unresolved reference: ${unresolved}`
          );
        }
      }
    }
  });

const buildCampaignPreflightReport = (campaignId: CampaignId) =>
  Effect.gen(function* computeCampaignPreflight() {
    const campaign = yield* getCampaign(campaignId);
    const orgs = yield* Organizations;
    const deploymentMode = yield* DeploymentMode;

    const [org, domains, providers, recipientCountResult] = yield* Effect.all([
      orgs.current,
      listSendingDomains,
      listProviderConnections,
      countRecipients({
        excludedListIds: campaign.excludedListIds,
        excludedSegmentIds: campaign.excludedSegmentIds,
        listIds: campaign.listIds,
        segmentIds: campaign.segmentIds,
      }),
    ]);

    const { recipients } = recipientCountResult;
    const fromEmail = campaign.from?.email ?? null;

    const fromDomain =
      fromEmail === null ? null : extractEmailDomain(fromEmail);

    const matchingDomain =
      fromDomain === null
        ? null
        : (domains.find((d) => d.domain.toLowerCase() === fromDomain) ?? null);

    const provider =
      campaign.providerConnectionId === null
        ? null
        : (providers.find((p) => p.id === campaign.providerConnectionId) ??
          null);

    const blockers: string[] = [];
    const warnings: string[] = [];

    if (campaign.status !== "draft") {
      blockers.push(`Campaign status is '${campaign.status}', not 'draft'.`);
    }

    const feedbackCapable = evaluateProviderPreflight(
      provider,
      blockers,
      warnings
    );

    if (fromDomain === null) {
      blockers.push("Sender From email address is required before sending.");
    } else {
      evaluateDomainPreflight(fromDomain, matchingDomain, blockers, warnings);
    }

    yield* evaluateTrackingDomainPreflight(
      orgs,
      deploymentMode.hosted,
      campaign.trackOpens || campaign.trackClicks,
      blockers
    );

    const postalConfigured =
      org.postalAddress !== null && org.postalAddress.trim() !== "";

    if (!postalConfigured) {
      blockers.push("Organization postal address is required before sending.");
    }

    evaluateAudiencePreflight(campaign, recipients, blockers);
    yield* evaluateSegmentReferencesPreflight(campaign, blockers);
    evaluateAbTestPreflight(campaign, recipients, blockers);

    const content = evaluateContentPreflight(campaign, org, warnings);

    return {
      blockers,
      campaign: {
        fromEmail,
        id: campaign.id,
        sampleFirst: campaign.sampleFirst,
        status: campaign.status,
        subject: campaign.subject,
      },
      feedbackCapable,
      gmailClip: {
        clipsInGmail: content.estimatedBytes >= GMAIL_CLIP_LIMIT_BYTES,
        estimatedBytes: content.estimatedBytes,
        limitBytes: GMAIL_CLIP_LIMIT_BYTES,
      },
      liquid: {
        diagnostics: content.liquidDiagnostics,
        valid: content.liquidDiagnostics.length === 0,
      },
      postalAddressConfigured: postalConfigured,
      provider:
        provider === null
          ? null
          : {
              id: provider.id,
              name: provider.name,
              provider: provider.provider,
            },
      ready: blockers.length === 0,
      recipientCount: recipients,
      sendingDomain:
        matchingDomain === null
          ? null
          : {
              domain: matchingDomain.domain,
              id: matchingDomain.id,
              status: matchingDomain.check?.status ?? "unchecked",
            },
      snapshotDigest: computeCampaignApprovalDigest(campaign),
      warnings,
    };
  });

const runDiscoverCapabilities = (caller: AuthenticatedMcpCaller) =>
  Effect.gen(function* discoverWorkspaceCapabilities() {
    const orgs = yield* Organizations;
    const isApiKey = caller.authKind === "api_key";
    const canReadLists = hasAllApiKeyScopes(caller, ["lists:read"]);

    const canReadInfra =
      !isApiKey ||
      hasAnyApiKeyScope(caller, ["campaigns:read", "transactional:read"]);

    const [org, domains, providers, lists, publicUrl] = yield* Effect.all([
      orgs.current,
      canReadInfra ? listSendingDomains : Effect.succeed([]),
      canReadInfra ? listProviderConnections : Effect.succeed([]),
      canReadLists ? listLists : Effect.succeed(null),
      PublicUrl,
    ]);

    return toJsonObject({
      authentication: {
        authKind: caller.authKind,
        clientName: caller.clientName,
        grantedScopes: [...caller.scopes],
        humanApprovalRequiredFor: [
          "campaign_start",
          "campaign_schedule",
          "automation_activate",
        ],
      },
      cliAndRestPointers: {
        cliDocs: `${publicUrl.origin}/docs/guides/cli`,
        openApiUrl: `${publicUrl.origin}/api/openapi.json`,
        restBaseUrl: `${publicUrl.origin}/api/organizations/${org.id}`,
      },
      organization: isApiKey
        ? {
            id: org.id,
            listCount: lists === null ? null : lists.length,
          }
        : {
            id: org.id,
            listCount: lists === null ? null : lists.length,
            name: org.name,
            postalAddressConfigured:
              org.postalAddress !== null && org.postalAddress.trim() !== "",
            recipientLocale: org.recipientLocale,
          },
      providers: providers.map((p) => ({
        defaultForCampaigns: p.defaultForCampaigns,
        defaultForTransactional: p.defaultForTransactional,
        feedbackCapable: isFeedbackCapableConnection(p),
        fromEmail: p.from.email,
        id: p.id,
        name: p.name,
        provider: p.provider,
      })),
      sendingDomains: domains.map((d) => ({
        domain: d.domain,
        id: d.id,
        status: d.check?.status ?? "unchecked",
      })),
      tools: MCP_TOOLS.map((tool) => ({
        availableWithCurrentScopes: isToolAvailableForCaller(caller, tool),
        name: tool.name,
        requiredScope: tool.requiredScope,
      })),
    });
  });

const canReadSunsetPolicy = (caller: AuthenticatedMcpCaller) => {
  if (caller.authKind === "api_key") {
    return (
      hasAllApiKeyScopes(caller, ["contacts:read"]) &&
      (caller.role === undefined || hasRole(caller.role, "admin"))
    );
  }

  return caller.role !== undefined && hasRole(caller.role, "admin");
};

const runInspectWorkspaceHealth = (caller: AuthenticatedMcpCaller) =>
  Effect.gen(function* inspectWorkspaceHealth() {
    const sunsetPoliciesOpt = canReadSunsetPolicy(caller)
      ? yield* Effect.serviceOption(SunsetPolicies)
      : Option.none();

    const [
      domains,
      providers,
      overview,
      scannedCampaigns,
      failedTransactional,
      suppressions,
      sunsetState,
    ] = yield* Effect.all([
      listSendingDomains,
      listProviderConnections,
      getCampaignOverview(),
      collectActiveAndPausedCampaigns,
      listTransactionalMessages({ status: "failed" }),
      listSuppressions({}),
      Option.isSome(sunsetPoliciesOpt)
        ? sunsetPoliciesOpt.value.getState()
        : Effect.succeed(null),
    ]);

    const latestSunsetRun = sunsetState?.recentRuns[0] ?? null;

    return toJsonObject({
      campaigns: {
        active: scannedCampaigns.active,
        overview: {
          deliveredCampaigns: overview.delivered.campaigns,
          deliveredRecipientsSent: overview.delivered.sent,
          deliveredRecipientsTotal: overview.delivered.total,
          drafts: overview.drafts,
          hasActiveCampaign: overview.hasActiveCampaign,
          nextScheduledId: overview.nextScheduled?.id ?? null,
          total: overview.total,
        },
        paused: scannedCampaigns.paused,
      },
      providers: providers.map((p) => ({
        defaultForCampaigns: p.defaultForCampaigns,
        defaultForTransactional: p.defaultForTransactional,
        feedbackCapable: isFeedbackCapableConnection(p),
        id: p.id,
        name: p.name,
        provider: p.provider,
      })),
      recentFailedTransactional: failedTransactional.messages
        .slice(0, 10)
        .map((m) => ({
          createdAt: DateTime.formatIso(m.createdAt),
          failureDetail: m.failureDetail,
          failureReason: m.failureReason,
          id: m.id,
          status: m.status,
          subject: m.subject,
          to: m.to,
        })),
      sendingDomains: domains.map((d) => ({
        dmarcStatus: d.check?.dmarc.status ?? "unchecked",
        domain: d.domain,
        id: d.id,
        spfStatus: d.check?.spf.status ?? "unchecked",
        status: d.check?.status ?? "unchecked",
      })),
      sunsetPolicy:
        sunsetState === null
          ? null
          : {
              action: sunsetState.policy.action,
              enabled: sunsetState.policy.enabled,
              engagementBasis: sunsetState.policy.engagementBasis,
              inactivityDays: sunsetState.policy.inactivityDays,
              lastRunAt:
                sunsetState.policy.lastRunAt === null
                  ? null
                  : DateTime.formatIso(sunsetState.policy.lastRunAt),
              latestRun:
                latestSunsetRun === null
                  ? null
                  : {
                      errorDetail: latestSunsetRun.errorDetail,
                      evaluatedCount: latestSunsetRun.evaluatedCount,
                      finishedAt:
                        latestSunsetRun.finishedAt === null
                          ? null
                          : DateTime.formatIso(latestSunsetRun.finishedAt),
                      id: latestSunsetRun.id,
                      skippedSnoozedCount: latestSunsetRun.skippedSnoozedCount,
                      startedAt: DateTime.formatIso(latestSunsetRun.startedAt),
                      status: latestSunsetRun.status,
                      sunsettedCount: latestSunsetRun.sunsettedCount,
                      warnedCount: latestSunsetRun.warnedCount,
                    },
              minEmailsDelivered: sunsetState.policy.minEmailsDelivered,
              warningDaysBefore: sunsetState.policy.warningDaysBefore,
            },
      suppressions: {
        recentSample: suppressions.suppressions.slice(0, 10).map((s) => ({
          email: s.email,
          erased: s.erased,
          keyedHashPrefix: s.keyedHashPrefix,
          reason: s.reason,
        })),
        total: suppressions.total,
      },
    });
  });

const diagnoseEmailAddress = (
  caller: AuthenticatedMcpCaller,
  email: string,
  findings: string[]
) =>
  Effect.gen(function* diagnoseEmail() {
    const canReadTransactional = hasAllApiKeyScopes(caller, [
      "transactional:read",
    ]);

    const [exactContact, exactSuppression, recentTransactional, now] =
      yield* Effect.all([
        findExactContactByEmail(email),
        findExactSuppressionByEmail(email),
        canReadTransactional
          ? findExactTransactionalByEmail(email)
          : Effect.succeed([]),
        DateTime.now,
      ]);

    if (exactSuppression !== null) {
      findings.push(
        exactSuppression.erased
          ? `Address '${email}' is suppressed via a GDPR-erased keyed-hash record (reason: ${exactSuppression.reason}), blocking delivery.`
          : `Address '${email}' is suppressed (reason: ${exactSuppression.reason}), blocking delivery.`
      );
    }

    if (exactContact !== null && exactContact.optedOutAt !== null) {
      findings.push(
        `Contact '${email}' has an Organization-wide marketing opt-out.`
      );
    }

    const snoozed =
      exactContact !== null && isContactSnoozed(exactContact, now);

    const snoozedUntil =
      exactContact === null || exactContact.snoozedUntil === null
        ? null
        : DateTime.formatIso(exactContact.snoozedUntil);

    if (snoozed && snoozedUntil !== null) {
      findings.push(
        `Contact '${email}' has paused marketing emails (snoozed until ${snoozedUntil}), blocking Campaigns and Automation sends (Transactional messages still send).`
      );
    }

    const diagnosedSubscriptions =
      exactContact === null
        ? []
        : exactContact.subscriptions.map((sub) => {
            const consentExpired =
              sub.status === "subscribed" &&
              isSubscriptionConsentExpired(sub, now);

            return {
              consentExpired,
              consentExpiresAt:
                sub.consentExpiresAt === null
                  ? null
                  : DateTime.formatIso(sub.consentExpiresAt),
              legalBasis: sub.legalBasis,
              listId: sub.listId,
              status: sub.status,
            };
          });

    const expiredSubscriptions = diagnosedSubscriptions.filter(
      (sub) => sub.consentExpired
    );

    if (expiredSubscriptions.length > 0) {
      findings.push(
        `Contact '${email}' has expired implied consent on ${expiredSubscriptions.length} subscribed List(s) (${expiredSubscriptions.map((sub) => sub.listId).join(", ")}), excluding them from marketing sends.`
      );
    }

    if (exactContact === null && exactSuppression === null) {
      findings.push(
        `No Contact or Suppression record found for '${email}' in this Organization.`
      );
    }

    return {
      contact:
        exactContact === null
          ? null
          : {
              email: exactContact.email,
              id: exactContact.id,
              optedOutAt:
                exactContact.optedOutAt === null
                  ? null
                  : DateTime.formatIso(exactContact.optedOutAt),
              snoozed,
              snoozedUntil,
              subscriptions: diagnosedSubscriptions,
            },
      recentTransactional,
      suppression:
        exactSuppression === null
          ? null
          : {
              createdAt:
                exactSuppression.createdAt === null
                  ? null
                  : DateTime.formatIso(exactSuppression.createdAt),
              email: exactSuppression.email,
              erased: exactSuppression.erased,
              id: exactSuppression.id,
              reason: exactSuppression.reason,
            },
    };
  });

const diagnoseTransactionalId = (rawTxId: string, findings: string[]) =>
  Effect.gen(function* diagnoseTx() {
    const parsedTxId = decodeId(TransactionalMessageIdSchema, rawTxId);

    if (Option.isNone(parsedTxId)) {
      return { error: "transactionalMessageId must be a valid trx_… ID." };
    }

    const txOutcome = yield* Effect.result(
      getTransactionalMessage(parsedTxId.value)
    );

    if (txOutcome._tag === "Failure") {
      findings.push(
        `Transactional message '${rawTxId}' not found in this Organization.`
      );

      return { value: null };
    }

    const msg = txOutcome.success;

    if (msg.failureDetail !== null || msg.failureReason !== null) {
      findings.push(
        `Transactional message '${msg.id}' status is '${msg.status}': ${msg.failureDetail ?? msg.failureReason ?? ""}`
      );
    }

    return {
      value: {
        createdAt: DateTime.formatIso(msg.createdAt),
        failureDetail: msg.failureDetail,
        failureReason: msg.failureReason,
        fromEmail: msg.from.email,
        id: msg.id,
        providerMessageId: msg.providerMessageId,
        status: msg.status,
        subject: msg.subject,
        to: msg.to,
      },
    };
  });

const decodeTemplateDraft = Schema.decodeUnknownEffect(TemplateDraft);

const decodeTemplateUpdateDraft =
  Schema.decodeUnknownEffect(TemplateUpdateDraft);

const decodeCampaignDraft = Schema.decodeUnknownEffect(CampaignDraft);

const optionalRawString = (obj: Schema.JsonObject, key: string) => {
  const val = obj[key];

  return Predicate.isString(val) ? val : undefined;
};

const draftValidationDetail = (error: Schema.SchemaError) =>
  Cause.pretty(Cause.fail(error)).split("\n")[0]?.slice(0, 300) ??
  "Invalid draft fields.";

const formatRecentRun = (run: {
  readonly contactEmail: string;
  readonly currentStepId: string | null;
  readonly exitDetail?: string | null | undefined;
  readonly exitReason?: string | null | undefined;
  readonly id: string;
  readonly startedAt: DateTime.Utc;
  readonly status: string;
  readonly wakeAt: DateTime.Utc | null;
}) => ({
  contactEmail: run.contactEmail,
  currentStepId: run.currentStepId,
  exitDetail: run.exitDetail ?? null,
  exitReason: run.exitReason ?? null,
  id: run.id,
  startedAt: DateTime.formatIso(run.startedAt),
  status: run.status,
  wakeAt: run.wakeAt === null ? null : DateTime.formatIso(run.wakeAt),
});

interface MutableCampaignUpdateCandidate {
  abTest: AllCampaignDraftFields["abTest"];
  defaultLocale?: AllCampaignDraftFields["defaultLocale"];
  document: AllCampaignDraftFields["document"];
  excludedListIds: AllCampaignDraftFields["excludedListIds"];
  excludedSegmentIds: AllCampaignDraftFields["excludedSegmentIds"];
  format: AllCampaignDraftFields["format"];
  from: AllCampaignDraftFields["from"];
  html: AllCampaignDraftFields["html"];
  listIds: AllCampaignDraftFields["listIds"];
  localeVariants?: AllCampaignDraftFields["localeVariants"];
  markdown: AllCampaignDraftFields["markdown"];
  preheader: AllCampaignDraftFields["preheader"];
  providerConnectionId: AllCampaignDraftFields["providerConnectionId"];
  replyTo?: AllCampaignDraftFields["replyTo"];
  sampleFirst: AllCampaignDraftFields["sampleFirst"];
  segmentIds: AllCampaignDraftFields["segmentIds"];
  subject: AllCampaignDraftFields["subject"];
  trackClicks: AllCampaignDraftFields["trackClicks"];
  trackOpens: AllCampaignDraftFields["trackOpens"];
  utmConfig: AllCampaignDraftFields["utmConfig"];
  warmupRamp: AllCampaignDraftFields["warmupRamp"];
}

const buildCampaignUpdateCandidate = (
  candidateFields: AllCampaignDraftFields
) => {
  const candidate: MutableCampaignUpdateCandidate = {
    abTest: candidateFields.abTest,
    document: candidateFields.document,
    excludedListIds: candidateFields.excludedListIds,
    excludedSegmentIds: candidateFields.excludedSegmentIds,
    format: candidateFields.format,
    from: candidateFields.from,
    html: candidateFields.html,
    listIds: candidateFields.listIds,
    markdown: candidateFields.markdown,
    preheader: candidateFields.preheader,
    providerConnectionId: candidateFields.providerConnectionId,
    sampleFirst: candidateFields.sampleFirst,
    segmentIds: candidateFields.segmentIds,
    subject: candidateFields.subject,
    trackClicks: candidateFields.trackClicks,
    trackOpens: candidateFields.trackOpens,
    utmConfig: candidateFields.utmConfig,
    warmupRamp: candidateFields.warmupRamp,
  };

  if (candidateFields.defaultLocale !== undefined) {
    candidate.defaultLocale = candidateFields.defaultLocale;
  }

  if (candidateFields.localeVariants !== undefined) {
    candidate.localeVariants = candidateFields.localeVariants;
  }

  if (candidateFields.replyTo !== undefined) {
    candidate.replyTo = candidateFields.replyTo;
  }

  return candidate;
};

type AllTemplateUpdateFields = {
  readonly [K in keyof typeof TemplateUpdateDraft.Type]-?:
    | (typeof TemplateUpdateDraft.Type)[K]
    | undefined;
};

type AllCampaignDraftFields = {
  readonly [K in keyof typeof CampaignDraft.Type]-?:
    | (typeof CampaignDraft.Type)[K]
    | undefined;
};

const diagnoseCampaignId = (
  caller: AuthenticatedMcpCaller,
  rawCampaignId: string,
  findings: string[]
) =>
  Effect.gen(function* diagnoseCmp() {
    const parsedCampaignId = decodeId(CampaignIdSchema, rawCampaignId);

    if (Option.isNone(parsedCampaignId)) {
      return { error: "campaignId must be a valid cmp_… ID." };
    }

    const canReadContacts = hasAllApiKeyScopes(caller, ["contacts:read"]);

    const reportOutcome = yield* Effect.result(
      Effect.all([
        getCampaign(parsedCampaignId.value),
        getCampaignReport(parsedCampaignId.value),
        canReadContacts
          ? Effect.all([
              getCampaignDeliveryIssues(parsedCampaignId.value, {
                type: "failed",
              }),
              getCampaignDeliveryIssues(parsedCampaignId.value, {
                type: "hard-bounce",
              }),
              getCampaignDeliveryIssues(parsedCampaignId.value, {
                type: "soft-bounce",
              }),
              getCampaignDeliveryIssues(parsedCampaignId.value, {
                type: "complaint",
              }),
            ]).pipe(
              Effect.map((pages) => ({
                issues: pages.flatMap((page) => page.issues),
                total: pages.reduce((sum, page) => sum + page.total, 0),
              }))
            )
          : Effect.succeed(null),
      ])
    );

    if (reportOutcome._tag === "Failure") {
      findings.push(
        `Campaign '${rawCampaignId}' not found in this Organization.`
      );

      return { value: null };
    }

    const [campaign, report, issues] = reportOutcome.success;

    if (campaign.pauseReason !== null) {
      findings.push(
        `Campaign '${campaign.id}' was paused (${campaign.pauseReason}).`
      );
    }

    if (issues === null) {
      findings.push(
        `Campaign '${campaign.id}' delivery issue recipient addresses were omitted because this API key lacks contacts:read.`
      );
    } else if (issues.total > 0) {
      findings.push(
        `Campaign '${campaign.id}' has ${issues.total} recorded delivery issue(s).`
      );
    }

    return {
      value: {
        id: campaign.id,
        issuesOmittedReason:
          issues === null
            ? "API key lacks contacts:read scope; recipient delivery issue emails were omitted."
            : null,
        issuesSample:
          issues === null
            ? []
            : issues.issues.slice(0, 10).map((issue) => ({
                email: issue.email,
                reason: issue.reason,
                type: issue.type,
              })),
        issuesTotal: issues === null ? null : issues.total,
        pauseReason: campaign.pauseReason,
        report: {
          complained: report.complained,
          delivered: report.delivered,
          failed: report.failed,
          hardBounced: report.hardBounced,
          sent: report.sent,
          softBounced: report.softBounced,
        },
        status: campaign.status,
        subject: campaign.subject,
      },
    };
  });

const checkDiagnoseDeliveryScopes = (
  caller: AuthenticatedMcpCaller,
  email: string | undefined,
  rawTxId: string | undefined,
  rawCampaignId: string | undefined
) => {
  if (
    email !== undefined &&
    !hasAllApiKeyScopes(caller, ["contacts:read", "suppressions:read"])
  ) {
    return errorToolResult(
      "insufficient_scope",
      "Diagnosing an email address with an API key requires contacts:read and suppressions:read scopes."
    );
  }

  if (
    rawTxId !== undefined &&
    !hasAllApiKeyScopes(caller, ["transactional:read"])
  ) {
    return errorToolResult(
      "insufficient_scope",
      "Diagnosing a transactional message with an API key requires the transactional:read scope."
    );
  }

  if (
    rawCampaignId !== undefined &&
    !hasAnyApiKeyScope(caller, ["campaigns:read"])
  ) {
    return errorToolResult(
      "insufficient_scope",
      "Diagnosing a campaign with an API key requires the campaigns:read scope."
    );
  }

  return null;
};

const loadDiagnoseInfrastructure = (caller: AuthenticatedMcpCaller) =>
  Effect.gen(function* loadInfra() {
    const canReadInfra =
      caller.authKind !== "api_key" ||
      hasAnyApiKeyScope(caller, ["campaigns:read", "transactional:read"]);

    if (!canReadInfra) {
      return {
        domains: [],
        infrastructure: { providers: [], sendingDomains: [] },
      };
    }

    const [domains, providers] = yield* Effect.all([
      listSendingDomains,
      listProviderConnections,
    ]);

    return {
      domains,
      infrastructure: {
        providers: providers.map((p) => ({
          defaultForCampaigns: p.defaultForCampaigns,
          defaultForTransactional: p.defaultForTransactional,
          feedbackCapable: isFeedbackCapableConnection(p),
          id: p.id,
          name: p.name,
          provider: p.provider,
        })),
        sendingDomains: domains.map((d) => ({
          domain: d.domain,
          status: d.check?.status ?? "unchecked",
        })),
      },
    };
  });

const runDiagnoseDelivery = (
  caller: AuthenticatedMcpCaller,
  args: Schema.JsonObject
) =>
  Effect.gen(function* diagnoseDelivery() {
    const email = optionalString(args, "email")?.toLowerCase();
    const rawTxId = optionalString(args, "transactionalMessageId");
    const rawCampaignId = optionalString(args, "campaignId");

    if (
      email === undefined &&
      rawTxId === undefined &&
      rawCampaignId === undefined
    ) {
      return errorToolResult(
        "invalid_arguments",
        "Provide at least one of email, transactionalMessageId, or campaignId."
      );
    }

    const scopeError = checkDiagnoseDeliveryScopes(
      caller,
      email,
      rawTxId,
      rawCampaignId
    );

    if (scopeError !== null) {
      return scopeError;
    }

    const findings: string[] = [];

    const { domains, infrastructure } =
      yield* loadDiagnoseInfrastructure(caller);

    const emailDiag =
      email === undefined
        ? null
        : yield* diagnoseEmailAddress(caller, email, findings);

    let transactionalMessage: Schema.Json = null;

    if (rawTxId !== undefined) {
      const txDiag = yield* diagnoseTransactionalId(rawTxId, findings);

      if ("error" in txDiag) {
        return errorToolResult("invalid_arguments", txDiag.error);
      }

      transactionalMessage = txDiag.value;
    }

    let campaign: Schema.Json = null;

    if (rawCampaignId !== undefined) {
      const cmpDiag = yield* diagnoseCampaignId(
        caller,
        rawCampaignId,
        findings
      );

      if ("error" in cmpDiag) {
        return errorToolResult("invalid_arguments", cmpDiag.error);
      }

      campaign = cmpDiag.value;
    }

    const unreadyDomains = domains.filter((d) => d.check?.status !== "ready");

    if (unreadyDomains.length > 0) {
      findings.push(
        `${unreadyDomains.length} Sending Domain(s) are not in 'ready' state: ${unreadyDomains.map((d) => d.domain).join(", ")}.`
      );
    }

    return okToolResult({
      campaign,
      contact: emailDiag?.contact ?? null,
      findings,
      infrastructure,
      recentTransactional: emailDiag?.recentTransactional ?? [],
      suppression: emailDiag?.suppression ?? null,
      transactionalMessage,
    });
  });

const loadContactEligibility = (contactEmail: string) =>
  Effect.gen(function* checkEligibility() {
    const [exactContact, exactSuppression, now] = yield* Effect.all([
      findExactContactByEmail(contactEmail),
      findExactSuppressionByEmail(contactEmail),
      DateTime.now,
    ]);

    const snoozed =
      exactContact !== null && isContactSnoozed(exactContact, now);

    const snoozedUntil =
      exactContact === null || exactContact.snoozedUntil === null
        ? null
        : DateTime.formatIso(exactContact.snoozedUntil);

    return {
      email: contactEmail,
      exists: exactContact !== null,
      optedOut: exactContact !== null && exactContact.optedOutAt !== null,
      snoozed,
      snoozedUntil,
      suppressed: exactSuppression !== null,
      suppressionReason: exactSuppression?.reason ?? null,
    };
  });

const runInspectAutomation = (
  caller: AuthenticatedMcpCaller,
  args: Schema.JsonObject
) =>
  Effect.gen(function* inspectAutomationRun() {
    if (!hasAnyApiKeyScope(caller, ["automations:read"])) {
      return errorToolResult(
        "insufficient_scope",
        "inspect_automation_run with an API key requires the automations:read scope."
      );
    }

    const rawAutomationId = optionalString(args, "automationId");
    const contactEmail = optionalString(args, "contactEmail")?.toLowerCase();

    if (
      contactEmail !== undefined &&
      !hasAllApiKeyScopes(caller, ["contacts:read", "suppressions:read"])
    ) {
      return errorToolResult(
        "insufficient_scope",
        "Checking contactEmail in inspect_automation_run with an API key requires contacts:read and suppressions:read scopes."
      );
    }

    if (rawAutomationId === undefined) {
      return errorToolResult("invalid_arguments", "automationId is required.");
    }

    const parsedAutomationId = decodeId(AutomationIdSchema, rawAutomationId);

    if (Option.isNone(parsedAutomationId)) {
      return errorToolResult(
        "invalid_arguments",
        "automationId must be a valid aut_… ID."
      );
    }

    const automationOutcome = yield* Effect.result(
      getAutomation(parsedAutomationId.value)
    );

    if (automationOutcome._tag === "Failure") {
      return errorToolResult(
        "not_found",
        `Automation '${rawAutomationId}' was not found in this Organization.`
      );
    }

    const automation = automationOutcome.success;
    const canReadContacts = hasAllApiKeyScopes(caller, ["contacts:read"]);

    const runsPage = canReadContacts
      ? yield* listAutomationRuns(automation.id, {})
      : null;

    let runSteps: Schema.Json = null;
    const rawRunId = optionalString(args, "runId");

    if (rawRunId !== undefined) {
      const parsedRunId = decodeId(AutomationRunIdSchema, rawRunId);

      if (Option.isNone(parsedRunId)) {
        return errorToolResult(
          "invalid_arguments",
          "runId must be a valid aur_… ID."
        );
      }

      const stepsOutcome = yield* Effect.result(
        getAutomationRunSteps(automation.id, parsedRunId.value)
      );

      runSteps =
        stepsOutcome._tag === "Success"
          ? stepsOutcome.success.map((step) => ({
              detail: step.detail,
              executedAt: DateTime.formatIso(step.executedAt),
              status: step.status,
              stepId: step.stepId,
            }))
          : null;
    }

    const contactEligibility: Schema.Json =
      contactEmail === undefined
        ? null
        : yield* loadContactEligibility(contactEmail);

    return okToolResult({
      automation: {
        draftStepCount: automation.draftDefinition.steps.length,
        draftTriggerKind: automation.draftDefinition.trigger.kind,
        hasPublishedVersion: automation.publishedVersion !== null,
        id: automation.id,
        name: automation.name,
        status: automation.status,
      },
      contactEligibility,
      recentRuns:
        runsPage === null
          ? []
          : runsPage.runs.slice(0, 15).map(formatRecentRun),
      runsOmittedReason:
        runsPage === null
          ? "API key lacks contacts:read scope; recent run recipient emails were omitted."
          : null,
      runSteps,
      runsTotal: runsPage === null ? null : runsPage.total,
    });
  });

const updateExistingDraftTemplate = (
  rawTemplateId: string,
  edits: {
    readonly hasHtmlArg: boolean;
    readonly hasNameArg: boolean;
    readonly hasSubjectArg: boolean;
    readonly html: string | undefined;
    readonly name: string | undefined;
    readonly subject: string | undefined;
  }
) =>
  Effect.gen(function* updateDraftTemplate() {
    const parsedId = decodeId(TemplateIdSchema, rawTemplateId);

    if (Option.isNone(parsedId)) {
      return errorToolResult(
        "invalid_arguments",
        "templateId must be a valid tpl_… ID."
      );
    }

    const existingOutcome = yield* Effect.result(getTemplate(parsedId.value));

    if (existingOutcome._tag === "Failure") {
      return errorToolResult(
        "not_found",
        `Template '${rawTemplateId}' not found.`
      );
    }

    const existing = existingOutcome.success;

    if (edits.hasHtmlArg && existing.format !== "html") {
      return errorToolResult(
        "invalid_arguments",
        `Cannot apply 'html' edits to a '${existing.format}' template. Only 'html'-format templates accept raw HTML updates; edit '${existing.format}' source in the Mailquilt dashboard.`
      );
    }

    let resolvedSubject = existing.subject ?? null;

    if (edits.hasSubjectArg) {
      resolvedSubject =
        edits.subject === undefined || edits.subject.trim() === ""
          ? null
          : edits.subject;
    }

    const candidateFields = {
      defaultLocale: existing.defaultLocale,
      document: existing.document,
      expectedRevision: undefined,
      format: existing.format,
      fromStarter: undefined,
      html: edits.hasHtmlArg ? edits.html : existing.html,
      localeVariants:
        existing.localeVariants.length === 0
          ? undefined
          : existing.localeVariants.map((variant) => {
              const entry: TemplateLocaleVariantInputValue = {
                html: variant.html,
                locale: variant.locale,
                preheader: variant.preheader,
                subject: variant.subject,
                text: variant.text,
              };

              if (existing.format === "markdown") {
                return { ...entry, markdown: variant.markdown };
              }

              if (existing.format === "mjml") {
                return { ...entry, mjml: variant.mjml };
              }

              return entry;
            }),
      markdown: existing.markdown,
      mjml: existing.mjml,
      name: edits.hasNameArg ? (edits.name ?? "") : existing.name,
      requiredVariables: existing.requiredVariables,
      subject: resolvedSubject,
      text: existing.text,
    } satisfies AllTemplateUpdateFields;

    const baseTemplateUpdate = {
      defaultLocale: candidateFields.defaultLocale,
      document: candidateFields.document,
      format: candidateFields.format,
      html: candidateFields.html,
      markdown: candidateFields.markdown,
      mjml: candidateFields.mjml,
      name: candidateFields.name,
      requiredVariables: candidateFields.requiredVariables,
      subject: candidateFields.subject,
      text: candidateFields.text,
    };

    const decodedUpdate = yield* Effect.result(
      decodeTemplateUpdateDraft(
        candidateFields.localeVariants === undefined
          ? baseTemplateUpdate
          : {
              ...baseTemplateUpdate,
              localeVariants: candidateFields.localeVariants,
            }
      )
    );

    if (decodedUpdate._tag === "Failure") {
      return errorToolResult(
        "invalid_arguments",
        `Invalid template draft: ${draftValidationDetail(decodedUpdate.failure)}`
      );
    }

    const updatedOutcome = yield* Effect.result(
      updateTemplate(parsedId.value, decodedUpdate.success)
    );

    if (updatedOutcome._tag === "Failure") {
      return errorToolResult(
        updatedOutcome.failure._tag,
        "Failed to update draft template."
      );
    }

    const saved = updatedOutcome.success;

    return okToolResult({
      action: "updated_draft_template",
      id: saved.id,
      name: saved.name,
      revision: saved.revision,
      subject: saved.subject,
    });
  });

const draftTemplateResource = (
  caller: AuthenticatedMcpCaller,
  args: Schema.JsonObject
) =>
  Effect.gen(function* draftTemplate() {
    if (!hasWriteScope(caller, ["templates:write", "campaigns:write"])) {
      return errorToolResult(
        "insufficient_scope",
        "draft_campaign_or_template requires mcp:write (or templates:write / campaigns:write API key scope)."
      );
    }

    const rawTemplateId = optionalString(args, "templateId");
    const hasNameArg = hasExplicitArg(args, "name");
    const hasSubjectArg = hasExplicitArg(args, "subject");
    const hasHtmlArg = hasExplicitArg(args, "html");
    const name = optionalRawString(args, "name");
    const subject = optionalRawString(args, "subject");
    const html = optionalRawString(args, "html");

    if (
      (hasNameArg && name === undefined) ||
      (hasSubjectArg && subject === undefined) ||
      (hasHtmlArg && html === undefined)
    ) {
      return errorToolResult(
        "invalid_arguments",
        "Template 'name', 'subject', and 'html' must be strings when provided."
      );
    }

    if (rawTemplateId !== undefined) {
      return yield* updateExistingDraftTemplate(rawTemplateId, {
        hasHtmlArg,
        hasNameArg,
        hasSubjectArg,
        html,
        name,
        subject,
      });
    }

    if (name === undefined || html === undefined) {
      return errorToolResult(
        "invalid_arguments",
        "Creating a draft template requires 'name' and 'html'."
      );
    }

    const decodedCreate = yield* Effect.result(
      decodeTemplateDraft({
        format: "html",
        html,
        name,
        subject: hasSubjectArg ? (subject ?? null) : null,
      })
    );

    if (decodedCreate._tag === "Failure") {
      return errorToolResult(
        "invalid_arguments",
        `Invalid template draft: ${draftValidationDetail(decodedCreate.failure)}`
      );
    }

    const createdOutcome = yield* Effect.result(
      createTemplate(decodedCreate.success)
    );

    if (createdOutcome._tag === "Failure") {
      return errorToolResult(
        createdOutcome.failure._tag,
        "Failed to create draft template."
      );
    }

    const saved = createdOutcome.success;

    return okToolResult({
      action: "created_draft_template",
      id: saved.id,
      name: saved.name,
      revision: saved.revision,
      subject: saved.subject,
    });
  });

const parseCampaignDraftTargetIds = (args: Schema.JsonObject) => {
  const listIds = parseIdList(
    ListIdSchema,
    optionalStringArray(args, "listIds")
  );

  const excludedListIds = parseIdList(
    ListIdSchema,
    optionalStringArray(args, "excludedListIds")
  );

  const segmentIds = parseIdList(
    SegmentIdSchema,
    optionalStringArray(args, "segmentIds")
  );

  const excludedSegmentIds = parseIdList(
    SegmentIdSchema,
    optionalStringArray(args, "excludedSegmentIds")
  );

  if (
    listIds === null ||
    excludedListIds === null ||
    segmentIds === null ||
    excludedSegmentIds === null
  ) {
    return {
      error: "One or more listIds or segmentIds are invalid TypeIDs.",
      ok: false,
    } as const;
  }

  let providerConnectionId: ProviderConnectionId | undefined;
  const rawProviderId = optionalString(args, "providerConnectionId");

  if (rawProviderId !== undefined) {
    const parsedProvider = decodeId(ProviderConnectionIdSchema, rawProviderId);

    if (Option.isNone(parsedProvider)) {
      return {
        error: "providerConnectionId must be a valid pcn_… ID.",
        ok: false,
      } as const;
    }

    providerConnectionId = parsedProvider.value;
  }

  return {
    excludedListIds,
    excludedSegmentIds,
    listIds,
    ok: true,
    providerConnectionId,
    segmentIds,
  } as const;
};

type ParsedCampaignTargets = Extract<
  ReturnType<typeof parseCampaignDraftTargetIds>,
  { readonly ok: true }
>;

const resolveDraftCampaignHtml = (
  args: Schema.JsonObject,
  existing: Campaign
) => {
  const hasHtmlArg = hasExplicitArg(args, "html");

  if (!hasHtmlArg) {
    return { html: existing.html, ok: true } as const;
  }

  const rawHtml = optionalRawString(args, "html");

  if (rawHtml === undefined) {
    return {
      message: "Campaign 'html' must be a string when provided.",
      ok: false,
    } as const;
  }

  if (existing.format !== "html") {
    return {
      message: `Cannot apply 'html' edits to a '${existing.format}' campaign. Only 'html'-format draft campaigns accept raw HTML updates; edit '${existing.format}' source in the Mailquilt dashboard.`,
      ok: false,
    } as const;
  }

  return { html: rawHtml, ok: true } as const;
};

const resolveOptionalClearedString = (
  args: Schema.JsonObject,
  key: string,
  fallback: string | null
) => {
  if (!hasExplicitArg(args, key)) {
    return fallback;
  }

  const raw = optionalRawString(args, key);

  return raw === undefined || raw.trim() === "" ? null : raw.trim();
};

const resolveUpdatedDraftFrom = (
  args: Schema.JsonObject,
  existing: Campaign
) => {
  const fromEmail =
    optionalString(args, "fromEmail") ?? existing.from?.email ?? null;

  if (fromEmail === null) {
    return null;
  }

  const resolvedFromName = resolveOptionalClearedString(
    args,
    "fromName",
    existing.from?.name ?? null
  );

  return resolvedFromName === null
    ? { email: fromEmail }
    : { email: fromEmail, name: resolvedFromName };
};

const updateExistingDraftCampaign = (
  rawCampaignId: string,
  parsedTargets: ParsedCampaignTargets,
  args: Schema.JsonObject
) =>
  Effect.gen(function* updateDraftCampaign() {
    const parsedId = decodeId(CampaignIdSchema, rawCampaignId);

    if (Option.isNone(parsedId)) {
      return errorToolResult(
        "invalid_arguments",
        "campaignId must be a valid cmp_… ID."
      );
    }

    const existingOutcome = yield* Effect.result(getCampaign(parsedId.value));

    if (existingOutcome._tag === "Failure") {
      return errorToolResult(
        "not_found",
        `Campaign '${rawCampaignId}' not found.`
      );
    }

    const existing = existingOutcome.success;

    if (existing.status !== "draft") {
      return errorToolResult(
        "campaign_not_draft",
        `Campaign '${existing.id}' is '${existing.status}' and cannot be edited.`
      );
    }

    const htmlUpdate = resolveDraftCampaignHtml(args, existing);

    if (!htmlUpdate.ok) {
      return errorToolResult("invalid_arguments", htmlUpdate.message);
    }

    const resolvedFrom = resolveUpdatedDraftFrom(args, existing);

    const resolvedPreheader = resolveOptionalClearedString(
      args,
      "preheader",
      existing.preheader
    );

    const resolvedSubject =
      optionalRawString(args, "subject") ?? existing.subject;

    const syncedAbTest =
      existing.abTest === null
        ? null
        : {
            ...existing.abTest,
            variants: existing.abTest.variants.map((variant) => {
              if (variant.id !== "A") {
                return variant;
              }

              if (existing.abTest?.axis === "content") {
                return {
                  ...variant,
                  html:
                    existing.format === "html" ? htmlUpdate.html : variant.html,
                  preheader: resolvedPreheader,
                  subject: resolvedSubject,
                };
              }

              return {
                ...variant,
                preheader: resolvedPreheader,
                subject: resolvedSubject,
              };
            }),
          };

    const candidateFields = {
      abTest: syncedAbTest,
      defaultLocale: existing.defaultLocale,
      document: existing.document,
      excludedListIds:
        parsedTargets.excludedListIds ?? existing.excludedListIds,
      excludedSegmentIds:
        parsedTargets.excludedSegmentIds ?? existing.excludedSegmentIds,
      format: existing.format,
      from: resolvedFrom,
      html: htmlUpdate.html,
      listIds: parsedTargets.listIds ?? existing.listIds,
      localeVariants:
        existing.localeVariants.length === 0
          ? undefined
          : existing.localeVariants.map((variant) => {
              const entry: CampaignLocaleVariantInputValue = {
                html: variant.html,
                locale: variant.locale,
                preheader: variant.preheader,
                subject: variant.subject,
              };

              if (existing.format === "markdown") {
                return { ...entry, markdown: variant.markdown };
              }

              return entry;
            }),
      markdown: existing.markdown,
      preheader: resolvedPreheader,
      providerConnectionId:
        parsedTargets.providerConnectionId ?? existing.providerConnectionId,
      replyTo: existing.replyTo ?? undefined,
      sampleFirst: optionalBoolean(args, "sampleFirst") ?? existing.sampleFirst,
      segmentIds: parsedTargets.segmentIds ?? existing.segmentIds,
      subject: resolvedSubject,
      trackClicks: existing.trackClicks,
      trackOpens: existing.trackOpens,
      utmConfig: existing.utmConfig,
      warmupRamp: existing.warmupRamp,
    } satisfies AllCampaignDraftFields;

    const decodedDraft = yield* Effect.result(
      decodeCampaignDraft(buildCampaignUpdateCandidate(candidateFields))
    );

    if (decodedDraft._tag === "Failure") {
      return errorToolResult(
        "invalid_arguments",
        `Invalid campaign draft: ${draftValidationDetail(decodedDraft.failure)}`
      );
    }

    const updatedOutcome = yield* Effect.result(
      updateCampaign(parsedId.value, decodedDraft.success)
    );

    if (updatedOutcome._tag === "Failure") {
      return errorToolResult(
        updatedOutcome.failure._tag,
        "Failed to update draft campaign."
      );
    }

    const saved = updatedOutcome.success;

    return okToolResult({
      action: "updated_draft_campaign",
      id: saved.id,
      status: saved.status,
      subject: saved.subject,
    });
  });

const createNewDraftCampaign = (
  parsedTargets: ParsedCampaignTargets,
  args: Schema.JsonObject
) =>
  Effect.gen(function* createDraftCampaign() {
    const subject = optionalRawString(args, "subject");
    const html = optionalRawString(args, "html");
    const fromEmail = optionalString(args, "fromEmail");
    const fromName = optionalString(args, "fromName");

    const hasAudience =
      (parsedTargets.listIds?.length ?? 0) > 0 ||
      (parsedTargets.segmentIds?.length ?? 0) > 0;

    if (
      subject === undefined ||
      html === undefined ||
      fromEmail === undefined ||
      !hasAudience
    ) {
      return errorToolResult(
        "invalid_arguments",
        "Creating a draft campaign requires subject, html, fromEmail, and at least one listId or segmentId."
      );
    }

    const decodedDraft = yield* Effect.result(
      decodeCampaignDraft({
        excludedListIds: parsedTargets.excludedListIds ?? [],
        excludedSegmentIds: parsedTargets.excludedSegmentIds ?? [],
        from:
          fromName === undefined
            ? { email: fromEmail }
            : { email: fromEmail, name: fromName },
        html,
        listIds: parsedTargets.listIds ?? [],
        preheader: optionalString(args, "preheader") ?? null,
        providerConnectionId: parsedTargets.providerConnectionId ?? null,
        sampleFirst: optionalBoolean(args, "sampleFirst") ?? false,
        segmentIds: parsedTargets.segmentIds ?? [],
        subject,
      })
    );

    if (decodedDraft._tag === "Failure") {
      return errorToolResult(
        "invalid_arguments",
        `Invalid campaign draft: ${draftValidationDetail(decodedDraft.failure)}`
      );
    }

    const createdOutcome = yield* Effect.result(
      createCampaign(decodedDraft.success)
    );

    if (createdOutcome._tag === "Failure") {
      return errorToolResult(
        createdOutcome.failure._tag,
        "Failed to create draft campaign."
      );
    }

    const saved = createdOutcome.success;

    return okToolResult({
      action: "created_draft_campaign",
      id: saved.id,
      status: saved.status,
      subject: saved.subject,
    });
  });

const draftCampaignResource = (
  caller: AuthenticatedMcpCaller,
  args: Schema.JsonObject
) => {
  if (!hasWriteScope(caller, ["campaigns:write"])) {
    return Effect.succeed(
      errorToolResult(
        "insufficient_scope",
        "draft_campaign_or_template for campaigns requires mcp:write (or campaigns:write API key scope)."
      )
    );
  }

  const parsedTargets = parseCampaignDraftTargetIds(args);

  if (!parsedTargets.ok) {
    return Effect.succeed(
      errorToolResult("invalid_arguments", parsedTargets.error)
    );
  }

  const rawCampaignId = optionalString(args, "campaignId");

  return rawCampaignId === undefined
    ? createNewDraftCampaign(parsedTargets, args)
    : updateExistingDraftCampaign(rawCampaignId, parsedTargets, args);
};

const runDraftCampaignOrTemplate = (
  caller: AuthenticatedMcpCaller,
  args: Schema.JsonObject
) => {
  const resourceType = optionalString(args, "resourceType");

  if (resourceType !== "template" && resourceType !== "campaign") {
    return Effect.succeed(
      errorToolResult(
        "invalid_arguments",
        "resourceType must be 'template' or 'campaign'."
      )
    );
  }

  if (caller.suspended) {
    return Effect.succeed(
      errorToolResult(
        "organization_suspended",
        "This Organization is currently suspended."
      )
    );
  }

  if (caller.billingReadOnly) {
    return Effect.succeed(
      errorToolResult(
        "billing_read_only",
        "This Organization is currently read-only due to billing status."
      )
    );
  }

  return resourceType === "template"
    ? draftTemplateResource(caller, args)
    : draftCampaignResource(caller, args);
};

const parseCampaignScheduleApprovalArgs = (args: Schema.JsonObject) => {
  const hasSendAtArg = hasExplicitArg(args, "sendAt");
  const hasTimeZoneArg = hasExplicitArg(args, "timeZone");
  const rawSendAt = optionalString(args, "sendAt");
  const explicitTimeZone = optionalString(args, "timeZone");

  if (hasSendAtArg && rawSendAt === undefined) {
    return {
      error: "sendAt must be a valid ISO-8601 UTC timestamp.",
      ok: false,
    } as const;
  }

  if (!hasSendAtArg && hasTimeZoneArg) {
    return {
      error: "timeZone requires sendAt to schedule a campaign.",
      ok: false,
    } as const;
  }

  if (hasTimeZoneArg && explicitTimeZone === undefined) {
    return {
      error:
        "timeZone must be a valid IANA time zone (for example UTC or America/New_York).",
      ok: false,
    } as const;
  }

  return {
    ok: true,
    rawSendAt,
    rawTimeZone: explicitTimeZone ?? "UTC",
  } as const;
};

const runRequestCampaignStartApproval = (
  caller: AuthenticatedMcpCaller,
  args: Schema.JsonObject
) =>
  Effect.gen(function* requestCampaignApproval() {
    if (!hasWriteScope(caller, ["campaigns:write"])) {
      return errorToolResult(
        "insufficient_scope",
        "request_campaign_start_approval requires mcp:write (or campaigns:write API key scope)."
      );
    }

    if (caller.suspended) {
      return errorToolResult(
        "organization_suspended",
        "This Organization is currently suspended."
      );
    }

    if (caller.billingReadOnly) {
      return errorToolResult(
        "billing_read_only",
        "This Organization is currently read-only due to billing status."
      );
    }

    const rawCampaignId = optionalString(args, "campaignId");

    if (rawCampaignId === undefined) {
      return errorToolResult("invalid_arguments", "campaignId is required.");
    }

    const parsedId = decodeId(CampaignIdSchema, rawCampaignId);

    if (Option.isNone(parsedId)) {
      return errorToolResult(
        "invalid_arguments",
        "campaignId must be a valid cmp_… ID."
      );
    }

    const preflightOutcome = yield* Effect.result(
      buildCampaignPreflightReport(parsedId.value)
    );

    if (preflightOutcome._tag === "Failure") {
      return errorToolResult(
        "not_found",
        `Campaign '${rawCampaignId}' not found in this Organization.`
      );
    }

    const preflight = preflightOutcome.success;

    if (!preflight.ready) {
      return errorToolResult(
        "preflight_failed",
        `Campaign failed preflight and cannot request approval: ${preflight.blockers.join(" ")}`,
        { preflight }
      );
    }

    const preflightFromEmail = preflight.campaign.fromEmail;

    if (preflightFromEmail === null) {
      return errorToolResult(
        "preflight_blocked",
        "Sender From email address is required before sending.",
        { preflight }
      );
    }

    const parsedSchedule = parseCampaignScheduleApprovalArgs(args);

    if (!parsedSchedule.ok) {
      return errorToolResult("invalid_arguments", parsedSchedule.error);
    }

    const { rawSendAt, rawTimeZone } = parsedSchedule;
    const now = yield* DateTime.now;
    let payload: McpApprovalPayload;
    let actionType: "campaign_start" | "campaign_schedule";

    const summaryText =
      preflight.warnings.length === 0
        ? `Ready: ${preflight.recipientCount} recipients, DKIM/DMARC ready, ${(preflight.gmailClip.estimatedBytes / 1024).toFixed(1)} KiB.`
        : `Ready with ${preflight.warnings.length} note(s): ${preflight.recipientCount} recipients. ${preflight.warnings[0] ?? ""}`;

    if (rawSendAt === undefined) {
      actionType = "campaign_start";
      payload = {
        campaignName: preflight.campaign.subject,
        fromEmail: preflightFromEmail,
        kind: "campaign_start",
        preflightSummary: summaryText.slice(0, 400),
        recipientCount: preflight.recipientCount,
        snapshotDigest: preflight.snapshotDigest,
        subject: preflight.campaign.subject,
      };
    } else {
      const parsedDate = DateTime.make(rawSendAt);

      if (Option.isNone(parsedDate)) {
        return errorToolResult(
          "invalid_arguments",
          "sendAt must be a valid ISO-8601 UTC timestamp."
        );
      }

      if (Option.isNone(DateTime.zoneMakeNamed(rawTimeZone))) {
        return errorToolResult(
          "invalid_arguments",
          "timeZone must be a valid IANA time zone (for example UTC or America/New_York)."
        );
      }

      if (!DateTime.isGreaterThan(parsedDate.value, now)) {
        return errorToolResult(
          "schedule_in_past",
          "sendAt must be a valid future timestamp."
        );
      }

      actionType = "campaign_schedule";
      payload = {
        campaignName: preflight.campaign.subject,
        fromEmail: preflightFromEmail,
        kind: "campaign_schedule",
        preflightSummary: summaryText.slice(0, 400),
        recipientCount: preflight.recipientCount,
        sendAt: parsedDate.value,
        snapshotDigest: preflight.snapshotDigest,
        subject: preflight.campaign.subject,
        timeZone: rawTimeZone,
      };
    }

    const approvals = yield* McpApprovals;
    const publicUrl = yield* PublicUrl;
    const expiresAt = DateTime.add(now, { hours: MCP_APPROVAL_TTL_HOURS });

    const created = yield* approvals.create({
      actionType,
      clientId: caller.clientId,
      clientName: caller.clientName,
      expiresAt,
      payload,
      requestedByUserId: caller.userId,
      targetId: parsedId.value,
    });

    return okToolResult({
      actionType: created.actionType,
      approvalId: created.id,
      approvalUrl: buildApprovalUrl(publicUrl.origin, created.id),
      expiresAt: DateTime.formatIso(created.expiresAt),
      message:
        "Bulk campaigns cannot be started directly via MCP. Ask a human owner or admin to review and approve this request in the Mailquilt dashboard.",
      preflight,
      status: created.status,
    });
  });

const evaluateAutomationSendStepPreflight = (
  automation: Effect.Success<ReturnType<typeof getAutomation>>
) =>
  Effect.gen(function* checkAutomationSendSteps() {
    const sendSteps = automation.draftDefinition.steps.filter(
      (step) => step.kind === "send"
    );

    const blockers: string[] = [];
    const warnings: string[] = [];

    if (sendSteps.length === 0) {
      return { blockers, warnings };
    }

    const orgs = yield* Organizations;
    const deploymentMode = yield* DeploymentMode;

    const [org, domains, providers] = yield* Effect.all([
      orgs.current,
      listSendingDomains,
      listProviderConnections,
    ]);

    if (org.postalAddress === null || org.postalAddress.trim() === "") {
      blockers.push(
        "Organization postal address is required before publishing send steps."
      );
    }

    const anyTracking = sendSteps.some(
      (step) => step.trackOpens || step.trackClicks
    );

    yield* evaluateTrackingDomainPreflight(
      orgs,
      deploymentMode.hosted,
      anyTracking,
      blockers
    );

    const checkedDomains = new Set<string>();
    const providerIds = new Set(providers.map((p) => p.id));
    const hasDefaultProvider = providers.some((p) => p.defaultForCampaigns);

    for (const step of sendSteps) {
      if (step.fromEmail === null) {
        blockers.push(
          `Send step "${step.id}" has no sender address configured.`
        );
      } else {
        const domain = extractEmailDomain(step.fromEmail);

        if (!checkedDomains.has(domain)) {
          checkedDomains.add(domain);

          const matchingDomain =
            domains.find((d) => d.domain.toLowerCase() === domain) ?? null;

          evaluateDomainPreflight(domain, matchingDomain, blockers, warnings);
        }
      }

      const effectiveProviderId =
        step.providerConnectionId ?? automation.providerConnectionId;

      if (effectiveProviderId === null) {
        if (!hasDefaultProvider) {
          blockers.push(
            `Send step '${step.id}' has no Provider Connection and no default sending Provider Connection is configured.`
          );
        }
      } else if (!providerIds.has(effectiveProviderId)) {
        blockers.push(
          `Send step '${step.id}' references a missing Provider Connection ('${effectiveProviderId}').`
        );
      }
    }

    return { blockers, warnings };
  });

const runRequestAutomationActivationApproval = (
  caller: AuthenticatedMcpCaller,
  args: Schema.JsonObject
) =>
  Effect.gen(function* requestAutomationApproval() {
    if (!hasWriteScope(caller, ["automations:write"])) {
      return errorToolResult(
        "insufficient_scope",
        "request_automation_activation_approval requires mcp:write (or automations:write API key scope)."
      );
    }

    if (caller.suspended) {
      return errorToolResult(
        "organization_suspended",
        "This Organization is currently suspended."
      );
    }

    if (caller.billingReadOnly) {
      return errorToolResult(
        "billing_read_only",
        "This Organization is currently read-only due to billing status."
      );
    }

    const rawAutomationId = optionalString(args, "automationId");

    if (rawAutomationId === undefined) {
      return errorToolResult("invalid_arguments", "automationId is required.");
    }

    const parsedId = decodeId(AutomationIdSchema, rawAutomationId);

    if (Option.isNone(parsedId)) {
      return errorToolResult(
        "invalid_arguments",
        "automationId must be a valid aut_… ID."
      );
    }

    const automationOutcome = yield* Effect.result(
      getAutomation(parsedId.value)
    );

    if (automationOutcome._tag === "Failure") {
      return errorToolResult(
        "not_found",
        `Automation '${rawAutomationId}' not found in this Organization.`
      );
    }

    const automation = automationOutcome.success;

    if (automation.status === "archived") {
      return errorToolResult(
        "automation_archived",
        "Archived automations cannot be activated."
      );
    }

    if (automation.status === "paused") {
      return errorToolResult(
        "automation_paused",
        "Paused automations cannot be activated via an activation approval request. Resume the automation instead."
      );
    }

    if (automation.draftDefinition.steps.length === 0) {
      return errorToolResult(
        "automation_invalid",
        "Automation must contain at least one step before requesting activation."
      );
    }

    const validation = validateAutomationDefinition(
      automation.draftDefinition,
      { requireSteps: true }
    );

    if (!validation.ok) {
      return errorToolResult("automation_invalid", validation.message);
    }

    const unresolvedReference = findUnresolvedAutomationReference(
      automation.draftDefinition
    );

    const { blockers, warnings } =
      yield* evaluateAutomationSendStepPreflight(automation);

    const allBlockers =
      unresolvedReference === null
        ? blockers
        : [unresolvedReference, ...blockers];

    if (allBlockers.length > 0) {
      return errorToolResult(
        "automation_invalid",
        `Automation failed publish preflight and cannot request activation: ${allBlockers.join(" ")}`,
        { blockers: allBlockers, warnings }
      );
    }

    const approvals = yield* McpApprovals;
    const publicUrl = yield* PublicUrl;
    const now = yield* DateTime.now;
    const expiresAt = DateTime.add(now, { hours: MCP_APPROVAL_TTL_HOURS });
    const triggerSummary = `Trigger: ${automation.draftDefinition.trigger.kind}`;

    const created = yield* approvals.create({
      actionType: "automation_activate",
      clientId: caller.clientId,
      clientName: caller.clientName,
      expiresAt,
      payload: {
        automationName: automation.name,
        kind: "automation_activate",
        preflightSummary: `Draft validated with ${automation.draftDefinition.steps.length} step(s).`,
        snapshotDigest: computeAutomationApprovalDigest(automation),
        stepCount: automation.draftDefinition.steps.length,
        triggerSummary,
      },
      requestedByUserId: caller.userId,
      targetId: parsedId.value,
    });

    return okToolResult({
      actionType: created.actionType,
      approvalId: created.id,
      approvalUrl: buildApprovalUrl(publicUrl.origin, created.id),
      expiresAt: DateTime.formatIso(created.expiresAt),
      message:
        "Live automations cannot be activated directly via MCP. Ask a human owner or admin to review and approve this request in the Mailquilt dashboard.",
      status: created.status,
    });
  });

const runGetApprovalStatus = (
  caller: AuthenticatedMcpCaller,
  args: Schema.JsonObject
) =>
  Effect.gen(function* getApprovalStatus() {
    if (
      !hasAnyApiKeyScope(caller, [
        "campaigns:read",
        "campaigns:write",
        "automations:read",
        "automations:write",
      ])
    ) {
      return errorToolResult(
        "insufficient_scope",
        "get_approval_status with an API key requires campaigns:read/write or automations:read/write scope."
      );
    }

    const rawApprovalId = optionalString(args, "approvalId");

    if (rawApprovalId === undefined) {
      return errorToolResult("invalid_arguments", "approvalId is required.");
    }

    const parsedId = decodeId(McpApprovalRequestIdSchema, rawApprovalId);

    if (Option.isNone(parsedId)) {
      return errorToolResult(
        "invalid_arguments",
        "approvalId must be a valid mpa_… ID."
      );
    }

    const approvals = yield* McpApprovals;
    const publicUrl = yield* PublicUrl;
    const now = yield* DateTime.now;
    const outcome = yield* Effect.result(approvals.get(parsedId.value, now));

    if (outcome._tag === "Failure") {
      return errorToolResult(
        "not_found",
        `Approval request '${rawApprovalId}' not found in this Organization.`
      );
    }

    const approval = outcome.success;

    const requiredForTarget: readonly ApiKeyScope[] =
      approval.actionType === "automation_activate"
        ? ["automations:read", "automations:write"]
        : ["campaigns:read", "campaigns:write"];

    if (!hasAnyApiKeyScope(caller, requiredForTarget)) {
      return errorToolResult(
        "insufficient_scope",
        `API key lacks required scope to inspect this ${approval.actionType} approval request.`
      );
    }

    return okToolResult({
      actionType: approval.actionType,
      approvalId: approval.id,
      approvalUrl: buildApprovalUrl(publicUrl.origin, approval.id),
      clientName: approval.clientName,
      createdAt: DateTime.formatIso(approval.createdAt),
      decidedAt:
        approval.decidedAt === null
          ? null
          : DateTime.formatIso(approval.decidedAt),
      decisionNote: approval.decisionNote,
      expiresAt: DateTime.formatIso(approval.expiresAt),
      status: approval.status,
      targetId: approval.targetId,
    });
  });

const runPreflightCampaign = (
  caller: AuthenticatedMcpCaller,
  args: Schema.JsonObject
) =>
  Effect.gen(function* preflightCampaignTool() {
    if (!hasAnyApiKeyScope(caller, ["campaigns:read"])) {
      return errorToolResult(
        "insufficient_scope",
        "preflight_campaign with an API key requires the campaigns:read scope."
      );
    }

    const rawCampaignId = optionalString(args, "campaignId");

    if (rawCampaignId === undefined) {
      return errorToolResult("invalid_arguments", "campaignId is required.");
    }

    const parsed = decodeId(CampaignIdSchema, rawCampaignId);

    if (Option.isNone(parsed)) {
      return errorToolResult(
        "invalid_arguments",
        "campaignId must be a valid cmp_… ID."
      );
    }

    const outcome = yield* Effect.result(
      buildCampaignPreflightReport(parsed.value)
    );

    if (outcome._tag === "Failure") {
      return errorToolResult(
        "not_found",
        `Campaign '${rawCampaignId}' not found in this Organization.`
      );
    }

    return okToolResult(outcome.success);
  });

/**
 * Executes a named MCP composite tool inside the authenticated caller's
 * Organization, enforcing `mcp:read` vs `mcp:write` scopes and tenant scoping.
 */
export const callMcpTool = (
  caller: AuthenticatedMcpCaller,
  name: string,
  rawArguments?: Schema.Json
) => {
  const args = Option.getOrElse(decodeJsonObject(rawArguments), () => ({}));

  return Effect.gen(function* executeMcpTool() {
    if (!caller.scopes.includes("mcp:read")) {
      return errorToolResult(
        "insufficient_scope",
        "Token does not grant mcp:read."
      );
    }

    switch (name) {
      case "discover_capabilities": {
        return okToolResult(yield* runDiscoverCapabilities(caller));
      }

      case "diagnose_delivery": {
        return yield* runDiagnoseDelivery(caller, args);
      }

      case "preflight_campaign": {
        return yield* runPreflightCampaign(caller, args);
      }

      case "inspect_automation_run": {
        return yield* runInspectAutomation(caller, args);
      }

      case "inspect_workspace_health": {
        if (
          !hasAllApiKeyScopes(caller, [
            "campaigns:read",
            "transactional:read",
            "suppressions:read",
          ])
        ) {
          return errorToolResult(
            "insufficient_scope",
            "inspect_workspace_health with an API key requires campaigns:read, transactional:read, and suppressions:read scopes."
          );
        }

        return okToolResult(yield* runInspectWorkspaceHealth(caller));
      }

      case "draft_campaign_or_template": {
        return yield* runDraftCampaignOrTemplate(caller, args);
      }

      case "request_campaign_start_approval": {
        return yield* runRequestCampaignStartApproval(caller, args);
      }

      case "request_automation_activation_approval": {
        return yield* runRequestAutomationActivationApproval(caller, args);
      }

      case "get_approval_status": {
        return yield* runGetApprovalStatus(caller, args);
      }

      default: {
        return errorToolResult("unknown_tool", `Unknown MCP tool '${name}'.`);
      }
    }
  }).pipe(
    Effect.provideService(CurrentOrganization, {
      billingReadOnly: caller.billingReadOnly,
      id: caller.organizationId,
      suspended: caller.suspended,
    }),
    Effect.provideService(CurrentMembership, {
      actor: "api",
      role: caller.authKind === "oauth" ? (caller.role ?? "member") : "member",
    })
  );
};

/** Reads one MCP resource URI inside the authenticated caller's Organization. */
export const readMcpResource = (caller: AuthenticatedMcpCaller, uri: string) =>
  Effect.gen(function* executeMcpResourceRead() {
    if (!caller.scopes.includes("mcp:read")) {
      return Option.none<{
        readonly mimeType: string;
        readonly text: string;
        readonly uri: string;
      }>();
    }

    if (uri === "mailquilt://workspace/capabilities") {
      const data = yield* runDiscoverCapabilities(caller);

      return Option.some({
        mimeType: "application/json",
        text: JSON.stringify(data, null, 2),
        uri,
      });
    }

    if (uri === "mailquilt://workspace/health") {
      if (
        !hasAllApiKeyScopes(caller, [
          "campaigns:read",
          "transactional:read",
          "suppressions:read",
        ])
      ) {
        return Option.none<{
          readonly mimeType: string;
          readonly text: string;
          readonly uri: string;
        }>();
      }

      const data = yield* runInspectWorkspaceHealth(caller);

      return Option.some({
        mimeType: "application/json",
        text: JSON.stringify(data, null, 2),
        uri,
      });
    }

    return Option.none();
  }).pipe(
    Effect.provideService(CurrentOrganization, {
      billingReadOnly: caller.billingReadOnly,
      id: caller.organizationId,
      suspended: caller.suspended,
    }),
    Effect.provideService(CurrentMembership, {
      actor: "api",
      role: caller.authKind === "oauth" ? (caller.role ?? "member") : "member",
    })
  );

/** Returns the tool descriptors for `tools/list`. */
export const listMcpTools = () =>
  MCP_TOOLS.map((tool) => ({
    annotations: tool.annotations,
    description: tool.description,
    inputSchema: tool.inputSchema,
    name: tool.name,
  }));

/** Lists all MCP resources for `resources/list`. */
export const listMcpResources = () => [...MCP_RESOURCES];
