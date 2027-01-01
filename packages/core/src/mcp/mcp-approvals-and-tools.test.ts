import { assert, describe, it } from "@effect/vitest";
import {
  AutomationIdSchema,
  AutomationRunIdSchema,
  AutomationVersionIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  ListIdSchema,
  McpApprovalRequestIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SendingDomain,
  SendingDomainIdSchema,
  TemplateIdSchema,
  UserIdSchema,
} from "@repo/domain";
import type {
  Automation,
  Campaign,
  McpApprovalPayload,
  McpApprovalRequest,
  Template,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Schema } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { Automations } from "../automations/automations-port.ts";
import { CampaignChanged } from "../campaigns/campaign-errors.ts";
import { Campaigns } from "../campaigns/campaigns.ts";
import { Contacts } from "../contacts/contacts.ts";
import { Suppressions } from "../contacts/suppressions.ts";
import {
  DeploymentMode,
  PublicPagesUrl,
  PublicUrl,
} from "../instance/instance-config.ts";
import { Lists } from "../lists/lists.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { SecurityEvents } from "../organizations/security-events.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { Queue } from "../queue/queue.ts";
import { Scheduler } from "../queue/scheduler.ts";
import {
  DnsZone,
  makeScriptedDns,
  txtRecord,
} from "../sending-domains/scripted-dns.ts";
import { SendingDomains } from "../sending-domains/sending-domains.ts";
import { createTemplate, Templates } from "../templates/templates.ts";
import { TransactionalMessages } from "../transactional/transactional-messages.ts";
import {
  approveMcpApproval,
  computeAutomationApprovalDigest,
  computeCampaignApprovalDigest,
} from "./mcp-approvals.ts";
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

const AUTOMATION_RUN_ID = AutomationRunIdSchema.make(
  "aur_01h455vb4pex5vsknk084sn02q"
);

const AUTOMATION_VERSION_ID = AutomationVersionIdSchema.make(
  "auv_01h455vb4pex5vsknk084sn02q"
);

const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");
const DOMAIN_ID = SendingDomainIdSchema.make("sdm_01h455vb4pex5vsknk084sn02q");

const APPROVAL_ID = McpApprovalRequestIdSchema.make(
  "mpa_01h455vb4pex5vsknk084sn02q"
);

type McpApprovalStatus = McpApprovalRequest["status"];

const isErrorResult = (
  result: Effect.Success<ReturnType<typeof callMcpTool>>
) => "isError" in result && result.isError === true;

