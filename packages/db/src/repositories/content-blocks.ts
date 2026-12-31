import {
  applyAndRenderSyncedVisualRow,
  ContentBlocks,
  currentOrganizationId,
  optionalCurrentUserId,
  renderVisualDocument,
  stampSyncedVisualRow,
} from "@repo/core";
import {
  CampaignAbVariantContent,
  CampaignHtml,
  CampaignIdSchema,
  CampaignLocaleVariantContent,
  ContentBlock,
  ContentBlockLimitReached,
  ContentBlockNotFound,
  InvalidTemplateContent,
  LockedRegionModificationNotAllowed,
  MAX_CONTENT_BLOCKS_PER_ORG,
  newContentBlockId,
  resolveRecipientLocale,
  SyncContentBlockResult,
  SyncedBlockUsage,
  TemplateLocaleVariant,
  TemplateVariables,
  validateLockedRegions,
} from "@repo/domain";
import type {
  ContentBlockId,
  ContentBlockRowValue,
  Template,
  TemplateDocumentValue,
} from "@repo/domain";
import { and, asc, desc, eq, isNotNull, or, sql } from "drizzle-orm";
import {
  DateTime,
  Effect,
  Layer,
  Option,
  pipe,
  Predicate,
  Schema,
} from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import {
  campaigns,
  contentBlocks,
  organizations,
  templates,
} from "../schema.ts";
import {
  decodeAbVariantContentJson,
  decodeLocaleVariantContentJson,
  encodeAbVariantContentJson,
  encodeLocaleVariantContentJson,
  makeCampaignLookups,
} from "./campaigns/shared.ts";
import {
  computeCampaignProofingSnapshot,
  computeTemplateProofingSnapshot,
  syncDraftProofingInTx,
} from "./proofing.ts";
import {
  decodeStoredTemplateLocaleVariantsSync,
  encodeTemplateLocaleVariantsJson,
} from "./templates.ts";

const decodeBlock = Schema.decodeUnknownEffect(ContentBlock);
const decodeSyncedUsage = Schema.decodeUnknownEffect(SyncedBlockUsage);
const decodeSyncResult = Schema.decodeUnknownEffect(SyncContentBlockResult);
const decodeRequiredVariables = Schema.decodeUnknownEffect(TemplateVariables);
const EMPTY_REQUIRED_VARIABLES: Template["requiredVariables"] = [];

const blockColumns = {
  category: contentBlocks.category,
  content: contentBlocks.content,
  createdAt: contentBlocks.createdAt,
  format: contentBlocks.format,
  id: contentBlocks.id,
  kind: contentBlocks.kind,
  name: contentBlocks.name,
  row: contentBlocks.row,
  rowDocumentVersion: contentBlocks.rowDocumentVersion,
  updatedAt: contentBlocks.updatedAt,
  version: contentBlocks.version,
};

const toBlock = (row: {
  readonly category: string;
  readonly content: string;
  readonly createdAt: Date;
  readonly format: string;
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly row: unknown;
  readonly rowDocumentVersion: number | null;
  readonly updatedAt: Date;
  readonly version: number;
}) => ({
  category: row.category,
  content: row.content,
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  format: row.format,
  id: row.id,
  kind: row.kind,
  name: row.name,
  row: row.row,
  rowDocumentVersion: row.rowDocumentVersion,
  updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
  version: row.version,
});

const documentReferencesSyncedRow = (
  column: typeof campaigns.document | typeof templates.document,
  blockId: string
) =>
  sql`jsonb_typeof(${column}->'rows') = 'array' and exists (
    select 1
    from jsonb_array_elements(
      case when jsonb_typeof(${column}->'rows') = 'array' then ${column}->'rows' else '[]'::jsonb end
    ) as row_elem
    where row_elem->'props'->>'syncedRowId' = ${blockId}
  )`;

const variantContentReferencesSyncedRow = (
  column: typeof campaigns.abVariantContentJson,
  blockId: string
) =>
  sql`jsonb_typeof(${column}) = 'array' and exists (
    select 1
    from jsonb_array_elements(
      case when jsonb_typeof(${column}) = 'array' then ${column} else '[]'::jsonb end
    ) as variant_elem
    where variant_elem->>'format' = 'visual'
      and jsonb_typeof(variant_elem->'document'->'rows') = 'array'
      and exists (
        select 1
        from jsonb_array_elements(
          case when jsonb_typeof(variant_elem->'document'->'rows') = 'array' then variant_elem->'document'->'rows' else '[]'::jsonb end
        ) as row_elem
        where row_elem->'props'->>'syncedRowId' = ${blockId}
      )
  )`;

