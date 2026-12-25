import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/effect-postgres/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type { MigrationMeta } from "drizzle-orm/migrator";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import type { Connection } from "effect/sql/SqlConnection";

import { Database } from "./database.ts";

const resolveMigrationsFolder = () => {
  const fromPackage = fileURLToPath(
    new URL("../migrations", import.meta.url).href
  );

  if (existsSync(fromPackage)) {
    return fromPackage;
  }

  const fromBundledServer = fileURLToPath(
    new URL("../../../packages/db/migrations", import.meta.url).href
  );

  if (existsSync(fromBundledServer)) {
    return fromBundledServer;
  }

  return fromPackage;
};

const MIGRATIONS_FOLDER = resolveMigrationsFolder();

const MIGRATION_ADVISORY_LOCK = 4_242_001;

const MIGRATION_LOCK_TIMEOUT = "5s";

const ADVISORY_LOCK_RETRY_MS = 50;

const NO_TRANSACTION_DIRECTIVE = "-- mailquilt:no-transaction";

const isAdvisoryLockRow = (
  value: unknown
): value is { readonly acquired: boolean } =>
  typeof value === "object" &&
  value !== null &&
  "acquired" in value &&
  typeof value.acquired === "boolean";

const sleepWallClock = (ms: number) =>
  Effect.callback<undefined>((resume) => {
    const timer = setTimeout(() => {
      resume(Effect.succeed(undefined));
    }, ms);

    return Effect.sync(() => {
      clearTimeout(timer);
    });
  });

const withMigrationAdvisoryLock = <A, E, R>(
  connection: Connection,
  use: Effect.Effect<A, E, R>
) =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* pollAndRunUnderAdvisoryLock() {
      for (;;) {
        // WARNING: poll pg_try_advisory_lock instead of blocking inside pg_advisory_lock; a blocked pg_advisory_lock query holds an open virtual transaction that deadlocks (40P01) with CREATE/DROP INDEX CONCURRENTLY's WaitForLockers phase on the lock holder.
        const rows = yield* connection.execute(
          "select pg_try_advisory_lock($1) as acquired",
          [MIGRATION_ADVISORY_LOCK],
          undefined
        );

        if (
          rows[0] !== undefined &&
          isAdvisoryLockRow(rows[0]) &&
          rows[0].acquired
        ) {
          return yield* Effect.ensuring(
            Effect.suspend(() => restore(use)),
            connection
              .execute(
                "select pg_advisory_unlock($1)",
                [MIGRATION_ADVISORY_LOCK],
                undefined
              )
              .pipe(Effect.ignore)
          );
        }

        yield* restore(sleepWallClock(ADVISORY_LOCK_RETRY_MS));
      }
    })
  );

const isNonTransactionalMigration = (migration: MigrationMeta) => {
  const firstSegment = migration.sql[0] ?? "";

  for (const rawLine of firstSegment.split(/\r?\n/u)) {
    const line = rawLine.trim();

    if (line === "") {
      continue;
    }

    if (line === NO_TRANSACTION_DIRECTIVE) {
      return true;
    }

    if (!line.startsWith("--")) {
      return false;
    }
  }

  return false;
};

const hasExecutableSql = (statement: string) => {
  for (const rawLine of statement.split(/\r?\n/u)) {
    const line = rawLine.trim();

    if (line !== "" && !line.startsWith("--")) {
      return true;
    }
  }

  return false;
};

const isAppliedRow = (value: unknown): value is { readonly name: string } =>
  typeof value === "object" &&
  value !== null &&
  "name" in value &&
  typeof value.name === "string";

const recordAppliedMigration = (
  connection: Connection,
  migration: MigrationMeta
) =>
  connection.execute(
    'insert into "drizzle"."__drizzle_migrations" ("hash", "created_at", "name") values ($1, $2, $3)',
    [migration.hash, migration.folderMillis, migration.name ?? null],
    undefined
  );

const applyTransactionalMigration = (
  connection: Connection,
  migration: MigrationMeta
) =>
  Effect.gen(function* runTransactionalMigration() {
    yield* connection.executeUnprepared("BEGIN", [], undefined);

    return yield* Effect.gen(function* executeMigrationStatements() {
      for (const statement of migration.sql) {
        if (hasExecutableSql(statement)) {
          yield* connection.executeUnprepared(statement, [], undefined);
        }
      }

      yield* recordAppliedMigration(connection, migration);
      yield* connection.executeUnprepared("COMMIT", [], undefined);
    }).pipe(
      Effect.onError(() =>
        connection
          .executeUnprepared("ROLLBACK", [], undefined)
          .pipe(Effect.ignore)
      )
    );
  });

