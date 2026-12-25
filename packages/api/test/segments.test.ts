import { assert, layer } from "@effect/vitest";
import { SmtpOutbox } from "@repo/core/testing";
import type { SegmentDefinition } from "@repo/domain";
import { Effect, Redacted } from "effect";
import { SqlClient } from "effect/sql";

import { ownOrganization, uniqueEmail } from "./accounts.ts";
import { unsubscribePath } from "./campaign-emails.ts";
import { APP_URL, AppFetch, QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const PREFERENCES_PATH = /href="(?<path>\/preferences\?token=[^"]+)"/u;

const SMTP_PAYLOAD = {
  credentials: {
    password: Redacted.make("secret"),
    username: Redacted.make("mailer"),
  },
  from: { email: "news@acme.example", name: "Acme" },
  name: "Relay",
  smtp: { host: "smtp.example.com", port: 587, security: "starttls" as const },
};

layer(TestApp, { timeout: "2 minutes" })(
  "Segments live SQL evaluation & Segment-targeted Campaigns",
  (test) => {
    test.effect(
      "evaluates nested all/any rules across email, custom fields, tags, list subscriptions, opted_out, and engagement safely against SQL injection",
      () =>
        Effect.gen(function* evaluateAllPredicates() {
          const { client, params } = yield* ownOrganization;
          const { organizationId } = params;
          const sql = yield* SqlClient.SqlClient;

          const roastList = yield* client.lists.create({
            params,
            payload: { name: "Weekly Roast" },
          });

          const staffList = yield* client.lists.create({
            params,
            payload: { name: "Internal staff" },
          });

          const vipTag = yield* client.tags.create({
            params,
            payload: { name: "wholesale" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "plan", name: "Plan", type: "text" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "seats", name: "Seats", type: "number" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "joined", name: "Joined", type: "date" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "active", name: "Active", type: "boolean" },
          });

          const ada = yield* client.contacts.create({
            params,
            payload: {
              email: "ada_100%@wholesale.example",
              fields: {
                active: true,
                joined: "2026-06-15",
                plan: "Pro_50% ' OR 1=1 --",
                seats: 12,
              },
              listIds: [roastList.id],
            },
          });

          const grace = yield* client.contacts.create({
            params,
            payload: {
              email: "grace@wholesale.example",
              fields: {
                active: false,
                joined: "2025-01-10",
                plan: "Starter",
                seats: 3,
              },
              listIds: [roastList.id, staffList.id],
            },
          });

          const linus = yield* client.contacts.create({
            params,
            payload: {
              email: "linus@other.example",
              fields: {
                plan: "Enterprise",
                seats: 50,
              },
              listIds: [],
            },
          });

          yield* client.contacts.addTag({
            params: { ...params, contactId: ada.id, tagId: vipTag.id },
          });

          yield* client.contacts.addTag({
            params: { ...params, contactId: linus.id, tagId: vipTag.id },
          });

          yield* sql`
            insert into contact_engagement (
              organization_id,
              contact_id,
              sent_count,
              opened_count,
              clicked_count,
              last_sent_at,
              last_opened_at,
              last_clicked_at
            )
            values
              (${organizationId}, ${ada.id}, 5, 3, 2, now() - interval '2 days', now() - interval '5 days', '2026-12-10T12:00:00Z'::timestamptz),
              (${organizationId}, ${grace.id}, 10, 1, 0, now() - interval '60 days', now() - interval '45 days', null)
          `;

          const definition: SegmentDefinition = {
            match: "all",
            rules: [
              {
                kind: "list_subscription",
                listId: roastList.id,
                operator: "subscribed",
              },
              {
                kind: "opted_out",
                operator: "eq",
                value: false,
              },
              {
                kind: "group",
                match: "any",
                rules: [
                  { kind: "tag", operator: "has", tagId: vipTag.id },
                  {
                    fieldKey: "seats",
                    kind: "field",
                    operator: "gte",
                    value: 10,
                  },
                ],
              },
              {
                days: 30,
                kind: "engagement",
                metric: "last_opened_at",
                operator: "within_last_days",
              },
              {
                kind: "engagement",
                metric: "sent_count",
                operator: "gte",
                value: 3,
              },
              {
                date: "2026-12-10",
                kind: "engagement",
                metric: "last_clicked_at",
                operator: "on",
              },
            ],
          };

          const preview = yield* client.segments.preview({
            params,
            payload: { definition },
            query: {},
          });

          assert.strictEqual(preview.total, 1);
          assert.strictEqual(preview.emailable, 1);
          assert.deepStrictEqual(
            preview.contacts.map((c) => c.id),
            [ada.id]
          );

          const created = yield* client.segments.create({
            params,
            payload: { definition, name: "Active wholesale readers" },
          });

          assert.isTrue(created.id.startsWith("seg_"));

          const savedContacts = yield* client.segments.contacts({
            params: { ...params, segmentId: created.id },
            query: {},
          });

          assert.strictEqual(savedContacts.total, preview.total);
          assert.strictEqual(savedContacts.emailable, preview.emailable);
          assert.deepStrictEqual(
            savedContacts.contacts.map((c) => c.id),
            preview.contacts.map((c) => c.id)
          );

          const injectionPreview = yield* client.segments.preview({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [
                  {
                    kind: "email",
                    operator: "contains",
                    value: "ada_100%",
                  },
                  {
                    fieldKey: "plan",
                    kind: "field",
                    operator: "eq",
                    value: "Pro_50% ' OR 1=1 --",
                  },
                ],
              },
            },
            query: {},
          });

          assert.deepStrictEqual(
            injectionPreview.contacts.map((c) => c.id),
            [ada.id]
          );

          yield* sql`
            update contacts
            set address_flags = array['role']::text[]
            where id = ${grace.id}
          `;

          const roleFlagged = yield* client.segments.preview({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [
                  { flag: "role", kind: "address_flag", operator: "has" },
                ],
              },
            },
            query: {},
          });

          assert.deepStrictEqual(
            roleFlagged.contacts.map((c) => c.id),
            [grace.id]
          );

          const anyFlagged = yield* client.segments.preview({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [{ kind: "address_flag", operator: "any_flag" }],
              },
            },
            query: {},
          });

          assert.deepStrictEqual(
            anyFlagged.contacts.map((c) => c.id),
            [grace.id]
          );

          const cleanNonRole = yield* client.segments.preview({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [
                  { kind: "address_flag", operator: "clean" },
                  { flag: "role", kind: "address_flag", operator: "not_has" },
                ],
              },
            },
            query: {},
          });

          assert.isTrue(cleanNonRole.contacts.some((c) => c.id === ada.id));
          assert.isFalse(cleanNonRole.contacts.some((c) => c.id === grace.id));

          const neverSent = yield* client.segments.preview({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [
                  {
                    kind: "engagement",
                    metric: "sent_count",
                    operator: "eq",
                    value: 0,
                  },
                  {
                    kind: "engagement",
                    metric: "last_opened_at",
                    operator: "is_empty",
                  },
                ],
              },
            },
            query: {},
          });

          assert.deepStrictEqual(
            neverSent.contacts.map((c) => c.id),
            [linus.id]
          );

          const staleOpeners = yield* client.segments.preview({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [
                  {
                    days: 30,
                    kind: "engagement",
                    metric: "last_opened_at",
                    operator: "more_than_days_ago",
                  },
                  {
                    fieldKey: "joined",
                    kind: "field",
                    operator: "lt",
                    value: "2026-01-01",
                  },
                  {
                    fieldKey: "active",
                    kind: "field",
                    operator: "eq",
                    value: false,
                  },
                ],
              },
            },
            query: {},
          });

          assert.deepStrictEqual(
            staleOpeners.contacts.map((c) => c.id),
            [grace.id]
          );

          const badFieldKey = yield* client.segments
            .create({
              params,
              payload: {
                definition: {
                  match: "all",
                  rules: [
                    {
                      fieldKey: "nonexistent",
                      kind: "field",
                      operator: "is_set",
                    },
                  ],
                },
                name: "Bad field",
              },
            })
            .pipe(Effect.flip);

          const badFieldOp = yield* client.segments
            .create({
              params,
              payload: {
                definition: {
                  match: "all",
                  rules: [
                    {
                      fieldKey: "plan",
                      kind: "field",
                      operator: "gt",
                      value: "Pro",
                    },
                  ],
                },
                name: "Bad operator",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(badFieldKey._tag, "InvalidSegmentDefinition");
          assert.strictEqual(badFieldOp._tag, "InvalidSegmentDefinition");
        })
    );

    test.effect(
      "enforces consent gate on Segment-only Campaigns, records Opt-out on unsubscribe, checks pre-send consent, and copies campaign_segments on duplicate",
      () =>
        Effect.gen(function* segmentCampaignConsentAndUnsubscribe() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const fetch = yield* AppFetch;

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol" },
          });

          const connection = yield* client.providerConnections.create({
            params,
            payload: SMTP_PAYLOAD,
          });

          yield* addReadySendingDomain(owner, "acme.example");

          const newsletter = yield* client.lists.create({
            params,
            payload: { name: "Newsletter" },
          });

          const excludedList = yield* client.lists.create({
            params,
            payload: { name: "Staff" },
          });

          const vipTag = yield* client.tags.create({
            params,
            payload: { name: "vip" },
          });

          const betaTag = yield* client.tags.create({
            params,
            payload: { name: "beta" },
          });

          const eligible = yield* client.contacts.create({
            params,
            payload: { email: uniqueEmail(), listIds: [newsletter.id] },
          });

          const noSubscription = yield* client.contacts.create({
            params,
            payload: { email: uniqueEmail(), listIds: [] },
          });

          const unsubscribedOnly = yield* client.contacts.create({
            params,
            payload: { email: uniqueEmail(), listIds: [newsletter.id] },
          });

          yield* client.contacts.unsubscribe({
            params: {
              ...params,
              contactId: unsubscribedOnly.id,
              listId: newsletter.id,
            },
          });

          const onExcludedList = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              listIds: [newsletter.id, excludedList.id],
            },
          });

          const onExcludedSegment = yield* client.contacts.create({
            params,
            payload: { email: uniqueEmail(), listIds: [newsletter.id] },
          });

          const suppressed = yield* client.contacts.create({
            params,
            payload: { email: uniqueEmail(), listIds: [newsletter.id] },
          });

          yield* client.suppressions.add({
            params,
            payload: { emails: [suppressed.email] },
          });

          const leavesMidSend = yield* client.contacts.create({
            params,
            payload: { email: uniqueEmail(), listIds: [newsletter.id] },
          });

          yield* client.contacts.attachTags({
            params,
            payload: {
              contactIds: [
                eligible.id,
                noSubscription.id,
                unsubscribedOnly.id,
                onExcludedList.id,
                onExcludedSegment.id,
                suppressed.id,
                leavesMidSend.id,
              ],
              tagIds: [vipTag.id],
            },
          });

          yield* client.contacts.addTag({
            params: {
              ...params,
              contactId: onExcludedSegment.id,
              tagId: betaTag.id,
            },
          });

          const vipSegment = yield* client.segments.create({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [{ kind: "tag", operator: "has", tagId: vipTag.id }],
              },
              name: "VIP Contacts",
            },
          });

          const betaSegment = yield* client.segments.create({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [{ kind: "tag", operator: "has", tagId: betaTag.id }],
              },
              name: "Beta Cohort",
            },
          });

          const segContacts = yield* client.segments.contacts({
            params: { ...params, segmentId: vipSegment.id },
            query: {},
          });

          assert.strictEqual(segContacts.total, 7);
          assert.strictEqual(segContacts.emailable, 4);

          const counted = yield* client.campaigns.countRecipients({
            params,
            query: {
              excludedListIds: [excludedList.id],
              excludedSegmentIds: [betaSegment.id],
              segmentIds: [vipSegment.id],
            },
          });

          assert.strictEqual(counted.recipients, 2);

          const draft = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [excludedList.id],
              excludedSegmentIds: [betaSegment.id],
              from: { email: "news@acme.example", name: "Acme" },
              html: "<p>VIP drop</p>",
              providerConnectionId: connection.id,
              segmentIds: [vipSegment.id],
              subject: "Segment-only drop",
            },
          });

          assert.deepStrictEqual(draft.listIds, []);
          assert.deepStrictEqual(draft.excludedListIds, [excludedList.id]);
          assert.deepStrictEqual(draft.segmentIds, [vipSegment.id]);
          assert.deepStrictEqual(draft.excludedSegmentIds, [betaSegment.id]);

          const copy = yield* client.campaigns.duplicate({
            params: { ...params, campaignId: draft.id },
          });

          assert.deepStrictEqual(copy.listIds, []);
          assert.deepStrictEqual(copy.excludedListIds, [excludedList.id]);
          assert.deepStrictEqual(copy.segmentIds, [vipSegment.id]);
          assert.deepStrictEqual(copy.excludedSegmentIds, [betaSegment.id]);

          const sending = yield* client.campaigns.send({
            params: { ...params, campaignId: draft.id },
          });

          assert.strictEqual(sending.recipients.total, 2);

          yield* client.contacts.unsubscribe({
            params: {
              ...params,
              contactId: leavesMidSend.id,
              listId: newsletter.id,
            },
          });

          const sentBefore = (yield* outbox.sent).length;
          yield* worker.deliverAll;

          const newlySent = (yield* outbox.sent)
            .slice(sentBefore)
            .map((entry) => entry.email);

          assert.deepStrictEqual(
            newlySent.map((email) => email.to),
            [eligible.email]
          );

          const finished = yield* client.campaigns.get({
            params: { ...params, campaignId: draft.id },
          });

          assert.strictEqual(finished.status, "sent");
          assert.strictEqual(finished.recipients.sent, 1);
          assert.strictEqual(finished.recipients.failed, 1);
          const [delivered] = newlySent;

          assert.isDefined(delivered);

          const unsubscribeUrl = `${APP_URL}${unsubscribePath(delivered)}`;

          const getResponse = yield* Effect.promise(() =>
            fetch(unsubscribeUrl)
          );

          assert.strictEqual(getResponse.status, 200);
          const getHtml = yield* Effect.promise(() => getResponse.text());
          assert.include(getHtml, "Unsubscribe from");
          assert.include(getHtml, "/preferences?token=");

          const stillNotOptedOut = yield* client.contacts.get({
            params: { ...params, contactId: eligible.id },
          });

          assert.isNull(stillNotOptedOut.optedOutAt);

          const oneClickResponse = yield* Effect.promise(() =>
            fetch(unsubscribeUrl, {
              body: "List-Unsubscribe=One-Click",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            })
          );

          assert.strictEqual(oneClickResponse.status, 200);

          const optedOutContact = yield* client.contacts.get({
            params: { ...params, contactId: eligible.id },
          });

          assert.isNotNull(optedOutContact.optedOutAt);

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: draft.id },
          });

          assert.strictEqual(report.unsubscribed, 1);

          const afterResponse = yield* Effect.promise(() =>
            fetch(unsubscribeUrl)
          );

          assert.strictEqual(afterResponse.status, 200);
          const afterHtml = yield* Effect.promise(() => afterResponse.text());
          assert.include(afterHtml, "You won’t get marketing email");
          assert.include(afterHtml, "/preferences?token=");
        })
    );

    test.effect(
      "still opts out a Contact on RFC 8058 One-Click unsubscribe after the Segment of a sent Segment-only Campaign is deleted",
      () =>
        Effect.gen(function* deletedSegmentOneClickOptsOut() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const worker = yield* QueueWorker;
          const outbox = yield* SmtpOutbox;
          const fetch = yield* AppFetch;

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol" },
          });

          const connection = yield* client.providerConnections.create({
            params,
            payload: SMTP_PAYLOAD,
          });

          yield* addReadySendingDomain(owner);

          const list = yield* client.lists.create({
            params,
            payload: { name: "All Contacts" },
          });

          const tag = yield* client.tags.create({
            params,
            payload: { name: "deleted-seg-tag" },
          });

          const recipient = yield* client.contacts.create({
            params,
            payload: { email: uniqueEmail(), listIds: [list.id] },
          });

          yield* client.contacts.addTag({
            params: { ...params, contactId: recipient.id, tagId: tag.id },
          });

          const segment = yield* client.segments.create({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [{ kind: "tag", operator: "has", tagId: tag.id }],
              },
              name: "Temporary Segment",
            },
          });

          const draft = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              excludedSegmentIds: [],
              from: { email: "news@acme.example", name: "Acme" },
              html: "<p>Segment-only drop</p>",
              listIds: [],
              providerConnectionId: connection.id,
              segmentIds: [segment.id],
              subject: "Deleted segment test",
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: draft.id },
          });

          const sentBefore = (yield* outbox.sent).length;
          yield* worker.deliverAll;

          const [delivered] = (yield* outbox.sent)
            .slice(sentBefore)
            .map((entry) => entry.email);

          assert.isDefined(delivered);

          yield* client.segments.remove({
            params: { ...params, segmentId: segment.id },
          });

          const unsubscribeUrl = `${APP_URL}${unsubscribePath(delivered)}`;

          const getResponse = yield* Effect.promise(() =>
            fetch(unsubscribeUrl)
          );

          assert.strictEqual(getResponse.status, 200);
          const getHtml = yield* Effect.promise(() => getResponse.text());
          assert.include(getHtml, "will stop sending marketing email to ");

          const oneClickResponse = yield* Effect.promise(() =>
            fetch(unsubscribeUrl, {
              body: "List-Unsubscribe=One-Click",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            })
          );

          assert.strictEqual(oneClickResponse.status, 200);

          const optedOutContact = yield* client.contacts.get({
            params: { ...params, contactId: recipient.id },
          });

          assert.isNotNull(optedOutContact.optedOutAt);

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: draft.id },
          });

          assert.strictEqual(report.unsubscribed, 1);
        })
    );

    test.effect(
      "opts out a Contact on a List+Segment Campaign via web form and RFC 8058 One-Click when they are already unsubscribed from the targeted List",
      () =>
        Effect.gen(function* listAndSegmentUnsubscribeOptsOut() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const worker = yield* QueueWorker;
          const outbox = yield* SmtpOutbox;
          const fetch = yield* AppFetch;

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol" },
          });

          const connection = yield* client.providerConnections.create({
            params,
            payload: SMTP_PAYLOAD,
          });

          yield* addReadySendingDomain(owner);

          const targetedList = yield* client.lists.create({
            params,
            payload: { name: "Targeted List" },
          });

          const otherList = yield* client.lists.create({
            params,
            payload: { name: "Other Active List" },
          });

          const vipTag = yield* client.tags.create({
            params,
            payload: { name: "vip-list-seg" },
          });

          const webContact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              listIds: [targetedList.id, otherList.id],
            },
          });

          const oneClickContact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              listIds: [targetedList.id, otherList.id],
            },
          });

          yield* client.contacts.addTag({
            params: { ...params, contactId: webContact.id, tagId: vipTag.id },
          });
          yield* client.contacts.addTag({
            params: {
              ...params,
              contactId: oneClickContact.id,
              tagId: vipTag.id,
            },
          });

          yield* client.contacts.unsubscribe({
            params: {
              ...params,
              contactId: webContact.id,
              listId: targetedList.id,
            },
          });
          yield* client.contacts.unsubscribe({
            params: {
              ...params,
              contactId: oneClickContact.id,
              listId: targetedList.id,
            },
          });

          const vipSegment = yield* client.segments.create({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [{ kind: "tag", operator: "has", tagId: vipTag.id }],
              },
              name: "VIP List+Segment",
            },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              excludedSegmentIds: [],
              from: { email: "news@acme.example", name: "Acme" },
              html: "<p>List and Segment drop</p>",
              listIds: [targetedList.id],
              providerConnectionId: connection.id,
              segmentIds: [vipSegment.id],
              subject: "List+Segment drop",
            },
          });

          const sentBefore = (yield* outbox.sent).length;

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* worker.deliverAll;

          const delivered = (yield* outbox.sent)
            .slice(sentBefore)
            .map((entry) => entry.email);

          const webEmail = delivered.find(
            (email) => email.to === webContact.email
          );

          const oneClickEmail = delivered.find(
            (email) => email.to === oneClickContact.email
          );

          assert.isDefined(webEmail);
          assert.isDefined(oneClickEmail);

          const webUnsubUrl = `${APP_URL}${unsubscribePath(webEmail ?? assert.fail())}`;

          const oneClickUnsubUrl = `${APP_URL}${unsubscribePath(oneClickEmail ?? assert.fail())}`;

          const webGet = yield* Effect.promise(() => fetch(webUnsubUrl));
          assert.strictEqual(webGet.status, 200);
          const webHtml = yield* Effect.promise(() => webGet.text());
          assert.include(webHtml, "will stop sending marketing email to");

          const webPost = yield* Effect.promise(() =>
            fetch(webUnsubUrl, {
              body: "from=page",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
              redirect: "manual",
            })
          );

          assert.strictEqual(webPost.status, 303);

          const oneClickPost = yield* Effect.promise(() =>
            fetch(oneClickUnsubUrl, {
              body: "List-Unsubscribe=One-Click",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            })
          );

          assert.strictEqual(oneClickPost.status, 200);

          const webAfter = yield* client.contacts.get({
            params: { ...params, contactId: webContact.id },
          });

          const oneClickAfter = yield* client.contacts.get({
            params: { ...params, contactId: oneClickContact.id },
          });

          assert.isNotNull(webAfter.optedOutAt);
          assert.isNotNull(oneClickAfter.optedOutAt);

          const followUpCount = yield* client.campaigns.countRecipients({
            params,
            query: { segmentIds: [vipSegment.id] },
          });

          assert.strictEqual(followUpCount.recipients, 0);
        })
    );

    test.effect(
      "opts out both subscribed and pending Contacts on a List+Segment Campaign across GET confirmation, web form, redirect, and RFC 8058 One-Click",
      () =>
        Effect.gen(function* listAndSegmentRedirectAndPending() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const worker = yield* QueueWorker;
          const outbox = yield* SmtpOutbox;
          const fetch = yield* AppFetch;

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol" },
          });

          const connection = yield* client.providerConnections.create({
            params,
            payload: SMTP_PAYLOAD,
          });

          yield* addReadySendingDomain(owner);

          const targetedList = yield* client.lists.create({
            params,
            payload: { name: "Targeted Active List" },
          });

          const pendingDoiList = yield* client.lists.create({
            params,
            payload: { doubleOptIn: true, name: "Targeted Pending List" },
          });

          const otherList = yield* client.lists.create({
            params,
            payload: { name: "Untargeted Active List" },
          });

          const vipTag = yield* client.tags.create({
            params,
            payload: { name: "vip-redirect-pending" },
          });

          const subscribedContact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              listIds: [targetedList.id, otherList.id],
            },
          });

          const oneClickSubscribedContact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              listIds: [targetedList.id, otherList.id],
            },
          });

          const pendingContact = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              listIds: [pendingDoiList.id, otherList.id],
            },
          });

          yield* client.contacts.addTag({
            params: {
              ...params,
              contactId: subscribedContact.id,
              tagId: vipTag.id,
            },
          });
          yield* client.contacts.addTag({
            params: {
              ...params,
              contactId: oneClickSubscribedContact.id,
              tagId: vipTag.id,
            },
          });
          yield* client.contacts.addTag({
            params: {
              ...params,
              contactId: pendingContact.id,
              tagId: vipTag.id,
            },
          });

          const vipSegment = yield* client.segments.create({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [{ kind: "tag", operator: "has", tagId: vipTag.id }],
              },
              name: "VIP Redirect Pending",
            },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              excludedSegmentIds: [],
              from: { email: "news@acme.example", name: "Acme" },
              html: "<p>List and Segment redirect check</p>",
              listIds: [targetedList.id, pendingDoiList.id],
              providerConnectionId: connection.id,
              segmentIds: [vipSegment.id],
              subject: "List+Segment redirect check",
            },
          });

          const sentBefore = (yield* outbox.sent).length;

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* worker.deliverAll;

          const delivered = (yield* outbox.sent)
            .slice(sentBefore)
            .map((entry) => entry.email)
            .filter((email) => email.subject === "List+Segment redirect check");

          const subscribedEmail = delivered.find(
            (email) => email.to === subscribedContact.email
          );

          const oneClickSubscribedEmail = delivered.find(
            (email) => email.to === oneClickSubscribedContact.email
          );

          const pendingEmail = delivered.find(
            (email) => email.to === pendingContact.email
          );

          assert.isDefined(subscribedEmail);
          assert.isDefined(oneClickSubscribedEmail);
          assert.isDefined(pendingEmail);

          const subscribedUnsubUrl = `${APP_URL}${unsubscribePath(subscribedEmail ?? assert.fail())}`;

          const oneClickSubscribedUnsubUrl = `${APP_URL}${unsubscribePath(oneClickSubscribedEmail ?? assert.fail())}`;

          const pendingUnsubUrl = `${APP_URL}${unsubscribePath(pendingEmail ?? assert.fail())}`;

          const subscribedGet = yield* Effect.promise(() =>
            fetch(subscribedUnsubUrl)
          );

          assert.strictEqual(subscribedGet.status, 200);

          const subscribedGetHtml = yield* Effect.promise(() =>
            subscribedGet.text()
          );

          assert.include(
            subscribedGetHtml,
            "will stop sending marketing email to"
          );
          assert.notInclude(
            subscribedGetHtml,
            "Unsubscribe from Targeted Active List?"
          );

          const firstPost = yield* Effect.promise(() =>
            fetch(subscribedUnsubUrl, {
              body: "from=page",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
              redirect: "manual",
            })
          );

          assert.strictEqual(firstPost.status, 303);

          const afterRedirect = yield* Effect.promise(() =>
            fetch(subscribedUnsubUrl)
          );

          assert.strictEqual(afterRedirect.status, 200);
          const afterHtml = yield* Effect.promise(() => afterRedirect.text());
          assert.include(afterHtml, "You won’t get marketing email from");
          assert.notInclude(afterHtml, "You’re unsubscribed");

          const retryPost = yield* Effect.promise(() =>
            fetch(subscribedUnsubUrl, {
              body: "List-Unsubscribe=One-Click",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            })
          );

          assert.strictEqual(retryPost.status, 200);

          const oneClickPost = yield* Effect.promise(() =>
            fetch(oneClickSubscribedUnsubUrl, {
              body: "List-Unsubscribe=One-Click",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            })
          );

          assert.strictEqual(oneClickPost.status, 200);

          const subscribedAfter = yield* client.contacts.get({
            params: { ...params, contactId: subscribedContact.id },
          });

          const oneClickSubscribedAfter = yield* client.contacts.get({
            params: { ...params, contactId: oneClickSubscribedContact.id },
          });

          assert.isNotNull(subscribedAfter.optedOutAt);
          assert.isNotNull(oneClickSubscribedAfter.optedOutAt);

          const pendingGet = yield* Effect.promise(() =>
            fetch(pendingUnsubUrl)
          );

          assert.strictEqual(pendingGet.status, 200);
          const pendingHtml = yield* Effect.promise(() => pendingGet.text());
          assert.include(pendingHtml, "will stop sending marketing email to");

          const pendingPost = yield* Effect.promise(() =>
            fetch(pendingUnsubUrl, {
              body: "from=page",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
              redirect: "manual",
            })
          );

          assert.strictEqual(pendingPost.status, 303);

          const pendingAfter = yield* client.contacts.get({
            params: { ...params, contactId: pendingContact.id },
          });

          assert.isNotNull(pendingAfter.optedOutAt);

          const followUpSegmentCount = yield* client.campaigns.countRecipients({
            params,
            query: { segmentIds: [vipSegment.id] },
          });

          const followUpHybridCount = yield* client.campaigns.countRecipients({
            params,
            query: { listIds: [targetedList.id], segmentIds: [vipSegment.id] },
          });

          assert.strictEqual(followUpSegmentCount.recipients, 0);
          assert.strictEqual(followUpHybridCount.recipients, 0);

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.unsubscribed, 3);
        })
    );

    test.effect(
      "allows re-unsubscribing from a Segment-only Campaign after lifting Opt-out via /preferences",
      () =>
        Effect.gen(function* segmentOnlyReunsubscribeAfterPreferences() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const worker = yield* QueueWorker;
          const outbox = yield* SmtpOutbox;
          const fetch = yield* AppFetch;

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol" },
          });

          const connection = yield* client.providerConnections.create({
            params,
            payload: SMTP_PAYLOAD,
          });

          yield* addReadySendingDomain(owner);

          const newsletter = yield* client.lists.create({
            params,
            payload: { name: "Newsletter" },
          });

          const vipTag = yield* client.tags.create({
            params,
            payload: { name: "vip-reunsubscribe" },
          });

          const contact = yield* client.contacts.create({
            params,
            payload: { email: uniqueEmail(), listIds: [newsletter.id] },
          });

          yield* client.contacts.addTag({
            params: { ...params, contactId: contact.id, tagId: vipTag.id },
          });

          const vipSegment = yield* client.segments.create({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [{ kind: "tag", operator: "has", tagId: vipTag.id }],
              },
              name: "VIP Re-unsubscribe",
            },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              excludedSegmentIds: [],
              from: { email: "news@acme.example", name: "Acme" },
              html: "<p>Segment-only drop</p>",
              providerConnectionId: connection.id,
              segmentIds: [vipSegment.id],
              subject: "Segment-only re-unsubscribe",
            },
          });

          const sentBefore = (yield* outbox.sent).length;

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* worker.deliverAll;

          const delivered = (yield* outbox.sent)
            .slice(sentBefore)
            .map((entry) => entry.email);

          const email = delivered.find((entry) => entry.to === contact.email);

          assert.isDefined(email);

          const unsubscribeUrl = `${APP_URL}${unsubscribePath(email ?? assert.fail())}`;

          const firstUnsub = yield* Effect.promise(() =>
            fetch(unsubscribeUrl, {
              body: "List-Unsubscribe=One-Click",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            })
          );

          assert.strictEqual(firstUnsub.status, 200);

          const optedOut = yield* client.contacts.get({
            params: { ...params, contactId: contact.id },
          });

          assert.isNotNull(optedOut.optedOutAt);

          const stoppedPage = yield* Effect.promise(() =>
            fetch(unsubscribeUrl)
          );

          assert.strictEqual(stoppedPage.status, 200);
          const stoppedHtml = yield* Effect.promise(() => stoppedPage.text());

          const preferencesHref =
            stoppedHtml.match(PREFERENCES_PATH)?.groups?.path;

          assert.isDefined(preferencesHref);

          const subscribePath = (preferencesHref ?? assert.fail()).replace(
            "/preferences?",
            "/preferences/subscribe?"
          );

          const resubscribe = yield* Effect.promise(() =>
            fetch(`${APP_URL}${subscribePath}`, {
              body: `list=${encodeURIComponent(newsletter.id)}`,
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
              redirect: "manual",
            })
          );

          assert.strictEqual(resubscribe.status, 303);

          const lifted = yield* client.contacts.get({
            params: { ...params, contactId: contact.id },
          });

          assert.isNull(lifted.optedOutAt);

          const secondGet = yield* Effect.promise(() => fetch(unsubscribeUrl));

          assert.strictEqual(secondGet.status, 200);
          const secondHtml = yield* Effect.promise(() => secondGet.text());

          assert.include(secondHtml, "will stop sending marketing email to");

          const secondUnsub = yield* Effect.promise(() =>
            fetch(unsubscribeUrl, {
              body: "List-Unsubscribe=One-Click",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            })
          );

          assert.strictEqual(secondUnsub.status, 200);

          const optedOutAgain = yield* client.contacts.get({
            params: { ...params, contactId: contact.id },
          });

          assert.isNotNull(optedOutAgain.optedOutAt);
        })
    );

    test.effect(
      "refuses deleting a List referenced by a Segment (409 ListInUse) and a Segment referenced by an active Campaign (409 SegmentInUse), while cascading draft/past links and Organization deletion",
      () =>
        Effect.gen(function* listAndSegmentInUseGuards() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const worker = yield* QueueWorker;

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol" },
          });

          const connection = yield* client.providerConnections.create({
            params,
            payload: SMTP_PAYLOAD,
          });

          yield* addReadySendingDomain(owner, "acme.example");

          const list = yield* client.lists.create({
            params,
            payload: { name: "Weekly Roast" },
          });

          yield* client.contacts.create({
            params,
            payload: { email: uniqueEmail(), listIds: [list.id] },
          });

          const segment = yield* client.segments.create({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [
                  {
                    kind: "group",
                    match: "any",
                    rules: [
                      {
                        kind: "list_subscription",
                        listId: list.id,
                        operator: "subscribed",
                      },
                    ],
                  },
                ],
              },
              name: "Roast subscribers",
            },
          });

          const listBlocked = yield* client.lists
            .remove({ params: { ...params, listId: list.id } })
            .pipe(Effect.flip);

          assert.strictEqual(listBlocked._tag, "ListInUse");
          assert.deepStrictEqual(
            listBlocked._tag === "ListInUse" ? listBlocked.campaigns : [],
            []
          );
          assert.deepStrictEqual(
            listBlocked._tag === "ListInUse"
              ? listBlocked.segments.map((s) => ({ id: s.id, name: s.name }))
              : [],
            [{ id: segment.id, name: "Roast subscribers" }]
          );

          const draft = yield* client.campaigns.create({
            params,
            payload: {
              from: { email: "news@acme.example", name: "Acme" },
              html: "<p>Scheduled segment</p>",
              providerConnectionId: connection.id,
              segmentIds: [segment.id],
              subject: "December wholesale restock",
            },
          });

          yield* client.campaigns.schedule({
            params: { ...params, campaignId: draft.id },
            payload: { localDateTime: "2099-12-01T09:00", timeZone: "UTC" },
          });

          const segBlockedScheduled = yield* client.segments
            .remove({ params: { ...params, segmentId: segment.id } })
            .pipe(Effect.flip);

          assert.strictEqual(segBlockedScheduled._tag, "SegmentInUse");
          assert.deepStrictEqual(
            segBlockedScheduled._tag === "SegmentInUse"
              ? segBlockedScheduled.campaigns.map((c) => ({
                  id: c.id,
                  status: c.status,
                  subject: c.subject,
                }))
              : [],
            [
              {
                id: draft.id,
                status: "scheduled",
                subject: "December wholesale restock",
              },
            ]
          );
          yield* client.campaigns.cancelSchedule({
            params: { ...params, campaignId: draft.id },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: draft.id },
          });

          const segBlockedSending = yield* client.segments
            .remove({ params: { ...params, segmentId: segment.id } })
            .pipe(Effect.flip);

          assert.strictEqual(segBlockedSending._tag, "SegmentInUse");

          yield* client.campaigns.pause({
            params: { ...params, campaignId: draft.id },
          });

          const segBlockedPaused = yield* client.segments
            .remove({ params: { ...params, segmentId: segment.id } })
            .pipe(Effect.flip);

          assert.strictEqual(segBlockedPaused._tag, "SegmentInUse");
          yield* client.campaigns.cancel({
            params: { ...params, campaignId: draft.id },
          });

          const draftOnly = yield* client.campaigns.create({
            params,
            payload: {
              from: { email: "news@acme.example", name: "Acme" },
              html: "<p>Draft</p>",
              providerConnectionId: connection.id,
              segmentIds: [segment.id],
              subject: "Draft using segment",
            },
          });

          yield* client.segments.remove({
            params: { ...params, segmentId: segment.id },
          });

          const afterDelete = yield* client.campaigns.get({
            params: { ...params, campaignId: draftOnly.id },
          });

          assert.deepStrictEqual(afterDelete.segmentIds, []);
          yield* client.lists.remove({
            params: { ...params, listId: list.id },
          });

          const segForOrgDelete = yield* client.segments.create({
            params,
            payload: {
              definition: {
                match: "all",
                rules: [{ kind: "opted_out", operator: "eq", value: false }],
              },
              name: "Cascade check",
            },
          });

          yield* client.campaigns.create({
            params,
            payload: {
              from: { email: "news@acme.example", name: "Acme" },
              html: "<p>Cascade</p>",
              providerConnectionId: connection.id,
              segmentIds: [segForOrgDelete.id],
              subject: "Cascade campaign",
            },
          });

          yield* client.organizations.delete({
            params,
          });
          yield* worker.deliverAll;
        })
    );
  }
);
