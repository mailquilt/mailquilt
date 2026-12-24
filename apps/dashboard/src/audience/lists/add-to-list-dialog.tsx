import { Banner } from "@cloudflare/kumo";
import type {
  AddedToList,
  ContactId,
  List,
  ListId,
  Organization,
} from "@repo/domain";
import { Array as Arr } from "effect";
import { useId, useMemo, useRef, useState } from "react";

import { matchApiError } from "../../api-errors.ts";
import { ActionDialog } from "../../layout/action-dialog.tsx";
import { SearchablePickerList } from "../../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../../layout/searchable-picker.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import { useAddToList } from "../audience-api.ts";
import { formatCount } from "../format.ts";
import {
  addToListDescription,
  doubleOptInAddedSentence,
  listPickerDetail,
} from "./list-copy.ts";

const contacts = (count: number) =>
  count === 1 ? "1 contact" : `${formatCount(count)} contacts`;

const people = (count: number, one: string, many: string) =>
  `${formatCount(count)} ${count === 1 ? one : many}`;

const addToListFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t add them. Check your connection, then try again.",
    overrides: {
      ContactNotFound:
        "One of the selected contacts no longer exists. Reload the page, then try again.",
      InsufficientScope:
        "You don’t have permission to add contacts to lists in this organization.",
      ListNotFound:
        "That list no longer exists. Reload the page, then try again.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const addedToListMessage = (result: AddedToList, list: List) => {
  const details = [
    doubleOptInAddedSentence(result.added, list),
    result.alreadySubscribed > 0
      ? `${people(result.alreadySubscribed, "was", "were")} already subscribed.`
      : null,
    result.leftUnsubscribed > 0
      ? `${people(result.leftUnsubscribed, "stays", "stay")} unsubscribed, as they chose.`
      : null,
    result.leftPending > 0
      ? `${people(result.leftPending, "still hasn’t", "still haven’t")} confirmed.`
      : null,
  ].filter((sentence) => sentence !== null);

  return {
    description: details.length === 0 ? undefined : details.join(" "),
    title:
      result.added === 0
        ? `Nobody new was added to ${list.name}`
        : `Added ${contacts(result.added)} to ${list.name}`,
  };
};

/**
 * Subscribes the selected Contacts to one List. Anyone who unsubscribed from
 * it, or hasn't confirmed, is left as they are, and the toast says so. The
 * selection stays, so the same Contacts can go on another List next. Give it
 * `useDialog`'s `key` and `handleExited`, so each opening starts with the first List.
 */
export const AddToListDialog = ({
  contactIds,
  finalFocus,
  lists,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  contactIds: readonly ContactId[];
  finalFocus: React.RefObject<HTMLElement | null>;
  lists: readonly List[];
  /** `useDialog`'s `handleExited`, so it starts fresh after each close. */
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
}) => {
  const add = useAddToList(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<ListId | undefined>(lists[0]?.id);
  const [displayCount, setDisplayCount] = useState(contactIds.length);

  if (contactIds.length > 0 && contactIds.length !== displayCount) {
    setDisplayCount(contactIds.length);
  }

  const options = useMemo<readonly SearchablePickerOption[]>(
    () =>
      lists.map((candidate) => ({
        detail: listPickerDetail(candidate),
        id: candidate.id,
        label: candidate.name,
      })),
    [lists]
  );

  const list = lists.find((candidate) => candidate.id === chosen) ?? lists[0];
  const selectedId = list?.id;

  return (
    <ActionDialog
      actionLabel="Add to list"
      busy={add.isPending}
      description={addToListDescription(list)}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={searchInputRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={`Add ${contacts(displayCount)} to a list`}
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();

          if (
            !Arr.isReadonlyArrayNonEmpty(contactIds) ||
            list === undefined ||
            add.isPending
          ) {
            return;
          }

          add.mutate(
            { contactIds, listId: list.id },
            {
              onSuccess: (result) => {
                onOpenChange(false);
                toasts.add(addedToListMessage(result, list));
              },
            }
          );
        }}
      >
        {add.isError ? (
          <Banner
            role="alert"
            title={addToListFailureMessage(add.error)}
            variant="error"
          />
        ) : null}
        <SearchablePickerList
          emptyMessage={
            lists.length === 0 ? "No lists yet" : "No matching lists"
          }
          inputRef={searchInputRef}
          itemPlural="lists"
          itemSingular="list"
          label="Lists"
          maxHeight={240}
          mode="single"
          onSelect={(value) => {
            const matched = lists.find((candidate) => candidate.id === value);
            setChosen(matched?.id);

            if (add.isError) {
              add.reset();
            }
          }}
          options={options}
          searchPlaceholder="Search lists"
          value={selectedId}
        />
      </form>
    </ActionDialog>
  );
};