const PG_IDENTIFIER_MAX_BYTES = 63;

const CHILD_INDEX_HASH_LENGTH = 12;

const MAX_CHILD_INDEX_NAME_ATTEMPTS = 100;

interface ParsedCreateIndexConcurrently {
  readonly indexName: string;
  readonly rest: string;
  readonly tableName: string;
  readonly tableSchema: string | null;
  readonly unique: boolean;
}

const isTableInfoRow = (
  value: unknown
): value is {
  readonly oid: string;
  readonly relkind: string;
  readonly schema_name: string;
} =>
  typeof value === "object" &&
  value !== null &&
  "oid" in value &&
  typeof value.oid === "string" &&
  "relkind" in value &&
  typeof value.relkind === "string" &&
  "schema_name" in value &&
  typeof value.schema_name === "string";

const isIndexStatusRow = (
  value: unknown
): value is {
  readonly is_valid: boolean;
  readonly relkind: string;
} =>
  typeof value === "object" &&
  value !== null &&
  "is_valid" in value &&
  typeof value.is_valid === "boolean" &&
  "relkind" in value &&
  typeof value.relkind === "string";

const isPartitionRow = (
  value: unknown
): value is {
  readonly partition_name: string;
  readonly partition_schema: string;
} =>
  typeof value === "object" &&
  value !== null &&
  "partition_name" in value &&
  typeof value.partition_name === "string" &&
  "partition_schema" in value &&
  typeof value.partition_schema === "string";

const isAsciiWhitespace = (char: string) =>
  char === " " ||
  char === "\t" ||
  char === "\n" ||
  char === "\r" ||
  char === "\f";

const isIdentifierStart = (char: string) =>
  (char >= "a" && char <= "z") || (char >= "A" && char <= "Z") || char === "_";

const isIdentifierPart = (char: string) =>
  isIdentifierStart(char) || (char >= "0" && char <= "9") || char === "$";

const skipWhitespace = (text: string, start: number) => {
  let pos = start;

  while (pos < text.length) {
    const ch = text[pos];

    if (ch === undefined || !isAsciiWhitespace(ch)) {
      break;
    }

    pos += 1;
  }

  return pos;
};

const readKeyword = (text: string, start: number, keyword: string) => {
  const pos = skipWhitespace(text, start);
  const end = pos + keyword.length;

  if (end > text.length) {
    return -1;
  }

  if (text.slice(pos, end).toUpperCase() !== keyword) {
    return -1;
  }

  const nextChar = text[end];

  if (nextChar !== undefined && isIdentifierPart(nextChar)) {
    return -1;
  }

  return end;
};

const readIdentifier = (text: string, start: number) => {
  const pos = skipWhitespace(text, start);
  const first = text[pos];

  if (first === undefined) {
    return null;
  }

  if (first === '"') {
    let cursor = pos + 1;
    let value = "";

    while (cursor < text.length) {
      const ch = text[cursor];

      if (ch === '"') {
        if (text[cursor + 1] === '"') {
          value += '"';
          cursor += 2;
          continue;
        }

        return value.length === 0 ? null : { nextPos: cursor + 1, value };
      }

      if (ch !== undefined) {
        value += ch;
      }

      cursor += 1;
    }

    return null;
  }

  if (!isIdentifierStart(first)) {
    return null;
  }

  let cursor = pos + 1;

  while (cursor < text.length) {
    const ch = text[cursor];

    if (ch === undefined || !isIdentifierPart(ch)) {
      break;
    }

    cursor += 1;
  }

  return {
    nextPos: cursor,
    value: text.slice(pos, cursor).toLowerCase(),
  };
};

const stripLeadingCommentsAndTrailingSemicolons = (statement: string) => {
  const lines = statement.split(/\r?\n/u);
  let startLine = 0;

  while (startLine < lines.length) {
    const trimmed = lines[startLine]?.trim() ?? "";

    if (trimmed === "" || trimmed.startsWith("--")) {
      startLine += 1;
      continue;
    }

    break;
  }

  let body = lines.slice(startLine).join("\n").trim();

  while (body.endsWith(";")) {
    body = body.slice(0, -1).trimEnd();
  }

  return body;
};

