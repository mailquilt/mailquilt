import { assert, layer } from "@effect/vitest";
import { Captcha, TURNSTILE_RESPONSE_FIELD } from "@repo/core";
import { SmtpOutbox } from "@repo/core/testing";
import { ContactIdSchema } from "@repo/domain";
import { Effect, Layer, Redacted } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import {
  clientWithCookie,
  signedInClient,
  uniqueEmail,
  uniqueIp,
} from "./accounts.ts";
import { assertPublicPageHeaders } from "./campaign-emails.ts";
import {
  APP_URL,
  AppFetch,
  InstanceAdminCookie,
  makeTestApp,
  QueueWorker,
  TestApp,
  TRUSTED_IP_HEADER,
} from "./harness.ts";

const CONFIRM_LINK = /https?:\/\/\S+\/confirm\?token=[^\s"<]+/u;

const postSignup = (
  slug: string,
  fields: Readonly<Record<string, string>>,
  ip = uniqueIp()
) =>
  Effect.gen(function* submitPublicForm() {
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

const SIGNUP_GET_CACHE_CONTROL =
  "public, max-age=60, stale-while-revalidate=300";

const getSignup = (path: string) =>
  Effect.gen(function* fetchPublicPage() {
    const fetch = yield* AppFetch;

    const response = yield* Effect.promise(() => fetch(`${APP_URL}${path}`));

    const isCachedGet =
      response.status === 200 &&
      new URL(path, APP_URL).searchParams.get("submitted") !== "1";

    assertPublicPageHeaders(
      response.headers,
      isCachedGet ? { cacheControl: SIGNUP_GET_CACHE_CONTROL } : undefined
    );

    if (isCachedGet) {
      assert.isNotNull(response.headers.get("etag"));
    }

    return response;
  });

const smtpConnection = {
  credentials: {
    password: Redacted.make("smtp-password"),
    username: Redacted.make("smtp-user"),
  },
  from: { email: "hello@example.com", name: "Acme" },
  name: "Primary SMTP",
  smtp: { host: "smtp.example.com", port: 587, security: "starttls" as const },
};

layer(TestApp, { timeout: 60_000 })(
  "hosted signup page and embeddable form",
  (it) => {
    it.effect(
      "configures, publishes, unpublishes, and enforces unique slugs",
      () =>
        Effect.gen(function* manageSignupForm() {
          const client = yield* signedInClient;

          const org = yield* client.organizations.create({
            payload: { name: "Acme News" },
          });

          const listA = yield* client.lists.create({
            payload: { name: "Weekly" },
            params: { organizationId: org.id },
          });

          const listB = yield* client.lists.create({
            payload: { name: "Changelog" },
            params: { organizationId: org.id },
          });

          const initial = yield* client.lists.getSignupForm({
            params: { listId: listA.id, organizationId: org.id },
          });

          assert.isFalse(initial.enabled);
          assert.isNull(initial.slug);
          assert.isNull(initial.hostedUrl);
          assert.isNull(initial.embedHtml);
          assert.strictEqual(initial.captchaMode, "honeypot");

          const missingSlug = yield* Effect.flip(
            client.lists.updateSignupForm({
              params: { listId: listA.id, organizationId: org.id },
              payload: { enabled: true, slug: null },
            })
          );

          assert.strictEqual(missingSlug._tag, "SignupFormSlugRequired");

          const published = yield* client.lists.updateSignupForm({
            params: { listId: listA.id, organizationId: org.id },
            payload: {
              buttonLabel: "Join the list",
              description: "One email every Friday.",
              enabled: true,
              heading: "Acme Weekly",
              slug: "acme-weekly",
              successMessage: "Welcome aboard!",
            },
          });

          assert.isTrue(published.enabled);
          assert.strictEqual(published.slug, "acme-weekly");
          assert.strictEqual(
            published.hostedUrl,
            `${APP_URL}/subscribe/acme-weekly`
          );
          assert.isNotNull(published.embedHtml);
          assert.isTrue(
            published.embedHtml?.includes(
              `action="${APP_URL}/subscribe/acme-weekly"`
            ) ?? false
          );
          assert.isTrue(
            published.embedHtml?.includes('name="website"') ?? false
          );

          const duplicateSlug = yield* Effect.flip(
            client.lists.updateSignupForm({
              params: { listId: listB.id, organizationId: org.id },
              payload: { enabled: true, slug: "acme-weekly" },
            })
          );

          assert.strictEqual(duplicateSlug._tag, "SignupFormSlugTaken");

          const listC = yield* client.lists.create({
            params: { organizationId: org.id },
            payload: { name: "List C" },
          });

          const listD = yield* client.lists.create({
            params: { organizationId: org.id },
            payload: { name: "List D" },
          });

          const [raceA, raceB] = yield* Effect.all(
            [
              client.lists
                .updateSignupForm({
                  params: { listId: listC.id, organizationId: org.id },
                  payload: { enabled: true, slug: "concurrent-slug" },
                })
                .pipe(Effect.result),
              client.lists
                .updateSignupForm({
                  params: { listId: listD.id, organizationId: org.id },
                  payload: { enabled: true, slug: "concurrent-slug" },
                })
                .pipe(Effect.result),
            ],
            { concurrency: "unbounded" }
          );

          const raceResults = [raceA, raceB];

          assert.strictEqual(
            raceResults.filter((result) => result._tag === "Success").length,
            1
          );

          const raceFailure = raceResults.find(
            (result) => result._tag === "Failure"
          );

          assert.strictEqual(
            raceFailure?._tag === "Failure"
              ? raceFailure.failure._tag
              : undefined,
            "SignupFormSlugTaken"
          );

          const pageResponse = yield* getSignup("/subscribe/acme-weekly");

          assert.strictEqual(pageResponse.status, 200);
          assert.strictEqual(
            pageResponse.headers.get("x-content-type-options"),
            "nosniff"
          );

          const honeypotCspTokens = new Set(
            (pageResponse.headers.get("content-security-policy") ?? "").split(
              /[\s;]+/u
            )
          );

          assert.isFalse(
            honeypotCspTokens.has("https://challenges.cloudflare.com")
          );

          const pageHtml = yield* Effect.promise(() => pageResponse.text());

          assert.isTrue(pageHtml.includes("Acme Weekly"));
          assert.isTrue(pageHtml.includes("One email every Friday."));
          assert.isTrue(pageHtml.includes("Join the list"));
          assert.isTrue(pageHtml.includes('name="website"'));

          yield* client.lists.updateSignupForm({
            params: { listId: listA.id, organizationId: org.id },
            payload: { enabled: false, slug: "acme-weekly" },
          });

          const unpublishedGet = yield* getSignup("/subscribe/acme-weekly");

          const unpublishedPost = yield* postSignup("acme-weekly", {
            email: uniqueEmail(),
          });

          assert.strictEqual(unpublishedGet.status, 404);
          assert.strictEqual(unpublishedPost.status, 404);
        })
    );

    it.effect(
      "subscribes single opt-in visitors, blocks honeypot bots, and validates email",
      () =>
        Effect.gen(function* singleOptInFlow() {
          const client = yield* signedInClient;

          const org = yield* client.organizations.create({
            payload: { name: "Single Opt-in Org" },
          });

          const list = yield* client.lists.create({
            payload: { doubleOptIn: false, name: "Updates" },
            params: { organizationId: org.id },
          });

          yield* client.lists.updateSignupForm({
            params: { listId: list.id, organizationId: org.id },
            payload: { enabled: true, slug: "single-opt-in-updates" },
          });

          const invalidEmail = yield* postSignup("single-opt-in-updates", {
            email: "not-an-email",
          });

          assert.strictEqual(invalidEmail.status, 400);

          const botEmail = uniqueEmail();

          const botAttempt = yield* postSignup("single-opt-in-updates", {
            email: botEmail,
            website: "https://bot.example",
          });

          assert.strictEqual(botAttempt.status, 400);

          const visitorEmail = uniqueEmail();

          const valid = yield* postSignup("single-opt-in-updates", {
            email: visitorEmail,
            website: "",
          });

          assert.strictEqual(valid.status, 303);
          assert.strictEqual(
            valid.headers.get("location"),
            "/subscribe/single-opt-in-updates?submitted=1"
          );

          const submittedPage = yield* getSignup(
            "/subscribe/single-opt-in-updates?submitted=1"
          );

          assert.strictEqual(submittedPage.status, 200);

          const submittedHtml = yield* Effect.promise(() =>
            submittedPage.text()
          );

          assert.isTrue(submittedHtml.includes("You’re subscribed."));

          const contacts = yield* client.contacts.list({
            params: { organizationId: org.id },
            query: {},
          });

          assert.strictEqual(contacts.total, 1);
          assert.strictEqual(contacts.contacts[0]?.email, visitorEmail);
          assert.strictEqual(
            contacts.contacts[0]?.subscriptions[0]?.status,
            "subscribed"
          );
          assert.strictEqual(
            contacts.contacts[0]?.subscriptions[0]?.consentSource,
            "signup-form"
          );
        })
    );

    it.effect(
      "creates pending Subscription and sends confirmation email on double opt-in Lists",
      () =>
        Effect.gen(function* doubleOptInFlow() {
          const client = yield* signedInClient;

          const org = yield* client.organizations.create({
            payload: { name: "Double Opt-in Org" },
          });

          yield* client.providerConnections.create({
            params: { organizationId: org.id },
            payload: smtpConnection,
          });

          const list = yield* client.lists.create({
            payload: { doubleOptIn: true, name: "Digest" },
            params: { organizationId: org.id },
          });

          yield* client.lists.updateSignupForm({
            params: { listId: list.id, organizationId: org.id },
            payload: { enabled: true, slug: "double-opt-in-digest" },
          });

          const visitorEmail = uniqueEmail();

          const response = yield* postSignup("double-opt-in-digest", {
            email: visitorEmail,
          });

          assert.strictEqual(response.status, 303);
          assert.strictEqual(
            response.headers.get("location"),
            "/subscribe/double-opt-in-digest?submitted=1"
          );

          const submittedPage = yield* getSignup(
            "/subscribe/double-opt-in-digest?submitted=1"
          );

          assert.strictEqual(submittedPage.status, 200);

          const submittedHtml = yield* Effect.promise(() =>
            submittedPage.text()
          );

          assert.isTrue(
            submittedHtml.includes(
              "Check your email to confirm your subscription."
            )
          );

          const beforeConfirm = yield* client.contacts.list({
            params: { organizationId: org.id },
            query: {},
          });

          assert.strictEqual(beforeConfirm.total, 1);
          assert.strictEqual(
            beforeConfirm.contacts[0]?.subscriptions[0]?.status,
            "pending"
          );
          assert.strictEqual(
            beforeConfirm.contacts[0]?.subscriptions[0]?.consentSource,
            null
          );

          const worker = yield* QueueWorker;

          yield* TestClock.withLive(worker.deliverAll);

          const outbox = yield* SmtpOutbox;

          const sent = (yield* outbox.sent).find(
            (record) => record.email.to === visitorEmail
          );

          assert.isDefined(sent);

          const confirmUrl = sent?.email.text?.match(CONFIRM_LINK)?.[0];

          assert.isDefined(confirmUrl);

          const fetch = yield* AppFetch;

          const confirmPost = yield* Effect.promise(() =>
            fetch(confirmUrl ?? "", {
              body: "from=page",
              headers: {
                "content-type": "application/x-www-form-urlencoded",
              },
              method: "POST",
              redirect: "manual",
            })
          );

          assert.strictEqual(confirmPost.status, 303);
          assertPublicPageHeaders(confirmPost.headers);
          assert.strictEqual(
            confirmPost.headers.get("location"),
            new URL(confirmUrl ?? assert.fail()).pathname +
              new URL(confirmUrl ?? assert.fail()).search
          );

          const afterConfirm = yield* client.contacts.list({
            params: { organizationId: org.id },
            query: {},
          });

          assert.strictEqual(
            afterConfirm.contacts[0]?.subscriptions[0]?.status,
            "subscribed"
          );
          assert.strictEqual(
            afterConfirm.contacts[0]?.subscriptions[0]?.consentSource,
            "double-opt-in"
          );
        })
    );

    it.effect(
      "never leaks or re-subscribes suppressed, opted-out, or already-subscribed addresses",
      () =>
        Effect.gen(function* privacyAndConsentSafety() {
          const client = yield* signedInClient;
          const sql = yield* SqlClient.SqlClient;

          const org = yield* client.organizations.create({
            payload: { name: "Consent Org" },
          });

          const list = yield* client.lists.create({
            payload: { doubleOptIn: false, name: "Product News" },
            params: { organizationId: org.id },
          });

          yield* client.lists.updateSignupForm({
            params: { listId: list.id, organizationId: org.id },
            payload: { enabled: true, slug: "consent-product-news" },
          });

          const suppressedEmail = uniqueEmail();

          yield* client.suppressions.add({
            params: { organizationId: org.id },
            payload: { emails: [suppressedEmail] },
          });

          const optedOutEmail = uniqueEmail();

          const optedOutContact = yield* client.contacts.create({
            params: { organizationId: org.id },
            payload: { email: optedOutEmail },
          });

          yield* sql`
          update contacts
          set opted_out_at = now()
          where id = ${ContactIdSchema.make(optedOutContact.id)}
        `;

          const unsubscribedEmail = uniqueEmail();

          const unsubscribedContact = yield* client.contacts.create({
            params: { organizationId: org.id },
            payload: { email: unsubscribedEmail, listIds: [list.id] },
          });

          yield* sql`
          update subscriptions
          set status = 'unsubscribed'
          where contact_id = ${ContactIdSchema.make(unsubscribedContact.id)}
            and list_id = ${list.id}
        `;

          const alreadySubscribedEmail = uniqueEmail();

          const alreadySubscribedContact = yield* client.contacts.create({
            params: { organizationId: org.id },
            payload: { email: alreadySubscribedEmail, listIds: [list.id] },
          });

          const initialConsentSource =
            alreadySubscribedContact.subscriptions[0]?.consentSource;

          const suppressedRes = yield* postSignup("consent-product-news", {
            email: suppressedEmail,
          });

          const optedOutRes = yield* postSignup("consent-product-news", {
            email: optedOutEmail,
          });

          const unsubscribedRes = yield* postSignup("consent-product-news", {
            email: unsubscribedEmail,
          });

          const alreadySubscribedRes = yield* postSignup(
            "consent-product-news",
            {
              email: alreadySubscribedEmail,
            }
          );

          for (const res of [
            suppressedRes,
            optedOutRes,
            unsubscribedRes,
            alreadySubscribedRes,
          ]) {
            assert.strictEqual(res.status, 303);
            assert.strictEqual(
              res.headers.get("location"),
              "/subscribe/consent-product-news?submitted=1"
            );
          }

          const alreadyAfter = yield* client.contacts.get({
            params: {
              contactId: alreadySubscribedContact.id,
              organizationId: org.id,
            },
          });

          assert.strictEqual(
            alreadyAfter.subscriptions[0]?.status,
            "subscribed"
          );
          assert.strictEqual(
            alreadyAfter.subscriptions[0]?.consentSource,
            initialConsentSource
          );

          yield* client.providerConnections.create({
            params: { organizationId: org.id },
            payload: smtpConnection,
          });

          const doiList = yield* client.lists.create({
            payload: { doubleOptIn: true, name: "Already Subscribed DOI" },
            params: { organizationId: org.id },
          });

          yield* client.lists.updateSignupForm({
            params: { listId: doiList.id, organizationId: org.id },
            payload: { enabled: true, slug: "consent-doi-news" },
          });

          const doiAlreadyEmail = uniqueEmail();

          const doiAlreadyContact = yield* client.contacts.create({
            params: { organizationId: org.id },
            payload: { email: doiAlreadyEmail, listIds: [doiList.id] },
          });

          yield* sql`
            update subscriptions
            set status = 'subscribed', consent_source = 'double-opt-in', consented_at = now()
            where contact_id = ${ContactIdSchema.make(doiAlreadyContact.id)}
              and list_id = ${doiList.id}
          `;

          const worker = yield* QueueWorker;
          yield* TestClock.withLive(worker.deliverAll);

          const sentBeforeDoiRepeat = (yield* (yield* SmtpOutbox).sent).filter(
            (record) => record.email.to === doiAlreadyEmail
          ).length;

          const doiRepeatRes = yield* postSignup("consent-doi-news", {
            email: doiAlreadyEmail,
          });

          assert.strictEqual(doiRepeatRes.status, 303);
          assert.strictEqual(
            doiRepeatRes.headers.get("location"),
            "/subscribe/consent-doi-news?submitted=1"
          );

          yield* TestClock.withLive(worker.deliverAll);

          const sentAfterDoiRepeat = (yield* (yield* SmtpOutbox).sent).filter(
            (record) => record.email.to === doiAlreadyEmail
          ).length;

          assert.strictEqual(sentAfterDoiRepeat, sentBeforeDoiRepeat);

          const suppressedLookup = yield* client.contacts.list({
            params: { organizationId: org.id },
            query: { search: suppressedEmail },
          });

          assert.strictEqual(suppressedLookup.total, 0);

          const optedOutAfter = yield* client.contacts.get({
            params: { contactId: optedOutContact.id, organizationId: org.id },
          });

          assert.strictEqual(optedOutAfter.subscriptions.length, 0);

          const [optedOutRow] = yield* sql<{
            readonly opted_out_at: Date | null;
          }>`
          select opted_out_at from contacts where id = ${optedOutContact.id}
        `;

          assert.isNotNull(optedOutRow?.opted_out_at ?? null);

          const unsubscribedAfter = yield* client.contacts.get({
            params: {
              contactId: unsubscribedContact.id,
              organizationId: org.id,
            },
          });

          assert.strictEqual(
            unsubscribedAfter.subscriptions[0]?.status,
            "unsubscribed"
          );
        })
    );

    it.effect(
      "rate limits signup form submissions to 10 per minute per IP",
      () =>
        Effect.gen(function* enforceRateLimit() {
          const client = yield* signedInClient;

          const org = yield* client.organizations.create({
            payload: { name: "Rate Limit Org" },
          });

          const list = yield* client.lists.create({
            payload: { doubleOptIn: false, name: "Alerts" },
            params: { organizationId: org.id },
          });

          yield* client.lists.updateSignupForm({
            params: { listId: list.id, organizationId: org.id },
            payload: { enabled: true, slug: "rate-limit-alerts" },
          });

          const sharedIp = uniqueIp();

          for (let attempt = 0; attempt < 10; attempt += 1) {
            const res = yield* postSignup(
              "rate-limit-alerts",
              { email: uniqueEmail() },
              sharedIp
            );

            assert.strictEqual(res.status, 303);
            assert.strictEqual(
              res.headers.get("location"),
              "/subscribe/rate-limit-alerts?submitted=1"
            );
          }

          const eleventh = yield* postSignup(
            "rate-limit-alerts",
            { email: uniqueEmail() },
            sharedIp
          );

          assert.strictEqual(eleventh.status, 429);

          const retryAfter = Number(eleventh.headers.get("retry-after"));

          assert.isTrue(Number.isFinite(retryAfter));
          assert.isAbove(retryAfter, 0);
          assert.isAtMost(retryAfter, 60);

          const differentIp = yield* postSignup(
            "rate-limit-alerts",
            { email: uniqueEmail() },
            uniqueIp()
          );

          assert.strictEqual(differentIp.status, 303);
          assert.strictEqual(
            differentIp.headers.get("location"),
            "/subscribe/rate-limit-alerts?submitted=1"
          );

          const sql = yield* SqlClient.SqlClient;

          yield* sql`
            update rate_limits
            set reset_at = reset_at - interval '61 seconds'
            where key = ${`signup-form:ip:${sharedIp}`}
          `;

          const afterWindow = yield* postSignup(
            "rate-limit-alerts",
            { email: uniqueEmail() },
            sharedIp
          );

          assert.strictEqual(afterWindow.status, 303);
          assert.strictEqual(
            afterWindow.headers.get("location"),
            "/subscribe/rate-limit-alerts?submitted=1"
          );
        })
    );
  }
);

const verifiedTurnstileTokens: string[] = [];

const HostedTurnstileApp = makeTestApp({
  captcha: Layer.succeed(Captcha, {
    authProvider: "turnstile",
    challenge: { kind: "turnstile", siteKey: "0x4HOSTEDSITEKEY" },
    siteKeys: { hcaptcha: null, turnstile: "0x4HOSTEDSITEKEY" },
    verify: (submission) =>
      Effect.sync(() => {
        verifiedTurnstileTokens.push(submission.token);

        return submission.token === "valid-turnstile-token";
      }),
    verifyProvider: (provider, submission) =>
      Effect.sync(() => {
        if (provider !== "turnstile") {
          return false;
        }

        verifiedTurnstileTokens.push(submission.token);

        return submission.token === "valid-turnstile-token";
      }),
  }),
  hosted: true,
  setupTurnstileToken: "valid-turnstile-token",
});

layer(HostedTurnstileApp, { timeout: 60_000 })(
  "hosted mode signup defaults and Turnstile",
  (it) => {
    it.effect(
      "defaults new Lists to double opt-in, checks typos before Turnstile verify, and requires Turnstile",
      () =>
        Effect.gen(function* hostedDefaults() {
          const client = yield* clientWithCookie(yield* InstanceAdminCookie);

          const org = yield* client.organizations.create({
            payload: { name: "Hosted Org" },
          });

          const defaultList = yield* client.lists.create({
            payload: { name: "Hosted Default" },
            params: { organizationId: org.id },
          });

          assert.isTrue(defaultList.doubleOptIn);

          const turnedOff = yield* client.lists.update({
            params: { listId: defaultList.id, organizationId: org.id },
            payload: { doubleOptIn: false, name: "Hosted Default" },
          });

          assert.isFalse(turnedOff.doubleOptIn);

          const form = yield* client.lists.updateSignupForm({
            params: { listId: defaultList.id, organizationId: org.id },
            payload: { enabled: true, slug: "hosted-default" },
          });

          assert.strictEqual(form.captchaMode, "turnstile");
          assert.isTrue(
            form.embedHtml?.includes('data-sitekey="0x4HOSTEDSITEKEY"') ?? false
          );

          const pageResponse = yield* getSignup("/subscribe/hosted-default");

          assert.strictEqual(pageResponse.status, 200);

          const turnstileCspTokens = new Set(
            (pageResponse.headers.get("content-security-policy") ?? "").split(
              /[\s;]+/u
            )
          );

          assert.isTrue(
            turnstileCspTokens.has("https://challenges.cloudflare.com")
          );

          const beforeVerifyCalls = verifiedTurnstileTokens.length;
          const typoIp = uniqueIp();

          const typoResponse = yield* postSignup(
            "hosted-default",
            {
              email: "alex@gamil.com",
              [TURNSTILE_RESPONSE_FIELD]: "single-use-turnstile-token",
            },
            typoIp
          );

          assert.strictEqual(typoResponse.status, 200);
          const typoHtml = yield* Effect.promise(() => typoResponse.text());

          assert.include(typoHtml, "Did you mean ");
          assert.include(typoHtml, "alex@gmail.com");
          assert.strictEqual(verifiedTurnstileTokens.length, beforeVerifyCalls);

          const formHtml = typoHtml.slice(typoHtml.indexOf("<form"));
          const submitIndex = formHtml.indexOf("mq-public-action");
          const slotIndex = formHtml.indexOf('id="signup-typo-slot"');

          assert.isAbove(submitIndex, -1);
          assert.isAbove(slotIndex, submitIndex);

          const missingToken = yield* postSignup(
            "hosted-default",
            {
              email: uniqueEmail(),
            },
            typoIp
          );

          assert.strictEqual(missingToken.status, 400);
          assert.strictEqual(
            verifiedTurnstileTokens.length,
            beforeVerifyCalls + 1
          );

          const validTokenEmail = uniqueEmail();

          const withValidToken = yield* postSignup(
            "hosted-default",
            {
              email: validTokenEmail,
              [TURNSTILE_RESPONSE_FIELD]: "valid-turnstile-token",
            },
            typoIp
          );

          assert.strictEqual(withValidToken.status, 303);
          assert.strictEqual(
            withValidToken.headers.get("location"),
            "/subscribe/hosted-default?submitted=1"
          );

          const contacts = yield* client.contacts.list({
            params: { organizationId: org.id },
            query: { search: validTokenEmail },
          });

          assert.strictEqual(contacts.total, 1);
          assert.strictEqual(
            contacts.contacts[0]?.subscriptions[0]?.status,
            "subscribed"
          );

          for (let attempt = 3; attempt < 10; attempt += 1) {
            const filler = yield* postSignup(
              "hosted-default",
              { email: `user-${attempt}@gamil.com` },
              typoIp
            );

            assert.strictEqual(filler.status, 200);
          }

          const rateLimitedTypo = yield* postSignup(
            "hosted-default",
            { email: "eleventh@gamil.com" },
            typoIp
          );

          assert.strictEqual(rateLimitedTypo.status, 429);
          assert.strictEqual(
            verifiedTurnstileTokens.length,
            beforeVerifyCalls + 2
          );
        })
    );
  }
);
