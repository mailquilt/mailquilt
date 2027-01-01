import { createHmac } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { pruneExpiredSecurityEvents, SecurityLogRetention } from "@repo/core";
import { ConsentManagerWithdrawalReceipt } from "@repo/domain";
import { Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import {
  ageSessionsForEmail,
  signUpAndSignIn,
  uniqueEmail,
} from "./accounts.ts";
import { APP_URL, AppFetch, TestApp } from "./harness.ts";

const decodeReceipt = Schema.decodeUnknownEffect(
  Schema.toCodecJson(ConsentManagerWithdrawalReceipt)
);

const signBody = (timestamp: string, rawBody: string, secret: string) =>
  createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf-8")
    .digest("hex");

layer(TestApp, { timeout: 60_000 })(
  "DPDPA Rules 2025 readiness API integration",
  (it) => {
    it.effect(
      "persists privacyNoticeUrl/grievanceOfficerContact into GDPR exports, rotates CM secret, enforces step-up & cross-org isolation, enqueues contact.opted_out once, and withdraws idempotently",
      () =>
        Effect.gen(function* testDpdpaFlow() {
          const fetch = yield* AppFetch;
          const pg = yield* SqlClient.SqlClient;

          const ownerAccount = yield* signUpAndSignIn(uniqueEmail());
          const { client: owner } = ownerAccount;

          const org = yield* owner.organizations.create({
            payload: { name: "DPDPA Org" },
          });

          const otherOrg = yield* owner.organizations.create({
            payload: { name: "Other DPDPA Org" },
          });

          const updatedOrg = yield* owner.organizations.updateRecipientSettings(
            {
              params: { organizationId: org.id },
              payload: {
                grievanceOfficerContact: "mailto:grievance@acme.example",
                legalFooter: null,
                privacyNoticeUrl: "https://acme.example/privacy",
                recipientLocale: "hi",
              },
            }
          );

          assert.strictEqual(
            updatedOrg.privacyNoticeUrl,
            "https://acme.example/privacy"
          );
          assert.strictEqual(
            updatedOrg.grievanceOfficerContact,
            "mailto:grievance@acme.example"
          );

          const list = yield* owner.lists.create({
            params: { organizationId: org.id },
            payload: { doubleOptIn: false, name: "DPDPA Updates" },
          });

          yield* owner.outboundWebhooks.create({
            params: { organizationId: org.id },
            payload: {
              description: "Opt-out sink",
              events: ["contact.opted_out"],
              url: "https://hooks.example.com/dpdpa",
            },
          });

          const contact = yield* owner.contacts.create({
            params: { organizationId: org.id },
            payload: {
              consentManagerId: "cm_india",
              email: "priya@acme.example",
              externalRef: "ext_priya_01",
              listIds: [list.id],
            },
          });

          const otherContact = yield* owner.contacts.create({
            params: { organizationId: otherOrg.id },
            payload: {
              email: "b@other.example",
              listIds: [],
            },
          });

          const exported = yield* owner.contacts.exportContact({
            params: { contactId: contact.id, organizationId: org.id },
          });

          assert.strictEqual(
            exported.body.privacyNoticeUrl,
            "https://acme.example/privacy"
          );
          assert.strictEqual(
            exported.body.grievanceOfficerContact,
            "mailto:grievance@acme.example"
          );
          assert.strictEqual(
            exported.body.consentEvents[0]?.consentManagerId,
            "cm_india"
          );
          assert.strictEqual(
            exported.body.consentEvents[0]?.externalRef,
            "ext_priya_01"
          );

          const rotated = yield* owner.organizations.rotateConsentManagerSecret(
            { params: { organizationId: org.id } }
          );

          assert.isTrue(rotated.secret.startsWith("cmsec_"));
          assert.isTrue(rotated.prefix.startsWith("cmsec_"));

          const [storedSecret] = yield* pg<{
            readonly ciphertext: string | null;
            readonly key_version: number | null;
          }>`
            select
              consent_manager_secret_ciphertext as ciphertext,
              consent_manager_secret_key_version as key_version
            from organizations
            where id = ${org.id}
          `;

          assert.isNotNull(storedSecret?.ciphertext);
          assert.isFalse(storedSecret?.ciphertext?.trimStart().startsWith("{"));
          assert.strictEqual(storedSecret?.key_version, 1);

          const [rotationEvent] = yield* pg<{ readonly count: number }>`
            select count(*)::int as count
            from security_events
            where organization_id = ${org.id}
              and kind = 'consent_manager_secret_rotated'
          `;

          assert.strictEqual(rotationEvent?.count, 1);

          const status = yield* owner.organizations.getConsentManagerSecret({
            params: { organizationId: org.id },
          });

          assert.deepStrictEqual(
            { ...status },
            {
              configured: true,
              prefix: rotated.prefix,
            }
          );

          const rawBody = JSON.stringify({
            consentManagerId: "cm_india",
            externalRef: "ext_priya_01",
            withdrawalId: "wd_01",
          });

          const ts = String(Math.floor(Date.now() / 1000));
          const sig = signBody(ts, rawBody, rotated.secret);
          const url = `${APP_URL}/api/organizations/${org.id}/consent/withdrawals`;
          const otherUrl = `${APP_URL}/api/organizations/${otherOrg.id}/consent/withdrawals`;

          const badSigRes = yield* Effect.promise(() =>
            fetch(url, {
              body: rawBody,
              headers: {
                "content-type": "application/json",
                "x-mailquilt-signature": `v1=${"0".repeat(64)}`,
                "x-mailquilt-timestamp": ts,
              },
              method: "POST",
            })
          );

          assert.strictEqual(badSigRes.status, 401);

          const futureBody = JSON.stringify({
            email: "priya@acme.example",
            occurredAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
          });

          const futureRes = yield* Effect.promise(() =>
            fetch(url, {
              body: futureBody,
              headers: {
                "content-type": "application/json",
                "x-mailquilt-signature": `v1=${signBody(ts, futureBody, rotated.secret)}`,
                "x-mailquilt-timestamp": ts,
              },
              method: "POST",
            })
          );

          assert.strictEqual(futureRes.status, 400);

          const crossOrgBody = JSON.stringify({ email: otherContact.email });

          const crossOrgHmacRes = yield* Effect.promise(() =>
            fetch(otherUrl, {
              body: crossOrgBody,
              headers: {
                "content-type": "application/json",
                "x-mailquilt-signature": `v1=${signBody(ts, crossOrgBody, rotated.secret)}`,
                "x-mailquilt-timestamp": ts,
              },
              method: "POST",
            })
          );

          assert.strictEqual(crossOrgHmacRes.status, 401);

          const firstRes = yield* Effect.promise(() =>
            fetch(url, {
              body: rawBody,
              headers: {
                "content-type": "application/json",
                "x-mailquilt-signature": `v1=${sig}`,
                "x-mailquilt-timestamp": ts,
              },
              method: "POST",
            })
          );

          assert.strictEqual(firstRes.status, 200);

          const firstReceipt = yield* decodeReceipt(
            yield* Effect.promise(() => firstRes.json())
          );

          assert.strictEqual(firstReceipt.status, "withdrawn");
          assert.strictEqual(firstReceipt.matchedCount, 1);

          const replayRes = yield* Effect.promise(() =>
            fetch(url, {
              body: rawBody,
              headers: {
                "content-type": "application/json",
                "x-mailquilt-signature": `v1=${sig}`,
                "x-mailquilt-timestamp": ts,
              },
              method: "POST",
            })
          );

          assert.strictEqual(replayRes.status, 200);

          const replayReceipt = yield* decodeReceipt(
            yield* Effect.promise(() => replayRes.json())
          );

          assert.strictEqual(replayReceipt.status, "already_withdrawn");
          assert.strictEqual(replayReceipt.receiptId, firstReceipt.receiptId);

          const [deliveryCount] = yield* pg<{ readonly count: number }>`
            select count(*)::int as count
            from outbound_webhook_deliveries
            where organization_id = ${org.id}
              and event_type = 'contact.opted_out'
          `;

          assert.strictEqual(deliveryCount?.count, 1);

          const apiKey = yield* owner.apiKeys.create({
            params: { organizationId: org.id },
            payload: { name: "Consent Manager", scopes: ["contacts:write"] },
          });

          const readOnlyKey = yield* owner.apiKeys.create({
            params: { organizationId: org.id },
            payload: { name: "Read Only", scopes: ["contacts:read"] },
          });

          const readOnlyRes = yield* Effect.promise(() =>
            fetch(url, {
              body: JSON.stringify({ email: "unknown@acme.example" }),
              headers: {
                authorization: `Bearer ${readOnlyKey.token}`,
                "content-type": "application/json",
              },
              method: "POST",
            })
          );

          assert.strictEqual(readOnlyRes.status, 403);

          const originRes = yield* Effect.promise(() =>
            fetch(url, {
              body: JSON.stringify({ email: "unknown@acme.example" }),
              headers: {
                authorization: `Bearer ${apiKey.token}`,
                "content-type": "application/json",
                origin: "https://evil.example",
              },
              method: "POST",
            })
          );

          assert.strictEqual(originRes.status, 401);

          const crossOrgKeyRes = yield* Effect.promise(() =>
            fetch(otherUrl, {
              body: crossOrgBody,
              headers: {
                authorization: `Bearer ${apiKey.token}`,
                "content-type": "application/json",
              },
              method: "POST",
            })
          );

          assert.strictEqual(crossOrgKeyRes.status, 404);

          const untouchedOther = yield* owner.contacts.get({
            params: { contactId: otherContact.id, organizationId: otherOrg.id },
          });

          assert.isNull(untouchedOther.optedOutAt);

          const keyRes = yield* Effect.promise(() =>
            fetch(url, {
              body: JSON.stringify({ email: "unknown@acme.example" }),
              headers: {
                authorization: `Bearer ${apiKey.token}`,
                "content-type": "application/json",
              },
              method: "POST",
            })
          );

          assert.strictEqual(keyRes.status, 200);

          const notFoundReceipt = yield* decodeReceipt(
            yield* Effect.promise(() => keyRes.json())
          );

          assert.strictEqual(notFoundReceipt.status, "not_found");

          yield* ageSessionsForEmail(ownerAccount.email, 11);

          const stepUpErr = yield* owner.organizations
            .rotateConsentManagerSecret({ params: { organizationId: org.id } })
            .pipe(Effect.flip);

          assert.strictEqual(stepUpErr._tag, "RecentSignInRequired");

          const pruned = yield* TestClock.withLive(
            pruneExpiredSecurityEvents.pipe(
              Effect.provide(Layer.succeed(SecurityLogRetention, { days: 365 }))
            )
          );

          assert.strictEqual(pruned, 0);
        })
    );
  }
);
