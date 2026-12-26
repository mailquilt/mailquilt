import { assert, describe, it } from "@effect/vitest";

import { ListIdSchema } from "../ids.ts";
import {
  canonicalizeConsentArtifactPayload,
  MAX_CONSENT_UTM_VALUE_LENGTH,
  normalizeConsentUtm,
} from "./consent-artifact.ts";
import type { ConsentArtifactPayload } from "./consent-artifact.ts";

const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");

describe("ConsentArtifact canonical serialization and UTM normalization", () => {
  it("produces identical canonical JSON regardless of object key insertion order", () => {
    const a: ConsentArtifactPayload = {
      additionalLists: [],
      collectedFields: [
        { key: "email", label: "Email address", required: true, type: "email" },
      ],
      confirmationEmail: {
        body: "Confirm your email.",
        buttonLabel: "Confirm",
        subject: "Please confirm",
      },
      consentText: "I agree to receive weekly updates.",
      kind: "signup_form",
      legalFooter: "Acme GmbH",
      listId: LIST_ID,
      listName: "Weekly",
      locale: "de",
      version: 1,
    };

    const b: ConsentArtifactPayload = {
      version: 1,
      locale: "de",
      listName: "Weekly",
      listId: LIST_ID,
      legalFooter: "Acme GmbH",
      kind: "signup_form",
      consentText: "I agree to receive weekly updates.",
      confirmationEmail: {
        subject: "Please confirm",
        buttonLabel: "Confirm",
        body: "Confirm your email.",
      },
      collectedFields: [
        { type: "email", required: true, label: "Email address", key: "email" },
      ],
      additionalLists: [],
    };

    assert.strictEqual(
      canonicalizeConsentArtifactPayload(a),
      canonicalizeConsentArtifactPayload(b)
    );
  });

  it("normalizes, scrubs, truncates, and drops empty UTM values", () => {
    assert.isNull(normalizeConsentUtm({}));
    assert.isNull(normalizeConsentUtm({ source: "   \n\t  " }));

    const utm = normalizeConsentUtm({
      campaign: "spring\u0000launch",
      medium: "  newsletter  ",
      referrer: "x".repeat(300),
      source: "blog",
    });

    assert.deepStrictEqual(utm, {
      campaign: "spring launch",
      medium: "newsletter",
      referrer: "x".repeat(MAX_CONSENT_UTM_VALUE_LENGTH),
      source: "blog",
    });
  });
});