const campaignReferencesSyncedRow = (blockId: string) =>
  or(
    and(
      eq(campaigns.format, "visual"),
      isNotNull(campaigns.document),
      documentReferencesSyncedRow(campaigns.document, blockId)
    ),
    and(
      isNotNull(campaigns.abVariantContentJson),
      variantContentReferencesSyncedRow(campaigns.abVariantContentJson, blockId)
    )
  );

const rawDocumentReferencesSyncedRow = (
  rawDocument: TemplateDocumentValue | Schema.Json | null,
  blockId: string
) => {
  if (!Predicate.isObject(rawDocument) || !Array.isArray(rawDocument.rows)) {
    return false;
  }

  for (const row of rawDocument.rows) {
    if (
      Predicate.isObject(row) &&
      Predicate.isObject(row.props) &&
      row.props.syncedRowId === blockId
    ) {
      return true;
    }
  }

  return false;
};

interface SyncedCampaignCandidate {
  readonly abVariantContentJson: unknown;
  readonly document: unknown;
  readonly format: string;
  readonly id: string;
  readonly localeVariantContentJson: unknown;
}

interface SyncedCampaignUpdateFields {
  abVariantContentJson?: Schema.Json;
  document?: TemplateDocumentValue;
  html?: string;
  localeVariantContentJson?: Schema.Json;
}

interface SyncedTemplateCandidate {
  readonly document: unknown;
  readonly id: string;
  readonly localeVariantsJson: unknown;
}

interface SyncedTemplateUpdateFields {
  readonly document: TemplateDocumentValue;
  readonly html: string;
  readonly localeVariantsJson?: Schema.Json;
  readonly text: string;
}

export const buildSyncedCampaignUpdate = (
  campaignRow: SyncedCampaignCandidate,
  blockId: ContentBlockId,
  typedRow: Parameters<typeof applyAndRenderSyncedVisualRow>[2],
  canBypassLocks: boolean
) =>
  Effect.gen(function* computeCampaignUpdate() {
    let hasChanges = false;

    const fields: SyncedCampaignUpdateFields = {};

    if (
      campaignRow.format === "visual" &&
      campaignRow.document !== null &&
      rawDocumentReferencesSyncedRow(
        // SAFETY: Postgres `campaigns.document` is validated JSONB matching `TemplateDocumentValue`.
        campaignRow.document as TemplateDocumentValue,
        blockId
      )
    ) {
      // SAFETY: Postgres `campaigns.document` is validated JSONB matching `TemplateDocumentValue`.
      const existingDoc = campaignRow.document as TemplateDocumentValue;

      const rendered = yield* applyAndRenderSyncedVisualRow(
        existingDoc,
        blockId,
        typedRow,
        { includeText: false }
      );

      if (!canBypassLocks) {
        const lockCheck = validateLockedRegions(existingDoc, rendered.document);

        if (!lockCheck.ok) {
          return yield* new LockedRegionModificationNotAllowed({
            detail: lockCheck.detail,
            lockedRows: [...lockCheck.lockedRows],
          });
        }
      }

      fields.document = rendered.document;
      fields.html = rendered.html;
      hasChanges = true;

      if (
        campaignRow.localeVariantContentJson !== null &&
        campaignRow.localeVariantContentJson !== undefined
      ) {
        const localeContents = yield* decodeLocaleVariantContentJson(
          campaignRow.localeVariantContentJson
        ).pipe(Effect.orDie);

        if (localeContents.length > 0) {
          const nextLocaleContents: CampaignLocaleVariantContent[] = [];

          for (const variant of localeContents) {
            const variantRendered = yield* renderVisualDocument(
              rendered.document,
              { includeText: false, locale: variant.locale }
            );

            nextLocaleContents.push(
              new CampaignLocaleVariantContent({
                html: CampaignHtml.make(variantRendered.html),
                locale: variant.locale,
                markdown: variant.markdown,
              })
            );
          }

          fields.localeVariantContentJson =
            yield* encodeLocaleVariantContentJson(nextLocaleContents).pipe(
              Effect.orDie
            );
        }
      }
    }

    if (campaignRow.abVariantContentJson !== null) {
      const variantContents = yield* decodeAbVariantContentJson(
        campaignRow.abVariantContentJson
      ).pipe(Effect.orDie);

      const nextVariants: CampaignAbVariantContent[] = [];
      let variantContentsChanged = false;

      for (const variant of variantContents) {
        if (
          variant.format === "visual" &&
          variant.document !== null &&
          rawDocumentReferencesSyncedRow(variant.document, blockId)
        ) {
          const rendered = yield* applyAndRenderSyncedVisualRow(
            variant.document,
            blockId,
            typedRow,
            { includeText: false }
          );

          if (!canBypassLocks) {
            const lockCheck = validateLockedRegions(
              variant.document,
              rendered.document
            );

            if (!lockCheck.ok) {
              return yield* new LockedRegionModificationNotAllowed({
                detail: lockCheck.detail,
                lockedRows: [...lockCheck.lockedRows],
              });
            }
          }

          nextVariants.push(
            new CampaignAbVariantContent({
              ...variant,
              document: rendered.document,
              html: rendered.html,
            })
          );
          variantContentsChanged = true;
        } else {
          nextVariants.push(variant);
        }
      }

      if (variantContentsChanged) {
        fields.abVariantContentJson = yield* encodeAbVariantContentJson(
          nextVariants
        ).pipe(Effect.orDie);
        hasChanges = true;
      }
    }

    return hasChanges ? fields : undefined;
  });

