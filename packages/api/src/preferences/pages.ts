import { Button, LinkButton } from "@cloudflare/kumo/components/button";
import type { ContactPreferences, PreferenceList } from "@repo/core";
import {
  DEFAULT_RECIPIENT_LOCALE,
  DEFAULT_SNOOZE_PRESETS_DAYS,
  isContactSnoozed,
  resolveEffectiveTrackingConsent,
} from "@repo/domain";
import type { EmailFrequency, RecipientLocale } from "@repo/domain";
import { DateTime } from "effect";
import { createElement as h, Fragment } from "react";

import {
  emailFrequencyLabelFor,
  interpolateNodes,
  interpolateText,
  preferenceRetentionCopy,
  publicPagesCopy,
  trackingPrivacyCopy,
} from "../public-pages/i18n.ts";
import type { PublicPagesCopy } from "../public-pages/i18n.ts";
import { Block, Email, page, StopAllForm } from "../public-pages/shell.ts";
import type { PublicPageFooter } from "../public-pages/shell.ts";

/** Where each form on the page posts, all carrying the link's token. */
export interface PreferencesActions {
  readonly frequency?: string | undefined;
  readonly resumeSnooze?: string | undefined;
  readonly snooze?: string | undefined;
  readonly subscribe: string;
  readonly unsubscribe: string;
  readonly stopAll: string;
  readonly tracking?: string | undefined;
}

/** What the Contact just changed, said at the top of the page they come back to. */
export type PreferencesNotice =
  | { readonly change: "subscribed" | "unsubscribed"; readonly listId: string }
  | { readonly change: "stopped" }
  | { readonly change: "snoozed" }
  | { readonly change: "snooze_resumed" }
  | { readonly change: "frequency"; readonly frequency: EmailFrequency }
  | { readonly change: "tracking_on" }
  | { readonly change: "tracking_off" };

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

const Check = () =>
  h(
    "svg",
    {
      "aria-hidden": true,
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 2,
      viewBox: "0 0 24 24",
    },
    h("path", {
      d: "M5 12.5l4.5 4.5L19 7.5",
      strokeLinecap: "round",
      strokeLinejoin: "round",
    })
  );

interface ResolvedNotice {
  readonly dir?: "ltr" | "rtl" | undefined;
  readonly lang?: RecipientLocale | undefined;
  readonly text: string;
}

const Notice = ({ dir, lang, text }: ResolvedNotice) =>
  h(
    "div",
    {
      className: "mq-notice",
      dir,
      lang,
      role: "status",
    },
    h(Check),
    h("p", null, text)
  );

const isTrackingEnabled = (preferences: ContactPreferences) => {
  const effective = resolveEffectiveTrackingConsent({
    clickProfilingAllowed: preferences.clickProfilingAllowed,
    openPixelAllowed: preferences.openPixelAllowed,
    trackingPrivacyProfile: preferences.trackingPrivacyProfile,
  });

  return effective.openAllowed || effective.clickAllowed;
};

const resolveRetentionNotice = (
  preferences: ContactPreferences,
  notice: Extract<
    PreferencesNotice,
    { readonly change: "frequency" | "snooze_resumed" | "snoozed" }
  >,
  locale: RecipientLocale
) => {
  if (preferences.optedOut) {
    return;
  }

  const retentionCopy = preferenceRetentionCopy(locale);

  const fallbackMeta = retentionCopy.isFallback
    ? { dir: retentionCopy.dir, lang: retentionCopy.resolvedLocale }
    : {};

  if (notice.change === "snoozed") {
    const until = preferences.snoozedUntil ?? null;

    if (until === null || !isContactSnoozed({ snoozedUntil: until })) {
      return;
    }

    return {
      ...fallbackMeta,
      text: interpolateText(retentionCopy.noticeSnoozed, {
        date: formatSnoozeDate(until, locale),
      }),
    } satisfies ResolvedNotice;
  }

  if (notice.change === "snooze_resumed") {
    const until = preferences.snoozedUntil ?? null;

    if (until !== null && isContactSnoozed({ snoozedUntil: until })) {
      return;
    }

    return {
      ...fallbackMeta,
      text: retentionCopy.noticeSnoozeResumed,
    } satisfies ResolvedNotice;
  }

  if ((preferences.emailFrequency ?? "all") !== notice.frequency) {
    return;
  }

  return {
    ...fallbackMeta,
    text: interpolateText(retentionCopy.noticeFrequencyUpdated, {
      frequency: emailFrequencyLabelFor(notice.frequency, retentionCopy),
    }),
  } satisfies ResolvedNotice;
};

