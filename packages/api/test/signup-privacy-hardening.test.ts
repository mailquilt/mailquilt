import { assert, layer } from "@effect/vitest";
import { Captcha } from "@repo/core";
import { SmtpOutbox, SystemMailerOutbox } from "@repo/core/testing";
import { DateTime, Effect, Layer, Redacted } from "effect";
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

const INVITE_LINK =
  /https?:\/\/\S+\/invitations\/accept\?token=(?<token>[^\s"<]+)/u;

const VALID_CAPTCHA_TOKEN = "valid-hosted-captcha-token";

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
  ip = uniqueIp()
) =>
  Effect.gen(function* submitPublicSignup() {
    const fetch = yield* AppFetch;
    const body = new URLSearchParams();

    for (const [key, value] of entries) {
      body.append(key, value);
    }

    const response = yield* Effect.promise(() =>
      fetch(`${APP_URL}/subscribe/${encodeURIComponent(slug)}`, {
        body: body.toString(),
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

const confirmViaPost = (confirmUrl: string) =>
  Effect.gen(function* postConfirm() {
    const fetch = yield* AppFetch;

    const response = yield* Effect.promise(() =>
      fetch(confirmUrl, {
        body: "from=page",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          [TRUSTED_IP_HEADER]: uniqueIp(),
        },
        method: "POST",
        redirect: "manual",
      })
    );

    assertPublicPageHeaders(response.headers);

    return response;
  });

layer(TestApp, { timeout: 90_000 })(
  "signup form privacy hardening and double opt-in deferral (Postgres)",
  (it) => {
    it.effect(
      "defers tracking opt-in, locale, custom fields, contact.created webhook, and field_changed triggers until /confirm on double opt-in lists",
      () =>
        Effect.gen(function* testDoubleOptInDeferral() {
          const client = yield* signedInClient;
          const outbox = yield* SmtpOutbox;
          const queueWorker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          const org = yield* client.organizations.create({
            payload: { name: "DOI Deferral Org" },
          });

          const params = { organizationId: org.id };

          yield* client.providerConnections.create({
            params,
            payload: smtpConnection,
          });

          yield* client.organizations.updateTrackingPrivacyProfile({
            params,
            payload: { trackingPrivacyProfile: "strict_default_off" },
          });

          const list = yield* client.lists.create({
            params,
            payload: { doubleOptIn: true, name: "Weekly DOI" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "company", name: "Company", type: "text" },
          });

          yield* client.lists.updateSignupForm({
            params: { ...params, listId: list.id },
            payload: {
              enabled: true,
              fields: [{ fieldKey: "company", label: null, required: false }],
              showTrackingOptIn: true,
              slug: "doi-deferral-list",
              spamProtection: "none",
            },
          });

          const createdWebhook = yield* client.outboundWebhooks.create({
            params,
            payload: {
              description: "Contact creation watcher",
              events: ["contact.created"],
              url: "https://hooks.example.test/contact-created",
            },
          });

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "wait_1",
                steps: [
                  {
                    id: "wait_1",
                    kind: "wait",
                    nextStepId: null,
                    schedule: { amount: 1, kind: "duration", unit: "days" },
                  },
                ],
                trigger: {
                  fieldKey: "company",
                  kind: "field_changed",
                  reEntry: "always",
                  value: null,
                },
              },
              name: "Company field watcher",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          const email = uniqueEmail();

          const res = yield* postForm("doi-deferral-list", [
            ["email", email],
            ["field_company", "Deferred Corp"],
            ["locale", "fr-CA"],
            ["tracking_opt_in", "true"],
          ]);

          assert.strictEqual(res.status, 303);

          yield* TestClock.withLive(queueWorker.deliverAll);

          const [beforeContact] = (yield* client.contacts.list({
            params,
            query: { search: email },
          })).contacts;

          assert.isDefined(beforeContact);

          if (beforeContact === undefined) {
            return;
          }

          assert.isNull(beforeContact.openPixelAllowed);
          assert.isNull(beforeContact.clickProfilingAllowed);
          assert.isNull(beforeContact.locale);
          assert.deepStrictEqual(beforeContact.fields, {});
          assert.strictEqual(beforeContact.subscriptions[0]?.status, "pending");

          const pendingRows = yield* sql<{
            readonly pending_signup_state: unknown;
          }>`
            select pending_signup_state
            from subscriptions
            where organization_id = ${org.id}
              and list_id = ${list.id}
              and contact_id = ${beforeContact.id}
          `;

          assert.deepStrictEqual(pendingRows[0]?.pending_signup_state, {
            contactCreated: true,
            customFields: { company: "Deferred Corp" },
            locale: "fr-CA",
            trackingOptIn: true,
          });

          const beforeDeliveries = yield* sql<{ readonly id: string }>`
            select id from outbound_webhook_deliveries
            where organization_id = ${org.id}
              and webhook_id = ${createdWebhook.webhook.id}
          `;

          assert.lengthOf(beforeDeliveries, 0);

          const beforeRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: {},
          });

          assert.strictEqual(beforeRuns.total, 0);

          const sentConfirm = (yield* outbox.sent).find(
            (record) => record.email.to.toLowerCase() === email.toLowerCase()
          );

          assert.isDefined(sentConfirm);

          const confirmUrl = CONFIRM_LINK.exec(
            sentConfirm?.email.text ?? ""
          )?.[0];

          assert.isDefined(confirmUrl);

          const confirmRes = yield* confirmViaPost(confirmUrl ?? "");

          assert.strictEqual(confirmRes.status, 303);

          const afterContact = yield* client.contacts.get({
            params: { ...params, contactId: beforeContact.id },
          });

          assert.strictEqual(
            afterContact.subscriptions[0]?.status,
            "subscribed"
          );
          assert.strictEqual(
            afterContact.subscriptions[0]?.legalBasis,
            "express"
          );
          assert.isTrue(afterContact.openPixelAllowed);
          assert.isTrue(afterContact.clickProfilingAllowed);
          assert.strictEqual(afterContact.locale, "fr-CA");
          assert.deepStrictEqual(afterContact.fields, {
            company: "Deferred Corp",
          });

          const clearedRows = yield* sql<{
            readonly pending_signup_state: unknown;
          }>`
            select pending_signup_state
            from subscriptions
            where organization_id = ${org.id}
              and list_id = ${list.id}
              and contact_id = ${beforeContact.id}
          `;

          assert.isNull(clearedRows[0]?.pending_signup_state);

          const afterDeliveries = yield* sql<{ readonly event_type: string }>`
            select event_type from outbound_webhook_deliveries
            where organization_id = ${org.id}
              and webhook_id = ${createdWebhook.webhook.id}
          `;

          assert.lengthOf(afterDeliveries, 1);
          assert.strictEqual(afterDeliveries[0]?.event_type, "contact.created");

          const afterRuns = yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: {},
          });

          assert.strictEqual(afterRuns.total, 1);

          const exported = yield* client.contacts.exportContact({
            params: { ...params, contactId: beforeContact.id },
          });

          const doiArtifact = exported.body.consentArtifacts.find(
            (artifact) => artifact.kind === "double_opt_in"
          );

          assert.isDefined(doiArtifact);
          assert.strictEqual(doiArtifact?.payload.trackingOptIn, true);

          const trackingEvent = exported.body.consentEvents.find(
            (event) => event.action === "tracking_consent_updated"
          );

          assert.isDefined(trackingEvent);
          assert.strictEqual(trackingEvent?.source, "double-opt-in");

          yield* client.organizations.delete({ params });
        })
    );

    it.effect(
      "never upgrades implied consent or mutates existing contacts on single opt-in forms, while honoring tracking opt-in for brand-new single opt-in contacts",
      () =>
        Effect.gen(function* testSingleOptInGuards() {
          const client = yield* signedInClient;

          const org = yield* client.organizations.create({
            payload: { name: "Single Opt-In Guard Org" },
          });

          const params = { organizationId: org.id };

          const listA = yield* client.lists.create({
            params,
            payload: { doubleOptIn: false, name: "SOI Primary" },
          });

          const listB = yield* client.lists.create({
            params,
            payload: { doubleOptIn: false, name: "SOI Secondary" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "company", name: "Company", type: "text" },
          });

          yield* client.lists.updateSignupForm({
            params: { ...params, listId: listA.id },
            payload: {
              enabled: true,
              fields: [{ fieldKey: "company", label: null, required: false }],
              showTrackingOptIn: true,
              slug: "soi-guard-primary",
              spamProtection: "none",
            },
          });

          yield* client.lists.updateSignupForm({
            params: { ...params, listId: listB.id },
            payload: {
              enabled: true,
              fields: [{ fieldKey: "company", label: null, required: false }],
              showTrackingOptIn: true,
              slug: "soi-guard-secondary",
              spamProtection: "none",
            },
          });

          const brandNewEmail = uniqueEmail();

          const newRes = yield* postForm("soi-guard-primary", [
            ["email", brandNewEmail],
            ["field_company", "New Co"],
            ["locale", "de"],
            ["tracking_opt_in", "true"],
          ]);

          assert.strictEqual(newRes.status, 303);

          const [newContact] = (yield* client.contacts.list({
            params,
            query: { search: brandNewEmail },
          })).contacts;

          assert.isDefined(newContact);
          assert.isTrue(newContact?.openPixelAllowed);
          assert.isTrue(newContact?.clickProfilingAllowed);
          assert.strictEqual(newContact?.locale, "de");
          assert.deepStrictEqual(newContact?.fields, { company: "New Co" });

          const existingImpliedEmail = uniqueEmail();
          const expiry = DateTime.makeUnsafe("2025-01-01T00:00:00.000Z");

          const existingContact = yield* client.contacts.create({
            params,
            payload: {
              consentExpiresAt: expiry,
              email: existingImpliedEmail,
              legalBasis: "implied_inquiry",
              listIds: [listA.id],
            },
          });

          assert.isNull(existingContact.openPixelAllowed);
          assert.isNull(existingContact.clickProfilingAllowed);
          assert.isNull(existingContact.locale);

          const upgradeAttemptRes = yield* postForm("soi-guard-primary", [
            ["email", existingImpliedEmail],
            ["field_company", "Injected Co"],
            ["locale", "fr"],
            ["tracking_opt_in", "true"],
          ]);

          assert.strictEqual(upgradeAttemptRes.status, 303);

          const afterSameList = yield* client.contacts.get({
            params: { ...params, contactId: existingContact.id },
          });

          assert.strictEqual(
            afterSameList.subscriptions[0]?.legalBasis,
            "implied_inquiry"
          );
          assert.isNotNull(afterSameList.subscriptions[0]?.consentExpiresAt);
          assert.isNull(afterSameList.openPixelAllowed);
          assert.isNull(afterSameList.clickProfilingAllowed);
          assert.isNull(afterSameList.locale);
          assert.deepStrictEqual(afterSameList.fields, {});

          const joinSecondaryRes = yield* postForm("soi-guard-secondary", [
            ["email", existingImpliedEmail],
            ["field_company", "Injected Secondary"],
            ["locale", "fr"],
            ["tracking_opt_in", "true"],
          ]);

          assert.strictEqual(joinSecondaryRes.status, 303);

          const afterSecondary = yield* client.contacts.get({
            params: { ...params, contactId: existingContact.id },
          });

          assert.isNull(afterSecondary.openPixelAllowed);
          assert.isNull(afterSecondary.clickProfilingAllowed);
          assert.isNull(afterSecondary.locale);
          assert.deepStrictEqual(afterSecondary.fields, {});

          const exportedExisting = yield* client.contacts.exportContact({
            params: { ...params, contactId: existingContact.id },
          });

          assert.isFalse(
            exportedExisting.body.consentEvents.some(
              (event) =>
                event.action === "reconfirmed" ||
                event.action === "tracking_consent_updated"
            )
          );

          const secondaryArtifact = exportedExisting.body.consentArtifacts.find(
            (artifact) =>
              artifact.kind === "signup_form" &&
              artifact.payload.listId === listB.id
          );

          assert.isDefined(secondaryArtifact);
          assert.isUndefined(secondaryArtifact?.payload.trackingOptIn);

          yield* client.organizations.delete({ params });
        })
    );

    it.effect(
      "upgrades existing implied-consent subscribers via double opt-in confirmation email and never overrides explicit false tracking opt-outs",
      () =>
        Effect.gen(function* testDoiImpliedUpgradeAndExplicitOptOut() {
          const client = yield* signedInClient;
          const fetch = yield* AppFetch;
          const outbox = yield* SmtpOutbox;
          const queueWorker = yield* QueueWorker;

          const org = yield* client.organizations.create({
            payload: { name: "DOI Implied Upgrade Org" },
          });

          const params = { organizationId: org.id };

          yield* client.providerConnections.create({
            params,
            payload: smtpConnection,
          });

          const list = yield* client.lists.create({
            params,
            payload: { doubleOptIn: false, name: "CASL DOI List" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "company", name: "Company", type: "text" },
          });

          const impliedEmail = uniqueEmail();

          const impliedContact = yield* client.contacts.create({
            params,
            payload: {
              consentExpiresAt: DateTime.makeUnsafe("2025-02-01T00:00:00.000Z"),
              email: impliedEmail,
              legalBasis: "implied_purchase",
              listIds: [list.id],
            },
          });

          yield* client.lists.update({
            params: { ...params, listId: list.id },
            payload: { doubleOptIn: true, name: "CASL DOI List" },
          });

          yield* client.lists.updateSignupForm({
            params: { ...params, listId: list.id },
            payload: {
              enabled: true,
              fields: [{ fieldKey: "company", label: null, required: false }],
              showTrackingOptIn: true,
              slug: "casl-doi-upgrade",
              spamProtection: "none",
            },
          });

          const upgradeRes = yield* postForm("casl-doi-upgrade", [
            ["email", impliedEmail],
            ["field_company", "Upgraded Co"],
            ["locale", "fr-CA"],
            ["tracking_opt_in", "true"],
          ]);

          assert.strictEqual(upgradeRes.status, 303);

          yield* TestClock.withLive(queueWorker.deliverAll);

          const beforeConfirm = yield* client.contacts.get({
            params: { ...params, contactId: impliedContact.id },
          });

          assert.strictEqual(
            beforeConfirm.subscriptions[0]?.legalBasis,
            "implied_purchase"
          );
          assert.isNull(beforeConfirm.openPixelAllowed);
          assert.isNull(beforeConfirm.locale);
          assert.deepStrictEqual(beforeConfirm.fields, {});

          const upgradeMail = (yield* outbox.sent).find(
            (record) =>
              record.email.to.toLowerCase() === impliedEmail.toLowerCase()
          );

          assert.isDefined(upgradeMail);

          const confirmUrl = CONFIRM_LINK.exec(
            upgradeMail?.email.text ?? ""
          )?.[0];

          assert.isDefined(confirmUrl);

          const getConfirmRes = yield* Effect.promise(() =>
            fetch(confirmUrl ?? "")
          );

          assert.strictEqual(getConfirmRes.status, 200);

          const getConfirmHtml = yield* Effect.promise(() =>
            getConfirmRes.text()
          );

          assert.include(getConfirmHtml, 'name="from" value="page"');

          const postConfirmRes = yield* confirmViaPost(confirmUrl ?? "");

          assert.strictEqual(postConfirmRes.status, 303);

          const afterConfirm = yield* client.contacts.get({
            params: { ...params, contactId: impliedContact.id },
          });

          assert.strictEqual(
            afterConfirm.subscriptions[0]?.status,
            "subscribed"
          );
          assert.strictEqual(
            afterConfirm.subscriptions[0]?.legalBasis,
            "express"
          );
          assert.isNull(afterConfirm.subscriptions[0]?.consentExpiresAt);
          assert.isTrue(afterConfirm.openPixelAllowed);
          assert.isTrue(afterConfirm.clickProfilingAllowed);
          assert.strictEqual(afterConfirm.locale, "fr-CA");
          assert.deepStrictEqual(afterConfirm.fields, {
            company: "Upgraded Co",
          });

          const upgradeEvents = yield* client.contacts.consentEvents({
            params: { ...params, contactId: impliedContact.id },
          });

          assert.isTrue(
            upgradeEvents.some(
              (event) =>
                event.action === "reconfirmed" &&
                event.source === "double-opt-in"
            )
          );

          const optedOutTrackingEmail = uniqueEmail();

          const optedOutContact = yield* client.contacts.create({
            params,
            payload: {
              clickProfilingAllowed: false,
              email: optedOutTrackingEmail,
              openPixelAllowed: false,
            },
          });

          const optOutSignupRes = yield* postForm("casl-doi-upgrade", [
            ["email", optedOutTrackingEmail],
            ["tracking_opt_in", "true"],
          ]);

          assert.strictEqual(optOutSignupRes.status, 303);

          yield* TestClock.withLive(queueWorker.deliverAll);

          const optOutMail = (yield* outbox.sent).find(
            (record) =>
              record.email.to.toLowerCase() ===
              optedOutTrackingEmail.toLowerCase()
          );

          assert.isDefined(optOutMail);

          const optOutConfirmUrl = CONFIRM_LINK.exec(
            optOutMail?.email.text ?? ""
          )?.[0];

          assert.isDefined(optOutConfirmUrl);

          const optOutConfirmRes = yield* confirmViaPost(
            optOutConfirmUrl ?? ""
          );

          assert.strictEqual(optOutConfirmRes.status, 303);

          const afterOptOutConfirm = yield* client.contacts.get({
            params: { ...params, contactId: optedOutContact.id },
          });

          assert.isFalse(afterOptOutConfirm.openPixelAllowed);
          assert.isFalse(afterOptOutConfirm.clickProfilingAllowed);

          const optOutExport = yield* client.contacts.exportContact({
            params: { ...params, contactId: optedOutContact.id },
          });

          for (const artifact of optOutExport.body.consentArtifacts) {
            assert.isUndefined(artifact.payload.trackingOptIn);
          }

          yield* client.organizations.delete({ params });
        })
    );
  }
);

