import { assert, layer } from "@effect/vitest";
import { SignedTokens, signedTokensLayer } from "@repo/core";
import { PostmarkOutbox } from "@repo/core/testing";
import { SendFailed } from "@repo/domain";
import { Duration, Effect, Redacted } from "effect";
import { TestClock } from "effect/testing";

import { ownOrganization } from "./accounts.ts";
import { assertWebhookSecurityHeaders } from "./delivery-helpers.ts";
import {
  APP_URL,
  AppFetch,
  QueueWorker,
  TEST_ENCRYPTION_KEYS,
  TestApp,
} from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const postPostmarkWebhook = (
  url: string,
  body: string,
  secretHeader?: string,
  options: { readonly deliver?: boolean } = {}
) =>
  Effect.gen(function* postWebhook() {
    const fetch = yield* AppFetch;

    const headers = new Headers({
      "content-type": "application/json",
    });

    if (secretHeader !== undefined) {
      headers.set("X-Mailquilt-Webhook-Secret", secretHeader);
    }

    const response = yield* Effect.promise(() =>
      fetch(url, {
        body,
        headers,
        method: "POST",
      })
    );

    assertWebhookSecurityHeaders(response.headers);

    if (response.status === 200 && options.deliver !== false) {
      yield* (yield* QueueWorker).deliverFeedback;
    }

    return response.status;
  });

