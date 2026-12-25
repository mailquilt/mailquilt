import { Button, LinkButton } from "@cloudflare/kumo/components/button";
import type { ContactPreferences, PreferenceList } from "@repo/core";
import { createElement as h, Fragment } from "react";

import { Block, Email, page, StopAllForm } from "../public-pages/shell.ts";
import type { PublicPageFooter } from "../public-pages/shell.ts";

/** Where each form on the page posts, all carrying the link's token. */
export interface PreferencesActions {
  readonly subscribe: string;
  readonly unsubscribe: string;
  readonly stopAll: string;
}

/** What the Contact just changed, said at the top of the page they come back to. */
export type PreferencesNotice =
  | { readonly change: "subscribed" | "unsubscribed"; readonly listId: string }
  | { readonly change: "stopped" };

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

const Notice = ({ text }: { readonly text: string }) =>
  h(
    "div",
    { className: "mq-notice", role: "status" },
    h(Check),
    h("p", null, text)
  );

const noticeText = (
  lists: readonly PreferenceList[],
  optedOut: boolean,
  notice: PreferencesNotice | undefined
) => {
  if (notice === undefined) {
    return;
  }

  if (notice.change === "stopped") {
    return optedOut ? "You’ve stopped all marketing email." : undefined;
  }

  const list = lists.find((candidate) => candidate.id === notice.listId);

  if (list === undefined) {
    return;
  }

  if (notice.change === "subscribed" && list.status === "subscribed") {
    return `You’re subscribed to ${list.name}.`;
  }

  if (notice.change === "unsubscribed" && list.status === "unsubscribed") {
    return `You’re unsubscribed from ${list.name}.`;
  }
};

const statusOf = (list: PreferenceList, justChanged: boolean) => {
  if (justChanged) {
    return list.status === "subscribed"
      ? "Subscribed just now"
      : "Unsubscribed just now";
  }

  if (list.status === "subscribed") {
    return "You get these";
  }

  if (list.status === "pending") {
    return "Waiting for confirmation";
  }

  return "You don’t get these";
};

const ListRow = ({
  actions,
  justChanged,
  list,
}: {
  readonly actions: PreferencesActions;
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
      h("span", { className: "mq-list-status" }, statusOf(list, justChanged))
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
          "aria-label": `${isSubscribed ? "Unsubscribe from" : "Subscribe to"} ${list.name}`,
          type: "submit",
          variant: "secondary",
        },
        isSubscribed ? "Unsubscribe" : "Subscribe"
      )
    )
  );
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
  const lists = preferences.lists.map((list) => ({
    ...list,
    status: preferences.optedOut ? ("unsubscribed" as const) : list.status,
  }));

  const said = noticeText(lists, preferences.optedOut, notice);
  const { organizationName } = preferences;

  const intro = preferences.optedOut
    ? h(
        "p",
        null,
        `${organizationName} won’t send newsletters or offers to `,
        h(Email, { address: preferences.email }),
        ". Subscribe to a list to get that list again, and nothing else."
      )
    : h(
        "p",
        null,
        `The lists ${organizationName} sends to `,
        h(Email, { address: preferences.email }),
        "."
      );

  return page({
    body: h(
      Fragment,
      null,
      intro,
      said === undefined ? null : h(Notice, { text: said }),
      h(
        "ul",
        { className: "mq-lists" },
        ...lists.map((list) =>
          h(ListRow, {
            actions,
            justChanged:
              said !== undefined &&
              notice !== undefined &&
              notice.change !== "stopped" &&
              list.id === notice.listId,
            key: list.id,
            list,
          })
        )
      ),
      preferences.optedOut
        ? null
        : h(StopAllForm, { action: actions.stopAll, organizationName })
    ),
    footer,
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
    sender: organizationName,
    tabTitle: notice?.change === "stopped" ? undefined : said,
    title: preferences.optedOut
      ? "You’ve stopped all marketing email"
      : "Choose what you get",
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
  const { organizationName } = preferences;
  const said = noticeText([], preferences.optedOut, notice);

  return page({
    block: preferences.optedOut ? "all" : "empty",
    body: h(
      Fragment,
      null,
      preferences.optedOut
        ? h(
            "p",
            null,
            `${organizationName} won’t send newsletters or offers to `,
            h(Email, { address: preferences.email }),
            " again."
          )
        : h(
            "p",
            null,
            `${organizationName} doesn’t send any lists to `,
            h(Email, { address: preferences.email }),
            "."
          ),
      said === undefined ? null : h(Notice, { text: said }),
      preferences.optedOut
        ? null
        : h(StopAllForm, { action: actions.stopAll, organizationName })
    ),
    footer,
    sender: organizationName,
    tabTitle: notice?.change === "stopped" ? undefined : said,
    title: preferences.optedOut
      ? "You’ve stopped all marketing email"
      : "You’re not on any lists",
  });
};

/** For a link that was cut short, changed, or no longer names anyone. */
export const brokenPreferencesLinkPage = (footer?: PublicPageFooter) =>
  page({
    block: "empty",
    body: h(
      "p",
      null,
      "It may have been cut short when it was copied. Open it again from the email, or use the link in a newer email from the same sender."
    ),
    footer,
    title: "This preferences link doesn’t work",
  });

/** The step that failed on the preferences page. */
export type PreferencesStep =
  | "load"
  | "subscribe"
  | "unsubscribe"
  | "stop marketing";

const FAILED_TITLES: Readonly<Record<PreferencesStep, string>> = {
  load: "This page didn’t load",
  "stop marketing": "Stopping marketing email didn’t work",
  subscribe: "Subscribing didn’t work",
  unsubscribe: "Unsubscribing didn’t work",
};

/**
 * When the server failed. Nothing changed. Try again repeats the step: the
 * same post, with the same List, or loading the page again.
 */
export const failedPreferencesPage = (
  step: PreferencesStep,
  action: string,
  list = "",
  footer?: PublicPageFooter
) =>
  page({
    body: h(
      Fragment,
      null,
      h("p", null, "Nothing changed. Try again in a moment."),
      step === "load"
        ? h(
            LinkButton,
            { className: "mq-public-action", href: action, variant: "primary" },
            "Try again"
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
              "Try again"
            )
          )
    ),
    footer,
    title: FAILED_TITLES[step],
  });

/** Shown when too many preference changes are submitted in a short window. */
export const rateLimitedPreferencesPage = (footer?: PublicPageFooter) =>
  page({
    body: h(
      "p",
      null,
      "Too many changes were submitted. Wait a moment, then try again."
    ),
    footer,
    title: "Slow down for a moment",
  });
