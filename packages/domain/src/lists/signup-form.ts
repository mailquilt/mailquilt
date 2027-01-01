import { Effect, Option, Schema } from "effect";
import { HttpClientRequest } from "effect/http";

import { ContactFieldKey } from "../contacts/contact-field.ts";
import type { ContactFieldType } from "../contacts/contact-field.ts";
import { ListIdSchema } from "../ids.ts";
import type { ListId } from "../ids.ts";
import { escapeHtml } from "../shared/html-scan.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";

const MIN_SLUG_LENGTH = 3;
const MAX_SLUG_LENGTH = 64;
const MAX_HEADING_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 500;
const MAX_BUTTON_LABEL_LENGTH = 80;
const MAX_SUCCESS_MESSAGE_LENGTH = 500;

/** Maximum custom fields a single List signup form can collect. */
export const MAX_SIGNUP_FORM_FIELDS = 20;

/** Maximum optional additional Lists a signup form can offer as opt-in checkboxes. */
export const MAX_SIGNUP_FORM_ADDITIONAL_LISTS = 10;

/** Maximum length of an optional display label override on a signup form custom field. */
export const MAX_SIGNUP_FORM_FIELD_LABEL_LENGTH = 100;
const MAX_SIGNUP_FORM_REDIRECT_URL_LENGTH = 2048;
const MAX_SIGNUP_FORM_CONSENT_TEXT_LENGTH = 2000;

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u;
const HTTPS_SCHEME_PATTERN = /^https:\/\/[^/]/iu;
const WHITESPACE_OR_BACKSLASH = /[\s\\]/u;

const hasAsciiControlCharacter = (value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index) ?? 0;

    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }

  return false;
};

/** Default confirmation text after submitting a single opt-in signup form. */
export const DEFAULT_SIGNUP_SUCCESS_MESSAGE = "You’re subscribed.";

/** Default confirmation text after submitting a double opt-in signup form. */
export const DEFAULT_SIGNUP_CONFIRMATION_MESSAGE =
  "Check your email to confirm your subscription.";

/**
 * Validates that `raw` is a strict, safe absolute `https://` redirect URL with
 * no embedded credentials, no control characters, no whitespace, and no
 * backslashes (preventing open-redirect and parser-differential attacks).
 */
export const isValidHttpsRedirectUrl = (raw: string) => {
  if (
    raw.length === 0 ||
    raw.length > MAX_SIGNUP_FORM_REDIRECT_URL_LENGTH ||
    hasAsciiControlCharacter(raw) ||
    WHITESPACE_OR_BACKSLASH.test(raw) ||
    !HTTPS_SCHEME_PATTERN.test(raw)
  ) {
    return false;
  }

  const parsed = HttpClientRequest.toUrl(HttpClientRequest.get(raw));

  if (Option.isNone(parsed)) {
    return false;
  }

  const url = parsed.value;

  return (
    url.protocol === "https:" &&
    url.hostname.length > 0 &&
    url.username === "" &&
    url.password === ""
  );
};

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
  }),
  noNulCharacters
);

