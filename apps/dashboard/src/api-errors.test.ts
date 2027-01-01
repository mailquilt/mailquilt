import { MailquiltApi } from "@repo/contract";
import {
  BillingAccountReadOnly,
  DatabaseUnreachable,
  InsufficientRole,
  ListNotFound,
  OrganizationIdSchema,
  OrganizationLimitReached,
  OrganizationSuspended,
  OrganizationTwoFactorRequired,
  PlanVolumeLimitReached,
  RateLimited,
  RecentSignInRequired,
  SignInRequired,
  TrackingDomainRequired,
  TwoFactorEnrollmentRequired,
} from "@repo/domain";
import { Predicate } from "effect";
import type { Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  commonApiErrorMessage,
  isApiErrorTag,
  matchApiError,
  rateLimitedMessage,
  recentSignInMessage,
} from "./api-errors.ts";
import {
  failedWithoutRealData,
  isTerminalClientError,
  retryUnlessSignedOut,
} from "./api.ts";
import {
  billingActionErrorMessage,
  planVolumeLimitMessage,
} from "./billing/billing-errors.ts";

const extractTag = (
  annotations: Schema.Annotations.Annotations | undefined
) => {
  const sentinels = annotations?.["~sentinels"];

  if (Array.isArray(sentinels)) {
    const match = sentinels.find(
      (entry): entry is { key: string; literal: string } =>
        Predicate.isObject(entry) &&
        Predicate.hasProperty(entry, "key") &&
        entry.key === "_tag" &&
        Predicate.hasProperty(entry, "literal") &&
        Predicate.isString(entry.literal)
    );

    if (match) {
      return match.literal;
    }
  }

  return Predicate.isString(annotations?.identifier)
    ? annotations.identifier
    : undefined;
};

const extractStatus = (
  annotations: Schema.Annotations.Annotations | undefined,
  contextAnnotations: Schema.Annotations.Annotations | undefined
) => {
  if (Predicate.isNumber(annotations?.httpApiStatus)) {
    return annotations.httpApiStatus;
  }

  if (Predicate.isNumber(contextAnnotations?.httpApiStatus)) {
    return contextAnnotations.httpApiStatus;
  }

  return 500;
};

