import { assert, describe, it } from "@effect/vitest";
import { Option, Redacted, Schema } from "effect";

import { CloudflareDnsApiToken } from "./cloudflare-dns.ts";
import { SesAccount, SesCredentials, SmtpHost } from "./provider-connection.ts";

const decodeSes = Schema.decodeUnknownOption(SesCredentials);

const decodeSesAccount = Schema.decodeUnknownOption(SesAccount);

const decodeCloudflareDnsToken = Schema.decodeUnknownOption(
  CloudflareDnsApiToken
);

const decodeSmtpHost = Schema.decodeUnknownOption(SmtpHost);

describe("Provider Connection access keys", () => {
  it("accepts valid AWS and Cloudflare DNS credentials and trims surrounding spaces", () => {
    const ses = decodeSes({
      accessKeyId: "  AKIAIOSFODNN7EXAMPLE  ",
      secretAccessKey: "  wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY  ",
    });

    const cloudflare = decodeCloudflareDnsToken("  cf-token_12345.ABC  ");

    assert.isTrue(Option.isSome(ses));

    if (Option.isSome(ses)) {
      assert.strictEqual(
        Redacted.value(ses.value.accessKeyId),
        "AKIAIOSFODNN7EXAMPLE"
      );
      assert.strictEqual(
        Redacted.value(ses.value.secretAccessKey),
        "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
      );
    }

    assert.isTrue(Option.isSome(cloudflare));

    if (Option.isSome(cloudflare)) {
      assert.strictEqual(
        Redacted.value(cloudflare.value),
        "cf-token_12345.ABC"
      );
    }
  });

  it("rejects CR/LF, control characters, and non-ASCII characters", () => {
    const invalidValues = [
      "AKIA\r\nX-Injected: 1",
      "AKIA\nSECONDLINE",
      "AKIA\rCARRIAGE",
      "AKIA\tTAB",
      "AKIA\u0000NULL",
      "token-café",
      "token-🚀",
    ];

    for (const value of invalidValues) {
      assert.isTrue(
        Option.isNone(
          decodeSes({
            accessKeyId: value,
            secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
          })
        ),
        `expected accessKeyId ${JSON.stringify(value)} to be rejected`
      );

      assert.isTrue(
        Option.isNone(
          decodeSes({
            accessKeyId: "AKIAIOSFODNN7EXAMPLE",
            secretAccessKey: value,
          })
        ),
        `expected secretAccessKey ${JSON.stringify(value)} to be rejected`
      );

      assert.isTrue(
        Option.isNone(decodeCloudflareDnsToken(value)),
        `expected apiToken ${JSON.stringify(value)} to be rejected`
      );
    }
  });
});

describe(SmtpHost, () => {
  it.each([
    "smtp.example.com",
    "smtp.example.com.",
    "localhost",
    "127.0.0.1",
    "::1",
    "2001:db8::1",
    "münchen.example",
    "xn--mnchen-3ya.example",
  ])("accepts valid SMTP host %s", (host) => {
    assert.deepStrictEqual(decodeSmtpHost(`  ${host}  `), Option.some(host));
  });

  it.each([
    ".",
    "fe80::1%eth0",
    "fe80::1%25eth0",
    "[fe80::1%eth0]",
    `${"ü".repeat(60)}.example`,
    "smtp.ex ample.com",
  ])("rejects invalid SMTP host %s", (host) => {
    assert.isTrue(
      Option.isNone(decodeSmtpHost(host)),
      `expected SmtpHost ${JSON.stringify(host)} to be rejected`
    );
  });
});

describe("SesAccount response schema", () => {
  it("requires explicit authMode, configurationSetName, region, and roleArn keys", () => {
    const complete = {
      authMode: "access-key",
      configurationSetName: null,
      region: "eu-west-1",
      roleArn: null,
    };

    assert.isTrue(Option.isSome(decodeSesAccount(complete)));

    const { authMode: _omittedAuth, ...withoutAuthMode } = complete;

    const { configurationSetName: _omittedConfig, ...withoutConfigSet } =
      complete;

    const { roleArn: _omittedRole, ...withoutRoleArn } = complete;

    assert.isTrue(Option.isNone(decodeSesAccount(withoutAuthMode)));
    assert.isTrue(Option.isNone(decodeSesAccount(withoutConfigSet)));
    assert.isTrue(Option.isNone(decodeSesAccount(withoutRoleArn)));
  });
});
