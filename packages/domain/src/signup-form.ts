import { Schema } from "effect";

import { ListIdSchema } from "./ids.ts";

const MIN_SLUG_LENGTH = 3;
const MAX_SLUG_LENGTH = 64;
const MAX_HEADING_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 500;
const MAX_BUTTON_LABEL_LENGTH = 80;
const MAX_SUCCESS_MESSAGE_LENGTH = 500;

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u;

/** Default submit button label on a List's hosted signup page and embeddable form. */
export const DEFAULT_SIGNUP_BUTTON_LABEL = "Subscribe";

/** Default confirmation text after submitting a single opt-in signup form. */
export const DEFAULT_SIGNUP_SUCCESS_MESSAGE = "You’re subscribed.";

/** Default confirmation text after submitting a double opt-in signup form. */
export const DEFAULT_SIGNUP_CONFIRMATION_MESSAGE =
  "Check your email to confirm your subscription.";

/**
 * URL slug of a List's public signup page (`/subscribe/:slug`). Lowercase
 * ASCII letters, digits and hyphens, 3 to 64 characters.
 */
export const SignupFormSlug = Schema.Trim.check(
  Schema.isMinLength(MIN_SLUG_LENGTH, {
    message: `Use at least ${MIN_SLUG_LENGTH} characters.`,
  }),
  Schema.isMaxLength(MAX_SLUG_LENGTH, {
    message: `Use at most ${MAX_SLUG_LENGTH} characters.`,
  }),
  Schema.isPattern(SLUG_PATTERN, {
    message:
      "Use lowercase letters, numbers and hyphens, starting and ending with a letter or number.",
  })
);

/** Optional custom heading shown on a List's hosted signup page. */
export const SignupFormHeading = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a heading." }),
  Schema.isMaxLength(MAX_HEADING_LENGTH, {
    message: `Use at most ${MAX_HEADING_LENGTH} characters.`,
  })
);

/** Optional short description shown below the heading on a hosted signup page. */
export const SignupFormDescription = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a description." }),
  Schema.isMaxLength(MAX_DESCRIPTION_LENGTH, {
    message: `Use at most ${MAX_DESCRIPTION_LENGTH} characters.`,
  })
);

/** Label on the signup form's submit button. */
export const SignupFormButtonLabel = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a button label." }),
  Schema.isMaxLength(MAX_BUTTON_LABEL_LENGTH, {
    message: `Use at most ${MAX_BUTTON_LABEL_LENGTH} characters.`,
  })
);

/** Optional custom message shown after a visitor submits the signup form. */
export const SignupFormSuccessMessage = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a confirmation message." }),
  Schema.isMaxLength(MAX_SUCCESS_MESSAGE_LENGTH, {
    message: `Use at most ${MAX_SUCCESS_MESSAGE_LENGTH} characters.`,
  })
);

/** Which bot-protection mode is active on the install's signup forms. */
export const CaptchaModeSchema = Schema.Literals(["turnstile", "honeypot"]);

export type CaptchaMode = typeof CaptchaModeSchema.Type;

/**
 * A List's hosted signup page and embeddable form settings, with the public
 * URL and ready-to-paste embed snippet when a slug is set.
 */
export class SignupForm extends Schema.Class<SignupForm>("SignupForm")({
  listId: ListIdSchema,
  enabled: Schema.Boolean,
  slug: Schema.NullOr(SignupFormSlug),
  heading: Schema.NullOr(SignupFormHeading),
  description: Schema.NullOr(SignupFormDescription),
  buttonLabel: SignupFormButtonLabel,
  successMessage: Schema.NullOr(SignupFormSuccessMessage),
  hostedUrl: Schema.NullOr(Schema.String),
  embedHtml: Schema.NullOr(Schema.String),
  captchaMode: CaptchaModeSchema,
}) {}

/**
 * Settings a member saves for a List's hosted signup page and embeddable form.
 * Omitted optional fields keep their saved values.
 */
export const SignupFormInput = Schema.Struct({
  enabled: Schema.Boolean,
  slug: Schema.NullOr(SignupFormSlug),
  heading: Schema.optionalKey(Schema.NullOr(SignupFormHeading)),
  description: Schema.optionalKey(Schema.NullOr(SignupFormDescription)),
  buttonLabel: Schema.optionalKey(SignupFormButtonLabel),
  successMessage: Schema.optionalKey(Schema.NullOr(SignupFormSuccessMessage)),
});

/** Bot-protection challenge rendered inside a signup form. */
export type SignupFormChallenge =
  | { readonly kind: "turnstile"; readonly siteKey: string }
  | { readonly kind: "honeypot"; readonly fieldName: string };

/** Inputs for rendering a List's embeddable HTML form snippet. */
export interface SignupFormEmbedContent {
  readonly actionUrl: string;
  readonly buttonLabel: string;
  readonly challenge: SignupFormChallenge;
}

const HTML_ESCAPES = new Map([
  ['"', "&quot;"],
  ["&", "&amp;"],
  ["'", "&#39;"],
  ["<", "&lt;"],
  [">", "&gt;"],
]);

const HTML_SPECIAL = /["&'<>]/gu;

const escapeHtml = (text: string) =>
  text.replaceAll(
    HTML_SPECIAL,
    (character) => HTML_ESCAPES.get(character) ?? character
  );

/**
 * Renders a self-contained HTML `<form>` snippet a member can embed on any
 * site. Every value is HTML-escaped. Includes the Cloudflare Turnstile script
 * and widget when Turnstile is configured, or a visually hidden honeypot input
 * otherwise.
 */
export const signupFormEmbedHtml = (content: SignupFormEmbedContent) => {
  const escapedAction = escapeHtml(content.actionUrl);
  const escapedButton = escapeHtml(content.buttonLabel);

  const challengeHtml =
    content.challenge.kind === "turnstile"
      ? [
          '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>',
          `<div class="cf-turnstile" data-sitekey="${escapeHtml(content.challenge.siteKey)}"></div>`,
        ].join("\n  ")
      : `<div style="position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden" aria-hidden="true"><label>Leave this field empty<input type="text" name="${escapeHtml(content.challenge.fieldName)}" tabindex="-1" autocomplete="off"></label></div>`;

  return [
    `<form action="${escapedAction}" method="post">`,
    '  <label for="mailquilt-email">Email address</label>',
    '  <input id="mailquilt-email" type="email" name="email" autocomplete="email" required placeholder="you@example.com">',
    `  ${challengeHtml}`,
    `  <button type="submit">${escapedButton}</button>`,
    "</form>",
  ].join("\n");
};
