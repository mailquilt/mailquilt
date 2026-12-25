import { Banner } from "@cloudflare/kumo";
import { MAX_TAGS_PER_CONTACT } from "@repo/domain";
import type {
  ContactId,
  ContactsTagged,
  ContactsUntagged,
  Organization,
  Tag,
  TagId,
} from "@repo/domain";
import { Array as Arr } from "effect";
import { useId, useMemo, useRef, useState } from "react";

import { matchApiError } from "../../api-errors.ts";
import { ActionDialog } from "../../layout/action-dialog.tsx";
import { SearchablePickerList } from "../../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../../layout/searchable-picker.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import { useAttachTagsBulk, useDetachTagsBulk } from "../audience-api.ts";
import { formatCount } from "../format.ts";

const contacts = (count: number) =>
  count === 1 ? "1 contact" : `${formatCount(count)} contacts`;

const bulkTagFailureMessage = (mode: "attach" | "detach", error: Error) =>
  matchApiError(error, {
    fallback:
      mode === "attach"
        ? "Mailquilt couldn’t tag those contacts. Check your connection, then try again."
        : "Mailquilt couldn’t untag those contacts. Check your connection, then try again.",
    overrides: {
      ContactNotFound:
        "One of the selected contacts no longer exists. Reload the page, then try again.",
      ContactTagLimitReached: `One of the selected contacts would exceed the limit of ${MAX_TAGS_PER_CONTACT} tags. Remove a tag first or select fewer tags.`,
      InsufficientScope:
        "You don’t have permission to tag contacts in this organization.",
      OrganizationNotFound: "This organization is no longer available.",
      TagNotFound:
        "One of the selected tags no longer exists. Reload the page, then try again.",
    },
  });

const attachedToast = (result: ContactsTagged) => {
  if (result.attached === 0) {
    return {
      title: "All selected contacts already had those tags",
    };
  }

  return {
    description:
      result.alreadyAttached > 0
        ? `${formatCount(result.alreadyAttached)} ${result.alreadyAttached === 1 ? "pair was" : "pairs were"} already tagged.`
        : undefined,
    title: `Applied ${result.attached} ${result.attached === 1 ? "tag" : "tags"}`,
  };
};

const detachedToast = (result: ContactsUntagged) => {
  if (result.detached === 0) {
    return {
      title: "None of the selected contacts had those tags",
    };
  }

  return {
    description:
      result.notAttached > 0
        ? `${formatCount(result.notAttached)} ${result.notAttached === 1 ? "pair wasn’t" : "pairs weren’t"} tagged.`
        : undefined,
    title: `Removed ${result.detached} ${result.detached === 1 ? "tag" : "tags"}`,
  };
};

const bulkActionLabel = (mode: "attach" | "detach", count: number) => {
  const unit = count === 1 ? "tag" : "tags";

  if (mode === "attach") {
    return count === 0 ? "Apply tags" : `Apply ${count} ${unit}`;
  }

  return count === 0 ? "Remove tags" : `Remove ${count} ${unit}`;
};

/**
 * Bulk-attaches or bulk-detaches one or more Tags across the selected Contacts
 * (up to 50 Contacts per request) using a virtualized multi-select picker.
 */
export const BulkTagsDialog = ({
  contactIds,
  finalFocus,
  mode,
  onExited,
  onOpenChange,
  open,
  organization,
  tags,
}: {
  contactIds: readonly ContactId[];
  finalFocus: React.RefObject<HTMLElement | null>;
  mode: "attach" | "detach";
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
  tags: readonly Tag[];
}) => {
  const attach = useAttachTagsBulk(organization.id);
  const detach = useDetachTagsBulk(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<readonly TagId[]>([]);
  const [validationError, setValidationError] = useState<string | undefined>();
  const [displayCount, setDisplayCount] = useState(contactIds.length);

  if (contactIds.length > 0 && contactIds.length !== displayCount) {
    setDisplayCount(contactIds.length);
  }

  const mutation = mode === "attach" ? attach : detach;

  const atLimit = picked.length >= MAX_TAGS_PER_CONTACT;

  const options = useMemo<readonly SearchablePickerOption[]>(
    () =>
      tags.map((tag) => ({
        detail: formatCount(tag.contactCount),
        disabled: atLimit && !picked.includes(tag.id),
        id: tag.id,
        label: tag.name,
      })),
    [atLimit, picked, tags]
  );

  const toggleTag = (id: string) => {
    const matched = tags.find((item) => item.id === id);

    if (matched === undefined) {
      return;
    }

    if (mutation.isError) {
      mutation.reset();
    }

    if (!picked.includes(matched.id) && picked.length >= MAX_TAGS_PER_CONTACT) {
      setValidationError(
        `You can select at most ${MAX_TAGS_PER_CONTACT} tags at a time.`
      );

      return;
    }

    setValidationError(undefined);

    setPicked((current) =>
      current.includes(matched.id)
        ? current.filter((item) => item !== matched.id)
        : [...current, matched.id]
    );
  };

  const title =
    mode === "attach"
      ? `Tag ${contacts(displayCount)}`
      : `Untag ${contacts(displayCount)}`;

  const description =
    mode === "attach"
      ? "Applies the chosen tags to the selected contacts, up to 50 per request."
      : "Removes the chosen tags from the selected contacts, up to 50 per request.";

  const actionLabel = bulkActionLabel(mode, picked.length);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (mutation.isPending || !Arr.isReadonlyArrayNonEmpty(contactIds)) {
      return;
    }

    if (!Arr.isReadonlyArrayNonEmpty(picked)) {
      setValidationError("Select at least one tag.");

      return;
    }

    if (picked.length > MAX_TAGS_PER_CONTACT) {
      setValidationError(
        `You can select at most ${MAX_TAGS_PER_CONTACT} tags at a time.`
      );

      return;
    }

    if (mode === "attach") {
      attach.mutate(
        { contactIds, tagIds: picked },
        {
          onSuccess: (result) => {
            onOpenChange(false);
            toasts.add(attachedToast(result));
          },
        }
      );

      return;
    }

    detach.mutate(
      { contactIds, tagIds: picked },
      {
        onSuccess: (result) => {
          onOpenChange(false);
          toasts.add(detachedToast(result));
        },
      }
    );
  };

  return (
    <ActionDialog
      actionLabel={actionLabel}
      busy={mutation.isPending}
      description={description}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={searchInputRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={title}
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        {mutation.isError ? (
          <Banner
            role="alert"
            title={bulkTagFailureMessage(mode, mutation.error)}
            variant="error"
          />
        ) : null}
        {validationError === undefined ? null : (
          <Banner role="alert" title={validationError} variant="error" />
        )}
        <SearchablePickerList
          emptyMessage="No matching tags"
          inputRef={searchInputRef}
          itemPlural="tags"
          itemSingular="tag"
          label="Tags"
          maxHeight={240}
          mode="multiple"
          onSelect={toggleTag}
          options={options}
          searchPlaceholder="Search tags"
          values={picked}
        />
        {picked.length === 0 ? null : (
          <div className="flex items-center justify-between text-xs text-kumo-subtle">
            <span className="tabular-nums">
              {picked.length} of {MAX_TAGS_PER_CONTACT}{" "}
              {picked.length === 1 ? "tag" : "tags"} selected
            </span>
            <button
              className="inline-flex min-h-6 cursor-pointer items-center rounded px-1.5 font-medium text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-kumo-focus"
              onClick={() => {
                setPicked([]);
                searchInputRef.current?.focus();
              }}
              type="button"
            >
              Clear selection
            </button>
          </div>
        )}
      </form>
    </ActionDialog>
  );
};
