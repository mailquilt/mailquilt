/* oxlint-disable jsx-a11y/prefer-tag-over-role -- WARNING: virtualized rows use CSS grid positioning inside VirtualList, so ARIA table, rowgroup, row, columnheader, and cell roles preserve table semantics. */
import { Banner, Button, DropdownMenu, Input } from "@cloudflare/kumo";
import {
  collectSegmentReferences,
  ListInUseIncomingWebhookSchema,
  MAX_TAGS_PER_ORGANIZATION,
  TagName,
} from "@repo/domain";
import type { ListInUseIncomingWebhook, Organization, Tag } from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { Link } from "@tanstack/react-router";
import { Option, Predicate, Schema } from "effect";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../../api-errors.ts";
import { loadingFirstTime } from "../../api.ts";
import { FormField } from "../../forms/form-field.tsx";
import { submitForm } from "../../forms/submit-form.ts";
import { useI18n, useT } from "../../i18n/i18n-context.tsx";
import type { PlainMessageKey } from "../../i18n/namespaces.ts";
import {
  DotsThreeIcon,
  MagnifyingGlassIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
  XIcon,
} from "../../icons/icons.tsx";
import { ActionDialog, useDialog } from "../../layout/action-dialog.tsx";
import { EmptyState, LoadFailed } from "../../layout/empty-state.tsx";
import { PageAreaLoading } from "../../layout/page-states.tsx";
import { TablePage } from "../../layout/table-page.tsx";
import { TableRegion, Toolbar } from "../../layout/table-region.tsx";
import { useConfirmationToast, useProblemToast } from "../../layout/toast.tsx";
import {
  MIN_SM_QUERY,
  useMediaQuery,
  VirtualList,
} from "../../layout/virtual-list.tsx";
import {
  useCreateTag,
  useDeleteTag,
  useSegments,
  useTags,
  useUpdateTag,
} from "../audience-api.ts";
import { formatCount, formatDay } from "../format.ts";
import { LabeledSelect } from "../labeled-select.tsx";
import { SegmentImpactNotice } from "../segments/segment-impact-notice.tsx";

const DESKTOP_ROW_HEIGHT = 48;
const PHONE_ROW_HEIGHT = 68;
const TAGS_LIST_MAX_HEIGHT = 560;

type TagSort = "name" | "count";

const TAG_SORT_OPTIONS: readonly TagSort[] = ["name", "count"];

const TAG_SORT_LABEL_KEYS: Record<TagSort, PlainMessageKey<"audience">> = {
  count: "tagsSortCount",
  name: "tagsSortName",
};

const compareTags = (left: Tag, right: Tag, sort: TagSort) => {
  if (sort === "count" && left.contactCount !== right.contactCount) {
    return right.contactCount - left.contactCount;
  }

  const nameOrder = left.name.localeCompare(right.name, undefined, {
    sensitivity: "base",
  });

  if (nameOrder !== 0) {
    return nameOrder;
  }

  if (left.id < right.id) {
    return -1;
  }

  return left.id > right.id ? 1 : 0;
};

const TagNameForm = Schema.Struct({ name: TagName });

const createTagFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t create the tag. Check your connection, then try again.",
    overrides: {
      InsufficientScope:
        "You don’t have permission to manage tags in this organization.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const renameTagFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t rename the tag. Check your connection, then try again.",
    overrides: {
      InsufficientScope:
        "You don’t have permission to manage tags in this organization.",
      OrganizationNotFound: "This organization is no longer available.",
      TagNotFound:
        "This tag no longer exists. Reload the page, then try again.",
    },
  });

const BlockingIncomingWebhooksSchema = Schema.Array(
  ListInUseIncomingWebhookSchema
);

const decodeBlockingIncomingWebhooks = Schema.decodeUnknownOption(
  BlockingIncomingWebhooksSchema
);

interface TagBlockers {
  readonly incomingWebhooks: readonly ListInUseIncomingWebhook[];
  readonly sunsetPolicy: boolean;
}

