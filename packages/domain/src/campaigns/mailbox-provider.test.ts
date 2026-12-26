import { assert, describe, it } from "@effect/vitest";

import {
  classifyMailboxProvider,
  evaluateIspSpike,
} from "./mailbox-provider.ts";

describe("mailbox provider classification", () => {
  it.each([
    ["user@gmail.com", "gmail"],
    ["USER@GOOGLEMAIL.COM", "gmail"],
    ["user@outlook.com", "outlook"],
    ["user@outlook.co.uk", "outlook"],
    ["user@outlook.de", "outlook"],
    ["user@outlook.com.au", "outlook"],
    ["user@hotmail.com", "outlook"],
    ["user@hotmail.de", "outlook"],
    ["user@hotmail.fr", "outlook"],
    ["user@hotmail.co.jp", "outlook"],
    ["user@live.com", "outlook"],
    ["user@live.co.uk", "outlook"],
    ["user@live.fr", "outlook"],
    ["user@live.nl", "outlook"],
    ["user@msn.com", "outlook"],
    ["user@yahoo.com", "yahoo"],
    ["user@yahoo.co.uk", "yahoo"],
    ["user@yahoo.co.jp", "yahoo"],
    ["user@yahoo.com.br", "yahoo"],
    ["user@yahoo.de", "yahoo"],
    ["user@yahoo.fr", "yahoo"],
    ["user@ymail.com", "yahoo"],
    ["user@rocketmail.com", "yahoo"],
    ["user@aol.com", "yahoo"],
    ["user@aim.com", "yahoo"],
    ["user@verizon.net", "yahoo"],
    ["user@icloud.com", "apple"],
    ["user@me.com", "apple"],
    ["user@mac.com", "apple"],
    ["user@fernhillcoffee.com", "other"],
    ["user@live.app", "other"],
    ["user@live.dev", "other"],
    ["user@live.org", "other"],
    ["user@live.io", "other"],
    ["user@live.tv", "other"],
    ["user@live.me", "other"],
    ["user@live.ai", "other"],
    ["user@live.co", "other"],
    ["user@outlook.org", "other"],
    ["user@yahoo.dev", "other"],
    ["user@outlook.12", "other"],
    ["user@outlook.evil.com", "other"],
    ["user@yahoo.attacker.net", "other"],
    ["user@sub.gmail.com", "other"],
    ["", "other"],
    [null, "other"],
    [undefined, "other"],
  ] as const)("classifies %s as %s", (input, expected) => {
    assert.strictEqual(classifyMailboxProvider(input), expected);
  });

  it("highlights single-ISP bounce and complaint spikes only at meaningful volume", () => {
    assert.deepStrictEqual(
      evaluateIspSpike({
        bounced: 1,
        complained: 1,
        delivered: 23,
        hardBounced: 1,
        sent: 24,
      }),
      {
        bounceDenominator: 24,
        complaintSpike: false,
        hardBounceSpike: false,
        hasSpike: false,
      }
    );

    assert.deepStrictEqual(
      evaluateIspSpike({
        bounced: 3,
        complained: 0,
        delivered: 97,
        hardBounced: 2,
        sent: 100,
      }),
      {
        bounceDenominator: 100,
        complaintSpike: false,
        hardBounceSpike: true,
        hasSpike: true,
      }
    );

    assert.deepStrictEqual(
      evaluateIspSpike({
        bounced: 0,
        complained: 1,
        delivered: 1250,
        hardBounced: 0,
        sent: 1250,
      }),
      {
        bounceDenominator: 1250,
        complaintSpike: true,
        hardBounceSpike: false,
        hasSpike: true,
      }
    );
  });
});
