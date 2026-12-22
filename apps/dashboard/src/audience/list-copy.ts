import type { List, Subscription } from "@repo/domain";

import { formatCount } from "./format.ts";

const listFormatter = new Intl.ListFormat("en");

const formatListNames = (names: readonly string[]) =>
  listFormatter.format(names);

/**
 * Concise picker option detail pairing subscriber count with opt-in mode so
 * members always know whether choosing a List triggers confirmation emails.
 */
export const listPickerDetail = (list: List) =>
  `${formatCount(list.subscriptions.subscribed)} subscribed · ${list.doubleOptIn ? "Double opt-in" : "Single opt-in"}`;

/**
 * Summary notice shown above "Start import" when one or more selected target
 * Lists use double opt-in.
 */
export const importDoubleOptInSummary = (lists: readonly List[]) => {
  const doubleOptInNames: string[] = [];

  for (const list of lists) {
    if (list.doubleOptIn) {
      doubleOptInNames.push(list.name);
    }
  }

  if (doubleOptInNames.length === 0) {
    return null;
  }

  return `Double opt-in is on for ${formatListNames(doubleOptInNames)}: eligible new contacts will stay Pending and receive confirmation emails.`;
};

/**
 * Helper copy explaining what happens when a Contact is added to the given
 * Lists in `AddContactDialog`.
 */
export const addContactListsDescription = (lists: readonly List[]) => {
  const hasDoubleOptIn = lists.some((list) => list.doubleOptIn);
  const hasSingleOptIn = lists.some((list) => !list.doubleOptIn);

  if (hasDoubleOptIn && hasSingleOptIn) {
    return "Optional. Single opt-in lists subscribe right away. Contacts added to double opt-in lists stay Pending until they click their confirmation link.";
  }

  if (hasDoubleOptIn) {
    return "Optional. Contacts added to double opt-in lists stay Pending until they click their confirmation link.";
  }

  return "Optional. They’ll get the campaigns sent to these lists.";
};

/**
 * Dialog description for `AddToListDialog`, tailored to whether the chosen
 * List uses double opt-in.
 */
export const addToListDescription = (list: List | undefined) =>
  list?.doubleOptIn
    ? "Contacts added to double opt-in lists stay Pending until they click their confirmation link. Anyone who unsubscribed from it stays unsubscribed."
    : "They’ll get the campaigns sent to the list you choose. Anyone who unsubscribed from it stays unsubscribed.";

/**
 * Toast description after creating a Contact with initial Lists, distinguishing
 * immediate Subscriptions from pending double opt-in confirmation emails.
 */
export const addedContactListsDescription = (
  lists: readonly List[],
  subscriptions: readonly Subscription[] = []
) => {
  const statusByListId = new Map(
    subscriptions.map((subscription) => [
      subscription.listId,
      subscription.status,
    ])
  );

  const subscribedNames: string[] = [];
  const pendingNames: string[] = [];

  for (const list of lists) {
    const status = statusByListId.get(list.id);

    if (status === "pending" || (status === undefined && list.doubleOptIn)) {
      pendingNames.push(list.name);
    } else if (
      status === "subscribed" ||
      (status === undefined && !list.doubleOptIn)
    ) {
      subscribedNames.push(list.name);
    }
  }

  const sentences = [
    subscribedNames.length > 0
      ? `Subscribed to ${formatListNames(subscribedNames)}.`
      : null,
    pendingNames.length > 0
      ? `Sent a confirmation email for ${formatListNames(pendingNames)}.`
      : null,
  ].filter((sentence) => sentence !== null);

  return sentences.length === 0 ? undefined : sentences.join(" ");
};

/**
 * Sentence describing the confirmation email sent when Contacts are added to a
 * double opt-in List, or `null` for single opt-in Lists or when nobody was added.
 */
export const doubleOptInAddedSentence = (added: number, list: List) => {
  if (!list.doubleOptIn || added <= 0) {
    return null;
  }

  return added === 1
    ? `Sent a confirmation email for ${list.name}.`
    : `Sent confirmation emails for ${list.name}.`;
};
