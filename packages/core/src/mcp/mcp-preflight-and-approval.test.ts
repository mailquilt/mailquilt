import { assert, describe, it } from "@effect/vitest";
import {
  AutomationIdSchema,
  CampaignIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SendingDomain,
  SendingDomainIdSchema,
  SmtpConnection,
  StepIdSchema,
  UserIdSchema,
} from "@repo/domain";
import type { Automation, Campaign, Organization } from "@repo/domain";
import { DateTime, Effect, Layer, Option, Schema } from "effect";

import { Automations } from "../automations/automations-port.ts";
import { Campaigns } from "../campaigns/campaigns.ts";
import { Contacts } from "../contacts/contacts.ts";
import { Suppressions } from "../contacts/suppressions.ts";
import {
  DeploymentMode,
  PublicPagesUrl,
  PublicUrl,
} from "../instance/instance-config.ts";
import { Lists } from "../lists/lists.ts";
import { Organizations } from "../organizations/organizations.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { Queue } from "../queue/queue.ts";
import { Scheduler } from "../queue/scheduler.ts";
import { SendingDomains } from "../sending-domains/sending-domains.ts";
import { Templates } from "../templates/templates.ts";
import { TransactionalMessages } from "../transactional/transactional-messages.ts";
import type { AuthenticatedMcpCaller } from "./mcp-oauth.ts";
import { McpApprovals } from "./mcp-ports.ts";
import { callMcpTool } from "./mcp-tools.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const USER_ID = UserIdSchema.make("usr_1");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");

const PROVIDER_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const AUTOMATION_ID = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02q");
const DOMAIN_ID = SendingDomainIdSchema.make("sdm_01h455vb4pex5vsknk084sn02q");
const NOW = DateTime.makeUnsafe("2026-12-27T10:00:00.000Z");

const baseDeps = Layer.mergeAll(
  Layer.succeed(DeploymentMode, { hosted: false }),
  Layer.succeed(PublicUrl, new URL("https://app.alpha.example")),
  Layer.succeed(PublicPagesUrl, {
    origin: "https://pages.alpha.example",
    separateDomain: true,
  }),
  Layer.mock(Automations, {}),
  Layer.mock(Campaigns, {}),
  Layer.mock(Contacts, {}),
  Layer.mock(Lists, {}),
  Layer.mock(McpApprovals, {}),
  Layer.mock(Organizations, {}),
  Layer.mock(ProviderConnections, {}),
  Layer.mock(Queue, {}),
  Layer.mock(Scheduler, {}),
  Layer.mock(SendingDomains, {}),
  Layer.mock(Suppressions, {}),
  Layer.mock(Templates, {}),
  Layer.mock(TransactionalMessages, {})
);

const makeCaller = (
  scopes: readonly (
    | "campaigns:read"
    | "campaigns:write"
    | "automations:read"
    | "automations:write"
  )[]
) =>
  ({
    apiKeyScopes: scopes,
    authKind: "api_key",
    billingReadOnly: false,
    clientId: "test-client",
    clientName: "Test Key",
    organizationId: ORG_ID,
    rateLimitKey: "api-key:test",
    scopes: ["mcp:read", "mcp:write"],
    suspended: false,
    userId: USER_ID,
  }) satisfies AuthenticatedMcpCaller;

const parseJson = (result: Effect.Success<ReturnType<typeof callMcpTool>>) =>
  Schema.decodeUnknownSync(
    Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))
  )(result.content[0]?.text ?? "{}");

const makeOrg = (postalAddress: string | null) =>
  ({
    brandKit: null,
    id: ORG_ID,
    legalFooter: null,
    name: "Alpha",
    onboardingGoal: null,
    ownBillingAccount: true,
    postalAddress,
    publicArchiveDescription: null,
    publicArchiveEnabled: false,
    publicArchiveSlug: null,
    publicArchiveTitle: null,
    recipientLocale: "en",
    role: "owner",
    suspendedAt: null,
    suspendedReason: null,
    trackingDomain: null,
    trackingDomainLastCheck: null,
    trackingDomainVerifiedAt: null,
    transactionalBodyRetentionDays: 30,
  }) satisfies Organization;

