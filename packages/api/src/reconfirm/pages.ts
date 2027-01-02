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
    operatorBaseUrl: footer?.operatorBaseUrl,
    privacyNoticeUrl: org.privacyNoticeUrl,
    showAbuseLink: footer?.showAbuseLink ?? false,
    stylesheet: footer?.stylesheet,
  };
};

const fallbackTitleProps = (copy: ReturnType<typeof reconfirmPageCopy>) =>
  copy.isFallback ? { titleDir: copy.dir, titleLang: copy.resolvedLocale } : {};

const wrapFallbackContent = (
  copy: ReturnType<typeof reconfirmPageCopy>,
  ...nodes: Parameters<typeof h>[2][]
) =>
  copy.isFallback
    ? h(
        "div",
        {
          className: "mq-public-copy-fallback",
          dir: copy.dir,
          lang: copy.resolvedLocale,
        },
        ...nodes
      )
    : h(Fragment, null, ...nodes);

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

  const expiryLabel = formatExpiryDate(
    reconfirmation.consentExpiresAt,
    copy.resolvedLocale
  );

  const isExpired =
    reconfirmation.consentExpiresAt !== null &&
    DateTime.toEpochMillis(reconfirmation.consentExpiresAt) <= Date.now();

  return page({
    block: "empty",
    body: wrapFallbackContent(
      copy,
      h(
        "p",
        { key: "body" },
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
            { key: "expiry" },
            interpolateText(
              isExpired ? copy.confirmExpiredLine : copy.confirmExpiryLine,
              { date: expiryLabel }
            )
          ),
      h(PostButton, {
        action,
        key: "confirm",
        label: copy.confirmButton,
        variant: "primary",
      })
    ),
    footer: withOrgNotices(footer, reconfirmation),
    locale,
    sender: reconfirmation.organizationName,
    title: copy.confirmTitle,
    ...fallbackTitleProps(copy),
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
      wrapFallbackContent(
        copy,
        h(
          "div",
          { className: "mq-notice", key: "notice", role: "status" },
          h("p", null, copy.confirmedNotice)
        ),
        h(
          "p",
          { key: "body" },
          ...interpolateNodes(copy.confirmedBody, {
            email: h(Email, { address: reconfirmation.email, key: "email" }),
            list: reconfirmation.listName,
          })
        )
      ),
      h(ManagePreferences, { href: reconfirmation.preferencesPath, locale })
    ),
    footer: withOrgNotices(footer, reconfirmation),
    locale,
    sender: reconfirmation.organizationName,
    title: copy.confirmedTitle,
    ...fallbackTitleProps(copy),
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
    body: h(
      "p",
      copy.isFallback ? { dir: copy.dir, lang: copy.resolvedLocale } : null,
      copy.unavailableBody
    ),
    footer,
    locale,
    title: copy.unavailableTitle,
    ...fallbackTitleProps(copy),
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
    body: h(
      "p",
      copy.isFallback ? { dir: copy.dir, lang: copy.resolvedLocale } : null,
      copy.rateLimitedBody
    ),
    footer,
    locale,
    title: copy.rateLimitedTitle,
    ...fallbackTitleProps(copy),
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
