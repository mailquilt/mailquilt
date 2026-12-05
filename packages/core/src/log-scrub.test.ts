import { assert, describe, it } from "@effect/vitest";

import { scrubLogText } from "./log-scrub.ts";

describe(scrubLogText, () => {
  it("redacts URL credentials, bearer tokens, API keys, AWS credentials, token query params, and email addresses", () => {
    const raw = [
      "postgres://admin:secret@db.internal:5432/mailquilt",
      "Authorization: Bearer tok_super_secret",
      "apiKey mq_test_aaa_bbb",
      "X-Amz-Credential=AKIAIOSFODNN7EXAMPLE/20261205/us-east-1/s3/aws4_request",
      "GET /confirm?token=1.abc.def&foo=bar",
      "recipient alice+tag@example.com bounced",
    ].join(" | ");

    const scrubbed = scrubLogText(raw);

    assert.isFalse(scrubbed.includes("admin:secret"));
    assert.isFalse(scrubbed.includes("tok_super_secret"));
    assert.isFalse(scrubbed.includes("mq_test_aaa_bbb"));
    assert.isFalse(scrubbed.includes("AKIAIOSFODNN7EXAMPLE"));
    assert.isFalse(scrubbed.includes("1.abc.def"));
    assert.isFalse(scrubbed.includes("alice+tag@example.com"));

    assert.isTrue(
      scrubbed.includes("postgres://[redacted]@db.internal:5432/mailquilt")
    );
    assert.isTrue(scrubbed.includes("Bearer [redacted]"));
    assert.isTrue(scrubbed.includes("apiKey [redacted]"));
    assert.isTrue(scrubbed.includes("Credential=[redacted]"));
    assert.isTrue(scrubbed.includes("?token=[redacted]&foo=bar"));
    assert.isTrue(scrubbed.includes("[redacted-email]"));
  });

  it("redacts email addresses with apostrophes and HTML5 non-word local-part characters", () => {
    const raw = [
      "o'brien@example.com",
      "!bang@example.com",
      "#hash@example.com",
      "$dollar@example.com",
      "+leading-plus@example.com",
      "user's+tag_1~test@sub.example.co.uk",
      "postgres://user:pass@db.internal:5432/mailquilt",
    ].join(" ");

    const scrubbed = scrubLogText(raw);

    for (const leaked of [
      "o'brien@example.com",
      "!bang@example.com",
      "#hash@example.com",
      "$dollar@example.com",
      "+leading-plus@example.com",
      "user's+tag_1~test@sub.example.co.uk",
      "user:pass",
    ]) {
      assert.isFalse(scrubbed.includes(leaked), `should redact ${leaked}`);
    }

    assert.isTrue(
      scrubbed.includes("postgres://[redacted]@db.internal:5432/mailquilt")
    );
  });
});
