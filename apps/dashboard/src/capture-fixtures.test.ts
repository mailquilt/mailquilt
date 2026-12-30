import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  AiWritingIntegrationStatus,
  Automation,
  AutomationRunPage,
  AutomationStepCount,
  AutomationSummary,
  BillingAccountOrganizationsHealth,
  Campaign,
  CampaignOverview,
  CampaignPage,
  CampaignReport,
  ContactField,
  ContactImportPage,
  ContactPage,
  ContactTimelinePage,
  ContentBlock,
  FailedJobsResponse,
  GrowthAnalytics,
  Health,
  IncomingWebhook,
  IncomingWebhookDelivery,
  IncomingWebhookSample,
  InstanceStatus,
  List,
  McpApprovalRequest,
  McpOAuthAuthorizePreview,
  McpOAuthGrant,
  Organization,
  OrganizationBilling,
  OrganizationTransfer,
  OrganizationTransferPreview,
  OutboundWebhook,
  OutboundWebhookDeliveryPage,
  ProofingStatus,
  ProviderConnectionSchema,
  ProviderWebhookDeliveryPage,
  SecurityEventPage,
  Segment,
  SegmentContactPage,
  SendingDomain,
  SidebarCounts,
  SignupForm,
  SuppressionPage,
  Tag,
  Template,
  TemplatePage,
  TemplateVersionPage,
  TransactionalAnalytics,
  TransactionalMessagePage,
  UpdateCheck,
} from "@repo/domain";
import { Predicate, Schema } from "effect";
import { describe, expect, it } from "vitest";

const CAPTURE_BUILT_PATH = path.resolve(
  import.meta.dirname,
  "../../../.agents/skills/dashboard-screens/scripts/capture-built.mjs"
);

const CaptureFixturesSchema = Schema.Struct({
  aiWriting: AiWritingIntegrationStatus,
  automation: Automation,
  automationRuns: AutomationRunPage,
  automationStepCounts: Schema.Array(AutomationStepCount),
  automations: Schema.Array(AutomationSummary),
  billing: OrganizationBilling,
  billingOrganizationsHealth: BillingAccountOrganizationsHealth,
  campaign: Campaign,
  campaignOverview: CampaignOverview,
  campaignProofing: ProofingStatus,
  campaignReport: CampaignReport,
  campaigns: CampaignPage,
  contactFields: Schema.Array(ContactField),
  contactImports: ContactImportPage,
  contactTimeline: ContactTimelinePage,
  contacts: ContactPage,
  contentBlocks: Schema.Array(ContentBlock),
  failedJobs: FailedJobsResponse,
  growthAnalytics: GrowthAnalytics,
  health: Health,
  incomingWebhookDeliveries: Schema.Array(IncomingWebhookDelivery),
  incomingWebhookSamples: Schema.Array(IncomingWebhookSample),
  incomingWebhooks: Schema.Array(IncomingWebhook),
  instance: InstanceStatus,
  instanceUpdate: UpdateCheck,
  lists: Schema.Array(List),
  mcpApprovals: Schema.Array(McpApprovalRequest),
  mcpAuthorizePreview: McpOAuthAuthorizePreview,
  mcpGrants: Schema.Array(McpOAuthGrant),
  organizationTransfer: OrganizationTransfer,
  organizationTransferPreview: OrganizationTransferPreview,
  organizations: Schema.Array(Organization),
  outboundWebhookDeliveries: OutboundWebhookDeliveryPage,
  outboundWebhooks: Schema.Array(OutboundWebhook),
  providerConnections: Schema.Array(ProviderConnectionSchema),
  providerWebhookDeliveries: ProviderWebhookDeliveryPage,
  securityEvents: SecurityEventPage,
  segmentPreview: SegmentContactPage,
  segments: Schema.Array(Segment),
  sendingDomains: Schema.Array(SendingDomain),
  sidebarCounts: SidebarCounts,
  signupForm: SignupForm,
  suppressions: SuppressionPage,
  tags: Schema.Array(Tag),
  template: Template,
  templateProofing: ProofingStatus,
  templateVersions: TemplateVersionPage,
  templates: TemplatePage,
  transactional: TransactionalMessagePage,
  transactionalAnalytics: TransactionalAnalytics,
});

const loadCaptureBuiltModule = async () => {
  const mod: unknown = await import(pathToFileURL(CAPTURE_BUILT_PATH).href);

  if (
    !(
      Predicate.isObject(mod) &&
      "DEFAULT_CAPTURE_FIXTURES" in mod &&
      "createDefaultCaptureFixtures" in mod
    )
  ) {
    throw new Error(
      "capture-built.mjs must export DEFAULT_CAPTURE_FIXTURES and createDefaultCaptureFixtures"
    );
  }

  const { createDefaultCaptureFixtures, DEFAULT_CAPTURE_FIXTURES } = mod;

  if (!Predicate.isFunction(createDefaultCaptureFixtures)) {
    throw new TypeError(
      "capture-built.mjs must export createDefaultCaptureFixtures as a function"
    );
  }

  return {
    createDefaultCaptureFixtures: (options?: { readonly hosted?: boolean }) =>
      createDefaultCaptureFixtures(options),
    defaultFixtures: DEFAULT_CAPTURE_FIXTURES,
  };
};

const CaptureFixturesJsonCodec = Schema.toCodecJson(CaptureFixturesSchema);

describe("capture-built.mjs default fixtures", () => {
  it("decode hosted default fixtures against @repo/domain schemas", async () => {
    const { defaultFixtures } = await loadCaptureBuiltModule();

    const decoded = Schema.decodeUnknownSync(CaptureFixturesJsonCodec)(
      defaultFixtures
    );

    expect({
      automationGoalConditions:
        decoded.automation.draftDefinition.goal?.conditions.length ?? 0,
      automationGoalMetRuns: decoded.automationRuns.runs.filter(
        (run) => run.exitReason === "goal_met"
      ).length,
      automationSteps: decoded.automation.draftDefinition.steps.length,
      breakdownOrgs: decoded.billing.usage?.organizationBreakdown?.length ?? 0,
      hasPublishedAutomation: decoded.automation.publishedVersion !== null,
      hosted: decoded.instance.hosted,
      incomingWebhookDeliveries: decoded.incomingWebhookDeliveries.length,
      incomingWebhookSamples: decoded.incomingWebhookSamples.length,
      incomingWebhooks: decoded.incomingWebhooks.length,
      organizations: decoded.organizations.length,
    }).toStrictEqual({
      automationGoalConditions: 1,
      automationGoalMetRuns: 1,
      automationSteps: 6,
      breakdownOrgs: 2,
      hasPublishedAutomation: true,
      hosted: true,
      incomingWebhookDeliveries: 3,
      incomingWebhookSamples: 1,
      incomingWebhooks: 1,
      organizations: 2,
    });
  });

  it("decode self-hosted fixtures against @repo/domain schemas", async () => {
    const { createDefaultCaptureFixtures } = await loadCaptureBuiltModule();

    const decoded = Schema.decodeUnknownSync(CaptureFixturesJsonCodec)(
      createDefaultCaptureFixtures({ hosted: false })
    );

    expect({
      billingAccount: decoded.billing.billingAccount,
      billingHosted: decoded.billing.hosted,
      instanceHosted: decoded.instance.hosted,
      signUp: decoded.instance.signUp,
    }).toStrictEqual({
      billingAccount: null,
      billingHosted: false,
      instanceHosted: false,
      signUp: "invite-only",
    });
  });
});
