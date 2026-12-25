import { assert, layer } from "@effect/vitest";
import {
  Campaigns,
  Captcha,
  SendCampaignBatch,
  StartScheduledCampaign,
} from "@repo/core";
import type { CurrentOrganization } from "@repo/core";
import {
  cnameRecord,
  DnsZone,
  SmtpOutbox,
  SystemMailerOutbox,
} from "@repo/core/testing";
import {
  CAPTCHA_FAILED,
  ContactEmail,
  DomainName,
  imagePublicPath,
} from "@repo/domain";
import {
  Context,
  DateTime,
  Effect,
  Layer,
  Option,
  Redacted,
  Stream,
} from "effect";
import { SqlClient } from "effect/sql";

import { API_CSP } from "../src/index.ts";
import {
  adminClient,
  errorCode,
  PASSWORD,
  send,
  signedInClient,
  signIn,
  signUp,
  uniqueEmail,
  uniqueIp,
  verificationLinkFor,
} from "./accounts.ts";
import { assertPublicPageHeaders } from "./campaign-emails.ts";
import {
  ApiClient,
  APP_URL,
  AppFetch,
  makeTestApp,
  QueueWorker,
  TRUSTED_IP_HEADER,
} from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const PUBLIC_PAGES_ORIGIN = "https://pages.mailquilt.test";
const ABUSE_EMAIL = "abuse@mailquilt.test";
const VALID_TURNSTILE_TOKEN = "valid-hosted-turnstile-token";
const FUTURE_LOCAL_DATE_TIME = "2099-01-01T12:00";

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

const readySendingOrg = Effect.gen(function* setupSendingOrg() {
  const client = yield* signedInClient;

  const org = yield* client.organizations.create({
    payload: { name: "Acme Sends" },
  });

  const params = { organizationId: org.id };

  yield* client.organizations.updatePostalAddress({
    params,
    payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
  });

  const domain = DomainName.make("acme-send.example");

  yield* addReadySendingDomain({ client, params }, domain);

  const connection = yield* client.providerConnections.create({
    params: { organizationId: org.id },
    payload: {
      from: { email: `news@${domain}`, name: "Acme" },
      name: "SMTP",
      provider: "smtp",
      smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
    },
  });

  const list = yield* client.lists.create({
    params: { organizationId: org.id },
    payload: { name: "Subscribers" },
  });

  const contact = yield* client.contacts.create({
    params: { organizationId: org.id },
    payload: { email: ContactEmail.make(uniqueEmail()) },
  });

  yield* client.lists.addContacts({
    params: { listId: list.id, organizationId: org.id },
    payload: { contactIds: [contact.id] },
  });

  const createDraft = (subject: string) =>
    client.campaigns.create({
      params: { organizationId: org.id },
      payload: {
        excludedListIds: [],
        from: { email: `news@${domain}`, name: "Acme" },
        html: "<p>Hello world</p>",
        listIds: [list.id],
        providerConnectionId: connection.id,
        subject,
      },
    });

  return { client, connection, contact, createDraft, list, org };
});

