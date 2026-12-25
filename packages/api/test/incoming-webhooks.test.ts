import { createHmac } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { SignedTokens, signedTokensLayer } from "@repo/core";
import { QueueInbox } from "@repo/core/testing";
import {
  EMPTY_INCOMING_WEBHOOK_MAPPING,
  INCOMING_WEBHOOK_RATE_LIMIT,
  MAX_INCOMING_WEBHOOK_BODY_BYTES,
} from "@repo/domain";
import { Effect, Redacted, Schema } from "effect";

import {
  clientWithCookie,
  send,
  signedInClient,
  uniqueEmail,
} from "./accounts.ts";
import {
  APP_URL,
  AppFetch,
  InstanceAdminCookie,
  TEST_ENCRYPTION_KEYS,
  TestApp,
} from "./harness.ts";

const decodeStringRecord = Schema.decodeUnknownSync(
  Schema.Record(Schema.String, Schema.String)
);

const makeTypeformPayload = (email: string, seq: number) =>
  JSON.stringify({
    form_response: {
      answers: [
        { email, field: { ref: "email" } },
        { field: { ref: "name" }, text: `Priya ${seq}` },
        { number: 45 + seq },
        { boolean: true },
        { choice: { label: "Wholesale" } },
      ],
      submitted_at: "2026-12-19T09:58:12Z",
    },
  });

const hmacBase64 = (secret: string, payload: string) =>
  createHmac("sha256", secret).update(payload, "utf-8").digest("base64");

const hmacHex = (secret: string, payload: string) =>
  createHmac("sha256", secret).update(payload, "utf-8").digest("hex");

const postWebhook = (
  url: string,
  body: string,
  headers: Record<string, string> = {}
) =>
  Effect.gen(function* sendWebhookPost() {
    const fetch = yield* AppFetch;

    const response = yield* Effect.promise(() =>
      fetch(url, {
        body,
        headers: {
          "content-type": "application/json",
          ...headers,
        },
        method: "POST",
      })
    );

    assert.strictEqual(
      response.headers.get("x-content-type-options"),
      "nosniff"
    );
    assert.strictEqual(response.headers.get("x-frame-options"), "DENY");
    assert.strictEqual(response.headers.get("cache-control"), "no-store");
    assert.strictEqual(response.headers.get("referrer-policy"), "no-referrer");

    const json = decodeStringRecord(
      yield* Effect.promise(() => response.json())
    );

    return { json, response };
  });

