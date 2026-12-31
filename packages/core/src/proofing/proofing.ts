import type {
  CampaignId,
  CampaignStatus,
  CreatePublicShareLinkInput,
  CreateTeamProofingCommentInput,
  OrganizationId,
  ProofingAnchorTargetType,
  ProofingCommentId,
  ProofingTargetKind,
  PublicClientApprovalInput,
  PublicClientCommentInput,
  PublicShareLinkId,
  ResolveProofingCommentInput,
  TemplateId,
} from "@repo/domain";
import {
  CampaignIdSchema,
  CampaignLinkClick,
  CampaignReport,
  OrganizationIdSchema,
  ProofingNotAvailable,
  ProofingStatus,
  ProofingTargetKindSchema,
  PublicShareLinkIdSchema,
  PublicShareLinkSummary,
  TemplateIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Option, Schema } from "effect";

import { CurrentUser } from "../account/current-user.ts";
import { isOrganizationIdBillingReadOnly } from "../billing/billing.ts";
import { Campaigns } from "../campaigns/campaigns.ts";
import { PublicPagesUrl } from "../instance/instance-config.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { InvalidToken, SignedTokens } from "../security/signed-tokens.ts";
import { Templates } from "../templates/templates.ts";
import {
  campaignProofingSnapshot,
  Proofing,
  templateProofingSnapshot,
} from "./proofing-port.ts";
import type {
  StoredProofingState,
  StoredPublicShareLink,
  VerifiedCampaignLiveReportToken,
  VerifiedClientProofingToken,
} from "./proofing-port.ts";

const decodeOrganizationId = Schema.decodeUnknownOption(OrganizationIdSchema);
const decodeShareLinkId = Schema.decodeUnknownOption(PublicShareLinkIdSchema);
const decodeTargetKind = Schema.decodeUnknownOption(ProofingTargetKindSchema);
const decodeCampaignId = Schema.decodeUnknownOption(CampaignIdSchema);
const decodeTemplateId = Schema.decodeUnknownOption(TemplateIdSchema);

const POSITIVE_INT = /^[1-9]\d{0,8}$/u;

const trimTrailingSlash = (origin: string) => {
  let result = origin;

  while (result.endsWith("/")) {
    result = result.slice(0, -1);
  }

  return result;
};

/** Signs a revocable `"client-proofing"` token binding org, share link, target, and generation (ADR 0048). */
export const signClientProofingToken = (input: {
  readonly organizationId: OrganizationId;
  readonly shareLinkId: PublicShareLinkId;
  readonly targetId: string;
  readonly targetKind: ProofingTargetKind;
  readonly tokenGeneration: number;
}) =>
  Effect.gen(function* signProofing() {
    const tokens = yield* SignedTokens;

    return yield* tokens.sign(
      "client-proofing",
      `${input.organizationId}.${input.shareLinkId}.${input.targetKind}.${input.targetId}.${input.tokenGeneration}`
    );
  });

/** Verifies a `"client-proofing"` signed token and decodes its bound identifiers. */
export const verifyClientProofingToken = (token: string) =>
  Effect.gen(function* verifyProofing() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("client-proofing", token);
    const parts = payload.split(".");

    if (parts.length !== 5) {
      return yield* new InvalidToken();
    }

    const [orgRaw, shareRaw, kindRaw, targetRaw, genRaw] = parts;
    const organizationId = decodeOrganizationId(orgRaw);
    const shareLinkId = decodeShareLinkId(shareRaw);
    const targetKind = decodeTargetKind(kindRaw);

    if (
      Option.isNone(organizationId) ||
      Option.isNone(shareLinkId) ||
      Option.isNone(targetKind) ||
      genRaw === undefined ||
      !POSITIVE_INT.test(genRaw)
    ) {
      return yield* new InvalidToken();
    }

    const resolvedTargetId: CampaignId | TemplateId | null =
      targetKind.value === "campaign"
        ? Option.getOrNull(decodeCampaignId(targetRaw))
        : Option.getOrNull(decodeTemplateId(targetRaw));

    if (resolvedTargetId === null) {
      return yield* new InvalidToken();
    }

    return {
      organizationId: organizationId.value,
      shareLinkId: shareLinkId.value,
      targetId: resolvedTargetId,
      targetKind: targetKind.value,
      tokenGeneration: Number(genRaw),
    } satisfies VerifiedClientProofingToken;
  });