const parseCreateIndexConcurrently = (statement: string) => {
  const body = stripLeadingCommentsAndTrailingSemicolons(statement);
  let pos = readKeyword(body, 0, "CREATE");

  if (pos < 0) {
    return null;
  }

  let unique = false;
  const afterUnique = readKeyword(body, pos, "UNIQUE");

  if (afterUnique >= 0) {
    unique = true;
    pos = afterUnique;
  }

  pos = readKeyword(body, pos, "INDEX");

  if (pos < 0) {
    return null;
  }

  pos = readKeyword(body, pos, "CONCURRENTLY");

  if (pos < 0) {
    return null;
  }

  const afterIf = readKeyword(body, pos, "IF");

  if (afterIf >= 0) {
    const afterNot = readKeyword(body, afterIf, "NOT");

    const afterExists =
      afterNot >= 0 ? readKeyword(body, afterNot, "EXISTS") : -1;

    if (afterExists < 0) {
      return null;
    }

    pos = afterExists;
  }

  const indexIdent = readIdentifier(body, pos);

  if (indexIdent === null) {
    return null;
  }

  pos = readKeyword(body, indexIdent.nextPos, "ON");

  if (pos < 0) {
    return null;
  }

  const afterOnly = readKeyword(body, pos, "ONLY");

  if (afterOnly >= 0) {
    pos = afterOnly;
  }

  const firstTableIdent = readIdentifier(body, pos);

  if (firstTableIdent === null) {
    return null;
  }

  let tableSchema: string | null = null;
  let tableName = firstTableIdent.value;
  pos = skipWhitespace(body, firstTableIdent.nextPos);

  if (body[pos] === ".") {
    const secondTableIdent = readIdentifier(body, pos + 1);

    if (secondTableIdent === null) {
      return null;
    }

    tableSchema = firstTableIdent.value;
    tableName = secondTableIdent.value;
    pos = secondTableIdent.nextPos;
  }

  const rest = body.slice(pos).trim();

  if (rest === "") {
    return null;
  }

  return {
    indexName: indexIdent.value,
    rest,
    tableName,
    tableSchema,
    unique,
  };
};

const isDropIndexConcurrently = (statement: string) => {
  const body = stripLeadingCommentsAndTrailingSemicolons(statement);
  let pos = readKeyword(body, 0, "DROP");

  if (pos < 0) {
    return false;
  }

  pos = readKeyword(body, pos, "INDEX");

  if (pos < 0) {
    return false;
  }

  return readKeyword(body, pos, "CONCURRENTLY") >= 0;
};

const quoteIdentifier = (identifier: string) =>
  `"${identifier.replaceAll('"', '""')}"`;

const formatQualifiedName = (schema: string, name: string) =>
  `${quoteIdentifier(schema)}.${quoteIdentifier(name)}`;

const buildChildIndexName = (
  partitionName: string,
  indexName: string,
  suffix = ""
) => {
  const direct = `${partitionName}_${indexName}${suffix}`;

  if (Buffer.byteLength(direct, "utf-8") <= PG_IDENTIFIER_MAX_BYTES) {
    return direct;
  }

  const hash = createHash("sha256")
    .update(`${partitionName}\0${indexName}${suffix}`)
    .digest("hex")
    .slice(0, CHILD_INDEX_HASH_LENGTH);

  const maxPrefixBytes = PG_IDENTIFIER_MAX_BYTES - 1 - hash.length;
  let prefix = `${partitionName}_${indexName}`;

  while (Buffer.byteLength(prefix, "utf-8") > maxPrefixBytes) {
    prefix = prefix.slice(0, -1);
  }

  return `${prefix}_${hash}`;
};

const withClearedLockTimeout = <A, E, R>(
  connection: Connection,
  lockTimeout: string,
  effect: Effect.Effect<A, E, R>
) =>
  // WARNING: clear lock_timeout strictly around CONCURRENTLY DDL so WaitForLockers does not abort behind a >5s query and leave an INVALID index behind, while restoring lock_timeout before non-concurrent DDL.
  Effect.acquireUseRelease(
    connection.execute(
      "select set_config('lock_timeout', '0', false)",
      [],
      undefined
    ),
    () => effect,
    () =>
      connection
        .execute(
          "select set_config('lock_timeout', $1, false)",
          [lockTimeout],
          undefined
        )
        .pipe(Effect.ignore)
  );

