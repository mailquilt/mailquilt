import {
  Contact,
  ContactEngagement,
  ContactIdSchema,
  ContactPage,
  ContactSuppression,
  ContactTag,
  ListIdSchema,
  Subscription,
  SuppressionIdSchema,
  TagIdSchema,
} from "@repo/domain";
import { DateTime, Schema } from "effect";
import { describe, expect, it } from "vitest";

import { encodeContactPageJson } from "./contacts.ts";

const ContactPageJson = Schema.fromJsonString(Schema.toCodecJson(ContactPage));

const encodeSchemaJson = Schema.encodeUnknownSync(ContactPageJson);

const decodeSchemaJson = Schema.decodeUnknownSync(ContactPageJson);

const assertSchemaParity = (page: ContactPage) => {
  const fastJson = encodeContactPageJson(page);
  const schemaJson = encodeSchemaJson(page);

  expect(JSON.parse(fastJson)).toStrictEqual(JSON.parse(schemaJson));
  expect(decodeSchemaJson(fastJson)).toStrictEqual(page);
};

describe(encodeContactPageJson, () => {
  it("matches ContactPage JSON schema encoding for empty pages with and without totalCapped", () => {
    const emptyUncapped = new ContactPage({
      contacts: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
      totalCapped: false,
    });

    const emptyOmitted = new ContactPage({
      contacts: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
    });

    assertSchemaParity(emptyUncapped);
    assertSchemaParity(emptyOmitted);
    expect(
      Object.hasOwn(
        JSON.parse(encodeContactPageJson(emptyOmitted)),
        "totalCapped"
      )
    ).toBeFalsy();
  });

  it("matches ContactPage JSON schema encoding across populated and nullable fields", () => {
    const createdAt = DateTime.makeUnsafe("2026-10-01T12:34:56.789Z");
    const verifiedAt = DateTime.makeUnsafe("2026-10-02T08:15:00.000Z");
    const snoozedUntil = DateTime.makeUnsafe("2027-02-01T00:00:00.000Z");
    const optedOutAt = DateTime.makeUnsafe("2026-11-15T18:00:00.123Z");
    const expiresAt = DateTime.makeUnsafe("2028-10-01T12:34:56.789Z");

    const fullContact = new Contact({
      addressFlags: ["disposable", "role"],
      addressVerificationStatus: "catch-all",
      addressVerifiedAt: verifiedAt,
      clickProfilingAllowed: false,
      createdAt,
      email: "ada@example.com",
      emailFrequency: "weekly",
      engagement: new ContactEngagement({
        bounced: 1,
        clicked: 4,
        complained: 0,
        humanClicked: 3,
        humanOpened: 7,
        lastClickedAt: verifiedAt,
        lastHumanClickedAt: verifiedAt,
        lastHumanOpenedAt: verifiedAt,
        lastOpenedAt: verifiedAt,
        lastSentAt: createdAt,
        opened: 9,
        sent: 12,
        unsubscribed: 0,
      }),
      fields: {
        active: true,
        company: "Analytical Engines",
        renewal_date: "2027-03-15",
        seats: 42,
      },
      id: ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sp001"),
      locale: "fr-CA",
      openPixelAllowed: true,
      optedOutAt,
      snoozedUntil,
      subscriptions: [
        new Subscription({
          consentExpiresAt: expiresAt,
          consentSource: "signup-form",
          consentedAt: createdAt,
          createdAt,
          legalBasis: "implied_purchase",
          listId: ListIdSchema.make("lst_01h455vb4pex5vsknk084sp001"),
          listName: "Newsletter",
          status: "subscribed",
          updatedAt: verifiedAt,
        }),
      ],
      suppression: new ContactSuppression({
        createdAt: optedOutAt,
        id: SuppressionIdSchema.make("sup_01h455vb4pex5vsknk084sp001"),
        reason: "complaint",
      }),
      tags: [
        new ContactTag({
          id: TagIdSchema.make("tag_01h455vb4pex5vsknk084sp001"),
          name: "VIP",
        }),
      ],
    });

    const minimalContact = new Contact({
      addressFlags: [],
      addressVerificationStatus: null,
      addressVerifiedAt: null,
      clickProfilingAllowed: null,
      createdAt,
      email: "grace@example.com",
      emailFrequency: "all",
      engagement: new ContactEngagement({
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
      }),
      fields: {},
      id: ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sp002"),
      locale: null,
      openPixelAllowed: null,
      optedOutAt: null,
      snoozedUntil: null,
      subscriptions: [],
      suppression: null,
      tags: [],
    });

    const page = new ContactPage({
      contacts: [fullContact, minimalContact],
      next: minimalContact.id,
      previous: fullContact.id,
      start: 50,
      total: 10_000,
      totalCapped: true,
    });

    const fastJson = encodeContactPageJson(page);
    const schemaJson = encodeSchemaJson(page);

    expect(JSON.parse(fastJson)).toStrictEqual(JSON.parse(schemaJson));
    expect(decodeSchemaJson(fastJson)).toStrictEqual(page);
  });
});