export const buildSyncedTemplateUpdate = (
  templateRow: SyncedTemplateCandidate,
  blockId: ContentBlockId,
  typedRow: Parameters<typeof applyAndRenderSyncedVisualRow>[2],
  canBypassLocks: boolean
) =>
  Effect.gen(function* computeTemplateUpdate() {
    // SAFETY: Postgres `templates.document` is validated JSONB matching `TemplateDocumentValue`.
    const existingDoc = templateRow.document as TemplateDocumentValue | null;

    const rendered = yield* applyAndRenderSyncedVisualRow(
      existingDoc,
      blockId,
      typedRow,
      { includeText: true }
    );

    if (!canBypassLocks) {
      const lockCheck = validateLockedRegions(existingDoc, rendered.document);

      if (!lockCheck.ok) {
        return yield* new LockedRegionModificationNotAllowed({
          detail: lockCheck.detail,
          lockedRows: [...lockCheck.lockedRows],
        });
      }
    }

    let localeVariantsJson: Schema.Json | undefined;

    if (
      templateRow.localeVariantsJson !== null &&
      templateRow.localeVariantsJson !== undefined
    ) {
      const existingVariants = decodeStoredTemplateLocaleVariantsSync(
        templateRow.localeVariantsJson
      );

      if (existingVariants.length > 0) {
        const nextVariants: TemplateLocaleVariant[] = [];

        for (const variant of existingVariants) {
          const variantRendered = yield* renderVisualDocument(
            rendered.document,
            { includeText: true, locale: variant.locale }
          );

          nextVariants.push(
            new TemplateLocaleVariant({
              ...variant,
              html: CampaignHtml.make(variantRendered.html),
              text: variantRendered.text,
            })
          );
        }

        localeVariantsJson = yield* encodeTemplateLocaleVariantsJson(
          nextVariants
        ).pipe(Effect.orDie);
      }
    }

    if (localeVariantsJson === undefined) {
      return {
        document: rendered.document,
        html: rendered.html,
        text: rendered.text,
      } satisfies SyncedTemplateUpdateFields;
    }

    return {
      document: rendered.document,
      html: rendered.html,
      localeVariantsJson,
      text: rendered.text,
    } satisfies SyncedTemplateUpdateFields;
  });

/**
 * Organization-scoped Saved Reusable Content Blocks (`blk_…`) in Postgres.
 * Enforces the 100-block per-Organization ceiling atomically under a parent
 * Organization row lock, and propagates synced visual row updates strictly to
 * draft Campaigns and draft Templates inside one transaction.
 */
