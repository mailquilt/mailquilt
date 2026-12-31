import type {
  CommentAuthor,
  CommentMessage,
  CommentTarget,
  CommentThread,
  CreateCommentInput,
  DeleteCommentInput,
  ReplyCommentInput,
  ResolveCommentInput,
} from "@mailquilt/editor";
import { ProofingCommentIdSchema, ProofingStatus } from "@repo/domain";
import type {
  CampaignId,
  CreatePublicShareLinkInput,
  CreateTeamProofingCommentInput,
  OrganizationId,
  ProofingBlockAnchor,
  ProofingCommentId,
  ProofingCommentItem,
  TemplateId,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { DateTime, Option, Schema } from "effect";
import { useCallback, useMemo } from "react";

import { matchApiError } from "../api-errors.ts";
import { callApi, updateQueryData } from "../api.ts";
import { useOptionalAccount } from "../layout/session-gates.tsx";

export type ProofingTarget =
  | { readonly campaignId: CampaignId; readonly kind: "campaign" }
  | { readonly kind: "template"; readonly templateId: TemplateId };

const decodeCommentId = Schema.decodeUnknownOption(ProofingCommentIdSchema);

const campaignProofingKey = (
  organizationId: OrganizationId,
  campaignId: CampaignId
) =>
  [
    "organizations",
    organizationId,
    "campaigns",
    "one",
    campaignId,
    "proofing",
  ] as const;

const templateProofingKey = (
  organizationId: OrganizationId,
  templateId: TemplateId
) =>
  [
    "organizations",
    organizationId,
    "templates",
    "one",
    templateId,
    "proofing",
  ] as const;

const proofingKeyOf = (
  organizationId: OrganizationId,
  target: ProofingTarget
) =>
  target.kind === "campaign"
    ? campaignProofingKey(organizationId, target.campaignId)
    : templateProofingKey(organizationId, target.templateId);

/** Invalidates a Campaign's proofing query after draft edits or synced-block updates. */
export const invalidateCampaignProofing = (
  queryClient: QueryClient,
  organizationId: OrganizationId,
  campaignId: CampaignId
) => {
  void queryClient.invalidateQueries({
    queryKey: campaignProofingKey(organizationId, campaignId),
  });
};

/** Invalidates a Template's proofing query after draft edits, rollbacks, or synced-block updates. */
export const invalidateTemplateProofing = (
  queryClient: QueryClient,
  organizationId: OrganizationId,
  templateId: TemplateId
) => {
  void queryClient.invalidateQueries({
    queryKey: templateProofingKey(organizationId, templateId),
  });
};

/** Fetches proofing status, version history, approval receipt, comments, and active share links. */
export const useProofingStatus = (
  organizationId: OrganizationId,
  target: ProofingTarget | null,
  options?: { readonly enabled?: boolean }
) =>
  useQuery({
    enabled: target !== null && (options?.enabled ?? true),
    queryFn: ({ signal }) => {
      if (target === null) {
        return Promise.resolve(null);
      }

      if (target.kind === "campaign") {
        return callApi(
          (client) =>
            client.campaigns.getProofing({
              params: { campaignId: target.campaignId, organizationId },
            }),
          signal
        );
      }

      return callApi(
        (client) =>
          client.templates.getProofing({
            params: { organizationId, templateId: target.templateId },
          }),
        signal
      );
    },
    queryKey:
      target === null
        ? (["organizations", organizationId, "proofing", "none"] as const)
        : proofingKeyOf(organizationId, target),
  });

/** Creates (or returns) the active client proofing share link for a Campaign or Template. */
export const useCreateProofingLink = (
  organizationId: OrganizationId,
  target: ProofingTarget | null
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: typeof CreatePublicShareLinkInput.Type = {}) => {
      if (target === null) {
        throw new Error("Save this draft before creating a proofing link.");
      }

      if (target.kind === "campaign") {
        return callApi((client) =>
          client.campaigns.createProofingLink({
            params: { campaignId: target.campaignId, organizationId },
            payload,
          })
        );
      }

      return callApi((client) =>
        client.templates.createProofingLink({
          params: { organizationId, templateId: target.templateId },
          payload,
        })
      );
    },
    onSuccess: () => {
      if (target !== null) {
        void queryClient.invalidateQueries({
          queryKey: proofingKeyOf(organizationId, target),
        });
      }
    },
  });
};