const isChildIndexAttachedToOtherParent = (
  connection: Connection,
  partitionSchema: string,
  childIndexName: string,
  parentSchema: string,
  parentIndexName: string
) =>
  Effect.gen(function* checkAttachedParent() {
    const rows = yield* connection.execute(
      `select 1
       from pg_class as c
       join pg_namespace as n on n.oid = c.relnamespace
       join pg_inherits as ii on ii.inhrelid = c.oid
       join pg_class as pidx on pidx.oid = ii.inhparent
       join pg_namespace as pidx_ns on pidx_ns.oid = pidx.relnamespace
       where n.nspname = $1
         and c.relname = $2
         and not (pidx_ns.nspname = $3 and pidx.relname = $4)
       limit 1`,
      [partitionSchema, childIndexName, parentSchema, parentIndexName],
      undefined
    );

    return rows.length > 0;
  });

const resolveChildIndexName = (
  connection: Connection,
  partitionSchema: string,
  partitionName: string,
  parentSchema: string,
  parentIndexName: string
) =>
  Effect.gen(function* pickNonCollidingChildIndexName() {
    for (
      let attempt = 0;
      attempt <= MAX_CHILD_INDEX_NAME_ATTEMPTS;
      attempt += 1
    ) {
      const suffix = attempt === 0 ? "" : `_r${attempt}`;

      const candidate = buildChildIndexName(
        partitionName,
        parentIndexName,
        suffix
      );

      const attachedElsewhere = yield* isChildIndexAttachedToOtherParent(
        connection,
        partitionSchema,
        candidate,
        parentSchema,
        parentIndexName
      );

      if (!attachedElsewhere) {
        return candidate;
      }
    }

    return yield* Effect.die(
      new Error(
        `Could not derive a non-colliding child index name for ${partitionSchema}.${partitionName} and parent index ${parentSchema}.${parentIndexName}`
      )
    );
  });

const dropInvalidNonPartitionedIndex = (
  connection: Connection,
  schemaName: string,
  indexName: string
) =>
  Effect.gen(function* dropInvalidIndexIfPresent() {
    const rows = yield* connection.execute(
      `select i.indisvalid as is_valid, c.relkind::text as relkind
       from pg_index as i
       join pg_class as c on c.oid = i.indexrelid
       join pg_namespace as n on n.oid = c.relnamespace
       where n.nspname = $1
         and c.relname = $2
         and not i.indisvalid`,
      [schemaName, indexName],
      undefined
    );

    const [row] = rows;

    if (row !== undefined && isIndexStatusRow(row) && row.relkind === "i") {
      yield* connection.executeUnprepared(
        `DROP INDEX CONCURRENTLY IF EXISTS ${formatQualifiedName(schemaName, indexName)}`,
        [],
        undefined
      );
    }
  });

const executePartitionedCreateIndexConcurrently = (
  connection: Connection,
  tableOid: string,
  schemaName: string,
  parsed: ParsedCreateIndexConcurrently,
  lockTimeout: string
) =>
  Effect.gen(function* createPartitionedIndexConcurrently() {
    const existingRows = yield* connection.execute(
      `select i.indisvalid as is_valid, c.relkind::text as relkind
       from pg_index as i
       join pg_class as c on c.oid = i.indexrelid
       join pg_namespace as n on n.oid = c.relnamespace
       where n.nspname = $1
         and c.relname = $2`,
      [schemaName, parsed.indexName],
      undefined
    );

    const [existing] = existingRows;

    if (
      existing !== undefined &&
      isIndexStatusRow(existing) &&
      existing.is_valid
    ) {
      return;
    }

    const uniqueSql = parsed.unique ? "UNIQUE " : "";

    if (existing === undefined) {
      yield* connection.executeUnprepared(
        `CREATE ${uniqueSql}INDEX IF NOT EXISTS ${quoteIdentifier(parsed.indexName)} ON ONLY ${formatQualifiedName(schemaName, parsed.tableName)} ${parsed.rest}`,
        [],
        undefined
      );
    }

    const missingPartitionRows = yield* connection.execute(
      `select
         child.relname as partition_name,
         child_ns.nspname as partition_schema
       from pg_inherits as ti
       join pg_class as child on child.oid = ti.inhrelid
       join pg_namespace as child_ns on child_ns.oid = child.relnamespace
       where ti.inhparent = $1::oid
         and not exists (
           select 1
           from pg_inherits as ii
           join pg_index as ci on ci.indexrelid = ii.inhrelid
           join pg_class as pidx on pidx.oid = ii.inhparent
           join pg_namespace as pidx_ns on pidx_ns.oid = pidx.relnamespace
           where pidx_ns.nspname = $2
             and pidx.relname = $3
             and ci.indrelid = child.oid
         )
       order by child.relname asc`,
      [tableOid, schemaName, parsed.indexName],
      undefined
    );

    for (const row of missingPartitionRows) {
      if (!isPartitionRow(row)) {
        continue;
      }

      const childIndexName = yield* resolveChildIndexName(
        connection,
        row.partition_schema,
        row.partition_name,
        schemaName,
        parsed.indexName
      );

      yield* withClearedLockTimeout(
        connection,
        lockTimeout,
        Effect.gen(function* buildChildIndexConcurrently() {
          yield* dropInvalidNonPartitionedIndex(
            connection,
            row.partition_schema,
            childIndexName
          );

          yield* connection.executeUnprepared(
            `CREATE ${uniqueSql}INDEX CONCURRENTLY IF NOT EXISTS ${quoteIdentifier(childIndexName)} ON ${formatQualifiedName(row.partition_schema, row.partition_name)} ${parsed.rest}`,
            [],
            undefined
          );
        })
      );

      yield* connection.executeUnprepared(
        `ALTER INDEX ${formatQualifiedName(schemaName, parsed.indexName)} ATTACH PARTITION ${formatQualifiedName(row.partition_schema, childIndexName)}`,
        [],
        undefined
      );
    }
  });