const emptyMcpToolDeps = Layer.mergeAll(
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

const NOW = DateTime.makeUnsafe("2026-12-27T10:00:00.000Z");
const FUTURE = DateTime.makeUnsafe("2026-12-28T10:00:00.000Z");

const makeCampaign = (overrides?: Partial<Campaign>) =>
  ({
    archiveSlug: null,
    archivedAt: null,
    createdAt: NOW,
    defaultLocale: "en",
    document: null,
    excludedListIds: [],
    excludedSegmentIds: [],
    format: "html",
    from: { email: "news@alpha.example", name: "Alpha" },
    html: "<p>Original body</p>",
    id: CAMPAIGN_ID,
    listIds: [LIST_ID],
    localeVariants: [],
    markdown: null,
    pauseDetail: null,
    pauseReason: null,
    preheader: null,
    providerConnectionId: PROVIDER_ID,
    publishedToArchive: false,
    recipients: { failed: 0, sent: 0, total: 0 },
    replyTo: "replies@alpha.example",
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
    subject: "Weekly digest",
    trackClicks: false,
    trackOpens: false,
    utmConfig: null,
    warmupCurrentDayLimit: null,
    warmupDay: null,
    warmupDaySentCount: 0,
    warmupNextSliceAt: null,
    warmupRamp: null,
    abState: null,
    abTest: null,
    ...overrides,
  }) satisfies Campaign;

const makeAutomation = (overrides?: Partial<Automation>) =>
  ({
    createdAt: NOW,
    draftDefinition: {
      entryStepId: "step_send",
      goal: null,
      steps: [
        {
          document: null,
          fromEmail: "news@alpha.example",
          fromName: "Alpha",
          html: "<p>Welcome!</p>",
          id: "step_send",
          kind: "send",
          nextStepId: null,
          preheader: null,
          providerConnectionId: PROVIDER_ID,
          replyTo: null,
          subject: "Welcome",
          text: "Welcome!",
          trackClicks: false,
          trackOpens: false,
          utmConfig: null,
        },
      ],
      trigger: {
        kind: "list_joined",
        listId: LIST_ID,
        reEntry: "once",
      },
    },
    id: AUTOMATION_ID,
    name: "Welcome series",
    providerConnectionId: PROVIDER_ID,
    publishedVersion: null,
    publishedVersionId: null,
    status: "draft",
    updatedAt: NOW,
    ...overrides,
  }) satisfies Automation;

const makeTemplate = (overrides?: Partial<Template>) =>
  ({
    createdAt: NOW,
    defaultLocale: "en",
    document: null,
    format: "html",
    hasUnpublishedChanges: false,
    html: "<p>Template body</p>",
    id: TEMPLATE_ID,
    locales: [],
    localeVariants: [],
    markdown: null,
    mjml: null,
    name: "Newsletter template",
    publishedVersionId: null,
    publishedVersionNumber: null,
    requiredVariables: [],
    revision: 1,
    subject: "Monthly note",
    text: "Hand-crafted plain text body",
    updatedAt: NOW,
    ...overrides,
  }) satisfies Template;

const makeApproval = (
  actionType: McpApprovalRequest["actionType"],
  targetId: string,
  payload: McpApprovalPayload
) =>
  ({
    actionType,
    clientId: "https://agent.example/oauth/client.json",
    clientName: "Test Agent",
    createdAt: NOW,
    decidedAt: null,
    decidedByUserId: null,
    decisionNote: null,
    expiresAt: FUTURE,
    id: APPROVAL_ID,
    payload,
    requestedByUserId: USER_ID,
    status: "pending",
    targetId,
  }) satisfies McpApprovalRequest;

const makeApiKeyCaller = (
  apiKeyScopes: AuthenticatedMcpCaller["apiKeyScopes"],
  mcpScopes: readonly ("mcp:read" | "mcp:write")[] = ["mcp:read", "mcp:write"]
) =>
  ({
    apiKeyScopes,
    authKind: "api_key",
    billingReadOnly: false,
    clientId: "api-key:test",
    clientName: "Test API Key",
    organizationId: ORG_ID,
    rateLimitKey: "api-key:test",
    scopes: mcpScopes.length === 2 ? ["mcp:read", "mcp:write"] : ["mcp:read"],
    suspended: false,
    userId: USER_ID,
  }) satisfies AuthenticatedMcpCaller;

const DiagnoseCampaignResultSchema = Schema.Struct({
  campaign: Schema.Struct({
    issuesOmittedReason: Schema.NullOr(Schema.String),
    issuesSample: Schema.Array(
      Schema.Struct({
        email: Schema.NullOr(Schema.String),
        reason: Schema.NullOr(Schema.String),
        type: Schema.String,
      })
    ),
    issuesTotal: Schema.NullOr(Schema.Number),
  }),
});

const InspectAutomationResultSchema = Schema.Struct({
  recentRuns: Schema.Array(
    Schema.Struct({
      contactEmail: Schema.String,
    })
  ),
  runsOmittedReason: Schema.NullOr(Schema.String),
  runsTotal: Schema.NullOr(Schema.Number),
});

const decodeDiagnoseCampaign = Schema.decodeUnknownSync(
  DiagnoseCampaignResultSchema
);

const decodeInspectAutomation = Schema.decodeUnknownSync(
  InspectAutomationResultSchema
);

const JsonRecordSchema = Schema.Record(Schema.String, Schema.Unknown);
const decodeJsonRecord = Schema.decodeUnknownSync(JsonRecordSchema);

const parseToolJson = (result: {
  readonly content: readonly { readonly text: string }[];
}) => decodeJsonRecord(JSON.parse(result.content[0]?.text ?? "{}"));

const baseApprovalInfra = (onDnsLookup: () => void) => {
  const scriptedDns = makeScriptedDns();

  const seededDns = Layer.effectDiscard(
    Effect.gen(function* seedZone() {
      const zone = yield* DnsZone;

      yield* zone.set("s1._domainkey.alpha.example", [
        txtRecord("v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A"),
      ]);
      yield* zone.set("_dmarc.alpha.example", [
        txtRecord("v=DMARC1; p=reject"),
      ]);
    })
  ).pipe(Layer.provideMerge(scriptedDns));

  return Layer.mergeAll(
    seededDns,
    Layer.succeed(CurrentOrganization, {
      billingReadOnly: false,
      id: ORG_ID,
      suspended: false,
    }),
    Layer.succeed(CurrentUser, {
      email: "owner@alpha.example",
      id: USER_ID,
      ipAddress: Option.none(),
      signedInAt: NOW,
    }),
    Layer.succeed(DeploymentMode, { hosted: false }),
    Layer.mock(Organizations, {
      trackingDomain: Effect.succeed(Option.none()),
    }),
    Layer.mock(SecurityEvents, {
      record: () => Effect.void,
    }),
    Layer.mock(SendingDomains, {
      find: () =>
        Effect.succeed(
          Option.some(
            new SendingDomain({
              check: null,
              createdAt: NOW,
              dkimSelectors: ["s1"],
              domain: "alpha.example",
              id: DOMAIN_ID,
              returnPath: null,
            })
          )
        ),
      saveCheck: (_id, check) =>
        Effect.sync(() => {
          onDnsLookup();

          return new SendingDomain({
            check,
            createdAt: NOW,
            dkimSelectors: ["s1"],
            domain: "alpha.example",
            id: DOMAIN_ID,
            returnPath: null,
          });
        }),
    })
  );
};

describe("MCP approval TOCTOU protection", () => {
  it.effect(
    "keeps approval pending during DNS lookup and fails with McpApprovalTargetModified without retrying when campaign HTML changes",
    () =>
      Effect.gen(function* testCampaignStartToctou() {
        let currentCampaign = makeCampaign();
        let approvalStatus: McpApprovalStatus = "pending";
        const dnsStatuses: McpApprovalStatus[] = [];
        let claimCalls = 0;
        let getCalls = 0;
        let enqueueCalls = 0;

        const approval = makeApproval("campaign_start", CAMPAIGN_ID, {
          campaignName: currentCampaign.subject,
          fromEmail: currentCampaign.from?.email ?? "news@alpha.example",
          kind: "campaign_start",
          preflightSummary: "Ready",
          recipientCount: 1,
          snapshotDigest: computeCampaignApprovalDigest(currentCampaign),
          subject: currentCampaign.subject,
        });

        const layer = Layer.mergeAll(
          baseApprovalInfra(() => {
            dnsStatuses.push(approvalStatus);
            currentCampaign = makeCampaign({
              html: "<p>Swapped phishing payload</p>",
            });
          }),
          Layer.mock(McpApprovals, {
            claimForApproval: ({ decidedByUserId, note, now }) =>
              Effect.sync(() => {
                claimCalls += 1;
                approvalStatus = "approved";

                return {
                  ...approval,
                  decidedAt: now,
                  decidedByUserId,
                  decisionNote: note,
                  status: "approved",
                };
              }),
            get: () =>
              Effect.succeed({
                ...approval,
                status: approvalStatus,
              }),
          }),
          Layer.mock(Campaigns, {
            get: () =>
              Effect.sync(() => {
                getCalls += 1;

                return currentCampaign;
              }),
            startSending: (
              _id,
              _batchSize,
              _checked,
              _enqueue,
              _scheduledAt,
              _dispatchWindow,
              _enqueuePrepare,
              guard
            ) =>
              Effect.gen(function* fakeStartSending() {
                if (guard !== undefined) {
                  yield* guard.verifyDigest(currentCampaign);
                  yield* guard.claim;
                }

                enqueueCalls += 1;

                return makeCampaign({ status: "sending" });
              }),
          }),
          Layer.mock(Queue, {
            enqueue: () =>
              Effect.sync(() => {
                enqueueCalls += 1;
              }),
          }),
          Layer.mock(Scheduler, {
            schedule: () => Effect.void,
          }),
          Layer.mock(Automations, {})
        );

        const failure = yield* Effect.flip(
          approveMcpApproval(APPROVAL_ID, "Looks good").pipe(
            Effect.provide(layer)
          )
        );

        assert.strictEqual(failure._tag, "McpApprovalTargetModified");
        assert.isTrue(dnsStatuses.length > 0);
        assert.isTrue(dnsStatuses.every((status) => status === "pending"));
        assert.strictEqual(approvalStatus, "pending");
        assert.strictEqual(claimCalls, 0);
        assert.strictEqual(getCalls, 1);
        assert.strictEqual(enqueueCalls, 0);
      })
  );

  it.effect(
    "fails scheduled campaign approval immediately on CampaignChanged instead of retrying",
    () =>
      Effect.gen(function* testCampaignScheduleToctou() {
        const original = makeCampaign();
        let approvalStatus: McpApprovalStatus = "pending";
        const dnsStatuses: McpApprovalStatus[] = [];
        let getCalls = 0;
        let claimCalls = 0;

        const approval = makeApproval("campaign_schedule", CAMPAIGN_ID, {
          campaignName: original.subject,
          fromEmail: original.from?.email ?? "news@alpha.example",
          kind: "campaign_schedule",
          preflightSummary: "Ready",
          recipientCount: 1,
          sendAt: FUTURE,
          snapshotDigest: computeCampaignApprovalDigest(original),
          subject: original.subject,
          timeZone: "UTC",
        });

        const layer = Layer.mergeAll(
          baseApprovalInfra(() => {
            dnsStatuses.push(approvalStatus);
          }),
          Layer.mock(McpApprovals, {
            claimForApproval: () =>
              Effect.sync(() => {
                claimCalls += 1;
                approvalStatus = "approved";

                return { ...approval, status: "approved" };
              }),
            get: () => Effect.succeed({ ...approval, status: approvalStatus }),
          }),
          Layer.mock(Campaigns, {
            get: () =>
              Effect.sync(() => {
                getCalls += 1;

                return original;
              }),
            schedule: () => Effect.fail(new CampaignChanged()),
          }),
          Layer.mock(Queue, {
            enqueue: () => Effect.void,
          }),
          Layer.mock(Scheduler, {
            schedule: () => Effect.void,
          }),
          Layer.mock(Automations, {})
        );

        const failure = yield* Effect.flip(
          approveMcpApproval(APPROVAL_ID, null).pipe(Effect.provide(layer))
        );

        assert.strictEqual(failure._tag, "McpApprovalTargetModified");
        assert.isTrue(dnsStatuses.length > 0);
        assert.isTrue(dnsStatuses.every((status) => status === "pending"));
        assert.strictEqual(getCalls, 1);
        assert.strictEqual(claimCalls, 0);
      })
  );

  it.effect(
    "keeps automation approval pending during DNS lookup and commits approval inside publish",
    () =>
      Effect.gen(function* testAutomationPublishGuard() {
        let currentAutomation = makeAutomation();
        let approvalStatus: McpApprovalStatus = "pending";
        let statusDuringDns: McpApprovalStatus[] = [];
        let statusWhenClaimed: McpApprovalStatus | null = null;
        let getCalls = 0;

        const approval = makeApproval("automation_activate", AUTOMATION_ID, {
          automationName: currentAutomation.name,
          kind: "automation_activate",
          preflightSummary: "Ready",
          snapshotDigest: computeAutomationApprovalDigest(currentAutomation),
          stepCount: 1,
          triggerSummary: "list_joined",
        });

        const makeLayer = (mutateDuringDns: boolean) =>
          Layer.mergeAll(
            baseApprovalInfra(() => {
              statusDuringDns.push(approvalStatus);

              if (mutateDuringDns) {
                currentAutomation = makeAutomation({
                  name: "Tampered automation",
                });
              }
            }),
            Layer.mock(McpApprovals, {
              claimForApproval: ({ decidedByUserId, note, now }) =>
                Effect.sync(() => {
                  statusWhenClaimed = approvalStatus;
                  approvalStatus = "approved";

                  return {
                    ...approval,
                    decidedAt: now,
                    decidedByUserId,
                    decisionNote: note,
                    status: "approved",
                  };
                }),
              get: () =>
                Effect.succeed({ ...approval, status: approvalStatus }),
            }),
            Layer.mock(Automations, {
              get: () =>
                Effect.sync(() => {
                  getCalls += 1;

                  return currentAutomation;
                }),
              publish: (_id, options) =>
                Effect.gen(function* fakePublish() {
                  if (options.approval !== undefined) {
                    yield* options.approval.verifyDigest(currentAutomation);
                    yield* options.approval.claim;
                  }

                  return {
                    _tag: "published" as const,
                    automation: makeAutomation({ status: "active" }),
                  };
                }),
            }),
            Layer.mock(Campaigns, {}),
            Layer.mock(Queue, {}),
            Layer.mock(Scheduler, {})
          );

        const tamperedErr = yield* Effect.flip(
          approveMcpApproval(APPROVAL_ID, null).pipe(
            Effect.provide(makeLayer(true))
          )
        );

        assert.strictEqual(tamperedErr._tag, "McpApprovalTargetModified");
        assert.strictEqual(approvalStatus, "pending");
        assert.strictEqual(statusWhenClaimed, null);
        assert.strictEqual(getCalls, 1);

        currentAutomation = makeAutomation();
        statusDuringDns = [];

        const approved = yield* approveMcpApproval(
          APPROVAL_ID,
          "Approved"
        ).pipe(Effect.provide(makeLayer(false)));

        assert.strictEqual(approved.status, "approved");
        assert.isTrue(statusDuringDns.length > 0);
        assert.isTrue(statusDuringDns.every((status) => status === "pending"));
        assert.strictEqual(statusWhenClaimed, "pending");
      })
  );
});

describe("MCP contacts:read scope enforcement", () => {
  it.effect(
    "omits campaign delivery issue emails in diagnose_delivery when API key lacks contacts:read",
    () =>
      Effect.gen(function* testDiagnoseDeliveryScope() {
        let issuesCalled = 0;

        const layer = Layer.mergeAll(
          Layer.mock(SendingDomains, {
            list: () => Effect.succeed([]),
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([]),
          }),
          Layer.mock(Campaigns, {
            deliveryIssues: (_id, filter) =>
              Effect.sync(() => {
                issuesCalled += 1;

                if (filter.type !== "failed") {
                  return {
                    issues: [],
                    next: null,
                    previous: null,
                    start: 0,
                    total: 0,
                    totalCapped: false,
                  };
                }

                return {
                  issues: [
                    {
                      contactId: CONTACT_ID,
                      email: "victim@alpha.example",
                      reason: "mailbox-full",
                      recordedAt: NOW,
                      suppressed: false,
                      type: "failed",
                    },
                  ],
                  next: null,
                  previous: null,
                  start: 0,
                  total: 1,
                  totalCapped: false,
                };
              }),
            get: () => Effect.succeed(makeCampaign({ status: "sent" })),
            report: () =>
              Effect.succeed({
                abTest: null,
                botClicks: 0,
                bounced: 0,
                clicked: 0,
                complained: 0,
                delivered: 10,
                failed: 1,
                feedbackTracked: true,
                hardBounced: 0,
                humanClicked: 0,
                ispBreakdown: [],
                links: [],
                opened: 0,
                opensInflatedByPrivacyProtection: false,
                trackedDeliveredCount: 0,
                untrackedDeliveredCount: 0,
                reviewClicks: 0,
                sent: 10,
                softBounced: 0,
                unsubscribed: 0,
              }),
          })
        ).pipe(Layer.provideMerge(emptyMcpToolDeps));

        const withoutContacts = yield* callMcpTool(
          makeApiKeyCaller(["campaigns:read"]),
          "diagnose_delivery",
          { campaignId: CAMPAIGN_ID }
        ).pipe(Effect.provide(layer));

        assert.strictEqual(isErrorResult(withoutContacts), false);
        assert.strictEqual(issuesCalled, 0);

        const restrictedBody = decodeDiagnoseCampaign(
          parseToolJson(withoutContacts)
        );

        const restrictedCampaign = restrictedBody.campaign;

        assert.deepStrictEqual(restrictedCampaign.issuesSample, []);
        assert.strictEqual(restrictedCampaign.issuesTotal, null);
        assert.isString(restrictedCampaign.issuesOmittedReason);

        const withContacts = yield* callMcpTool(
          makeApiKeyCaller(["campaigns:read", "contacts:read"]),
          "diagnose_delivery",
          { campaignId: CAMPAIGN_ID }
        ).pipe(Effect.provide(layer));

        assert.strictEqual(issuesCalled, 4);

        const fullCampaign = decodeDiagnoseCampaign(
          parseToolJson(withContacts)
        ).campaign;

        assert.strictEqual(fullCampaign.issuesTotal, 1);
        assert.deepStrictEqual(fullCampaign.issuesSample, [
          {
            email: "victim@alpha.example",
            reason: "mailbox-full",
            type: "failed",
          },
        ]);
      })
  );

  it.effect(
    "omits automation run recipient emails in inspect_automation_run when API key lacks contacts:read",
    () =>
      Effect.gen(function* testInspectAutomationScope() {
        let runsCalled = 0;

        const layer = Layer.mock(Automations, {
          get: () => Effect.succeed(makeAutomation()),
          listRuns: () =>
            Effect.sync(() => {
              runsCalled += 1;

              return {
                next: null,
                previous: null,
                runs: [
                  {
                    automationId: AUTOMATION_ID,
                    completedAt: null,
                    contactEmail: "secret@alpha.example",
                    contactId: CONTACT_ID,
                    currentStepId: "step_send",
                    exitDetail: null,
                    exitReason: null,
                    hopDepth: 0,
                    id: AUTOMATION_RUN_ID,
                    startedAt: NOW,
                    status: "running",
                    updatedAt: NOW,
                    versionId: AUTOMATION_VERSION_ID,
                    versionNumber: 1,
                    wakeAt: null,
                  },
                ],
                start: 0,
                total: 1,
                totalCapped: false,
                versions: [],
              };
            }),
        }).pipe(Layer.provideMerge(emptyMcpToolDeps));

        const withoutContacts = yield* callMcpTool(
          makeApiKeyCaller(["automations:read"]),
          "inspect_automation_run",
          { automationId: AUTOMATION_ID }
        ).pipe(Effect.provide(layer));

        assert.strictEqual(isErrorResult(withoutContacts), false);
        assert.strictEqual(runsCalled, 0);
        const restricted = parseToolJson(withoutContacts);
        assert.deepStrictEqual(restricted.recentRuns, []);
        assert.strictEqual(restricted.runsTotal, null);
        assert.isString(restricted.runsOmittedReason);

        const withContacts = yield* callMcpTool(
          makeApiKeyCaller(["automations:read", "contacts:read"]),
          "inspect_automation_run",
          { automationId: AUTOMATION_ID }
        ).pipe(Effect.provide(layer));

        assert.strictEqual(runsCalled, 1);
        const full = decodeInspectAutomation(parseToolJson(withContacts));
        assert.strictEqual(full.runsTotal, 1);
        assert.strictEqual(
          full.recentRuns[0]?.contactEmail,
          "secret@alpha.example"
        );
      })
  );
});

describe("MCP draft validation and field preservation", () => {
  it.effect(
    "rejects >100-char template names and >200-char subjects in MCP and core createTemplate",
    () =>
      Effect.gen(function* testTemplateValidation() {
        let createCalls = 0;

        const layer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(Templates, {
            create: () =>
              Effect.sync(() => {
                createCalls += 1;

                return makeTemplate();
              }),
          })
        ).pipe(Layer.provideMerge(emptyMcpToolDeps));

        const longNameRes = yield* callMcpTool(
          makeApiKeyCaller(["templates:write"]),
          "draft_campaign_or_template",
          {
            html: "<p>Hello</p>",
            name: "a".repeat(101),
            resourceType: "template",
          }
        ).pipe(Effect.provide(layer));

        assert.strictEqual(isErrorResult(longNameRes), true);
        assert.strictEqual(
          parseToolJson(longNameRes).error,
          "invalid_arguments"
        );

        const longSubjectRes = yield* callMcpTool(
          makeApiKeyCaller(["templates:write"]),
          "draft_campaign_or_template",
          {
            html: "<p>Hello</p>",
            name: "Valid Name",
            resourceType: "template",
            subject: "s".repeat(201),
          }
        ).pipe(Effect.provide(layer));

        assert.strictEqual(isErrorResult(longSubjectRes), true);
        assert.strictEqual(
          parseToolJson(longSubjectRes).error,
          "invalid_arguments"
        );

        const coreNameErr = yield* Effect.flip(
          createTemplate({
            format: "html",
            html: "<p>Hello</p>",
            name: "n".repeat(101),
          }).pipe(Effect.provide(layer))
        );

        assert.strictEqual(coreNameErr._tag, "InvalidTemplateContent");

        const coreSubjectErr = yield* Effect.flip(
          createTemplate({
            format: "html",
            html: "<p>Hello</p>",
            name: "Valid Name",
            subject: "s".repeat(201),
          }).pipe(Effect.provide(layer))
        );

        assert.strictEqual(coreSubjectErr._tag, "InvalidTemplateContent");
        assert.strictEqual(createCalls, 0);
      })
  );

  it.effect(
    "preserves replyTo and synchronizes Variant A on A/B drafts when updating via draft_campaign_or_template",
    () =>
      Effect.gen(function* testPreserveReplyToAndAbTest() {
        let savedReplyTo: string | undefined;
        let savedAbTest: unknown;

        const abFixture = {
          axis: "subject_preheader" as const,
          evaluationWindowHours: 4,
          samplePercent: 20,
          variants: [
            {
              document: null,
              format: null,
              html: null,
              id: "A" as const,
              markdown: null,
              preheader: "Old A",
              subject: "Old A",
            },
            {
              document: null,
              format: null,
              html: null,
              id: "B" as const,
              markdown: null,
              preheader: "Keep B",
              subject: "Keep B",
            },
          ],
          winningMetric: "verified_human_ctr" as const,
        };

        const layer = Layer.mock(Campaigns, {
          get: () =>
            Effect.succeed(
              makeCampaign({
                abTest: abFixture,
                preheader: "Old A",
                replyTo: "replies@alpha.example",
                trackClicks: true,
              })
            ),
          update: (_id, draft) =>
            Effect.sync(() => {
              savedReplyTo = draft.replyTo;
              savedAbTest = draft.abTest;

              return makeCampaign({
                replyTo: draft.replyTo ?? null,
                subject: draft.subject,
              });
            }),
        }).pipe(Layer.provideMerge(emptyMcpToolDeps));

        const res = yield* callMcpTool(
          makeApiKeyCaller(["campaigns:write"]),
          "draft_campaign_or_template",
          {
            campaignId: CAMPAIGN_ID,
            preheader: "Updated A",
            resourceType: "campaign",
            subject: "Updated subject",
          }
        ).pipe(Effect.provide(layer));

        assert.strictEqual(isErrorResult(res), false);
        assert.strictEqual(savedReplyTo, "replies@alpha.example");
        assert.deepStrictEqual(savedAbTest, {
          axis: "subject_preheader",
          evaluationWindowHours: 4,
          samplePercent: 20,
          variants: [
            { id: "A", preheader: "Updated A", subject: "Updated subject" },
            { id: "B", preheader: "Keep B", subject: "Keep B" },
          ],
          winningMetric: "verified_human_ctr",
        });
      })
  );

  it.effect(
    "preserves custom plain-text body when updating an HTML template via draft_campaign_or_template",
    () =>
      Effect.gen(function* testPreserveTemplateText() {
        let savedText: string | undefined;

        const layer = Layer.mock(Templates, {
          get: () =>
            Effect.succeed(
              makeTemplate({ text: "Custom hand-written plain text" })
            ),
          update: (_id, input) =>
            Effect.sync(() => {
              savedText = input.text;

              return makeTemplate({ html: input.html, text: input.text });
            }),
        }).pipe(Layer.provideMerge(emptyMcpToolDeps));

        const res = yield* callMcpTool(
          makeApiKeyCaller(["templates:write"]),
          "draft_campaign_or_template",
          {
            html: "<p>New HTML body</p>",
            name: "Renamed template",
            resourceType: "template",
            templateId: TEMPLATE_ID,
          }
        ).pipe(Effect.provide(layer));

        assert.strictEqual(isErrorResult(res), false);
        assert.strictEqual(savedText, "Custom hand-written plain text");
      })
  );

  it.effect(
    "rejects html edits on markdown campaigns and non-HTML templates with invalid_arguments",
    () =>
      Effect.gen(function* testRejectHtmlOnNonHtmlDrafts() {
        let campaignUpdates = 0;
        let templateUpdates = 0;

        const layer = Layer.mergeAll(
          Layer.mock(Campaigns, {
            get: () =>
              Effect.succeed(
                makeCampaign({
                  format: "markdown",
                  markdown: "# Hello",
                })
              ),
            update: () =>
              Effect.sync(() => {
                campaignUpdates += 1;

                return makeCampaign();
              }),
          }),
          Layer.mock(Templates, {
            get: () =>
              Effect.succeed(
                makeTemplate({
                  format: "markdown",
                  markdown: "# Hello",
                })
              ),
            update: () =>
              Effect.sync(() => {
                templateUpdates += 1;

                return makeTemplate();
              }),
          })
        ).pipe(Layer.provideMerge(emptyMcpToolDeps));

        const cmpRes = yield* callMcpTool(
          makeApiKeyCaller(["campaigns:write"]),
          "draft_campaign_or_template",
          {
            campaignId: CAMPAIGN_ID,
            html: "<p>Ignored HTML</p>",
            resourceType: "campaign",
          }
        ).pipe(Effect.provide(layer));

        assert.strictEqual(isErrorResult(cmpRes), true);
        assert.strictEqual(parseToolJson(cmpRes).error, "invalid_arguments");

        const tplRes = yield* callMcpTool(
          makeApiKeyCaller(["templates:write"]),
          "draft_campaign_or_template",
          {
            html: "<p>Ignored HTML</p>",
            resourceType: "template",
            templateId: TEMPLATE_ID,
          }
        ).pipe(Effect.provide(layer));

        assert.strictEqual(isErrorResult(tplRes), true);
        assert.strictEqual(parseToolJson(tplRes).error, "invalid_arguments");
        assert.strictEqual(campaignUpdates, 0);
        assert.strictEqual(templateUpdates, 0);
      })
  );

  it.effect(
    "rejects write-only campaigns:write API keys on preflight_campaign and diagnose_delivery and clears blank fields on draft updates",
    () =>
      Effect.gen(function* testWriteOnlyScopeAndClearFields() {
        let updatedFromName: string | null | undefined = "sentinel";
        let updatedPreheader: string | null | undefined = "sentinel";

        const layer = Layer.mergeAll(
          Layer.mock(Campaigns, {
            get: () =>
              Effect.succeed(
                makeCampaign({
                  from: { email: "sender@alpha.example", name: "Alpha" },
                  preheader: "Old preheader",
                  status: "draft",
                })
              ),
            update: (_id, draft) =>
              Effect.sync(() => {
                updatedFromName = draft.from?.name;
                updatedPreheader = draft.preheader ?? null;

                return makeCampaign({
                  from:
                    draft.from === undefined || draft.from === null
                      ? null
                      : {
                          email: draft.from.email,
                          name: draft.from.name ?? null,
                        },
                  preheader: draft.preheader ?? null,
                  status: "draft",
                });
              }),
          }),
          Layer.mock(SendingDomains, { list: () => Effect.succeed([]) }),
          Layer.mock(ProviderConnections, { all: Effect.succeed([]) })
        ).pipe(Layer.provideMerge(emptyMcpToolDeps));

        const preflightRes = yield* callMcpTool(
          makeApiKeyCaller(["campaigns:write"]),
          "preflight_campaign",
          { campaignId: CAMPAIGN_ID }
        ).pipe(Effect.provide(layer));

        assert.strictEqual(isErrorResult(preflightRes), true);
        assert.strictEqual(
          parseToolJson(preflightRes).error,
          "insufficient_scope"
        );

        const diagnoseRes = yield* callMcpTool(
          makeApiKeyCaller(["campaigns:write"]),
          "diagnose_delivery",
          { campaignId: CAMPAIGN_ID }
        ).pipe(Effect.provide(layer));

        assert.strictEqual(isErrorResult(diagnoseRes), true);
        assert.strictEqual(
          parseToolJson(diagnoseRes).error,
          "insufficient_scope"
        );

        const clearRes = yield* callMcpTool(
          makeApiKeyCaller(["campaigns:write"]),
          "draft_campaign_or_template",
          {
            campaignId: CAMPAIGN_ID,
            fromName: "",
            preheader: "   ",
            resourceType: "campaign",
          }
        ).pipe(Effect.provide(layer));

        assert.strictEqual(isErrorResult(clearRes), false);
        assert.isUndefined(updatedFromName);
        assert.isNull(updatedPreheader);
      })
  );
});