const extractTagBlockers = (error: Error) => {
  if (!isApiErrorTag(error, "TagInUse")) {
    return;
  }

  const incomingWebhooks = Predicate.hasProperty(error, "incomingWebhooks")
    ? (Option.getOrUndefined(
        decodeBlockingIncomingWebhooks(error.incomingWebhooks)
      ) ?? [])
    : [];

  const sunsetPolicy =
    Predicate.hasProperty(error, "sunsetPolicy") && error.sunsetPolicy === true;

  return { incomingWebhooks, sunsetPolicy } satisfies TagBlockers;
};

const deleteTagFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t delete the tag. Check your connection, then try again.",
    overrides: {
      InsufficientScope:
        "You don’t have permission to manage tags in this organization.",
      OrganizationNotFound: "This organization is no longer available.",
      TagInUse:
        "Incoming webhooks or an active automated sunset policy still use this tag. Update or pause them first, then try deleting this tag again.",
    },
  });

const NewTagDialog = ({
  finalFocus,
  onExited,
  onLimitReached,
  onOpenChange,
  open,
  organization,
}: {
  finalFocus: React.RefObject<HTMLElement | null>;
  onExited?: () => void;
  onLimitReached: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
}) => {
  const t = useT("audience");
  const create = useCreateTag(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const nameField = useRef<HTMLInputElement>(null);

  const form = useForm({
    defaultValues: { name: "" },
    onSubmit: ({ value }) => {
      if (create.isPending) {
        return;
      }

      const { name } = Schema.decodeSync(TagNameForm)(value);

      create.mutate(name, {
        onError: (error) => {
          if (isApiErrorTag(error, "TagLimitReached")) {
            onOpenChange(false);
            onLimitReached();

            return;
          }

          if (isApiErrorTag(error, "TagAlreadyExists")) {
            form.setFieldMeta("name", (meta) => ({
              ...meta,
              errorMap: {
                ...meta.errorMap,
                onSubmit: {
                  message: `${organization.name} already has a tag with this name.`,
                },
              },
            }));
            nameField.current?.focus();
          }
        },
        onSuccess: (tag) => {
          onOpenChange(false);
          toasts.add({ title: `Created ${tag.name}` });
        },
      });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(TagNameForm) },
  });

  const problem =
    create.isError &&
    !isApiErrorTag(create.error, "TagAlreadyExists") &&
    !isApiErrorTag(create.error, "TagLimitReached")
      ? createTagFailureMessage(create.error)
      : undefined;

  return (
    <ActionDialog
      actionLabel={t("actionCreateTag")}
      busy={create.isPending}
      description={t("tagsDescription")}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={nameField}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={t("actionNewTag")}
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        {problem === undefined ? null : (
          <Banner role="alert" title={problem} variant="error" />
        )}
        <form.Field
          listeners={{
            onChange: () => {
              if (create.isError) {
                create.reset();
              }
            },
          }}
          name="name"
        >
          {(field) => (
            <FormField
              autoComplete="off"
              className="w-full"
              description={t("tagsFieldDesc")}
              field={field}
              label={t("tagsFieldNameLabel")}
              placeholder="VIP customer"
              ref={nameField}
              size="base"
            />
          )}
        </form.Field>
      </form>
    </ActionDialog>
  );
};

const RenameTagDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
  tag,
}: {
  finalFocus: React.RefObject<HTMLElement | null>;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
  tag: Tag | undefined;
}) => {
  const t = useT("audience");
  const update = useUpdateTag(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const nameField = useRef<HTMLInputElement>(null);

  const form = useForm({
    defaultValues: { name: tag?.name ?? "" },
    onSubmit: ({ value }) => {
      if (tag === undefined || update.isPending) {
        return;
      }

      const { name } = Schema.decodeSync(TagNameForm)(value);

      if (name === tag.name) {
        onOpenChange(false);

        return;
      }

      update.mutate(
        { name, tagId: tag.id },
        {
          onError: (error) => {
            if (isApiErrorTag(error, "TagAlreadyExists")) {
              form.setFieldMeta("name", (meta) => ({
                ...meta,
                errorMap: {
                  ...meta.errorMap,
                  onSubmit: {
                    message: `${organization.name} already has a tag with this name.`,
                  },
                },
              }));
              nameField.current?.focus();
            }
          },
          onSuccess: (updated) => {
            onOpenChange(false);
            toasts.add({ title: `Renamed to ${updated.name}` });
          },
        }
      );
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(TagNameForm) },
  });

  const problem =
    update.isError && !isApiErrorTag(update.error, "TagAlreadyExists")
      ? renameTagFailureMessage(update.error)
      : undefined;

  return (
    <ActionDialog
      actionLabel={t("actionSaveName")}
      busy={update.isPending}
      description={t("tagsRenameDesc")}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={nameField}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={t("actionRenameTag")}
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        {problem === undefined ? null : (
          <Banner role="alert" title={problem} variant="error" />
        )}
        <form.Field
          listeners={{
            onChange: () => {
              if (update.isError) {
                update.reset();
              }
            },
          }}
          name="name"
        >
          {(field) => (
            <FormField
              autoComplete="off"
              className="w-full"
              description={t("tagsFieldDesc")}
              field={field}
              label={t("tagsFieldNameLabel")}
              ref={nameField}
              size="base"
            />
          )}
        </form.Field>
      </form>
    </ActionDialog>
  );
};

const deleteTagDescription = (tag: Tag | undefined) => {
  if (tag === undefined) {
    return "";
  }

  if (tag.contactCount === 0) {
    return "This permanently deletes the tag. No contacts are currently tagged with it.";
  }

  return `This removes the tag from ${formatCount(tag.contactCount)} ${tag.contactCount === 1 ? "contact" : "contacts"}. Those contacts and their list subscriptions stay untouched.`;
};

const DeleteTagDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
  segmentsQuery,
  tag,
}: {
  finalFocus: React.RefObject<HTMLElement | null>;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
  segmentsQuery: ReturnType<typeof useSegments>;
  tag: Tag | undefined;
}) => {
  const t = useT("audience");
  const tCommon = useT("common");
  const remove = useDeleteTag(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  const [tagBlockers, setTagBlockers] = useState<TagBlockers | undefined>();

  const tagId = tag?.id;
  const [trackedTagId, setTrackedTagId] = useState(tagId);
  const [wasOpen, setWasOpen] = useState(open);

  const { isPending: removePending, reset: resetRemove } = remove;

  if (trackedTagId !== tagId || (open && !wasOpen)) {
    setTrackedTagId(tagId);
    setWasOpen(open);
    setTagBlockers(undefined);
  } else if (wasOpen !== open) {
    setWasOpen(open);
  }

  const prevOpenRef = useRef(open);
  const prevTagIdRef = useRef(tagId);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    const tagChanged = tagId !== prevTagIdRef.current;
    prevOpenRef.current = open;
    prevTagIdRef.current = tagId;

    if ((justOpened || (open && tagChanged)) && !removePending) {
      resetRemove();
    }
  }, [open, removePending, resetRemove, tagId]);

  const isBlocked = tagBlockers !== undefined;

  const blockedDescription = (() => {
    if (tagBlockers === undefined) {
      return deleteTagDescription(tag);
    }

    if (tagBlockers.sunsetPolicy && tagBlockers.incomingWebhooks.length > 0) {
      return "Incoming webhooks and your active automated sunset policy still use this tag. Update them first, then try deleting this tag again.";
    }

    if (tagBlockers.sunsetPolicy) {
      return "Your active automated sunset policy uses this tag. Pause the policy or choose another tag first, then try deleting this tag again.";
    }

    return "Incoming webhooks still attach this tag in their mapping. Update or remove those webhooks first, then try deleting this tag again.";
  })();

  const description = blockedDescription;

  const unexpectedError =
    remove.isError && extractTagBlockers(remove.error) === undefined;

  const title = (() => {
    if (tag === undefined) {
      return isBlocked
        ? t("tagsDeleteBlockedTitleGeneric")
        : t("tagsDeleteTitleGeneric");
    }

    return isBlocked
      ? t("tagsDeleteBlockedTitle", { name: tag.name })
      : t("tagsDeleteTitle", { name: tag.name });
  })();

  const renderTagBlockers = (blockers: TagBlockers) =>
    blockers.incomingWebhooks.length === 0 && !blockers.sunsetPolicy ? null : (
      <ul
        aria-label={
          blockers.sunsetPolicy
            ? "Blocking references"
            : "Blocking incoming webhooks"
        }
        className="divide-y divide-kumo-hairline overflow-hidden rounded-lg border border-kumo-hairline bg-kumo-base"
      >
        {blockers.sunsetPolicy ? (
          <li className="flex items-center justify-between gap-4 px-3.5 py-2.5 max-sm:flex-col max-sm:items-start max-sm:gap-2">
            <div className="min-w-0">
              <p className="font-medium wrap-anywhere text-kumo-strong">
                Automated sunset policy
              </p>
              <p className="mt-0.5 text-xs text-kumo-subtle">
                Active tag-only sunset policy
              </p>
            </div>
            <Link
              aria-label="Open Automated sunset"
              className="inline-flex min-h-6 shrink-0 items-center px-1 text-sm font-medium text-kumo-subtle underline underline-offset-2 hover:text-kumo-strong focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-kumo-focus"
              onClick={() => onOpenChange(false)}
              to="/contacts/sunset"
            >
              Open
            </Link>
          </li>
        ) : null}
        {blockers.incomingWebhooks.map((webhook) => (
          <li
            className="flex items-center justify-between gap-4 px-3.5 py-2.5 max-sm:flex-col max-sm:items-start max-sm:gap-2"
            key={webhook.id}
          >
            <div className="min-w-0">
              <p className="font-medium wrap-anywhere text-kumo-strong">
                {webhook.name}
              </p>
              <p className="mt-0.5 text-xs text-kumo-subtle">
                Incoming webhook
              </p>
            </div>
            <Link
              aria-label={`Open ${webhook.name}`}
              className="inline-flex min-h-6 shrink-0 items-center px-1 text-sm font-medium text-kumo-subtle underline underline-offset-2 hover:text-kumo-strong focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-kumo-focus"
              onClick={() => onOpenChange(false)}
              params={{ webhookId: webhook.id }}
              to="/settings/webhooks/$webhookId"
            >
              Open
            </Link>
          </li>
        ))}
      </ul>
    );

  return (
    <ActionDialog
      actionLabel={isBlocked ? undefined : t("actionDeleteTag")}
      busy={remove.isPending}
      description={description}
      destructive={!isBlocked}
      dismissLabel={isBlocked ? tCommon("close") : tCommon("cancel")}
      finalFocus={finalFocus}
      formId={isBlocked ? undefined : formId}
      keepRootMounted
      onExited={() => {
        setTagBlockers(undefined);
        onExited?.();
      }}
      onOpenChange={onOpenChange}
      open={open}
      title={title}
    >
      {isBlocked ? (
        renderTagBlockers(tagBlockers)
      ) : (
        <form
          className="flex flex-col gap-3"
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();

            if (tag === undefined || remove.isPending) {
              return;
            }

            remove.mutate(tag.id, {
              onError: (error) => {
                if (error instanceof Error) {
                  const found = extractTagBlockers(error);

                  if (found !== undefined) {
                    setTagBlockers(found);
                  }
                }
              },
              onSuccess: () => {
                onOpenChange(false);
                toasts.add({ title: `Deleted ${tag.name}` });
              },
            });
          }}
        >
          {tag === undefined ? null : (
            <SegmentImpactNotice
              itemNoun="tag"
              matches={(segment) =>
                collectSegmentReferences(segment.definition).tagIds.includes(
                  tag.id
                )
              }
              segmentsQuery={segmentsQuery}
            />
          )}
          {unexpectedError ? (
            <Banner
              role="alert"
              title={deleteTagFailureMessage(remove.error)}
              variant="error"
            />
          ) : null}
        </form>
      )}
    </ActionDialog>
  );
};

