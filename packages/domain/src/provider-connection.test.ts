import { assert, describe, it } from "@effect/vitest";
import { Option, Redacted, Schema } from "effect";
import { Base64 } from "effect/encoding";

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
import {
  normalizeSendGridWebhookPublicKey,
  SendGridAccount,
  SendGridCredentials,
  SendGridWebhookPublicKey,
  StoredSendGridCredentials,
} from "./sendgrid-connection.ts";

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

describe("SendGrid schemas", () => {
  it("normalizes raw base64 and PEM-wrapped SendGrid ECDSA verification keys and validates SendGrid accounts", () => {
    const decodeSendGridAccount = Schema.decodeUnknownOption(SendGridAccount);
    const decodeSendGridCreds = Schema.decodeUnknownOption(SendGridCredentials);

    const decodeStoredSendGridCreds = Schema.decodeUnknownOption(
      StoredSendGridCredentials
    );

    const decodePublicKey = Schema.decodeUnknownOption(
      SendGridWebhookPublicKey
    );

    const account = decodeSendGridAccount({
      webhookConfigured: true,
      webhookId: "wh_sg_123",
    });

    assert.deepStrictEqual(
      account,
      Option.some({ webhookConfigured: true, webhookId: "wh_sg_123" })
    );

    const creds = decodeSendGridCreds({ apiKey: "  test-sg-aaaa  " });
    assert.isTrue(Option.isSome(creds));

    if (Option.isSome(creds)) {
      assert.strictEqual(Redacted.value(creds.value.apiKey), "test-sg-aaaa");
    }

    const p256UncompressedPrefix = [
      0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02,
      0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03,
      0x42, 0x00, 0x04,
    ];

    const p256CompressedPrefix = [
      0x30, 0x39, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02,
      0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03,
      0x22, 0x00, 0x03,
    ];

    const p256GeneratorX = [
      0x6b, 0x17, 0xd1, 0xf2, 0xe1, 0x2c, 0x42, 0x47, 0xf8, 0xbc, 0xe6, 0xe5,
      0x63, 0xa4, 0x40, 0xf2, 0x77, 0x03, 0x7d, 0x81, 0x2d, 0xeb, 0x33, 0xa0,
      0xf4, 0xa1, 0x39, 0x45, 0xd8, 0x98, 0xc2, 0x96,
    ];

    const p256GeneratorY = [
      0x4f, 0xe3, 0x42, 0xe2, 0xfe, 0x1a, 0x7f, 0x9b, 0x8e, 0xe7, 0xeb, 0x4a,
      0x7c, 0x0f, 0x9e, 0x16, 0x2b, 0xce, 0x33, 0x57, 0x6b, 0x31, 0x5e, 0xce,
      0xcb, 0xb6, 0x40, 0x68, 0x37, 0xbf, 0x51, 0xf5,
    ];

    const spkiDer = new Uint8Array([
      ...p256UncompressedPrefix,
      ...p256GeneratorX,
      ...p256GeneratorY,
    ]);

    const spkiBase64 = Base64.encode(spkiDer);

    const spkiPem = [
      "-----BEGIN PUBLIC KEY-----",
      spkiBase64.slice(0, 64),
      spkiBase64.slice(64),
      "-----END PUBLIC KEY-----",
    ].join("\n");

    const decodedRaw = decodePublicKey(spkiBase64);
    assert.isTrue(Option.isSome(decodedRaw));

    if (Option.isSome(decodedRaw)) {
      assert.strictEqual(Redacted.value(decodedRaw.value), spkiBase64);
    }

    const decodedPem = decodePublicKey(spkiPem);
    assert.isTrue(Option.isSome(decodedPem));

    if (Option.isSome(decodedPem)) {
      assert.strictEqual(Redacted.value(decodedPem.value), spkiBase64);
    }

    const compressedBase64 = Base64.encode(
      new Uint8Array([...p256CompressedPrefix, ...p256GeneratorX])
    );

    assert.isTrue(Option.isSome(decodePublicKey(compressedBase64)));
    assert.strictEqual(normalizeSendGridWebhookPublicKey(spkiPem), spkiBase64);

    assert.isTrue(Option.isNone(decodePublicKey("not valid base64!!")));
    assert.isTrue(Option.isNone(decodePublicKey("AAAA")));
    assert.isTrue(Option.isNone(decodePublicKey("AAAAAAAAAAAAAAAA")));
    assert.isTrue(
      Option.isNone(
        decodePublicKey(`-----BEGIN PUBLIC KEY-----\n${spkiBase64}`)
      )
    );

    const corruptedDer = new Uint8Array(spkiDer);

    corruptedDer[corruptedDer.length - 1] =
      ((corruptedDer.at(-1) ?? 0) + 1) % 256;
    assert.isTrue(Option.isNone(decodePublicKey(Base64.encode(corruptedDer))));

    const wrongOidDer = new Uint8Array(spkiDer);
    wrongOidDer[22] = 0x08;
    assert.isTrue(Option.isNone(decodePublicKey(Base64.encode(wrongOidDer))));

    const stored = decodeStoredSendGridCreds({
      apiKey: "test-sg-aaaa",
      webhookPublicKey: spkiBase64,
    });

    assert.isTrue(Option.isSome(stored));
  });
});
