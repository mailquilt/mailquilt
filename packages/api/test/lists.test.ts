import { assert, layer } from "@effect/vitest";
import { QueueInbox } from "@repo/core/testing";
import { ContactIdSchema, ListIdSchema } from "@repo/domain";
import { Array as Arr, Effect } from "effect";
import { SqlClient } from "effect/sql";

import { ownOrganization } from "./accounts.ts";
import { sendCampaign, startCampaign } from "./campaign-emails.ts";
import { APP_URL, AppFetch, QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const LIST_ID = /^lst_[0-7][0-9a-hjkmnp-tv-z]{25}$/u;

const NO_SUCH_LIST = ListIdSchema.make("lst_00000000000000000000000000");

const NO_SUCH_CONTACT = ContactIdSchema.make("cnt_00000000000000000000000000");

const nonEmpty = <Item>(items: readonly Item[]) =>
  Arr.isReadonlyArrayNonEmpty(items)
    ? items
    : assert.fail("Expected at least one item");

const NO_SUBSCRIPTIONS = { pending: 0, subscribed: 0, unsubscribed: 0 };

layer(TestApp, { timeout: "2 minutes" })("Lists", (test) => {
  test.effect("creates Lists and lists them oldest first", () =>
    Effect.gen(function* createAndList() {
      const { client, params } = yield* ownOrganization;

      const news = yield* client.lists.create({
        params,
        payload: { name: "Weekly news" },
      });

      const offers = yield* client.lists.create({
        params,
        payload: { name: "Offers" },
      });

      assert.match(news.id, LIST_ID);
      assert.strictEqual(news.name, "Weekly news");
      assert.isNull(news.signupFormUrl);
      assert.deepStrictEqual({ ...news.subscriptions }, NO_SUBSCRIPTIONS);
      assert.deepStrictEqual(yield* client.lists.list({ params }), [
        news,
        offers,
      ]);
      assert.deepStrictEqual(
        yield* client.lists.get({ params: { ...params, listId: news.id } }),
        news
      );
    })
  );

  test.effect("answers a List ID it doesn't have with ListNotFound", () =>
    Effect.gen(function* missingList() {
      const { client, params } = yield* ownOrganization;

      const error = yield* client.lists
        .get({ params: { ...params, listId: NO_SUCH_LIST } })
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "ListNotFound");
    })
  );

  test.effect(
    "adds Contacts to a List as subscribed, leaving existing Subscriptions as they are",
    () =>
      Effect.gen(function* addContacts() {
        const { client, params } = yield* ownOrganization;

        const news = yield* client.lists.create({
          params,
          payload: { name: "Weekly news" },
        });

        const listParams = { ...params, listId: news.id };

        const contacts = yield* Effect.forEach(
          ["ada", "grace", "alan", "hedy"],
          (name) =>
            client.contacts.create({
              params,
              payload: { email: `${name}@example.com` },
            })
        );

        const ids = contacts.map((contact) => contact.id);
        const sql = yield* SqlClient.SqlClient;

        yield* client.lists.addContacts({
          params: listParams,
          payload: { contactIds: nonEmpty(ids.slice(0, 3)) },
        });
        yield* sql`update subscriptions set status = 'pending' where contact_id = ${ids[1] ?? ""}`;
        yield* sql`update subscriptions set status = 'unsubscribed' where contact_id = ${ids[2] ?? ""}`;

        const result = yield* client.lists.addContacts({
          params: listParams,
          payload: { contactIds: nonEmpty(ids) },
        });

        assert.deepStrictEqual(
          { ...result },
          {
            added: 1,
            alreadySubscribed: 1,
            leftPending: 1,
            leftUnsubscribed: 1,
          }
        );
        assert.deepStrictEqual(
          {
            ...(yield* client.lists.get({ params: listParams })).subscriptions,
          },
          { pending: 1, subscribed: 2, unsubscribed: 1 }
        );
      })
  );

  test.effect("adds nobody when a Contact or the List doesn't exist", () =>
    Effect.gen(function* missingParts() {
      const { client, params } = yield* ownOrganization;

      const news = yield* client.lists.create({
        params,
        payload: { name: "Weekly news" },
      });

      const contact = yield* client.contacts.create({
        params,
        payload: { email: "ada@example.com" },
      });

      const noContact = yield* client.lists
        .addContacts({
          params: { ...params, listId: news.id },
          payload: { contactIds: [contact.id, NO_SUCH_CONTACT] },
        })
        .pipe(Effect.flip);

      const noList = yield* client.lists
        .addContacts({
          params: { ...params, listId: NO_SUCH_LIST },
          payload: { contactIds: [contact.id] },
        })
        .pipe(Effect.flip);

      assert.strictEqual(noContact._tag, "ContactNotFound");
      assert.strictEqual(noList._tag, "ListNotFound");
      assert.deepStrictEqual(
        {
          ...(yield* client.lists.get({
            params: { ...params, listId: news.id },
          })).subscriptions,
        },
        NO_SUBSCRIPTIONS
      );
    })
  );

  test.effect(
    "returns signupFormUrl on GET /lists and GET /lists/:listId only when the signup form is enabled",
    () =>
      Effect.gen(function* signupFormUrlOnLists() {
        const { client, params } = yield* ownOrganization;

        const news = yield* client.lists.create({
          params,
          payload: { name: "Weekly news" },
        });

        const listParams = { ...params, listId: news.id };

        assert.isNull(news.signupFormUrl);

        yield* client.lists.updateSignupForm({
          params: listParams,
          payload: { enabled: true, slug: "weekly-news-live" },
        });

        const expectedUrl = `${APP_URL}/subscribe/weekly-news-live`;
        const fetched = yield* client.lists.get({ params: listParams });
        const all = yield* client.lists.list({ params });

        assert.strictEqual(fetched.signupFormUrl, expectedUrl);
        assert.strictEqual(all[0]?.signupFormUrl, expectedUrl);

        const renamed = yield* client.lists.update({
          params: listParams,
          payload: { doubleOptIn: news.doubleOptIn, name: "Weekly digest" },
        });

        assert.strictEqual(renamed.name, "Weekly digest");
        assert.strictEqual(renamed.signupFormUrl, expectedUrl);

        const toggledDoubleOptIn = yield* client.lists.update({
          params: listParams,
          payload: { doubleOptIn: !news.doubleOptIn },
        });

        assert.strictEqual(toggledDoubleOptIn.name, "Weekly digest");
        assert.strictEqual(toggledDoubleOptIn.doubleOptIn, !news.doubleOptIn);

        const topicSaved = yield* client.lists.update({
          params: listParams,
          payload: {
            publicTopicDescription: "Weekly product updates",
            publicTopicEnabled: true,
          },
        });

        assert.strictEqual(topicSaved.name, "Weekly digest");
        assert.strictEqual(topicSaved.doubleOptIn, !news.doubleOptIn);
        assert.strictEqual(topicSaved.publicTopicEnabled, true);
        assert.strictEqual(
          topicSaved.publicTopicDescription,
          "Weekly product updates"
        );

        const renamedPartial = yield* client.lists.update({
          params: listParams,
          payload: { name: "Weekly digest v2" },
        });

        assert.strictEqual(renamedPartial.name, "Weekly digest v2");
        assert.strictEqual(renamedPartial.doubleOptIn, !news.doubleOptIn);
        assert.strictEqual(renamedPartial.publicTopicEnabled, true);
        assert.strictEqual(
          renamedPartial.publicTopicDescription,
          "Weekly product updates"
        );

        const emptyError = yield* client.lists
          .update({
            params: listParams,
            payload: {},
          })
          .pipe(Effect.flip);

        assert.strictEqual(emptyError._tag, "SchemaError");

        const emptyConfirmationError = yield* client.lists
          .update({
            params: listParams,
            payload: { confirmationEmail: {} },
          })
          .pipe(Effect.flip);

        assert.strictEqual(emptyConfirmationError._tag, "SchemaError");

        yield* client.lists.updateSignupForm({
          params: listParams,
          payload: { enabled: false, slug: "weekly-news-live" },
        });

        assert.isNull(
          (yield* client.lists.get({ params: listParams })).signupFormUrl
        );
      })
  );

  test.effect(
    "refuses deleting a List with 409 ListInUse when referenced by a scheduled, sending, or paused Campaign",
    () =>
      Effect.gen(function* listInUseByActiveCampaigns() {
        const owner = yield* ownOrganization;
        const { client, params } = owner;

        const targetList = yield* client.lists.create({
          params,
          payload: { name: "Active subscribers" },
        });

        const excludedList = yield* client.lists.create({
          params,
          payload: { name: "VIP exclusions" },
        });

        const sending = yield* startCampaign(owner, targetList.id, [
          "ada@example.com",
        ]);

        const blockedSending = yield* client.lists
          .remove({ params: { ...params, listId: targetList.id } })
          .pipe(Effect.flip);

        assert.strictEqual(blockedSending._tag, "ListInUse");
        assert.deepStrictEqual(
          blockedSending._tag === "ListInUse"
            ? blockedSending.campaigns.map((c) => ({
                id: c.id,
                status: c.status,
                subject: c.subject,
              }))
            : [],
          [
            {
              id: sending.campaignId,
              status: "sending",
              subject: sending.subject,
            },
          ]
        );

        yield* client.campaigns.pause({
          params: { ...params, campaignId: sending.campaignId },
        });

        const blockedPaused = yield* client.lists
          .remove({ params: { ...params, listId: targetList.id } })
          .pipe(Effect.flip);

        assert.strictEqual(blockedPaused._tag, "ListInUse");
        assert.strictEqual(
          blockedPaused._tag === "ListInUse"
            ? blockedPaused.campaigns[0]?.status
            : undefined,
          "paused"
        );

        yield* client.campaigns.cancel({
          params: { ...params, campaignId: sending.campaignId },
        });

        const [connection] = yield* client.providerConnections.list({ params });

        assert.isDefined(connection);
        yield* addReadySendingDomain(owner, "example.com");

        const scheduledDraft = yield* client.campaigns.create({
          params,
          payload: {
            excludedListIds: [excludedList.id],
            from: { email: "news@example.com", name: "News" },
            html: "<p>Scheduled</p>",
            listIds: [targetList.id],
            providerConnectionId: connection.id,
            subject: "Scheduled drop",
          },
        });

        yield* client.campaigns.schedule({
          params: { ...params, campaignId: scheduledDraft.id },
          payload: {
            localDateTime: "2099-01-15T09:00",
            timeZone: "UTC",
          },
        });

        const blockedScheduledTarget = yield* client.lists
          .remove({ params: { ...params, listId: targetList.id } })
          .pipe(Effect.flip);

        const blockedScheduledExcluded = yield* client.lists
          .remove({ params: { ...params, listId: excludedList.id } })
          .pipe(Effect.flip);

        assert.strictEqual(blockedScheduledTarget._tag, "ListInUse");
        assert.strictEqual(blockedScheduledExcluded._tag, "ListInUse");
        assert.deepStrictEqual(
          blockedScheduledTarget._tag === "ListInUse"
            ? blockedScheduledTarget.campaigns.map((c) => ({
                id: c.id,
                status: c.status,
                subject: c.subject,
              }))
            : [],
          [
            {
              id: scheduledDraft.id,
              status: "scheduled",
              subject: "Scheduled drop",
            },
          ]
        );
      })
  );

  test.effect(
    "deletes a List referenced only by draft, sent, or cancelled Campaigns, cascading subscriptions and signup form while keeping Contacts intact",
    () =>
      Effect.gen(function* deleteListCleanly() {
        const owner = yield* ownOrganization;
        const { client, params } = owner;

        const list = yield* client.lists.create({
          params,
          payload: { name: "Retiring newsletter" },
        });

        const listParams = { ...params, listId: list.id };

        yield* client.lists.updateSignupForm({
          params: listParams,
          payload: { enabled: true, slug: "retiring-list-slug" },
        });

        yield* sendCampaign(owner, list.id, ["ada@example.com"]);

        const cancelled = yield* startCampaign(owner, list.id, [
          "grace@example.com",
        ]);

        yield* client.campaigns.cancel({
          params: { ...params, campaignId: cancelled.campaignId },
        });
        yield* (yield* QueueWorker).deliverAll;

        const [connection] = yield* client.providerConnections.list({ params });

        assert.isDefined(connection);

        const draft = yield* client.campaigns.create({
          params,
          payload: {
            excludedListIds: [],
            from: { email: "news@example.com", name: "News" },
            html: "<p>Draft</p>",
            listIds: [list.id],
            providerConnectionId: connection.id,
            subject: "Unfinished draft",
          },
        });

        const missingError = yield* client.lists
          .remove({ params: { ...params, listId: NO_SUCH_LIST } })
          .pipe(Effect.flip);

        assert.strictEqual(missingError._tag, "ListNotFound");

        yield* client.lists.remove({ params: listParams });

        const afterGet = yield* client.lists
          .get({ params: listParams })
          .pipe(Effect.flip);

        assert.strictEqual(afterGet._tag, "ListNotFound");

        const remainingContacts = yield* client.contacts.list({
          params,
          query: {},
        });

        assert.strictEqual(remainingContacts.total, 2);
        assert.isTrue(
          remainingContacts.contacts.every(
            (contact) => contact.subscriptions.length === 0
          )
        );

        const fetchApp = yield* AppFetch;

        const signupResponse = yield* Effect.promise(() =>
          fetchApp(`${APP_URL}/subscribe/retiring-list-slug`)
        );

        assert.strictEqual(signupResponse.status, 404);

        const draftAfter = yield* client.campaigns.get({
          params: { ...params, campaignId: draft.id },
        });

        assert.deepStrictEqual([...draftAfter.listIds], []);

        const allCampaigns = yield* client.campaigns.list({
          params,
          query: {},
        });

        assert.strictEqual(allCampaigns.total, 3);
      })
  );

  test.effect(
    "resends a double opt-in confirmation only for pending Subscriptions",
    () =>
      Effect.gen(function* resendConfirmation() {
        const { client, params } = yield* ownOrganization;
        const inbox = yield* QueueInbox;

        const doubleOptInList = yield* client.lists.create({
          params,
          payload: { doubleOptIn: true, name: "Confirmed news" },
        });

        const singleOptInList = yield* client.lists.create({
          params,
          payload: { doubleOptIn: false, name: "Instant news" },
        });

        const pendingContact = yield* client.contacts.create({
          params,
          payload: {
            email: "pending@example.com",
            listIds: [doubleOptInList.id],
          },
        });

        const subscribedContact = yield* client.contacts.create({
          params,
          payload: {
            email: "subscribed@example.com",
            listIds: [singleOptInList.id],
          },
        });

        const notOnListContact = yield* client.contacts.create({
          params,
          payload: { email: "unlisted@example.com" },
        });

        yield* inbox.takeAll;

        yield* client.lists.resendConfirmation({
          params: {
            ...params,
            contactId: pendingContact.id,
            listId: doubleOptInList.id,
          },
        });

        const queued = yield* inbox.takeAll;
        assert.lengthOf(queued, 1);
        assert.strictEqual(queued[0]?._tag, "SendConfirmationEmail");

        if (queued[0]?._tag === "SendConfirmationEmail") {
          assert.strictEqual(queued[0].organizationId, params.organizationId);
          assert.strictEqual(queued[0].listId, doubleOptInList.id);
          assert.strictEqual(queued[0].contactId, pendingContact.id);
        }

        const alreadySubscribed = yield* client.lists
          .resendConfirmation({
            params: {
              ...params,
              contactId: subscribedContact.id,
              listId: singleOptInList.id,
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(alreadySubscribed._tag, "SubscriptionNotPending");

        const missingSubscription = yield* client.lists
          .resendConfirmation({
            params: {
              ...params,
              contactId: notOnListContact.id,
              listId: doubleOptInList.id,
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(missingSubscription._tag, "SubscriptionNotPending");

        const missingContact = yield* client.lists
          .resendConfirmation({
            params: {
              ...params,
              contactId: NO_SUCH_CONTACT,
              listId: doubleOptInList.id,
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(missingContact._tag, "ContactNotFound");

        const missingList = yield* client.lists
          .resendConfirmation({
            params: {
              ...params,
              contactId: pendingContact.id,
              listId: NO_SUCH_LIST,
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(missingList._tag, "ListNotFound");
      })
  );

  test.effect(
    "refuses to resend a confirmation email for a suspended Organization",
    () =>
      Effect.gen(function* refuseSuspendedResendConfirmation() {
        const { client, params } = yield* ownOrganization;
        const inbox = yield* QueueInbox;
        const sql = yield* SqlClient.SqlClient;

        const doubleOptInList = yield* client.lists.create({
          params,
          payload: { doubleOptIn: true, name: "Suspended news" },
        });

        const pendingContact = yield* client.contacts.create({
          params,
          payload: {
            email: "suspended-pending@example.com",
            listIds: [doubleOptInList.id],
          },
        });

        yield* inbox.takeAll;

        yield* sql`
          update organizations
          set suspended_at = now(),
              suspended_reason = 'Policy violation'
          where id = ${params.organizationId}
        `;

        const error = yield* client.lists
          .resendConfirmation({
            params: {
              ...params,
              contactId: pendingContact.id,
              listId: doubleOptInList.id,
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(error._tag, "OrganizationSuspended");
        assert.lengthOf(yield* inbox.takeAll, 0);
      })
  );
});