const TagRow = ({
  isLast,
  onDelete,
  onRename,
  tag,
}: {
  isLast: boolean;
  onDelete: (tag: Tag, trigger: HTMLButtonElement) => void;
  onRename: (tag: Tag, trigger: HTMLButtonElement) => void;
  tag: Tag;
}) => {
  const t = useT("audience");
  const tCommon = useT("common");
  const { locale } = useI18n();
  const menuTriggerRef = useRef<HTMLButtonElement>(null);

  return (
    <div
      className={[
        "relative grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 bg-kumo-base px-4 hover:bg-kumo-elevated max-sm:min-h-[68px] max-sm:py-3 sm:h-12 sm:grid-cols-[minmax(0,1fr)_8rem_9.5rem_3.5rem] sm:gap-x-4",
        isLast ? "" : "border-b border-kumo-hairline",
      ].join(" ")}
      role="row"
    >
      <div className="min-w-0" role="cell">
        <Link
          className="block truncate font-medium text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-kumo-focus"
          search={{ tagId: tag.id }}
          to="/contacts"
        >
          {tag.name}
        </Link>
        <span className="mt-0.5 block text-sm text-kumo-subtle sm:hidden">
          {t("tagsCreatedDate", { date: formatDay(tag.createdAt, locale) })}
        </span>
      </div>

      <div
        className="text-right font-medium text-kumo-strong tabular-nums max-sm:text-sm"
        role="cell"
      >
        {formatCount(tag.contactCount, locale)}
      </div>

      <div
        className="hidden text-sm text-kumo-subtle tabular-nums sm:block"
        role="cell"
      >
        {formatDay(tag.createdAt, locale)}
      </div>

      <div className="flex justify-end" role="cell">
        <DropdownMenu>
          <DropdownMenu.Trigger
            className="mq-press flex size-8 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint"
            ref={menuTriggerRef}
            render={
              <button
                aria-label={t("tagsMoreForAria", { name: tag.name })}
                type="button"
              />
            }
          >
            <DotsThreeIcon
              aria-hidden="true"
              className="size-5"
              weight="bold"
            />
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end" className="min-w-40 rounded-xl">
            <DropdownMenu.Item
              icon={PencilSimpleIcon}
              onClick={() => {
                if (menuTriggerRef.current !== null) {
                  onRename(tag, menuTriggerRef.current);
                }
              }}
            >
              {t("actionRename")}
            </DropdownMenu.Item>
            <DropdownMenu.Separator />
            <DropdownMenu.Item
              icon={TrashIcon}
              onClick={() => {
                if (menuTriggerRef.current !== null) {
                  onDelete(tag, menuTriggerRef.current);
                }
              }}
              variant="danger"
            >
              {tCommon("delete")}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu>
      </div>
    </div>
  );
};

