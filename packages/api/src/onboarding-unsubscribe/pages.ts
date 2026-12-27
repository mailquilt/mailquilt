import { LinkButton } from "@cloudflare/kumo/components/button";
import { createElement as h, Fragment } from "react";

import { page, PostButton } from "../public-pages/shell.ts";
import type { PublicPageFooter } from "../public-pages/shell.ts";

/** Asks whether to stop hosted onboarding emails. Opening the link changes nothing. */
export const onboardingConfirmUnsubscribePage = (
  action: string,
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
        "Mailquilt Cloud will stop sending onboarding emails (welcome, setup check-ins, and trial reminders). Account security and billing notices still arrive."
      ),
      h(PostButton, {
        action,
        label: "Unsubscribe",
        variant: "primary",
      })
    ),
    footer,
    sender: "Mailquilt Cloud",
    title: "Unsubscribe from onboarding emails?",
  });

/** Shown after opting out of hosted onboarding emails. */
export const onboardingUnsubscribedPage = (footer?: PublicPageFooter) =>
  page({
    block: "empty",
    body: h(
      "p",
      null,
      "You won’t receive onboarding emails from Mailquilt Cloud. You can turn them back on anytime in Account settings. Security and billing notices still arrive."
    ),
    footer,
    sender: "Mailquilt Cloud",
    title: "You’re unsubscribed",
  });

/** Shown when the onboarding unsubscribe link is tampered, malformed, or cross-purpose. */
export const onboardingBrokenLinkPage = (footer?: PublicPageFooter) =>
  page({
    block: "empty",
    body: h(
      "p",
      null,
      "It may have been cut short when it was copied. Use the unsubscribe link from a newer onboarding email, or update your preference in Account settings."
    ),
    footer,
    title: "This unsubscribe link doesn’t work",
  });

/** Shown when an onboarding unsubscribe request exceeds the IP or token rate limit. */
export const onboardingRateLimitedPage = (footer?: PublicPageFooter) =>
  page({
    block: "empty",
    body: h("p", null, "Too many requests. Wait a moment, then try again."),
    footer,
    title: "Slow down for a moment",
  });

/** Shown if loading the confirmation page or saving the opt-out failed unexpectedly. */
export const onboardingFailedPage = (
  step: "load" | "unsubscribe",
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
            {
              className: "mq-public-action",
              href: action,
              variant: "primary",
            },
            "Try again"
          )
        : h(PostButton, { action, label: "Try again", variant: "primary" })
    ),
    footer,
    title:
      step === "load" ? "This page didn’t load" : "Unsubscribing didn’t work",
  });
