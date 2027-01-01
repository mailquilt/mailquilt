import {
  planSupportsExtraOrganizations,
  RECENT_SIGN_IN_WINDOW_MINUTES,
} from "@repo/domain";
import type { Plan, Role } from "@repo/domain";
import { Predicate } from "effect";

const SECONDS_PER_MINUTE = 60;

const PLAN_LABELS: Record<Plan, string> = {
  agency: "Agency",
  pro: "Pro",
  scale: "Scale",
  starter: "Starter",
};

const COMMON_API_ERROR_TAGS = [
  "RecentSignInRequired",
  "OrganizationSuspended",
  "OrganizationTwoFactorRequired",
  "TrackingDomainRequired",
  "BillingAccountReadOnly",
  "OrganizationLimitReached",
  "InsufficientRole",
  "LockedRegionModificationNotAllowed",
  "CrossOrganizationCloneNotAllowed",
  "RateLimited",
  "SignInRequired",
  "TwoFactorEnrollmentRequired",
] as const;

export type CommonApiErrorTag = (typeof COMMON_API_ERROR_TAGS)[number];

export type ApiErrorHandler<T = string> = T | ((error: Error) => T);

export type ApiErrorOverrides = Readonly<
  Partial<Record<CommonApiErrorTag, ApiErrorHandler>> &
    Record<string, ApiErrorHandler | undefined>
>;

/**
 * Plain-English 10-minute recent sign-in guidance. Pass `action` (such as
 * `"Deleting a provider connection"`) to name what requires re-confirmation.
 */
export const recentSignInMessage = (action?: string) =>
  action === undefined
    ? `This action requires a sign-in within the last ${RECENT_SIGN_IN_WINDOW_MINUTES} minutes. Confirm your sign-in to continue.`
    : `${action} requires a sign-in within the last ${RECENT_SIGN_IN_WINDOW_MINUTES} minutes. Confirm your sign-in to continue.`;

/**
 * Plain-English rate limit message, naming how long to wait when the error
 * carries a positive `retryAfterSeconds`.
 */
export const rateLimitedMessage = (error: Error) => {
  if (
    Predicate.hasProperty(error, "retryAfterSeconds") &&
    Predicate.isNumber(error.retryAfterSeconds) &&
    Number.isFinite(error.retryAfterSeconds) &&
    error.retryAfterSeconds > 0
  ) {
    const seconds = Math.ceil(error.retryAfterSeconds);

    if (seconds < SECONDS_PER_MINUTE) {
      return `Too many requests. Wait ${seconds} ${seconds === 1 ? "second" : "seconds"} and try again.`;
    }

    const minutes = Math.ceil(seconds / SECONDS_PER_MINUTE);

    return `Too many requests. Wait ${minutes} ${minutes === 1 ? "minute" : "minutes"} and try again.`;
  }

  return "Too many requests. Wait a moment and try again.";
};

const defaultOrganizationLimitNextStep = (
  plan: Plan | null,
  status?: string
) => {
  if (status === "trialing" || status === "beta") {
    return "Go to Billing to choose a paid plan for more organizations.";
  }

  if (plan === null) {
    return "Go to Billing to upgrade or add extra organizations.";
  }

  if (planSupportsExtraOrganizations(plan)) {
    return "Go to Billing to add extra organizations.";
  }

  return "Go to Billing to upgrade for more organizations.";
};

/**
 * Plain-English organization-limit copy, keeping plan and limit formatting in
 * one place so callers can supply a different follow-up sentence when
 * Billing isn't reachable for the user's own billing account.
 */
export const organizationLimitReachedMessage = (
  error: Error,
  nextStep: (
    plan: Plan | null,
    status?: string
  ) => string = defaultOrganizationLimitNextStep
) => {
  if (
    Predicate.hasProperty(error, "plan") &&
    (error.plan === "starter" ||
      error.plan === "pro" ||
      error.plan === "scale" ||
      error.plan === "agency") &&
    Predicate.hasProperty(error, "limit") &&
    Predicate.isNumber(error.limit) &&
    Number.isInteger(error.limit) &&
    error.limit > 0
  ) {
    const orgNoun = error.limit === 1 ? "organization" : "organizations";
    const limitLabel = error.limit.toLocaleString("en");

    if (Predicate.hasProperty(error, "status")) {
      if (error.status === "trialing") {
        return `Your free trial limit of ${limitLabel} ${orgNoun} has been reached. ${nextStep(error.plan, "trialing")}`;
      }

      if (error.status === "beta") {
        return `Your beta account limit of ${limitLabel} ${orgNoun} has been reached. ${nextStep(error.plan, "beta")}`;
      }
    }

    return `Your ${PLAN_LABELS[error.plan]} plan limit of ${limitLabel} ${orgNoun} has been reached. ${nextStep(error.plan)}`;
  }

  return `You’ve reached your plan’s organization limit. ${nextStep(null)}`;
};

const ROLE_REQUIREMENT_LABELS: Record<Role, string> = {
  admin: "an organization owner or admin",
  member: "an organization member",
  owner: "an organization owner",
};

