import { assert, layer } from "@effect/vitest";
import type { TelemetryCaptureInput } from "@repo/core";
import { TelemetryOutbox } from "@repo/core/testing";
import {
  ContactEmail,
  DomainName,
  EmailAddress,
  PersonName,
} from "@repo/domain";
import { Effect, Redacted } from "effect";

import {
  adminClient,
  clientWithCookie,
  sessionCookie,
  signedInClient,
  signIn,
  signUp,
  uniqueEmail,
  uniqueIp,
  verificationLinkFor,
  PASSWORD,
} from "./accounts.ts";
import {
  ApiClient,
  APP_URL,
  AppFetch,
  makeTestApp,
  QueueWorker,
} from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

layer(makeTestApp(), { timeout: "2 minutes" })(
  "server-side telemetry end-to-end",
  (test) => {
    test.effect(
      "captures core activation funnel events without PII and emits zero events on public pages",
      () =>
        Effect.gen(function* checkActivationFunnel() {
          const outbox = yield* TelemetryOutbox;
          const worker = yield* QueueWorker;
          const fetchApp = yield* AppFetch;

          const initialEvents = yield* outbox.events;

          assert.isTrue(
            initialEvents.some((event) => event.event === "instance_set_up")
          );

          yield* outbox.clear;

          const client = yield* signedInClient;
          const secretEmail = ContactEmail.make(uniqueEmail());
          const domain = DomainName.make("telemetry-send.example");

          const org = yield* client.organizations.create({
            payload: { name: "Secret Org Name" },
          });

          const params = { organizationId: org.id };

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "42 Secret Street\nLondon" },
          });

          const sendingDomain = yield* addReadySendingDomain(
            { client, params },
            domain
          );

          yield* client.sendingDomains.check({
            params: {
              organizationId: org.id,
              sendingDomainId: sendingDomain.id,
            },
          });

          const connection = yield* client.providerConnections.create({
            params,
            payload: {
              from: { email: `news@${domain}`, name: "Secret Sender" },
              name: "Primary SMTP",
              provider: "smtp",
              smtp: {
                host: "smtp.example.com",
                port: 587,
                security: "starttls",
              },
            },
          });

          const list = yield* client.lists.create({
            params,
            payload: { name: "Secret List" },
          });

          const contact = yield* client.contacts.create({
            params,
            payload: { email: secretEmail },
          });

          yield* client.lists.addContacts({
            params: { listId: list.id, organizationId: org.id },
            payload: { contactIds: [contact.id] },
          });

          const template = yield* client.templates.create({
            params,
            payload: {
              format: "html",
              html: "<p>Hello secret content</p>",
              name: "Secret Template",
              subject: "Secret Subject",
            },
          });

          yield* client.templates.update({
            params: { organizationId: org.id, templateId: template.id },
            payload: {
              format: "html",
              html: "<p>Updated secret content</p>",
              name: "Secret Template Updated",
              subject: "Updated Secret Subject",
            },
          });

          const campaign = yield* client.templates.createCampaign({
            params: { organizationId: org.id, templateId: template.id },
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}`, name: "Secret Sender" },
              listIds: [list.id],
              providerConnectionId: connection.id,
            },
          });

          yield* client.campaigns.send({
            params: { campaignId: campaign.id, organizationId: org.id },
          });
          yield* worker.deliverAll;

          const captured = yield* outbox.events;
          const names = captured.map((entry) => entry.event);

          for (const expected of [
            "account_signed_up",
            "organization_created",
            "organization_postal_address_set",
            "sending_domain_added",
            "sending_domain_checked",
            "provider_connection_created",
            "list_created",
            "template_created",
            "template_updated",
            "campaign_created",
            "campaign_started",
            "campaign_completed",
          ] as const) {
            assert.include(names, expected);
          }

          for (const entry of captured) {
            assert.isUndefined(entry.userId);
            assert.isUndefined(entry.billingAccountId);
          }

          const campaignCreated = captured.find(
            (entry) => entry.event === "campaign_created"
          );

          assert.deepStrictEqual(campaignCreated?.properties, {
            from_template: true,
            template_format: "html",
          });

          const campaignCompleted = captured.find(
            (entry) => entry.event === "campaign_completed"
          );

          assert.strictEqual(campaignCompleted?.dedupKey, campaign.id);
          assert.deepStrictEqual(campaignCompleted?.properties, {
            duration_bucket: "<5s",
            failed_bucket: "0",
            had_failures: false,
            provider: "smtp",
            sent_bucket: "1",
          });

          const serializedProps = JSON.stringify(
            captured.map((entry) => entry.properties)
          );

          for (const forbidden of [
            secretEmail,
            domain,
            "Secret Org Name",
            "Secret Street",
            "Secret Sender",
            "Secret List",
            "Secret Template",
            "Secret Subject",
            "Hello secret content",
          ]) {
            assert.notInclude(serializedProps, forbidden);
          }

          yield* outbox.clear;

          yield* client.lists.updateSignupForm({
            params: { listId: list.id, organizationId: org.id },
            payload: {
              buttonLabel: "Subscribe",
              description: "Weekly notes",
              enabled: true,
              heading: "Join our list",
              slug: "telemetry-list",
              successMessage: "Check your inbox",
            },
          });

          yield* client.lists.updateSignupForm({
            params: { listId: list.id, organizationId: org.id },
            payload: {
              buttonLabel: "Subscribe",
              description: "Updated weekly notes",
              enabled: true,
              heading: "Join our list today",
              slug: "telemetry-list",
              successMessage: "Check your inbox",
            },
          });

          const signupFormEvents = (yield* outbox.events).filter(
            (entry) => entry.event === "signup_form_toggled"
          );

          assert.strictEqual(signupFormEvents.length, 1);
          assert.deepStrictEqual(signupFormEvents[0]?.properties, {
            enabled: true,
          });

          yield* outbox.clear;

          const privacyResponse = yield* Effect.promise(() =>
            fetchApp(`${APP_URL}/legal/privacy`)
          );

          assert.strictEqual(privacyResponse.status, 200);

          const privacyHtml = yield* Effect.promise(() =>
            privacyResponse.text()
          );

          assert.notInclude(privacyHtml, "PostHog");
          assert.deepStrictEqual(yield* outbox.events, []);
        })
    );

    test.effect(
      "lets only the instance admin toggle telemetry via Instance Settings and immediately suppresses/resumes events",
      () =>
        Effect.gen(function* checkTelemetryToggle() {
          const outbox = yield* TelemetryOutbox;
          const admin = yield* adminClient;
          const nonAdmin = yield* signedInClient;

          const initial = yield* admin.instance.settings();

          assert.deepStrictEqual(initial.telemetry, {
            enabled: true,
            source: "settings",
          });

          const denied = yield* Effect.flip(
            nonAdmin.instance.updateTelemetry({ payload: { enabled: false } })
          );

          assert.strictEqual(denied._tag, "InstanceAdminRequired");

          const disabled = yield* admin.instance.updateTelemetry({
            payload: { enabled: false },
          });

          assert.deepStrictEqual(disabled.telemetry, {
            enabled: false,
            source: "settings",
          });

          yield* outbox.clear;

          yield* admin.organizations.create({
            payload: { name: "Quiet Org" },
          });

          assert.deepStrictEqual(yield* outbox.events, []);

          const reenabled = yield* admin.instance.updateTelemetry({
            payload: { enabled: true },
          });

          assert.deepStrictEqual(reenabled.telemetry, {
            enabled: true,
            source: "settings",
          });

          yield* admin.organizations.create({
            payload: { name: "Tracked Org" },
          });

          assert.include(
            (yield* outbox.events).map((entry) => entry.event),
            "organization_created"
          );
        })
    );
  }
);

layer(makeTestApp({ install: "fresh" }), { timeout: "2 minutes" })(
  "first-run setup telemetry opt-out",
  (test) => {
    test.effect(
      "respects telemetryEnabled: false during setup without emitting instance_set_up",
      () =>
        Effect.gen(function* checkSetupOptOut() {
          const api = yield* ApiClient;
          const outbox = yield* TelemetryOutbox;

          yield* api.instance.setUp({
            payload: {
              email: EmailAddress.make("founder@example.com"),
              name: PersonName.make("Founder"),
              password: Redacted.make("a very strong founder password"),
              telemetryEnabled: false,
            },
          });

          assert.deepStrictEqual(yield* outbox.events, []);
        })
    );
  }
);

layer(makeTestApp({ telemetryDisabledByEnvironment: true }), {
  timeout: "2 minutes",
})("telemetry disabled by environment", (test) => {
  test.effect(
    "reports source: environment and refuses updates with TelemetryDisabledByEnvironment",
    () =>
      Effect.gen(function* checkEnvOverride() {
        const admin = yield* adminClient;
        const status = yield* admin.instance.status();

        assert.isTrue(status.telemetryEnvDisabled);

        const settings = yield* admin.instance.settings();

        assert.deepStrictEqual(settings.telemetry, {
          enabled: false,
          source: "environment",
        });

        const refused = yield* Effect.flip(
          admin.instance.updateTelemetry({ payload: { enabled: true } })
        );

        assert.strictEqual(refused._tag, "TelemetryDisabledByEnvironment");
      })
  );
});

const assertNoForbiddenStrings = (
  captured: readonly TelemetryCaptureInput[],
  forbiddenValues: readonly string[]
) => {
  const serializedProps = JSON.stringify(
    captured.map((entry) => entry.properties)
  );

  for (const forbidden of forbiddenValues) {
    assert.notInclude(serializedProps, forbidden);
  }
};

const assertHostedFunnelEvents = (
  captured: readonly TelemetryCaptureInput[],
  expected: {
    readonly domain: string;
    readonly email: string;
    readonly organizationId: string;
  }
) => {
  const signUpEvent = captured.find(
    (entry) => entry.event === "account_signed_up"
  );

  const verifiedEvents = captured.filter(
    (entry) => entry.event === "email_verified"
  );

  const orgCreated = captured.find(
    (entry) => entry.event === "organization_created"
  );

  const { userId } = signUpEvent ?? {};

  assert.isDefined(userId);
  assert.isUndefined(signUpEvent?.billingAccountId);
  assert.strictEqual(verifiedEvents.length, 1);
  assert.strictEqual(verifiedEvents[0]?.userId, userId);
  assert.strictEqual(verifiedEvents[0]?.dedupKey, userId);
  assert.strictEqual(orgCreated?.organizationId, expected.organizationId);
  assert.strictEqual(orgCreated?.userId, userId);
  assert.isDefined(orgCreated?.billingAccountId);

  const templateCreated = captured.find(
    (entry) => entry.event === "template_created"
  );

  const templateUpdated = captured.find(
    (entry) => entry.event === "template_updated"
  );

  const trxSent = captured.find(
    (entry) => entry.event === "transactional_message_sent"
  );

  const automationActivated = captured.filter(
    (entry) => entry.event === "automation_activated"
  );

  assert.strictEqual(templateCreated?.organizationId, expected.organizationId);
  assert.strictEqual(templateCreated?.userId, userId);
  assert.strictEqual(templateUpdated?.organizationId, expected.organizationId);
  assert.strictEqual(templateUpdated?.userId, userId);
  assert.deepStrictEqual(templateUpdated?.properties, { format: "html" });
  assert.strictEqual(trxSent?.organizationId, expected.organizationId);
  assert.strictEqual(
    trxSent?.dedupKey,
    `first-transactional:${expected.organizationId}`
  );
  assert.deepStrictEqual(trxSent?.properties, { provider: "smtp" });
  assert.strictEqual(automationActivated.length, 2);
  assert.deepStrictEqual(
    automationActivated.map((entry) => entry.properties),
    [{ via: "publish" }, { via: "resume" }]
  );
  assert.deepStrictEqual(
    automationActivated.map((entry) => entry.userId),
    [userId, userId]
  );

  assertNoForbiddenStrings(captured, [
    expected.email,
    expected.domain,
    "buyer@example.com",
    "Hosted Funnel Secret Org",
    "Hosted Secret Template",
    "Hosted Updated Subject",
    "Receipt Secret Subject",
    "Hosted Welcome",
  ]);
};

layer(
  makeTestApp({
    hosted: true,
    publicPagesUrl: "https://pages.mailquilt.test",
  }),
  { timeout: "2 minutes" }
)("hosted privacy page disclosure", (test) => {
  test.effect(
    "discloses anonymous server-side product analytics on hosted /legal/privacy without emitting telemetry",
    () =>
      Effect.gen(function* checkHostedPrivacy() {
        const fetchApp = yield* AppFetch;
        const outbox = yield* TelemetryOutbox;

        yield* outbox.clear;

        const response = yield* Effect.promise(() =>
          fetchApp("https://pages.mailquilt.test/legal/privacy")
        );

        assert.strictEqual(response.status, 200);
        const html = yield* Effect.promise(() => response.text());

        assert.include(html, "Product analytics");
        assert.include(html, "PostHog");
        assert.include(html, "POSTHOG_HOST");
        assert.include(html, "Public recipient pages are never tracked.");
        assert.deepStrictEqual(yield* outbox.events, []);
      })
  );

  test.effect(
    "emits hosted activation funnel events with opaque userId and billingAccountId and zero PII",
    () =>
      Effect.gen(function* checkHostedActivationFunnel() {
        const outbox = yield* TelemetryOutbox;
        const worker = yield* QueueWorker;
        const fetchApp = yield* AppFetch;

        yield* outbox.clear;

        const email = uniqueEmail();
        const domain = DomainName.make("hosted-funnel.example");
        const signedUp = yield* signUp(email);

        assert.strictEqual(signedUp.status, 200);

        const verificationUrl = yield* verificationLinkFor(email);

        if (verificationUrl === undefined) {
          return assert.fail("Expected verification email link");
        }

        const firstVerify = yield* Effect.promise(() =>
          fetchApp(verificationUrl, { redirect: "manual" })
        );

        assert.isBelow(firstVerify.status, 400);

        const repeatVerify = yield* Effect.promise(() =>
          fetchApp(verificationUrl, { redirect: "manual" })
        );

        assert.isBelow(repeatVerify.status, 400);

        const signedIn = yield* signIn(email, PASSWORD, uniqueIp());

        assert.strictEqual(signedIn.status, 200);

        const client = yield* clientWithCookie(sessionCookie(signedIn));

        const org = yield* client.organizations.create({
          payload: {
            name: "Hosted Funnel Secret Org",
            onboardingGoal: "transactional_api",
          },
        });

        const params = { organizationId: org.id };

        yield* client.organizations.updatePostalAddress({
          params,
          payload: { postalAddress: "99 Hosted Lane\nDublin" },
        });

        yield* addReadySendingDomain({ client, params }, domain);

        const connection = yield* client.providerConnections.create({
          params,
          payload: {
            from: { email: `alerts@${domain}`, name: "Hosted Alerts" },
            name: "Hosted SMTP",
            provider: "smtp",
            smtp: {
              host: "smtp.example.com",
              port: 587,
              security: "starttls",
            },
          },
        });

        const template = yield* client.templates.create({
          params,
          payload: {
            format: "html",
            html: "<p>Hosted secret body</p>",
            name: "Hosted Secret Template",
            subject: "Hosted Secret Subject",
          },
        });

        yield* client.templates.update({
          params: { organizationId: org.id, templateId: template.id },
          payload: {
            format: "html",
            html: "<p>Hosted updated body</p>",
            name: "Hosted Secret Template 2",
            subject: "Hosted Updated Subject",
          },
        });

        const apiKey = yield* client.apiKeys.create({
          params,
          payload: {
            name: "Transactional Key",
            scopes: ["transactional:send"],
          },
        });

        const trxResponse = yield* Effect.promise(() =>
          fetchApp(
            `${APP_URL}/api/organizations/${org.id}/transactional/send`,
            {
              body: JSON.stringify({
                from: { email: `alerts@${domain}`, name: "Hosted Alerts" },
                html: "<p>Receipt secret</p>",
                providerConnectionId: connection.id,
                subject: "Receipt Secret Subject",
                to: "buyer@example.com",
              }),
              headers: {
                authorization: `Bearer ${apiKey.token}`,
                "content-type": "application/json",
              },
              method: "POST",
            }
          )
        );

        assert.strictEqual(trxResponse.status, 202);
        yield* worker.deliverAll;

        const list = yield* client.lists.create({
          params,
          payload: { name: "Hosted List" },
        });

        const automation = yield* client.automations.create({
          params,
          payload: {
            definition: {
              entryStepId: "step_exit",
              steps: [
                {
                  id: "step_exit",
                  kind: "exit",
                },
              ],
              trigger: {
                kind: "list_joined",
                listId: list.id,
                reEntry: "once",
              },
            },
            name: "Hosted Welcome",
          },
        });

        yield* client.automations.publish({
          params: { automationId: automation.id, organizationId: org.id },
        });

        yield* client.automations.publish({
          params: { automationId: automation.id, organizationId: org.id },
        });

        yield* client.automations.pause({
          params: { automationId: automation.id, organizationId: org.id },
        });

        yield* client.automations.resume({
          params: { automationId: automation.id, organizationId: org.id },
        });

        yield* client.automations.resume({
          params: { automationId: automation.id, organizationId: org.id },
        });

        const captured = yield* outbox.events;

        assertHostedFunnelEvents(captured, {
          domain,
          email,
          organizationId: org.id,
        });

        const goalEvents = captured.filter(
          (entry) => entry.event === "onboarding_goal_set"
        );

        assert.strictEqual(goalEvents.length, 1);
        assert.deepStrictEqual(goalEvents[0]?.properties, {
          goal: "transactional_api",
        });
        assert.strictEqual(goalEvents[0]?.organizationId, org.id);
        assert.isDefined(goalEvents[0]?.userId);
        assert.isDefined(goalEvents[0]?.billingAccountId);

        yield* outbox.clear;

        yield* client.organizations.updateOnboardingGoal({
          params,
          payload: { onboardingGoal: "transactional_api" },
        });

        assert.deepStrictEqual(yield* outbox.events, []);

        yield* client.organizations.updateOnboardingGoal({
          params,
          payload: { onboardingGoal: "start_newsletter" },
        });

        yield* client.organizations.updateOnboardingGoal({
          params,
          payload: { onboardingGoal: "start_newsletter" },
        });

        yield* client.organizations.updateOnboardingGoal({
          params,
          payload: { onboardingGoal: null },
        });

        const updatedGoalEvents = (yield* outbox.events).filter(
          (entry) => entry.event === "onboarding_goal_set"
        );

        assert.strictEqual(updatedGoalEvents.length, 1);
        assert.deepStrictEqual(updatedGoalEvents[0]?.properties, {
          goal: "start_newsletter",
        });
        assert.strictEqual(updatedGoalEvents[0]?.organizationId, org.id);
        assert.isDefined(updatedGoalEvents[0]?.userId);
        assert.isDefined(updatedGoalEvents[0]?.billingAccountId);
      })
  );

  test.effect(
    "emits template_created with from_starter and test_contact_added when flagged",
    () =>
      Effect.gen(function* onboardingTemplateAndTestContactTelemetry() {
        const outbox = yield* TelemetryOutbox;
        const client = yield* signedInClient;

        const org = yield* client.organizations.create({
          payload: { name: "Onboarding Telemetry Org" },
        });

        const params = { organizationId: org.id };
        yield* outbox.clear;

        yield* client.templates.create({
          params,
          payload: {
            format: "html",
            fromStarter: true,
            html: "<p>Starter</p>",
            name: "Starter Template",
          },
        });

        yield* client.templates.create({
          params,
          payload: {
            format: "html",
            html: "<p>Custom</p>",
            name: "Custom Template",
          },
        });

        const templateEvents = (yield* outbox.events).filter(
          (entry) => entry.event === "template_created"
        );

        assert.strictEqual(templateEvents.length, 2);
        assert.deepStrictEqual(templateEvents[0]?.properties, {
          format: "html",
          from_starter: true,
        });
        assert.deepStrictEqual(templateEvents[1]?.properties, {
          format: "html",
          from_starter: false,
        });

        const list = yield* client.lists.create({
          params,
          payload: { doubleOptIn: false, name: "Test recipients" },
        });

        yield* outbox.clear;

        yield* client.contacts.create({
          params,
          payload: {
            email: "regular@example.com",
            listIds: [list.id],
          },
        });

        yield* client.contacts.create({
          params,
          payload: {
            email: "test-owner@example.com",
            listIds: [list.id],
            testContact: true,
          },
        });

        const testContactEvents = (yield* outbox.events).filter(
          (entry) => entry.event === "test_contact_added"
        );

        assert.strictEqual(testContactEvents.length, 1);
        assert.deepStrictEqual(testContactEvents[0]?.properties, {});
        assert.strictEqual(testContactEvents[0]?.organizationId, org.id);
      })
  );
});
