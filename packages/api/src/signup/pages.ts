import { Button, LinkButton } from "@cloudflare/kumo/components/button";
import {
  CONFIRMATION_TOKEN_LIFETIME_DAYS,
  HCAPTCHA_SCRIPT_URL,
  HONEYPOT_FIELD_NAME,
  TURNSTILE_SCRIPT_URL,
} from "@repo/core";
import type {
  PublicSignupForm,
  PublicSignupFormAdditionalList,
  PublicSignupFormField,
} from "@repo/core";
import { DEFAULT_RECIPIENT_LOCALE } from "@repo/domain";
import type {
  ConsentUtm,
  ContactFieldType,
  EmailTypoSuggestion,
  RecipientLocale,
  SignupFormChallenge,
} from "@repo/domain";
import { createElement as h, Fragment } from "react";

import {
  interpolateNodes,
  interpolateText,
  publicPagesCopy,
  signupV2Copy,
  trackingPrivacyCopy,
} from "../public-pages/i18n.ts";
import type { SignupV2Copy } from "../public-pages/i18n.ts";
import { page } from "../public-pages/shell.ts";
import type { PublicPageFooter } from "../public-pages/shell.ts";
import { SIGNUP_ALTCHA_SCRIPT_PATH } from "./altcha-script.ts";
import { SIGNUP_HCAPTCHA_SCRIPT_PATH } from "./hcaptcha-script.ts";
import { SIGNUP_TYPO_SCRIPT_PATH } from "./typo-script.ts";

const TURNSTILE_HEAD = `<script src="${TURNSTILE_SCRIPT_URL}" async defer></script>`;

const SIGNUP_HCAPTCHA_HEAD = `<script src="${SIGNUP_HCAPTCHA_SCRIPT_PATH}" defer></script>`;

const HCAPTCHA_HEAD = `<script src="${HCAPTCHA_SCRIPT_URL}?render=explicit&amp;onload=__mailquiltHCaptchaOnLoad" async defer></script>`;

const SIGNUP_TYPO_HEAD = `<script src="${SIGNUP_TYPO_SCRIPT_PATH}" defer></script>`;

const SIGNUP_ALTCHA_HEAD = `<script src="${SIGNUP_ALTCHA_SCRIPT_PATH}" defer></script>`;

const WarningIconSvg = () =>
  h(
    "svg",
    {
      "aria-hidden": true,
      fill: "none",
      stroke: "currentColor",
      strokeLinecap: "round",
      strokeLinejoin: "round",
      strokeWidth: 1.75,
      viewBox: "0 0 20 20",
    },
    h("circle", { cx: 10, cy: 10, r: 8 }),
    h("path", { d: "M10 6.2v4.6" }),
    h("circle", {
      cx: 10,
      cy: 13.7,
      fill: "currentColor",
      r: 0.7,
      stroke: "none",
    })
  );

const DEFAULT_ENGLISH_BUTTON_LABEL = "Subscribe";

const isCheckedValue = (raw: string | undefined) => {
  if (raw === undefined) {
    return false;
  }

  const normalized = raw.trim().toLowerCase();

  return normalized === "true" || normalized === "on" || normalized === "1";
};

const htmlInputTypeFor = (type: ContactFieldType) => {
  if (type === "number") {
    return "number";
  }

  if (type === "date") {
    return "date";
  }

  return "text";
};

const withOrgNotices = (
  footer: PublicPageFooter | undefined,
  org: {
    readonly grievanceOfficerContact?: string | null | undefined;
    readonly privacyNoticeUrl?: string | null | undefined;
  }
) => {
  if (
    (org.privacyNoticeUrl === undefined || org.privacyNoticeUrl === null) &&
    (org.grievanceOfficerContact === undefined ||
      org.grievanceOfficerContact === null)
  ) {
    return footer;
  }

  return {
    grievanceOfficerContact: org.grievanceOfficerContact,
    hosted: footer?.hosted ?? false,
    operatorBaseUrl: footer?.operatorBaseUrl,
    privacyNoticeUrl: org.privacyNoticeUrl,
    showAbuseLink: footer?.showAbuseLink ?? false,
    stylesheet: footer?.stylesheet,
  };
};

const renderHoneypot = (fieldName: string, label: string) =>
  h(
    "div",
    { "aria-hidden": true, className: "mq-signup-hp" },
    h(
      "label",
      null,
      label,
      h("input", {
        autoComplete: "off",
        name: fieldName,
        tabIndex: -1,
        type: "text",
      })
    )
  );

