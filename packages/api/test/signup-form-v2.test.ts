import { createHash } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import {
  ALTCHA_FIELD_NAME,
  AltchaChallengeSchema,
  SignedTokens,
  SIGNUP_ALTCHA_SCRIPT_PATH,
  solveAltchaChallenge,
} from "@repo/core";
import { SmtpOutbox } from "@repo/core/testing";
import {
  canonicalizeConsentArtifactPayload,
  ContactGdprExport,
} from "@repo/domain";
import { Effect, Redacted, Schema } from "effect";
import { TestClock } from "effect/testing";

import { signedInClient, uniqueEmail, uniqueIp } from "./accounts.ts";
import { assertPublicPageHeaders } from "./campaign-emails.ts";
import {
  APP_URL,
  AppFetch,
  QueueWorker,
  TestApp,
  TRUSTED_IP_HEADER,
} from "./harness.ts";

const CONFIRM_LINK = /https?:\/\/\S+\/confirm\?token=[^\s"<]+/u;

const decodeAltchaChallenge = Schema.decodeUnknownEffect(AltchaChallengeSchema);

const decodeGdprExport = Schema.decodeUnknownEffect(
  Schema.toCodecJson(ContactGdprExport)
);

const smtpConnection = {
  credentials: {
    password: Redacted.make("smtp-password"),
    username: Redacted.make("smtp-user"),
  },
  from: { email: "hello@example.com", name: "Acme" },
  name: "Primary SMTP",
  smtp: { host: "smtp.example.com", port: 587, security: "starttls" as const },
};

const postForm = (
  slug: string,
  entries: readonly (readonly [string, string])[],
  ip = uniqueIp(),
  extraHeaders: Readonly<Record<string, string>> = {}
) =>
  Effect.gen(function* submitV2Form() {
    const fetch = yield* AppFetch;
    const params = new URLSearchParams();

    for (const [key, value] of entries) {
      params.append(key, value);
    }

    const response = yield* Effect.promise(() =>
      fetch(`${APP_URL}/subscribe/${encodeURIComponent(slug)}`, {
        body: params.toString(),
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          [TRUSTED_IP_HEADER]: ip,
          ...extraHeaders,
        },
        method: "POST",
        redirect: "manual",
      })
    );

    assertPublicPageHeaders(response.headers);

    return response;
  });

