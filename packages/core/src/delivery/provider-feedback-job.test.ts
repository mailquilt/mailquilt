import { assert, describe, it } from "@effect/vitest";
import {
  CampaignIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderWebhookDeliveryIdSchema,
  SendFailed,
  SesConnection,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";

import { PublicUrl } from "../instance/instance-config.ts";
import { SystemMailer } from "../instance/system-mailer.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { OutboundWebhooks } from "../outbound-webhooks/outbound-webhooks.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { SesProvider } from "../providers/ses/ses-provider.ts";
import { Queue, QUEUE_RETRIES } from "../queue/queue.ts";
import { DeliveryFeedback } from "./delivery-feedback.ts";
import { processProviderFeedback } from "./provider-feedback-job.ts";
import { ProcessProviderFeedback } from "./provider-feedback-message.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const SIBLING_CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02r"
);

const PLAIN_CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02s"
);

const WEBHOOK_DELIVERY_ID = ProviderWebhookDeliveryIdSchema.make(
  "pwd_01h455vb4pex5vsknk084sn02q"
);

const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const NOW = DateTime.makeUnsafe("2026-12-20T12:00:00Z");

const makeSesConnection = (id: typeof CONN_ID, tenantName: string | null) =>
  new SesConnection({
    createdAt: NOW,
    defaultForCampaigns: id === CONN_ID,
    defaultForTransactional: id === CONN_ID,
    emailsPerMinute: null,
    from: { email: "news@acme.example", name: "Acme" },
    id,
    name: tenantName === null ? "Plain SES" : `SES (${tenantName})`,
    provider: "ses",
    ses: {
      authMode: "access-key",
      bouncePreflight: null,
      configurationSetName: null,
      enforcementStatus: null,
      healthCheckedAt: null,
      productionAccessEnabled: true,
      region: "us-east-1",
      roleArn: null,
      sendingEnabled: true,
      snsConfirmedAt: null,
      tenantName,
      tenantStatus: tenantName === null ? null : "ENABLED",
      tenantStatusCause: null,
      tenantStatusOrigin: null,
      tenantStatusUpdatedAt: null,
    },
  });

