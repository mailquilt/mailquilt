import { Banner, Button } from "@cloudflare/kumo";
import { Drawer } from "@cloudflare/kumo/primitives/drawer";
import type {
  OrganizationId,
  ProofingBlockAnchor,
  ProofingCommentId,
  ProofingCommentItem,
  ProofingStatus,
} from "@repo/domain";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { formatMoment } from "../campaigns/campaign-dates.ts";
import { shouldBlockDrawerDismiss } from "../campaigns/campaign-studio-settings-drawer.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import { CheckIcon, TrashIcon, XIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import {
  DESKTOP,
  isDesktopNow,
  isReachableFocusTarget,
} from "../layout/dialog-helpers.ts";
import { LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { SearchablePicker } from "../layout/searchable-picker.tsx";
import { Tabs } from "../layout/tabs.tsx";
import {
  proofingCommentErrorMessage,
  useCreateProofingComment,
  useDeleteProofingComment,
  useProofingStatus,
  useResolveProofingComment,
} from "./proofing-api.ts";
import type { ProofingTarget } from "./proofing-api.ts";

const SHEET_MOTION = "mq-sheet-motion";
const VISIBLE_QUICK_ANCHOR_COUNT = 6;

const subscribeToDesktop = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP);
  query.addEventListener("change", onChange);

  return () => query.removeEventListener("change", onChange);
};

const isFalseWhilePrerendering = () => false;

const resolveFinalFocus = (target: HTMLElement | null) =>
  isReachableFocusTarget(target)
    ? target
    : document.querySelector<HTMLElement>("#main");

interface ProofingThreadView {
  readonly replies: readonly ProofingCommentItem[];
  readonly root: ProofingCommentItem;
}

const groupThreads = (comments: readonly ProofingCommentItem[]) => {
  const repliesByParent = new Map<ProofingCommentId, ProofingCommentItem[]>();
  const roots: ProofingCommentItem[] = [];

  for (const item of comments) {
    if (item.parentCommentId === null) {
      roots.push(item);
    } else {
      const existing = repliesByParent.get(item.parentCommentId);

      if (existing === undefined) {
        repliesByParent.set(item.parentCommentId, [item]);
      } else {
        existing.push(item);
      }
    }
  }

  return roots.map(
    (root) =>
      ({
        replies: repliesByParent.get(root.id) ?? [],
        root,
      }) satisfies ProofingThreadView
  );
};

const AnchorPin = ({ index }: { readonly index: number }) => (
  <span
    aria-hidden="true"
    className="inline-flex size-[18px] shrink-0 items-center justify-center rounded-quilt bg-(--mq-block-ink) font-mono text-xs font-semibold text-kumo-inverse tabular-nums"
  >
    {index}
  </span>
);

