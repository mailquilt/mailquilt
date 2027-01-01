import { assert, layer } from "@effect/vitest";
import { SignedTokens } from "@repo/core";
import { SmtpOutbox } from "@repo/core/testing";
import { ListIdSchema } from "@repo/domain";
import type { ListId, OrganizationId } from "@repo/domain";
import { DateTime, Effect, Stream } from "effect";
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

const daysBetween = (
  later: DateTime.Utc | null | undefined,
  earlier: DateTime.Utc | undefined
) => {
  if (later === null || later === undefined || earlier === undefined) {
    return 0;
  }

  return (
    (DateTime.toEpochMillis(later) - DateTime.toEpochMillis(earlier)) /
    86_400_000
  );
};

const setupFixture = (withSending = false) =>
  Effect.gen(function* setupCaslFixture() {
    const account = yield* signedInAccount;
    const client = yield* clientWithCookie(account.cookie);

    const org = yield* client.organizations.create({
      payload: { name: "Maple Roasters" },
    });

    const params = { organizationId: org.id };

    const list = yield* client.lists.create({
      params,
      payload: { doubleOptIn: false, name: "Newsletter" },
    });

    if (!withSending) {
      return { client, connection: undefined, domain: "", list, org, params };
    }

    const domain = `${org.id.toLowerCase().replaceAll("_", "-")}.example`;

    yield* client.organizations.updatePostalAddress({
      params,
      payload: { postalAddress: "14 Mill Lane\nToronto ON M5V 2T6" },
    });

    yield* addReadySendingDomain({ client, params }, domain);

    const connection = yield* client.providerConnections.create({
      params,
      payload: {
        ...FAST_SMTP,
        from: { email: `hello@${domain}`, name: "Maple Roasters" },
      },
    });

    return { client, connection, domain, list, org, params };
  });

const extractReconfirmUrl = (html: string) => {
  const match = /href="(?<url>[^"]*\/reconfirm\?token=[^"]+)"/u.exec(html);

  if (match?.groups?.url === undefined) {
    assert.fail("Expected re-confirmation link in email HTML");
  }

  return match.groups.url.replaceAll("&amp;", "&");
};

type TestClient = Effect.Success<ReturnType<typeof clientWithCookie>>;

