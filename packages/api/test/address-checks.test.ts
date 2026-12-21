import { assert, layer } from "@effect/vitest";
import { aaaaRecord, aRecord, DnsZone, mxRecord } from "@repo/core/testing";
import { Effect, Stream } from "effect";
import { SqlClient } from "effect/sql";

import { ownOrganization, uniqueIp } from "./accounts.ts";
import { assertPublicPageHeaders } from "./campaign-emails.ts";
import {
  APP_URL,
  AppFetch,
  QueueWorker,
  TestApp,
  TRUSTED_IP_HEADER,
} from "./harness.ts";

const postSignup = (
  slug: string,
  fields: Readonly<Record<string, string>>,
  ip = uniqueIp()
) =>
  Effect.gen(function* submitPublicSignup() {
    const fetch = yield* AppFetch;
    const body = new URLSearchParams(Object.entries(fields)).toString();

    const response = yield* Effect.promise(() =>
      fetch(`${APP_URL}/subscribe/${encodeURIComponent(slug)}`, {
        body,
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          [TRUSTED_IP_HEADER]: ip,
        },
        method: "POST",
        redirect: "manual",
      })
    );

    assertPublicPageHeaders(response.headers);

    return response;
  });

const csvStream = (csv: string) => Stream.make(new TextEncoder().encode(csv));