const renderCustomField = (
  field: PublicSignupFormField,
  rawValue: string | undefined,
  fieldError: string | undefined
) => {
  const inputId = `signup-field-${field.fieldKey}`;
  const errorId = `${inputId}-error`;

  const requiredMark = field.required
    ? h("span", { "aria-hidden": true, className: "mq-signup-req" }, "*")
    : null;

  const errorNode =
    fieldError === undefined
      ? null
      : h(
          "p",
          {
            className: "mq-signup-error",
            id: errorId,
            role: "alert",
          },
          fieldError
        );

  if (field.type === "boolean") {
    return h(
      "div",
      { className: "mq-signup-field", key: field.fieldKey },
      h(
        "label",
        { className: "mq-signup-check-row", htmlFor: inputId },
        h("input", {
          "aria-describedby": fieldError === undefined ? undefined : errorId,
          "aria-invalid": fieldError === undefined ? undefined : true,
          className: "mq-signup-checkbox",
          defaultChecked: isCheckedValue(rawValue),
          id: inputId,
          name: `field_${field.fieldKey}`,
          required: field.required,
          type: "checkbox",
          value: "true",
        }),
        h("span", null, field.label, requiredMark)
      ),
      errorNode
    );
  }

  return h(
    "div",
    { className: "mq-signup-field", key: field.fieldKey },
    h(
      "label",
      { className: "mq-signup-label", htmlFor: inputId },
      field.label,
      requiredMark
    ),
    h("input", {
      "aria-describedby": fieldError === undefined ? undefined : errorId,
      "aria-invalid": fieldError === undefined ? undefined : true,
      className:
        fieldError === undefined
          ? "mq-signup-input"
          : "mq-signup-input mq-signup-input-error",
      defaultValue: rawValue ?? "",
      id: inputId,
      name: `field_${field.fieldKey}`,
      required: field.required,
      step: field.type === "number" ? "any" : undefined,
      type: htmlInputTypeFor(field.type),
    }),
    errorNode
  );
};

const renderAdditionalListsFieldset = (
  additionalLists: readonly PublicSignupFormAdditionalList[],
  checkedListIds: ReadonlySet<string>,
  legend: string
) => {
  if (additionalLists.length === 0) {
    return null;
  }

  return h(
    "fieldset",
    { className: "mq-signup-fieldset" },
    h("legend", null, legend),
    ...additionalLists.map((extraList) => {
      const checkboxId = `signup-list-${extraList.id}`;

      return h(
        "label",
        {
          className: "mq-signup-check-row",
          htmlFor: checkboxId,
          key: extraList.id,
        },
        h("input", {
          className: "mq-signup-checkbox",
          defaultChecked: checkedListIds.has(extraList.id),
          id: checkboxId,
          name: "additional_list_ids",
          type: "checkbox",
          value: extraList.id,
        }),
        h("span", null, extraList.name)
      );
    })
  );
};

const renderHiddenUtmInputs = (
  captureUtm: boolean | undefined,
  utm: ConsentUtm | null | undefined
) => {
  if (captureUtm === false || utm === undefined || utm === null) {
    return null;
  }

  const entries: readonly (readonly [string, string | undefined])[] = [
    ["utm_source", utm.source],
    ["utm_medium", utm.medium],
    ["utm_campaign", utm.campaign],
    ["utm_term", utm.term],
    ["utm_content", utm.content],
    ["utm_referrer", utm.referrer],
  ];

  return h(
    Fragment,
    null,
    ...entries.flatMap(([name, value]) =>
      value === undefined
        ? []
        : [h("input", { defaultValue: value, key: name, name, type: "hidden" })]
    )
  );
};

const renderChallengeWidget = (
  challenge: SignupFormChallenge,
  honeypotLabel: string,
  v2Copy: SignupV2Copy
) => {
  if (challenge.kind === "turnstile") {
    return h("div", {
      className: "cf-turnstile",
      "data-sitekey": challenge.siteKey,
    });
  }

  if (challenge.kind === "hcaptcha") {
    return h("div", {
      className: "h-captcha",
      "data-sitekey": challenge.siteKey,
    });
  }

  if (challenge.kind === "unavailable") {
    const providerName =
      challenge.provider === "hcaptcha" ? "hCaptcha" : "Cloudflare Turnstile";

    return h(
      "div",
      { className: "mq-notice mq-notice-error", role: "alert" },
      h(WarningIconSvg),
      h(
        "p",
        null,
        `${providerName} isn’t configured on this server right now. Contact the site administrator.`
      )
    );
  }

  if (challenge.kind === "altcha") {
    return h(
      Fragment,
      null,
      h(
        "div",
        {
          className: "mq-altcha",
          "data-challenge-url": challenge.challengeUrl,
          "data-error": v2Copy.altchaError,
          "data-field-name": challenge.fieldName,
          "data-label": v2Copy.altchaLabel,
          "data-verified": v2Copy.altchaVerified,
          "data-verifying": v2Copy.altchaVerifying,
        },
        h(
          "label",
          { className: "mq-altcha-row" },
          h("input", {
            className: "mq-altcha-check",
            disabled: true,
            type: "checkbox",
          }),
          h("span", { className: "mq-altcha-label" }, v2Copy.altchaLabel)
        )
      ),
      renderHoneypot(HONEYPOT_FIELD_NAME, honeypotLabel)
    );
  }

  return renderHoneypot(challenge.fieldName, honeypotLabel);
};

