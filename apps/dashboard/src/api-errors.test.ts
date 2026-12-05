import {
  InsufficientRole,
  OrganizationSuspended,
  RateLimited,
  RecentSignInRequired,
  SignInRequired,
  TrackingDomainRequired,
} from "@repo/domain";
import { describe, expect, it } from "vitest";

import {
  commonApiErrorMessage,
  matchApiError,
  rateLimitedMessage,
  recentSignInMessage,
} from "./api-errors.ts";

const FALLBACK = "Check your connection, then try again.";

describe("api error mapping", () => {
  it("provides plain-English default copy for each common tagged API error", () => {
    expect(
      matchApiError(new RecentSignInRequired({}), { fallback: FALLBACK })
    ).toContain("last 10 minutes");

    expect(
      matchApiError(new OrganizationSuspended({}), { fallback: FALLBACK })
    ).toContain("suspended");

    expect(
      matchApiError(new TrackingDomainRequired({}), { fallback: FALLBACK })
    ).toContain("tracking domain");

    expect(
      matchApiError(new InsufficientRole({ required: "admin" }), {
        fallback: FALLBACK,
      })
    ).toContain("owner or admin");

    expect(
      matchApiError(new SignInRequired({}), { fallback: FALLBACK })
    ).toContain("signed out");
  });

  it.each([
    {
      error: new RateLimited({ retryAfterSeconds: 1 }),
      expected: "Too many requests. Wait 1 second and try again.",
    },
    {
      error: new RateLimited({ retryAfterSeconds: 45 }),
      expected: "Too many requests. Wait 45 seconds and try again.",
    },
    {
      error: new RateLimited({ retryAfterSeconds: 60 }),
      expected: "Too many requests. Wait 1 minute and try again.",
    },
    {
      error: new RateLimited({ retryAfterSeconds: 125 }),
      expected: "Too many requests. Wait 3 minutes and try again.",
    },
    {
      error: new RateLimited({ retryAfterSeconds: 0 }),
      expected: "Too many requests. Wait a moment and try again.",
    },
    {
      error: new Error("unknown"),
      expected: "Too many requests. Wait a moment and try again.",
    },
  ])("formats RateLimited as $expected", ({ error, expected }) => {
    expect(rateLimitedMessage(error)).toBe(expected);
  });

  it("applies tag overrides before common defaults and falls back on unknown errors", () => {
    expect(
      matchApiError(new RecentSignInRequired({}), {
        fallback: FALLBACK,
        overrides: {
          RecentSignInRequired: recentSignInMessage(
            "Deleting a provider connection"
          ),
        },
      })
    ).toBe(
      "Deleting a provider connection requires a sign-in within the last 10 minutes. Sign out and sign back in, then try again."
    );

    const customTagged = Object.assign(new Error("missing"), {
      _tag: "ProviderConnectionNotFound",
    });

    expect(
      matchApiError(customTagged, {
        fallback: FALLBACK,
        overrides: {
          ProviderConnectionNotFound: "This connection no longer exists.",
        },
      })
    ).toBe("This connection no longer exists.");

    expect(matchApiError(new Error("network"), { fallback: FALLBACK })).toBe(
      FALLBACK
    );
    expect(commonApiErrorMessage(new Error("network"))).toBeUndefined();
  });
});