const executeCreateIndexConcurrently = (
  connection: Connection,
  statement: string,
  parsed: ParsedCreateIndexConcurrently,
  lockTimeout: string
) =>
  Effect.gen(function* runCreateIndexConcurrently() {
    const tableRows = yield* connection.execute(
      `select
         c.oid::text as oid,
         c.relkind::text as relkind,
         n.nspname as schema_name
       from pg_class as c
       join pg_namespace as n on n.oid = c.relnamespace
       where (
           ($1::text is not null and n.nspname = $1)
           or ($1::text is null and pg_table_is_visible(c.oid))
         )
         and c.relname = $2
         and c.relkind in ('r', 'p', 'm')`,
      [parsed.tableSchema, parsed.tableName],
      undefined
    );

    const [tableRow] = tableRows;

    if (tableRow === undefined || !isTableInfoRow(tableRow)) {
      yield* withClearedLockTimeout(
        connection,
        lockTimeout,
        connection.executeUnprepared(statement, [], undefined)
      );

      return;
    }

    if (tableRow.relkind === "p") {
      yield* executePartitionedCreateIndexConcurrently(
        connection,
        tableRow.oid,
        tableRow.schema_name,
        parsed,
        lockTimeout
      );

      return;
    }

    yield* withClearedLockTimeout(
      connection,
      lockTimeout,
      Effect.gen(function* buildNonPartitionedConcurrently() {
        yield* dropInvalidNonPartitionedIndex(
          connection,
          tableRow.schema_name,
          parsed.indexName
        );
        yield* connection.executeUnprepared(statement, [], undefined);
      })
    );
  });

const applyNonTransactionalMigration = (
  connection: Connection,
  migration: MigrationMeta,
  lockTimeout: string
) =>
  Effect.gen(function* runNonTransactionalMigration() {
    for (const statement of migration.sql) {
      if (!hasExecutableSql(statement)) {
        continue;
      }

      const parsed = parseCreateIndexConcurrently(statement);

      if (parsed !== null) {
        yield* executeCreateIndexConcurrently(
          connection,
          statement,
          parsed,
          lockTimeout
        );
        continue;
      }

      if (isDropIndexConcurrently(statement)) {
        yield* withClearedLockTimeout(
          connection,
          lockTimeout,
          connection.executeUnprepared(statement, [], undefined)
        );
        continue;
      }

      yield* connection.executeUnprepared(statement, [], undefined);
    }

    yield* recordAppliedMigration(connection, migration);
  });