const resolveTrackingNotice = (
  trackingEnabled: boolean,
  change: "tracking_off" | "tracking_on",
  locale: RecipientLocale
) => {
  if (
    (change === "tracking_on" && !trackingEnabled) ||
    (change === "tracking_off" && trackingEnabled)
  ) {
    return;
  }

  const privacyCopy = trackingPrivacyCopy(locale);

  return {
    dir: privacyCopy.isFallback ? privacyCopy.dir : undefined,
    lang: privacyCopy.isFallback ? privacyCopy.resolvedLocale : undefined,
    text:
      change === "tracking_on"
        ? privacyCopy.noticeAllowed
        : privacyCopy.noticeTurnedOff,
  } satisfies ResolvedNotice;
};

const resolveNotice = (
  preferences: ContactPreferences,
  lists: readonly PreferenceList[],
  trackingEnabled: boolean,
  notice: PreferencesNotice | undefined,
  copy: PublicPagesCopy,
  locale: RecipientLocale
) => {
  if (notice === undefined) {
    return;
  }

  if (notice.change === "tracking_on" || notice.change === "tracking_off") {
    return resolveTrackingNotice(trackingEnabled, notice.change, locale);
  }

  if (
    notice.change === "snoozed" ||
    notice.change === "snooze_resumed" ||
    notice.change === "frequency"
  ) {
    return resolveRetentionNotice(preferences, notice, locale);
  }

  if (notice.change === "stopped") {
    return preferences.optedOut
      ? ({ text: copy.preferences.noticeStopped } satisfies ResolvedNotice)
      : undefined;
  }

  const list = lists.find((candidate) => candidate.id === notice.listId);

  if (list === undefined) {
    return;
  }

  if (notice.change === "subscribed" && list.status === "subscribed") {
    return {
      text: interpolateText(copy.preferences.noticeSubscribed, {
        list: list.name,
      }),
    } satisfies ResolvedNotice;
  }

  if (notice.change === "unsubscribed" && list.status === "unsubscribed") {
    return {
      text: interpolateText(copy.preferences.noticeUnsubscribed, {
        list: list.name,
      }),
    } satisfies ResolvedNotice;
  }
};

const statusOf = (
  list: PreferenceList,
  justChanged: boolean,
  copy: PublicPagesCopy,
  locale: RecipientLocale
) => {
  if (justChanged) {
    return list.status === "subscribed"
      ? copy.preferences.statusSubscribedNow
      : copy.preferences.statusUnsubscribedNow;
  }

  if (list.status === "subscribed") {
    return copy.preferences.statusSubscribed;
  }

  if (list.status === "pending") {
    return copy.preferences.statusPending;
  }

  if (list.status === "not_subscribed") {
    return preferenceRetentionCopy(locale).statusNotSubscribed;
  }

  return copy.preferences.statusUnsubscribed;
};

const ListRow = ({
  actions,
  copy,
  justChanged,
  list,
  locale,
}: {
  readonly actions: PreferencesActions;
  readonly copy: PublicPagesCopy;
  readonly justChanged: boolean;
  readonly list: PreferenceList;
  readonly locale: RecipientLocale;
}) => {
  const isSubscribed = list.status === "subscribed";

  const description =
    list.description !== undefined &&
    list.description !== null &&
    list.description.trim() !== ""
      ? list.description
      : null;

  return h(
    "li",
    null,
    h(
      "div",
      { className: "mq-list-head" },
      h(
        "span",
        { className: "mq-list-title" },
        h(Block, {
          className: "mq-list-block",
          kind: isSubscribed ? "full" : "empty",
        }),
        h("span", { className: "mq-list-name" }, list.name)
      ),
      h(
        "span",
        { className: "mq-list-status" },
        statusOf(list, justChanged, copy, locale)
      )
    ),
    description === null
      ? null
      : h("p", { className: "mq-list-desc" }, description),
    h(
      "form",
      {
        action: isSubscribed ? actions.unsubscribe : actions.subscribe,
        method: "post",
      },
      h("input", { name: "list", type: "hidden", value: list.id }),
      h(
        Button,
        {
          "aria-label": interpolateText(
            isSubscribed
              ? copy.preferences.unsubscribeAriaLabel
              : copy.preferences.subscribeAriaLabel,
            { list: list.name }
          ),
          type: "submit",
          variant: "secondary",
        },
        isSubscribed
          ? copy.preferences.unsubscribeButton
          : copy.preferences.subscribeButton
      )
    )
  );
};

