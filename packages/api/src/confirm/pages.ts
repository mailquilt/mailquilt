import { LinkButton } from "@cloudflare/kumo/components/button";
import type { ConfirmationPage, SubscriptionConfirmation } from "@repo/core";
import { createElement as h, Fragment } from "react";

import {
  Email,
  ManagePreferences,
  page,
  PostButton,
} from "../public-pages/shell.ts";

/** Asks the Contact to confirm their Subscription. Opening the link changes nothing. */
export const confirmSubscriptionPage = (
  confirmation: SubscriptionConfirmation,
  action: string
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
      h(PostButton, {
        action,
        label: "Confirm subscription",
        variant: "primary",
      })
    ),
    sender: confirmation.organizationName,
    title: `Confirm your subscription to ${confirmation.listName}?`,
  });

/** Says the Contact is subscribed to the List, and offers their preferences page. */
export const confirmedPage = (confirmation: ConfirmationPage) =>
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
    sender: confirmation.organizationName,
    title: `You’re subscribed to ${confirmation.listName}`,
  });

/** Says the Contact already unsubscribed from the List, and offers their preferences page. */
export const unsubscribedConfirmationPage = (confirmation: ConfirmationPage) =>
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
    sender: confirmation.organizationName,
    title: `You unsubscribed from ${confirmation.listName}`,
  });

/** For a confirmation link that expired, was cut short, changed, or no longer names anyone. */
export const brokenConfirmationLinkPage = () =>
  page({
    block: "empty",
    body: h(
      "p",
      null,
      "It may have expired or been cut short when it was copied. Contact the sender if you still want to join."
    ),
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
  action: string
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
    title: FAILED_TITLES[step],
  });