/** Signs a revocable `"campaign-live-report"` token binding org, share link, Campaign, and generation (ADR 0048). */
export const signCampaignLiveReportToken = (input: {
  readonly campaignId: CampaignId;
  readonly organizationId: OrganizationId;
  readonly shareLinkId: PublicShareLinkId;
  readonly tokenGeneration: number;
}) =>
  Effect.gen(function* signReport() {
    const tokens = yield* SignedTokens;

    return yield* tokens.sign(
      "campaign-live-report",
      `${input.organizationId}.${input.shareLinkId}.${input.campaignId}.${input.tokenGeneration}`
    );
  });

/** Verifies a `"campaign-live-report"` signed token and decodes its bound identifiers. */
export const verifyCampaignLiveReportToken = (token: string) =>
  Effect.gen(function* verifyReport() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("campaign-live-report", token);
    const parts = payload.split(".");

    if (parts.length !== 4) {
      return yield* new InvalidToken();
    }

    const [orgRaw, shareRaw, campaignRaw, genRaw] = parts;
    const organizationId = decodeOrganizationId(orgRaw);
    const shareLinkId = decodeShareLinkId(shareRaw);
    const campaignId = decodeCampaignId(campaignRaw);

    if (
      Option.isNone(organizationId) ||
      Option.isNone(shareLinkId) ||
      Option.isNone(campaignId) ||
      genRaw === undefined ||
      !POSITIVE_INT.test(genRaw)
    ) {
      return yield* new InvalidToken();
    }

    return {
      campaignId: campaignId.value,
      organizationId: organizationId.value,
      shareLinkId: shareLinkId.value,
      tokenGeneration: Number(genRaw),
    } satisfies VerifiedCampaignLiveReportToken;
  });

const buildPublicShareLinkSummary = (link: StoredPublicShareLink) =>
  Effect.gen(function* buildLinkSummary() {
    const publicPagesUrl = yield* PublicPagesUrl;
    const origin = trimTrailingSlash(publicPagesUrl.origin);

    if (link.kind === "proofing") {
      const token = yield* signClientProofingToken({
        organizationId: link.organizationId,
        shareLinkId: link.id,
        targetId: link.targetId,
        targetKind: link.targetKind,
        tokenGeneration: link.tokenGeneration,
      });

      return new PublicShareLinkSummary({
        createdAt: link.createdAt,
        expiresAt: link.expiresAt,
        id: link.id,
        kind: link.kind,
        targetId: link.targetId,
        targetKind: link.targetKind,
        url: `${origin}/proof/${encodeURIComponent(token)}`,
      });
    }

    const campaignId = decodeCampaignId(link.targetId);

    if (Option.isNone(campaignId)) {
      return yield* Effect.die(
        new Error("Live report link has non-campaign target ID")
      );
    }

    const token = yield* signCampaignLiveReportToken({
      campaignId: campaignId.value,
      organizationId: link.organizationId,
      shareLinkId: link.id,
      tokenGeneration: link.tokenGeneration,
    });

    return new PublicShareLinkSummary({
      createdAt: link.createdAt,
      expiresAt: link.expiresAt,
      id: link.id,
      kind: link.kind,
      targetId: link.targetId,
      targetKind: link.targetKind,
      url: `${origin}/report/${encodeURIComponent(token)}`,
    });
  });

const assembleProofingStatus = (
  targetKind: ProofingTargetKind,
  targetId: string,
  state: StoredProofingState
) =>
  Effect.gen(function* buildStatus() {
    const proofingLink =
      state.proofingLink === null
        ? null
        : yield* buildPublicShareLinkSummary(state.proofingLink);

    const liveReportLink =
      state.liveReportLink === null
        ? null
        : yield* buildPublicShareLinkSummary(state.liveReportLink);

    const currentVersion = state.versions[0] ?? null;

    const latestApproval =
      state.approvals.find((entry) => entry.invalidatedAt === null) ?? null;

    const invalidatedApproval =
      latestApproval === null
        ? (state.approvals.find((entry) => entry.invalidatedAt !== null) ??
          null)
        : null;

    return new ProofingStatus({
      comments: state.comments,
      currentVersion,
      invalidatedApproval,
      latestApproval,
      liveReportLink,
      proofingLink,
      targetId,
      targetKind,
      versions: state.versions,
    });
  });