const SnoozeSection = ({
  actions,
  locale,
  preferences,
}: {
  readonly actions: PreferencesActions;
  readonly locale: RecipientLocale;
  readonly preferences: ContactPreferences;
}) => {
  if (preferences.optedOut || actions.snooze === undefined) {
    return null;
  }

  const copy = preferenceRetentionCopy(locale);
  const presets = preferences.snoozePresetsDays ?? DEFAULT_SNOOZE_PRESETS_DAYS;
  const until = preferences.snoozedUntil ?? null;
  const snoozed = until !== null && isContactSnoozed({ snoozedUntil: until });

  const langAttrs = copy.isFallback
    ? { dir: copy.dir, lang: copy.resolvedLocale }
    : {};

  if (snoozed) {
    const formattedDate = formatSnoozeDate(until, locale);

    return h(
      "section",
      {
        "aria-labelledby": "mq-snooze-heading",
        className: "mq-snooze-banner",
        ...langAttrs,
      },
      h("h2", { id: "mq-snooze-heading" }, copy.snoozeActiveHeading),
      h(
        "p",
        null,
        interpolateText(copy.snoozeActiveBody, {
          date: formattedDate,
          organization: preferences.organizationName,
        })
      ),
      actions.resumeSnooze === undefined
        ? null
        : h(
            "form",
            { action: actions.resumeSnooze, method: "post" },
            h(
              Button,
              { type: "submit", variant: "primary" },
              copy.snoozeResumeButton
            )
          ),
      h(
        "div",
        { className: "mq-snooze-extend" },
        h(
          "span",
          { className: "mq-snooze-extend-label" },
          copy.snoozeExtendLabel
        ),
        h(
          "div",
          { className: "mq-snooze-presets" },
          ...presets.map((days) =>
            h(
              "form",
              { action: actions.snooze, key: days, method: "post" },
              h("input", { name: "days", type: "hidden", value: String(days) }),
              h(
                Button,
                { type: "submit", variant: "secondary" },
                interpolateText(copy.snoozeExtendDaysButton, { days })
              )
            )
          )
        )
      )
    );
  }

  return h(
    "section",
    {
      "aria-labelledby": "mq-snooze-heading",
      className: "mq-pref-card mq-pref-card-tinted",
      ...langAttrs,
    },
    h("h2", { id: "mq-snooze-heading" }, copy.snoozeHeading),
    h(
      "p",
      null,
      interpolateText(copy.snoozeBody, {
        organization: preferences.organizationName,
      })
    ),
    h(
      "div",
      { className: "mq-snooze-presets" },
      ...presets.map((days) =>
        h(
          "form",
          { action: actions.snooze, key: days, method: "post" },
          h("input", { name: "days", type: "hidden", value: String(days) }),
          h(
            Button,
            { type: "submit", variant: "secondary" },
            interpolateText(copy.snoozeDaysButton, { days })
          )
        )
      )
    )
  );
};

const FrequencySection = ({
  actions,
  locale,
  preferences,
}: {
  readonly actions: PreferencesActions;
  readonly locale: RecipientLocale;
  readonly preferences: ContactPreferences;
}) => {
  if (
    preferences.optedOut ||
    preferences.preferenceCenterShowFrequency === false ||
    actions.frequency === undefined
  ) {
    return null;
  }

  const copy = preferenceRetentionCopy(locale);
  const current = preferences.emailFrequency ?? "all";

  const langAttrs = copy.isFallback
    ? { dir: copy.dir, lang: copy.resolvedLocale }
    : {};

  const options: readonly {
    readonly desc: string;
    readonly label: string;
    readonly value: EmailFrequency;
  }[] = [
    {
      desc: copy.frequencyAllDesc,
      label: copy.frequencyAllLabel,
      value: "all",
    },
    {
      desc: copy.frequencyWeeklyDesc,
      label: copy.frequencyWeeklyLabel,
      value: "weekly",
    },
    {
      desc: copy.frequencyMonthlyDesc,
      label: copy.frequencyMonthlyLabel,
      value: "monthly",
    },
  ];

  return h(
    "section",
    {
      "aria-labelledby": "mq-frequency-heading",
      className: "mq-pref-card",
      ...langAttrs,
    },
    h("h2", { id: "mq-frequency-heading" }, copy.frequencyHeading),
    h(
      "p",
      null,
      interpolateText(copy.frequencyBody, {
        organization: preferences.organizationName,
      })
    ),
    h(
      "form",
      { action: actions.frequency, method: "post" },
      h(
        "fieldset",
        { className: "mq-freq-fieldset" },
        ...options.map((option) =>
          h(
            "label",
            { className: "mq-freq-option", key: option.value },
            h("input", {
              defaultChecked: current === option.value,
              name: "frequency",
              type: "radio",
              value: option.value,
            }),
            h(
              "span",
              { className: "mq-freq-text" },
              h("span", { className: "mq-freq-label" }, option.label),
              h("span", { className: "mq-freq-desc" }, option.desc)
            )
          )
        )
      ),
      h(
        Button,
        { type: "submit", variant: "secondary" },
        copy.frequencySaveButton
      )
    )
  );
};

