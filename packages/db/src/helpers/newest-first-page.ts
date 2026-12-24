import { PAGE_SIZE, PAGE_TOTAL_CAP } from "@repo/domain";
import { and, asc, desc, gt, lt, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import type { Database } from "../database.ts";

const BEGIN_REPEATABLE_READ_READ_ONLY =
  "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY";

/**
 * Runs `body` inside a `REPEATABLE READ READ ONLY` transaction using one
 * `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` round-trip instead of
 * separate `BEGIN` and `SET TRANSACTION` statements.
 */
export const withRepeatableReadReadOnly = <A, E, R>(
  db: typeof Database.Service,
  body: () => Effect.Effect<A, E, R>
) =>
  db
    .transaction(body)
    .pipe(
      Effect.provideService(
        SqlClient.BeginTransaction,
        BEGIN_REPEATABLE_READ_READ_ONLY
      )
    );

/** Which page to read: the one after a cursor, the one before it, or, with neither, the first. */
export interface PageCursor {
  readonly after?: string | undefined;
  readonly before?: string | undefined;
}

interface NewestFirstPage<Row> {
  readonly items: readonly Row[];
  readonly next: string | null;
  readonly previous: string | null;
  readonly start: number;
  readonly total: number;
  readonly totalCapped: boolean;
}

const resolveCursorWindow = <Row>(
  rawWindow: readonly Row[],
  isBackward: boolean,
  onFirstPage: boolean
) => {
  const windowOverflow = rawWindow.length > PAGE_SIZE;

  const slicedWindow = windowOverflow
    ? rawWindow.slice(0, PAGE_SIZE)
    : rawWindow;

  const items =
    !onFirstPage && isBackward ? slicedWindow.toReversed() : slicedWindow;

  return { items, windowOverflow };
};

const readBoundedPageCounts = (
  db: typeof Database.Service,
  {
    first,
    id,
    inScope,
    last,
    needHasNextCheck,
    needStart,
    probeCap,
    table,
  }: {
    readonly first: string;
    readonly id: PgColumn;
    readonly inScope: SQL;
    readonly last: string;
    readonly needHasNextCheck: boolean;
    readonly needStart: boolean;
    readonly probeCap: number;
    readonly table: PgTable;
  }
) => {
  const startSubquery = needStart
    ? sql`(select count(*)::int from (select 1 from ${table} where ${and(inScope, gt(id, first))} limit ${probeCap}) as _bs)`
    : sql`0::int`;

  const hasNextSubquery = needHasNextCheck
    ? sql`exists (select 1 from ${table} where ${and(inScope, lt(id, last))})`
    : sql`false`;

  return db
    .execute<{
      readonly has_next: boolean;
      readonly raw_start: number;
      readonly raw_total: number;
    }>(sql`
      select
        (select count(*)::int from (
          select 1 from ${table} where ${inScope} limit ${probeCap}
        ) as _bt) as raw_total,
        ${startSubquery} as raw_start,
        ${hasNextSubquery} as has_next
    `)
    .pipe(
      Effect.orDie,
      Effect.map(({ rows }) => {
        const [counted] = rows;

        return {
          hasNextFromDb: counted?.has_next ?? false,
          rawStart: counted?.raw_start ?? 0,
          rawTotal: counted?.raw_total ?? 0,
        };
      })
    );
};

const buildNewestFirstPage = <Row extends { readonly id: string }>({
  hasNextFromDb,
  isBackward,
  items,
  needHasNextCheck,
  onFirstPage,
  rawStart,
  rawTotal,
  totalCap,
  windowOverflow,
}: {
  readonly hasNextFromDb: boolean;
  readonly isBackward: boolean;
  readonly items: readonly Row[];
  readonly needHasNextCheck: boolean;
  readonly onFirstPage: boolean;
  readonly rawStart: number;
  readonly rawTotal: number;
  readonly totalCap: number;
  readonly windowOverflow: boolean;
}) => {
  const hasNext = needHasNextCheck ? hasNextFromDb : windowOverflow;
  let hasPrevious = false;

  if (!onFirstPage) {
    hasPrevious = isBackward ? windowOverflow : rawStart > 0;
  }

  return {
    items,
    next: hasNext ? (items.at(-1)?.id ?? null) : null,
    previous: hasPrevious ? (items[0]?.id ?? null) : null,
    start: Math.min(rawStart, totalCap),
    total: Math.min(rawTotal, totalCap),
    totalCapped: rawTotal > totalCap,
  } satisfies NewestFirstPage<Row>;
};

const readCursorWindow = <Row, E>(
  inScope: SQL,
  id: PgColumn,
  cursor: PageCursor,
  pageProbe: number,
  rows: (
    where: SQL | undefined,
    order: SQL,
    limit: number
  ) => Effect.Effect<readonly Row[], E>
) => {
  if (cursor.before !== undefined) {
    return rows(and(inScope, gt(id, cursor.before)), asc(id), pageProbe).pipe(
      Effect.orDie
    );
  }

  const where =
    cursor.after === undefined ? inScope : and(inScope, lt(id, cursor.after));

  return rows(where, desc(id), pageProbe).pipe(Effect.orDie);
};

/**
 * Reads one page of the rows of `table` in `scope`, the condition that keeps
 * them to one Organization, and `matching`, any filter, newest first by `id`,
 * as ADR 0008 describes: `rows` selects `PAGE_SIZE + 1` items to drive `next`
 * and `previous` cursors without an unbounded `COUNT(*)`, while `total` and
 * `start` are computed with a bounded subquery capped at `totalCap` (10,000 by
 * default, setting `totalCapped: true` when more rows match). `scope` is
 * required, so a page can't leave it out. A cursor past every matching row
 * returns the first page. Run it in the caller's read-only `repeatable read`
 * transaction, so the page and its counts agree. A failed query is a defect.
 */
export const newestFirstPage = <Row extends { readonly id: string }, E>(
  db: typeof Database.Service,
  {
    cursor,
    id,
    matching,
    rows,
    scope,
    table,
    totalCap = PAGE_TOTAL_CAP,
  }: {
    readonly table: PgTable;
    readonly id: PgColumn;
    readonly scope: SQL;
    readonly matching?: SQL | undefined;
    readonly cursor: PageCursor;
    readonly totalCap?: number | undefined;
    readonly rows: (
      where: SQL | undefined,
      order: SQL,
      limit: number
    ) => Effect.Effect<readonly Row[], E>;
  }
) =>
  Effect.gen(function* newestFirstPageOfRows() {
    const inScope =
      matching === undefined ? scope : (and(scope, matching) ?? scope);

    const pageProbe = PAGE_SIZE + 1;
    const probeCap = totalCap + 1;
    const hasCursor = cursor.after !== undefined || cursor.before !== undefined;
    const isBackward = cursor.before !== undefined;

    const inWindow = yield* readCursorWindow(
      inScope,
      id,
      cursor,
      pageProbe,
      rows
    );

    const cursorPassedEveryMatch = inWindow.length === 0 && hasCursor;
    const onFirstPage = !hasCursor || cursorPassedEveryMatch;

    const rawWindow = cursorPassedEveryMatch
      ? yield* rows(inScope, desc(id), pageProbe).pipe(Effect.orDie)
      : inWindow;

    const { items, windowOverflow } = resolveCursorWindow(
      rawWindow,
      isBackward,
      onFirstPage
    );

    const needStart = items.length > 0 && !onFirstPage;
    const needHasNextCheck = needStart && isBackward;

    const { hasNextFromDb, rawStart, rawTotal } =
      onFirstPage && !windowOverflow
        ? {
            hasNextFromDb: false,
            rawStart: 0,
            rawTotal: items.length,
          }
        : yield* readBoundedPageCounts(db, {
            first: items[0]?.id ?? "",
            id,
            inScope,
            last: items.at(-1)?.id ?? "",
            needHasNextCheck,
            needStart,
            probeCap,
            table,
          });

    return buildNewestFirstPage({
      hasNextFromDb,
      isBackward,
      items,
      needHasNextCheck,
      onFirstPage,
      rawStart,
      rawTotal,
      totalCap,
      windowOverflow,
    });
  });
