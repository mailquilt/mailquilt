import type { ReactNode } from "react";

/** Full server-rendered recipient copy for `/unsubscribe`, `/preferences`, `/confirm`, and `/subscribe`. */
export interface PublicPagesCopy {
  readonly common: {
    readonly confirmFailed: string;
    readonly listAnd: string;
    readonly listMore: string;
    readonly managePreferences: string;
    readonly nothingChanged: string;
    readonly pageDidntLoad: string;
    readonly stopAllButton: string;
    readonly stopAllPrompt: string;
    readonly stopMarketingFailed: string;
    readonly subscribeFailed: string;
    readonly theseEmails: string;
    readonly tryAgain: string;
    readonly unsubscribeFailed: string;
  };
  readonly confirm: {
    readonly brokenLinkBody: string;
    readonly brokenLinkTitle: string;
    readonly confirmBody: string;
    readonly confirmButton: string;
    readonly confirmedBody: string;
    readonly confirmedTitle: string;
    readonly confirmOptedOutNote: string;
    readonly confirmTitle: string;
    readonly unsubscribedBody: string;
    readonly unsubscribedTitle: string;
  };
  readonly preferences: {
    readonly brokenLinkBody: string;
    readonly brokenLinkTitle: string;
    readonly intro: string;
    readonly noListsIntro: string;
    readonly noListsOptedOutIntro: string;
    readonly noListsTitle: string;
    readonly noticeStopped: string;
    readonly noticeSubscribed: string;
    readonly noticeUnsubscribed: string;
    readonly optedOutIntro: string;
    readonly optedOutTitle: string;
    readonly rateLimitedBody: string;
    readonly rateLimitedTitle: string;
    readonly statusPending: string;
    readonly statusSubscribed: string;
    readonly statusSubscribedNow: string;
    readonly statusUnsubscribed: string;
    readonly statusUnsubscribedNow: string;
    readonly subscribeAriaLabel: string;
    readonly subscribeButton: string;
    readonly title: string;
    readonly unsubscribeAriaLabel: string;
    readonly unsubscribeButton: string;
  };
  readonly signup: {
    readonly blockedCatchAllError: string;
    readonly blockedDisposableError: string;
    readonly blockedInvalidError: string;
    readonly blockedNoMxError: string;
    readonly blockedRoleError: string;
    readonly blockedUnknownError: string;
    readonly captchaFailedError: string;
    readonly defaultButtonLabel: string;
    readonly defaultSuccessDouble: string;
    readonly defaultSuccessSingle: string;
    readonly emailLabel: string;
    readonly emailPlaceholder: string;
    readonly honeypotLabel: string;
    readonly invalidEmailError: string;
    readonly notFoundBody: string;
    readonly notFoundTitle: string;
    readonly rateLimitedBody: string;
    readonly rateLimitedTitle: string;
    readonly spamHint: string;
    readonly submittedTabTitle: string;
    readonly submittedTitleDouble: string;
    readonly submittedTitleSingle: string;
    readonly typoDidYouMean: string;
    readonly typoKeep: string;
    readonly typoUpdatedTo: string;
    readonly typoUseDomain: string;
  };
  readonly unsubscribe: {
    readonly brokenLinkBody: string;
    readonly brokenLinkTitle: string;
    readonly confirmBody: string;
    readonly confirmOptOutBody: string;
    readonly confirmOptOutTitle: string;
    readonly confirmTitle: string;
    readonly noActiveListsBody: string;
    readonly noActiveListsTitle: string;
    readonly stoppedAllBody: string;
    readonly stoppedAllTitle: string;
    readonly unsubscribeButton: string;
    readonly unsubscribedBody: string;
    readonly unsubscribedTitle: string;
  };
}

const TOKEN_PATTERN = /\{(?<key>[a-zA-Z0-9_]+)\}/gu;

/** Replaces `{key}` placeholders in `template` with string values. */
export const interpolateText = (
  template: string,
  values: Readonly<Record<string, string | number>>
) =>
  template.replaceAll(TOKEN_PATTERN, (full, key: string) =>
    Object.hasOwn(values, key) ? String(values[key]) : full
  );

/**
 * Splits `template` on `{key}` placeholders and substitutes ReactNode values so
 * elements like `<Email />` or `<strong>` sit in each language's natural word order.
 */
export const interpolateNodes = (
  template: string,
  values: Readonly<Record<string, ReactNode>>
) => {
  const nodes: ReactNode[] = [];
  let cursor = 0;

  for (const match of template.matchAll(TOKEN_PATTERN)) {
    const start = match.index;
    const key = match.groups?.key;

    if (start > cursor) {
      nodes.push(template.slice(cursor, start));
    }

    if (key !== undefined && Object.hasOwn(values, key)) {
      nodes.push(values[key]);
    } else {
      nodes.push(match[0]);
    }

    cursor = start + match[0].length;
  }

  if (cursor < template.length) {
    nodes.push(template.slice(cursor));
  }

  return nodes;
};