const collectContractErrorStatuses = () => {
  const errorsByTag = new Map<string, number>();

  for (const group of Object.values(MailquiltApi.groups)) {
    for (const endpoint of Object.values(group.endpoints)) {
      for (const schema of endpoint.error) {
        const tag = extractTag(schema.ast.annotations);

        if (tag !== undefined && !errorsByTag.has(tag)) {
          errorsByTag.set(
            tag,
            extractStatus(
              schema.ast.annotations,
              schema.ast.context?.annotations
            )
          );
        }
      }
    }
  }

  return [...errorsByTag.entries()];
};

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
      matchApiError(new SignInRequired({}), { fallback: FALLBACK })
    ).toContain("signed out");
  });

  it("preserves server detail for TwoFactorEnrollmentRequired and OrganizationTwoFactorRequired and falls back when detail is empty", () => {
    const orgId = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

    expect({
      enrollmentBlank: matchApiError(
        new TwoFactorEnrollmentRequired({ detail: "   " }),
        { fallback: FALLBACK }
      ),
      enrollmentServerDetail: matchApiError(
        new TwoFactorEnrollmentRequired({
          detail:
            "At least one organization owner must enable two-factor authentication before requiring it for everyone.",
        }),
        { fallback: FALLBACK }
      ),
      orgBlank: matchApiError(
        new OrganizationTwoFactorRequired({
          detail: "",
          organizationId: orgId,
        }),
        { fallback: FALLBACK }
      ),
      orgServerDetail: matchApiError(
        new OrganizationTwoFactorRequired({
          detail:
            "This billing account includes an organization that requires two-factor authentication. Set up 2FA on your account to continue.",
          organizationId: orgId,
          organizationName: "Bolt Weekly",
        }),
        { fallback: FALLBACK }
      ),
    }).toStrictEqual({
      enrollmentBlank:
        "Enable two-factor authentication on your own account before requiring it for everyone.",
      enrollmentServerDetail:
        "At least one organization owner must enable two-factor authentication before requiring it for everyone.",
      orgBlank:
        "This organization requires two-factor authentication. Set up 2FA on your account to continue.",
      orgServerDetail:
        "This billing account includes an organization that requires two-factor authentication. Set up 2FA on your account to continue.",
    });
  });

  it.each([
    {
      error: new InsufficientRole({ required: "admin" }),
      expected: "Only an organization owner or admin can perform this action.",
    },
    {
      error: new InsufficientRole({ required: "owner" }),
      expected: "Only an organization owner can perform this action.",
    },
    {
      error: new InsufficientRole({ required: "member" }),
      expected: "Only an organization member can perform this action.",
    },
    {
      error: Object.assign(new Error("forbidden"), {
        _tag: "InsufficientRole",
      }),
      expected: "Only an organization owner or admin can perform this action.",
    },
  ])("formats InsufficientRole as $expected", ({ error, expected }) => {
    expect(matchApiError(error, { fallback: FALLBACK })).toBe(expected);
  });

  it("maps BillingAccountReadOnly to actionable Billing copy without falling back", () => {
    const readOnly = matchApiError(new BillingAccountReadOnly({}), {
      fallback: FALLBACK,
    });

    expect(readOnly).not.toBe(FALLBACK);
    expect(readOnly).toContain("read-only");
    expect(readOnly).toContain("Go to Billing");
  });

  it("maps PlanVolumeLimitReached with redacted null counts without formatting nulls or leaking quota numbers", () => {
    const message = planVolumeLimitMessage(
      new PlanVolumeLimitReached({
        allowance: null,
        limit: null,
        plan: "agency",
        scope: "account",
        sentCount: null,
      })
    );

    expect(message).toBe(
      "Your monthly send cap has been reached. New campaigns are paused with no overage charges; ask the billing account owner to upgrade the plan or add capacity in Billing to send immediately."
    );
    expect(
      billingActionErrorMessage(
        new InsufficientRole({ required: "owner" }),
        FALLBACK
      )
    ).toBe("Only the billing account owner can manage the plan or billing.");
  });

  it.each([
    {
      error: new OrganizationLimitReached({
        limit: 1,
        plan: "starter",
        status: "active",
      }),
      expected:
        "Your Starter plan limit of 1 organization has been reached. Go to Billing to upgrade for more organizations.",
    },
    {
      error: new OrganizationLimitReached({
        limit: 2,
        plan: "pro",
        status: "active",
      }),
      expected:
        "Your Pro plan limit of 2 organizations has been reached. Go to Billing to add extra organizations.",
    },
    {
      error: new OrganizationLimitReached({
        limit: 2,
        plan: "pro",
        status: "trialing",
      }),
      expected:
        "Your free trial limit of 2 organizations has been reached. Go to Billing to choose a paid plan for more organizations.",
    },
    {
      error: new OrganizationLimitReached({
        limit: 2,
        plan: "pro",
        status: "beta",
      }),
      expected:
        "Your beta account limit of 2 organizations has been reached. Go to Billing to choose a paid plan for more organizations.",
    },
    {
      error: new OrganizationLimitReached({
        limit: 3,
        plan: "scale",
        status: "active",
      }),
      expected:
        "Your Scale plan limit of 3 organizations has been reached. Go to Billing to add extra organizations.",
    },
    {
      error: new OrganizationLimitReached({
        limit: 5,
        plan: "agency",
        status: "active",
      }),
      expected:
        "Your Agency plan limit of 5 organizations has been reached. Go to Billing to add extra organizations.",
    },
    {
      error: Object.assign(new Error("limit"), {
        _tag: "OrganizationLimitReached",
      }),
      expected:
        "You’ve reached your plan’s organization limit. Go to Billing to upgrade or add extra organizations.",
    },
  ])(
    "maps OrganizationLimitReached as $expected without falling back",
    ({ error, expected }) => {
      const message = matchApiError(error, { fallback: FALLBACK });

      expect(message).not.toBe(FALLBACK);
      expect(message).toBe(expected);
    }
  );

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
      "Deleting a provider connection requires a sign-in within the last 10 minutes. Confirm your sign-in to continue."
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

  it("skips automatic retries on terminal 4xx errors while retrying transient 5xx and network failures", () => {
    const terminalErrors: readonly Error[] = [
      new SignInRequired({}),
      new InsufficientRole({ required: "admin" }),
      new ListNotFound({}),
      new RateLimited({ retryAfterSeconds: 30 }),
      Object.assign(new Error("Bad Request"), { status: 400 }),
      Object.assign(new Error("Not Found"), { response: { status: 404 } }),
      Object.assign(new Error("Unprocessable"), {
        reason: { response: { status: 422 } },
      }),
    ];

    for (const error of terminalErrors) {
      expect(isTerminalClientError(error)).toBeTruthy();
      expect(retryUnlessSignedOut(0, error)).toBeFalsy();
    }

    const transientErrors: readonly Error[] = [
      new Error("Failed to fetch"),
      new DatabaseUnreachable({}),
      Object.assign(new Error("Server Error"), { response: { status: 503 } }),
      Object.assign(new Error("Request Timeout"), { status: 408 }),
    ];

    for (const error of transientErrors) {
      expect(isTerminalClientError(error)).toBeFalsy();
      expect(retryUnlessSignedOut(0, error)).toBeTruthy();
      expect(retryUnlessSignedOut(2, error)).toBeTruthy();
      expect(retryUnlessSignedOut(3, error)).toBeFalsy();
    }
  });

  it("matches every 4xx contract error in TERMINAL_CLIENT_ERROR_TAGS and excludes every 5xx contract error", () => {
    const entries = collectContractErrorStatuses();

    const clientTags = entries.filter(
      ([, status]) => status >= 400 && status < 500 && status !== 408
    );

    const serverTags = entries.filter(([, status]) => status >= 500);

    expect(clientTags.length).toBeGreaterThan(0);
    expect(serverTags.length).toBeGreaterThan(0);

    for (const [tag] of clientTags) {
      const tagged = Object.assign(new Error(tag), { _tag: tag });

      expect(isApiErrorTag(tagged, tag)).toBeTruthy();
      expect(
        isTerminalClientError(tagged),
        `${tag} must be terminal`
      ).toBeTruthy();
      expect(
        retryUnlessSignedOut(0, tagged),
        `${tag} must not be retried`
      ).toBeFalsy();
    }

    for (const [tag] of serverTags) {
      const tagged = Object.assign(new Error(tag), { _tag: tag });

      expect(
        isTerminalClientError(tagged),
        `${tag} must be retryable`
      ).toBeFalsy();
      expect(
        retryUnlessSignedOut(0, tagged),
        `${tag} must be retried`
      ).toBeTruthy();
    }
  });

  it.each([
    {
      expected: false,
      label: "initial load before any failure",
      query: {
        data: undefined,
        errorUpdatedAt: 0,
        isError: false,
        isPlaceholderData: false,
      },
    },
    {
      expected: false,
      label: "first fetch for a new keepPreviousData page",
      query: {
        data: { items: ["page-1"] },
        errorUpdatedAt: 0,
        isError: false,
        isPlaceholderData: true,
      },
    },
    {
      expected: true,
      label: "errored with no data",
      query: {
        data: undefined,
        errorUpdatedAt: 100,
        isError: true,
        isPlaceholderData: false,
      },
    },
    {
      expected: true,
      label: "errored while holding placeholder data",
      query: {
        data: { items: ["page-1"] },
        errorUpdatedAt: 100,
        isError: true,
        isPlaceholderData: true,
      },
    },
    {
      expected: true,
      label: "retrying after failure with no data",
      query: {
        data: undefined,
        errorUpdatedAt: 100,
        isError: false,
        isPlaceholderData: false,
      },
    },
    {
      expected: true,
      label:
        "retrying after failure while keepPreviousData restores stale rows",
      query: {
        data: { items: ["page-1"] },
        errorUpdatedAt: 100,
        isError: false,
        isPlaceholderData: true,
      },
    },
    {
      expected: false,
      label: "background refetch error while real data is loaded",
      query: {
        data: { items: ["page-2"] },
        errorUpdatedAt: 100,
        isError: true,
        isPlaceholderData: false,
      },
    },
    {
      expected: false,
      label: "recovered with real data after an earlier error",
      query: {
        data: { items: ["page-2"] },
        errorUpdatedAt: 100,
        isError: false,
        isPlaceholderData: false,
      },
    },
  ])("classifies failedWithoutRealData for $label", ({ expected, query }) => {
    expect(failedWithoutRealData(query)).toBe(expected);
  });
});
