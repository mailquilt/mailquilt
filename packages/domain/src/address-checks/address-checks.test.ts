import { assert, describe, it } from "@effect/vitest";

import {
  isRoleAddress,
  splitEmailAddress,
  suggestEmailTypo,
} from "./address-checks.ts";
import { isDisposableDomain } from "./disposable-domains.ts";

describe("built-in address checks in domain", () => {
  describe("typo suggestions", () => {
    it.each([
      ["ada@gmial.com", "ada@gmail.com", "gmail.com"],
      ["Ada.Lovelace@GMAIL.CON", "Ada.Lovelace@gmail.com", "gmail.com"],
      ["user@outloook.com", "user@outlook.com", "outlook.com"],
      ["user@comcast.nte", "user@comcast.net", "comcast.net"],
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
      ["custom company domain", "user@fernhillcoffee.com", false],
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
      ["role local-part", "info@company.com", true],
      ["hyphenated role local-part", "no-reply@company.com", true],
      ["uppercase role local-part", "SALES@COMPANY.COM", true],
      ["plus-addressed role local-part", "info+newsletter@company.com", true],
      ["personal address", "ada@company.com", false],
      ["personal starting with role word", "salesperson@company.com", false],
      ["dotted personal address", "admin.ada@company.com", false],
      ["invalid address", "not-an-email", false],
    ] as const)("%s -> %s", (_, email, expected) => {
      assert.strictEqual(isRoleAddress(email), expected);
    });
  });
});
