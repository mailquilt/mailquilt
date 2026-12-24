import { currentOrganizationId, Templates } from "@repo/core";
import {
  newTemplateId,
  Template,
  TemplateNotFound,
  TemplatePage,
} from "@repo/domain";
import { and, eq, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "./database.ts";
import { newestFirstPage } from "./newest-first-page.ts";
import { templates } from "./schema.ts";

const decodeTemplate = Schema.decodeUnknownEffect(Template);
const decodePage = Schema.decodeUnknownEffect(TemplatePage);

const summaryColumns = {
  createdAt: templates.createdAt,
  format: templates.format,
  id: templates.id,
  name: templates.name,
  subject: templates.subject,
  updatedAt: templates.updatedAt,
};

const templateColumns = {
  ...summaryColumns,
  document: templates.document,
  html: templates.html,
  mjml: templates.mjml,
  text: templates.text,
};

interface SummaryRow {
  readonly id: string;
  readonly name: string;
  readonly format: string;
  readonly subject: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

interface TemplateRow extends SummaryRow {
  readonly document: unknown;
  readonly mjml: string | null;
  readonly html: string;
  readonly text: string;
}

const toSummary = (row: SummaryRow) => ({
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  format: row.format,
  id: row.id,
  name: row.name,
  subject: row.subject,
  updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
});

const toTemplate = (row: TemplateRow) => ({
  ...toSummary(row),
  document: row.document === null ? null : row.document,
  html: row.html,
  mjml: row.mjml,
  text: row.text,
});

/**
 * Reusable email Templates in Postgres. Every operation is scoped to
 * `CurrentOrganization` (ADR 0007). A failed query is a defect.
 */
export const TemplatesLive = Layer.effect(
  Templates,
  Effect.gen(function* templatesRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    return {
      create: (input) =>
        Effect.gen(function* createTemplateRow() {
          const organizationId = yield* currentOrganizationId;

          const id = yield* newTemplateId.pipe(
            Effect.provideService(SecureRandom.SecureRandom, random)
          );

          const [inserted] = yield* db
            .insert(templates)
            .values({
              document: input.document,
              format: input.format,
              html: input.html,
              id,
              mjml: input.mjml,
              name: input.name,
              organizationId,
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

          return yield* decodeTemplate(toTemplate(inserted)).pipe(Effect.orDie);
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

      page: (filter) =>
        db
          .transaction(
            () =>
              Effect.gen(function* templatePage() {
                const organizationId = yield* currentOrganizationId;

                const { items, next, previous, start, total, totalCapped } =
                  yield* newestFirstPage(db, {
                    cursor: filter,
                    id: templates.id,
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
              }),
            { accessMode: "read only", isolationLevel: "repeatable read" }
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      remove: (id) =>
        Effect.gen(function* removeTemplateRow() {
          const organizationId = yield* currentOrganizationId;

          const [deleted] = yield* db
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
        }),

      update: (id, input) =>
        Effect.gen(function* updateTemplateRow() {
          const organizationId = yield* currentOrganizationId;

          const [updated] = yield* db
            .update(templates)
            .set({
              document: input.document,
              format: input.format,
              html: input.html,
              mjml: input.mjml,
              name: input.name,
              subject: input.subject,
              text: input.text,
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
            return yield* new TemplateNotFound();
          }

          return yield* decodeTemplate(toTemplate(updated)).pipe(Effect.orDie);
        }),
    };
  })
);
