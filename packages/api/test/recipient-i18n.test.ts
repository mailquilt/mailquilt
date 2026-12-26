import { assert, layer } from "@effect/vitest";
import { SmtpOutbox } from "@repo/core/testing";
import {
  GERMAN_IMPRESSUM_TEMPLATE,
  RECIPIENT_CONFIRMATION_EMAIL_COPY,
} from "@repo/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import {
  invitationDetailsFor,
  signedInClient,
  signUpVerified,
  uniqueEmail,
  uniqueIp,
} from "./accounts.ts";
import {
  assertPublicPageHeaders,
  newList,
  open,
  sendCampaign,
} from "./campaign-emails.ts";
import {
  APP_URL,
  AppFetch,
  QueueWorker,
  TestApp,
  TRUSTED_IP_HEADER,
} from "./harness.ts";

const UNSUBSCRIBE_LINK = /href="(?<url>[^"]+\/unsubscribe\?token=[^"]+)"/u;
const PREFERENCES_LINK = /href="(?<url>[^"]+\/preferences\?token=[^"]+)"/u;
const CONFIRM_LINK = /href="(?<url>[^"]+\/confirm\?token=[^"]+)"/u;

const SIGNUP_GET_CACHE_CONTROL =
  "public, max-age=60, stale-while-revalidate=300";

const pathFromLink = (html: string | undefined, pattern: RegExp) => {
  const raw = (html?.match(pattern)?.groups?.url ?? "").replaceAll(
    "&amp;",
    "&"
  );

  const url = new URL(raw);

  return `${url.pathname}${url.search}`;
};

layer(TestApp, { timeout: "60 seconds" })(
  "recipient-facing i18n, RTL, and legal footer",
  (it) => {
    it.effect(
      "updates recipient locale and legal footer, localizes campaign footers and public pages (including RTL), and localizes default DOI confirmations while preserving custom copy",
      () =>
        Effect.gen(function* verifyRecipientI18nEndToEnd() {
          const client = yield* signedInClient;

          const organization = yield* client.organizations.create({
            payload: { name: "Nordlicht GmbH" },
          });

          const params = { organizationId: organization.id };
          const owner = { client, params };

          assert.strictEqual(organization.recipientLocale, "en");
          assert.isNull(organization.legalFooter);

          const updatedDe = yield* client.organizations.updateRecipientSettings(
            {
              params,
              payload: {
                legalFooter: GERMAN_IMPRESSUM_TEMPLATE,
                recipientLocale: "de",
              },
            }
          );

          assert.strictEqual(updatedDe.recipientLocale, "de");
          assert.strictEqual(updatedDe.legalFooter, GERMAN_IMPRESSUM_TEMPLATE);

          const list = yield* newList(owner, "Neuigkeiten");

          const [deCampaignEmail] = yield* sendCampaign(owner, list.id, [
            "kunde@example.com",
          ]);

          assert.isDefined(deCampaignEmail);
          assert.include(deCampaignEmail.html ?? "", '<html lang="de">');
          assert.include(
            deCampaignEmail.html ?? "",
            "Möchten Sie diese E-Mails nicht mehr erhalten?"
          );
          assert.include(deCampaignEmail.html ?? "", "Abmelden");
          assert.include(deCampaignEmail.html ?? "", "Einstellungen verwalten");
          assert.include(deCampaignEmail.html ?? "", "Angaben gemäß § 5 DDG");
          assert.include(deCampaignEmail.text ?? "", "Angaben gemäß § 5 DDG");

          const unsubPath = pathFromLink(
            deCampaignEmail.html,
            UNSUBSCRIBE_LINK
          );

          const prefsPath = pathFromLink(
            deCampaignEmail.html,
            PREFERENCES_LINK
          );

          const deUnsub = yield* open(unsubPath);

          assert.strictEqual(deUnsub.status, 200);
          assert.include(
            deUnsub.html,
            '<html lang="de" dir="ltr" data-theme="mailquilt">'
          );
          assert.include(deUnsub.html, "Von Neuigkeiten abmelden?");
          assert.include(deUnsub.html, "Einstellungen verwalten");

          const dePrefs = yield* open(prefsPath);

          assert.strictEqual(dePrefs.status, 200);
          assert.include(
            dePrefs.html,
            '<html lang="de" dir="ltr" data-theme="mailquilt">'
          );
          assert.include(
            dePrefs.html,
            "Wählen Sie aus, was Sie erhalten möchten"
          );

          const doiDefaultList = yield* client.lists.create({
            params,
            payload: { doubleOptIn: true, name: "Standard DOI" },
          });

          const doiCustomList = yield* client.lists.create({
            params,
            payload: {
              confirmationEmail: {
                body: "Eigener Bestätigungstext",
                subject: "Eigener Betreff",
              },
              doubleOptIn: true,
              name: "Custom DOI",
            },
          });

          yield* client.lists.updateSignupForm({
            params: {
              ...params,
              listId: doiDefaultList.id,
            },
            payload: {
              enabled: true,
              slug: "nordlicht-news",
            },
          });

          const appFetch = yield* AppFetch;

          const deSignupRes = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/subscribe/nordlicht-news`)
          );

          assertPublicPageHeaders(deSignupRes.headers, {
            cacheControl: SIGNUP_GET_CACHE_CONTROL,
          });

          const deSignupHtml = yield* Effect.promise(() => deSignupRes.text());

          assert.strictEqual(deSignupRes.status, 200);
          assert.include(
            deSignupHtml,
            '<html lang="de" dir="ltr" data-theme="mailquilt">'
          );
          assert.include(deSignupHtml, "E-Mail-Adresse");
          assert.include(deSignupHtml, "Anmelden");

          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;

          yield* client.contacts.create({
            params,
            payload: {
              email: "doi-default@example.com",
              listIds: [doiDefaultList.id],
            },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const defaultDoiEntry = (yield* outbox.sent).find(
            (entry) => entry.email.to === "doi-default@example.com"
          );

          assert.isDefined(defaultDoiEntry);
          assert.strictEqual(
            defaultDoiEntry.email.subject,
            RECIPIENT_CONFIRMATION_EMAIL_COPY.de.subject
          );
          assert.include(
            defaultDoiEntry.email.html ?? "",
            '<html lang="de" dir="ltr">'
          );
          assert.include(
            defaultDoiEntry.email.html ?? "",
            RECIPIENT_CONFIRMATION_EMAIL_COPY.de.buttonLabel
          );
          assert.include(
            defaultDoiEntry.email.html ?? "",
            "Angaben gemäß § 5 DDG"
          );

          const confirmPath = pathFromLink(
            defaultDoiEntry.email.html,
            CONFIRM_LINK
          );

          const deConfirm = yield* open(confirmPath);

          assert.strictEqual(deConfirm.status, 200);
          assert.include(
            deConfirm.html,
            '<html lang="de" dir="ltr" data-theme="mailquilt">'
          );
          assert.include(deConfirm.html, "Anmeldung bestätigen");

          yield* client.contacts.create({
            params,
            payload: {
              email: "doi-custom@example.com",
              listIds: [doiCustomList.id],
            },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const customDoiEntry = (yield* outbox.sent).find(
            (entry) => entry.email.to === "doi-custom@example.com"
          );

          assert.isDefined(customDoiEntry);
          assert.strictEqual(customDoiEntry.email.subject, "Eigener Betreff");
          assert.include(
            customDoiEntry.email.html ?? "",
            "Eigener Bestätigungstext"
          );
          assert.include(
            customDoiEntry.email.html ?? "",
            RECIPIENT_CONFIRMATION_EMAIL_COPY.de.buttonLabel
          );

          const updatedAr = yield* client.organizations.updateRecipientSettings(
            {
              params,
              payload: {
                legalFooter: null,
                recipientLocale: "ar",
              },
            }
          );

          assert.strictEqual(updatedAr.recipientLocale, "ar");
          assert.isNull(updatedAr.legalFooter);

          const arUnsub = yield* open(unsubPath);

          assert.strictEqual(arUnsub.status, 200);
          assert.include(
            arUnsub.html,
            '<html lang="ar" dir="rtl" data-theme="mailquilt">'
          );
          assert.include(
            arUnsub.html,
            '<footer class="mq-public-footer" dir="ltr" lang="en">'
          );
          assert.include(arUnsub.html, "إلغاء الاشتراك");

          const arSignupRes = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/subscribe/nordlicht-news`)
          );

          assertPublicPageHeaders(arSignupRes.headers, {
            cacheControl: SIGNUP_GET_CACHE_CONTROL,
          });

          const arSignupHtml = yield* Effect.promise(() => arSignupRes.text());

          assert.strictEqual(arSignupRes.status, 200);
          assert.include(
            arSignupHtml,
            '<html lang="ar" dir="rtl" data-theme="mailquilt">'
          );
          assert.include(arSignupHtml, "البريد الإلكتروني");

          const arInvalidRes = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/subscribe/nordlicht-news`, {
              body: "email=not-an-email",
              headers: {
                "content-type": "application/x-www-form-urlencoded",
                [TRUSTED_IP_HEADER]: uniqueIp(),
              },
              method: "POST",
              redirect: "manual",
            })
          );

          assertPublicPageHeaders(arInvalidRes.headers);

          const arInvalidHtml = yield* Effect.promise(() =>
            arInvalidRes.text()
          );

          assert.strictEqual(arInvalidRes.status, 400);
          assert.include(
            arInvalidHtml,
            '<html lang="ar" dir="rtl" data-theme="mailquilt">'
          );
          assert.include(arInvalidHtml, "name@example.com");
        })
    );

    it.effect(
      "falls back to 'en' when Postgres stores an unknown future BCP-47 locale across organizations and invitation acceptance",
      () =>
        Effect.gen(function* verifyUnknownFutureLocaleFallback() {
          const owner = yield* signedInClient;
          const sql = yield* SqlClient.SqlClient;

          const organization = yield* owner.organizations.create({
            payload: { name: "Rolling Upgrade Org" },
          });

          yield* sql`
            update organizations
            set recipient_locale = 'sw'
            where id = ${organization.id}
          `;

          const listed = yield* owner.organizations.list();

          const fetched = yield* owner.organizations.get({
            params: { organizationId: organization.id },
          });

          assert.strictEqual(listed[0]?.recipientLocale, "en");
          assert.strictEqual(fetched.recipientLocale, "en");

          const inviteeEmail = uniqueEmail();
          const invitee = yield* signUpVerified(inviteeEmail);

          yield* owner.invitations.create({
            params: { organizationId: organization.id },
            payload: { email: inviteeEmail, role: "member" },
          });

          const { token } = yield* invitationDetailsFor(inviteeEmail);

          const joined = yield* invitee.invitations.accept({
            payload: { token },
          });

          assert.strictEqual(joined.id, organization.id);
          assert.strictEqual(joined.recipientLocale, "en");
        })
    );
  }
);
