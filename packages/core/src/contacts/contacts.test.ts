import { assert, describe, it } from "@effect/vitest";
import type {
  Contact,
  ContactCsvRow,
  ContactId,
  SuppressionId,
} from "@repo/domain";
import {
  ContactIdSchema,
  DEFAULT_ADDRESS_CHECK_SETTINGS,
  ListIdSchema,
  ListName,
  OrganizationIdSchema,
  Subscription,
  SuppressionIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Ref, Stream } from "effect";
import { Dns } from "effect/net";
import { TestClock } from "effect/testing";

import { CurrentUser } from "../account/current-user.ts";
import { Automations } from "../automations/automations-port.ts";
import type { AutomationTriggerSignal } from "../automations/automations-port.ts";
import { SystemMailer } from "../instance/system-mailer.ts";
import type { SystemEmail } from "../instance/system-mailer.ts";
import { Lists } from "../lists/lists.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { SecurityEvents } from "../organizations/security-events.ts";
import type { NewSecurityEvent } from "../organizations/security-events.ts";
import { OutboundWebhooks } from "../outbound-webhooks/outbound-webhooks.ts";
import { Queue } from "../queue/queue.ts";
import { mxRecord } from "../sending-domains/scripted-dns.ts";
import { ContactFields } from "./contact-fields.ts";
import {
  Contacts,
  createContact,
  exportContacts,
  identifyContact,
  unsubscribeContactFromList,
  updateContact,
} from "./contacts.ts";
import type { ContactChanges } from "./contacts.ts";
import { exportSuppressions, Suppressions } from "./suppressions.ts";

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
});

const SUPPRESSION_1 = SuppressionIdSchema.make(
  "sup_01h455vb4pex5vsknk084sn02r"
);

describe("exportSuppressions streaming", () => {
  it.effect(
    "streams Suppression pages lazily via Stream.paginate with formula escaping",
    () =>
      Effect.gen(function* lazySuppressionExport() {
        const requestedCursors = yield* Ref.make<
          readonly (SuppressionId | undefined)[]
        >([]);

        const pages = new Map<
          SuppressionId | undefined,
          {
            readonly nextCursor: SuppressionId | null;
            readonly rows: readonly {
              readonly createdAt: DateTime.Utc;
              readonly email: string;
              readonly reason: "manual" | "hard-bounce";
            }[];
          }
        >([
          [
            undefined,
            {
              nextCursor: SUPPRESSION_1,
              rows: [
                {
                  createdAt: NOW,
                  email: "=evil@example.com",
                  reason: "manual",
                },
              ],
            },
          ],
          [
            SUPPRESSION_1,
            {
              nextCursor: null,
              rows: [
                {
                  createdAt: NOW,
                  email: "bounced@example.com",
                  reason: "hard-bounce",
                },
              ],
            },
          ],
        ]);

        const suppressionsLayer = Layer.mock(Suppressions, {
          exportBatch: (_filter, after) =>
            Ref.update(requestedCursors, (list) => [...list, after]).pipe(
              Effect.as(pages.get(after) ?? { nextCursor: null, rows: [] })
            ),
        });

        const stream = yield* exportSuppressions({ reason: "manual" }).pipe(
          Effect.provide(
            Layer.mergeAll(
              suppressionsLayer,
              Layer.succeed(CurrentOrganization, { id: ORG_ID })
            )
          )
        );

        assert.deepStrictEqual(yield* Ref.get(requestedCursors), [undefined]);

        const csv = yield* stream.pipe(Stream.decodeText(), Stream.mkString);

        assert.deepStrictEqual(yield* Ref.get(requestedCursors), [
          undefined,
          SUPPRESSION_1,
        ]);
        assert.strictEqual(
          csv,
          "email,reason,created_at\r\n" +
            `'=evil@example.com,manual,${DateTime.formatIso(NOW)}\r\n` +
            `bounced@example.com,hard-bounce,${DateTime.formatIso(NOW)}\r\n`
        );
      })
  );
});