const TagsVirtualTable = ({
  onDelete,
  onRename,
  tags,
}: {
  onDelete: (tag: Tag, trigger: HTMLButtonElement) => void;
  onRename: (tag: Tag, trigger: HTMLButtonElement) => void;
  tags: readonly Tag[];
}) => {
  const t = useT("audience");
  const isDesktop = useMediaQuery(MIN_SM_QUERY);

  return (
    <VirtualList
      aria-label={t("tagsTitle")}
      aria-rowcount={tags.length + 1}
      estimateSize={isDesktop ? DESKTOP_ROW_HEIGHT : PHONE_ROW_HEIGHT}
      getItemKey={(tag) => tag.id}
      header={
        <div
          className="sticky top-0 z-20 hidden grid-cols-[minmax(0,1fr)_8rem_9.5rem_3.5rem] items-center gap-x-4 border-b border-kumo-hairline bg-kumo-elevated px-4 py-2.5 text-sm font-medium text-kumo-subtle sm:grid"
          role="rowgroup"
        >
          <div className="contents" role="row">
            <div role="columnheader">{t("colName")}</div>
            <div className="text-right" role="columnheader">
              {t("colContacts")}
            </div>
            <div role="columnheader">{t("colCreated")}</div>
            <div role="columnheader">
              <span className="sr-only">{t("colActions")}</span>
            </div>
          </div>
        </div>
      }
      items={tags}
      maxHeight={TAGS_LIST_MAX_HEIGHT}
      measureRows={!isDesktop}
      renderItem={(tag, index) => (
        <TagRow
          isLast={index === tags.length - 1}
          onDelete={onDelete}
          onRename={onRename}
          tag={tag}
        />
      )}
      role="table"
    />
  );
};

