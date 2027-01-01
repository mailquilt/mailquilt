import { assert, describe, it } from "@effect/vitest";

import { scrubLogText, scrubUrl } from "./log-scrub.ts";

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

  it("redacts password-reset path tokens across casing, trailing-slash, duplicate-slash, and delimiter variants", () => {
    const cases = [
      {
        expected: "GET /api/auth/reset-password/[redacted]",
        input: "GET /api/auth/reset-password/reset_tok_secret_123",
        secret: "reset_tok_secret_123",
      },
      {
        expected: "GET /API/Auth/Reset-Password/[redacted]/",
        input: "GET /API/Auth/Reset-Password/Reset_Tok_Upper_456/",
        secret: "Reset_Tok_Upper_456",
      },
      {
        expected:
          "GET /api/auth/reset-password/[redacted];callbackURL=/reset-password",
        input:
          "GET /api/auth/reset-password/reset_tok_semi_789;callbackURL=/reset-password",
        secret: "reset_tok_semi_789",
      },
      {
        expected: "GET /api//auth//reset-password//[redacted]",
        input: "GET /api//auth//reset-password//reset_tok_dup_000",
        secret: "reset_tok_dup_000",
      },
      {
        expected:
          "https://mail.example.com/api/auth/reset-password/[redacted]?callbackURL=/reset-password",
        input:
          "https://mail.example.com/api/auth/reset-password/reset_tok_url_999?callbackURL=/reset-password",
        secret: "reset_tok_url_999",
      },
    ];

    for (const { expected, input, secret } of cases) {
      const scrubbed = scrubLogText(input);

      assert.strictEqual(scrubbed, expected);
      assert.isFalse(scrubbed.includes(secret), `should redact ${secret}`);
    }

    assert.strictEqual(
      scrubLogText("POST /api/auth/reset-password"),
      "POST /api/auth/reset-password"
    );
    assert.strictEqual(
      scrubLogText("GET /api/auth/reset-password/"),
      "GET /api/auth/reset-password/"
    );
  });

  it("redacts incoming webhook path tokens across casing, trailing-slash, duplicate-slash, and delimiter variants", () => {
    const cases = [
      {
        expected: "POST /api/webhooks/incoming/[redacted]",
        input: "POST /api/webhooks/incoming/1.whk_payload.sig_secret_123",
        secret: "1.whk_payload.sig_secret_123",
      },
      {
        expected: "POST /API/Webhooks/Incoming/[redacted]/",
        input: "POST /API/Webhooks/Incoming/1.Upper_Payload.Sig_456/",
        secret: "1.Upper_Payload.Sig_456",
      },
      {
        expected: "POST /api/webhooks/incoming/[redacted];extra=1",
        input: "POST /api/webhooks/incoming/1.semi_payload.sig_789;extra=1",
        secret: "1.semi_payload.sig_789",
      },
      {
        expected: "POST /api//webhooks//incoming//[redacted]",
        input: "POST /api//webhooks//incoming//1.dup_payload.sig_000",
        secret: "1.dup_payload.sig_000",
      },
      {
        expected:
          "https://mail.example.com/api/webhooks/incoming/[redacted]?debug=1",
        input:
          "https://mail.example.com/api/webhooks/incoming/1.url_payload.sig_999?debug=1",
        secret: "1.url_payload.sig_999",
      },
      {
        expected: "ResponseError (500 POST /api/webhooks/incoming/[redacted])",
        input:
          "ResponseError (500 POST /api/webhooks/incoming/1.err_payload.sig_888)",
        secret: "1.err_payload.sig_888",
      },
    ];

    for (const { expected, input, secret } of cases) {
      const scrubbed = scrubLogText(input);

      assert.strictEqual(scrubbed, expected);
      assert.isFalse(scrubbed.includes(secret), `should redact ${secret}`);
    }

    assert.strictEqual(
      scrubUrl(
        "https://mail.example.com/api/webhooks/incoming/1.whk_payload.sig_123;foo=bar?bob@example.com#top"
      ),
      "https://mail.example.com/api/webhooks/incoming/[redacted]"
    );
    assert.strictEqual(
      scrubLogText("POST /api/webhooks/incoming"),
      "POST /api/webhooks/incoming"
    );
    assert.strictEqual(
      scrubLogText("POST /api/webhooks/incoming/"),
      "POST /api/webhooks/incoming/"
    );
  });

  it("redacts Consent Manager secrets and proof/report path tokens across variants", () => {
    const cmInput = "header x-cm-secret=cmsec_demo_secret_001 failed";
    const cmScrubbed = scrubLogText(cmInput);

    assert.strictEqual(cmScrubbed, "header x-cm-secret=[redacted] failed");
    assert.isFalse(cmScrubbed.includes("cmsec_demo_secret_001"));

    const pathCases = [
      {
        expected: "GET /proof/[redacted]",
        input: "GET /proof/proof_tok_123",
        secret: "proof_tok_123",
      },
      {
        expected: "GET /PROOF/[redacted]/comments",
        input: "GET /PROOF/Proof_Tok_456/comments",
        secret: "Proof_Tok_456",
      },
      {
        expected: "GET //proof//[redacted];extra=1",
        input: "GET //proof//proof_tok_789;extra=1",
        secret: "proof_tok_789",
      },
      {
        expected: "https://pages.example.com/proof/[redacted]?preview=1",
        input: "https://pages.example.com/proof/proof_tok_999?preview=1",
        secret: "proof_tok_999",
      },
      {
        expected: "GET /report/[redacted]",
        input: "GET /report/report_tok_123",
        secret: "report_tok_123",
      },
      {
        expected: "ResponseError (500 GET /Report/[redacted])",
        input: "ResponseError (500 GET /Report/Report_Tok_456)",
        secret: "Report_Tok_456",
      },
      {
        expected: "https://pages.example.com/report/[redacted]#metrics",
        input: "https://pages.example.com/report/report_tok_789#metrics",
        secret: "report_tok_789",
      },
    ];

    for (const { expected, input, secret } of pathCases) {
      const scrubbed = scrubLogText(input);

      assert.strictEqual(scrubbed, expected);
      assert.isFalse(scrubbed.includes(secret), `should redact ${secret}`);
    }

    assert.strictEqual(
      scrubUrl(
        "https://pages.example.com/proof/proof_tok_url_1?bob@example.com#top"
      ),
      "https://pages.example.com/proof/[redacted]"
    );
    assert.strictEqual(
      scrubUrl(
        "https://pages.example.com/report/report_tok_url_2;foo=1?bob@example.com"
      ),
      "https://pages.example.com/report/[redacted]"
    );
    assert.strictEqual(scrubLogText("GET /proof"), "GET /proof");
    assert.strictEqual(scrubLogText("GET /proof/"), "GET /proof/");
    assert.strictEqual(scrubLogText("GET /report"), "GET /report");
    assert.strictEqual(scrubLogText("GET /report/"), "GET /report/");
  });

  it("redacts semicolon-delimited token query parameters", () => {
    const cases = [
      {
        expected: "GET /unsubscribe;token=[redacted]",
        input: "GET /unsubscribe;token=1.semi.secret",
        secret: "1.semi.secret",
      },
      {
        expected: "POST /api/webhooks/ses;token=[redacted];extra=1",
        input: "POST /api/webhooks/ses;token=1.hook.secret;extra=1",
        secret: "1.hook.secret",
      },
      {
        expected: "GET /confirm;token=[redacted]&foo=bar",
        input: "GET /confirm;token=1.amp.secret&foo=bar",
        secret: "1.amp.secret",
      },
      {
        expected: "GET /confirm?token=[redacted]#section",
        input: "GET /confirm?token=1.hash.secret#section",
        secret: "1.hash.secret",
      },
    ];

    for (const { expected, input, secret } of cases) {
      const scrubbed = scrubLogText(input);

      assert.strictEqual(scrubbed, expected);
      assert.isFalse(scrubbed.includes(secret), `should redact ${secret}`);
    }
  });

  it("preserves closing parentheses in ResponseError messages and strips query, hash, and semicolon parameters in scrubUrl", () => {
    assert.strictEqual(
      scrubLogText(
        "ResponseError (500 GET /api/auth/reset-password/reset_500_tok_888)"
      ),
      "ResponseError (500 GET /api/auth/reset-password/[redacted])"
    );
    assert.strictEqual(
      scrubLogText("ResponseError (500 GET /unsubscribe;token=1.semi.secret)"),
      "ResponseError (500 GET /unsubscribe;token=[redacted])"
    );
    assert.strictEqual(
      scrubUrl(
        "https://mail.example.com/api/auth/reset-password/reset_tok_123;callbackURL=/reset?bob@example.com#top"
      ),
      "https://mail.example.com/api/auth/reset-password/[redacted]"
    );
    assert.strictEqual(
      scrubUrl("/unsubscribe;token=1.semi.secret"),
      "/unsubscribe"
    );
  });

  it("redacts email addresses preceded by URL, query, or quote delimiters after more than 64 contiguous characters", () => {
    const longSegment = "a".repeat(65);

    const cases = [
      {
        input:
          "GET /api/organizations/org_01h455vb4pex5vsknk084sn02q/contacts/contact@example.com",
        leaked: ["contact@example.com"],
      },
      {
        input:
          "https://mail.example.com/api/organizations/org_01h455vb4pex5vsknk084sn02q?email=alice@example.com",
        leaked: ["alice@example.com"],
      },
      {
        input:
          "https://mail.example.com/api/organizations/org_01h455vb4pex5vsknk084sn02q?from=alice@example.com&to=bob@example.com",
        leaked: ["alice@example.com", "bob@example.com"],
      },
      {
        input: `https://mail.example.com/${longSegment}?alice@example.com`,
        leaked: ["alice@example.com"],
      },
      {
        input: `${longSegment}=alice@example.com`,
        leaked: ["alice@example.com"],
      },
      {
        input: `${longSegment}'o'brien@example.com'`,
        leaked: ["o'brien@example.com", "o'brien", "example.com"],
      },
      {
        input: `https://mail.example.com/${longSegment}#alice@example.com`,
        leaked: ["alice@example.com"],
      },
      {
        input: `https://mail.example.com/${longSegment};alice@example.com`,
        leaked: ["alice@example.com"],
      },
      {
        input:
          "https://user:pass@mail.example.com/api/organizations/org_01h455vb4pex5vsknk084sn02q/contacts/contact@example.com",
        leaked: ["user:pass", "contact@example.com"],
      },
    ];

    for (const { input, leaked } of cases) {
      const scrubbed = scrubLogText(input);

      assert.isTrue(
        scrubbed.includes("[redacted-email]"),
        `should redact email in ${input}`
      );

      for (const secret of leaked) {
        assert.isFalse(
          scrubbed.includes(secret),
          `should redact ${secret} in ${input}`
        );
      }
    }

    assert.isTrue(
      scrubLogText(
        "https://user:pass@mail.example.com/api/organizations/org_01h455vb4pex5vsknk084sn02q/contacts/contact@example.com"
      ).startsWith("https://[redacted]@mail.example.com/")
    );
  });

  it("redacts URL credentials containing @ characters, email usernames, percent-encoding, and IPv6 hosts", () => {
    const cases = [
      {
        expected: "postgres://[redacted]@postgres:5432/mailquilt",
        input: "postgres://mailquilt:my@secret@postgres:5432/mailquilt",
        secrets: ["mailquilt:my@secret", "my@secret", "secret"],
      },
      {
        expected: "smtp://[redacted]@mailpit:1025",
        input: "smtp://alice@acme.com:SuperSecretPass@mailpit:1025",
        secrets: ["alice@acme.com", "SuperSecretPass"],
      },
      {
        expected: "postgres://[redacted]@db:5432/app",
        input: "postgres://user@corp:p@ss@word@db:5432/app",
        secrets: ["user@corp", "p@ss@word", "word"],
      },
      {
        expected: "postgres://[redacted]@postgres:5432/mailquilt",
        input: "postgres://mailquilt:my%40secret@postgres:5432/mailquilt",
        secrets: ["mailquilt:my%40secret", "my%40secret"],
      },
      {
        expected: "smtp://[redacted]@mailpit:1025",
        input: "smtp://o'brien@acme.com:SuperSecretPass@mailpit:1025",
        secrets: ["o'brien@acme.com", "SuperSecretPass"],
      },
      {
        expected: "postgres://[redacted]@[::1]:5432/mailquilt",
        input: "postgres://user:my@pass@[::1]:5432/mailquilt",
        secrets: ["user:my@pass", "my@pass"],
      },
      {
        expected:
          '{"dsn":"smtp://[redacted]@mailpit:1025","email":"[redacted-email]"}',
        input:
          '{"dsn":"smtp://alice@acme.com:SuperSecretPass@mailpit:1025","email":"bob@example.com"}',
        secrets: ["alice@acme.com", "SuperSecretPass", "bob@example.com"],
      },
    ];

    for (const { expected, input, secrets } of cases) {
      const scrubbed = scrubLogText(input);

      assert.strictEqual(scrubbed, expected);

      for (const secret of secrets) {
        assert.isFalse(
          scrubbed.includes(secret),
          `should redact ${secret} in ${input}`
        );
      }
    }
  });

  it("preserves non-credential URLs adjacent to email addresses across JSON, markup, and query delimiters", () => {
    const cases = [
      {
        expected: '{"url":"https://example.com","email":"[redacted-email]"}',
        input: '{"url":"https://example.com","email":"alice@example.com"}',
      },
      {
        expected:
          '{\\"url\\":\\"https://example.com\\",\\"email\\":\\"[redacted-email]\\"}',
        input:
          '{\\"url\\":\\"https://example.com\\",\\"email\\":\\"alice@example.com\\"}',
      },
      {
        expected: "<https://example.com><[redacted-email]>",
        input: "<https://example.com><alice@example.com>",
      },
      {
        expected: "[https://example.com][redacted-email]",
        input: "[https://example.com]alice@example.com",
      },
      {
        expected: "https://example.com?contact:[redacted-email]",
        input: "https://example.com?contact:alice@example.com",
      },
      {
        expected: "https://example.com#contact:[redacted-email]",
        input: "https://example.com#contact:alice@example.com",
      },
      {
        expected: "https://example.com, [redacted-email]",
        input: "https://example.com, alice@example.com",
      },
    ];

    for (const { expected, input } of cases) {
      const scrubbed = scrubLogText(input);

      assert.strictEqual(scrubbed, expected);
      assert.isFalse(
        scrubbed.includes("alice@example.com"),
        `should redact email in ${input}`
      );
    }
  });

  it("scrubs long adversarial URL inputs in linear time", () => {
    const longWithoutAt = `postgres://${"a".repeat(100_000)}`;
    const longManyAt = `postgres://${"a@".repeat(50_000)}db:5432/mailquilt`;
    const repeatedUrls = "https://example.com ".repeat(5000);

    const startedAt = Date.now();

    assert.strictEqual(scrubLogText(longWithoutAt), longWithoutAt);
    assert.strictEqual(
      scrubLogText(longManyAt),
      "postgres://[redacted]@db:5432/mailquilt"
    );
    assert.strictEqual(scrubLogText(repeatedUrls), repeatedUrls);

    const elapsedMs = Date.now() - startedAt;

    assert.isBelow(elapsedMs, 500);
  });

  it("handles mixed-case tokens, credentials, and reset paths cleanly with prechecks", () => {
    assert.strictEqual(scrubLogText(""), "");
    assert.strictEqual(
      scrubLogText("Sent HTTP response GET /api/organizations/org_123"),
      "Sent HTTP response GET /api/organizations/org_123"
    );
    assert.strictEqual(
      scrubLogText("BeArEr secret_tok_999"),
      "Bearer [redacted]"
    );
    assert.strictEqual(
      scrubLogText("X-Amz-CrEdEnTiAl=AKIA123/us-east-1"),
      "X-Amz-Credential=[redacted]/us-east-1"
    );
    assert.strictEqual(
      scrubLogText("/confirm?ToKeN=abc.def&ok=1"),
      "/confirm?ToKeN=[redacted]&ok=1"
    );
    assert.strictEqual(
      scrubLogText("/api/auth/ReSeT-PaSsWoRd/secret_reset_123"),
      "/api/auth/ReSeT-PaSsWoRd/[redacted]"
    );
  });
});
