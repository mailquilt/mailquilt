import { assert, describe, it } from "@effect/vitest";
import {
  CampaignIdSchema,
  MAX_CAMPAIGN_HTML_BYTES,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
} from "@repo/domain";
import type { Campaign, Organization } from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";

import { DeploymentMode } from "../instance/instance-config.ts";
import { Telemetry } from "../observability/telemetry-port.ts";
import { CurrentMembership } from "../organizations/current-membership.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { OutboundWebhooks } from "../outbound-webhooks/outbound-webhooks.ts";
import { Queue } from "../queue/queue.ts";
import {
  Campaigns,
  createCampaign,
  pauseCampaign,
  preflightCampaign,
} from "./campaigns.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");

const CONNECTION_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const NOW = DateTime.makeUnsafe("2026-12-20T12:00:00Z");

const makeCampaign = (status: Campaign["status"]) =>
  ({
    archiveSlug: null,
    archivedAt: null,
    createdAt: NOW,
    document: null,
    excludedListIds: [],
    excludedSegmentIds: [],
    format: "html",
    from: { email: "news@acme.example", name: "Acme" },
    html: "<p>Hello</p>",
    id: CAMPAIGN_ID,
    listIds: [],
    markdown: null,
    pauseDetail: null,
    pauseReason: status === "paused" ? "hard-bounce-rate" : null,
    preheader: null,
    providerConnectionId: CONNECTION_ID,
    publishedToArchive: false,
    recipients: { failed: 0, sent: 10, total: 100 },
    replyTo: null,
    revision: 1,
    sampleEvaluateAt: null,
    sampleEvaluatedAt: null,
    sampleFirst: false,
    sampleSize: null,
    schedule: null,
    segmentIds: [],
    sendingStartedAt: NOW,
    sentAt: null,
    status,
    subject: "Launch",
    trackClicks: true,
    trackOpens: true,
    utmConfig: null,
    warmupCurrentDayLimit: null,
    warmupDay: null,
    warmupDaySentCount: 0,
    warmupNextSliceAt: null,
    warmupRamp: null,
    abState: null,
    abTest: null,
    defaultLocale: "en",
    localeVariants: [],
  }) satisfies Campaign;

const ORG_WITH_BRAND_KIT = {
  brandKit: {
    accentColor: "#ff5500",
    backgroundColor: "#ffffff",
    enforceBrandInCheck: true,
    fontFamily: "system-sans",
    footerAddress: "A".repeat(200),
    lockEmailStyleForMembers: false,
    logoUrl: "https://cdn.acme.example/logo.png",
    maxHtmlKilobytes: 102,
    primaryColor: "#111111",
    socialLinks: [],
    textColor: "#222222",
  },
  id: ORG_ID,
  grievanceOfficerContact: null,
  legalFooter: null,
  privacyNoticeUrl: null,
  name: "Acme",
  onboardingGoal: null,
  ownBillingAccount: true,
  requireTwoFactor: false,
  trackingPrivacyProfile: "standard",
  postalAddress: null,
  preferenceCenterShowBrandLogo: false,
  preferenceCenterShowFrequency: true,
  publicArchiveDescription: null,
  publicArchiveEnabled: false,
  publicArchiveSlug: null,
  publicArchiveTitle: null,
  publicPagesDomain: null,
  publicPagesDomainLastCheck: null,
  publicPagesDomainVerifiedAt: null,
  recipientLocale: "en",
  role: "owner",
  snoozePresetsDays: [7, 30, 60],
  suspendedAt: null,
  suspendedReason: null,
  trackingDomain: null,
  trackingDomainLastCheck: null,
  trackingDomainVerifiedAt: null,
  transactionalBodyRetentionDays: 30,
} satisfies Organization;

