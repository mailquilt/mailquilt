import { createHash } from "node:crypto";

import type {
  Campaign,
  CampaignId,
  CampaignStatus,
  OrganizationId,
  ProofingAnchorTargetType,
  ProofingApprovalSummary,
  ProofingBlockAnchor,
  ProofingCommentId,
  ProofingCommentItem,
  ProofingCommentNotFound,
  ProofingInvalidationReason,
  ProofingNotAvailable,
  ProofingTargetKind,
  ProofingVersionId,
  ProofingVersionSummary,
  PublicShareLinkId,
  PublicShareLinkNotFound,
  ShareLinkKind,
  Template,
  TemplateId,
  UserId,
} from "@repo/domain";
import { extractProofingBlockAnchors } from "@repo/domain";
import { Context, Effect, Option } from "effect";
import type { DateTime } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";

/** Persisted active share link row returned by the `Proofing` repository port. */
export interface StoredPublicShareLink {
  readonly createdAt: DateTime.Utc;
  readonly expiresAt: DateTime.Utc | null;
  readonly id: PublicShareLinkId;
  readonly kind: ShareLinkKind;
  readonly organizationId: OrganizationId;
  readonly targetId: string;
  readonly targetKind: ProofingTargetKind;
  readonly tokenGeneration: number;
}

/** Persisted proofing version snapshot including HTML preview body. */
export interface StoredProofingVersion extends ProofingVersionSummary {
  readonly html: string;
}

/** Stored proofing state for one Campaign or Template inside its Organization. */
export interface StoredProofingState {
  readonly approvals: readonly ProofingApprovalSummary[];
  readonly comments: readonly ProofingCommentItem[];
  readonly liveReportLink: StoredPublicShareLink | null;
  readonly proofingLink: StoredPublicShareLink | null;
  readonly versions: readonly ProofingVersionSummary[];
}

/** Result of looking up a cookieless public client proofing token. */
export type PublicProofingLookupResult =
  | { readonly status: "not_found" }
  | { readonly status: "gone" }
  | {
      readonly approvals: readonly ProofingApprovalSummary[];
      readonly comments: readonly ProofingCommentItem[];
      readonly fromLine: string | null;
      readonly organizationName: string;
      readonly status: "ok";
      readonly targetKind: ProofingTargetKind;
      readonly targetTitle: string;
      readonly versions: readonly StoredProofingVersion[];
    };

/** Result of submitting a public client comment or approval. */
export type PublicProofingWriteResult =
  | { readonly status: "not_found" }
  | { readonly status: "gone" }
  | { readonly status: "stale_version" }
  | { readonly status: "already_approved" }
  | { readonly status: "ok" };

/** Result of looking up a cookieless public live Campaign report token. */
export type PublicLiveReportLookupResult =
  | { readonly status: "not_found" }
  | { readonly status: "gone" }
  | {
      readonly campaignStatus: CampaignStatus;
      readonly campaignSubject: string;
      readonly organizationId: OrganizationId;
      readonly organizationName: string;
      readonly recipientsTotal: number;
      readonly sentAt: DateTime.Utc | null;
      readonly status: "ok";
      readonly updatedAt: DateTime.Utc;
    };

/** Verified payload of a `"client-proofing"` signed token. */
export interface VerifiedClientProofingToken {
  readonly organizationId: OrganizationId;
  readonly shareLinkId: PublicShareLinkId;
  readonly targetId: CampaignId | TemplateId;
  readonly targetKind: ProofingTargetKind;
  readonly tokenGeneration: number;
}

/** Verified payload of a `"campaign-live-report"` signed token. */
export interface VerifiedCampaignLiveReportToken {
  readonly campaignId: CampaignId;
  readonly organizationId: OrganizationId;
  readonly shareLinkId: PublicShareLinkId;
  readonly tokenGeneration: number;
}

/** Draft snapshot inputs hashed and persisted for proofing versions and auto-invalidation. */
export interface ProofingDraftSnapshotInput {
  readonly blockAnchors: readonly ProofingBlockAnchor[];
  readonly contentSha256: string;
  readonly html: string;
  readonly preheader: string | null;
  readonly subject: string;
}

