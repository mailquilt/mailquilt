import { LinkButton } from "@cloudflare/kumo/components/button";
import type { ReconfirmationPage } from "@repo/core";
import { DEFAULT_RECIPIENT_LOCALE } from "@repo/domain";
import type { RecipientLocale } from "@repo/domain";
import { DateTime } from "effect";
import { createElement as h, Fragment } from "react";

import {
  interpolateNodes,
  interpolateText,
  publicPagesCopy,
  reconfirmPageCopy,
} from "../public-pages/i18n.ts";
import {
  Email,
  ManagePreferences,
  page,
  PostButton,
} from "../public-pages/shell.ts";
import type { PublicPageFooter } from "../public-pages/shell.ts";

const formatExpiryDate = (
  expiresAt: DateTime.Utc | null,
  locale: RecipientLocale
) => {
  if (expiresAt === null) {
    return null;
  }

  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(DateTime.toDateUtc(expiresAt));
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
    privacyNoticeUrl: org.privacyNoticeUrl,
    showAbuseLink: footer?.showAbuseLink ?? false,
    stylesheet: footer?.stylesheet,
  };
};

/**
 * Ask-first confirmation page shown on `GET /reconfirm?token=...`. Displays
 * the list name, contact email, and current implied-consent expiry date with a
 * single primary action button. Zero state changes happen on GET.
 */
export const reconfirmConsentPage = (
  reconfirmation: ReconfirmationPage,
  action: string,
  footer?: PublicPageFooter
) => {
  const locale = reconfirmation.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
  const copy = reconfirmPageCopy(locale);
  const expiryLabel = formatExpiryDate(reconfirmation.consentExpiresAt, locale);

  const isExpired =
    reconfirmation.consentExpiresAt !== null &&
    DateTime.toEpochMillis(reconfirmation.consentExpiresAt) <= Date.now();

  return page({
    block: "empty",
    body: h(
      Fragment,
      null,
      h(
        "p",
        null,
        ...interpolateNodes(copy.confirmBody, {
          email: h(Email, { address: reconfirmation.email, key: "email" }),
          list: reconfirmation.listName,
          organization: reconfirmation.organizationName,
        })
      ),
      expiryLabel === null
        ? null
        : h(
            "p",
            null,
            interpolateText(
              isExpired ? copy.confirmExpiredLine : copy.confirmExpiryLine,
              { date: expiryLabel }
            )
          ),
      h(PostButton, {
        action,
        label: copy.confirmButton,
        variant: "primary",
      })
    ),
    footer: withOrgNotices(footer, reconfirmation),
    locale,
    sender: reconfirmation.organizationName,
    title: copy.confirmTitle,
  });
};

/**
 * Confirmation state rendered after `POST /reconfirm` atomically upgrades the
 * Subscription to `express` consent. Shows the full-width `.mq-notice` banner.
 */
export const reconfirmedConsentPage = (
  reconfirmation: ReconfirmationPage,
  footer?: PublicPageFooter
) => {
  const locale = reconfirmation.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
  const copy = reconfirmPageCopy(locale);

  return page({
    block: "full",
    body: h(
      Fragment,
      null,
      h(
        "div",
        { className: "mq-notice", role: "status" },
        h("p", null, copy.confirmedNotice)
      ),
      h(
        "p",
        null,
        ...interpolateNodes(copy.confirmedBody, {
          email: h(Email, { address: reconfirmation.email, key: "email" }),
          list: reconfirmation.listName,
        })
      ),
      h(ManagePreferences, { href: reconfirmation.preferencesPath, locale })
    ),
    footer: withOrgNotices(footer, reconfirmation),
    locale,
    sender: reconfirmation.organizationName,
    title: copy.confirmedTitle,
  });
};

/** Returned with HTTP 410 for expired, invalid, opted-out, or already-used tokens. */
export const unavailableReconfirmLinkPage = (
  footer?: PublicPageFooter,
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => {
  const copy = reconfirmPageCopy(locale);

  return page({
    block: "empty",
    body: h("p", null, copy.unavailableBody),
    footer,
    locale,
    title: copy.unavailableTitle,
  });
};

/** Shown with HTTP 429 when `/reconfirm` rate limits trigger. */
export const rateLimitedReconfirmPage = (
  footer?: PublicPageFooter,
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => {
  const copy = reconfirmPageCopy(locale);

  return page({
    block: "empty",
    body: h("p", null, copy.rateLimitedBody),
    footer,
    locale,
    title: copy.rateLimitedTitle,
  });
};

/** Shown with HTTP 500 if loading or saving the re-confirmation fails. */
export const failedReconfirmPage = (
  step: "load" | "confirm",
  action: string,
  footer?: PublicPageFooter,
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => {
  const { common } = publicPagesCopy(locale);

  return page({
    body: h(
      Fragment,
      null,
      h("p", null, common.nothingChanged),
      step === "load"
        ? h(
            LinkButton,
            { className: "mq-public-action", href: action, variant: "primary" },
            common.tryAgain
          )
        : h(PostButton, {
            action,
            label: common.tryAgain,
            variant: "primary",
          })
    ),
    footer,
    locale,
    title: step === "load" ? common.pageDidntLoad : common.confirmFailed,
  });
};
