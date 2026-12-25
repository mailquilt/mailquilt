import { assert, layer } from "@effect/vitest";
import {
  CONFIRMATION_TOKEN_LIFETIME_DAYS,
  SendDeferred,
  SignedTokens,
  signedTokensLayer,
} from "@repo/core";
import {
  QueueInbox,
  SesOutbox,
  SmtpOutbox,
  SystemMailerOutbox,
} from "@repo/core/testing";
import type { ListId } from "@repo/domain";
import {
  DEFAULT_CONFIRMATION_BODY,
  DEFAULT_CONFIRMATION_BUTTON_LABEL,
  DEFAULT_CONFIRMATION_SUBJECT,
  ListIdSchema,
  ProviderConnectionIdSchema,
  SendFailed,
} from "@repo/domain";
import {
  Clock,
  DateTime,
  Duration,
  Effect,
  Exit,
  Fiber,
  Option,
  Queue,
  Redacted,
} from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { ownOrganization } from "./accounts.ts";
import {
  assertPublicPageHeaders,
  open,
  post,
  sendCampaign,
  statusOn,
} from "./campaign-emails.ts";
import type { Owner } from "./campaign-emails.ts";
import {
  APP_URL,
  AppFetch,
  QueueWorker,
  TEST_ENCRYPTION_KEYS,
  TestApp,
} from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const NO_SUCH_LIST = ListIdSchema.make("lst_00000000000000000000000000");

const NO_SUCH_CONNECTION = ProviderConnectionIdSchema.make(
  "pcn_00000000000000000000000000"
);

const CONFIRM_LINK = /href="(?<url>[^"]+\/confirm\?token=[^"]+)"/u;

const PREFERENCES_PATH = /href="(?<path>\/preferences\?token=[^"]+)"/u;

const confirmPathOf = (email: { readonly html?: string }) => {
  const raw = (email.html?.match(CONFIRM_LINK)?.groups?.url ?? "").replaceAll(
    "&amp;",
    "&"
  );

  const parsed = new URL(raw);

  assert.strictEqual(parsed.origin, APP_URL);

  return `${parsed.pathname}${parsed.search}`;
};

const connectSmtp = (
  owner: Owner,
  name = "Postmark",
  fromEmail = "hello@acme.example"
) =>
  owner.client.providerConnections.create({
    params: owner.params,
    payload: {
      from: { email: fromEmail, name: "Acme" },
      name,
      smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
    },
  });

const connectSes = (owner: Owner, name = "Amazon SES") =>
  owner.client.providerConnections.create({
    params: owner.params,
    payload: {
      credentials: {
        accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
        secretAccessKey: Redacted.make("not a real secret"),
      },
      from: { email: "confirm@acme.example", name: "Acme SES" },
      name,
      provider: "ses",
      ses: { authMode: "access-key", region: "eu-west-1" },
    },
  });

const subscriptionOf = (owner: Owner, listId: ListId, email: string) =>
  Effect.gen(function* findSubscription() {
    const page = yield* owner.client.contacts.list({
      params: owner.params,
      query: { listId },
    });

    return page.contacts
      .find((contact) => contact.email === email)
      ?.subscriptions.find((subscription) => subscription.listId === listId);
  });

