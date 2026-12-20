import { assert, describe, it } from "@effect/vitest";
import { Option, Redacted, Schema } from "effect";

import { CloudflareDnsApiToken } from "./cloudflare-dns.ts";
import {
  MailgunAccount,
  MailgunCredentials,
  MailgunRegionSchema,
  StoredMailgunCredentials,
} from "./mailgun-connection.ts";
import {
  MailtrapAccount,
  MailtrapCredentials,
  MailtrapStreamSchema,
  StoredMailtrapCredentials,
} from "./mailtrap-connection.ts";
import {
  PostmarkAccount,
  PostmarkCredentials,
  PostmarkMessageStreamId,
  PostmarkStreamTypeSchema,
  StoredPostmarkCredentials,
} from "./postmark-connection.ts";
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

describe("Mailgun schemas", () => {
  const decodeMailgunAccount = Schema.decodeUnknownOption(MailgunAccount);
  const decodeMailgunCreds = Schema.decodeUnknownOption(MailgunCredentials);

  const decodeStoredMailgunCreds = Schema.decodeUnknownOption(
    StoredMailgunCredentials
  );

  const decodeRegion = Schema.decodeUnknownOption(MailgunRegionSchema);

  it("accepts US and EU regions, normalizes domain names, and trims API keys", () => {
    assert.deepStrictEqual(decodeRegion("us"), Option.some("us"));
    assert.deepStrictEqual(decodeRegion("eu"), Option.some("eu"));
    assert.isTrue(Option.isNone(decodeRegion("ap")));

    const account = decodeMailgunAccount({
      domain: "MG.Example.COM",
      region: "eu",
      webhookConfigured: true,
    });

    assert.deepStrictEqual(
      account,
      Option.some({
        domain: "mg.example.com",
        region: "eu",
        webhookConfigured: true,
      })
    );

    const creds = decodeMailgunCreds({ apiKey: "  key-abc123  " });
    assert.isTrue(Option.isSome(creds));

    if (Option.isSome(creds)) {
      assert.strictEqual(Redacted.value(creds.value.apiKey), "key-abc123");
    }

    const stored = decodeStoredMailgunCreds({
      apiKey: "test-key-aaaa",
      httpSigningKey: "test-sign-aaaa",
    });

    assert.isTrue(Option.isSome(stored));

    if (Option.isSome(stored)) {
      assert.strictEqual(
        Redacted.value(stored.value.httpSigningKey ?? Redacted.make("")),
        "test-sign-aaaa"
      );
    }
  });
});

describe("Mailtrap schemas", () => {
  const decodeMailtrapAccount = Schema.decodeUnknownOption(MailtrapAccount);
  const decodeMailtrapCreds = Schema.decodeUnknownOption(MailtrapCredentials);

  const decodeStoredMailtrapCreds = Schema.decodeUnknownOption(
    StoredMailtrapCredentials
  );

  const decodeStream = Schema.decodeUnknownOption(MailtrapStreamSchema);

  it("accepts bulk and transactional streams, optional domainId, and trims API tokens", () => {
    assert.deepStrictEqual(decodeStream("bulk"), Option.some("bulk"));
    assert.deepStrictEqual(
      decodeStream("transactional"),
      Option.some("transactional")
    );
    assert.isTrue(Option.isNone(decodeStream("sandbox")));

    const account = decodeMailtrapAccount({
      domainId: 42,
      stream: "bulk",
      webhookConfigured: true,
    });

    assert.deepStrictEqual(
      account,
      Option.some({
        domainId: 42,
        stream: "bulk",
        webhookConfigured: true,
      })
    );

    const noDomain = decodeMailtrapAccount({
      domainId: null,
      stream: "transactional",
      webhookConfigured: false,
    });

    assert.deepStrictEqual(
      noDomain,
      Option.some({
        domainId: null,
        stream: "transactional",
        webhookConfigured: false,
      })
    );

    const creds = decodeMailtrapCreds({ apiToken: "  test-tok-aaaa  " });
    assert.isTrue(Option.isSome(creds));

    if (Option.isSome(creds)) {
      assert.strictEqual(Redacted.value(creds.value.apiToken), "test-tok-aaaa");
    }

    const stored = decodeStoredMailtrapCreds({
      apiToken: "test-tok-aaaa",
      webhookSigningSecret: "test-sign-aaaa",
    });

    assert.isTrue(Option.isSome(stored));

    if (Option.isSome(stored)) {
      assert.strictEqual(
        Redacted.value(stored.value.webhookSigningSecret ?? Redacted.make("")),
        "test-sign-aaaa"
      );
    }
  });
});

describe("Postmark schemas", () => {
  const decodePostmarkAccount = Schema.decodeUnknownOption(PostmarkAccount);
  const decodePostmarkCreds = Schema.decodeUnknownOption(PostmarkCredentials);

  const decodeStoredPostmarkCreds = Schema.decodeUnknownOption(
    StoredPostmarkCredentials
  );

  const decodeStreamId = Schema.decodeUnknownOption(PostmarkMessageStreamId);
  const decodeStreamType = Schema.decodeUnknownOption(PostmarkStreamTypeSchema);

  it("validates stream IDs, stream types, and trims Server API tokens and webhook secrets", () => {
    assert.deepStrictEqual(
      decodeStreamType("broadcast"),
      Option.some("broadcast")
    );
    assert.deepStrictEqual(
      decodeStreamType("transactional"),
      Option.some("transactional")
    );
    assert.isTrue(Option.isNone(decodeStreamType("inbound")));

    assert.deepStrictEqual(
      decodeStreamId("  broadcast_main-1  "),
      Option.some("broadcast_main-1")
    );
    assert.isTrue(Option.isNone(decodeStreamId("")));
    assert.isTrue(Option.isNone(decodeStreamId("-invalid")));
    assert.isTrue(Option.isNone(decodeStreamId("bad stream")));

    const account = decodePostmarkAccount({
      messageStream: "  broadcast  ",
      streamType: "broadcast",
      webhookConfigured: true,
    });

    assert.deepStrictEqual(
      account,
      Option.some({
        messageStream: "broadcast",
        streamType: "broadcast",
        webhookConfigured: true,
      })
    );

    const creds = decodePostmarkCreds({ serverToken: "  test-pm-aaaa  " });
    assert.isTrue(Option.isSome(creds));

    if (Option.isSome(creds)) {
      assert.strictEqual(
        Redacted.value(creds.value.serverToken),
        "test-pm-aaaa"
      );
    }

    const stored = decodeStoredPostmarkCreds({
      serverToken: "test-pm-aaaa",
      webhookSecret: "test-sec-aaaa",
    });

    assert.isTrue(Option.isSome(stored));

    if (Option.isSome(stored)) {
      assert.strictEqual(
        Redacted.value(stored.value.webhookSecret ?? Redacted.make("")),
        "test-sec-aaaa"
      );
    }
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
