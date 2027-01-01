import { assert, layer } from "@effect/vitest";
import { SendBounced } from "@repo/core";
import { OutboundWebhookSenderOutbox, SmtpOutbox } from "@repo/core/testing";
import { SendFailed, StepIdSchema } from "@repo/domain";
import type { ListId, OrganizationId } from "@repo/domain";
import { DateTime, Effect, Redacted, Stream } from "effect";
import { SqlClient } from "effect/sql";

import { clientWithCookie, signedInAccount, uniqueEmail } from "./accounts.ts";
import { APP_URL, AppFetch, QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const FAST_SMTP = {
  name: "Primary SMTP",
  provider: "smtp" as const,
  smtp: {
    host: "smtp.example.com",
    port: 587,
    security: "starttls" as const,
  },
};

const encodeCsv = (csv: string) => Stream.make(new TextEncoder().encode(csv));

const extractReconfirmUrl = (html: string) => {
  const match = /href="(?<url>[^"]*\/reconfirm\?token=[^"]+)"/u.exec(html);

  if (match?.groups?.url === undefined) {
    assert.fail("Expected re-confirmation link in email HTML");
  }

  return match.groups.url.replaceAll("&amp;", "&");
};

const setupFixture = (withSending = false) =>
  Effect.gen(function* setupOrg() {
    const account = yield* signedInAccount;
    const client = yield* clientWithCookie(account.cookie);

    const org = yield* client.organizations.create({
      payload: { name: "Boreal Coffee" },
    });

    const params = { organizationId: org.id };

    const list = yield* client.lists.create({
      params,
      payload: { doubleOptIn: false, name: "Newsletter" },
    });

    if (!withSending) {
      return { account, client, domain: "", list, org, params };
    }

    const domain = `${org.id.toLowerCase().replaceAll("_", "-")}.example`;

    yield* client.organizations.updatePostalAddress({
      params,
      payload: { postalAddress: "14 Mill Lane\nToronto ON M5V 2T6" },
    });

    yield* addReadySendingDomain({ client, params }, domain);

    yield* client.providerConnections.create({
      params,
      payload: {
        ...FAST_SMTP,
        from: { email: `hello@${domain}`, name: "Boreal Coffee" },
      },
    });

    return { account, client, domain, list, org, params };
  });

type TestClient = Effect.Success<ReturnType<typeof clientWithCookie>>;

const runImport = (
  client: TestClient,
  params: { readonly organizationId: OrganizationId },
  listId: ListId,
  csv: string,
  mapping: {
    readonly clickProfilingAllowedColumn?: number | null;
    readonly consentExpiresAtColumn?: number | null;
    readonly emailColumn: number;
    readonly legalBasisColumn?: number | null;
    readonly openPixelAllowedColumn?: number | null;
  }
) =>
  Effect.gen(function* executeCsvImport() {
    const uploaded = yield* client.contactImports.upload({
      params,
      payload: encodeCsv(csv),
      query: { filename: "reconfirm-imports.csv" },
    });

    yield* client.contactImports.start({
      params: { ...params, importId: uploaded.id },
      payload: {
        listIds: [listId],
        mapping: {
          ...mapping,
          fields: {},
        },
      },
    });

    const worker = yield* QueueWorker;
    yield* worker.deliverAll;

    return yield* client.contactImports.get({
      params: { ...params, importId: uploaded.id },
    });
  });

layer(TestApp, { timeout: 120_000 })(
  "CASL re-confirmation, imports, and identify guardrails (Postgres)",
  (test) => {
    test.effect(
      "persists confirmation_deliveries on sendReconfirmation and records sync bounce, webhook, and suppression sync on SendBounced",
      () =>
        Effect.gen(function* testReconfirmDeliveryAndSyncBounce() {
          const { client, domain, list, org, params } =
            yield* setupFixture(true);

          const smtpOutbox = yield* SmtpOutbox;
          const webhookOutbox = yield* OutboundWebhookSenderOutbox;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          yield* webhookOutbox.clear;

          const sendGridConn = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { apiKey: Redacted.make("test-sg-aaaa") },
              from: { email: `sync@${domain}`, name: "Boreal Sync" },
              name: "SendGrid Sync",
              provider: "sendgrid",
              suppressionSync: {
                enabled: true,
                includeUnsubscribes: false,
              },
            },
          });

          yield* client.outboundWebhooks.create({
            params,
            payload: {
              description: "Bounce Hook",
              events: ["email.bounced"],
              url: "https://hooks.example.com/reconfirm-bounces",
            },
          });

          const okContact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              legalBasis: "implied_purchase",
              listIds: [list.id],
            },
          });

          yield* client.contacts.sendReconfirmation({
            params: { ...params, contactId: okContact.id, listId: list.id },
          });

          const deliveries = yield* sql<{
            readonly provider_message_id: string | null;
          }>`
            select provider_message_id
            from confirmation_deliveries
            where organization_id = ${org.id}
              and contact_id = ${okContact.id}
          `;

          assert.strictEqual(deliveries.length, 1);
          assert.isNotNull(deliveries[0]?.provider_message_id ?? null);
          assert.isAbove((deliveries[0]?.provider_message_id ?? "").length, 0);

          const bounceContact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              legalBasis: "implied_purchase",
              listIds: [list.id],
            },
          });

          yield* smtpOutbox.failNextSend(
            new SendBounced({
              failed: new SendFailed({
                detail: "550 5.1.1 User unknown",
                reason: "rejected",
              }),
              kind: "hard-bounce",
            })
          );

          const sendErr = yield* client.contacts
            .sendReconfirmation({
              params: {
                ...params,
                contactId: bounceContact.id,
                listId: list.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(sendErr._tag, "SendFailed");

          const deliveredJobs = yield* worker.deliverAll;

          const suppressions = yield* client.suppressions.list({
            params,
            query: {},
          });

          assert.isTrue(
            suppressions.suppressions.some(
              (s) =>
                s.email === bounceContact.email && s.reason === "hard-bounce"
            )
          );

          const hookRequests = yield* webhookOutbox.requests;

          assert.isTrue(
            hookRequests.some(
              (req) =>
                req.body.includes('"email.bounced"') &&
                req.body.includes(bounceContact.email)
            )
          );

          assert.isTrue(
            deliveredJobs.some(
              (job) =>
                job._tag === "SyncProviderSuppression" &&
                job.providerConnectionId === sendGridConn.id &&
                job.email === bounceContact.email &&
                job.reason === "hard-bounce"
            )
          );
        })
    );

    test.effect(
      "enforces per-subscription and per-actor rate limits with RateLimit-* and Retry-After headers on sendReconfirmation",
      () =>
        Effect.gen(function* testReconfirmRateLimits() {
          const { account, client, list, org, params } =
            yield* setupFixture(true);

          const appFetch = yield* AppFetch;

          const contact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              legalBasis: "implied_purchase",
              listIds: [list.id],
            },
          });

          const reconfirmEndpoint = `${APP_URL}/api/organizations/${org.id}/contacts/${contact.id}/lists/${list.id}/reconfirm`;

          for (let i = 0; i < 3; i += 1) {
            const resp = yield* Effect.promise(() =>
              appFetch(
                new Request(reconfirmEndpoint, {
                  headers: { cookie: account.cookie },
                  method: "POST",
                })
              )
            );

            assert.strictEqual(resp.status, 204);
            assert.isNotNull(resp.headers.get("RateLimit-Limit"));
            assert.isNotNull(resp.headers.get("RateLimit-Remaining"));
            assert.isNotNull(resp.headers.get("RateLimit-Reset"));
          }

          const limitedResp = yield* Effect.promise(() =>
            appFetch(
              new Request(reconfirmEndpoint, {
                headers: { cookie: account.cookie },
                method: "POST",
              })
            )
          );

          assert.strictEqual(limitedResp.status, 429);
          assert.strictEqual(limitedResp.headers.get("RateLimit-Limit"), "3");
          assert.strictEqual(
            limitedResp.headers.get("RateLimit-Remaining"),
            "0"
          );
          assert.isNotNull(limitedResp.headers.get("RateLimit-Reset"));
          assert.isNotNull(limitedResp.headers.get("Retry-After"));
        })
    );

    test.effect(
      "returns 410 Gone on GET and POST /reconfirm for plaintext and GDPR-erased hashed suppressions, and rejects replaying a used token even if consent returns to implied",
      () =>
        Effect.gen(function* testReconfirmSuppressionsAndReplay() {
          const { client, list, org, params } = yield* setupFixture(true);
          const outbox = yield* SmtpOutbox;
          const appFetch = yield* AppFetch;
          const sql = yield* SqlClient.SqlClient;

          const plaintextContact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              legalBasis: "implied_purchase",
              listIds: [list.id],
            },
          });

          const hashedContact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              legalBasis: "implied_purchase",
              listIds: [list.id],
            },
          });

          const replayContact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              legalBasis: "implied_purchase",
              listIds: [list.id],
            },
          });

          yield* client.contacts.sendReconfirmation({
            params: {
              ...params,
              contactId: plaintextContact.id,
              listId: list.id,
            },
          });

          const plaintextUrl = new URL(
            extractReconfirmUrl((yield* outbox.sent).at(-1)?.email.html ?? "")
          );

          yield* client.contacts.sendReconfirmation({
            params: {
              ...params,
              contactId: hashedContact.id,
              listId: list.id,
            },
          });

          const hashedUrl = new URL(
            extractReconfirmUrl((yield* outbox.sent).at(-1)?.email.html ?? "")
          );

          yield* client.contacts.sendReconfirmation({
            params: {
              ...params,
              contactId: replayContact.id,
              listId: list.id,
            },
          });

          const replayUrl = new URL(
            extractReconfirmUrl((yield* outbox.sent).at(-1)?.email.html ?? "")
          );

          yield* client.suppressions.add({
            params,
            payload: { emails: [plaintextContact.email] },
          });

          const [hashedRow] = yield* sql<{
            readonly email_hash: string | null;
          }>`
            select email_hash from contacts
            where organization_id = ${org.id} and id = ${hashedContact.id}
          `;

          assert.isNotNull(hashedRow?.email_hash ?? null);

          yield* sql`
            insert into suppressions (id, organization_id, email, email_hash, reason)
            values (
              'sup_01h455vb4pex5vsknk084sn05z',
              ${org.id},
              null,
              ${hashedRow?.email_hash ?? ""},
              'unsubscribed'
            )
          `;

          yield* sql`
            update contacts
            set email_hash = null
            where organization_id = ${org.id} and id = ${hashedContact.id}
          `;

          const sendSuppressedErr = yield* client.contacts
            .sendReconfirmation({
              params: {
                ...params,
                contactId: hashedContact.id,
                listId: list.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            sendSuppressedErr._tag,
            "SubscriptionNotSubscribed"
          );

          for (const [label, url, contact] of [
            ["plaintext", plaintextUrl, plaintextContact],
            ["hashed", hashedUrl, hashedContact],
          ] as const) {
            const path = `${url.pathname}${url.search}`;

            const getResp = yield* Effect.promise(() =>
              appFetch(new Request(`${APP_URL}${path}`, { method: "GET" }))
            );

            assert.strictEqual(
              getResp.status,
              410,
              `GET /reconfirm (${label})`
            );
            const getHtml = yield* Effect.promise(() => getResp.text());
            assert.notInclude(getHtml, contact.email);

            const postResp = yield* Effect.promise(() =>
              appFetch(new Request(`${APP_URL}${path}`, { method: "POST" }))
            );

            assert.strictEqual(
              postResp.status,
              410,
              `POST /reconfirm (${label})`
            );

            const after = yield* client.contacts.get({
              params: { ...params, contactId: contact.id },
            });

            assert.strictEqual(
              after.subscriptions[0]?.legalBasis,
              "implied_purchase"
            );
          }

          const suppressedArtifacts = yield* sql<{ readonly cnt: number }>`
            select count(*)::int as cnt from consent_artifacts
            where organization_id = ${org.id} and kind = 'reconfirm'
          `;

          assert.strictEqual(suppressedArtifacts[0]?.cnt, 0);

          const replayPath = `${replayUrl.pathname}${replayUrl.search}`;

          const firstPost = yield* Effect.promise(() =>
            appFetch(new Request(`${APP_URL}${replayPath}`, { method: "POST" }))
          );

          assert.strictEqual(firstPost.status, 200);

          yield* client.contacts.updateSubscriptionConsent({
            params: {
              ...params,
              contactId: replayContact.id,
              listId: list.id,
            },
            payload: {
              consentExpiresAt: DateTime.makeUnsafe("2029-01-01T00:00:00.000Z"),
              legalBasis: "implied_purchase",
            },
          });

          const replayGet = yield* Effect.promise(() =>
            appFetch(new Request(`${APP_URL}${replayPath}`, { method: "GET" }))
          );

          assert.strictEqual(replayGet.status, 410);

          const replayPost = yield* Effect.promise(() =>
            appFetch(new Request(`${APP_URL}${replayPath}`, { method: "POST" }))
          );

          assert.strictEqual(replayPost.status, 410);

          const afterReplay = yield* client.contacts.get({
            params: { ...params, contactId: replayContact.id },
          });

          assert.strictEqual(
            afterReplay.subscriptions[0]?.legalBasis,
            "implied_purchase"
          );

          yield* client.contacts.sendReconfirmation({
            params: {
              ...params,
              contactId: replayContact.id,
              listId: list.id,
            },
          });

          const freshUrl = new URL(
            extractReconfirmUrl((yield* outbox.sent).at(-1)?.email.html ?? "")
          );

          const freshPath = `${freshUrl.pathname}${freshUrl.search}`;

          const freshGet = yield* Effect.promise(() =>
            appFetch(new Request(`${APP_URL}${freshPath}`, { method: "GET" }))
          );

          assert.strictEqual(freshGet.status, 200);

          const freshPost = yield* Effect.promise(() =>
            appFetch(new Request(`${APP_URL}${freshPath}`, { method: "POST" }))
          );

          assert.strictEqual(freshPost.status, 200);

          const afterFresh = yield* client.contacts.get({
            params: { ...params, contactId: replayContact.id },
          });

          assert.strictEqual(
            afterFresh.subscriptions[0]?.legalBasis,
            "express"
          );
        })
    );

    test.effect(
      "preserves expired/active CASL expiry on blank CSV cells and preserves explicit false tracking opt-outs on CSV re-import",
      () =>
        Effect.gen(function* testCsvBlankExpiryAndTrackingOptOut() {
          const { client, list, org, params } = yield* setupFixture();
          const sql = yield* SqlClient.SqlClient;

          const expiredEmail = uniqueEmail();
          const activeEmail = uniqueEmail();
          const brandNewEmail = uniqueEmail();
          const optOutTrackingEmail = uniqueEmail();

          const expiredContact = yield* client.contacts.create({
            params,
            payload: {
              consentExpiresAt: DateTime.makeUnsafe("2021-05-01T00:00:00.000Z"),
              email: expiredEmail,
              legalBasis: "implied_purchase",
              listIds: [list.id],
            },
          });

          yield* sql`
            update subscriptions
            set consent_expired_recorded_at = '2021-05-02T00:00:00.000Z'::timestamptz
            where organization_id = ${org.id}
              and contact_id = ${expiredContact.id}
              and list_id = ${list.id}
          `;

          const activeContact = yield* client.contacts.create({
            params,
            payload: {
              consentExpiresAt: DateTime.makeUnsafe("2027-08-01T00:00:00.000Z"),
              email: activeEmail,
              legalBasis: "implied_purchase",
              listIds: [list.id],
            },
          });

          const trackingContact = yield* client.contacts.create({
            params,
            payload: {
              clickProfilingAllowed: false,
              email: optOutTrackingEmail,
              listIds: [list.id],
              openPixelAllowed: false,
            },
          });

          const csv = [
            "email,legal_basis,consent_expires_at,open_pixel_allowed,click_profiling_allowed",
            `${expiredEmail},implied_purchase,,,`,
            `${activeEmail},implied_purchase,,,`,
            `${brandNewEmail},implied_purchase,,,`,
            `${optOutTrackingEmail},,,true,true`,
          ].join("\n");

          const completed = yield* runImport(client, params, list.id, csv, {
            clickProfilingAllowedColumn: 4,
            consentExpiresAtColumn: 2,
            emailColumn: 0,
            legalBasisColumn: 1,
            openPixelAllowedColumn: 3,
          });

          assert.strictEqual(completed.status, "completed");

          const [expiredRow] = yield* sql<{
            readonly consent_expired_recorded_at: Date | null;
            readonly consent_expires_at: Date | null;
          }>`
            select consent_expires_at, consent_expired_recorded_at
            from subscriptions
            where organization_id = ${org.id}
              and contact_id = ${expiredContact.id}
              and list_id = ${list.id}
          `;

          assert.strictEqual(
            expiredRow?.consent_expires_at?.toISOString(),
            "2021-05-01T00:00:00.000Z"
          );
          assert.strictEqual(
            expiredRow?.consent_expired_recorded_at?.toISOString(),
            "2021-05-02T00:00:00.000Z"
          );

          const activeAfter = yield* client.contacts.get({
            params: { ...params, contactId: activeContact.id },
          });

          assert.strictEqual(
            activeAfter.subscriptions[0]?.consentExpiresAt
              ? DateTime.formatIso(
                  activeAfter.subscriptions[0].consentExpiresAt
                )
              : null,
            "2027-08-01T00:00:00.000Z"
          );

          const brandNewAfter = yield* client.contacts.list({
            params,
            query: { search: brandNewEmail },
          });

          const brandNewExpiry =
            brandNewAfter.contacts[0]?.subscriptions[0]?.consentExpiresAt ??
            null;

          assert.isNotNull(brandNewExpiry);

          const trackingAfter = yield* client.contacts.get({
            params: { ...params, contactId: trackingContact.id },
          });

          assert.strictEqual(trackingAfter.openPixelAllowed, false);
          assert.strictEqual(trackingAfter.clickProfilingAllowed, false);
        })
    );

    test.effect(
      "skips list_joined enrollment on /identify with already-expired CASL consent and records source=member on member tracking_consent_updated",
      () =>
        Effect.gen(function* testIdentifyExpiryAndSource() {
          const { client, list, params } = yield* setupFixture();
          const worker = yield* QueueWorker;

          const targetList = yield* client.lists.create({
            params,
            payload: { doubleOptIn: false, name: "Automation Target" },
          });

          const auto = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: StepIdSchema.make("add_target"),
                steps: [
                  {
                    id: StepIdSchema.make("add_target"),
                    kind: "add_to_list",
                    listId: targetList.id,
                    nextStepId: null,
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "once",
                },
              },
              name: "List Joined Trigger",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: auto.id },
          });

          const expiredEmail = uniqueEmail();

          const identified = yield* client.contacts.identify({
            params,
            payload: {
              consentExpiresAt: DateTime.makeUnsafe("2020-01-01T00:00:00.000Z"),
              email: expiredEmail,
              legalBasis: "implied_inquiry",
              listIds: [list.id],
              traits: {
                open_pixel_allowed: false,
              },
            },
          });

          yield* worker.deliverAll;

          const after = yield* client.contacts.get({
            params: { ...params, contactId: identified.id },
          });

          assert.isFalse(
            after.subscriptions.some((sub) => sub.listId === targetList.id)
          );

          const events = yield* client.contacts.consentEvents({
            params: { ...params, contactId: identified.id },
          });

          const trackingEvent = events.find(
            (event) => event.action === "tracking_consent_updated"
          );

          assert.isDefined(trackingEvent);
          assert.strictEqual(trackingEvent?.source, "member");
        })
    );
  }
);