layer(
  makeTestApp({
    abuseEmail: ABUSE_EMAIL,
    publicPagesUrl: PUBLIC_PAGES_ORIGIN,
  }),
  { timeout: "2 minutes" }
)("hosted-mode security headers, public pages, and suspension", (test) => {
  test.effect(
    "keeps publicPagesOrigin null on GET /api/instance when self-hosted even if PUBLIC_PAGES_URL is set",
    () =>
      Effect.gen(function* checkSelfHostedPublicPagesOrigin() {
        const client = yield* ApiClient;
        const status = yield* client.instance.status();

        assert.isFalse(status.hosted);
        assert.isNull(status.publicPagesOrigin);
      })
  );

  test.effect(
    "sends strict security headers on API responses and HSTS on HTTPS",
    () =>
      Effect.gen(function* checkApiHeaders() {
        const fetchApp = yield* AppFetch;

        const httpsResponse = yield* Effect.promise(() =>
          fetchApp(`${APP_URL}/api/instance`, {
            headers: { "x-forwarded-proto": "https" },
          })
        );

        assert.strictEqual(httpsResponse.status, 200);
        assert.strictEqual(
          httpsResponse.headers.get("strict-transport-security"),
          "max-age=31536000; includeSubDomains"
        );
        assert.include(
          httpsResponse.headers.get("content-security-policy") ?? "",
          "frame-ancestors 'none'"
        );
        assert.strictEqual(
          httpsResponse.headers.get("x-frame-options"),
          "DENY"
        );
        assert.strictEqual(
          httpsResponse.headers.get("x-content-type-options"),
          "nosniff"
        );
        assert.strictEqual(
          httpsResponse.headers.get("referrer-policy"),
          "strict-origin-when-cross-origin"
        );

        const httpResponse = yield* Effect.promise(() =>
          fetchApp(`${APP_URL}/api/instance`)
        );

        assert.isNull(httpResponse.headers.get("strict-transport-security"));
      })
  );

  test.effect(
    "serves cookieless legal and abuse pages with Report abuse links and no Set-Cookie",
    () =>
      Effect.gen(function* checkLegalPages() {
        const fetchApp = yield* AppFetch;

        const pages = [
          { path: "/abuse", text: ABUSE_EMAIL },
          { path: "/legal/terms", text: "Terms of service" },
          { path: "/legal/privacy", text: "Privacy policy" },
          { path: "/legal/acceptable-use", text: "Acceptable use policy" },
          { path: "/legal/dpa", text: "Data processing agreement" },
          { path: "/legal/subprocessors", text: "Subprocessors" },
        ];

        const htmlByPath = new Map<string, string>();

        for (const page of pages) {
          const onAppHost = yield* Effect.promise(() =>
            fetchApp(`${APP_URL}${page.path}`, {
              headers: { "x-forwarded-proto": "https" },
            })
          );

          assert.strictEqual(onAppHost.status, 404);

          const response = yield* Effect.promise(() =>
            fetchApp(`${PUBLIC_PAGES_ORIGIN}${page.path}`, {
              headers: { "x-forwarded-proto": "https" },
            })
          );

          assert.strictEqual(response.status, 200);
          assert.deepStrictEqual(response.headers.getSetCookie(), []);
          assert.strictEqual(
            response.headers.get("cache-control"),
            "public, max-age=300"
          );
          assert.strictEqual(
            response.headers.get("referrer-policy"),
            "strict-origin-when-cross-origin"
          );
          assert.strictEqual(response.headers.get("x-robots-tag"), "noindex");
          assert.strictEqual(
            response.headers.get("strict-transport-security"),
            "max-age=31536000; includeSubDomains"
          );
          assert.include(
            response.headers.get("content-security-policy") ?? "",
            "frame-ancestors 'none'"
          );
          assert.strictEqual(response.headers.get("x-frame-options"), "DENY");
          assert.strictEqual(
            response.headers.get("x-content-type-options"),
            "nosniff"
          );

          const html = yield* Effect.promise(() => response.text());

          htmlByPath.set(page.path, html);

          const footerStart = html.indexOf("<footer");

          assert.isAbove(footerStart, -1);
          const footerHtml = html.slice(footerStart);

          assert.include(html, page.text);
          assert.include(footerHtml, 'href="/abuse"');
          assert.include(footerHtml, "Report abuse");
          assert.notInclude(footerHtml, 'href="/legal/dpa"');
          assert.notInclude(footerHtml, 'href="/legal/subprocessors"');
        }

        const privacyHtml = htmlByPath.get("/legal/privacy") ?? "";

        assert.notInclude(privacyHtml, 'href="/legal/dpa"');
        assert.notInclude(privacyHtml, 'href="/legal/subprocessors"');

        const dpaHtml = htmlByPath.get("/legal/dpa") ?? "";

        assert.include(dpaHtml, "December 21, 2026");
        assert.include(dpaHtml, "13 months");
        assert.include(dpaHtml, "90 days");
        assert.include(dpaHtml, "30-day read-only export window");
        assert.include(dpaHtml, "Personal data breach notification");
        assert.include(dpaHtml, "48 hours");
        assert.include(dpaHtml, "AES-256-GCM");
        assert.include(dpaHtml, "Mailgun");
        assert.include(dpaHtml, "Postmark");
        assert.include(dpaHtml, "SendGrid");

        const subprocessorsHtml = htmlByPath.get("/legal/subprocessors") ?? "";

        assert.include(subprocessorsHtml, "December 21, 2026");
        assert.include(subprocessorsHtml, "Hetzner Cloud");
        assert.include(subprocessorsHtml, "Cloudflare / R2");
        assert.include(subprocessorsHtml, "Creem");
        assert.include(subprocessorsHtml, "PostHog");
        assert.include(subprocessorsHtml, "Zero Contact data");
        assert.include(subprocessorsHtml, "Amazon SES");
        assert.include(subprocessorsHtml, "Mailgun");
        assert.include(subprocessorsHtml, "Postmark");
        assert.include(subprocessorsHtml, "SendGrid");
        assert.include(subprocessorsHtml, "SMTP");
        assert.include(subprocessorsHtml, "ZeroBounce");
        assert.include(subprocessorsHtml, "not Mailquilt’s");

        const apiOnPublicPagesHost = yield* Effect.promise(() =>
          fetchApp(`${PUBLIC_PAGES_ORIGIN}/api/instance`)
        );

        assert.strictEqual(apiOnPublicPagesHost.status, 404);
      })
  );

  test.effect(
    "uses PUBLIC_PAGES_URL for generated signup and email links while keeping public pages cookieless",
    () =>
      Effect.gen(function* checkPublicPagesOrigin() {
        const { client, connection, createDraft, list, org } =
          yield* readySendingOrg;

        const worker = yield* QueueWorker;
        const outbox = yield* SmtpOutbox;
        const fetchApp = yield* AppFetch;

        const signupForm = yield* client.lists.updateSignupForm({
          params: { listId: list.id, organizationId: org.id },
          payload: {
            buttonLabel: "Subscribe",
            description: "Weekly updates",
            enabled: true,
            heading: "Join Acme",
            slug: "acme-hosted-pages",
            successMessage: "Subscribed!",
          },
        });

        assert.strictEqual(
          signupForm.hostedUrl,
          `${PUBLIC_PAGES_ORIGIN}/subscribe/acme-hosted-pages`
        );

        const signupOnAppHost = yield* Effect.promise(() =>
          fetchApp(`${APP_URL}/subscribe/acme-hosted-pages`)
        );

        assert.strictEqual(signupOnAppHost.status, 404);
        assertPublicPageHeaders(signupOnAppHost.headers);

        const signupResponse = yield* Effect.promise(() =>
          fetchApp(`${PUBLIC_PAGES_ORIGIN}/subscribe/acme-hosted-pages`)
        );

        assert.strictEqual(signupResponse.status, 200);
        assertPublicPageHeaders(signupResponse.headers, {
          cacheControl: "public, max-age=60, stale-while-revalidate=300",
        });
        const signupHtml = yield* Effect.promise(() => signupResponse.text());

        assert.include(signupHtml, 'href="/abuse"');
        assert.include(signupHtml, "Report abuse");
        assert.notInclude(signupHtml, 'href="/legal/dpa"');
        assert.notInclude(signupHtml, 'href="/legal/subprocessors"');

        const draft = yield* createDraft("Public pages origin test");

        yield* client.campaigns.send({
          params: { campaignId: draft.id, organizationId: org.id },
        });
        yield* worker.deliverAll;

        const sent = (yield* outbox.sent).find(
          (entry) => entry.email.subject === "Public pages origin test"
        );

        assert.isDefined(sent);
        assert.include(
          sent?.email.html ?? "",
          `${PUBLIC_PAGES_ORIGIN}/unsubscribe?token=`
        );
        assert.include(
          sent?.email.html ?? "",
          `${PUBLIC_PAGES_ORIGIN}/preferences?token=`
        );

        const uploadedImage = yield* client.images.upload({
          params: { organizationId: org.id },
          payload: Stream.make(PNG_BYTES),
          query: { filename: "logo.png" },
        });

        const expectedImagePath = imagePublicPath(org.id, uploadedImage.id);
        const expectedImageUrl = `${PUBLIC_PAGES_ORIGIN}${expectedImagePath}`;

        assert.strictEqual(uploadedImage.url, expectedImageUrl);

        const imageOnAppHost = yield* Effect.promise(() =>
          fetchApp(`${APP_URL}${expectedImagePath}`)
        );

        assert.strictEqual(imageOnAppHost.status, 404);

        const imageOnPublicPagesHost = yield* Effect.promise(() =>
          fetchApp(expectedImageUrl)
        );

        assert.strictEqual(imageOnPublicPagesHost.status, 200);

        const listedImages = yield* client.images.list({
          params: { organizationId: org.id },
          query: {},
        });

        assert.strictEqual(listedImages.items[0]?.url, expectedImageUrl);

        const trackedDraft = yield* client.campaigns.create({
          params: { organizationId: org.id },
          payload: {
            excludedListIds: [],
            from: { email: "news@acme-send.example", name: "Acme" },
            html: '<p><a href="https://acme.example/promo">Offer</a></p>',
            listIds: [list.id],
            providerConnectionId: connection.id,
            subject: "Public pages path normalization test",
            trackClicks: true,
          },
        });

        yield* client.campaigns.send({
          params: { campaignId: trackedDraft.id, organizationId: org.id },
        });
        yield* worker.deliverAll;

        const trackedSent = (yield* outbox.sent).find(
          (entry) =>
            entry.email.subject === "Public pages path normalization test"
        );

        assert.isDefined(trackedSent);

        const unsubscribeMatch = /\/unsubscribe\?token=(?<token>[^"&]+)/u.exec(
          trackedSent?.email.html ?? ""
        );

        const clickMatch = /\/t\/c\?token=(?<token>[^"&]+)/u.exec(
          trackedSent?.email.html ?? ""
        );

        assert.isNotNull(unsubscribeMatch);
        assert.isNotNull(clickMatch);

        const unsubscribeToken = unsubscribeMatch?.groups?.token ?? "";
        const clickToken = clickMatch?.groups?.token ?? "";

        const clickOnPublicPagesHost = yield* Effect.promise(() =>
          fetchApp(`${PUBLIC_PAGES_ORIGIN}/t/c?token=${clickToken}`, {
            redirect: "manual",
          })
        );

        assert.strictEqual(clickOnPublicPagesHost.status, 302);
        assertPublicPageHeaders(clickOnPublicPagesHost.headers);
        assert.strictEqual(
          clickOnPublicPagesHost.headers.get("location"),
          "https://acme.example/promo"
        );

        const clickOnUnrelatedHost = yield* Effect.promise(() =>
          fetchApp(`https://other.example/t/c?token=${clickToken}`, {
            redirect: "manual",
          })
        );

        assert.strictEqual(clickOnUnrelatedHost.status, 404);
        assert.isNull(clickOnUnrelatedHost.headers.get("location"));

        const blockedTokenPathsOnAppHost = [
          `/Unsubscribe?token=${unsubscribeToken}`,
          `/%75nsubscribe?token=${unsubscribeToken}`,
          `/unsubscribe;token=${unsubscribeToken}`,
          `/Unsubscribe/bad?token=${unsubscribeToken}`,
          `/T/c?token=${clickToken}`,
          "/Subscribe/acme-hosted-pages",
          `/%75nsubscribe/%ZZ?token=${unsubscribeToken}`,
        ];

        for (const variantPath of blockedTokenPathsOnAppHost) {
          const response = yield* Effect.promise(() =>
            fetchApp(`${APP_URL}${variantPath}`, { redirect: "manual" })
          );

          assert.strictEqual(
            response.status,
            404,
            `expected 404 on APP_URL for ${variantPath}`
          );
          assertPublicPageHeaders(response.headers);
          assert.strictEqual(
            response.headers.get("content-security-policy"),
            API_CSP,
            `expected API_CSP on APP_URL for ${variantPath}`
          );
        }

        const blockedImagePathsOnAppHost = [
          expectedImagePath.replace("/images/", "/Images/"),
          expectedImagePath.replace("/images/", "/%69mages/"),
          `/${expectedImagePath}`,
          expectedImagePath.replace("/images/", "/images//"),
        ];

        for (const variantPath of blockedImagePathsOnAppHost) {
          const response = yield* Effect.promise(() =>
            fetchApp(`${APP_URL}${variantPath}`)
          );

          assert.strictEqual(
            response.status,
            404,
            `expected 404 on APP_URL for ${variantPath}`
          );
          assert.strictEqual(
            response.headers.get("content-security-policy"),
            API_CSP,
            `expected API_CSP on APP_URL for ${variantPath}`
          );
        }

        const malformedPath = yield* Effect.promise(() =>
          fetchApp(`${APP_URL}/%ZZ`)
        );

        assert.strictEqual(malformedPath.status, 404);
      })
  );

  test.effect(
    "lets only an instance admin suspend and unsuspend an Organization, blocking sends, schedules, resumes, test emails, invitations, and in-flight batches",
    () =>
      Effect.gen(function* suspensionLifecycle() {
        const { client, connection, contact, createDraft, list, org } =
          yield* readySendingOrg;

        const admin = yield* adminClient;
        const worker = yield* QueueWorker;
        const outbox = yield* SmtpOutbox;
        const systemOutbox = yield* SystemMailerOutbox;
        const fetchApp = yield* AppFetch;

        yield* client.lists.updateSignupForm({
          params: { listId: list.id, organizationId: org.id },
          payload: {
            buttonLabel: "Subscribe",
            description: "Updates",
            enabled: true,
            heading: "Join Acme",
            slug: "acme-suspend-test",
            successMessage: "Subscribed!",
          },
        });

        const signupBeforeSuspend = yield* Effect.promise(() =>
          fetchApp(`${PUBLIC_PAGES_ORIGIN}/subscribe/acme-suspend-test`)
        );

        assert.strictEqual(signupBeforeSuspend.status, 200);
        assertPublicPageHeaders(signupBeforeSuspend.headers, {
          cacheControl: "public, max-age=60, stale-while-revalidate=300",
        });

        const nonAdminListError = yield* client.instance
          .listOrganizations()
          .pipe(Effect.flip);

        assert.strictEqual(nonAdminListError._tag, "InstanceAdminRequired");

        const nonAdminSuspendError = yield* client.instance
          .suspendOrganization({
            params: { organizationId: org.id },
            payload: { reason: "Not allowed" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(nonAdminSuspendError._tag, "InstanceAdminRequired");

        const listed = yield* admin.instance.listOrganizations();
        const found = listed.find((item) => item.id === org.id);

        assert.isDefined(found);
        assert.isNull(found?.suspendedAt);

        const scheduledDraft = yield* createDraft("Scheduled before suspend");

        const scheduledCampaign = yield* client.campaigns.schedule({
          params: { campaignId: scheduledDraft.id, organizationId: org.id },
          payload: { localDateTime: FUTURE_LOCAL_DATE_TIME, timeZone: "UTC" },
        });

        const doubleOptInList = yield* client.lists.create({
          params: { organizationId: org.id },
          payload: { doubleOptIn: true, name: "Double Opt-In Before Suspend" },
        });

        const pendingDoiEmail = uniqueEmail();

        yield* client.contacts.create({
          params: { organizationId: org.id },
          payload: {
            email: ContactEmail.make(pendingDoiEmail),
            listIds: [doubleOptInList.id],
          },
        });

        const inFlightDraft = yield* createDraft("In-flight before suspend");

        yield* client.campaigns.send({
          params: { campaignId: inFlightDraft.id, organizationId: org.id },
        });

        const pendingInviteBeforeSuspend = yield* client.invitations.create({
          params: { organizationId: org.id },
          payload: { email: uniqueEmail(), role: "member" },
        });

        const activeAutomationBeforeSuspend = yield* client.automations.create({
          params: { organizationId: org.id },
          payload: {
            definition: {
              entryStepId: "step_exit",
              steps: [{ id: "step_exit", kind: "exit" }],
              trigger: {
                kind: "list_joined",
                listId: list.id,
                reEntry: "once",
              },
            },
            name: "Active before suspend",
          },
        });

        yield* client.automations.publish({
          params: {
            automationId: activeAutomationBeforeSuspend.id,
            organizationId: org.id,
          },
        });

        const draftAutomationBeforeSuspend = yield* client.automations.create({
          params: { organizationId: org.id },
          payload: {
            definition: {
              entryStepId: "step_exit",
              steps: [{ id: "step_exit", kind: "exit" }],
              trigger: {
                kind: "list_joined",
                listId: list.id,
                reEntry: "once",
              },
            },
            name: "Draft before suspend",
          },
        });

        const suspended = yield* admin.instance.suspendOrganization({
          params: { organizationId: org.id },
          payload: { reason: "Spam complaint spike" },
        });

        assert.isNotNull(suspended.suspendedAt);
        assert.strictEqual(suspended.suspendedReason, "Spam complaint spike");

        const pausedBySuspension = yield* client.campaigns.get({
          params: { campaignId: inFlightDraft.id, organizationId: org.id },
        });

        assert.strictEqual(pausedBySuspension.status, "paused");

        const orgView = yield* client.organizations.get({
          params: { organizationId: org.id },
        });

        assert.isNotNull(orgView.suspendedAt);
        assert.strictEqual(orgView.suspendedReason, "Spam complaint spike");

        const eventsAfterSuspend = yield* client.securityEvents.list({
          params: { organizationId: org.id },
          query: { kind: "organization_suspended" },
        });

        assert.strictEqual(eventsAfterSuspend.events.length, 1);
        assert.isNull(eventsAfterSuspend.events[0]?.actorEmail);
        assert.isNull(eventsAfterSuspend.events[0]?.actorUserId);
        assert.isNull(eventsAfterSuspend.events[0]?.ipAddress);

        const sentCountBefore = (yield* outbox.sent).length;
        const systemSentCountBefore = (yield* systemOutbox.sent).length;

        yield* worker.deliverAll;
        assert.strictEqual((yield* outbox.sent).length, sentCountBefore);
        assert.isUndefined(
          (yield* outbox.sent).find(
            (entry) => entry.email.to === pendingDoiEmail
          )
        );

        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          update campaigns set status = 'sending' where id = ${inFlightDraft.id}
        `;

        const claimedWhileSuspended = yield* Effect.gen(
          function* claimSuspended() {
            const campaigns = yield* Campaigns;

            return yield* campaigns.claim(
              inFlightDraft.id,
              contact.id,
              yield* DateTime.now
            );
          }
        ).pipe(
          Effect.provide(
            Context.makeUnsafe<CurrentOrganization>(
              new Map([["@repo/core/CurrentOrganization", { id: org.id }]])
            )
          )
        );

        assert.strictEqual(claimedWhileSuspended, "stopped");

        yield* worker.deliver(
          new SendCampaignBatch({
            batch: 0,
            campaignId: inFlightDraft.id,
            organizationId: org.id,
          })
        );
        assert.strictEqual((yield* outbox.sent).length, sentCountBefore);

        yield* sql`
          update campaigns set status = 'paused' where id = ${inFlightDraft.id}
        `;

        assert.isNotNull(scheduledCampaign.schedule);

        if (scheduledCampaign.schedule !== null) {
          yield* worker.deliver(
            new StartScheduledCampaign({
              at: scheduledCampaign.schedule.at,
              campaignId: scheduledDraft.id,
              organizationId: org.id,
            })
          );
        }

        const missedCampaign = yield* client.campaigns.get({
          params: { campaignId: scheduledDraft.id, organizationId: org.id },
        });

        assert.strictEqual(missedCampaign.status, "draft");
        assert.strictEqual(
          missedCampaign.schedule?.missed,
          "organization-suspended"
        );

        const blockedDraft = yield* createDraft("Blocked while suspended");

        const sendError = yield* client.campaigns
          .send({
            params: { campaignId: blockedDraft.id, organizationId: org.id },
          })
          .pipe(Effect.flip);

        assert.strictEqual(sendError._tag, "OrganizationSuspended");

        const scheduleError = yield* client.campaigns
          .schedule({
            params: { campaignId: blockedDraft.id, organizationId: org.id },
            payload: {
              localDateTime: FUTURE_LOCAL_DATE_TIME,
              timeZone: "UTC",
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(scheduleError._tag, "OrganizationSuspended");

        const resumeError = yield* client.campaigns
          .resume({
            params: { campaignId: inFlightDraft.id, organizationId: org.id },
          })
          .pipe(Effect.flip);

        assert.strictEqual(resumeError._tag, "OrganizationSuspended");

        const providerTestError = yield* client.providerConnections
          .sendTestEmail({
            params: {
              organizationId: org.id,
              providerConnectionId: connection.id,
            },
            payload: { to: "blocked@example.com" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(providerTestError._tag, "OrganizationSuspended");

        const campaignTestError = yield* client.campaigns
          .testSend({
            params: { campaignId: blockedDraft.id, organizationId: org.id },
            payload: {},
          })
          .pipe(Effect.flip);

        assert.strictEqual(campaignTestError._tag, "OrganizationSuspended");

        const transactionalSendError = yield* client.transactional
          .send({
            headers: {},
            params: { organizationId: org.id },
            payload: {
              html: "<p>Blocked while suspended</p>",
              subject: "Blocked while suspended",
              to: "blocked@example.com",
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(
          transactionalSendError._tag,
          "OrganizationSuspended"
        );
        assert.strictEqual((yield* outbox.sent).length, sentCountBefore);

        const pausedAutomationBySuspension = yield* client.automations.get({
          params: {
            automationId: activeAutomationBeforeSuspend.id,
            organizationId: org.id,
          },
        });

        assert.strictEqual(pausedAutomationBySuspension.status, "paused");

        const automationPublishError = yield* client.automations
          .publish({
            params: {
              automationId: draftAutomationBeforeSuspend.id,
              organizationId: org.id,
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(
          automationPublishError._tag,
          "OrganizationSuspended"
        );

        const automationResumeError = yield* client.automations
          .resume({
            params: {
              automationId: activeAutomationBeforeSuspend.id,
              organizationId: org.id,
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(automationResumeError._tag, "OrganizationSuspended");

        const inviteCreateError = yield* client.invitations
          .create({
            params: { organizationId: org.id },
            payload: { email: uniqueEmail(), role: "member" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(inviteCreateError._tag, "OrganizationSuspended");

        const inviteResendError = yield* client.invitations
          .resend({
            params: {
              invitationId: pendingInviteBeforeSuspend.id,
              organizationId: org.id,
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(inviteResendError._tag, "OrganizationSuspended");
        assert.strictEqual(
          (yield* systemOutbox.sent).length,
          systemSentCountBefore
        );

        const pendingAfterSuspendedAttempt = yield* client.invitations.list({
          params: { organizationId: org.id },
        });

        assert.deepStrictEqual(
          pendingAfterSuspendedAttempt.map((item) => item.id),
          [pendingInviteBeforeSuspend.id]
        );

        const signupWhileSuspended = yield* Effect.promise(() =>
          fetchApp(`${PUBLIC_PAGES_ORIGIN}/subscribe/acme-suspend-test`)
        );

        assert.strictEqual(signupWhileSuspended.status, 404);
        assertPublicPageHeaders(signupWhileSuspended.headers);

        const blockedSignupEmail = uniqueEmail();

        const signupPostWhileSuspended = yield* Effect.promise(() =>
          fetchApp(`${PUBLIC_PAGES_ORIGIN}/subscribe/acme-suspend-test`, {
            body: new URLSearchParams({
              email: blockedSignupEmail,
              website: "",
            }).toString(),
            headers: {
              "content-type": "application/x-www-form-urlencoded",
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
            method: "POST",
            redirect: "manual",
          })
        );

        assert.strictEqual(signupPostWhileSuspended.status, 404);
        assertPublicPageHeaders(signupPostWhileSuspended.headers);

        const contactsWhileSuspended = yield* client.contacts.list({
          params: { organizationId: org.id },
          query: { search: blockedSignupEmail },
        });

        assert.strictEqual(contactsWhileSuspended.total, 0);

        const memberSuspendError = yield* client.instance
          .suspendOrganization({
            params: { organizationId: org.id },
            payload: { reason: "Unauthorized attempt" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(memberSuspendError._tag, "InstanceAdminRequired");

        const memberUnsuspendError = yield* client.instance
          .unsuspendOrganization({
            params: { organizationId: org.id },
          })
          .pipe(Effect.flip);

        assert.strictEqual(memberUnsuspendError._tag, "InstanceAdminRequired");

        const unsuspended = yield* admin.instance.unsuspendOrganization({
          params: { organizationId: org.id },
        });

        assert.isNull(unsuspended.suspendedAt);
        assert.isNull(unsuspended.suspendedReason);

        const signupAfterUnsuspend = yield* Effect.promise(() =>
          fetchApp(`${PUBLIC_PAGES_ORIGIN}/subscribe/acme-suspend-test`)
        );

        assert.strictEqual(signupAfterUnsuspend.status, 200);
        assertPublicPageHeaders(signupAfterUnsuspend.headers, {
          cacheControl: "public, max-age=60, stale-while-revalidate=300",
        });

        const eventsAfterUnsuspend = yield* client.securityEvents.list({
          params: { organizationId: org.id },
          query: { kind: "organization_unsuspended" },
        });

        assert.strictEqual(eventsAfterUnsuspend.events.length, 1);
        assert.isNull(eventsAfterUnsuspend.events[0]?.actorEmail);
        assert.isNull(eventsAfterUnsuspend.events[0]?.actorUserId);
        assert.isNull(eventsAfterUnsuspend.events[0]?.ipAddress);

        const sentAfterUnsuspend = yield* client.campaigns.send({
          params: { campaignId: blockedDraft.id, organizationId: org.id },
        });

        assert.strictEqual(sentAfterUnsuspend.status, "sending");
        yield* worker.deliverAll;
        assert.isAbove((yield* outbox.sent).length, sentCountBefore);

        const resentAfterUnsuspend = yield* client.invitations.resend({
          params: {
            invitationId: pendingInviteBeforeSuspend.id,
            organizationId: org.id,
          },
        });

        assert.notStrictEqual(
          resentAfterUnsuspend.id,
          pendingInviteBeforeSuspend.id
        );
        assert.isAbove(
          (yield* systemOutbox.sent).length,
          systemSentCountBefore
        );
      })
  );
});

const MockHostedTurnstile = Layer.succeed(Captcha, {
  challenge: { kind: "turnstile", siteKey: "test-site-key" },
  verify: (submission) =>
    Effect.succeed(submission.token === VALID_TURNSTILE_TOKEN),
});

layer(
  makeTestApp({
    captcha: MockHostedTurnstile,
    hosted: true,
    setupTurnstileToken: VALID_TURNSTILE_TOKEN,
    socialProviders: {
      github: Option.some({
        clientId: "github-test-client-id",
        clientSecret: Redacted.make("github-test-client-secret"),
      }),
      google: Option.none(),
    },
  }),
  { timeout: "2 minutes" }
)("hosted mode Turnstile enforcement on sign-up and sign-in", (test) => {
  test.effect(
    "requires a valid Turnstile token on sign-up and sign-in in hosted mode",
    () =>
      Effect.gen(function* hostedAuthCaptcha() {
        const email = uniqueEmail();
        const ip = uniqueIp();

        const rejectedSignUp = yield* signUp(email);

        assert.strictEqual(rejectedSignUp.status, 403);
        assert.strictEqual(yield* errorCode(rejectedSignUp), CAPTCHA_FAILED);

        const allowedSignUp = yield* send("POST", "/api/auth/sign-up/email", {
          body: { email, name: "Ada", password: PASSWORD },
          headers: {
            [TRUSTED_IP_HEADER]: ip,
            "x-turnstile-token": VALID_TURNSTILE_TOKEN,
          },
        });

        assert.strictEqual(allowedSignUp.status, 200);

        const link = yield* verificationLinkFor(email);
        const fetchApp = yield* AppFetch;

        assert.isDefined(link);
        yield* Effect.promise(() => fetchApp(link ?? ""));

        const rejectedSignIn = yield* signIn(email, PASSWORD, ip);

        assert.strictEqual(rejectedSignIn.status, 403);
        assert.strictEqual(yield* errorCode(rejectedSignIn), CAPTCHA_FAILED);

        const allowedSignIn = yield* send("POST", "/api/auth/sign-in/email", {
          body: { email, password: PASSWORD },
          headers: {
            [TRUSTED_IP_HEADER]: ip,
            "x-turnstile-token": VALID_TURNSTILE_TOKEN,
          },
        });

        assert.strictEqual(allowedSignIn.status, 200);

        const rejectedSocialSignIn = yield* send(
          "POST",
          "/api/auth/sign-in/social",
          {
            body: {
              callbackURL: `${APP_URL}/`,
              disableRedirect: true,
              provider: "github",
            },
            headers: { [TRUSTED_IP_HEADER]: ip },
          }
        );

        assert.strictEqual(rejectedSocialSignIn.status, 403);
        assert.strictEqual(
          yield* errorCode(rejectedSocialSignIn),
          CAPTCHA_FAILED
        );

        const allowedSocialSignIn = yield* send(
          "POST",
          "/api/auth/sign-in/social",
          {
            body: {
              callbackURL: `${APP_URL}/`,
              disableRedirect: true,
              provider: "github",
            },
            headers: {
              [TRUSTED_IP_HEADER]: ip,
              "x-turnstile-token": VALID_TURNSTILE_TOKEN,
            },
          }
        );

        assert.strictEqual(allowedSocialSignIn.status, 200);

        const rejectedMagicLink = yield* send(
          "POST",
          "/api/auth/sign-in/magic-link",
          {
            body: { callbackURL: `${APP_URL}/`, email },
            headers: { [TRUSTED_IP_HEADER]: ip },
          }
        );

        assert.strictEqual(rejectedMagicLink.status, 403);
        assert.strictEqual(yield* errorCode(rejectedMagicLink), CAPTCHA_FAILED);

        const allowedMagicLink = yield* send(
          "POST",
          "/api/auth/sign-in/magic-link",
          {
            body: { callbackURL: `${APP_URL}/`, email },
            headers: {
              [TRUSTED_IP_HEADER]: ip,
              "x-turnstile-token": VALID_TURNSTILE_TOKEN,
            },
          }
        );

        assert.strictEqual(allowedMagicLink.status, 200);

        const rejectedPasswordReset = yield* send(
          "POST",
          "/api/auth/request-password-reset",
          {
            body: { email, redirectTo: `${APP_URL}/reset-password` },
            headers: { [TRUSTED_IP_HEADER]: ip },
          }
        );

        assert.strictEqual(rejectedPasswordReset.status, 403);
        assert.strictEqual(
          yield* errorCode(rejectedPasswordReset),
          CAPTCHA_FAILED
        );

        const allowedPasswordReset = yield* send(
          "POST",
          "/api/auth/request-password-reset",
          {
            body: { email, redirectTo: `${APP_URL}/reset-password` },
            headers: {
              [TRUSTED_IP_HEADER]: ip,
              "x-turnstile-token": VALID_TURNSTILE_TOKEN,
            },
          }
        );

        assert.strictEqual(allowedPasswordReset.status, 200);

        const rejectedVerificationResend = yield* send(
          "POST",
          "/api/auth/send-verification-email",
          {
            body: { email },
            headers: { [TRUSTED_IP_HEADER]: ip },
          }
        );

        assert.strictEqual(rejectedVerificationResend.status, 403);
        assert.strictEqual(
          yield* errorCode(rejectedVerificationResend),
          CAPTCHA_FAILED
        );

        const allowedVerificationResend = yield* send(
          "POST",
          "/api/auth/send-verification-email",
          {
            body: { email },
            headers: {
              [TRUSTED_IP_HEADER]: ip,
              "x-turnstile-token": VALID_TURNSTILE_TOKEN,
            },
          }
        );

        assert.strictEqual(allowedVerificationResend.status, 200);

        const rejectedInviteSignUp = yield* send(
          "POST",
          "/api/invitations/accept-new-account",
          {
            body: {
              name: "Invited Person",
              password: "strong-invite-password-123",
              token: "invalid-token",
            },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(rejectedInviteSignUp.status, 403);
        assert.deepStrictEqual(
          yield* Effect.promise(() => rejectedInviteSignUp.json()),
          { _tag: "CaptchaFailed" }
        );

        const allowedInviteSignUp = yield* send(
          "POST",
          "/api/invitations/accept-new-account",
          {
            body: {
              name: "Invited Person",
              password: "strong-invite-password-123",
              token: "invalid-token",
            },
            headers: {
              [TRUSTED_IP_HEADER]: uniqueIp(),
              "x-turnstile-token": VALID_TURNSTILE_TOKEN,
            },
          }
        );

        assert.strictEqual(allowedInviteSignUp.status, 404);

        const allowedInviteSignUpBodyToken = yield* send(
          "POST",
          "/api/invitations/accept-new-account",
          {
            body: {
              name: "Invited Person",
              password: "strong-invite-password-123",
              token: "invalid-token",
              turnstileToken: VALID_TURNSTILE_TOKEN,
            },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          }
        );

        assert.strictEqual(allowedInviteSignUpBodyToken.status, 404);
      })
  );
});

const assertTokenSafeTrackingNotFound = (response: Response, label: string) => {
  assert.strictEqual(response.status, 404, `expected 404 for ${label}`);
  assert.isNull(
    response.headers.get("location"),
    `expected no Location header for ${label}`
  );
  assert.strictEqual(
    response.headers.get("cache-control"),
    "no-store",
    `expected no-store for ${label}`
  );
  assert.strictEqual(
    response.headers.get("content-security-policy"),
    API_CSP,
    `expected API_CSP for ${label}`
  );
  assert.strictEqual(
    response.headers.get("referrer-policy"),
    "no-referrer",
    `expected no-referrer for ${label}`
  );
  assert.strictEqual(
    response.headers.get("x-content-type-options"),
    "nosniff",
    `expected nosniff for ${label}`
  );
  assert.strictEqual(
    response.headers.get("x-frame-options"),
    "DENY",
    `expected DENY for ${label}`
  );
  assert.strictEqual(
    response.headers.get("x-robots-tag"),
    "noindex",
    `expected noindex for ${label}`
  );
};

layer(
  makeTestApp({
    publicPagesUrl: PUBLIC_PAGES_ORIGIN,
  }),
  { timeout: "2 minutes" }
)("self-hosted public footer without ABUSE_EMAIL", (test) => {
  test.effect(
    "hides Report abuse, DPA, and Subprocessors footer links and gives honest guidance on /abuse",
    () =>
      Effect.gen(function* checkSelfHostedNoAbuse() {
        const fetchApp = yield* AppFetch;

        for (const path of [
          "/legal/terms",
          "/legal/privacy",
          "/legal/acceptable-use",
        ]) {
          const response = yield* Effect.promise(() =>
            fetchApp(`${PUBLIC_PAGES_ORIGIN}${path}`, {
              headers: { "x-forwarded-proto": "https" },
            })
          );

          assert.strictEqual(response.status, 200);
          assert.deepStrictEqual(response.headers.getSetCookie(), []);
          assert.strictEqual(
            response.headers.get("cache-control"),
            "public, max-age=300"
          );
          assert.strictEqual(
            response.headers.get("x-content-type-options"),
            "nosniff"
          );
          assert.strictEqual(response.headers.get("x-frame-options"), "DENY");
          assert.strictEqual(response.headers.get("x-robots-tag"), "noindex");

          const html = yield* Effect.promise(() => response.text());

          assert.notInclude(html, 'href="/abuse"');
          assert.notInclude(html, 'href="/legal/dpa"');
          assert.notInclude(html, 'href="/legal/subprocessors"');
        }

        const abuseResponse = yield* Effect.promise(() =>
          fetchApp(`${PUBLIC_PAGES_ORIGIN}/abuse`, {
            headers: { "x-forwarded-proto": "https" },
          })
        );

        assert.strictEqual(abuseResponse.status, 200);
        assert.deepStrictEqual(abuseResponse.headers.getSetCookie(), []);
        assert.strictEqual(
          abuseResponse.headers.get("x-content-type-options"),
          "nosniff"
        );
        assert.strictEqual(
          abuseResponse.headers.get("x-frame-options"),
          "DENY"
        );

        const abuseHtml = yield* Effect.promise(() => abuseResponse.text());

        assert.notInclude(abuseHtml, 'href="mailto:');
        assert.notInclude(abuseHtml, 'href="/abuse"');
        assert.include(
          abuseHtml,
          "No abuse-reporting email address is configured for this Mailquilt installation."
        );
        assert.include(abuseHtml, "postal address in the email footer");
        assert.include(abuseHtml, "abuse address or hosting provider");
      })
  );
});

layer(
  makeTestApp({
    abuseEmail: ABUSE_EMAIL,
    hosted: true,
    publicPagesUrl: PUBLIC_PAGES_ORIGIN,
  }),
  { timeout: "2 minutes" }
)("hosted tracking domain ownership and Host enforcement", (test) => {
  test.effect(
    "exposes publicPagesOrigin on GET /api/instance when hosted mode is enabled",
    () =>
      Effect.gen(function* checkHostedPublicPagesOrigin() {
        const client = yield* ApiClient;
        const status = yield* client.instance.status();

        assert.isTrue(status.hosted);
        assert.strictEqual(status.publicPagesOrigin, PUBLIC_PAGES_ORIGIN);
      })
  );

  test.effect(
    "shows DPA, Subprocessors, and Report abuse links on hosted public legal pages",
    () =>
      Effect.gen(function* checkHostedLegalLinks() {
        const fetchApp = yield* AppFetch;

        for (const path of ["/legal/terms", "/legal/privacy"]) {
          const response = yield* Effect.promise(() =>
            fetchApp(`${PUBLIC_PAGES_ORIGIN}${path}`, {
              headers: { "x-forwarded-proto": "https" },
            })
          );

          assert.strictEqual(response.status, 200);
          assert.deepStrictEqual(response.headers.getSetCookie(), []);
          assert.strictEqual(
            response.headers.get("x-content-type-options"),
            "nosniff"
          );
          assert.strictEqual(response.headers.get("x-frame-options"), "DENY");
          assert.strictEqual(response.headers.get("x-robots-tag"), "noindex");

          const html = yield* Effect.promise(() => response.text());

          const footerStart = html.indexOf("<footer");

          assert.isAbove(footerStart, -1);
          const footerHtml = html.slice(footerStart);

          assert.include(footerHtml, 'href="/abuse"');
          assert.include(footerHtml, 'href="/legal/dpa"');
          assert.include(footerHtml, 'href="/legal/subprocessors"');
        }
      })
  );

  test.effect(
    "rejects reserved and duplicate tracking domains and restricts /t/o and /t/c to the token Organization's active trackingDomain",
    () =>
      Effect.gen(function* hostedTrackingIsolation() {
        const fetchApp = yield* AppFetch;
        const worker = yield* QueueWorker;
        const outbox = yield* SmtpOutbox;
        const dnsZone = yield* DnsZone;
        const sql = yield* SqlClient.SqlClient;

        const clientA = yield* signedInClient;

        const orgA = yield* clientA.organizations.create({
          payload: { name: "Org A" },
        });

        const paramsA = { organizationId: orgA.id };

        const clientB = yield* signedInClient;

        const orgB = yield* clientB.organizations.create({
          payload: { name: "Org B" },
        });

        const paramsB = { organizationId: orgB.id };

        yield* clientA.organizations.updateTrackingDomain({
          params: paramsA,
          payload: { trackingDomain: "track.orga.example" },
        });

        const claimOrgADomain = yield* clientB.organizations
          .updateTrackingDomain({
            params: paramsB,
            payload: { trackingDomain: "track.orga.example" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(claimOrgADomain._tag, "TrackingDomainUnavailable");

        const claimOrgADomainUpper = yield* clientB.organizations
          .updateTrackingDomain({
            params: paramsB,
            payload: { trackingDomain: "Track.OrgA.Example" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(
          claimOrgADomainUpper._tag,
          "TrackingDomainUnavailable"
        );

        const claimAppHost = yield* clientB.organizations
          .updateTrackingDomain({
            params: paramsB,
            payload: { trackingDomain: "mailquilt.test" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(claimAppHost._tag, "TrackingDomainUnavailable");

        const claimPublicPagesHost = yield* clientB.organizations
          .updateTrackingDomain({
            params: paramsB,
            payload: { trackingDomain: "Pages.Mailquilt.Test" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(
          claimPublicPagesHost._tag,
          "TrackingDomainUnavailable"
        );

        const idempotentOrgA =
          yield* clientA.organizations.updateTrackingDomain({
            params: paramsA,
            payload: { trackingDomain: "track.orga.example" },
          });

        assert.strictEqual(idempotentOrgA.trackingDomain, "track.orga.example");

        yield* clientB.organizations.updateTrackingDomain({
          params: paramsB,
          payload: { trackingDomain: "track.orgb.example" },
        });
        yield* dnsZone.set("track.orgb.example", [
          cnameRecord("pages.mailquilt.test"),
        ]);

        const verifiedOrgB = yield* clientB.organizations.verifyTrackingDomain({
          params: paramsB,
        });

        assert.isNotNull(verifiedOrgB.trackingDomainVerifiedAt);

        yield* clientB.organizations.updatePostalAddress({
          params: paramsB,
          payload: { postalAddress: "22 Harbor Road\nBristol BS1 5AA" },
        });

        const domainB = DomainName.make("orgb-send.example");

        yield* addReadySendingDomain(
          { client: clientB, params: paramsB },
          domainB
        );

        const connectionB = yield* clientB.providerConnections.create({
          params: paramsB,
          payload: {
            from: { email: `news@${domainB}`, name: "Org B" },
            name: "SMTP B",
            provider: "smtp",
            smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
          },
        });

        const listB = yield* clientB.lists.create({
          params: paramsB,
          payload: { doubleOptIn: false, name: "Org B Subscribers" },
        });

        const contactB = yield* clientB.contacts.create({
          params: paramsB,
          payload: {
            email: ContactEmail.make(uniqueEmail()),
            listIds: [listB.id],
          },
        });

        const campaignB = yield* clientB.campaigns.create({
          params: paramsB,
          payload: {
            excludedListIds: [],
            from: { email: `news@${domainB}`, name: "Org B" },
            html: '<p><a href="https://orgb.example/launch">Launch</a></p>',
            listIds: [listB.id],
            providerConnectionId: connectionB.id,
            subject: "Org B hosted tracked",
            trackClicks: true,
            trackOpens: true,
          },
        });

        yield* clientB.campaigns.send({
          params: { ...paramsB, campaignId: campaignB.id },
        });
        yield* worker.deliverAll;

        const sentB = (yield* outbox.sent).find(
          (entry) => entry.email.subject === "Org B hosted tracked"
        );

        assert.isDefined(sentB);

        const openMatch =
          /https:\/\/track\.orgb\.example(?<path>\/t\/o\?token=[^"&]+)/u.exec(
            sentB?.email.html ?? ""
          );

        const clickMatch =
          /https:\/\/track\.orgb\.example(?<path>\/t\/c\?token=[^"&]+)/u.exec(
            sentB?.email.html ?? ""
          );

        assert.isNotNull(openMatch);
        assert.isNotNull(clickMatch);

        const openPath = openMatch?.groups?.path ?? "";
        const clickPath = clickMatch?.groups?.path ?? "";

        for (const [label, origin] of [
          ["PUBLIC_PAGES_URL", PUBLIC_PAGES_ORIGIN],
          ["Org A trackingDomain", "https://track.orga.example"],
          ["APP_URL", APP_URL],
        ] as const) {
          const openBlocked = yield* Effect.promise(() =>
            fetchApp(`${origin}${openPath}`, { redirect: "manual" })
          );

          const clickBlocked = yield* Effect.promise(() =>
            fetchApp(`${origin}${clickPath}`, { redirect: "manual" })
          );

          assertTokenSafeTrackingNotFound(openBlocked, `open on ${label}`);
          assertTokenSafeTrackingNotFound(clickBlocked, `click on ${label}`);
        }

        const reportBeforeOwnHost = yield* clientB.campaigns.report({
          params: { ...paramsB, campaignId: campaignB.id },
        });

        assert.strictEqual(reportBeforeOwnHost.opened, 0);
        assert.strictEqual(reportBeforeOwnHost.clicked, 0);

        const ownOpen = yield* Effect.promise(() =>
          fetchApp(`https://track.orgb.example${openPath}`, {
            redirect: "manual",
          })
        );

        const ownClick = yield* Effect.promise(() =>
          fetchApp(`https://track.orgb.example${clickPath}`, {
            redirect: "manual",
          })
        );

        assert.strictEqual(ownOpen.status, 200);
        assert.strictEqual(ownOpen.headers.get("content-type"), "image/gif");
        assert.strictEqual(ownClick.status, 302);
        assert.strictEqual(
          ownClick.headers.get("location"),
          "https://orgb.example/launch"
        );

        const reportAfterOwnHost = yield* clientB.campaigns.report({
          params: { ...paramsB, campaignId: campaignB.id },
        });

        assert.strictEqual(reportAfterOwnHost.opened, 1);
        assert.strictEqual(reportAfterOwnHost.clicked, 1);

        yield* clientB.organizations.updateTrackingDomain({
          params: paramsB,
          payload: { trackingDomain: null },
        });

        for (const [label, origin] of [
          ["Org B former trackingDomain", "https://track.orgb.example"],
          ["PUBLIC_PAGES_URL after clear", PUBLIC_PAGES_ORIGIN],
        ] as const) {
          const openAfterClear = yield* Effect.promise(() =>
            fetchApp(`${origin}${openPath}`, { redirect: "manual" })
          );

          const clickAfterClear = yield* Effect.promise(() =>
            fetchApp(`${origin}${clickPath}`, { redirect: "manual" })
          );

          assertTokenSafeTrackingNotFound(openAfterClear, `open on ${label}`);
          assertTokenSafeTrackingNotFound(clickAfterClear, `click on ${label}`);
        }

        yield* clientA.organizations.updateTrackingDomain({
          params: paramsA,
          payload: { trackingDomain: "track.orgb.example" },
        });

        const openAfterReclaim = yield* Effect.promise(() =>
          fetchApp(`https://track.orgb.example${openPath}`, {
            redirect: "manual",
          })
        );

        const clickAfterReclaim = yield* Effect.promise(() =>
          fetchApp(`https://track.orgb.example${clickPath}`, {
            redirect: "manual",
          })
        );

        assertTokenSafeTrackingNotFound(
          openAfterReclaim,
          "Org B open token after Org A reclaimed domain"
        );
        assertTokenSafeTrackingNotFound(
          clickAfterReclaim,
          "Org B click token after Org A reclaimed domain"
        );

        const [eventCount] = yield* sql<{ readonly count: number }>`
          select count(*)::int as count
          from delivery_events
          where organization_id = ${orgB.id}
            and campaign_id = ${campaignB.id}
            and contact_id = ${contactB.id}
            and kind in ('opened', 'clicked')
        `;

        assert.strictEqual(eventCount?.count, 2);
      })
  );
});
