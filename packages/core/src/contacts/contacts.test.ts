import { assert, describe, it } from "@effect/vitest";
import type { ContactCsvRow, ContactId } from "@repo/domain";
import {
  ContactIdSchema,
  ListIdSchema,
  ListNotFound,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Ref, Stream } from "effect";
import { TestClock } from "effect/testing";

import { CurrentUser } from "../account/current-user.ts";
import { SystemMailer } from "../instance/system-mailer.ts";
import type { SystemEmail } from "../instance/system-mailer.ts";
import { Lists } from "../lists/lists.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { SecurityEvents } from "../organizations/security-events.ts";
import type { NewSecurityEvent } from "../organizations/security-events.ts";
import { ContactFields } from "./contact-fields.ts";
import { Contacts, exportContacts } from "./contacts.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02q");
const CONTACT_1 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn001");
const CONTACT_2 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn002");
const NOW = DateTime.makeUnsafe("2026-06-10T12:00:00Z");

const makeRow = (email: string) =>
  ({
    createdAt: NOW,
    email,
    fields: {},
    optedOutAt: null,
    subscriptions: new Map(),
  }) satisfies ContactCsvRow;

const basePorts = (
  contactsLayer: Layer.Layer<Contacts>,
  recordedEvents: Ref.Ref<readonly NewSecurityEvent[]>,
  sentEmails: Ref.Ref<readonly SystemEmail[]>
) =>
  Layer.mergeAll(
    contactsLayer,
    Layer.mock(ContactFields, { list: () => Effect.succeed([]) }),
    Layer.mock(Lists, {
      all: Effect.succeed([]),
      names: Effect.succeed([]),
    }),
    Layer.succeed(CurrentOrganization, { id: ORG_ID }),
    Layer.succeed(CurrentUser, {
      email: "member@example.com",
      id: USER_ID,
      ipAddress: Option.none(),
      signedInAt: NOW,
    }),
    Layer.mock(Organizations, {
      ownerEmails: Effect.succeed({
        organizationName: "Acme",
        ownerEmails: ["owner@example.com"],
      }),
    }),
    Layer.mock(SecurityEvents, {
      record: (event) =>
        Ref.update(recordedEvents, (existing) => [...existing, event]),
      withTransaction: (effect) => effect,
    }),
    Layer.mock(SystemMailer, {
      send: (email) =>
        Ref.update(sentEmails, (existing) => [...existing, email]),
    })
  );

describe("exportContacts streaming", () => {
  it.effect(
    "streams pages lazily via Stream.paginate, then records the audit event and owner alert",
    () =>
      Effect.gen(function* lazyExport() {
        yield* TestClock.setTime(DateTime.toEpochMillis(NOW));

        const requestedCursors = yield* Ref.make<
          readonly (ContactId | undefined)[]
        >([]);

        const recordedEvents = yield* Ref.make<readonly NewSecurityEvent[]>([]);
        const sentEmails = yield* Ref.make<readonly SystemEmail[]>([]);

        const pages = new Map<
          ContactId | undefined,
          {
            readonly nextCursor: ContactId | null;
            readonly rows: readonly ContactCsvRow[];
          }
        >([
          [
            undefined,
            {
              nextCursor: CONTACT_1,
              rows: [makeRow("one@example.com")],
            },
          ],
          [
            CONTACT_1,
            {
              nextCursor: CONTACT_2,
              rows: [makeRow("two@example.com")],
            },
          ],
          [
            CONTACT_2,
            {
              nextCursor: null,
              rows: [makeRow("three@example.com")],
            },
          ],
        ]);

        const contactsLayer = Layer.mock(Contacts, {
          exportBatch: (_filter, after) =>
            Ref.update(requestedCursors, (list) => [...list, after]).pipe(
              Effect.as(pages.get(after) ?? { nextCursor: null, rows: [] })
            ),
        });

        const stream = yield* exportContacts({}).pipe(
          Effect.provide(basePorts(contactsLayer, recordedEvents, sentEmails))
        );

        assert.deepStrictEqual(yield* Ref.get(requestedCursors), [undefined]);

        const csv = yield* stream.pipe(Stream.decodeText(), Stream.mkString);

        assert.deepStrictEqual(yield* Ref.get(requestedCursors), [
          undefined,
          CONTACT_1,
          CONTACT_2,
        ]);
        assert.include(csv, "email,created_at,opted_out_at");
        assert.include(csv, "one@example.com");
        assert.include(csv, "two@example.com");
        assert.include(csv, "three@example.com");

        const events = yield* Ref.get(recordedEvents);
        assert.strictEqual(events.length, 1);
        assert.strictEqual(events[0]?.summary, "Exported 3 contacts to CSV.");

        const emails = yield* Ref.get(sentEmails);
        assert.strictEqual(emails.length, 1);
        assert.strictEqual(emails[0]?.to, "owner@example.com");
      })
  );

  it.effect(
    "fails before returning a stream when the filter is invalid, without recording audit events or alerts",
    () =>
      Effect.gen(function* invalidFilterFailsEagerly() {
        yield* TestClock.setTime(DateTime.toEpochMillis(NOW));

        const recordedEvents = yield* Ref.make<readonly NewSecurityEvent[]>([]);
        const sentEmails = yield* Ref.make<readonly SystemEmail[]>([]);

        const contactsLayer = Layer.mock(Contacts, {
          exportBatch: () => Effect.fail(new ListNotFound()),
        });

        const error = yield* exportContacts({
          list: ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q"),
        }).pipe(
          Effect.provide(basePorts(contactsLayer, recordedEvents, sentEmails)),
          Effect.flip
        );

        assert.strictEqual(error._tag, "ListNotFound");
        assert.deepStrictEqual(yield* Ref.get(recordedEvents), []);
        assert.deepStrictEqual(yield* Ref.get(sentEmails), []);
      })
  );
});
