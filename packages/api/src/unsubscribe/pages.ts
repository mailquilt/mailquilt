import { Button, LinkButton } from "@cloudflare/kumo/components/button";
import type { UnsubscribePage } from "@repo/core";
import { DEFAULT_RECIPIENT_LOCALE } from "@repo/domain";
import type { RecipientLocale } from "@repo/domain";
import { DateTime } from "effect";
import { createElement as h, Fragment } from "react";

import {
  formatHeadingListNames,
  formatListNames,
  interpolateNodes,
  interpolateText,
  preferenceRetentionCopy,
  publicPagesCopy,
} from "../public-pages/i18n.ts";
import {
  Email,
  ManagePreferences,
  page,
  PAGE_FIELD,
  PostButton,
  StopAllForm,
} from "../public-pages/shell.ts";
import type { PublicPageFooter } from "../public-pages/shell.ts";

const formatSnoozeDate = (
  snoozedUntil: DateTime.Utc,
  locale: RecipientLocale
) => {
  const date = DateTime.toDateUtc(snoozedUntil);

  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeZone: "UTC",
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeZone: "UTC",
    }).format(date);
  }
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

const SnoozeAlternativeCard = ({
  action,
  locale,
  organizationName,
}: {
  readonly action: string | undefined;
  readonly locale: RecipientLocale;
  readonly organizationName: string;
}) => {
  if (action === undefined) {
    return null;
  }

  const copy = preferenceRetentionCopy(locale);

  const langAttrs = copy.isFallback
    ? { dir: copy.dir, lang: copy.resolvedLocale }
    : {};

  return h(
    "section",
    {
      "aria-labelledby": "mq-unsub-snooze-heading",
      className: "mq-pref-card mq-pref-card-tinted",
      ...langAttrs,
    },
    h("h2", { id: "mq-unsub-snooze-heading" }, copy.unsubSnoozeHeading),
    h(
      "p",
      null,
      interpolateText(copy.unsubSnoozeBody, {
        organization: organizationName,
      })
    ),
    h(
      "form",
      { action, method: "post" },
      h("input", {
        name: PAGE_FIELD.name,
        type: "hidden",
        value: PAGE_FIELD.value,
      }),
      h("input", { name: "days", type: "hidden", value: "30" }),
      h(
        Button,
        { type: "submit", variant: "secondary" },
        copy.unsubSnoozeButton
      )
    )
  );
};

/** Asks whether to unsubscribe. Nothing changes until the button is pressed. */
export const confirmPage = (
  unsubscription: UnsubscribePage,
  action: string,
  stopAllAction: string,
  footer?: PublicPageFooter,
  snoozeAction?: string
) => {
  const locale = unsubscription.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
  const copy = publicPagesCopy(locale);
  const headingLists = formatHeadingListNames(unsubscription.listNames, copy);
  const allLists = formatListNames(unsubscription.listNames, copy);

  return page({
    block: "full",
    body: h(
      Fragment,
      null,
      h(
        "p",
        null,
        ...interpolateNodes(copy.unsubscribe.confirmBody, {
          email: h(Email, { address: unsubscription.email, key: "email" }),
          lists: allLists,
          organization: unsubscription.organizationName,
        })
      ),
      h(PostButton, {
        action,
        label: copy.unsubscribe.unsubscribeButton,
        variant: "primary",
      }),
      h(ManagePreferences, { href: unsubscription.preferencesPath, locale }),
      h(SnoozeAlternativeCard, {
        action: snoozeAction,
        locale,
        organizationName: unsubscription.organizationName,
      }),
      h(StopAllForm, {
        action: stopAllAction,
        locale,
        organizationName: unsubscription.organizationName,
      })
    ),
    brandLogoUrl: unsubscription.brandLogoUrl,
    footer: withOrgNotices(footer, unsubscription),
    locale,
    sender: unsubscription.organizationName,
    title: interpolateText(copy.unsubscribe.confirmTitle, {
      lists: headingLists,
    }),
  });
};

/** Asks whether to unsubscribe from all marketing email when a Campaign includes a Segment or an Automation has no List trigger. */
export const confirmOptOutPage = (
  unsubscription: UnsubscribePage,
  action: string,
  footer?: PublicPageFooter,
  snoozeAction?: string
) => {
  const locale = unsubscription.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
  const copy = publicPagesCopy(locale);

  return page({
    block: "full",
    body: h(
      Fragment,
      null,
      h(
        "p",
        null,
        ...interpolateNodes(copy.unsubscribe.confirmOptOutBody, {
          email: h(Email, { address: unsubscription.email, key: "email" }),
          organization: unsubscription.organizationName,
        })
      ),
      h(PostButton, {
        action,
        label: copy.unsubscribe.unsubscribeButton,
        variant: "primary",
      }),
      h(ManagePreferences, { href: unsubscription.preferencesPath, locale }),
      h(SnoozeAlternativeCard, {
        action: snoozeAction,
        locale,
        organizationName: unsubscription.organizationName,
      })
    ),
    brandLogoUrl: unsubscription.brandLogoUrl,
    footer: withOrgNotices(footer, unsubscription),
    locale,
    sender: unsubscription.organizationName,
    title: interpolateText(copy.unsubscribe.confirmOptOutTitle, {
      organization: unsubscription.organizationName,
    }),
  });
};