const recordedHostedCaptcha: Parameters<typeof Captcha.Service.verify>[0][] =
  [];

const RecordingHostedCaptcha = Layer.succeed(Captcha, {
  authProvider: "turnstile" as const,
  challenge: { kind: "turnstile" as const, siteKey: "test-site-key" },
  siteKeys: { hcaptcha: null, turnstile: "test-site-key" },
  verify: (submission) =>
    Effect.sync(() => {
      recordedHostedCaptcha.push(submission);

      return submission.token === VALID_CAPTCHA_TOKEN;
    }),
  verifyProvider: () => Effect.succeed(false),
});

layer(
  makeTestApp({
    captcha: RecordingHostedCaptcha,
    hosted: true,
    setupTurnstileToken: VALID_CAPTCHA_TOKEN,
  }),
  { timeout: 90_000 }
)("hosted captcha expectedHostname enforcement (Postgres)", (it) => {
  it.effect(
    "passes APP_URL hostname as expectedHostname on Better Auth sign-up and invitation acceptNewAccount",
    () =>
      Effect.gen(function* testHostedCaptchaExpectedHostname() {
        const expectedHostname = new URL(APP_URL).hostname;
        const fetch = yield* AppFetch;
        const adminCookie = yield* InstanceAdminCookie;
        const systemOutbox = yield* SystemMailerOutbox;

        recordedHostedCaptcha.length = 0;

        const signUpRes = yield* Effect.promise(() =>
          fetch(`${APP_URL}/api/auth/sign-up/email`, {
            body: JSON.stringify({
              email: uniqueEmail(),
              name: "Hostname Check",
              password: "correct-horse-battery-staple",
            }),
            headers: {
              "content-type": "application/json",
              [TRUSTED_IP_HEADER]: uniqueIp(),
              "x-turnstile-token": VALID_CAPTCHA_TOKEN,
            },
            method: "POST",
          })
        );

        assert.strictEqual(signUpRes.status, 200);
        assert.isAbove(recordedHostedCaptcha.length, 0);
        assert.strictEqual(
          recordedHostedCaptcha.at(-1)?.expectedHostname,
          expectedHostname
        );

        const adminClient = yield* clientWithCookie(adminCookie);

        const org = yield* adminClient.organizations.create({
          payload: { name: "Invite Hostname Org" },
        });

        const inviteeEmail = uniqueEmail();

        yield* adminClient.invitations.create({
          params: { organizationId: org.id },
          payload: { email: inviteeEmail, role: "member" },
        });

        const inviteMail = (yield* systemOutbox.sent).find(
          (mail) => mail.to.toLowerCase() === inviteeEmail.toLowerCase()
        );

        assert.isDefined(inviteMail);

        const rawToken = INVITE_LINK.exec(inviteMail?.text ?? "")?.groups
          ?.token;

        assert.isDefined(rawToken);

        const inviteToken = decodeURIComponent(rawToken ?? "");
        const countBeforeInvite = recordedHostedCaptcha.length;

        const acceptRes = yield* Effect.promise(() =>
          fetch(`${APP_URL}/api/invitations/accept-new-account`, {
            body: JSON.stringify({
              name: "Invited Member",
              password: "correct-horse-battery-staple",
              token: inviteToken,
              turnstileToken: VALID_CAPTCHA_TOKEN,
            }),
            headers: {
              "content-type": "application/json",
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
            method: "POST",
          })
        );

        assert.strictEqual(acceptRes.status, 201);
        assert.strictEqual(recordedHostedCaptcha.length, countBeforeInvite + 1);
        assert.strictEqual(
          recordedHostedCaptcha.at(-1)?.expectedHostname,
          expectedHostname
        );
      })
  );
});