const resolveOptionalExpiresAt = (
  input: typeof CreatePublicShareLinkInput.Type | undefined
) =>
  Effect.gen(function* computeExpiry() {
    const days = input?.expiresInDays;

    if (days === undefined || days === null) {
      return null;
    }

    const now = yield* DateTime.now;

    return DateTime.add(now, { days });
  });

const optionalActingUser = Effect.serviceOption(CurrentUser).pipe(
  Effect.map(
    Option.match({
      onNone: () => ({ email: null, id: null }),
      onSome: (user) => ({ email: user.email, id: user.id }),
    })
  )
);

const normalizeTargetAnchor = (input: {
  readonly blockId?: string | null | undefined;
  readonly blockLabel?: string | null | undefined;
  readonly targetType?: ProofingAnchorTargetType | undefined;
}) => {
  const rawBlockId = input.blockId?.trim() ?? "";

  if (rawBlockId === "") {
    return {
      blockId: null,
      blockLabel: null,
      targetType: "email" as const,
    };
  }

  const targetType: ProofingAnchorTargetType =
    input.targetType === "row" ? "row" : "block";

  const rawLabel = input.blockLabel?.trim() ?? "";

  return {
    blockId: rawBlockId,
    blockLabel: rawLabel === "" ? null : rawLabel,
    targetType,
  };
};

/** Returns a Campaign's active proofing & live report links, numbered versions, comments, and sign-off status. */
export const getCampaignProofingStatus = (campaignId: CampaignId) =>
  Effect.gen(function* getCampaignProofing() {
    const campaigns = yield* Campaigns;
    const proofing = yield* Proofing;
    const campaign = yield* campaigns.get(campaignId);
    const state = yield* proofing.getState("campaign", campaign.id);

    return yield* assembleProofingStatus("campaign", campaign.id, state);
  });

/** Enables (or returns the active) client proofing link for a draft Campaign and ensures an initial version snapshot exists. */
export const createCampaignProofingLink = (
  campaignId: CampaignId,
  input?: typeof CreatePublicShareLinkInput.Type
) =>
  Effect.gen(function* enableCampaignProofing() {
    const campaigns = yield* Campaigns;
    const proofing = yield* Proofing;
    const campaign = yield* campaigns.get(campaignId);

    if (campaign.status !== "draft") {
      return yield* new ProofingNotAvailable({
        detail:
          "Client proofing links can only be created for draft campaigns.",
      });
    }

    const actor = yield* optionalActingUser;
    const expiresAt = yield* resolveOptionalExpiresAt(input);

    const link = yield* proofing.createShareLink({
      createdByUserId: actor.id,
      expiresAt,
      kind: "proofing",
      targetId: campaign.id,
      targetKind: "campaign",
    });

    return yield* buildPublicShareLinkSummary(link);
  });

/** Revokes the active client proofing link for a Campaign. */
export const revokeCampaignProofingLink = (campaignId: CampaignId) =>
  Effect.gen(function* revokeCampaignProofing() {
    const campaigns = yield* Campaigns;
    const proofing = yield* Proofing;
    const campaign = yield* campaigns.get(campaignId);
    const actor = yield* optionalActingUser;

    yield* proofing.revokeShareLink({
      kind: "proofing",
      revokedByUserId: actor.id,
      targetId: campaign.id,
      targetKind: "campaign",
    });
  });

/** Enables (or returns the active) read-only live report link for a Campaign that has started sending. */
export const createCampaignLiveReportLink = (
  campaignId: CampaignId,
  input?: typeof CreatePublicShareLinkInput.Type
) =>
  Effect.gen(function* enableCampaignReport() {
    const campaigns = yield* Campaigns;
    const proofing = yield* Proofing;
    const campaign = yield* campaigns.get(campaignId);

    if (campaign.status === "draft" || campaign.status === "scheduled") {
      return yield* new ProofingNotAvailable({
        detail:
          "Live report links become available once a campaign starts sending.",
      });
    }

    const actor = yield* optionalActingUser;
    const expiresAt = yield* resolveOptionalExpiresAt(input);

    const link = yield* proofing.createShareLink({
      createdByUserId: actor.id,
      expiresAt,
      kind: "live_report",
      targetId: campaign.id,
      targetKind: "campaign",
    });

    return yield* buildPublicShareLinkSummary(link);
  });