/** Revokes the active client proofing share link for a Campaign or Template. */
export const useRevokeProofingLink = (
  organizationId: OrganizationId,
  target: ProofingTarget | null
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => {
      if (target === null) {
        throw new Error("Save this draft before revoking its proofing link.");
      }

      if (target.kind === "campaign") {
        return callApi((client) =>
          client.campaigns.revokeProofingLink({
            params: { campaignId: target.campaignId, organizationId },
          })
        );
      }

      return callApi((client) =>
        client.templates.revokeProofingLink({
          params: { organizationId, templateId: target.templateId },
        })
      );
    },
    onSuccess: async () => {
      if (target !== null) {
        const queryKey = proofingKeyOf(organizationId, target);

        await updateQueryData<ProofingStatus | null>(
          queryClient,
          queryKey,
          (current) =>
            current === undefined || current === null
              ? current
              : new ProofingStatus({
                  ...current,
                  proofingLink: null,
                })
        );
        void queryClient.invalidateQueries({ queryKey });
      }
    },
  });
};

/** Creates (or returns) the active signed live Campaign report link. */
export const useCreateLiveReportLink = (
  organizationId: OrganizationId,
  campaignId: CampaignId | null
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: typeof CreatePublicShareLinkInput.Type = {}) => {
      if (campaignId === null) {
        throw new Error("Campaign is required to create a live report link.");
      }

      return callApi((client) =>
        client.campaigns.createLiveReportLink({
          params: { campaignId, organizationId },
          payload,
        })
      );
    },
    onSuccess: () => {
      if (campaignId !== null) {
        void queryClient.invalidateQueries({
          queryKey: campaignProofingKey(organizationId, campaignId),
        });
      }
    },
  });
};

/** Revokes the active signed live Campaign report link. */
export const useRevokeLiveReportLink = (
  organizationId: OrganizationId,
  campaignId: CampaignId | null
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => {
      if (campaignId === null) {
        throw new Error("Campaign is required to revoke its live report link.");
      }

      return callApi((client) =>
        client.campaigns.revokeLiveReportLink({
          params: { campaignId, organizationId },
        })
      );
    },
    onSuccess: async () => {
      if (campaignId !== null) {
        const queryKey = campaignProofingKey(organizationId, campaignId);

        await updateQueryData<ProofingStatus | null>(
          queryClient,
          queryKey,
          (current) =>
            current === undefined || current === null
              ? current
              : new ProofingStatus({
                  ...current,
                  liveReportLink: null,
                })
        );
        void queryClient.invalidateQueries({ queryKey });
      }
    },
  });
};

/** Creates a team comment or reply on a Campaign or Template draft. */
export const useCreateProofingComment = (
  organizationId: OrganizationId,
  target: ProofingTarget | null
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: typeof CreateTeamProofingCommentInput.Type) => {
      if (target === null) {
        throw new Error("Save this draft before adding comments.");
      }

      if (target.kind === "campaign") {
        return callApi((client) =>
          client.campaigns.createProofingComment({
            params: { campaignId: target.campaignId, organizationId },
            payload,
          })
        );
      }

      return callApi((client) =>
        client.templates.createProofingComment({
          params: { organizationId, templateId: target.templateId },
          payload,
        })
      );
    },
    onSuccess: () => {
      if (target !== null) {
        void queryClient.invalidateQueries({
          queryKey: proofingKeyOf(organizationId, target),
        });
      }
    },
  });
};

/** Resolves or reopens a proofing comment thread. */
export const useResolveProofingComment = (
  organizationId: OrganizationId,
  target: ProofingTarget | null
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      commentId,
      resolved,
    }: {
      readonly commentId: ProofingCommentId;
      readonly resolved: boolean;
    }) => {
      if (target === null) {
        throw new Error("Save this draft before updating comments.");
      }

      if (target.kind === "campaign") {
        return callApi((client) =>
          client.campaigns.resolveProofingComment({
            params: {
              campaignId: target.campaignId,
              commentId,
              organizationId,
            },
            payload: { resolved },
          })
        );
      }

      return callApi((client) =>
        client.templates.resolveProofingComment({
          params: {
            commentId,
            organizationId,
            templateId: target.templateId,
          },
          payload: { resolved },
        })
      );
    },
    onSuccess: () => {
      if (target !== null) {
        void queryClient.invalidateQueries({
          queryKey: proofingKeyOf(organizationId, target),
        });
      }
    },
  });
};

