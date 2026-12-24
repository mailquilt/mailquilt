import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";

import { InvitationEmail } from "../organizations/invitation.ts";
import { EmailAddress, MAX_EMAIL_LENGTH, PersonName } from "./account.ts";

const isEmailAddress = Schema.is(EmailAddress);
const decodeInvitationEmail = Schema.decodeUnknownOption(InvitationEmail);
const decodePersonName = Schema.decodeUnknownOption(PersonName);

const decodeNullablePersonName = Schema.decodeUnknownOption(
  Schema.NullOr(PersonName)
);

const emailOfLength = (length: number) => {
  const domain = "@example.com";

  return `${"a".repeat(length - domain.length)}${domain}`;
};

describe("account and invitation email length cap", () => {
  it("accepts addresses up to 254 characters and rejects 255 characters", () => {
    const atLimit = emailOfLength(MAX_EMAIL_LENGTH);
    const overLimit = emailOfLength(MAX_EMAIL_LENGTH + 1);

    assert.strictEqual(atLimit.length, 254);
    assert.strictEqual(overLimit.length, 255);

    assert.isTrue(isEmailAddress(atLimit));
    assert.isFalse(isEmailAddress(overLimit));

    assert.strictEqual(decodeInvitationEmail(`  ${atLimit}  `)._tag, "Some");
    assert.strictEqual(decodeInvitationEmail(overLimit)._tag, "None");
  });
});

describe("person name validation", () => {
  it("trims surrounding spaces, enforces non-empty and 100-character max, and allows null for magic-link members", () => {
    const trimmed = decodePersonName("  Ada Lovelace  ");
    assert.strictEqual(trimmed._tag, "Some");

    if (trimmed._tag === "Some") {
      assert.strictEqual(trimmed.value, "Ada Lovelace");
    }

    assert.strictEqual(decodePersonName("")._tag, "None");
    assert.strictEqual(decodePersonName("   ")._tag, "None");
    assert.strictEqual(decodePersonName("a".repeat(100))._tag, "Some");
    assert.strictEqual(decodePersonName("a".repeat(101))._tag, "None");
    assert.strictEqual(decodeNullablePersonName(null)._tag, "Some");
  });
});