/** Port: persistence for revocable share links, proofing versions, canvas comments, and sign-offs (ADR 0048). */
export class Proofing extends Context.Service<
  Proofing,
  {
    readonly getState: (
      targetKind: ProofingTargetKind,
      targetId: string
    ) => Effect.Effect<StoredProofingState, never, CurrentOrganization>;
    readonly createShareLink: (input: {
      readonly createdByUserId: UserId | null;
      readonly expiresAt: DateTime.Utc | null;
      readonly kind: ShareLinkKind;
      readonly targetId: string;
      readonly targetKind: ProofingTargetKind;
    }) => Effect.Effect<
      StoredPublicShareLink,
      ProofingNotAvailable,
      CurrentOrganization
    >;
    readonly revokeShareLink: (input: {
      readonly kind: ShareLinkKind;
      readonly revokedByUserId: UserId | null;
      readonly targetId: string;
      readonly targetKind: ProofingTargetKind;
    }) => Effect.Effect<void, PublicShareLinkNotFound, CurrentOrganization>;
    readonly ensureVersionSnapshot: (
      input: ProofingDraftSnapshotInput & {
        readonly createdByUserId: UserId | null;
        readonly targetId: string;
        readonly targetKind: ProofingTargetKind;
      }
    ) => Effect.Effect<ProofingVersionSummary, never, CurrentOrganization>;
    readonly recordDraftEdit: (
      input: ProofingDraftSnapshotInput & {
        readonly editedByUserId: UserId | null;
        readonly reason: ProofingInvalidationReason;
        readonly targetId: string;
        readonly targetKind: ProofingTargetKind;
      }
    ) => Effect.Effect<void, never, CurrentOrganization>;
    readonly createTeamComment: (input: {
      readonly authorEmail: string | null;
      readonly authorUserId: UserId | null;
      readonly blockId: string | null;
      readonly blockLabel: string | null;
      readonly body: string;
      readonly parentCommentId: ProofingCommentId | null;
      readonly targetId: string;
      readonly targetKind: ProofingTargetKind;
      readonly targetType: ProofingAnchorTargetType;
      readonly versionId?: ProofingVersionId | null | undefined;
    }) => Effect.Effect<
      ProofingCommentItem,
      ProofingCommentNotFound,
      CurrentOrganization
    >;
    readonly resolveComment: (input: {
      readonly commentId: ProofingCommentId;
      readonly resolved: boolean;
      readonly resolvedByUserId: UserId | null;
      readonly targetId: string;
      readonly targetKind: ProofingTargetKind;
    }) => Effect.Effect<
      ProofingCommentItem,
      ProofingCommentNotFound,
      CurrentOrganization
    >;
    readonly deleteComment: (input: {
      readonly commentId: ProofingCommentId;
      readonly targetId: string;
      readonly targetKind: ProofingTargetKind;
    }) => Effect.Effect<void, ProofingCommentNotFound, CurrentOrganization>;
    readonly lookupPublicProofing: (
      token: VerifiedClientProofingToken
    ) => Effect.Effect<PublicProofingLookupResult>;
    readonly createPublicClientComment: (input: {
      readonly authorEmail: string | null;
      readonly authorName: string;
      readonly blockId: string | null;
      readonly blockLabel: string | null;
      readonly body: string;
      readonly parentCommentId: ProofingCommentId | null;
      readonly targetType: ProofingAnchorTargetType;
      readonly token: VerifiedClientProofingToken;
      readonly versionNumber: number | null;
    }) => Effect.Effect<PublicProofingWriteResult>;
    readonly recordPublicClientApproval: (input: {
      readonly approverEmail: string | null;
      readonly approverName: string;
      readonly contentSha256: string;
      readonly note: string | null;
      readonly token: VerifiedClientProofingToken;
      readonly versionNumber: number;
    }) => Effect.Effect<PublicProofingWriteResult>;
    readonly lookupPublicLiveReport: (
      token: VerifiedCampaignLiveReportToken
    ) => Effect.Effect<PublicLiveReportLookupResult>;
  }
>()("@repo/core/Proofing") {}

/** Computes a deterministic SHA-256 hex digest over a draft's material email content. */
export const computeProofingContentSha256 = (input: {
  readonly abTest?: unknown;
  readonly defaultLocale?: string | null;
  readonly document?: unknown;
  readonly from?: unknown;
  readonly html: string;
  readonly localeVariants?: unknown;
  readonly markdown?: string | null;
  readonly mjml?: string | null;
  readonly name?: string | null;
  readonly preheader?: string | null;
  readonly replyTo?: string | null;
  readonly requiredVariables?: unknown;
  readonly subject: string;
  readonly text?: string | null;
  readonly utmConfig?: unknown;
}) =>
  createHash("sha256")
    .update(
      JSON.stringify({
        abTest: input.abTest ?? null,
        defaultLocale: input.defaultLocale ?? null,
        document: input.document ?? null,
        from: input.from ?? null,
        html: input.html,
        localeVariants: input.localeVariants ?? null,
        markdown: input.markdown ?? null,
        mjml: input.mjml ?? null,
        name: input.name ?? null,
        preheader: input.preheader ?? null,
        replyTo: input.replyTo ?? null,
        requiredVariables: input.requiredVariables ?? null,
        subject: input.subject,
        text: input.text ?? null,
        utmConfig: input.utmConfig ?? null,
      }),
      "utf-8"
    )
    .digest("hex");

