import { assert, describe, it } from "@effect/vitest";
import { Option, Redacted, Schema } from "effect";

import {
  CloudflareCredentials,
  SesCredentials,
} from "./provider-connection.ts";

const decodeSes = Schema.decodeUnknownOption(SesCredentials);

const decodeCloudflare = Schema.decodeUnknownOption(CloudflareCredentials);

describe("Provider Connection access keys", () => {
  it("accepts valid AWS and Cloudflare credentials and trims surrounding spaces", () => {
    const ses = decodeSes({
      accessKeyId: "  AKIAIOSFODNN7EXAMPLE  ",
      secretAccessKey: "  wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY  ",
    });

    const cloudflare = decodeCloudflare({
      apiToken: "  cf-token_12345.ABC  ",
    });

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
        Redacted.value(cloudflare.value.apiToken),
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
        Option.isNone(decodeCloudflare({ apiToken: value })),
        `expected apiToken ${JSON.stringify(value)} to be rejected`
      );
    }
  });
});