const makeAbCampaign = () =>
  ({
    abState: null,
    abTest: {
      axis: "content",
      evaluationWindowHours: 4,
      samplePercent: 20,
      variants: [
        {
          document: null,
          format: "html",
          html: "<p>Variant A clean content</p>",
          id: "A",
          markdown: null,
          preheader: "Preheader A",
          subject: "Subject A",
        },
        {
          document: null,
          format: "html",
          html: "<p>{% if unclosed %}Variant B</p>",
          id: "B",
          markdown: null,
          preheader: "Preheader B",
          subject: "Subject {{ bad",
        },
      ],
      winningMetric: "verified_human_ctr",
    },
    defaultLocale: "en",
    localeVariants: [],
    archiveSlug: null,
    archivedAt: null,
    createdAt: NOW,
    document: null,
    excludedListIds: [],
    excludedSegmentIds: [],
    format: "html",
    from: { email: "sender@alpha.example", name: "Alpha" },
    html: "<p>Variant A clean content</p>",
    id: CAMPAIGN_ID,
    listIds: [LIST_ID],
    markdown: null,
    pauseDetail: null,
    pauseReason: null,
    preheader: "Preheader A",
    providerConnectionId: PROVIDER_ID,
    publishedToArchive: false,
    recipients: { failed: 0, sent: 0, total: 0 },
    replyTo: null,
    revision: 1,
    sampleEvaluateAt: null,
    sampleEvaluatedAt: null,
    sampleFirst: false,
    sampleSize: null,
    schedule: null,
    segmentIds: [],
    sendingStartedAt: null,
    sentAt: null,
    status: "draft",
    subject: "Subject A",
    trackClicks: false,
    trackOpens: true,
    utmConfig: null,
    warmupCurrentDayLimit: null,
    warmupDay: null,
    warmupDaySentCount: 0,
    warmupNextSliceAt: null,
    warmupRamp: null,
  }) satisfies Campaign;