const TrackingPrivacySection = ({
  action,
  locale,
  preferences,
}: {
  readonly action: string | undefined;
  readonly locale: RecipientLocale;
  readonly preferences: ContactPreferences;
}) => {
  if (action === undefined) {
    return null;
  }

  const copy = trackingPrivacyCopy(locale);
  const trackingEnabled = isTrackingEnabled(preferences);

  return h(
    "section",
    {
      "aria-labelledby": "mq-tracking-privacy-heading",
      className: "mq-tracking-privacy",
      dir: copy.isFallback ? copy.dir : undefined,
      lang: copy.isFallback ? copy.resolvedLocale : undefined,
    },
    h("h2", { id: "mq-tracking-privacy-heading" }, copy.heading),
    h(
      "ul",
      { className: "mq-lists" },
      h(
        "li",
        null,
        h(
          "div",
          { className: "mq-list-head" },
          h(
            "span",
            { className: "mq-list-title" },
            h(Block, {
              className: "mq-list-block",
              kind: trackingEnabled ? "full" : "empty",
            }),
            h(
              "span",
              { className: "mq-list-name" },
              preferenceRetentionCopy(locale).privacyItemTitle
            )
          ),
          h(
            "span",
            { className: "mq-list-status" },
            trackingEnabled ? copy.onStatus : copy.offStatus
          )
        ),
        h(
          "p",
          { className: "mq-list-desc" },
          trackingEnabled ? copy.onDescription : copy.offDescription
        ),
        h(
          "form",
          { action, method: "post" },
          h("input", {
            name: "allow",
            type: "hidden",
            value: trackingEnabled ? "0" : "1",
          }),
          h(
            Button,
            { type: "submit", variant: "secondary" },
            trackingEnabled ? copy.turnOffButton : copy.allowButton
          )
        )
      )
    )
  );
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

const effectiveListStatus = (
  optedOut: boolean,
  status: PreferenceList["status"]
) => {
  if (!optedOut) {
    return status;
  }

  return status === "not_subscribed"
    ? ("not_subscribed" as const)
    : ("unsubscribed" as const);
};

/**
 * The Preference Center showing Snooze controls, public Topics and existing
 * Subscriptions, optional email frequency cadence, tracking privacy, and
 * Stop all marketing email — 100% functional without JavaScript.
 */
export const preferencesPage = (
  preferences: ContactPreferences,
  actions: PreferencesActions,
  notice?: PreferencesNotice,
  footer?: PublicPageFooter
) => {
  const locale = preferences.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
  const copy = publicPagesCopy(locale);

  const lists = preferences.lists.map((list) => ({
    ...list,
    status: effectiveListStatus(preferences.optedOut, list.status),
  }));

  const said = resolveNotice(
    preferences,
    lists,
    isTrackingEnabled(preferences),
    notice,
    copy,
    locale
  );

  const { organizationName } = preferences;

  const introTemplate = preferences.optedOut
    ? copy.preferences.optedOutIntro
    : copy.preferences.intro;

  const intro = h(
    "p",
    null,
    ...interpolateNodes(introTemplate, {
      email: h(Email, { address: preferences.email, key: "email" }),
      organization: organizationName,
    })
  );

  return page({
    body: h(
      Fragment,
      null,
      intro,
      said === undefined ? null : h(Notice, said),
      h(SnoozeSection, { actions, locale, preferences }),
      h(
        "ul",
        { className: "mq-lists" },
        ...lists.map((list) =>
          h(ListRow, {
            actions,
            copy,
            justChanged:
              said !== undefined &&
              notice !== undefined &&
              (notice.change === "subscribed" ||
                notice.change === "unsubscribed") &&
              list.id === notice.listId,
            key: list.id,
            list,
            locale,
          })
        )
      ),
      h(FrequencySection, { actions, locale, preferences }),
      h(TrackingPrivacySection, {
        action: actions.tracking,
        locale,
        preferences,
      }),
      preferences.optedOut
        ? null
        : h(StopAllForm, {
            action: actions.stopAll,
            locale,
            organizationName,
          })
    ),
    brandLogoUrl: preferences.brandLogoUrl,
    footer: withOrgNotices(footer, preferences),
    lead: h(
      "div",
      { "aria-hidden": true, className: "mq-quilt" },
      ...lists.map((list) =>
        h(Block, {
          className: "mq-quilt-block",
          key: list.id,
          kind: list.status === "subscribed" ? "full" : "empty",
        })
      )
    ),
    locale,
    sender: organizationName,
    tabTitle: notice?.change === "stopped" ? undefined : said?.text,
    title: preferences.optedOut
      ? copy.preferences.optedOutTitle
      : copy.preferences.title,
  });
};

/**
 * For a Contact with no Subscription to any List and no public Topics (for
 * example, an event-triggered Automation recipient). Still offers Snooze,
 * Frequency, Privacy, and Stop all marketing email.
 */
export const noListsPage = (
  preferences: ContactPreferences,
  actions: PreferencesActions,
  notice?: PreferencesNotice,
  footer?: PublicPageFooter
) => {
  const locale = preferences.recipientLocale ?? DEFAULT_RECIPIENT_LOCALE;
  const copy = publicPagesCopy(locale);
  const { organizationName } = preferences;

  const said = resolveNotice(
    preferences,
    [],
    isTrackingEnabled(preferences),
    notice,
    copy,
    locale
  );

  const bodyTemplate = preferences.optedOut
    ? copy.preferences.noListsOptedOutIntro
    : copy.preferences.noListsIntro;

  return page({
    block: preferences.optedOut ? "all" : "empty",
    body: h(
      Fragment,
      null,
      h(
        "p",
        null,
        ...interpolateNodes(bodyTemplate, {
          email: h(Email, { address: preferences.email, key: "email" }),
          organization: organizationName,
        })
      ),
      said === undefined ? null : h(Notice, said),
      h(SnoozeSection, { actions, locale, preferences }),
      h(FrequencySection, { actions, locale, preferences }),
      h(TrackingPrivacySection, {
        action: actions.tracking,
        locale,
        preferences,
      }),
      preferences.optedOut
        ? null
        : h(StopAllForm, {
            action: actions.stopAll,
            locale,
            organizationName,
          })
    ),
    brandLogoUrl: preferences.brandLogoUrl,
    footer: withOrgNotices(footer, preferences),
    locale,
    sender: organizationName,
    tabTitle: notice?.change === "stopped" ? undefined : said?.text,
    title: preferences.optedOut
      ? copy.preferences.optedOutTitle
      : copy.preferences.noListsTitle,
  });
};

/** For a link that was cut short, changed, or no longer names anyone. */
export const brokenPreferencesLinkPage = (
  footer?: PublicPageFooter,
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => {
  const copy = publicPagesCopy(locale);

  return page({
    block: "empty",
    body: h("p", null, copy.preferences.brokenLinkBody),
    footer,
    locale,
    title: copy.preferences.brokenLinkTitle,
  });
};

/** The step that failed on the preferences page. */
export type PreferencesStep =
  | "load"
  | "subscribe"
  | "unsubscribe"
  | "stop marketing";

const failedTitleOf = (step: PreferencesStep, locale: RecipientLocale) => {
  const { common } = publicPagesCopy(locale);

  if (step === "load") {
    return common.pageDidntLoad;
  }

  if (step === "stop marketing") {
    return common.stopMarketingFailed;
  }

  if (step === "subscribe") {
    return common.subscribeFailed;
  }

  return common.unsubscribeFailed;
};

/**
 * When the server failed. Nothing changed. Try again repeats the step: the
 * same post, with the same List, or loading the page again.
 */
export const failedPreferencesPage = (
  step: PreferencesStep,
  action: string,
  list = "",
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
        : h(
            "form",
            { action, method: "post" },
            h("input", { name: "list", type: "hidden", value: list }),
            h(
              Button,
              {
                className: "mq-public-action",
                type: "submit",
                variant: "primary",
              },
              copy.common.tryAgain
            )
          )
    ),
    footer,
    locale,
    title: failedTitleOf(step, locale),
  });
};

/** Shown when too many preference changes are submitted in a short window. */
export const rateLimitedPreferencesPage = (
  footer?: PublicPageFooter,
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => {
  const copy = publicPagesCopy(locale);

  return page({
    body: h("p", null, copy.preferences.rateLimitedBody),
    footer,
    locale,
    title: copy.preferences.rateLimitedTitle,
  });
};
