import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import { InstanceStatus } from "./instance-status.ts";

const decodeStatus = Schema.decodeUnknownSync(InstanceStatus);

describe("InstanceStatus schema", () => {
  it("requires hosted, imageUploadsEnabled, turnstileSiteKey, socialProviders, magicLinkEnabled, publicPagesOrigin, and telemetryEnvDisabled on decode", () => {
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
      publicPagesOrigin: null,
      setUp: true,
      signUp: "open",
      socialProviders: { github: false, google: true },
      telemetryEnvDisabled: true,
      trackingCnameTarget: "pages.mailquilt.test",
      turnstileSiteKey: null,
    });

    expect({ ...decoded }).toStrictEqual({
      hosted: false,
      imageUploadsEnabled: true,
      magicLinkEnabled: true,
      publicPagesOrigin: null,
      setUp: true,
      signUp: "open",
      socialProviders: { github: false, google: true },
      telemetryEnvDisabled: true,
      trackingCnameTarget: "pages.mailquilt.test",
      turnstileSiteKey: null,
    });
  });
});