const renderTrackingOptInField = (
  showTrackingOptIn: boolean | undefined,
  trackingOptIn: boolean | undefined,
  privacyCopy: ReturnType<typeof trackingPrivacyCopy>
) => {
  if (showTrackingOptIn !== true) {
    return null;
  }

  return h(
    "div",
    {
      className: "mq-signup-field",
      dir: privacyCopy.isFallback ? privacyCopy.dir : undefined,
      lang: privacyCopy.isFallback ? privacyCopy.resolvedLocale : undefined,
    },
    h(
      "label",
      {
        className: "mq-signup-check-row",
        htmlFor: "signup-tracking-opt-in",
      },
      h("input", {
        className: "mq-signup-checkbox",
        defaultChecked: trackingOptIn === true,
        id: "signup-tracking-opt-in",
        name: "tracking_opt_in",
        type: "checkbox",
        value: "true",
      }),
      h("span", null, privacyCopy.signupCheckboxLabel)
    )
  );
};

const extraHeadForChallenge = (challenge: SignupFormChallenge) => {
  const extraHeadParts = [SIGNUP_TYPO_HEAD];

  if (challenge.kind === "turnstile") {
    extraHeadParts.unshift(TURNSTILE_HEAD);
  } else if (challenge.kind === "hcaptcha") {
    extraHeadParts.unshift(`${SIGNUP_HCAPTCHA_HEAD}${HCAPTCHA_HEAD}`);
  } else if (challenge.kind === "altcha") {
    extraHeadParts.push(SIGNUP_ALTCHA_HEAD);
  }

  return extraHeadParts.join("");
};

/**
 * Hosted signup page for a List, supporting Signup Form v2 custom fields,
 * multi-list opt-in checkboxes, UTM attribution, explicit consent wording, and
 * self-hosted ALTCHA proof-of-work alongside Turnstile and honeypot fallback.
 */
