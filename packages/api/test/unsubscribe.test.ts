import { assert, layer } from "@effect/vitest";
import { SmtpOutbox } from "@repo/core/testing";
import { Effect } from "effect";

import { ownOrganization } from "./accounts.ts";
import {
  assertPublicPageHeaders,
  newList,
  open,
  post,
  postMultipart,
  sendCampaign,
  sentWith,
  startCampaign,
  statusOn,
  unsubscribePath,
} from "./campaign-emails.ts";
import { APP_URL, AppFetch, QueueWorker, TestApp } from "./harness.ts";

const ONE_CLICK = "List-Unsubscribe=One-Click";

const FROM_PAGE = "from=page";

const PREFERENCES_LINK = /href="(?<url>[^"]+\/preferences\?token=[^"]+)"/u;

const preferencesTokenOf = (email: { readonly html?: string }) => {
  const matchedUrl = email.html?.match(PREFERENCES_LINK)?.groups?.url;

  assert.isDefined(matchedUrl, "Expected preferences link in email HTML");

  const token = new URL(matchedUrl).searchParams.get("token");

  assert.isNotNull(token, "Expected token query parameter in preferences link");

  return token;
};

layer(TestApp, { timeout: "2 minutes" })("Unsubscribe", (test) => {
  test.effect(
    "gives each Campaign email its own one-click unsubscribe headers and link",
    () =>
      Effect.gen(function* headersAndLink() {
        const owner = yield* ownOrganization;
        const list = yield* newList(owner, "Weekly picks");

        const [ada, grace] = yield* sendCampaign(owner, list.id, [
          "ada@example.com",
          "grace@example.com",
        ]);

        assert.isDefined(ada);
        assert.isDefined(grace);

        const adaPath = unsubscribePath(ada);
        const gracePath = unsubscribePath(grace);

        assert.match(adaPath, /^\/unsubscribe\?token=1\.[\w-]+\.[\w-]+$/u);
        assert.match(gracePath, /^\/unsubscribe\?token=1\.[\w-]+\.[\w-]+$/u);
        assert.notStrictEqual(adaPath, gracePath);
        assert.strictEqual(
          ada.headers?.["List-Unsubscribe-Post"],
          "List-Unsubscribe=One-Click"
        );
        assert.include(ada.html, `href="${APP_URL}${adaPath}"`);
        assert.include(
          ada.text,
          `Don’t want these emails? Unsubscribe:\n${APP_URL}${adaPath}\n`
        );
      })
  );

  test.effect(
    "unsubscribes with a mail app's one-click post, with no page and no session",
    () =>
      Effect.gen(function* oneClick() {
        const owner = yield* ownOrganization;
        const list = yield* newList(owner, "Weekly picks");

        const [ada, grace] = yield* sendCampaign(owner, list.id, [
          "ada@example.com",
          "grace@example.com",
        ]);

        assert.isDefined(ada);
        assert.isDefined(grace);

        const fetchApp = yield* AppFetch;
        const adaPath = unsubscribePath(ada);

        const rawOneClick = yield* Effect.promise(() =>
          fetchApp(`${APP_URL}${adaPath}`, {
            body: ONE_CLICK,
            headers: { "content-type": "application/x-www-form-urlencoded" },
            method: "POST",
            redirect: "manual",
          })
        );

        const multipart = yield* postMultipart(unsubscribePath(grace));

        assert.deepStrictEqual(
          [rawOneClick.status, multipart.status],
          [200, 200]
        );
        assertPublicPageHeaders(rawOneClick.headers);
        assert.strictEqual(
          rawOneClick.headers.get("content-security-policy"),
          "default-src 'none'; frame-ancestors 'none'"
        );
        assert.deepStrictEqual(
          [
            yield* statusOn(owner, list.id, "ada@example.com"),
            yield* statusOn(owner, list.id, "grace@example.com"),
          ],
          ["unsubscribed", "unsubscribed"]
        );
      })
  );

  test.effect(
    "asks before unsubscribing, so opening the link changes nothing",
    () =>
      Effect.gen(function* confirmFirst() {
        const owner = yield* ownOrganization;
        const list = yield* newList(owner, "Weekly picks");
        const [ada] = yield* sendCampaign(owner, list.id, ["ada@example.com"]);
        const path = unsubscribePath(ada ?? assert.fail());

        const opened = yield* open(path);

        assert.strictEqual(opened.status, 200);
        assert.include(opened.html, "Unsubscribe from Weekly picks?");
        assert.include(opened.html, "ada@example.com");
        assert.include(opened.html, "Manage preferences");
        assert.include(opened.html, 'href="/preferences?token=');
        assert.include(opened.html, "Stop all marketing email");
        assert.include(opened.html, 'action="/unsubscribe/all?token=');
        assert.strictEqual(
          yield* statusOn(owner, list.id, "ada@example.com"),
          "subscribed"
        );

        const confirmed = yield* post(path, FROM_PAGE);

        assert.strictEqual(confirmed.status, 303);
        assert.strictEqual(confirmed.location, path);
        assert.strictEqual(
          yield* statusOn(owner, list.id, "ada@example.com"),
          "unsubscribed"
        );

        const afterUnsubscribe = yield* open(path);

        assert.strictEqual(afterUnsubscribe.status, 200);
        assert.include(afterUnsubscribe.html, "You’re unsubscribed");
      })
  );

  test.effect(
    "names and unsubscribes from every targeted Campaign List the Contact is on, never its untargeted Lists",
    () =>
      Effect.gen(function* onlyTheirLists() {
        const owner = yield* ownOrganization;
        const list = yield* newList(owner, "Weekly picks");
        const vip = yield* newList(owner, "Lapsed VIPs");
        const club = yield* newList(owner, "Roasting club");

        yield* owner.client.contacts.create({
          params: owner.params,
          payload: {
            email: "grace@example.com",
            listIds: [list.id, vip.id, club.id],
          },
        });

        const sent = yield* sendCampaign(
          owner,
          list.id,
          ["ada@example.com"],
          [vip.id]
        );

        const pathTo = (email: string) =>
          unsubscribePath(
            sent.find((one) => one.to === email) ?? assert.fail()
          );

        const adaPage = yield* open(pathTo("ada@example.com"));
        const gracePage = yield* open(pathTo("grace@example.com"));

        assert.strictEqual(adaPage.status, 200);
        assert.strictEqual(gracePage.status, 200);

        const graceUnsub = yield* post(pathTo("grace@example.com"), ONE_CLICK);

        assert.strictEqual(graceUnsub.status, 200);

        assert.include(adaPage.html, "Unsubscribe from Weekly picks?");
        assert.notInclude(adaPage.html, "Lapsed VIPs");
        assert.include(gracePage.html, "Weekly picks");
        assert.include(gracePage.html, "Lapsed VIPs");
        assert.notInclude(gracePage.html, "Roasting club");
        assert.deepStrictEqual(
          [
            yield* statusOn(owner, list.id, "grace@example.com"),
            yield* statusOn(owner, vip.id, "grace@example.com"),
            yield* statusOn(owner, club.id, "grace@example.com"),
          ],
          ["unsubscribed", "unsubscribed", "subscribed"]
        );
        assert.strictEqual(
          yield* statusOn(owner, list.id, "ada@example.com"),
          "subscribed"
        );
      })
  );

  test.effect(
    "refuses tampered and wrong-purpose links across GET, form POST, one-click POST, and opt-out POST without changing state",
    () =>
      Effect.gen(function* changedLink() {
        const owner = yield* ownOrganization;
        const list = yield* newList(owner, "Weekly picks");
        const [ada] = yield* sendCampaign(owner, list.id, ["ada@example.com"]);
        const adaEmail = ada ?? assert.fail();
        const path = unsubscribePath(adaEmail);
        const changed = `${path.slice(0, -2)}${path.endsWith("AA") ? "BB" : "AA"}`;

        const changedAll = changed.replace(
          "/unsubscribe?",
          "/unsubscribe/all?"
        );

        const wrongPurposeToken = preferencesTokenOf(adaEmail);
        const wrongPurposePath = `/unsubscribe?token=${encodeURIComponent(wrongPurposeToken)}`;
        const wrongPurposeAll = `/unsubscribe/all?token=${encodeURIComponent(wrongPurposeToken)}`;

        const opened = yield* open(changed);
        const postedOneClick = yield* post(changed, ONE_CLICK);
        const postedFromPage = yield* post(changed, FROM_PAGE);
        const postedAll = yield* post(changedAll, FROM_PAGE);

        const wrongGet = yield* open(wrongPurposePath);
        const wrongOneClick = yield* post(wrongPurposePath, ONE_CLICK);
        const wrongFromPage = yield* post(wrongPurposePath, FROM_PAGE);
        const wrongAll = yield* post(wrongPurposeAll, FROM_PAGE);

        assert.strictEqual(opened.status, 404);
        assert.include(opened.html, "This unsubscribe link doesn’t work");
        assert.strictEqual(postedOneClick.status, 404);
        assert.strictEqual(postedFromPage.status, 404);
        assert.include(
          postedFromPage.html,
          "This unsubscribe link doesn’t work"
        );
        assert.strictEqual(postedAll.status, 404);
        assert.strictEqual(wrongGet.status, 404);
        assert.strictEqual(wrongOneClick.status, 404);
        assert.strictEqual(wrongFromPage.status, 404);
        assert.strictEqual(wrongAll.status, 404);
        assert.strictEqual(
          yield* statusOn(owner, list.id, "ada@example.com"),
          "subscribed"
        );
      })
  );

  test.effect(
    "stops all marketing email with an Opt-out, which keeps the Contact out of the next Campaign on any List",
    () =>
      Effect.gen(function* optOut() {
        const owner = yield* ownOrganization;
        const weekly = yield* newList(owner, "Weekly picks");
        const offers = yield* newList(owner, "Offers");

        const [ada] = yield* sendCampaign(owner, weekly.id, [
          "ada@example.com",
        ]);

        const path = unsubscribePath(ada ?? assert.fail());

        yield* owner.client.contacts
          .create({
            params: owner.params,
            payload: { email: "grace@example.com", listIds: [offers.id] },
          })
          .pipe(Effect.ignore);

        const ids = (yield* owner.client.contacts.list({
          params: owner.params,
          query: {},
        })).contacts;

        const adaContact = ids.find(
          (contact) => contact.email === "ada@example.com"
        );

        yield* owner.client.lists.addContacts({
          params: { ...owner.params, listId: offers.id },
          payload: { contactIds: [adaContact?.id ?? assert.fail()] },
        });

        const stopped = yield* post(
          path.replace("/unsubscribe?", "/unsubscribe/all?"),
          FROM_PAGE
        );

        assert.strictEqual(stopped.status, 303);
        assert.strictEqual(stopped.location, path);

        const afterStop = yield* open(path);

        assert.strictEqual(afterStop.status, 200);
        assert.include(afterStop.html, "You won’t get marketing email from");

        const next = yield* sendCampaign(owner, offers.id, []);

        assert.deepStrictEqual(
          next.map((email) => email.to),
          ["grace@example.com"]
        );
      })
  );

  test.effect(
    "leaves out a Contact who stops marketing email while a Campaign is still sending to them",
    () =>
      Effect.gen(function* optOutMidSend() {
        const owner = yield* ownOrganization;
        const list = yield* newList(owner, "Weekly picks");

        const [ada] = yield* sendCampaign(owner, list.id, ["ada@example.com"]);

        const next = yield* startCampaign(owner, list.id, [
          "grace@example.com",
        ]);

        const optOutPath = unsubscribePath(ada ?? assert.fail()).replace(
          "/unsubscribe?",
          "/unsubscribe/all?"
        );

        const stopped = yield* post(optOutPath, FROM_PAGE);

        assert.strictEqual(stopped.status, 303);

        yield* (yield* QueueWorker).deliverAll;

        const sent = yield* owner.client.campaigns.get({
          params: { ...owner.params, campaignId: next.campaignId },
        });

        assert.deepStrictEqual(
          (yield* sentWith(next.subject)).map((email) => email.to),
          ["grace@example.com"]
        );
        assert.strictEqual(sent.status, "sent");
        assert.deepStrictEqual(
          { ...sent.recipients },
          { failed: 1, sent: 1, total: 2 }
        );
      })
  );

  test.effect(
    "skips a Contact who stops marketing email after the email before theirs in the same batch was sent",
    () =>
      Effect.gen(function* optOutMidBatch() {
        const owner = yield* ownOrganization;
        const list = yield* newList(owner, "Weekly picks");

        const addresses = Array.from(
          { length: 3 },
          (_, index) => `reader-${index}@example.com`
        );

        const first = yield* sendCampaign(owner, list.id, addresses);

        const contacts = yield* owner.client.contacts.list({
          params: owner.params,
          query: { listId: list.id },
        });

        const [, secondInBatch] = (contacts?.contacts ?? []).toSorted((a, b) =>
          a.id < b.id ? -1 : 1
        );

        const link = first.find((email) => email.to === secondInBatch?.email);

        const next = yield* startCampaign(owner, list.id, []);

        const optOut = post(
          unsubscribePath(link ?? assert.fail()).replace(
            "/unsubscribe?",
            "/unsubscribe/all?"
          ),
          FROM_PAGE
        ).pipe(
          Effect.tap((response) =>
            Effect.sync(() => {
              assert.strictEqual(response.status, 303);
            })
          ),
          Effect.asVoid,
          Effect.provideService(AppFetch, yield* AppFetch),
          Effect.orDie
        );

        yield* (yield* SmtpOutbox).afterNextSend(optOut);
        yield* (yield* QueueWorker).deliverAll;

        const sentTo = (yield* sentWith(next.subject)).map((email) => email.to);

        assert.strictEqual(sentTo.length, 2);
        assert.notInclude(sentTo, secondInBatch?.email);
      })
  );

  test.effect(
    "handles a sent Campaign whose targeted List was later deleted and still permits Opt-out",
    () =>
      Effect.gen(function* unsubscribeAfterListDeleted() {
        const owner = yield* ownOrganization;
        const deletedList = yield* newList(owner, "Old newsletter");
        const otherList = yield* newList(owner, "Product news");

        const [ada] = yield* sendCampaign(owner, deletedList.id, [
          "ada@example.com",
        ]);

        const path = unsubscribePath(ada ?? assert.fail());

        const contactsPage = yield* owner.client.contacts.list({
          params: owner.params,
          query: {},
        });

        const adaContact = contactsPage.contacts.find(
          (contact) => contact.email === "ada@example.com"
        );

        yield* owner.client.lists.addContacts({
          params: { ...owner.params, listId: otherList.id },
          payload: { contactIds: [adaContact?.id ?? assert.fail()] },
        });
        yield* owner.client.contacts.create({
          params: owner.params,
          payload: { email: "grace@example.com", listIds: [otherList.id] },
        });

        yield* owner.client.lists.remove({
          params: { ...owner.params, listId: deletedList.id },
        });

        const opened = yield* open(path);

        assert.strictEqual(opened.status, 200);
        assert.include(opened.html, "No active list to unsubscribe from");
        assert.include(opened.html, "Stop all marketing email");
        assert.include(opened.html, "ada@example.com");

        const oneClick = yield* post(path, ONE_CLICK);

        assert.strictEqual(oneClick.status, 200);

        const stopped = yield* post(
          path.replace("/unsubscribe?", "/unsubscribe/all?"),
          FROM_PAGE
        );

        assert.strictEqual(stopped.status, 303);
        assert.strictEqual(stopped.location, path);

        const afterStop = yield* open(path);

        assert.strictEqual(afterStop.status, 200);
        assert.include(afterStop.html, "You won’t get marketing email from");

        const next = yield* sendCampaign(owner, otherList.id, []);

        assert.deepStrictEqual(
          next.map((email) => email.to),
          ["grace@example.com"]
        );
      })
  );
});
