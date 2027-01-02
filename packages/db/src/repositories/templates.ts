import {
  currentOrganizationId,
  optionalCurrentUserId,
  Templates,
} from "@repo/core";
import type { TemplateForTransactionalSend } from "@repo/core";
import {
  newTemplateId,
  newTemplateVersionId,
  normalizeRecipientLocale,
  resolveRecipientLocale,
  Template,
  TemplateIdSchema,
  TemplateLocaleVariant,
  TemplateNotFound,
  TemplatePage,
  TemplateRevisionConflict,
  TemplateVariables,
  TemplateVersion,
  TemplateVersionIdSchema,
  TemplateVersionNotFound,
  TemplateVersionPage,
} from "@repo/domain";
import { and, eq, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { makeKnownLocaleJsonbArrayCodec } from "../helpers/jsonb-codec.ts";
import { escapeLikePattern } from "../helpers/like-pattern.ts";
import {
  newestFirstPage,
  withRepeatableReadReadOnly,
} from "../helpers/newest-first-page.ts";
import {
  proofingVersions,
  publicShareLinks,
  templates,
  templateVersions,
} from "../schema.ts";
import {
  computeTemplateProofingSnapshot,
  syncDraftProofingInTx,
} from "./proofing.ts";

const decodeTemplate = Schema.decodeUnknownEffect(Template);
const decodePage = Schema.decodeUnknownEffect(TemplatePage);
const decodeVersion = Schema.decodeUnknownEffect(TemplateVersion);
const decodeVersionPage = Schema.decodeUnknownEffect(TemplateVersionPage);
const decodeRequiredVariables = Schema.decodeUnknownEffect(TemplateVariables);

const templateLocaleVariantsCodec = makeKnownLocaleJsonbArrayCodec(
  TemplateLocaleVariant
);

export const encodeTemplateLocaleVariantsJson =
  templateLocaleVariantsCodec.encode;

export const decodeStoredTemplateLocaleVariantsSync =
  templateLocaleVariantsCodec.decodeSync;

const searchPredicate = (search: string | undefined) => {
  if (search === undefined) {
    return;
  }

  const pattern = `%${escapeLikePattern(search)}%`;

  return sql`(lower(${templates.name}) like lower(${pattern}) escape '\\' or (${templates.subject} is not null and lower(${templates.subject}) like lower(${pattern}) escape '\\'))`;
};

const decodeLocaleCodesFromRow = (locales: readonly string[] | null) => {
  if (locales === null || locales.length === 0) {
    return [];
  }

  const out: string[] = [];

  for (const code of locales) {
    const normalized = normalizeRecipientLocale(code);

    if (normalized !== null) {
      out.push(normalized);
    }
  }

  return out;
};

const templateLocalesSql = sql<string[]>`case
  when ${templates.localeVariantsJson} is null then array[]::text[]
  else array(
    select elem->>'locale'
    from jsonb_array_elements(${templates.localeVariantsJson}) as elem
  )
end`;

const versionLocalesSql = sql<string[]>`case
  when ${templateVersions.localeVariantsJson} is null then array[]::text[]
  else array(
    select elem->>'locale'
    from jsonb_array_elements(${templateVersions.localeVariantsJson}) as elem
  )
end`;

const summaryColumns = {
  createdAt: templates.createdAt,
  defaultLocale: templates.defaultLocale,
  format: templates.format,
  hasUnpublishedChanges: templates.hasUnpublishedChanges,
  id: templates.id,
  locales: templateLocalesSql,
  name: templates.name,
  publishedVersionId: templates.publishedVersionId,
  publishedVersionNumber: templates.publishedVersionNumber,
  revision: templates.revision,
  subject: templates.subject,
  updatedAt: templates.updatedAt,
};

const templateColumns = {
  ...summaryColumns,
  document: templates.document,
  html: templates.html,
  localeVariantsJson: templates.localeVariantsJson,
  markdown: templates.markdown,
  mjml: templates.mjml,
  requiredVariables: templates.requiredVariables,
  text: templates.text,
};

const versionSummaryColumns = {
  createdAt: templateVersions.createdAt,
  defaultLocale: templateVersions.defaultLocale,
  format: templateVersions.format,
  id: templateVersions.id,
  locales: versionLocalesSql,
  note: templateVersions.note,
  requiredVariables: templateVersions.requiredVariables,
  subject: templateVersions.subject,
  templateId: templateVersions.templateId,
  versionNumber: templateVersions.versionNumber,
};

const versionColumns = {
  ...versionSummaryColumns,
  document: templateVersions.document,
  html: templateVersions.html,
  localeVariantsJson: templateVersions.localeVariantsJson,
  markdown: templateVersions.markdown,
  mjml: templateVersions.mjml,
  text: templateVersions.text,
};

interface SummaryRow {
  readonly createdAt: Date;
  readonly defaultLocale: string;
  readonly format: string;
  readonly hasUnpublishedChanges: boolean;
  readonly id: string;
  readonly locales: readonly string[] | null;
  readonly name: string;
  readonly publishedVersionId: string | null;
  readonly publishedVersionNumber: number | null;
  readonly revision: number;
  readonly subject: string | null;
  readonly updatedAt: Date;
}

interface TemplateRow extends SummaryRow {
  readonly document: unknown;
  readonly html: string;
  readonly localeVariantsJson: unknown;
  readonly markdown: string | null;
  readonly mjml: string | null;
  readonly requiredVariables: unknown;
  readonly text: string;
}

interface VersionSummaryRow {
  readonly createdAt: Date;
  readonly defaultLocale: string;
  readonly format: string;
  readonly id: string;
  readonly locales: readonly string[] | null;
  readonly note: string | null;
  readonly requiredVariables: unknown;
  readonly subject: string | null;
  readonly templateId: string;
  readonly versionNumber: number;
}

interface VersionRow extends VersionSummaryRow {
  readonly document: unknown;
  readonly html: string;
  readonly localeVariantsJson: unknown;
  readonly markdown: string | null;
  readonly mjml: string | null;
  readonly text: string;
}

const toSummary = (row: SummaryRow) => ({
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  defaultLocale: resolveRecipientLocale(row.defaultLocale),
  format: row.format,
  hasUnpublishedChanges: row.hasUnpublishedChanges,
  id: row.id,
  locales: decodeLocaleCodesFromRow(row.locales),
  name: row.name,
  publishedVersionId: row.publishedVersionId,
  publishedVersionNumber: row.publishedVersionNumber,
  revision: row.revision,
  subject: row.subject,
  updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
});

const toTemplate = (row: TemplateRow) => ({
  ...toSummary(row),
  document: row.document === null ? null : row.document,
  html: row.html,
  localeVariants:
    row.localeVariantsJson === null || row.localeVariantsJson === undefined
      ? []
      : decodeStoredTemplateLocaleVariantsSync(row.localeVariantsJson),
  markdown: row.markdown,
  mjml: row.mjml,
  requiredVariables: row.requiredVariables,
  text: row.text,
});

const toVersionSummary = (row: VersionSummaryRow) => ({
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  defaultLocale: resolveRecipientLocale(row.defaultLocale),
  format: row.format,
  id: row.id,
  locales: decodeLocaleCodesFromRow(row.locales),
  note: row.note,
  requiredVariables: row.requiredVariables,
  subject: row.subject,
  templateId: row.templateId,
  versionNumber: row.versionNumber,
});

const toVersion = (row: VersionRow) => ({
  ...toVersionSummary(row),
  document: row.document === null ? null : row.document,
  html: row.html,
  localeVariants:
    row.localeVariantsJson === null || row.localeVariantsJson === undefined
      ? []
      : decodeStoredTemplateLocaleVariantsSync(row.localeVariantsJson),
  markdown: row.markdown,
  mjml: row.mjml,
  text: row.text,
});

/**
 * Reusable email Templates and immutable published Template versions in
 * Postgres. Every operation is scoped to `CurrentOrganization` (ADR 0007,
 * ADR 0036). A failed query is a defect.
 */
export const TemplatesLive = Layer.effect(
  Templates,
  Effect.gen(function* templatesRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const generateTemplateVersionId = () =>
      newTemplateVersionId.pipe(
        Effect.provideService(SecureRandom.SecureRandom, random)
      );

    return {
      create: (input) =>
        Effect.gen(function* createTemplateRow() {
          const organizationId = yield* currentOrganizationId;

          const id = yield* newTemplateId.pipe(
            Effect.provideService(SecureRandom.SecureRandom, random)
          );

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* createInsideTx() {
                const [inserted] = yield* tx
                  .insert(templates)
                  .values({
                    defaultLocale: input.defaultLocale,
                    document: input.document,
                    format: input.format,
                    hasUnpublishedChanges: false,
                    html: input.html,
                    id,
                    localeVariantsJson:
                      input.localeVariants.length === 0
                        ? null
                        : [...input.localeVariants],
                    markdown: input.markdown,
                    mjml: input.mjml,
                    name: input.name,
                    organizationId,
                    publishedVersionId: null,
                    publishedVersionNumber: null,
                    requiredVariables: input.requiredVariables,
                    revision: 1,
                    subject: input.subject,
                    text: input.text,
                  })
                  .returning(templateColumns)
                  .pipe(Effect.orDie);

                if (inserted === undefined) {
                  return yield* Effect.die(
                    new Error("Inserting a template returned no row")
                  );
                }

                return yield* decodeTemplate(toTemplate(inserted)).pipe(
                  Effect.orDie
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      get: (id) =>
        Effect.gen(function* getTemplateRow() {
          const organizationId = yield* currentOrganizationId;

          const [row] = yield* db
            .select(templateColumns)
            .from(templates)
            .where(
              and(
                eq(templates.organizationId, organizationId),
                eq(templates.id, id)
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new TemplateNotFound();
          }

          return yield* decodeTemplate(toTemplate(row)).pipe(Effect.orDie);
        }),

      getForTransactionalSend: (id) =>
        Effect.gen(function* getTemplateForSend() {
          const organizationId = yield* currentOrganizationId;

          const [row] = yield* db
            .select({
              draftHtml: templates.html,
              draftRequiredVariables: templates.requiredVariables,
              draftSubject: templates.subject,
              id: templates.id,
              publishedHtml: templateVersions.html,
              publishedRequiredVariables: templateVersions.requiredVariables,
              publishedSubject: templateVersions.subject,
              publishedVersionId: templates.publishedVersionId,
              publishedVersionNumber: templates.publishedVersionNumber,
            })
            .from(templates)
            .leftJoin(
              templateVersions,
              and(
                eq(templateVersions.organizationId, templates.organizationId),
                eq(templateVersions.id, templates.publishedVersionId)
              )
            )
            .where(
              and(
                eq(templates.organizationId, organizationId),
                eq(templates.id, id)
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new TemplateNotFound();
          }

          const usePublished =
            row.publishedVersionId !== null && row.publishedHtml !== null;

          const rawRequiredVariables = usePublished
            ? row.publishedRequiredVariables
            : row.draftRequiredVariables;

          const requiredVariables = yield* decodeRequiredVariables(
            rawRequiredVariables
          ).pipe(Effect.orDie);

          return {
            html:
              usePublished && row.publishedHtml !== null
                ? row.publishedHtml
                : row.draftHtml,
            id: TemplateIdSchema.make(row.id),
            publishedVersionId:
              row.publishedVersionId === null
                ? null
                : TemplateVersionIdSchema.make(row.publishedVersionId),
            publishedVersionNumber: row.publishedVersionNumber,
            requiredVariables,
            subject: usePublished ? row.publishedSubject : row.draftSubject,
          } satisfies TemplateForTransactionalSend;
        }),

      getVersion: (templateId, versionId) =>
        withRepeatableReadReadOnly(db, () =>
          Effect.gen(function* getTemplateVersionRow() {
            const organizationId = yield* currentOrganizationId;

            const [templateExists] = yield* db
              .select({ id: templates.id })
              .from(templates)
              .where(
                and(
                  eq(templates.organizationId, organizationId),
                  eq(templates.id, templateId)
                )
              )
              .limit(1)
              .pipe(Effect.orDie);

            if (templateExists === undefined) {
              return yield* new TemplateNotFound();
            }

            const [row] = yield* db
              .select(versionColumns)
              .from(templateVersions)
              .where(
                and(
                  eq(templateVersions.organizationId, organizationId),
                  eq(templateVersions.templateId, templateId),
                  eq(templateVersions.id, versionId)
                )
              )
              .limit(1)
              .pipe(Effect.orDie);

            if (row === undefined) {
              return yield* new TemplateVersionNotFound();
            }

            return yield* decodeVersion(toVersion(row)).pipe(Effect.orDie);
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

      listVersions: (templateId, filter) =>
        withRepeatableReadReadOnly(db, () =>
          Effect.gen(function* templateVersionPage() {
            const organizationId = yield* currentOrganizationId;

            const [templateExists] = yield* db
              .select({ id: templates.id })
              .from(templates)
              .where(
                and(
                  eq(templates.organizationId, organizationId),
                  eq(templates.id, templateId)
                )
              )
              .limit(1)
              .pipe(Effect.orDie);

            if (templateExists === undefined) {
              return yield* new TemplateNotFound();
            }

            const scope = sql`${templateVersions.organizationId} = ${organizationId} and ${templateVersions.templateId} = ${templateId}`;

            const { items, next, previous, start, total, totalCapped } =
              yield* newestFirstPage(db, {
                cursor: filter,
                id: templateVersions.id,
                rows: (where, order, limit) =>
                  db
                    .select(versionSummaryColumns)
                    .from(templateVersions)
                    .where(where)
                    .orderBy(order)
                    .limit(limit),
                scope,
                table: templateVersions,
              });

            return yield* decodeVersionPage({
              next,
              previous,
              start,
              total,
              totalCapped,
              versions: items.map((row) => toVersionSummary(row)),
            }).pipe(Effect.orDie);
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

      page: (filter) =>
        withRepeatableReadReadOnly(db, () =>
          Effect.gen(function* templatePage() {
            const organizationId = yield* currentOrganizationId;

            const { items, next, previous, start, total, totalCapped } =
              yield* newestFirstPage(db, {
                cursor: filter,
                id: templates.id,
                matching: searchPredicate(filter.search),
                rows: (where, order, limit) =>
                  db
                    .select(summaryColumns)
                    .from(templates)
                    .where(where)
                    .orderBy(order)
                    .limit(limit),
                scope: eq(templates.organizationId, organizationId),
                table: templates,
              });

            return yield* decodePage({
              next,
              previous,
              start,
              templates: items.map((row) => toSummary(row)),
              total,
              totalCapped,
            }).pipe(Effect.orDie);
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

      publish: (id, options) =>
        Effect.gen(function* publishTemplateTx() {
          const organizationId = yield* currentOrganizationId;

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* publishInsideTx() {
                const [locked] = yield* tx
                  .select(templateColumns)
                  .from(templates)
                  .where(
                    and(
                      eq(templates.organizationId, organizationId),
                      eq(templates.id, id)
                    )
                  )
                  .for("no key update")
                  .limit(1)
                  .pipe(Effect.orDie);

                if (locked === undefined) {
                  return yield* new TemplateNotFound();
                }

                if (
                  options.expectedRevision !== undefined &&
                  locked.revision !== options.expectedRevision
                ) {
                  return yield* new TemplateRevisionConflict({
                    currentRevision: locked.revision,
                    expectedRevision: options.expectedRevision,
                  });
                }

                const [maxRow] = yield* tx
                  .select({
                    maxVersion: sql<number>`coalesce(max(${templateVersions.versionNumber}), 0)::int`,
                  })
                  .from(templateVersions)
                  .where(
                    and(
                      eq(templateVersions.organizationId, organizationId),
                      eq(templateVersions.templateId, id)
                    )
                  )
                  .pipe(Effect.orDie);

                const nextVersionNumber = (maxRow?.maxVersion ?? 0) + 1;
                const versionId = yield* generateTemplateVersionId();

                yield* tx
                  .insert(templateVersions)
                  .values({
                    defaultLocale: locked.defaultLocale,
                    document: locked.document,
                    format: locked.format,
                    html: locked.html,
                    id: versionId,
                    localeVariantsJson: locked.localeVariantsJson,
                    markdown: locked.markdown,
                    mjml: locked.mjml,
                    note: options.note,
                    organizationId,
                    requiredVariables: locked.requiredVariables,
                    subject: locked.subject,
                    templateId: id,
                    text: locked.text,
                    versionNumber: nextVersionNumber,
                  })
                  .pipe(Effect.orDie);

                const [updated] = yield* tx
                  .update(templates)
                  .set({
                    hasUnpublishedChanges: false,
                    publishedVersionId: versionId,
                    publishedVersionNumber: nextVersionNumber,
                    revision: sql`${templates.revision} + 1`,
                    updatedAt: sql`now()`,
                  })
                  .where(
                    and(
                      eq(templates.organizationId, organizationId),
                      eq(templates.id, id)
                    )
                  )
                  .returning(templateColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* Effect.die(
                    new Error("Publishing a template returned no row")
                  );
                }

                return yield* decodeTemplate(toTemplate(updated)).pipe(
                  Effect.orDie
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      remove: (id) =>
        Effect.gen(function* removeTemplateRow() {
          const organizationId = yield* currentOrganizationId;

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* removeTemplateTx() {
                const [deleted] = yield* tx
                  .delete(templates)
                  .where(
                    and(
                      eq(templates.organizationId, organizationId),
                      eq(templates.id, id)
                    )
                  )
                  .returning({ id: templates.id })
                  .pipe(Effect.orDie);

                if (deleted === undefined) {
                  return yield* new TemplateNotFound();
                }

                yield* tx
                  .delete(publicShareLinks)
                  .where(
                    and(
                      eq(publicShareLinks.organizationId, organizationId),
                      eq(publicShareLinks.targetKind, "template"),
                      eq(publicShareLinks.targetId, id)
                    )
                  )
                  .pipe(Effect.orDie);

                yield* tx
                  .delete(proofingVersions)
                  .where(
                    and(
                      eq(proofingVersions.organizationId, organizationId),
                      eq(proofingVersions.targetKind, "template"),
                      eq(proofingVersions.targetId, id)
                    )
                  )
                  .pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      rollback: (templateId, versionId, options) =>
        Effect.gen(function* rollbackTemplateTx() {
          const organizationId = yield* currentOrganizationId;

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* rollbackInsideTx() {
                const [locked] = yield* tx
                  .select({
                    id: templates.id,
                    publishedVersionId: templates.publishedVersionId,
                    revision: templates.revision,
                  })
                  .from(templates)
                  .where(
                    and(
                      eq(templates.organizationId, organizationId),
                      eq(templates.id, templateId)
                    )
                  )
                  .for("no key update")
                  .limit(1)
                  .pipe(Effect.orDie);

                if (locked === undefined) {
                  return yield* new TemplateNotFound();
                }

                if (
                  options.expectedRevision !== undefined &&
                  locked.revision !== options.expectedRevision
                ) {
                  return yield* new TemplateRevisionConflict({
                    currentRevision: locked.revision,
                    expectedRevision: options.expectedRevision,
                  });
                }

                const [target] = yield* tx
                  .select(versionColumns)
                  .from(templateVersions)
                  .where(
                    and(
                      eq(templateVersions.organizationId, organizationId),
                      eq(templateVersions.templateId, templateId),
                      eq(templateVersions.id, versionId)
                    )
                  )
                  .limit(1)
                  .pipe(Effect.orDie);

                if (target === undefined) {
                  return yield* new TemplateVersionNotFound();
                }

                let nextPublishedVersionId = locked.publishedVersionId;
                let nextPublishedVersionNumber: number | undefined;

                let nextHasUnpublishedChanges =
                  locked.publishedVersionId !== null &&
                  locked.publishedVersionId !== target.id;

                if (options.publish) {
                  const [maxRow] = yield* tx
                    .select({
                      maxVersion: sql<number>`coalesce(max(${templateVersions.versionNumber}), 0)::int`,
                    })
                    .from(templateVersions)
                    .where(
                      and(
                        eq(templateVersions.organizationId, organizationId),
                        eq(templateVersions.templateId, templateId)
                      )
                    )
                    .pipe(Effect.orDie);

                  const nextVersionNumber = (maxRow?.maxVersion ?? 0) + 1;
                  const newVersionId = yield* generateTemplateVersionId();

                  const effectiveNote =
                    options.note ?? `Rolled back to v${target.versionNumber}`;

                  yield* tx
                    .insert(templateVersions)
                    .values({
                      defaultLocale: target.defaultLocale,
                      document: target.document,
                      format: target.format,
                      html: target.html,
                      id: newVersionId,
                      localeVariantsJson: target.localeVariantsJson,
                      markdown: target.markdown,
                      mjml: target.mjml,
                      note: effectiveNote,
                      organizationId,
                      requiredVariables: target.requiredVariables,
                      subject: target.subject,
                      templateId,
                      text: target.text,
                      versionNumber: nextVersionNumber,
                    })
                    .pipe(Effect.orDie);

                  nextPublishedVersionId = newVersionId;
                  nextPublishedVersionNumber = nextVersionNumber;
                  nextHasUnpublishedChanges = false;
                }

                const baseValues = {
                  defaultLocale: target.defaultLocale,
                  document: target.document,
                  format: target.format,
                  hasUnpublishedChanges: nextHasUnpublishedChanges,
                  html: target.html,
                  localeVariantsJson: target.localeVariantsJson,
                  markdown: target.markdown,
                  mjml: target.mjml,
                  requiredVariables: target.requiredVariables,
                  revision: sql`${templates.revision} + 1`,
                  subject: target.subject,
                  text: target.text,
                  updatedAt: sql`now()`,
                };

                const nextValues =
                  nextPublishedVersionNumber === undefined
                    ? baseValues
                    : {
                        ...baseValues,
                        publishedVersionId: nextPublishedVersionId,
                        publishedVersionNumber: nextPublishedVersionNumber,
                      };

                const [updated] = yield* tx
                  .update(templates)
                  .set(nextValues)
                  .where(
                    and(
                      eq(templates.organizationId, organizationId),
                      eq(templates.id, templateId)
                    )
                  )
                  .returning(templateColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* Effect.die(
                    new Error("Rolling back a template returned no row")
                  );
                }

                const rolledBack = yield* decodeTemplate(
                  toTemplate(updated)
                ).pipe(Effect.orDie);

                const editedByUserId = Option.getOrNull(
                  yield* optionalCurrentUserId
                );

                yield* syncDraftProofingInTx(tx, {
                  editedByUserId,
                  organizationId,
                  reason: "rolled_back",
                  snapshot: computeTemplateProofingSnapshot(rolledBack),
                  targetId: rolledBack.id,
                  targetKind: "template",
                }).pipe(
                  Effect.provideService(SecureRandom.SecureRandom, random)
                );

                return rolledBack;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      update: (id, input, expectedRevision) =>
        Effect.gen(function* updateTemplateRow() {
          const organizationId = yield* currentOrganizationId;

          const whereClause =
            expectedRevision === undefined
              ? and(
                  eq(templates.organizationId, organizationId),
                  eq(templates.id, id)
                )
              : and(
                  eq(templates.organizationId, organizationId),
                  eq(templates.id, id),
                  eq(templates.revision, expectedRevision)
                );

          return yield* db
            .transaction((tx) =>
              Effect.gen(function* updateInsideTx() {
                const [updated] = yield* tx
                  .update(templates)
                  .set({
                    defaultLocale: input.defaultLocale,
                    document: input.document,
                    format: input.format,
                    hasUnpublishedChanges: sql`${templates.publishedVersionId} is not null`,
                    html: input.html,
                    localeVariantsJson:
                      input.localeVariants.length === 0
                        ? null
                        : [...input.localeVariants],
                    markdown: input.markdown,
                    mjml: input.mjml,
                    name: input.name,
                    requiredVariables: input.requiredVariables,
                    revision: sql`${templates.revision} + 1`,
                    subject: input.subject,
                    text: input.text,
                    updatedAt: sql`now()`,
                  })
                  .where(whereClause)
                  .returning(templateColumns)
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  if (expectedRevision !== undefined) {
                    const [existing] = yield* tx
                      .select({ revision: templates.revision })
                      .from(templates)
                      .where(
                        and(
                          eq(templates.organizationId, organizationId),
                          eq(templates.id, id)
                        )
                      )
                      .limit(1)
                      .pipe(Effect.orDie);

                    if (existing !== undefined) {
                      return yield* new TemplateRevisionConflict({
                        currentRevision: existing.revision,
                        expectedRevision,
                      });
                    }
                  }

                  return yield* new TemplateNotFound();
                }

                const template = yield* decodeTemplate(
                  toTemplate(updated)
                ).pipe(Effect.orDie);

                const editedByUserId = Option.getOrNull(
                  yield* optionalCurrentUserId
                );

                yield* syncDraftProofingInTx(tx, {
                  editedByUserId,
                  organizationId,
                  reason: "edited",
                  snapshot: computeTemplateProofingSnapshot(template),
                  targetId: template.id,
                  targetKind: "template",
                }).pipe(
                  Effect.provideService(SecureRandom.SecureRandom, random)
                );

                return template;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),
    };
  })
);