const migrateMixedFolder = (
  sqlClient: SqlClient.SqlClient,
  migrations: readonly MigrationMeta[],
  lockTimeout: string
) =>
  Effect.scoped(
    Effect.gen(function* migrateWithReservedConnection() {
      const connection = yield* sqlClient.reserve;

      const resetSessionSettings = Effect.all(
        [
          connection
            .executeUnprepared("reset lock_timeout", [], undefined)
            .pipe(Effect.ignore),
          connection
            .executeUnprepared(
              "reset idle_in_transaction_session_timeout",
              [],
              undefined
            )
            .pipe(Effect.ignore),
          connection
            .executeUnprepared("reset statement_timeout", [], undefined)
            .pipe(Effect.ignore),
        ],
        { discard: true }
      );

      return yield* Effect.gen(function* prepareAndLock() {
        // WARNING: clear statement_timeout and idle_in_transaction_session_timeout before taking the advisory lock, so neither a long migration nor a replica waiting behind one times out.
        yield* connection.executeUnprepared(
          "set statement_timeout = 0",
          [],
          undefined
        );
        yield* connection.executeUnprepared(
          "set idle_in_transaction_session_timeout = 0",
          [],
          undefined
        );

        return yield* withMigrationAdvisoryLock(
          connection,
          Effect.gen(function* applyPendingMigrations() {
            // WARNING: bound lock_timeout after taking the advisory lock, so DDL blocked by live traffic fails fast instead of queueing queries behind it while replicas waiting on the advisory lock still wait for the first to finish.
            yield* connection.execute(
              "select set_config('lock_timeout', $1, false)",
              [lockTimeout],
              undefined
            );

            yield* connection.executeUnprepared(
              'create schema if not exists "drizzle"',
              [],
              undefined
            );
            yield* connection.executeUnprepared(
              `create table if not exists "drizzle"."__drizzle_migrations" (
                id serial primary key,
                hash text not null,
                created_at bigint,
                name text,
                applied_at timestamp with time zone default now()
              )`,
              [],
              undefined
            );

            const appliedRows = yield* connection.execute(
              'select name from "drizzle"."__drizzle_migrations" where name is not null',
              [],
              undefined
            );

            const appliedNames = new Set<string>();

            for (const row of appliedRows) {
              if (isAppliedRow(row)) {
                appliedNames.add(row.name);
              }
            }

            const pending = migrations.filter(
              (migration) =>
                migration.name === undefined ||
                !appliedNames.has(migration.name)
            );

            for (const migration of pending) {
              yield* isNonTransactionalMigration(migration)
                ? applyNonTransactionalMigration(
                    connection,
                    migration,
                    lockTimeout
                  )
                : applyTransactionalMigration(connection, migration);
            }
          })
        );
      }).pipe(Effect.ensuring(resetSessionSettings));
    })
  );

/**
 * Applies every migration in `migrationsFolder` not yet applied behind a
 * Postgres advisory lock. Normal migrations run inside a transaction;
 * migrations with a leading `-- mailquilt:no-transaction` directive run each
 * statement outside a transaction block (for `CREATE/DROP INDEX CONCURRENTLY`)
 * and record their journal row once every statement succeeds.
 */
export const migrateFrom = (
  migrationsFolder: string,
  options?: { readonly lockTimeout?: string }
) =>
  Effect.gen(function* migrateDatabase() {
    const db = yield* Database;
    const sqlClient = yield* SqlClient.SqlClient;
    const lockTimeout = options?.lockTimeout ?? MIGRATION_LOCK_TIMEOUT;
    const migrations = readMigrationFiles({ migrationsFolder });
    const hasNonTransactional = migrations.some(isNonTransactionalMigration);

    if (hasNonTransactional) {
      yield* migrateMixedFolder(sqlClient, migrations, lockTimeout);

      return;
    }

    yield* db.transaction(() =>
      Effect.gen(function* migrateUnderLock() {
        // WARNING: clear statement_timeout and idle_in_transaction_session_timeout before taking the advisory lock, so neither a long migration nor a replica waiting behind one times out.
        yield* db.execute(sql`set local statement_timeout = 0`);
        yield* db.execute(
          sql`set local idle_in_transaction_session_timeout = 0`
        );
        yield* db.execute(
          sql`select pg_advisory_xact_lock(${MIGRATION_ADVISORY_LOCK})`
        );
        // WARNING: bound lock_timeout after taking the advisory lock, so DDL blocked by live traffic fails fast instead of queueing queries behind it while replicas waiting on the advisory lock still wait for the first to commit.
        yield* db.execute(
          sql`select set_config('lock_timeout', ${lockTimeout}, true)`
        );
        yield* migrate(db, { migrationsFolder });
      })
    );
  });

/**
 * Applies every Mailquilt migration not yet applied behind a Postgres advisory
 * lock.
 */
export const migrateDatabase = migrateFrom(MIGRATIONS_FOLDER);
