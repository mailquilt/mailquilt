import { PlanVolumeLimitReached } from "@repo/domain";
import { Predicate } from "effect";

import { matchApiError } from "../api-errors.ts";
import { formatCount } from "../audience/format.ts";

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

/** Maps a `PlanVolumeLimitReached` error to clear, non-punitive plain-English copy. */
export const planVolumeLimitMessage = (error: PlanVolumeLimitReached) => {
  if (error.sentCount === null || error.allowance === null) {
    return "Your monthly send cap has been reached. New campaigns are paused with no overage charges; ask the billing account owner to upgrade the plan or add capacity in Billing to send immediately.";
  }

  const sent = formatCount(error.sentCount);
  const allowance = formatCount(error.allowance);

  if (error.scope === "organization") {
    if (error.limit !== null && error.limit === error.allowance) {
      return `This organization has reached its monthly hard send cap (${sent} of ${allowance} emails sent). New campaigns, automations, and transactional sends for this organization are paused until the billing account owner adjusts the cap in Billing or the next billing period begins.`;
    }

    return `This organization has reached its monthly send cap (${sent} of ${allowance} emails sent). New campaigns are paused until the next billing period; transactional emails and active automations keep your 10% soft buffer.`;
  }

  return `Your monthly send cap has been reached (${sent} of ${allowance} emails sent). New campaigns are paused with no overage charges; upgrade your plan or add capacity in Billing to send immediately.`;
};

/** Maps billing checkout, portal, verification, and plan-update errors to plain-English copy. */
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
        "Only the billing account owner can manage the plan or billing.",
      PlanVolumeLimitReached: (err) =>
        err instanceof PlanVolumeLimitReached
          ? planVolumeLimitMessage(err)
          : "Your monthly send cap has been reached. Review Billing to upgrade or add capacity.",
      TrialExtensionNotEligible: (err) =>
        detailOf(err) ??
        "This trial isn’t eligible for an extension. Choose a plan in Billing to continue sending.",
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
