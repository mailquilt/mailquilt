import { assert, describe, it } from "@effect/vitest";
import {
  Automation,
  AutomationIdSchema,
  AutomationRunIdSchema,
  AutomationVersionIdSchema,
  BrandKitSchema,
  campaignHtmlBytes,
  ContactIdSchema,
  MailAddress,
  MAX_AUTOMATION_DRAFT_BYTES,
  MAX_CAMPAIGN_HTML_BYTES,
  Organization,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  renderMarkdownEmailHtml,
  SendingDomainIdSchema,
  StepIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted, Ref, Schema } from "effect";
import { Dns, Host } from "effect/net";

import { BillingAccounts } from "../billing/billing.ts";
import {
  DeploymentMode,
  PublicPagesUrl,
  PublicUrl,
} from "../instance/instance-config.ts";
import { CurrentMembership } from "../organizations/current-membership.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { LettermintProvider } from "../providers/lettermint/lettermint-provider.ts";
import { MailgunProvider } from "../providers/mailgun/mailgun-provider.ts";
import { PostmarkProvider } from "../providers/postmark/postmark-provider.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { SendGridProvider } from "../providers/sendgrid/sendgrid-provider.ts";
import { SesProvider } from "../providers/ses/ses-provider.ts";
import { SmtpProvider } from "../providers/smtp/smtp-provider.ts";
import { Scheduler } from "../queue/scheduler.ts";
import { RateLimiter } from "../security/rate-limiter.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import { SendingDomains } from "../sending-domains/sending-domains.ts";
import { AdvanceAutomationRun } from "./advance-automation-run.ts";
import { Automations } from "./automations-port.ts";
import type { LoadedAutomationRun } from "./automations-port.ts";
import {
  advanceAutomationRun,
  createAutomation,
  sendAutomationStepTest,
  updateAutomation,
} from "./automations.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const AUTOMATION_ID = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02q");

const VERSION_ID = AutomationVersionIdSchema.make(
  "auv_01h455vb4pex5vsknk084sn02q"
);

