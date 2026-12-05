import { assert, layer } from "@effect/vitest";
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
import { APP_URL, TestApp } from "./harness.ts";

const PREFERENCES_LINK = /href="(?<url>[^"]+\/preferences\?token=[^"]+)"/u;

const preferencesPath = (email: { readonly html?: string }) =>
  (email.html?.match(PREFERENCES_LINK)?.groups?.url ?? "").slice(
    APP_URL.length
  );

const PREFERENCES_PATH = /href="(?<path>\/preferences\?token=[^"]+)"/u;

const change = (path: string, action: string, listId: string) =>
  post(
    path.replace("/preferences?", `/preferences/${action}?`),
    `list=${encodeURIComponent(listId)}`
  );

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
        assert.deepStrictEqual(
          [
            yield* statusOn(owner, weekly.id, "ada@example.com"),
            yield* statusOn(owner, offers.id, "ada@example.com"),
          ],
          ["subscribed", "unsubscribed"]
        );
        assert.include(
          (yield* open(left.location ?? "")).html,
          "<title>You’re unsubscribed from Offers. Choose what you get</title>"
        );

        const back = yield* change(path, "subscribe", offers.id);

        assert.strictEqual(
          yield* statusOn(owner, offers.id, "ada@example.com"),
          "subscribed"
        );
        assert.include(
          (yield* open(back.location ?? "")).html,
          "You’re subscribed to Offers."
        );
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
        assert.include(
          (yield* open(path)).html,
          "You’ve stopped all marketing email"
        );
        assert.deepStrictEqual(
          (yield* sendCampaign(owner, weekly.id, ["grace@example.com"])).map(
            (sent) => sent.to
          ),
          ["grace@example.com"]
        );

        yield* change(path, "subscribe", weekly.id);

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
        assert.strictEqual(second.status, 303);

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
        assert.notInclude(
          (yield* open(path)).html,
          "You’ve stopped all marketing email"
        );
      })
  );

  test.effect(
    "never subscribes the Contact to a List they aren't on, in their Organization or another, nor lifts their Opt-out for one",
    () =>
      Effect.gen(function* notTheirList() {
        const { ada, internal, owner } = yield* adaOnTwoLists;
        const elsewhere = yield* newList(yield* ownOrganization, "Elsewhere");
        const path = preferencesPath(ada);

        yield* post(path.replace("/preferences?", "/preferences/all?"), "");
        yield* change(path, "subscribe", internal.id);
        yield* change(path, "subscribe", elsewhere.id);

        const page = (yield* open(path)).html;

        assert.isUndefined(
          yield* statusOn(owner, internal.id, "ada@example.com")
        );
        assert.notInclude(page, "Internal");
        assert.include(page, "You’ve stopped all marketing email");
      })
  );

  test.effect("refuses a link that was changed, and changes nothing", () =>
    Effect.gen(function* changedLink() {
      const { ada, offers, owner } = yield* adaOnTwoLists;
      const changed = `${preferencesPath(ada)}x`;

      const opened = yield* open(changed);
      const posted = yield* change(changed, "unsubscribe", offers.id);

      assert.strictEqual(opened.status, 404);
      assert.include(opened.html, "This preferences link doesn’t work");
      assert.strictEqual(posted.status, 404);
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

        yield* post(unsubscribe, "from=page");

        const page = yield* open(unsubscribe);
        const link = page.html.match(PREFERENCES_PATH);

        assert.include(
          (yield* open((link?.groups?.path ?? "").replaceAll("&amp;", "&")))
            .html,
          "Choose what you get"
        );
      })
  );
});
