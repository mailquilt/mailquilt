import { Button, LinkButton } from "@cloudflare/kumo/components/button";
import {
  CONFIRMATION_TOKEN_LIFETIME_DAYS,
  TURNSTILE_SCRIPT_URL,
} from "@repo/core";
import type { PublicSignupForm } from "@repo/core";
import {
  DEFAULT_SIGNUP_CONFIRMATION_MESSAGE,
  DEFAULT_SIGNUP_SUCCESS_MESSAGE,
} from "@repo/domain";
import type { EmailTypoSuggestion, SignupFormChallenge } from "@repo/domain";
import { createElement as h, Fragment } from "react";

import { page } from "../public-pages/shell.ts";
import type { PublicPageFooter } from "../public-pages/shell.ts";
import { SIGNUP_TYPO_SCRIPT_PATH } from "./typo-script.ts";

const TURNSTILE_HEAD = `<script src="${TURNSTILE_SCRIPT_URL}" async defer></script>`;

const SIGNUP_TYPO_HEAD = `<script src="${SIGNUP_TYPO_SCRIPT_PATH}" defer></script>`;

/** Hosted signup page for a List, with Turnstile or a hidden honeypot field. */
export const signupFormPage = ({
  action,
  challenge,
  email,
  error,
  footer,
  form,
  formError,
  typoSuggestion,
}: {
  readonly action: string;
  readonly challenge: SignupFormChallenge;
  readonly email?: string | undefined;
  readonly error?: string | undefined;
  readonly footer?: PublicPageFooter | undefined;
  readonly form: PublicSignupForm;
  readonly formError?: string | undefined;
  readonly typoSuggestion?: EmailTypoSuggestion | undefined;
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
          h("input", {
            defaultValue: "",
            id: "signup-keep-email",
            name: "keep_email",
            type: "hidden",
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
        formError === undefined
          ? null
          : h(
              "p",
              {
                className: "mq-signup-error",
                id: "signup-form-error",
                role: "alert",
              },
              formError
            ),
        h(
          Button,
          { className: "mq-public-action", type: "submit", variant: "primary" },
          form.buttonLabel
        ),
        h(
          "div",
          {
            "aria-live": "polite",
            className: "mq-signup-typo-slot",
            id: "signup-typo-slot",
          },
          typoSuggestion === undefined
            ? null
            : h(
                "div",
                {
                  className: "mq-signup-typo",
                  "data-domain": typoSuggestion.suggestedDomain,
                  "data-suggested": typoSuggestion.suggested,
                  role: "status",
                },
                h("input", {
                  defaultValue: typoSuggestion.suggested,
                  name: "suggested_email",
                  type: "hidden",
                }),
                h(
                  "span",
                  { className: "mq-signup-typo-text" },
                  "Did you mean ",
                  h("strong", null, typoSuggestion.suggested),
                  "?"
                ),
                h(
                  "div",
                  { className: "mq-signup-typo-actions" },
                  h(
                    "button",
                    {
                      className: "mq-signup-typo-btn mq-signup-typo-use",
                      "data-typo-use": "1",
                      name: "email_action",
                      type: "submit",
                      value: "use_suggested",
                    },
                    `Use ${typoSuggestion.suggestedDomain}`
                  ),
                  h(
                    "button",
                    {
                      className: "mq-signup-typo-btn mq-signup-typo-keep",
                      "data-typo-keep": "1",
                      name: "email_action",
                      type: "submit",
                      value: "keep",
                    },
                    "Keep"
                  )
                )
              )
        )
      )
    ),
    extraHead:
      challenge.kind === "turnstile"
        ? `${TURNSTILE_HEAD}${SIGNUP_TYPO_HEAD}`
        : SIGNUP_TYPO_HEAD,
    footer,
    sender: form.organizationName,
    title: form.heading ?? form.listName,
  });

/**
 * Confirmation page shown after submitting a signup form. Never reveals
 * whether the email address was already subscribed, opted out, or suppressed.
 */
export const submittedSignupPage = (
  form: PublicSignupForm,
  footer?: PublicPageFooter
) => {
  const defaultMessage = form.doubleOptIn
    ? DEFAULT_SIGNUP_CONFIRMATION_MESSAGE
    : DEFAULT_SIGNUP_SUCCESS_MESSAGE;

  const body = form.doubleOptIn
    ? h(
        Fragment,
        null,
        h("p", null, form.successMessage ?? defaultMessage),
        h(
          "p",
          null,
          `Don’t see the email? Check your spam or junk folder. Confirmation links expire after ${CONFIRMATION_TOKEN_LIFETIME_DAYS} days.`
        )
      )
    : h("p", null, form.successMessage ?? defaultMessage);

  return page({
    block: "full",
    body,
    footer,
    sender: form.organizationName,
    tabTitle: "Submitted —",
    title: form.doubleOptIn ? "Check your email" : "You’re subscribed",
  });
};

/** Shown when a signup slug doesn't exist or its signup form is unpublished. */
export const notFoundSignupPage = (footer?: PublicPageFooter) =>
  page({
    block: "empty",
    body: h("p", null, "This signup page isn’t available."),
    footer,
    title: "Signup page not found",
  });

/** Shown when an IP exceeds the 10-per-minute signup form submission rate limit. */
export const rateLimitedSignupPage = (footer?: PublicPageFooter) =>
  page({
    block: "empty",
    body: h("p", null, "Too many attempts. Please try again in a moment."),
    footer,
    title: "Slow down a little",
  });

/** Shown when an unexpected server error occurs while loading or submitting. */
export const failedSignupPage = (action: string, footer?: PublicPageFooter) =>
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
    footer,
    title: "This page didn’t load",
  });
