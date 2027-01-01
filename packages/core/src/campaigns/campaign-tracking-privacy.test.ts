import { assert, describe, it } from "@effect/vitest";
import {
  AutomationRunIdSchema,
  Campaign,
  CampaignIdSchema,
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  PlanVolumeLimitReached,
  ProviderConnectionIdSchema,
  SmtpConnection,
  StepIdSchema,
} from "@repo/domain";
import { DateTime, Deferred, Effect, Fiber, Layer, Option, Ref } from "effect";
import { Dns } from "effect/net";
import { TestClock } from "effect/testing";

import { AddressVerifier } from "../address-checks/address-verifier.ts";
import { Integrations } from "../address-checks/integrations.ts";
import { Automations } from "../automations/automations.ts";
import { BillingAccounts } from "../billing/billing.ts";
import { ContactImports } from "../contacts/contact-imports.ts";
import { DeliveryFeedback } from "../delivery/delivery-feedback.ts";
import {
  DeploymentMode,
  PublicPagesUrl,
  PublicUrl,
} from "../instance/instance-config.ts";
import { SystemMailer } from "../instance/system-mailer.ts";
import { Confirmations } from "../lists/confirmations.ts";
import { Organizations } from "../organizations/organizations.ts";
import { OutboundWebhooks } from "../outbound-webhooks/outbound-webhooks.ts";
import { LettermintProvider } from "../providers/lettermint/lettermint-provider.ts";
import { MailgunProvider } from "../providers/mailgun/mailgun-provider.ts";
import { PostmarkProvider } from "../providers/postmark/postmark-provider.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import type { OutgoingEmail } from "../providers/provider-port.ts";
import type { ProviderConnectionWithCredentials } from "../providers/provider.ts";
import { SendGridProvider } from "../providers/sendgrid/sendgrid-provider.ts";
import { SesProvider } from "../providers/ses/ses-provider.ts";
import { ImapClient } from "../providers/smtp/imap-client.ts";
import { SmtpBounceMailboxes } from "../providers/smtp/smtp-bounce-mailboxes.ts";
import { SmtpProvider } from "../providers/smtp/smtp-provider.ts";
import { Queue } from "../queue/queue.ts";
import { Scheduler } from "../queue/scheduler.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import { SendingDomains } from "../sending-domains/sending-domains.ts";
import { TransactionalMessages } from "../transactional/transactional-messages.ts";
import { SendCampaignBatch } from "./campaign-jobs.ts";
import {
  compileAutomationStepTemplate,
  compileCampaignTemplate,
  renderCompiledAutomationEmail,
  renderCompiledCampaignEmail,
} from "./campaign-render.ts";
import { Campaigns, handleQueueMessage } from "./campaigns.ts";
import type { CampaignBatch, RecipientOutcome } from "./campaigns.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID_2 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02r");
const RUN_ID = AutomationRunIdSchema.make("aur_01h455vb4pex5vsknk084sn02q");
const STEP_ID = StepIdSchema.make("step_welcome");
const CREATED_AT = DateTime.makeUnsafe("2026-12-31T00:00:00.000Z");

const UNSUB_URL = "https://pages.mailquilt.example/unsubscribe?token=u1";
const PREFS_URL = "https://pages.mailquilt.example/preferences?token=p1";

const makeSmtpConnection = (emailsPerMinute: number | null) =>
  ({
    connection: new SmtpConnection({
      bounceMailbox: null,
      createdAt: CREATED_AT,
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute,
      from: { email: "news@acme.example", name: "Acme" },
      id: CONN_ID,
      name: "SMTP",
      provider: "smtp",
      signsIn: false,
      smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
      webhookConfigured: false,
    }),
    credentials: Option.none(),
    provider: "smtp",
  }) satisfies ProviderConnectionWithCredentials;

