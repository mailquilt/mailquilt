import { assert, layer } from "@effect/vitest";
import { TURNSTILE_TOKEN_HEADER } from "@repo/contract";
import {
  Captcha,
  maintainOnboardingLifecycleEmails,
  SignedTokens,
} from "@repo/core";
import { SystemMailerOutbox } from "@repo/core/testing";
import {
  ONBOARDING_STALLED_NO_ORG_EMAIL_SUBJECT,
  ONBOARDING_WELCOME_EMAIL_SUBJECT,
  onboardingStalledFirstSendEmailSubject,
  onboardingStalledSetupEmailSubject,
  onboardingTrialEndingEmailSubject,
} from "@repo/domain";
import { DateTime, Duration, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";

import {
  activeCookies,
  clientWithCookie,
  PASSWORD,
  send,
  uniqueEmail,
  uniqueIp,
  verificationLinkFor,
} from "./accounts.ts";
import { assertPublicPageHeaders } from "./campaign-emails.ts";
import {
  APP_URL,
  AppFetch,
  makeTestApp,
  TRUSTED_IP_HEADER,
} from "./harness.ts";

const PUBLIC_PAGES_ORIGIN = "https://pages.mailquilt.test";
const POSTAL_ADDRESS = "Mailquilt Cloud LLC, 100 Market St, San Francisco, CA";
const VALID_TURNSTILE_TOKEN = "valid-onboarding-turnstile-token";

const hostedCaptcha = Layer.succeed(Captcha, {
  challenge: { kind: "turnstile", siteKey: "test-site-key" },
  verify: (submission) =>
    Effect.succeed(submission.token === VALID_TURNSTILE_TOKEN),
});

const verifyUserAndGetCookie = (email: string, hosted: boolean) =>
  Effect.gen(function* verifyUser() {
    const headers = hosted
      ? {
          [TRUSTED_IP_HEADER]: uniqueIp(),
          [TURNSTILE_TOKEN_HEADER]: VALID_TURNSTILE_TOKEN,
        }
      : {
          [TRUSTED_IP_HEADER]: uniqueIp(),
        };

    const signUpResponse = yield* send("POST", "/api/auth/sign-up/email", {
      body: { email, name: "Builder", password: PASSWORD },
      headers,
    });

    assert.strictEqual(signUpResponse.status, 200);

    const link = yield* verificationLinkFor(email);

    assert.isDefined(link);
    const verified = yield* send("GET", link.slice(APP_URL.length));

    assert.strictEqual(verified.status, 302);
    const cookie = activeCookies(verified);

    assert.notStrictEqual(cookie, "");

    return cookie;
  });

const userIdByEmail = (email: string) =>
  Effect.gen(function* lookupUserId() {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql<{ readonly id: string }>`
      SELECT id FROM users WHERE lower(email) = lower(${email}) LIMIT 1
    `;

    assert.strictEqual(rows.length, 1);

    return rows[0]?.id ?? "";
  });

const assertLifecycleEmailCompliance = (
  email:
    | {
        readonly headers?: Readonly<Record<string, string>>;
        readonly html?: string;
        readonly text: string;
      }
    | undefined
) => {
  assert.isDefined(email);
  assert.include(email.text, POSTAL_ADDRESS);
  assert.include(email.html ?? "", POSTAL_ADDRESS);
  assert.strictEqual(
    email.headers?.["List-Unsubscribe-Post"],
    "List-Unsubscribe=One-Click"
  );

  const listUnsub = email.headers?.["List-Unsubscribe"] ?? "";

  assert.isTrue(
    listUnsub.startsWith(
      `<${PUBLIC_PAGES_ORIGIN}/onboarding-unsubscribe?token=`
    )
  );
  assert.isTrue(listUnsub.endsWith(">"));

  return listUnsub.slice(1, -1);
};

layer(
  makeTestApp({
    captcha: hostedCaptcha,
    hosted: true,
    operatorPostalAddress: POSTAL_ADDRESS,
    publicPagesUrl: PUBLIC_PAGES_ORIGIN,
    setupTurnstileToken: VALID_TURNSTILE_TOKEN,
    install: "open",
  }),
  { timeout: "60 seconds" }
)("hosted onboarding lifecycle emails", (it) => {
  it.effect(
    "sends Welcome once with RFC 8058 headers and physical postal address, and stays idempotent across maintenance sweeps",
    () =>
      Effect.gen(function* testWelcomeIdempotency() {
        const outbox = yield* SystemMailerOutbox;
        const email = uniqueEmail();

        yield* verifyUserAndGetCookie(email, true);

        const welcomeAfterVerify = (yield* outbox.sent).filter(
          (mail) =>
            mail.to === email &&
            mail.subject === ONBOARDING_WELCOME_EMAIL_SUBJECT
        );

        assert.strictEqual(welcomeAfterVerify.length, 1);
        assertLifecycleEmailCompliance(welcomeAfterVerify[0]);

        yield* maintainOnboardingLifecycleEmails;
        const secondSweep = yield* maintainOnboardingLifecycleEmails;

        assert.strictEqual(secondSweep.welcomeSent, 0);

        const welcomeAfterSweep = (yield* outbox.sent).filter(
          (mail) =>
            mail.to === email &&
            mail.subject === ONBOARDING_WELCOME_EMAIL_SUBJECT
        );

        assert.strictEqual(welcomeAfterSweep.length, 1);
      })
  );

  it.effect(
    "sends Stalled Setup only to owner and admin (never member) for 24–48h orgs missing provider or ready domain",
    () =>
      Effect.gen(function* testStalledSetupRolesAndEligibility() {
        const outbox = yield* SystemMailerOutbox;
        const sql = yield* SqlClient.SqlClient;
        const ownerEmail = uniqueEmail();
        const adminEmail = uniqueEmail();
        const memberEmail = uniqueEmail();

        const ownerCookie = yield* verifyUserAndGetCookie(ownerEmail, true);
        yield* verifyUserAndGetCookie(adminEmail, true);
        yield* verifyUserAndGetCookie(memberEmail, true);

        const ownerId = yield* userIdByEmail(ownerEmail);
        const adminId = yield* userIdByEmail(adminEmail);
        const memberId = yield* userIdByEmail(memberEmail);

        const ownerClient = yield* clientWithCookie(ownerCookie);

        const stalledOrg = yield* ownerClient.organizations.create({
          payload: { name: "Stalled Co" },
        });

        const readyOrg = yield* ownerClient.organizations.create({
          payload: { name: "Ready Co" },
        });

        const stalledAge = DateTime.toDateUtc(
          DateTime.subtractDuration(yield* DateTime.now, Duration.hours(30))
        );

        yield* sql`
          UPDATE organizations SET created_at = ${stalledAge}
          WHERE id IN (${stalledOrg.id}, ${readyOrg.id})
        `;

        yield* sql`
          INSERT INTO members (id, organization_id, user_id, role)
          VALUES
            (${`mem_admin_${crypto.randomUUID()}`}, ${stalledOrg.id}, ${adminId}, 'admin'),
            (${`mem_member_${crypto.randomUUID()}`}, ${stalledOrg.id}, ${memberId}, 'member')
        `;

        yield* sql`
          INSERT INTO provider_connections (id, organization_id, name, provider, from_email, settings)
          VALUES (
            ${`pcn_${crypto.randomUUID()}`},
            ${readyOrg.id},
            'SMTP',
            'smtp',
            'hello@ready.example',
            '{"host":"smtp.example.com","port":587,"security":"starttls"}'::jsonb
          )
        `;

        yield* sql`
          INSERT INTO sending_domains (id, organization_id, domain, dkim_selectors, last_check)
          VALUES (
            ${`sdm_${crypto.randomUUID()}`},
            ${readyOrg.id},
            'ready.example',
            ARRAY['s1'],
            '{"status":"ready"}'::jsonb
          )
        `;

        const before = (yield* outbox.sent).length;
        const firstRun = yield* maintainOnboardingLifecycleEmails;

        assert.isTrue(firstRun.stalledSetupSent >= 2);

        const sent = (yield* outbox.sent).slice(before);
        const stalledSubject = onboardingStalledSetupEmailSubject("Stalled Co");

        const stalledEmails = sent.filter(
          (mail) => mail.subject === stalledSubject
        );

        assert.strictEqual(stalledEmails.length, 2);
        assert.deepStrictEqual(
          stalledEmails.map((mail) => mail.to).toSorted(),
          [ownerEmail, adminEmail].toSorted()
        );
        assert.isFalse(stalledEmails.some((mail) => mail.to === memberEmail));
        assert.isFalse(
          sent.some(
            (mail) =>
              mail.subject === onboardingStalledSetupEmailSubject("Ready Co")
          )
        );
        assertLifecycleEmailCompliance(stalledEmails[0]);
        assert.isTrue(ownerId.length > 0);

        const secondRun = yield* maintainOnboardingLifecycleEmails;

        assert.strictEqual(secondRun.stalledSetupSent, 0);
      })
  );

  it.effect(
    "sends Trial Ending Day 10 and Day 13 only for trialing billing accounts with organizationCount > 0",
    () =>
      Effect.gen(function* testTrialEndingGuards() {
        const outbox = yield* SystemMailerOutbox;
        const sql = yield* SqlClient.SqlClient;
        const activeTrialEmail = uniqueEmail();
        const orphanTrialEmail = uniqueEmail();
        const paidPlanEmail = uniqueEmail();

        const activeTrialCookie = yield* verifyUserAndGetCookie(
          activeTrialEmail,
          true
        );

        yield* verifyUserAndGetCookie(orphanTrialEmail, true);
        const paidCookie = yield* verifyUserAndGetCookie(paidPlanEmail, true);

        const orphanOwnerId = yield* userIdByEmail(orphanTrialEmail);
        const activeTrialClient = yield* clientWithCookie(activeTrialCookie);
        const paidClient = yield* clientWithCookie(paidCookie);

        const activeOrg = yield* activeTrialClient.organizations.create({
          payload: { name: "Trial Org" },
        });

        const paidOrg = yield* paidClient.organizations.create({
          payload: { name: "Paid Org" },
        });

        const orphanAccountId = `bac_orphan_${crypto.randomUUID()}`;
        const now = yield* DateTime.now;

        const day10EndsAt = DateTime.toDateUtc(
          DateTime.addDuration(now, Duration.hours(84))
        );

        yield* sql`
          INSERT INTO billing_accounts (id, owner_user_id, plan, status, trial_ends_at)
          VALUES (${orphanAccountId}, ${orphanOwnerId}, 'pro', 'trialing', ${day10EndsAt})
        `;

        yield* sql`
          UPDATE billing_accounts
          SET trial_ends_at = ${day10EndsAt}
          WHERE id = (SELECT billing_account_id FROM organizations WHERE id = ${activeOrg.id})
        `;

        yield* sql`
          UPDATE billing_accounts
          SET status = 'active', trial_ends_at = ${day10EndsAt}
          WHERE id = (SELECT billing_account_id FROM organizations WHERE id = ${paidOrg.id})
        `;

        const beforeDay10 = (yield* outbox.sent).length;

        yield* maintainOnboardingLifecycleEmails;

        const day10Sent = (yield* outbox.sent)
          .slice(beforeDay10)
          .filter(
            (mail) => mail.subject === onboardingTrialEndingEmailSubject(4)
          );

        assert.strictEqual(day10Sent.length, 1);
        assert.strictEqual(day10Sent[0]?.to, activeTrialEmail);
        assertLifecycleEmailCompliance(day10Sent[0]);

        const beforeDay10Repeat = (yield* outbox.sent).length;

        yield* maintainOnboardingLifecycleEmails;
        assert.strictEqual(
          (yield* outbox.sent)
            .slice(beforeDay10Repeat)
            .filter(
              (mail) => mail.subject === onboardingTrialEndingEmailSubject(4)
            ).length,
          0
        );

        const day13EndsAt = DateTime.toDateUtc(
          DateTime.addDuration(now, Duration.hours(12))
        );

        yield* sql`
          UPDATE billing_accounts
          SET trial_ends_at = ${day13EndsAt}
          WHERE id = (SELECT billing_account_id FROM organizations WHERE id = ${activeOrg.id})
        `;

        yield* sql`
          UPDATE billing_accounts
          SET trial_ends_at = ${day13EndsAt}
          WHERE id = ${orphanAccountId}
        `;

        const beforeDay13 = (yield* outbox.sent).length;

        yield* maintainOnboardingLifecycleEmails;

        const day13Sent = (yield* outbox.sent)
          .slice(beforeDay13)
          .filter(
            (mail) => mail.subject === onboardingTrialEndingEmailSubject(1)
          );

        assert.strictEqual(day13Sent.length, 1);
        assert.strictEqual(day13Sent[0]?.to, activeTrialEmail);
        assertLifecycleEmailCompliance(day13Sent[0]);
      })
  );

  it.effect(
    "skips suspended trial organizations and fires Day 10 / Day 13 accurately for 03:05 UTC and 02:55 UTC signups",
    () =>
      Effect.gen(function* testTrialEndingBoundariesAndSuspension() {
        const outbox = yield* SystemMailerOutbox;
        const sql = yield* SqlClient.SqlClient;
        const now = yield* DateTime.now;

        const suspendedEmail = uniqueEmail();
        const afterSweepEmail = uniqueEmail();
        const beforeSweepEmail = uniqueEmail();

        const suspendedCookie = yield* verifyUserAndGetCookie(
          suspendedEmail,
          true
        );

        const afterSweepCookie = yield* verifyUserAndGetCookie(
          afterSweepEmail,
          true
        );

        const beforeSweepCookie = yield* verifyUserAndGetCookie(
          beforeSweepEmail,
          true
        );

        const suspendedClient = yield* clientWithCookie(suspendedCookie);
        const afterClient = yield* clientWithCookie(afterSweepCookie);
        const beforeClient = yield* clientWithCookie(beforeSweepCookie);

        const suspendedOrg = yield* suspendedClient.organizations.create({
          payload: { name: "Suspended Trial Org" },
        });

        const afterOrg = yield* afterClient.organizations.create({
          payload: { name: "After Sweep Org" },
        });

        const beforeOrg = yield* beforeClient.organizations.create({
          payload: { name: "Before Sweep Org" },
        });

        const setOrgTrialEndsAt = (orgId: string, endsAt: Date) => sql`
          UPDATE billing_accounts
          SET trial_ends_at = ${endsAt}
          WHERE id = (SELECT billing_account_id FROM organizations WHERE id = ${orgId})
        `;

        yield* sql`
          UPDATE organizations
          SET suspended_at = ${DateTime.toDateUtc(now)},
              suspended_reason = 'Policy violation'
          WHERE id = ${suspendedOrg.id}
        `;

        yield* setOrgTrialEndsAt(
          suspendedOrg.id,
          DateTime.toDateUtc(DateTime.addDuration(now, Duration.hours(84)))
        );

        yield* setOrgTrialEndsAt(
          afterOrg.id,
          DateTime.toDateUtc(
            DateTime.addDuration(now, Duration.minutes(5 * 24 * 60 + 5))
          )
        );

        yield* setOrgTrialEndsAt(
          beforeOrg.id,
          DateTime.toDateUtc(
            DateTime.addDuration(now, Duration.minutes(5 * 24 * 60 - 5))
          )
        );

        const beforeFirst = (yield* outbox.sent).length;

        yield* maintainOnboardingLifecycleEmails;

        const firstEmails = (yield* outbox.sent).slice(beforeFirst);

        assert.strictEqual(
          firstEmails.filter((mail) => mail.to === suspendedEmail).length,
          0
        );
        assert.strictEqual(
          firstEmails.filter((mail) => mail.to === afterSweepEmail).length,
          0
        );

        const beforeDay10 = firstEmails.filter(
          (mail) => mail.to === beforeSweepEmail
        );

        assert.strictEqual(beforeDay10.length, 1);
        assert.strictEqual(
          beforeDay10[0]?.subject,
          onboardingTrialEndingEmailSubject(5)
        );

        yield* setOrgTrialEndsAt(
          afterOrg.id,
          DateTime.toDateUtc(
            DateTime.addDuration(now, Duration.minutes(4 * 24 * 60 + 5))
          )
        );

        const beforeSecond = (yield* outbox.sent).length;

        yield* maintainOnboardingLifecycleEmails;

        const afterDay10 = (yield* outbox.sent)
          .slice(beforeSecond)
          .filter((mail) => mail.to === afterSweepEmail);

        assert.strictEqual(afterDay10.length, 1);
        assert.strictEqual(
          afterDay10[0]?.subject,
          onboardingTrialEndingEmailSubject(5)
        );

        yield* setOrgTrialEndsAt(
          afterOrg.id,
          DateTime.toDateUtc(
            DateTime.addDuration(now, Duration.minutes(2 * 24 * 60 + 5))
          )
        );
        yield* setOrgTrialEndsAt(
          beforeOrg.id,
          DateTime.toDateUtc(
            DateTime.addDuration(now, Duration.minutes(2 * 24 * 60 - 5))
          )
        );

        const beforeThird = (yield* outbox.sent).length;

        yield* maintainOnboardingLifecycleEmails;
        const thirdEmails = (yield* outbox.sent).slice(beforeThird);

        assert.strictEqual(
          thirdEmails.filter((mail) => mail.to === afterSweepEmail).length,
          0
        );

        const beforeDay13 = thirdEmails.filter(
          (mail) => mail.to === beforeSweepEmail
        );

        assert.strictEqual(beforeDay13.length, 1);
        assert.strictEqual(
          beforeDay13[0]?.subject,
          onboardingTrialEndingEmailSubject(2)
        );

        yield* setOrgTrialEndsAt(
          afterOrg.id,
          DateTime.toDateUtc(
            DateTime.addDuration(now, Duration.minutes(1 * 24 * 60 + 5))
          )
        );
        yield* setOrgTrialEndsAt(
          beforeOrg.id,
          DateTime.toDateUtc(
            DateTime.addDuration(now, Duration.minutes(24 * 60 - 5))
          )
        );

        const beforeFourth = (yield* outbox.sent).length;

        yield* maintainOnboardingLifecycleEmails;
        const fourthEmails = (yield* outbox.sent).slice(beforeFourth);

        assert.strictEqual(
          fourthEmails.filter((mail) => mail.to === beforeSweepEmail).length,
          0
        );

        const afterDay13 = fourthEmails.filter(
          (mail) => mail.to === afterSweepEmail
        );

        assert.strictEqual(afterDay13.length, 1);
        assert.strictEqual(
          afterDay13[0]?.subject,
          onboardingTrialEndingEmailSubject(2)
        );
        assert.notInclude(afterDay13[0]?.subject ?? "", "tomorrow");

        yield* setOrgTrialEndsAt(
          afterOrg.id,
          DateTime.toDateUtc(DateTime.addDuration(now, Duration.minutes(5)))
        );

        const beforeFinal = (yield* outbox.sent).length;

        yield* maintainOnboardingLifecycleEmails;
        assert.strictEqual(
          (yield* outbox.sent)
            .slice(beforeFinal)
            .filter((mail) => mail.to === afterSweepEmail).length,
          0
        );
      })
  );

  it.effect(
    "does not send catch-up Welcome emails to instance_admin accounts",
    () =>
      Effect.gen(function* testSkipInstanceAdminWelcome() {
        const outbox = yield* SystemMailerOutbox;
        const sql = yield* SqlClient.SqlClient;
        const adminEmail = uniqueEmail();
        const adminId = `usr_admin_${crypto.randomUUID()}`;

        const createdAt = DateTime.toDateUtc(
          DateTime.subtractDuration(yield* DateTime.now, Duration.hours(1))
        );

        yield* sql`
          INSERT INTO users (id, email, email_verified, name, instance_admin, created_at)
          VALUES (${adminId}, ${adminEmail}, true, 'Operator', true, ${createdAt})
        `;

        const before = (yield* outbox.sent).length;

        yield* maintainOnboardingLifecycleEmails;

        const sent = (yield* outbox.sent)
          .slice(before)
          .filter(
            (mail) =>
              mail.to === adminEmail &&
              mail.subject === ONBOARDING_WELCOME_EMAIL_SUBJECT
          );

        assert.strictEqual(sent.length, 0);
      })
  );

  it.effect(
    "returns 404 for a valid onboarding-unsubscribe token belonging to a deleted user",
    () =>
      Effect.gen(function* testDeletedUserUnsubscribe() {
        const fetchApp = yield* AppFetch;
        const outbox = yield* SystemMailerOutbox;
        const sql = yield* SqlClient.SqlClient;
        const email = uniqueEmail();

        yield* verifyUserAndGetCookie(email, true);
        const userId = yield* userIdByEmail(email);

        const welcome = (yield* outbox.sent).find(
          (mail) =>
            mail.to === email &&
            mail.subject === ONBOARDING_WELCOME_EMAIL_SUBJECT
        );

        assert.isDefined(welcome);
        const unsubUrl = assertLifecycleEmailCompliance(welcome);

        yield* sql`DELETE FROM users WHERE id = ${userId}`;

        const deletedGet = yield* Effect.promise(() => fetchApp(unsubUrl));

        assert.strictEqual(deletedGet.status, 404);
        assertPublicPageHeaders(deletedGet.headers);
        assert.include(
          yield* Effect.promise(() => deletedGet.text()),
          "This unsubscribe link doesn’t work"
        );

        const deletedOneClickPost = yield* Effect.promise(() =>
          fetchApp(unsubUrl, {
            body: "List-Unsubscribe=One-Click",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            method: "POST",
          })
        );

        assert.strictEqual(deletedOneClickPost.status, 404);
        assert.strictEqual(
          deletedOneClickPost.headers.get("cache-control"),
          "no-store"
        );
        assert.strictEqual(
          deletedOneClickPost.headers.get("referrer-policy"),
          "no-referrer"
        );

        const deletedFormPost = yield* Effect.promise(() =>
          fetchApp(unsubUrl, {
            body: "page=1",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            method: "POST",
          })
        );

        assert.strictEqual(deletedFormPost.status, 404);
        assertPublicPageHeaders(deletedFormPost.headers);
      })
  );

  it.effect(
    "supports RFC 8058 one-click unsubscribe on PUBLIC_PAGES_URL, enforces host isolation, rejects tampered/cross-purpose tokens, and suppresses future sends",
    () =>
      Effect.gen(function* testOneClickAndPreferences() {
        const fetchApp = yield* AppFetch;
        const outbox = yield* SystemMailerOutbox;
        const sql = yield* SqlClient.SqlClient;
        const tokens = yield* SignedTokens;
        const email = uniqueEmail();
        const cookie = yield* verifyUserAndGetCookie(email, true);
        const client = yield* clientWithCookie(cookie);

        const welcome = (yield* outbox.sent).find(
          (mail) =>
            mail.to === email &&
            mail.subject === ONBOARDING_WELCOME_EMAIL_SUBJECT
        );

        assert.isDefined(welcome);
        const unsubUrl = assertLifecycleEmailCompliance(welcome);
        const parsed = new URL(unsubUrl);
        const pathAndQuery = `${parsed.pathname}${parsed.search}`;

        const wrongHostGet = yield* Effect.promise(() =>
          fetchApp(`${APP_URL}${pathAndQuery}`)
        );

        assert.strictEqual(wrongHostGet.status, 404);
        assertPublicPageHeaders(wrongHostGet.headers);

        const wrongHostPost = yield* Effect.promise(() =>
          fetchApp(`${APP_URL}${pathAndQuery}`, {
            body: "List-Unsubscribe=One-Click",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            method: "POST",
          })
        );

        assert.strictEqual(wrongHostPost.status, 404);
        assertPublicPageHeaders(wrongHostPost.headers);

        const tampered = yield* Effect.promise(() =>
          fetchApp(
            `${PUBLIC_PAGES_ORIGIN}/onboarding-unsubscribe?token=1.tampered.sig`
          )
        );

        assert.strictEqual(tampered.status, 404);
        assertPublicPageHeaders(tampered.headers);

        const wrongPurposeToken = yield* tokens.sign(
          "unsubscribe",
          "org_01.cmp_01.cnt_01"
        );

        const crossPurpose = yield* Effect.promise(() =>
          fetchApp(
            `${PUBLIC_PAGES_ORIGIN}/onboarding-unsubscribe?token=${encodeURIComponent(wrongPurposeToken)}`,
            {
              body: "List-Unsubscribe=One-Click",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              method: "POST",
            }
          )
        );

        assert.strictEqual(crossPurpose.status, 404);
        assert.strictEqual(
          crossPurpose.headers.get("cache-control"),
          "no-store"
        );
        assert.strictEqual(
          crossPurpose.headers.get("referrer-policy"),
          "no-referrer"
        );

        const confirmPageResponse = yield* Effect.promise(() =>
          fetchApp(unsubUrl)
        );

        assert.strictEqual(confirmPageResponse.status, 200);
        assertPublicPageHeaders(confirmPageResponse.headers);
        assert.include(
          yield* Effect.promise(() => confirmPageResponse.text()),
          "Unsubscribe from onboarding emails?"
        );

        const prefsBefore =
          yield* client.account.getOnboardingEmailPreferences();

        assert.strictEqual(prefsBefore.hosted, true);
        assert.strictEqual(prefsBefore.enabled, true);

        const oneClickPost = yield* Effect.promise(() =>
          fetchApp(unsubUrl, {
            body: "List-Unsubscribe=One-Click",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            method: "POST",
          })
        );

        assert.strictEqual(oneClickPost.status, 200);
        assert.strictEqual(
          oneClickPost.headers.get("cache-control"),
          "no-store"
        );
        assert.strictEqual(
          oneClickPost.headers.get("referrer-policy"),
          "no-referrer"
        );

        const prefsAfterOneClick =
          yield* client.account.getOnboardingEmailPreferences();

        assert.strictEqual(prefsAfterOneClick.enabled, false);

        const stalledOrg = yield* client.organizations.create({
          payload: { name: "Opted Out Org" },
        });

        const stalledAge = DateTime.toDateUtc(
          DateTime.subtractDuration(yield* DateTime.now, Duration.hours(30))
        );

        yield* sql`
          UPDATE organizations SET created_at = ${stalledAge}
          WHERE id = ${stalledOrg.id}
        `;

        const beforeSuppressed = (yield* outbox.sent).length;

        yield* maintainOnboardingLifecycleEmails;
        assert.strictEqual(
          (yield* outbox.sent)
            .slice(beforeSuppressed)
            .filter((mail) => mail.to === email).length,
          0
        );

        const reEnabled =
          yield* client.account.updateOnboardingEmailPreferences({
            payload: { enabled: true },
          });

        assert.strictEqual(reEnabled.enabled, true);
        assert.strictEqual(reEnabled.hosted, true);

        const disabledAgain =
          yield* client.account.updateOnboardingEmailPreferences({
            payload: { enabled: false },
          });

        assert.strictEqual(disabledAgain.enabled, false);
      })
  );

  it.effect(
    "sends stalled_no_org only to verified users with 0 orgs and no pending invitations after 24–48h, and stalled_first_send only to ready orgs with 0 sends after 72–96h",
    () =>
      Effect.gen(function* testStalledNoOrgAndFirstSend() {
        const outbox = yield* SystemMailerOutbox;
        const sql = yield* SqlClient.SqlClient;
        const now = yield* DateTime.now;

        const thirtyHoursAgo = DateTime.toDateUtc(
          DateTime.subtractDuration(now, Duration.hours(30))
        );

        const eightyHoursAgo = DateTime.toDateUtc(
          DateTime.subtractDuration(now, Duration.hours(80))
        );

        const noOrgEmail = uniqueEmail();
        const noOrgCookie = yield* verifyUserAndGetCookie(noOrgEmail, true);
        const noOrgClient = yield* clientWithCookie(noOrgCookie);

        const noOrgUserRows = yield* sql<{ readonly id: string }>`
          select id from users where email = ${noOrgEmail}
        `;

        const noOrgUserId = noOrgUserRows[0]?.id;
        assert.isDefined(noOrgUserId);

        yield* sql`
          update users set created_at = ${thirtyHoursAgo} where id = ${noOrgUserId}
        `;

        const invitedEmail = uniqueEmail();
        yield* verifyUserAndGetCookie(invitedEmail, true);

        const invitedUserRows = yield* sql<{ readonly id: string }>`
          select id from users where email = ${invitedEmail}
        `;

        const invitedUserId = invitedUserRows[0]?.id;
        assert.isDefined(invitedUserId);

        yield* sql`
          update users set created_at = ${thirtyHoursAgo} where id = ${invitedUserId}
        `;

        const ownerEmail = uniqueEmail();
        const ownerCookie = yield* verifyUserAndGetCookie(ownerEmail, true);
        const ownerClient = yield* clientWithCookie(ownerCookie);

        const readyOrg = yield* ownerClient.organizations.create({
          payload: { name: "Ready Never Sent Org" },
        });

        yield* ownerClient.invitations.create({
          params: { organizationId: readyOrg.id },
          payload: { email: invitedEmail, role: "member" },
        });

        yield* sql`
          insert into provider_connections (
            id, organization_id, name, provider, from_email, settings
          )
          values (
            ${"pcn_01jq8m4k9v2x7m3n5p8q1r2s3z"},
            ${readyOrg.id},
            'Test SMTP',
            'smtp',
            'news@ready.example',
            '{"host":"smtp.example.com","port":587,"security":"starttls"}'::jsonb
          )
        `;

        yield* sql`
          insert into sending_domains (
            id, organization_id, domain, dkim_selectors, last_check
          )
          values (
            ${"sdm_01jq8m4k9v2x7m3n5p8q1r2s3z"},
            ${readyOrg.id},
            'ready.example',
            ARRAY['mail'],
            '{"status":"ready","checkedAt":"2026-12-20T00:00:00.000Z"}'::jsonb
          )
        `;

        yield* sql`
          update organizations set created_at = ${eightyHoursAgo} where id = ${readyOrg.id}
        `;

        const sweep = yield* maintainOnboardingLifecycleEmails;

        assert.isAtLeast(sweep.stalledNoOrgSent, 1);
        assert.isAtLeast(sweep.stalledFirstSendSent, 1);

        const allSent = yield* outbox.sent;

        const noOrgMails = allSent.filter(
          (mail) =>
            mail.to === noOrgEmail &&
            mail.subject === ONBOARDING_STALLED_NO_ORG_EMAIL_SUBJECT
        );

        assert.strictEqual(noOrgMails.length, 1);
        assertLifecycleEmailCompliance(noOrgMails[0]);

        const invitedMails = allSent.filter(
          (mail) =>
            mail.to === invitedEmail &&
            mail.subject === ONBOARDING_STALLED_NO_ORG_EMAIL_SUBJECT
        );

        assert.strictEqual(invitedMails.length, 0);

        const firstSendSubject = onboardingStalledFirstSendEmailSubject(
          readyOrg.name
        );

        const firstSendMails = allSent.filter(
          (mail) => mail.to === ownerEmail && mail.subject === firstSendSubject
        );

        assert.strictEqual(firstSendMails.length, 1);
        assertLifecycleEmailCompliance(firstSendMails[0]);

        assert.isDefined(noOrgClient);
      })
  );
});

layer(
  makeTestApp({
    hosted: false,
    install: "open",
    publicPagesUrl: PUBLIC_PAGES_ORIGIN,
  }),
  { timeout: "60 seconds" }
)("self-hosted onboarding lifecycle email guard", (it) => {
  it.effect(
    "sends zero onboarding emails, reports hosted: false on /account/onboarding-emails, and returns empty 404 on /onboarding-unsubscribe",
    () =>
      Effect.gen(function* testSelfHostedGuard() {
        const fetchApp = yield* AppFetch;
        const outbox = yield* SystemMailerOutbox;
        const tokens = yield* SignedTokens;
        const email = uniqueEmail();
        const cookie = yield* verifyUserAndGetCookie(email, false);

        const client = yield* clientWithCookie(cookie);
        const prefs = yield* client.account.getOnboardingEmailPreferences();

        assert.strictEqual(prefs.hosted, false);
        assert.strictEqual(prefs.enabled, false);

        const updated = yield* client.account.updateOnboardingEmailPreferences({
          payload: { enabled: true },
        });

        assert.strictEqual(updated.hosted, false);
        assert.strictEqual(updated.enabled, false);

        const userId = yield* userIdByEmail(email);

        const token = yield* tokens.sign("onboarding-unsubscribe", userId);

        const unsubUrl = `${PUBLIC_PAGES_ORIGIN}/onboarding-unsubscribe?token=${encodeURIComponent(token)}`;

        const getResponse = yield* Effect.promise(() => fetchApp(unsubUrl));

        assert.strictEqual(getResponse.status, 404);
        assert.strictEqual(yield* Effect.promise(() => getResponse.text()), "");
        assert.strictEqual(
          getResponse.headers.get("cache-control"),
          "no-store"
        );
        assert.strictEqual(
          getResponse.headers.get("referrer-policy"),
          "no-referrer"
        );
        assert.strictEqual(getResponse.headers.get("x-robots-tag"), "noindex");
        assert.strictEqual(
          getResponse.headers.get("x-content-type-options"),
          "nosniff"
        );
        assert.strictEqual(getResponse.headers.get("x-frame-options"), "DENY");
        assert.strictEqual(
          getResponse.headers.get("content-security-policy"),
          "default-src 'none'; frame-ancestors 'none'"
        );

        const postResponse = yield* Effect.promise(() =>
          fetchApp(unsubUrl, {
            body: "List-Unsubscribe=One-Click",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            method: "POST",
          })
        );

        assert.strictEqual(postResponse.status, 404);
        assert.strictEqual(
          yield* Effect.promise(() => postResponse.text()),
          ""
        );
        assert.strictEqual(
          postResponse.headers.get("cache-control"),
          "no-store"
        );
        assert.strictEqual(
          postResponse.headers.get("referrer-policy"),
          "no-referrer"
        );
        assert.strictEqual(postResponse.headers.get("x-robots-tag"), "noindex");
        assert.strictEqual(
          postResponse.headers.get("x-content-type-options"),
          "nosniff"
        );
        assert.strictEqual(postResponse.headers.get("x-frame-options"), "DENY");
        assert.strictEqual(
          postResponse.headers.get("content-security-policy"),
          "default-src 'none'; frame-ancestors 'none'"
        );

        const before = (yield* outbox.sent).length;
        const sweep = yield* maintainOnboardingLifecycleEmails;

        assert.deepStrictEqual(sweep, {
          stalledFirstSendSent: 0,
          stalledNoOrgSent: 0,
          stalledSetupSent: 0,
          trialEndingSent: 0,
          welcomeSent: 0,
        });
        assert.strictEqual((yield* outbox.sent).length, before);
      })
  );

  it.effect(
    "sends trial-ending emails only to the billing account owner and never client organization owners",
    () =>
      Effect.gen(function* testAgencyBillingIsolation() {
        const outbox = yield* SystemMailerOutbox;
        const sql = yield* SqlClient.SqlClient;
        const now = yield* DateTime.now;
        const agencyOwnerEmail = uniqueEmail();
        const clientOwnerEmail = uniqueEmail();

        const agencyCookie = yield* verifyUserAndGetCookie(
          agencyOwnerEmail,
          true
        );

        const clientCookie = yield* verifyUserAndGetCookie(
          clientOwnerEmail,
          true
        );

        const agencyClient = yield* clientWithCookie(agencyCookie);
        const clientUser = yield* clientWithCookie(clientCookie);

        const agencyOrg = yield* agencyClient.organizations.create({
          payload: { name: "Agency Main Org" },
        });

        const clientOrg = yield* clientUser.organizations.create({
          payload: { name: "Agency Client Org" },
        });

        const endsSoon = DateTime.toDateUtc(
          DateTime.addDuration(now, Duration.hours(36))
        );

        yield* sql`
          UPDATE billing_accounts
          SET trial_ends_at = ${endsSoon},
              status = 'trialing'
          WHERE id = (SELECT billing_account_id FROM organizations WHERE id = ${agencyOrg.id})
        `;

        yield* sql`
          UPDATE organizations
          SET billing_account_id = (SELECT billing_account_id FROM organizations WHERE id = ${agencyOrg.id})
          WHERE id = ${clientOrg.id}
        `;

        const before = (yield* outbox.sent).length;

        yield* maintainOnboardingLifecycleEmails;

        const sent = (yield* outbox.sent).slice(before);

        assert.strictEqual(
          sent.filter((mail) => mail.to === agencyOwnerEmail).length,
          1
        );
        assert.strictEqual(
          sent.filter((mail) => mail.to === clientOwnerEmail).length,
          0
        );
      })
  );
});
