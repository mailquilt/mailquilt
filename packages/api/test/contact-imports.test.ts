import { assert, layer } from "@effect/vitest";
import {
  CONTACT_IMPORT_BATCH_SIZE,
  CONTACT_IMPORT_FAILED_MESSAGE,
  ContactImports,
  pruneAbandonedContactImports,
  QUEUE_RETRIES,
} from "@repo/core";
import { QueueInbox } from "@repo/core/testing";
import {
  ContactImportIdSchema,
  MAX_CSV_IMPORT_BYTES,
  PAGE_SIZE,
} from "@repo/domain";
import { Effect, Exit, Schema, Stream } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import {
  clientWithCookie,
  send,
  signedInClient,
  signedInPerson,
  signUpAndSignIn,
  uniqueEmail,
} from "./accounts.ts";
import { APP_URL, AppFetch, QueueWorker, TestApp } from "./harness.ts";

const encodeCsv = (csv: string) => Stream.make(new TextEncoder().encode(csv));

const organizationFor = Effect.gen(function* createOrganization() {
  const client = yield* signedInClient;

  const organization = yield* client.organizations.create({
    payload: { name: "Acme Imports" },
  });

  return {
    client,
    organizationId: organization.id,
    params: { organizationId: organization.id },
  };
});

type Client = Effect.Success<typeof signedInClient>;

const defineStandardFields = (
  client: Client,
  params: {
    readonly organizationId: Effect.Success<
      typeof organizationFor
    >["organizationId"];
  }
) =>
  Effect.gen(function* createStandardFields() {
    yield* client.contactFields.create({
      params,
      payload: { key: "company", name: "Company", type: "text" },
    });

    yield* client.contactFields.create({
      params,
      payload: { key: "seats", name: "Seats", type: "number" },
    });

    yield* client.contactFields.create({
      params,
      payload: { key: "renewal_date", name: "Renewal", type: "date" },
    });

    yield* client.contactFields.create({
      params,
      payload: { key: "vip", name: "VIP", type: "boolean" },
    });
  });

const assertReasonAt = (
  rows: readonly { readonly reason: string }[],
  index: number,
  expectedSubstring: string
) => {
  const row = rows[index];
  assert.isDefined(row);

  if (row !== undefined) {
    assert.include(row.reason, expectedSubstring);
  }
};

