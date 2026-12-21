import { assert, layer } from "@effect/vitest";
import { TelemetryOutbox } from "@repo/core/testing";
import {
  ContactEmail,
  DomainName,
  EmailAddress,
  PersonName,
} from "@repo/domain";
import { Effect, Redacted } from "effect";

import { adminClient, signedInClient, uniqueEmail } from "./accounts.ts";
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
            "campaign_created",
            "campaign_started",
            "campaign_completed",
          ] as const) {
            assert.include(names, expected);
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
        assert.include(html, "PostHog US Cloud");
        assert.include(html, "Public recipient pages are never tracked.");
        assert.deepStrictEqual(yield* outbox.events, []);
      })
  );
});