export const signupFormPage = ({
  action,
  challenge,
  customFieldErrors,
  customFieldValues,
  email,
  error,
  footer,
  form,
  formError,
  selectedAdditionalListIds,
  trackingOptIn,
  typoSuggestion,
  utm,
}: {
  readonly action: string;
  readonly challenge: SignupFormChallenge;
  readonly customFieldErrors?: Readonly<Record<string, string>> | undefined;
  readonly customFieldValues?: Readonly<Record<string, string>> | undefined;
  readonly email?: string | undefined;
  readonly error?: string | undefined;
  readonly footer?: PublicPageFooter | undefined;
  readonly form: PublicSignupForm;
  readonly formError?: string | undefined;
  readonly selectedAdditionalListIds?: readonly string[] | undefined;
  readonly trackingOptIn?: boolean | undefined;
  readonly typoSuggestion?: EmailTypoSuggestion | undefined;
  readonly utm?: ConsentUtm | null | undefined;
}) => {
  const locale = form.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
  const copy = publicPagesCopy(locale);
  const v2Copy = signupV2Copy(locale);
  const privacyCopy = trackingPrivacyCopy(locale);

  const buttonLabel =
    locale !== DEFAULT_RECIPIENT_LOCALE &&
    form.buttonLabel === DEFAULT_ENGLISH_BUTTON_LABEL
      ? copy.signup.defaultButtonLabel
      : form.buttonLabel;

  const configuredFields = form.fields ?? [];
  const additionalLists = form.additionalLists ?? [];
  const checkedListIds = new Set(selectedAdditionalListIds);

  const extraHead = extraHeadForChallenge(challenge);

  return page({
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
            copy.signup.emailLabel,
            configuredFields.length > 0
              ? h(
                  "span",
                  { "aria-hidden": true, className: "mq-signup-req" },
                  "*"
                )
              : null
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
            placeholder: copy.signup.emailPlaceholder,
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
        ...configuredFields.map((field) =>
          renderCustomField(
            field,
            customFieldValues?.[field.fieldKey],
            customFieldErrors?.[field.fieldKey]
          )
        ),
        renderAdditionalListsFieldset(
          additionalLists,
          checkedListIds,
          v2Copy.additionalListsLegend
        ),
        renderHiddenUtmInputs(form.captureUtm, utm),
        renderTrackingOptInField(
          form.showTrackingOptIn,
          trackingOptIn,
          privacyCopy
        ),
        form.consentText === undefined || form.consentText === null
          ? null
          : h("p", { className: "mq-signup-consent" }, form.consentText),
        renderChallengeWidget(challenge, copy.signup.honeypotLabel, v2Copy),
        formError === undefined
          ? null
          : h(
              "div",
              {
                className: "mq-notice mq-notice-error",
                id: "signup-form-error",
                role: "alert",
              },
              h(WarningIconSvg),
              h("p", null, formError)
            ),
        h(
          Button,
          { className: "mq-public-action", type: "submit", variant: "primary" },
          buttonLabel
        ),
        h(
          "div",
          {
            "aria-live": "polite",
            className: "mq-signup-typo-slot",
            "data-did-you-mean": copy.signup.typoDidYouMean,
            "data-keep": copy.signup.typoKeep,
            "data-updated-to": copy.signup.typoUpdatedTo,
            "data-use-domain": copy.signup.typoUseDomain,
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
                  ...interpolateNodes(copy.signup.typoDidYouMean, {
                    email: h(
                      "strong",
                      { dir: "ltr", key: "suggested" },
                      typoSuggestion.suggested
                    ),
                  })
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
                    interpolateText(copy.signup.typoUseDomain, {
                      domain: typoSuggestion.suggestedDomain,
                    })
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
                    copy.signup.typoKeep
                  )
                )
              )
        )
      )
    ),
    extraHead,
    footer: withOrgNotices(footer, form),
    locale,
    sender: form.organizationName,
    title: form.heading ?? form.listName,
  });
};

/**
 * Confirmation page shown after submitting a signup form. Never reveals
 * whether the email address was already subscribed, opted out, or suppressed.
 */
export const submittedSignupPage = (
  form: PublicSignupForm,
  footer?: PublicPageFooter
) => {
  const locale = form.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
  const copy = publicPagesCopy(locale);

  const defaultMessage = form.doubleOptIn
    ? copy.signup.defaultSuccessDouble
    : copy.signup.defaultSuccessSingle;

  const body = form.doubleOptIn
    ? h(
        Fragment,
        null,
        h("p", null, form.successMessage ?? defaultMessage),
        h(
          "p",
          null,
          interpolateText(copy.signup.spamHint, {
            days: CONFIRMATION_TOKEN_LIFETIME_DAYS,
          })
        )
      )
    : h("p", null, form.successMessage ?? defaultMessage);

  return page({
    block: "full",
    body,
    footer: withOrgNotices(footer, form),
    locale,
    sender: form.organizationName,
    tabTitle: copy.signup.submittedTabTitle,
    title: form.doubleOptIn
      ? copy.signup.submittedTitleDouble
      : copy.signup.submittedTitleSingle,
  });
};

/** Shown when a signup slug doesn't exist or its signup form is unpublished. */
export const notFoundSignupPage = (
  footer?: PublicPageFooter,
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => {
  const copy = publicPagesCopy(locale);

  return page({
    block: "empty",
    body: h("p", null, copy.signup.notFoundBody),
    footer,
    locale,
    title: copy.signup.notFoundTitle,
  });
};

/** Shown when an IP exceeds the 10-per-minute signup form submission rate limit. */
export const rateLimitedSignupPage = (
  footer?: PublicPageFooter,
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => {
  const copy = publicPagesCopy(locale);

  return page({
    block: "empty",
    body: h("p", null, copy.signup.rateLimitedBody),
    footer,
    locale,
    title: copy.signup.rateLimitedTitle,
  });
};

/** Shown when an unexpected server error occurs while loading or submitting. */
export const failedSignupPage = (
  action: string,
  footer?: PublicPageFooter,
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => {
  const copy = publicPagesCopy(locale);

  return page({
    body: h(
      Fragment,
      null,
      h("p", null, copy.common.nothingChanged),
      h(
        LinkButton,
        { className: "mq-public-action", href: action, variant: "primary" },
        copy.common.tryAgain
      )
    ),
    footer,
    locale,
    title: copy.common.pageDidntLoad,
  });
};
