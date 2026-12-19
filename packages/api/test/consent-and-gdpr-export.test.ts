import { assert, layer } from "@effect/vitest";
import { SmtpOutbox } from "@repo/core/testing";
import { ContactGdprExport } from "@repo/domain";
import { Effect, Schema, Stream } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import {
  clientWithApiKey,
  ownOrganization,
  signUpAndSignIn,
  uniqueEmail,
} from "./accounts.ts";
import {
  assertPublicPageHeaders,
  newList,
  sendCampaign,
  unsubscribePath,
} from "./campaign-emails.ts";
import {
  APP_URL,
  AppFetch,
  QueueWorker,
  TestApp,
  TRUSTED_IP_HEADER,
} from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const CONFIRM_LINK_PATTERN =
  /href="(?<url>http:\/\/mailquilt\.test\/confirm\?token=[^"]+)"/u;

const PREFERENCES_LINK_PATTERN =
  /href="(?<url>http:\/\/mailquilt\.test\/preferences\?token=[^"]+)"/u;

const PAGE_POST = "from=page";

const decodeGdprExport = Schema.decodeUnknownEffect(
  Schema.toCodecJson(ContactGdprExport)
);

const postPublic = (
  path: string,
  body: string,
  headers: Record<string, string> = {}
) =>
  Effect.gen(function* sendPublicPost() {
    const appFetch = yield* AppFetch;

    const response = yield* Effect.promise(() =>
      appFetch(`${APP_URL}${path}`, {
        body,
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          ...headers,
        },
        method: "POST",
        redirect: "manual",
      })
    );

    assertPublicPageHeaders(response.headers);

    return {
      location: response.headers.get("location"),
      status: response.status,
      text: yield* Effect.promise(() => response.text()),
    };
  });

