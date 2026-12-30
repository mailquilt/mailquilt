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

import { matchApiError } from "../api-errors.ts";
import { formatMoment } from "../campaigns/campaign-dates.ts";
import { shouldBlockDrawerDismiss } from "../campaigns/campaign-studio-settings-drawer.tsx";
import { CheckIcon, TrashIcon, XIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import {
  DESKTOP,
  isDesktopNow,
  isReachableFocusTarget,
} from "../layout/dialog-helpers.ts";
import { Tabs } from "../layout/tabs.tsx";
import {
  useCreateProofingComment,
  useDeleteProofingComment,
  useResolveProofingComment,
} from "./proofing-api.ts";
import type { ProofingTarget } from "./proofing-api.ts";

const SHEET_MOTION = "mq-sheet-motion";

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

const commentMutationError = (error: Error, fallback: string) =>
  matchApiError(error, {
    fallback,
    overrides: {
      BillingAccountReadOnly:
        "This billing account is in read-only mode. Reactivate your plan to post or update comments.",
      SignInRequired: "You’ve been signed out. Sign in again and try again.",
    },
  });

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
  pendingReplyParentId,
  pendingResolveId,
  thread,
}: {
  readonly anchorIndexById: ReadonlyMap<string, ProofingBlockAnchor>;
  readonly canManage: boolean;
  readonly onDelete: (commentId: ProofingCommentId) => void;
  readonly onReply: (
    parentCommentId: ProofingCommentId,
    body: string
  ) => Promise<void>;
  readonly onToggleResolve: (
    commentId: ProofingCommentId,
    resolved: boolean
  ) => void;
  readonly pendingDeleteId: ProofingCommentId | null;
  readonly pendingReplyParentId: ProofingCommentId | null;
  readonly pendingResolveId: ProofingCommentId | null;
  readonly thread: ProofingThreadView;
}) => {
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyBody, setReplyBody] = useState("");
  const { replies, root } = thread;
  const resolved = root.resolvedAt !== null;

  const anchor =
    root.blockId === null ? undefined : anchorIndexById.get(root.blockId);

  const blockLabel = root.blockLabel ?? anchor?.label ?? "Email block";

  const submitReply = async (trimmed: string) => {
    await onReply(root.id, trimmed);
    setReplyBody("");
    setReplyOpen(false);
  };

  const handleSubmitReply = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const trimmed = replyBody.trim();

    if (trimmed === "") {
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
              Whole email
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
              "Reopen"
            ) : (
              <>
                <CheckIcon aria-hidden="true" className="size-3.5" />
                <span>Resolve</span>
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
                  <span className="text-kumo-subtle">Client</span>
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
                Write a reply
              </label>
              <textarea
                className="min-h-16 w-full resize-y rounded-lg border border-kumo-line bg-kumo-base px-3 py-2 text-sm text-kumo-strong placeholder:text-kumo-subtle focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:text-lg pointer-coarse:text-lg"
                id={`reply-${root.id}`}
                onChange={(event) => setReplyBody(event.target.value)}
                placeholder="Write a reply…"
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
                  Cancel
                </Button>
                <BusyButton
                  busy={pendingReplyParentId === root.id}
                  busyLabel="Replying…"
                  className="h-8"
                  disabled={replyBody.trim() === ""}
                  size="sm"
                  type="submit"
                  variant="primary"
                >
                  Reply
                </BusyButton>
              </div>
            </form>
          ) : (
            <button
              className="inline-flex min-h-6 cursor-pointer items-center text-xs font-medium text-kumo-subtle hover:text-kumo-strong focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-kumo-focus"
              onClick={() => setReplyOpen(true)}
              type="button"
            >
              Reply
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
  onDelete,
  onReply,
  onToggleResolve,
  pendingDeleteId,
  pendingReplyParentId,
  pendingResolveId,
  target,
  visibleThreads,
}: {
  readonly anchorIndexById: ReadonlyMap<string, ProofingBlockAnchor>;
  readonly canManage: boolean;
  readonly filter: "open" | "resolved";
  readonly onDelete: (commentId: ProofingCommentId) => void;
  readonly onReply: (
    parentCommentId: ProofingCommentId,
    body: string
  ) => Promise<void>;
  readonly onToggleResolve: (
    commentId: ProofingCommentId,
    resolved: boolean
  ) => void;
  readonly pendingDeleteId: ProofingCommentId | null;
  readonly pendingReplyParentId: ProofingCommentId | null;
  readonly pendingResolveId: ProofingCommentId | null;
  readonly target: ProofingTarget | null;
  readonly visibleThreads: readonly ProofingThreadView[];
}) => {
  if (target === null) {
    return (
      <Banner
        description="Save this draft before starting a proofing thread."
        title="Draft not saved yet"
        variant="default"
      />
    );
  }

  if (visibleThreads.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-kumo-line px-4 py-6 text-center text-sm text-kumo-subtle">
        {filter === "open"
          ? "No open comments yet. Add a note below or share a proofing link."
          : "No resolved threads yet."}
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
          pendingReplyParentId={pendingReplyParentId}
          pendingResolveId={pendingResolveId}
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
  if (selectedAnchor !== null) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 rounded-quilt border border-kumo-line bg-kumo-base px-2 py-1 text-kumo-strong">
          <AnchorPin index={selectedAnchor.index} />
          <span>{`Commenting on ${selectedAnchor.label}`}</span>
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
          Clear for Whole email
        </button>
      </div>
    );
  }

  if (anchors.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-kumo-subtle">Pin to block:</span>
      {anchors.slice(0, 6).map((anchor) => (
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
}) => (
  <form
    className="flex shrink-0 flex-col gap-2.5 border-t border-kumo-hairline bg-kumo-elevated px-5 py-3.5 max-sm:px-4 max-sm:pb-sheet-bottom"
    onSubmit={onSubmit}
  >
    <DrawerAnchorSelector
      anchors={anchors}
      onSelectAnchor={onSelectAnchor}
      selectedAnchor={selectedAnchor}
    />

    <div className="flex flex-col gap-2">
      <label className="sr-only" htmlFor="new-proofing-comment">
        Add a comment
      </label>
      <textarea
        className="min-h-18 w-full resize-y rounded-lg border border-kumo-line bg-kumo-base px-3 py-2 text-sm text-kumo-strong placeholder:text-kumo-subtle focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:text-lg pointer-coarse:text-lg"
        id="new-proofing-comment"
        onChange={(event) => onChangeBody(event.target.value)}
        placeholder={
          selectedAnchor === null
            ? "Add a comment on the whole email…"
            : `Comment on ${selectedAnchor.label}…`
        }
        rows={2}
        value={newBody}
      />
      <div className="flex items-center justify-end">
        <BusyButton
          busy={busy}
          busyLabel="Posting…"
          className="h-9 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11"
          disabled={newBody.trim() === ""}
          type="submit"
          variant="primary"
        >
          Comment
        </BusyButton>
      </div>
    </div>
  </form>
);

/**
 * Flush-right desktop (`480px`) / phone bottom-sheet (`86dvh`) proofing
 * comments drawer synced with both `<mailquilt-editor>` canvas pins and the
 * zero-seat public client proofing page.
 */
export const ProofingCommentsDrawer = ({
  canManage,
  onOpenChange,
  open,
  organizationId,
  status,
  target,
  triggerRef,
}: {
  readonly canManage: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
  readonly status: ProofingStatus | null | undefined;
  readonly target: ProofingTarget | null;
  readonly triggerRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  const isDesktopWidth = useSyncExternalStore(
    subscribeToDesktop,
    isDesktopNow,
    isFalseWhilePrerendering
  );

  const [openedOnDesktop, setOpenedOnDesktop] = useState<boolean | null>(null);

  if (open && openedOnDesktop === null) {
    setOpenedOnDesktop(isDesktopWidth);
  }

  const isDesktop = openedOnDesktop ?? isDesktopWidth;
  const popupRef = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<"open" | "resolved">("open");

  const [selectedAnchor, setSelectedAnchor] =
    useState<ProofingBlockAnchor | null>(null);

  const [newBody, setNewBody] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [pendingReplyParentId, setPendingReplyParentId] =
    useState<ProofingCommentId | null>(null);

  const [pendingResolveId, setPendingResolveId] =
    useState<ProofingCommentId | null>(null);

  const [pendingDeleteId, setPendingDeleteId] =
    useState<ProofingCommentId | null>(null);

  const createComment = useCreateProofingComment(organizationId, target);
  const resolveComment = useResolveProofingComment(organizationId, target);
  const deleteComment = useDeleteProofingComment(organizationId, target);

  const anchors = useMemo(
    () => status?.currentVersion?.blockAnchors ?? [],
    [status?.currentVersion?.blockAnchors]
  );

  const anchorIndexById = useMemo(
    () => new Map(anchors.map((anchor) => [anchor.id, anchor] as const)),
    [anchors]
  );

  const threads = useMemo(
    () => groupThreads(status?.comments ?? []),
    [status?.comments]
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
      { label: `Open (${openThreads.length})`, value: "open" },
      { label: `Resolved (${resolvedThreads.length})`, value: "resolved" },
    ],
    [openThreads.length, resolvedThreads.length]
  );

  const handleSubmitNewComment = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const trimmed = newBody.trim();

    if (trimmed === "" || target === null) {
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
            commentMutationError(error, "Couldn’t post your comment.")
          );
        },
        onSuccess: () => {
          setNewBody("");
          setFilter("open");
        },
      }
    );
  };

  const handleReply = async (
    parentCommentId: ProofingCommentId,
    body: string
  ) => {
    setErrorMessage(null);
    setPendingReplyParentId(parentCommentId);

    try {
      await createComment.mutateAsync({
        body,
        parentCommentId,
      });
      setPendingReplyParentId(null);
    } catch (error) {
      setPendingReplyParentId(null);

      const normalized =
        error instanceof Error ? error : new Error(String(error));

      setErrorMessage(
        commentMutationError(normalized, "Couldn’t post your reply.")
      );
      throw normalized;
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
            commentMutationError(error, "Couldn’t update this thread.")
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
          commentMutationError(error, "Couldn’t delete this comment.")
        );
      },
      onSettled: () => {
        setPendingDeleteId(null);
      },
    });
  };

  const versionLabel =
    status?.currentVersion === null || status?.currentVersion === undefined
      ? "this draft"
      : `v${status.currentVersion.versionNumber}`;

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

        onOpenChange(nextOpen);
      }}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) {
          setOpenedOnDesktop(null);
        }
      }}
      open={open}
      swipeDirection={isDesktop ? "right" : "down"}
    >
      <Drawer.Portal>
        <Drawer.Backdrop
          className={`fixed inset-0 z-55 bg-(--mq-scrim) transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 ${SHEET_MOTION}`}
        />
        <Drawer.Viewport
          className={
            isDesktop
              ? "fixed inset-0 z-56 flex justify-end"
              : "fixed inset-0 z-56 flex items-end"
          }
        >
          <Drawer.Popup
            className={
              isDesktop
                ? `mq-sheet-popup fixed inset-y-0 right-0 flex w-[min(480px,100vw)] [transform:translate3d(var(--drawer-swipe-movement-x,0px),0,0)] flex-col border-l border-kumo-line bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(100%,0,0)] data-[starting-style]:[transform:translate3d(100%,0,0)] ${SHEET_MOTION}`
                : `mq-sheet-popup flex max-h-[86dvh] w-full [transform:translate3d(0,var(--drawer-swipe-movement-y,0px),0)] flex-col overflow-hidden rounded-t-2xl bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(0,100%,0)] data-[starting-style]:[transform:translate3d(0,100%,0)] ${SHEET_MOTION}`
            }
            finalFocus={() => resolveFinalFocus(triggerRef.current)}
            initialFocus={() => (isDesktop ? true : popupRef.current)}
            ref={popupRef}
          >
            {isDesktop ? null : (
              <span
                aria-hidden="true"
                className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
              />
            )}

            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-kumo-hairline bg-kumo-base px-5 py-4 max-sm:px-4 max-sm:pt-3 max-sm:pb-3.5">
              <div className="min-w-0 flex-1">
                <Drawer.Title className="font-display text-display-xs font-semibold text-kumo-strong">
                  {`Comments (${openThreads.length} open)`}
                </Drawer.Title>
                <Drawer.Description className="mt-0.5 text-xs leading-snug text-kumo-subtle">
                  {`Synced with the client proofing link for ${versionLabel}.`}
                </Drawer.Description>
              </div>
              <Drawer.Close
                aria-label="Close"
                className="mq-press -mt-0.5 -mr-1 flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:size-10 pointer-coarse:size-10"
              >
                <XIcon aria-hidden="true" className="size-4" />
              </Drawer.Close>
            </div>

            <div className="shrink-0 border-b border-kumo-hairline bg-kumo-base px-5 py-2.5 max-sm:px-4">
              <Tabs
                onValueChange={(value) => {
                  if (value === "open" || value === "resolved") {
                    setFilter(value);
                  }
                }}
                tabs={filterTabs}
                value={filter}
              />
            </div>

            <Drawer.Content className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-5 py-4 max-sm:px-4">
              {errorMessage === null ? null : (
                <Banner
                  description={errorMessage}
                  title="Comment update failed"
                  variant="error"
                />
              )}

              <DrawerThreadList
                anchorIndexById={anchorIndexById}
                canManage={canManage}
                filter={filter}
                onDelete={handleDelete}
                onReply={handleReply}
                onToggleResolve={handleToggleResolve}
                pendingDeleteId={pendingDeleteId}
                pendingReplyParentId={pendingReplyParentId}
                pendingResolveId={pendingResolveId}
                target={target}
                visibleThreads={visibleThreads}
              />
            </Drawer.Content>

            {canManage && target !== null ? (
              <DrawerComposerForm
                anchors={anchors}
                busy={createComment.isPending && pendingReplyParentId === null}
                newBody={newBody}
                onChangeBody={setNewBody}
                onSelectAnchor={setSelectedAnchor}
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