/**
 * The Organization's Tags, rendered as plain-text rows in a virtualized table
 * that handles up to 500 tags without DOM bloat. Clicking a tag opens Contacts
 * filtered to that Tag.
 */
export const TagsPage = ({ organization }: { organization: Organization }) => {
  const t = useT("audience");
  const { locale } = useI18n();
  const tags = useTags(organization.id);
  const segmentsQuery = useSegments(organization.id);
  const creating = useDialog();
  const renaming = useDialog();
  const deleting = useDialog();
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<TagSort>("name");
  const [unusedOnly, setUnusedOnly] = useState(false);
  const [activeTag, setActiveTag] = useState<Tag | undefined>();
  const newTagButton = useRef<HTMLButtonElement>(null);
  const rowTriggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const tagLimitToast = useProblemToast("tags-limit", tags.data?.length ?? 0);

  const normalizedSearch = search.trim().toLowerCase();
  const hasFilters = normalizedSearch !== "" || unusedOnly;

  const unusedCount = useMemo(
    () => (tags.data ?? []).filter((tag) => tag.contactCount === 0).length,
    [tags.data]
  );

  const filteredTags = useMemo(() => {
    const all = tags.data ?? [];

    const visible = all.filter((tag) => {
      if (unusedOnly && tag.contactCount !== 0) {
        return false;
      }

      if (normalizedSearch === "") {
        return true;
      }

      return tag.name.toLowerCase().includes(normalizedSearch);
    });

    visible.sort((left, right) => compareTags(left, right, sort));

    return visible;
  }, [normalizedSearch, sort, tags.data, unusedOnly]);

  if (loadingFirstTime(tags)) {
    return <PageAreaLoading label={t("tagsLoading")} />;
  }

  const startCreating = () => creating.setOpen(true);

  const startRenaming = (tag: Tag, trigger: HTMLButtonElement) => {
    rowTriggerRef.current = trigger;
    setActiveTag(tag);
    renaming.setOpen(true);
  };

  const startDeleting = (tag: Tag, trigger: HTMLButtonElement) => {
    rowTriggerRef.current = trigger;
    setActiveTag(tag);
    deleting.setOpen(true);
  };

  const newTag = (
    <Button
      icon={PlusIcon}
      onClick={startCreating}
      ref={newTagButton}
      variant="primary"
    >
      {t("actionNewTag")}
    </Button>
  );

  const body = () => {
    if (tags.data === undefined) {
      return (
        <TableRegion bordered label={t("tagsTitle")}>
          <LoadFailed
            onRetry={() => tags.refetch()}
            retrying={tags.isFetching}
            title={t("tagsLoadFailed")}
          />
        </TableRegion>
      );
    }

    if (tags.data.length === 0) {
      return (
        <TableRegion bordered label={t("tagsTitle")}>
          <EmptyState
            actions={
              <Button
                icon={PlusIcon}
                onClick={startCreating}
                ref={newTagButton}
                variant="primary"
              >
                {t("actionNewTag")}
              </Button>
            }
            description={t("tagsEmptyDesc")}
            title={t("tagsEmptyTitle")}
          />
        </TableRegion>
      );
    }

    const clearFiltersLabel = () => {
      if (unusedOnly && normalizedSearch !== "") {
        return t("actionClearFilters");
      }

      return unusedOnly ? t("actionShowAllTags") : t("actionClearSearch");
    };

    const clearFilters = () => {
      setSearch("");
      setUnusedOnly(false);
      searchInputRef.current?.focus();
    };

    return (
      <>
        <Toolbar>
          <search className="min-w-56 flex-1 max-sm:w-full max-sm:basis-full sm:max-w-xs">
            <div className="relative w-full">
              <MagnifyingGlassIcon
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-kumo-subtle"
              />
              <Input
                aria-label={t("tagsSearchPlaceholder")}
                className="w-full pr-8 pl-9 max-sm:text-lg pointer-coarse:text-lg"
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t("tagsSearchPlaceholder")}
                ref={searchInputRef}
                type="search"
                value={search}
              />
              {search === "" ? null : (
                <button
                  aria-label={t("tagsClearSearchAria")}
                  className="mq-press absolute top-1/2 right-2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
                  onClick={() => {
                    setSearch("");
                    searchInputRef.current?.focus();
                  }}
                  type="button"
                >
                  <XIcon aria-hidden="true" className="size-3.5" />
                </button>
              )}
            </div>
          </search>
          <LabeledSelect
            aria-label={t("tagsSortAria")}
            className="max-sm:w-full sm:min-w-44"
            onValueChange={(value) => {
              const nextSort = TAG_SORT_OPTIONS.find((item) => item === value);

              if (nextSort !== undefined) {
                setSort(nextSort);
              }
            }}
            renderValue={() => (
              <span>
                <span className="text-kumo-subtle">{t("tagsSortPrefix")} </span>
                {t(TAG_SORT_LABEL_KEYS[sort])}
              </span>
            )}
            value={sort}
          >
            {TAG_SORT_OPTIONS.map((option) => (
              <LabeledSelect.Option key={option} value={option}>
                {t(TAG_SORT_LABEL_KEYS[option])}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
          <Button
            aria-pressed={unusedOnly}
            className="whitespace-nowrap max-sm:w-full max-sm:justify-center"
            onClick={() => setUnusedOnly((current) => !current)}
            type="button"
            variant={unusedOnly ? "primary" : "secondary"}
          >
            {t("tagsUnusedFilter", { count: formatCount(unusedCount, locale) })}
          </Button>
        </Toolbar>
        <TableRegion bordered label={t("tagsTitle")}>
          {filteredTags.length === 0 ? (
            <EmptyState
              actions={
                hasFilters ? (
                  <Button onClick={clearFilters} variant="secondary">
                    {clearFiltersLabel()}
                  </Button>
                ) : undefined
              }
              description={
                unusedOnly && normalizedSearch === ""
                  ? t("tagsEmptyUnusedDesc")
                  : t("tagsEmptyMatchDesc")
              }
              title={t("tagsEmptyMatchTitle")}
            />
          ) : (
            <TagsVirtualTable
              onDelete={startDeleting}
              onRename={startRenaming}
              tags={filteredTags}
            />
          )}
        </TableRegion>
      </>
    );
  };

  return (
    <TablePage
      actions={
        tags.data === undefined || tags.data.length === 0 ? undefined : newTag
      }
      description={
        tags.data === undefined
          ? t("tagsDescription")
          : t("tagsDescriptionWithUsage", {
              max: formatCount(MAX_TAGS_PER_ORGANIZATION, locale),
              used: formatCount(tags.data.length, locale),
            })
      }
      title={t("tagsTitle")}
      titleDetail={
        tags.data === undefined || tags.data.length === 0
          ? undefined
          : formatCount(tags.data.length, locale)
      }
    >
      {body()}
      <NewTagDialog
        finalFocus={newTagButton}
        key={creating.key}
        onExited={creating.handleExited}
        onLimitReached={() =>
          tagLimitToast.show({
            description: "Delete an unused tag before creating another.",
            title: `Tag limit reached (${MAX_TAGS_PER_ORGANIZATION} of ${MAX_TAGS_PER_ORGANIZATION})`,
          })
        }
        onOpenChange={creating.handleOpenChange}
        open={creating.open}
        organization={organization}
      />
      <RenameTagDialog
        finalFocus={rowTriggerRef}
        key={renaming.key}
        onExited={() => {
          renaming.handleExited();
          setActiveTag(undefined);
        }}
        onOpenChange={renaming.handleOpenChange}
        open={renaming.open}
        organization={organization}
        tag={activeTag}
      />
      <DeleteTagDialog
        finalFocus={rowTriggerRef}
        key={deleting.key}
        onExited={() => {
          deleting.handleExited();
          setActiveTag(undefined);
        }}
        onOpenChange={deleting.handleOpenChange}
        open={deleting.open}
        organization={organization}
        segmentsQuery={segmentsQuery}
        tag={activeTag}
      />
    </TablePage>
  );
};