const RUN_ID = AutomationRunIdSchema.make("aur_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const CONNECTION_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const SEND_STEP_ID = StepIdSchema.make("step_send");

const makeBrandKit = (
  primaryColor: string,
  extra?: {
    readonly footerAddress?: string | null;
    readonly logoUrl?: string | null;
  }
) =>
  Schema.decodeUnknownSync(BrandKitSchema)({
    accentColor: "#d4380f",
    backgroundColor: "#fafafa",
    fontFamily: "system-sans",
    footerAddress: extra?.footerAddress ?? null,
    logoUrl: extra?.logoUrl ?? null,
    primaryColor,
    socialLinks: [],
    textColor: "#111113",
  });

const readyDnsLayer = Dns.layerStatic({
  records: {
    "_dmarc.acme.example": [
      Dns.makeRecordUnsafe("TXT", { chunks: ["v=DMARC1; p=reject"] }),
    ],
    "acme.example": [
      Dns.makeRecordUnsafe("NS", {
        host: Host.domainNameFromStringUnsafe("ns1.cloudflare.com"),
      }),
      Dns.makeRecordUnsafe("TXT", {
        chunks: ["v=spf1 include:_spf.acme.example -all"],
      }),
    ],
    "s1._domainkey.acme.example": [
      Dns.makeRecordUnsafe("TXT", { chunks: ["v=DKIM1; k=rsa; p=abc"] }),
    ],
  },
});

const readySendingDomainsLayer = Layer.mock(SendingDomains, {
  find: () =>
    Effect.gen(function* findReadyDomainForTest() {
      const now = yield* DateTime.now;

      return Option.some({
        check: {
          checkedAt: now,
          dkim: [
            {
              name: "s1._domainkey.acme.example",
              problem: null,
              selector: "s1",
              status: "pass" as const,
            },
          ],
          dmarc: {
            name: "_dmarc.acme.example",
            policy: "reject",
            problem: null,
            record: "v=DMARC1; p=reject",
            status: "pass" as const,
          },
          dnsHost: "cloudflare" as const,
          dnsZoneApex: "acme.example",
          returnPath: null,
          spf: {
            name: "acme.example",
            problem: null,
            record: "v=spf1 include:_spf.acme.example -all",
            status: "pass" as const,
          },
          status: "ready" as const,
        },
        createdAt: now,
        dkimSelectors: ["s1"] as const,
        domain: "acme.example",
        id: SendingDomainIdSchema.make("sdm_01h455vb4pex5vsknk084sn02q"),
        returnPath: null,
      });
    }),
  saveCheck: (id, check) =>
    Effect.gen(function* saveDomainCheck() {
      const now = yield* DateTime.now;

      return {
        check,
        createdAt: now,
        dkimSelectors: ["s1"] as const,
        domain: "acme.example",
        id,
        returnPath: null,
      };
    }),
});

const baseLayers = (
  automationsLayer: Layer.Layer<Automations>,
  sesLayer: Layer.Layer<SesProvider>,
  organizationsLayer: Layer.Layer<Organizations>
) =>
  Layer.mergeAll(
    automationsLayer,
    sesLayer,
    organizationsLayer,
    readyDnsLayer,
    readySendingDomainsLayer,
    Layer.succeed(CurrentOrganization, { id: ORG_ID }),
    Layer.succeed(CurrentMembership, { actor: "member", role: "owner" }),
    Layer.succeed(DeploymentMode, { hosted: false }),
    Layer.succeed(PublicUrl, { origin: "https://mail.acme.example" }),
    Layer.succeed(PublicPagesUrl, {
      origin: "https://mail.acme.example",
      separateDomain: false,
    }),
    Layer.mock(MailgunProvider, {}),
    Layer.mock(LettermintProvider, {}),
    Layer.mock(PostmarkProvider, {}),
    Layer.mock(SendGridProvider, {}),
    Layer.mock(SmtpProvider, {}),
    Layer.mock(Scheduler, {}),
    Layer.mock(SignedTokens, {
      sign: (_purpose, payload) => Effect.succeed(`tok-${payload}`),
    }),
    Layer.mock(BillingAccounts, {
      isOrganizationReadOnly: () => Effect.succeed(false),
    }),
    Layer.mock(RateLimiter, {
      consume: () =>
        Effect.succeed({
          allowed: true,
          limit: 10,
          remaining: 9,
          resetSeconds: 600,
        }),
    }),
    Layer.mock(ProviderConnections, {
      takeSendSlot: () => Effect.succeed(Option.some(DateTime.makeUnsafe(0))),
      withCredentials: () =>
        Effect.succeed({
          connection: {
            createdAt: DateTime.makeUnsafe(0),
            defaultForCampaigns: true,
            defaultForTransactional: true,
            emailsPerMinute: null,
            from: { email: "news@acme.example", name: "Acme" },
            id: CONNECTION_ID,
            name: "Test SES",
            provider: "ses" as const,
            suppressionSync: {
              enabled: false,
              includeUnsubscribes: false,
              lastError: null,
              lastErrorAt: null,
              retryingCount: 0,
            },
            ses: {
              authMode: "access-key" as const,
              bouncePreflight: null,
              configurationSetName: null,
              enforcementStatus: null,
              healthCheckedAt: null,
              productionAccessEnabled: true,
              region: "us-east-1",
              roleArn: null,
              sendingEnabled: null,
              snsConfirmedAt: null,
              tenantName: null,
              tenantStatus: null,
              tenantStatusCause: null,
              tenantStatusOrigin: null,
              tenantStatusUpdatedAt: null,
            },
          },
          credentials: {
            accessKeyId: Redacted.make("test-key"),
            secretAccessKey: Redacted.make("secret"),
          },
          provider: "ses" as const,
        }),
    })
  );

describe("Automation Send Step server-side Markdown compilation", () => {
  it.effect(
    "compiles Markdown send steps server-side with Brand Kit on create and update, ignoring client-supplied smuggled HTML",
    () =>
      Effect.gen(function* testServerSideMarkdownCompilation() {
        const brandKit = makeBrandKit("#123456", {
          footerAddress: "Brand Kit Footer",
          logoUrl: "https://acme.example/logo.png",
        });

        let createdHtml = "";
        let updatedHtml = "";

        const makeAutomationResponse = () =>
          new Automation({
            createdAt: DateTime.makeUnsafe("2026-12-01T00:00:00.000Z"),
            draftDefinition: {
              entryStepId: null,
              steps: [],
              trigger: {
                eventName: "signed_up",
                kind: "event_recorded",
                reEntry: "once",
              },
            },
            id: AUTOMATION_ID,
            name: "Markdown onboarding",
            providerConnectionId: CONNECTION_ID,
            publishedVersion: null,
            publishedVersionId: null,
            status: "draft",
            updatedAt: DateTime.makeUnsafe("2026-12-01T00:00:00.000Z"),
          });

        const automationsLayer = Layer.mock(Automations, {
          create: (draft) => {
            const [first] = draft.definition.steps;

            if (first?.kind === "send") {
              createdHtml = first.html ?? "";
            }

            return Effect.succeed(makeAutomationResponse());
          },
          update: (_id, draft) => {
            const [first] = draft.definition.steps;

            if (first?.kind === "send") {
              updatedHtml = first.html ?? "";
            }

            return Effect.succeed(makeAutomationResponse());
          },
        });

        const orgLayer = Layer.mock(Organizations, {
          brandKitState: Effect.succeed(
            Option.some({ brandKit, name: "Acme Roasters" })
          ),
          isSuspended: Effect.succeed(false),
        });

        const draftPayload = {
          definition: {
            entryStepId: SEND_STEP_ID,
            steps: [
              {
                document: null,
                format: "markdown" as const,
                fromEmail: MailAddress.make("news@acme.example"),
                fromName: "Acme",
                html: "<script>alert('xss')</script><p>Smuggled HTML</p>",
                id: SEND_STEP_ID,
                kind: "send" as const,
                markdown:
                  "# Hello {{ email }}\n\n[[Confirm]](https://acme.example/go)\n\n<script>bad()</script>",
                nextStepId: null,
                preheader: null,
                providerConnectionId: CONNECTION_ID,
                replyTo: null,
                subject: "Welcome",
                text: null,
                trackClicks: false,
                trackOpens: false,
              },
            ],
            trigger: {
              eventName: "signed_up",
              kind: "event_recorded" as const,
              reEntry: "once" as const,
            },
          },
          name: "Markdown onboarding",
          providerConnectionId: CONNECTION_ID,
        };

        const layer = baseLayers(
          automationsLayer,
          Layer.mock(SesProvider, {}),
          orgLayer
        );

        yield* createAutomation(draftPayload).pipe(Effect.provide(layer));
        yield* updateAutomation(AUTOMATION_ID, draftPayload).pipe(
          Effect.provide(layer)
        );

        for (const compiled of [createdHtml, updatedHtml]) {
          assert.include(compiled, "#123456");
          assert.include(compiled, "https://acme.example/logo.png");
          assert.include(compiled, "https://acme.example/go");
          assert.include(compiled, "{{ email }}");
          assert.notInclude(compiled, "<script>");
          assert.notInclude(compiled, "Smuggled HTML");
        }
      })
  );

  it.effect(
    "recompiles Markdown with Organization Brand Kit on test-send and live execution while rejecting smuggled HTML",
    () =>
      Effect.gen(function* testSendAndLiveMarkdownCompilation() {
        const brandKitA = makeBrandKit("#112233");
        const brandKitB = makeBrandKit("#445566");

        const sentEmails: { readonly html: string; readonly text: string }[] =
          [];

        const mdStep = {
          document: null,
          format: "markdown" as const,
          fromEmail: MailAddress.make("news@acme.example"),
          fromName: "Acme",
          html: "<script>smuggled()</script>",
          id: SEND_STEP_ID,
          kind: "send" as const,
          markdown:
            "# Welcome {{ first_name | default: 'friend' }}\n\n[[Open app]](https://acme.example/app)",
          nextStepId: null,
          preheader: null,
          providerConnectionId: CONNECTION_ID,
          replyTo: null,
          subject: "Hello",
          text: null,
          trackClicks: false,
          trackOpens: false,
        };

        const activeBrandKitRef = yield* Ref.make(brandKitA);
        let sawLoadContactFields: boolean | undefined;

        const run: LoadedAutomationRun = {
          automationId: AUTOMATION_ID,
          automationProviderConnectionId: CONNECTION_ID,
          automationStatus: "active",
          contactId: CONTACT_ID,
          currentStepId: SEND_STEP_ID,
          goal: null,
          hopDepth: 0,
          organizationName: "Acme",
          postalAddress: "123 Main St",
          runId: RUN_ID,
          status: "running",
          steps: [mdStep],
          trackingDomain: null,
          trigger: {
            eventName: "signed_up",
            kind: "event_recorded",
            reEntry: "once",
          },
          triggerContext: {},
          versionId: VERSION_ID,
          wakeAt: null,
        };

        const automationsLayer = Layer.mock(Automations, {
          claimSendStep: (input) =>
            Effect.gen(function* claimWithBrandKit() {
              sawLoadContactFields = input.loadContactFields;
              const currentBrandKit = yield* Ref.get(activeBrandKitRef);

              return {
                _tag: "claimed" as const,
                brandKit: currentBrandKit,
                contactEmail: "ada@example.com",
                contactFields: { first_name: "Ada" },
                organizationName: "Acme",
                postalAddress: "123 Main St",
                trackingDomain: null,
                trackingDomainVerifiedAt: null,
              };
            }),
          get: () =>
            Effect.succeed(
              new Automation({
                createdAt: DateTime.makeUnsafe("2026-12-01T00:00:00.000Z"),
                draftDefinition: {
                  entryStepId: SEND_STEP_ID,
                  steps: [mdStep],
                  trigger: {
                    eventName: "signed_up",
                    kind: "event_recorded",
                    reEntry: "once",
                  },
                },
                id: AUTOMATION_ID,
                name: "Markdown flow",
                providerConnectionId: CONNECTION_ID,
                publishedVersion: null,
                publishedVersionId: null,
                status: "active",
                updatedAt: DateTime.makeUnsafe("2026-12-01T00:00:00.000Z"),
              })
            ),
          loadRun: () => Effect.succeed(Option.some(run)),
          preflightSendStep: () => Effect.succeed({ _tag: "ready" as const }),
          recordSendStepSent: () => Effect.succeed(false),
        });

        const sesLayer = Layer.mock(SesProvider, {
          maxSendRate: () => Effect.succeed(Option.none()),
          send: (_settings, email) => {
            sentEmails.push({
              html: email.html ?? "",
              text: email.text ?? "",
            });

            return Effect.succeed({ messageId: `msg-${sentEmails.length}` });
          },
        });

        const orgRecord = new Organization({
          brandKit: brandKitA,
          id: ORG_ID,
          grievanceOfficerContact: null,
          legalFooter: null,
          privacyNoticeUrl: null,
          name: "Acme",
          onboardingGoal: null,
          ownBillingAccount: true,
          requireTwoFactor: false,
          trackingPrivacyProfile: "standard",
          postalAddress: "123 Main St",
          preferenceCenterShowBrandLogo: true,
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
        });

        const orgLayer = Layer.mock(Organizations, {
          current: Effect.succeed(orgRecord),
          isSuspended: Effect.succeed(false),
        });

        const layer = baseLayers(automationsLayer, sesLayer, orgLayer);

        yield* sendAutomationStepTest(AUTOMATION_ID, {
          format: "markdown",
          html: "<script>evilTest()</script>",
          markdown: "# Preview\n\n[[Click]](https://acme.example/test)",
          stepId: SEND_STEP_ID,
          to: MailAddress.make("tester@example.com"),
        }).pipe(Effect.provide(layer));

        const message = new AdvanceAutomationRun({
          expectedStepId: SEND_STEP_ID,
          expectedWakeAt: null,
          organizationId: ORG_ID,
          runId: RUN_ID,
        });

        yield* advanceAutomationRun(message, 1).pipe(Effect.provide(layer));

        yield* Ref.set(activeBrandKitRef, brandKitB);
        yield* advanceAutomationRun(message, 1).pipe(Effect.provide(layer));

        assert.isTrue(sawLoadContactFields);
        assert.strictEqual(sentEmails.length, 3);

        const [testSent, liveA, liveB] = sentEmails;

        if (
          testSent === undefined ||
          liveA === undefined ||
          liveB === undefined
        ) {
          assert.fail("Expected 3 sent emails");
        }

        assert.include(testSent.html, "#112233");
        assert.include(testSent.html, "https://acme.example/test");
        assert.notInclude(testSent.html, "<script>");
        assert.include(testSent.text, "PREVIEW");

        assert.include(liveA.html, "#112233");
        assert.include(liveA.html, "Welcome Ada");
        assert.notInclude(liveA.html, "<script>");
        assert.include(liveA.text, "WELCOME ADA");

        assert.include(liveB.html, "#445566");
        assert.notInclude(liveB.html, "#112233");
      })
  );

  it.effect(
    "rejects Brand-Kit-expanded HTML exceeding 256 KB, rejects whitespace Markdown, clears markdown when switching back to html, and invalidates live cache on org rename",
    () =>
      Effect.gen(function* testMarkdownBoundsAndTransitions() {
        const largeBrandKit = makeBrandKit("#123456", {
          footerAddress: "Brand Kit Footer ".repeat(15),
          logoUrl: "https://acme.example/very-long-logo-url.png",
        });

        const baseWrapperBytes = campaignHtmlBytes(
          renderMarkdownEmailHtml("x")
        );

        const brandWrapperBytes = campaignHtmlBytes(
          renderMarkdownEmailHtml("x", {
            brandKit: largeBrandKit,
            organizationName: "Acme Roasters",
          })
        );

        const brandDelta = brandWrapperBytes - baseWrapperBytes;

        assert.isAbove(brandDelta, 100);

        const nearLimitMarkdown = "a".repeat(
          MAX_CAMPAIGN_HTML_BYTES -
            baseWrapperBytes -
            Math.floor(brandDelta / 2)
        );

        assert.isAtMost(
          campaignHtmlBytes(renderMarkdownEmailHtml(nearLimitMarkdown)),
          MAX_CAMPAIGN_HTML_BYTES
        );
        assert.isAbove(
          campaignHtmlBytes(
            renderMarkdownEmailHtml(nearLimitMarkdown, {
              brandKit: largeBrandKit,
              organizationName: "Acme Roasters",
            })
          ),
          MAX_CAMPAIGN_HTML_BYTES
        );

        let savedSwitchStep:
          | {
              readonly format?: string | undefined;
              readonly html?: string | undefined;
              readonly markdown?: string | null | undefined;
            }
          | undefined;

        const orgNameRef = yield* Ref.make("Acme Original");
        const sentHtmls: string[] = [];

        const makeStep = (
          overrides: Partial<{
            readonly format: "html" | "markdown";
            readonly html: string;
            readonly markdown: string | null;
          }>
        ) => ({
          document: null,
          format: overrides.format ?? ("markdown" as const),
          fromEmail: MailAddress.make("news@acme.example"),
          fromName: "Acme",
          html: overrides.html ?? "<p>Initial</p>",
          id: SEND_STEP_ID,
          kind: "send" as const,
          markdown:
            overrides.markdown === undefined ? "# Hello" : overrides.markdown,
          nextStepId: null,
          preheader: null,
          providerConnectionId: CONNECTION_ID,
          replyTo: null,
          subject: "Welcome",
          text: null,
          trackClicks: false,
          trackOpens: false,
        });

        const baseAutomation = new Automation({
          createdAt: DateTime.makeUnsafe("2026-12-01T00:00:00.000Z"),
          draftDefinition: {
            entryStepId: SEND_STEP_ID,
            steps: [makeStep({})],
            trigger: {
              eventName: "signed_up",
              kind: "event_recorded",
              reEntry: "once",
            },
          },
          id: AUTOMATION_ID,
          name: "Markdown bounds",
          providerConnectionId: CONNECTION_ID,
          publishedVersion: null,
          publishedVersionId: null,
          status: "active",
          updatedAt: DateTime.makeUnsafe("2026-12-01T00:00:00.000Z"),
        });

        const run: LoadedAutomationRun = {
          automationId: AUTOMATION_ID,
          automationProviderConnectionId: CONNECTION_ID,
          automationStatus: "active",
          contactId: CONTACT_ID,
          currentStepId: SEND_STEP_ID,
          goal: null,
          hopDepth: 0,
          organizationName: "Acme Original",
          postalAddress: "123 Main St",
          runId: RUN_ID,
          status: "running",
          steps: [makeStep({})],
          trackingDomain: null,
          trigger: {
            eventName: "signed_up",
            kind: "event_recorded",
            reEntry: "once",
          },
          triggerContext: {},
          versionId: VERSION_ID,
          wakeAt: null,
        };

        const automationsLayer = Layer.mock(Automations, {
          claimSendStep: () =>
            Effect.gen(function* claimWithDynamicOrgName() {
              const organizationName = yield* Ref.get(orgNameRef);

              return {
                _tag: "claimed" as const,
                brandKit: largeBrandKit,
                contactEmail: "ada@example.com",
                contactFields: {},
                organizationName,
                postalAddress: "123 Main St",
                trackingDomain: null,
                trackingDomainVerifiedAt: null,
              };
            }),
          create: () => Effect.succeed(baseAutomation),
          get: () => Effect.succeed(baseAutomation),
          loadRun: () => Effect.succeed(Option.some(run)),
          preflightSendStep: () => Effect.succeed({ _tag: "ready" as const }),
          recordSendStepSent: () => Effect.succeed(false),
          update: (_id, draft) => {
            const [first] = draft.definition.steps;

            if (first?.kind === "send") {
              savedSwitchStep = {
                format: first.format,
                html: first.html,
                markdown: first.markdown,
              };
            }

            return Effect.succeed(baseAutomation);
          },
        });

        const orgRecord = new Organization({
          brandKit: largeBrandKit,
          id: ORG_ID,
          grievanceOfficerContact: null,
          legalFooter: null,
          privacyNoticeUrl: null,
          name: "Acme Roasters",
          onboardingGoal: null,
          ownBillingAccount: true,
          requireTwoFactor: false,
          trackingPrivacyProfile: "standard",
          postalAddress: "123 Main St",
          preferenceCenterShowBrandLogo: true,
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
        });

        const orgLayer = Layer.mock(Organizations, {
          brandKitState: Effect.succeed(
            Option.some({ brandKit: largeBrandKit, name: "Acme Roasters" })
          ),
          current: Effect.succeed(orgRecord),
          isSuspended: Effect.succeed(false),
        });

        const sesLayer = Layer.mock(SesProvider, {
          maxSendRate: () => Effect.succeed(Option.none()),
          send: (_settings, email) => {
            sentHtmls.push(email.html ?? "");

            return Effect.succeed({ messageId: `msg-${sentHtmls.length}` });
          },
        });

        const layer = baseLayers(automationsLayer, sesLayer, orgLayer);

        const oversizedCreate = yield* createAutomation({
          definition: {
            entryStepId: SEND_STEP_ID,
            steps: [makeStep({ markdown: nearLimitMarkdown })],
            trigger: {
              eventName: "signed_up",
              kind: "event_recorded",
              reEntry: "once",
            },
          },
          name: "Oversized brand kit markdown",
          providerConnectionId: CONNECTION_ID,
        }).pipe(Effect.provide(layer), Effect.result);

        assert.strictEqual(oversizedCreate._tag, "Failure");

        if (oversizedCreate._tag === "Failure") {
          assert.strictEqual(
            oversizedCreate.failure._tag,
            "AutomationInvalidDefinition"
          );
        }

        const oversizedTest = yield* sendAutomationStepTest(AUTOMATION_ID, {
          format: "markdown",
          markdown: nearLimitMarkdown,
          stepId: SEND_STEP_ID,
          to: MailAddress.make("tester@example.com"),
        }).pipe(Effect.provide(layer), Effect.result);

        assert.strictEqual(oversizedTest._tag, "Failure");

        if (oversizedTest._tag === "Failure") {
          assert.strictEqual(
            oversizedTest.failure._tag,
            "AutomationInvalidDefinition"
          );
        }

        const whitespaceCreate = yield* createAutomation({
          definition: {
            entryStepId: SEND_STEP_ID,
            steps: [makeStep({ markdown: "   \n  " })],
            trigger: {
              eventName: "signed_up",
              kind: "event_recorded",
              reEntry: "once",
            },
          },
          name: "Whitespace markdown",
          providerConnectionId: CONNECTION_ID,
        }).pipe(Effect.provide(layer), Effect.result);

        assert.strictEqual(whitespaceCreate._tag, "Failure");

        yield* updateAutomation(AUTOMATION_ID, {
          definition: {
            entryStepId: SEND_STEP_ID,
            steps: [
              makeStep({
                format: "html",
                html: "<p>Back to HTML</p>",
                markdown: null,
              }),
            ],
            trigger: {
              eventName: "signed_up",
              kind: "event_recorded",
              reEntry: "once",
            },
          },
          name: "Switched back to HTML",
          providerConnectionId: CONNECTION_ID,
        }).pipe(Effect.provide(layer));

        assert.deepStrictEqual(savedSwitchStep, {
          format: "html",
          html: "<p>Back to HTML</p>",
          markdown: null,
        });

        const message = new AdvanceAutomationRun({
          expectedStepId: SEND_STEP_ID,
          expectedWakeAt: null,
          organizationId: ORG_ID,
          runId: RUN_ID,
        });

        yield* advanceAutomationRun(message, 1).pipe(Effect.provide(layer));
        yield* Ref.set(orgNameRef, "Acme Renamed");
        yield* advanceAutomationRun(message, 1).pipe(Effect.provide(layer));

        assert.strictEqual(sentHtmls.length, 2);
        assert.include(sentHtmls[0] ?? "", 'alt="Acme Original"');
        assert.include(sentHtmls[1] ?? "", 'alt="Acme Renamed"');
      })
  );

  it.effect(
    "rejects a Markdown automation draft whose compiled HTML pushes the normalized draft past 4 MiB",
    () =>
      Effect.gen(function* rejectOversizedCompiledMarkdownDraft() {
        const markdown = "a".repeat(215 * 1024);
        const stepCount = 14;

        const steps = Array.from({ length: stepCount }, (_, index) => {
          const id = StepIdSchema.make(`send_${String(index)}`);

          const nextStepId =
            index + 1 < stepCount
              ? StepIdSchema.make(`send_${String(index + 1)}`)
              : null;

          return {
            document: null,
            format: "markdown" as const,
            fromEmail: MailAddress.make("news@acme.example"),
            fromName: "Acme",
            id,
            kind: "send" as const,
            markdown,
            nextStepId,
            preheader: null,
            providerConnectionId: CONNECTION_ID,
            replyTo: null,
            subject: `Step ${String(index)}`,
            text: null,
            trackClicks: false,
            trackOpens: false,
          };
        });

        const draftPayload = {
          definition: {
            entryStepId: StepIdSchema.make("send_0"),
            steps,
            trigger: {
              eventName: "signed_up",
              kind: "event_recorded" as const,
              reEntry: "once" as const,
            },
          },
          name: "Oversized markdown draft",
          providerConnectionId: CONNECTION_ID,
        };

        assert.isBelow(
          new TextEncoder().encode(JSON.stringify(draftPayload)).byteLength,
          MAX_AUTOMATION_DRAFT_BYTES
        );

        let createCalled = false;

        const layer = baseLayers(
          Layer.mock(Automations, {
            create: () =>
              Effect.sync(() => {
                createCalled = true;

                return new Automation({
                  createdAt: DateTime.makeUnsafe("2026-11-27T10:00:00Z"),
                  draftDefinition: {
                    entryStepId: StepIdSchema.make("send_0"),
                    goal: null,
                    steps: [],
                    trigger: {
                      eventName: "signed_up",
                      kind: "event_recorded",
                      reEntry: "once",
                    },
                  },
                  id: AUTOMATION_ID,
                  name: draftPayload.name,
                  providerConnectionId: CONNECTION_ID,
                  publishedVersion: null,
                  publishedVersionId: null,
                  status: "draft",
                  updatedAt: DateTime.makeUnsafe("2026-11-27T10:00:00Z"),
                });
              }),
          }),
          Layer.mock(SesProvider, {}),
          Layer.mock(Organizations, {
            brandKitState: Effect.succeed(
              Option.some({
                brandKit: makeBrandKit("#123456"),
                name: "Acme",
              })
            ),
            isSuspended: Effect.succeed(false),
          })
        );

        const error = yield* createAutomation(draftPayload).pipe(
          Effect.provide(layer),
          Effect.flip
        );

        assert.strictEqual(error._tag, "AutomationInvalidDefinition");
        assert.isFalse(createCalled);
      })
  );
});