layer(TestApp, { timeout: "2 minutes" })("Double opt-in Lists", (test) => {
  test.effect(
    "configures double opt-in and editable confirmation email per List, keeping omitted fields on update",
    () =>
      Effect.gen(function* listSettings() {
        const owner = yield* ownOrganization;
        const { client, params } = owner;
        const connection = yield* connectSmtp(owner);

        const defaultList = yield* client.lists.create({
          params,
          payload: { name: "Plain list" },
        });

        assert.isFalse(defaultList.doubleOptIn);
        assert.deepStrictEqual(
          { ...defaultList.confirmationEmail },
          {
            body: DEFAULT_CONFIRMATION_BODY,
            buttonLabel: DEFAULT_CONFIRMATION_BUTTON_LABEL,
            providerConnectionId: null,
            subject: DEFAULT_CONFIRMATION_SUBJECT,
          }
        );

        const created = yield* client.lists.create({
          params,
          payload: {
            confirmationEmail: {
              body: "Tap below to join Weekly news.",
              buttonLabel: "Yes, subscribe me",
              providerConnectionId: connection.id,
              subject: "Please confirm Weekly news",
            },
            doubleOptIn: true,
            name: "Weekly news",
          },
        });

        assert.isTrue(created.doubleOptIn);
        assert.deepStrictEqual(
          { ...created.confirmationEmail },
          {
            body: "Tap below to join Weekly news.",
            buttonLabel: "Yes, subscribe me",
            providerConnectionId: connection.id,
            subject: "Please confirm Weekly news",
          }
        );

        const updated = yield* client.lists.update({
          params: { ...params, listId: created.id },
          payload: {
            confirmationEmail: {
              providerConnectionId: null,
              subject: "Confirm Weekly news",
            },
            doubleOptIn: true,
            name: "Weekly news (edited)",
          },
        });

        assert.strictEqual(updated.name, "Weekly news (edited)");
        assert.isTrue(updated.doubleOptIn);
        assert.deepStrictEqual(
          { ...updated.confirmationEmail },
          {
            body: "Tap below to join Weekly news.",
            buttonLabel: "Yes, subscribe me",
            providerConnectionId: null,
            subject: "Confirm Weekly news",
          }
        );

        const missingList = yield* client.lists
          .update({
            params: { ...params, listId: NO_SUCH_LIST },
            payload: { doubleOptIn: true, name: "Missing" },
          })
          .pipe(Effect.flip);

        const missingConnection = yield* client.lists
          .create({
            params,
            payload: {
              confirmationEmail: { providerConnectionId: NO_SUCH_CONNECTION },
              doubleOptIn: true,
              name: "Bad connection",
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(missingList._tag, "ListNotFound");
        assert.strictEqual(
          missingConnection._tag,
          "ProviderConnectionNotFound"
        );
      })
  );

  test.effect(
    "sends editable confirmation email through the Organization's Provider Connection (never System Mailer), confirms via signed link with consent source and time, and keeps pending Contacts out of Campaigns",
    () =>
      Effect.gen(function* fullDoubleOptInFlow() {
        const owner = yield* ownOrganization;
        const { client, params } = owner;

        yield* connectSmtp(owner, "Default SMTP", "hello@acme.example");
        yield* client.organizations.updatePostalAddress({
          params,
          payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
        });

        const list = yield* client.lists.create({
          params,
          payload: {
            confirmationEmail: {
              body: "Click the button to join our weekly dispatch.",
              buttonLabel: "Confirm my spot",
              subject: "Confirm your Weekly dispatch signup",
            },
            doubleOptIn: true,
            name: "Weekly dispatch",
          },
        });

        const systemMailerBefore = (yield* (yield* SystemMailerOutbox).sent)
          .length;

        const ada = yield* client.contacts.create({
          params,
          payload: { email: "ada@example.com", listIds: [list.id] },
        });

        assert.deepStrictEqual(
          ada.subscriptions.map(
            ({ consentSource, consentedAt, listId, status }) => ({
              consentSource,
              consentedAt,
              listId,
              status,
            })
          ),
          [
            {
              consentSource: null,
              consentedAt: null,
              listId: list.id,
              status: "pending",
            },
          ]
        );

        const countBefore = yield* client.campaigns.countRecipients({
          params,
          query: { excludedListIds: [], listIds: [list.id] },
        });

        assert.strictEqual(countBefore.recipients, 0);

        const connections = yield* client.providerConnections.list({ params });
        const smtpConnection = connections[0] ?? assert.fail();

        yield* addReadySendingDomain(owner);

        const draft = yield* client.campaigns.create({
          params,
          payload: {
            excludedListIds: [],
            from: { email: "news@acme.example", name: "Acme News" },
            html: "<p>Hello subscribers!</p>",
            listIds: [list.id],
            providerConnectionId: smtpConnection.id,
            subject: "Dispatch #1",
          },
        });

        const refused = yield* client.campaigns
          .send({ params: { ...params, campaignId: draft.id } })
          .pipe(Effect.flip);

        assert.strictEqual(refused._tag, "NoSubscribedContacts");

        const worker = yield* QueueWorker;

        yield* TestClock.withLive(worker.deliverAll);

        const systemMailerAfter = (yield* (yield* SystemMailerOutbox).sent)
          .length;

        assert.strictEqual(systemMailerAfter, systemMailerBefore);

        const smtpSent = yield* (yield* SmtpOutbox).sent;

        const confirmationEmail = smtpSent.find(
          (entry) =>
            entry.email.to === "ada@example.com" &&
            entry.email.subject === "Confirm your Weekly dispatch signup"
        );

        assert.isDefined(confirmationEmail);
        assert.strictEqual(
          confirmationEmail?.email.from.email,
          "hello@acme.example"
        );
        assert.include(
          confirmationEmail?.email.html ?? "",
          "Click the button to join our weekly dispatch."
        );
        assert.include(confirmationEmail?.email.html ?? "", "Confirm my spot");
        assert.include(confirmationEmail?.email.text ?? "", "Confirm my spot:");
        assert.include(
          confirmationEmail?.email.html ?? "",
          "14 Mill Lane, Bristol BS1 4XE"
        );

        const path = confirmPathOf(confirmationEmail?.email ?? {});

        assert.match(path, /^\/confirm\?token=1\.[\w-]+\.[\w-]+$/u);

        const fetch = yield* AppFetch;

        const openedResponse = yield* Effect.promise(() =>
          fetch(`${APP_URL}${path}`)
        );

        assert.strictEqual(openedResponse.status, 200);
        assertPublicPageHeaders(openedResponse.headers);

        const openedHtml = (yield* Effect.promise(() =>
          openedResponse.text()
        )).replaceAll("<wbr/>", "");

        assert.include(
          openedHtml,
          "Confirm your subscription to Weekly dispatch?"
        );
        assert.include(openedHtml, "ada@example.com");
        assert.notInclude(
          openedHtml,
          "You previously stopped all marketing email"
        );
        assert.strictEqual(
          yield* statusOn(owner, list.id, "ada@example.com"),
          "pending"
        );

        const confirmed = yield* post(path, "from=page");

        assert.strictEqual(confirmed.status, 303);
        assert.strictEqual(confirmed.location, path);

        const afterConfirm = yield* open(confirmed.location ?? "");

        assert.strictEqual(afterConfirm.status, 200);
        assert.include(
          afterConfirm.html,
          "You’re subscribed to Weekly dispatch"
        );
        assert.match(afterConfirm.html, PREFERENCES_PATH);

        const subscription = yield* subscriptionOf(
          owner,
          list.id,
          "ada@example.com"
        );

        assert.strictEqual(subscription?.status, "subscribed");
        assert.strictEqual(subscription?.consentSource, "double-opt-in");
        assert.isNotNull(subscription?.consentedAt);

        const firstConsentedAt = subscription?.consentedAt;

        const repeated = yield* post(path, "from=page");

        assert.strictEqual(repeated.status, 303);
        assert.deepStrictEqual(
          (yield* subscriptionOf(owner, list.id, "ada@example.com"))
            ?.consentedAt,
          firstConsentedAt
        );

        const countAfter = yield* client.campaigns.countRecipients({
          params,
          query: { excludedListIds: [], listIds: [list.id] },
        });

        assert.strictEqual(countAfter.recipients, 1);

        yield* client.campaigns.send({
          params: { ...params, campaignId: draft.id },
        });
        yield* TestClock.withLive(worker.deliverAll);

        const campaignEmails = (yield* (yield* SmtpOutbox).sent).filter(
          (entry) => entry.email.subject === "Dispatch #1"
        );

        assert.deepStrictEqual(
          campaignEmails.map((entry) => entry.email.to),
          ["ada@example.com"]
        );
      })
  );

  test.effect(
    "sends through the List's chosen Provider Connection (e.g. SES) and falls back to the Organization's remaining connection if deleted",
    () =>
      Effect.gen(function* chosenProviderConnection() {
        const owner = yield* ownOrganization;
        const { client, params } = owner;

        yield* connectSmtp(owner, "Default SMTP", "default@acme.example");
        const ses = yield* connectSes(owner, "Transactional SES");

        const list = yield* client.lists.create({
          params,
          payload: {
            confirmationEmail: {
              providerConnectionId: ses.id,
              subject: "Confirm via SES",
            },
            doubleOptIn: true,
            name: "Product updates",
          },
        });

        const grace = yield* client.contacts.create({
          params,
          payload: { email: "grace@example.com" },
        });

        const added = yield* client.lists.addContacts({
          params: { ...params, listId: list.id },
          payload: { contactIds: [grace.id] },
        });

        assert.deepStrictEqual(
          { ...added },
          {
            added: 1,
            alreadySubscribed: 0,
            leftPending: 0,
            leftUnsubscribed: 0,
          }
        );

        const addedAgain = yield* client.lists.addContacts({
          params: { ...params, listId: list.id },
          payload: { contactIds: [grace.id] },
        });

        assert.deepStrictEqual(
          { ...addedAgain },
          {
            added: 0,
            alreadySubscribed: 0,
            leftPending: 1,
            leftUnsubscribed: 0,
          }
        );

        const worker = yield* QueueWorker;

        yield* TestClock.withLive(worker.deliverAll);

        const sesEmails = (yield* (yield* SesOutbox).sent).filter(
          (entry) => entry.email.to === "grace@example.com"
        );

        assert.lengthOf(sesEmails, 1);
        assert.strictEqual(sesEmails[0]?.email.subject, "Confirm via SES");
        assert.strictEqual(
          sesEmails[0]?.email.from.email,
          "confirm@acme.example"
        );

        yield* client.providerConnections.delete({
          params: { ...params, providerConnectionId: ses.id },
        });

        const refreshed = yield* client.lists.get({
          params: { ...params, listId: list.id },
        });

        assert.isNull(refreshed.confirmationEmail.providerConnectionId);

        const alan = yield* client.contacts.create({
          params,
          payload: { email: "alan@example.com", listIds: [list.id] },
        });

        assert.strictEqual(alan.subscriptions[0]?.status, "pending");

        yield* TestClock.withLive(worker.deliverAll);

        const smtpFallback = (yield* (yield* SmtpOutbox).sent).filter(
          (entry) =>
            entry.email.to === "alan@example.com" &&
            entry.email.subject === "Confirm via SES"
        );

        assert.lengthOf(smtpFallback, 1);
        assert.strictEqual(
          smtpFallback[0]?.email.from.email,
          "default@acme.example"
        );
      })
  );

  test.effect(
    "refuses tampered, wrong-purpose, and expired confirmation links and never re-subscribes an unsubscribed Contact",
    () =>
      Effect.gen(function* tokenSecurityAndStates() {
        const owner = yield* ownOrganization;
        const { client, params } = owner;

        yield* connectSmtp(owner);

        const list = yield* client.lists.create({
          params,
          payload: { doubleOptIn: true, name: "Weekly news" },
        });

        const ada = yield* client.contacts.create({
          params,
          payload: { email: "ada@example.com", listIds: [list.id] },
        });

        const worker = yield* QueueWorker;

        yield* TestClock.withLive(worker.deliverAll);

        const confirmation = (yield* (yield* SmtpOutbox).sent).findLast(
          (entry) => entry.email.to === "ada@example.com"
        );

        const path = confirmPathOf(confirmation?.email ?? {});

        const tampered = `${path}x`;

        assert.strictEqual((yield* open(tampered)).status, 404);
        assert.strictEqual((yield* post(tampered, "from=page")).status, 404);
        assert.strictEqual(
          yield* statusOn(owner, list.id, "ada@example.com"),
          "pending"
        );

        const wrongPurpose = yield* Effect.gen(function* signWrongPurpose() {
          const tokens = yield* SignedTokens;

          return yield* tokens.sign(
            "preferences",
            [params.organizationId, list.id, ada.id].join(".")
          );
        }).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

        assert.strictEqual(
          (yield* open(`/confirm?token=${encodeURIComponent(wrongPurpose)}`))
            .status,
          404
        );

        assert.strictEqual((yield* open("/confirm")).status, 404);

        const expiredContact = yield* client.contacts.create({
          params,
          payload: { email: "expired@example.com", listIds: [list.id] },
        });

        const liveNow = yield* TestClock.withLive(DateTime.now);

        const sevenDaysAgo = DateTime.subtract(liveNow, {
          days: CONFIRMATION_TOKEN_LIFETIME_DAYS,
        });

        yield* Effect.gen(function* deliverWithExpiredClock() {
          yield* TestClock.setTime(DateTime.toEpochMillis(sevenDaysAgo));
          yield* worker.deliverAll;
        }).pipe(Effect.provide(TestClock.layer()));

        const expiredEmail = (yield* (yield* SmtpOutbox).sent).find(
          (entry) => entry.email.to === expiredContact.email
        );

        const expiredPath = confirmPathOf(expiredEmail?.email ?? {});

        const expiredOpen = yield* open(expiredPath);
        const expiredPost = yield* post(expiredPath, "from=page");

        assert.strictEqual(expiredOpen.status, 404);
        assert.include(expiredOpen.html, "This confirmation link doesn’t work");
        assert.strictEqual(expiredPost.status, 404);
        assert.strictEqual(
          yield* statusOn(owner, list.id, expiredContact.email),
          "pending"
        );

        const otherList = yield* client.lists.create({
          params,
          payload: { name: "Single opt-in" },
        });

        const grace = yield* client.contacts.create({
          params,
          payload: {
            email: "grace@example.com",
            listIds: [list.id, otherList.id],
          },
        });

        yield* TestClock.withLive(worker.deliverAll);

        const graceEmail = (yield* (yield* SmtpOutbox).sent).find(
          (entry) =>
            entry.email.to === "grace@example.com" &&
            entry.email.subject === DEFAULT_CONFIRMATION_SUBJECT
        );

        const gracePath = confirmPathOf(graceEmail?.email ?? {});

        const prefsToken = yield* Effect.gen(function* signPrefs() {
          const tokens = yield* SignedTokens;

          return yield* tokens.sign(
            "preferences",
            [params.organizationId, grace.id].join(".")
          );
        }).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

        const unsubViaPrefs = yield* post(
          `/preferences/unsubscribe?token=${encodeURIComponent(prefsToken)}`,
          `list=${encodeURIComponent(list.id)}`
        );

        assert.strictEqual(unsubViaPrefs.status, 303);

        assert.strictEqual(
          yield* statusOn(owner, list.id, "grace@example.com"),
          "unsubscribed"
        );

        const confirmAfterUnsub = yield* post(gracePath, "from=page");

        assert.strictEqual(confirmAfterUnsub.status, 303);
        assert.strictEqual(confirmAfterUnsub.location, gracePath);

        assert.strictEqual(
          yield* statusOn(owner, list.id, "grace@example.com"),
          "unsubscribed"
        );

        const graceAfterConfirm = yield* open(gracePath);

        assert.strictEqual(graceAfterConfirm.status, 200);
        assert.include(
          graceAfterConfirm.html,
          "You unsubscribed from Weekly news"
        );
      })
  );

  test.effect(
    "skips sending confirmation emails to Suppressed or opted-out Contacts, and retries a deferred send",
    () =>
      Effect.gen(function* skipsAndRetries() {
        const owner = yield* ownOrganization;
        const { client, params } = owner;

        yield* connectSmtp(owner);

        const list = yield* client.lists.create({
          params,
          payload: { doubleOptIn: true, name: "Weekly news" },
        });

        yield* client.suppressions.add({
          params,
          payload: { emails: ["suppressed@example.com"] },
        });

        yield* client.contacts.create({
          params,
          payload: { email: "suppressed@example.com", listIds: [list.id] },
        });

        const worker = yield* QueueWorker;

        yield* worker.deliverAll;

        const smtp = yield* SmtpOutbox;

        assert.isUndefined(
          (yield* smtp.sent).find(
            (entry) => entry.email.to === "suppressed@example.com"
          )
        );

        const single = yield* client.lists.create({
          params,
          payload: { name: "Initial list" },
        });

        const [optedOutEmail] = yield* sendCampaign(owner, single.id, [
          "optedout@example.com",
        ]);

        assert.isDefined(optedOutEmail);

        const optedOutContact = (yield* client.contacts.list({
          params,
          query: { listId: single.id },
        })).contacts.find(
          (contact) => contact.email === "optedout@example.com"
        );

        const prefsToken = yield* Effect.gen(function* signPrefs() {
          const tokens = yield* SignedTokens;

          return yield* tokens.sign(
            "preferences",
            [params.organizationId, optedOutContact?.id ?? ""].join(".")
          );
        }).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

        const optedOutAll = yield* post(
          `/preferences/all?token=${encodeURIComponent(prefsToken)}`,
          ""
        );

        assert.strictEqual(optedOutAll.status, 303);

        yield* client.lists.addContacts({
          params: { ...params, listId: list.id },
          payload: { contactIds: [optedOutContact?.id ?? assert.fail()] },
        });

        yield* worker.deliverAll;

        assert.isUndefined(
          (yield* smtp.sent).find(
            (entry) =>
              entry.email.to === "optedout@example.com" &&
              entry.email.subject === DEFAULT_CONFIRMATION_SUBJECT
          )
        );

        yield* smtp.failNextSend(
          new SendDeferred({
            everyEmail: false,
            failed: new SendFailed({
              detail: "421 Try again later",
              reason: "rejected",
            }),
          })
        );

        yield* client.contacts.create({
          params,
          payload: { email: "retry@example.com", listIds: [list.id] },
        });

        const [message] = yield* (yield* QueueInbox).takeAll;

        assert.isDefined(message);

        const deferred = yield* TestClock.withLive(
          worker.deliver(message ?? assert.fail(), 1)
        ).pipe(Effect.flip);

        assert.strictEqual(deferred._tag, "BatchDeferred");

        yield* TestClock.withLive(worker.deliver(message ?? assert.fail(), 2));

        assert.isDefined(
          (yield* smtp.sent).find(
            (entry) => entry.email.to === "retry@example.com"
          )
        );
      })
  );

  test.effect(
    "confirming a pending Subscription lifts an Opt-out and unsubscribes other Lists in one statement",
    () =>
      Effect.gen(function* confirmLiftsOptOut() {
        const owner = yield* ownOrganization;
        const { client, params } = owner;

        yield* connectSmtp(owner);

        const single = yield* client.lists.create({
          params,
          payload: { name: "Single list" },
        });

        const doubleOptInList = yield* client.lists.create({
          params,
          payload: { doubleOptIn: true, name: "Double opt-in list" },
        });

        const contact = yield* client.contacts.create({
          params,
          payload: {
            email: "hedy@example.com",
            listIds: [single.id, doubleOptInList.id],
          },
        });

        const worker = yield* QueueWorker;

        yield* TestClock.withLive(worker.deliverAll);

        const confirmationEmail = (yield* (yield* SmtpOutbox).sent).find(
          (entry) => entry.email.to === "hedy@example.com"
        );

        const confirmPath = confirmPathOf(confirmationEmail?.email ?? {});

        const prefsToken = yield* Effect.gen(function* signPrefs() {
          const tokens = yield* SignedTokens;

          return yield* tokens.sign(
            "preferences",
            [params.organizationId, contact.id].join(".")
          );
        }).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

        const optedOutAll = yield* post(
          `/preferences/all?token=${encodeURIComponent(prefsToken)}`,
          ""
        );

        assert.strictEqual(optedOutAll.status, 303);

        const beforeConfirm = yield* open(confirmPath);

        assert.strictEqual(beforeConfirm.status, 200);
        assert.include(
          beforeConfirm.html,
          "You previously stopped all marketing email"
        );
        assert.include(
          beforeConfirm.html,
          "Confirming resumes Double opt-in list only; other lists stay off."
        );

        const confirmedPending = yield* post(confirmPath, "from=page");

        assert.strictEqual(confirmedPending.status, 303);
        assert.strictEqual(confirmedPending.location, confirmPath);

        assert.strictEqual(
          yield* statusOn(owner, doubleOptInList.id, "hedy@example.com"),
          "subscribed"
        );
        assert.strictEqual(
          yield* statusOn(owner, single.id, "hedy@example.com"),
          "unsubscribed"
        );

        assert.strictEqual(
          (yield* client.campaigns.countRecipients({
            params,
            query: { excludedListIds: [], listIds: [doubleOptInList.id] },
          })).recipients,
          1
        );
        assert.strictEqual(
          (yield* client.campaigns.countRecipients({
            params,
            query: { excludedListIds: [], listIds: [single.id] },
          })).recipients,
          0
        );
      })
  );

  test.effect(
    "rechecks eligibility after waiting for a rate-limited send slot",
    () =>
      Effect.gen(function* recheckAfterSendSlotWait() {
        const owner = yield* ownOrganization;
        const { client, params } = owner;

        yield* client.providerConnections.create({
          params,
          payload: {
            emailsPerMinute: 10,
            from: { email: "hello@acme.example", name: "Acme" },
            name: "Rate-limited SMTP",
            smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
          },
        });

        const list = yield* client.lists.create({
          params,
          payload: { doubleOptIn: true, name: "Rate-limited list" },
        });

        yield* client.contacts.create({
          params,
          payload: { email: "slot-first@example.com", listIds: [list.id] },
        });
        yield* client.contacts.create({
          params,
          payload: { email: "slot-suppressed@example.com", listIds: [list.id] },
        });
        yield* client.contacts.create({
          params,
          payload: { email: "slot-still-ok@example.com", listIds: [list.id] },
        });

        const [first, second, third] = yield* (yield* QueueInbox).takeAll;
        const worker = yield* QueueWorker;
        const smtp = yield* SmtpOutbox;

        yield* Effect.gen(function* runUnderTestClock() {
          const sleeps = yield* Queue.unbounded<number>();
          const testClock = yield* TestClock.testClockWith(Effect.succeed);

          const trackedClock: TestClock.TestClock = {
            ...testClock,
            sleep: (duration) =>
              Effect.suspend(() => {
                const now = testClock.currentTimeMillisUnsafe();
                const end = now + Duration.toMillis(duration);

                if (end <= now) {
                  return testClock.sleep(duration);
                }

                return Effect.sync(() => {
                  Queue.offerUnsafe(sleeps, end);
                }).pipe(Effect.andThen(testClock.sleep(duration)));
              }),
          };

          const withTrackedClock = Effect.provideService(
            Clock.Clock,
            trackedClock
          );

          const awaitSleep = (fiber: Fiber.Fiber<unknown, unknown>) =>
            Effect.raceFirst(
              Queue.take(sleeps).pipe(
                Effect.map((end) => ({ _tag: "slept" as const, end }))
              ),
              Fiber.await(fiber).pipe(
                Effect.map((exit) => ({ _tag: "exited" as const, exit }))
              )
            ).pipe(
              Effect.timeoutOption(Duration.seconds(30)),
              TestClock.withLive,
              Effect.flatMap((result) => {
                if (Option.isNone(result)) {
                  return Effect.sync(() =>
                    assert.fail(
                      "Timed out waiting for worker fiber to register a sleep on TestClock"
                    )
                  );
                }

                if (result.value._tag === "exited") {
                  const reason = Exit.isFailure(result.value.exit)
                    ? String(result.value.exit.cause)
                    : "succeeded";

                  return Effect.sync(() =>
                    assert.fail(
                      `Worker fiber exited before sleeping on TestClock (${reason})`
                    )
                  );
                }

                return Effect.yieldNow;
              })
            );

          yield* worker.deliver(first ?? assert.fail(), 1);

          const waiting = yield* worker
            .deliver(second ?? assert.fail(), 1)
            .pipe(withTrackedClock, Effect.forkChild);

          yield* awaitSleep(waiting);

          yield* client.suppressions.add({
            params,
            payload: { emails: ["slot-suppressed@example.com"] },
          });

          yield* TestClock.adjust(Duration.seconds(6));
          yield* Fiber.join(waiting);

          const thirdWaiting = yield* worker
            .deliver(third ?? assert.fail(), 1)
            .pipe(withTrackedClock, Effect.forkChild);

          yield* awaitSleep(thirdWaiting);

          yield* TestClock.adjust(Duration.seconds(6));
          yield* Fiber.join(thirdWaiting);
        }).pipe(Effect.provide(TestClock.layer()), Effect.scoped);

        const sent = yield* smtp.sent;

        assert.isDefined(
          sent.find((entry) => entry.email.to === "slot-first@example.com")
        );
        assert.isUndefined(
          sent.find((entry) => entry.email.to === "slot-suppressed@example.com")
        );
        assert.isDefined(
          sent.find((entry) => entry.email.to === "slot-still-ok@example.com")
        );
      })
  );

  test.effect(
    "allows resendConfirmation after an initial send with a fresh claimId and deduplicates retries of the same job",
    () =>
      Effect.gen(function* verifyResendAndClaimDedup() {
        const owner = yield* ownOrganization;
        const { client, params } = owner;
        const smtp = yield* SmtpOutbox;
        const inbox = yield* QueueInbox;
        const worker = yield* QueueWorker;
        const sql = yield* SqlClient.SqlClient;

        const sentBefore = (yield* smtp.sent).length;
        yield* connectSmtp(owner);

        const list = yield* client.lists.create({
          params,
          payload: { doubleOptIn: true, name: "Resend Claims" },
        });

        const contact = yield* client.contacts.create({
          params,
          payload: {
            email: "resend-claim@example.com",
            listIds: [list.id],
          },
        });

        const initialJobs = yield* inbox.takeAll;
        assert.lengthOf(initialJobs, 1);

        const [initialJob] = initialJobs;
        assert.isDefined(initialJob);
        assert.strictEqual(initialJob?._tag, "SendConfirmationEmail");

        if (initialJob === undefined) {
          return;
        }

        yield* worker.deliver(initialJob, 1);
        yield* worker.deliver(initialJob, 2);

        const afterInitial = yield* smtp.sent;
        assert.strictEqual(afterInitial.length - sentBefore, 1);

        yield* client.lists.resendConfirmation({
          params: {
            ...params,
            contactId: contact.id,
            listId: list.id,
          },
        });

        const resentJobs = yield* inbox.takeAll;
        assert.lengthOf(resentJobs, 1);

        const [resentJob] = resentJobs;
        assert.isDefined(resentJob);
        assert.strictEqual(resentJob?._tag, "SendConfirmationEmail");

        if (
          resentJob === undefined ||
          resentJob._tag !== "SendConfirmationEmail" ||
          initialJob._tag !== "SendConfirmationEmail"
        ) {
          return;
        }

        assert.isDefined(initialJob.claimId);
        assert.isDefined(resentJob.claimId);
        assert.notStrictEqual(resentJob.claimId, initialJob.claimId);

        yield* worker.deliver(resentJob, 1);

        const afterResend = yield* smtp.sent;
        assert.strictEqual(afterResend.length - sentBefore, 2);

        const [syntheticClaims] = yield* sql<{ readonly count: number }>`
          select count(*)::int as count
          from confirmation_deliveries
          where organization_id = ${params.organizationId}
            and provider_message_id like 'claim:%'
        `;

        assert.strictEqual(syntheticClaims?.count, 0);
      })
  );
});