const ThreadCard = ({
  anchorIndexById,
  canManage,
  onDelete,
  onReply,
  onToggleResolve,
  pendingDeleteId,
  pendingResolveId,
  replyPending,
  thread,
}: {
  readonly anchorIndexById: ReadonlyMap<string, ProofingBlockAnchor>;
  readonly canManage: boolean;
  readonly onDelete: (commentId: ProofingCommentId) => void;
  readonly onReply: (
    parentCommentId: ProofingCommentId,
    body: string
  ) => Promise<boolean>;
  readonly onToggleResolve: (
    commentId: ProofingCommentId,
    resolved: boolean
  ) => void;
  readonly pendingDeleteId: ProofingCommentId | null;
  readonly pendingResolveId: ProofingCommentId | null;
  readonly replyPending: boolean;
  readonly thread: ProofingThreadView;
}) => {
  const tCommon = useT("common");
  const tSending = useT("sending");
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyBody, setReplyBody] = useState("");
  const { replies, root } = thread;
  const resolved = root.resolvedAt !== null;

  const anchor =
    root.blockId === null ? undefined : anchorIndexById.get(root.blockId);

  const blockLabel =
    root.blockLabel ??
    anchor?.label ??
    tSending("proofingCommentsDefaultBlockLabel");

  const submitReply = async (trimmed: string) => {
    const posted = await onReply(root.id, trimmed);

    if (posted) {
      setReplyBody("");
      setReplyOpen(false);
    }
  };

  const handleSubmitReply = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const trimmed = replyBody.trim();

    if (trimmed === "" || replyPending) {
      return;
    }

    void submitReply(trimmed);
  };

  return (
    <article className="rounded-lg border border-kumo-hairline bg-kumo-base p-3.5">
      <div className="flex items-center justify-between gap-2 border-b border-kumo-hairline pb-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {root.blockId === null ? (
            <span className="text-xs font-medium text-kumo-subtle">
              {tSending("proofingCommentsWholeEmail")}
            </span>
          ) : (
            <>
              {anchor === undefined ? null : <AnchorPin index={anchor.index} />}
              <span className="truncate text-xs font-medium text-kumo-strong">
                {blockLabel}
              </span>
            </>
          )}
          <span className="font-mono text-xs text-kumo-subtle tabular-nums">
            {`v${root.versionNumber}`}
          </span>
        </div>

        {canManage ? (
          <Button
            className="h-7 shrink-0 px-2 text-xs"
            disabled={pendingResolveId === root.id}
            onClick={() => onToggleResolve(root.id, !resolved)}
            size="xs"
            type="button"
            variant="ghost"
          >
            {resolved ? (
              tSending("proofingCommentsReopen")
            ) : (
              <>
                <CheckIcon aria-hidden="true" className="size-3.5" />
                <span>{tSending("proofingCommentsResolve")}</span>
              </>
            )}
          </Button>
        ) : null}
      </div>

      <div className="mt-2.5 flex flex-col gap-3">
        {[root, ...replies].map((message, index) => (
          <div
            className={
              index === 0
                ? "flex flex-col gap-1"
                : "flex flex-col gap-1 border-l-2 border-kumo-hairline pl-3"
            }
            key={message.id}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs">
              <div className="flex min-w-0 items-baseline gap-1.5">
                <span className="font-medium text-kumo-strong">
                  {message.authorName}
                </span>
                {message.authorKind === "client" ? (
                  <span className="text-kumo-subtle">
                    {tSending("proofingCommentsClientBadge")}
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5 text-kumo-subtle">
                <time>{formatMoment(message.createdAt)}</time>
                {canManage ? (
                  <button
                    aria-label={`Delete comment by ${message.authorName}`}
                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded-sm text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-danger focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:opacity-50"
                    disabled={pendingDeleteId === message.id}
                    onClick={() => onDelete(message.id)}
                    type="button"
                  >
                    <TrashIcon aria-hidden="true" className="size-3.5" />
                  </button>
                ) : null}
              </div>
            </div>
            <p className="text-sm leading-relaxed break-words whitespace-pre-wrap text-kumo-default">
              {message.body}
            </p>
          </div>
        ))}
      </div>

      {canManage ? (
        <div className="mt-3 border-t border-kumo-hairline pt-2.5">
          {replyOpen ? (
            <form className="flex flex-col gap-2" onSubmit={handleSubmitReply}>
              <label className="sr-only" htmlFor={`reply-${root.id}`}>
                {tSending("proofingCommentsReplyLabel")}
              </label>
              <textarea
                className="min-h-16 w-full resize-y rounded-lg border border-kumo-line bg-kumo-base px-3 py-2 text-sm text-kumo-strong placeholder:text-kumo-subtle focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:text-lg pointer-coarse:text-lg"
                id={`reply-${root.id}`}
                onChange={(event) => setReplyBody(event.target.value)}
                placeholder={tSending("proofingCommentsReplyPlaceholder")}
                rows={2}
                value={replyBody}
              />
              <div className="flex items-center justify-end gap-2">
                <Button
                  className="h-8"
                  onClick={() => {
                    setReplyOpen(false);
                    setReplyBody("");
                  }}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {tCommon("cancel")}
                </Button>
                <BusyButton
                  busy={replyPending}
                  busyLabel={tSending("proofingCommentsReplying")}
                  className="h-8"
                  disabled={replyBody.trim() === ""}
                  size="sm"
                  type="submit"
                  variant="primary"
                >
                  {tSending("proofingCommentsReply")}
                </BusyButton>
              </div>
            </form>
          ) : (
            <button
              className="inline-flex min-h-6 cursor-pointer items-center text-xs font-medium text-kumo-subtle hover:text-kumo-strong focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-kumo-focus"
              onClick={() => setReplyOpen(true)}
              type="button"
            >
              {tSending("proofingCommentsReply")}
            </button>
          )}
        </div>
      ) : null}
    </article>
  );
};