/** Deletes a proofing comment or reply. */
export const useDeleteProofingComment = (
  organizationId: OrganizationId,
  target: ProofingTarget | null
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (commentId: ProofingCommentId) => {
      if (target === null) {
        throw new Error("Save this draft before deleting comments.");
      }

      if (target.kind === "campaign") {
        return callApi((client) =>
          client.campaigns.deleteProofingComment({
            params: {
              campaignId: target.campaignId,
              commentId,
              organizationId,
            },
          })
        );
      }

      return callApi((client) =>
        client.templates.deleteProofingComment({
          params: {
            commentId,
            organizationId,
            templateId: target.templateId,
          },
        })
      );
    },
    onSuccess: () => {
      if (target !== null) {
        void queryClient.invalidateQueries({
          queryKey: proofingKeyOf(organizationId, target),
        });
      }
    },
  });
};

const toEditorAuthor = (comment: ProofingCommentItem) =>
  ({
    color: comment.authorKind === "client" ? "#d95d24" : undefined,
    id:
      comment.authorUserId ??
      `client:${comment.authorEmail ?? comment.authorName}`,
    name:
      comment.authorKind === "client"
        ? `${comment.authorName} (Client)`
        : comment.authorName,
  }) satisfies CommentAuthor;

const toEditorTarget = (comment: ProofingCommentItem) => {
  if (comment.targetType === "block" && comment.blockId !== null) {
    return { blockId: comment.blockId, type: "block" } satisfies CommentTarget;
  }

  if (comment.targetType === "row" && comment.blockId !== null) {
    return { rowId: comment.blockId, type: "row" } satisfies CommentTarget;
  }

  return { type: "email" } satisfies CommentTarget;
};

const toEditorMessage = (comment: ProofingCommentItem) =>
  ({
    author: toEditorAuthor(comment),
    body: comment.body,
    createdAt: DateTime.formatIso(comment.createdAt),
    id: comment.id,
  }) satisfies CommentMessage;

