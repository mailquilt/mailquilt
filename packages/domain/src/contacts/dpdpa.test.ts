import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";

import { ListIdSchema } from "../ids.ts";
import {
  confirmationEmailHtml,
  confirmationEmailText,
} from "../lists/confirmation-email.ts";
import {
  GrievanceOfficerContact,
  PrivacyNoticeUrl,
} from "../organizations/organization.ts";
import { canonicalizeConsentArtifactPayload } from "./consent-artifact.ts";
import { ConsentManagerWithdrawalRequest } from "./consent-manager.ts";

const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");

describe("DPDPA Rules 3 & 4 domain schemas", () => {
  it("accepts clean https privacy notice URLs and rejects unsafe schemes or credentials", () => {
    assert.isTrue(
      Schema.is(PrivacyNoticeUrl)("https://acme.example/privacy-policy")
    );
    assert.isFalse(
      Schema.is(PrivacyNoticeUrl)("http://acme.example/privacy-policy")
    );
    const unsafeScriptUrl = ["java", "script:alert(1)"].join("");

    assert.isFalse(Schema.is(PrivacyNoticeUrl)(unsafeScriptUrl));
    assert.isFalse(
      Schema.is(PrivacyNoticeUrl)("https://user:pass@acme.example/privacy")
    );
    assert.isFalse(
      Schema.is(PrivacyNoticeUrl)("https://acme.example/privacy policy")
    );
    assert.isFalse(
      Schema.is(PrivacyNoticeUrl)("HTTPS://acme.example/privacy-policy")
    );
    assert.isFalse(
      Schema.is(PrivacyNoticeUrl)("https://acme.example/privacy\\policy")
    );
    assert.isFalse(Schema.is(PrivacyNoticeUrl)("https:///evil.com"));
  });

  it("accepts https URLs, mailto addresses, or plain text for grievance officer contact and rejects unsafe schemes", () => {
    assert.isTrue(
      Schema.is(GrievanceOfficerContact)("https://acme.example/grievance")
    );
    assert.isTrue(
      Schema.is(GrievanceOfficerContact)("mailto:grievance@acme.example")
    );
    assert.isTrue(
      Schema.is(GrievanceOfficerContact)("Priya Rao — grievance@acme.example")
    );
    assert.isTrue(
      Schema.is(GrievanceOfficerContact)("DPO: Priya Rao (dpo@acme.in)")
    );
    assert.isTrue(
      Schema.is(GrievanceOfficerContact)("Email: grievance@acme.in")
    );
    assert.isTrue(Schema.is(GrievanceOfficerContact)("Data: privacy@acme.in"));
    assert.isTrue(
      Schema.is(GrievanceOfficerContact)(
        "Contact for personal data: dpo@acme.in"
      )
    );
    assert.isTrue(Schema.is(GrievanceOfficerContact)("File: dpo@acme.in"));
    assert.isFalse(
      Schema.is(GrievanceOfficerContact)("https:///evil.example/grievance")
    );

    const unsafeSchemes = [
      ["java", "script:alert(1)"].join(""),
      ["java", "script :alert(1)"].join(""),
      `DPO: ${["java", "script:alert(1)"].join("")}`,
      ["vb", "script:msgbox(1)"].join(""),
      ["da", "ta:text/html,<x>"].join(""),
      ["fi", "le:///etc/passwd"].join(""),
      ["bl", "ob:https://acme.example/x"].join(""),
      ["ft", "p://acme.example/x"].join(""),
      "http://acme.example/grievance",
    ];

    for (const candidate of unsafeSchemes) {
      assert.isFalse(Schema.is(GrievanceOfficerContact)(candidate));
    }

    assert.isFalse(
      Schema.is(GrievanceOfficerContact)(
        "mailto:grievance@acme.example?subject=hi"
      )
    );
    assert.isFalse(
      Schema.is(GrievanceOfficerContact)("<script>alert(1)</script>")
    );
  });

  it("requires paired consentManagerId + externalRef or email on withdrawal requests", () => {
    assert.isTrue(
      Schema.is(ConsentManagerWithdrawalRequest)({
        consentManagerId: "cm_india",
        externalRef: "ext_1",
      })
    );
    assert.isTrue(
      Schema.is(ConsentManagerWithdrawalRequest)({
        email: "ada@acme.example",
      })
    );
    assert.isFalse(
      Schema.is(ConsentManagerWithdrawalRequest)({
        consentManagerId: "cm_india",
      })
    );
    assert.isFalse(
      Schema.is(ConsentManagerWithdrawalRequest)({
        externalRef: "ext_1",
      })
    );
    assert.isFalse(Schema.is(ConsentManagerWithdrawalRequest)({}));
  });

  it("preserves legacy v1 artifact SHA-256 when privacy links are absent and includes them when configured", () => {
    const base = {
      additionalLists: [],
      collectedFields: [
        {
          key: "email",
          label: "Email address",
          required: true,
          type: "email" as const,
        },
      ],
      confirmationEmail: null,
      consentText: "I agree to receive updates.",
      kind: "signup_form" as const,
      legalFooter: null,
      listId: LIST_ID,
      listName: "Updates",
      locale: "en" as const,
      version: 1 as const,
    };

    const withoutLinks = canonicalizeConsentArtifactPayload(base);

    const withNullLinks = canonicalizeConsentArtifactPayload({
      ...base,
      grievanceOfficerContact: null,
      privacyNoticeUrl: null,
    });

    const withLinks = canonicalizeConsentArtifactPayload({
      ...base,
      grievanceOfficerContact: "mailto:grievance@acme.example",
      privacyNoticeUrl: "https://acme.example/privacy",
    });

    assert.strictEqual(withoutLinks, withNullLinks);
    assert.notStrictEqual(withoutLinks, withLinks);
    assert.isTrue(withLinks.includes("grievanceOfficerContact"));
    assert.isTrue(withLinks.includes("privacyNoticeUrl"));
  });

  it("renders localized escaped privacy and grievance links in confirmation email HTML and text", () => {
    const content = {
      addressLine: "Acme Pvt Ltd, Bengaluru",
      body: "Confirm your subscription.",
      buttonLabel: "Confirm",
      confirmUrl: "https://mail.acme.example/confirm?token=abc",
      grievanceOfficerContact: "mailto:grievance@acme.example",
      grievanceOfficerLabel: "शिकायत अधिकारी",
      listName: "Digest",
      locale: "hi" as const,
      organizationName: "Acme",
      privacyNoticeLabel: "गोपनीयता सूचना",
      privacyNoticeUrl: "https://acme.example/privacy",
    };

    const html = confirmationEmailHtml(content);
    const text = confirmationEmailText(content);

    assert.isTrue(html.includes("गोपनीयता सूचना"));
    assert.isTrue(html.includes("शिकायत अधिकारी"));
    assert.isTrue(html.includes("mailto:grievance@acme.example"));
    assert.isTrue(text.includes("गोपनीयता सूचना: https://acme.example/privacy"));
    assert.isTrue(
      text.includes("शिकायत अधिकारी: mailto:grievance@acme.example")
    );
  });
});