const DrawerThreadList = ({
  anchorIndexById,
  canManage,
  filter,
  loadError,
  loadFailed,
  loading,
  onDelete,
  onReply,
  onRetry,
  onToggleResolve,
  pendingDeleteId,
  pendingReplyParentIds,
  pendingResolveId,
  popupRef,
  retrying,
  target,
  visibleThreads,
}: {
  readonly anchorIndexById: ReadonlyMap<string, ProofingBlockAnchor>;
  readonly canManage: boolean;
  readonly filter: "open" | "resolved";
  readonly loadError: string | null;
  readonly loadFailed: boolean;
  readonly loading: boolean;
  readonly onDelete: (commentId: ProofingCommentId) => void;
  readonly onReply: (
    parentCommentId: ProofingCommentId,
    body: string
  ) => Promise<boolean>;
  readonly onRetry: () => void;
  readonly onToggleResolve: (
    commentId: ProofingCommentId,
    resolved: boolean
  ) => void;
  readonly pendingDeleteId: ProofingCommentId | null;
  readonly pendingReplyParentIds: ReadonlySet<ProofingCommentId>;
  readonly pendingResolveId: ProofingCommentId | null;
  readonly popupRef: React.RefObject<HTMLDivElement | null>;
  readonly retrying: boolean;
  readonly target: ProofingTarget | null;
  readonly visibleThreads: readonly ProofingThreadView[];
}) => {
  const tSending = useT("sending");

  if (target === null) {
    return (
      <Banner
        description={tSending("proofingCommentsDraftNotSavedDescription")}
        title={tSending("proofingCommentsDraftNotSavedTitle")}
        variant="default"
      />
    );
  }

  if (loadFailed) {
    return (
      <LoadFailed
        description={
          loadError ??
          "Mailquilt couldn’t load proofing comments. Check your connection, then try again."
        }
        onRetry={onRetry}
        restoreFocusTo={popupRef}
        retrying={retrying}
        title={tSending("proofingCommentsLoadFailedTitle")}
      />
    );
  }

  if (loading) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-sm text-kumo-subtle">
        <output aria-label={tSending("proofingCommentsLoadingLabel")}>
          <PatchLoader immediate size="sm" />
        </output>
        <span>{tSending("proofingCommentsLoadingText")}</span>
      </div>
    );
  }

  if (visibleThreads.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-kumo-line px-4 py-6 text-center text-sm text-kumo-subtle">
        {filter === "open"
          ? tSending("proofingCommentsEmptyOpen")
          : tSending("proofingCommentsEmptyResolved")}
      </div>
    );
  }

  return (
    <>
      {visibleThreads.map((thread) => (
        <ThreadCard
          anchorIndexById={anchorIndexById}
          canManage={canManage}
          key={thread.root.id}
          onDelete={onDelete}
          onReply={onReply}
          onToggleResolve={onToggleResolve}
          pendingDeleteId={pendingDeleteId}
          pendingResolveId={pendingResolveId}
          replyPending={pendingReplyParentIds.has(thread.root.id)}
          thread={thread}
        />
      ))}
    </>
  );
};

