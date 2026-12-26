import { createHmac } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { LETTERMINT_WEBHOOK_SIGNATURE_HEADER } from "@repo/core";
import { LettermintOutbox } from "@repo/core/testing";
import { Duration, Effect, Redacted } from "effect";
import { TestClock } from "effect/testing";

import { ownOrganization } from "./accounts.ts";
import { newList } from "./campaign-emails.ts";
import {
  assertWebhookSecurityHeaders,
  suppressionReasonFor,
} from "./delivery-helpers.ts";
import { AppFetch, QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const TEST_API_TOKEN = Redacted.make("lm_aaaa_aaaa_aaaa_1111");
const TEST_ROTATED_TOKEN = Redacted.make("lm_bbbb_bbbb_bbbb_2222");
const TEST_WEBHOOK_SECRET = "lm_whsec_aaaa_aaaa_aaaa";
const TEST_ROTATED_SECRET = "lm_whsec_bbbb_bbbb_bbbb";

const signLettermintWebhook = (
  rawBody: string,
  timestampSeconds: number,
  secret = TEST_WEBHOOK_SECRET
) => {
  const digest = createHmac("sha256", secret)
    .update(`${timestampSeconds}.${rawBody}`, "utf-8")
    .digest("hex");

  return `t=${timestampSeconds},v1=${digest}`;
};

const postLettermintWebhook = (
  url: string,
  body: string,
  headersInit: Record<string, string>,
  options: { readonly deliver?: boolean } = {}
) =>
  Effect.gen(function* postWebhook() {
    const fetchFn = yield* AppFetch;

    const response = yield* Effect.promise(() =>
      fetchFn(url, {
        body,
        headers: {
          "content-type": "application/json",
          ...headersInit,
        },
        method: "POST",
      })
    );

    assertWebhookSecurityHeaders(response.headers);

    if (response.status === 200 && options.deliver !== false) {
      yield* TestClock.withLive((yield* QueueWorker).deliverFeedback);
    }

    return response.status;
  });

layer(TestApp, { timeout: Duration.minutes(2) })(
  "Lettermint EU sending provider",
  (it) => {
    it.effect(
      "inspects routes and domains, routes Campaigns through broadcastRoute and Transactional through transactionalRoute, preserves sealed webhook secret on token rotation, and enforces HMAC-SHA256 webhooks with expectedRecipient targeting",
      () =>
        Effect.gen(function* fullLettermintLifecycle() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const outbox = yield* LettermintOutbox;
          const worker = yield* QueueWorker;

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "Keizersgracht 100\n1015 CV Amsterdam" },
          });

          yield* addReadySendingDomain(owner, "eu.acme.example");

          const inspected = yield* client.providerConnections.inspect({
            params,
            payload: {
              credentials: { apiToken: TEST_API_TOKEN },
              provider: "lettermint",
            },
          });

          assert.strictEqual(inspected.provider, "lettermint");

          if (inspected.provider === "lettermint") {
            assert.isTrue(inspected.canListRoutes);
            assert.isTrue(inspected.canListDomains);
            assert.isTrue(inspected.hasBroadcastRoute);
            assert.strictEqual(inspected.routes.length, 2);
            assert.strictEqual(inspected.domains[0]?.dns.dkim, true);
            assert.strictEqual(inspected.domains[0]?.dns.spf, true);
            assert.strictEqual(inspected.domains[0]?.dns.dmarc, true);
          }

          const created = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { apiToken: TEST_API_TOKEN },
              from: { email: "news@eu.acme.example", name: "Acme EU" },
              lettermint: {
                broadcastRoute: "broadcast",
                sandboxRoute: "sandbox",
                transactionalRoute: "default",
              },
              name: "Lettermint EU",
              provider: "lettermint",
              webhookSecret: Redacted.make(TEST_WEBHOOK_SECRET),
            },
          });

          assert.strictEqual(created.provider, "lettermint");

          if (created.provider !== "lettermint") {
            return;
          }

          assert.strictEqual(created.lettermint.transactionalRoute, "default");
          assert.strictEqual(created.lettermint.broadcastRoute, "broadcast");
          assert.strictEqual(created.lettermint.sandboxRoute, "sandbox");
          assert.isTrue(created.lettermint.webhookConfigured);

          const list = yield* newList(owner, "EU Newsletter");

          yield* client.contacts.create({
            params,
            payload: { email: "subscriber@example.eu", listIds: [list.id] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@eu.acme.example", name: "Acme EU" },
              html: "<p>Hello EU subscriber</p>",
              listIds: [list.id],
              providerConnectionId: created.id,
              sampleFirst: true,
              subject: "EU Broadcast",
            },
          });

          assert.isTrue(campaign.sampleFirst);

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          const sentAfterCampaign = yield* outbox.sent;

          const campaignSend = sentAfterCampaign.find(
            (entry) => entry.email.to === "subscriber@example.eu"
          );

          assert.isDefined(campaignSend);
          assert.strictEqual(campaignSend?.route, "broadcast");

          const trx = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              cc: ["cc-bounce@example.eu"],
              html: "<p>Receipt</p>",
              providerConnectionId: created.id,
              subject: "EU Receipt",
              to: "buyer@example.eu",
            },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const sentAfterTrx = yield* outbox.sent;

          const trxSend = sentAfterTrx.find(
            (entry) => entry.email.to === "buyer@example.eu"
          );

          assert.isDefined(trxSend);
          assert.strictEqual(trxSend?.route, "default");
          assert.deepStrictEqual(trxSend?.email.cc, ["cc-bounce@example.eu"]);

          const rotated = yield* client.providerConnections.update({
            params: { ...params, providerConnectionId: created.id },
            payload: {
              credentials: { apiToken: TEST_ROTATED_TOKEN },
              from: { email: "news@eu.acme.example", name: "Acme EU" },
              lettermint: {
                broadcastRoute: "broadcast",
                sandboxRoute: "sandbox",
                transactionalRoute: "default",
              },
              name: "Lettermint EU",
              provider: "lettermint",
            },
          });

          assert.strictEqual(rotated.provider, "lettermint");

          if (rotated.provider === "lettermint") {
            assert.isTrue(rotated.lettermint.webhookConfigured);
          }

          const { url: webhookUrl } =
            yield* client.providerConnections.lettermintNotificationsUrl({
              params: { ...params, providerConnectionId: created.id },
            });

          const nowSeconds = Math.floor(Date.now() / 1000);

          const trxRecord = yield* client.transactional.get({
            params: { ...params, messageId: trx.id },
          });

          assert.isNotNull(trxRecord.providerMessageId);

          const hardBouncePayload = JSON.stringify({
            created_at: "2026-12-26T10:00:00Z",
            data: {
              message_id: trxRecord.providerMessageId,
              to: ["cc-bounce@example.eu"],
            },
            event: "message.hard_bounced",
            id: "lm-evt-hard-1",
          });

          assert.strictEqual(
            yield* postLettermintWebhook(webhookUrl, hardBouncePayload, {}),
            401
          );
          assert.strictEqual(
            yield* postLettermintWebhook(webhookUrl, hardBouncePayload, {
              [LETTERMINT_WEBHOOK_SIGNATURE_HEADER]: "t=abc,v1=bad",
            }),
            401
          );
          assert.strictEqual(
            yield* postLettermintWebhook(webhookUrl, hardBouncePayload, {
              [LETTERMINT_WEBHOOK_SIGNATURE_HEADER]: signLettermintWebhook(
                hardBouncePayload,
                nowSeconds - 301
              ),
            }),
            401
          );
          assert.strictEqual(
            yield* postLettermintWebhook(webhookUrl, hardBouncePayload, {
              [LETTERMINT_WEBHOOK_SIGNATURE_HEADER]: signLettermintWebhook(
                hardBouncePayload,
                nowSeconds,
                "lm_whsec_xxxx_xxxx_xxxx"
              ),
            }),
            401
          );

          assert.strictEqual(
            yield* postLettermintWebhook(webhookUrl, hardBouncePayload, {
              [LETTERMINT_WEBHOOK_SIGNATURE_HEADER]: signLettermintWebhook(
                hardBouncePayload,
                nowSeconds
              ),
            }),
            200
          );

          assert.strictEqual(
            yield* suppressionReasonFor(
              params.organizationId,
              "cc-bounce@example.eu"
            ),
            "hard-bounce"
          );
          assert.isNull(
            yield* suppressionReasonFor(
              params.organizationId,
              "buyer@example.eu"
            )
          );

          const complaintPayload = JSON.stringify({
            created_at: "2026-12-26T10:01:00Z",
            data: {
              message_id: `lettermint-msg-${sentAfterCampaign.length}`,
              recipient: "subscriber@example.eu",
            },
            event: "message.spam_complaint",
            id: "lm-evt-complaint-1",
          });

          assert.strictEqual(
            yield* postLettermintWebhook(webhookUrl, complaintPayload, {
              [LETTERMINT_WEBHOOK_SIGNATURE_HEADER]: signLettermintWebhook(
                complaintPayload,
                nowSeconds
              ),
            }),
            200
          );

          assert.strictEqual(
            yield* suppressionReasonFor(
              params.organizationId,
              "subscriber@example.eu"
            ),
            "complaint"
          );

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.complained, 1);

          const updatedSecret =
            yield* client.providerConnections.saveLettermintWebhookSecret({
              params: { ...params, providerConnectionId: created.id },
              payload: { webhookSecret: Redacted.make(TEST_ROTATED_SECRET) },
            });

          assert.isTrue(updatedSecret.lettermint.webhookConfigured);

          const removedSecret =
            yield* client.providerConnections.removeLettermintWebhookSecret({
              params: { ...params, providerConnectionId: created.id },
            });

          assert.isFalse(removedSecret.lettermint.webhookConfigured);

          assert.strictEqual(
            yield* postLettermintWebhook(webhookUrl, complaintPayload, {
              [LETTERMINT_WEBHOOK_SIGNATURE_HEADER]: signLettermintWebhook(
                complaintPayload,
                nowSeconds,
                TEST_ROTATED_SECRET
              ),
            }),
            401
          );

          const fetchFn = yield* AppFetch;

          const compressedResponse = yield* Effect.promise(() =>
            fetchFn(webhookUrl, {
              body: complaintPayload,
              headers: {
                "content-encoding": "gzip",
                "content-type": "application/json",
              },
              method: "POST",
            })
          );

          assert.strictEqual(compressedResponse.status, 415);

          const badTokenResponse = yield* Effect.promise(() =>
            fetchFn(
              webhookUrl.replace(/\?token=.*$/u, "?token=1.invalid.token"),
              {
                body: complaintPayload,
                headers: { "content-type": "application/json" },
                method: "POST",
              }
            )
          );

          assert.strictEqual(badTokenResponse.status, 404);
        })
    );

    it.effect(
      "fails marketing Campaigns clearly when a Lettermint connection has no broadcastRoute configured",
      () =>
        Effect.gen(function* testBroadcastRouteRequired() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const worker = yield* QueueWorker;

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "Keizersgracht 100\n1015 CV Amsterdam" },
          });

          yield* addReadySendingDomain(owner, "trx-only.acme.example");

          const conn = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { apiToken: TEST_API_TOKEN },
              from: { email: "no-reply@trx-only.acme.example" },
              lettermint: {
                broadcastRoute: null,
                transactionalRoute: "default",
              },
              name: "Lettermint Transactional Only",
              provider: "lettermint",
            },
          });

          const list = yield* newList(owner, "Updates");

          yield* client.contacts.create({
            params,
            payload: { email: "person@example.eu", listIds: [list.id] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "no-reply@trx-only.acme.example" },
              html: "<p>Hello</p>",
              listIds: [list.id],
              providerConnectionId: conn.id,
              subject: "Should fail without broadcastRoute",
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          const issues = yield* client.campaigns.issues({
            params: { ...params, campaignId: campaign.id },
            query: { type: "failed" },
          });

          assert.strictEqual(issues.issues.length, 1);
          assert.include(issues.issues[0]?.reason ?? "", "Broadcast route");
        })
    );

    it.effect(
      "enforces 422 CredentialsRequired on route changes with kept credentials and resets webhookConfigured on re-authorized route changes",
      () =>
        Effect.gen(function* testRouteChangeReauthorization() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;

          const created = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { apiToken: TEST_API_TOKEN },
              from: { email: "news@route-guard.acme.example" },
              lettermint: {
                broadcastRoute: "broadcast",
                sandboxRoute: "sandbox",
                transactionalRoute: "default",
              },
              name: "Lettermint Route Guard",
              provider: "lettermint",
              webhookSecret: Redacted.make(TEST_WEBHOOK_SECRET),
            },
          });

          const connParams = { ...params, providerConnectionId: created.id };

          const keptSameRoutes = yield* client.providerConnections.update({
            params: connParams,
            payload: {
              from: { email: "news@route-guard.acme.example", name: "Renamed" },
              lettermint: {
                broadcastRoute: "broadcast",
                sandboxRoute: "sandbox",
                transactionalRoute: "default",
              },
              name: "Lettermint Renamed",
              provider: "lettermint",
            },
          });

          assert.strictEqual(keptSameRoutes.provider, "lettermint");

          if (keptSameRoutes.provider === "lettermint") {
            assert.isTrue(keptSameRoutes.lettermint.webhookConfigured);
          }

          for (const nextRoutes of [
            {
              broadcastRoute: "broadcast",
              sandboxRoute: "sandbox",
              transactionalRoute: "transactional-v2",
            },
            {
              broadcastRoute: "marketing-v2",
              sandboxRoute: "sandbox",
              transactionalRoute: "default",
            },
            {
              broadcastRoute: "broadcast",
              sandboxRoute: "staging-v2",
              transactionalRoute: "default",
            },
          ]) {
            const rejected = yield* Effect.flip(
              client.providerConnections.update({
                params: connParams,
                payload: {
                  from: { email: "news@route-guard.acme.example" },
                  lettermint: nextRoutes,
                  name: "Lettermint Renamed",
                  provider: "lettermint",
                },
              })
            );

            assert.strictEqual(rejected._tag, "CredentialsRequired");
          }

          const updatedWithToken = yield* client.providerConnections.update({
            params: connParams,
            payload: {
              credentials: { apiToken: TEST_ROTATED_TOKEN },
              from: { email: "news@route-guard.acme.example" },
              lettermint: {
                broadcastRoute: "marketing-v2",
                sandboxRoute: "sandbox",
                transactionalRoute: "default",
              },
              name: "Lettermint Renamed",
              provider: "lettermint",
            },
          });

          assert.strictEqual(updatedWithToken.provider, "lettermint");

          if (updatedWithToken.provider === "lettermint") {
            assert.strictEqual(
              updatedWithToken.lettermint.broadcastRoute,
              "marketing-v2"
            );
            assert.isFalse(updatedWithToken.lettermint.webhookConfigured);
          }
        })
    );

    it.effect(
      "guards multi-recipient data.to, disambiguates missing-ID replays per recipient, enforces 413 body cap, and clears webhookSecret on provider switch",
      () =>
        Effect.gen(function* testWebhookEdgeCasesAndProviderSwitch() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const worker = yield* QueueWorker;
          const fetchFn = yield* AppFetch;

          yield* addReadySendingDomain(owner, "edges.acme.example");

          const conn = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { apiToken: TEST_API_TOKEN },
              from: { email: "alerts@edges.acme.example" },
              lettermint: {
                broadcastRoute: "broadcast",
                transactionalRoute: "default",
              },
              name: "Lettermint Edges",
              provider: "lettermint",
              webhookSecret: Redacted.make(TEST_WEBHOOK_SECRET),
            },
          });

          const connParams = { ...params, providerConnectionId: conn.id };

          const { url: webhookUrl } =
            yield* client.providerConnections.lettermintNotificationsUrl({
              params: connParams,
            });

          const nowSeconds = Math.floor(Date.now() / 1000);

          const oversizedBody = JSON.stringify({
            data: { message_id: "lm-big", pad: "a".repeat(265_000) },
            event: "message.hard_bounced",
            id: "lm-evt-big",
          });

          const oversizedResponse = yield* Effect.promise(() =>
            fetchFn(webhookUrl, {
              body: oversizedBody,
              headers: {
                "content-type": "application/json",
                [LETTERMINT_WEBHOOK_SIGNATURE_HEADER]: signLettermintWebhook(
                  oversizedBody,
                  nowSeconds
                ),
              },
              method: "POST",
            })
          );

          assert.strictEqual(oversizedResponse.status, 413);

          const multiTrx = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              cc: ["second-cc@example.eu"],
              html: "<p>Multi recipient</p>",
              providerConnectionId: conn.id,
              subject: "Multi recipient",
              to: "first-to@example.eu",
            },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const multiRecord = yield* client.transactional.get({
            params: { ...params, messageId: multiTrx.id },
          });

          assert.isNotNull(multiRecord.providerMessageId);

          const ambiguousMultiToPayload = JSON.stringify({
            created_at: "2026-12-26T10:10:00Z",
            data: {
              message_id: multiRecord.providerMessageId,
              to: ["first-to@example.eu", "second-cc@example.eu"],
            },
            event: "message.hard_bounced",
            id: "lm-evt-ambiguous-1",
          });

          assert.strictEqual(
            yield* postLettermintWebhook(webhookUrl, ambiguousMultiToPayload, {
              [LETTERMINT_WEBHOOK_SIGNATURE_HEADER]: signLettermintWebhook(
                ambiguousMultiToPayload,
                nowSeconds
              ),
            }),
            200
          );

          assert.isNull(
            yield* suppressionReasonFor(
              params.organizationId,
              "first-to@example.eu"
            )
          );
          assert.isNull(
            yield* suppressionReasonFor(
              params.organizationId,
              "second-cc@example.eu"
            )
          );

          const dualBounceTrx = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              cc: ["bounce-b@example.eu"],
              html: "<p>Same second bounces</p>",
              providerConnectionId: conn.id,
              subject: "Same second bounces",
              to: "bounce-a@example.eu",
            },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const dualBounceRecord = yield* client.transactional.get({
            params: { ...params, messageId: dualBounceTrx.id },
          });

          assert.isNotNull(dualBounceRecord.providerMessageId);

          const sameSecondA = JSON.stringify({
            created_at: "2026-12-26T10:15:00Z",
            data: {
              message_id: dualBounceRecord.providerMessageId,
              recipient: "bounce-a@example.eu",
            },
            event: "message.hard_bounced",
          });

          const sameSecondB = JSON.stringify({
            created_at: "2026-12-26T10:15:00Z",
            data: {
              message_id: dualBounceRecord.providerMessageId,
              recipient: "bounce-b@example.eu",
            },
            event: "message.hard_bounced",
          });

          assert.strictEqual(
            yield* postLettermintWebhook(webhookUrl, sameSecondA, {
              [LETTERMINT_WEBHOOK_SIGNATURE_HEADER]: signLettermintWebhook(
                sameSecondA,
                nowSeconds
              ),
            }),
            200
          );
          assert.strictEqual(
            yield* postLettermintWebhook(webhookUrl, sameSecondB, {
              [LETTERMINT_WEBHOOK_SIGNATURE_HEADER]: signLettermintWebhook(
                sameSecondB,
                nowSeconds
              ),
            }),
            200
          );

          assert.strictEqual(
            yield* suppressionReasonFor(
              params.organizationId,
              "bounce-a@example.eu"
            ),
            "hard-bounce"
          );
          assert.strictEqual(
            yield* suppressionReasonFor(
              params.organizationId,
              "bounce-b@example.eu"
            ),
            "hard-bounce"
          );

          yield* client.providerConnections.update({
            params: connParams,
            payload: {
              credentials: null,
              from: { email: "alerts@edges.acme.example" },
              name: "Switched To SMTP",
              provider: "smtp",
              smtp: {
                host: "smtp.edges.acme.example",
                port: 587,
                security: "starttls",
              },
            },
          });

          assert.strictEqual(
            yield* postLettermintWebhook(webhookUrl, sameSecondA, {
              [LETTERMINT_WEBHOOK_SIGNATURE_HEADER]: signLettermintWebhook(
                sameSecondA,
                nowSeconds
              ),
            }),
            404
          );

          const switchedBack = yield* client.providerConnections.update({
            params: connParams,
            payload: {
              credentials: { apiToken: TEST_ROTATED_TOKEN },
              from: { email: "alerts@edges.acme.example" },
              lettermint: {
                broadcastRoute: "broadcast",
                transactionalRoute: "default",
              },
              name: "Switched Back To Lettermint",
              provider: "lettermint",
            },
          });

          assert.strictEqual(switchedBack.provider, "lettermint");

          if (switchedBack.provider === "lettermint") {
            assert.isFalse(switchedBack.lettermint.webhookConfigured);
          }

          assert.strictEqual(
            yield* postLettermintWebhook(webhookUrl, sameSecondA, {
              [LETTERMINT_WEBHOOK_SIGNATURE_HEADER]: signLettermintWebhook(
                sameSecondA,
                nowSeconds
              ),
            }),
            401
          );
        })
    );
  }
);
