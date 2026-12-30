import { Option, Schema } from "effect";

import { EmailAddress, PersonName } from "../account/account.ts";
import {
  ProofingApprovalIdSchema,
  ProofingCommentIdSchema,
  ProofingVersionIdSchema,
  PublicShareLinkIdSchema,
  UserIdSchema,
} from "../ids.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** Public read rate limit for `/proof/:token` and `/report/:token`: 120 requests per minute per IP. */
export const PUBLIC_SHARE_READ_RATE_LIMIT = {
  max: 120,
  minutes: 1,
} as const;

/** Public write rate limit for `/proof/:token/comments` and `/proof/:token/approve`: 20 requests per minute per IP. */
export const PUBLIC_PROOFING_WRITE_RATE_LIMIT = {
  max: 20,
  minutes: 1,
} as const;

const MAX_PROOFING_COMMENT_LENGTH = 4000;

const MAX_PROOFING_APPROVAL_NOTE_LENGTH = 500;

const MAX_PROOFING_BLOCK_ANCHORS = 40;

export const ShareLinkKindSchema = Schema.Literals(["proofing", "live_report"]);

export type ShareLinkKind = typeof ShareLinkKindSchema.Type;

export const ProofingTargetKindSchema = Schema.Literals([
  "campaign",
  "template",
]);

export type ProofingTargetKind = typeof ProofingTargetKindSchema.Type;

const ProofingAuthorKindSchema = Schema.Literals(["team", "client"]);

export type ProofingAuthorKind = typeof ProofingAuthorKindSchema.Type;

const ProofingAnchorTargetTypeSchema = Schema.Literals([
  "email",
  "row",
  "block",
]);

export type ProofingAnchorTargetType =
  typeof ProofingAnchorTargetTypeSchema.Type;

export const ProofingInvalidationReasonSchema = Schema.Literals([
  "edited",
  "content_block_synced",
  "rolled_back",
]);

export type ProofingInvalidationReason =
  typeof ProofingInvalidationReasonSchema.Type;

/** One numbered visual block or row anchor extracted for cookieless proofing previews. */
export class ProofingBlockAnchor extends Schema.Class<ProofingBlockAnchor>(
  "ProofingBlockAnchor"
)({
  id: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(128),
    noNulCharacters
  ),
  index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  kind: Schema.Literals(["row", "block"]),
  label: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(80),
    noNulCharacters
  ),
}) {}

export const ProofingBlockAnchorsSchema = Schema.Array(ProofingBlockAnchor);

/** Short 8-character hex verification fingerprint derived from a content SHA-256. */
export const proofingVerificationIdOf = (contentSha256: string) =>
  contentSha256.slice(0, 8).toLowerCase();

/** Active revocable public share link returned to Organization members. */
export class PublicShareLinkSummary extends Schema.Class<PublicShareLinkSummary>(
  "PublicShareLinkSummary"
)({
  createdAt: Schema.DateTimeUtcFromString,
  expiresAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  id: PublicShareLinkIdSchema,
  kind: ShareLinkKindSchema,
  targetId: Schema.String,
  targetKind: ProofingTargetKindSchema,
  url: Schema.String,
}) {}

/** Immutable client sign-off receipt for a numbered proofing version. */
export class ProofingApprovalSummary extends Schema.Class<ProofingApprovalSummary>(
  "ProofingApprovalSummary"
)({
  approvedAt: Schema.DateTimeUtcFromString,
  approverEmail: Schema.NullOr(Schema.String),
  approverName: Schema.String,
  contentSha256: Schema.String,
  id: ProofingApprovalIdSchema,
  invalidatedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  invalidatedReason: Schema.NullOr(ProofingInvalidationReasonSchema),
  note: Schema.NullOr(Schema.String),
  verificationId: Schema.String,
  versionId: ProofingVersionIdSchema,
  versionNumber: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
}) {}

/** Numbered proofing snapshot summary returned in proofing history lists. */
export class ProofingVersionSummary extends Schema.Class<ProofingVersionSummary>(
  "ProofingVersionSummary"
)({
  approval: Schema.NullOr(ProofingApprovalSummary),
  blockAnchors: ProofingBlockAnchorsSchema,
  contentSha256: Schema.String,
  createdAt: Schema.DateTimeUtcFromString,
  createdByName: Schema.NullOr(Schema.String),
  id: ProofingVersionIdSchema,
  preheader: Schema.NullOr(Schema.String),
  subject: Schema.String,
  verificationId: Schema.String,
  versionNumber: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
}) {}