const insufficientRoleMessage = (error: Error) => {
  if (
    Predicate.hasProperty(error, "required") &&
    (error.required === "owner" ||
      error.required === "admin" ||
      error.required === "member")
  ) {
    return `Only ${ROLE_REQUIREMENT_LABELS[error.required]} can perform this action.`;
  }

  return "Only an organization owner or admin can perform this action.";
};

/** Returns the trimmed `detail` string from a tagged API error, or `fallback`. */
export const detailFromError = (error: Error, fallback: string) =>
  Predicate.hasProperty(error, "detail") &&
  Predicate.isString(error.detail) &&
  error.detail.trim() !== ""
    ? error.detail.trim()
    : fallback;

interface LockedRegionErrorDetail {
  readonly detail: string;
  readonly lockedRows: readonly string[];
}

/** Extracts locked-row details from a `403 LockedRegionModificationNotAllowed` error, or `null`. */
export const readLockedRegionError = (error: Error | null | undefined) => {
  if (
    error === null ||
    error === undefined ||
    !Predicate.isTagged(error, "LockedRegionModificationNotAllowed")
  ) {
    return null;
  }

  const lockedRows =
    Predicate.hasProperty(error, "lockedRows") &&
    Array.isArray(error.lockedRows)
      ? error.lockedRows.filter((item): item is string =>
          Predicate.isString(item)
        )
      : [];

  return {
    detail: detailFromError(
      error,
      "Locked brand regions can only be edited by an organization admin."
    ),
    lockedRows,
  } satisfies LockedRegionErrorDetail;
};

const DEFAULT_API_ERROR_MESSAGES: Record<
  CommonApiErrorTag,
  ApiErrorHandler<string>
> = {
  BillingAccountReadOnly:
    "This organization is read-only. Go to Billing to pick or reactivate a plan.",
  CrossOrganizationCloneNotAllowed: (error) =>
    detailFromError(
      error,
      "This item cannot be cloned to the selected organization."
    ),
  InsufficientRole: (error) => insufficientRoleMessage(error),
  LockedRegionModificationNotAllowed: (error) =>
    detailFromError(
      error,
      "Locked brand regions can only be edited by an organization admin."
    ),
  OrganizationLimitReached: (error) => organizationLimitReachedMessage(error),
  OrganizationSuspended:
    "Sending for this organization is suspended. Contact your instance administrator before sending.",
  OrganizationTwoFactorRequired: (error) =>
    detailFromError(
      error,
      "This organization requires two-factor authentication. Set up 2FA on your account to continue."
    ),
  RateLimited: (error) => rateLimitedMessage(error),
  RecentSignInRequired: () => recentSignInMessage(),
  SignInRequired: "You’ve been signed out. Sign in again, then try again.",
  TrackingDomainRequired:
    "Verify a tracking domain in Organization settings or turn off open and click tracking, then try again.",
  TwoFactorEnrollmentRequired: (error) =>
    detailFromError(
      error,
      "Enable two-factor authentication on your own account before requiring it for everyone."
    ),
};

const resolveHandler = (handler: ApiErrorHandler, error: Error) =>
  Predicate.isFunction(handler) ? handler(error) : handler;

/**
 * Whether `error` is a tagged API error with `_tag === tag`. Keep tagged
 * error matching in this module so callers don't hand-roll `Predicate.isTagged`.
 */
export const isApiErrorTag = (error: Error | null | undefined, tag: string) =>
  Predicate.isTagged(error, tag);

/**
 * Returns a plain-English message if `error` is one of the common tagged API
 * errors, or `undefined` otherwise.
 */
export const commonApiErrorMessage = (
  error: Error,
  overrides?: Partial<Record<CommonApiErrorTag, ApiErrorHandler>>
) => {
  for (const tag of COMMON_API_ERROR_TAGS) {
    if (Predicate.isTagged(error, tag)) {
      const handler = overrides?.[tag] ?? DEFAULT_API_ERROR_MESSAGES[tag];

      return resolveHandler(handler, error);
    }
  }
};

/**
 * Maps an API or network error to a user-facing message. Checks caller
 * `overrides` by `_tag` first, then falls back to shared copy for common
 * tagged errors (`RecentSignInRequired`, `OrganizationSuspended`,
 * `TrackingDomainRequired`, `BillingAccountReadOnly`,
 * `OrganizationLimitReached`, `InsufficientRole`, `RateLimited`,
 * `SignInRequired`), and finally `fallback` for unexpected or network errors.
 */
export const matchApiError = (
  error: Error,
  options: {
    readonly fallback: ApiErrorHandler;
    readonly overrides?: ApiErrorOverrides;
  }
) => {
  const { fallback, overrides } = options;

  if (
    overrides !== undefined &&
    Predicate.hasProperty(error, "_tag") &&
    Predicate.isString(error._tag) &&
    Object.hasOwn(overrides, error._tag)
  ) {
    const handler = overrides[error._tag];

    if (handler !== undefined) {
      return resolveHandler(handler, error);
    }
  }

  const common = commonApiErrorMessage(error);

  if (common !== undefined) {
    return common;
  }

  return resolveHandler(fallback, error);
};