const runImport = (
  client: TestClient,
  params: { readonly organizationId: OrganizationId },
  listId: ListId,
  csv: string,
  mapping: {
    readonly consentExpiresAtColumn?: number;
    readonly emailColumn: number;
    readonly legalBasisColumn?: number;
  }
) =>
  Effect.gen(function* executeCsvImport() {
    const uploaded = yield* client.contactImports.upload({
      params,
      payload: encodeCsv(csv),
      query: { filename: "casl.csv" },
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
  "CASL implied-consent expiry (Postgres)",
  (test) => {
    test.effect(
      "defaults purchase to +24m and inquiry to +6m and rejects expiry on express",
      () =>
        Effect.gen(function* testDefaults() {
          const { client, list, params } = yield* setupFixture();

          const expressRejected = yield* client.contacts
            .create({
              params,
              payload: {
                consentExpiresAt: DateTime.makeUnsafe(
                  "2028-01-01T00:00:00.000Z"
                ),
                email: "invalid-express@example.ca",
                legalBasis: "express",
                listIds: [list.id],
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(expressRejected._tag, "InvalidConsentExpiry");

          const identifyExpressRejected = yield* client.contacts
            .identify({
              params,
              payload: {
                consentExpiresAt: DateTime.makeUnsafe(
                  "2028-01-01T00:00:00.000Z"
                ),
                email: "invalid-identify-express@example.ca",
                legalBasis: "express",
                listIds: [list.id],
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            identifyExpressRejected._tag,
            "InvalidConsentExpiry"
          );

          const purchaseContact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              legalBasis: "implied_purchase",
              listIds: [list.id],
            },
          });

          const inquiryContact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              legalBasis: "implied_inquiry",
              listIds: [list.id],
            },
          });

          const [purchaseSub] = purchaseContact.subscriptions;
          const [inquirySub] = inquiryContact.subscriptions;

          assert.strictEqual(purchaseSub?.legalBasis, "implied_purchase");
          assert.strictEqual(inquirySub?.legalBasis, "implied_inquiry");

          const purchaseDays = daysBetween(
            purchaseSub?.consentExpiresAt,
            purchaseSub?.createdAt
          );

          const inquiryDays = daysBetween(
            inquirySub?.consentExpiresAt,
            inquirySub?.createdAt
          );

          assert.isAbove(purchaseDays, 700);
          assert.isBelow(purchaseDays, 740);
          assert.isAbove(inquiryDays, 175);
          assert.isBelow(inquiryDays, 190);
        })
    );

    test.effect(
      "filters segments by legal basis, expiry window, and list_subscription=subscribed and upgrades expired subscriptions",
      () =>
        Effect.gen(function* testSegmentsAndUpgrade() {
          const { client, list, params } = yield* setupFixture();
          const purchaseEmail = uniqueEmail();
          const inquiryEmail = uniqueEmail();

          yield* client.contacts.create({
            params,
            payload: {
              email: purchaseEmail,
              legalBasis: "implied_purchase",
              listIds: [list.id],
            },
          });

          yield* client.contacts.create({
            params,
            payload: {
              email: inquiryEmail,
              legalBasis: "implied_inquiry",
              listIds: [list.id],
            },
          });

          const expiredContact = yield* client.contacts.create({
            params,
            payload: {
              consentExpiresAt: DateTime.makeUnsafe("2020-01-01T00:00:00.000Z"),
              email: uniqueEmail(),
              legalBasis: "implied_inquiry",
              listIds: [list.id],
            },
          });

          const expiringSegment = yield* client.segments.preview({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [
                  {
                    days: 200,
                    kind: "consent_expires_within_days",
                    operator: "within_days",
                  },
                ],
              },
            },
            query: {},
          });

          assert.strictEqual(expiringSegment.total, 1);
          assert.strictEqual(expiringSegment.contacts[0]?.email, inquiryEmail);

          const subscribedListSegment = yield* client.segments.preview({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [
                  {
                    kind: "list_subscription",
                    listId: list.id,
                    operator: "subscribed",
                  },
                ],
              },
            },
            query: {},
          });

          assert.strictEqual(subscribedListSegment.total, 2);

          const basisSegment = yield* client.segments.preview({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [
                  {
                    kind: "legal_basis",
                    operator: "eq",
                    value: "implied_purchase",
                  },
                ],
              },
            },
            query: {},
          });

          assert.strictEqual(basisSegment.total, 1);
          assert.strictEqual(basisSegment.contacts[0]?.email, purchaseEmail);

          const filteredContacts = yield* client.contacts.list({
            params,
            query: { listId: list.id, status: "subscribed" },
          });

          assert.strictEqual(filteredContacts.total, 2);

          const upgraded = yield* client.contacts.updateSubscriptionConsent({
            params: {
              ...params,
              contactId: expiredContact.id,
              listId: list.id,
            },
            payload: { legalBasis: "express" },
          });

          assert.strictEqual(upgraded.subscriptions[0]?.legalBasis, "express");
          assert.isNull(upgraded.subscriptions[0]?.consentExpiresAt ?? null);

          const events = yield* client.contacts.consentEvents({
            params: { ...params, contactId: expiredContact.id },
          });

          assert.isTrue(events.some((event) => event.action === "reconfirmed"));

          const unsubContact = yield* client.contacts.unsubscribe({
            params: {
              ...params,
              contactId: expiredContact.id,
              listId: list.id,
            },
          });

          const refusedUpgrade = yield* client.contacts
            .updateSubscriptionConsent({
              params: {
                ...params,
                contactId: unsubContact.id,
                listId: list.id,
              },
              payload: { legalBasis: "express" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(refusedUpgrade._tag, "SubscriptionNotSubscribed");
        })
    );

    test.effect(
      "excludes expired implied consent from campaigns, mid-send claims, automations, and simulation while keeping transactional sends working",
      () =>
        Effect.gen(function* testExclusionAndTransactionalImmunity() {
          const { client, connection, domain, list, org, params } =
            yield* setupFixture(true);

          const sql = yield* SqlClient.SqlClient;
          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const activeEmail = uniqueEmail();
          const expiredEmail = uniqueEmail();
          const midSendEmail = uniqueEmail();

          const activeContact = yield* client.contacts.create({
            params,
            payload: {
              email: activeEmail,
              legalBasis: "implied_purchase",
              listIds: [list.id],
            },
          });

          const expiredContact = yield* client.contacts.create({
            params,
            payload: {
              consentExpiresAt: DateTime.makeUnsafe("2020-01-01T00:00:00.000Z"),
              email: expiredEmail,
              legalBasis: "implied_inquiry",
              listIds: [list.id],
            },
          });

          const midSendContact = yield* client.contacts.create({
            params,
            payload: {
              email: midSendEmail,
              legalBasis: "implied_inquiry",
              listIds: [list.id],
            },
          });

          const listInfo = yield* client.lists.get({
            params: { ...params, listId: list.id },
          });

          assert.strictEqual(listInfo.subscriptions.subscribed, 2);

          const segment = yield* client.segments.create({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [
                  {
                    kind: "list_subscription",
                    listId: list.id,
                    operator: "subscribed",
                  },
                ],
              },
              name: "Subscribed Segment",
            },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `hello@${domain}`, name: "Maple Roasters" },
              html: "<p>Hello CASL</p>",
              listIds: [],
              providerConnectionId: connection?.id ?? null,
              segmentIds: [segment.id],
              subject: "Spring roast",
            },
          });

          const sentCampaign = yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(sentCampaign.recipients.total, 2);

          yield* sql`
            update subscriptions
            set consent_expires_at = '2020-01-01T00:00:00.000Z'::timestamptz
            where organization_id = ${org.id}
              and contact_id = ${midSendContact.id}
              and list_id = ${list.id}
          `;

          yield* worker.deliverAll;

          const sentAfterCampaign = yield* outbox.sent;
          const campaignRecipients = sentAfterCampaign.map((m) => m.email.to);

          assert.deepStrictEqual(campaignRecipients, [activeEmail]);

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_1",
                steps: [
                  {
                    fromEmail: `hello@${domain}`,
                    fromName: "Maple Roasters",
                    html: "<p>Auto email</p>",
                    id: "send_1",
                    kind: "send",
                    nextStepId: null,
                    providerConnectionId: connection?.id ?? null,
                    replyTo: null,
                    subject: "Welcome auto",
                    text: "Auto email",
                    trackClicks: true,
                    trackOpens: true,
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: list.id,
                  reEntry: "always",
                },
              },
              name: "CASL Auto",
            },
          });

          const simulated = yield* client.automations.simulate({
            params: { ...params, automationId: automation.id },
            payload: { contactId: expiredContact.id },
          });

          const sendStepOutcome = simulated.steps.find(
            (s) => s.kind === "send"
          )?.outcome;

          assert.strictEqual(sendStepOutcome, "skipped");

          const activeSimulated = yield* client.automations.simulate({
            params: { ...params, automationId: automation.id },
            payload: { contactId: activeContact.id },
          });

          const activeSendStepOutcome = activeSimulated.steps.find(
            (s) => s.kind === "send"
          )?.outcome;

          assert.strictEqual(activeSendStepOutcome, "would-send");

          const trxBefore = sentAfterCampaign.length;

          const trx = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Your receipt</p>",
              subject: "Receipt #100",
              to: expiredEmail,
            },
          });

          yield* worker.deliverAll;

          const trxStatus = yield* client.transactional.get({
            params: { ...params, messageId: trx.id },
          });

          assert.strictEqual(trxStatus.status, "sent");
          const sentAfterTrx = yield* outbox.sent;
          assert.strictEqual(sentAfterTrx.length, trxBefore + 1);
          assert.strictEqual(sentAfterTrx.at(-1)?.email.to, expiredEmail);
        })
    );

    test.effect(
      "serves cookieless GET/POST /reconfirm with security headers, atomic upgrade, replay 410, suspended 410, and sendReconfirmation 409 guards",
      () =>
        Effect.gen(function* testReconfirmFlow() {
          const { client, list, org, params } = yield* setupFixture(true);
          const outbox = yield* SmtpOutbox;
          const appFetch = yield* AppFetch;
          const sql = yield* SqlClient.SqlClient;
          const tokens = yield* SignedTokens;

          const activeImplied = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              legalBasis: "implied_purchase",
              listIds: [list.id],
            },
          });

          const expiredImplied = yield* client.contacts.create({
            params,
            payload: {
              consentExpiresAt: DateTime.makeUnsafe("2020-01-01T00:00:00.000Z"),
              email: uniqueEmail(),
              legalBasis: "implied_inquiry",
              listIds: [list.id],
            },
          });

          const expressContact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              legalBasis: "express",
              listIds: [list.id],
            },
          });

          const expiredSendErr = yield* client.contacts
            .sendReconfirmation({
              params: {
                ...params,
                contactId: expiredImplied.id,
                listId: list.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(expiredSendErr._tag, "SubscriptionNotSubscribed");

          const expressSendErr = yield* client.contacts
            .sendReconfirmation({
              params: {
                ...params,
                contactId: expressContact.id,
                listId: list.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(expressSendErr._tag, "SubscriptionNotSubscribed");

          const sentBefore = (yield* outbox.sent).length;

          yield* client.contacts.sendReconfirmation({
            params: { ...params, contactId: activeImplied.id, listId: list.id },
          });

          const sentAfter = yield* outbox.sent;
          assert.strictEqual(sentAfter.length, sentBefore + 1);

          const reconfirmUrl = extractReconfirmUrl(
            sentAfter.at(-1)?.email.html ?? ""
          );

          const parsedUrl = new URL(reconfirmUrl);
          const getPath = `${parsedUrl.pathname}${parsedUrl.search}`;

          const getResp = yield* Effect.promise(() =>
            appFetch(new Request(`${APP_URL}${getPath}`, { method: "GET" }))
          );

          assert.strictEqual(getResp.status, 200);
          assert.strictEqual(getResp.headers.get("cache-control"), "no-store");
          assert.strictEqual(
            getResp.headers.get("referrer-policy"),
            "no-referrer"
          );
          assert.strictEqual(getResp.headers.get("x-robots-tag"), "noindex");
          assert.isNotNull(getResp.headers.get("content-security-policy"));
          assert.isNull(getResp.headers.get("set-cookie"));

          const beforePost = yield* client.contacts.get({
            params: { ...params, contactId: activeImplied.id },
          });

          assert.strictEqual(
            beforePost.subscriptions[0]?.legalBasis,
            "implied_purchase"
          );

          const postResp = yield* Effect.promise(() =>
            appFetch(new Request(`${APP_URL}${getPath}`, { method: "POST" }))
          );

          assert.strictEqual(postResp.status, 200);
          const postHtml = yield* Effect.promise(() => postResp.text());
          assert.include(postHtml, "Express consent recorded");
          assert.include(postHtml, 'class="mq-notice"');

          const afterPost = yield* client.contacts.get({
            params: { ...params, contactId: activeImplied.id },
          });

          assert.strictEqual(afterPost.subscriptions[0]?.legalBasis, "express");
          assert.isNull(afterPost.subscriptions[0]?.consentExpiresAt ?? null);

          const artifacts = yield* sql<{ readonly kind: string }>`
            select kind from consent_artifacts
            where organization_id = ${org.id} and kind = 'reconfirm'
          `;

          assert.strictEqual(artifacts.length, 1);

          const replayGet = yield* Effect.promise(() =>
            appFetch(new Request(`${APP_URL}${getPath}`, { method: "GET" }))
          );

          assert.strictEqual(replayGet.status, 410);

          const replayPost = yield* Effect.promise(() =>
            appFetch(new Request(`${APP_URL}${getPath}`, { method: "POST" }))
          );

          assert.strictEqual(replayPost.status, 410);

          const suspendedToken = yield* tokens.sign(
            "reconfirmation",
            `${org.id}.${list.id}.${expiredImplied.id}`
          );

          yield* sql`
            update organizations
            set suspended_at = now(), suspended_reason = 'abuse'
            where id = ${org.id}
          `;

          const suspendedPost = yield* Effect.promise(() =>
            appFetch(
              new Request(
                `${APP_URL}/reconfirm?token=${encodeURIComponent(suspendedToken)}`,
                { method: "POST" }
              )
            )
          );

          assert.strictEqual(suspendedPost.status, 410);

          const [stillImplied] = yield* sql<{ readonly legal_basis: string }>`
            select legal_basis from subscriptions
            where organization_id = ${org.id}
              and contact_id = ${expiredImplied.id}
              and list_id = ${list.id}
          `;

          assert.strictEqual(stillImplied?.legal_basis, "implied_inquiry");

          const invalidGet = yield* Effect.promise(() =>
            appFetch(
              new Request(`${APP_URL}/reconfirm?token=not-a-valid-token`, {
                method: "GET",
              })
            )
          );

          assert.strictEqual(invalidGet.status, 410);
        })
    );

    test.effect(
      "enforces monotonic consent, duplicate-row max expiry, blank preservation, and expiry-without-basis rejection in CSV imports",
      () =>
        Effect.gen(function* testCsvImports() {
          const { client, list, params } = yield* setupFixture();
          const expressEmail = uniqueEmail();
          const inquiryEmail = uniqueEmail();
          const dupEmail = uniqueEmail();
          const badEmail = uniqueEmail();

          yield* client.contacts.create({
            params,
            payload: {
              email: expressEmail,
              legalBasis: "express",
              listIds: [list.id],
            },
          });

          const inquiryContact = yield* client.contacts.create({
            params,
            payload: {
              consentExpiresAt: DateTime.makeUnsafe("2027-03-01T00:00:00.000Z"),
              email: inquiryEmail,
              legalBasis: "implied_inquiry",
              listIds: [list.id],
            },
          });

          const csv = [
            "email,legal_basis,consent_expires_at",
            `${expressEmail},implied_inquiry,2027-02-01`,
            `${expressEmail},,`,
            `${inquiryEmail},express,`,
            `${dupEmail},implied_inquiry,2027-02-01`,
            `${dupEmail},implied_purchase,2028-01-01`,
            `${dupEmail},implied_purchase,2028-06-01`,
            `${badEmail},,2028-01-01`,
          ].join("\n");

          const completed = yield* runImport(client, params, list.id, csv, {
            consentExpiresAtColumn: 2,
            emailColumn: 0,
            legalBasisColumn: 1,
          });

          assert.strictEqual(completed.status, "completed");
          assert.strictEqual(completed.skippedCount, 1);

          const skipped = yield* client.contactImports.skippedRows({
            params: { ...params, importId: completed.id },
            query: {},
          });

          assert.include(
            skipped.rows[0]?.reason ?? "",
            "implied_purchase or implied_inquiry"
          );

          const expressAfter = yield* client.contacts.list({
            params,
            query: { search: expressEmail },
          });

          assert.strictEqual(
            expressAfter.contacts[0]?.subscriptions[0]?.legalBasis,
            "express"
          );

          const inquiryAfter = yield* client.contacts.get({
            params: { ...params, contactId: inquiryContact.id },
          });

          assert.strictEqual(
            inquiryAfter.subscriptions[0]?.legalBasis,
            "express"
          );

          const inquiryEvents = yield* client.contacts.consentEvents({
            params: { ...params, contactId: inquiryContact.id },
          });

          assert.isTrue(
            inquiryEvents.some((event) => event.action === "reconfirmed")
          );

          const dupAfter = yield* client.contacts.list({
            params,
            query: { search: dupEmail },
          });

          const dupSub = dupAfter.contacts[0]?.subscriptions[0];
          assert.strictEqual(dupSub?.legalBasis, "implied_purchase");
          assert.strictEqual(
            dupSub?.consentExpiresAt
              ? DateTime.formatIsoDateUtc(dupSub.consentExpiresAt)
              : null,
            "2028-06-01"
          );
        })
    );

    test.effect(
      "returns 409 for opted-out/suppressed and 404 for missing subscriptions on sendReconfirmation",
      () =>
        Effect.gen(function* testSendReconfirmationErrors() {
          const { client, list, params } = yield* setupFixture(true);

          const optedOutContact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              legalBasis: "implied_purchase",
              listIds: [list.id],
            },
          });

          const sql = yield* SqlClient.SqlClient;

          yield* sql`
            update contacts set opted_out_at = now()
            where organization_id = ${params.organizationId}
              and id = ${optedOutContact.id}
          `;

          const optedOutErr = yield* client.contacts
            .sendReconfirmation({
              params: {
                ...params,
                contactId: optedOutContact.id,
                listId: list.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(optedOutErr._tag, "SubscriptionNotSubscribed");

          const missingErr = yield* client.contacts
            .sendReconfirmation({
              params: {
                ...params,
                contactId: optedOutContact.id,
                listId: ListIdSchema.make("lst_00000000000000000000000000"),
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(missingErr._tag, "SubscriptionNotFound");
        })
    );
  }
);
