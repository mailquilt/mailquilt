import { assert, describe, it } from "@effect/vitest";
import {
  Campaign,
  CampaignHtml,
  CampaignIdSchema,
  ContactIdSchema,
  DEFAULT_BRAND_KIT,
  ListIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  RECIPIENT_EMAIL_FOOTER_COPY,
  SmtpConnection,
  UserIdSchema,
} from "@repo/domain";
import type { Organization, RecipientLocale } from "@repo/domain";
import { DateTime, Effect, Layer, Option, Ref } from "effect";
import { Dns } from "effect/net";

import { CurrentUser } from "../account/current-user.ts";
import { AddressVerifier } from "../address-checks/address-verifier.ts";
import { Integrations } from "../address-checks/integrations.ts";
import { Automations } from "../automations/automations.ts";
import { BillingAccounts } from "../billing/billing.ts";
import { ContactImports } from "../contacts/contact-imports.ts";
import { Contacts } from "../contacts/contacts.ts";
import { DeliveryFeedback } from "../delivery/delivery-feedback.ts";
import {
  DeploymentMode,
  PublicPagesUrl,
  PublicUrl,
} from "../instance/instance-config.ts";
import { SystemMailer } from "../instance/system-mailer.ts";
import { Confirmations } from "../lists/confirmations.ts";
import { CurrentMembership } from "../organizations/current-membership.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { OutboundWebhooks } from "../outbound-webhooks/outbound-webhooks.ts";
import { LettermintProvider } from "../providers/lettermint/lettermint-provider.ts";
import { MailgunProvider } from "../providers/mailgun/mailgun-provider.ts";
import { PostmarkProvider } from "../providers/postmark/postmark-provider.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import type { OutgoingEmail } from "../providers/provider-port.ts";
import { SendGridProvider } from "../providers/sendgrid/sendgrid-provider.ts";
import { SesProvider } from "../providers/ses/ses-provider.ts";
import { ImapClient } from "../providers/smtp/imap-client.ts";
import { SmtpBounceMailboxes } from "../providers/smtp/smtp-bounce-mailboxes.ts";
import { SmtpProvider } from "../providers/smtp/smtp-provider.ts";
import { Queue } from "../queue/queue.ts";
import { Scheduler } from "../queue/scheduler.ts";
import { RateLimiter } from "../security/rate-limiter.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import { SendingDomains } from "../sending-domains/sending-domains.ts";
import { createTemplate, Templates } from "../templates/templates.ts";
import { TransactionalMessages } from "../transactional/transactional-messages.ts";
import { SendCampaignBatch } from "./campaign-jobs.ts";
import {
  Campaigns,
  createCampaign,
  handleQueueMessage,
  preflightCampaign,
  previewCampaign,
} from "./campaigns.ts";
import type { CampaignBatch } from "./campaigns.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const CMP_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const CNT_EN = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn001");
const CNT_DE = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn002");
const CNT_AR = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn003");
const NOW = DateTime.makeUnsafe("2026-12-30T10:00:00Z");

const TEST_ORG: Organization = {
  brandKit: null,
  id: ORG_ID,
  legalFooter: null,
  name: "Fernhill Coffee",
  onboardingGoal: null,
  ownBillingAccount: true,
  postalAddress: "412 Cedar Lane\nPortland, OR 97205",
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
};

const MULTILINGUAL_CAMPAIGN = new Campaign({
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
  from: { email: "hello@fernhill.example", name: "Fernhill Coffee" },
  html: CampaignHtml.make("<html><body><p>Autumn harvest</p></body></html>"),
  id: CMP_ID,
  listIds: [LIST_ID],
  localeVariants: [
    {
      html: CampaignHtml.make("<html><body><p>Herbst-Ernte</p></body></html>"),
      locale: "de",
      markdown: null,
      preheader: "Frisch geröstet",
      subject: "Herbst-Ernte",
    },
    {
      html: CampaignHtml.make("<html><body><p>محصول الخريف</p></body></html>"),
      locale: "ar",
      markdown: null,
      preheader: "محمصة طازجة",
      subject: "محصول الخريف",
    },
  ],
  markdown: null,
  pauseDetail: null,
  pauseReason: null,
  preheader: "Freshly roasted",
  providerConnectionId: CONN_ID,
  publishedToArchive: false,
  recipients: { failed: 0, sent: 0, total: 3 },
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
  status: "sending",
  subject: "Autumn harvest",
  trackClicks: false,
  trackOpens: false,
  utmConfig: null,
  warmupCurrentDayLimit: null,
  warmupDay: null,
  warmupDaySentCount: 0,
  warmupNextSliceAt: null,
  warmupRamp: null,
});

