import { gunzipSync } from "node:zlib";

import { assert, layer } from "@effect/vitest";
import { SignedTokens, signedTokensLayer } from "@repo/core";
import { Deferred, Duration, Effect, Fiber } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { ownOrganization } from "./accounts.ts";
import {
  newList,
  open,
  post,
  sendCampaign,
  statusOn,
  unsubscribePath,
} from "./campaign-emails.ts";
import type { Owner } from "./campaign-emails.ts";
import {
  APP_URL,
  AppFetch,
  QueueWorker,
  TEST_ENCRYPTION_KEYS,
  TestApp,
} from "./harness.ts";

const PREFERENCES_LINK = /href="(?<url>[^"]+\/preferences\?token=[^"]+)"/u;

const preferencesPath = (email: { readonly html?: string }) => {
  const matchedUrl = email.html?.match(PREFERENCES_LINK)?.groups?.url;

  assert.isDefined(matchedUrl, "Expected preferences link in email HTML");

  const parsed = new URL(matchedUrl);

  assert.strictEqual(parsed.origin, APP_URL);
  assert.strictEqual(parsed.pathname, "/preferences");

  return `${parsed.pathname}${parsed.search}`;
};

const PREFERENCES_PATH = /href="(?<path>\/preferences\?token=[^"]+)"/u;

const change = (path: string, action: string, listId: string) =>
  post(
    path.replace("/preferences?", `/preferences/${action}?`),
    `list=${encodeURIComponent(listId)}`
  );

const assertPreferencesRedirect = (
  location: string | null,
  basePath: string
) => {
  assert.isNotNull(location);
  assert.isTrue(
    location.startsWith(basePath),
    `Expected redirect location ${location} to start with ${basePath}`
  );
};

const adaOnTwoLists = Effect.gen(function* adaOnTwoLists() {
  const owner: Owner = yield* ownOrganization;
  const weekly = yield* newList(owner, "Weekly picks");
  const offers = yield* newList(owner, "Offers");
  const internal = yield* newList(owner, "Internal");

  yield* owner.client.contacts.create({
    params: owner.params,
    payload: { email: "ada@example.com", listIds: [weekly.id, offers.id] },
  });

  const [ada] = yield* sendCampaign(owner, weekly.id, ["ada@example.com"]);

  return { ada: ada ?? assert.fail(), internal, offers, owner, weekly };
});

