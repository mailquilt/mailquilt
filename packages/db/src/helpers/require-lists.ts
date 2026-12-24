import type { ListId, OrganizationId } from "@repo/domain";
import { ListNotFound } from "@repo/domain";
import { and, asc, count, eq, inArray } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { Effect } from "effect";

import { lists } from "../schema.ts";

/**
 * Succeeds when `organization` has every List in `ids`, and fails with
 * `ListNotFound` otherwise, in one query. Pass `{ lock: true }` inside a
 * write transaction to take `FOR KEY SHARE` locks in ID order so a concurrent
 * List delete cannot trigger a 23503 foreign-key violation.
 */
export const requireLists = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  ids: readonly ListId[],
  options?: { readonly lock?: boolean }
) => {
  const unique = [...new Set(ids)].toSorted();

  if (unique.length === 0) {
    return Effect.void;
  }

  if (options?.lock === true) {
    return db
      .select({ id: lists.id })
      .from(lists)
      .where(
        and(eq(lists.organizationId, organization), inArray(lists.id, unique))
      )
      .orderBy(asc(lists.id))
      .for("key share")
      .pipe(
        Effect.orDie,
        Effect.flatMap((rows) =>
          rows.length === unique.length
            ? Effect.void
            : Effect.fail(new ListNotFound())
        )
      );
  }

  return db
    .select({ found: count() })
    .from(lists)
    .where(
      and(eq(lists.organizationId, organization), inArray(lists.id, unique))
    )
    .pipe(
      Effect.orDie,
      Effect.flatMap(([row]) =>
        row?.found === unique.length
          ? Effect.void
          : Effect.fail(new ListNotFound())
      )
    );
};