/** Revokes the active live report link for a Campaign. */
export const revokeCampaignLiveReportLink = (campaignId: CampaignId) =>
  Effect.gen(function* revokeCampaignReport() {
    const campaigns = yield* Campaigns;
    const proofing = yield* Proofing;
    const campaign = yield* campaigns.get(campaignId);
    const actor = yield* optionalActingUser;

    yield* proofing.revokeShareLink({
      kind: "live_report",
      revokedByUserId: actor.id,
      targetId: campaign.id,
      targetKind: "campaign",
    });
  });

/** Posts an authenticated team comment or reply on a Campaign (wired to `<mailquilt-editor>` and proofing). */
export const createCampaignProofingComment = (
  campaignId: CampaignId,
  input: typeof CreateTeamProofingCommentInput.Type
) =>
  Effect.gen(function* postCampaignComment() {
    const campaigns = yield* Campaigns;
    const proofing = yield* Proofing;
    const campaign = yield* campaigns.get(campaignId);
    const actor = yield* optionalActingUser;
    const anchor = normalizeTargetAnchor(input);

    return yield* proofing.createTeamComment({
      authorEmail: actor.email,
      authorUserId: actor.id,
      blockId: anchor.blockId,
      blockLabel: anchor.blockLabel,
      body: input.body,
      parentCommentId: input.parentCommentId ?? null,
      targetId: campaign.id,
      targetKind: "campaign",
      targetType: anchor.targetType,
    });
  });

/** Resolves or reopens a comment thread on a Campaign. */
export const resolveCampaignProofingComment = (
  campaignId: CampaignId,
  commentId: ProofingCommentId,
  input: typeof ResolveProofingCommentInput.Type
) =>
  Effect.gen(function* resolveCampaignComment() {
    const campaigns = yield* Campaigns;
    const proofing = yield* Proofing;
    const campaign = yield* campaigns.get(campaignId);
    const actor = yield* optionalActingUser;

    return yield* proofing.resolveComment({
      commentId,
      resolved: input.resolved,
      resolvedByUserId: actor.id,
      targetId: campaign.id,
      targetKind: "campaign",
    });
  });

/** Deletes a comment or thread on a Campaign. */
export const deleteCampaignProofingComment = (
  campaignId: CampaignId,
  commentId: ProofingCommentId
) =>
  Effect.gen(function* removeCampaignComment() {
    const campaigns = yield* Campaigns;
    const proofing = yield* Proofing;
    const campaign = yield* campaigns.get(campaignId);

    yield* proofing.deleteComment({
      commentId,
      targetId: campaign.id,
      targetKind: "campaign",
    });
  });

/** Returns a Template's active proofing link, numbered versions, comments, and sign-off status. */
export const getTemplateProofingStatus = (templateId: TemplateId) =>
  Effect.gen(function* getTemplateProofing() {
    const templates = yield* Templates;
    const proofing = yield* Proofing;
    const template = yield* templates.get(templateId);
    const state = yield* proofing.getState("template", template.id);

    return yield* assembleProofingStatus("template", template.id, state);
  });

/** Enables (or returns the active) client proofing link for a Template and ensures an initial version snapshot exists. */
export const createTemplateProofingLink = (
  templateId: TemplateId,
  input?: typeof CreatePublicShareLinkInput.Type
) =>
  Effect.gen(function* enableTemplateProofing() {
    const templates = yield* Templates;
    const proofing = yield* Proofing;
    const template = yield* templates.get(templateId);
    const actor = yield* optionalActingUser;
    const expiresAt = yield* resolveOptionalExpiresAt(input);

    const link = yield* proofing
      .createShareLink({
        createdByUserId: actor.id,
        expiresAt,
        kind: "proofing",
        targetId: template.id,
        targetKind: "template",
      })
      .pipe(Effect.catchTag("ProofingNotAvailable", Effect.die));

    return yield* buildPublicShareLinkSummary(link);
  });

