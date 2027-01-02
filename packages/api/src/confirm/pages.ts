import { LinkButton } from "@cloudflare/kumo/components/button";
import { CONFIRMATION_TOKEN_LIFETIME_DAYS } from "@repo/core";
import type { ConfirmationPage, SubscriptionConfirmation } from "@repo/core";
import { DEFAULT_RECIPIENT_LOCALE } from "@repo/domain";
import type { RecipientLocale } from "@repo/domain";
import { createElement as h, Fragment } from "react";

import {
  interpolateNodes,
  interpolateText,
  publicPagesCopy,
} from "../public-pages/i18n.ts";
import {
  Email,
  ManagePreferences,
  page,
  PostButton,
} from "../public-pages/shell.ts";
import type { PublicPageFooter } from "../public-pages/shell.ts";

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

/** Asks the Contact to confirm their Subscription. Opening the link changes nothing. */
export const confirmSubscriptionPage = (
  confirmation: SubscriptionConfirmation,
  action: string,
  footer?: PublicPageFooter
) => {
  const locale = confirmation.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
  const copy = publicPagesCopy(locale);

  return page({
    block: "empty",
    body: h(
      Fragment,
      null,
      h(
        "p",
        null,
        ...interpolateNodes(copy.confirm.confirmBody, {
          email: h(Email, { address: confirmation.email, key: "email" }),
          list: confirmation.listName,
          organization: confirmation.organizationName,
        })
      ),
      confirmation.optedOut
        ? h(
            "p",
            null,
            interpolateText(copy.confirm.confirmOptedOutNote, {
              list: confirmation.listName,
              organization: confirmation.organizationName,
            })
          )
        : null,
      h(PostButton, {
        action,
        label: copy.confirm.confirmButton,
        variant: "primary",
      })
    ),
    brandLogoUrl: confirmation.brandLogoUrl,
    footer: withOrgNotices(footer, confirmation),
    locale,
    sender: confirmation.organizationName,
    title: interpolateText(copy.confirm.confirmTitle, {
      list: confirmation.listName,
    }),
  });
};

/** Says the Contact is subscribed to the List, and offers their preferences page. */
export const confirmedPage = (
  confirmation: ConfirmationPage,
  footer?: PublicPageFooter
) => {
  const locale = confirmation.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
  const copy = publicPagesCopy(locale);

  return page({
    block: "full",
    body: h(
      Fragment,
      null,
      h(
        "p",
        null,
        ...interpolateNodes(copy.confirm.confirmedBody, {
          email: h(Email, { address: confirmation.email, key: "email" }),
          list: confirmation.listName,
          organization: confirmation.organizationName,
        })
      ),
      h(ManagePreferences, { href: confirmation.preferencesPath, locale })
    ),
    brandLogoUrl: confirmation.brandLogoUrl,
    footer: withOrgNotices(footer, confirmation),
    locale,
    sender: confirmation.organizationName,
    title: interpolateText(copy.confirm.confirmedTitle, {
      list: confirmation.listName,
    }),
  });
};

/** Says the Contact already unsubscribed from the List, and offers their preferences page. */
export const unsubscribedConfirmationPage = (
  confirmation: ConfirmationPage,
  footer?: PublicPageFooter
) => {
  const locale = confirmation.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
  const copy = publicPagesCopy(locale);

  return page({
    block: "empty",
    body: h(
      Fragment,
      null,
      h(
        "p",
        null,
        ...interpolateNodes(copy.confirm.unsubscribedBody, {
          email: h(Email, { address: confirmation.email, key: "email" }),
          list: confirmation.listName,
          organization: confirmation.organizationName,
        })
      ),
      h(ManagePreferences, { href: confirmation.preferencesPath, locale })
    ),
    brandLogoUrl: confirmation.brandLogoUrl,
    footer: withOrgNotices(footer, confirmation),
    locale,
    sender: confirmation.organizationName,
    title: interpolateText(copy.confirm.unsubscribedTitle, {
      list: confirmation.listName,
    }),
  });
};

/** For a confirmation link that expired, was cut short, changed, or no longer names anyone. */
export const brokenConfirmationLinkPage = (
  footer?: PublicPageFooter,
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => {
  const copy = publicPagesCopy(locale);

  return page({
    block: "empty",
    body: h(
      "p",
      null,
      interpolateText(copy.confirm.brokenLinkBody, {
        days: CONFIRMATION_TOKEN_LIFETIME_DAYS,
      })
    ),
    footer,
    locale,
    title: copy.confirm.brokenLinkTitle,
  });
};

/** Shown when a confirmation request exceeds the IP or token rate limit. */
export const rateLimitedConfirmationPage = (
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

/** The step a failed confirmation page offers to try again. */
export type ConfirmationStep = "load" | "confirm";

const failedTitleOf = (step: ConfirmationStep, locale: RecipientLocale) => {
  const { common } = publicPagesCopy(locale);

  return step === "load" ? common.pageDidntLoad : common.confirmFailed;
};

/** When the server failed. Nothing changed. Try again repeats the step. */
export const failedConfirmationPage = (
  step: ConfirmationStep,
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
      step === "load"
        ? h(
            LinkButton,
            { className: "mq-public-action", href: action, variant: "primary" },
            copy.common.tryAgain
          )
        : h(PostButton, {
            action,
            label: copy.common.tryAgain,
            variant: "primary",
          })
    ),
    footer,
    locale,
    title: failedTitleOf(step, locale),
  });
};
