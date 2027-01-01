import { assert, describe, it } from "@effect/vitest";

import {
  parseCsvTrackingConsentValue,
  resolveEffectiveTrackingConsent,
} from "./tracking-privacy.ts";

describe(resolveEffectiveTrackingConsent, () => {
  it("resolves standard org profile to allow tracking unless explicitly false", () => {
    assert.deepStrictEqual(
      resolveEffectiveTrackingConsent({
        clickProfilingAllowed: null,
        openPixelAllowed: null,
        trackingPrivacyProfile: "standard",
      }),
      { clickAllowed: true, openAllowed: true }
    );

    assert.deepStrictEqual(
      resolveEffectiveTrackingConsent({
        clickProfilingAllowed: true,
        openPixelAllowed: false,
        trackingPrivacyProfile: "standard",
      }),
      { clickAllowed: true, openAllowed: false }
    );
  });

  it("resolves strict_default_off org profile to deny tracking unless explicitly true", () => {
    assert.deepStrictEqual(
      resolveEffectiveTrackingConsent({
        clickProfilingAllowed: null,
        openPixelAllowed: null,
        trackingPrivacyProfile: "strict_default_off",
      }),
      { clickAllowed: false, openAllowed: false }
    );

    assert.deepStrictEqual(
      resolveEffectiveTrackingConsent({
        clickProfilingAllowed: false,
        openPixelAllowed: true,
        trackingPrivacyProfile: "strict_default_off",
      }),
      { clickAllowed: false, openAllowed: true }
    );
  });
});

describe(parseCsvTrackingConsentValue, () => {
  it("parses blank, inherit, opt-in, opt-out, and invalid cells", () => {
    assert.deepStrictEqual(parseCsvTrackingConsentValue(""), {
      ok: true,
      value: undefined,
    });
    assert.deepStrictEqual(parseCsvTrackingConsentValue("   "), {
      ok: true,
      value: undefined,
    });
    assert.deepStrictEqual(parseCsvTrackingConsentValue("default"), {
      ok: true,
      value: null,
    });
    assert.deepStrictEqual(parseCsvTrackingConsentValue("inherit"), {
      ok: true,
      value: null,
    });
    assert.deepStrictEqual(parseCsvTrackingConsentValue("null"), {
      ok: true,
      value: null,
    });
    assert.deepStrictEqual(parseCsvTrackingConsentValue("YES"), {
      ok: true,
      value: true,
    });
    assert.deepStrictEqual(parseCsvTrackingConsentValue("false"), {
      ok: true,
      value: false,
    });

    const invalid = parseCsvTrackingConsentValue("maybe");
    assert.isFalse(invalid.ok);
  });
});