/** Revokes the active client proofing link for a Template. */
export const revokeTemplateProofingLink = (templateId: TemplateId) =>
  Effect.gen(function* revokeTemplateProofing() {
    const templates = yield* Templates;
    const proofing = yield* Proofing;
    const template = yield* templates.get(templateId);
    const actor = yield* optionalActingUser;

    yield* proofing.revokeShareLink({
      kind: "proofing",
      revokedByUserId: actor.id,
      targetId: template.id,
      targetKind: "template",
    });
  });

/** Posts an authenticated team comment or reply on a Template. */
export const createTemplateProofingComment = (
  templateId: TemplateId,
  input: typeof CreateTeamProofingCommentInput.Type
) =>
  Effect.gen(function* postTemplateComment() {
    const templates = yield* Templates;
    const proofing = yield* Proofing;
    const template = yield* templates.get(templateId);
    const actor = yield* optionalActingUser;
    const anchor = normalizeTargetAnchor(input);

    return yield* proofing.createTeamComment({
      authorEmail: actor.email,
      authorUserId: actor.id,
      blockId: anchor.blockId,
      blockLabel: anchor.blockLabel,
      body: input.body,
      parentCommentId: input.parentCommentId ?? null,
      targetId: template.id,
      targetKind: "template",
      targetType: anchor.targetType,
    });
  });

/** Resolves or reopens a comment thread on a Template. */
export const resolveTemplateProofingComment = (
  templateId: TemplateId,
  commentId: ProofingCommentId,
  input: typeof ResolveProofingCommentInput.Type
) =>
  Effect.gen(function* resolveTemplateComment() {
    const templates = yield* Templates;
    const proofing = yield* Proofing;
    const template = yield* templates.get(templateId);
    const actor = yield* optionalActingUser;

    return yield* proofing.resolveComment({
      commentId,
      resolved: input.resolved,
      resolvedByUserId: actor.id,
      targetId: template.id,
      targetKind: "template",
    });
  });

/** Deletes a comment or thread on a Template. */
export const deleteTemplateProofingComment = (
  templateId: TemplateId,
  commentId: ProofingCommentId
) =>
  Effect.gen(function* removeTemplateComment() {
    const templates = yield* Templates;
    const proofing = yield* Proofing;
    const template = yield* templates.get(templateId);

    yield* proofing.deleteComment({
      commentId,
      targetId: template.id,
      targetKind: "template",
    });
  });

const sanitizePublicReportLinkUrl = (rawUrl: string) => {
  const parsed = URL.parse(rawUrl);

  if (
    parsed !== null &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    parsed.origin !== "null"
  ) {
    return `${parsed.origin}${parsed.pathname}`;
  }

  const withoutFragment = rawUrl.split("#", 1)[0] ?? "";
  const withoutQuery = withoutFragment.split("?", 1)[0] ?? "";
  const schemeIndex = withoutQuery.indexOf("://");

  if (schemeIndex !== -1) {
    const scheme = withoutQuery.slice(0, schemeIndex + 3);
    const rest = withoutQuery.slice(schemeIndex + 3);
    const slashIndex = rest.indexOf("/");
    const authority = slashIndex === -1 ? rest : rest.slice(0, slashIndex);
    const path = slashIndex === -1 ? "" : rest.slice(slashIndex);
    const atIndex = authority.lastIndexOf("@");

    const cleanAuthority =
      atIndex === -1 ? authority : authority.slice(atIndex + 1);

    return `${scheme}${cleanAuthority}${path}`;
  }

  return withoutQuery;
};

