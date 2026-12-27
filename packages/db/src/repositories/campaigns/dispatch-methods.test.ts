import { assert, describe, it } from "@effect/vitest";

import { campaignNeedsContactFields } from "./dispatch-methods.ts";

describe(campaignNeedsContactFields, () => {
  it("loads Contact fields when only HTML, subject, or preheader contains Liquid control tags", () => {
    assert.isTrue(
      campaignNeedsContactFields({
        html: "<p>{% if vip %}VIP{% else %}Standard{% endif %}</p>",
        preheader: null,
        subject: "Static subject",
      })
    );
    assert.isTrue(
      campaignNeedsContactFields({
        html: "<p>Static HTML</p>",
        preheader: null,
        subject: "{% if vip %}VIP update{% else %}Update{% endif %}",
      })
    );
    assert.isTrue(
      campaignNeedsContactFields({
        html: "<p>Static HTML</p>",
        preheader: "{% if vip %}VIP preview{% else %}Preview{% endif %}",
        subject: "Static subject",
      })
    );
  });

  it("loads Contact fields for output merge tags and skips static Campaigns", () => {
    assert.isTrue(
      campaignNeedsContactFields({
        html: "<p>Hi {{ first_name }}</p>",
        preheader: null,
        subject: "Static subject",
      })
    );
    assert.isFalse(
      campaignNeedsContactFields({
        html: "<p>Static HTML</p>",
        preheader: null,
        subject: "Static subject",
      })
    );
    assert.isFalse(
      campaignNeedsContactFields({
        html: "<p>Static HTML with {braces}</p>",
        preheader: "Static preview",
        subject: "Static subject % off",
      })
    );
  });
});