layer(TestApp, { timeout: "2 minutes" })(
  "Incoming Webhooks management, verification, mapping, and security",
  (test) => {
    test.effect(
      "supports CRUD, write-only secrets, secret rotation, security events, and refuses enabling without emailPath",
      () =>
        Effect.gen(function* managementLifecycle() {
          const owner = yield* signedInClient;

          const organization = yield* owner.organizations.create({
            payload: { name: "Webhook Lifecycle Org" },
          });

          const params = { organizationId: organization.id };

          const cannotEnable = yield* owner.incomingWebhooks
            .create({
              params,
              payload: {
                authMode: "hmac-typeform",
                enabled: true,
                name: "Missing Email Path",
                secret: Redacted.make("tf_secret_01"),
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            cannotEnable._tag,
            "IncomingWebhookMappingRequired"
          );

          const created = yield* owner.incomingWebhooks.create({
            params,
            payload: {
              authMode: "hmac-typeform",
              name: "Typeform Waitlist",
              secret: Redacted.make("tf_secret_01"),
            },
          });

          assert.isTrue(created.id.startsWith("whk_"));
          assert.isFalse(created.enabled);
          assert.isTrue(created.captureMode);
          assert.isTrue(
            created.endpointUrl.startsWith(`${APP_URL}/api/webhooks/incoming/`)
          );
          assert.notInclude(JSON.stringify(created), "tf_secret_01");

          const listed = yield* owner.incomingWebhooks.list({ params });
          assert.strictEqual(listed.length, 1);
          assert.strictEqual(listed[0]?.id, created.id);
          assert.notInclude(JSON.stringify(listed), "tf_secret_01");

          const rotated = yield* owner.incomingWebhooks.rotateSecret({
            params: { ...params, webhookId: created.id },
            payload: { secret: Redacted.make("tf_secret_02") },
          });

          assert.strictEqual(rotated.id, created.id);
          assert.notInclude(JSON.stringify(rotated), "tf_secret_02");

          const body = JSON.stringify({ email: "rotated@example.com" });

          const oldSecretRes = yield* postWebhook(created.endpointUrl, body, {
            "Typeform-Signature": `sha256=${hmacBase64("tf_secret_01", body)}`,
          });

          assert.strictEqual(oldSecretRes.response.status, 401);
          assert.notInclude(JSON.stringify(oldSecretRes.json), "tf_secret_02");

          const newSecretRes = yield* postWebhook(created.endpointUrl, body, {
            "Typeform-Signature": `sha256=${hmacBase64("tf_secret_02", body)}`,
          });

          assert.strictEqual(newSecretRes.response.status, 200);
          assert.strictEqual(newSecretRes.json.status, "captured");

          yield* owner.incomingWebhooks.remove({
            params: { ...params, webhookId: created.id },
          });

          const afterDelete = yield* postWebhook(created.endpointUrl, body, {
            "Typeform-Signature": `sha256=${hmacBase64("tf_secret_02", body)}`,
          });

          assert.strictEqual(afterDelete.response.status, 404);

          const securityLog = yield* owner.securityEvents.list({
            params,
            query: {},
          });

          const kinds = securityLog.events.map((event) => event.kind);
          assert.include(kinds, "incoming_webhook_created");
          assert.include(kinds, "incoming_webhook_secret_rotated");
          assert.include(kinds, "incoming_webhook_deleted");
        })
    );

    test.effect(
      "verifies all 6 auth modes with real signature vectors and rejects bad signatures and cross-purpose tokens",
      () =>
        Effect.gen(function* verifyAllSixModes() {
          const owner = yield* signedInClient;

          const organization = yield* owner.organizations.create({
            payload: { name: "Six Modes Org" },
          });

          const params = { organizationId: organization.id };
          const secret = "whsec_all_six_modes_secret";
          const body = JSON.stringify({ email: "vector@example.com" });

          const cases = [
            {
              authHeader: null,
              authMode: "hmac-typeform" as const,
              validHeaders: () => ({
                "Typeform-Signature": `sha256=${hmacBase64(secret, body)}`,
              }),
            },
            {
              authHeader: null,
              authMode: "hmac-tally" as const,
              validHeaders: () => ({
                "Tally-Signature": hmacBase64(secret, body),
              }),
            },
            {
              authHeader: null,
              authMode: "hmac-calcom" as const,
              validHeaders: () => ({
                "X-Cal-Signature-256": hmacHex(secret, body),
              }),
            },
            {
              authHeader: null,
              authMode: "hmac-calendly" as const,
              validHeaders: () => {
                const timestamp = Math.floor(Date.now() / 1000);

                return {
                  "Calendly-Webhook-Signature": `t=${timestamp},v1=${hmacHex(secret, `${timestamp}.${body}`)}`,
                };
              },
            },
            {
              authHeader: "X-Custom-Sig",
              authMode: "hmac-custom" as const,
              validHeaders: () => ({
                "X-Custom-Sig": `sha256=${hmacHex(secret, body)}`,
              }),
            },
            {
              authHeader: null,
              authMode: "shared-secret" as const,
              validHeaders: () => ({
                Authorization: `Bearer ${secret}`,
              }),
            },
          ];

          for (const entry of cases) {
            const hook = yield* owner.incomingWebhooks.create({
              params,
              payload: {
                authHeader: entry.authHeader,
                authMode: entry.authMode,
                name: `Mode ${entry.authMode}`,
                secret: Redacted.make(secret),
              },
            });

            const badRes = yield* postWebhook(hook.endpointUrl, body, {
              "X-Mailquilt-Secret": "wrong",
            });

            assert.strictEqual(
              badRes.response.status,
              401,
              `expected 401 for invalid ${entry.authMode}`
            );

            const okRes = yield* postWebhook(
              hook.endpointUrl,
              body,
              entry.validHeaders()
            );

            assert.strictEqual(
              okRes.response.status,
              200,
              `expected 200 for valid ${entry.authMode}`
            );
          }

          const wrongPurposeToken = yield* Effect.gen(
            function* signWrongPurpose() {
              const tokens = yield* SignedTokens;

              return yield* tokens.sign(
                "ses-notifications",
                `${organization.id}.whk_01h455vb4pex5vsknk084sn02q`
              );
            }
          ).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

          const wrongPurposeRes = yield* postWebhook(
            `${APP_URL}/api/webhooks/incoming/${wrongPurposeToken}`,
            body,
            { Authorization: `Bearer ${secret}` }
          );

          assert.strictEqual(wrongPurposeRes.response.status, 404);

          const tamperedRes = yield* postWebhook(
            `${APP_URL}/api/webhooks/incoming/1.tampered.token`,
            body
          );

          assert.strictEqual(tamperedRes.response.status, 404);
        })
    );

    test.effect(
      "maps nested JSON paths to Contact upserts, custom fields, Lists (single & double opt-in), Tags, Events, and enforces consent invariants",
      () =>
        Effect.gen(function* mappingAndConsentInvariants() {
          const owner = yield* signedInClient;

          const organization = yield* owner.organizations.create({
            payload: { name: "Mapping Org" },
          });

          const params = { organizationId: organization.id };

          const singleOptInList = yield* owner.lists.create({
            params,
            payload: { doubleOptIn: false, name: "Waitlist" },
          });

          const doubleOptInList = yield* owner.lists.create({
            params,
            payload: { doubleOptIn: true, name: "VIP Newsletter" },
          });

          yield* owner.contactFields.create({
            params,
            payload: { key: "first_name", name: "First name", type: "text" },
          });
          yield* owner.contactFields.create({
            params,
            payload: { key: "monthly_kg", name: "Monthly kg", type: "number" },
          });
          yield* owner.contactFields.create({
            params,
            payload: { key: "signup_date", name: "Signup date", type: "date" },
          });
          yield* owner.contactFields.create({
            params,
            payload: { key: "wholesale", name: "Wholesale", type: "boolean" },
          });

          const fixedTag = yield* owner.tags.create({
            params,
            payload: { name: "typeform" },
          });

          const secret = "typeform_mapping_secret";

          const hook = yield* owner.incomingWebhooks.create({
            params,
            payload: {
              authMode: "hmac-typeform",
              captureMode: true,
              enabled: true,
              mapping: {
                customFields: {
                  first_name: 'form_response.answers[?field.ref=="name"].text',
                  monthly_kg: "form_response.answers[2].number",
                  signup_date: "form_response.submitted_at",
                  wholesale: "form_response.answers[3].boolean",
                },
                dynamicTagPath: "form_response.answers[4].choice.label",
                emailPath: 'form_response.answers[?field.ref=="email"].email',
                event: {
                  name: "waitlist_submitted",
                  properties: {
                    kg: "form_response.answers[2].number",
                    tier: "form_response.answers[4].choice.label",
                  },
                },
                listId: singleOptInList.id,
                tagIds: [fixedTag.id],
              },
              name: "Typeform Mapped",
              secret: Redacted.make(secret),
            },
          });

          const contactEmail = uniqueEmail();
          const body1 = makeTypeformPayload(contactEmail, 1);

          const res1 = yield* postWebhook(hook.endpointUrl, body1, {
            "Typeform-Signature": `sha256=${hmacBase64(secret, body1)}`,
          });

          assert.strictEqual(res1.response.status, 200);
          assert.strictEqual(res1.json.status, "processed");

          const contactsPage = yield* owner.contacts.list({
            params,
            query: { search: contactEmail },
          });

          assert.strictEqual(contactsPage.contacts.length, 1);
          const [createdContact] = contactsPage.contacts;
          assert.isDefined(createdContact);

          if (createdContact === undefined) {
            return;
          }

          assert.deepStrictEqual(createdContact.fields, {
            first_name: "Priya 1",
            monthly_kg: 46,
            signup_date: "2026-12-19",
            wholesale: true,
          });
          assert.strictEqual(createdContact.subscriptions.length, 1);
          assert.strictEqual(
            createdContact.subscriptions[0]?.status,
            "subscribed"
          );
          assert.strictEqual(
            createdContact.subscriptions[0]?.consentSource,
            "incoming-webhook"
          );
          assert.deepStrictEqual(
            createdContact.tags.map((tag) => tag.name).toSorted(),
            ["Wholesale", "typeform"]
          );

          const contactEvents = yield* owner.events.listForContact({
            params: { ...params, contactId: createdContact.id },
            query: {},
          });

          assert.strictEqual(contactEvents.events.length, 1);
          assert.strictEqual(
            contactEvents.events[0]?.name,
            "waitlist_submitted"
          );
          assert.strictEqual(
            contactEvents.events[0]?.source,
            "incoming-webhook"
          );
          assert.deepStrictEqual(contactEvents.events[0]?.properties, {
            kg: 46,
            tier: "Wholesale",
          });

          yield* owner.contacts.unsubscribe({
            params: {
              ...params,
              contactId: createdContact.id,
              listId: singleOptInList.id,
            },
          });

          const body2 = makeTypeformPayload(contactEmail, 2);

          const res2 = yield* postWebhook(hook.endpointUrl, body2, {
            "Typeform-Signature": `sha256=${hmacBase64(secret, body2)}`,
          });

          assert.strictEqual(res2.response.status, 200);

          const refreshedContact = yield* owner.contacts.get({
            params: { ...params, contactId: createdContact.id },
          });

          assert.strictEqual(
            refreshedContact.subscriptions[0]?.status,
            "unsubscribed"
          );
          assert.strictEqual(refreshedContact.fields.first_name, "Priya 2");

          const inbox = yield* QueueInbox;
          yield* inbox.takeAll;

          yield* owner.incomingWebhooks.update({
            params: { ...params, webhookId: hook.id },
            payload: {
              mapping: {
                ...hook.mapping,
                listId: doubleOptInList.id,
              },
            },
          });

          const doiEmail = uniqueEmail();
          const body3 = makeTypeformPayload(doiEmail, 3);

          const res3 = yield* postWebhook(hook.endpointUrl, body3, {
            "Typeform-Signature": `sha256=${hmacBase64(secret, body3)}`,
          });

          assert.strictEqual(res3.response.status, 200);

          const doiContacts = yield* owner.contacts.list({
            params,
            query: { search: doiEmail },
          });

          assert.strictEqual(
            doiContacts.contacts[0]?.subscriptions[0]?.status,
            "pending"
          );

          const queued = yield* inbox.takeAll;
          assert.isTrue(
            queued.some(
              (msg) =>
                msg._tag === "SendConfirmationEmail" &&
                msg.listId === doubleOptInList.id
            )
          );

          const badEmailBody = makeTypeformPayload("not-an-email", 4);

          const res4 = yield* postWebhook(hook.endpointUrl, badEmailBody, {
            "Typeform-Signature": `sha256=${hmacBase64(secret, badEmailBody)}`,
          });

          assert.strictEqual(res4.response.status, 200);
          assert.strictEqual(res4.json.status, "skipped");

          for (let seq = 5; seq <= 8; seq += 1) {
            const payload = makeTypeformPayload(uniqueEmail(), seq);

            const res = yield* postWebhook(hook.endpointUrl, payload, {
              "Typeform-Signature": `sha256=${hmacBase64(secret, payload)}`,
            });

            assert.strictEqual(res.response.status, 200);
          }

          const samples = yield* owner.incomingWebhooks.listSamples({
            params: { ...params, webhookId: hook.id },
          });

          assert.strictEqual(samples.length, 5);
        })
    );

    test.effect(
      "enforces disabled state, Organization suspension, 64 KiB body cap, per-webhook rate limit, and foreign-ID isolation",
      () =>
        Effect.gen(function* guardsAndLimits() {
          const ownerA = yield* signedInClient;

          const orgA = yield* ownerA.organizations.create({
            payload: { name: "Guard Org A" },
          });

          const ownerB = yield* signedInClient;

          const orgB = yield* ownerB.organizations.create({
            payload: { name: "Guard Org B" },
          });

          const listB = yield* ownerB.lists.create({
            params: { organizationId: orgB.id },
            payload: { name: "Org B List" },
          });

          const tagB = yield* ownerB.tags.create({
            params: { organizationId: orgB.id },
            payload: { name: "Org B Tag" },
          });

          const foreignListErr = yield* ownerA.incomingWebhooks
            .create({
              params: { organizationId: orgA.id },
              payload: {
                authMode: "shared-secret",
                mapping: {
                  ...EMPTY_INCOMING_WEBHOOK_MAPPING,
                  emailPath: "email",
                  listId: listB.id,
                },
                name: "Foreign List Hook",
                secret: Redacted.make("secret_a"),
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(foreignListErr._tag, "ListNotFound");

          const foreignTagErr = yield* ownerA.incomingWebhooks
            .create({
              params: { organizationId: orgA.id },
              payload: {
                authMode: "shared-secret",
                mapping: {
                  ...EMPTY_INCOMING_WEBHOOK_MAPPING,
                  emailPath: "email",
                  tagIds: [tagB.id],
                },
                name: "Foreign Tag Hook",
                secret: Redacted.make("secret_a"),
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(foreignTagErr._tag, "TagNotFound");

          const secret = "guard_secret_123";

          const hook = yield* ownerA.incomingWebhooks.create({
            params: { organizationId: orgA.id },
            payload: {
              authMode: "shared-secret",
              enabled: true,
              mapping: {
                ...EMPTY_INCOMING_WEBHOOK_MAPPING,
                emailPath: "email",
              },
              name: "Guard Hook",
              secret: Redacted.make(secret),
            },
          });

          const oversized = JSON.stringify({
            email: "big@example.com",
            padding: "a".repeat(MAX_INCOMING_WEBHOOK_BODY_BYTES + 64),
          });

          const oversizedRes = yield* postWebhook(hook.endpointUrl, oversized, {
            "X-Mailquilt-Secret": secret,
          });

          assert.strictEqual(oversizedRes.response.status, 413);

          yield* ownerA.incomingWebhooks.update({
            params: { organizationId: orgA.id, webhookId: hook.id },
            payload: { enabled: false },
          });
          const smallBody = JSON.stringify({ email: "guard@example.com" });

          const disabledRes = yield* postWebhook(hook.endpointUrl, smallBody, {
            "X-Mailquilt-Secret": secret,
          });

          assert.strictEqual(disabledRes.response.status, 404);

          yield* ownerA.incomingWebhooks.update({
            params: { organizationId: orgA.id, webhookId: hook.id },
            payload: { enabled: true },
          });

          const adminCookie = yield* InstanceAdminCookie;

          const suspendRes = yield* send(
            "POST",
            `/api/instance/organizations/${orgA.id}/suspend`,
            {
              body: { reason: "Abuse review" },
              headers: { cookie: adminCookie },
            }
          );

          assert.strictEqual(suspendRes.status, 200);

          const suspendedWebhookRes = yield* postWebhook(
            hook.endpointUrl,
            smallBody,
            { "X-Mailquilt-Secret": secret }
          );

          assert.strictEqual(suspendedWebhookRes.response.status, 404);

          const adminClient = yield* clientWithCookie(adminCookie);
          yield* adminClient.instance.unsuspendOrganization({
            params: { organizationId: orgA.id },
          });

          const rateHook = yield* ownerA.incomingWebhooks.create({
            params: { organizationId: orgA.id },
            payload: {
              authMode: "shared-secret",
              captureMode: false,
              enabled: true,
              mapping: {
                ...EMPTY_INCOMING_WEBHOOK_MAPPING,
                emailPath: "email",
              },
              name: "Rate Limit Hook",
              secret: Redacted.make(secret),
            },
          });

          const skipBody = JSON.stringify({ email: "not-valid" });

          for (
            let index = 0;
            index < INCOMING_WEBHOOK_RATE_LIMIT.max;
            index += 1
          ) {
            const res = yield* postWebhook(rateHook.endpointUrl, skipBody, {
              "X-Mailquilt-Secret": secret,
            });

            assert.strictEqual(res.response.status, 200);
          }

          const limited = yield* postWebhook(rateHook.endpointUrl, skipBody, {
            "X-Mailquilt-Secret": secret,
          });

          assert.strictEqual(limited.response.status, 429);
          assert.isNotNull(limited.response.headers.get("retry-after"));
        })
    );

    test.effect(
      "records ring-buffered delivery outcomes (max 20) and skips updating lastReceivedAt on skipped deliveries",
      () =>
        Effect.gen(function* verifyDeliveryDiagnostics() {
          const owner = yield* signedInClient;

          const org = yield* owner.organizations.create({
            payload: { name: "Diagnostics Org" },
          });

          const params = { organizationId: org.id };
          const secret = "test_secret_00";

          const hook = yield* owner.incomingWebhooks.create({
            params,
            payload: {
              authMode: "shared-secret",
              captureMode: false,
              enabled: true,
              mapping: {
                ...EMPTY_INCOMING_WEBHOOK_MAPPING,
                emailPath: "email",
              },
              name: "Diagnostics Hook",
              secret: Redacted.make(secret),
            },
          });

          const skippedRes = yield* postWebhook(
            hook.endpointUrl,
            JSON.stringify({ email: "not-an-email" }),
            { "X-Mailquilt-Secret": secret }
          );

          assert.strictEqual(skippedRes.response.status, 200);
          assert.strictEqual(skippedRes.json.status, "skipped");

          const afterSkip = yield* owner.incomingWebhooks.get({
            params: { ...params, webhookId: hook.id },
          });

          assert.isNull(afterSkip.lastReceivedAt);

          const authFailRes = yield* postWebhook(
            hook.endpointUrl,
            JSON.stringify({ email: "ok@example.com" }),
            { "X-Mailquilt-Secret": "wrong-secret" }
          );

          assert.strictEqual(authFailRes.response.status, 401);

          const badJsonRes = yield* postWebhook(
            hook.endpointUrl,
            "{not-valid-json",
            { "X-Mailquilt-Secret": secret }
          );

          assert.strictEqual(badJsonRes.response.status, 400);

          const validRes = yield* postWebhook(
            hook.endpointUrl,
            JSON.stringify({ email: uniqueEmail() }),
            { "X-Mailquilt-Secret": secret }
          );

          assert.strictEqual(validRes.response.status, 200);
          assert.strictEqual(validRes.json.status, "processed");

          const afterProcessed = yield* owner.incomingWebhooks.get({
            params: { ...params, webhookId: hook.id },
          });

          assert.isNotNull(afterProcessed.lastReceivedAt);

          const deliveries = yield* owner.incomingWebhooks.listDeliveries({
            params: { ...params, webhookId: hook.id },
          });

          assert.deepStrictEqual(
            deliveries.map((entry) => entry.outcome),
            ["processed", "invalid_json", "auth_failed", "skipped"]
          );
          assert.deepStrictEqual(
            deliveries.map((entry) => entry.httpStatus),
            [200, 400, 401, 200]
          );

          for (let index = 0; index < 20; index += 1) {
            yield* postWebhook(
              hook.endpointUrl,
              JSON.stringify({ email: "still-not-valid" }),
              { "X-Mailquilt-Secret": secret }
            );
          }

          const capped = yield* owner.incomingWebhooks.listDeliveries({
            params: { ...params, webhookId: hook.id },
          });

          assert.strictEqual(capped.length, 20);
          assert.isTrue(capped.every((entry) => entry.outcome === "skipped"));
        })
    );

    test.effect(
      "enrolls active Automations on webhook-applied triggers and blocks deleting referenced Lists and Tags with 409 ListInUse / TagInUse",
      () =>
        Effect.gen(function* testWebhookTriggersAndDeleteGuards() {
          const { client: owner, org } = yield* signedInClient.pipe(
            Effect.flatMap((session) =>
              session.organizations
                .create({ payload: { name: "Webhook Triggers Org" } })
                .pipe(
                  Effect.map((created) => ({ client: session, org: created }))
                )
            )
          );

          const params = { organizationId: org.id };
          const secret = "test-token";

          const list = yield* owner.lists.create({
            params,
            payload: { name: "Webhook Subscribers" },
          });

          const tag = yield* owner.tags.create({
            params,
            payload: { name: "Webhook VIP" },
          });

          const hook = yield* owner.incomingWebhooks.create({
            params,
            payload: {
              authMode: "shared-secret",
              captureMode: false,
              enabled: true,
              mapping: {
                ...EMPTY_INCOMING_WEBHOOK_MAPPING,
                emailPath: "email",
                event: { name: "order_paid", properties: {} },
                listId: list.id,
                tagIds: [tag.id],
              },
              name: "Order Hook",
              secret: Redacted.make(secret),
            },
          });

          const automation = yield* owner.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "exit_1",
                steps: [{ id: "exit_1", kind: "exit" }],
                trigger: {
                  eventName: "order_paid",
                  kind: "event_recorded",
                  reEntry: "always",
                },
              },
              name: "Order Paid Auto",
            },
          });

          yield* owner.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          const listAuto = yield* owner.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "exit_1",
                steps: [{ id: "exit_1", kind: "exit" }],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "Webhook List Auto",
            },
          });

          yield* owner.automations.publish({
            params: { ...params, automationId: listAuto.id },
          });

          const tagAuto = yield* owner.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "exit_1",
                steps: [{ id: "exit_1", kind: "exit" }],
                trigger: {
                  kind: "tag_added",
                  reEntry: "once",
                  tagId: tag.id,
                },
              },
              name: "Webhook Tag Auto",
            },
          });

          yield* owner.automations.publish({
            params: { ...params, automationId: tagAuto.id },
          });

          const email = uniqueEmail();

          const res = yield* postWebhook(
            hook.endpointUrl,
            JSON.stringify({ email }),
            { "X-Mailquilt-Secret": secret }
          );

          assert.strictEqual(res.response.status, 200);
          assert.strictEqual(res.json.status, "processed");

          const eventRuns = yield* owner.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: {},
          });

          const listRuns = yield* owner.automations.listRuns({
            params: { ...params, automationId: listAuto.id },
            query: {},
          });

          const tagRuns = yield* owner.automations.listRuns({
            params: { ...params, automationId: tagAuto.id },
            query: {},
          });

          assert.strictEqual(eventRuns.total, 1);
          assert.strictEqual(listRuns.total, 1);
          assert.strictEqual(tagRuns.total, 1);

          const blockedList = yield* owner.lists
            .remove({ params: { ...params, listId: list.id } })
            .pipe(Effect.flip);

          assert.strictEqual(blockedList._tag, "ListInUse");

          if (blockedList._tag === "ListInUse") {
            assert.deepStrictEqual(blockedList.incomingWebhooks, [
              { id: hook.id, name: "Order Hook" },
            ]);
          }

          const blockedTag = yield* owner.tags
            .remove({ params: { ...params, tagId: tag.id } })
            .pipe(Effect.flip);

          assert.strictEqual(blockedTag._tag, "TagInUse");

          if (blockedTag._tag === "TagInUse") {
            assert.deepStrictEqual(blockedTag.incomingWebhooks, [
              { id: hook.id, name: "Order Hook" },
            ]);
          }
        })
    );
  }
);