/** One comment message or reply shared between `<mailquilt-editor>` and cookieless proofing. */
export class ProofingCommentItem extends Schema.Class<ProofingCommentItem>(
  "ProofingCommentItem"
)({
  authorEmail: Schema.NullOr(Schema.String),
  authorKind: ProofingAuthorKindSchema,
  authorName: Schema.String,
  authorUserId: Schema.NullOr(UserIdSchema),
  blockId: Schema.NullOr(Schema.String),
  blockLabel: Schema.NullOr(Schema.String),
  body: Schema.String,
  createdAt: Schema.DateTimeUtcFromString,
  id: ProofingCommentIdSchema,
  parentCommentId: Schema.NullOr(ProofingCommentIdSchema),
  resolvedAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  resolvedByName: Schema.NullOr(Schema.String),
  resolvedByUserId: Schema.NullOr(UserIdSchema),
  targetType: ProofingAnchorTargetTypeSchema,
  versionId: ProofingVersionIdSchema,
  versionNumber: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
}) {}

/** Complete proofing & share status for a Campaign or Template. */
export class ProofingStatus extends Schema.Class<ProofingStatus>(
  "ProofingStatus"
)({
  comments: Schema.Array(ProofingCommentItem),
  currentVersion: Schema.NullOr(ProofingVersionSummary),
  invalidatedApproval: Schema.NullOr(ProofingApprovalSummary),
  latestApproval: Schema.NullOr(ProofingApprovalSummary),
  liveReportLink: Schema.NullOr(PublicShareLinkSummary),
  proofingLink: Schema.NullOr(PublicShareLinkSummary),
  targetId: Schema.String,
  targetKind: ProofingTargetKindSchema,
  versions: Schema.Array(ProofingVersionSummary),
}) {}

/** Optional expiry input when creating a revocable share link. */
export const CreatePublicShareLinkInput = Schema.Struct({
  expiresInDays: Schema.optionalKey(
    Schema.NullOr(
      Schema.Int.check(
        Schema.isGreaterThanOrEqualTo(1),
        Schema.isLessThanOrEqualTo(365)
      )
    )
  ),
}).annotate({ identifier: "CreatePublicShareLinkInput" });

const TrimmedCommentBody = Schema.Trim.pipe(
  Schema.check(
    Schema.isMinLength(1, { message: "Enter a comment." }),
    Schema.isMaxLength(MAX_PROOFING_COMMENT_LENGTH, {
      message: `Keep comments under ${MAX_PROOFING_COMMENT_LENGTH} characters.`,
    }),
    noNulCharacters
  )
);

const OptionalTrimmedBlockId = Schema.optionalKey(
  Schema.NullOr(
    Schema.Trim.pipe(
      Schema.check(
        Schema.isMinLength(1),
        Schema.isMaxLength(128),
        noNulCharacters
      )
    )
  )
);

const OptionalTrimmedBlockLabel = Schema.optionalKey(
  Schema.NullOr(
    Schema.Trim.pipe(
      Schema.check(
        Schema.isMinLength(1),
        Schema.isMaxLength(80),
        noNulCharacters
      )
    )
  )
);

/** Authenticated team comment or reply payload for Campaigns and Templates. */
export const CreateTeamProofingCommentInput = Schema.Struct({
  blockId: OptionalTrimmedBlockId,
  blockLabel: OptionalTrimmedBlockLabel,
  body: TrimmedCommentBody,
  parentCommentId: Schema.optionalKey(Schema.NullOr(ProofingCommentIdSchema)),
  targetType: Schema.optionalKey(ProofingAnchorTargetTypeSchema),
}).annotate({ identifier: "CreateTeamProofingCommentInput" });

/** Authenticated resolve/reopen payload for a proofing comment thread. */
export const ResolveProofingCommentInput = Schema.Struct({
  resolved: Schema.Boolean,
}).annotate({ identifier: "ResolveProofingCommentInput" });

/** Public (zero-seat) client comment submission validated on `POST /proof/:token/comments`. */
export const PublicClientCommentInput = Schema.Struct({
  authorEmail: Schema.optionalKey(Schema.NullOr(EmailAddress)),
  authorName: PersonName,
  blockId: OptionalTrimmedBlockId,
  blockLabel: OptionalTrimmedBlockLabel,
  body: TrimmedCommentBody,
  parentCommentId: Schema.optionalKey(Schema.NullOr(ProofingCommentIdSchema)),
  targetType: Schema.optionalKey(ProofingAnchorTargetTypeSchema),
}).annotate({ identifier: "PublicClientCommentInput" });

const ContentSha256Schema = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{64}$/u, {
    message: "Invalid proofing content digest.",
  })
);

