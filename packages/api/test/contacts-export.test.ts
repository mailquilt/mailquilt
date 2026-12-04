import { assert, layer } from "@effect/vitest";
import { CONTACT_EXPORT_BATCH_SIZE } from "@repo/core";
import { SystemMailerOutbox } from "@repo/core/testing";
import type { OrganizationId, Role } from "@repo/domain";
import {
  ListIdSchema,
  parseCsvText,
  securityAlertEmailSubject,
  VERIFICATION_EMAIL_SUBJECT,
} from "@repo/domain";
import { Effect, Stream } from "effect";
import { SqlClient } from "effect/sql";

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
import { APP_URL, TestApp } from "./harness.ts";

const URL_IN_TEXT = /https?:\/\/\S+/u;
const INVITATION_LINK = /https?:\/\/\S+\/invitations\/accept\?token=\S+/u;
const NO_SUCH_LIST = ListIdSchema.make("lst_00000000000000000000000000");

type Client = Effect.Success<typeof signedInClient>;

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

    return person;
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

const readUtf8Stream = (stream: Stream.Stream<Uint8Array, unknown>) =>
  stream.pipe(Stream.decodeText(), Stream.mkString);

layer(TestApp, { timeout: "2 minutes" })("Contacts CSV export", (test) => {
  test.effect(
    "exports Contacts with custom fields, Subscription statuses, Opt-outs, and formula-injection escaping",
    () =>
      Effect.gen(function* exportContactsWithFieldsAndSubscriptions() {
        const owner = yield* signUpAndSignIn(uniqueEmail());

        const organization = yield* owner.client.organizations.create({
          payload: { name: "Export Co" },
        });

        const params = { organizationId: organization.id };

        const newsletter = yield* owner.client.lists.create({
          params,
          payload: { name: "Weekly Newsletter" },
        });

        const betaList = yield* owner.client.lists.create({
          params,
          payload: { doubleOptIn: true, name: 'Beta, "VIP"' },
        });

        yield* owner.client.contactFields.create({
          params,
          payload: { key: "company", name: "Company", type: "text" },
        });

        yield* owner.client.contactFields.create({
          params,
          payload: { key: "seats", name: "Seats", type: "number" },
        });

        yield* owner.client.contactFields.create({
          params,
          payload: { key: "joined_on", name: "Joined on", type: "date" },
        });

        yield* owner.client.contactFields.create({
          params,
          payload: { key: "vip", name: "VIP", type: "boolean" },
        });

        const ada = yield* owner.client.contacts.create({
          params,
          payload: {
            email: "ada@example.com",
            fields: {
              company: '=CMD|" /C calc"!A0',
              joined_on: "2026-04-15",
              seats: -5,
              vip: true,
            },
            listIds: [newsletter.id, betaList.id],
          },
        });

        const grace = yield* owner.client.contacts.create({
          params,
          payload: {
            email: "grace@example.com",
            fields: {
              company: 'Hopper, "Inc."\nLine 2',
              seats: 12,
              vip: false,
            },
            listIds: [newsletter.id],
          },
        });

        const linus = yield* owner.client.contacts.create({
          params,
          payload: {
            email: "linus@example.com",
            fields: {
              company: "@mention+plus",
            },
            listIds: [],
          },
        });

        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          update subscriptions
          set status = 'unsubscribed'
          where organization_id = ${organization.id}
            and contact_id = ${grace.id}
            and list_id = ${newsletter.id}
        `;
        yield* sql`
          update contacts
          set opted_out_at = '2026-05-01T10:00:00.000Z'::timestamptz
          where id = ${grace.id}
        `;

        const rawResponse = yield* send(
          "GET",
          `/api/organizations/${organization.id}/contacts/export`,
          { headers: { cookie: owner.cookie } }
        );

        assert.strictEqual(rawResponse.status, 200);
        assert.strictEqual(
          rawResponse.headers.get("content-type"),
          "text/csv; charset=utf-8"
        );
        assert.strictEqual(
          rawResponse.headers.get("content-disposition"),
          'attachment; filename="contacts.csv"'
        );
        assert.strictEqual(
          rawResponse.headers.get("cache-control"),
          "no-store"
        );

        const rawCsv = yield* Effect.promise(() => rawResponse.text());
        const parsed = parseCsvText(rawCsv);
        assert.isTrue(parsed.ok);

        if (!parsed.ok) {
          return;
        }

        const [header, ...rows] = parsed.rows;

        assert.deepStrictEqual(header, [
          "email",
          "created_at",
          "opted_out_at",
          "company",
          "seats",
          "joined_on",
          "vip",
          "list:Weekly Newsletter",
          'list:Beta, "VIP"',
        ]);

        assert.strictEqual(rows.length, 3);

        const byEmail = new Map(rows.map((row) => [row[0] ?? "", row]));

        const adaRow = byEmail.get(ada.email);
        const graceRow = byEmail.get(grace.email);
        const linusRow = byEmail.get(linus.email);

        assert.isDefined(adaRow);
        assert.isDefined(graceRow);
        assert.isDefined(linusRow);

        assert.strictEqual(adaRow?.[2], "");
        assert.strictEqual(adaRow?.[3], '\'=CMD|" /C calc"!A0');
        assert.strictEqual(adaRow?.[4], "'-5");
        assert.strictEqual(adaRow?.[5], "2026-04-15");
        assert.strictEqual(adaRow?.[6], "true");
        assert.strictEqual(adaRow?.[7], "subscribed");
        assert.strictEqual(adaRow?.[8], "pending");

        assert.strictEqual(graceRow?.[2], "2026-05-01T10:00:00.000Z");
        assert.strictEqual(graceRow?.[3], 'Hopper, "Inc."\nLine 2');
        assert.strictEqual(graceRow?.[4], "12");
        assert.strictEqual(graceRow?.[5], "");
        assert.strictEqual(graceRow?.[6], "false");
        assert.strictEqual(graceRow?.[7], "unsubscribed");
        assert.strictEqual(graceRow?.[8], "");

        assert.strictEqual(linusRow?.[3], "'@mention+plus");
        assert.strictEqual(linusRow?.[7], "");
        assert.strictEqual(linusRow?.[8], "");
      })
  );

  test.effect(
    "filters exported Contacts by List, status, search, and custom field, and rejects invalid filters without alerting",
    () =>
      Effect.gen(function* filterExports() {
        const owner = yield* signUpAndSignIn(uniqueEmail());

        const organization = yield* owner.client.organizations.create({
          payload: { name: "Filter Export Co" },
        });

        const params = { organizationId: organization.id };

        const list = yield* owner.client.lists.create({
          params,
          payload: { name: "Customers" },
        });

        yield* owner.client.contactFields.create({
          params,
          payload: { key: "plan", name: "Plan", type: "text" },
        });

        yield* owner.client.contacts.create({
          params,
          payload: {
            email: "pro-one@acme.example",
            fields: { plan: "pro" },
            listIds: [list.id],
          },
        });

        yield* owner.client.contacts.create({
          params,
          payload: {
            email: "free-one@acme.example",
            fields: { plan: "free" },
            listIds: [list.id],
          },
        });

        yield* owner.client.contacts.create({
          params,
          payload: {
            email: "pro-other@other.example",
            fields: { plan: "pro" },
            listIds: [],
          },
        });

        const filtered = yield* owner.client.contacts.export({
          params,
          query: {
            fieldKey: "plan",
            fieldOp: "eq",
            fieldValue: "pro",
            list: list.id,
            search: "acme.example",
            status: "subscribed",
          },
        });

        assert.strictEqual(
          filtered.headers["content-disposition"],
          'attachment; filename="contacts.csv"'
        );

        const csvText = yield* readUtf8Stream(filtered.body);
        const parsed = parseCsvText(csvText);
        assert.isTrue(parsed.ok);

        if (!parsed.ok) {
          return;
        }

        assert.strictEqual(parsed.rows.length, 2);
        assert.strictEqual(parsed.rows[1]?.[0], "pro-one@acme.example");

        const outbox = yield* SystemMailerOutbox;
        const emailsBeforeInvalid = (yield* outbox.sent).length;

        const eventsBeforeInvalid = yield* owner.client.securityEvents.list({
          params,
          query: { kind: "contacts_exported" },
        });

        const missingListErr = yield* owner.client.contacts
          .export({ params, query: { list: NO_SUCH_LIST } })
          .pipe(Effect.flip);

        assert.strictEqual(missingListErr._tag, "ListNotFound");

        const missingFieldErr = yield* owner.client.contacts
          .export({
            params,
            query: { fieldKey: "unknown_key", fieldValue: "x" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(missingFieldErr._tag, "ContactFieldNotFound");

        assert.strictEqual((yield* outbox.sent).length, emailsBeforeInvalid);

        const eventsAfterInvalid = yield* owner.client.securityEvents.list({
          params,
          query: { kind: "contacts_exported" },
        });

        assert.strictEqual(eventsAfterInvalid.total, eventsBeforeInvalid.total);
      })
  );

  test.effect(
    "enforces 10-minute recent sign-in, records contacts_exported event, and alerts all Organization owners",
    () =>
      Effect.gen(function* sensitiveExportControls() {
        const owner1 = yield* signUpAndSignIn(uniqueEmail());

        const organization = yield* owner1.client.organizations.create({
          payload: { name: "Sensitive Export Co" },
        });

        const params = { organizationId: organization.id };

        const owner2 = yield* inviteAndJoin(
          owner1.client,
          organization.id,
          "owner"
        );

        const member = yield* inviteAndJoin(
          owner1.client,
          organization.id,
          "member"
        );

        const secretContactEmail = "private-person@example.com";

        yield* member.client.contacts.create({
          params,
          payload: { email: secretContactEmail },
        });

        yield* ageSessionsForEmail(member.email, 11);

        const outbox = yield* SystemMailerOutbox;
        const beforeStaleCount = (yield* outbox.sent).length;

        const staleErr = yield* member.client.contacts
          .export({ params, query: {} })
          .pipe(Effect.flip);

        assert.strictEqual(staleErr._tag, "RecentSignInRequired");
        assert.strictEqual((yield* outbox.sent).length, beforeStaleCount);

        const eventsAfterStale = yield* owner1.client.securityEvents.list({
          params,
          query: { kind: "contacts_exported" },
        });

        assert.strictEqual(eventsAfterStale.total, 0);

        const freshCookie = sessionCookie(
          yield* signIn(member.email, PASSWORD, uniqueIp())
        );

        const freshMemberClient = yield* clientWithCookie(freshCookie);

        const exported = yield* freshMemberClient.contacts.export({
          params,
          query: { search: secretContactEmail },
        });

        const csvText = yield* readUtf8Stream(exported.body);
        assert.include(csvText, secretContactEmail);

        const alerts = (yield* outbox.sent).slice(beforeStaleCount);

        const expectedSubject = securityAlertEmailSubject(
          "Sensitive Export Co",
          "Contacts exported"
        );

        const exportAlerts = alerts.filter(
          (email) => email.subject === expectedSubject
        );

        assert.deepStrictEqual(
          exportAlerts.map((email) => email.to).toSorted(),
          [owner1.email, owner2.email].toSorted()
        );

        assert.isFalse(alerts.some((email) => email.to === member.email));

        for (const alert of exportAlerts) {
          assert.include(alert.text, member.email);
          assert.notInclude(alert.text, secretContactEmail);
        }

        const events = yield* owner1.client.securityEvents.list({
          params,
          query: { kind: "contacts_exported" },
        });

        assert.strictEqual(events.total, 1);

        const [event] = events.events;
        assert.isDefined(event);
        assert.strictEqual(event?.kind, "contacts_exported");
        assert.strictEqual(event?.actorEmail, member.email);
        assert.include(
          event?.summary ?? "",
          "Exported 1 contact to CSV (filtered)."
        );
        assert.notInclude(event?.summary ?? "", secretContactEmail);
      })
  );

  test.effect(
    "exports across multiple cursor batches without duplicates or omissions",
    () =>
      Effect.gen(function* multiBatchExport() {
        const owner = yield* signUpAndSignIn(uniqueEmail());

        const organization = yield* owner.client.organizations.create({
          payload: { name: "Large Audience Co" },
        });

        const params = { organizationId: organization.id };
        const totalContacts = CONTACT_EXPORT_BATCH_SIZE + 5;
        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          insert into contacts (id, organization_id, email)
          select
            'cnt_01h455vb4pex5vsknk084s' || lpad(n::text, 4, '0'),
            ${organization.id},
            'batch-' || n::text || '@example.com'
          from generate_series(1, ${totalContacts}) as n
        `;

        const exported = yield* owner.client.contacts.export({
          params,
          query: {},
        });

        const csvText = yield* readUtf8Stream(exported.body);
        const parsed = parseCsvText(csvText);
        assert.isTrue(parsed.ok);

        if (!parsed.ok) {
          return;
        }

        const exportedEmails = parsed.rows.slice(1).map((row) => row[0] ?? "");
        assert.strictEqual(exportedEmails.length, totalContacts);
        assert.strictEqual(new Set(exportedEmails).size, totalContacts);
      })
  );
});
