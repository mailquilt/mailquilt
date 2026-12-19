import { crc32, deflateRawSync } from "node:zlib";

import { assert, layer } from "@effect/vitest";
import { MAX_TAGS_PER_ORGANIZATION } from "@repo/domain";
import { Effect, Predicate, Stream } from "effect";
import { SqlClient } from "effect/sql";

import {
  clientWithCookie,
  signedInClient,
  signedInPerson,
} from "./accounts.ts";
import { APP_URL, AppFetch, QueueWorker, TestApp } from "./harness.ts";

const encodeCsv = (csv: string) => Stream.make(new TextEncoder().encode(csv));

interface ZipFixtureEntry {
  readonly compress?: boolean;
  readonly content: Uint8Array | string;
  readonly externalAttributes?: number;
  readonly name: string;
}

const buildZipBytes = (entries: readonly ZipFixtureEntry[]) => {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);

    const rawBytes = Predicate.isString(entry.content)
      ? encoder.encode(entry.content)
      : entry.content;

    const method = entry.compress === true ? 8 : 0;

    const payload =
      method === 8 ? new Uint8Array(deflateRawSync(rawBytes)) : rawBytes;

    const checksum = crc32(rawBytes);

    const lfh = new Uint8Array(30 + nameBytes.byteLength);
    const lfhView = new DataView(lfh.buffer);
    lfhView.setUint32(0, 0x04_03_4b_50, true);
    lfhView.setUint16(4, 20, true);
    lfhView.setUint16(8, method, true);
    lfhView.setUint32(14, checksum, true);
    lfhView.setUint32(18, payload.byteLength, true);
    lfhView.setUint32(22, rawBytes.byteLength, true);
    lfhView.setUint16(26, nameBytes.byteLength, true);
    lfh.set(nameBytes, 30);

    const cdh = new Uint8Array(46 + nameBytes.byteLength);
    const cdhView = new DataView(cdh.buffer);
    cdhView.setUint32(0, 0x02_01_4b_50, true);
    cdhView.setUint16(4, 3 * 256 + 20, true);
    cdhView.setUint16(6, 20, true);
    cdhView.setUint16(10, method, true);
    cdhView.setUint32(16, checksum, true);
    cdhView.setUint32(20, payload.byteLength, true);
    cdhView.setUint32(24, rawBytes.byteLength, true);
    cdhView.setUint16(28, nameBytes.byteLength, true);
    cdhView.setUint32(38, entry.externalAttributes ?? 0o10_0644 * 65_536, true);
    cdhView.setUint32(42, localOffset, true);
    cdh.set(nameBytes, 46);

    localParts.push(lfh, payload);
    centralParts.push(cdh);
    localOffset += lfh.byteLength + payload.byteLength;
  }

  let cdSize = 0;

  for (const part of centralParts) {
    cdSize += part.byteLength;
  }

  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06_05_4b_50, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, cdSize, true);
  eocdView.setUint32(16, localOffset, true);

  const archive = new Uint8Array(localOffset + cdSize + eocd.byteLength);
  let cursor = 0;

  for (const part of [...localParts, ...centralParts, eocd]) {
    archive.set(part, cursor);
    cursor += part.byteLength;
  }

  return archive;
};

const organizationFor = Effect.gen(function* createOrganization() {
  const client = yield* signedInClient;

  const organization = yield* client.organizations.create({
    payload: { name: "Platform Importers Org" },
  });

  return {
    client,
    organizationId: organization.id,
    params: { organizationId: organization.id },
  };
});

