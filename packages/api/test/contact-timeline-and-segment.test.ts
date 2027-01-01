import { assert, layer } from "@effect/vitest";
import { QueueInbox } from "@repo/core/testing";
import { DateTime, Effect } from "effect";
import { SqlClient } from "effect/sql";

import { clientWithApiKey, ownOrganization, uniqueEmail } from "./accounts.ts";
import { APP_URL, AppFetch, TestApp } from "./harness.ts";

layer(TestApp, { timeout: "2 minutes" })(
  "Contact Activity Timeline and Segment-compatible /identify & /track API",
  (test) => {
    test.effect(
      "returns a unified, category-filterable, composite-cursor-paged chronological timeline scoped strictly to the Organization",
      () =>
        Effect.gen(function* verifyTimeline() {
          const { client, params } = yield* ownOrganization;
          const other = yield* ownOrganization;
          const sql = yield* SqlClient.SqlClient;
          const appFetch = yield* AppFetch;

          const sharedEmail = uniqueEmail();

          const list = yield* client.lists.create({
            params,
            payload: { doubleOptIn: false, name: "Launch updates" },
          });

          const contact = yield* client.contacts.create({
            params,
            payload: { email: sharedEmail, listIds: [list.id] },
          });

          const otherContact = yield* other.client.contacts.create({
            params: other.params,
            payload: { email: sharedEmail },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              from: { email: "news@acme.example" },
              html: "<p>Welcome aboard</p>",
              listIds: [list.id],
              providerConnectionId: null,
              subject: "Spring product launch",
            },
          });

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "exit_1",
                steps: [{ id: "exit_1", kind: "exit" }],
                trigger: {
                  eventName: "order_completed",
                  kind: "event_recorded",
                  reEntry: "always",
                },
              },
              name: "Post-purchase onboarding",
              providerConnectionId: null,
            },
          });

          yield* sql`
            insert into automation_versions (
              id, organization_id, automation_id, version_number, trigger, entry_step_id, steps
            )
            values (
              'auv_01h455vb4pex5vsknk084sn02q',
              ${params.organizationId},
              ${automation.id},
              1,
              '{"kind":"event_recorded","eventName":"order_completed"}'::jsonb,
              'exit_1',
              '[{"id":"exit_1","kind":"exit"}]'::jsonb
            )
          `;

          yield* sql`
            insert into automation_runs (
              id, organization_id, automation_id, version_id, contact_id, status
            )
            values (
              'aur_01h455vb4pex5vsknk084sn02q',
              ${params.organizationId},
              ${automation.id},
              'auv_01h455vb4pex5vsknk084sn02q',
              ${contact.id},
              'running'
            )
          `;

          const [nowRow] = yield* sql<{ readonly now: Date }>`select now()`;
          const baseTime = nowRow?.now ?? new Date();

          const at = (offsetSeconds: number) =>
            new Date(baseTime.getTime() - offsetSeconds * 1000);

          yield* sql.unsafe(`
            do $$
            declare
              m timestamp := date_trunc('month', now() at time zone 'UTC') - interval '1 month';
            begin
              execute format(
                'create table if not exists %I partition of delivery_events for values from (%L) to (%L)',
                'delivery_events_' || to_char(m, 'YYYY_MM'),
                m at time zone 'UTC',
                (m + interval '1 month') at time zone 'UTC'
              );
            end
            $$`);

          yield* sql`
            insert into delivery_events (
              organization_id, campaign_id, contact_id, kind, occurred_at
            )
            values
              (${params.organizationId}, ${campaign.id}, ${contact.id}, 'sent', ${at(60)}),
              (${params.organizationId}, ${campaign.id}, ${contact.id}, 'opened', ${at(50)}),
              (${params.organizationId}, ${campaign.id}, ${contact.id}, 'soft-bounced', ${at(45)}),
              (${params.organizationId}, ${campaign.id}, ${contact.id}, 'complained', ${at(42)}),
              (${params.organizationId}, ${campaign.id}, ${contact.id}, 'unsubscribed', ${at(41)})
          `;

          yield* sql`
            insert into delivery_events (
              organization_id, campaign_id, contact_id, kind, url, click_classification, bot_score, bot_reasons, occurred_at
            )
            values
              (
                ${params.organizationId},
                ${campaign.id},
                ${contact.id},
                'clicked',
                'https://acme.example/pricing?token=secret-should-strip',
                'human',
                5,
                '[]'::jsonb,
                ${at(48)}
              ),
              (
                ${params.organizationId},
                ${campaign.id},
                ${contact.id},
                'clicked',
                'https://acme.example/docs',
                'bot',
                95,
                '["scanner_user_agent"]'::jsonb,
                ${at(47)}
              )
          `;

          yield* sql`
            insert into delivery_events (
              organization_id, automation_run_id, automation_step_id, contact_id, kind, occurred_at
            )
            values (
              ${params.organizationId},
              'aur_01h455vb4pex5vsknk084sn02q',
              'exit_1',
              ${contact.id},
              'sent',
              ${at(40)}
            )
          `;

          yield* sql`
            insert into transactional_messages (
              id, organization_id, to_email, from_email, subject, html, text, status, sent_at, hard_bounced_at
            )
            values
              (
                'trx_01h455vb4pex5vsknk084sn02q',
                ${params.organizationId},
                ${sharedEmail.toUpperCase()},
                'receipts@acme.example',
                'Your invoice #1042',
                '<p>Paid</p>',
                'Paid',
                'sent',
                ${at(35)},
                ${at(30)}
              ),
              (
                'trx_01h455vb4pex5vsknk084sn02r',
                ${other.params.organizationId},
                ${sharedEmail},
                'other@other.example',
                'Other org secret invoice',
                '<p>Other</p>',
                'Other',
                'sent',
                ${at(25)},
                null
              )
          `;

          yield* client.events.create({
            params,
            payload: {
              contactId: contact.id,
              name: "order_completed",
              properties: { amount: 99, currency: "USD" },
            },
          });

          const fullPage = yield* client.contacts.timeline({
            params: { ...params, contactId: contact.id },
            query: { limit: 50 },
          });

          const kinds = new Set(fullPage.items.map((item) => item.kind));

          assert.isTrue(kinds.has("campaign_sent"));
          assert.isTrue(kinds.has("automation_sent"));
          assert.isTrue(kinds.has("transactional_sent"));
          assert.isTrue(kinds.has("email_opened"));
          assert.isTrue(kinds.has("link_clicked"));
          assert.isTrue(kinds.has("bounced"));
          assert.isTrue(kinds.has("complained"));
          assert.isTrue(kinds.has("unsubscribed"));
          assert.isTrue(kinds.has("consent_event"));
          assert.isTrue(kinds.has("contact_event"));

          assert.isFalse(
            fullPage.items.some(
              (item) =>
                item.kind === "transactional_sent" &&
                item.subject === "Other org secret invoice"
            )
          );

          const humanClick = fullPage.items.find(
            (item) =>
              item.kind === "link_clicked" &&
              item.clickClassification === "human"
          );

          assert.isDefined(humanClick);

          if (humanClick?.kind === "link_clicked") {
            assert.strictEqual(humanClick.url, "https://acme.example/pricing");
            assert.strictEqual(humanClick.botScore, 5);
          }

          const sendsOnly = yield* client.contacts.timeline({
            params: { ...params, contactId: contact.id },
            query: { kind: "sends" },
          });

          assert.isAbove(sendsOnly.items.length, 0);
          assert.isTrue(
            sendsOnly.items.every(
              (item) =>
                item.kind === "campaign_sent" ||
                item.kind === "automation_sent" ||
                item.kind === "transactional_sent"
            )
          );

          const engagementOnly = yield* client.contacts.timeline({
            params: { ...params, contactId: contact.id },
            query: { kind: "engagement" },
          });

          assert.isAbove(engagementOnly.items.length, 0);
          assert.isTrue(
            engagementOnly.items.every(
              (item) =>
                item.kind === "email_opened" ||
                item.kind === "link_clicked" ||
                item.kind === "bounced" ||
                item.kind === "complained"
            )
          );

          const consentOnly = yield* client.contacts.timeline({
            params: { ...params, contactId: contact.id },
            query: { kind: "consent" },
          });

          assert.isAbove(consentOnly.items.length, 0);
          assert.isTrue(
            consentOnly.items.every(
              (item) =>
                item.kind === "consent_event" || item.kind === "unsubscribed"
            )
          );

          const eventsOnly = yield* client.contacts.timeline({
            params: { ...params, contactId: contact.id },
            query: { kind: "events" },
          });

          assert.strictEqual(eventsOnly.items.length, 1);
          assert.strictEqual(eventsOnly.items[0]?.kind, "contact_event");

          const pagedIds: string[] = [];
          let cursor: string | undefined;

          for (let pageNumber = 0; pageNumber < 20; pageNumber += 1) {
            const page = yield* client.contacts.timeline({
              params: { ...params, contactId: contact.id },
              query: cursor === undefined ? { limit: 3 } : { cursor, limit: 3 },
            });

            for (const item of page.items) {
              pagedIds.push(item.id);
            }

            if (page.nextCursor === null) {
              break;
            }

            cursor = page.nextCursor;
          }

          assert.deepStrictEqual(
            pagedIds,
            fullPage.items.map((item) => item.id)
          );

          const foreignError = yield* Effect.flip(
            client.contacts.timeline({
              params: { ...params, contactId: otherContact.id },
              query: {},
            })
          );

          assert.strictEqual(foreignError._tag, "ContactNotFound");

          const contactsOnlyKey = yield* client.apiKeys.create({
            params,
            payload: { name: "Contacts only", scopes: ["contacts:read"] },
          });

          const contactsOnlyAll = yield* Effect.promise(() =>
            appFetch(
              `${APP_URL}/api/organizations/${params.organizationId}/contacts/${contact.id}/timeline`,
              {
                headers: { authorization: `Bearer ${contactsOnlyKey.token}` },
                method: "GET",
              }
            )
          );

          const contactsOnlyEvents = yield* Effect.promise(() =>
            appFetch(
              `${APP_URL}/api/organizations/${params.organizationId}/contacts/${contact.id}/timeline?kind=events`,
              {
                headers: { authorization: `Bearer ${contactsOnlyKey.token}` },
                method: "GET",
              }
            )
          );

          const contactsOnlyConsent = yield* Effect.promise(() =>
            appFetch(
              `${APP_URL}/api/organizations/${params.organizationId}/contacts/${contact.id}/timeline?kind=consent`,
              {
                headers: { authorization: `Bearer ${contactsOnlyKey.token}` },
                method: "GET",
              }
            )
          );

          assert.strictEqual(contactsOnlyAll.status, 403);
          assert.strictEqual(contactsOnlyEvents.status, 403);
          assert.strictEqual(contactsOnlyConsent.status, 200);

          const key = yield* client.apiKeys.create({
            params,
            payload: {
              name: "Timeline reader",
              scopes: ["contacts:read", "events:read", "transactional:read"],
            },
          });

          const badCursorResponse = yield* Effect.promise(() =>
            appFetch(
              `${APP_URL}/api/organizations/${params.organizationId}/contacts/${contact.id}/timeline?cursor=not-a-valid-cursor`,
              {
                headers: {
                  authorization: `Bearer ${key.token}`,
                },
                method: "GET",
              }
            )
          );

          assert.strictEqual(badCursorResponse.status, 400);
        })
    );

    test.effect(
      "paginates interleaved transactional feedback timestamps across multiple messages without skipping events and matches queued/sending titles",
      () =>
        Effect.gen(function* verifyTransactionalFeedbackPagination() {
          const { client, params } = yield* ownOrganization;
          const sql = yield* SqlClient.SqlClient;

          const email = uniqueEmail();

          const contact = yield* client.contacts.create({
            params,
            payload: { email },
          });

          const msgAId = "trx_01h455vb4pex5vsknk084sn0aa";
          const msgBId = "trx_01h455vb4pex5vsknk084sn0bb";
          const msgCId = "trx_01h455vb4pex5vsknk084sn0cc";
          const queuedId = "trx_01h455vb4pex5vsknk084sn0dd";
          const sendingId = "trx_01h455vb4pex5vsknk084sn0ee";
          const scheduledId = "trx_01h455vb4pex5vsknk084sn0ff";
          const cancelledId = "trx_01h455vb4pex5vsknk084sn0gg";
          const sandboxId = "trx_01h455vb4pex5vsknk084sn0hh";
          const ccRecipientId = "trx_01h455vb4pex5vsknk084sn0jj";

          yield* sql`
            insert into transactional_messages (
              id, organization_id, to_email, cc_emails, from_email, subject, html, text, status,
              sandbox, scheduled_for, cancelled_at,
              created_at, sent_at, soft_bounced_at, hard_bounced_at, complained_at
            )
            values
              (
                ${msgAId},
                ${params.organizationId},
                ${email},
                '{}'::text[],
                'receipts@acme.example',
                'Message A',
                '<p>A</p>',
                'A',
                'sent',
                false,
                null,
                null,
                '2026-12-10T08:00:00.000000Z'::timestamptz,
                '2026-12-10T08:00:00.000000Z'::timestamptz,
                '2026-12-10T09:00:00.000000Z'::timestamptz,
                null,
                '2026-12-10T13:00:00.000000Z'::timestamptz
              ),
              (
                ${msgBId},
                ${params.organizationId},
                ${email},
                '{}'::text[],
                'receipts@acme.example',
                'Message B',
                '<p>B</p>',
                'B',
                'sent',
                false,
                null,
                null,
                '2026-12-10T08:01:00.000000Z'::timestamptz,
                '2026-12-10T08:01:00.000000Z'::timestamptz,
                '2026-12-10T10:00:00.000000Z'::timestamptz,
                null,
                '2026-12-10T12:00:00.000000Z'::timestamptz
              ),
              (
                ${msgCId},
                ${params.organizationId},
                ${email},
                '{}'::text[],
                'receipts@acme.example',
                'Message C',
                '<p>C</p>',
                'C',
                'sent',
                false,
                null,
                null,
                '2026-12-10T08:02:00.000000Z'::timestamptz,
                '2026-12-10T08:02:00.000000Z'::timestamptz,
                null,
                '2026-12-10T11:00:00.000000Z'::timestamptz,
                null
              ),
              (
                ${queuedId},
                ${params.organizationId},
                ${email},
                '{}'::text[],
                'receipts@acme.example',
                'Queued receipt',
                '<p>Q</p>',
                'Q',
                'queued',
                false,
                null,
                null,
                '2026-12-10T08:03:00.000000Z'::timestamptz,
                null,
                null,
                null,
                null
              ),
              (
                ${sendingId},
                ${params.organizationId},
                ${email},
                '{}'::text[],
                'receipts@acme.example',
                'Sending receipt',
                '<p>S</p>',
                'S',
                'sending',
                false,
                null,
                null,
                '2026-12-10T08:04:00.000000Z'::timestamptz,
                null,
                null,
                null,
                null
              ),
              (
                ${scheduledId},
                ${params.organizationId},
                ${email},
                '{}'::text[],
                'receipts@acme.example',
                'Scheduled receipt',
                '<p>SC</p>',
                'SC',
                'scheduled',
                false,
                '2026-12-11T08:05:00.000000Z'::timestamptz,
                null,
                '2026-12-10T08:05:00.000000Z'::timestamptz,
                null,
                null,
                null,
                null
              ),
              (
                ${cancelledId},
                ${params.organizationId},
                ${email},
                '{}'::text[],
                'receipts@acme.example',
                'Cancelled receipt',
                '<p>CN</p>',
                'CN',
                'cancelled',
                false,
                null,
                '2026-12-10T08:06:00.000000Z'::timestamptz,
                '2026-12-10T08:05:30.000000Z'::timestamptz,
                null,
                null,
                null,
                null
              ),
              (
                ${sandboxId},
                ${params.organizationId},
                ${email},
                '{}'::text[],
                'receipts@acme.example',
                'Sandbox receipt',
                '<p>SB</p>',
                'SB',
                'sandbox',
                true,
                null,
                null,
                '2026-12-10T08:07:00.000000Z'::timestamptz,
                null,
                null,
                null,
                null
              ),
              (
                ${ccRecipientId},
                ${params.organizationId},
                'primary@acme.example',
                array[${email.toUpperCase()}]::text[],
                'receipts@acme.example',
                'CC receipt',
                '<p>CC</p>',
                'CC',
                'sent',
                false,
                null,
                null,
                '2026-12-10T08:08:00.000000Z'::timestamptz,
                '2026-12-10T08:08:00.000000Z'::timestamptz,
                null,
                null,
                null
              )
          `;

          const engagementIds: string[] = [];
          let cursor: string | undefined;

          for (let pageNumber = 0; pageNumber < 10; pageNumber += 1) {
            const page = yield* client.contacts.timeline({
              params: { ...params, contactId: contact.id },
              query:
                cursor === undefined
                  ? { kind: "engagement", limit: 1 }
                  : { cursor, kind: "engagement", limit: 1 },
            });

            for (const item of page.items) {
              engagementIds.push(item.id);
            }

            if (page.nextCursor === null) {
              break;
            }

            cursor = page.nextCursor;
          }

          assert.deepStrictEqual(engagementIds, [
            `txcm:${msgAId}`,
            `txcm:${msgBId}`,
            `txhb:${msgCId}`,
            `txsb:${msgBId}`,
            `txsb:${msgAId}`,
          ]);

          const sendsPage = yield* client.contacts.timeline({
            params: { ...params, contactId: contact.id },
            query: { kind: "sends", limit: 10 },
          });

          const titleById = new Map(
            sendsPage.items.map((item) => [item.id, item.title])
          );

          assert.strictEqual(
            titleById.get(`trx:${queuedId}`),
            "Transactional email queued"
          );
          assert.strictEqual(
            titleById.get(`trx:${sendingId}`),
            "Transactional email sending"
          );
          assert.strictEqual(
            titleById.get(`trx:${msgAId}`),
            "Transactional email sent"
          );
          assert.strictEqual(
            titleById.get(`trx:${scheduledId}`),
            "Transactional email scheduled"
          );
          assert.strictEqual(
            titleById.get(`trx:${cancelledId}`),
            "Transactional email cancelled"
          );
          assert.strictEqual(
            titleById.get(`trx:${sandboxId}`),
            "Transactional email sandbox dry run"
          );
          assert.strictEqual(
            titleById.get(`trx:${ccRecipientId}`),
            "Transactional email sent"
          );
        })
    );

    test.effect(
      "ingests Segment-compatible /identify and /track calls, maps traits and userId, deduplicates messageId, triggers Automations, and never lifts Opt-out or re-subscribes unsubscribed Contacts",
      () =>
        Effect.gen(function* verifySegmentAliases() {
          const { client, params } = yield* ownOrganization;
          const other = yield* ownOrganization;
          const sql = yield* SqlClient.SqlClient;
          const inbox = yield* QueueInbox;

          const singleList = yield* client.lists.create({
            params,
            payload: { doubleOptIn: false, name: "Product updates" },
          });

          const doubleOptInList = yield* client.lists.create({
            params,
            payload: { doubleOptIn: true, name: "VIP Beta" },
          });

          const otherList = yield* other.client.lists.create({
            params: other.params,
            payload: { doubleOptIn: false, name: "Other Org List" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "first_name", name: "First name", type: "text" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "user_id", name: "User ID", type: "text" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "seats", name: "Seats", type: "number" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "active", name: "Active", type: "boolean" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "renewal_date", name: "Renewal", type: "date" },
          });

          const apiKey = yield* client.apiKeys.create({
            params,
            payload: {
              name: "Segment server key",
              scopes: [
                "contacts:read",
                "contacts:write",
                "lists:write",
                "events:write",
                "events:read",
              ],
            },
          });

          const apiClient = yield* clientWithApiKey(apiKey.token);

          const email = uniqueEmail();
          yield* inbox.takeAll;

          const identified = yield* apiClient.contacts.identify({
            params,
            payload: {
              listIds: [singleList.id, doubleOptInList.id],
              messageId: "seg-id-1",
              timestamp: DateTime.fromDateUnsafe(
                new Date("2026-12-01T10:00:00.000Z")
              ),
              traits: {
                active: true,
                address: { city: "Portland" },
                email,
                firstName: "Ada",
                renewalDate: "2027-01-15T00:00:00Z",
                seats: "12",
                unknownExtra: "ignored",
              },
              userId: "usr_ada_42",
            },
          });

          assert.strictEqual(identified.email, email);
          assert.deepStrictEqual(identified.fields, {
            active: true,
            first_name: "Ada",
            renewal_date: "2027-01-15",
            seats: 12,
            user_id: "usr_ada_42",
          });

          const statusByList = new Map(
            identified.subscriptions.map((sub) => [sub.listId, sub.status])
          );

          assert.strictEqual(statusByList.get(singleList.id), "subscribed");
          assert.strictEqual(statusByList.get(doubleOptInList.id), "pending");

          const queued = yield* inbox.takeAll;
          assert.isTrue(
            queued.some(
              (job) =>
                job._tag === "SendConfirmationEmail" &&
                job.contactId === identified.id &&
                job.listId === doubleOptInList.id
            )
          );

          const updatedByUserId = yield* apiClient.contacts.identify({
            params,
            payload: {
              traits: {
                firstName: "Grace",
                renewalDate: "2027-01-15not-a-date",
                seats: null,
              },
              userId: "usr_ada_42",
            },
          });

          assert.strictEqual(updatedByUserId.id, identified.id);
          assert.deepStrictEqual(updatedByUserId.fields, {
            active: true,
            first_name: "Grace",
            renewal_date: "2027-01-15",
            user_id: "usr_ada_42",
          });

          const invalidDateEmail = uniqueEmail();

          const invalidDateContact = yield* apiClient.contacts.identify({
            params,
            payload: {
              email: invalidDateEmail,
              traits: {
                renewalDate: "2027-01-15not-a-date",
              },
            },
          });

          assert.isUndefined(invalidDateContact.fields.renewal_date);

          yield* client.contacts.unsubscribe({
            params: {
              ...params,
              contactId: identified.id,
              listId: singleList.id,
            },
          });

          const afterUnsubIdentify = yield* apiClient.contacts.identify({
            params,
            payload: {
              email,
              listIds: [singleList.id],
            },
          });

          const subAfter = afterUnsubIdentify.subscriptions.find(
            (sub) => sub.listId === singleList.id
          );

          assert.strictEqual(subAfter?.status, "unsubscribed");

          const optedOutEmail = uniqueEmail();

          const optedOutContact = yield* client.contacts.create({
            params,
            payload: { email: optedOutEmail },
          });

          yield* sql`
            update contacts
            set opted_out_at = now()
            where organization_id = ${params.organizationId}
              and id = ${optedOutContact.id}
          `;

          const afterOptOutIdentify = yield* apiClient.contacts.identify({
            params,
            payload: {
              email: optedOutEmail,
              listIds: [singleList.id],
              traits: { firstName: "Opted" },
            },
          });

          assert.isNotNull(afterOptOutIdentify.optedOutAt);
          assert.deepStrictEqual(afterOptOutIdentify.subscriptions, []);
          assert.strictEqual(afterOptOutIdentify.fields.first_name, "Opted");

          const suppressedEmail = uniqueEmail();

          yield* client.suppressions.add({
            params,
            payload: { emails: [suppressedEmail.toUpperCase()] },
          });

          yield* inbox.takeAll;

          const afterSuppressedIdentify = yield* apiClient.contacts.identify({
            params,
            payload: {
              email: suppressedEmail,
              listIds: [singleList.id, doubleOptInList.id],
              traits: { firstName: "Suppressed" },
            },
          });

          assert.isNotNull(afterSuppressedIdentify.suppression);
          assert.deepStrictEqual(afterSuppressedIdentify.subscriptions, []);
          assert.strictEqual(
            afterSuppressedIdentify.fields.first_name,
            "Suppressed"
          );

          const suppressedQueued = yield* inbox.takeAll;
          assert.isFalse(
            suppressedQueued.some(
              (job) =>
                job._tag === "SendConfirmationEmail" &&
                job.contactId === afterSuppressedIdentify.id
            )
          );

          const foreignListError = yield* Effect.flip(
            apiClient.contacts.identify({
              params,
              payload: {
                email: uniqueEmail(),
                listIds: [otherList.id],
              },
            })
          );

          assert.strictEqual(foreignListError._tag, "ListNotFound");

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "exit_step",
                steps: [{ id: "exit_step", kind: "exit" }],
                trigger: {
                  eventName: "order_completed",
                  kind: "event_recorded",
                  reEntry: "always",
                },
              },
              name: "Segment track trigger test",
              providerConnectionId: null,
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          const trackedFirst = yield* apiClient.events.track({
            params,
            payload: {
              event: "Order Completed",
              messageId: "seg-msg-9001",
              properties: {
                currency: "USD",
                nested: { ignored: true },
                total: 149,
              },
              timestamp: DateTime.fromDateUnsafe(
                new Date("2020-01-01T00:00:00.000Z")
              ),
              userId: "usr_ada_42",
            },
          });

          assert.strictEqual(trackedFirst.contactId, identified.id);
          assert.strictEqual(trackedFirst.name, "order_completed");
          assert.deepStrictEqual(trackedFirst.properties, {
            currency: "USD",
            total: 149,
          });

          const trackedReplay = yield* apiClient.events.track({
            params,
            payload: {
              event: "Order Completed",
              messageId: "seg-msg-9001",
              properties: { total: 999 },
              userId: "usr_ada_42",
            },
          });

          assert.strictEqual(trackedReplay.id, trackedFirst.id);

          const runs = yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: {},
          });

          assert.strictEqual(runs.runs.length, 1);
          assert.strictEqual(runs.runs[0]?.contactId, identified.id);

          const otherTrackErr = yield* Effect.flip(
            other.client.events.track({
              params: other.params,
              payload: {
                event: "Order Completed",
                userId: "usr_ada_42",
              },
            })
          );

          assert.strictEqual(otherTrackErr._tag, "ContactNotFound");
        })
    );
  }
);