layer(TestApp, { timeout: "120 seconds" })("Contact CSV imports", (it) => {
  it.effect(
    "streams a CSV, previews headers and sample rows, maps columns to email and custom fields while ignoring unmapped columns, merges duplicates, skips invalid rows with reasons, and reports counts",
    () =>
      Effect.gen(function* fullImportLifecycle() {
        const { client, organizationId, params } = yield* organizationFor;
        const worker = yield* QueueWorker;
        const sql = yield* SqlClient.SqlClient;

        const list = yield* client.lists.create({
          params,
          payload: { name: "Newsletter" },
        });

        yield* defineStandardFields(client, params);

        const existing = yield* client.contacts.create({
          params,
          payload: {
            email: "existing@example.com",
            fields: { company: "Old Corp", seats: 3 },
          },
        });

        const csv = [
          "\uFEFFExtra Ignored,Email Address,Company Name,Seat Count,Renewal,Is VIP",
          "ignore-me,ada@example.com,Analytical Engines,10,2026-06-15,yes",
          "ignore-2,ADA@example.com,,25,,true",
          "ignore-3,existing@example.com,New Corp,,2026-12-01,false",
          "ignore-4,,Missing Email Corp,5,2026-05-01,true",
          "ignore-5,not-an-email,Bad Email Corp,5,2026-05-01,true",
          "ignore-6,badnum@example.com,Num Corp,twelve,2026-05-01,true",
          "ignore-7,baddate@example.com,Date Corp,2,2026-02-29,true",
          "ignore-8,badbool@example.com,Bool Corp,2,2026-05-01,maybe",
        ].join("\r\n");

        const uploaded = yield* client.contactImports.upload({
          params,
          payload: encodeCsv(csv),
          query: { filename: "subscribers.csv" },
        });

        assert.strictEqual(uploaded.status, "pending_mapping");
        assert.strictEqual(uploaded.filename, "subscribers.csv");
        assert.deepStrictEqual(uploaded.headers, [
          "Extra Ignored",
          "Email Address",
          "Company Name",
          "Seat Count",
          "Renewal",
          "Is VIP",
        ]);
        assert.strictEqual(uploaded.totalRows, 8);
        assert.strictEqual(uploaded.sampleRows.length, 5);
        assert.strictEqual(uploaded.processedRows, 0);
        assert.strictEqual(uploaded.mapping, null);

        const badColumn = yield* client.contactImports
          .start({
            params: { ...params, importId: uploaded.id },
            payload: {
              listIds: [list.id],
              mapping: { emailColumn: 99, fields: {} },
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(badColumn._tag, "InvalidContactImportMapping");

        const unknownField = yield* client.contactImports
          .start({
            params: { ...params, importId: uploaded.id },
            payload: {
              listIds: [list.id],
              mapping: { emailColumn: 1, fields: { unknown_key: 2 } },
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(unknownField._tag, "InvalidContactImportMapping");

        const started = yield* client.contactImports.start({
          params: { ...params, importId: uploaded.id },
          payload: {
            listIds: [list.id],
            mapping: {
              emailColumn: 1,
              fields: {
                company: 2,
                renewal_date: 4,
                seats: 3,
                vip: 5,
              },
            },
          },
        });

        assert.strictEqual(started.status, "queued");
        assert.deepStrictEqual(started.listIds, [list.id]);
        assert.isNotNull(started.startedAt);

        const startAgain = yield* client.contactImports
          .start({
            params: { ...params, importId: uploaded.id },
            payload: {
              listIds: [list.id],
              mapping: { emailColumn: 1, fields: {} },
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(startAgain._tag, "ContactImportNotStartable");

        const delivered = yield* worker.deliverAll;
        assert.strictEqual(delivered.length, 1);
        assert.strictEqual(delivered[0]?._tag, "ProcessContactImport");

        const completed = yield* client.contactImports.get({
          params: { ...params, importId: uploaded.id },
        });

        assert.strictEqual(completed.status, "completed");
        assert.strictEqual(completed.totalRows, 8);
        assert.strictEqual(completed.processedRows, 8);
        assert.strictEqual(completed.createdCount, 1);
        assert.strictEqual(completed.updatedCount, 1);
        assert.strictEqual(completed.skippedCount, 5);
        assert.isNotNull(completed.completedAt);

        const stagedRemaining = yield* sql<{ readonly count: number }>`
            select count(*)::int as count
            from contact_import_rows
            where organization_id = ${organizationId}
              and import_id = ${uploaded.id}
          `;

        assert.strictEqual(stagedRemaining[0]?.count, 0);

        const skippedPage = yield* client.contactImports.skippedRows({
          params: { ...params, importId: uploaded.id },
          query: {},
        });

        assert.strictEqual(skippedPage.total, 5);
        assert.deepStrictEqual(
          skippedPage.rows.map((row) => ({
            email: row.email,
            hasReason: row.reason.length > 0,
            rowNumber: row.rowNumber,
          })),
          [
            { email: null, hasReason: true, rowNumber: 4 },
            { email: "not-an-email", hasReason: true, rowNumber: 5 },
            { email: "badnum@example.com", hasReason: true, rowNumber: 6 },
            { email: "baddate@example.com", hasReason: true, rowNumber: 7 },
            { email: "badbool@example.com", hasReason: true, rowNumber: 8 },
          ]
        );

        assertReasonAt(skippedPage.rows, 0, "Missing email");
        assertReasonAt(skippedPage.rows, 1, "Invalid email");
        assertReasonAt(skippedPage.rows, 2, "seats");
        assertReasonAt(skippedPage.rows, 3, "renewal_date");
        assertReasonAt(skippedPage.rows, 4, "vip");

        const adaPage = yield* client.contacts.list({
          params,
          query: { search: "ada@example.com" },
        });

        assert.strictEqual(adaPage.total, 1);

        const [ada] = adaPage.contacts;
        assert.isDefined(ada);

        if (ada !== undefined) {
          assert.strictEqual(ada.email, "ada@example.com");
          assert.deepStrictEqual(ada.fields, {
            company: "Analytical Engines",
            renewal_date: "2026-06-15",
            seats: 25,
            vip: true,
          });
          assert.strictEqual(ada.subscriptions.length, 1);

          const [adaSub] = ada.subscriptions;
          assert.isDefined(adaSub);

          if (adaSub !== undefined) {
            assert.strictEqual(adaSub.status, "subscribed");
            assert.strictEqual(adaSub.consentSource, "import");
            assert.isNotNull(adaSub.consentedAt);
          }
        }

        const updatedExisting = yield* client.contacts.get({
          params: { ...params, contactId: existing.id },
        });

        assert.deepStrictEqual(updatedExisting.fields, {
          company: "New Corp",
          renewal_date: "2026-12-01",
          seats: 3,
          vip: false,
        });
        assert.strictEqual(updatedExisting.subscriptions.length, 1);
        assert.strictEqual(
          updatedExisting.subscriptions[0]?.status,
          "subscribed"
        );

        const importsPage = yield* client.contactImports.list({
          params,
          query: {},
        });

        assert.strictEqual(importsPage.total, 1);
        assert.strictEqual(importsPage.imports[0]?.id, uploaded.id);
      })
  );

  it.effect(
    "never changes unsubscribed Subscriptions, Opt-outs, or Suppressions, and queues double opt-in confirmation emails for eligible Contacts",
    () =>
      Effect.gen(function* consentAndSuppressionInvariants() {
        const { client, organizationId, params } = yield* organizationFor;
        const worker = yield* QueueWorker;
        const inbox = yield* QueueInbox;
        const sql = yield* SqlClient.SqlClient;

        const singleOptInList = yield* client.lists.create({
          params,
          payload: { doubleOptIn: false, name: "Weekly" },
        });

        const doubleOptInList = yield* client.lists.create({
          params,
          payload: { doubleOptIn: true, name: "Verified" },
        });

        const unsubscribedContact = yield* client.contacts.create({
          params,
          payload: {
            email: "unsub@example.com",
            listIds: [singleOptInList.id],
          },
        });

        yield* sql`
            update subscriptions
            set status = 'unsubscribed'
            where organization_id = ${organizationId}
              and contact_id = ${unsubscribedContact.id}
              and list_id = ${singleOptInList.id}
          `;

        const optedOutContact = yield* client.contacts.create({
          params,
          payload: { email: "optout@example.com" },
        });

        const [optedOutBefore] = yield* sql<{
          readonly opted_out_at: Date | null;
        }>`
            update contacts
            set opted_out_at = now()
            where organization_id = ${organizationId}
              and id = ${optedOutContact.id}
            returning opted_out_at
          `;

        assert.isNotNull(optedOutBefore?.opted_out_at);

        yield* client.suppressions.add({
          params,
          payload: { emails: ["suppressed@example.com"] },
        });

        const csv = [
          "email",
          "unsub@example.com",
          "optout@example.com",
          "suppressed@example.com",
          "fresh@example.com",
        ].join("\n");

        const uploaded = yield* client.contactImports.upload({
          params,
          payload: encodeCsv(csv),
          query: {},
        });

        yield* client.contactImports.start({
          params: { ...params, importId: uploaded.id },
          payload: {
            listIds: [singleOptInList.id, doubleOptInList.id],
            mapping: { emailColumn: 0, fields: {} },
          },
        });

        const messages = yield* inbox.takeAll;
        assert.strictEqual(messages.length, 1);

        const [firstMessage] = messages;
        assert.isDefined(firstMessage);

        if (firstMessage !== undefined) {
          yield* worker.deliver(firstMessage);
        }

        const followUpMessages = yield* inbox.takeAll;

        const confirmationMessages = followUpMessages.filter(
          (message) => message._tag === "SendConfirmationEmail"
        );

        assert.strictEqual(confirmationMessages.length, 3);

        const unsubAfter = yield* client.contacts.get({
          params: { ...params, contactId: unsubscribedContact.id },
        });

        const unsubSingle = unsubAfter.subscriptions.find(
          (sub) => sub.listId === singleOptInList.id
        );

        assert.strictEqual(unsubSingle?.status, "unsubscribed");

        const optOutAfter = yield* client.contacts.get({
          params: { ...params, contactId: optedOutContact.id },
        });

        assert.strictEqual(optOutAfter.subscriptions.length, 0);

        const [optOutRow] = yield* sql<{ readonly opted_out_at: Date | null }>`
            select opted_out_at
            from contacts
            where organization_id = ${organizationId}
              and id = ${optedOutContact.id}
          `;

        assert.strictEqual(
          optOutRow?.opted_out_at?.getTime(),
          optedOutBefore?.opted_out_at?.getTime()
        );

        const suppressionsAfter = yield* client.suppressions.list({
          params,
          query: {},
        });

        assert.strictEqual(suppressionsAfter.total, 1);
        assert.strictEqual(
          suppressionsAfter.suppressions[0]?.email,
          "suppressed@example.com"
        );

        const freshPage = yield* client.contacts.list({
          params,
          query: { search: "fresh@example.com" },
        });

        const [fresh] = freshPage.contacts;
        assert.isDefined(fresh);
        assert.strictEqual(
          fresh?.subscriptions.find((sub) => sub.listId === singleOptInList.id)
            ?.status,
          "subscribed"
        );
        assert.strictEqual(
          fresh?.subscriptions.find((sub) => sub.listId === doubleOptInList.id)
            ?.status,
          "pending"
        );
      })
  );

  it.effect(
    "processes multi-batch imports in set-based chunks, merges duplicates across batch boundaries, and pages skipped rows",
    () =>
      Effect.gen(function* multiBatchImport() {
        const { client, cookie } = yield* signUpAndSignIn(uniqueEmail());

        const organization = yield* client.organizations.create({
          payload: { name: "Acme Imports" },
        });

        const organizationId = organization.id;
        const params = { organizationId };

        const worker = yield* QueueWorker;

        yield* client.contactFields.create({
          params,
          payload: { key: "tier", name: "Tier", type: "text" },
        });

        const uniqueCount = CONTACT_IMPORT_BATCH_SIZE + 20;
        const skippedCount = 60;
        const totalRows = uniqueCount + 1 + skippedCount;
        const lines: string[] = ["email,tier"];

        for (let index = 1; index <= uniqueCount; index += 1) {
          lines.push(`user${index}@example.com,bronze`);
        }

        lines.push("USER1@example.com,gold");

        for (let index = 1; index <= skippedCount; index += 1) {
          lines.push(`invalid-row-${index},silver`);
        }

        const uploaded = yield* client.contactImports.upload({
          params,
          payload: encodeCsv(lines.join("\n")),
          query: { filename: "large.csv" },
        });

        assert.strictEqual(uploaded.totalRows, totalRows);

        yield* client.contactImports.start({
          params: { ...params, importId: uploaded.id },
          payload: {
            listIds: [],
            mapping: { emailColumn: 0, fields: { tier: 1 } },
          },
        });

        yield* worker.deliverAll;

        const completed = yield* client.contactImports.get({
          params: { ...params, importId: uploaded.id },
        });

        assert.strictEqual(completed.status, "completed");
        assert.strictEqual(completed.processedRows, totalRows);
        assert.strictEqual(completed.createdCount, uniqueCount);
        assert.strictEqual(completed.updatedCount, 1);
        assert.strictEqual(completed.skippedCount, skippedCount);

        const user1Page = yield* client.contacts.list({
          params,
          query: { search: "user1@example.com" },
        });

        const user1 = user1Page.contacts.find(
          (contact) => contact.email.toLowerCase() === "user1@example.com"
        );

        assert.deepStrictEqual(user1?.fields, { tier: "gold" });

        const firstSkippedPage = yield* client.contactImports.skippedRows({
          params: { ...params, importId: uploaded.id },
          query: {},
        });

        assert.strictEqual(firstSkippedPage.total, 60);
        assert.strictEqual(firstSkippedPage.rows.length, PAGE_SIZE);
        assert.isNull(firstSkippedPage.previous);
        assert.isNotNull(firstSkippedPage.next);

        const secondSkippedPage = yield* client.contactImports.skippedRows({
          params: { ...params, importId: uploaded.id },
          query: { after: firstSkippedPage.next ?? 1 },
        });

        assert.strictEqual(secondSkippedPage.rows.length, 10);
        assert.isNotNull(secondSkippedPage.previous);
        assert.isNull(secondSkippedPage.next);

        const exportResponse = yield* send(
          "GET",
          `/api/organizations/${organizationId}/contact-imports/${uploaded.id}/skipped-rows/export`,
          { headers: { cookie } }
        );

        assert.strictEqual(exportResponse.status, 200);
        assert.strictEqual(
          exportResponse.headers.get("content-type"),
          "text/csv; charset=utf-8"
        );
        assert.strictEqual(
          exportResponse.headers.get("content-disposition"),
          'attachment; filename="skipped-large.csv"'
        );
        assert.strictEqual(
          exportResponse.headers.get("cache-control"),
          "no-store"
        );
        assert.strictEqual(
          exportResponse.headers.get("x-content-type-options"),
          "nosniff"
        );

        const exportedCsv = yield* Effect.promise(() => exportResponse.text());
        const exportedLines = exportedCsv.trimEnd().split("\r\n");
        assert.strictEqual(exportedLines[0], "row_number,email,reason");
        assert.strictEqual(exportedLines.length, 61);
      })
  );

  it.effect(
    "refuses empty or malformed CSVs with 422 and oversized CSV streams with 413 without leaving orphan rows",
    () =>
      Effect.gen(function* rejectInvalidAndOversizedCsvs() {
        const cookie = yield* signedInPerson;
        const client = yield* clientWithCookie(cookie);
        const fetch = yield* AppFetch;
        const sql = yield* SqlClient.SqlClient;

        const organization = yield* client.organizations.create({
          payload: { name: "Limits Org" },
        });

        const params = { organizationId: organization.id };

        const emptyError = yield* client.contactImports
          .upload({
            params,
            payload: encodeCsv("   \n\n"),
            query: {},
          })
          .pipe(Effect.flip);

        assert.strictEqual(emptyError._tag, "InvalidCsvFile");

        const malformedError = yield* client.contactImports
          .upload({
            params,
            payload: encodeCsv('email\n"unclosed@example.com'),
            query: {},
          })
          .pipe(Effect.flip);

        assert.strictEqual(malformedError._tag, "InvalidCsvFile");

        const missingGet = yield* client.contactImports
          .get({
            params: {
              ...params,
              importId: ContactImportIdSchema.make(
                "imp_01h455vb4pex5vsknk084sn02q"
              ),
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(missingGet._tag, "ContactImportNotFound");

        const oversizedChunk = new Uint8Array(MAX_CSV_IMPORT_BYTES + 1024);
        oversizedChunk.fill(0x61);

        const tooLargeWithLength = yield* Effect.promise(() =>
          fetch(
            `${APP_URL}/api/organizations/${organization.id}/contact-imports`,
            {
              body: oversizedChunk,
              headers: {
                "content-length": String(oversizedChunk.byteLength),
                "content-type": "text/csv",
                cookie,
                origin: APP_URL,
              },
              method: "POST",
            }
          )
        );

        assert.strictEqual(tooLargeWithLength.status, 413);

        const chunkSize = 1024 * 1024;
        const headerBytes = new TextEncoder().encode("email,notes\n");

        const rowLine = new TextEncoder().encode(
          `user@example.com,${"a".repeat(250)}\n`
        );

        let sentBytes = 0;

        const streamedBody = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (sentBytes === 0) {
              controller.enqueue(headerBytes);
              sentBytes += headerBytes.length;

              return;
            }

            if (sentBytes > MAX_CSV_IMPORT_BYTES + chunkSize) {
              controller.close();

              return;
            }

            const repeats = Math.ceil(chunkSize / rowLine.length);
            const block = new Uint8Array(repeats * rowLine.length);

            for (let index = 0; index < repeats; index += 1) {
              block.set(rowLine, index * rowLine.length);
            }

            controller.enqueue(block);
            sentBytes += block.length;
          },
        });

        // SAFETY: Node's undici fetch requires duplex: "half" for ReadableStream request bodies, which DOM RequestInit omits.
        const streamedInit = {
          body: streamedBody,
          duplex: "half",
          headers: {
            "content-type": "text/csv",
            cookie,
            origin: APP_URL,
          },
          method: "POST",
        } as RequestInit;

        const tooLargeStreamed = yield* Effect.promise(() =>
          fetch(
            `${APP_URL}/api/organizations/${organization.id}/contact-imports`,
            streamedInit
          )
        );

        assert.strictEqual(tooLargeStreamed.status, 413);

        const [remainingImports] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count
            from contact_imports
            where organization_id = ${organization.id}
          `;

        assert.strictEqual(remainingImports?.count, 0);
      })
  );

  it.effect(
    "rejects non-UTF-8 CSV uploads with 422 and accepts valid multi-byte UTF-8 CSVs",
    () =>
      Effect.gen(function* rejectInvalidUtf8AndAcceptValidUtf8() {
        const { client, params } = yield* organizationFor;

        const latin1Prefix = new TextEncoder().encode(
          "email,name\njose@example.com,Jos"
        );

        const latin1Bytes = new Uint8Array([...latin1Prefix, 0xe9, 0x0a]);

        const invalidUtf8Error = yield* client.contactImports
          .upload({
            params,
            payload: Stream.make(latin1Bytes),
            query: { filename: "latin1.csv" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(invalidUtf8Error._tag, "InvalidCsvFile");

        if (invalidUtf8Error._tag === "InvalidCsvFile") {
          assert.include(invalidUtf8Error.detail, "valid UTF-8");
        }

        const utf8Bytes = new TextEncoder().encode(
          "email,name\njose@example.com,José\n"
        );

        const splitAt = utf8Bytes.indexOf(0xc3) + 1;
        assert.isAbove(splitAt, 1);

        const uploaded = yield* client.contactImports.upload({
          params,
          payload: Stream.make(
            utf8Bytes.subarray(0, splitAt),
            utf8Bytes.subarray(splitAt)
          ),
          query: { filename: "utf8.csv" },
        });

        assert.strictEqual(uploaded.status, "pending_mapping");
        assert.strictEqual(uploaded.totalRows, 1);
        assert.deepStrictEqual(uploaded.sampleRows, [
          ["jose@example.com", "José"],
        ]);
      })
  );

  it.effect(
    "prunes abandoned pending_mapping imports older than 24 hours and deletes their staged rows while keeping fresh imports",
    () =>
      Effect.gen(function* pruneAbandonedImportsIntegration() {
        const { client, organizationId, params } = yield* organizationFor;
        const sql = yield* SqlClient.SqlClient;
        const contactImports = yield* ContactImports;

        const stale = yield* client.contactImports.upload({
          params,
          payload: encodeCsv("email\nstale1@example.com\nstale2@example.com\n"),
          query: { filename: "stale.csv" },
        });

        const fresh = yield* client.contactImports.upload({
          params,
          payload: encodeCsv("email\nfresh@example.com\n"),
          query: { filename: "fresh.csv" },
        });

        yield* sql`
          update contact_imports
          set created_at = now() - interval '25 hours'
          where organization_id = ${organizationId}
            and id = ${stale.id}
        `;

        const pruned = yield* pruneAbandonedContactImports.pipe(
          Effect.provideService(ContactImports, contactImports),
          TestClock.withLive
        );

        assert.strictEqual(pruned, 1);

        const staleAfter = yield* client.contactImports.get({
          params: { ...params, importId: stale.id },
        });

        assert.strictEqual(staleAfter.status, "failed");
        assert.isNotNull(staleAfter.errorMessage);
        assert.isNotNull(staleAfter.completedAt);

        const [staleRows] = yield* sql<{ readonly count: number }>`
          select count(*)::int as count
          from contact_import_rows
          where organization_id = ${organizationId}
            and import_id = ${stale.id}
        `;

        assert.strictEqual(staleRows?.count, 0);

        const freshAfter = yield* client.contactImports.get({
          params: { ...params, importId: fresh.id },
        });

        assert.strictEqual(freshAfter.status, "pending_mapping");

        const [freshRows] = yield* sql<{ readonly count: number }>`
          select count(*)::int as count
          from contact_import_rows
          where organization_id = ${organizationId}
            and import_id = ${fresh.id}
        `;

        assert.strictEqual(freshRows?.count, 1);
      })
  );

  it.effect(
    "marks a queued or processing import failed and deletes its staged rows when queue retries exhaust",
    () =>
      Effect.gen(function* markFailedIntegration() {
        const { client, organizationId, params } = yield* organizationFor;
        const worker = yield* QueueWorker;
        const inbox = yield* QueueInbox;
        const sql = yield* SqlClient.SqlClient;

        const uploaded = yield* client.contactImports.upload({
          params,
          payload: encodeCsv("email\nfail1@example.com\nfail2@example.com\n"),
          query: { filename: "fail.csv" },
        });

        yield* client.contactImports.start({
          params: { ...params, importId: uploaded.id },
          payload: {
            listIds: [],
            mapping: { emailColumn: 0, fields: {} },
          },
        });

        const [message] = yield* inbox.takeAll;
        assert.isDefined(message);

        yield* sql`
          update contact_import_rows
          set values = '{}'::jsonb
          where organization_id = ${organizationId}
            and import_id = ${uploaded.id}
            and row_number = 1
        `;

        if (message !== undefined) {
          const exit = yield* worker
            .deliver(message, QUEUE_RETRIES + 1)
            .pipe(Effect.exit);

          assert.isTrue(Exit.isFailure(exit));
        }

        const failed = yield* client.contactImports.get({
          params: { ...params, importId: uploaded.id },
        });

        assert.strictEqual(failed.status, "failed");
        assert.strictEqual(failed.errorMessage, CONTACT_IMPORT_FAILED_MESSAGE);
        assert.isNotNull(failed.completedAt);

        const [remainingRows] = yield* sql<{ readonly count: number }>`
          select count(*)::int as count
          from contact_import_rows
          where organization_id = ${organizationId}
            and import_id = ${uploaded.id}
        `;

        assert.strictEqual(remainingRows?.count, 0);
      })
  );

  it.effect(
    "tracks pendingCount for double opt-in imports, discards pending_mapping imports, and rejects discarding completed imports",
    () =>
      Effect.gen(function* pendingCountAndDiscard() {
        const { client, organizationId, params } = yield* organizationFor;
        const inbox = yield* QueueInbox;
        const worker = yield* QueueWorker;
        const sql = yield* SqlClient.SqlClient;

        const discardable = yield* client.contactImports.upload({
          params,
          payload: encodeCsv("email\ndiscard1@example.com\n"),
          query: { filename: "discard.csv" },
        });

        assert.strictEqual(discardable.pendingCount, 0);

        yield* client.contactImports.discard({
          params: { ...params, importId: discardable.id },
        });

        const afterDiscard = yield* client.contactImports
          .get({ params: { ...params, importId: discardable.id } })
          .pipe(Effect.flip);

        assert.strictEqual(afterDiscard._tag, "ContactImportNotFound");

        const [discardedRows] = yield* sql<{ readonly count: number }>`
          select count(*)::int as count
          from contact_import_rows
          where organization_id = ${organizationId}
            and import_id = ${discardable.id}
        `;

        assert.strictEqual(discardedRows?.count, 0);

        const doiList = yield* client.lists.create({
          params,
          payload: { doubleOptIn: true, name: "Double opt-in import" },
        });

        const uploaded = yield* client.contactImports.upload({
          params,
          payload: encodeCsv("email\ndoi1@example.com\ndoi2@example.com\n"),
          query: { filename: "doi.csv" },
        });

        yield* client.contactImports.start({
          params: { ...params, importId: uploaded.id },
          payload: {
            listIds: [doiList.id],
            mapping: { emailColumn: 0, fields: {} },
          },
        });

        const messages = yield* inbox.takeAll;

        for (const message of messages) {
          if (message._tag === "ProcessContactImport") {
            yield* worker.deliver(message);
          }
        }

        const completed = yield* client.contactImports.get({
          params: { ...params, importId: uploaded.id },
        });

        assert.strictEqual(completed.status, "completed");
        assert.strictEqual(completed.createdCount, 2);
        assert.strictEqual(completed.pendingCount, 2);

        const rejectCompleted = yield* client.contactImports
          .discard({ params: { ...params, importId: uploaded.id } })
          .pipe(Effect.flip);

        assert.strictEqual(rejectCompleted._tag, "ContactImportNotStartable");
      })
  );

  it.effect(
    "returns 429 with Retry-After headers when an Organization exceeds the active import cap",
    () =>
      Effect.gen(function* enforceActiveImportCap() {
        const { cookie, organizationId, params } = yield* Effect.gen(
          function* createOwner() {
            const ownerCookie = yield* signedInPerson;
            const ownerClient = yield* clientWithCookie(ownerCookie);

            const organization = yield* ownerClient.organizations.create({
              payload: { name: "Import Cap Org" },
            });

            return {
              client: ownerClient,
              cookie: ownerCookie,
              organizationId: organization.id,
              params: { organizationId: organization.id },
            };
          }
        );

        const fetchApp = yield* AppFetch;
        const createdIds = [];

        for (let index = 0; index < 5; index += 1) {
          const uploadRes = yield* Effect.promise(() =>
            fetchApp(
              `${APP_URL}/api/organizations/${organizationId}/contact-imports?filename=batch-${index}.csv`,
              {
                body: `email\ncap-${index}@example.com\n`,
                headers: {
                  "content-type": "text/csv",
                  cookie,
                  origin: APP_URL,
                },
                method: "POST",
              }
            )
          );

          assert.strictEqual(uploadRes.status, 201);

          const created = Schema.decodeUnknownSync(
            Schema.Struct({ id: Schema.String })
          )(yield* Effect.promise(() => uploadRes.json()));

          createdIds.push(created.id);
        }

        const blocked = yield* Effect.promise(() =>
          fetchApp(
            `${APP_URL}/api/organizations/${organizationId}/contact-imports?filename=batch-5.csv`,
            {
              body: "email\ncap-5@example.com\n",
              headers: {
                "content-type": "text/csv",
                cookie,
                origin: APP_URL,
              },
              method: "POST",
            }
          )
        );

        assert.strictEqual(blocked.status, 429);
        assert.strictEqual(blocked.headers.get("ratelimit-limit"), "10");
        assert.strictEqual(blocked.headers.get("ratelimit-remaining"), "0");
        const retryAfter = Number(blocked.headers.get("retry-after"));
        assert.isTrue(Number.isFinite(retryAfter));
        assert.isAbove(retryAfter, 0);

        const firstId = ContactImportIdSchema.make(createdIds[0] ?? "");
        const ownerClient = yield* clientWithCookie(cookie);

        yield* ownerClient.contactImports.discard({
          params: { ...params, importId: firstId },
        });

        const afterDiscard = yield* Effect.promise(() =>
          fetchApp(
            `${APP_URL}/api/organizations/${organizationId}/contact-imports?filename=batch-after.csv`,
            {
              body: "email\ncap-after@example.com\n",
              headers: {
                "content-type": "text/csv",
                cookie,
                origin: APP_URL,
              },
              method: "POST",
            }
          )
        );

        assert.strictEqual(afterDiscard.status, 201);
      })
  );
});
