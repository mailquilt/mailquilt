import {
  MAX_TAG_NAME_LENGTH,
  MAX_TAGS_PER_CONTACT,
  MAX_TAGS_PER_ORGANIZATION,
} from "@repo/domain";
import type { Contact, Organization, Tag, TagId } from "@repo/domain";
import { useMemo, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../../api-errors.ts";
import { useT } from "../../i18n/i18n-context.tsx";
import { PlusIcon, XIcon } from "../../icons/icons.tsx";
import { SearchablePicker } from "../../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../../layout/searchable-picker.tsx";
import { useConfirmationToast, useProblemToast } from "../../layout/toast.tsx";
import { useAttachTag, useCreateTag, useDetachTag } from "../audience-api.ts";

const EMPTY_PENDING_NAMES: readonly string[] = [];

const attachFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t add that tag. Check your connection, then try again.",
    overrides: {
      ContactNotFound:
        "This contact no longer exists. Reload the page, then try again.",
      ContactTagLimitReached: `Contacts can have at most ${MAX_TAGS_PER_CONTACT} tags. Remove one before adding another.`,
      InsufficientScope:
        "You don’t have permission to tag contacts in this organization.",
      OrganizationNotFound: "This organization is no longer available.",
      TagNotFound:
        "That tag no longer exists. Reload the page, then try again.",
    },
  });

const detachFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t remove that tag. Check your connection, then try again.",
    overrides: {
      ContactNotFound:
        "This contact no longer exists. Reload the page, then try again.",
      InsufficientScope:
        "You don’t have permission to untag contacts in this organization.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const createInlineFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t create that tag. Check your connection, then try again.",
    overrides: {
      InsufficientScope:
        "You don’t have permission to create tags in this organization.",
      OrganizationNotFound: "This organization is no longer available.",
      TagAlreadyExists:
        "That tag already exists. Pick it from the list instead.",
    },
  });

/**
 * Displays a Contact's attached Tags as square-cornered 4px chips with quick
 * removal and a floating `+ Add tag` searchable virtualized popover (with
 * inline creation). Use `variant="card"` (default) for the open hairline
 * section on Contact detail pages and `variant="embedded"` inside dialogs.
 */