/** Builds the deterministic proofing snapshot payload from a Campaign. */
export const campaignProofingSnapshot = (
  campaign: Pick<
    Campaign,
    | "abTest"
    | "defaultLocale"
    | "document"
    | "from"
    | "html"
    | "localeVariants"
    | "markdown"
    | "preheader"
    | "replyTo"
    | "subject"
    | "utmConfig"
  >
) =>
  ({
    blockAnchors: extractProofingBlockAnchors(campaign.document),
    contentSha256: computeProofingContentSha256({
      abTest: campaign.abTest,
      defaultLocale: campaign.defaultLocale,
      document: campaign.document,
      from: campaign.from,
      html: campaign.html,
      localeVariants: campaign.localeVariants,
      markdown: campaign.markdown,
      preheader: campaign.preheader,
      replyTo: campaign.replyTo,
      subject: campaign.subject,
      utmConfig: campaign.utmConfig,
    }),
    html: campaign.html,
    preheader: campaign.preheader,
    subject: campaign.subject,
  }) satisfies ProofingDraftSnapshotInput;

const normalizeRequiredVariables = (variables: Template["requiredVariables"]) =>
  [...variables]
    .map((variable) => ({
      description: variable.description,
      key: variable.key,
      required: variable.required,
      type: variable.type,
    }))
    .toSorted((a, b) => a.key.localeCompare(b.key));

/** Builds the deterministic proofing snapshot payload from a Template. */
export const templateProofingSnapshot = (
  template: Pick<
    Template,
    | "defaultLocale"
    | "document"
    | "html"
    | "localeVariants"
    | "markdown"
    | "mjml"
    | "name"
    | "requiredVariables"
    | "subject"
    | "text"
  >
) =>
  ({
    blockAnchors: extractProofingBlockAnchors(template.document),
    contentSha256: computeProofingContentSha256({
      defaultLocale: template.defaultLocale,
      document: template.document,
      html: template.html,
      localeVariants: template.localeVariants,
      markdown: template.markdown,
      mjml: template.mjml,
      name: template.name,
      preheader: null,
      requiredVariables: normalizeRequiredVariables(template.requiredVariables),
      subject: template.subject ?? template.name,
      text: template.text,
    }),
    html: template.html,
    preheader: null,
    subject: template.subject ?? template.name,
  }) satisfies ProofingDraftSnapshotInput;

const optionalActingUserId = Effect.serviceOption(CurrentUser).pipe(
  Effect.map(
    Option.match({
      onNone: () => null,
      onSome: (user) => user.id,
    })
  )
);

/** Automatically invalidates any active approval and records a new proofing version when a Campaign draft changes. */
export const notifyCampaignDraftEdited = (
  campaign: Campaign,
  reason: ProofingInvalidationReason = "edited"
) =>
  Effect.gen(function* handleCampaignEdit() {
    if (campaign.status !== "draft") {
      return;
    }

    const proofing = yield* Effect.serviceOption(Proofing);

    if (Option.isNone(proofing)) {
      return;
    }

    const editedByUserId = yield* optionalActingUserId;

    yield* proofing.value.recordDraftEdit({
      ...campaignProofingSnapshot(campaign),
      editedByUserId,
      reason,
      targetId: campaign.id,
      targetKind: "campaign",
    });
  });

/** Automatically invalidates any active approval and records a new proofing version when a Template draft changes. */
export const notifyTemplateDraftEdited = (
  template: Template,
  reason: ProofingInvalidationReason = "edited"
) =>
  Effect.gen(function* handleTemplateEdit() {
    const proofing = yield* Effect.serviceOption(Proofing);

    if (Option.isNone(proofing)) {
      return;
    }

    const editedByUserId = yield* optionalActingUserId;

    yield* proofing.value.recordDraftEdit({
      ...templateProofingSnapshot(template),
      editedByUserId,
      reason,
      targetId: template.id,
      targetKind: "template",
    });
  });