const DrawerAnchorSelector = ({
  anchors,
  onSelectAnchor,
  selectedAnchor,
}: {
  readonly anchors: readonly ProofingBlockAnchor[];
  readonly onSelectAnchor: (anchor: ProofingBlockAnchor | null) => void;
  readonly selectedAnchor: ProofingBlockAnchor | null;
}) => {
  const tSending = useT("sending");

  const pickerOptions = useMemo(
    () =>
      anchors.map((anchor) => ({
        detail: `#${anchor.index}`,
        id: anchor.id,
        label: anchor.label,
        searchText: `${anchor.index} ${anchor.label}`,
      })),
    [anchors]
  );

  if (selectedAnchor !== null) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 rounded-quilt border border-kumo-line bg-kumo-base px-2 py-1 text-kumo-strong">
          <AnchorPin index={selectedAnchor.index} />
          <span>
            {tSending("proofingCommentsCommentOnBlock", {
              label: selectedAnchor.label,
            })}
          </span>
          <button
            aria-label={`Clear ${selectedAnchor.label} target`}
            className="ml-0.5 inline-flex size-6 cursor-pointer items-center justify-center rounded-xs text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
            onClick={() => onSelectAnchor(null)}
            type="button"
          >
            <XIcon aria-hidden="true" className="size-3.5" />
          </button>
        </span>
        <button
          className="inline-flex min-h-6 cursor-pointer items-center text-xs text-kumo-subtle underline decoration-kumo-line underline-offset-3 hover:text-kumo-strong"
          onClick={() => onSelectAnchor(null)}
          type="button"
        >
          {tSending("proofingCommentsClearForWholeEmail")}
        </button>
      </div>
    );
  }

  if (anchors.length === 0) {
    return null;
  }

  const quickAnchors = anchors.slice(0, VISIBLE_QUICK_ANCHOR_COUNT);
  const overflowCount = anchors.length - quickAnchors.length;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-kumo-subtle">
        {tSending("proofingCommentsPinToBlock")}
      </span>
      {quickAnchors.map((anchor) => (
        <button
          className="inline-flex min-h-6 cursor-pointer items-center gap-1.5 rounded-quilt border border-kumo-hairline bg-kumo-base px-1.5 py-0.5 text-xs text-kumo-strong hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus"
          key={anchor.id}
          onClick={() => onSelectAnchor(anchor)}
          type="button"
        >
          <AnchorPin index={anchor.index} />
          <span className="max-w-32 truncate">{anchor.label}</span>
        </button>
      ))}
      {overflowCount > 0 ? (
        <SearchablePicker
          align="start"
          emptyMessage="No matching block"
          itemPlural="blocks"
          itemSingular="block"
          label="Choose block"
          mode="single"
          onSelect={(id) => {
            const matched = anchors.find((anchor) => anchor.id === id);

            if (matched !== undefined) {
              onSelectAnchor(matched);
            }
          }}
          options={pickerOptions}
          searchPlaceholder="Search blocks…"
          side="top"
          trigger={
            <button
              aria-label={`Browse all ${anchors.length} blocks (${overflowCount} more)`}
              className="inline-flex min-h-6 cursor-pointer items-center gap-1 rounded-quilt border border-kumo-hairline bg-kumo-base px-2 py-0.5 text-xs font-medium text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
              type="button"
            >
              {`+${overflowCount} more`}
            </button>
          }
        />
      ) : null}
    </div>
  );
};

