import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";

import { ListIdSchema } from "../ids.ts";
import {
  isValidHttpsRedirectUrl,
  SignupFormAdditionalListIdsSchema,
  SignupFormFieldsSchema,
  SignupFormRedirectUrl,
  signupFormEmbedHtml,
} from "./signup-form.ts";

const LIST_A = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const LIST_B = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02r");

describe("Signup Form v2 domain schemas", () => {
  it("accepts strictly valid https:// redirect URLs and rejects open-redirect / non-HTTPS tricks", () => {
    const valid = [
      "https://example.com/thanks",
      "https://app.example.co.uk/welcome?ref=newsletter#top",
      "https://example.com:8443/done",
    ];

    for (const url of valid) {
      assert.isTrue(isValidHttpsRedirectUrl(url), url);
      assert.strictEqual(Schema.decodeSync(SignupFormRedirectUrl)(url), url);
    }

    const invalid = [
      "http://example.com/thanks",
      `${"javascript"}:alert(1)`,
      "data:text/html,<script>alert(1)</script>",
      "//evil.example/redirect",
      "https://user:pass@example.com/thanks",
      "https://user@example.com/thanks",
      "https://evil.com\\@example.com/thanks",
      "https://example.com/thanks\nLocation: https://evil.com",
      "https://example.com/with space",
      "https:///missing-host",
      "",
    ];

    for (const url of invalid) {
      assert.isFalse(isValidHttpsRedirectUrl(url), url);
      assert.throws(() => Schema.decodeSync(SignupFormRedirectUrl)(url));
    }
  });

  it("enforces unique custom field keys and unique additional list IDs", () => {
    const fields = Schema.decodeSync(SignupFormFieldsSchema)([
      { fieldKey: "First_Name", label: "First name", required: true },
      { fieldKey: "company", label: null, required: false },
    ]);

    assert.strictEqual(fields[0]?.fieldKey, "first_name");

    assert.throws(() =>
      Schema.decodeSync(SignupFormFieldsSchema)([
        { fieldKey: "first_name", label: null, required: true },
        { fieldKey: "FIRST_NAME", label: "Name", required: false },
      ])
    );

    assert.deepStrictEqual(
      Schema.decodeSync(SignupFormAdditionalListIdsSchema)([LIST_A, LIST_B]),
      [LIST_A, LIST_B]
    );

    assert.throws(() =>
      Schema.decodeSync(SignupFormAdditionalListIdsSchema)([LIST_A, LIST_A])
    );
  });

  it("renders escaped v2 embed HTML with custom fields, multi-list checkboxes, consent notice, and ALTCHA", () => {
    const html = signupFormEmbedHtml({
      actionUrl: "https://pages.mailquilt.test/subscribe/weekly",
      additionalLists: [{ id: LIST_B, name: 'Product <Updates> & "News"' }],
      buttonLabel: "Join",
      challenge: {
        challengeUrl: "https://pages.mailquilt.test/subscribe/weekly/challenge",
        fieldName: "altcha",
        kind: "altcha",
        scriptUrl:
          "https://pages.mailquilt.test/public-signup-altcha.1234567890ab.js",
      },
      consentText: "I agree to receive <weekly> updates.",
      fields: [
        {
          fieldKey: "first_name",
          label: "First <name>",
          required: true,
          type: "text",
        },
        {
          fieldKey: "marketing_ok",
          label: "Special offers",
          required: false,
          type: "boolean",
        },
      ],
    });

    assert.include(html, 'name="field_first_name"');
    assert.include(html, "First &lt;name&gt;");
    assert.include(html, 'type="checkbox" name="field_marketing_ok"');
    assert.include(html, 'name="additional_list_ids"');
    assert.include(html, "Product &lt;Updates&gt; &amp; &quot;News&quot;");
    assert.include(html, "I agree to receive &lt;weekly&gt; updates.");
    assert.include(html, 'class="mq-altcha"');
    assert.include(
      html,
      'data-challenge-url="https://pages.mailquilt.test/subscribe/weekly/challenge"'
    );
    assert.notInclude(html, "challenges.cloudflare.com");
    assert.notInclude(html, 'name="tracking_opt_in"');

    const withTrackingOptIn = signupFormEmbedHtml({
      actionUrl: "https://pages.mailquilt.test/subscribe/weekly",
      buttonLabel: "Join",
      challenge: {
        fieldName: "website",
        kind: "honeypot",
      },
      showTrackingOptIn: true,
    });

    assert.include(
      withTrackingOptIn,
      '<input id="mailquilt-tracking-opt-in" type="checkbox" name="tracking_opt_in" value="true">'
    );
    assert.notInclude(withTrackingOptIn, " checked");
  });
});