describe("updateContact email hygiene preservation", () => {
  it.effect(
    "skips addressFlag replacement when email is unchanged modulo case",
    () =>
      Effect.gen(function* preservesFlagsOnUnchangedEmail() {
        const existingContact = {
          addressFlags: ["vendor-catch-all"],
          addressVerificationStatus: "catch-all",
          addressVerifiedAt: NOW,
          createdAt: NOW,
          email: "ada@example.com",
          emailFrequency: "all",
          engagement: {
            bounced: 0,
            clicked: 0,
            complained: 0,
            humanClicked: 0,
            humanOpened: 0,
            lastClickedAt: null,
            lastHumanClickedAt: null,
            lastHumanOpenedAt: null,
            lastOpenedAt: null,
            lastSentAt: null,
            opened: 0,
            sent: 0,
            unsubscribed: 0,
          },
          fields: {},
          id: CONTACT_1,
          locale: null,
          optedOutAt: null,
          openPixelAllowed: null,
          clickProfilingAllowed: null,
          snoozedUntil: null,
          subscriptions: [],
          suppression: null,
          tags: [],
        } satisfies Contact;

        let capturedChanges: ContactChanges | undefined;
        let checkedAddressSettings = false;

        const contactsLayer = Layer.mock(Contacts, {
          get: () => Effect.succeed(existingContact),
          update: (_id, changes) =>
            Effect.sync(() => {
              capturedChanges = changes;

              return {
                ...existingContact,
                email: changes.email ?? existingContact.email,
              };
            }),
        });

        const organizationsLayer = Layer.mock(Organizations, {
          addressCheckSettings: Effect.sync(() => {
            checkedAddressSettings = true;

            return DEFAULT_ADDRESS_CHECK_SETTINGS;
          }),
        });

        yield* updateContact(CONTACT_1, {
          email: "ADA@example.com",
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              contactsLayer,
              organizationsLayer,
              Layer.mock(Dns.Dns, {}),
              Layer.succeed(CurrentOrganization, { id: ORG_ID })
            )
          )
        );

        assert.isFalse(checkedAddressSettings);
        assert.isDefined(capturedChanges);
        assert.isUndefined(capturedChanges?.addressFlags);
      })
  );

  it.effect(
    "emits contact.unsubscribed only when unsubscribeFromList transitions a subscription",
    () =>
      Effect.gen(function* testConditionalUnsubscribeWebhook() {
        const listId = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn001");
        const emittedEvents: string[] = [];

        const existingContact = {
          addressFlags: [],
          addressVerificationStatus: null,
          addressVerifiedAt: null,
          createdAt: NOW,
          email: "ada@example.com",
          emailFrequency: "all",
          engagement: {
            bounced: 0,
            clicked: 0,
            complained: 0,
            humanClicked: 0,
            humanOpened: 0,
            lastClickedAt: null,
            lastHumanClickedAt: null,
            lastHumanOpenedAt: null,
            lastOpenedAt: null,
            lastSentAt: null,
            opened: 0,
            sent: 0,
            unsubscribed: 0,
          },
          fields: {},
          id: CONTACT_1,
          locale: null,
          optedOutAt: null,
          openPixelAllowed: null,
          clickProfilingAllowed: null,
          snoozedUntil: null,
          subscriptions: [],
          suppression: null,
          tags: [],
        } satisfies Contact;

        const runUnsubscribe = (changed: boolean) =>
          unsubscribeContactFromList(CONTACT_1, listId).pipe(
            Effect.provide(
              Layer.mergeAll(
                Layer.succeed(CurrentOrganization, { id: ORG_ID }),
                Layer.mock(Contacts, {
                  unsubscribeFromList: () =>
                    Effect.succeed({ changed, contact: existingContact }),
                }),
                Layer.mock(OutboundWebhooks, {
                  createDeliveriesForEvent: (eventType) => {
                    emittedEvents.push(eventType);

                    return Effect.succeed(0);
                  },
                }),
                Layer.mock(Queue, {
                  enqueue: () => Effect.void,
                })
              )
            )
          );

        yield* runUnsubscribe(false);
        assert.deepStrictEqual(emittedEvents, []);

        yield* runUnsubscribe(true);
        assert.deepStrictEqual(emittedEvents, ["contact.unsubscribed"]);
      })
  );

  it.effect(
    "skips email verification for existing contacts in identifyContact and emits contact.created only when created is true",
    () =>
      Effect.gen(function* testIdentifyCreatedAndVerificationSkip() {
        const emittedEvents: string[] = [];
        let checkedAddressSettings = false;

        const existingContact = {
          addressFlags: [],
          addressVerificationStatus: null,
          addressVerifiedAt: null,
          createdAt: NOW,
          email: "ada@example.com",
          emailFrequency: "all",
          engagement: {
            bounced: 0,
            clicked: 0,
            complained: 0,
            humanClicked: 0,
            humanOpened: 0,
            lastClickedAt: null,
            lastHumanClickedAt: null,
            lastHumanOpenedAt: null,
            lastOpenedAt: null,
            lastSentAt: null,
            opened: 0,
            sent: 0,
            unsubscribed: 0,
          },
          fields: {},
          id: CONTACT_1,
          locale: null,
          optedOutAt: null,
          openPixelAllowed: null,
          clickProfilingAllowed: null,
          snoozedUntil: null,
          subscriptions: [],
          suppression: null,
          tags: [],
        } satisfies Contact;

        const runIdentify = (created: boolean) =>
          identifyContact({ email: "ada@example.com" }).pipe(
            Effect.provide(
              Layer.mergeAll(
                Layer.succeed(CurrentOrganization, { id: ORG_ID }),
                Layer.mock(Contacts, {
                  findIdByEmail: () =>
                    Effect.succeed(created ? null : CONTACT_1),
                  identify: () =>
                    Effect.succeed({
                      changedFields: [],
                      contact: existingContact,
                      created,
                      joinedListIds: [],
                    }),
                }),
                Layer.mock(Organizations, {
                  addressCheckSettings: Effect.sync(() => {
                    checkedAddressSettings = true;

                    return DEFAULT_ADDRESS_CHECK_SETTINGS;
                  }),
                }),
                Layer.mock(OutboundWebhooks, {
                  createDeliveriesForEvent: (eventType) => {
                    emittedEvents.push(eventType);

                    return Effect.succeed(0);
                  },
                }),
                Layer.mock(Queue, {
                  enqueue: () => Effect.void,
                }),
                Layer.succeed(
                  Dns.Dns,
                  Dns.make({
                    lookup: () => Effect.succeed([]),
                    resolve: () => Effect.succeed([mxRecord("mx.example.com")]),
                  })
                )
              )
            )
          );

        yield* runIdentify(false);
        assert.isFalse(checkedAddressSettings);
        assert.deepStrictEqual(emittedEvents, []);

        yield* runIdentify(true);
        assert.isTrue(checkedAddressSettings);
        assert.deepStrictEqual(emittedEvents, ["contact.created"]);
      })
  );

  it.effect(
    "skips emitting list_joined in createContact when the Subscription's implied consent is already expired",
    () =>
      Effect.gen(function* testCreateContactExpiredConsentSkipsTrigger() {
        yield* TestClock.setTime(DateTime.toEpochMillis(NOW));

        const listId = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
        const emittedSignals: AutomationTriggerSignal[] = [];

        const runCreate = (expiresAt: DateTime.Utc) =>
          createContact(
            "implied@example.com",
            [listId],
            {},
            {
              consentExpiresAt: expiresAt,
              legalBasis: "implied_inquiry",
            }
          ).pipe(
            Effect.provide(
              Layer.mergeAll(
                Layer.succeed(CurrentOrganization, { id: ORG_ID }),
                Layer.mock(Contacts, {
                  create: (
                    _email,
                    _lists,
                    _fields,
                    _flags,
                    _onPending,
                    _src,
                    _loc,
                    tracking
                  ) =>
                    Effect.succeed({
                      addressFlags: [],
                      addressVerificationStatus: null,
                      addressVerifiedAt: null,
                      clickProfilingAllowed: null,
                      createdAt: NOW,
                      email: "implied@example.com",
                      emailFrequency: "all",
                      engagement: {
                        bounced: 0,
                        clicked: 0,
                        complained: 0,
                        humanClicked: 0,
                        humanOpened: 0,
                        lastClickedAt: null,
                        lastHumanClickedAt: null,
                        lastHumanOpenedAt: null,
                        lastOpenedAt: null,
                        lastSentAt: null,
                        opened: 0,
                        sent: 0,
                        unsubscribed: 0,
                      },
                      fields: {},
                      id: CONTACT_1,
                      locale: null,
                      openPixelAllowed: null,
                      optedOutAt: null,
                      snoozedUntil: null,
                      subscriptions: [
                        new Subscription({
                          consentExpiresAt: tracking?.consentExpiresAt ?? null,
                          consentSource: "member",
                          consentedAt: NOW,
                          createdAt: NOW,
                          legalBasis: tracking?.legalBasis ?? "implied_inquiry",
                          listId,
                          listName: ListName.make("CASL List"),
                          status: "subscribed",
                          updatedAt: NOW,
                        }),
                      ],
                      suppression: null,
                      tags: [],
                    } satisfies Contact),
                }),
                Layer.mock(Organizations, {
                  addressCheckSettings: Effect.succeed(
                    DEFAULT_ADDRESS_CHECK_SETTINGS
                  ),
                }),
                Layer.mock(Automations, {
                  enrollMatching: (signal) =>
                    Effect.sync(() => {
                      emittedSignals.push(signal);
                    }),
                }),
                Layer.mock(OutboundWebhooks, {
                  createDeliveriesForEvent: () => Effect.succeed(0),
                }),
                Layer.mock(Queue, {
                  enqueue: () => Effect.void,
                }),
                Layer.succeed(
                  Dns.Dns,
                  Dns.make({
                    lookup: () => Effect.succeed([]),
                    resolve: () => Effect.succeed([mxRecord("mx.example.com")]),
                  })
                )
              )
            )
          );

        const expiredAt = DateTime.subtract(NOW, { days: 1 });
        yield* runCreate(expiredAt);
        assert.deepStrictEqual(emittedSignals, []);

        const activeAt = DateTime.add(NOW, { days: 30 });
        yield* runCreate(activeAt);
        assert.strictEqual(emittedSignals.length, 1);
        assert.strictEqual(emittedSignals[0]?.kind, "list_joined");
      })
  );
});