const DrawerComposerForm = ({
  anchors,
  busy,
  newBody,
  onChangeBody,
  onSelectAnchor,
  onSubmit,
  selectedAnchor,
}: {
  readonly anchors: readonly ProofingBlockAnchor[];
  readonly busy: boolean;
  readonly newBody: string;
  readonly onChangeBody: (value: string) => void;
  readonly onSelectAnchor: (anchor: ProofingBlockAnchor | null) => void;
  readonly onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  readonly selectedAnchor: ProofingBlockAnchor | null;
}) => {
  const tSending = useT("sending");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleSelectAnchor = (anchor: ProofingBlockAnchor | null) => {
    onSelectAnchor(anchor);

    if (anchor !== null) {
      textareaRef.current?.focus();
    }
  };

  return (
    <form
      className="flex shrink-0 flex-col gap-2.5 border-t border-kumo-hairline bg-kumo-elevated px-5 py-3.5 max-sm:px-4 max-sm:pb-sheet-bottom"
      onSubmit={onSubmit}
    >
      <DrawerAnchorSelector
        anchors={anchors}
        onSelectAnchor={handleSelectAnchor}
        selectedAnchor={selectedAnchor}
      />

      <div className="flex flex-col gap-2">
        <label className="sr-only" htmlFor="new-proofing-comment">
          {tSending("proofingCommentsAddLabel")}
        </label>
        <textarea
          className="min-h-18 w-full resize-y rounded-lg border border-kumo-line bg-kumo-base px-3 py-2 text-sm text-kumo-strong placeholder:text-kumo-subtle focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:text-lg pointer-coarse:text-lg"
          id="new-proofing-comment"
          onChange={(event) => onChangeBody(event.target.value)}
          placeholder={
            selectedAnchor === null
              ? tSending("proofingCommentsAddWholeEmailPlaceholder")
              : tSending("proofingCommentsCommentOnPlaceholder", {
                  label: selectedAnchor.label,
                })
          }
          ref={textareaRef}
          rows={2}
          value={newBody}
        />
        <div className="flex items-center justify-end">
          <BusyButton
            busy={busy}
            busyLabel={tSending("proofingCommentsPosting")}
            className="h-9 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11"
            disabled={newBody.trim() === ""}
            type="submit"
            variant="primary"
          >
            {tSending("proofingCommentsPostButton")}
          </BusyButton>
        </div>
      </div>
    </form>
  );
};

const useDrawerProofingStatus = ({
  isError,
  isLoading,
  loadError,
  onRetry,
  open,
  organizationId,
  retrying,
  status,
  target,
}: {
  readonly isError: boolean | undefined;
  readonly isLoading: boolean | undefined;
  readonly loadError: Error | null | undefined;
  readonly onRetry: (() => void) | undefined;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
  readonly retrying: boolean | undefined;
  readonly status: ProofingStatus | null | undefined;
  readonly target: ProofingTarget | null;
}) => {
  const needsStatusQuery =
    open && target !== null && (status === undefined || status === null);

  const statusQuery = useProofingStatus(organizationId, target, {
    enabled: needsStatusQuery,
  });

  const effectiveStatus = status ?? statusQuery.data;

  const statusLoading =
    isLoading ??
    (target !== null &&
      effectiveStatus === undefined &&
      loadingFirstTime(statusQuery));

  const statusLoadFailed =
    isError ??
    (target !== null &&
      effectiveStatus === undefined &&
      failedWithoutRealData(statusQuery));

  const resolvedLoadError = loadError ?? statusQuery.error;

  const loadErrorDescription =
    resolvedLoadError === null || resolvedLoadError === undefined
      ? null
      : proofingCommentErrorMessage(
          resolvedLoadError,
          "Mailquilt couldn’t load proofing comments. Check your connection, then try again."
        );

  const handleRetryStatus =
    onRetry ??
    (() => {
      void statusQuery.refetch();
    });

  return {
    effectiveStatus,
    handleRetryStatus,
    loadErrorDescription,
    statusLoadFailed,
    statusLoading,
    statusRetrying: retrying ?? statusQuery.isFetching,
  };
};