const makePausedCampaign = () =>
  new Campaign({
    abState: null,
    abTest: null,
    archiveSlug: null,
    archivedAt: null,
    createdAt: CREATED_AT,
    defaultLocale: "en",
    document: null,
    excludedListIds: [],
    excludedSegmentIds: [],
    format: "html",
    from: { email: "news@acme.example", name: "Acme" },
    html: '<p>Hello <a href="https://example.com/offer">offer</a></p>',
    id: CAMPAIGN_ID,
    listIds: [LIST_ID],
    localeVariants: [],
    markdown: null,
    pauseDetail: null,
    pauseReason: "manual",
    preheader: null,
    providerConnectionId: CONN_ID,
    publishedToArchive: false,
    recipients: { failed: 0, sent: 0, total: 2 },
    replyTo: null,
    revision: 1,
    sampleEvaluateAt: null,
    sampleEvaluatedAt: null,
    sampleFirst: false,
    sampleSize: null,
    schedule: null,
    segmentIds: [],
    sendingStartedAt: CREATED_AT,
    sentAt: null,
    status: "paused",
    subject: "Newsletter",
    trackClicks: true,
    trackOpens: true,
    utmConfig: null,
    warmupCurrentDayLimit: null,
    warmupDay: null,
    warmupDaySentCount: 0,
    warmupNextSliceAt: null,
    warmupRamp: null,
  });

const idleBatchLayers = Layer.mergeAll(
  Layer.succeed(PublicUrl, { origin: "https://app.mailquilt.example" }),
  Layer.succeed(PublicPagesUrl, {
    origin: "https://pages.mailquilt.example",
    separateDomain: true,
  }),
  Layer.mock(SignedTokens, {
    sign: (purpose, payload) =>
      Effect.succeed(
        `${purpose}:${Buffer.from(payload, "utf-8").toString("base64url")}`
      ),
    verify: (purpose, token) => {
      const encoded = token.slice(purpose.length + 1);

      return Effect.succeed(
        Buffer.from(encoded, "base64url").toString("utf-8")
      );
    },
  }),
  Layer.mock(AddressVerifier, {}),
  Layer.mock(Integrations, {}),
  Layer.mock(Automations, {}),
  Layer.mock(ContactImports, {}),
  Layer.mock(DeliveryFeedback, {}),
  Layer.mock(SystemMailer, {}),
  Layer.mock(Confirmations, {}),
  Layer.mock(OutboundWebhooks, {}),
  Layer.mock(LettermintProvider, {}),
  Layer.mock(MailgunProvider, {}),
  Layer.mock(PostmarkProvider, {}),
  Layer.mock(SendGridProvider, {}),
  Layer.mock(SesProvider, {}),
  Layer.mock(ImapClient, {}),
  Layer.mock(SmtpBounceMailboxes, {}),
  Layer.mock(Queue, { enqueue: () => Effect.void }),
  Layer.mock(Scheduler, {}),
  Layer.mock(SendingDomains, {}),
  Layer.mock(TransactionalMessages, {}),
  Layer.mock(Dns.Dns, {})
);

const TEST_LAYER = Layer.mergeAll(
  Layer.succeed(PublicUrl, { origin: "https://app.mailquilt.example" }),
  Layer.succeed(PublicPagesUrl, {
    origin: "https://pages.mailquilt.example",
    separateDomain: true,
  }),
  Layer.mock(SignedTokens, {
    sign: (purpose, payload) =>
      Effect.succeed(
        `${purpose}:${Buffer.from(payload, "utf-8").toString("base64url")}`
      ),
    verify: (purpose, token) => {
      const encoded = token.slice(purpose.length + 1);

      return Effect.succeed(
        Buffer.from(encoded, "base64url").toString("utf-8")
      );
    },
  })
);

