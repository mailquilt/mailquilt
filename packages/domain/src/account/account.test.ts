import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";

import { InvitationEmail } from "../organizations/invitation.ts";
import { EmailAddress, MAX_EMAIL_LENGTH } from "./account.ts";

const isEmailAddress = Schema.is(EmailAddress);
const decodeInvitationEmail = Schema.decodeUnknownOption(InvitationEmail);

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