const useDrawerCommentMutations = ({
  onCommentCreated,
  organizationId,
  selectedAnchor,
  target,
}: {
  readonly onCommentCreated: () => void;
  readonly organizationId: OrganizationId;
  readonly selectedAnchor: ProofingBlockAnchor | null;
  readonly target: ProofingTarget | null;
}) => {
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [pendingReplyParentIds, setPendingReplyParentIds] = useState<
    ReadonlySet<ProofingCommentId>
  >(() => new Set());

  const [pendingResolveId, setPendingResolveId] =
    useState<ProofingCommentId | null>(null);

  const [pendingDeleteId, setPendingDeleteId] =
    useState<ProofingCommentId | null>(null);

  const createComment = useCreateProofingComment(organizationId, target);
  const replyComment = useCreateProofingComment(organizationId, target);
  const resolveComment = useResolveProofingComment(organizationId, target);
  const deleteComment = useDeleteProofingComment(organizationId, target);

  const clearPendingReply = (parentCommentId: ProofingCommentId) => {
    setPendingReplyParentIds((current) => {
      const next = new Set(current);
      next.delete(parentCommentId);

      return next;
    });
  };

  const submitNewComment = (trimmed: string) => {
    if (trimmed === "" || target === null || createComment.isPending) {
      return;
    }

    setErrorMessage(null);

    createComment.mutate(
      {
        blockId: selectedAnchor?.id ?? null,
        blockLabel: selectedAnchor?.label ?? null,
        body: trimmed,
        targetType: selectedAnchor === null ? "email" : selectedAnchor.kind,
      },
      {
        onError: (error) => {
          setErrorMessage(
            proofingCommentErrorMessage(error, "Couldn’t post your comment.")
          );
        },
        onSuccess: onCommentCreated,
      }
    );
  };

  const handleReply = async (
    parentCommentId: ProofingCommentId,
    body: string
  ) => {
    if (pendingReplyParentIds.has(parentCommentId)) {
      return false;
    }

    setErrorMessage(null);
    setPendingReplyParentIds((current) => {
      const next = new Set(current);
      next.add(parentCommentId);

      return next;
    });

    try {
      await replyComment.mutateAsync({
        body,
        parentCommentId,
      });
      clearPendingReply(parentCommentId);

      return true;
    } catch (error) {
      clearPendingReply(parentCommentId);

      const normalized =
        error instanceof Error ? error : new Error(String(error));

      setErrorMessage(
        proofingCommentErrorMessage(normalized, "Couldn’t post your reply.")
      );

      return false;
    }
  };

  const handleToggleResolve = (
    commentId: ProofingCommentId,
    resolved: boolean
  ) => {
    setErrorMessage(null);
    setPendingResolveId(commentId);

    resolveComment.mutate(
      { commentId, resolved },
      {
        onError: (error) => {
          setErrorMessage(
            proofingCommentErrorMessage(error, "Couldn’t update this thread.")
          );
        },
        onSettled: () => {
          setPendingResolveId(null);
        },
      }
    );
  };

  const handleDelete = (commentId: ProofingCommentId) => {
    setErrorMessage(null);
    setPendingDeleteId(commentId);

    deleteComment.mutate(commentId, {
      onError: (error) => {
        setErrorMessage(
          proofingCommentErrorMessage(error, "Couldn’t delete this comment.")
        );
      },
      onSettled: () => {
        setPendingDeleteId(null);
      },
    });
  };

  return {
    creatingComment: createComment.isPending,
    errorMessage,
    handleDelete,
    handleReply,
    handleToggleResolve,
    pendingDeleteId,
    pendingReplyParentIds,
    pendingResolveId,
    submitNewComment,
  };
};

const useDesktopDrawerLayout = (open: boolean) => {
  const isDesktopWidth = useSyncExternalStore(
    subscribeToDesktop,
    isDesktopNow,
    isFalseWhilePrerendering
  );

  const [openedOnDesktop, setOpenedOnDesktop] = useState<boolean | null>(null);

  if (open && openedOnDesktop === null) {
    setOpenedOnDesktop(isDesktopWidth);
  }

  return {
    isDesktop: openedOnDesktop ?? isDesktopWidth,
    resetOpenedOnDesktop: () => setOpenedOnDesktop(null),
  };
};

const DrawerHeader = ({
  drawerTitle,
  isDesktop,
  versionLabel,
}: {
  readonly drawerTitle: string;
  readonly isDesktop: boolean;
  readonly versionLabel: string;
}) => {
  const tCommon = useT("common");
  const tSending = useT("sending");

  return (
    <>
      {isDesktop ? null : (
        <span
          aria-hidden="true"
          className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
        />
      )}

      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-kumo-hairline bg-kumo-base px-5 py-4 max-sm:px-4 max-sm:pt-3 max-sm:pb-3.5">
        <div className="min-w-0 flex-1">
          <Drawer.Title className="font-display text-display-xs font-semibold text-kumo-strong">
            {drawerTitle}
          </Drawer.Title>
          <Drawer.Description className="mt-0.5 text-xs leading-snug text-kumo-subtle">
            {tSending("proofingCommentsSyncedWith", { version: versionLabel })}
          </Drawer.Description>
        </div>
        <Drawer.Close
          aria-label={tCommon("close")}
          className="mq-press -mt-0.5 -mr-1 flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:size-10 pointer-coarse:size-10"
        >
          <XIcon aria-hidden="true" className="size-4" />
        </Drawer.Close>
      </div>
    </>
  );
};

