import { assert, describe, it } from "@effect/vitest";
import { Option, Schema } from "effect";

import {
  AddressCheckSettingsSchema,
  DEFAULT_ADDRESS_CHECK_SETTINGS,
  isRoleAddress,
  splitEmailAddress,
  suggestEmailTypo,
} from "./address-checks.ts";
import { isDisposableDomain } from "./disposable-domains.ts";

const decodeSettings = Schema.decodeUnknownOption(AddressCheckSettingsSchema);

describe("built-in address checks in domain", () => {
  it("validates AddressCheckSettings and defaults", () => {
    const decoded = decodeSettings(DEFAULT_ADDRESS_CHECK_SETTINGS);

    assert.isTrue(Option.isSome(decoded));

    if (Option.isSome(decoded)) {
      assert.deepStrictEqual(
        {
          disposableImport: decoded.value.disposableImport,
          disposableSignup: decoded.value.disposableSignup,
          mx: decoded.value.mx,
          role: decoded.value.role,
        },
        {
          disposableImport: "flag",
          disposableSignup: "block",
          mx: "block",
          role: "flag",
        }
      );
    }

    assert.isTrue(
      Option.isNone(
        decodeSettings({
          ...DEFAULT_ADDRESS_CHECK_SETTINGS,
          mx: "invalid",
        })
      )
    );
  });

  describe("typo suggestions", () => {
    it.each([
      ["ada@gmial.com", "ada@gmail.com", "gmail.com"],
      ["Ada.Lovelace@GMAIL.CON", "Ada.Lovelace@gmail.com", "gmail.com"],
      ["user@yaho.com", "user@yahoo.com", "yahoo.com"],
      ["user@hotmial.com", "user@hotmail.com", "hotmail.com"],
      ["user@outlok.com", "user@outlook.com", "outlook.com"],
      ["user@icloud.con", "user@icloud.com", "icloud.com"],
      ["user@protonmial.com", "user@protonmail.com", "protonmail.com"],
      ["user@comcast.nte", "user@comcast.net", "comcast.net"],
      ["user@outloook.com", "user@outlook.com", "outlook.com"],
      ["user@gmaik.com", "user@gmail.com", "gmail.com"],
    ] as const)("suggests %s -> %s", (input, expected, expectedDomain) => {
      const suggestion = suggestEmailTypo(input);

      assert.deepStrictEqual(suggestion, {
        original: `${input.slice(0, input.lastIndexOf("@"))}@${input.slice(input.lastIndexOf("@") + 1).toLowerCase()}`,
        suggested: expected,
        suggestedDomain: expectedDomain,
      });
    });

    it.each([
      ["valid gmail", "ada@gmail.com"],
      ["valid outlook UK", "ada@outlook.co.uk"],
      ["valid yahoo UK", "ada@yahoo.co.uk"],
      ["valid proton.me", "ada@proton.me"],
      ["valid short custom domain", "ada@gail.com"],
      ["valid company domain", "ada@fernhillcoffee.com"],
      ["missing at sign", "not-an-email"],
      ["missing tld dot", "ada@localhost"],
    ] as const)("returns null for %s (%s)", (_, input) => {
      assert.isNull(suggestEmailTypo(input));
    });
  });

  describe("disposable domains", () => {
    it.each([
      ["mailinator.com", "user@mailinator.com", true],
      ["uppercase Mailinator", "USER@MAILINATOR.COM", true],
      ["subdomain of throwaway domain", "user@sub.mailinator.com", true],
      ["guerrillamail", "user@guerrillamail.com", true],
      ["10minutemail", "user@10minutemail.com", true],
      ["yopmail", "user@yopmail.com", true],
      ["trashmail", "user@trashmail.com", true],
      ["sharklasers", "user@sharklasers.com", true],
      ["gmail.com", "user@gmail.com", false],
      ["custom company domain", "user@fernhillcoffee.com", false],
      ["example.com", "user@example.com", false],
      ["missing domain", "invalid", false],
    ] as const)("%s -> %s", (_, email, expected) => {
      const parts = splitEmailAddress(email);
      const actual = parts === null ? false : isDisposableDomain(parts.domain);

      assert.strictEqual(actual, expected);
    });

    it("handles trailing dots in domain names", () => {
      assert.isTrue(isDisposableDomain("mailinator.com."));
      assert.isFalse(isDisposableDomain(""));
    });
  });

  describe("role addresses", () => {
    it.each([
      ["info@", "info@company.com", true],
      ["sales@", "sales@company.com", true],
      ["support@", "support@company.com", true],
      ["admin@", "admin@company.com", true],
      ["noreply@", "noreply@company.com", true],
      ["no-reply@", "no-reply@company.com", true],
      ["billing@", "billing@company.com", true],
      ["uppercase SALES@", "SALES@COMPANY.COM", true],
      ["plus-addressed info+", "info+newsletter@company.com", true],
      ["personal address", "ada@company.com", false],
      ["personal starting with role word", "salesperson@company.com", false],
      ["dotted personal address", "admin.ada@company.com", false],
      ["invalid address", "not-an-email", false],
    ] as const)("%s -> %s", (_, email, expected) => {
      assert.strictEqual(isRoleAddress(email), expected);
    });
  });
});
