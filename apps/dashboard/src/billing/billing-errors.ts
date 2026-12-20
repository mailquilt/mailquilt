import { Predicate } from "effect";

import { matchApiError } from "../api-errors.ts";

const detailOf = (error: Error) => {
  if (
    Predicate.hasProperty(error, "detail") &&
    Predicate.isString(error.detail) &&
    error.detail.trim() !== ""
  ) {
    return error.detail.trim();
  }

  return null;
};

/** Maps billing checkout, portal, and plan-update errors to plain-English copy. */
export const billingActionErrorMessage = (error: Error, fallback: string) =>
  matchApiError(error, {
    fallback,
    overrides: {
      BillingNotConfigured:
        "Hosted billing isn’t configured on this install yet. Contact your Mailquilt administrator.",
      BillingPlanChangeNotAllowed: (err) =>
        detailOf(err) ??
        "That plan change isn’t allowed for this billing account right now.",
      BillingProviderUnavailable:
        "Mailquilt couldn’t reach the billing provider. Wait a moment, then try again.",
      HighVolumeVerificationRequired:
        "Adding capacity past 10M emails/month requires one-time high-volume account verification by the Mailquilt team.",
      InsufficientRole:
        "Only an organization owner can manage the plan or billing.",
    },
  });

/** Maps instance-admin billing account mutation errors to plain-English copy. */
export const instanceBillingErrorMessage = (error: Error, fallback: string) =>
  matchApiError(error, {
    fallback,
    overrides: {
      BillingAccountNotFound:
        "That billing account no longer exists. Refresh to see the current list.",
      InstanceAdminRequired:
        "Only the instance administrator can manage billing accounts.",
    },
  });