/**
 * Flush-right desktop (`480px`) / phone bottom-sheet (`86dvh`) proofing
 * comments drawer synced with both `<mailquilt-editor>` canvas pins and the
 * zero-seat public client proofing page.
 */
export const ProofingCommentsDrawer = ({
  canManage,
  isError,
  isLoading,
  loadError,
  onOpenChange,
  onRetry,
  open,
  organizationId,
  retrying,
  status,
  target,
  triggerRef,
}: {
  readonly canManage: boolean;
  readonly isError?: boolean;
  readonly isLoading?: boolean;
  readonly loadError?: Error | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRetry?: () => void;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
  readonly retrying?: boolean;
  readonly status: ProofingStatus | null | undefined;
  readonly target: ProofingTarget | null;
  readonly triggerRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  const tSending = useT("sending");
  const { isDesktop, resetOpenedOnDesktop } = useDesktopDrawerLayout(open);
  const popupRef = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<"open" | "resolved">("open");
  const [selectedAnchorId, setSelectedAnchorId] = useState<string | null>(null);
  const [newBody, setNewBody] = useState("");

  const {
    effectiveStatus,
    handleRetryStatus,
    loadErrorDescription,
    statusLoadFailed,
    statusLoading,
    statusRetrying,
  } = useDrawerProofingStatus({
    isError,
    isLoading,
    loadError,
    onRetry,
    open,
    organizationId,
    retrying,
    status,
    target,
  });

  const anchors = useMemo(
    () => effectiveStatus?.currentVersion?.blockAnchors ?? [],
    [effectiveStatus?.currentVersion?.blockAnchors]
  );

  const anchorIndexById = useMemo(
    () => new Map(anchors.map((anchor) => [anchor.id, anchor] as const)),
    [anchors]
  );

  const selectedAnchor =
    selectedAnchorId === null
      ? null
      : (anchorIndexById.get(selectedAnchorId) ?? null);

  const {
    creatingComment,
    errorMessage,
    handleDelete,
    handleReply,
    handleToggleResolve,
    pendingDeleteId,
    pendingReplyParentIds,
    pendingResolveId,
    submitNewComment,
  } = useDrawerCommentMutations({
    onCommentCreated: () => {
      setNewBody("");
      setSelectedAnchorId(null);
      setFilter("open");
    },
    organizationId,
    selectedAnchor,
    target,
  });

  const threads = useMemo(
    () => groupThreads(effectiveStatus?.comments ?? []),
    [effectiveStatus?.comments]
  );

  const openThreads = useMemo(
    () => threads.filter((thread) => thread.root.resolvedAt === null),
    [threads]
  );

  const resolvedThreads = useMemo(
    () => threads.filter((thread) => thread.root.resolvedAt !== null),
    [threads]
  );

  const visibleThreads = filter === "open" ? openThreads : resolvedThreads;

  const filterTabs = useMemo(
    () => [
      {
        label: tSending("proofingCommentsTabOpen", {
          count: openThreads.length,
        }),
        value: "open",
      },
      {
        label: tSending("proofingCommentsTabResolved", {
          count: resolvedThreads.length,
        }),
        value: "resolved",
      },
    ],
    [openThreads.length, resolvedThreads.length, tSending]
  );

  const handleSubmitNewComment = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submitNewComment(newBody.trim());
  };

  const versionNumber = effectiveStatus?.currentVersion?.versionNumber;

  const versionLabel =
    versionNumber === undefined
      ? tSending("proofingCommentsThisDraft")
      : `v${versionNumber}`;

  const statusUnavailable =
    target === null || statusLoading || statusLoadFailed;

  const drawerTitle = statusUnavailable
    ? tSending("proofingCommentsTitle")
    : tSending("proofingCommentsTitleWithCount", {
        count: openThreads.length,
      });

  const viewportClassName = isDesktop
    ? "fixed inset-0 z-56 flex justify-end"
    : "fixed inset-0 z-56 flex items-end";

  const popupClassName = isDesktop
    ? `mq-sheet-popup fixed inset-y-0 right-0 flex w-[min(480px,100vw)] [transform:translate3d(var(--drawer-swipe-movement-x,0px),0,0)] flex-col border-l border-kumo-line bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(100%,0,0)] data-[starting-style]:[transform:translate3d(100%,0,0)] ${SHEET_MOTION}`
    : `mq-sheet-popup flex max-h-[86dvh] w-full [transform:translate3d(0,var(--drawer-swipe-movement-y,0px),0)] flex-col overflow-hidden rounded-t-2xl bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(0,100%,0)] data-[starting-style]:[transform:translate3d(0,100%,0)] ${SHEET_MOTION}`;

  return (
    <Drawer.Root
      onOpenChange={(nextOpen, details) => {
        if (
          !nextOpen &&
          shouldBlockDrawerDismiss({
            blockedByDialog: false,
            details,
            popup: popupRef.current,
          })
        ) {
          details.cancel();

          return;
        }

        if (!nextOpen) {
          setSelectedAnchorId(null);
        }

        onOpenChange(nextOpen);
      }}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) {
          resetOpenedOnDesktop();
        }
      }}
      open={open}
      swipeDirection={isDesktop ? "right" : "down"}
    >
      <Drawer.Portal>
        <Drawer.Backdrop
          className={`fixed inset-0 z-55 bg-(--mq-scrim) transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 ${SHEET_MOTION}`}
        />
        <Drawer.Viewport className={viewportClassName}>
          <Drawer.Popup
            className={popupClassName}
            finalFocus={() => resolveFinalFocus(triggerRef.current)}
            initialFocus={() => (isDesktop ? true : popupRef.current)}
            ref={popupRef}
          >
            <DrawerHeader
              drawerTitle={drawerTitle}
              isDesktop={isDesktop}
              versionLabel={versionLabel}
            />

            {statusUnavailable ? null : (
              <div className="flex shrink-0 border-b border-kumo-hairline bg-kumo-base px-5 py-2.5 max-sm:px-4">
                <div className="w-fit self-start">
                  <Tabs
                    listClassName="w-fit"
                    onValueChange={(value) => {
                      if (value === "open" || value === "resolved") {
                        setFilter(value);
                      }
                    }}
                    tabs={filterTabs}
                    value={filter}
                  />
                </div>
              </div>
            )}

            <Drawer.Content className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-5 py-4 max-sm:px-4">
              {errorMessage === null ? null : (
                <Banner
                  description={errorMessage}
                  title={tSending("proofingCommentsUpdateFailedTitle")}
                  variant="error"
                />
              )}

              <DrawerThreadList
                anchorIndexById={anchorIndexById}
                canManage={canManage}
                filter={filter}
                loadError={loadErrorDescription}
                loadFailed={statusLoadFailed}
                loading={statusLoading}
                onDelete={handleDelete}
                onReply={handleReply}
                onRetry={handleRetryStatus}
                onToggleResolve={handleToggleResolve}
                pendingDeleteId={pendingDeleteId}
                pendingReplyParentIds={pendingReplyParentIds}
                pendingResolveId={pendingResolveId}
                popupRef={popupRef}
                retrying={statusRetrying}
                target={target}
                visibleThreads={visibleThreads}
              />
            </Drawer.Content>

            {canManage && !statusUnavailable ? (
              <DrawerComposerForm
                anchors={anchors}
                busy={creatingComment}
                newBody={newBody}
                onChangeBody={setNewBody}
                onSelectAnchor={(anchor) =>
                  setSelectedAnchorId(anchor?.id ?? null)
                }
                onSubmit={handleSubmitNewComment}
                selectedAnchor={selectedAnchor}
              />
            ) : null}
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
};