const baseLayers = Layer.mergeAll(
  Layer.succeed(DeploymentMode, { hosted: false }),
  Layer.succeed(PublicUrl, new URL("https://mail.fernhill.example")),
  Layer.succeed(PublicPagesUrl, {
    origin: "https://pages.fernhill.example",
    separateDomain: true,
  }),
  Layer.mock(SignedTokens, {
    sign: () => Effect.succeed("signed.tok"),
  }),
  Layer.succeed(CurrentOrganization, { id: ORG_ID }),
  Layer.succeed(CurrentUser, {
    email: "owner@fernhill.example",
    id: UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02q"),
    ipAddress: Option.none(),
    signedInAt: NOW,
  }),
  Layer.succeed(CurrentMembership, {
    actor: "member",
    role: "owner",
  }),
  Layer.mock(Contacts, {}),
  Layer.mock(Dns.Dns, {}),
  Layer.mock(ImapClient, {}),
  Layer.mock(SmtpBounceMailboxes, {}),
  Layer.mock(OutboundWebhooks, {
    createDeliveriesForEvent: () => Effect.succeed(0),
  }),
  Layer.mock(Queue, { enqueue: () => Effect.void }),
  Layer.mock(Scheduler, { schedule: () => Effect.void }),
  Layer.mock(RateLimiter, {}),
  Layer.mock(SendingDomains, {}),
  Layer.mock(AddressVerifier, {}),
  Layer.mock(Integrations, {}),
  Layer.mock(Automations, {}),
  Layer.mock(BillingAccounts, {}),
  Layer.mock(ContactImports, {}),
  Layer.mock(DeliveryFeedback, {}),
  Layer.mock(SystemMailer, {}),
  Layer.mock(Confirmations, {}),
  Layer.mock(LettermintProvider, {}),
  Layer.mock(MailgunProvider, {}),
  Layer.mock(PostmarkProvider, {}),
  Layer.mock(SendGridProvider, {}),
  Layer.mock(SesProvider, {}),
  Layer.mock(TransactionalMessages, {})
);