const aggregatePublicReportLinks = (links: readonly CampaignLinkClick[]) => {
  const grouped = new Map<
    string,
    {
      botClicks: number;
      humanClicks: number;
      reviewClicks: number;
      totalClicks: number;
      uniqueClicks: number;
      uniqueHumanClicks: number;
    }
  >();

  for (const link of links) {
    const normalizedUrl = sanitizePublicReportLinkUrl(link.url);

    if (normalizedUrl.length === 0) {
      continue;
    }

    const existing = grouped.get(normalizedUrl);

    if (existing === undefined) {
      grouped.set(normalizedUrl, {
        botClicks: link.botClicks,
        humanClicks: link.humanClicks,
        reviewClicks: link.reviewClicks,
        totalClicks: link.totalClicks,
        uniqueClicks: link.uniqueClicks,
        uniqueHumanClicks: link.uniqueHumanClicks,
      });
    } else {
      existing.botClicks += link.botClicks;
      existing.humanClicks += link.humanClicks;
      existing.reviewClicks += link.reviewClicks;
      existing.totalClicks += link.totalClicks;
      existing.uniqueClicks += link.uniqueClicks;
      existing.uniqueHumanClicks += link.uniqueHumanClicks;
    }
  }

  return [...grouped.entries()]
    .map(
      ([url, counts]) =>
        new CampaignLinkClick({
          botClicks: counts.botClicks,
          humanClicks: counts.humanClicks,
          reviewClicks: counts.reviewClicks,
          totalClicks: counts.totalClicks,
          uniqueClicks: counts.uniqueClicks,
          uniqueHumanClicks: counts.uniqueHumanClicks,
          url,
        })
    )
    .toSorted(
      (a, b) =>
        b.uniqueHumanClicks - a.uniqueHumanClicks ||
        b.uniqueClicks - a.uniqueClicks ||
        b.totalClicks - a.totalClicks ||
        a.url.localeCompare(b.url)
    );
};

/** Verifies a cookieless client proofing token and loads the public proofing review data. */
export const getPublicProofingPageData = (token: string) =>
  Effect.gen(function* loadPublicProofing() {
    const verified = yield* verifyClientProofingToken(token).pipe(
      Effect.option
    );

    if (Option.isNone(verified)) {
      return { status: "not_found" as const };
    }

    const proofing = yield* Proofing;
    const result = yield* proofing.lookupPublicProofing(verified.value);

    if (result.status !== "ok") {
      return result;
    }

    if (yield* isOrganizationIdBillingReadOnly(verified.value.organizationId)) {
      return { status: "gone" as const };
    }

    return result;
  });

/** Verifies a cookieless client proofing token and posts a client comment or reply. */
export const postPublicProofingComment = (
  token: string,
  input: typeof PublicClientCommentInput.Type & {
    readonly versionNumber?: number | null | undefined;
  }
) =>
  Effect.gen(function* submitPublicComment() {
    const verified = yield* verifyClientProofingToken(token).pipe(
      Effect.option
    );

    if (Option.isNone(verified)) {
      return { status: "not_found" as const };
    }

    const proofing = yield* Proofing;
    const lookup = yield* proofing.lookupPublicProofing(verified.value);

    if (lookup.status !== "ok") {
      return lookup;
    }

    if (yield* isOrganizationIdBillingReadOnly(verified.value.organizationId)) {
      return { status: "gone" as const };
    }

    const anchor = normalizeTargetAnchor(input);

    return yield* proofing.createPublicClientComment({
      authorEmail: input.authorEmail ?? null,
      authorName: input.authorName,
      blockId: anchor.blockId,
      blockLabel: anchor.blockLabel,
      body: input.body,
      parentCommentId: input.parentCommentId ?? null,
      targetType: anchor.targetType,
      token: verified.value,
      versionNumber: input.versionNumber ?? null,
    });
  });

/** Verifies a cookieless client proofing token and records an immutable timestamped approval. */
export const approvePublicProofingVersion = (
  token: string,
  input: typeof PublicClientApprovalInput.Type
) =>
  Effect.gen(function* submitPublicApproval() {
    const verified = yield* verifyClientProofingToken(token).pipe(
      Effect.option
    );

    if (Option.isNone(verified)) {
      return { status: "not_found" as const };
    }

    const proofing = yield* Proofing;
    const lookup = yield* proofing.lookupPublicProofing(verified.value);

    if (lookup.status !== "ok") {
      return lookup;
    }

    if (yield* isOrganizationIdBillingReadOnly(verified.value.organizationId)) {
      return { status: "gone" as const };
    }

    return yield* proofing.recordPublicClientApproval({
      approverEmail: input.approverEmail ?? null,
      approverName: input.approverName,
      contentSha256: input.contentSha256,
      note:
        input.note === undefined || input.note === null || input.note === ""
          ? null
          : input.note,
      token: verified.value,
      versionNumber: input.versionNumber,
    });
  });

