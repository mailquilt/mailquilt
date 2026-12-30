import { assert, describe, it } from "@effect/vitest";
import {
  CampaignIdSchema,
  ListIdSchema,
  McpApprovalRequestIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SendingDomain,
  SendingDomainIdSchema,
  UserIdSchema,
} from "@repo/domain";
import type {
  Campaign,
  McpApprovalPayload,
  McpApprovalRequest,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";

import { CurrentUser } from "../account/current-user.ts";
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
import { Templates } from "../templates/templates.ts";
import { TransactionalMessages } from "../transactional/transactional-messages.ts";
import {
  approveMcpApproval,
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
const DOMAIN_ID = SendingDomainIdSchema.make("sdm_01h455vb4pex5vsknk084sn02q");

const APPROVAL_ID = McpApprovalRequestIdSchema.make(
  "mpa_01h455vb4pex5vsknk084sn02q"
);

const NOW = DateTime.makeUnsafe("2026-12-27T10:00:00.000Z");
const FUTURE = DateTime.makeUnsafe("2026-12-28T10:00:00.000Z");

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

const makeCampaign = (overrides?: Partial<Campaign>) =>
  ({
    abState: null,
    abTest: null,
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
    ...overrides,
  }) satisfies Campaign;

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
  apiKeyScopes: AuthenticatedMcpCaller["apiKeyScopes"]
) =>
  ({
    apiKeyScopes,
    authKind: "api_key",
    billingReadOnly: false,
    clientId: "api-key:test",
    clientName: "Test API Key",
    organizationId: ORG_ID,
    rateLimitKey: "api-key:test",
    scopes: ["mcp:read", "mcp:write"],
    suspended: false,
    userId: USER_ID,
  }) satisfies AuthenticatedMcpCaller;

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

describe("MCP multilingual draft preservation and approval integrity", () => {
  it.effect(
    "preserves defaultLocale and localeVariants when MCP updates a multilingual draft campaign",
    () =>
      Effect.gen(function* testPreserveLocaleVariantsOnMcpUpdate() {
        let receivedDefaultLocale: string | undefined;

        let receivedLocaleVariants:
          | readonly {
              readonly html?: string | undefined;
              readonly locale: string;
              readonly markdown?: string | null | undefined;
              readonly preheader?: string | null | undefined;
              readonly subject: string;
            }[]
          | undefined;

        const multilingualCampaign = makeCampaign({
          defaultLocale: "fr",
          html: "<p>Bonjour</p>",
          localeVariants: [
            {
              html: "<p>Hallo</p>",
              locale: "de",
              markdown: null,
              preheader: "Frisch",
              subject: "Herbsternte",
            },
          ],
          status: "draft",
          subject: "Récolte d'automne",
        });

        const layer = Layer.mergeAll(
          Layer.mock(Campaigns, {
            get: () => Effect.succeed(multilingualCampaign),
            update: (_id, draft) =>
              Effect.sync(() => {
                receivedDefaultLocale = draft.defaultLocale;
                receivedLocaleVariants = draft.localeVariants;

                return makeCampaign({
                  ...multilingualCampaign,
                  subject: draft.subject,
                });
              }),
          })
        ).pipe(Layer.provideMerge(emptyMcpToolDeps));

        const res = yield* callMcpTool(
          makeApiKeyCaller(["campaigns:write"]),
          "draft_campaign_or_template",
          {
            campaignId: CAMPAIGN_ID,
            resourceType: "campaign",
            subject: "Récolte mise à jour",
          }
        ).pipe(Effect.provide(layer));

        assert.strictEqual(isErrorResult(res), false);
        assert.strictEqual(receivedDefaultLocale, "fr");
        assert.deepStrictEqual(receivedLocaleVariants, [
          {
            html: "<p>Hallo</p>",
            locale: "de",
            markdown: null,
            preheader: "Frisch",
            subject: "Herbsternte",
          },
        ]);
      })
  );

  it.effect(
    "detects tampering with defaultLocale or localeVariants after approval via McpApprovalTargetModified",
    () =>
      Effect.gen(function* testMultilingualApprovalDigestTampering() {
        const original = makeCampaign({
          defaultLocale: "en",
          html: "<p>Original English</p>",
          localeVariants: [
            {
              html: "<p>Original Deutsch</p>",
              locale: "de",
              markdown: null,
              preheader: "Frisch",
              subject: "Original Betreff",
            },
          ],
        });

        const digestOriginal = computeCampaignApprovalDigest(original);

        const mutatedDefaultLocale = makeCampaign({
          ...original,
          defaultLocale: "fr",
        });

        const mutatedVariantSubject = makeCampaign({
          ...original,
          localeVariants: [
            {
              html: "<p>Original Deutsch</p>",
              locale: "de",
              markdown: null,
              preheader: "Frisch",
              subject: "Tampered Betreff",
            },
          ],
        });

        const mutatedVariantHtml = makeCampaign({
          ...original,
          localeVariants: [
            {
              html: "<p>Tampered Deutsch</p>",
              locale: "de",
              markdown: null,
              preheader: "Frisch",
              subject: "Original Betreff",
            },
          ],
        });

        assert.notStrictEqual(
          computeCampaignApprovalDigest(mutatedDefaultLocale),
          digestOriginal
        );
        assert.notStrictEqual(
          computeCampaignApprovalDigest(mutatedVariantSubject),
          digestOriginal
        );
        assert.notStrictEqual(
          computeCampaignApprovalDigest(mutatedVariantHtml),
          digestOriginal
        );

        const approval = makeApproval("campaign_start", CAMPAIGN_ID, {
          campaignName: original.subject,
          fromEmail: original.from?.email ?? "news@alpha.example",
          kind: "campaign_start",
          preflightSummary: "Ready",
          recipientCount: 1,
          snapshotDigest: digestOriginal,
          subject: original.subject,
        });

        for (const tampered of [
          mutatedDefaultLocale,
          mutatedVariantSubject,
          mutatedVariantHtml,
        ]) {
          let dnsLookups = 0;

          const layer = Layer.mergeAll(
            baseApprovalInfra(() => {
              dnsLookups += 1;
            }),
            Layer.mock(McpApprovals, {
              get: () => Effect.succeed(approval),
            }),
            Layer.mock(Campaigns, {
              get: () => Effect.succeed(tampered),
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
                Effect.gen(function* verifyTamperedStart() {
                  if (guard !== undefined) {
                    yield* guard.verifyDigest(tampered);
                  }

                  return makeCampaign({ status: "sending" });
                }),
            }),
            Layer.mock(Queue, { enqueue: () => Effect.void }),
            Layer.mock(Scheduler, { schedule: () => Effect.void }),
            Layer.mock(Automations, {})
          );

          const failure = yield* Effect.flip(
            approveMcpApproval(APPROVAL_ID, null).pipe(Effect.provide(layer))
          );

          assert.strictEqual(failure._tag, "McpApprovalTargetModified");
          assert.strictEqual(dnsLookups, 0);
        }
      })
  );
});
