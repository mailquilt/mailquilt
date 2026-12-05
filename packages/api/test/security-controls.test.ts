import { createHmac } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { pruneExpiredSecurityEvents } from "@repo/core";
import { SystemMailerOutbox } from "@repo/core/testing";
import type { OrganizationId, Role } from "@repo/domain";
import {
  RECENT_SIGN_IN_REQUIRED,
  securityAlertEmailSubject,
  VERIFICATION_EMAIL_SUBJECT,
} from "@repo/domain";
import { Effect, Redacted, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import type { signedInClient } from "./accounts.ts";
import {
  clientWithCookie,
  PASSWORD,
  send,
  sessionCookie,
  signIn,
  signUp,
  uniqueEmail,
  uniqueIp,
} from "./accounts.ts";
import { APP_URL, AppFetch, TestApp, TRUSTED_IP_HEADER } from "./harness.ts";

const URL_IN_TEXT = /https?:\/\/\S+/u;
const INVITATION_LINK = /https?:\/\/\S+\/invitations\/accept\?token=\S+/u;
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const decodeEnableTwoFactor = Schema.decodeUnknownSync(
  Schema.Struct({ totpURI: Schema.String })
);

const decodeErrorCode = Schema.decodeUnknownSync(
  Schema.Struct({ code: Schema.String })
);

const decodeBase32 = (input: string) => {
  const cleaned = input.replace(/[=]+$/u, "").toUpperCase();
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;

  for (const char of cleaned) {
    const value = BASE32_ALPHABET.indexOf(char);

    if (value === -1) {
      throw new Error(`Invalid base32 character: ${char}`);
    }

    buffer = buffer * 32 + value;
    bits += 5;

    if (bits >= 8) {
      bits -= 8;

      const byte = Math.floor(buffer / 2 ** bits);
      bytes.push(byte);
      buffer -= byte * 2 ** bits;
    }
  }

  return Buffer.from(bytes);
};

const totpFromUri = (uri: string) => {
  const parsed = new URL(uri);
  const rawSecret = parsed.searchParams.get("secret");

  if (rawSecret === null) {
    throw new Error("TOTP URI is missing secret");
  }

  const digits = Number(parsed.searchParams.get("digits") ?? "6");
  const period = Number(parsed.searchParams.get("period") ?? "30");
  const secret = decodeBase32(rawSecret);
  const counter = Math.floor(Date.now() / (period * 1000));
  const counterBytes = Buffer.alloc(8);
  counterBytes.writeBigUInt64BE(BigInt(counter), 0);

  const digest = createHmac("sha1", secret).update(counterBytes).digest();
  const offset = (digest.at(-1) ?? 0) % 16;
  const binary = digest.readUInt32BE(offset) % 0x80_00_00_00;

  return String(binary % 10 ** digits).padStart(digits, "0");
};

const signUpAndSignIn = (email: string) =>
  Effect.gen(function* createAndSignInAccount() {
    const created = yield* signUp(email);
    assert.strictEqual(created.status, 200);

    const outbox = yield* SystemMailerOutbox;

    const verification = (yield* outbox.sent).find(
      (item) => item.to === email && item.subject === VERIFICATION_EMAIL_SUBJECT
    );

    const link = verification?.text.match(URL_IN_TEXT)?.[0];

    if (link === undefined) {
      return yield* Effect.die(new Error("No verification email was sent"));
    }

    yield* send("GET", link.slice(APP_URL.length));

    const cookie = sessionCookie(yield* signIn(email, PASSWORD, uniqueIp()));
    const client = yield* clientWithCookie(cookie);

    return { client, cookie, email };
  });

const invitationTokenFor = (email: string) =>
  Effect.gen(function* readInvitationToken() {
    const outbox = yield* SystemMailerOutbox;

    const sent = (yield* outbox.sent).filter(
      (item) => item.to === email && INVITATION_LINK.test(item.text)
    );

    const latest = sent.at(-1);
    const match = latest?.text.match(INVITATION_LINK)?.[0];

    const token =
      match === undefined ? null : new URL(match).searchParams.get("token");

    if (token === null) {
      return yield* Effect.die(
        new Error(`No invitation token sent to ${email}`)
      );
    }

    return token;
  });

type Client = Effect.Success<typeof signedInClient>;

const inviteAndJoin = (
  ownerClient: Client,
  organizationId: OrganizationId,
  role: Role
) =>
  Effect.gen(function* inviteAndJoinOrganization() {
    const email = uniqueEmail();
    const person = yield* signUpAndSignIn(email);

    yield* ownerClient.invitations.create({
      params: { organizationId },
      payload: { email, role },
    });

    const token = yield* invitationTokenFor(email);
    yield* person.client.invitations.accept({ payload: { token } });

    const members = yield* ownerClient.members.list({
      params: { organizationId },
    });

    const member = members.find(
      (item) => item.email.toLowerCase() === email.toLowerCase()
    );

    if (member === undefined) {
      return yield* Effect.die(new Error("Joined member not found"));
    }

    return { ...person, member };
  });

const ageSessionsForEmail = (email: string, minutesAgo: number) =>
  Effect.gen(function* backdateUserSessions() {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      update sessions
      set created_at = now() - (${minutesAgo} * interval '1 minute')
      where user_id = (select id from users where lower(email) = lower(${email}))
    `;
  });

const nextCookie = (response: Response, fallback: string) => {
  const rotated = sessionCookie(response);

  return rotated === "" ? fallback : rotated;
};

const enableTwoFactorFor = (cookie: string) =>
  Effect.gen(function* enrolTwoFactor() {
    const enabled = yield* send("POST", "/api/auth/two-factor/enable", {
      body: { password: PASSWORD },
      headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
    });

    assert.strictEqual(enabled.status, 200);

    const { totpURI } = decodeEnableTwoFactor(
      yield* Effect.promise(() => enabled.json())
    );

    const verified = yield* send("POST", "/api/auth/two-factor/verify-totp", {
      body: { code: totpFromUri(totpURI) },
      headers: { cookie, [TRUSTED_IP_HEADER]: uniqueIp() },
    });

    assert.strictEqual(verified.status, 200);

    const updatedCookie = nextCookie(verified, cookie);
    const updatedClient = yield* clientWithCookie(updatedCookie);

    return { client: updatedClient, cookie: updatedCookie, totpURI };
  });

const smtpPayload = (name: string) => ({
  credentials: {
    password: Redacted.make("super-secret-smtp-password"),
    username: Redacted.make("smtp-user"),
  },
  from: { email: "news@acme.example", name: "Acme" },
  name,
  smtp: { host: "smtp.acme.example", port: 587, security: "starttls" as const },
});

layer(TestApp, { timeout: "2 minutes" })(
  "Re-confirmation, owner alerts, security event log and Organization deletion",
  (test) => {
    test.effect(
      "refuses sensitive actions when the session is older than 10 minutes, and allows them after a fresh sign-in",
      () =>
        Effect.gen(function* recentSignInEnforced() {
          const owner = yield* signUpAndSignIn(uniqueEmail());

          const organization = yield* owner.client.organizations.create({
            payload: { name: "Freshness Co" },
          });

          const member = yield* inviteAndJoin(
            owner.client,
            organization.id,
            "member"
          );

          const connection = yield* owner.client.providerConnections.create({
            params: { organizationId: organization.id },
            payload: smtpPayload("Primary SMTP"),
          });

          const pendingInvite = yield* owner.client.invitations.create({
            params: { organizationId: organization.id },
            payload: { email: uniqueEmail(), role: "member" },
          });

          const twoFactor = yield* enableTwoFactorFor(owner.cookie);

          yield* ageSessionsForEmail(owner.email, 11);

          const createErr = yield* twoFactor.client.providerConnections
            .create({
              params: { organizationId: organization.id },
              payload: smtpPayload("Blocked SMTP"),
            })
            .pipe(Effect.flip);

          assert.strictEqual(createErr._tag, "RecentSignInRequired");

          const updateErr = yield* twoFactor.client.providerConnections
            .update({
              params: {
                organizationId: organization.id,
                providerConnectionId: connection.id,
              },
              payload: smtpPayload("Renamed SMTP"),
            })
            .pipe(Effect.flip);

          assert.strictEqual(updateErr._tag, "RecentSignInRequired");

          const defaultErr = yield* twoFactor.client.providerConnections
            .makeCampaignDefault({
              params: {
                organizationId: organization.id,
                providerConnectionId: connection.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(defaultErr._tag, "RecentSignInRequired");

          const deleteConnErr = yield* twoFactor.client.providerConnections
            .delete({
              params: {
                organizationId: organization.id,
                providerConnectionId: connection.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(deleteConnErr._tag, "RecentSignInRequired");

          const inviteErr = yield* twoFactor.client.invitations
            .create({
              params: { organizationId: organization.id },
              payload: { email: uniqueEmail(), role: "member" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(inviteErr._tag, "RecentSignInRequired");

          const resendErr = yield* twoFactor.client.invitations
            .resend({
              params: {
                invitationId: pendingInvite.id,
                organizationId: organization.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(resendErr._tag, "RecentSignInRequired");

          const stillPending = yield* twoFactor.client.invitations.list({
            params: { organizationId: organization.id },
          });

          assert.strictEqual(
            stillPending.some((item) => item.id === pendingInvite.id),
            true
          );

          const roleErr = yield* twoFactor.client.members
            .updateRole({
              params: {
                memberId: member.member.id,
                organizationId: organization.id,
              },
              payload: { role: "admin" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(roleErr._tag, "RecentSignInRequired");

          const removeMemberErr = yield* twoFactor.client.members
            .remove({
              params: {
                memberId: member.member.id,
                organizationId: organization.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(removeMemberErr._tag, "RecentSignInRequired");

          const deleteOrgErr = yield* twoFactor.client.organizations
            .delete({ params: { organizationId: organization.id } })
            .pipe(Effect.flip);

          assert.strictEqual(deleteOrgErr._tag, "RecentSignInRequired");

          const exportErr = yield* twoFactor.client.contacts
            .export({ params: { organizationId: organization.id }, query: {} })
            .pipe(Effect.flip);

          assert.strictEqual(exportErr._tag, "RecentSignInRequired");

          const createApiKeyErr = yield* twoFactor.client.apiKeys
            .create({
              params: { organizationId: organization.id },
              payload: { name: "Blocked Key", scopes: ["contacts:read"] },
            })
            .pipe(Effect.flip);

          assert.strictEqual(createApiKeyErr._tag, "RecentSignInRequired");

          const generateBackupCodesStale = yield* send(
            "POST",
            "/api/auth/two-factor/generate-backup-codes",
            {
              body: { password: PASSWORD },
              headers: {
                cookie: twoFactor.cookie,
                [TRUSTED_IP_HEADER]: uniqueIp(),
              },
            }
          );

          assert.strictEqual(generateBackupCodesStale.status, 403);
          assert.strictEqual(
            decodeErrorCode(
              yield* Effect.promise(() => generateBackupCodesStale.json())
            ).code,
            RECENT_SIGN_IN_REQUIRED
          );

          const disableTwoFactorStale = yield* send(
            "POST",
            "/api/auth/two-factor/disable",
            {
              body: { password: PASSWORD },
              headers: {
                cookie: twoFactor.cookie,
                [TRUSTED_IP_HEADER]: uniqueIp(),
              },
            }
          );

          assert.strictEqual(disableTwoFactorStale.status, 403);
          assert.strictEqual(
            decodeErrorCode(
              yield* Effect.promise(() => disableTwoFactorStale.json())
            ).code,
            RECENT_SIGN_IN_REQUIRED
          );

          const signInChallenge = yield* signIn(
            owner.email,
            PASSWORD,
            uniqueIp()
          );

          assert.strictEqual(signInChallenge.status, 200);

          const challengeCookie = sessionCookie(signInChallenge);

          const freshTwoFactorSignIn = yield* send(
            "POST",
            "/api/auth/two-factor/verify-totp",
            {
              body: { code: totpFromUri(twoFactor.totpURI) },
              headers: {
                cookie: challengeCookie,
                [TRUSTED_IP_HEADER]: uniqueIp(),
              },
            }
          );

          assert.strictEqual(freshTwoFactorSignIn.status, 200);

          const freshCookie = sessionCookie(freshTwoFactorSignIn);
          const freshClient = yield* clientWithCookie(freshCookie);

          const updated = yield* freshClient.providerConnections.update({
            params: {
              organizationId: organization.id,
              providerConnectionId: connection.id,
            },
            payload: smtpPayload("Renamed SMTP"),
          });

          assert.strictEqual(updated.name, "Renamed SMTP");

          const regenerated = yield* send(
            "POST",
            "/api/auth/two-factor/generate-backup-codes",
            {
              body: { password: PASSWORD },
              headers: {
                cookie: freshCookie,
                [TRUSTED_IP_HEADER]: uniqueIp(),
              },
            }
          );

          assert.strictEqual(regenerated.status, 200);

          const disabled = yield* send("POST", "/api/auth/two-factor/disable", {
            body: { password: PASSWORD },
            headers: {
              cookie: freshCookie,
              [TRUSTED_IP_HEADER]: uniqueIp(),
            },
          });

          assert.strictEqual(disabled.status, 200);
        })
    );

    test.effect(
      "emails every Organization owner (and no non-owners) for sensitive actions without leaking secrets",
      () =>
        Effect.gen(function* ownerAlertEmailsSent() {
          const owner1 = yield* signUpAndSignIn(uniqueEmail());

          const organization = yield* owner1.client.organizations.create({
            payload: { name: "Alert Corp" },
          });

          const owner2 = yield* inviteAndJoin(
            owner1.client,
            organization.id,
            "owner"
          );

          const admin = yield* inviteAndJoin(
            owner1.client,
            organization.id,
            "admin"
          );

          const outbox = yield* SystemMailerOutbox;
          const beforeCount = (yield* outbox.sent).length;

          const connection = yield* admin.client.providerConnections.create({
            params: { organizationId: organization.id },
            payload: smtpPayload("Postmark"),
          });

          const newInviteeEmail = uniqueEmail();

          yield* owner1.client.invitations.create({
            params: { organizationId: organization.id },
            payload: { email: newInviteeEmail, role: "member" },
          });

          yield* owner1.client.members.updateRole({
            params: {
              memberId: admin.member.id,
              organizationId: organization.id,
            },
            payload: { role: "member" },
          });

          const adminTwoFactor = yield* enableTwoFactorFor(admin.cookie);

          const regeneratedAdminCodes = yield* send(
            "POST",
            "/api/auth/two-factor/generate-backup-codes",
            {
              body: { password: PASSWORD },
              headers: {
                cookie: adminTwoFactor.cookie,
                [TRUSTED_IP_HEADER]: uniqueIp(),
              },
            }
          );

          assert.strictEqual(regeneratedAdminCodes.status, 200);

          const disabledAdmin2fa = yield* send(
            "POST",
            "/api/auth/two-factor/disable",
            {
              body: { password: PASSWORD },
              headers: {
                cookie: adminTwoFactor.cookie,
                [TRUSTED_IP_HEADER]: uniqueIp(),
              },
            }
          );

          assert.strictEqual(disabledAdmin2fa.status, 200);

          const alerts = (yield* outbox.sent).slice(beforeCount);

          const expectedSubjects = [
            securityAlertEmailSubject(
              "Alert Corp",
              "Provider connection added"
            ),
            securityAlertEmailSubject("Alert Corp", "Member invited"),
            securityAlertEmailSubject("Alert Corp", "Member role changed"),
            securityAlertEmailSubject(
              "Alert Corp",
              "Two-factor backup codes regenerated"
            ),
            securityAlertEmailSubject(
              "Alert Corp",
              "Two-factor sign-in turned off"
            ),
          ];

          for (const subject of expectedSubjects) {
            const recipients = alerts
              .filter((email) => email.subject === subject)
              .map((email) => email.to)
              .toSorted();

            assert.deepStrictEqual(
              recipients,
              [owner1.email, owner2.email].toSorted()
            );
          }

          assert.strictEqual(
            alerts.some((email) => email.to === admin.email),
            false
          );
          assert.strictEqual(
            alerts.some(
              (email) =>
                email.to === newInviteeEmail &&
                email.subject ===
                  securityAlertEmailSubject("Alert Corp", "Member invited")
            ),
            false
          );

          for (const email of alerts) {
            assert.notInclude(email.text, "super-secret-smtp-password");
            assert.notInclude(email.text, PASSWORD);
          }

          yield* owner1.client.providerConnections.delete({
            params: {
              organizationId: organization.id,
              providerConnectionId: connection.id,
            },
          });
        })
    );

    test.effect(
      "still alerts a demoted or removed co-owner when their role changes or they are removed",
      () =>
        Effect.gen(function* coOwnerReceivesDemotionAndRemovalAlerts() {
          const owner1 = yield* signUpAndSignIn(uniqueEmail());

          const organization = yield* owner1.client.organizations.create({
            payload: { name: "Co-Owner Corp" },
          });

          const owner2 = yield* inviteAndJoin(
            owner1.client,
            organization.id,
            "owner"
          );

          const owner3 = yield* inviteAndJoin(
            owner1.client,
            organization.id,
            "owner"
          );

          const outbox = yield* SystemMailerOutbox;
          const beforeDemote = (yield* outbox.sent).length;

          yield* owner1.client.members.updateRole({
            params: {
              memberId: owner2.member.id,
              organizationId: organization.id,
            },
            payload: { role: "admin" },
          });

          const demoteAlerts = (yield* outbox.sent).slice(beforeDemote);

          const roleChangedSubject = securityAlertEmailSubject(
            "Co-Owner Corp",
            "Member role changed"
          );

          assert.deepStrictEqual(
            demoteAlerts
              .filter((email) => email.subject === roleChangedSubject)
              .map((email) => email.to)
              .toSorted(),
            [owner1.email, owner2.email, owner3.email].toSorted()
          );

          const beforeRemove = (yield* outbox.sent).length;

          yield* owner1.client.members.remove({
            params: {
              memberId: owner3.member.id,
              organizationId: organization.id,
            },
          });

          const removeAlerts = (yield* outbox.sent).slice(beforeRemove);

          const memberRemovedSubject = securityAlertEmailSubject(
            "Co-Owner Corp",
            "Member removed"
          );

          assert.deepStrictEqual(
            removeAlerts
              .filter((email) => email.subject === memberRemovedSubject)
              .map((email) => email.to)
              .toSorted(),
            [owner1.email, owner3.email].toSorted()
          );
        })
    );

    test.effect(
      "records security events, restricts the log to owners, supports filtering and paging, and prunes events older than 90 days",
      () =>
        Effect.gen(function* securityEventLogLifecycle() {
          const owner = yield* signUpAndSignIn(uniqueEmail());

          const organization = yield* owner.client.organizations.create({
            payload: { name: "Audit Co" },
          });

          const admin = yield* inviteAndJoin(
            owner.client,
            organization.id,
            "admin"
          );

          yield* signIn(owner.email, "wrong-password-attempt", uniqueIp());
          yield* signIn(owner.email, PASSWORD, uniqueIp());

          const ownerTwoFactor = yield* enableTwoFactorFor(owner.cookie);

          const generatedCodes = yield* send(
            "POST",
            "/api/auth/two-factor/generate-backup-codes",
            {
              body: { password: PASSWORD },
              headers: {
                cookie: ownerTwoFactor.cookie,
                [TRUSTED_IP_HEADER]: uniqueIp(),
              },
            }
          );

          assert.strictEqual(generatedCodes.status, 200);

          const disabledOwner2fa = yield* send(
            "POST",
            "/api/auth/two-factor/disable",
            {
              body: { password: PASSWORD },
              headers: {
                cookie: ownerTwoFactor.cookie,
                [TRUSTED_IP_HEADER]: uniqueIp(),
              },
            }
          );

          assert.strictEqual(disabledOwner2fa.status, 200);

          const postDisableClient = yield* clientWithCookie(
            nextCookie(disabledOwner2fa, ownerTwoFactor.cookie)
          );

          const conn = yield* postDisableClient.providerConnections.create({
            params: { organizationId: organization.id },
            payload: smtpPayload("Relay"),
          });

          yield* postDisableClient.providerConnections.update({
            params: {
              organizationId: organization.id,
              providerConnectionId: conn.id,
            },
            payload: smtpPayload("Relay v2"),
          });

          yield* postDisableClient.providerConnections.delete({
            params: {
              organizationId: organization.id,
              providerConnectionId: conn.id,
            },
          });

          const adminErr = yield* admin.client.securityEvents
            .list({ params: { organizationId: organization.id }, query: {} })
            .pipe(Effect.flip);

          assert.strictEqual(adminErr._tag, "InsufficientRole");

          const page = yield* postDisableClient.securityEvents.list({
            params: { organizationId: organization.id },
            query: {},
          });

          const kinds = new Set(page.events.map((event) => event.kind));

          assert.isTrue(kinds.has("member_invited"));
          assert.isTrue(kinds.has("sign_in_failed"));
          assert.isTrue(kinds.has("sign_in"));
          assert.isTrue(kinds.has("two_factor_enabled"));
          assert.isTrue(kinds.has("two_factor_backup_codes_generated"));
          assert.isTrue(kinds.has("two_factor_disabled"));
          assert.isTrue(kinds.has("provider_connection_created"));
          assert.isTrue(kinds.has("provider_connection_updated"));
          assert.isTrue(kinds.has("provider_connection_deleted"));

          for (const event of page.events) {
            assert.isTrue(event.id.startsWith("sec_"));
            assert.notInclude(event.summary, "super-secret-smtp-password");
            assert.notInclude(event.summary, PASSWORD);
          }

          const onlyFailed = yield* postDisableClient.securityEvents.list({
            params: { organizationId: organization.id },
            query: { kind: "sign_in_failed" },
          });

          const expectedFailedIds = page.events
            .filter((event) => event.kind === "sign_in_failed")
            .map((event) => event.id);

          assert.isAbove(expectedFailedIds.length, 0);
          assert.strictEqual(onlyFailed.total, expectedFailedIds.length);
          assert.deepStrictEqual(
            onlyFailed.events.map((event) => event.id),
            expectedFailedIds
          );

          const oldest = page.events.at(-1);
          const secondOldest = page.events.at(-2);

          if (oldest === undefined || secondOldest === undefined) {
            return yield* Effect.die(new Error("Expected at least two events"));
          }

          const sql = yield* SqlClient.SqlClient;
          yield* sql`
            update security_events
            set occurred_at = now() - interval '91 days'
            where id = ${oldest.id}
          `;
          yield* sql`
            update security_events
            set occurred_at = now() - interval '89 days'
            where id = ${secondOldest.id}
          `;

          const pruned = yield* TestClock.withLive(pruneExpiredSecurityEvents);
          assert.isAtLeast(pruned, 1);

          const afterPrune = yield* postDisableClient.securityEvents.list({
            params: { organizationId: organization.id },
            query: {},
          });

          const remainingIds = new Set(afterPrune.events.map((e) => e.id));
          assert.isFalse(remainingIds.has(oldest.id));
          assert.isTrue(remainingIds.has(secondOldest.id));
        })
    );

    test.effect(
      "deletes a populated Organization, alerts all owners, and leaves other Organizations untouched",
      () =>
        Effect.gen(function* deletePopulatedOrganization() {
          const owner1 = yield* signUpAndSignIn(uniqueEmail());

          const doomed = yield* owner1.client.organizations.create({
            payload: { name: "Doomed Org" },
          });

          const survivor = yield* owner1.client.organizations.create({
            payload: { name: "Survivor Org" },
          });

          const owner2 = yield* inviteAndJoin(
            owner1.client,
            doomed.id,
            "owner"
          );

          const list = yield* owner1.client.lists.create({
            params: { organizationId: doomed.id },
            payload: { name: "Newsletter" },
          });

          const contact = yield* owner1.client.contacts.create({
            params: { organizationId: doomed.id },
            payload: { email: uniqueEmail() },
          });

          yield* owner1.client.lists.addContacts({
            params: { listId: list.id, organizationId: doomed.id },
            payload: { contactIds: [contact.id] },
          });

          yield* owner1.client.contactFields.create({
            params: { organizationId: doomed.id },
            payload: { key: "plan", name: "Plan", type: "text" },
          });

          const connection = yield* owner1.client.providerConnections.create({
            params: { organizationId: doomed.id },
            payload: smtpPayload("Doomed SMTP"),
          });

          yield* owner1.client.campaigns.create({
            params: { organizationId: doomed.id },
            payload: {
              excludedListIds: [],
              from: { email: "news@doomed.example" },
              html: "<p>Hello</p>",
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: "Final note",
            },
          });

          yield* owner1.client.suppressions.add({
            params: { organizationId: doomed.id },
            payload: { emails: [uniqueEmail()] },
          });

          yield* owner1.client.lists.create({
            params: { organizationId: survivor.id },
            payload: { name: "Keep Me" },
          });

          const outbox = yield* SystemMailerOutbox;
          const beforeCount = (yield* outbox.sent).length;

          yield* owner1.client.organizations.delete({
            params: { organizationId: doomed.id },
          });

          const alerts = (yield* outbox.sent).slice(beforeCount);

          const deleteSubject = securityAlertEmailSubject(
            "Doomed Org",
            "Organization deleted"
          );

          assert.deepStrictEqual(
            alerts
              .filter((email) => email.subject === deleteSubject)
              .map((email) => email.to)
              .toSorted(),
            [owner1.email, owner2.email].toSorted()
          );

          const getDeletedErr = yield* owner1.client.organizations
            .get({ params: { organizationId: doomed.id } })
            .pipe(Effect.flip);

          assert.strictEqual(getDeletedErr._tag, "OrganizationNotFound");

          const remainingOrgs = yield* owner1.client.organizations.list();

          assert.isFalse(remainingOrgs.some((org) => org.id === doomed.id));
          assert.isTrue(remainingOrgs.some((org) => org.id === survivor.id));

          const survivorLists = yield* owner1.client.lists.list({
            params: { organizationId: survivor.id },
          });

          assert.strictEqual(survivorLists.length, 1);
          assert.strictEqual(survivorLists[0]?.name, "Keep Me");
        })
    );

    test.effect(
      "rate-limits signed-in Dashboard API requests per user with RateLimit-* and Retry-After headers without affecting other users or API keys",
      () =>
        Effect.gen(function* dashboardApiRateLimit() {
          const sql = yield* SqlClient.SqlClient;
          const userA = yield* signUpAndSignIn(uniqueEmail());
          const userB = yield* signUpAndSignIn(uniqueEmail());

          const unauthenticated = yield* send("GET", "/api/organizations");
          assert.strictEqual(unauthenticated.status, 401);
          assert.isNull(unauthenticated.headers.get("ratelimit-limit"));

          const firstA = yield* send("GET", "/api/organizations", {
            headers: { cookie: userA.cookie },
          });

          assert.strictEqual(firstA.status, 200);
          assert.strictEqual(firstA.headers.get("ratelimit-limit"), "300");
          assert.strictEqual(firstA.headers.get("ratelimit-remaining"), "299");
          assert.isNotNull(firstA.headers.get("ratelimit-reset"));
          assert.isNull(firstA.headers.get("retry-after"));

          const org = yield* userA.client.organizations.create({
            payload: { name: "Rate Limit Org" },
          });

          const createdKey = yield* userA.client.apiKeys.create({
            params: { organizationId: org.id },
            payload: { name: "Separate bucket key", scopes: ["contacts:read"] },
          });

          const [userRow] = yield* sql<{ id: string }>`
            select id from users where email = ${userA.email}
          `;

          if (userRow === undefined) {
            return yield* Effect.die(new Error("Expected user A row"));
          }

          const rateLimitKey = `dashboard-api:user:${userRow.id}`;

          yield* sql`
            update rate_limits
            set count = 300
            where key = ${rateLimitKey}
          `;

          const blocked = yield* send("GET", "/api/organizations", {
            headers: { cookie: userA.cookie },
          });

          assert.strictEqual(blocked.status, 429);
          assert.strictEqual(blocked.headers.get("ratelimit-limit"), "300");
          assert.strictEqual(blocked.headers.get("ratelimit-remaining"), "0");
          assert.isNotNull(blocked.headers.get("ratelimit-reset"));
          assert.isAbove(Number(blocked.headers.get("retry-after")), 0);

          const blockedErr = yield* userA.client.organizations
            .list()
            .pipe(Effect.flip);

          assert.strictEqual(blockedErr._tag, "RateLimited");

          const allowedB = yield* send("GET", "/api/organizations", {
            headers: { cookie: userB.cookie },
          });

          assert.strictEqual(allowedB.status, 200);
          assert.strictEqual(allowedB.headers.get("ratelimit-limit"), "300");
          assert.strictEqual(
            allowedB.headers.get("ratelimit-remaining"),
            "299"
          );

          const appFetch = yield* AppFetch;

          const apiKeyRes = yield* Effect.promise(() =>
            appFetch(`${APP_URL}/api/organizations/${org.id}/contacts`, {
              headers: {
                authorization: `Bearer ${createdKey.token}`,
              },
              method: "GET",
            })
          );

          assert.strictEqual(apiKeyRes.status, 200);
          assert.strictEqual(apiKeyRes.headers.get("ratelimit-limit"), "600");

          yield* sql`
            update rate_limits
            set reset_at = now() - interval '1 second'
            where key = ${rateLimitKey}
          `;

          const recovered = yield* send("GET", "/api/organizations", {
            headers: { cookie: userA.cookie },
          });

          assert.strictEqual(recovered.status, 200);
          assert.strictEqual(
            recovered.headers.get("ratelimit-remaining"),
            "299"
          );
        })
    );
  }
);
