import { createHmac } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { SignedTokens } from "@repo/core";
import { ConsentManagerWithdrawalReceipt } from "@repo/domain";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { signUpAndSignIn, uniqueEmail } from "./accounts.ts";
import { APP_URL, AppFetch, TestApp, TRUSTED_IP_HEADER } from "./harness.ts";

const decodeReceipt = Schema.decodeUnknownEffect(
  Schema.toCodecJson(ConsentManagerWithdrawalReceipt)
);

const signBody = (timestamp: string, rawBody: string, secret: string) =>
  createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf-8")
    .digest("hex");

const postWithdrawal = (
  fetch: typeof globalThis.fetch,
  url: string,
  input: {
    readonly clientIp: string;
    readonly rawBody: string;
    readonly signature: string;
    readonly timestamp: string;
  }
) =>
  Effect.promise(() =>
    fetch(url, {
      body: input.rawBody,
      headers: {
        "content-type": "application/json",
        [TRUSTED_IP_HEADER]: input.clientIp,
        "x-mailquilt-signature": `v1=${input.signature}`,
        "x-mailquilt-timestamp": input.timestamp,
      },
      method: "POST",
    })
  );

layer(TestApp, { timeout: 60_000 })(
  "DPDPA Consent Manager hardening & audit-trail invariants",
  (it) => {
    it.effect(
      "enforces per-IP pre-signature rate limiting so 120 bogus HMAC requests cannot lock out a tenant or flood per-org rate_limits rows",
      () =>
        Effect.gen(function* testPreSignatureIpRateLimit() {
          const fetch = yield* AppFetch;
          const pg = yield* SqlClient.SqlClient;
          const { client: owner } = yield* signUpAndSignIn(uniqueEmail());

          const org = yield* owner.organizations.create({
            payload: { name: "Pre-Auth Rate Limit Org" },
          });

          const contact = yield* owner.contacts.create({
            params: { organizationId: org.id },
            payload: {
              email: "tenant-victim@acme.example",
              listIds: [],
            },
          });

          const rotated = yield* owner.organizations.rotateConsentManagerSecret(
            { params: { organizationId: org.id } }
          );

          const url = `${APP_URL}/api/organizations/${org.id}/consent/withdrawals`;
          const ts = String(Math.floor(Date.now() / 1000));
          const bogusBody = JSON.stringify({ email: contact.email });
          const badSig = "0".repeat(64);
          const attackerIp = "198.51.100.10";

          for (let attempt = 0; attempt < 120; attempt += 1) {
            const res = yield* postWithdrawal(fetch, url, {
              clientIp: attackerIp,
              rawBody: bogusBody,
              signature: badSig,
              timestamp: ts,
            });

            assert.strictEqual(res.status, 401);
          }

          const ipBlocked = yield* postWithdrawal(fetch, url, {
            clientIp: attackerIp,
            rawBody: bogusBody,
            signature: badSig,
            timestamp: ts,
          });

          assert.strictEqual(ipBlocked.status, 429);
          assert.isNotNull(ipBlocked.headers.get("retry-after"));

          const [orgBucketBeforeValid] = yield* pg<{ readonly count: number }>`
            select count(*)::int as count
            from rate_limits
            where key = ${`consent-manager:hmac:${org.id}`}
          `;

          assert.strictEqual(orgBucketBeforeValid?.count, 0);

          const fabricatedOrgId = "org_01h455vb4pex5vsknk084sn099";

          const fabricatedRes = yield* postWithdrawal(
            fetch,
            `${APP_URL}/api/organizations/${fabricatedOrgId}/consent/withdrawals`,
            {
              clientIp: "198.51.100.11",
              rawBody: bogusBody,
              signature: badSig,
              timestamp: ts,
            }
          );

          assert.strictEqual(fabricatedRes.status, 401);

          const [fabricatedBucket] = yield* pg<{ readonly count: number }>`
            select count(*)::int as count
            from rate_limits
            where key = ${`consent-manager:hmac:${fabricatedOrgId}`}
          `;

          assert.strictEqual(fabricatedBucket?.count, 0);

          const validRes = yield* postWithdrawal(fetch, url, {
            clientIp: "203.0.113.5",
            rawBody: bogusBody,
            signature: signBody(ts, bogusBody, rotated.secret),
            timestamp: ts,
          });

          assert.strictEqual(validRes.status, 200);

          const receipt = yield* decodeReceipt(
            yield* Effect.promise(() => validRes.json())
          );

          assert.strictEqual(receipt.status, "withdrawn");
          assert.strictEqual(receipt.matchedCount, 1);
        })
    );

    it.effect(
      "persists withdrawal reason & withdrawalId metadata, blocks replayed withdrawals after re-consent, and skips withdrawals older than opt_out_lifted",
      () =>
        Effect.gen(function* testReplayIdempotencyAndReconsent() {
          const fetch = yield* AppFetch;
          const pg = yield* SqlClient.SqlClient;
          const { client: owner } = yield* signUpAndSignIn(uniqueEmail());

          const org = yield* owner.organizations.create({
            payload: { name: "Replay Guard Org" },
          });

          const list = yield* owner.lists.create({
            params: { organizationId: org.id },
            payload: { doubleOptIn: false, name: "Product Updates" },
          });

          yield* owner.outboundWebhooks.create({
            params: { organizationId: org.id },
            payload: {
              description: "Opt-out webhook",
              events: ["contact.opted_out"],
              url: "https://hooks.example.com/replay-guard",
            },
          });

          const contactWithId = yield* owner.contacts.create({
            params: { organizationId: org.id },
            payload: {
              consentManagerId: "cm_india",
              email: "ananya@acme.example",
              externalRef: "ext_ananya_1",
              listIds: [list.id],
            },
          });

          const contactWithoutId = yield* owner.contacts.create({
            params: { organizationId: org.id },
            payload: {
              consentManagerId: "cm_india",
              email: "rohan@acme.example",
              externalRef: "ext_rohan_1",
              listIds: [list.id],
            },
          });

          const rotated = yield* owner.organizations.rotateConsentManagerSecret(
            { params: { organizationId: org.id } }
          );

          const url = `${APP_URL}/api/organizations/${org.id}/consent/withdrawals`;
          const nowSec = Math.floor(Date.now() / 1000);
          const ts = String(nowSec);

          const bodyWithId = JSON.stringify({
            consentManagerId: "cm_india",
            externalRef: "ext_ananya_1",
            reason: "User withdrew consent via DPDPA portal",
            withdrawalId: "wd_replay_01",
          });

          const sigWithId = signBody(ts, bodyWithId, rotated.secret);

          const firstRes = yield* postWithdrawal(fetch, url, {
            clientIp: "203.0.113.20",
            rawBody: bodyWithId,
            signature: sigWithId,
            timestamp: ts,
          });

          assert.strictEqual(firstRes.status, 200);

          const firstReceipt = yield* decodeReceipt(
            yield* Effect.promise(() => firstRes.json())
          );

          assert.strictEqual(firstReceipt.status, "withdrawn");

          const consentEvents = yield* owner.contacts.consentEvents({
            params: { contactId: contactWithId.id, organizationId: org.id },
          });

          const optedOutEvent = consentEvents.find(
            (event) => event.action === "opted_out"
          );

          assert.isDefined(optedOutEvent);
          assert.deepStrictEqual(optedOutEvent.metadata, {
            reason: "User withdrew consent via DPDPA portal",
            withdrawalId: "wd_replay_01",
          });

          const exported = yield* owner.contacts.exportContact({
            params: { contactId: contactWithId.id, organizationId: org.id },
          });

          const exportedOptedOut = exported.body.consentEvents.find(
            (event) => event.action === "opted_out"
          );

          assert.deepStrictEqual(exportedOptedOut?.metadata, {
            reason: "User withdrew consent via DPDPA portal",
            withdrawalId: "wd_replay_01",
          });

          const tokens = yield* SignedTokens;

          const prefTokenA = yield* tokens.sign(
            "preferences",
            `${org.id}.${contactWithId.id}`
          );

          const liftResA = yield* Effect.promise(() =>
            fetch(
              `${APP_URL}/preferences/subscribe?token=${encodeURIComponent(prefTokenA)}`,
              {
                body: `list=${encodeURIComponent(list.id)}`,
                headers: {
                  "content-type": "application/x-www-form-urlencoded",
                  [TRUSTED_IP_HEADER]: "203.0.113.21",
                },
                method: "POST",
                redirect: "manual",
              }
            )
          );

          assert.strictEqual(liftResA.status, 303);

          const afterLiftA = yield* owner.contacts.get({
            params: { contactId: contactWithId.id, organizationId: org.id },
          });

          assert.isNull(afterLiftA.optedOutAt);

          const replayWithIdRes = yield* postWithdrawal(fetch, url, {
            clientIp: "203.0.113.22",
            rawBody: bodyWithId,
            signature: sigWithId,
            timestamp: ts,
          });

          assert.strictEqual(replayWithIdRes.status, 200);

          const replayWithIdReceipt = yield* decodeReceipt(
            yield* Effect.promise(() => replayWithIdRes.json())
          );

          assert.strictEqual(replayWithIdReceipt.status, "already_withdrawn");
          assert.strictEqual(
            replayWithIdReceipt.receiptId,
            firstReceipt.receiptId
          );

          const stillActiveA = yield* owner.contacts.get({
            params: { contactId: contactWithId.id, organizationId: org.id },
          });

          assert.isNull(stillActiveA.optedOutAt);

          const staleOccurredAt = new Date(
            Date.now() - 10 * 60 * 1000
          ).toISOString();

          const staleBody = JSON.stringify({
            consentManagerId: "cm_india",
            externalRef: "ext_ananya_1",
            occurredAt: staleOccurredAt,
            withdrawalId: "wd_stale_fresh_id",
          });

          const staleRes = yield* postWithdrawal(fetch, url, {
            clientIp: "203.0.113.23",
            rawBody: staleBody,
            signature: signBody(ts, staleBody, rotated.secret),
            timestamp: ts,
          });

          assert.strictEqual(staleRes.status, 200);

          const staleReceipt = yield* decodeReceipt(
            yield* Effect.promise(() => staleRes.json())
          );

          assert.strictEqual(staleReceipt.status, "already_withdrawn");

          const stillActiveAfterStale = yield* owner.contacts.get({
            params: { contactId: contactWithId.id, organizationId: org.id },
          });

          assert.isNull(stillActiveAfterStale.optedOutAt);

          yield* pg`
            update contact_consent_events
            set occurred_at = now() + interval '200 milliseconds'
            where organization_id = ${org.id}
              and contact_id = ${contactWithId.id}
              and action = 'opt_out_lifted'
          `;

          const freshOmittedBody = JSON.stringify({
            consentManagerId: "cm_india",
            externalRef: "ext_ananya_1",
            withdrawalId: "wd_fresh_omitted_occurred_at",
          });

          const freshOmittedRes = yield* postWithdrawal(fetch, url, {
            clientIp: "203.0.113.23",
            rawBody: freshOmittedBody,
            signature: signBody(ts, freshOmittedBody, rotated.secret),
            timestamp: ts,
          });

          assert.strictEqual(freshOmittedRes.status, 200);

          const freshOmittedReceipt = yield* decodeReceipt(
            yield* Effect.promise(() => freshOmittedRes.json())
          );

          assert.strictEqual(freshOmittedReceipt.status, "withdrawn");

          const optedOutAfterFresh = yield* owner.contacts.get({
            params: { contactId: contactWithId.id, organizationId: org.id },
          });

          assert.isNotNull(optedOutAfterFresh.optedOutAt);

          const bodyWithoutId = JSON.stringify({
            consentManagerId: "cm_india",
            externalRef: "ext_rohan_1",
          });

          const sigWithoutId = signBody(ts, bodyWithoutId, rotated.secret);

          const firstNoIdRes = yield* postWithdrawal(fetch, url, {
            clientIp: "203.0.113.24",
            rawBody: bodyWithoutId,
            signature: sigWithoutId,
            timestamp: ts,
          });

          assert.strictEqual(firstNoIdRes.status, 200);

          const prefTokenB = yield* tokens.sign(
            "preferences",
            `${org.id}.${contactWithoutId.id}`
          );

          const liftResB = yield* Effect.promise(() =>
            fetch(
              `${APP_URL}/preferences/subscribe?token=${encodeURIComponent(prefTokenB)}`,
              {
                body: `list=${encodeURIComponent(list.id)}`,
                headers: {
                  "content-type": "application/x-www-form-urlencoded",
                  [TRUSTED_IP_HEADER]: "203.0.113.25",
                },
                method: "POST",
                redirect: "manual",
              }
            )
          );

          assert.strictEqual(liftResB.status, 303);

          const replayNoIdRes = yield* postWithdrawal(fetch, url, {
            clientIp: "203.0.113.26",
            rawBody: bodyWithoutId,
            signature: sigWithoutId,
            timestamp: ts,
          });

          assert.strictEqual(replayNoIdRes.status, 200);

          const replayNoIdReceipt = yield* decodeReceipt(
            yield* Effect.promise(() => replayNoIdRes.json())
          );

          assert.strictEqual(replayNoIdReceipt.status, "already_withdrawn");

          const stillActiveB = yield* owner.contacts.get({
            params: { contactId: contactWithoutId.id, organizationId: org.id },
          });

          assert.isNull(stillActiveB.optedOutAt);

          const [webhookCount] = yield* pg<{ readonly count: number }>`
            select count(*)::int as count
            from outbound_webhook_deliveries
            where organization_id = ${org.id}
              and event_type = 'contact.opted_out'
          `;

          assert.strictEqual(webhookCount?.count, 3);
        })
    );

    it.effect(
      "records consent_manager_linked instead of fabricated subscribed events, deduplicates repeated /identify links, and still resolves withdrawals",
      () =>
        Effect.gen(function* testConsentManagerLinkedAuditEvents() {
          const fetch = yield* AppFetch;
          const { client: owner } = yield* signUpAndSignIn(uniqueEmail());

          const org = yield* owner.organizations.create({
            payload: { name: "CM Link Audit Org" },
          });

          const list = yield* owner.lists.create({
            params: { organizationId: org.id },
            payload: { doubleOptIn: false, name: "Digest" },
          });

          const createdNoList = yield* owner.contacts.create({
            params: { organizationId: org.id },
            payload: {
              consentManagerId: "cm_india",
              email: "nolist@acme.example",
              externalRef: "ext_nolist_1",
              listIds: [],
            },
          });

          const createdEvents = yield* owner.contacts.consentEvents({
            params: { contactId: createdNoList.id, organizationId: org.id },
          });

          assert.strictEqual(createdEvents.length, 1);
          assert.strictEqual(
            createdEvents[0]?.action,
            "consent_manager_linked"
          );
          assert.isNull(createdEvents[0]?.listId);

          const identified = yield* owner.contacts.identify({
            params: { organizationId: org.id },
            payload: {
              consentManagerId: "cm_india",
              email: "identify-repeat@acme.example",
              externalRef: "ext_ident_1",
              listIds: [],
            },
          });

          yield* owner.contacts.identify({
            params: { organizationId: org.id },
            payload: {
              consentManagerId: "cm_india",
              email: "identify-repeat@acme.example",
              externalRef: "ext_ident_1",
              listIds: [],
            },
          });

          const repeatEvents = yield* owner.contacts.consentEvents({
            params: {
              contactId: identified.id,
              organizationId: org.id,
            },
          });

          assert.strictEqual(repeatEvents.length, 1);
          assert.strictEqual(repeatEvents[0]?.action, "consent_manager_linked");
          assert.isNull(repeatEvents[0]?.listId);

          const unsubContact = yield* owner.contacts.create({
            params: { organizationId: org.id },
            payload: {
              email: "unsubbed@acme.example",
              listIds: [list.id],
            },
          });

          yield* owner.contacts.unsubscribe({
            params: {
              contactId: unsubContact.id,
              listId: list.id,
              organizationId: org.id,
            },
          });

          yield* owner.contacts.identify({
            params: { organizationId: org.id },
            payload: {
              consentManagerId: "cm_india",
              email: "unsubbed@acme.example",
              externalRef: "ext_unsub_1",
              listIds: [list.id],
            },
          });

          yield* owner.contacts.identify({
            params: { organizationId: org.id },
            payload: {
              consentManagerId: "cm_india",
              email: "unsubbed@acme.example",
              externalRef: "ext_unsub_1",
              listIds: [list.id],
            },
          });

          const unsubEvents = yield* owner.contacts.consentEvents({
            params: { contactId: unsubContact.id, organizationId: org.id },
          });

          const subscribedEvents = unsubEvents.filter(
            (event) => event.action === "subscribed"
          );

          const linkedEvents = unsubEvents.filter(
            (event) => event.action === "consent_manager_linked"
          );

          assert.strictEqual(subscribedEvents.length, 1);
          assert.strictEqual(linkedEvents.length, 1);
          assert.isNull(linkedEvents[0]?.listId);

          const rotated = yield* owner.organizations.rotateConsentManagerSecret(
            { params: { organizationId: org.id } }
          );

          const ts = String(Math.floor(Date.now() / 1000));

          const withdrawBody = JSON.stringify({
            consentManagerId: "cm_india",
            externalRef: "ext_nolist_1",
          });

          const withdrawRes = yield* postWithdrawal(
            fetch,
            `${APP_URL}/api/organizations/${org.id}/consent/withdrawals`,
            {
              clientIp: "203.0.113.30",
              rawBody: withdrawBody,
              signature: signBody(ts, withdrawBody, rotated.secret),
              timestamp: ts,
            }
          );

          assert.strictEqual(withdrawRes.status, 200);

          const withdrawReceipt = yield* decodeReceipt(
            yield* Effect.promise(() => withdrawRes.json())
          );

          assert.strictEqual(withdrawReceipt.status, "withdrawn");
          assert.strictEqual(withdrawReceipt.matchedCount, 1);

          const withdrawnContact = yield* owner.contacts.get({
            params: { contactId: createdNoList.id, organizationId: org.id },
          });

          assert.isNotNull(withdrawnContact.optedOutAt);
        })
    );
  }
);
