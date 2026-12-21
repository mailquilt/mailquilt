import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import { InstanceStatus } from "./instance-status.ts";

const decodeStatus = Schema.decodeUnknownSync(InstanceStatus);

describe("InstanceStatus schema", () => {
  it("requires hosted, imageUploadsEnabled, turnstileSiteKey, socialProviders, and magicLinkEnabled on decode", () => {
    expect(() =>
      decodeStatus({
        setUp: true,
        signUp: "invite-only",
      })
    ).toThrow(/./u);

    const decoded = decodeStatus({
      hosted: false,
      imageUploadsEnabled: true,
      magicLinkEnabled: true,
      setUp: true,
      signUp: "open",
      socialProviders: { github: false, google: true },
      trackingCnameTarget: "pages.mailquilt.test",
      turnstileSiteKey: null,
    });

    expect({ ...decoded }).toStrictEqual({
      hosted: false,
      imageUploadsEnabled: true,
      magicLinkEnabled: true,
      setUp: true,
      signUp: "open",
      socialProviders: { github: false, google: true },
      trackingCnameTarget: "pages.mailquilt.test",
      turnstileSiteKey: null,
    });
  });
});