export const ContactTagsCard = ({
  contact,
  disabled = false,
  organization,
  staged,
  tags,
  variant = "card",
}: {
  contact: Contact;
  disabled?: boolean;
  organization: Organization;
  staged?: {
    readonly onAttach: (tag: Contact["tags"][number]) => void;
    readonly onCreate?: (name: string) => void;
    readonly onDetach: (tagId: TagId) => void;
    readonly onRemovePendingNew?: (name: string) => void;
    readonly pendingNewNames?: readonly string[];
    readonly tags: readonly Contact["tags"][number][];
  };
  tags: readonly Tag[];
  variant?: "card" | "embedded";
}) => {
  const t = useT("audience");
  const attach = useAttachTag(organization.id);
  const detach = useDetachTag(organization.id);
  const create = useCreateTag(organization.id);
  const confirmToast = useConfirmationToast();

  const displayedTags = staged === undefined ? contact.tags : staged.tags;
  const pendingNewNames = staged?.pendingNewNames ?? EMPTY_PENDING_NAMES;

  const problemToast = useProblemToast(
    `contact-tags-${contact.id}`,
    `${contact.id}-${displayedTags.length}-${pendingNewNames.length}-${tags.length}`
  );

  const [pickerOpen, setPickerOpen] = useState(false);
  const [pendingTagId, setPendingTagId] = useState<TagId | undefined>();
  const chipsRef = useRef<HTMLDivElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);

  const focusNextChipOrAdd = (clicked: HTMLButtonElement) => {
    const container = chipsRef.current;

    if (container === null) {
      addButtonRef.current?.focus();

      return;
    }

    const buttons = [
      ...container.querySelectorAll<HTMLButtonElement>(".mq-tag-chip-remove"),
    ];

    const clickedIndex = buttons.indexOf(clicked);
    let nextEnabled: HTMLButtonElement | undefined;
    let prevEnabled: HTMLButtonElement | undefined;

    for (const [index, button] of buttons.entries()) {
      if (button.disabled) {
        continue;
      }

      if (index < clickedIndex) {
        prevEnabled = button;
      } else if (index > clickedIndex && nextEnabled === undefined) {
        nextEnabled = button;
      }
    }

    const target = nextEnabled ?? prevEnabled ?? addButtonRef.current;
    target?.focus();
  };

  const attachedIds = useMemo(
    () => new Set(displayedTags.map((item) => item.id)),
    [displayedTags]
  );

  const existingByLowerName = useMemo(() => {
    const map = new Map<string, Tag | undefined>();

    for (const item of tags) {
      map.set(item.name.toLowerCase(), item);
    }

    for (const pendingName of pendingNewNames) {
      map.set(pendingName.toLowerCase(), undefined);
    }

    return map;
  }, [pendingNewNames, tags]);

  const availableOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      tags
        .filter((item) => !attachedIds.has(item.id))
        .map((item) => ({
          detail: t("contactTagsAddLabel"),
          id: item.id,
          label: item.name,
        })),
    [attachedIds, t, tags]
  );

  const totalDisplayed = displayedTags.length + pendingNewNames.length;
  const atLimit = totalDisplayed >= MAX_TAGS_PER_CONTACT;
  const busy = disabled || attach.isPending || create.isPending;

  const handleAttach = (tagId: TagId, tagName: string) => {
    if (busy || atLimit) {
      return;
    }

    problemToast.clear();

    if (staged !== undefined) {
      staged.onAttach({ id: tagId, name: tagName });

      return;
    }

    attach.mutate(
      { contactId: contact.id, tagId },
      {
        onError: (error) => {
          problemToast.show({ title: attachFailureMessage(error) });
        },
        onSuccess: () => {
          confirmToast.add({ title: `Added “${tagName}”` });
        },
      }
    );
  };

  const handleDetach = (tagId: TagId, tagName: string) => {
    if (staged !== undefined) {
      problemToast.clear();
      staged.onDetach(tagId);

      return;
    }

    if (detach.isPending) {
      return;
    }

    problemToast.clear();
    setPendingTagId(tagId);

    detach.mutate(
      { contactId: contact.id, tagId },
      {
        onError: (error) => {
          problemToast.show({ title: detachFailureMessage(error) });
        },
        onSettled: () => {
          setPendingTagId(undefined);
        },
        onSuccess: () => {
          confirmToast.add({ title: `Removed “${tagName}”` });
        },
      }
    );
  };

  const handleCreateAndAttach = (rawName: string) => {
    if (busy || atLimit) {
      return;
    }

    const trimmed = rawName.trim();

    if (trimmed === "" || trimmed.length > MAX_TAG_NAME_LENGTH) {
      return;
    }

    problemToast.clear();

    if (staged?.onCreate !== undefined) {
      staged.onCreate(trimmed);

      return;
    }

    create.mutate(trimmed, {
      onError: (error) => {
        if (isApiErrorTag(error, "TagLimitReached")) {
          problemToast.show({
            description: "Delete an unused tag before creating another.",
            title: `Tag limit reached (${MAX_TAGS_PER_ORGANIZATION} of ${MAX_TAGS_PER_ORGANIZATION})`,
          });

          return;
        }

        problemToast.show({ title: createInlineFailureMessage(error) });
      },
      onSuccess: (created) => {
        handleAttach(created.id, created.name);
      },
    });
  };

  const header = (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <span className="text-base font-medium text-kumo-strong">
        {t("contactTagsHeading")}{" "}
        <span className="font-normal text-kumo-subtle tabular-nums">
          {t("contactTagsCountOf", {
            count: totalDisplayed,
            max: MAX_TAGS_PER_CONTACT,
          })}
        </span>
      </span>
      <span className="text-sm text-kumo-subtle">{t("contactTagsNote")}</span>
    </div>
  );

  const chips = (
    <div className="flex flex-wrap items-center gap-1.5" ref={chipsRef}>
      {displayedTags.map((tag) => (
        <span className="mq-tag-chip" key={tag.id}>
          <span className="truncate">{tag.name}</span>
          <button
            aria-label={t("contactTagsRemoveAria", { name: tag.name })}
            className="mq-tag-chip-remove"
            disabled={disabled || pendingTagId === tag.id}
            onClick={(event) => {
              focusNextChipOrAdd(event.currentTarget);
              handleDetach(tag.id, tag.name);
            }}
            type="button"
          >
            <XIcon aria-hidden="true" className="size-3" />
          </button>
        </span>
      ))}
      {pendingNewNames.map((name) => (
        <span className="mq-tag-chip" key={`pending:${name.toLowerCase()}`}>
          <span className="truncate">{name}</span>
          <button
            aria-label={t("contactTagsRemoveAria", { name })}
            className="mq-tag-chip-remove"
            disabled={disabled}
            onClick={(event) => {
              focusNextChipOrAdd(event.currentTarget);
              staged?.onRemovePendingNew?.(name);
            }}
            type="button"
          >
            <XIcon aria-hidden="true" className="size-3" />
          </button>
        </span>
      ))}
      <SearchablePicker
        align="start"
        closeOnSelect
        createAction={(query) => {
          const trimmed = query.trim();

          if (
            trimmed === "" ||
            trimmed.length > MAX_TAG_NAME_LENGTH ||
            existingByLowerName.has(trimmed.toLowerCase())
          ) {
            return;
          }

          return {
            disabled: busy || atLimit,
            hint: "Enter",
            label: t("contactTagsCreateAction", { name: trimmed }),
            onSelect: () => handleCreateAndAttach(trimmed),
          };
        }}
        disabled={atLimit || busy}
        emptyMessage={
          tags.length === 0
            ? t("contactTagsEmptyCreate")
            : t("contactTagsEmptyMatch")
        }
        itemPlural="tags"
        itemSingular="tag"
        label={t("actionAddTag")}
        maxHeight={220}
        mode="single"
        onOpenChange={setPickerOpen}
        onSelect={(id) => {
          const target = tags.find((item) => item.id === id);

          if (target !== undefined) {
            handleAttach(target.id, target.name);
          }
        }}
        open={pickerOpen}
        options={availableOptions}
        searchPlaceholder={t("contactTagsSearchPlaceholder")}
        side="bottom"
        trigger={
          <button
            aria-label={t("actionAddTag")}
            className="mq-press inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-sm border border-(--mq-control-border) bg-kumo-control px-2.5 text-sm font-medium text-kumo-strong hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-50"
            disabled={atLimit || busy}
            ref={addButtonRef}
            type="button"
          >
            <PlusIcon aria-hidden="true" className="size-3.5" />
            {t("actionAddTag")}
          </button>
        }
      />
    </div>
  );

  if (variant === "embedded") {
    return (
      <section
        aria-label={t("contactTagsSectionAria")}
        className="flex flex-col gap-2.5 rounded-lg border border-kumo-hairline bg-kumo-base px-4 py-3"
      >
        {header}
        {chips}
      </section>
    );
  }

  return (
    <section
      aria-label={t("contactTagsSectionAria")}
      className="flex flex-col gap-3 border-t border-kumo-hairline pt-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="flex items-baseline gap-2">
          <h2 className="font-display text-display-xs font-semibold text-kumo-strong">
            {t("contactTagsHeading")}
          </h2>
          <span className="text-sm font-normal text-kumo-subtle tabular-nums">
            {t("contactTagsCountOf", {
              count: totalDisplayed,
              max: MAX_TAGS_PER_CONTACT,
            })}
          </span>
        </div>
        <span className="text-sm text-kumo-subtle">{t("contactTagsNote")}</span>
      </div>
      {chips}
    </section>
  );
};
