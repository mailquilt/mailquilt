import { assert, describe, it } from "@effect/vitest";
import {
  Campaign,
  CampaignIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  PlanVolumeLimitReached,
  ProviderConnectionIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer } from "effect";
import { Dns } from "effect/net";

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
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { LettermintProvider } from "../providers/lettermint/lettermint-provider.ts";
import { MailgunProvider } from "../providers/mailgun/mailgun-provider.ts";
import { PostmarkProvider } from "../providers/postmark/postmark-provider.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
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
import {
  AdvanceCampaignWarmup,
  EvaluateCampaignAbTest,
} from "./campaign-jobs.ts";
import { Campaigns, handleQueueMessage } from "./campaigns.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const CREATED_AT = DateTime.makeUnsafe("2026-11-27T10:00:00Z");

const makeCampaign = (status: Campaign["status"]) =>
  new Campaign({
    abState: null,
    abTest: null,
    archiveSlug: null,
    archivedAt: null,
    createdAt: CREATED_AT,
    document: null,
    excludedListIds: [],
    excludedSegmentIds: [],
    format: "html",
    from: { email: "news@acme.example", name: "Acme" },
    html: "<p>Hello</p>",
    id: CAMPAIGN_ID,
    listIds: [LIST_ID],
    markdown: null,
    pauseDetail: null,
    pauseReason: null,
    preheader: null,
    providerConnectionId: CONN_ID,
    publishedToArchive: false,
    recipients: { failed: 0, sent: 0, total: 10 },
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
    status,
    subject: "Subject",
    trackClicks: true,
    trackOpens: true,
    utmConfig: null,
    warmupCurrentDayLimit: null,
    warmupDay: null,
    warmupDaySentCount: 0,
    warmupNextSliceAt: null,
    warmupRamp: null,
  });

const idleLayers = Layer.mergeAll(
  Layer.succeed(PublicPagesUrl, {
    origin: "https://pages.acme.example",
    separateDomain: false,
  }),
  Layer.succeed(PublicUrl, new URL("https://app.acme.example")),
  Layer.mock(AddressVerifier, {}),
  Layer.mock(Automations, {}),
  Layer.mock(Confirmations, {}),
  Layer.mock(ContactImports, {}),
  Layer.mock(DeliveryFeedback, {}),
  Layer.mock(Dns.Dns, {}),
  Layer.mock(ImapClient, {}),
  Layer.mock(Integrations, {}),
  Layer.mock(LettermintProvider, {}),
  Layer.mock(MailgunProvider, {}),
  Layer.mock(PostmarkProvider, {}),
  Layer.mock(ProviderConnections, {}),
  Layer.mock(Queue, {}),
  Layer.mock(Scheduler, {}),
  Layer.mock(SendGridProvider, {}),
  Layer.mock(SendingDomains, {}),
  Layer.mock(SesProvider, {}),
  Layer.mock(SignedTokens, {}),
  Layer.mock(SmtpBounceMailboxes, {}),
  Layer.mock(SmtpProvider, {}),
  Layer.mock(SystemMailer, {}),
  Layer.mock(TransactionalMessages, {})
);

describe("campaign A/B and warmup pause-after-lock delegation", () => {
  it.effect(
    "delegates pauseInsteadOfDispatch into evaluateAbTest and advanceWarmupDay instead of calling pause before locking",
    () =>
      Effect.gen(function* testPauseAfterLock() {
        const calls: string[] = [];

        const testLayer = Layer.mergeAll(
          idleLayers,
          Layer.succeed(CurrentOrganization, {
            billingReadOnly: false,
            id: ORG_ID,
            suspended: false,
          }),
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.mock(Organizations, {
            isSuspended: Effect.succeed(false),
          }),
          Layer.mock(BillingAccounts, {
            checkSendVolume: () =>
              Effect.fail(
                new PlanVolumeLimitReached({
                  allowance: 1000,
                  limit: 1000,
                  plan: "starter",
                  scope: "organization",
                  sentCount: 1000,
                })
              ),
            isCurrentOrganizationReadOnly: Effect.succeed(false),
          }),
          Layer.mock(Campaigns, {
            advanceWarmupDay: (
              _id,
              _day,
              _sliceAt,
              _enqueue,
              _window,
              pauseInsteadOfDispatch
            ) =>
              Effect.sync(() => {
                calls.push(`warmup:${String(pauseInsteadOfDispatch)}`);
              }),
            evaluateAbTest: (
              _id,
              _evaluateAt,
              _enqueue,
              _window,
              pauseInsteadOfDispatch
            ) =>
              Effect.sync(() => {
                calls.push(`ab:${String(pauseInsteadOfDispatch)}`);
              }),
            pause: () =>
              Effect.sync(() => {
                calls.push("pause");

                return makeCampaign("paused");
              }),
          })
        );

        const at = DateTime.makeUnsafe("2026-12-25T13:00:00.000Z");

        yield* handleQueueMessage(
          new EvaluateCampaignAbTest({
            campaignId: CAMPAIGN_ID,
            evaluateAt: at,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(Effect.provide(testLayer));

        yield* handleQueueMessage(
          new AdvanceCampaignWarmup({
            campaignId: CAMPAIGN_ID,
            expectedDay: 1,
            organizationId: ORG_ID,
            sliceAt: at,
          }),
          1
        ).pipe(Effect.provide(testLayer));

        assert.deepStrictEqual(calls, ["ab:true", "warmup:true"]);
      })
  );
});