layer(TestApp, { timeout: "2 minutes" })(
  "Consent audit log and per-Contact GDPR JSON export",
  (test) => {
    test.effect(
      "records member and API key consent events atomically without capturing IP or User-Agent, and keeps GET /contacts lean",
      () =>
        Effect.gen(function* memberAndApiConsent() {
          const { client, params } = yield* ownOrganization;
          const singleList = yield* newList({ client, params }, "Weekly");

          const doiList = yield* client.lists.create({
            params,
            payload: { doubleOptIn: true, name: "Verified" },
          });

          const memberContact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              listIds: [singleList.id, doiList.id],
            },
          });

          const memberEvents = yield* client.contacts.consentEvents({
            params: { ...params, contactId: memberContact.id },
          });

          assert.strictEqual(memberEvents.length, 2);
          assert.isTrue(
            memberEvents.every(
              (event) =>
                event.action === "subscribed" &&
                event.source === "member" &&
                event.ipAddress === null &&
                event.userAgent === null
            )
          );

          yield* client.lists.addContacts({
            params: { ...params, listId: singleList.id },
            payload: { contactIds: [memberContact.id] },
          });

          yield* client.contacts.unsubscribe({
            params: {
              ...params,
              contactId: memberContact.id,
              listId: singleList.id,
            },
          });
          yield* client.contacts.unsubscribe({
            params: {
              ...params,
              contactId: memberContact.id,
              listId: singleList.id,
            },
          });

          const afterMemberUnsub = yield* client.contacts.consentEvents({
            params: { ...params, contactId: memberContact.id },
          });

          assert.strictEqual(afterMemberUnsub.length, 3);
          assert.strictEqual(afterMemberUnsub[0]?.action, "unsubscribed");
          assert.strictEqual(afterMemberUnsub[0]?.source, "member");
          assert.strictEqual(afterMemberUnsub[0]?.listId, singleList.id);
          assert.strictEqual(afterMemberUnsub[0]?.listName, "Weekly");
          assert.isNull(afterMemberUnsub[0]?.ipAddress);
          assert.isNull(afterMemberUnsub[0]?.userAgent);

          const createdKey = yield* client.apiKeys.create({
            params,
            payload: {
              name: "CRM Sync",
              scopes: ["contacts:read", "contacts:write", "lists:write"],
            },
          });

          const apiClient = yield* clientWithApiKey(createdKey.token);

          const apiContact = yield* apiClient.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              listIds: [singleList.id],
            },
          });

          assert.strictEqual(apiContact.subscriptions[0]?.consentSource, "api");

          yield* apiClient.lists.addContacts({
            params: { ...params, listId: doiList.id },
            payload: { contactIds: [apiContact.id] },
          });

          yield* apiClient.contacts.unsubscribe({
            params: {
              ...params,
              contactId: apiContact.id,
              listId: singleList.id,
            },
          });

          const apiEvents = yield* apiClient.contacts.consentEvents({
            params: { ...params, contactId: apiContact.id },
          });

          assert.deepStrictEqual(
            apiEvents.map((event) => ({
              action: event.action,
              ipAddress: event.ipAddress,
              listId: event.listId,
              source: event.source,
              userAgent: event.userAgent,
            })),
            [
              {
                action: "unsubscribed",
                ipAddress: null,
                listId: singleList.id,
                source: "api",
                userAgent: null,
              },
              {
                action: "subscribed",
                ipAddress: null,
                listId: doiList.id,
                source: "api",
                userAgent: null,
              },
              {
                action: "subscribed",
                ipAddress: null,
                listId: singleList.id,
                source: "api",
                userAgent: null,
              },
            ]
          );

          const listPage = yield* client.contacts.list({ params, query: {} });
          const [listed] = listPage.contacts;

          assert.isDefined(listed);
          assert.isFalse(Object.hasOwn(listed, "consentEvents"));
          assert.isFalse(Object.hasOwn(listed, "deliveryEvents"));
        })
    );

    test.effect(
      "records public signup-form, double opt-in confirm, unsubscribe link, one-click, preferences, and opt-out lift with IP and scrubbed User-Agent",
      () =>
        Effect.gen(function* publicRecipientConsentLifecycle() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;

          const doiList = yield* client.lists.create({
            params,
            payload: { doubleOptIn: true, name: "Weekly Roast" },
          });

          const secondList = yield* newList(owner, "Product Launches");

          const slug = `roast-${doiList.id.slice(-8)}`;

          yield* client.lists.updateSignupForm({
            params: { ...params, listId: doiList.id },
            payload: { enabled: true, slug },
          });

          yield* client.providerConnections.create({
            params,
            payload: {
              from: { email: "hello@acme.example" },
              name: "SMTP",
              smtp: {
                host: "smtp.example.com",
                port: 587,
                security: "starttls",
              },
            },
          });

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
          });

          yield* addReadySendingDomain(owner);

          const email = uniqueEmail();

          const dirtyUa =
            "Safari/17.0 (secret@example.com; Bearer tok_secret; mq_leak123)";

          const expectedScrubbedUa =
            "Safari/17.0 ([redacted-email]; Bearer [redacted]; [redacted])";

          const signupResponse = yield* postPublic(
            `/subscribe/${slug}`,
            `email=${encodeURIComponent(email)}`,
            {
              [TRUSTED_IP_HEADER]: "203.0.113.42",
              "user-agent": dirtyUa,
            }
          );

          assert.strictEqual(signupResponse.status, 303);

          const page = yield* client.contacts.list({
            params,
            query: { search: email },
          });

          const [contact] = page.contacts;

          assert.isDefined(contact);

          const worker = yield* QueueWorker;
          yield* TestClock.withLive(worker.deliverAll);
          const sentEmails = yield* (yield* SmtpOutbox).sent;

          const confirmMail = sentEmails.find(
            (item) => item.email.to === email
          );

          assert.isDefined(confirmMail);

          const confirmUrl = CONFIRM_LINK_PATTERN.exec(
            confirmMail.email.html ?? ""
          )?.groups?.url;

          assert.isDefined(confirmUrl);
          const confirmPath = `${new URL(confirmUrl).pathname}${new URL(confirmUrl).search}`;

          const confirmRes = yield* postPublic(confirmPath, "", {
            [TRUSTED_IP_HEADER]: "203.0.113.43",
            "user-agent": "AppleMail/16.0",
          });

          assert.strictEqual(confirmRes.status, 303);

          yield* postPublic(confirmPath, "", {
            [TRUSTED_IP_HEADER]: "203.0.113.43",
            "user-agent": "AppleMail/16.0",
          });

          yield* client.lists.addContacts({
            params: { ...params, listId: secondList.id },
            payload: { contactIds: [contact.id] },
          });

          const campaignEmails = yield* sendCampaign(
            owner,
            doiList.id,
            [],
            [secondList.id]
          );

          const sentToContact = campaignEmails.find(
            (item) => item.to === email
          );

          assert.isDefined(sentToContact);

          const unsubPath = unsubscribePath(sentToContact);

          const prefUrl = PREFERENCES_LINK_PATTERN.exec(
            sentToContact.html ?? ""
          )?.groups?.url;

          assert.isDefined(prefUrl);
          const prefToken = new URL(prefUrl).searchParams.get("token") ?? "";

          const oneClickRes = yield* postPublic(
            unsubPath,
            "List-Unsubscribe=One-Click",
            {
              [TRUSTED_IP_HEADER]: "198.51.100.14",
              "user-agent": "Apple Mail on iOS",
            }
          );

          assert.strictEqual(oneClickRes.status, 200);

          const stopAllPath = unsubPath.replace(
            "/unsubscribe?",
            "/unsubscribe/all?"
          );

          const stopAllRes = yield* postPublic(stopAllPath, PAGE_POST, {
            [TRUSTED_IP_HEADER]: "198.51.100.15",
            "user-agent": "Safari on iOS",
          });

          assert.strictEqual(stopAllRes.status, 303);

          const prefSubRes = yield* postPublic(
            `/preferences/subscribe?token=${encodeURIComponent(prefToken)}`,
            `list=${encodeURIComponent(doiList.id)}`,
            {
              [TRUSTED_IP_HEADER]: "203.0.113.44",
              "user-agent": "Firefox/130",
            }
          );

          assert.strictEqual(prefSubRes.status, 303);

          const prefUnsubRes = yield* postPublic(
            `/preferences/unsubscribe?token=${encodeURIComponent(prefToken)}`,
            `list=${encodeURIComponent(doiList.id)}`,
            {
              [TRUSTED_IP_HEADER]: "203.0.113.45",
              "user-agent": "Firefox/130",
            }
          );

          assert.strictEqual(prefUnsubRes.status, 303);

          const prefStopAllRes = yield* postPublic(
            `/preferences/all?token=${encodeURIComponent(prefToken)}`,
            "",
            {
              [TRUSTED_IP_HEADER]: "203.0.113.46",
              "user-agent": "Firefox/130",
            }
          );

          assert.strictEqual(prefStopAllRes.status, 303);

          const events = yield* client.contacts.consentEvents({
            params: { ...params, contactId: contact.id },
          });

          const summary = events.map((event) => ({
            action: event.action,
            ipAddress: event.ipAddress,
            listId: event.listId,
            source: event.source,
            userAgent: event.userAgent,
          }));

          assert.deepStrictEqual(summary.at(-1), {
            action: "subscribed",
            ipAddress: "203.0.113.42",
            listId: doiList.id,
            source: "signup-form",
            userAgent: expectedScrubbedUa,
          });

          assert.deepStrictEqual(summary.at(-2), {
            action: "confirmed",
            ipAddress: "203.0.113.43",
            listId: doiList.id,
            source: "double-opt-in",
            userAgent: "AppleMail/16.0",
          });

          assert.deepStrictEqual(summary.slice(0, 4), [
            {
              action: "opted_out",
              ipAddress: "203.0.113.46",
              listId: null,
              source: "preferences",
              userAgent: "Firefox/130",
            },
            {
              action: "unsubscribed",
              ipAddress: "203.0.113.45",
              listId: doiList.id,
              source: "preferences",
              userAgent: "Firefox/130",
            },
            {
              action: "subscribed",
              ipAddress: "203.0.113.44",
              listId: doiList.id,
              source: "preferences",
              userAgent: "Firefox/130",
            },
            {
              action: "opt_out_lifted",
              ipAddress: "203.0.113.44",
              listId: null,
              source: "preferences",
              userAgent: "Firefox/130",
            },
          ]);

          assert.isTrue(
            summary.some(
              (item) =>
                item.action === "unsubscribed" &&
                item.source === "one-click" &&
                item.listId === doiList.id &&
                item.ipAddress === "198.51.100.14" &&
                item.userAgent === "Apple Mail on iOS"
            )
          );
          assert.isTrue(
            summary.some(
              (item) =>
                item.action === "opted_out" &&
                item.source === "unsubscribe-link" &&
                item.listId === null &&
                item.ipAddress === "198.51.100.15" &&
                item.userAgent === "Safari on iOS"
            )
          );
        })
    );

    test.effect(
      "records CSV import consent events, preserves history when a List is deleted (SET NULL), and cascades on Contact delete",
      () =>
        Effect.gen(function* importAndForeignKeys() {
          const { client, params } = yield* ownOrganization;
          const list = yield* newList({ client, params }, "Import Target");
          const email = uniqueEmail();

          const csv = `email\n${email}\n`;

          const uploaded = yield* client.contactImports.upload({
            params,
            payload: Stream.make(new TextEncoder().encode(csv)),
            query: { filename: "contacts.csv" },
          });

          yield* client.contactImports.start({
            params: { ...params, importId: uploaded.id },
            payload: {
              listIds: [list.id],
              mapping: { emailColumn: 0, fields: {} },
            },
          });

          yield* (yield* QueueWorker).deliverAll;

          const contactsPage = yield* client.contacts.list({
            params,
            query: { search: email },
          });

          const [contact] = contactsPage.contacts;

          assert.isDefined(contact);

          const beforeListDelete = yield* client.contacts.consentEvents({
            params: { ...params, contactId: contact.id },
          });

          assert.strictEqual(beforeListDelete.length, 1);
          assert.strictEqual(beforeListDelete[0]?.action, "subscribed");
          assert.strictEqual(beforeListDelete[0]?.source, "import");
          assert.strictEqual(beforeListDelete[0]?.listId, list.id);
          assert.strictEqual(beforeListDelete[0]?.listName, "Import Target");
          assert.isNull(beforeListDelete[0]?.ipAddress);
          assert.isNull(beforeListDelete[0]?.userAgent);

          yield* client.lists.remove({
            params: { ...params, listId: list.id },
          });

          const afterListDelete = yield* client.contacts.consentEvents({
            params: { ...params, contactId: contact.id },
          });

          assert.strictEqual(afterListDelete.length, 1);
          assert.isNull(afterListDelete[0]?.listId);
          assert.isNull(afterListDelete[0]?.listName);
          assert.strictEqual(afterListDelete[0]?.source, "import");

          yield* client.contacts.remove({
            params: { ...params, contactId: contact.id },
          });

          const sql = yield* SqlClient.SqlClient;

          const remaining = yield* sql<{ readonly count: number }>`
            select count(*)::int as count
            from contact_consent_events
            where organization_id = ${params.organizationId}
              and contact_id = ${contact.id}
          `;

          assert.strictEqual(remaining[0]?.count, 0);
        })
    );

    test.effect(
      "records form unsubscribe-link and double-opt-in confirmation lifting an existing Opt-out in one transaction",
      () =>
        Effect.gen(function* formUnsubscribeAndDoiLift() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;

          const activeList = yield* newList(owner, "Active News");

          const doiList = yield* client.lists.create({
            params,
            payload: { doubleOptIn: true, name: "VIP Digest" },
          });

          const email = uniqueEmail();

          const contact = yield* client.contacts.create({
            params,
            payload: { email, listIds: [activeList.id, doiList.id] },
          });

          const campaignEmails = yield* TestClock.withLive(
            sendCampaign(owner, activeList.id, [])
          );

          const sentCampaign = campaignEmails.find((item) => item.to === email);

          assert.isDefined(sentCampaign);

          const smtpSent = yield* (yield* SmtpOutbox).sent;

          const confirmMail = smtpSent.find(
            (item) =>
              item.email.to === email &&
              item.email.subject === "Confirm your subscription"
          );

          assert.isDefined(confirmMail);

          const confirmUrl = CONFIRM_LINK_PATTERN.exec(
            confirmMail.email.html ?? ""
          )?.groups?.url;

          assert.isDefined(confirmUrl);
          const confirmPath = `${new URL(confirmUrl).pathname}${new URL(confirmUrl).search}`;

          const unsubPath = unsubscribePath(sentCampaign);

          const formUnsubRes = yield* postPublic(unsubPath, PAGE_POST, {
            [TRUSTED_IP_HEADER]: "198.51.100.20",
            "user-agent": "Chrome/131",
          });

          assert.strictEqual(formUnsubRes.status, 303);

          const stopAllPath = unsubPath.replace(
            "/unsubscribe?",
            "/unsubscribe/all?"
          );

          yield* postPublic(stopAllPath, PAGE_POST, {
            [TRUSTED_IP_HEADER]: "198.51.100.20",
            "user-agent": "Chrome/131",
          });

          const confirmRes = yield* postPublic(confirmPath, PAGE_POST, {
            [TRUSTED_IP_HEADER]: "198.51.100.21",
            "user-agent": "Chrome/131",
          });

          assert.strictEqual(confirmRes.status, 303);

          const events = yield* client.contacts.consentEvents({
            params: { ...params, contactId: contact.id },
          });

          const newestFour = events.slice(0, 4).map((event) => ({
            action: event.action,
            ipAddress: event.ipAddress,
            listId: event.listId,
            source: event.source,
            userAgent: event.userAgent,
          }));

          assert.deepStrictEqual(newestFour, [
            {
              action: "confirmed",
              ipAddress: "198.51.100.21",
              listId: doiList.id,
              source: "double-opt-in",
              userAgent: "Chrome/131",
            },
            {
              action: "opt_out_lifted",
              ipAddress: "198.51.100.21",
              listId: null,
              source: "double-opt-in",
              userAgent: "Chrome/131",
            },
            {
              action: "opted_out",
              ipAddress: "198.51.100.20",
              listId: null,
              source: "unsubscribe-link",
              userAgent: "Chrome/131",
            },
            {
              action: "unsubscribed",
              ipAddress: "198.51.100.20",
              listId: activeList.id,
              source: "unsubscribe-link",
              userAgent: "Chrome/131",
            },
          ]);
        })
    );

    test.effect(
      "exports complete single-Contact GDPR JSON with attachment headers and without 10-minute re-confirmation",
      () =>
        Effect.gen(function* gdprJsonExport() {
          const account = yield* signUpAndSignIn(uniqueEmail());

          const organization = yield* account.client.organizations.create({
            payload: { name: "GDPR Export Co" },
          });

          const params = { organizationId: organization.id };
          const owner = { client: account.client, params };

          const list = yield* newList(owner, "Newsletter");

          yield* account.client.contactFields.create({
            params,
            payload: { key: "company", name: "Company", type: "text" },
          });

          const tag = yield* account.client.tags.create({
            params,
            payload: { name: "VIP" },
          });

          const email = uniqueEmail();

          const contact = yield* account.client.contacts.create({
            params,
            payload: {
              email,
              fields: { company: "Fernhill Coffee" },
              listIds: [list.id],
            },
          });

          yield* account.client.contacts.addTag({
            params: { ...params, contactId: contact.id, tagId: tag.id },
          });

          const emails = yield* sendCampaign(owner, list.id, []);

          assert.isTrue(emails.some((item) => item.to === email));

          yield* account.client.suppressions.add({
            params,
            payload: { emails: [email] },
          });

          const sql = yield* SqlClient.SqlClient;
          yield* sql`
            update sessions
            set created_at = now() - interval '11 minutes'
            where user_id in (select id from users where email = ${account.email})
          `;

          const bulkBlocked = yield* account.client.contacts
            .export({ params, query: {} })
            .pipe(Effect.flip);

          assert.strictEqual(bulkBlocked._tag, "RecentSignInRequired");

          const appFetch = yield* AppFetch;

          const rawResponse = yield* Effect.promise(() =>
            appFetch(
              `${APP_URL}/api/organizations/${organization.id}/contacts/${contact.id}/export`,
              { headers: { cookie: account.cookie } }
            )
          );

          assert.strictEqual(rawResponse.status, 200);
          assert.strictEqual(
            rawResponse.headers.get("cache-control"),
            "no-store"
          );
          assert.strictEqual(
            rawResponse.headers.get("content-disposition"),
            `attachment; filename="contact-${contact.id}.json"`
          );
          assert.include(
            rawResponse.headers.get("content-type") ?? "",
            "application/json"
          );

          const rawJson: unknown = yield* Effect.promise(() =>
            rawResponse.json()
          );

          const decoded = yield* decodeGdprExport(rawJson);

          const viaClient = yield* account.client.contacts.exportContact({
            params: { ...params, contactId: contact.id },
          });

          assert.strictEqual(viaClient.body.contact.id, contact.id);
          assert.strictEqual(viaClient.headers["cache-control"], "no-store");
          assert.strictEqual(
            viaClient.headers["content-disposition"],
            `attachment; filename="contact-${contact.id}.json"`
          );
          assert.strictEqual(decoded.organizationId, params.organizationId);
          assert.strictEqual(decoded.contact.id, contact.id);
          assert.strictEqual(decoded.contact.email, email);
          assert.deepStrictEqual(decoded.contact.fields, {
            company: "Fernhill Coffee",
          });
          assert.deepStrictEqual(
            decoded.contact.tags.map(({ id, name }) => ({ id, name })),
            [{ id: tag.id, name: "VIP" }]
          );
          assert.strictEqual(decoded.contact.subscriptions.length, 1);
          assert.strictEqual(decoded.contact.suppression?.reason, "manual");
          assert.strictEqual(decoded.contact.engagement.sent, 1);
          assert.strictEqual(decoded.consentEvents.length, 1);
          assert.strictEqual(decoded.consentEvents[0]?.action, "subscribed");
          assert.strictEqual(decoded.consentEvents[0]?.source, "member");
          assert.strictEqual(decoded.deliveryEvents.length, 1);
          assert.strictEqual(decoded.deliveryEvents[0]?.kind, "sent");
          assert.isNotNull(decoded.deliveryEvents[0]?.campaignSubject);
        })
    );
  }
);