export const ContentBlocksLive = Layer.effect(
  ContentBlocks,
  Effect.gen(function* contentBlocksRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const nextId = () =>
      newContentBlockId.pipe(
        Effect.provideService(SecureRandom.SecureRandom, random)
      );

    return {
      create: (input) =>
        Effect.gen(function* createBlockTx() {
          const organizationId = yield* currentOrganizationId;

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* createBlockInsideTx() {
                yield* tx
                  .select({ id: organizations.id })
                  .from(organizations)
                  .where(eq(organizations.id, organizationId))
                  .for("no key update")
                  .pipe(Effect.orDie);

                const [countRow] = yield* tx
                  .select({
                    count: sql<number>`count(*)::int`,
                  })
                  .from(contentBlocks)
                  .where(eq(contentBlocks.organizationId, organizationId))
                  .pipe(Effect.orDie);

                if ((countRow?.count ?? 0) >= MAX_CONTENT_BLOCKS_PER_ORG) {
                  return yield* new ContentBlockLimitReached({
                    limit: MAX_CONTENT_BLOCKS_PER_ORG,
                  });
                }

                const id = yield* nextId();

                let storedContent = input.content;
                let storedRow: ContentBlockRowValue | null = null;
                let storedRowDocumentVersion: number | null = null;

                if (input.kind === "visual_row" && input.row !== null) {
                  const stamped = yield* stampSyncedVisualRow(
                    input.row,
                    id,
                    input.name
                  );

                  storedContent = stamped.content;
                  storedRow = stamped.row;
                  storedRowDocumentVersion = stamped.rowDocumentVersion;
                }

                const [inserted] = yield* tx
                  .insert(contentBlocks)
                  .values({
                    category: input.category,
                    content: storedContent,
                    format: input.format,
                    id,
                    kind: input.kind,
                    name: input.name,
                    organizationId,
                    row: storedRow,
                    rowDocumentVersion: storedRowDocumentVersion,
                    version: 1,
                  })
                  .returning(blockColumns)
                  .pipe(Effect.orDie);

                if (inserted === undefined) {
                  return yield* Effect.die(
                    new Error("Inserting a content block returned no row")
                  );
                }

                return yield* decodeBlock(toBlock(inserted)).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      get: (id) =>
        Effect.gen(function* getBlockRow() {
          const organizationId = yield* currentOrganizationId;

          const [row] = yield* db
            .select(blockColumns)
            .from(contentBlocks)
            .where(
              and(
                eq(contentBlocks.organizationId, organizationId),
                eq(contentBlocks.id, id)
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new ContentBlockNotFound();
          }

          return yield* decodeBlock(toBlock(row)).pipe(Effect.orDie);
        }),

      list: (filter) =>
        Effect.gen(function* listBlocksRows() {
          const organizationId = yield* currentOrganizationId;

          const whereClause =
            filter?.category === undefined
              ? eq(contentBlocks.organizationId, organizationId)
              : and(
                  eq(contentBlocks.organizationId, organizationId),
                  eq(contentBlocks.category, filter.category)
                );

          const rows = yield* db
            .select(blockColumns)
            .from(contentBlocks)
            .where(whereClause)
            .orderBy(desc(contentBlocks.id))
            .limit(MAX_CONTENT_BLOCKS_PER_ORG)
            .pipe(Effect.orDie);

          return yield* pipe(
            rows,
            Effect.forEach((row) => decodeBlock(toBlock(row)))
          ).pipe(Effect.orDie);
        }),

      remove: (id) =>
        Effect.gen(function* removeBlockRow() {
          const organizationId = yield* currentOrganizationId;

          const [deleted] = yield* db
            .delete(contentBlocks)
            .where(
              and(
                eq(contentBlocks.organizationId, organizationId),
                eq(contentBlocks.id, id)
              )
            )
            .returning({ id: contentBlocks.id })
            .pipe(Effect.orDie);

          if (deleted === undefined) {
            return yield* new ContentBlockNotFound();
          }
        }),

      syncVisualRow: (id, input) =>
        Effect.gen(function* syncVisualRowTx() {
          const organizationId = yield* currentOrganizationId;
          const editedByUserId = Option.getOrNull(yield* optionalCurrentUserId);

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* syncInsideTx() {
                const campaignLookups = makeCampaignLookups(tx);

                const [existing] = yield* tx
                  .select(blockColumns)
                  .from(contentBlocks)
                  .where(
                    and(
                      eq(contentBlocks.organizationId, organizationId),
                      eq(contentBlocks.id, id)
                    )
                  )
                  .for("update")
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new ContentBlockNotFound();
                }

                if (existing.kind !== "visual_row") {
                  return yield* new InvalidTemplateContent({
                    detail:
                      "Only visual row blocks can be synced across drafts.",
                  });
                }

                const effectiveName = input.name ?? existing.name;

                const stamped = yield* stampSyncedVisualRow(
                  input.row,
                  id,
                  effectiveName
                );

                const canBypassLocks = input.canBypassLocks === true;

                if (!canBypassLocks) {
                  const storedRowDoc = Predicate.isObject(existing.row)
                    ? { rows: [existing.row] }
                    : { rows: [] };

                  const lockCheck = validateLockedRegions(storedRowDoc, {
                    rows: [stamped.row],
                  });

                  if (!lockCheck.ok) {
                    return yield* new LockedRegionModificationNotAllowed({
                      detail: lockCheck.detail,
                      lockedRows: [...lockCheck.lockedRows],
                    });
                  }
                }

                const [updatedBlock] = yield* tx
                  .update(contentBlocks)
                  .set({
                    content: stamped.content,
                    name: effectiveName,
                    row: stamped.row,
                    rowDocumentVersion: stamped.rowDocumentVersion,
                    updatedAt: sql`now()`,
                    version: sql`${contentBlocks.version} + 1`,
                  })
                  .where(
                    and(
                      eq(contentBlocks.organizationId, organizationId),
                      eq(contentBlocks.id, id)
                    )
                  )
                  .returning(blockColumns)
                  .pipe(Effect.orDie);

                if (updatedBlock === undefined) {
                  return yield* new ContentBlockNotFound();
                }

                const matchingCampaigns = yield* tx
                  .select({
                    abVariantContentJson: campaigns.abVariantContentJson,
                    document: campaigns.document,
                    format: campaigns.format,
                    id: campaigns.id,
                    localeVariantContentJson:
                      campaigns.localeVariantContentJson,
                  })
                  .from(campaigns)
                  .where(
                    and(
                      eq(campaigns.organizationId, organizationId),
                      eq(campaigns.status, "draft"),
                      campaignReferencesSyncedRow(id)
                    )
                  )
                  .orderBy(asc(campaigns.id))
                  .for("update")
                  .pipe(Effect.orDie);

                const updatedCampaigns: {
                  readonly id: string;
                  readonly revision: number;
                }[] = [];

                for (const campaignRow of matchingCampaigns) {
                  const updateFields = yield* buildSyncedCampaignUpdate(
                    campaignRow,
                    id,
                    stamped.typedRow,
                    canBypassLocks
                  );

                  if (updateFields === undefined) {
                    continue;
                  }

                  const [savedCampaign] = yield* tx
                    .update(campaigns)
                    .set({
                      ...updateFields,
                      revision: sql`${campaigns.revision} + 1`,
                      updatedAt: sql`now()`,
                    })
                    .where(
                      and(
                        eq(campaigns.organizationId, organizationId),
                        eq(campaigns.id, campaignRow.id),
                        eq(campaigns.status, "draft")
                      )
                    )
                    .returning({
                      id: campaigns.id,
                      revision: campaigns.revision,
                    })
                    .pipe(Effect.orDie);

                  if (savedCampaign !== undefined) {
                    updatedCampaigns.push(savedCampaign);

                    const liveCampaign = yield* campaignLookups
                      .one(
                        organizationId,
                        CampaignIdSchema.make(savedCampaign.id)
                      )
                      .pipe(Effect.orDie);

                    yield* syncDraftProofingInTx(tx, {
                      editedByUserId,
                      organizationId,
                      reason: "content_block_synced",
                      snapshot: computeCampaignProofingSnapshot(liveCampaign),
                      targetId: liveCampaign.id,
                      targetKind: "campaign",
                    }).pipe(
                      Effect.provideService(SecureRandom.SecureRandom, random)
                    );
                  }
                }

                const matchingTemplates = yield* tx
                  .select({
                    document: templates.document,
                    id: templates.id,
                    localeVariantsJson: templates.localeVariantsJson,
                    publishedVersionId: templates.publishedVersionId,
                  })
                  .from(templates)
                  .where(
                    and(
                      eq(templates.organizationId, organizationId),
                      eq(templates.format, "visual"),
                      isNotNull(templates.document),
                      documentReferencesSyncedRow(templates.document, id)
                    )
                  )
                  .orderBy(asc(templates.id))
                  .for("update")
                  .pipe(Effect.orDie);

                const updatedTemplates: {
                  readonly id: string;
                  readonly revision: number;
                }[] = [];

                for (const templateRow of matchingTemplates) {
                  const templateUpdate = yield* buildSyncedTemplateUpdate(
                    templateRow,
                    id,
                    stamped.typedRow,
                    canBypassLocks
                  );

                  const [savedTemplate] = yield* tx
                    .update(templates)
                    .set({
                      ...templateUpdate,
                      hasUnpublishedChanges:
                        templateRow.publishedVersionId !== null,
                      revision: sql`${templates.revision} + 1`,
                      updatedAt: sql`now()`,
                    })
                    .where(
                      and(
                        eq(templates.organizationId, organizationId),
                        eq(templates.id, templateRow.id)
                      )
                    )
                    .returning({
                      defaultLocale: templates.defaultLocale,
                      html: templates.html,
                      id: templates.id,
                      localeVariantsJson: templates.localeVariantsJson,
                      markdown: templates.markdown,
                      mjml: templates.mjml,
                      name: templates.name,
                      requiredVariables: templates.requiredVariables,
                      revision: templates.revision,
                      subject: templates.subject,
                      text: templates.text,
                    })
                    .pipe(Effect.orDie);

                  if (savedTemplate !== undefined) {
                    updatedTemplates.push({
                      id: savedTemplate.id,
                      revision: savedTemplate.revision,
                    });

                    const requiredVariables = yield* decodeRequiredVariables(
                      savedTemplate.requiredVariables
                    ).pipe(
                      Effect.orElseSucceed(() => EMPTY_REQUIRED_VARIABLES)
                    );

                    const localeVariants =
                      savedTemplate.localeVariantsJson === null ||
                      savedTemplate.localeVariantsJson === undefined
                        ? []
                        : decodeStoredTemplateLocaleVariantsSync(
                            savedTemplate.localeVariantsJson
                          );

                    yield* syncDraftProofingInTx(tx, {
                      editedByUserId,
                      organizationId,
                      reason: "content_block_synced",
                      snapshot: computeTemplateProofingSnapshot({
                        defaultLocale: resolveRecipientLocale(
                          savedTemplate.defaultLocale
                        ),
                        document: templateUpdate.document,
                        html: savedTemplate.html,
                        localeVariants,
                        markdown: savedTemplate.markdown,
                        mjml: savedTemplate.mjml,
                        name: savedTemplate.name,
                        requiredVariables,
                        subject: savedTemplate.subject,
                        text: savedTemplate.text,
                      }),
                      targetId: savedTemplate.id,
                      targetKind: "template",
                    }).pipe(
                      Effect.provideService(SecureRandom.SecureRandom, random)
                    );
                  }
                }

                return yield* decodeSyncResult({
                  block: toBlock(updatedBlock),
                  updatedCampaigns,
                  updatedTemplates,
                }).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      update: (id, input) =>
        Effect.gen(function* updateBlockRow() {
          const organizationId = yield* currentOrganizationId;

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* updateBlockInsideTx() {
                const [existing] = yield* tx
                  .select(blockColumns)
                  .from(contentBlocks)
                  .where(
                    and(
                      eq(contentBlocks.organizationId, organizationId),
                      eq(contentBlocks.id, id)
                    )
                  )
                  .for("update")
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new ContentBlockNotFound();
                }

                let storedContent = input.content;
                let storedRow: ContentBlockRowValue | null = null;
                let storedRowDocumentVersion: number | null = null;

                if (input.kind === "visual_row" && input.row !== null) {
                  const stamped = yield* stampSyncedVisualRow(
                    input.row,
                    id,
                    input.name
                  );

                  storedContent = stamped.content;
                  storedRow = stamped.row;
                  storedRowDocumentVersion = stamped.rowDocumentVersion;
                }

                if (input.canBypassLocks !== true) {
                  const storedRowDoc =
                    existing.kind === "visual_row" &&
                    Predicate.isObject(existing.row)
                      ? { rows: [existing.row] }
                      : { rows: [] };

                  const incomingRowDoc =
                    input.kind === "visual_row" && storedRow !== null
                      ? { rows: [storedRow] }
                      : null;

                  const lockCheck = validateLockedRegions(
                    storedRowDoc,
                    incomingRowDoc
                  );

                  if (!lockCheck.ok) {
                    return yield* new LockedRegionModificationNotAllowed({
                      detail: lockCheck.detail,
                      lockedRows: [...lockCheck.lockedRows],
                    });
                  }
                }

                const [updated] = yield* tx
                  .update(contentBlocks)
                  .set({
                    category: input.category,
                    content: storedContent,
                    format: input.format,
                    kind: input.kind,
                    name: input.name,
                    row: storedRow,
                    rowDocumentVersion: storedRowDocumentVersion,
                    updatedAt: sql`now()`,
                    version:
                      input.kind === "visual_row"
                        ? sql`${contentBlocks.version} + 1`
                        : contentBlocks.version,
                  })
                  .where(
                    and(
                      eq(contentBlocks.organizationId, organizationId),
                      eq(contentBlocks.id, id)
                    )
                  )
                  .returning(blockColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new ContentBlockNotFound();
                }

                return yield* decodeBlock(toBlock(updated)).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      usage: (id) =>
        Effect.gen(function* readSyncedUsage() {
          const organizationId = yield* currentOrganizationId;

          const [block] = yield* db
            .select({
              id: contentBlocks.id,
              kind: contentBlocks.kind,
              name: contentBlocks.name,
              version: contentBlocks.version,
            })
            .from(contentBlocks)
            .where(
              and(
                eq(contentBlocks.organizationId, organizationId),
                eq(contentBlocks.id, id)
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (block === undefined) {
            return yield* new ContentBlockNotFound();
          }

          if (block.kind !== "visual_row") {
            return yield* new InvalidTemplateContent({
              detail:
                "Only visual row blocks track draft usage for synced updates.",
            });
          }

          const [campaignRows, templateRows] = yield* Effect.all([
            db
              .select({
                id: campaigns.id,
                subject: campaigns.subject,
                updatedAt: campaigns.updatedAt,
              })
              .from(campaigns)
              .where(
                and(
                  eq(campaigns.organizationId, organizationId),
                  eq(campaigns.status, "draft"),
                  campaignReferencesSyncedRow(id)
                )
              )
              .orderBy(desc(campaigns.updatedAt))
              .pipe(Effect.orDie),
            db
              .select({
                id: templates.id,
                name: templates.name,
                publishedVersionId: templates.publishedVersionId,
                updatedAt: templates.updatedAt,
              })
              .from(templates)
              .where(
                and(
                  eq(templates.organizationId, organizationId),
                  eq(templates.format, "visual"),
                  isNotNull(templates.document),
                  documentReferencesSyncedRow(templates.document, id)
                )
              )
              .orderBy(desc(templates.updatedAt))
              .pipe(Effect.orDie),
          ]);

          const drafts = [
            ...campaignRows.map((row) => ({
              id: row.id,
              kind: "campaign" as const,
              subject: row.subject,
              updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
              updatedAtMs: row.updatedAt.getTime(),
            })),
            ...templateRows.map((row) => ({
              hasPublishedVersion: row.publishedVersionId !== null,
              id: row.id,
              kind: "template" as const,
              name: row.name,
              updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
              updatedAtMs: row.updatedAt.getTime(),
            })),
          ]
            .toSorted((left, right) => right.updatedAtMs - left.updatedAtMs)
            .map(({ updatedAtMs: _, ...draft }) => draft);

          return yield* decodeSyncedUsage({
            blockId: block.id,
            blockName: block.name,
            campaignsCount: campaignRows.length,
            drafts,
            templatesCount: templateRows.length,
            totalDrafts: drafts.length,
            version: block.version,
          }).pipe(Effect.orDie);
        }),
    };
  })
);
