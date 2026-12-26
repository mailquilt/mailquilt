import { assert, layer } from "@effect/vitest";
import { QueueInbox, SmtpOutbox } from "@repo/core/testing";
import { TEST_EMAIL_LIMIT } from "@repo/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import {
  clientWithApiKey,
  clientWithCookie,
  ownOrganization,
  PASSWORD,
  send as request,
  sessionCookie,
  signIn,
  signUp,
  uniqueEmail,
  uniqueIp,
  verificationLinkFor,
} from "./accounts.ts";
import { APP_URL, AppFetch, QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const POSTAL_ADDRESS = "14 Mill Lane\nBristol BS1 4XE";

const TRACK_CLICK_HREFS = /href="(?<href>[^"]*\/t\/c\?token=[^"]+)"/gu;

const UNSAFE_SCHEME_URL = ["javascript", "alert(1)"].join(":");

const signInAsNewOwner = Effect.gen(function* newOwnerWithEmail() {
  const email = uniqueEmail();
  yield* signUp(email);

  const link = yield* verificationLinkFor(email);

  if (link === undefined) {
    return yield* Effect.die(new Error("No verification email was sent"));
  }

  yield* request("GET", link.slice(APP_URL.length));
  const cookie = sessionCookie(yield* signIn(email, PASSWORD, uniqueIp()));
  const client = yield* clientWithCookie(cookie);

  const organization = yield* client.organizations.create({
    payload: { name: "Acme Merge Co" },
  });

  const params = { organizationId: organization.id };

  yield* client.organizations.updatePostalAddress({
    params,
    payload: { postalAddress: POSTAL_ADDRESS },
  });

  yield* addReadySendingDomain({ client, params });

  const list = yield* client.lists.create({
    params,
    payload: { name: "Newsletter" },
  });

  const connection = yield* client.providerConnections.create({
    params,
    payload: {
      from: { email: "news@acme.example", name: "Acme News" },
      name: "SMTP Relay",
      smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
    },
  });

  return { client, connection, cookie, email, list, organization, params };
});

layer(TestApp, { timeout: "2 minutes" })(
  "Campaign merge tags, previews, and test sends",
  (test) => {
    test.effect(
      "personalizes Campaign subject, HTML, and plain-text per Contact with HTML escaping, fallbacks, and safe click tracking",
      () =>
        Effect.gen(function* sendPersonalizedCampaign() {
          const { client, connection, list, params } = yield* signInAsNewOwner;
          const smtp = yield* SmtpOutbox;
          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;

          yield* client.contactFields.create({
            params,
            payload: { key: "first_name", name: "First name", type: "text" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "promo_code", name: "Promo code", type: "text" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "custom_url", name: "Custom URL", type: "text" },
          });

          yield* client.contacts.create({
            params,
            payload: {
              email: "ada@example.com",
              fields: {
                custom_url: UNSAFE_SCHEME_URL,
                first_name: `Ada <script>alert("x")</script> & Co`,
                promo_code: "ADA2026",
              },
              listIds: [list.id],
            },
          });

          yield* client.contacts.create({
            params,
            payload: {
              email: "alan@example.com",
              fields: {},
              listIds: [list.id],
            },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example", name: "Acme News" },
              html: `<p>Hi {{ first_name | default: "there" }} ({{ email }})!</p><p><a href="https://example.com/offer/{{ promo_code | default: 'WELCOME' }}">Claim offer</a></p><p><a href="{{ custom_url | default: 'mailto:help@example.com' }}">Contact</a></p>`,
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: `Hello {{ first_name | default: "friend" }} — {{ field.promo_code | default: "WELCOME" }}`,
              trackClicks: true,
              trackOpens: false,
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });

          const queued = yield* inbox.takeAll;

          for (const message of queued) {
            yield* worker.deliver(message);
          }

          const sent = (yield* smtp.sent).filter(
            (entry) =>
              entry.email.to === "ada@example.com" ||
              entry.email.to === "alan@example.com"
          );

          assert.strictEqual(sent.length, 2);

          const ada = sent.find(
            (entry) => entry.email.to === "ada@example.com"
          );

          const alan = sent.find(
            (entry) => entry.email.to === "alan@example.com"
          );

          assert.isDefined(ada);
          assert.isDefined(alan);

          assert.strictEqual(
            ada.email.subject,
            `Hello Ada <script>alert("x")</script> & Co — ADA2026`
          );
          assert.isTrue(
            ada.email.html?.includes(
              "Hi Ada &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; Co (ada@example.com)!"
            )
          );
          assert.isFalse(ada.email.html?.includes("<script>"));
          assert.isTrue(
            ada.email.text?.includes(
              `Hi Ada <script>alert("x")</script> & Co (ada@example.com)!`
            )
          );
          assert.isTrue(ada.email.text?.includes("/offer/ADA2026"));

          const fetchApp = yield* AppFetch;

          const adaTrackedLinks = [
            ...(ada.email.html ?? "").matchAll(TRACK_CLICK_HREFS),
          ];

          assert.strictEqual(adaTrackedLinks.length, 1);

          const adaClickUrl = adaTrackedLinks[0]?.groups?.href ?? assert.fail();
          assert.isTrue(adaClickUrl.startsWith(`${APP_URL}/t/c?token=`));

          const adaClickRes = yield* Effect.promise(() =>
            fetchApp(adaClickUrl, { redirect: "manual" })
          );

          assert.strictEqual(adaClickRes.status, 302);
          assert.strictEqual(
            adaClickRes.headers.get("location"),
            "https://example.com/offer/ADA2026"
          );

          assert.strictEqual(alan.email.subject, "Hello friend — WELCOME");
          assert.isTrue(
            alan.email.html?.includes("Hi there (alan@example.com)!")
          );
          assert.isTrue(alan.email.text?.includes("/offer/WELCOME"));

          const alanTrackedLinks = [
            ...(alan.email.html ?? "").matchAll(TRACK_CLICK_HREFS),
          ];

          assert.strictEqual(alanTrackedLinks.length, 1);

          const alanClickUrl =
            alanTrackedLinks[0]?.groups?.href ?? assert.fail();

          assert.isTrue(alanClickUrl.startsWith(`${APP_URL}/t/c?token=`));

          const alanClickRes = yield* Effect.promise(() =>
            fetchApp(alanClickUrl, { redirect: "manual" })
          );

          assert.strictEqual(alanClickRes.status, 302);
          assert.strictEqual(
            alanClickRes.headers.get("location"),
            "https://example.com/offer/WELCOME"
          );
        })
    );

    test.effect(
      "previews a Campaign with sample data, Contact data, and unsaved overrides with HTML escaping",
      () =>
        Effect.gen(function* previewCampaignCases() {
          const { client, connection, list, params } = yield* signInAsNewOwner;

          yield* client.contactFields.create({
            params,
            payload: { key: "first_name", name: "First name", type: "text" },
          });

          const contact = yield* client.contacts.create({
            params,
            payload: {
              email: "grace@example.com",
              fields: { first_name: "Grace" },
              listIds: [list.id],
            },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: `<p>Welcome {{ first_name | default: "friend" }} ({{ email }})</p>`,
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: `Update for {{ first_name | default: "you" }}`,
            },
          });

          const samplePreview = yield* client.campaigns.preview({
            params: { ...params, campaignId: campaign.id },
            payload: {
              email: "sample@example.com",
              fields: { first_name: "<img src=x onerror=alert(1)>" },
            },
          });

          assert.strictEqual(
            samplePreview.subject,
            "Update for <img src=x onerror=alert(1)>"
          );
          assert.isTrue(
            samplePreview.html.includes(
              "Welcome &lt;img src=x onerror=alert(1)&gt; (sample@example.com)"
            )
          );
          assert.isFalse(samplePreview.html.includes("<img src=x"));
          assert.isTrue(
            samplePreview.html.includes(
              "Acme Merge Co, 14 Mill Lane, Bristol BS1 4XE"
            )
          );
          assert.isTrue(
            samplePreview.text.includes(
              "Welcome <img src=x onerror=alert(1)> (sample@example.com)"
            )
          );

          const contactPreview = yield* client.campaigns.preview({
            params: { ...params, campaignId: campaign.id },
            payload: {
              contactId: contact.id,
              html: "<p>Draft for {{ first_name }} at {{ email }}</p>",
              subject: "Draft: {{ first_name }}",
            },
          });

          assert.strictEqual(contactPreview.subject, "Draft: Grace");
          assert.isTrue(
            contactPreview.html.includes("Draft for Grace at grace@example.com")
          );

          const other = yield* ownOrganization;

          const otherContact = yield* other.client.contacts.create({
            params: other.params,
            payload: { email: "intruder-target@example.com", listIds: [] },
          });

          const crossOrgError = yield* client.campaigns
            .preview({
              params: { ...params, campaignId: campaign.id },
              payload: { contactId: otherContact.id },
            })
            .pipe(Effect.flip);

          assert.strictEqual(crossOrgError._tag, "ContactNotFound");
        })
    );

    test.effect(
      "sends a test copy to the signed-in member by default or a chosen recipient without mutating draft status or totals, rejects invalid recipients, enforces Sending Domain and rate limits, and refuses API keys",
      () =>
        Effect.gen(function* testSendFlow() {
          const {
            client,
            connection,
            cookie,
            email: memberEmail,
            list,
            params,
          } = yield* signInAsNewOwner;

          const smtp = yield* SmtpOutbox;
          const sql = yield* SqlClient.SqlClient;

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example", name: "Acme News" },
              html: `<p>Hello {{ first_name | default: "member" }} ({{ email }})</p>`,
              listIds: [list.id],
              providerConnectionId: connection.id,
              replyTo: "replies@acme.example",
              subject: `Weekly digest for {{ first_name | default: "you" }}`,
            },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "first_name", name: "First name", type: "text" },
          });

          const contact = yield* client.contacts.create({
            params,
            payload: {
              email: "subscriber@example.com",
              fields: { first_name: "<b>Boss</b>" },
              listIds: [list.id],
            },
          });

          const sent = yield* client.campaigns.testSend({
            params: { ...params, campaignId: campaign.id },
            payload: {
              contactId: contact.id,
            },
          });

          assert.isTrue(sent.messageId.length > 0);

          const customRecipient = "teammate@acme.example";

          const sentCustom = yield* client.campaigns.testSend({
            params: { ...params, campaignId: campaign.id },
            payload: {
              to: customRecipient,
            },
          });

          assert.isTrue(sentCustom.messageId.length > 0);

          const invalidRecipient = yield* request(
            "POST",
            `/api/organizations/${params.organizationId}/campaigns/${campaign.id}/test-send`,
            {
              body: { to: "not-an-email" },
              headers: { cookie },
            }
          );

          assert.strictEqual(invalidRecipient.status, 400);

          const deliveredToContact = (yield* smtp.sent).filter(
            (entry) => entry.email.to === contact.email
          );

          assert.strictEqual(deliveredToContact.length, 0);

          const deliveredToCustom = (yield* smtp.sent).filter(
            (entry) => entry.email.to === customRecipient
          );

          assert.strictEqual(deliveredToCustom.length, 1);
          assert.isTrue(
            deliveredToCustom[0]?.email.html?.includes(
              `Hello member (${customRecipient})`
            )
          );

          const delivered = (yield* smtp.sent).filter(
            (entry) => entry.email.to === memberEmail
          );

          assert.strictEqual(delivered.length, 1);

          const [firstDelivered] = delivered;
          assert.isDefined(firstDelivered);
          const testEmail = firstDelivered.email;

          assert.strictEqual(testEmail.to, memberEmail);
          assert.strictEqual(testEmail.replyTo, "replies@acme.example");
          assert.strictEqual(
            testEmail.subject,
            "[Test] Weekly digest for <b>Boss</b>"
          );
          assert.isTrue(
            testEmail.html?.includes(
              `Hello &lt;b&gt;Boss&lt;/b&gt; (${contact.email})`
            )
          );
          assert.isFalse(testEmail.html?.includes("<b>Boss</b>"));
          assert.isTrue(
            testEmail.text?.includes(`Hello <b>Boss</b> (${contact.email})`)
          );

          const reloaded = yield* client.campaigns.get({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(reloaded.status, "draft");
          assert.deepStrictEqual(reloaded.recipients, {
            failed: 0,
            sent: 0,
            total: 0,
          });

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.sent, 0);

          const recipientRows = yield* sql<{ readonly count: number }>`
            select count(*)::int as count
            from campaign_recipients
            where campaign_id = ${campaign.id}
          `;

          assert.strictEqual(recipientRows[0]?.count, 0);

          const unverifiedCampaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@unverified.example" },
              html: "<p>Test</p>",
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: "Unverified",
            },
          });

          const missingDomain = yield* client.campaigns
            .testSend({
              params: { ...params, campaignId: unverifiedCampaign.id },
              payload: {},
            })
            .pipe(Effect.flip);

          assert.strictEqual(missingDomain._tag, "SendingDomainRequired");

          const apiKey = yield* client.apiKeys.create({
            params,
            payload: { name: "Bot", scopes: ["campaigns:write"] },
          });

          const bot = yield* clientWithApiKey(apiKey.token);

          const botError = yield* bot.campaigns
            .testSend({
              params: { ...params, campaignId: campaign.id },
              payload: {},
            })
            .pipe(Effect.flip);

          assert.strictEqual(botError._tag, "SignInRequired");

          for (let attempt = 3; attempt < TEST_EMAIL_LIMIT.max; attempt += 1) {
            yield* client.campaigns.testSend({
              params: { ...params, campaignId: campaign.id },
              payload: {},
            });
          }

          const limited = yield* client.campaigns
            .testSend({
              params: { ...params, campaignId: campaign.id },
              payload: {},
            })
            .pipe(Effect.flip);

          const rawLimited = yield* request(
            "POST",
            `/api/organizations/${params.organizationId}/campaigns/${campaign.id}/test-send`,
            {
              body: {},
              headers: { cookie },
            }
          );

          assert.strictEqual(limited._tag, "RateLimited");

          if (limited._tag === "RateLimited") {
            assert.isAbove(limited.retryAfterSeconds, 0);
            assert.isAtMost(limited.retryAfterSeconds, 600);
          }

          assert.strictEqual(rawLimited.status, 429);
          assert.strictEqual(
            rawLimited.headers.get("ratelimit-limit"),
            String(TEST_EMAIL_LIMIT.max)
          );
          assert.strictEqual(
            rawLimited.headers.get("ratelimit-remaining"),
            "0"
          );
          assert.isAbove(Number(rawLimited.headers.get("retry-after")), 0);
          assert.strictEqual(
            rawLimited.headers.get("ratelimit-reset"),
            rawLimited.headers.get("retry-after")
          );

          yield* sql`
            update rate_limits
            set reset_at = reset_at - interval '11 minutes'
            where key like 'test-email:user:%'
          `;

          const afterWindowReset = yield* client.campaigns.testSend({
            params: { ...params, campaignId: campaign.id },
            payload: {},
          });

          assert.isTrue(afterWindowReset.messageId.length > 0);
        })
    );

    test.effect(
      "renders preheader merge tags in Campaign preview, duplicate, live send, and Automation send steps while excluding preheader from plain text and decoding legacy Automation JSON without preheader",
      () =>
        Effect.gen(function* verifyPreheaderEndToEnd() {
          const { client, connection, list, params } = yield* signInAsNewOwner;
          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          yield* client.contactFields.create({
            params,
            payload: { key: "roast", name: "Roast", type: "text" },
          });

          const subscriber = yield* client.contacts.create({
            params,
            payload: {
              email: uniqueEmail(),
              fields: { roast: "Light & <Bright>" },
              listIds: [list.id],
            },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example", name: "Acme" },
              html: "<html><body><h1>Weekly Roast</h1><p>Order today.</p></body></html>",
              listIds: [list.id],
              preheader: "Picked for {{ roast | default: 'you' }} lovers",
              providerConnectionId: connection.id,
              subject: "Weekly Roast",
            },
          });

          assert.strictEqual(
            campaign.preheader,
            "Picked for {{ roast | default: 'you' }} lovers"
          );

          const duplicated = yield* client.campaigns.duplicate({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(duplicated.preheader, campaign.preheader);

          const preview = yield* client.campaigns.preview({
            params: { ...params, campaignId: campaign.id },
            payload: { contactId: subscriber.id },
          });

          assert.strictEqual(
            preview.preheader,
            "Picked for Light & <Bright> lovers"
          );
          assert.include(
            preview.html,
            "Picked for Light &amp; &lt;Bright&gt; lovers"
          );
          assert.notInclude(preview.text, "Picked for");

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* worker.deliverAll;

          const campaignSent = (yield* outbox.sent).filter(
            (entry) =>
              entry.email.to === subscriber.email &&
              entry.email.subject === "Weekly Roast"
          );

          assert.strictEqual(campaignSent.length, 1);

          const [deliveredCampaign] = campaignSent;

          assert.isDefined(deliveredCampaign);
          assert.include(
            deliveredCampaign.email.html ?? "",
            "Picked for Light &amp; &lt;Bright&gt; lovers"
          );
          assert.notInclude(deliveredCampaign.email.text ?? "", "Picked for");

          const autoList = yield* client.lists.create({
            params,
            payload: { name: "Preheader Automation List" },
          });

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_1",
                steps: [
                  {
                    document: null,
                    fromEmail: "news@acme.example",
                    fromName: "Acme",
                    html: "<html><body><p>Welcome aboard!</p></body></html>",
                    id: "send_1",
                    kind: "send",
                    nextStepId: null,
                    preheader: "Your {{ roast }} welcome note",
                    providerConnectionId: connection.id,
                    replyTo: null,
                    subject: "Welcome aboard",
                    text: null,
                    trackClicks: false,
                    trackOpens: false,
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: autoList.id,
                  reEntry: "once",
                },
              },
              name: "Preheader Welcome",
              providerConnectionId: connection.id,
            },
          });

          const [firstStep] = automation.draftDefinition.steps;

          assert.strictEqual(firstStep?.kind, "send");

          if (firstStep?.kind === "send") {
            assert.strictEqual(
              firstStep.preheader,
              "Your {{ roast }} welcome note"
            );
          }

          yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          yield* client.lists.addContacts({
            params: { ...params, listId: autoList.id },
            payload: { contactIds: [subscriber.id] },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const autoSent = (yield* outbox.sent).filter(
            (entry) =>
              entry.email.to === subscriber.email &&
              entry.email.subject === "Welcome aboard"
          );

          assert.strictEqual(autoSent.length, 1);
          assert.include(
            autoSent[0]?.email.html ?? "",
            "Your Light &amp; &lt;Bright&gt; welcome note"
          );
          assert.notInclude(autoSent[0]?.email.text ?? "", "welcome note");

          yield* sql`
            update automations
            set draft_definition = jsonb_set(
              draft_definition,
              '{steps,0}',
              (draft_definition->'steps'->0) - 'preheader'
            )
            where id = ${automation.id}
          `;

          yield* sql`
            update automation_versions
            set steps = jsonb_set(
              steps,
              '{0}',
              (steps->0) - 'preheader'
            )
            where automation_id = ${automation.id}
          `;

          const reloadedLegacy = yield* client.automations.get({
            params: { ...params, automationId: automation.id },
          });

          const [legacyDraftStep] = reloadedLegacy.draftDefinition.steps;
          const legacyPublishedStep = reloadedLegacy.publishedVersion?.steps[0];

          assert.strictEqual(legacyDraftStep?.kind, "send");
          assert.strictEqual(legacyPublishedStep?.kind, "send");

          if (legacyDraftStep?.kind === "send") {
            assert.isNull(legacyDraftStep.preheader);
          }

          if (legacyPublishedStep?.kind === "send") {
            assert.isNull(legacyPublishedStep.preheader);
          }
        })
    );
  }
);