layer(TestApp, { timeout: 90_000 })(
  "Signup Form v2, self-hosted ALTCHA, and immutable consent_artifacts",
  (it) => {
    it.effect(
      "supports custom fields, query prefill, multi-list opt-in, UTMs, HTTPS redirects, self-hosted ALTCHA replay protection, and immutable consent_artifacts in GDPR exports",
      () =>
        Effect.gen(function* testSignupFormV2EndToEnd() {
          const client = yield* signedInClient;
          const fetch = yield* AppFetch;
          const outbox = yield* SmtpOutbox;
          const queueWorker = yield* QueueWorker;

          const org = yield* client.organizations.create({
            payload: { name: "Nordic Press" },
          });

          const params = { organizationId: org.id };

          yield* client.providerConnections.create({
            params,
            payload: smtpConnection,
          });

          yield* client.organizations.updateRecipientSettings({
            params,
            payload: {
              legalFooter: "Nordic Press GmbH, Musterstrasse 1, Berlin",
              recipientLocale: "de",
            },
          });

          const primaryList = yield* client.lists.create({
            params,
            payload: { doubleOptIn: true, name: "Weekly Briefing" },
          });

          const extraListA = yield* client.lists.create({
            params,
            payload: { doubleOptIn: false, name: "Product Releases" },
          });

          const extraListB = yield* client.lists.create({
            params,
            payload: { doubleOptIn: false, name: "Events" },
          });

          const privateList = yield* client.lists.create({
            params,
            payload: { doubleOptIn: false, name: "Internal VIP" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "first_name", name: "First name", type: "text" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "team_size", name: "Team size", type: "number" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "start_date", name: "Start date", type: "date" },
          });

          yield* client.contactFields.create({
            params,
            payload: {
              key: "partner_ok",
              name: "Partner offers",
              type: "boolean",
            },
          });

          const selfAdditionalErr = yield* client.lists
            .updateSignupForm({
              params: { ...params, listId: primaryList.id },
              payload: {
                additionalListIds: [primaryList.id],
                enabled: false,
                slug: null,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            selfAdditionalErr._tag,
            "SignupFormInvalidAdditionalList"
          );

          const unknownFieldErr = yield* client.lists
            .updateSignupForm({
              params: { ...params, listId: primaryList.id },
              payload: {
                enabled: false,
                fields: [
                  { fieldKey: "does_not_exist", label: null, required: true },
                ],
                slug: null,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(unknownFieldErr._tag, "SignupFormInvalidField");

          const saved = yield* client.lists.updateSignupForm({
            params: { ...params, listId: primaryList.id },
            payload: {
              additionalListIds: [extraListA.id, extraListB.id],
              captureUtm: true,
              showTrackingOptIn: false,
              consentText:
                "I agree to receive Weekly Briefing emails and understand I can unsubscribe at any time.",
              enabled: true,
              fields: [
                { fieldKey: "first_name", label: "Vorname", required: true },
                { fieldKey: "team_size", label: null, required: false },
                { fieldKey: "start_date", label: null, required: false },
                { fieldKey: "partner_ok", label: null, required: false },
              ],
              heading: "Nordic Dispatch",
              redirectUrl: "https://nordicpress.example/thanks?src=mailquilt",
              slug: "nordic-dispatch",
              spamProtection: "altcha",
            },
          });

          assert.strictEqual(saved.captchaMode, "altcha");
          assert.strictEqual(saved.spamProtection, "altcha");
          assert.strictEqual(
            saved.altchaChallengeUrl,
            `${APP_URL}/subscribe/nordic-dispatch/challenge`
          );
          assert.include(saved.embedHtml ?? "", 'class="mq-altcha"');
          assert.include(saved.embedHtml ?? "", SIGNUP_ALTCHA_SCRIPT_PATH);
          assert.notInclude(saved.embedHtml ?? "", "challenges.cloudflare.com");

          const altchaJsRes = yield* Effect.promise(() =>
            fetch(`${APP_URL}${SIGNUP_ALTCHA_SCRIPT_PATH}`)
          );

          assert.strictEqual(altchaJsRes.status, 200);
          assert.include(
            altchaJsRes.headers.get("cache-control") ?? "",
            "immutable"
          );

          const prefillRes = yield* Effect.promise(() =>
            fetch(
              `${APP_URL}/subscribe/nordic-dispatch?email=ada%40example.com&first_name=%3Cscript%3Ealert(1)%3C%2Fscript%3E&utm_source=blog&utm_campaign=launch`
            )
          );

          assert.strictEqual(prefillRes.status, 200);
          assertPublicPageHeaders(prefillRes.headers);
          assert.strictEqual(
            prefillRes.headers.get("cache-control"),
            "no-store"
          );

          const prefillHtml = yield* Effect.promise(() => prefillRes.text());

          assert.include(prefillHtml, 'value="ada@example.com"');
          assert.notInclude(prefillHtml, "<script>alert(1)</script>");
          assert.include(prefillHtml, "&lt;script&gt;alert(1)&lt;/script&gt;");
          assert.include(prefillHtml, 'name="utm_source" value="blog"');
          assert.include(prefillHtml, 'name="utm_campaign" value="launch"');
          assert.include(prefillHtml, 'class="mq-altcha"');
          assert.include(prefillHtml, SIGNUP_ALTCHA_SCRIPT_PATH);
          assert.notInclude(prefillHtml, "challenges.cloudflare.com");
          assert.include(prefillHtml, "Product Releases");
          assert.include(prefillHtml, "Events");

          const challengeRes = yield* Effect.promise(() =>
            fetch(`${APP_URL}/subscribe/nordic-dispatch/challenge`, {
              headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
            })
          );

          assert.strictEqual(challengeRes.status, 200);
          assert.strictEqual(
            challengeRes.headers.get("cache-control"),
            "no-store"
          );
          assert.isNull(challengeRes.headers.get("set-cookie"));

          const challenge = yield* decodeAltchaChallenge(
            yield* Effect.promise(() => challengeRes.json())
          );

          const solvedPayload = solveAltchaChallenge(challenge);

          assert.isNotNull(solvedPayload);

          if (solvedPayload === null) {
            return;
          }

          const subscriberEmail = uniqueEmail();

          const missingRequiredRes = yield* postForm("nordic-dispatch", [
            ["email", subscriberEmail],
            ["field_team_size", "not-a-number"],
            [ALTCHA_FIELD_NAME, solvedPayload],
          ]);

          assert.strictEqual(missingRequiredRes.status, 400);

          const missingAltchaRes = yield* postForm("nordic-dispatch", [
            ["email", subscriberEmail],
            ["field_first_name", "Ada"],
          ]);

          assert.strictEqual(missingAltchaRes.status, 400);

          const okRes = yield* postForm(
            "nordic-dispatch",
            [
              ["email", subscriberEmail],
              ["field_first_name", "Ada"],
              ["field_team_size", "14"],
              ["field_start_date", "2026-12-26"],
              ["field_partner_ok", "true"],
              ["additional_list_ids", extraListA.id],
              ["additional_list_ids", privateList.id],
              ["utm_source", "blog"],
              ["utm_medium", "article"],
              ["utm_campaign", "winter-2026"],
              [ALTCHA_FIELD_NAME, solvedPayload],
            ],
            uniqueIp(),
            { "user-agent": "MailquiltTestBrowser/1.0" }
          );

          assert.strictEqual(okRes.status, 303);
          assert.strictEqual(
            okRes.headers.get("location"),
            "https://nordicpress.example/thanks?src=mailquilt"
          );

          const replayRes = yield* postForm("nordic-dispatch", [
            ["email", uniqueEmail()],
            ["field_first_name", "Grace"],
            [ALTCHA_FIELD_NAME, solvedPayload],
          ]);

          assert.strictEqual(replayRes.status, 400);

          const secondChallengeRes = yield* Effect.promise(() =>
            fetch(`${APP_URL}/subscribe/nordic-dispatch/challenge`, {
              headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
            })
          );

          const secondChallenge = yield* decodeAltchaChallenge(
            yield* Effect.promise(() => secondChallengeRes.json())
          );

          const secondSolved = solveAltchaChallenge(secondChallenge);

          assert.isNotNull(secondSolved);

          if (secondSolved === null) {
            return;
          }

          const secondEmail = uniqueEmail();

          const secondOkRes = yield* postForm("nordic-dispatch", [
            ["email", secondEmail],
            ["field_first_name", "Linus"],
            [ALTCHA_FIELD_NAME, secondSolved],
          ]);

          assert.strictEqual(secondOkRes.status, 303);

          const signedTokens = yield* SignedTokens;
          const expiredSalt = "deadbeef0000?expires=1&";

          const expiredChallengeHash = createHash("sha256")
            .update(`${expiredSalt}0`)
            .digest("hex");

          const expiredSignature = yield* signedTokens.sign(
            "altcha-challenge",
            expiredChallengeHash
          );

          const expiredPayload = Buffer.from(
            JSON.stringify({
              algorithm: "SHA-256",
              challenge: expiredChallengeHash,
              number: 0,
              salt: expiredSalt,
              signature: expiredSignature,
            }),
            "utf-8"
          ).toString("base64");

          const expiredRes = yield* postForm("nordic-dispatch", [
            ["email", uniqueEmail()],
            ["field_first_name", "Expired"],
            [ALTCHA_FIELD_NAME, expiredPayload],
          ]);

          assert.strictEqual(expiredRes.status, 400);

          yield* TestClock.withLive(queueWorker.deliverAll);

          const listed = yield* client.contacts.list({
            params,
            query: { search: subscriberEmail },
          });

          const [contact] = listed.contacts;

          assert.isDefined(contact);

          if (contact === undefined) {
            return;
          }

          assert.deepStrictEqual(contact.fields, {
            first_name: "Ada",
            partner_ok: true,
            start_date: "2026-12-26",
            team_size: 14,
          });

          const subByList = new Map(
            contact.subscriptions.map((sub) => [sub.listId, sub.status])
          );

          assert.strictEqual(subByList.get(primaryList.id), "pending");
          assert.strictEqual(subByList.get(extraListA.id), "subscribed");
          assert.isUndefined(subByList.get(extraListB.id));
          assert.isUndefined(subByList.get(privateList.id));

          const sentMails = yield* outbox.sent;

          const sentConfirm = sentMails.find(
            (record) =>
              record.email.to.toLowerCase() === subscriberEmail.toLowerCase()
          );

          assert.isDefined(sentConfirm);

          const confirmUrl = CONFIRM_LINK.exec(
            sentConfirm?.email.text ?? ""
          )?.[0];

          assert.isDefined(confirmUrl);

          const confirmPost = yield* Effect.promise(() =>
            fetch(confirmUrl ?? "", {
              body: "from=page",
              headers: {
                "content-type": "application/x-www-form-urlencoded",
                [TRUSTED_IP_HEADER]: uniqueIp(),
              },
              method: "POST",
              redirect: "manual",
            })
          );

          assert.strictEqual(confirmPost.status, 303);

          const secondListed = yield* client.contacts.list({
            params,
            query: { search: secondEmail },
          });

          const [secondContact] = secondListed.contacts;

          assert.isDefined(secondContact);

          const secondEvents = yield* client.contacts.consentEvents({
            params: { ...params, contactId: secondContact?.id ?? contact.id },
          });

          const exported = yield* client.contacts.exportContact({
            params: { ...params, contactId: contact.id },
          });

          const decodedExport = yield* decodeGdprExport(
            Schema.encodeSync(Schema.toCodecJson(ContactGdprExport))(
              exported.body
            )
          );

          assert.strictEqual(decodedExport.consentEvents.length, 3);
          assert.strictEqual(decodedExport.consentArtifacts.length, 3);

          const subscribedPrimaryEvent = decodedExport.consentEvents.find(
            (event) =>
              event.action === "subscribed" && event.listId === primaryList.id
          );

          const subscribedExtraEvent = decodedExport.consentEvents.find(
            (event) =>
              event.action === "subscribed" && event.listId === extraListA.id
          );

          const signupArtifact = decodedExport.consentArtifacts.find(
            (artifact) =>
              artifact.id === subscribedPrimaryEvent?.consentArtifactId
          );

          const extraSignupArtifact = decodedExport.consentArtifacts.find(
            (artifact) =>
              artifact.id === subscribedExtraEvent?.consentArtifactId
          );

          const doiArtifact = decodedExport.consentArtifacts.find(
            (artifact) => artifact.kind === "double_opt_in"
          );

          assert.isDefined(signupArtifact);
          assert.isDefined(extraSignupArtifact);
          assert.isDefined(doiArtifact);

          if (
            signupArtifact === undefined ||
            extraSignupArtifact === undefined ||
            doiArtifact === undefined
          ) {
            return;
          }

          assert.notStrictEqual(signupArtifact.id, extraSignupArtifact.id);
          assert.isNull(extraSignupArtifact.payload.confirmationEmail);

          assert.strictEqual(
            signupArtifact.sha256,
            createHash("sha256")
              .update(
                canonicalizeConsentArtifactPayload(signupArtifact.payload),
                "utf-8"
              )
              .digest("hex")
          );

          assert.strictEqual(
            signupArtifact.payload.consentText,
            "I agree to receive Weekly Briefing emails and understand I can unsubscribe at any time."
          );
          assert.strictEqual(signupArtifact.payload.locale, "de");
          assert.strictEqual(
            signupArtifact.payload.legalFooter,
            "Nordic Press GmbH, Musterstrasse 1, Berlin"
          );
          assert.isNotNull(signupArtifact.payload.confirmationEmail);
          assert.strictEqual(signupArtifact.payload.collectedFields.length, 5);
          assert.strictEqual(signupArtifact.payload.additionalLists.length, 2);

          assert.strictEqual(
            secondEvents[0]?.consentArtifactId,
            signupArtifact.id
          );

          assert.strictEqual(
            subscribedPrimaryEvent?.consentArtifactId,
            signupArtifact.id
          );
          assert.deepStrictEqual(subscribedPrimaryEvent?.utm, {
            campaign: "winter-2026",
            medium: "article",
            source: "blog",
          });

          const confirmedEvent = decodedExport.consentEvents.find(
            (event) => event.action === "confirmed"
          );

          assert.strictEqual(confirmedEvent?.consentArtifactId, doiArtifact.id);
          assert.isNotNull(doiArtifact.payload.confirmationEmail);

          yield* client.organizations.delete({ params });
        })
    );

    it.effect(
      "never overwrites existing Contact custom fields on anonymous re-submit and leaves unsubscribed Contacts untouched",
      () =>
        Effect.gen(function* testSignupCustomFieldOverwriteProtection() {
          const client = yield* signedInClient;

          const org = yield* client.organizations.create({
            payload: { name: "Field Guard Org" },
          });

          const params = { organizationId: org.id };

          const list = yield* client.lists.create({
            params,
            payload: { doubleOptIn: false, name: "Updates" },
          });

          const bonusList = yield* client.lists.create({
            params,
            payload: { doubleOptIn: false, name: "Bonus" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "first_name", name: "First name", type: "text" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "company", name: "Company", type: "text" },
          });

          yield* client.lists.updateSignupForm({
            params: { ...params, listId: list.id },
            payload: {
              additionalListIds: [bonusList.id],
              enabled: true,
              fields: [
                { fieldKey: "first_name", label: null, required: false },
                { fieldKey: "company", label: null, required: false },
              ],
              slug: "field-guard-updates",
              spamProtection: "none",
            },
          });

          const freshEmail = uniqueEmail();

          const freshRes = yield* postForm("field-guard-updates", [
            ["email", freshEmail],
            ["field_first_name", "Ada"],
          ]);

          assert.strictEqual(freshRes.status, 303);

          const [freshContact] = (yield* client.contacts.list({
            params,
            query: { search: freshEmail },
          })).contacts;

          assert.isDefined(freshContact);
          assert.deepStrictEqual(freshContact?.fields, { first_name: "Ada" });

          const resubmitSameList = yield* postForm("field-guard-updates", [
            ["email", freshEmail],
            ["field_first_name", "Spoofed"],
            ["field_company", "Injected Corp"],
          ]);

          assert.strictEqual(resubmitSameList.status, 303);

          const [afterSameList] = (yield* client.contacts.list({
            params,
            query: { search: freshEmail },
          })).contacts;

          assert.deepStrictEqual(afterSameList?.fields, { first_name: "Ada" });

          const subscribeBonus = yield* postForm("field-guard-updates", [
            ["email", freshEmail],
            ["field_first_name", "Still Spoofed"],
            ["field_company", "Analytical Engines"],
            ["additional_list_ids", bonusList.id],
          ]);

          assert.strictEqual(subscribeBonus.status, 303);

          const [afterBonus] = (yield* client.contacts.list({
            params,
            query: { search: freshEmail },
          })).contacts;

          assert.deepStrictEqual(afterBonus?.fields, {
            company: "Analytical Engines",
            first_name: "Ada",
          });

          const unsubEmail = uniqueEmail();

          const unsubCreated = yield* client.contacts.create({
            params,
            payload: {
              email: unsubEmail,
              fields: { first_name: "Grace" },
              listIds: [list.id],
            },
          });

          yield* client.contacts.unsubscribe({
            params: {
              ...params,
              contactId: unsubCreated.id,
              listId: list.id,
            },
          });

          const unsubResubmit = yield* postForm("field-guard-updates", [
            ["email", unsubEmail],
            ["field_first_name", "Overwritten"],
            ["field_company", "Unauthorized"],
          ]);

          assert.strictEqual(unsubResubmit.status, 303);

          const [afterUnsubResubmit] = (yield* client.contacts.list({
            params,
            query: { search: unsubEmail },
          })).contacts;

          assert.deepStrictEqual(afterUnsubResubmit?.fields, {
            first_name: "Grace",
          });

          yield* client.organizations.delete({ params });
        })
    );

    it.effect(
      "invalidates cached /subscribe/:slug when a custom field is renamed or deleted",
      () =>
        Effect.gen(function* testContactFieldCacheInvalidation() {
          const client = yield* signedInClient;
          const fetch = yield* AppFetch;

          const org = yield* client.organizations.create({
            payload: { name: "Cache Bust Org" },
          });

          const params = { organizationId: org.id };

          const list = yield* client.lists.create({
            params,
            payload: { doubleOptIn: false, name: "Digest" },
          });

          const field = yield* client.contactFields.create({
            params,
            payload: { key: "role_title", name: "Job title", type: "text" },
          });

          yield* client.lists.updateSignupForm({
            params: { ...params, listId: list.id },
            payload: {
              enabled: true,
              fields: [{ fieldKey: "role_title", label: null, required: true }],
              slug: "cache-bust-digest",
              spamProtection: "none",
            },
          });

          const fetchPageHtml = () =>
            Effect.promise(async () => {
              const res = await fetch(`${APP_URL}/subscribe/cache-bust-digest`);

              return res.text();
            });

          const firstHtml = yield* fetchPageHtml();

          assert.include(firstHtml, "Job title");
          assert.include(firstHtml, 'name="field_role_title"');

          yield* client.contactFields.update({
            params: { ...params, contactFieldId: field.id },
            payload: { name: "Role or department" },
          });

          const renamedHtml = yield* fetchPageHtml();

          assert.include(renamedHtml, "Role or department");
          assert.notInclude(renamedHtml, "Job title");

          yield* client.contactFields.remove({
            params: { ...params, contactFieldId: field.id },
          });

          const deletedHtml = yield* fetchPageHtml();

          assert.notInclude(deletedHtml, 'name="field_role_title"');
          assert.notInclude(deletedHtml, "Role or department");

          yield* client.organizations.delete({ params });
        })
    );
  }
);