describe(processProviderFeedback, () => {
  it.effect(
    "forwards additionalClaims to recordBatchWithOutcomes for multi-item batches",
    () =>
      Effect.gen(function* forwardClaimsForMultiItemBatch() {
        let receivedClaims:
          | readonly { readonly expiresAt: DateTime.Utc; readonly id: string }[]
          | undefined;

        let receivedCount = 0;

        const job = new ProcessProviderFeedback({
          additionalClaims: [{ expiresAt: NOW, id: "sig_tok_1" }],
          items: [
            {
              feedback: { kind: "hard-bounce", providerMessageId: "msg_1" },
              message: { expiresAt: NOW, id: "evt_1" },
            },
            {
              feedback: { kind: "complaint", providerMessageId: "msg_2" },
              message: { expiresAt: NOW, id: "evt_2" },
            },
          ],
          organizationId: ORG_ID,
        });

        yield* processProviderFeedback(job).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.mock(Organizations, {}),
              Layer.mock(SystemMailer, {}),
              Layer.mock(DeliveryFeedback, {
                recordBatchWithOutcomes: (items, additionalClaims) => {
                  receivedCount = items.length;
                  receivedClaims = additionalClaims;

                  return Effect.succeed({
                    autoPaused: [],
                    outcomes: [],
                    recordedCount: 0,
                  });
                },
              })
            )
          )
        );

        assert.strictEqual(receivedCount, 2);
        assert.deepStrictEqual(receivedClaims, [
          { expiresAt: NOW, id: "sig_tok_1" },
        ]);
      })
  );

  it.effect(
    "claims EventBridge sesTenantStatus atomically inside recordSesTenantStatus, forwards region, alerts owners once, and ignores replays or non-matching tenants/regions",
    () =>
      Effect.gen(function* handleTenantStatusEvent() {
        const claimed = new Set<string>();
        let separateClaimCalls = 0;

        const sentEmails: {
          readonly subject: string;
          readonly text: string;
        }[] = [];

        let alerted = false;

        const baseLayer = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(PublicUrl, { origin: "https://app.acme.example" }),
          Layer.mock(Organizations, {
            ownerEmails: Effect.succeed({
              organizationName: "Acme",
              ownerEmails: ["owner@acme.example"],
            }),
          }),
          Layer.mock(SystemMailer, {
            send: (message) =>
              Effect.sync(() => {
                sentEmails.push({
                  subject: message.subject,
                  text: message.text,
                });
              }),
          }),
          Layer.mock(DeliveryFeedback, {
            claimMessage: () =>
              Effect.sync(() => {
                separateClaimCalls += 1;

                return true;
              }),
          }),
          Layer.mock(ProviderConnections, {
            recordSesTenantStatus: (_id, input) =>
              Effect.sync(() => {
                if (input.replayMessage !== undefined) {
                  if (claimed.has(input.replayMessage.id)) {
                    return Option.none();
                  }

                  claimed.add(input.replayMessage.id);
                }

                if (
                  input.tenantName !== "client-acme" ||
                  (input.region !== undefined &&
                    input.region !== null &&
                    input.region !== "us-east-1")
                ) {
                  return Option.none();
                }

                const shouldAlert = input.status === "DISABLED" && !alerted;

                if (shouldAlert) {
                  alerted = true;
                }

                return Option.some({
                  connectionName: "Primary SES",
                  pausedCampaigns: shouldAlert
                    ? [
                        {
                          campaignId: CAMPAIGN_ID,
                          campaignSubject: "December Newsletter",
                          detail:
                            'AWS SES disabled sending for tenant "client-acme".',
                          reason: "ses-tenant-disabled" as const,
                          remaining: 150,
                        },
                      ]
                    : [],
                  region: "us-east-1",
                  shouldAlert,
                  tenantName: "client-acme",
                });
              }),
          })
        );

        const disabledJob = new ProcessProviderFeedback({
          items: [],
          organizationId: ORG_ID,
          providerConnectionId: CONN_ID,
          sesTenantStatus: {
            cause: "Bounce rate spike",
            message: { expiresAt: NOW, id: "sns-eb-disabled-1" },
            origin: "AWS_SES",
            providerConnectionId: CONN_ID,
            region: "us-east-1",
            status: "DISABLED",
            tenantName: "client-acme",
            updatedAt: NOW,
          },
        });

        const wrongRegionJob = new ProcessProviderFeedback({
          items: [],
          organizationId: ORG_ID,
          providerConnectionId: CONN_ID,
          sesTenantStatus: {
            cause: "EU region sibling",
            message: { expiresAt: NOW, id: "sns-eb-eu-2" },
            origin: "AWS_SES",
            providerConnectionId: CONN_ID,
            region: "eu-west-1",
            status: "DISABLED",
            tenantName: "client-acme",
            updatedAt: NOW,
          },
        });

        const foreignTenantJob = new ProcessProviderFeedback({
          items: [],
          organizationId: ORG_ID,
          providerConnectionId: CONN_ID,
          sesTenantStatus: {
            cause: "Sibling tenant",
            message: { expiresAt: NOW, id: "sns-eb-foreign-3" },
            origin: "AWS_SES",
            providerConnectionId: CONN_ID,
            region: "us-east-1",
            status: "DISABLED",
            tenantName: "other-org-tenant",
            updatedAt: NOW,
          },
        });

        yield* Effect.gen(function* runJobs() {
          yield* processProviderFeedback(wrongRegionJob);
          yield* processProviderFeedback(disabledJob);
          yield* processProviderFeedback(disabledJob);
          yield* processProviderFeedback(foreignTenantJob);
        }).pipe(Effect.provide(baseLayer));

        assert.strictEqual(separateClaimCalls, 0);
        assert.lengthOf(sentEmails, 2);
        assert.include(sentEmails[0]?.subject ?? "", "client-acme");
        assert.include(sentEmails[0]?.text ?? "", "Bounce rate spike");
        assert.include(sentEmails[1]?.subject ?? "", "Campaign paused");
        assert.include(sentEmails[1]?.text ?? "", "December Newsletter");
      })
  );

  it.effect(
    "best-effort syncs hard bounces and complaints to the SES tenant suppression list without failing on IAM denial",
    () =>
      Effect.gen(function* syncBounceSuppressionsBestEffort() {
        const synced: {
          readonly emailAddress: string;
          readonly reason: string;
          readonly tenantName: string | null;
        }[] = [];

        const job = new ProcessProviderFeedback({
          items: [
            {
              feedback: { kind: "hard-bounce", providerMessageId: "msg_1" },
              message: { expiresAt: NOW, id: "evt_b1" },
            },
            {
              feedback: { kind: "complaint", providerMessageId: "msg_2" },
              message: { expiresAt: NOW, id: "evt_c2" },
            },
          ],
          organizationId: ORG_ID,
          providerConnectionId: CONN_ID,
        });

        yield* processProviderFeedback(job).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.mock(Organizations, {}),
              Layer.mock(SystemMailer, {}),
              Layer.mock(DeliveryFeedback, {
                recordBatchWithOutcomes: () =>
                  Effect.succeed({
                    autoPaused: [],
                    outcomes: [
                      {
                        campaignId: CAMPAIGN_ID,
                        contactId: "cnt_1",
                        kind: "hard-bounce" as const,
                        recipientEmail: "bounce@example.com",
                        source: "campaign" as const,
                      },
                      {
                        campaignId: CAMPAIGN_ID,
                        contactId: "cnt_2",
                        kind: "complaint" as const,
                        recipientEmail: "spam@example.com",
                        source: "campaign" as const,
                      },
                    ],
                    recordedCount: 2,
                  }),
              }),
              Layer.mock(ProviderConnections, {
                all: Effect.succeed([
                  makeSesConnection(CONN_ID, "client-acme"),
                ]),
                withCredentials: () =>
                  Effect.succeed({
                    connection: makeSesConnection(CONN_ID, "client-acme"),
                    credentials: {
                      accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                      secretAccessKey: Redacted.make("secret"),
                    },
                    provider: "ses" as const,
                  }),
              }),
              Layer.mock(SesProvider, {
                putSuppressedDestination: (settings, input) => {
                  synced.push({
                    emailAddress: input.emailAddress,
                    reason: input.reason,
                    tenantName: settings.account.tenantName ?? null,
                  });

                  if (input.emailAddress === "spam@example.com") {
                    return Effect.fail(
                      new SendFailed({
                        detail: "AccessDeniedException: missing permission",
                        reason: "auth",
                      })
                    );
                  }

                  return Effect.void;
                },
              })
            )
          )
        );

        assert.deepStrictEqual(synced, [
          {
            emailAddress: "bounce@example.com",
            reason: "BOUNCE",
            tenantName: "client-acme",
          },
          {
            emailAddress: "spam@example.com",
            reason: "COMPLAINT",
            tenantName: "client-acme",
          },
        ]);
      })
  );

  it.effect(
    "syncs bounce and complaint suppressions to all tenant-enabled SES connections in the Organization even when a non-tenant sibling connection wins the SNS claim",
    () =>
      Effect.gen(function* syncsToAllOrgTenantSesConnections() {
        const sendingConn = makeSesConnection(CONN_ID, "client-acme");

        const siblingTenantConn = makeSesConnection(
          SIBLING_CONN_ID,
          "client-sibling"
        );

        const plainConn = makeSesConnection(PLAIN_CONN_ID, null);

        const synced: {
          readonly emailAddress: string;
          readonly reason: string;
          readonly tenantName: string | null;
        }[] = [];

        const connectionsById = new Map([
          [CONN_ID, sendingConn],
          [SIBLING_CONN_ID, siblingTenantConn],
          [PLAIN_CONN_ID, plainConn],
        ]);

        const job = new ProcessProviderFeedback({
          items: [
            {
              feedback: { kind: "hard-bounce", providerMessageId: "msg_1" },
              message: { expiresAt: NOW, id: "sns-shared-bounce-1" },
            },
          ],
          organizationId: ORG_ID,
          providerConnectionId: PLAIN_CONN_ID,
        });

        yield* processProviderFeedback(job).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.mock(Organizations, {}),
              Layer.mock(SystemMailer, {}),
              Layer.mock(DeliveryFeedback, {
                recordBatchWithOutcomes: () =>
                  Effect.succeed({
                    autoPaused: [],
                    outcomes: [
                      {
                        campaignId: CAMPAIGN_ID,
                        contactId: "cnt_1",
                        kind: "hard-bounce" as const,
                        recipientEmail: "bounce@example.com",
                        source: "campaign" as const,
                      },
                    ],
                    recordedCount: 1,
                  }),
              }),
              Layer.mock(ProviderConnections, {
                all: Effect.succeed([
                  plainConn,
                  sendingConn,
                  siblingTenantConn,
                ]),
                withCredentials: (id) => {
                  const found = connectionsById.get(id);

                  if (found === undefined) {
                    return Effect.die("unexpected connection id");
                  }

                  return Effect.succeed({
                    connection: found,
                    credentials: {
                      accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                      secretAccessKey: Redacted.make("secret"),
                    },
                    provider: "ses" as const,
                  });
                },
              }),
              Layer.mock(SesProvider, {
                putSuppressedDestination: (settings, input) =>
                  Effect.sync(() => {
                    synced.push({
                      emailAddress: input.emailAddress,
                      reason: input.reason,
                      tenantName: settings.account.tenantName ?? null,
                    });
                  }),
              })
            )
          )
        );

        assert.deepStrictEqual(synced, [
          {
            emailAddress: "bounce@example.com",
            reason: "BOUNCE",
            tenantName: "client-acme",
          },
          {
            emailAddress: "bounce@example.com",
            reason: "BOUNCE",
            tenantName: "client-sibling",
          },
        ]);
      })
  );

  it.effect(
    "isolates transient OutboundWebhooks.activeSubscribedEvents failures after marking incoming provider webhook processed so tapCause never overwrites status to failed",
    () =>
      Effect.gen(function* isolatesOutboundWebhookEmissionFailure() {
        let processedCalls = 0;
        let failedCalls = 0;

        const job = new ProcessProviderFeedback({
          items: [
            {
              feedback: { kind: "hard-bounce", providerMessageId: "msg_1" },
              message: { expiresAt: NOW, id: "evt_s18_4" },
            },
          ],
          organizationId: ORG_ID,
          providerConnectionId: CONN_ID,
          providerWebhookDeliveryId: WEBHOOK_DELIVERY_ID,
        });

        yield* processProviderFeedback(job, QUEUE_RETRIES + 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.mock(Organizations, {}),
              Layer.mock(SystemMailer, {}),
              Layer.mock(DeliveryFeedback, {
                recordBatchWithOutcomes: () =>
                  Effect.succeed({
                    autoPaused: [],
                    outcomes: [
                      {
                        campaignId: CAMPAIGN_ID,
                        contactId: "cnt_1",
                        kind: "hard-bounce" as const,
                        recipientEmail: "bounce@example.com",
                        source: "campaign" as const,
                      },
                    ],
                    recordedCount: 1,
                  }),
              }),
              Layer.mock(OutboundWebhooks, {
                activeSubscribedEvents: () =>
                  Effect.die(new Error("transient database failure")),
                markProviderWebhookDeliveryFailed: () =>
                  Effect.sync(() => {
                    failedCalls += 1;
                  }),
                markProviderWebhookDeliveryProcessed: () =>
                  Effect.sync(() => {
                    processedCalls += 1;
                  }),
              })
            )
          )
        );

        assert.strictEqual(processedCalls, 1);
        assert.strictEqual(failedCalls, 0);
      })
  );

  it.effect(
    "isolates transient ProviderConnections.all defects during SES tenant suppression sync so the incoming webhook is still marked processed and outbound webhooks are emitted",
    () =>
      Effect.gen(function* isolatesSesSuppressionSyncDefect() {
        let allCalls = 0;
        let processedCalls = 0;
        let failedCalls = 0;
        const emittedEvents: string[] = [];

        const job = new ProcessProviderFeedback({
          items: [
            {
              feedback: { kind: "hard-bounce", providerMessageId: "msg_1" },
              message: { expiresAt: NOW, id: "evt_ses_sync_defect_1" },
            },
          ],
          organizationId: ORG_ID,
          providerConnectionId: CONN_ID,
          providerWebhookDeliveryId: WEBHOOK_DELIVERY_ID,
        });

        yield* processProviderFeedback(job, QUEUE_RETRIES + 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.mock(Organizations, {}),
              Layer.mock(SystemMailer, {}),
              Layer.mock(Queue, {
                enqueue: () => Effect.void,
              }),
              Layer.mock(DeliveryFeedback, {
                recordBatchWithOutcomes: () =>
                  Effect.succeed({
                    autoPaused: [],
                    outcomes: [
                      {
                        campaignId: CAMPAIGN_ID,
                        contactId: "cnt_1",
                        kind: "hard-bounce" as const,
                        recipientEmail: "bounce@example.com",
                        source: "campaign" as const,
                      },
                    ],
                    recordedCount: 1,
                  }),
              }),
              Layer.mock(ProviderConnections, {
                all: Effect.suspend(() => {
                  allCalls += 1;

                  return Effect.die(new Error("transient postgres failure"));
                }),
              }),
              Layer.mock(SesProvider, {
                putSuppressedDestination: () => Effect.void,
              }),
              Layer.mock(OutboundWebhooks, {
                activeSubscribedEvents: () =>
                  Effect.succeed(new Set(["email.bounced"] as const)),
                createDeliveriesForEvent: (eventType) =>
                  Effect.sync(() => {
                    emittedEvents.push(eventType);

                    return 1;
                  }),
                markProviderWebhookDeliveryFailed: () =>
                  Effect.sync(() => {
                    failedCalls += 1;
                  }),
                markProviderWebhookDeliveryProcessed: () =>
                  Effect.sync(() => {
                    processedCalls += 1;
                  }),
              })
            )
          )
        );

        assert.strictEqual(allCalls, 1);
        assert.strictEqual(processedCalls, 1);
        assert.strictEqual(failedCalls, 0);
        assert.deepStrictEqual(emittedEvents, ["email.bounced"]);
      })
  );
});