layer(TestApp, { timeout: "120 seconds" })(
  "Platform file-export importers",
  (it) => {
    it.effect(
      "imports a Mailchimp audience ZIP preserving subscriptions, unsubscribes, optional opt-outs, hard-bounce suppressions, nonsubscribed contacts, quoted tags, consent events, and lists.last_imported_at",
      () =>
        Effect.gen(function* mailchimpZipImport() {
          const { client, organizationId, params } = yield* organizationFor;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          const list = yield* client.lists.create({
            params,
            payload: { name: "Weekly Roast" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "first_name", name: "First Name", type: "text" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "last_name", name: "Last Name", type: "text" },
          });

          const priorUnsub = yield* client.contacts.create({
            params,
            payload: {
              email: "already-unsub@example.com",
              listIds: [list.id],
            },
          });

          yield* client.contacts.unsubscribe({
            params: { ...params, contactId: priorUnsub.id, listId: list.id },
          });

          const zipBytes = buildZipBytes([
            {
              compress: true,
              content: [
                "Email Address,First Name,Last Name,TAGS",
                'ada@example.com,Ada,Lovelace,"""VIP"",""Press"""',
                'already-unsub@example.com,Old,Subscriber,"""VIP"""',
              ].join("\n"),
              name: "audience_export/subscribed_members_export_a1b2.csv",
            },
            {
              compress: true,
              content: [
                "Email Address,First Name,Last Name,UNSUB_REASON",
                "left@example.com,Grace,Hopper,No longer interested",
              ].join("\n"),
              name: "audience_export/unsubscribed_members_export_a1b2.csv",
            },
            {
              compress: true,
              content: [
                "Email Address,First Name,Last Name,CLEAN_TIME",
                "bounced@example.com,Alan,Turing,2026-10-01",
              ].join("\n"),
              name: "audience_export/cleaned_members_export_a1b2.csv",
            },
            {
              compress: true,
              content: [
                "Email Address,First Name,Last Name,TAGS",
                'store@example.com,Buyer,One,"""Customer"""',
              ].join("\n"),
              name: "audience_export/nonsubscribed_members_export_a1b2.csv",
            },
          ]);

          const uploaded = yield* client.contactImports.upload({
            params,
            payload: Stream.make(zipBytes),
            query: {
              filename: "mailchimp-audience.zip",
              sourcePlatform: "mailchimp",
            },
          });

          assert.strictEqual(uploaded.sourcePlatform, "mailchimp");
          assert.strictEqual(uploaded.totalRows, 5);
          assert.deepStrictEqual(uploaded.sourceFiles, [
            {
              disposition: "subscribed",
              name: "subscribed_members_export_a1b2.csv",
              rowCount: 2,
            },
            {
              disposition: "unsubscribed",
              name: "unsubscribed_members_export_a1b2.csv",
              rowCount: 1,
            },
            {
              disposition: "hard_bounce",
              name: "cleaned_members_export_a1b2.csv",
              rowCount: 1,
            },
            {
              disposition: "non_subscribed",
              name: "nonsubscribed_members_export_a1b2.csv",
              rowCount: 1,
            },
          ]);
          assert.strictEqual(uploaded.previewSummary.subscribed, 2);
          assert.strictEqual(uploaded.previewSummary.unsubscribed, 1);
          assert.strictEqual(uploaded.previewSummary.hardBounce, 1);
          assert.strictEqual(uploaded.previewSummary.nonSubscribed, 1);
          assert.strictEqual(uploaded.previewSummary.detectedTagCount, 3);

          const emailIdx = uploaded.headers.indexOf("Email Address");
          const firstIdx = uploaded.headers.indexOf("First Name");
          const lastIdx = uploaded.headers.indexOf("Last Name");
          const tagsIdx = uploaded.headers.indexOf("TAGS");

          yield* client.contactImports.start({
            params: { ...params, importId: uploaded.id },
            payload: {
              listIds: [list.id],
              mapping: {
                emailColumn: emailIdx,
                fields: { first_name: firstIdx, last_name: lastIdx },
                tagsColumn: tagsIdx,
              },
              optOutUnsubscribed: true,
            },
          });

          yield* worker.deliverAll;

          const completed = yield* client.contactImports.get({
            params: { ...params, importId: uploaded.id },
          });

          assert.strictEqual(completed.status, "completed");
          assert.strictEqual(completed.createdCount, 3);
          assert.strictEqual(completed.updatedCount, 1);
          assert.strictEqual(completed.skippedCount, 0);
          assert.strictEqual(completed.taggedCount, 3);
          assert.strictEqual(completed.unsubscribedCount, 1);
          assert.strictEqual(completed.optedOutCount, 1);
          assert.strictEqual(completed.suppressedCount, 1);

          const [listRow] = yield* sql<{
            readonly last_imported_at: Date | null;
          }>`
            select last_imported_at
            from lists
            where organization_id = ${organizationId}
              and id = ${list.id}
          `;

          assert.isNotNull(listRow?.last_imported_at);

          const adaPage = yield* client.contacts.list({
            params,
            query: { search: "ada@example.com" },
          });

          const [ada] = adaPage.contacts;
          assert.isDefined(ada);

          if (ada !== undefined) {
            assert.deepStrictEqual(ada.fields, {
              first_name: "Ada",
              last_name: "Lovelace",
            });
            assert.strictEqual(ada.subscriptions[0]?.status, "subscribed");
            assert.strictEqual(ada.subscriptions[0]?.consentSource, "import");
            assert.deepStrictEqual(ada.tags.map((tag) => tag.name).toSorted(), [
              "Press",
              "VIP",
            ]);

            const adaConsent = yield* client.contacts.consentEvents({
              params: { ...params, contactId: ada.id },
            });

            assert.strictEqual(adaConsent.length, 1);
            assert.strictEqual(adaConsent[0]?.action, "subscribed");
            assert.strictEqual(adaConsent[0]?.source, "import");
            assert.isNull(adaConsent[0]?.ipAddress);
            assert.isNull(adaConsent[0]?.userAgent);
          }

          const priorUnsubAfter = yield* client.contacts.get({
            params: { ...params, contactId: priorUnsub.id },
          });

          assert.strictEqual(
            priorUnsubAfter.subscriptions.find((sub) => sub.listId === list.id)
              ?.status,
            "unsubscribed"
          );

          const leftPage = yield* client.contacts.list({
            params,
            query: { search: "left@example.com" },
          });

          const [leftContact] = leftPage.contacts;
          assert.isDefined(leftContact);

          if (leftContact !== undefined) {
            assert.isNotNull(leftContact.optedOutAt);
            assert.strictEqual(
              leftContact.subscriptions[0]?.status,
              "unsubscribed"
            );

            const leftConsent = yield* client.contacts.consentEvents({
              params: { ...params, contactId: leftContact.id },
            });

            assert.deepStrictEqual(
              leftConsent.map((event) => event.action).toSorted(),
              ["opted_out", "unsubscribed"]
            );
            assert.isTrue(
              leftConsent.every(
                (event) =>
                  event.source === "import" &&
                  event.ipAddress === null &&
                  event.userAgent === null
              )
            );
          }

          const storePage = yield* client.contacts.list({
            params,
            query: { search: "store@example.com" },
          });

          assert.strictEqual(storePage.contacts[0]?.subscriptions.length, 0);
          assert.deepStrictEqual(
            storePage.contacts[0]?.tags.map((tag) => tag.name),
            ["Customer"]
          );

          const suppressionsPage = yield* client.suppressions.list({
            params,
            query: {},
          });

          assert.strictEqual(suppressionsPage.total, 1);
          assert.strictEqual(
            suppressionsPage.suppressions[0]?.email,
            "bounced@example.com"
          );
          assert.strictEqual(
            suppressionsPage.suppressions[0]?.reason,
            "hard-bounce"
          );
        })
    );

    it.effect(
      "imports Kit CSV preserving active, cancelled, bounced, complained statuses and comma-separated tags while respecting the 500-tag Organization limit",
      () =>
        Effect.gen(function* kitImport() {
          const { client, organizationId, params } = yield* organizationFor;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          const list = yield* client.lists.create({
            params,
            payload: { name: "Kit List" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "first_name", name: "First Name", type: "text" },
          });

          const seedValues = Array.from(
            { length: MAX_TAGS_PER_ORGANIZATION - 1 },
            (_, index) => ({
              id: `tag_01h455vb4pex5vsknk0${String(index).padStart(7, "0")}`,
              name: `existing-tag-${index}`,
              organizationId,
            })
          );

          for (const row of seedValues) {
            yield* sql`
              insert into tags (id, organization_id, name)
              values (${row.id}, ${row.organizationId}, ${row.name})
            `;
          }

          const kitCsv = [
            "email,first_name,status,tags",
            'active@example.com,Ada,active,"alpha-tag, zulu-tag"',
            "cancelled@example.com,Bob,cancelled,existing-tag-0",
            "bounced@example.com,Cal,bounced,",
            "complained@example.com,Dee,complained,",
          ].join("\n");

          const uploaded = yield* client.contactImports.upload({
            params,
            payload: encodeCsv(kitCsv),
            query: { filename: "kit-subscribers.csv", sourcePlatform: "kit" },
          });

          assert.strictEqual(uploaded.sourcePlatform, "kit");
          assert.strictEqual(uploaded.previewSummary.subscribed, 1);
          assert.strictEqual(uploaded.previewSummary.unsubscribed, 1);
          assert.strictEqual(uploaded.previewSummary.hardBounce, 1);
          assert.strictEqual(uploaded.previewSummary.complaint, 1);

          yield* client.contactImports.start({
            params: { ...params, importId: uploaded.id },
            payload: {
              listIds: [list.id],
              mapping: {
                emailColumn: 0,
                fields: { first_name: 1 },
                tagsColumn: 3,
              },
            },
          });

          yield* worker.deliverAll;

          const completed = yield* client.contactImports.get({
            params: { ...params, importId: uploaded.id },
          });

          assert.strictEqual(completed.status, "completed");
          assert.strictEqual(completed.createdCount, 2);
          assert.strictEqual(completed.taggedCount, 2);
          assert.strictEqual(completed.unsubscribedCount, 1);
          assert.strictEqual(completed.suppressedCount, 2);

          const allTags = yield* client.tags.list({ params });
          assert.strictEqual(allTags.length, MAX_TAGS_PER_ORGANIZATION);
          assert.isDefined(allTags.find((tag) => tag.name === "alpha-tag"));
          assert.isUndefined(allTags.find((tag) => tag.name === "zulu-tag"));

          const suppressionsPage = yield* client.suppressions.list({
            params,
            query: {},
          });

          const byEmail = new Map(
            suppressionsPage.suppressions.map((item) => [
              item.email,
              item.reason,
            ])
          );

          assert.strictEqual(byEmail.get("bounced@example.com"), "hard-bounce");
          assert.strictEqual(
            byEmail.get("complained@example.com"),
            "complaint"
          );
        })
    );

    it.effect(
      "imports Substack, Sendy, and listmonk exports with consent, suppression, ISO date, and JSON attributes fidelity",
      () =>
        Effect.gen(function* substackSendyListmonkImports() {
          const { client, params } = yield* organizationFor;
          const worker = yield* QueueWorker;

          const list = yield* client.lists.create({
            params,
            payload: { name: "Migrated Audience" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "plan_tier", name: "Plan tier", type: "text" },
          });
          yield* client.contactFields.create({
            params,
            payload: {
              key: "subscribed_at",
              name: "Subscribed at",
              type: "date",
            },
          });
          yield* client.contactFields.create({
            params,
            payload: { key: "seats", name: "Seats", type: "number" },
          });
          yield* client.contactFields.create({
            params,
            payload: { key: "vip", name: "VIP", type: "boolean" },
          });

          const substackCsv = [
            "email,active_subscription,email_disabled,plan,created_at",
            "free@example.com,false,false,free,2026-03-14T08:15:00.000Z",
            "disabled@example.com,true,true,yearly,2026-01-10T10:00:00.000Z",
          ].join("\n");

          const subUpload = yield* client.contactImports.upload({
            params,
            payload: encodeCsv(substackCsv),
            query: { filename: "substack.csv", sourcePlatform: "substack" },
          });

          yield* client.contactImports.start({
            params: { ...params, importId: subUpload.id },
            payload: {
              listIds: [list.id],
              mapping: {
                emailColumn: 0,
                fields: { plan_tier: 3, subscribed_at: 4 },
              },
              optOutUnsubscribed: true,
            },
          });

          yield* worker.deliverAll;

          const freePage = yield* client.contacts.list({
            params,
            query: { search: "free@example.com" },
          });

          assert.strictEqual(
            freePage.contacts[0]?.subscriptions[0]?.status,
            "subscribed"
          );
          assert.deepStrictEqual(freePage.contacts[0]?.fields, {
            plan_tier: "free",
            subscribed_at: "2026-03-14",
          });

          const disabledPage = yield* client.contacts.list({
            params,
            query: { search: "disabled@example.com" },
          });

          assert.isNotNull(disabledPage.contacts[0]?.optedOutAt);
          assert.strictEqual(
            disabledPage.contacts[0]?.subscriptions[0]?.status,
            "unsubscribed"
          );

          const sendyBouncedUpload = yield* client.contactImports.upload({
            params,
            payload: encodeCsv("Name,Email\nDead,sendy-bounce@example.com\n"),
            query: { filename: "bounced.csv", sourcePlatform: "sendy" },
          });

          yield* client.contactImports.start({
            params: { ...params, importId: sendyBouncedUpload.id },
            payload: {
              listIds: [list.id],
              mapping: { emailColumn: 1, fields: {} },
            },
          });

          const sendyComplainedUpload = yield* client.contactImports.upload({
            params,
            payload: encodeCsv("Name,Email\nSpam,sendy-spam@example.com\n"),
            query: { filename: "complained.csv", sourcePlatform: "sendy" },
          });

          yield* client.contactImports.start({
            params: { ...params, importId: sendyComplainedUpload.id },
            payload: {
              listIds: [list.id],
              mapping: { emailColumn: 1, fields: {} },
            },
          });

          const listmonkCsv = [
            "email,name,status,attributes",
            'lm-ok@example.com,Ada,enabled,"{""plan_tier"":""enterprise"",""seats"":42,""vip"":true,""subscribed_at"":""2026-05-20T00:00:00Z""}"',
            'lm-block@example.com,Blocked,blocklisted,"{}"',
            'lm-bad@example.com,BadJson,enabled,"{broken"',
          ].join("\n");

          const lmUpload = yield* client.contactImports.upload({
            params,
            payload: encodeCsv(listmonkCsv),
            query: { filename: "listmonk.csv", sourcePlatform: "listmonk" },
          });

          assert.strictEqual(lmUpload.previewSummary.subscribed, 2);
          assert.strictEqual(lmUpload.previewSummary.optedOut, 1);

          yield* client.contactImports.start({
            params: { ...params, importId: lmUpload.id },
            payload: {
              listIds: [list.id],
              mapping: {
                attributesColumn: 3,
                emailColumn: 0,
                fields: {},
              },
            },
          });

          yield* worker.deliverAll;

          const lmDone = yield* client.contactImports.get({
            params: { ...params, importId: lmUpload.id },
          });

          assert.strictEqual(lmDone.status, "completed");
          assert.strictEqual(lmDone.createdCount, 2);
          assert.strictEqual(lmDone.optedOutCount, 1);
          assert.strictEqual(lmDone.skippedCount, 1);

          const lmOkPage = yield* client.contacts.list({
            params,
            query: { search: "lm-ok@example.com" },
          });

          const [lmOk] = lmOkPage.contacts;

          assert.deepStrictEqual(lmOk?.fields, {
            plan_tier: "enterprise",
            seats: 42,
            subscribed_at: "2026-05-20",
            vip: true,
          });
          assert.strictEqual(lmOk?.subscriptions[0]?.status, "subscribed");

          const lmBlockedPage = yield* client.contacts.list({
            params,
            query: { search: "lm-block@example.com" },
          });

          const [lmBlocked] = lmBlockedPage.contacts;

          assert.isNotNull(lmBlocked?.optedOutAt);
          assert.strictEqual(lmBlocked?.subscriptions.length, 0);

          const suppressionsPage = yield* client.suppressions.list({
            params,
            query: {},
          });

          const suppMap = new Map(
            suppressionsPage.suppressions.map((item) => [
              item.email,
              item.reason,
            ])
          );

          assert.strictEqual(
            suppMap.get("sendy-bounce@example.com"),
            "hard-bounce"
          );
          assert.strictEqual(
            suppMap.get("sendy-spam@example.com"),
            "complaint"
          );
        })
    );

    it.effect(
      "rejects malicious or unrecognized ZIP uploads with 422 InvalidCsvFile without leaving orphan rows, and enforces #504 address checks on subscribed rows while still suppressing cleaned bounces",
      () =>
        Effect.gen(function* zipSecurityAndAddressChecks() {
          const cookie = yield* signedInPerson;
          const client = yield* clientWithCookie(cookie);
          const fetch = yield* AppFetch;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          const organization = yield* client.organizations.create({
            payload: { name: "ZIP Security Org" },
          });

          const params = { organizationId: organization.id };

          const traversalZip = buildZipBytes([
            { content: "Email Address\na@example.com\n", name: "../evil.csv" },
          ]);

          const symlinkZip = buildZipBytes([
            {
              content: "Email Address\na@example.com\n",
              name: "subscribed_members.csv",
            },
            {
              content: "/etc/passwd",
              externalAttributes: 0o12_0777 * 65_536,
              name: "badlink",
            },
          ]);

          const nestedZip = buildZipBytes([
            {
              content: "Email Address\na@example.com\n",
              name: "subscribed_members.csv",
            },
            { content: "PK\u0003\u0004", name: "inner.zip" },
          ]);

          const bombPayload = new Uint8Array(2 * 1024 * 1024);
          bombPayload.fill(0x41);

          const bombZip = buildZipBytes([
            {
              compress: true,
              content: bombPayload,
              name: "subscribed_members.csv",
            },
          ]);

          const noMailchimpCsvZip = buildZipBytes([
            { content: "email\na@example.com\n", name: "random.csv" },
          ]);

          for (const badZip of [
            traversalZip,
            symlinkZip,
            nestedZip,
            bombZip,
            noMailchimpCsvZip,
          ]) {
            const response = yield* Effect.promise(() =>
              fetch(
                `${APP_URL}/api/organizations/${organization.id}/contact-imports?filename=export.zip&sourcePlatform=mailchimp`,
                {
                  body: badZip,
                  headers: {
                    "content-type": "application/zip",
                    cookie,
                    origin: APP_URL,
                  },
                  method: "POST",
                }
              )
            );

            assert.strictEqual(response.status, 422);
          }

          const validMcZip = buildZipBytes([
            {
              compress: true,
              content: "Email Address\nvalid@example.com\n",
              name: "subscribed_members.csv",
            },
          ]);

          const zipUnderKit = yield* client.contactImports
            .upload({
              params,
              payload: Stream.make(validMcZip),
              query: { filename: "export.zip", sourcePlatform: "kit" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(zipUnderKit._tag, "InvalidCsvFile");

          const [orphans] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count
            from contact_imports
            where organization_id = ${organization.id}
          `;

          assert.strictEqual(orphans?.count, 0);

          yield* client.organizations.updateAddressCheckSettings({
            params,
            payload: {
              disposableImport: "block",
              disposableSignup: "block",
              mx: "off",
              role: "flag",
            },
          });

          const checkedZip = buildZipBytes([
            {
              compress: true,
              content: [
                "Email Address",
                "throwaway@mailinator.com",
                "info@example.com",
              ].join("\n"),
              name: "subscribed_members.csv",
            },
            {
              compress: true,
              content: ["Email Address", "dead@mailinator.com"].join("\n"),
              name: "cleaned_members.csv",
            },
          ]);

          const uploaded = yield* client.contactImports.upload({
            params,
            payload: Stream.make(checkedZip),
            query: {
              filename: "checked.zip",
              sourcePlatform: "mailchimp",
            },
          });

          yield* client.contactImports.start({
            params: { ...params, importId: uploaded.id },
            payload: {
              listIds: [],
              mapping: { emailColumn: 0, fields: {} },
            },
          });

          yield* worker.deliverAll;

          const done = yield* client.contactImports.get({
            params: { ...params, importId: uploaded.id },
          });

          assert.strictEqual(done.createdCount, 1);
          assert.strictEqual(done.skippedCount, 1);
          assert.strictEqual(done.suppressedCount, 1);

          const roleContactPage = yield* client.contacts.list({
            params,
            query: { search: "info@example.com" },
          });

          const [roleContact] = roleContactPage.contacts;

          assert.deepStrictEqual(roleContact?.addressFlags, ["role"]);

          const suppressionsAfter = yield* client.suppressions.list({
            params,
            query: {},
          });

          assert.strictEqual(
            suppressionsAfter.suppressions[0]?.email,
            "dead@mailinator.com"
          );
        })
    );
  }
);