layer(TestApp, { timeout: "2 minutes" })(
  "Built-in address checks & address_flags",
  (test) => {
    test.effect(
      "returns default address check settings and persists admin updates",
      () =>
        Effect.gen(function* settingsRoundTrip() {
          const { client, params } = yield* ownOrganization;

          const defaults = yield* client.organizations.getAddressCheckSettings({
            params,
          });

          assert.deepStrictEqual(
            {
              disposableImport: defaults.disposableImport,
              disposableSignup: defaults.disposableSignup,
              mx: defaults.mx,
              role: defaults.role,
            },
            {
              disposableImport: "flag",
              disposableSignup: "block",
              mx: "block",
              role: "flag",
            }
          );

          const updated =
            yield* client.organizations.updateAddressCheckSettings({
              params,
              payload: {
                disposableImport: "block",
                disposableSignup: "flag",
                mx: "flag",
                role: "off",
              },
            });

          assert.deepStrictEqual(
            {
              disposableImport: updated.disposableImport,
              disposableSignup: updated.disposableSignup,
              mx: updated.mx,
              role: updated.role,
            },
            {
              disposableImport: "block",
              disposableSignup: "flag",
              mx: "flag",
              role: "off",
            }
          );

          const reloaded = yield* client.organizations.getAddressCheckSettings({
            params,
          });

          assert.deepStrictEqual(reloaded, updated);
        })
    );

    test.effect(
      "enforces MX/A/AAAA fallback, fail-open, throwaway, and role rules on Contact create and email update",
      () =>
        Effect.gen(function* contactApiAddressChecks() {
          const { client, params } = yield* ownOrganization;
          const zone = yield* DnsZone;
          const sql = yield* SqlClient.SqlClient;

          yield* zone.set("nomx.example", []);
          yield* zone.set("nullmx.example", [
            mxRecord("."),
            aRecord("198.51.100.1"),
          ]);
          yield* zone.set("afallback.example", [aRecord("198.51.100.2")]);
          yield* zone.set("aaaafallback.example", [aaaaRecord("2001:db8::2")]);
          yield* zone.fail("timeout.example", "Timeout");

          const noMxError = yield* client.contacts
            .create({ params, payload: { email: "ada@nomx.example" } })
            .pipe(Effect.flip);

          assert.strictEqual(noMxError._tag, "AddressBlocked");

          const nullMxError = yield* client.contacts
            .create({ params, payload: { email: "ada@nullmx.example" } })
            .pipe(Effect.flip);

          assert.strictEqual(nullMxError._tag, "AddressBlocked");

          const aContact = yield* client.contacts.create({
            params,
            payload: { email: "ada@afallback.example" },
          });

          assert.deepStrictEqual(aContact.addressFlags, []);

          const aaaaContact = yield* client.contacts.create({
            params,
            payload: { email: "grace@aaaafallback.example" },
          });

          assert.deepStrictEqual(aaaaContact.addressFlags, []);

          const failOpenContact = yield* client.contacts.create({
            params,
            payload: { email: "lin@timeout.example" },
          });

          assert.deepStrictEqual(failOpenContact.addressFlags, []);

          const flaggedContact = yield* client.contacts.create({
            params,
            payload: { email: "sales@mailinator.com" },
          });

          assert.deepStrictEqual(flaggedContact.addressFlags, [
            "disposable",
            "role",
          ]);

          yield* sql`
            update contacts
            set address_verified_at = now(),
                address_verification_status = 'valid'
            where id = ${flaggedContact.id}
          `;

          const blockedUpdate = yield* client.contacts
            .update({
              params: { ...params, contactId: flaggedContact.id },
              payload: { email: "someone@nomx.example" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(blockedUpdate._tag, "AddressBlocked");

          const cleaned = yield* client.contacts.update({
            params: { ...params, contactId: flaggedContact.id },
            payload: { email: "ada@example.com" },
          });

          assert.deepStrictEqual(cleaned.addressFlags, []);

          const [verificationRow] = yield* sql<{
            readonly address_verification_status: string | null;
            readonly address_verified_at: Date | null;
          }>`
            select address_verified_at, address_verification_status
            from contacts
            where id = ${flaggedContact.id}
          `;

          assert.isNull(verificationRow?.address_verified_at ?? null);
          assert.isNull(verificationRow?.address_verification_status ?? null);

          yield* client.organizations.updateAddressCheckSettings({
            params,
            payload: {
              disposableImport: "block",
              disposableSignup: "block",
              mx: "block",
              role: "block",
            },
          });

          const blockedDisposable = yield* client.contacts
            .create({ params, payload: { email: "ada@mailinator.com" } })
            .pipe(Effect.flip);

          assert.strictEqual(blockedDisposable._tag, "AddressBlocked");

          const blockedRole = yield* client.contacts
            .create({ params, payload: { email: "support@example.com" } })
            .pipe(Effect.flip);

          assert.strictEqual(blockedRole._tag, "AddressBlocked");
        })
    );

    test.effect(
      "deduplicates MX lookups per domain across CSV import batches, records blocked rows in skipped rows, and tags flagged rows",
      () =>
        Effect.gen(function* csvImportAddressChecks() {
          const { client, params } = yield* ownOrganization;
          const zone = yield* DnsZone;
          const worker = yield* QueueWorker;

          yield* zone.set("batch-valid.example", [
            mxRecord("mail.batch-valid.example"),
          ]);
          yield* zone.set("batch-nomx.example", []);
          yield* zone.resetCounts;

          const csvLines = [
            "email",
            ...Array.from(
              { length: 40 },
              (_, index) => `reader${index}@batch-valid.example`
            ),
            "sales@mailinator.com",
            "info@batch-valid.example",
            "dead1@batch-nomx.example",
            "dead2@batch-nomx.example",
          ];

          const uploaded = yield* client.contactImports.upload({
            params,
            payload: csvStream(`${csvLines.join("\n")}\n`),
            query: { filename: "hygiene.csv" },
          });

          yield* client.contactImports.start({
            params: { ...params, importId: uploaded.id },
            payload: {
              listIds: [],
              mapping: { emailColumn: 0, fields: {} },
            },
          });

          yield* worker.deliverAll;

          const finished = yield* client.contactImports.get({
            params: { ...params, importId: uploaded.id },
          });

          assert.strictEqual(finished.status, "completed");
          assert.strictEqual(finished.createdCount, 42);
          assert.strictEqual(finished.skippedCount, 2);

          assert.strictEqual(
            yield* zone.lookupCount("batch-valid.example", "MX"),
            1
          );
          assert.strictEqual(
            yield* zone.lookupCount("batch-nomx.example", "MX"),
            1
          );

          const skippedPage = yield* client.contactImports.skippedRows({
            params: { ...params, importId: uploaded.id },
            query: {},
          });

          assert.strictEqual(skippedPage.total, 2);
          assert.deepStrictEqual(
            skippedPage.rows.map((row) => ({
              email: row.email,
              reason: row.reason,
            })),
            [
              {
                email: "dead1@batch-nomx.example",
                reason: "Domain has no MX or address records.",
              },
              {
                email: "dead2@batch-nomx.example",
                reason: "Domain has no MX or address records.",
              },
            ]
          );

          const listPage = yield* client.contacts.list({
            params,
            query: { search: "mailinator.com" },
          });

          assert.strictEqual(listPage.total, 1);
          assert.deepStrictEqual(listPage.contacts[0]?.addressFlags, [
            "disposable",
            "role",
          ]);

          const rolePage = yield* client.contacts.list({
            params,
            query: { search: "info@batch-valid.example" },
          });

          assert.strictEqual(rolePage.total, 1);
          assert.deepStrictEqual(rolePage.contacts[0]?.addressFlags, ["role"]);
        })
    );

    test.effect(
      "shows non-destructive typo suggestions and enforces signup address checks without revealing Contact state",
      () =>
        Effect.gen(function* publicSignupTypoAndChecks() {
          const { client, params } = yield* ownOrganization;
          const zone = yield* DnsZone;

          yield* zone.set("gmial.com", []);
          yield* zone.set("gmail.com", [
            mxRecord("gmail-smtp-in.l.google.com"),
          ]);
          yield* zone.set("mailinator.com", [mxRecord("mx.mailinator.com")]);
          yield* zone.set("signup-valid.example", [
            mxRecord("mail.signup-valid.example"),
          ]);

          const list = yield* client.lists.create({
            params,
            payload: { doubleOptIn: false, name: "Weekly Roast" },
          });

          const slug = `roast-${list.id.slice(-8)}`;

          yield* client.lists.updateSignupForm({
            params: { ...params, listId: list.id },
            payload: { enabled: true, slug },
          });

          yield* client.suppressions.add({
            params,
            payload: { emails: ["suppressed@gmail.com"] },
          });

          const freshTypoRes = yield* postSignup(slug, {
            email: "ada@gmial.com",
          });

          const suppressedTypoRes = yield* postSignup(slug, {
            email: "suppressed@gmial.com",
          });

          assert.strictEqual(freshTypoRes.status, 200);
          assert.strictEqual(suppressedTypoRes.status, 200);

          const freshHtml = yield* Effect.promise(() => freshTypoRes.text());

          const suppressedHtml = yield* Effect.promise(() =>
            suppressedTypoRes.text()
          );

          assert.include(freshHtml, "Did you mean ");
          assert.include(freshHtml, "ada@gmail.com");
          assert.include(freshHtml, "Use gmail.com");
          assert.include(freshHtml, "Keep");

          assert.strictEqual(
            freshHtml.replaceAll("ada@", "USER@"),
            suppressedHtml.replaceAll("suppressed@", "USER@")
          );

          const acceptRes = yield* postSignup(slug, {
            email: "ada@gmial.com",
            email_action: "use_suggested",
            suggested_email: "ada@gmail.com",
          });

          assert.strictEqual(acceptRes.status, 303);

          const contactsAfterAccept = yield* client.contacts.list({
            params,
            query: { search: "ada@gmail.com" },
          });

          assert.strictEqual(contactsAfterAccept.total, 1);
          assert.deepStrictEqual(
            contactsAfterAccept.contacts[0]?.addressFlags,
            []
          );

          const disposableRes = yield* postSignup(slug, {
            email: "throwaway@mailinator.com",
          });

          assert.strictEqual(disposableRes.status, 400);
          assert.include(
            yield* Effect.promise(() => disposableRes.text()),
            "Please use a non-disposable email address."
          );

          const roleRes = yield* postSignup(slug, {
            email: "sales@signup-valid.example",
          });

          assert.strictEqual(roleRes.status, 303);

          const roleContacts = yield* client.contacts.list({
            params,
            query: { search: "sales@signup-valid.example" },
          });

          assert.strictEqual(roleContacts.total, 1);
          assert.deepStrictEqual(roleContacts.contacts[0]?.addressFlags, [
            "role",
          ]);

          yield* client.organizations.updateAddressCheckSettings({
            params,
            payload: {
              disposableImport: "flag",
              disposableSignup: "block",
              mx: "block",
              role: "block",
            },
          });

          const blockedRoleRes = yield* postSignup(slug, {
            email: "support@signup-valid.example",
          });

          assert.strictEqual(blockedRoleRes.status, 400);

          const blockedRoleHtml = yield* Effect.promise(() =>
            blockedRoleRes.text()
          );

          assert.include(
            blockedRoleHtml,
            "Shared or team email addresses (like info@ or support@) aren’t accepted. Please use a personal email address."
          );
          assert.notInclude(blockedRoleHtml.toLowerCase(), "role address");
        })
    );
  }
);