/** Projects flat `ProofingCommentItem[]` records into `@mailquilt/editor` `CommentThread[]`. */
export const projectEditorCommentThreads = (
  items: readonly ProofingCommentItem[]
) => {
  const repliesByParent = new Map<ProofingCommentId, ProofingCommentItem[]>();
  const roots: ProofingCommentItem[] = [];

  for (const item of items) {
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

  return roots.map((root) => {
    const replies = repliesByParent.get(root.id) ?? [];

    const resolvedBy: CommentAuthor | undefined =
      root.resolvedAt === null
        ? undefined
        : {
            id: root.resolvedByUserId ?? "team",
            name: root.resolvedByName ?? "Team member",
          };

    return {
      id: root.id,
      messages: [toEditorMessage(root), ...replies.map(toEditorMessage)],
      resolved: root.resolvedAt !== null,
      resolvedAt:
        root.resolvedAt === null
          ? undefined
          : DateTime.formatIso(root.resolvedAt),
      resolvedBy,
      target: toEditorTarget(root),
    } satisfies CommentThread;
  });
};

/** Counts open (unresolved) root proofing comment threads. */
export const countOpenProofingThreads = (
  status: ProofingStatus | null | undefined
) => {
  if (status === null || status === undefined) {
    return 0;
  }

  let count = 0;

  for (const item of status.comments) {
    if (item.parentCommentId === null && item.resolvedAt === null) {
      count += 1;
    }
  }

  return count;
};

const resolveAnchorLabelForTarget = (
  target: CommentTarget,
  anchors: readonly ProofingBlockAnchor[]
) => {
  if (target.type === "block") {
    return anchors.find((anchor) => anchor.id === target.blockId)?.label;
  }

  if (target.type === "row") {
    return anchors.find((anchor) => anchor.id === target.rowId)?.label;
  }
};

/** Maps proofing comment API errors to plain-English copy shared by the drawer and editor canvas. */
export const proofingCommentErrorMessage = (error: Error, fallback: string) =>
  matchApiError(error, {
    fallback,
    overrides: {
      BillingAccountReadOnly:
        "This billing account is in read-only mode. Reactivate your plan to post or update comments.",
      SignInRequired: "You’ve been signed out. Sign in again and try again.",
    },
  });

const rethrowEditorCommentError = (error: Error, fallback: string): never => {
  throw new Error(proofingCommentErrorMessage(error, fallback), {
    cause: error,
  });
};

/**
 * Adapts authenticated proofing mutations and `ProofingStatus` into the native
 * `<mailquilt-editor>` comment properties (`comments`, `currentUser`,
 * `createComment`, `replyToComment`, `resolveComment`, `deleteComment`).
 */
export const useEditorCommentsAdapter = ({
  organizationId,
  status,
  target,
}: {
  readonly organizationId: OrganizationId;
  readonly status: ProofingStatus | null | undefined;
  readonly target: ProofingTarget | null;
}) => {
  const account = useOptionalAccount();
  const createMutation = useCreateProofingComment(organizationId, target);
  const resolveMutation = useResolveProofingComment(organizationId, target);
  const deleteMutation = useDeleteProofingComment(organizationId, target);

  const currentUser = useMemo<CommentAuthor | undefined>(
    () =>
      account === null
        ? undefined
        : {
            id: account.id,
            name: account.name,
          },
    [account]
  );

  const comments = useMemo(
    () =>
      status === null || status === undefined
        ? undefined
        : projectEditorCommentThreads(status.comments),
    [status]
  );

  const anchors = useMemo(
    () => status?.currentVersion?.blockAnchors ?? [],
    [status?.currentVersion?.blockAnchors]
  );

  const createComment = useCallback(
    async (input: CreateCommentInput) => {
      if (target === null) {
        return;
      }

      let blockId: string | null = null;

      if (input.target.type === "block") {
        ({ blockId } = input.target);
      } else if (input.target.type === "row") {
        blockId = input.target.rowId;
      }

      try {
        await createMutation.mutateAsync({
          blockId,
          blockLabel:
            resolveAnchorLabelForTarget(input.target, anchors) ?? null,
          body: input.body,
          targetType: input.target.type,
        });
      } catch (error) {
        rethrowEditorCommentError(
          error instanceof Error ? error : new Error(String(error)),
          "Couldn’t post your comment."
        );
      }
    },
    [anchors, createMutation, target]
  );

  const replyToComment = useCallback(
    async (input: ReplyCommentInput) => {
      if (target === null) {
        return;
      }

      const parsedThreadId = decodeCommentId(input.threadId);

      if (Option.isNone(parsedThreadId)) {
        return;
      }

      try {
        await createMutation.mutateAsync({
          body: input.body,
          parentCommentId: parsedThreadId.value,
        });
      } catch (error) {
        rethrowEditorCommentError(
          error instanceof Error ? error : new Error(String(error)),
          "Couldn’t post your reply."
        );
      }
    },
    [createMutation, target]
  );

  const resolveComment = useCallback(
    async (input: ResolveCommentInput) => {
      if (target === null) {
        return;
      }

      const parsedThreadId = decodeCommentId(input.threadId);

      if (Option.isNone(parsedThreadId)) {
        return;
      }

      try {
        await resolveMutation.mutateAsync({
          commentId: parsedThreadId.value,
          resolved: input.resolved,
        });
      } catch (error) {
        rethrowEditorCommentError(
          error instanceof Error ? error : new Error(String(error)),
          "Couldn’t update this thread."
        );
      }
    },
    [resolveMutation, target]
  );

  const deleteComment = useCallback(
    async (input: DeleteCommentInput) => {
      if (target === null) {
        return;
      }

      const rawId = input.messageId ?? input.threadId;
      const parsedId = decodeCommentId(rawId);

      if (Option.isNone(parsedId)) {
        return;
      }

      try {
        await deleteMutation.mutateAsync(parsedId.value);
      } catch (error) {
        rethrowEditorCommentError(
          error instanceof Error ? error : new Error(String(error)),
          "Couldn’t delete this comment."
        );
      }
    },
    [deleteMutation, target]
  );

  if (target === null) {
    return {
      comments: undefined,
      createComment: undefined,
      currentUser,
      deleteComment: undefined,
      replyToComment: undefined,
      resolveComment: undefined,
    };
  }

  return {
    comments,
    createComment,
    currentUser,
    deleteComment,
    replyToComment,
    resolveComment,
  };
};
