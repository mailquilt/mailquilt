import { Button, LinkButton } from "@cloudflare/kumo/components/button";
import type { ContactPreferences, PreferenceList } from "@repo/core";
import {
  DEFAULT_RECIPIENT_LOCALE,
  resolveEffectiveTrackingConsent,
} from "@repo/domain";
import type { RecipientLocale } from "@repo/domain";
import { createElement as h, Fragment } from "react";

import {
  interpolateNodes,
  interpolateText,
  publicPagesCopy,
  trackingPrivacyCopy,
} from "../public-pages/i18n.ts";
import type { PublicPagesCopy } from "../public-pages/i18n.ts";
import { Block, Email, page, StopAllForm } from "../public-pages/shell.ts";
import type { PublicPageFooter } from "../public-pages/shell.ts";

/** Where each form on the page posts, all carrying the link's token. */
export interface PreferencesActions {
  readonly subscribe: string;
  readonly unsubscribe: string;
  readonly stopAll: string;
  readonly tracking?: string | undefined;
}

/** What the Contact just changed, said at the top of the page they come back to. */
export type PreferencesNotice =
  | { readonly change: "subscribed" | "unsubscribed"; readonly listId: string }
  | { readonly change: "stopped" }
  | { readonly change: "tracking_on" }
  | { readonly change: "tracking_off" };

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

const resolveNotice = (
  lists: readonly PreferenceList[],
  optedOut: boolean,
  trackingEnabled: boolean,
  notice: PreferencesNotice | undefined,
  copy: PublicPagesCopy,
  locale: RecipientLocale
) => {
  if (notice === undefined) {
    return;
  }

  if (notice.change === "tracking_on") {
    if (!trackingEnabled) {
      return;
    }

    const privacyCopy = trackingPrivacyCopy(locale);

    return {
      dir: privacyCopy.isFallback ? privacyCopy.dir : undefined,
      lang: privacyCopy.isFallback ? privacyCopy.resolvedLocale : undefined,
      text: privacyCopy.noticeAllowed,
    } satisfies ResolvedNotice;
  }

  if (notice.change === "tracking_off") {
    if (trackingEnabled) {
      return;
    }

    const privacyCopy = trackingPrivacyCopy(locale);

    return {
      dir: privacyCopy.isFallback ? privacyCopy.dir : undefined,
      lang: privacyCopy.isFallback ? privacyCopy.resolvedLocale : undefined,
      text: privacyCopy.noticeTurnedOff,
    } satisfies ResolvedNotice;
  }

  if (notice.change === "stopped") {
    return optedOut
      ? ({ text: copy.preferences.noticeStopped } satisfies ResolvedNotice)
      : undefined;
  }

  const targetListId = notice.listId;
  const list = lists.find((candidate) => candidate.id === targetListId);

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
  copy: PublicPagesCopy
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

  return copy.preferences.statusUnsubscribed;
};

const ListRow = ({
  actions,
  copy,
  justChanged,
  list,
}: {
  readonly actions: PreferencesActions;
  readonly copy: PublicPagesCopy;
  readonly justChanged: boolean;
  readonly list: PreferenceList;
}) => {
  const isSubscribed = list.status === "subscribed";

  return h(
    "li",
    null,
    h(Block, {
      className: "mq-list-block",
      kind: isSubscribed ? "full" : "empty",
    }),
    h(
      "span",
      { className: "mq-list-text" },
      h("span", { className: "mq-list-name" }, list.name),
      h(
        "span",
        { className: "mq-list-status" },
        statusOf(list, justChanged, copy)
      )
    ),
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
    h(
      "div",
      { className: "mq-tracking-privacy-head" },
      h("h2", { id: "mq-tracking-privacy-heading" }, copy.heading),
      h(
        "div",
        { className: "mq-tracking-privacy-status" },
        h(Block, {
          className: "mq-list-block",
          kind: trackingEnabled ? "full" : "empty",
        }),
        h("span", null, trackingEnabled ? copy.onStatus : copy.offStatus)
      ),
      h(
        "p",
        { className: "mq-tracking-privacy-desc" },
        trackingEnabled ? copy.onDescription : copy.offDescription
      )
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
    privacyNoticeUrl: org.privacyNoticeUrl,
    showAbuseLink: footer?.showAbuseLink ?? false,
    stylesheet: footer?.stylesheet,
  };
};

/**
 * The Lists the Contact has a Subscription to, each with its own button,
 * which posts at once and comes back here, so it works without JavaScript.
 * With an Opt-out, every List shows as off, because none is sent until they
 * choose one again; subscribing to one lifts the Opt-out for that List alone.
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
    status: preferences.optedOut ? ("unsubscribed" as const) : list.status,
  }));

  const said = resolveNotice(
    lists,
    preferences.optedOut,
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
          })
        )
      ),
      preferences.optedOut
        ? null
        : h(StopAllForm, {
            action: actions.stopAll,
            locale,
            organizationName,
          }),
      h(TrackingPrivacySection, {
        action: actions.tracking,
        locale,
        preferences,
      })
    ),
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
 * For a Contact with no Subscription to any List (for example, an
 * event-triggered Automation recipient). Still offers the Organization-wide
 * Opt-out until they stop all marketing email.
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
    [],
    preferences.optedOut,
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
      preferences.optedOut
        ? null
        : h(StopAllForm, {
            action: actions.stopAll,
            locale,
            organizationName,
          }),
      h(TrackingPrivacySection, {
        action: actions.tracking,
        locale,
        preferences,
      })
    ),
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