/** Optional short description shown below the heading on a hosted signup page. */
export const SignupFormDescription = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a description." }),
  Schema.isMaxLength(MAX_DESCRIPTION_LENGTH, {
    message: `Use at most ${MAX_DESCRIPTION_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Label on the signup form's submit button. */
export const SignupFormButtonLabel = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a button label." }),
  Schema.isMaxLength(MAX_BUTTON_LABEL_LENGTH, {
    message: `Use at most ${MAX_BUTTON_LABEL_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Optional custom message shown after a visitor submits the signup form. */
export const SignupFormSuccessMessage = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a confirmation message." }),
  Schema.isMaxLength(MAX_SUCCESS_MESSAGE_LENGTH, {
    message: `Use at most ${MAX_SUCCESS_MESSAGE_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Optional custom display label override for a signup form custom field. */
export const SignupFormFieldLabel = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a field label." }),
  Schema.isMaxLength(MAX_SIGNUP_FORM_FIELD_LABEL_LENGTH, {
    message: `Use at most ${MAX_SIGNUP_FORM_FIELD_LABEL_LENGTH} characters.`,
  }),
  noNulCharacters
);

const SignupFormFieldConfigSchema = Schema.Struct({
  fieldKey: ContactFieldKey,
  label: Schema.NullOr(SignupFormFieldLabel),
  required: Schema.Boolean,
});

export type SignupFormFieldConfig = typeof SignupFormFieldConfigSchema.Type;

const hasUniqueFieldKeys = (fields: readonly SignupFormFieldConfig[]) => {
  const seen = new Set<string>();

  for (const field of fields) {
    if (seen.has(field.fieldKey)) {
      return false;
    }

    seen.add(field.fieldKey);
  }

  return true;
};

/** Ordered list of unique custom fields configured on a signup form. */
export const SignupFormFieldsSchema = Schema.Array(
  SignupFormFieldConfigSchema
).check(
  Schema.isMaxLength(MAX_SIGNUP_FORM_FIELDS, {
    message: `Add at most ${MAX_SIGNUP_FORM_FIELDS} custom fields.`,
  }),
  Schema.makeFilter(hasUniqueFieldKeys, {
    message: "Each custom field can only appear once.",
  })
);

const hasUniqueListIds = (ids: readonly ListId[]) =>
  new Set(ids).size === ids.length;

/** Optional additional Lists offered as multi-list opt-in checkboxes. */
export const SignupFormAdditionalListIdsSchema = Schema.Array(
  ListIdSchema
).check(
  Schema.isMaxLength(MAX_SIGNUP_FORM_ADDITIONAL_LISTS, {
    message: `Choose at most ${MAX_SIGNUP_FORM_ADDITIONAL_LISTS} additional lists.`,
  }),
  Schema.makeFilter(hasUniqueListIds, {
    message: "Each additional list can only be selected once.",
  })
);

/** Validated absolute `https://` URL to redirect subscribers to after submit. */
export const SignupFormRedirectUrl = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter an HTTPS URL." }),
  Schema.isMaxLength(MAX_SIGNUP_FORM_REDIRECT_URL_LENGTH, {
    message: `Use at most ${MAX_SIGNUP_FORM_REDIRECT_URL_LENGTH} characters.`,
  }),
  noNulCharacters,
  Schema.makeFilter(isValidHttpsRedirectUrl, {
    message: "Enter a valid https:// URL without credentials or spaces.",
  })
);

/** Optional explicit consent wording displayed above the submit button. */
export const SignupFormConsentText = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter consent wording." }),
  Schema.isMaxLength(MAX_SIGNUP_FORM_CONSENT_TEXT_LENGTH, {
    message: `Use at most ${MAX_SIGNUP_FORM_CONSENT_TEXT_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Per-List spam protection mode (`altcha`, `hcaptcha`, `turnstile`, `honeypot`, or legacy `none`). */
export const SignupFormSpamProtectionSchema = Schema.Literals([
  "none",
  "altcha",
  "turnstile",
  "hcaptcha",
  "honeypot",
]);

export type SignupFormSpamProtection =
  typeof SignupFormSpamProtectionSchema.Type;

const DefaultCaptchaModeSchema = Schema.Literals([
  "turnstile",
  "hcaptcha",
  "honeypot",
]);

const CaptchaModeSchema = Schema.Literals([
  "turnstile",
  "hcaptcha",
  "honeypot",
  "altcha",
]);

const AvailableCaptchaProvidersSchema = Schema.Struct({
  hcaptcha: Schema.Boolean,
  turnstile: Schema.Boolean,
});

/**
 * A List's hosted signup page and embeddable form settings, with the public
 * URL and ready-to-paste embed snippet when a slug is set.
 */
export class SignupForm extends Schema.Class<SignupForm>("SignupForm")({
  additionalListIds: SignupFormAdditionalListIdsSchema,
  altchaChallengeUrl: Schema.NullOr(Schema.String),
  availableCaptchaProviders: AvailableCaptchaProvidersSchema.pipe(
    Schema.withConstructorDefault(
      Effect.succeed({ hcaptcha: false, turnstile: false })
    )
  ),
  buttonLabel: SignupFormButtonLabel,
  captchaMode: CaptchaModeSchema,
  captureUtm: Schema.Boolean,
  consentText: Schema.NullOr(SignupFormConsentText),
  defaultCaptchaMode: DefaultCaptchaModeSchema,
  description: Schema.NullOr(SignupFormDescription),
  embedHtml: Schema.NullOr(Schema.String),
  enabled: Schema.Boolean,
  fields: SignupFormFieldsSchema,
  heading: Schema.NullOr(SignupFormHeading),
  hosted: Schema.Boolean.pipe(
    Schema.withConstructorDefault(Effect.succeed(false))
  ),
  hostedUrl: Schema.NullOr(Schema.String),
  listId: ListIdSchema,
  redirectUrl: Schema.NullOr(SignupFormRedirectUrl),
  showTrackingOptIn: Schema.Boolean,
  slug: Schema.NullOr(SignupFormSlug),
  spamProtection: SignupFormSpamProtectionSchema,
  successMessage: Schema.NullOr(SignupFormSuccessMessage),
}) {}

/**
 * Settings a member saves for a List's hosted signup page and embeddable form.
 * Omitted optional fields keep their saved values.
 */
export const SignupFormInput = Schema.Struct({
  additionalListIds: Schema.optionalKey(SignupFormAdditionalListIdsSchema),
  buttonLabel: Schema.optionalKey(SignupFormButtonLabel),
  captureUtm: Schema.optionalKey(Schema.Boolean),
  consentText: Schema.optionalKey(Schema.NullOr(SignupFormConsentText)),
  description: Schema.optionalKey(Schema.NullOr(SignupFormDescription)),
  enabled: Schema.Boolean,
  fields: Schema.optionalKey(SignupFormFieldsSchema),
  heading: Schema.optionalKey(Schema.NullOr(SignupFormHeading)),
  redirectUrl: Schema.optionalKey(Schema.NullOr(SignupFormRedirectUrl)),
  showTrackingOptIn: Schema.optionalKey(Schema.Boolean),
  slug: Schema.NullOr(SignupFormSlug),
  spamProtection: Schema.optionalKey(SignupFormSpamProtectionSchema),
  successMessage: Schema.optionalKey(Schema.NullOr(SignupFormSuccessMessage)),
});

/** Bot-protection challenge rendered inside a signup form. */
export type SignupFormChallenge =
  | { readonly kind: "turnstile"; readonly siteKey: string }
  | { readonly kind: "hcaptcha"; readonly siteKey: string }
  | { readonly kind: "honeypot"; readonly fieldName: string }
  | {
      readonly kind: "unavailable";
      readonly provider: "turnstile" | "hcaptcha";
    }
  | {
      readonly kind: "altcha";
      readonly challengeUrl: string;
      readonly fieldName: string;
      readonly scriptUrl?: string | undefined;
    };

/** Custom field metadata included when rendering an embeddable HTML snippet. */
export interface SignupFormEmbedField {
  readonly fieldKey: string;
  readonly label: string;
  readonly required: boolean;
  readonly type: ContactFieldType;
}

/** Additional list opt-in checkbox rendered in an embeddable HTML snippet. */
export interface SignupFormEmbedAdditionalList {
  readonly id: ListId;
  readonly name: string;
}

/** Inputs for rendering a List's embeddable HTML form snippet. */
export interface SignupFormEmbedContent {
  readonly actionUrl: string;
  readonly additionalLists?: readonly SignupFormEmbedAdditionalList[];
  readonly buttonLabel: string;
  readonly challenge: SignupFormChallenge;
  readonly consentText?: string | null;
  readonly fields?: readonly SignupFormEmbedField[];
  readonly showTrackingOptIn?: boolean;
}

const embedInputTypeFor = (type: ContactFieldType) => {
  if (type === "number") {
    return "number";
  }

  if (type === "date") {
    return "date";
  }

  return "text";
};

const renderEmbedFieldHtml = (field: SignupFormEmbedField) => {
  const fieldId = `mailquilt-field-${escapeHtml(field.fieldKey)}`;
  const fieldName = `field_${escapeHtml(field.fieldKey)}`;
  const escapedLabel = escapeHtml(field.label);
  const requiredAttr = field.required ? " required" : "";

  if (field.type === "boolean") {
    return `  <label for="${fieldId}"><input id="${fieldId}" type="checkbox" name="${fieldName}" value="true"${requiredAttr}> ${escapedLabel}</label>`;
  }

  const inputType = embedInputTypeFor(field.type);

  const stepAttr = field.type === "number" ? ' step="any"' : "";

  return [
    `  <label for="${fieldId}">${escapedLabel}</label>`,
    `  <input id="${fieldId}" type="${inputType}" name="${fieldName}"${stepAttr}${requiredAttr}>`,
  ].join("\n");
};

const renderEmbedChallengeHtml = (challenge: SignupFormChallenge) => {
  if (challenge.kind === "turnstile") {
    return [
      '  <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>',
      `  <div class="cf-turnstile" data-sitekey="${escapeHtml(challenge.siteKey)}"></div>`,
    ].join("\n");
  }

  if (challenge.kind === "hcaptcha") {
    return [
      '  <script src="https://js.hcaptcha.com/1/api.js" async defer></script>',
      `  <div class="h-captcha" data-sitekey="${escapeHtml(challenge.siteKey)}"></div>`,
    ].join("\n");
  }

  if (challenge.kind === "altcha") {
    const lines: string[] = [];

    if (challenge.scriptUrl !== undefined) {
      lines.push(
        `  <script src="${escapeHtml(challenge.scriptUrl)}" defer></script>`
      );
    }

    lines.push(
      `  <div class="mq-altcha" data-challenge-url="${escapeHtml(challenge.challengeUrl)}" data-field-name="${escapeHtml(challenge.fieldName)}"></div>`
    );

    return lines.join("\n");
  }

  if (challenge.kind === "unavailable") {
    return "";
  }

  return `  <div style="position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden" aria-hidden="true"><label>Leave this field empty<input type="text" name="${escapeHtml(challenge.fieldName)}" tabindex="-1" autocomplete="off"></label></div>`;
};

/**
 * Renders a self-contained HTML `<form>` snippet a member can embed on any
 * site. Every value is HTML-escaped. Includes configured custom fields,
 * optional multi-list checkboxes, consent notice, and the active challenge
 * (self-hosted ALTCHA, hCaptcha, Cloudflare Turnstile, or a visually hidden
 * honeypot).
 */
export const signupFormEmbedHtml = (content: SignupFormEmbedContent) => {
  const escapedAction = escapeHtml(content.actionUrl);
  const escapedButton = escapeHtml(content.buttonLabel);

  const lines: string[] = [
    `<form action="${escapedAction}" method="post">`,
    '  <label for="mailquilt-email">Email address</label>',
    '  <input id="mailquilt-email" type="email" name="email" autocomplete="email" required placeholder="you@example.com">',
  ];

  for (const field of content.fields ?? []) {
    lines.push(renderEmbedFieldHtml(field));
  }

  if ((content.additionalLists?.length ?? 0) > 0) {
    lines.push("  <fieldset>", "    <legend>Also subscribe to</legend>");

    for (const list of content.additionalLists ?? []) {
      const id = `mailquilt-list-${escapeHtml(list.id)}`;

      lines.push(
        `    <label for="${id}"><input id="${id}" type="checkbox" name="additional_list_ids" value="${escapeHtml(list.id)}"> ${escapeHtml(list.name)}</label>`
      );
    }

    lines.push("  </fieldset>");
  }

  if (
    content.consentText !== undefined &&
    content.consentText !== null &&
    content.consentText.trim() !== ""
  ) {
    lines.push(`  <p>${escapeHtml(content.consentText)}</p>`);
  }

  if (content.showTrackingOptIn === true) {
    lines.push(
      '  <label for="mailquilt-tracking-opt-in"><input id="mailquilt-tracking-opt-in" type="checkbox" name="tracking_opt_in" value="true"> Allow email open and link click measurement so we can improve future editions (optional).</label>'
    );
  }

  lines.push(
    renderEmbedChallengeHtml(content.challenge),
    `  <button type="submit">${escapedButton}</button>`,
    "</form>"
  );

  return lines.join("\n");
};
