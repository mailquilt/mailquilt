import { Button, LinkButton } from "@cloudflare/kumo/components/button";
import { TURNSTILE_SCRIPT_URL } from "@repo/core";
import type { PublicSignupForm } from "@repo/core";
import {
  DEFAULT_SIGNUP_CONFIRMATION_MESSAGE,
  DEFAULT_SIGNUP_SUCCESS_MESSAGE,
} from "@repo/domain";
import type { SignupFormChallenge } from "@repo/domain";
import { createElement as h, Fragment } from "react";

import { page } from "../public-pages/shell.ts";

const TURNSTILE_HEAD = `<script src="${TURNSTILE_SCRIPT_URL}" async defer></script>`;

/** Hosted signup page for a List, with Turnstile or a hidden honeypot field. */
export const signupFormPage = ({
  action,
  challenge,
  email,
  error,
  form,
}: {
  readonly action: string;
  readonly challenge: SignupFormChallenge;
  readonly email?: string | undefined;
  readonly error?: string | undefined;
  readonly form: PublicSignupForm;
}) =>
  page({
    block: "empty",
    body: h(
      Fragment,
      null,
      form.description === null ? null : h("p", null, form.description),
      h(
        "form",
        { action, method: "post" },
        h(
          "div",
          { className: "mq-signup-field" },
          h(
            "label",
            { className: "mq-signup-label", htmlFor: "signup-email" },
            "Email address"
          ),
          h("input", {
            "aria-describedby":
              error === undefined ? undefined : "signup-email-error",
            "aria-invalid": error === undefined ? undefined : true,
            autoComplete: "email",
            className:
              error === undefined
                ? "mq-signup-input"
                : "mq-signup-input mq-signup-input-error",
            defaultValue: email ?? "",
            id: "signup-email",
            name: "email",
            placeholder: "you@example.com",
            required: true,
            type: "email",
          }),
          error === undefined
            ? null
            : h(
                "p",
                {
                  className: "mq-signup-error",
                  id: "signup-email-error",
                  role: "alert",
                },
                error
              )
        ),
        challenge.kind === "turnstile"
          ? h("div", {
              className: "cf-turnstile",
              "data-sitekey": challenge.siteKey,
            })
          : h(
              "div",
              { "aria-hidden": true, className: "mq-signup-hp" },
              h(
                "label",
                null,
                "Leave this field empty",
                h("input", {
                  autoComplete: "off",
                  name: challenge.fieldName,
                  tabIndex: -1,
                  type: "text",
                })
              )
            ),
        h(
          Button,
          { className: "mq-public-action", type: "submit", variant: "primary" },
          form.buttonLabel
        )
      )
    ),
    extraHead: challenge.kind === "turnstile" ? TURNSTILE_HEAD : undefined,
    sender: form.organizationName,
    title: form.heading ?? form.listName,
  });

/**
 * Confirmation page shown after submitting a signup form. Never reveals
 * whether the email address was already subscribed, opted out, or suppressed.
 */
export const submittedSignupPage = (form: PublicSignupForm) => {
  const defaultMessage = form.doubleOptIn
    ? DEFAULT_SIGNUP_CONFIRMATION_MESSAGE
    : DEFAULT_SIGNUP_SUCCESS_MESSAGE;

  return page({
    block: "full",
    body: h("p", null, form.successMessage ?? defaultMessage),
    sender: form.organizationName,
    tabTitle: "Submitted —",
    title: form.doubleOptIn ? "Check your email" : "You’re subscribed",
  });
};

/** Shown when a signup slug doesn't exist or its signup form is unpublished. */
export const notFoundSignupPage = () =>
  page({
    block: "empty",
    body: h("p", null, "This signup page isn’t available."),
    title: "Signup page not found",
  });

/** Shown when an IP exceeds the 10-per-minute signup form submission rate limit. */
export const rateLimitedSignupPage = () =>
  page({
    block: "empty",
    body: h("p", null, "Too many attempts. Please try again in a moment."),
    title: "Slow down a little",
  });

/** Shown when an unexpected server error occurs while loading or submitting. */
export const failedSignupPage = (action: string) =>
  page({
    body: h(
      Fragment,
      null,
      h("p", null, "Nothing changed. Try again in a moment."),
      h(
        LinkButton,
        { className: "mq-public-action", href: action, variant: "primary" },
        "Try again"
      )
    ),
    title: "This page didn’t load",
  });