layer(TestApp, { timeout: "2 minutes" })("Preferences", (test) => {
  test.effect(
    "links every Campaign email to its Contact's own preferences page, which lists only their Lists and changes nothing when opened",
    () =>
      Effect.gen(function* preferencesLink() {
        const { ada, offers, owner, weekly } = yield* adaOnTwoLists;
        const path = preferencesPath(ada);

        assert.match(path, /^\/preferences\?token=1\.[\w-]+\.[\w-]+$/u);
        assert.include(
          ada.text,
          `Manage your preferences:\n${APP_URL}${path}\n`
        );

        const opened = yield* open(path);

        assert.strictEqual(opened.status, 200);
        assert.include(opened.html, "Choose what you get");
        assert.include(opened.html, "ada@example.com");
        assert.include(opened.html, "Weekly picks");
        assert.include(opened.html, "Offers");
        assert.notInclude(opened.html, "Internal");
        assert.deepStrictEqual(
          [
            yield* statusOn(owner, weekly.id, "ada@example.com"),
            yield* statusOn(owner, offers.id, "ada@example.com"),
          ],
          ["subscribed", "subscribed"]
        );
      })
  );

  test.effect(
    "unsubscribes from one List and subscribes again, saying what changed",
    () =>
      Effect.gen(function* oneList() {
        const { ada, offers, owner, weekly } = yield* adaOnTwoLists;
        const path = preferencesPath(ada);

        const left = yield* change(path, "unsubscribe", offers.id);

        assert.strictEqual(left.status, 303);
        assertPreferencesRedirect(left.location, path);
        assert.deepStrictEqual(
          [
            yield* statusOn(owner, weekly.id, "ada@example.com"),
            yield* statusOn(owner, offers.id, "ada@example.com"),
          ],
          ["subscribed", "unsubscribed"]
        );

        const afterLeave = yield* open(left.location ?? assert.fail());

        assert.strictEqual(afterLeave.status, 200);
        assert.include(
          afterLeave.html,
          "<title>You’re unsubscribed from Offers. Choose what you get</title>"
        );

        const back = yield* change(path, "subscribe", offers.id);

        assert.strictEqual(back.status, 303);
        assertPreferencesRedirect(back.location, path);
        assert.strictEqual(
          yield* statusOn(owner, offers.id, "ada@example.com"),
          "subscribed"
        );

        const afterBack = yield* open(back.location ?? assert.fail());

        assert.strictEqual(afterBack.status, 200);
        assert.include(afterBack.html, "You’re subscribed to Offers.");
      })
  );

  test.effect(
    "lifts an Opt-out for the one List chosen, leaving the others unsubscribed, so the next Campaign to them leaves the Contact out",
    () =>
      Effect.gen(function* liftOptOut() {
        const { ada, offers, owner, weekly } = yield* adaOnTwoLists;
        const path = preferencesPath(ada);

        const stopped = yield* post(
          path.replace("/preferences?", "/preferences/all?"),
          ""
        );

        assert.strictEqual(stopped.status, 303);
        assert.strictEqual(stopped.location, `${path}&stopped=1`);

        const stoppedPage = yield* open(stopped.location ?? assert.fail());

        assert.strictEqual(stoppedPage.status, 200);
        assert.include(stoppedPage.html, "You’ve stopped all marketing email");
        assert.include(stoppedPage.html, 'role="status"');
        assert.include(stoppedPage.html, "You’ve stopped all marketing email.");
        assert.deepStrictEqual(
          (yield* sendCampaign(owner, weekly.id, ["grace@example.com"])).map(
            (sent) => sent.to
          ),
          ["grace@example.com"]
        );

        const resubscribed = yield* change(path, "subscribe", weekly.id);

        assert.strictEqual(resubscribed.status, 303);
        assertPreferencesRedirect(resubscribed.location, path);
        assert.deepStrictEqual(
          [
            yield* statusOn(owner, weekly.id, "ada@example.com"),
            yield* statusOn(owner, offers.id, "ada@example.com"),
          ],
          ["subscribed", "unsubscribed"]
        );
        assert.deepStrictEqual(
          (yield* sendCampaign(owner, weekly.id, []))
            .map((sent) => sent.to)
            .toSorted(),
          ["ada@example.com", "grace@example.com"]
        );

        const toOffers = yield* sendCampaign(owner, offers.id, [
          "hedy@example.com",
        ]);

        assert.deepStrictEqual(
          toOffers.map((sent) => sent.to),
          ["hedy@example.com"]
        );
      })
  );

  test.effect(
    "serializes concurrent subscribe requests for different Lists on an opted-out Contact so neither List is lost",
    () =>
      Effect.gen(function* concurrentSubscribeLiftsOptOut() {
        const owner: Owner = yield* ownOrganization;
        const weekly = yield* newList(owner, "Weekly picks");
        const offers = yield* newList(owner, "Offers");
        const digest = yield* newList(owner, "Digest");

        yield* owner.client.contacts.create({
          params: owner.params,
          payload: {
            email: "ada@example.com",
            listIds: [weekly.id, offers.id, digest.id],
          },
        });

        const [ada] = yield* sendCampaign(owner, weekly.id, [
          "ada@example.com",
        ]);

        const path = preferencesPath(ada ?? assert.fail());

        const stopped = yield* post(
          path.replace("/preferences?", "/preferences/all?"),
          ""
        );

        assert.strictEqual(stopped.status, 303);
        assertPreferencesRedirect(stopped.location, path);

        const sql = yield* SqlClient.SqlClient;
        const lockAcquired = yield* Deferred.make<undefined>();
        const releaseLock = yield* Deferred.make<undefined>();

        const holder = yield* sql
          .withTransaction(
            Effect.gen(function* holdContactLock() {
              yield* sql`
                select id from contacts
                where organization_id = ${owner.params.organizationId}
                  and lower(email) = 'ada@example.com'
                for update
              `;
              yield* Deferred.succeed(lockAcquired, undefined);
              yield* Deferred.await(releaseLock);
            })
          )
          .pipe(Effect.forkChild);

        const [first, second] = yield* Effect.gen(function* raceSubscribes() {
          yield* Deferred.await(lockAcquired);

          const weeklyFiber = yield* change(path, "subscribe", weekly.id).pipe(
            Effect.forkChild
          );

          const offersFiber = yield* change(path, "subscribe", offers.id).pipe(
            Effect.forkChild
          );

          let bothWaiting = false;

          for (let attempt = 0; attempt < 200; attempt += 1) {
            const [row] = yield* sql<{ readonly waiting: number }>`
              select count(*)::int as waiting
              from pg_stat_activity
              where datname = current_database()
                and wait_event_type = 'Lock'
                and pid <> pg_backend_pid()
            `;

            if ((row?.waiting ?? 0) >= 2) {
              bothWaiting = true;
              break;
            }

            yield* TestClock.withLive(Effect.sleep(Duration.millis(10)));
          }

          assert.isTrue(bothWaiting);

          yield* Deferred.succeed(releaseLock, undefined);
          yield* Fiber.join(holder);

          return yield* Effect.all([
            Fiber.join(weeklyFiber),
            Fiber.join(offersFiber),
          ]);
        }).pipe(Effect.ensuring(Deferred.succeed(releaseLock, undefined)));

        assert.strictEqual(first.status, 303);
        assertPreferencesRedirect(first.location, path);
        assert.strictEqual(second.status, 303);
        assertPreferencesRedirect(second.location, path);

        assert.deepStrictEqual(
          [
            yield* statusOn(owner, weekly.id, "ada@example.com"),
            yield* statusOn(owner, offers.id, "ada@example.com"),
            yield* statusOn(owner, digest.id, "ada@example.com"),
          ],
          ["subscribed", "subscribed", "unsubscribed"]
        );

        const [contact] = yield* sql<{ readonly opted_out: boolean }>`
          select opted_out_at is not null as opted_out
          from contacts
          where organization_id = ${owner.params.organizationId}
            and lower(email) = 'ada@example.com'
        `;

        assert.isFalse(contact?.opted_out ?? true);

        const reopened = yield* open(path);

        assert.strictEqual(reopened.status, 200);
        assert.notInclude(reopened.html, "You’ve stopped all marketing email");
      })
  );

  test.effect(
    "never subscribes the Contact to a List they aren't on, in their Organization or another, nor lifts their Opt-out for one",
    () =>
      Effect.gen(function* notTheirList() {
        const { ada, internal, owner } = yield* adaOnTwoLists;
        const elsewhere = yield* newList(yield* ownOrganization, "Elsewhere");
        const path = preferencesPath(ada);

        const stopped = yield* post(
          path.replace("/preferences?", "/preferences/all?"),
          ""
        );

        assert.strictEqual(stopped.status, 303);
        assertPreferencesRedirect(stopped.location, path);

        const tryInternal = yield* change(path, "subscribe", internal.id);
        const tryElsewhere = yield* change(path, "subscribe", elsewhere.id);

        assert.strictEqual(tryInternal.status, 303);
        assertPreferencesRedirect(tryInternal.location, path);
        assert.strictEqual(tryElsewhere.status, 303);
        assertPreferencesRedirect(tryElsewhere.location, path);

        const opened = yield* open(path);

        assert.strictEqual(opened.status, 200);
        assert.isUndefined(
          yield* statusOn(owner, internal.id, "ada@example.com")
        );
        assert.notInclude(opened.html, "Internal");
        assert.include(opened.html, "You’ve stopped all marketing email");
      })
  );

  test.effect(
    "refuses tampered and wrong-purpose links across GET and all POST endpoints without changing state",
    () =>
      Effect.gen(function* changedLink() {
        const { ada, offers, owner } = yield* adaOnTwoLists;
        const changed = `${preferencesPath(ada)}x`;

        const changedAll = changed.replace(
          "/preferences?",
          "/preferences/all?"
        );

        const wrongPurposeToken = new URL(
          `${APP_URL}${unsubscribePath(ada)}`
        ).searchParams.get("token");

        assert.isNotNull(wrongPurposeToken);

        const wrongPurposePath = `/preferences?token=${encodeURIComponent(wrongPurposeToken)}`;
        const wrongPurposeAll = `/preferences/all?token=${encodeURIComponent(wrongPurposeToken)}`;

        const opened = yield* open(changed);

        const postedUnsubscribe = yield* change(
          changed,
          "unsubscribe",
          offers.id
        );

        const postedSubscribe = yield* change(changed, "subscribe", offers.id);
        const postedAll = yield* post(changedAll, "");

        const wrongGet = yield* open(wrongPurposePath);

        const wrongUnsub = yield* change(
          wrongPurposePath,
          "unsubscribe",
          offers.id
        );

        const wrongSub = yield* change(
          wrongPurposePath,
          "subscribe",
          offers.id
        );

        const wrongAll = yield* post(wrongPurposeAll, "");

        assert.strictEqual(opened.status, 404);
        assert.include(opened.html, "This preferences link doesn’t work");
        assert.strictEqual(postedUnsubscribe.status, 404);
        assert.strictEqual(postedSubscribe.status, 404);
        assert.strictEqual(postedAll.status, 404);
        assert.strictEqual(wrongGet.status, 404);
        assert.strictEqual(wrongUnsub.status, 404);
        assert.strictEqual(wrongSub.status, 404);
        assert.strictEqual(wrongAll.status, 404);
        assert.strictEqual(
          yield* statusOn(owner, offers.id, "ada@example.com"),
          "subscribed"
        );
      })
  );

  test.effect(
    "leads from the unsubscribe page to the Contact's preferences",
    () =>
      Effect.gen(function* fromUnsubscribe() {
        const { ada } = yield* adaOnTwoLists;
        const unsubscribe = unsubscribePath(ada);

        const unsubscribed = yield* post(unsubscribe, "from=page");

        assert.strictEqual(unsubscribed.status, 303);
        assert.strictEqual(unsubscribed.location, unsubscribe);

        const page = yield* open(unsubscribe);

        assert.strictEqual(page.status, 200);

        const link = page.html.match(PREFERENCES_PATH);

        const targetPath = (link?.groups?.path ?? assert.fail()).replaceAll(
          "&amp;",
          "&"
        );

        const preferencesPage = yield* open(targetPath);

        assert.strictEqual(preferencesPage.status, 200);
        assert.include(preferencesPage.html, "Choose what you get");
      })
  );

  test.effect(
    "shows pending subscriptions as Waiting for confirmation and allows no-list Contacts to opt out",
    () =>
      Effect.gen(function* pendingAndNoLists() {
        const owner: Owner = yield* ownOrganization;
        const { client, params } = owner;

        const doiList = yield* client.lists.create({
          params,
          payload: { doubleOptIn: true, name: "Pending digest" },
        });

        const pendingContact = yield* client.contacts.create({
          params,
          payload: { email: "pending@example.com", listIds: [doiList.id] },
        });

        const noListContact = yield* client.contacts.create({
          params,
          payload: { email: "event-only@example.com" },
        });

        const signPrefs = (contactId: string) =>
          Effect.gen(function* sign() {
            const tokens = yield* SignedTokens;

            return yield* tokens.sign(
              "preferences",
              [params.organizationId, contactId].join(".")
            );
          }).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

        const pendingPath = `/preferences?token=${encodeURIComponent(
          yield* signPrefs(pendingContact.id)
        )}`;

        const pendingPage = yield* open(pendingPath);

        assert.strictEqual(pendingPage.status, 200);
        assert.include(pendingPage.html, "Pending digest");
        assert.include(pendingPage.html, "Waiting for confirmation");
        assert.notInclude(pendingPage.html, "You don’t get these");

        const noListPath = `/preferences?token=${encodeURIComponent(
          yield* signPrefs(noListContact.id)
        )}`;

        const noListPage = yield* open(noListPath);

        assert.strictEqual(noListPage.status, 200);
        assert.include(noListPage.html, "You’re not on any lists");
        assert.include(noListPage.html, "Stop all marketing email");

        const stoppedNoList = yield* post(
          noListPath.replace("/preferences?", "/preferences/all?"),
          ""
        );

        assert.strictEqual(stoppedNoList.status, 303);
        assert.strictEqual(stoppedNoList.location, `${noListPath}&stopped=1`);

        const afterStop = yield* open(stoppedNoList.location ?? assert.fail());

        assert.strictEqual(afterStop.status, 200);
        assert.include(afterStop.html, "You’ve stopped all marketing email");
        assert.include(afterStop.html, 'role="status"');
        assert.include(afterStop.html, "You’ve stopped all marketing email.");
        assert.notInclude(afterStop.html, "Stop all marketing email</button>");
      })
  );

  test.effect(
    "returns a precompressed 429 page with Retry-After and security headers when preference changes exceed the per-token limit",
    () =>
      Effect.gen(function* rateLimitedPreferences() {
        const { ada, offers } = yield* adaOnTwoLists;
        const fetchApp = yield* AppFetch;
        const path = preferencesPath(ada);

        const actionPath = path.replace(
          "/preferences?",
          "/preferences/unsubscribe?"
        );

        for (let attempt = 0; attempt < 10; attempt += 1) {
          const response = yield* change(path, "unsubscribe", offers.id);
          assert.strictEqual(response.status, 303);
        }

        const limited = yield* Effect.promise(() =>
          fetchApp(`${APP_URL}${actionPath}`, {
            body: `list=${encodeURIComponent(offers.id)}`,
            headers: {
              "accept-encoding": "gzip",
              "content-type": "application/x-www-form-urlencoded",
            },
            method: "POST",
            redirect: "manual",
          })
        );

        assert.strictEqual(limited.status, 429);

        const retryAfter = Number(limited.headers.get("retry-after"));
        assert.isTrue(Number.isFinite(retryAfter));
        assert.isAbove(retryAfter, 0);
        assert.isAtMost(retryAfter, 60);

        assert.strictEqual(limited.headers.get("cache-control"), "no-store");
        assert.strictEqual(
          limited.headers.get("referrer-policy"),
          "no-referrer"
        );
        assert.strictEqual(
          limited.headers.get("x-content-type-options"),
          "nosniff"
        );
        assert.strictEqual(limited.headers.get("x-frame-options"), "DENY");
        assert.strictEqual(limited.headers.get("x-robots-tag"), "noindex");
        assert.include(
          limited.headers.get("content-security-policy") ?? "",
          "default-src 'none'"
        );
        assert.strictEqual(limited.headers.get("content-encoding"), "gzip");

        const body = gunzipSync(
          new Uint8Array(yield* Effect.promise(() => limited.arrayBuffer()))
        ).toString("utf-8");

        assert.include(body, "Slow down for a moment");
      })
  );

  test.effect(
    "emits contact.unsubscribed and contact.opted_out outbound webhooks on Preference Center transitions and skips idempotent repeats",
    () =>
      Effect.gen(function* preferencesWebhooks() {
        const { ada, offers, owner } = yield* adaOnTwoLists;
        const worker = yield* QueueWorker;

        yield* owner.client.outboundWebhooks.create({
          params: owner.params,
          payload: {
            events: ["contact.unsubscribed", "contact.opted_out"],
            url: "https://hooks.acme.example/preferences",
          },
        });

        const path = preferencesPath(ada);

        const firstUnsub = yield* change(path, "unsubscribe", offers.id);
        assert.strictEqual(firstUnsub.status, 303);

        const secondUnsub = yield* change(path, "unsubscribe", offers.id);
        assert.strictEqual(secondUnsub.status, 303);

        const stopPath = path.replace("/preferences?", "/preferences/all?");
        const firstStop = yield* post(stopPath, "");
        assert.strictEqual(firstStop.status, 303);

        const secondStop = yield* post(stopPath, "");
        assert.strictEqual(secondStop.status, 303);

        yield* worker.deliverAll;

        const deliveries = yield* owner.client.outboundWebhooks.listDeliveries({
          params: owner.params,
          query: {},
        });

        const eventTypes = deliveries.deliveries
          .map((item) => item.eventType)
          .toSorted();

        assert.deepStrictEqual(eventTypes, [
          "contact.opted_out",
          "contact.unsubscribed",
        ]);
      })
  );

  test.effect(
    "blocks subscribe and tracking opt-in on a suspended Organization while keeping unsubscribe, stop-all, and tracking opt-out working",
    () =>
      Effect.gen(function* preferencesSuspendedOrgGuard() {
        const { ada, offers, owner } = yield* adaOnTwoLists;
        const sql = yield* SqlClient.SqlClient;
        const path = preferencesPath(ada);

        const initialUnsub = yield* change(path, "unsubscribe", offers.id);
        assert.strictEqual(initialUnsub.status, 303);

        yield* sql`
          update organizations
          set suspended_at = now(), suspended_reason = 'abuse'
          where id = ${owner.params.organizationId}
        `;

        const blockedSubscribe = yield* change(path, "subscribe", offers.id);
        assert.strictEqual(blockedSubscribe.status, 404);

        const trackingPath = path.replace(
          "/preferences?",
          "/preferences/tracking?"
        );

        const blockedTrackingOptIn = yield* post(trackingPath, "allow=1");
        assert.strictEqual(blockedTrackingOptIn.status, 404);

        const allowedTrackingOptOut = yield* post(trackingPath, "allow=0");
        assert.strictEqual(allowedTrackingOptOut.status, 303);

        const stopPath = path.replace("/preferences?", "/preferences/all?");
        const allowedStopAll = yield* post(stopPath, "");
        assert.strictEqual(allowedStopAll.status, 303);

        const [contactRow] = yield* sql<{
          readonly click_profiling_allowed: boolean | null;
          readonly open_pixel_allowed: boolean | null;
          readonly opted_out_at: Date | null;
        }>`
          select open_pixel_allowed, click_profiling_allowed, opted_out_at
          from contacts
          where organization_id = ${owner.params.organizationId}
            and lower(email) = 'ada@example.com'
        `;

        assert.strictEqual(contactRow?.open_pixel_allowed, false);
        assert.strictEqual(contactRow?.click_profiling_allowed, false);
        assert.isNotNull(contactRow?.opted_out_at);
      })
  );
});
