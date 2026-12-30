import { assert, describe, it } from "@effect/vitest";
import { Option, Redacted, Schema } from "effect";
import { Base64 } from "effect/encoding";

import { CloudflareDnsApiToken } from "./cloudflare-dns.ts";
import { MailgunAccount } from "./mailgun-connection.ts";
import { PostmarkMessageStreamId } from "./postmark-connection.ts";
import {
  SesCredentials,
  SesTenantName,
  SmtpHost,
} from "./provider-connection.ts";
import {
  normalizeSendGridWebhookPublicKey,
  SendGridWebhookPublicKey,
} from "./sendgrid-connection.ts";

const decodeSes = Schema.decodeUnknownOption(SesCredentials);

const decodeCloudflareDnsToken = Schema.decodeUnknownOption(
  CloudflareDnsApiToken
);

const decodeSmtpHost = Schema.decodeUnknownOption(SmtpHost);

const decodeSesTenantName = Schema.decodeUnknownOption(SesTenantName);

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

describe("Mailgun and Postmark provider-specific validation", () => {
  it("lowercases MailgunAccount domain names", () => {
    const decodeMailgunAccount = Schema.decodeUnknownOption(MailgunAccount);

    assert.deepStrictEqual(
      decodeMailgunAccount({
        domain: "MG.Example.COM",
        region: "eu",
        webhookConfigured: true,
      }),
      Option.some({
        domain: "mg.example.com",
        region: "eu",
        webhookConfigured: true,
      })
    );
  });

  it("validates PostmarkMessageStreamId format", () => {
    const decodeStreamId = Schema.decodeUnknownOption(PostmarkMessageStreamId);

    assert.deepStrictEqual(
      decodeStreamId("  broadcast_main-1  "),
      Option.some("broadcast_main-1")
    );
    assert.isTrue(Option.isNone(decodeStreamId("")));
    assert.isTrue(Option.isNone(decodeStreamId("-invalid")));
    assert.isTrue(Option.isNone(decodeStreamId("bad stream")));
  });
});

describe("SendGrid ECDSA webhook verification key", () => {
  it("normalizes raw base64 and PEM-wrapped SendGrid ECDSA verification keys and rejects invalid DER", () => {
    const decodePublicKey = Schema.decodeUnknownOption(
      SendGridWebhookPublicKey
    );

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
  });
});

describe("SES tenant name validation", () => {
  it("accepts valid 1-64 character alphanumeric/hyphen/underscore names and trims spaces", () => {
    assert.deepStrictEqual(
      decodeSesTenantName("  client-acme_01  "),
      Option.some("client-acme_01")
    );
    assert.deepStrictEqual(
      decodeSesTenantName("a".repeat(64)),
      Option.some("a".repeat(64))
    );
  });

  it("rejects empty, overlong, header-injection, and invalid-character tenant names", () => {
    for (const invalid of [
      "",
      "   ",
      "a".repeat(65),
      "client acme",
      "client.acme",
      "client/acme",
      "client\r\nX-Injected: yes",
      "client\nname",
      "client@acme",
    ]) {
      assert.isTrue(
        Option.isNone(decodeSesTenantName(invalid)),
        `Expected ${JSON.stringify(invalid)} to be rejected`
      );
    }
  });
});
