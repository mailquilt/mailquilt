import { createHmac } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import {
  EMPTY_INCOMING_WEBHOOK_MAPPING,
  EventName,
  MailAddress,
} from "@repo/domain";
import { Effect, Predicate, Redacted, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { signedInClient, uniqueEmail } from "./accounts.ts";
import { AppFetch, TestApp } from "./harness.ts";

const decodeStringRecord = Schema.decodeUnknownSync(
  Schema.Record(Schema.String, Schema.String)
);

const hmacHex = (secret: string, payload: string) =>
  createHmac("sha256", secret).update(payload, "utf-8").digest("hex");

const hmacBase64Bytes = (keyBytes: Buffer, payload: string) =>
  createHmac("sha256", keyBytes).update(payload, "utf-8").digest("base64");

const postWebhook = (
  url: string,
  body: string | Uint8Array,
  headers: Record<string, string> = {}
) =>
  Effect.gen(function* sendPost() {
    const fetch = yield* AppFetch;

    const response = yield* Effect.promise(() =>
      fetch(url, {
        body: Predicate.isString(body) ? body : new Uint8Array(body),
        headers: {
          "content-type": "application/json",
          ...headers,
        },
        method: "POST",
      })
    );

    assert.strictEqual(response.headers.get("cache-control"), "no-store");
    assert.strictEqual(response.headers.get("referrer-policy"), "no-referrer");

    const json = decodeStringRecord(
      yield* Effect.promise(() => response.json())
    );

    return { json, response };
  });

layer(TestApp, { timeout: "2 minutes" })(
  "Incoming Webhooks v2: universal signatures, routing, fallbacks, deduplication, consent invariants, and SaaS blueprints",
  (test) => {
    test.effect(
      "verifies Standard Webhooks (Svix), Stripe, Paddle, Creem, Lemon Squeezy, and GitHub signatures end-to-end",
      () =>
        Effect.gen(function* verifyUniversalSignatures() {
          const owner = yield* signedInClient;

          const organization = yield* owner.organizations.create({
            payload: { name: "Universal Sig Org" },
          });

          const params = { organizationId: organization.id };
          const nowSeconds = Math.floor(Date.now() / 1000);
          const body = JSON.stringify({ email: uniqueEmail() });

          const rawSvixKey = Buffer.from("0123456789abcdef01234567", "utf-8");

          const whsecSecret = `whsec_${rawSvixKey.toString("base64")}`;

          const cases = [
            {
              authHeader: null,
              authMode: "standard-webhooks" as const,
              badHeaders: () => ({
                "webhook-id": "msg_bad_1",
                "webhook-signature": `v1,${Buffer.alloc(32, 1).toString("base64")}`,
                "webhook-timestamp": String(nowSeconds - 400),
              }),
              name: "Standard Webhooks (Polar/Clerk/Supabase)",
              secret: whsecSecret,
              validHeaders: () => ({
                "webhook-id": "msg_svix_1",
                "webhook-signature": `v1,${Buffer.alloc(32, 9).toString("base64")} v1,${hmacBase64Bytes(rawSvixKey, `msg_svix_1.${nowSeconds}.${body}`)}`,
                "webhook-timestamp": String(nowSeconds),
              }),
            },
            {
              authHeader: null,
              authMode: "hmac-stripe" as const,
              badHeaders: () => ({
                "Stripe-Signature": `t=${nowSeconds - 400},v1=${hmacHex("whsec_stripe_1", `${nowSeconds - 400}.${body}`)}`,
              }),
              name: "Stripe",
              secret: "whsec_stripe_1",
              validHeaders: () => ({
                "Stripe-Signature": `t=${nowSeconds},v1=${"0".repeat(64)},v1=${hmacHex("whsec_stripe_1", `${nowSeconds}.${body}`)}`,
              }),
            },
            {
              authHeader: null,
              authMode: "hmac-paddle" as const,
              badHeaders: () => ({
                "Paddle-Signature": `ts=${nowSeconds - 400};h1=${hmacHex("pdl_ntfset_1", `${nowSeconds - 400}:${body}`)}`,
              }),
              name: "Paddle Billing",
              secret: "pdl_ntfset_1",
              validHeaders: () => ({
                "Paddle-Signature": `ts=${nowSeconds};h1=${"a".repeat(64)};h1=${hmacHex("pdl_ntfset_1", `${nowSeconds}:${body}`)}`,
              }),
            },
            {
              authHeader: "creem-signature",
              authMode: "hmac-custom" as const,
              badHeaders: () => ({ "creem-signature": "0".repeat(64) }),
              name: "Creem",
              secret: "creem_whsec_1",
              validHeaders: () => ({
                "creem-signature": hmacHex("creem_whsec_1", body),
              }),
            },
            {
              authHeader: "X-Signature",
              authMode: "hmac-custom" as const,
              badHeaders: () => ({ "X-Signature": "0".repeat(64) }),
              name: "Lemon Squeezy",
              secret: "ls_whsec_1",
              validHeaders: () => ({
                "X-Signature": hmacHex("ls_whsec_1", body),
              }),
            },
            {
              authHeader: "X-Hub-Signature-256",
              authMode: "hmac-custom" as const,
              badHeaders: () => ({
                "X-Hub-Signature-256": `sha256=${"0".repeat(64)}`,
              }),
              name: "GitHub",
              secret: "gh_whsec_1",
              validHeaders: () => ({
                "X-Hub-Signature-256": `sha256=${hmacHex("gh_whsec_1", body)}`,
              }),
            },
          ];

          for (const entry of cases) {
            const hook = yield* owner.incomingWebhooks.create({
              params,
              payload: {
                authHeader: entry.authHeader,
                authMode: entry.authMode,
                name: entry.name,
                secret: Redacted.make(entry.secret),
              },
            });

            const badRes = yield* postWebhook(
              hook.endpointUrl,
              body,
              entry.badHeaders()
            );

            assert.strictEqual(
              badRes.response.status,
              401,
              `expected 401 for bad ${entry.name}`
            );

            const okRes = yield* postWebhook(
              hook.endpointUrl,
              body,
              entry.validHeaders()
            );

            assert.strictEqual(
              okRes.response.status,
              200,
              `expected 200 for valid ${entry.name}`
            );
          }
        })
    );

    test.effect(
      "routes multi-event body & header payloads, resolves fallback email paths, ignores unmapped events, and atomically deduplicates concurrent retries",
      () =>
        Effect.gen(function* verifyRoutingFallbacksAndConcurrentDedup() {
          const owner = yield* signedInClient;

          const organization = yield* owner.organizations.create({
            payload: { name: "Routing & Dedup Org" },
          });

          const params = { organizationId: organization.id };
          const secret = "stripe_routing_secret";

          const hook = yield* owner.incomingWebhooks.create({
            params,
            payload: {
              authMode: "hmac-stripe",
              captureMode: false,
              enabled: true,
              mapping: {
                ...EMPTY_INCOMING_WEBHOOK_MAPPING,
                deduplication: { path: "id", source: "body" },
                emailPath: "data.object.customer_email",
                eventRouting: {
                  path: "type",
                  properties: { amount: "data.object.amount_due" },
                  rules: [
                    {
                      incomingEvent: "invoice.payment_failed",
                      mailquiltEvent: EventName.make("payment_failed"),
                    },
                    {
                      incomingEvent: "invoice.paid",
                      mailquiltEvent: EventName.make("invoice_paid"),
                    },
                  ],
                  source: "body",
                },
                fallbackEmailPaths: [
                  "data.object.receipt_email",
                  "data.object.billing_details.email",
                ],
              },
              name: "Stripe Billing",
              secret: Redacted.make(secret),
            },
          });

          const nowSeconds = Math.floor(Date.now() / 1000);
          const customerEmail = uniqueEmail();

          const signStripe = (payload: string) => ({
            "Stripe-Signature": `t=${nowSeconds},v1=${hmacHex(secret, `${nowSeconds}.${payload}`)}`,
          });

          const unmappedBody = JSON.stringify({
            data: { object: { customer_email: customerEmail } },
            id: "evt_unmapped_1",
            type: "customer.updated",
          });

          const ignoredRes = yield* postWebhook(
            hook.endpointUrl,
            unmappedBody,
            signStripe(unmappedBody)
          );

          assert.strictEqual(ignoredRes.response.status, 200);
          assert.strictEqual(ignoredRes.json.status, "ignored");

          const failedBody = JSON.stringify({
            data: {
              object: {
                amount_due: 4900,
                billing_details: { email: customerEmail },
                customer_email: null,
                receipt_email: "",
              },
            },
            id: "evt_stripe_dedup_1",
            type: "invoice.payment_failed",
          });

          const concurrentResults = yield* Effect.all(
            Array.from({ length: 5 }, () =>
              postWebhook(hook.endpointUrl, failedBody, signStripe(failedBody))
            ),
            { concurrency: "unbounded" }
          );

          const statuses = concurrentResults.map((entry) => entry.json.status);

          assert.strictEqual(
            statuses.filter((status) => status === "processed").length,
            1
          );
          assert.strictEqual(
            statuses.filter((status) => status === "duplicate").length,
            4
          );

          const contacts = yield* owner.contacts.list({
            params,
            query: { search: customerEmail },
          });

          assert.strictEqual(contacts.contacts.length, 1);

          const [contact] = contacts.contacts;

          assert.isDefined(contact);

          if (contact === undefined) {
            return;
          }

          const contactEvents = yield* owner.events.listForContact({
            params: { ...params, contactId: contact.id },
            query: {},
          });

          assert.strictEqual(contactEvents.events.length, 1);
          assert.strictEqual(contactEvents.events[0]?.name, "payment_failed");
          assert.deepStrictEqual(contactEvents.events[0]?.properties, {
            amount: 4900,
          });

          const ghSecret = "gh_header_routing_secret";

          const ghHook = yield* owner.incomingWebhooks.create({
            params,
            payload: {
              authHeader: "X-Hub-Signature-256",
              authMode: "hmac-custom",
              captureMode: false,
              enabled: true,
              mapping: {
                ...EMPTY_INCOMING_WEBHOOK_MAPPING,
                deduplication: {
                  header: "X-GitHub-Delivery",
                  source: "header",
                },
                emailPath: "sender.email",
                eventRouting: {
                  header: "X-GitHub-Event",
                  properties: {},
                  rules: [
                    {
                      incomingEvent: "star",
                      mailquiltEvent: EventName.make("github_star"),
                    },
                  ],
                  source: "header",
                },
              },
              name: "GitHub Stars",
              secret: Redacted.make(ghSecret),
            },
          });

          const ghBody = JSON.stringify({ sender: { email: customerEmail } });

          const ghHeaders = {
            "X-GitHub-Delivery": "deliv-uuid-001",
            "X-GitHub-Event": "star",
            "X-Hub-Signature-256": `sha256=${hmacHex(ghSecret, ghBody)}`,
          };

          const ghFirst = yield* postWebhook(
            ghHook.endpointUrl,
            ghBody,
            ghHeaders
          );

          const ghReplay = yield* postWebhook(
            ghHook.endpointUrl,
            ghBody,
            ghHeaders
          );

          assert.strictEqual(ghFirst.json.status, "processed");
          assert.strictEqual(ghReplay.json.status, "duplicate");

          const eventsAfterGh = yield* owner.events.listForContact({
            params: { ...params, contactId: contact.id },
            query: {},
          });

          assert.strictEqual(eventsAfterGh.events.length, 2);
          assert.strictEqual(eventsAfterGh.events[0]?.name, "github_star");
        })
    );

    test.effect(
      "never re-subscribes opted-out or suppressed Contacts when billing webhooks fire",
      () =>
        Effect.gen(function* verifyConsentAndSuppressionInvariants() {
          const owner = yield* signedInClient;

          const organization = yield* owner.organizations.create({
            payload: { name: "Consent Invariant Org" },
          });

          const params = { organizationId: organization.id };

          const list = yield* owner.lists.create({
            params,
            payload: { doubleOptIn: false, name: "Product Updates" },
          });

          const optedOutEmail = uniqueEmail();
          const suppressedEmail = uniqueEmail();

          const optedOutContact = yield* owner.contacts.create({
            params,
            payload: { email: optedOutEmail, fields: {} },
          });

          const sql = yield* SqlClient.SqlClient;

          yield* sql`
            update contacts
            set opted_out_at = now()
            where organization_id = ${organization.id}
              and id = ${optedOutContact.id}
          `;

          yield* owner.suppressions.add({
            params,
            payload: { emails: [suppressedEmail] },
          });

          const secret = "consent_secret";

          const hook = yield* owner.incomingWebhooks.create({
            params,
            payload: {
              authMode: "hmac-stripe",
              captureMode: false,
              enabled: true,
              mapping: {
                ...EMPTY_INCOMING_WEBHOOK_MAPPING,
                emailPath: "data.object.customer_email",
                eventRouting: {
                  path: "type",
                  properties: {},
                  rules: [
                    {
                      incomingEvent: "invoice.paid",
                      mailquiltEvent: EventName.make("invoice_paid"),
                    },
                  ],
                  source: "body",
                },
                listId: list.id,
              },
              name: "Stripe Consent Guard",
              secret: Redacted.make(secret),
            },
          });

          const nowSeconds = Math.floor(Date.now() / 1000);

          for (const email of [optedOutEmail, suppressedEmail]) {
            const payload = JSON.stringify({
              data: { object: { customer_email: email } },
              type: "invoice.paid",
            });

            const res = yield* postWebhook(hook.endpointUrl, payload, {
              "Stripe-Signature": `t=${nowSeconds},v1=${hmacHex(secret, `${nowSeconds}.${payload}`)}`,
            });

            assert.strictEqual(res.response.status, 200);
            assert.strictEqual(res.json.status, "processed");
          }

          const reloadedOptedOut = yield* owner.contacts.get({
            params: { ...params, contactId: optedOutContact.id },
          });

          assert.isNotNull(reloadedOptedOut.optedOutAt);
          assert.strictEqual(reloadedOptedOut.subscriptions.length, 0);

          const suppressedSearch = yield* owner.contacts.list({
            params,
            query: { search: suppressedEmail },
          });

          const [suppressedContact] = suppressedSearch.contacts;

          assert.isDefined(suppressedContact);

          if (suppressedContact !== undefined) {
            const reloadedSuppressed = yield* owner.contacts.get({
              params: { ...params, contactId: suppressedContact.id },
            });

            assert.strictEqual(reloadedSuppressed.subscriptions.length, 0);
          }
        })
    );

    test.effect(
      "instantiates and dry-run simulates all 3 SaaS lifecycle blueprints including Dunning Exit-on-Event Goal on invoice_paid",
      () =>
        Effect.gen(function* simulateSaasBlueprints() {
          const owner = yield* signedInClient;

          const organization = yield* owner.organizations.create({
            payload: { name: "SaaS Blueprints Org" },
          });

          const params = { organizationId: organization.id };

          const contact = yield* owner.contacts.create({
            params,
            payload: { email: uniqueEmail(), fields: {} },
          });

          const fromEmail = MailAddress.make("billing@saas.example");

          const blueprints = [
            {
              definition: {
                entryStepId: "send_1",
                steps: [
                  {
                    document: null,
                    fromEmail,
                    fromName: "SaaS Team",
                    html: "<p>Welcome to your trial.</p>",
                    id: "send_1",
                    kind: "send" as const,
                    nextStepId: "wait_1",
                    preheader: null,
                    providerConnectionId: null,
                    replyTo: null,
                    subject: "Welcome to your trial",
                    text: null,
                    trackClicks: false,
                    trackOpens: false,
                  },
                  {
                    id: "wait_1",
                    kind: "wait" as const,
                    nextStepId: "send_2",
                    schedule: {
                      amount: 7,
                      kind: "duration" as const,
                      unit: "days" as const,
                    },
                  },
                  {
                    document: null,
                    fromEmail,
                    fromName: "SaaS Team",
                    html: "<p>Your trial ends soon.</p>",
                    id: "send_2",
                    kind: "send" as const,
                    nextStepId: null,
                    preheader: null,
                    providerConnectionId: null,
                    replyTo: null,
                    subject: "Your trial ends soon",
                    text: null,
                    trackClicks: false,
                    trackOpens: false,
                  },
                ],
                trigger: {
                  eventName: EventName.make("trial_started"),
                  kind: "event_recorded" as const,
                  reEntry: "once" as const,
                },
              },
              goalMet: false,
              name: "Trial onboarding sequence",
            },
            {
              definition: {
                entryStepId: "send_1",
                goal: {
                  conditions: [
                    {
                      eventName: EventName.make("invoice_paid"),
                      kind: "event_recorded" as const,
                      propertyFilter: null,
                    },
                  ],
                },
                steps: [
                  {
                    document: null,
                    fromEmail,
                    fromName: "SaaS Team",
                    html: "<p>Payment failed.</p>",
                    id: "send_1",
                    kind: "send" as const,
                    nextStepId: "wait_1",
                    preheader: null,
                    providerConnectionId: null,
                    replyTo: null,
                    subject: "Action needed: payment failed",
                    text: null,
                    trackClicks: false,
                    trackOpens: false,
                  },
                  {
                    id: "wait_1",
                    kind: "wait" as const,
                    nextStepId: "send_2",
                    schedule: {
                      amount: 3,
                      kind: "duration" as const,
                      unit: "days" as const,
                    },
                  },
                  {
                    document: null,
                    fromEmail,
                    fromName: "SaaS Team",
                    html: "<p>Reminder: update payment method.</p>",
                    id: "send_2",
                    kind: "send" as const,
                    nextStepId: null,
                    preheader: null,
                    providerConnectionId: null,
                    replyTo: null,
                    subject: "Reminder: update payment method",
                    text: null,
                    trackClicks: false,
                    trackOpens: false,
                  },
                ],
                trigger: {
                  eventName: EventName.make("payment_failed"),
                  kind: "event_recorded" as const,
                  reEntry: "when_not_active" as const,
                },
              },
              goalMet: true,
              name: "Failed-payment dunning recovery",
            },
            {
              definition: {
                entryStepId: "wait_1",
                steps: [
                  {
                    id: "wait_1",
                    kind: "wait" as const,
                    nextStepId: "send_1",
                    schedule: {
                      amount: 14,
                      kind: "duration" as const,
                      unit: "days" as const,
                    },
                  },
                  {
                    document: null,
                    fromEmail,
                    fromName: "SaaS Team",
                    html: "<p>Quick update since you left.</p>",
                    id: "send_1",
                    kind: "send" as const,
                    nextStepId: null,
                    preheader: null,
                    providerConnectionId: null,
                    replyTo: null,
                    subject: "Quick update from SaaS Team",
                    text: null,
                    trackClicks: false,
                    trackOpens: false,
                  },
                ],
                trigger: {
                  eventName: EventName.make("subscription_canceled"),
                  kind: "event_recorded" as const,
                  reEntry: "when_not_active" as const,
                },
              },
              goalMet: false,
              name: "Cancellation win-back",
            },
          ];

          for (const bp of blueprints) {
            const created = yield* owner.automations.create({
              params,
              payload: {
                definition: bp.definition,
                name: bp.name,
                providerConnectionId: null,
              },
            });

            const sim = yield* owner.automations.simulate({
              params: { ...params, automationId: created.id },
              payload: {
                contactId: contact.id,
                goalEventMet: bp.goalMet,
                version: "draft",
              },
            });

            assert.isTrue(sim.eligible);
            assert.isAbove(sim.steps.length, 0);

            if (bp.goalMet) {
              assert.isTrue(
                sim.steps.some((step) => step.outcome === "goal-met"),
                "expected dunning simulation to exit early on invoice_paid goal"
              );
            }
          }
        })
    );

    test.effect(
      "deduplicates Standard Webhooks across webhook-* and svix-* prefix swaps and rejects mixed header families",
      () =>
        Effect.gen(function* verifyStandardWebhookPrefixSwapDedup() {
          const owner = yield* signedInClient;

          const organization = yield* owner.organizations.create({
            payload: { name: "Standard Webhooks Dedup Org" },
          });

          const params = { organizationId: organization.id };
          const rawKey = Buffer.from("0123456789abcdef01234567", "utf-8");
          const secret = `whsec_${rawKey.toString("base64")}`;

          const hook = yield* owner.incomingWebhooks.create({
            params,
            payload: {
              authMode: "standard-webhooks",
              captureMode: false,
              enabled: true,
              mapping: {
                ...EMPTY_INCOMING_WEBHOOK_MAPPING,
                deduplication: { header: "webhook-id", source: "header" },
                emailPath: "email",
              },
              name: "Svix Dedup Hook",
              secret: Redacted.make(secret),
            },
          });

          const nowSeconds = Math.floor(Date.now() / 1000);
          const body = JSON.stringify({ email: uniqueEmail() });
          const messageId = "msg_prefix_swap_1";

          const sig = `v1,${hmacBase64Bytes(rawKey, `${messageId}.${nowSeconds}.${body}`)}`;

          const first = yield* postWebhook(hook.endpointUrl, body, {
            "webhook-id": messageId,
            "webhook-signature": sig,
            "webhook-timestamp": String(nowSeconds),
          });

          assert.strictEqual(first.response.status, 200);
          assert.strictEqual(first.json.status, "processed");

          const swapped = yield* postWebhook(hook.endpointUrl, body, {
            "svix-id": messageId,
            "svix-signature": sig,
            "svix-timestamp": String(nowSeconds),
          });

          assert.strictEqual(swapped.response.status, 200);
          assert.strictEqual(swapped.json.status, "duplicate");

          const mixed = yield* postWebhook(hook.endpointUrl, body, {
            "svix-id": messageId,
            "svix-signature": sig,
            "svix-timestamp": String(nowSeconds),
            "webhook-id": "msg_forged_prefix",
          });

          assert.strictEqual(mixed.response.status, 401);
        })
    );

    test.effect(
      "keeps listDeliveries healthy when a long valid routing path misses and rejects invalid UTF-8 or NUL JSON payloads with 400",
      () =>
        Effect.gen(function* verifyCaptureAndDeliveryHardening() {
          const owner = yield* signedInClient;

          const organization = yield* owner.organizations.create({
            payload: { name: "Hardening Org" },
          });

          const params = { organizationId: organization.id };
          const secret = "hardening_shared_secret";
          const longPath = `data.${"a".repeat(220)}.type`;

          const hook = yield* owner.incomingWebhooks.create({
            params,
            payload: {
              authMode: "shared-secret",
              captureMode: true,
              enabled: true,
              mapping: {
                ...EMPTY_INCOMING_WEBHOOK_MAPPING,
                emailPath: "email",
                eventRouting: {
                  path: longPath,
                  properties: {},
                  rules: [],
                  source: "body",
                },
              },
              name: "Hardened Capture Hook",
              secret: Redacted.make(secret),
            },
          });

          const missBody = JSON.stringify({ email: uniqueEmail() });

          const missRes = yield* postWebhook(hook.endpointUrl, missBody, {
            "X-Mailquilt-Secret": secret,
          });

          assert.strictEqual(missRes.response.status, 200);
          assert.strictEqual(missRes.json.status, "ignored");

          const deliveries = yield* owner.incomingWebhooks.listDeliveries({
            params: { ...params, webhookId: hook.id },
          });

          assert.strictEqual(deliveries.length, 1);
          assert.isAtMost(deliveries[0]?.detail.length ?? 0, 240);

          const prefix = Buffer.from('{"email":"a@b.com","note":"', "utf-8");
          const suffix = Buffer.from('"}', "utf-8");
          const invalidUtf8 = Buffer.alloc(65_536, 0x61);
          prefix.copy(invalidUtf8, 0);
          invalidUtf8[prefix.length] = 0xe9;
          suffix.copy(invalidUtf8, invalidUtf8.length - suffix.length);

          const invalidUtf8Res = yield* postWebhook(
            hook.endpointUrl,
            invalidUtf8,
            {
              "X-Mailquilt-Secret": secret,
            }
          );

          assert.strictEqual(invalidUtf8Res.response.status, 400);

          const nulRes = yield* postWebhook(
            hook.endpointUrl,
            '{"email":"a@b.com","note":"bad\\u0000byte"}',
            {
              "X-Mailquilt-Secret": secret,
            }
          );

          assert.strictEqual(nulRes.response.status, 400);
        })
    );
  }
);
