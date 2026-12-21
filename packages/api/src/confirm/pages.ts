import { LinkButton } from "@cloudflare/kumo/components/button";
import { CONFIRMATION_TOKEN_LIFETIME_DAYS } from "@repo/core";
import type { ConfirmationPage, SubscriptionConfirmation } from "@repo/core";
import { createElement as h, Fragment } from "react";

import {
  Email,
  ManagePreferences,
  page,
  PostButton,
} from "../public-pages/shell.ts";
import type { PublicPageFooter } from "../public-pages/shell.ts";

/** Asks the Contact to confirm their Subscription. Opening the link changes nothing. */
export const confirmSubscriptionPage = (
  confirmation: SubscriptionConfirmation,
  action: string,
  footer?: PublicPageFooter
) =>
  page({
    block: "empty",
    body: h(
      Fragment,
      null,
      h(
        "p",
        null,
        `${confirmation.organizationName} will send ${confirmation.listName} to `,
        h(Email, { address: confirmation.email }),
        "."
      ),
      confirmation.optedOut
        ? h(
            "p",
            null,
            `You previously stopped all marketing email from ${confirmation.organizationName}. Confirming resumes ${confirmation.listName} only; other lists stay off.`
          )
        : null,
      h(PostButton, {
        action,
        label: "Confirm subscription",
        variant: "primary",
      })
    ),
    footer,
    sender: confirmation.organizationName,
    title: `Confirm your subscription to ${confirmation.listName}?`,
  });

/** Says the Contact is subscribed to the List, and offers their preferences page. */
export const confirmedPage = (
  confirmation: ConfirmationPage,
  footer?: PublicPageFooter
) =>
  page({
    block: "full",
    body: h(
      Fragment,
      null,
      h(
        "p",
        null,
        `${confirmation.organizationName} will send ${confirmation.listName} to `,
        h(Email, { address: confirmation.email }),
        "."
      ),
      h(ManagePreferences, { href: confirmation.preferencesPath })
    ),
    footer,
    sender: confirmation.organizationName,
    title: `You’re subscribed to ${confirmation.listName}`,
  });

/** Says the Contact already unsubscribed from the List, and offers their preferences page. */
export const unsubscribedConfirmationPage = (
  confirmation: ConfirmationPage,
  footer?: PublicPageFooter
) =>
  page({
    block: "empty",
    body: h(
      Fragment,
      null,
      h(
        "p",
        null,
        `${confirmation.organizationName} won’t send ${confirmation.listName} to `,
        h(Email, { address: confirmation.email }),
        ". You can subscribe again in your preferences."
      ),
      h(ManagePreferences, { href: confirmation.preferencesPath })
    ),
    footer,
    sender: confirmation.organizationName,
    title: `You unsubscribed from ${confirmation.listName}`,
  });

/** For a confirmation link that expired, was cut short, changed, or no longer names anyone. */
export const brokenConfirmationLinkPage = (footer?: PublicPageFooter) =>
  page({
    block: "empty",
    body: h(
      "p",
      null,
      `Confirmation links expire after ${CONFIRMATION_TOKEN_LIFETIME_DAYS} days, and this one may have expired or been cut short when it was copied. Sign up again or contact the sender if you still want to join.`
    ),
    footer,
    title: "This confirmation link doesn’t work",
  });

/** The step a failed confirmation page offers to try again. */
export type ConfirmationStep = "load" | "confirm";

const FAILED_TITLES: Readonly<Record<ConfirmationStep, string>> = {
  confirm: "Confirming your subscription didn’t work",
  load: "This page didn’t load",
};

/** When the server failed. Nothing changed. Try again repeats the step. */
export const failedConfirmationPage = (
  step: ConfirmationStep,
  action: string,
  footer?: PublicPageFooter
) =>
  page({
    body: h(
      Fragment,
      null,
      h("p", null, "Nothing changed. Try again in a moment."),
      step === "load"
        ? h(
            LinkButton,
            { className: "mq-public-action", href: action, variant: "primary" },
            "Try again"
          )
        : h(PostButton, { action, label: "Try again", variant: "primary" })
    ),
    footer,
    title: FAILED_TITLES[step],
  });