describe("campaign pause transitions and branded Markdown size guard", () => {
  it.effect(
    "emits campaign_interrupted telemetry and campaign.paused webhook only when pause transitions status",
    () =>
      Effect.gen(function* testConditionalPauseEmission() {
        const telemetryEvents: string[] = [];
        const webhookEvents: string[] = [];

        const runPause = (transitioned: boolean) =>
          pauseCampaign(CAMPAIGN_ID).pipe(
            Effect.provide(
              Layer.mergeAll(
                Layer.succeed(CurrentOrganization, { id: ORG_ID }),
                Layer.mock(Campaigns, {
                  pause: (_id, onPaused) =>
                    Effect.gen(function* mockPause() {
                      if (transitioned && onPaused !== undefined) {
                        yield* onPaused();
                      }

                      return makeCampaign("paused");
                    }),
                }),
                Layer.mock(Telemetry, {
                  capture: (entry: { readonly event: string }) => {
                    telemetryEvents.push(entry.event);

                    return Effect.void;
                  },
                  disabledByEnvironment: false,
                  enabled: true,
                }),
                Layer.mock(OutboundWebhooks, {
                  createDeliveriesForEvent: (eventType) => {
                    webhookEvents.push(eventType);

                    return Effect.succeed(0);
                  },
                }),
                Layer.mock(Queue, { enqueue: () => Effect.void })
              )
            )
          );

        yield* runPause(false);
        assert.deepStrictEqual(telemetryEvents, []);
        assert.deepStrictEqual(webhookEvents, []);

        yield* runPause(true);
        assert.deepStrictEqual(telemetryEvents, ["campaign_interrupted"]);
        assert.deepStrictEqual(webhookEvents, ["campaign.paused"]);
      })
  );

  it.effect(
    "rejects branded Markdown exceeding MAX_CAMPAIGN_HTML_BYTES with typed InvalidTemplateContent",
    () =>
      Effect.gen(function* testOversizedBrandedMarkdown() {
        const oversizedMarkdown = `${"# Heading\n\n".repeat(100)}${"a".repeat(
          MAX_CAMPAIGN_HTML_BYTES - 500
        )}`;

        const err = yield* createCampaign({
          format: "markdown",
          from: { email: "news@acme.example", name: "Acme" },
          html: "",
          listIds: [],
          markdown: oversizedMarkdown,
          providerConnectionId: CONNECTION_ID,
          subject: "Big",
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.succeed(DeploymentMode, { hosted: false }),
              Layer.mock(Organizations, {
                brandKitState: Effect.succeed(
                  Option.some({
                    brandKit: ORG_WITH_BRAND_KIT.brandKit,
                    name: ORG_WITH_BRAND_KIT.name,
                  })
                ),
                current: Effect.succeed(ORG_WITH_BRAND_KIT),
              }),
              Layer.mock(Campaigns, {
                create: () => Effect.die("must not persist oversized campaign"),
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(err._tag, "InvalidTemplateContent");
      })
  );

  it.effect(
    "excludes unverified trackingDomain and includes verified trackingDomain in preflightCampaign",
    () =>
      Effect.gen(function* testPreflightTrackingDomain() {
        const customDomain = "very-long-custom-tracking-domain.acme.example";

        const campaign = {
          ...makeCampaign("draft"),
          html: '<p>Read more at <a href="https://acme.example/offer">our offer</a>.</p>',
          trackClicks: true,
          trackOpens: true,
        };

        const runPreflight = (organization: Organization) =>
          preflightCampaign(CAMPAIGN_ID, {}).pipe(
            Effect.provide(
              Layer.mergeAll(
                Layer.succeed(CurrentMembership, {
                  actor: "member",
                  role: "owner",
                }),
                Layer.succeed(CurrentOrganization, { id: ORG_ID }),
                Layer.mock(Campaigns, {
                  get: () => Effect.succeed(campaign),
                }),
                Layer.mock(Organizations, {
                  current: Effect.succeed(organization),
                })
              )
            )
          );

        const withoutDomain = yield* runPreflight(ORG_WITH_BRAND_KIT);

        const withUnverifiedDomain = yield* runPreflight({
          ...ORG_WITH_BRAND_KIT,
          trackingDomain: customDomain,
          trackingDomainVerifiedAt: null,
        });

        const withVerifiedDomain = yield* runPreflight({
          ...ORG_WITH_BRAND_KIT,
          trackingDomain: customDomain,
          trackingDomainVerifiedAt: NOW,
        });

        assert.deepStrictEqual(withUnverifiedDomain.size, withoutDomain.size);
        assert.isAbove(
          withVerifiedDomain.size.estimatedDeliveredBytes,
          withoutDomain.size.estimatedDeliveredBytes
        );
      })
  );
});