layer(TestApp, { timeout: Duration.minutes(2) })(
  "Postmark sending provider",
  (it) => {
    it.effect(
      "inspects server streams, creates a Broadcast stream, connects with 1-click auto-webhook setup, preserves sealed webhook secret on token rotation, enforces CredentialsRequired on stream change, and processes verified bounce/complaint webhooks",
      () =>
        Effect.gen(function* fullPostmarkLifecycle() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const outbox = yield* PostmarkOutbox;

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
          });

          yield* addReadySendingDomain(owner, "pm.acme.example");

          yield* outbox.setInspection({
            canConfigureWebhooks: true,
            hasBroadcastStream: false,
            provider: "postmark",
            serverName: "Acme Production",
            streams: [
              {
                id: "outbound",
                name: "Default Transactional Stream",
                streamType: "transactional",
                unsubscribeHandling: "none",
              },
            ],
          });

          const inspected = yield* client.providerConnections.inspect({
            params,
            payload: {
              credentials: { serverToken: Redacted.make("test-pm-aaaa") },
              provider: "postmark",
            },
          });

          assert.strictEqual(inspected.provider, "postmark");

          if (inspected.provider === "postmark") {
            assert.strictEqual(inspected.serverName, "Acme Production");
            assert.isFalse(inspected.hasBroadcastStream);
            assert.isTrue(inspected.canConfigureWebhooks);
          }

          const createdStream =
            yield* client.providerConnections.createPostmarkBroadcastStream({
              params,
              payload: {
                credentials: { serverToken: Redacted.make("test-pm-aaaa") },
              },
            });

          assert.deepStrictEqual(createdStream, {
            id: "broadcast",
            name: "Broadcasts",
            streamType: "broadcast",
            unsubscribeHandling: "postmark",
          });

          const created = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { serverToken: Redacted.make("test-pm-aaaa") },
              from: { email: "news@pm.acme.example", name: "Acme News" },
              name: "Postmark Broadcast",
              postmark: {
                messageStream: "broadcast",
                streamType: "broadcast",
              },
              provider: "postmark",
            },
          });

          assert.strictEqual(created.provider, "postmark");

          if (created.provider !== "postmark") {
            return;
          }

          assert.strictEqual(created.postmark.messageStream, "broadcast");
          assert.strictEqual(created.postmark.streamType, "broadcast");
          assert.isTrue(created.postmark.webhookConfigured);

          const { url: webhookUrl } =
            yield* client.providerConnections.postmarkNotificationsUrl({
              params: { ...params, providerConnectionId: created.id },
            });

          const setups = yield* outbox.webhookSetups;

          const matchingSetup = setups.find(
            (setup) =>
              setup.messageStream === "broadcast" &&
              setup.webhookUrl === webhookUrl
          );

          assert.isDefined(matchingSetup);

          const generatedSecret = Redacted.value(
            matchingSetup?.webhookSecret ?? Redacted.make("")
          );

          assert.strictEqual(generatedSecret.length, 64);

          const keptUpdate = yield* client.providerConnections.update({
            params: { ...params, providerConnectionId: created.id },
            payload: {
              from: { email: "news@pm.acme.example", name: "Acme Renamed" },
              name: "Postmark Primary",
              postmark: {
                messageStream: "broadcast",
                streamType: "broadcast",
              },
              provider: "postmark",
            },
          });

          assert.strictEqual(keptUpdate.provider, "postmark");

          if (keptUpdate.provider === "postmark") {
            assert.isTrue(keptUpdate.postmark.webhookConfigured);
          }

          const streamChangeWithoutToken = yield* client.providerConnections
            .update({
              params: { ...params, providerConnectionId: created.id },
              payload: {
                from: { email: "news@pm.acme.example" },
                name: "Postmark Primary",
                postmark: {
                  messageStream: "outbound",
                  streamType: "transactional",
                },
                provider: "postmark",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            streamChangeWithoutToken._tag,
            "CredentialsRequired"
          );

          const rotated = yield* client.providerConnections.update({
            params: { ...params, providerConnectionId: created.id },
            payload: {
              credentials: { serverToken: Redacted.make("test-pm-bbbb") },
              from: { email: "news@pm.acme.example", name: "Acme Renamed" },
              name: "Postmark Primary",
              postmark: {
                messageStream: "broadcast",
                streamType: "broadcast",
              },
              provider: "postmark",
            },
          });

          assert.strictEqual(rotated.provider, "postmark");

          if (rotated.provider === "postmark") {
            assert.isTrue(rotated.postmark.webhookConfigured);
          }

          const testSent = yield* client.providerConnections.sendTestEmail({
            params: { ...params, providerConnectionId: created.id },
            payload: { to: "check@example.com" },
          });

          assert.include(testSent.messageId, "postmark-msg-");

          const list = yield* client.lists.create({
            params,
            payload: { name: "Postmark Audience" },
          });

          yield* client.contacts.create({
            params,
            payload: { email: "bounce-pm@example.com", listIds: [list.id] },
          });

          yield* client.contacts.create({
            params,
            payload: { email: "complain-pm@example.com", listIds: [list.id] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@pm.acme.example" },
              html: "<p>Postmark campaign</p>",
              listIds: [list.id],
              providerConnectionId: created.id,
              sampleFirst: true,
              subject: "Postmark Launch",
            },
          });

          assert.isTrue(campaign.sampleFirst);

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* TestClock.withLive((yield* QueueWorker).deliverAll);

          const sentEmails = yield* outbox.sent;

          const bounceSendIdx = sentEmails.findIndex(
            (entry) =>
              entry.email.subject === "Postmark Launch" &&
              entry.email.to === "bounce-pm@example.com"
          );

          const complainSendIdx = sentEmails.findIndex(
            (entry) =>
              entry.email.subject === "Postmark Launch" &&
              entry.email.to === "complain-pm@example.com"
          );

          assert.isAtLeast(bounceSendIdx, 0);
          assert.isAtLeast(complainSendIdx, 0);

          const bounceMsgId = `postmark-msg-${bounceSendIdx + 1}`;
          const complainMsgId = `postmark-msg-${complainSendIdx + 1}`;

          const wrongTokenStatus = yield* postPostmarkWebhook(
            `${APP_URL}/api/webhooks/postmark?token=bad.token.here`,
            "{}",
            generatedSecret
          );

          assert.strictEqual(wrongTokenStatus, 404);

          const mailgunToken = yield* SignedTokens.pipe(
            Effect.flatMap((tokens) =>
              tokens.sign(
                "mailgun-notifications",
                `${params.organizationId}.${created.id}`
              )
            ),
            Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS))
          );

          const crossPurposeStatus = yield* postPostmarkWebhook(
            `${APP_URL}/api/webhooks/postmark?token=${mailgunToken}`,
            "{}",
            generatedSecret
          );

          assert.strictEqual(crossPurposeStatus, 404);

          const missingSecretStatus = yield* postPostmarkWebhook(
            webhookUrl,
            JSON.stringify({
              ID: 9001,
              MessageID: bounceMsgId,
              RecordType: "Bounce",
              Type: "HardBounce",
              TypeCode: 1,
            })
          );

          assert.strictEqual(missingSecretStatus, 403);

          const wrongSecretStatus = yield* postPostmarkWebhook(
            webhookUrl,
            JSON.stringify({
              ID: 9001,
              MessageID: bounceMsgId,
              RecordType: "Bounce",
              Type: "HardBounce",
              TypeCode: 1,
            }),
            "test-sec-bbbb"
          );

          assert.strictEqual(wrongSecretStatus, 403);

          const hardBounceBody = JSON.stringify({
            ID: 9001,
            MessageID: bounceMsgId,
            RecordType: "Bounce",
            Type: "HardBounce",
            TypeCode: 1,
          });

          const hardBounceStatus = yield* postPostmarkWebhook(
            webhookUrl,
            hardBounceBody,
            generatedSecret
          );

          assert.strictEqual(hardBounceStatus, 200);

          const duplicateStatus = yield* postPostmarkWebhook(
            webhookUrl,
            hardBounceBody,
            generatedSecret
          );

          assert.strictEqual(duplicateStatus, 200);

          const complaintStatus = yield* postPostmarkWebhook(
            webhookUrl,
            JSON.stringify({
              ID: 9002,
              MessageID: complainMsgId,
              RecordType: "SpamComplaint",
            }),
            generatedSecret
          );

          assert.strictEqual(complaintStatus, 200);

          const suppressions = yield* client.suppressions.list({
            params,
            query: {},
          });

          const byEmail = new Map(
            suppressions.suppressions.map((entry) => [
              entry.email,
              entry.reason,
            ])
          );

          assert.strictEqual(
            byEmail.get("bounce-pm@example.com"),
            "hard-bounce"
          );
          assert.strictEqual(
            byEmail.get("complain-pm@example.com"),
            "complaint"
          );

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.hardBounced, 1);
          assert.strictEqual(report.complained, 1);
        })
    );

    it.effect(
      "degrades gracefully when auto-webhook setup fails on connect, and supports manual webhook secret save and automatic repair",
      () =>
        Effect.gen(function* manualSecretAndRepairFlow() {
          const { client, params } = yield* ownOrganization;
          const outbox = yield* PostmarkOutbox;

          yield* outbox.failNextConfigureWebhooks(
            new SendFailed({ detail: "Forbidden", reason: "auth" })
          );

          const created = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { serverToken: Redacted.make("test-pm-aaaa") },
              from: { email: "news@manual.example" },
              name: "Postmark Manual",
              postmark: {
                messageStream: "outbound",
                streamType: "transactional",
              },
              provider: "postmark",
            },
          });

          assert.strictEqual(created.provider, "postmark");

          if (created.provider !== "postmark") {
            return;
          }

          assert.isFalse(created.postmark.webhookConfigured);

          const manualSecret = "test-sec-aaaa";

          const saved =
            yield* client.providerConnections.savePostmarkWebhookSecret({
              params: { ...params, providerConnectionId: created.id },
              payload: { webhookSecret: Redacted.make(manualSecret) },
            });

          assert.isTrue(saved.postmark.webhookConfigured);

          const { url: webhookUrl } =
            yield* client.providerConnections.postmarkNotificationsUrl({
              params: { ...params, providerConnectionId: created.id },
            });

          const verifiedManualStatus = yield* postPostmarkWebhook(
            webhookUrl,
            JSON.stringify({
              ID: 55,
              MessageID: "pm-delivery-1",
              RecordType: "Delivery",
            }),
            manualSecret
          );

          assert.strictEqual(verifiedManualStatus, 200);

          const repaired =
            yield* client.providerConnections.configurePostmarkWebhooks({
              params: { ...params, providerConnectionId: created.id },
            });

          assert.isTrue(repaired.webhookConfigured);
          assert.isNull(repaired.reason);
        })
    );

    it.effect(
      "answers Postmark synchronous webhook verification probes with 200 OK during Connect and automatic setup, and clears staged secrets on failure",
      () =>
        Effect.gen(function* liveProbeVerificationFlow() {
          const { client, params } = yield* ownOrganization;
          const outbox = yield* PostmarkOutbox;
          const fetch = yield* AppFetch;
          const probeStatuses: number[] = [];

          const probeHook = (input: {
            readonly webhookSecret: Redacted.Redacted<string>;
            readonly webhookUrl: string;
          }) =>
            Effect.gen(function* sendProbe() {
              const probeBody = JSON.stringify({
                ID: 42,
                MessageID: "00000000-0000-0000-0000-000000000000",
                RecordType: "Bounce",
                Type: "HardBounce",
                TypeCode: 1,
              });

              const response = yield* Effect.promise(() =>
                fetch(input.webhookUrl, {
                  body: probeBody,
                  headers: {
                    "content-type": "application/json",
                    "X-Mailquilt-Webhook-Secret": Redacted.value(
                      input.webhookSecret
                    ),
                  },
                  method: "POST",
                })
              );

              probeStatuses.push(response.status);

              if (response.status !== 200) {
                return yield* new SendFailed({
                  detail: `Postmark webhook probe received HTTP ${response.status}.`,
                  reason: "failed",
                });
              }
            });

          yield* outbox.setConfigureWebhooksHook(probeHook);

          const created = yield* Effect.ensuring(
            client.providerConnections.create({
              params,
              payload: {
                credentials: { serverToken: Redacted.make("test-pm-aaaa") },
                from: { email: "probe@example.com" },
                name: "Postmark Live Probe",
                postmark: {
                  messageStream: "broadcast",
                  streamType: "broadcast",
                },
                provider: "postmark",
              },
            }),
            outbox.setConfigureWebhooksHook(undefined)
          );

          assert.strictEqual(created.provider, "postmark");

          if (created.provider !== "postmark") {
            return;
          }

          assert.isTrue(created.postmark.webhookConfigured);
          assert.deepStrictEqual(probeStatuses, [200]);

          const unconfigured = yield* client.providerConnections.create({
            params,
            payload: {
              autoConfigureWebhook: false,
              credentials: { serverToken: Redacted.make("test-pm-aaaa") },
              from: { email: "probe2@example.com" },
              name: "Postmark Auto Setup Later",
              postmark: {
                messageStream: "outbound",
                streamType: "transactional",
              },
              provider: "postmark",
            },
          });

          assert.strictEqual(unconfigured.provider, "postmark");

          if (unconfigured.provider !== "postmark") {
            return;
          }

          assert.isFalse(unconfigured.postmark.webhookConfigured);

          yield* outbox.setConfigureWebhooksHook(probeHook);

          const setupResult = yield* Effect.ensuring(
            client.providerConnections.configurePostmarkWebhooks({
              params: { ...params, providerConnectionId: unconfigured.id },
            }),
            outbox.setConfigureWebhooksHook(undefined)
          );

          assert.isTrue(setupResult.webhookConfigured);
          assert.deepStrictEqual(probeStatuses, [200, 200]);

          const stagedFail = yield* client.providerConnections.create({
            params,
            payload: {
              autoConfigureWebhook: false,
              credentials: { serverToken: Redacted.make("test-pm-aaaa") },
              from: { email: "probe3@example.com" },
              name: "Postmark Failed Stage",
              postmark: {
                messageStream: "outbound",
                streamType: "transactional",
              },
              provider: "postmark",
            },
          });

          let stagedSecret = "";

          yield* outbox.setConfigureWebhooksHook((input) => {
            stagedSecret = Redacted.value(input.webhookSecret);

            return Effect.fail(
              new SendFailed({
                detail: "Postmark rejected webhook probe.",
                reason: "failed",
              })
            );
          });

          const failedSetup = yield* Effect.ensuring(
            client.providerConnections
              .configurePostmarkWebhooks({
                params: { ...params, providerConnectionId: stagedFail.id },
              })
              .pipe(Effect.flip),
            outbox.setConfigureWebhooksHook(undefined)
          );

          assert.strictEqual(failedSetup._tag, "SendFailed");
          assert.isAbove(stagedSecret.length, 0);

          const { url: failedUrl } =
            yield* client.providerConnections.postmarkNotificationsUrl({
              params: { ...params, providerConnectionId: stagedFail.id },
            });

          const afterFailureStatus = yield* postPostmarkWebhook(
            failedUrl,
            JSON.stringify({
              ID: 99,
              MessageID: "pm-after-fail",
              RecordType: "Bounce",
              Type: "HardBounce",
              TypeCode: 1,
            }),
            stagedSecret
          );

          assert.strictEqual(afterFailureStatus, 403);
        })
    );

    it.effect(
      "syncs Postmark SubscriptionChange unsubscribes for campaigns and existing contacts, ignores probes and reactivations, and never triggers bounces or auto-pause",
      () =>
        Effect.gen(function* subscriptionChangeSyncFlow() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const outbox = yield* PostmarkOutbox;

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
          });

          yield* addReadySendingDomain(owner, "sub.acme.example");

          const created = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { serverToken: Redacted.make("test-pm-aaaa") },
              from: { email: "news@sub.acme.example", name: "Acme News" },
              name: "Postmark SubSync",
              postmark: {
                messageStream: "broadcast",
                streamType: "broadcast",
              },
              provider: "postmark",
            },
          });

          assert.strictEqual(created.provider, "postmark");

          if (created.provider !== "postmark") {
            return;
          }

          const { url: webhookUrl } =
            yield* client.providerConnections.postmarkNotificationsUrl({
              params: { ...params, providerConnectionId: created.id },
            });

          const setups = yield* outbox.webhookSetups;

          const matchingSetup = setups.find(
            (setup) =>
              setup.messageStream === "broadcast" &&
              setup.webhookUrl === webhookUrl
          );

          assert.isDefined(matchingSetup);

          const webhookSecret = Redacted.value(
            matchingSetup?.webhookSecret ?? Redacted.make("")
          );

          const list = yield* client.lists.create({
            params,
            payload: { name: "SubSync Audience" },
          });

          const campaignContact = yield* client.contacts.create({
            params,
            payload: { email: "unsub-pm@example.com", listIds: [list.id] },
          });

          const manualContact = yield* client.contacts.create({
            params,
            payload: { email: "manual-pm@example.com", listIds: [list.id] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@sub.acme.example" },
              html: "<p>Postmark subsync campaign</p>",
              listIds: [list.id],
              providerConnectionId: created.id,
              subject: "Postmark SubSync Issue",
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* TestClock.withLive((yield* QueueWorker).deliverAll);

          const sentEmails = yield* outbox.sent;

          const unsubSendIdx = sentEmails.findIndex(
            (entry) =>
              entry.email.subject === "Postmark SubSync Issue" &&
              entry.email.to === "unsub-pm@example.com"
          );

          assert.isAtLeast(unsubSendIdx, 0);

          const unsubMsgId = `postmark-msg-${unsubSendIdx + 1}`;

          const probeStatus = yield* postPostmarkWebhook(
            webhookUrl,
            JSON.stringify({
              ChangedAt: "2026-12-20T09:00:00Z",
              MessageID: "00000000-0000-0000-0000-000000000000",
              Origin: "Recipient",
              Recipient: "john@example.com",
              RecordType: "SubscriptionChange",
              SuppressSending: true,
              SuppressionReason: "ManualSuppression",
            }),
            webhookSecret
          );

          assert.strictEqual(probeStatus, 200);

          const campaignUnsubStatus = yield* postPostmarkWebhook(
            webhookUrl,
            JSON.stringify({
              ChangedAt: "2026-12-20T09:01:00Z",
              MessageID: `<${unsubMsgId}>`,
              Origin: "Recipient",
              Recipient: "unsub-pm@example.com",
              RecordType: "SubscriptionChange",
              SuppressSending: true,
              SuppressionReason: "ManualSuppression",
            }),
            webhookSecret
          );

          assert.strictEqual(campaignUnsubStatus, 200);

          const duplicateUnsubDifferentTimestampStatus =
            yield* postPostmarkWebhook(
              webhookUrl,
              JSON.stringify({
                ChangedAt: "2026-12-20T09:01:30Z",
                MessageID: unsubMsgId,
                Origin: "Recipient",
                Recipient: "unsub-pm@example.com",
                RecordType: "SubscriptionChange",
                SuppressSending: true,
                SuppressionReason: "ManualSuppression",
              }),
              webhookSecret
            );

          assert.strictEqual(duplicateUnsubDifferentTimestampStatus, 200);

          const manualUnsubStatus = yield* postPostmarkWebhook(
            webhookUrl,
            JSON.stringify({
              ChangedAt: "2026-12-20T09:02:00Z",
              MessageID: null,
              Origin: "Customer",
              Recipient: "manual-pm@example.com",
              RecordType: "SubscriptionChange",
              SuppressSending: true,
              SuppressionReason: "ManualSuppression",
            }),
            webhookSecret
          );

          assert.strictEqual(manualUnsubStatus, 200);

          const reactivateStatus = yield* postPostmarkWebhook(
            webhookUrl,
            JSON.stringify({
              ChangedAt: "2026-12-20T09:03:00Z",
              MessageID: unsubMsgId,
              Origin: "Customer",
              Recipient: "unsub-pm@example.com",
              RecordType: "SubscriptionChange",
              SuppressSending: false,
              SuppressionReason: "ManualSuppression",
            }),
            webhookSecret
          );

          assert.strictEqual(reactivateStatus, 200);

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.unsubscribed, 1);
          assert.strictEqual(report.bounced, 0);
          assert.strictEqual(report.hardBounced, 0);
          assert.strictEqual(report.complained, 0);

          const updatedCampaignContact = yield* client.contacts.get({
            params: { ...params, contactId: campaignContact.id },
          });

          assert.isNotNull(updatedCampaignContact.optedOutAt);

          const updatedManualContact = yield* client.contacts.get({
            params: { ...params, contactId: manualContact.id },
          });

          assert.isNotNull(updatedManualContact.optedOutAt);

          const suppressions = yield* client.suppressions.list({
            params,
            query: {},
          });

          const byEmail = new Map(
            suppressions.suppressions.map((entry) => [
              entry.email,
              entry.reason,
            ])
          );

          assert.isUndefined(byEmail.get("john@example.com"));
          assert.isUndefined(byEmail.get("unsub-pm@example.com"));
          assert.isUndefined(byEmail.get("manual-pm@example.com"));

          const unsubEmail = sentEmails[unsubSendIdx]?.email;
          assert.isDefined(unsubEmail);

          const preferencesMatch =
            /href="(?<url>[^"]+\/preferences\?token=[^"]+)"/u.exec(
              unsubEmail?.html ?? ""
            );

          assert.isNotNull(preferencesMatch?.groups?.url);

          const preferencesUrl = new URL(preferencesMatch?.groups?.url ?? "");

          const subscribeUrl = `${APP_URL}/preferences/subscribe${preferencesUrl.search}`;
          const appFetch = yield* AppFetch;

          const resubscribeResponse = yield* Effect.promise(() =>
            appFetch(subscribeUrl, {
              body: `list=${encodeURIComponent(list.id)}`,
              headers: {
                "content-type": "application/x-www-form-urlencoded",
              },
              method: "POST",
              redirect: "manual",
            })
          );

          assert.strictEqual(resubscribeResponse.status, 303);

          const resubscribedContact = yield* client.contacts.get({
            params: { ...params, contactId: campaignContact.id },
          });

          assert.isNull(resubscribedContact.optedOutAt);
        })
    );

    it.effect(
      "suppresses a deleted Contact on Postmark SubscriptionChange, opts out a re-created Contact without suppressing, and ignores bracketed verification probes",
      () =>
        Effect.gen(function* deletedAndRecreatedSubscriptionChange() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const outbox = yield* PostmarkOutbox;

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
          });

          yield* addReadySendingDomain(owner, "del.acme.example");

          const created = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { serverToken: Redacted.make("test-pm-del1") },
              from: { email: "news@del.acme.example", name: "Acme News" },
              name: "Postmark Deleted SubSync",
              postmark: {
                messageStream: "broadcast",
                streamType: "broadcast",
              },
              provider: "postmark",
            },
          });

          assert.strictEqual(created.provider, "postmark");

          if (created.provider !== "postmark") {
            return;
          }

          const { url: webhookUrl } =
            yield* client.providerConnections.postmarkNotificationsUrl({
              params: { ...params, providerConnectionId: created.id },
            });

          const setups = yield* outbox.webhookSetups;

          const matchingSetup = setups.find(
            (setup) =>
              setup.messageStream === "broadcast" &&
              setup.webhookUrl === webhookUrl
          );

          assert.isDefined(matchingSetup);

          const webhookSecret = Redacted.value(
            matchingSetup?.webhookSecret ?? Redacted.make("")
          );

          const list = yield* client.lists.create({
            params,
            payload: { name: "Deleted SubSync Audience" },
          });

          const deletedContact = yield* client.contacts.create({
            params,
            payload: { email: "deleted-pm@example.com", listIds: [list.id] },
          });

          const recreatedOriginal = yield* client.contacts.create({
            params,
            payload: { email: "recreated-pm@example.com", listIds: [list.id] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@del.acme.example" },
              html: "<p>Postmark deleted contact subsync</p>",
              listIds: [list.id],
              providerConnectionId: created.id,
              subject: "Postmark Deleted SubSync Issue",
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* TestClock.withLive((yield* QueueWorker).deliverAll);

          const sentEmails = yield* outbox.sent;

          const deletedSendIdx = sentEmails.findIndex(
            (entry) =>
              entry.email.subject === "Postmark Deleted SubSync Issue" &&
              entry.email.to === "deleted-pm@example.com"
          );

          const recreatedSendIdx = sentEmails.findIndex(
            (entry) =>
              entry.email.subject === "Postmark Deleted SubSync Issue" &&
              entry.email.to === "recreated-pm@example.com"
          );

          assert.isAtLeast(deletedSendIdx, 0);
          assert.isAtLeast(recreatedSendIdx, 0);

          const deletedMsgId = `postmark-msg-${deletedSendIdx + 1}`;
          const recreatedMsgId = `postmark-msg-${recreatedSendIdx + 1}`;

          yield* client.contacts.remove({
            params: { ...params, contactId: deletedContact.id },
          });
          yield* client.contacts.remove({
            params: { ...params, contactId: recreatedOriginal.id },
          });

          const recreatedContact = yield* client.contacts.create({
            params,
            payload: { email: "recreated-pm@example.com", listIds: [list.id] },
          });

          const bracketedProbeStatus = yield* postPostmarkWebhook(
            webhookUrl,
            JSON.stringify({
              ChangedAt: "2026-12-20T10:00:00Z",
              MessageID: "<00000000-0000-0000-0000-000000000000>",
              Origin: "Recipient",
              Recipient: "probe-bracketed@example.com",
              RecordType: "SubscriptionChange",
              SuppressSending: true,
              SuppressionReason: "ManualSuppression",
            }),
            webhookSecret
          );

          assert.strictEqual(bracketedProbeStatus, 200);

          const deletedUnsubStatus = yield* postPostmarkWebhook(
            webhookUrl,
            JSON.stringify({
              ChangedAt: "2026-12-20T10:01:00Z",
              MessageID: `<${deletedMsgId}>`,
              Origin: "Recipient",
              Recipient: "deleted-pm@example.com",
              RecordType: "SubscriptionChange",
              SuppressSending: true,
              SuppressionReason: "ManualSuppression",
            }),
            webhookSecret
          );

          assert.strictEqual(deletedUnsubStatus, 200);

          const recreatedUnsubStatus = yield* postPostmarkWebhook(
            webhookUrl,
            JSON.stringify({
              ChangedAt: "2026-12-20T10:02:00Z",
              MessageID: `<${recreatedMsgId}>`,
              Origin: "Recipient",
              Recipient: "recreated-pm@example.com",
              RecordType: "SubscriptionChange",
              SuppressSending: true,
              SuppressionReason: "ManualSuppression",
            }),
            webhookSecret
          );

          assert.strictEqual(recreatedUnsubStatus, 200);

          const oversizedStatus = yield* postPostmarkWebhook(
            webhookUrl,
            " ".repeat(257 * 1024),
            webhookSecret
          );

          assert.strictEqual(oversizedStatus, 413);

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.unsubscribed, 2);
          assert.strictEqual(report.bounced, 0);
          assert.strictEqual(report.complained, 0);

          const suppressions = yield* client.suppressions.list({
            params,
            query: {},
          });

          const byEmail = new Map(
            suppressions.suppressions.map((entry) => [
              entry.email,
              entry.reason,
            ])
          );

          assert.isUndefined(byEmail.get("deleted-pm@example.com"));
          assert.isUndefined(byEmail.get("recreated-pm@example.com"));
          assert.isUndefined(byEmail.get("probe-bracketed@example.com"));

          const readdedDeleted = yield* client.contacts.create({
            params,
            payload: { email: "deleted-pm@example.com", listIds: [list.id] },
          });

          assert.strictEqual(
            readdedDeleted.suppression?.reason,
            "unsubscribed"
          );

          const updatedRecreated = yield* client.contacts.get({
            params: { ...params, contactId: recreatedContact.id },
          });

          assert.isNotNull(updatedRecreated.optedOutAt);
        })
    );
  }
);