/** Result of loading a cookieless signed live Campaign report. */
export type PublicLiveReportResult =
  | { readonly status: "not_found" }
  | { readonly status: "gone" }
  | {
      readonly campaignStatus: CampaignStatus;
      readonly campaignSubject: string;
      readonly organizationName: string;
      readonly recipientsTotal: number;
      readonly report: CampaignReport;
      readonly sentAt: DateTime.Utc | null;
      readonly status: "ok";
      readonly updatedAt: DateTime.Utc;
    };

/** Verifies a cookieless `"campaign-live-report"` token and returns strictly aggregate Campaign report metrics. */
export const getPublicLiveReportData = (token: string) =>
  Effect.gen(function* loadPublicReport() {
    const verified = yield* verifyCampaignLiveReportToken(token).pipe(
      Effect.option
    );

    if (Option.isNone(verified)) {
      return { status: "not_found" as const } satisfies PublicLiveReportResult;
    }

    const proofing = yield* Proofing;
    const lookup = yield* proofing.lookupPublicLiveReport(verified.value);

    if (lookup.status !== "ok") {
      return lookup satisfies PublicLiveReportResult;
    }

    if (yield* isOrganizationIdBillingReadOnly(verified.value.organizationId)) {
      return { status: "gone" as const } satisfies PublicLiveReportResult;
    }

    const campaigns = yield* Campaigns;

    const reportOption = yield* campaigns
      .report(verified.value.campaignId)
      .pipe(
        Effect.provideService(CurrentOrganization, {
          id: lookup.organizationId,
        }),
        Effect.option
      );

    if (Option.isNone(reportOption)) {
      return { status: "not_found" as const };
    }

    const sanitizedReport = new CampaignReport({
      ...reportOption.value,
      links: aggregatePublicReportLinks(reportOption.value.links),
    });

    return {
      campaignStatus: lookup.campaignStatus,
      campaignSubject: lookup.campaignSubject,
      organizationName: lookup.organizationName,
      recipientsTotal: lookup.recipientsTotal,
      report: sanitizedReport,
      sentAt: lookup.sentAt,
      status: "ok" as const,
      updatedAt: lookup.updatedAt,
    };
  });

/** Invalidates proofing after `syncVisualContentBlock` updates drafts in bulk. */
export const notifySyncedDraftsEdited = (input: {
  readonly campaignIds: readonly CampaignId[];
  readonly templateIds: readonly TemplateId[];
}) =>
  Effect.gen(function* notifySynced() {
    const proofing = yield* Effect.serviceOption(Proofing);

    if (Option.isNone(proofing)) {
      return;
    }

    const campaigns = yield* Effect.serviceOption(Campaigns);
    const templates = yield* Effect.serviceOption(Templates);
    const actor = yield* optionalActingUser;

    if (Option.isSome(campaigns)) {
      for (const campaignId of input.campaignIds) {
        const campaignOpt = yield* campaigns.value
          .get(campaignId)
          .pipe(Effect.option);

        if (
          Option.isSome(campaignOpt) &&
          campaignOpt.value.status === "draft"
        ) {
          yield* proofing.value.recordDraftEdit({
            ...campaignProofingSnapshot(campaignOpt.value),
            editedByUserId: actor.id,
            reason: "content_block_synced",
            targetId: campaignOpt.value.id,
            targetKind: "campaign",
          });
        }
      }
    }

    if (Option.isSome(templates)) {
      for (const templateId of input.templateIds) {
        const templateOpt = yield* templates.value
          .get(templateId)
          .pipe(Effect.option);

        if (Option.isSome(templateOpt)) {
          yield* proofing.value.recordDraftEdit({
            ...templateProofingSnapshot(templateOpt.value),
            editedByUserId: actor.id,
            reason: "content_block_synced",
            targetId: templateOpt.value.id,
            targetKind: "template",
          });
        }
      }
    }
  });