/** Public (zero-seat) client approval submission validated on `POST /proof/:token/approve`. */
export const PublicClientApprovalInput = Schema.Struct({
  approverEmail: Schema.optionalKey(Schema.NullOr(EmailAddress)),
  approverName: PersonName,
  contentSha256: ContentSha256Schema,
  note: Schema.optionalKey(
    Schema.NullOr(
      Schema.Trim.pipe(
        Schema.check(
          Schema.isMaxLength(MAX_PROOFING_APPROVAL_NOTE_LENGTH),
          noNulCharacters
        )
      )
    )
  ),
  versionNumber: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
}).annotate({ identifier: "PublicClientApprovalInput" });

const BLOCK_TYPE_LABELS = new Map<string, string>([
  ["button", "Primary button"],
  ["divider", "Divider"],
  ["heading", "Hero headline"],
  ["html", "Custom HTML"],
  ["image", "Hero image"],
  ["menu", "Navigation links"],
  ["social", "Social links"],
  ["spacer", "Spacer"],
  ["table", "Details table"],
  ["text", "Body copy"],
  ["video", "Video block"],
]);

const SUBSEQUENT_BLOCK_TYPE_LABELS = new Map<string, string>([
  ["button", "Button"],
  ["divider", "Divider"],
  ["heading", "Heading"],
  ["html", "HTML block"],
  ["image", "Image"],
  ["menu", "Menu"],
  ["social", "Social links"],
  ["spacer", "Spacer"],
  ["table", "Table"],
  ["text", "Text block"],
  ["video", "Video"],
]);

const cleanAnchorLabel = (raw: string) =>
  raw.replaceAll(/\s+/gu, " ").trim().slice(0, 80);

const ProofingAnchorBlockSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  type: Schema.optionalKey(Schema.String),
});

const ProofingAnchorDocumentSchema = Schema.Struct({
  rows: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        columns: Schema.optionalKey(
          Schema.Array(
            Schema.Struct({
              blocks: Schema.optionalKey(
                Schema.Array(ProofingAnchorBlockSchema)
              ),
            })
          )
        ),
      })
    )
  ),
});

const decodeAnchorDocument = Schema.decodeUnknownOption(
  ProofingAnchorDocumentSchema
);

/** Minimal structural view of a visual `BlocksDocument` needed to extract proofing anchors. */
export interface ProofingAnchorDocument {
  readonly rows?:
    | readonly {
        readonly columns?:
          | readonly {
              readonly blocks?:
                | readonly {
                    readonly id?: string;
                    readonly type?: string;
                  }[]
                | undefined;
              readonly id?: string;
            }[]
          | undefined;
        readonly id?: string;
      }[]
    | undefined;
  readonly version?: number;
}

const collectColumnAnchors = (
  blocks: readonly (typeof ProofingAnchorBlockSchema.Type)[] | undefined,
  anchors: ProofingBlockAnchor[],
  seenTypeCounts: Map<string, number>
) => {
  if (blocks === undefined) {
    return;
  }

  for (const block of blocks) {
    if (anchors.length >= MAX_PROOFING_BLOCK_ANCHORS) {
      return;
    }

    if (
      block.id === undefined ||
      block.id.trim() === "" ||
      block.type === undefined ||
      block.type === "spacer" ||
      block.type === "divider"
    ) {
      continue;
    }

    const count = (seenTypeCounts.get(block.type) ?? 0) + 1;
    seenTypeCounts.set(block.type, count);

    const baseLabel =
      count === 1
        ? (BLOCK_TYPE_LABELS.get(block.type) ?? "Content block")
        : `${SUBSEQUENT_BLOCK_TYPE_LABELS.get(block.type) ?? "Content block"} ${count}`;

    anchors.push(
      new ProofingBlockAnchor({
        id: block.id.trim().slice(0, 128),
        index: anchors.length + 1,
        kind: "block",
        label: cleanAnchorLabel(baseLabel),
      })
    );
  }
};

/**
 * Extracts deterministic numbered visual anchors (`1`, `2`, …) from a
 * `@mailquilt/core` `BlocksDocument` so the cookieless proofing preview and
 * `<mailquilt-editor>` share exact block IDs and clean human labels.
 */
export const extractProofingBlockAnchors = (
  document: ProofingAnchorDocument | null | undefined
) => {
  const parsed = decodeAnchorDocument(document);

  if (Option.isNone(parsed) || parsed.value.rows === undefined) {
    return [] satisfies readonly ProofingBlockAnchor[];
  }

  const anchors: ProofingBlockAnchor[] = [];
  const seenTypeCounts = new Map<string, number>();

  for (const row of parsed.value.rows) {
    if (row.columns === undefined) {
      continue;
    }

    for (const column of row.columns) {
      if (anchors.length >= MAX_PROOFING_BLOCK_ANCHORS) {
        return anchors;
      }

      collectColumnAnchors(column.blocks, anchors, seenTypeCounts);
    }
  }

  return anchors;
};