/** Confirms marketing emails were paused for 30 days from the unsubscribe page. */
export const snoozedPage = (
  unsubscription: UnsubscribePage,
  snoozedUntil: DateTime.Utc,
  footer?: PublicPageFooter
) => {
  const locale = unsubscription.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
  const copy = preferenceRetentionCopy(locale);
  const formattedDate = formatSnoozeDate(snoozedUntil, locale);

  return page({
    block: "empty",
    body: h(
      Fragment,
      null,
      h(
        "p",
        copy.isFallback ? { dir: copy.dir, lang: copy.resolvedLocale } : null,
        ...interpolateNodes(copy.unsubSnoozedBody, {
          date: formattedDate,
          email: h(Email, { address: unsubscription.email, key: "email" }),
          organization: unsubscription.organizationName,
        })
      ),
      h(ManagePreferences, { href: unsubscription.preferencesPath, locale })
    ),
    brandLogoUrl: unsubscription.brandLogoUrl,
    footer: withOrgNotices(footer, unsubscription),
    locale,
    sender: unsubscription.organizationName,
    title: copy.unsubSnoozedTitle,
    titleDir: copy.isFallback ? copy.dir : undefined,
    titleLang: copy.isFallback ? copy.resolvedLocale : undefined,
  });
};

/** Says the Campaign's targeted Lists were later deleted, while still offering preferences and the Opt-out. */
export const noActiveListsPage = (
  unsubscription: UnsubscribePage,
  stopAllAction: string,
  footer?: PublicPageFooter
) => {
  const locale = unsubscription.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
  const copy = publicPagesCopy(locale);

  return page({
    block: "empty",
    body: h(
      Fragment,
      null,
      h(
        "p",
        null,
        ...interpolateNodes(copy.unsubscribe.noActiveListsBody, {
          email: h(Email, { address: unsubscription.email, key: "email" }),
          organization: unsubscription.organizationName,
        })
      ),
      h(ManagePreferences, { href: unsubscription.preferencesPath, locale }),
      h(StopAllForm, {
        action: stopAllAction,
        locale,
        organizationName: unsubscription.organizationName,
      })
    ),
    brandLogoUrl: unsubscription.brandLogoUrl,
    footer: withOrgNotices(footer, unsubscription),
    locale,
    sender: unsubscription.organizationName,
    title: copy.unsubscribe.noActiveListsTitle,
  });
};

/** Says the Contact is off the Campaign's Lists, and offers their preferences and the Opt-out. */
export const unsubscribedPage = (
  unsubscription: UnsubscribePage,
  stopAllAction: string,
  footer?: PublicPageFooter
) => {
  const locale = unsubscription.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
  const copy = publicPagesCopy(locale);

  return page({
    block: "empty",
    body: h(
      Fragment,
      null,
      h(
        "p",
        null,
        ...interpolateNodes(copy.unsubscribe.unsubscribedBody, {
          email: h(Email, { address: unsubscription.email, key: "email" }),
          lists: formatListNames(unsubscription.listNames, copy),
          organization: unsubscription.organizationName,
        })
      ),
      h(ManagePreferences, { href: unsubscription.preferencesPath, locale }),
      h(StopAllForm, {
        action: stopAllAction,
        locale,
        organizationName: unsubscription.organizationName,
      })
    ),
    brandLogoUrl: unsubscription.brandLogoUrl,
    footer: withOrgNotices(footer, unsubscription),
    locale,
    sender: unsubscription.organizationName,
    title: copy.unsubscribe.unsubscribedTitle,
  });
};

/** Says the Contact has an Opt-out, and offers their preferences, where they can lift it. */
export const stoppedAllPage = (
  unsubscription: UnsubscribePage,
  footer?: PublicPageFooter
) => {
  const locale = unsubscription.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
  const copy = publicPagesCopy(locale);

  return page({
    block: "all",
    body: h(
      Fragment,
      null,
      h(
        "p",
        null,
        ...interpolateNodes(copy.unsubscribe.stoppedAllBody, {
          email: h(Email, { address: unsubscription.email, key: "email" }),
          organization: unsubscription.organizationName,
        })
      ),
      h(ManagePreferences, { href: unsubscription.preferencesPath, locale })
    ),
    brandLogoUrl: unsubscription.brandLogoUrl,
    footer: withOrgNotices(footer, unsubscription),
    locale,
    sender: unsubscription.organizationName,
    title: interpolateText(copy.unsubscribe.stoppedAllTitle, {
      organization: unsubscription.organizationName,
    }),
  });
};

/** For a link that was cut short, changed, or no longer names anyone. */
export const brokenLinkPage = (
  footer?: PublicPageFooter,
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => {
  const copy = publicPagesCopy(locale);

  return page({
    block: "empty",
    body: h("p", null, copy.unsubscribe.brokenLinkBody),
    footer,
    locale,
    title: copy.unsubscribe.brokenLinkTitle,
  });
};

/** Shown when unsubscribe requests exceed the per-IP or per-token rate limit. */
export const rateLimitedPage = (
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

/** The step a failed page offers to try again. */
export type FailedStep = "load" | "unsubscribe" | "stop marketing";

const failedTitleOf = (step: FailedStep, locale: RecipientLocale) => {
  const { common } = publicPagesCopy(locale);

  if (step === "load") {
    return common.pageDidntLoad;
  }

  if (step === "stop marketing") {
    return common.stopMarketingFailed;
  }

  return common.unsubscribeFailed;
};

/**
 * When the server failed. Nothing changed. Try again repeats the step: the
 * same post, or loading the page again. It shows no block, because it can't
 * know whether the Contact is still subscribed.
 */
export const failedPage = (
  step: FailedStep,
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