describe("MCP preflight and automation approval blockers", () => {
  it.effect(
    "flags A/B minimum audience, click tracking, hosted tracking domain, and Variant B content issues in preflight_campaign",
    () =>
      Effect.gen(function* testAbAndHostedPreflight() {
        const readyDomain = new SendingDomain({
          check: {
            checkedAt: NOW,
            dkim: [
              {
                name: "s1._domainkey.alpha.example",
                problem: null,
                selector: "s1",
                status: "pass",
              },
            ],
            dmarc: {
              name: "_dmarc.alpha.example",
              policy: "none",
              problem: null,
              record: "v=DMARC1; p=none",
              status: "pass",
            },
            dnsHost: "unknown",
            dnsZoneApex: null,
            returnPath: null,
            spf: {
              name: "alpha.example",
              problem: null,
              record: "v=spf1 ~all",
              status: "pass",
            },
            status: "ready",
          },
          createdAt: NOW,
          dkimSelectors: ["s1"],
          domain: "alpha.example",
          id: DOMAIN_ID,
          returnPath: null,
        });

        const smtpConnection = new SmtpConnection({
          bounceMailbox: null,
          createdAt: NOW,
          defaultForCampaigns: true,
          defaultForTransactional: false,
          emailsPerMinute: null,
          from: { email: "sender@alpha.example", name: "Alpha" },
          id: PROVIDER_ID,
          name: "Primary SMTP",
          provider: "smtp",
          signsIn: false,
          smtp: {
            host: "smtp.alpha.example",
            port: 587,
            security: "starttls",
          },
          webhookConfigured: false,
        });

        const layer = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.mock(Organizations, {
            current: Effect.succeed(makeOrg("123 Main St, City")),
            trackingDomain: Effect.succeed(Option.none()),
          }),
          Layer.mock(Campaigns, {
            countRecipients: () => Effect.succeed(10),
            get: () => Effect.succeed(makeAbCampaign()),
          }),
          Layer.mock(SendingDomains, {
            list: () => Effect.succeed([readyDomain]),
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([smtpConnection]),
          })
        ).pipe(Layer.provideMerge(baseDeps));

        const res = yield* callMcpTool(
          makeCaller(["campaigns:read"]),
          "preflight_campaign",
          { campaignId: CAMPAIGN_ID }
        ).pipe(Effect.provide(layer));

        assert.isFalse("isError" in res && res.isError === true);
        const json = parseJson(res);
        assert.strictEqual(json.ready, false);

        const blockers = Schema.decodeUnknownSync(Schema.Array(Schema.String))(
          json.blockers
        );

        assert.isTrue(
          blockers.some((b) => b.includes("verified custom Tracking Domain"))
        );
        assert.isTrue(blockers.some((b) => b.includes("Verified Human CTR")));
        assert.isTrue(
          blockers.some((b) => b.includes("at least 20 eligible recipients"))
        );

        const liquid = Schema.decodeUnknownSync(
          Schema.Struct({
            diagnostics: Schema.Array(Schema.String),
            valid: Schema.Boolean,
          })
        )(json.liquid);

        assert.strictEqual(liquid.valid, false);
        assert.isTrue(
          liquid.diagnostics.some((d) => d.startsWith("Variant B subject:"))
        );
        assert.isTrue(
          liquid.diagnostics.some((d) => d.startsWith("Variant B html:"))
        );
      })
  );

  it.effect(
    "blocks request_automation_activation_approval when publish-time prerequisites are missing",
    () =>
      Effect.gen(function* testAutomationApprovalPreflight() {
        let approvalCreated = false;

        const automation: Automation = {
          createdAt: NOW,
          draftDefinition: {
            entryStepId: StepIdSchema.make("step_send"),
            steps: [
              {
                document: null,
                format: "html",
                fromEmail: "sender@alpha.example",
                fromName: "Alpha",
                html: "<p>Welcome</p>",
                id: StepIdSchema.make("step_send"),
                kind: "send",
                nextStepId: null,
                preheader: null,
                providerConnectionId: null,
                replyTo: null,
                subject: "Welcome",
                text: null,
                trackClicks: true,
                trackOpens: true,
              },
            ],
            trigger: {
              kind: "list_joined",
              listId: LIST_ID,
              reEntry: "once",
            },
          },
          id: AUTOMATION_ID,
          name: "Welcome Automation",
          providerConnectionId: null,
          publishedVersion: null,
          publishedVersionId: null,
          status: "draft",
          updatedAt: NOW,
        };

        const layer = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.mock(Automations, {
            get: () => Effect.succeed(automation),
          }),
          Layer.mock(Organizations, {
            current: Effect.succeed(makeOrg(null)),
            trackingDomain: Effect.succeed(Option.none()),
          }),
          Layer.mock(SendingDomains, { list: () => Effect.succeed([]) }),
          Layer.mock(ProviderConnections, { all: Effect.succeed([]) }),
          Layer.mock(McpApprovals, {
            create: () => {
              approvalCreated = true;

              return Effect.die(new Error("Should not create approval"));
            },
          })
        ).pipe(Layer.provideMerge(baseDeps));

        const res = yield* callMcpTool(
          makeCaller(["automations:write"]),
          "request_automation_activation_approval",
          { automationId: AUTOMATION_ID }
        ).pipe(Effect.provide(layer));

        assert.isTrue("isError" in res && res.isError === true);
        assert.isFalse(approvalCreated);

        const json = parseJson(res);
        assert.strictEqual(json.error, "automation_invalid");

        const blockers = Schema.decodeUnknownSync(Schema.Array(Schema.String))(
          json.blockers
        );

        assert.isTrue(blockers.some((b) => b.includes("postal address")));
        assert.isTrue(blockers.some((b) => b.includes("Tracking Domain")));
        assert.isTrue(blockers.some((b) => b.includes("Sending Domain")));
        assert.isTrue(blockers.some((b) => b.includes("Provider Connection")));
      })
  );

  it.effect(
    "rejects request_automation_activation_approval for paused automations without creating an approval",
    () =>
      Effect.gen(function* testPausedAutomationApprovalRejected() {
        let approvalCreated = false;

        const pausedAutomation: Automation = {
          createdAt: NOW,
          draftDefinition: {
            entryStepId: StepIdSchema.make("step_send"),
            steps: [
              {
                document: null,
                format: "html",
                fromEmail: "sender@alpha.example",
                fromName: "Alpha",
                html: "<p>Welcome</p>",
                id: StepIdSchema.make("step_send"),
                kind: "send",
                nextStepId: null,
                preheader: null,
                providerConnectionId: null,
                replyTo: null,
                subject: "Welcome",
                text: null,
                trackClicks: true,
                trackOpens: true,
              },
            ],
            trigger: {
              kind: "list_joined",
              listId: LIST_ID,
              reEntry: "once",
            },
          },
          id: AUTOMATION_ID,
          name: "Paused Welcome Automation",
          providerConnectionId: null,
          publishedVersion: null,
          publishedVersionId: null,
          status: "paused",
          updatedAt: NOW,
        };

        const layer = Layer.mergeAll(
          Layer.mock(Automations, {
            get: () => Effect.succeed(pausedAutomation),
          }),
          Layer.mock(McpApprovals, {
            create: () => {
              approvalCreated = true;

              return Effect.die(new Error("Should not create approval"));
            },
          })
        ).pipe(Layer.provideMerge(baseDeps));

        const res = yield* callMcpTool(
          makeCaller(["automations:write"]),
          "request_automation_activation_approval",
          { automationId: AUTOMATION_ID }
        ).pipe(Effect.provide(layer));

        assert.isTrue("isError" in res && res.isError === true);
        assert.isFalse(approvalCreated);

        const json = parseJson(res);
        assert.strictEqual(json.error, "automation_paused");

        const message = Schema.decodeUnknownSync(Schema.String)(json.message);

        assert.isTrue(message.toLowerCase().includes("paused"));
        assert.isTrue(message.toLowerCase().includes("resume"));
      })
  );
});