describe("multilingual campaigns", () => {
  it.effect(
    "delivers each recipient's resolved locale variant with matching localized footer and RTL direction",
    () =>
      Effect.gen(function* testMultilingualBatchDelivery() {
        const sentEmails = yield* Ref.make<OutgoingEmail[]>([]);

        const batch: CampaignBatch = {
          defaultLocale: "en",
          from: { email: "hello@fernhill.example", name: "Fernhill Coffee" },
          html: "<html><body><p>Autumn harvest</p></body></html>",
          legalFooter: null,
          localeVariants: new Map([
            [
              "de",
              {
                html: "<html><body><p>Herbst-Ernte</p></body></html>",
                preheader: "Frisch geröstet",
                subject: "Herbst-Ernte",
              },
            ],
            [
              "ar",
              {
                html: "<html><body><p>محصول الخريف</p></body></html>",
                preheader: "محمصة طازجة",
                subject: "محصول الخريف",
              },
            ],
          ]),
          organizationName: "Fernhill Coffee",
          postalAddress: "412 Cedar Lane\nPortland, OR 97205",
          preheader: "Freshly roasted",
          providerConnectionId: CONN_ID,
          recipientLocale: "en",
          recipients: [
            {
              contactId: CNT_EN,
              email: "en@example.com",
              fields: {},
              resolvedLocale: "en",
            },
            {
              contactId: CNT_DE,
              email: "de@example.com",
              fields: {},
              resolvedLocale: "de",
            },
            {
              contactId: CNT_AR,
              email: "ar@example.com",
              fields: {},
              resolvedLocale: "ar",
            },
          ],
          replyTo: null,
          status: "sending",
          subject: "Autumn harvest",
          trackClicks: false,
          trackingDomain: null,
          trackingDomainVerifiedAt: null,
          trackOpens: false,
          utmConfig: null,
        };

        const layer = Layer.mergeAll(
          baseLayers,
          Layer.mock(Organizations, {
            current: Effect.succeed(TEST_ORG),
            isSuspended: Effect.succeed(false),
          }),
          Layer.mock(Campaigns, {
            claimBatch: (_id, ids) =>
              Effect.succeed(new Map(ids.map((id) => [id, "consents"]))),
            queuedBatch: () => Effect.succeed(Option.some(batch)),
            recordOutcomesBatch: (_id, outcomes) =>
              Effect.succeed({
                autoPaused: Option.none(),
                recordedSent: outcomes.length,
              }),
            settleBatch: () => Effect.succeed({ unsettled: false }),
          }),
          Layer.mock(ProviderConnections, {
            withCredentials: () =>
              Effect.succeed({
                connection: new SmtpConnection({
                  bounceMailbox: null,
                  createdAt: NOW,
                  defaultForCampaigns: true,
                  defaultForTransactional: false,
                  emailsPerMinute: null,
                  from: {
                    email: "hello@fernhill.example",
                    name: "Fernhill Coffee",
                  },
                  id: CONN_ID,
                  name: "SMTP",
                  provider: "smtp",
                  signsIn: false,
                  smtp: {
                    host: "smtp.example.com",
                    port: 587,
                    security: "starttls",
                  },
                  webhookConfigured: false,
                }),
                credentials: Option.none(),
                provider: "smtp" as const,
              }),
          }),
          Layer.mock(SmtpProvider, {
            send: (_conn, email) =>
              Ref.update(sentEmails, (items) => [...items, email]).pipe(
                Effect.as({ messageId: `msg_${email.to}` })
              ),
          })
        );

        yield* handleQueueMessage(
          new SendCampaignBatch({
            batch: 0,
            campaignId: CMP_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(Effect.provide(layer));

        const delivered = yield* Ref.get(sentEmails);

        assert.strictEqual(delivered.length, 3);

        const byTo = new Map(delivered.map((mail) => [mail.to, mail]));
        const enMail = byTo.get("en@example.com");
        const deMail = byTo.get("de@example.com");
        const arMail = byTo.get("ar@example.com");

        assert.strictEqual(enMail?.subject, "Autumn harvest");
        assert.include(
          enMail?.html ?? "",
          RECIPIENT_EMAIL_FOOTER_COPY.en.unsubscribeLink
        );

        assert.strictEqual(deMail?.subject, "Herbst-Ernte");
        assert.include(deMail?.html ?? "", '<html lang="de">');
        assert.include(
          deMail?.html ?? "",
          RECIPIENT_EMAIL_FOOTER_COPY.de.unsubscribeLink
        );

        assert.strictEqual(arMail?.subject, "محصول الخريف");
        assert.include(arMail?.html ?? "", '<html lang="ar" dir="rtl">');
        assert.include(
          arMail?.html ?? "",
          RECIPIENT_EMAIL_FOOTER_COPY.ar.unsubscribeLink
        );
      })
  );

  it.effect(
    "computes locale breakdown with exact, regional prefix, and fallback counts on preflight and previews requested locale",
    () =>
      Effect.gen(function* testPreflightAndPreviewLocales() {
        const layer = Layer.mergeAll(
          baseLayers,
          Layer.mock(Organizations, {
            current: Effect.succeed(TEST_ORG),
          }),
          Layer.mock(Campaigns, {
            get: () => Effect.succeed(MULTILINGUAL_CAMPAIGN),
            localeAudienceCounts: () =>
              Effect.succeed([
                { count: 100, locale: "en" },
                { count: 25, locale: null },
                { count: 10, locale: "ja" },
                { count: 60, locale: "de" },
                { count: 15, locale: "de-AT" },
                { count: 40, locale: "ar" },
              ]),
          })
        );

        const report = yield* preflightCampaign(CMP_ID, {
          locale: "ar",
        }).pipe(Effect.provide(layer));

        assert.isDefined(report.localeBreakdown);
        assert.strictEqual(report.localeBreakdown?.length, 3);

        const enRow = report.localeBreakdown?.find((r) => r.locale === "en");
        const deRow = report.localeBreakdown?.find((r) => r.locale === "de");
        const arRow = report.localeBreakdown?.find((r) => r.locale === "ar");

        assert.deepStrictEqual(
          {
            exactCount: enRow?.exactCount,
            fallbackCount: enRow?.fallbackCount,
            totalCount: enRow?.totalCount,
          },
          { exactCount: 100, fallbackCount: 35, totalCount: 135 }
        );

        assert.deepStrictEqual(
          {
            exactCount: deRow?.exactCount,
            prefixCount: deRow?.prefixCount,
            samplePrefixLocale: deRow?.samplePrefixLocale,
            totalCount: deRow?.totalCount,
          },
          {
            exactCount: 60,
            prefixCount: 15,
            samplePrefixLocale: "de-AT",
            totalCount: 75,
          }
        );

        assert.strictEqual(arRow?.totalCount, 40);
        assert.strictEqual(report.localeChecks?.length, 3);

        const arPreview = yield* previewCampaign(CMP_ID, {
          locale: "ar" satisfies RecipientLocale,
        }).pipe(Effect.provide(layer));

        assert.strictEqual(arPreview.subject, "محصول الخريف");
        assert.include(arPreview.html, '<html lang="ar" dir="rtl">');
        assert.include(
          arPreview.html,
          RECIPIENT_EMAIL_FOOTER_COPY.ar.unsubscribeLink
        );
      })
  );

  it.effect(
    "rejects creating a campaign combining A/B testing with multilingual locale variants",
    () =>
      Effect.gen(function* testAbLocaleConflict() {
        const layer = Layer.mergeAll(
          baseLayers,
          Layer.mock(Organizations, {
            current: Effect.succeed(TEST_ORG),
          }),
          Layer.mock(Campaigns, {})
        );

        const exit = yield* Effect.exit(
          createCampaign({
            abTest: {
              axis: "subject_preheader",
              variants: [
                { id: "A", subject: "Subject A" },
                { id: "B", subject: "Subject B" },
              ],
            },
            defaultLocale: "en",
            html: CampaignHtml.make("<p>Hello</p>"),
            localeVariants: [
              {
                html: CampaignHtml.make("<p>Hallo</p>"),
                locale: "de",
                subject: "Hallo",
              },
            ],
            providerConnectionId: null,
            subject: "Subject A",
            trackClicks: true,
          }).pipe(Effect.provide(layer))
        );

        assert.strictEqual(exit._tag, "Failure");
      })
  );

  it.effect(
    "returns typed InvalidTemplateContent when a Markdown locale variant plus brandKit exceeds HTML byte limit",
    () =>
      Effect.gen(function* testMarkdownBrandKitVariantOverflow() {
        const brandedOrg: Organization = {
          ...TEST_ORG,
          brandKit: {
            ...DEFAULT_BRAND_KIT,
            footerAddress: "Fernhill Coffee Roasters, 412 Cedar Lane, Portland",
            logoUrl: "https://cdn.fernhill.example/logo.png",
            socialLinks: [
              { label: "Website", url: "https://fernhill.example" },
              { label: "Blog", url: "https://blog.fernhill.example" },
            ],
          },
        };

        const layer = Layer.mergeAll(
          baseLayers,
          Layer.mock(Organizations, {
            brandKitState: Effect.succeed(
              Option.some({
                brandKit: brandedOrg.brandKit,
                name: brandedOrg.name,
              })
            ),
            current: Effect.succeed(brandedOrg),
          }),
          Layer.mock(Templates, {})
        );

        const oversizedMarkdown = `# Hallo\n\n${"a".repeat(258 * 1024)}`;

        const failure = yield* Effect.flip(
          createTemplate({
            defaultLocale: "en",
            format: "markdown",
            localeVariants: [
              {
                locale: "de",
                markdown: oversizedMarkdown,
                subject: "Zu groß",
              },
            ],
            markdown: "# Hello\n\nShort English body.",
            name: "Branded Markdown Template",
            subject: "Hello",
          }).pipe(Effect.provide(layer))
        );

        assert.strictEqual(failure._tag, "InvalidTemplateContent");
      })
  );
});