describe("per-recipient tracking privacy rendering", () => {
  it.effect(
    "omits open pixel and click redirects on single-pass path when denied while keeping unsubscribe and preference links, without poisoning cached template",
    () =>
      Effect.gen(function* testSinglePass() {
        const compiled = yield* compileCampaignTemplate({
          cacheKey: "privacy-single-pass-test",
          canTrack: true,
          html: '<html><body><p>Hello {{ first_name }}, <a href="https://example.com/offer">read more</a>.</p></body></html>',
          subject: "Newsletter",
          trackClicks: true,
          trackingDomain: null,
          trackOpens: true,
        });

        const privateRender = yield* renderCompiledCampaignEmail(compiled, {
          addressLine: "Acme, 1 Main St",
          campaignId: CAMPAIGN_ID,
          clickAllowed: false,
          contactId: CONTACT_ID,
          email: "private@example.com",
          fields: { first_name: "Camille" },
          openAllowed: false,
          organizationId: ORG_ID,
          preferencesUrl: PREFS_URL,
          unsubscribeUrl: UNSUB_URL,
        });

        assert.isFalse(privateRender.html.includes("/t/o?token="));
        assert.isFalse(privateRender.html.includes("/t/c?token="));
        assert.isTrue(
          privateRender.html.includes('href="https://example.com/offer"')
        );
        assert.isTrue(privateRender.html.includes(UNSUB_URL));
        assert.isTrue(privateRender.html.includes(PREFS_URL));

        const optedInRender = yield* renderCompiledCampaignEmail(compiled, {
          addressLine: "Acme, 1 Main St",
          campaignId: CAMPAIGN_ID,
          clickAllowed: true,
          contactId: CONTACT_ID,
          email: "optedin@example.com",
          fields: { first_name: "Marc" },
          openAllowed: true,
          organizationId: ORG_ID,
          preferencesUrl: PREFS_URL,
          unsubscribeUrl: UNSUB_URL,
        });

        assert.isTrue(optedInRender.html.includes("/t/o?token="));
        assert.isTrue(optedInRender.html.includes("/t/c?token="));
        assert.isTrue(optedInRender.html.includes(UNSUB_URL));
        assert.isTrue(optedInRender.html.includes(PREFS_URL));
      }).pipe(Effect.provide(TEST_LAYER))
  );

  it.effect(
    "omits open pixel and click redirects on fallback rewriteLinksForTracking path when denied",
    () =>
      Effect.gen(function* testFallbackPath() {
        const compiled = yield* compileCampaignTemplate({
          cacheKey: "privacy-fallback-test",
          canTrack: true,
          html: '<html><body><a href="https://example.com/{{ path }}">click</a></body></html>',
          subject: "Dynamic Link",
          trackClicks: true,
          trackingDomain: null,
          trackOpens: true,
        });

        const privateRender = yield* renderCompiledCampaignEmail(compiled, {
          addressLine: "Acme, 1 Main St",
          campaignId: CAMPAIGN_ID,
          clickAllowed: false,
          contactId: CONTACT_ID,
          email: "private@example.com",
          fields: { path: "guide" },
          openAllowed: false,
          organizationId: ORG_ID,
          preferencesUrl: PREFS_URL,
          unsubscribeUrl: UNSUB_URL,
        });

        assert.isFalse(privateRender.html.includes("/t/o?token="));
        assert.isFalse(privateRender.html.includes("/t/c?token="));
        assert.isTrue(
          privateRender.html.includes('href="https://example.com/guide"')
        );
        assert.isTrue(privateRender.html.includes(UNSUB_URL));
        assert.isTrue(privateRender.html.includes(PREFS_URL));
      }).pipe(Effect.provide(TEST_LAYER))
  );

  it.effect(
    "omits open pixel and click redirects for Automation send steps when denied",
    () =>
      Effect.gen(function* testAutomation() {
        const compiled = yield* compileAutomationStepTemplate({
          cacheKey: "privacy-automation-test",
          canTrack: true,
          html: '<html><body><p>Welcome! <a href="https://example.com/docs">Docs</a></p></body></html>',
          subject: "Welcome",
          text: "Welcome! Docs: https://example.com/docs",
          trackClicks: true,
          trackingDomain: null,
          trackOpens: true,
        });

        const privateRender = yield* renderCompiledAutomationEmail(compiled, {
          addressLine: "Acme, 1 Main St",
          automationRunId: RUN_ID,
          automationStepId: STEP_ID,
          clickAllowed: false,
          contactId: CONTACT_ID,
          email: "private@example.com",
          fields: {},
          openAllowed: false,
          organizationId: ORG_ID,
          preferencesUrl: PREFS_URL,
          unsubscribeUrl: UNSUB_URL,
        });

        assert.isFalse(privateRender.html.includes("/t/o?token="));
        assert.isFalse(privateRender.html.includes("/t/c?token="));
        assert.isTrue(
          privateRender.html.includes('href="https://example.com/docs"')
        );
        assert.isTrue(privateRender.html.includes(UNSUB_URL));
        assert.isTrue(privateRender.html.includes(PREFS_URL));
      }).pipe(Effect.provide(TEST_LAYER))
  );

  it.effect(
    "preserves per-Contact tracking opt-out overrides through sendCampaignBatch under standard profile",
    () =>
      Effect.gen(function* testStandardProfilePerContactOverride() {
        const sentEmails = yield* Ref.make<OutgoingEmail[]>([]);
        const recordedOutcomes: RecipientOutcome[] = [];

        const batch: CampaignBatch = {
          from: { email: "news@acme.example", name: "Acme" },
          html: '<html><body><p>Hello <a href="https://example.com/deal">deal</a></p></body></html>',
          organizationName: "Acme",
          postalAddress: "1 Main St",
          preheader: null,
          providerConnectionId: CONN_ID,
          recipients: [
            {
              clickProfilingAllowed: false,
              contactId: CONTACT_ID,
              email: "optout@example.com",
              fields: {},
              openPixelAllowed: false,
            },
            {
              clickProfilingAllowed: null,
              contactId: CONTACT_ID_2,
              email: "default@example.com",
              fields: {},
              openPixelAllowed: null,
            },
          ],
          replyTo: null,
          status: "sending",
          subject: "Weekly update",
          trackClicks: true,
          trackingDomain: null,
          trackingDomainVerifiedAt: null,
          trackingPrivacyProfile: "standard",
          trackOpens: true,
        };

        yield* handleQueueMessage(
          new SendCampaignBatch({
            batch: 0,
            campaignId: CAMPAIGN_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              idleBatchLayers,
              Layer.succeed(DeploymentMode, { hosted: false }),
              Layer.mock(Organizations, { isSuspended: Effect.succeed(false) }),
              Layer.mock(BillingAccounts, {
                checkSendVolume: () => Effect.void,
                isCurrentOrganizationReadOnly: Effect.succeed(false),
                planStatusForOrganization: () => Effect.succeed(Option.none()),
                recordAcceptedSends: () => Effect.succeed(Option.none()),
              }),
              Layer.mock(ProviderConnections, {
                withCredentials: () => Effect.succeed(makeSmtpConnection(null)),
              }),
              Layer.mock(SmtpProvider, {
                send: (_conn, email) =>
                  Ref.update(sentEmails, (list) => [...list, email]).pipe(
                    Effect.as({ messageId: `msg-${email.to}` })
                  ),
              }),
              Layer.mock(Campaigns, {
                claimBatch: (_id, ids) =>
                  Effect.succeed(
                    new Map(ids.map((id) => [id, "consents" as const]))
                  ),
                putBackBatch: () => Effect.void,
                queuedBatch: () => Effect.succeed(Option.some(batch)),
                recordOutcomesBatch: (_id, outcomes) =>
                  Effect.sync(() => {
                    recordedOutcomes.push(...outcomes);

                    return {
                      autoPaused: Option.none(),
                      recordedSent: outcomes.filter((o) => "sent" in o).length,
                    };
                  }),
                settleBatch: () => Effect.succeed({ unsettled: false }),
              })
            )
          )
        );

        const delivered = yield* Ref.get(sentEmails);
        assert.lengthOf(delivered, 2);

        const optedOutEmail = delivered.find(
          (email) => email.to === "optout@example.com"
        );

        const defaultEmail = delivered.find(
          (email) => email.to === "default@example.com"
        );

        assert.isDefined(optedOutEmail);
        assert.isDefined(defaultEmail);
        assert.notInclude(optedOutEmail?.html ?? "", "/t/o?token=");
        assert.notInclude(optedOutEmail?.html ?? "", "/t/c?token=");
        assert.include(defaultEmail?.html ?? "", "/t/o?token=");
        assert.include(defaultEmail?.html ?? "", "/t/c?token=");

        const optOutOutcome = recordedOutcomes.find(
          (o) => o.contactId === CONTACT_ID
        );

        const defaultOutcome = recordedOutcomes.find(
          (o) => o.contactId === CONTACT_ID_2
        );

        assert.strictEqual(optOutOutcome?.openTrackingEnabled, false);
        assert.strictEqual(optOutOutcome?.clickTrackingEnabled, false);
        assert.strictEqual(defaultOutcome?.openTrackingEnabled, true);
        assert.strictEqual(defaultOutcome?.clickTrackingEnabled, true);
      })
  );

  it.effect(
    "preserves per-Contact tracking opt-in overrides through sendCampaignBatch under strict_default_off profile",
    () =>
      Effect.gen(function* testStrictDefaultOffPerContactOverride() {
        const sentEmails = yield* Ref.make<OutgoingEmail[]>([]);
        const recordedOutcomes: RecipientOutcome[] = [];

        const batch: CampaignBatch = {
          from: { email: "news@acme.example", name: "Acme" },
          html: '<html><body><p>Hello <a href="https://example.com/deal">deal</a></p></body></html>',
          organizationName: "Acme",
          postalAddress: "1 Main St",
          preheader: null,
          providerConnectionId: CONN_ID,
          recipients: [
            {
              clickProfilingAllowed: true,
              contactId: CONTACT_ID,
              email: "optin@example.com",
              fields: {},
              openPixelAllowed: true,
            },
            {
              clickProfilingAllowed: null,
              contactId: CONTACT_ID_2,
              email: "default@example.com",
              fields: {},
              openPixelAllowed: null,
            },
          ],
          replyTo: null,
          status: "sending",
          subject: "Quebec newsletter",
          trackClicks: true,
          trackingDomain: null,
          trackingDomainVerifiedAt: null,
          trackingPrivacyProfile: "strict_default_off",
          trackOpens: true,
        };

        yield* handleQueueMessage(
          new SendCampaignBatch({
            batch: 0,
            campaignId: CAMPAIGN_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              idleBatchLayers,
              Layer.succeed(DeploymentMode, { hosted: false }),
              Layer.mock(Organizations, { isSuspended: Effect.succeed(false) }),
              Layer.mock(BillingAccounts, {
                checkSendVolume: () => Effect.void,
                isCurrentOrganizationReadOnly: Effect.succeed(false),
                planStatusForOrganization: () => Effect.succeed(Option.none()),
                recordAcceptedSends: () => Effect.succeed(Option.none()),
              }),
              Layer.mock(ProviderConnections, {
                withCredentials: () => Effect.succeed(makeSmtpConnection(null)),
              }),
              Layer.mock(SmtpProvider, {
                send: (_conn, email) =>
                  Ref.update(sentEmails, (list) => [...list, email]).pipe(
                    Effect.as({ messageId: `msg-${email.to}` })
                  ),
              }),
              Layer.mock(Campaigns, {
                claimBatch: (_id, ids) =>
                  Effect.succeed(
                    new Map(ids.map((id) => [id, "consents" as const]))
                  ),
                putBackBatch: () => Effect.void,
                queuedBatch: () => Effect.succeed(Option.some(batch)),
                recordOutcomesBatch: (_id, outcomes) =>
                  Effect.sync(() => {
                    recordedOutcomes.push(...outcomes);

                    return {
                      autoPaused: Option.none(),
                      recordedSent: outcomes.filter((o) => "sent" in o).length,
                    };
                  }),
                settleBatch: () => Effect.succeed({ unsettled: false }),
              })
            )
          )
        );

        const delivered = yield* Ref.get(sentEmails);
        assert.lengthOf(delivered, 2);

        const optInEmail = delivered.find(
          (email) => email.to === "optin@example.com"
        );

        const defaultEmail = delivered.find(
          (email) => email.to === "default@example.com"
        );

        assert.include(optInEmail?.html ?? "", "/t/o?token=");
        assert.include(optInEmail?.html ?? "", "/t/c?token=");
        assert.notInclude(defaultEmail?.html ?? "", "/t/o?token=");
        assert.notInclude(defaultEmail?.html ?? "", "/t/c?token=");

        const optInOutcome = recordedOutcomes.find(
          (o) => o.contactId === CONTACT_ID
        );

        const defaultOutcome = recordedOutcomes.find(
          (o) => o.contactId === CONTACT_ID_2
        );

        assert.strictEqual(optInOutcome?.openTrackingEnabled, true);
        assert.strictEqual(optInOutcome?.clickTrackingEnabled, true);
        assert.strictEqual(defaultOutcome?.openTrackingEnabled, false);
        assert.strictEqual(defaultOutcome?.clickTrackingEnabled, false);
      })
  );

  it.effect(
    "pauses and stops a campaign batch without claiming or sending when billing read-only or hard quota flips during reserveChunkSlots sleep",
    () =>
      Effect.gen(function* testReserveSlotSleepRecheck() {
        for (const mode of ["read_only", "hard_quota"] as const) {
          let isReadOnly = false;
          let hardQuotaHit = false;
          let claimCalls = 0;
          let sendCalls = 0;
          let pauseCalls = 0;
          const sleepStarted = yield* Deferred.make<boolean>();

          const batch: CampaignBatch = {
            from: { email: "news@acme.example", name: "Acme" },
            html: "<p>Hello</p>",
            organizationName: "Acme",
            postalAddress: "1 Main St",
            preheader: null,
            providerConnectionId: CONN_ID,
            recipients: [
              {
                clickProfilingAllowed: null,
                contactId: CONTACT_ID,
                email: "slot@example.com",
                fields: {},
                openPixelAllowed: null,
              },
            ],
            replyTo: null,
            status: "sending",
            subject: "Slot wait",
            trackClicks: false,
            trackingDomain: null,
            trackingDomainVerifiedAt: null,
            trackOpens: false,
          };

          const fiber = yield* handleQueueMessage(
            new SendCampaignBatch({
              batch: 0,
              campaignId: CAMPAIGN_ID,
              organizationId: ORG_ID,
            }),
            1
          ).pipe(
            Effect.provide(
              Layer.mergeAll(
                idleBatchLayers,
                Layer.succeed(DeploymentMode, { hosted: true }),
                Layer.mock(Organizations, {
                  isSuspended: Effect.succeed(false),
                }),
                Layer.mock(BillingAccounts, {
                  checkSendVolume: () =>
                    Effect.suspend(() =>
                      hardQuotaHit
                        ? Effect.fail(
                            new PlanVolumeLimitReached({
                              allowance: 1000,
                              limit: 1000,
                              plan: "agency",
                              scope: "organization",
                              sentCount: 1000,
                            })
                          )
                        : Effect.void
                    ),
                  isCurrentOrganizationReadOnly: Effect.sync(() => isReadOnly),
                  planStatusForOrganization: () =>
                    Effect.succeed(Option.none()),
                  recordAcceptedSends: () => Effect.succeed(Option.none()),
                }),
                Layer.mock(ProviderConnections, {
                  takeSendSlot: (_id, _interval, now) =>
                    Deferred.succeed(sleepStarted, true).pipe(
                      Effect.as(Option.some(DateTime.add(now, { seconds: 5 })))
                    ),
                  takeSendSlots: (_id, _interval, count, now) =>
                    Deferred.succeed(sleepStarted, true).pipe(
                      Effect.as(
                        Option.some({
                          count,
                          firstSlot: DateTime.add(now, { seconds: 5 }),
                        })
                      )
                    ),
                  withCredentials: () => Effect.succeed(makeSmtpConnection(60)),
                }),
                Layer.mock(SmtpProvider, {
                  send: () =>
                    Effect.sync(() => {
                      sendCalls += 1;

                      return { messageId: "smtp-msg" };
                    }),
                }),
                Layer.mock(Campaigns, {
                  claimBatch: (_id, ids) =>
                    Effect.sync(() => {
                      claimCalls += 1;

                      return new Map(
                        ids.map((id) => [id, "consents" as const])
                      );
                    }),
                  pause: () =>
                    Effect.sync(() => {
                      pauseCalls += 1;

                      return makePausedCampaign();
                    }),
                  putBackBatch: () => Effect.void,
                  queuedBatch: () => Effect.succeed(Option.some(batch)),
                  recordOutcomesBatch: () =>
                    Effect.succeed({
                      autoPaused: Option.none(),
                      recordedSent: 0,
                    }),
                  settleBatch: () => Effect.succeed({ unsettled: false }),
                })
              )
            ),
            Effect.forkChild
          );

          yield* Deferred.await(sleepStarted);

          if (mode === "read_only") {
            isReadOnly = true;
          } else {
            hardQuotaHit = true;
          }

          yield* TestClock.adjust("5 seconds");
          yield* Fiber.join(fiber);

          assert.strictEqual(pauseCalls, 1);
          assert.strictEqual(claimCalls, 0);
          assert.strictEqual(sendCalls, 0);
        }
      })
  );
});
