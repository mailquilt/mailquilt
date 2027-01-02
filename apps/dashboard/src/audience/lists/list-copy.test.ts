import { List, Subscription } from "@repo/domain";
import { DateTime, Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  addContactListsDescription,
  addedContactListsDescription,
  addToListDescription,
  doubleOptInAddedSentence,
} from "./list-copy.ts";

const makeList = (id: string, name: string, doubleOptIn: boolean) =>
  Schema.decodeUnknownSync(List)({
    confirmationEmail: {
      body: "Confirm your subscription.",
      buttonLabel: "Confirm subscription",
      providerConnectionId: null,
      subject: "Confirm your subscription",
    },
    createdAt: DateTime.makeUnsafe("2026-11-02T09:00:00.000Z"),
    doubleOptIn,
    id,
    lastImportedAt: null,
    lastSentAt: null,
    name,
    publicTopicDescription: null,
    publicTopicEnabled: false,
    signupFormUrl: null,
    subscriptions: { pending: 0, subscribed: 0, unsubscribed: 0 },
  });

const makeSubscription = (
  listId: string,
  status: "pending" | "subscribed" | "unsubscribed"
) =>
  Schema.decodeUnknownSync(Subscription)({
    consentExpiresAt: null,
    consentSource: status === "pending" ? null : "member",
    legalBasis: "express",
    consentedAt:
      status === "pending"
        ? null
        : DateTime.makeUnsafe("2026-11-20T09:00:00.000Z"),
    createdAt: DateTime.makeUnsafe("2026-11-20T09:00:00.000Z"),
    listId,
    listName: "Weekly news",
    status,
    updatedAt: DateTime.makeUnsafe("2026-11-20T09:00:00.000Z"),
  });

const SINGLE = makeList("lst_01h455vb4pex5vsknk084sn02q", "Weekly news", false);

const DOUBLE = makeList(
  "lst_01h455vb4pex5vsknk084sn02r",
  "Product updates",
  true
);

describe("list copy helpers", () => {
  it("formats add-contact descriptions for single, double, and mixed lists", () => {
    expect(addContactListsDescription([SINGLE])).toBe(
      "Optional. They’ll get the campaigns sent to these lists."
    );
    expect(addContactListsDescription([DOUBLE])).toBe(
      "Optional. Contacts added to double opt-in lists stay Pending until they click their confirmation link."
    );
    expect(addContactListsDescription([SINGLE, DOUBLE])).toBe(
      "Optional. Single opt-in lists subscribe right away. Contacts added to double opt-in lists stay Pending until they click their confirmation link."
    );
  });

  it("formats add-to-list dialog descriptions from doubleOptIn", () => {
    expect(addToListDescription(SINGLE)).toBe(
      "They’ll get the campaigns sent to the list you choose. Anyone who unsubscribed from it stays unsubscribed."
    );
    expect(addToListDescription(DOUBLE)).toBe(
      "Contacts added to double opt-in lists stay Pending until they click their confirmation link. Anyone who unsubscribed from it stays unsubscribed."
    );
    expect(addToListDescription(undefined)).toBe(
      "They’ll get the campaigns sent to the list you choose. Anyone who unsubscribed from it stays unsubscribed."
    );
  });

  it("formats added-contact toast descriptions from returned subscription statuses and falls back to list.doubleOptIn", () => {
    expect(addedContactListsDescription([])).toBeUndefined();
    expect(addedContactListsDescription([SINGLE])).toBe(
      "Subscribed to Weekly news."
    );
    expect(addedContactListsDescription([DOUBLE])).toBe(
      "Sent a confirmation email for Product updates."
    );
    expect(
      addedContactListsDescription(
        [SINGLE, DOUBLE],
        [
          makeSubscription(SINGLE.id, "pending"),
          makeSubscription(DOUBLE.id, "subscribed"),
        ]
      )
    ).toBe(
      "Subscribed to Product updates. Sent a confirmation email for Weekly news."
    );
  });

  it("formats singular and plural confirmation sentences for double opt-in bulk additions", () => {
    expect(doubleOptInAddedSentence(0, DOUBLE)).toBeNull();
    expect(doubleOptInAddedSentence(2, SINGLE)).toBeNull();
    expect(doubleOptInAddedSentence(1, DOUBLE)).toBe(
      "Sent a confirmation email for Product updates."
    );
    expect(doubleOptInAddedSentence(3, DOUBLE)).toBe(
      "Sent confirmation emails for Product updates."
    );
  });
});
