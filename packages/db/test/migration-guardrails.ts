const NO_TRANSACTION_DIRECTIVE = "-- mailquilt:no-transaction";

export const STATEMENT_BREAKPOINT = "--> statement-breakpoint";

const DOLLAR_TAG_RE = /^\$[A-Za-z0-9_]*\$/u;

const CREATE_FUNCTION_RE = /^\s*CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\b/iu;

const DO_BLOCK_RE = /^\s*DO\b/iu;

const CREATE_TABLE_RE =
  /\bCREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:(?:"[^"]+"|[a-z0-9_]+)\.)?(?:"(?<quoted>[a-z0-9_]+)"|(?<plain>[a-z0-9_]+))/giu;

const CREATE_TABLE_HEAD_RE = /^\s*CREATE\s+(?:UNLOGGED\s+)?TABLE\b/iu;

const CREATE_UNLOGGED_TABLE_RE = /^\s*CREATE\s+UNLOGGED\s+TABLE\b/iu;

const CREATE_TABLE_IF_NOT_EXISTS_RE =
  /^\s*CREATE\s+(?:UNLOGGED\s+)?TABLE\s+IF\s+NOT\s+EXISTS\b/iu;

const PARTITION_BY_RE = /\bPARTITION\s+BY\s+(?:RANGE|LIST|HASH)\b/iu;

const CREATE_INDEX_RE = /\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/iu;

const CREATE_INDEX_CONCURRENTLY_RE =
  /\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY\b/iu;

const CREATE_INDEX_IF_NOT_EXISTS_RE =
  /\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?IF\s+NOT\s+EXISTS\b/iu;

const CREATE_INDEX_DEF_RE =
  /\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?:"(?<idxQuoted>[a-z0-9_]+)"|(?<idxPlain>[a-z0-9_]+))\s+ON\s+(?:ONLY\s+)?(?:(?:"[^"]+"|[a-z0-9_]+)\.)?(?:"(?<tblQuoted>[a-z0-9_]+)"|(?<tblPlain>[a-z0-9_]+))/giu;

const CREATE_INDEX_TABLE_RE =
  /\bON\s+(?:ONLY\s+)?(?:(?:"[^"]+"|[a-z0-9_]+)\.)?(?:"(?<quoted>[a-z0-9_]+)"|(?<plain>[a-z0-9_]+))/iu;

const DROP_INDEX_RE =
  /^\s*DROP\s+INDEX\s+(?<concurrently>CONCURRENTLY\s+)?(?<ifExists>IF\s+EXISTS\s+)?(?<targets>[\s\S]+)$/iu;

const DROP_INDEX_TARGET_RE =
  /^(?:(?:"[^"]+"|[a-z0-9_]+)\.)?(?:"(?<quoted>[a-z0-9_]+)"|(?<plain>[a-z0-9_]+))(?:\s+(?:CASCADE|RESTRICT))?$/iu;

const ALTER_INDEX_RE = /^\s*ALTER\s+INDEX\b/iu;

const ALTER_INDEX_IF_EXISTS_RE = /^\s*ALTER\s+INDEX\s+IF\s+EXISTS\b/iu;

const ALTER_INDEX_RENAME_RE =
  /\bALTER\s+INDEX\s+(?:IF\s+EXISTS\s+)?(?:(?:"[^"]+"|[a-z0-9_]+)\.)?(?:"(?<oldQuoted>[a-z0-9_]+)"|(?<oldPlain>[a-z0-9_]+))\s+RENAME\s+TO\s+(?:"(?<newQuoted>[a-z0-9_]+)"|(?<newPlain>[a-z0-9_]+))/giu;

const ALTER_TABLE_RE =
  /^\s*ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(?:(?:"[^"]+"|[a-z0-9_]+)\.)?(?:"(?<quoted>[a-z0-9_]+)"|(?<plain>[a-z0-9_]+))\s+(?<body>[\s\S]+)$/iu;

const ADD_VALIDATED_CONSTRAINT_RE =
  /^ADD\s+(?:CONSTRAINT\s+(?:"(?<quoted>[^"]+)"|(?<plain>[a-z0-9_]+))\s+)?(?<rest>(?:CHECK|FOREIGN\s+KEY|NOT\s+NULL)\b[\s\S]*)$/iu;

const ADD_UNIQUE_OR_PK_CONSTRAINT_RE =
  /^ADD\s+(?:CONSTRAINT\s+(?:"(?<quoted>[^"]+)"|(?<plain>[a-z0-9_]+))\s+)?(?<kind>UNIQUE|PRIMARY\s+KEY)\b(?<rest>[\s\S]*)$/iu;

const USING_INDEX_RE = /\bUSING\s+INDEX\b/iu;

const ADD_NAMED_CONSTRAINT_RE =
  /^ADD\s+CONSTRAINT\s+(?:"(?<quoted>[^"]+)"|(?<plain>[a-z0-9_]+))\s+/iu;

const DROP_CONSTRAINT_ACTION_RE =
  /^DROP\s+CONSTRAINT\s+(?<ifExists>IF\s+EXISTS\s+)?(?:"(?<quoted>[^"]+)"|(?<plain>[a-z0-9_]+))/iu;

const VALIDATE_CONSTRAINT_ACTION_RE =
  /^VALIDATE\s+CONSTRAINT\s+(?:"(?<quoted>[^"]+)"|(?<plain>[a-z0-9_]+))/iu;

const ADD_COLUMN_ACTION_RE =
  /^ADD\s+(?:COLUMN\s+)?(?<ifNotExists>IF\s+NOT\s+EXISTS\s+)?(?!(?:CONSTRAINT|PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY|EXCLUDE|NOT\s+NULL)\b)/iu;

const INLINE_COLUMN_CONSTRAINT_RE = /\b(?:REFERENCES\b|CHECK\s*\()/iu;

const DROP_COLUMN_ACTION_RE =
  /^DROP\s+(?:COLUMN\s+)?(?<ifExists>IF\s+EXISTS\s+)?(?!(?:CONSTRAINT|DEFAULT)\b)/iu;

const SET_NOT_NULL_ACTION_RE =
  /^ALTER\s+(?:COLUMN\s+)?(?:"(?<quoted>[^"]+)"|(?<plain>[a-z0-9_]+))\s+SET\s+NOT\s+NULL\b/iu;

const ALTER_TYPE_ACTION_RE =
  /^ALTER\s+(?:COLUMN\s+)?(?:"[^"]+"|[a-z0-9_]+)\s+(?:SET\s+DATA\s+)?TYPE\b/iu;

const NOT_NULL_CHECK_EXPR_RE =
  /^CHECK\s*\(\s*\(*\s*(?:"(?<quoted>[^"]+)"|(?<plain>[a-z0-9_]+))\s+IS\s+NOT\s+NULL\s*\)*\s*\)/iu;

const PG18_NOT_NULL_CONSTRAINT_RE =
  /^NOT\s+NULL\s+(?:"(?<quoted>[^"]+)"|(?<plain>[a-z0-9_]+))/iu;

const CONSTRAINT_DEF_RE =
  /\bCONSTRAINT\s+(?:"(?<quoted>[^"]+)"|(?<plain>[a-z0-9_]+))/giu;

const HASHED_FKEY_SUFFIX_RE = /(?:^|_)(?<hash>[A-Za-z0-9]{12})_fkey$/u;

const UPPERCASE_RE = /[A-Z]/u;

const NOT_VALID_RE = /\bNOT\s+VALID\b/iu;

const SET_UNLOGGED_RE = /\bSET\s+UNLOGGED\b/iu;

const INSERT_INTO_RE = /\bINSERT\s+INTO\b/iu;

const SELECT_RE = /\bSELECT\b/iu;

const LIMIT_RE = /\bLIMIT\b/iu;

const CONCURRENTLY_RE = /\bCONCURRENTLY\b/iu;

const VALIDATE_CONSTRAINT_RE = /\bVALIDATE\s+CONSTRAINT\b/iu;

export interface MigrationCatalogContext {
  readonly indexTableByName: ReadonlyMap<string, string>;
  readonly notNullCheckColumnsByConstraint?: ReadonlyMap<string, string>;
  readonly partitionedTables: ReadonlySet<string>;
  readonly validatedNotNullColumns?: ReadonlySet<string>;
}

interface MutableMigrationCatalog {
  readonly indexTableByName: Map<string, string>;
  readonly notNullCheckColumnsByConstraint: Map<string, string>;
  readonly partitionedTables: Set<string>;
  readonly validatedNotNullColumns: Set<string>;
}

const isDrizzleHashedFkey = (constraintName: string) => {
  const hash = HASHED_FKEY_SUFFIX_RE.exec(constraintName)?.groups?.hash;

  return hash !== undefined && UPPERCASE_RE.test(hash);
};

const isInsertSelectStatement = (statement: string) => {
  const insertMatch = INSERT_INTO_RE.exec(statement);

  if (insertMatch === null) {
    return false;
  }

  return SELECT_RE.test(
    statement.slice(insertMatch.index + insertMatch[0].length)
  );
};

const hasNoTransactionDirective = (firstSegment: string) => {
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

const readQuotedToken = (
  sqlText: string,
  start: number,
  quoteChar: "'" | '"'
) => {
  let index = start + 1;

  while (index < sqlText.length) {
    if (sqlText[index] === quoteChar) {
      if (sqlText[index + 1] === quoteChar) {
        index += 2;
        continue;
      }

      return index + 1;
    }

    index += 1;
  }

  return sqlText.length;
};

const readDollarQuotedToken = (
  sqlText: string,
  start: number,
  dollarTag: string
) => {
  const end = sqlText.indexOf(dollarTag, start + dollarTag.length);

  return end === -1 ? sqlText.length : end + dollarTag.length;
};

const readBlockCommentEnd = (sqlText: string, start: number) => {
  const end = sqlText.indexOf("*/", start + 2);

  return end === -1 ? sqlText.length : end + 2;
};

const readLineCommentEnd = (sqlText: string, start: number) => {
  const end = sqlText.indexOf("\n", start + 2);

  return end === -1 ? sqlText.length : end;
};

export const stripSqlComments = (sqlText: string) => {
  let out = "";
  let index = 0;

  while (index < sqlText.length) {
    const ch = sqlText[index] ?? "";

    if (ch === "'" || ch === '"') {
      const next = readQuotedToken(sqlText, index, ch);
      out += sqlText.slice(index, next);
      index = next;
      continue;
    }

    if (ch === "$") {
      const match = DOLLAR_TAG_RE.exec(sqlText.slice(index));

      if (match !== null) {
        const [dollarTag] = match;
        const next = readDollarQuotedToken(sqlText, index, dollarTag);
        out += sqlText.slice(index, next);
        index = next;
        continue;
      }
    }

    if (ch === "-" && sqlText[index + 1] === "-") {
      index = readLineCommentEnd(sqlText, index);
      continue;
    }

    if (ch === "/" && sqlText[index + 1] === "*") {
      index = readBlockCommentEnd(sqlText, index);
      out += " ";
      continue;
    }

    out += ch;
    index += 1;
  }

  return out;
};

const extractIdentifier = (
  groups: Record<string, string | undefined> | undefined,
  quotedKey = "quoted",
  plainKey = "plain"
) => (groups?.[quotedKey] ?? groups?.[plainKey] ?? "").trim();

const extractLowerIdentifier = (
  groups: Record<string, string | undefined> | undefined,
  quotedKey = "quoted",
  plainKey = "plain"
) => extractIdentifier(groups, quotedKey, plainKey).toLowerCase();

export const splitTopLevel = (sqlText: string, delimiter: ";" | ",") => {
  const parts: string[] = [];
  let partStart = 0;
  let parenDepth = 0;
  let index = 0;

  while (index < sqlText.length) {
    const ch = sqlText[index] ?? "";

    if (ch === "'" || ch === '"') {
      index = readQuotedToken(sqlText, index, ch);
      continue;
    }

    if (ch === "$") {
      const match = DOLLAR_TAG_RE.exec(sqlText.slice(index));

      if (match !== null) {
        const [dollarTag] = match;
        index = readDollarQuotedToken(sqlText, index, dollarTag);
        continue;
      }
    }

    if (ch === "(") {
      parenDepth += 1;
    } else if (ch === ")" && parenDepth > 0) {
      parenDepth -= 1;
    } else if (ch === delimiter && parenDepth === 0) {
      const piece = sqlText.slice(partStart, index).trim();

      if (piece !== "") {
        parts.push(piece);
      }

      partStart = index + 1;
    }

    index += 1;
  }

  const tail = sqlText.slice(partStart).trim();

  if (tail !== "") {
    parts.push(tail);
  }

  return parts;
};

const extractNotNullCheckColumn = (constraintBody: string) => {
  const checkMatch = NOT_NULL_CHECK_EXPR_RE.exec(constraintBody);

  if (checkMatch !== null) {
    return extractLowerIdentifier(checkMatch.groups);
  }

  const pg18Match = PG18_NOT_NULL_CONSTRAINT_RE.exec(constraintBody);

  if (pg18Match !== null) {
    return extractLowerIdentifier(pg18Match.groups);
  }

  return "";
};

const recordAlterTableCatalog = (
  tableName: string,
  body: string,
  catalog: MutableMigrationCatalog
) => {
  for (const action of splitTopLevel(body, ",")) {
    const addMatch = ADD_VALIDATED_CONSTRAINT_RE.exec(action);

    if (addMatch !== null) {
      const constraintName = extractLowerIdentifier(addMatch.groups);
      const rest = addMatch.groups?.rest ?? "";
      const colName = extractNotNullCheckColumn(rest);

      if (colName !== "") {
        if (constraintName !== "") {
          catalog.notNullCheckColumnsByConstraint.set(
            `${tableName}.${constraintName}`,
            colName
          );
        }

        if (!NOT_VALID_RE.test(rest)) {
          catalog.validatedNotNullColumns.add(`${tableName}.${colName}`);
        }
      }
    }

    const validateMatch = VALIDATE_CONSTRAINT_ACTION_RE.exec(action);

    if (validateMatch !== null) {
      const constraintName = extractLowerIdentifier(validateMatch.groups);

      const colName = catalog.notNullCheckColumnsByConstraint.get(
        `${tableName}.${constraintName}`
      );

      if (colName !== undefined) {
        catalog.validatedNotNullColumns.add(`${tableName}.${colName}`);
      }
    }
  }
};

export const createMutableCatalog = (context?: MigrationCatalogContext) => ({
  indexTableByName: new Map(context?.indexTableByName),
  notNullCheckColumnsByConstraint: new Map(
    context?.notNullCheckColumnsByConstraint
  ),
  partitionedTables: new Set(context?.partitionedTables),
  validatedNotNullColumns: new Set(context?.validatedNotNullColumns),
});

export const recordStatementCatalog = (
  statement: string,
  catalog: MutableMigrationCatalog
) => {
  if (CREATE_FUNCTION_RE.test(statement)) {
    return;
  }

  if (PARTITION_BY_RE.test(statement)) {
    for (const match of statement.matchAll(CREATE_TABLE_RE)) {
      const tableName = extractLowerIdentifier(match.groups);

      if (tableName !== "") {
        catalog.partitionedTables.add(tableName);
      }
    }
  }

  for (const match of statement.matchAll(CREATE_INDEX_DEF_RE)) {
    const indexName = extractLowerIdentifier(
      match.groups,
      "idxQuoted",
      "idxPlain"
    );

    const tableName = extractLowerIdentifier(
      match.groups,
      "tblQuoted",
      "tblPlain"
    );

    if (indexName !== "" && tableName !== "") {
      catalog.indexTableByName.set(indexName, tableName);
    }
  }

  for (const match of statement.matchAll(ALTER_INDEX_RENAME_RE)) {
    const oldName = extractLowerIdentifier(
      match.groups,
      "oldQuoted",
      "oldPlain"
    );

    const newName = extractLowerIdentifier(
      match.groups,
      "newQuoted",
      "newPlain"
    );

    const ownerTable = catalog.indexTableByName.get(oldName);

    if (ownerTable !== undefined && newName !== "") {
      catalog.indexTableByName.set(newName, ownerTable);
    }
  }

  const alterTableMatch = ALTER_TABLE_RE.exec(statement);

  if (alterTableMatch !== null) {
    recordAlterTableCatalog(
      extractLowerIdentifier(alterTableMatch.groups),
      alterTableMatch.groups?.body ?? "",
      catalog
    );
  }
};

const collectExistingTableActionViolations = (
  migrationName: string,
  tableName: string,
  action: string,
  validatedNotNullColumns: ReadonlySet<string>
) => {
  const violations: string[] = [];
  const addValidatedMatch = ADD_VALIDATED_CONSTRAINT_RE.exec(action);

  if (
    addValidatedMatch !== null &&
    !NOT_VALID_RE.test(addValidatedMatch.groups?.rest ?? "")
  ) {
    const constraintName =
      extractIdentifier(addValidatedMatch.groups) || "<unnamed>";

    violations.push(
      `${migrationName}: ADD CONSTRAINT "${constraintName}" on existing table "${tableName}" requires NOT VALID`
    );
  }

  const addUniqueMatch = ADD_UNIQUE_OR_PK_CONSTRAINT_RE.exec(action);

  if (
    addUniqueMatch !== null &&
    !USING_INDEX_RE.test(addUniqueMatch.groups?.rest ?? "")
  ) {
    const constraintName =
      extractIdentifier(addUniqueMatch.groups) || "<unnamed>";

    violations.push(
      `${migrationName}: ADD CONSTRAINT "${constraintName}" (${addUniqueMatch.groups?.kind ?? "UNIQUE"}) on existing table "${tableName}" requires USING INDEX (build the unique index CONCURRENTLY first)`
    );
  }

  if (
    ADD_COLUMN_ACTION_RE.test(action) &&
    INLINE_COLUMN_CONSTRAINT_RE.test(action)
  ) {
    violations.push(
      `${migrationName}: ADD COLUMN on existing table "${tableName}" must not include inline CHECK or REFERENCES (use separate ADD CONSTRAINT ... NOT VALID + VALIDATE CONSTRAINT)`
    );
  }

  const setNotNullMatch = SET_NOT_NULL_ACTION_RE.exec(action);

  if (setNotNullMatch !== null) {
    const colName = extractLowerIdentifier(setNotNullMatch.groups);

    if (!validatedNotNullColumns.has(`${tableName}.${colName}`)) {
      violations.push(
        `${migrationName}: ALTER COLUMN "${colName}" SET NOT NULL on existing table "${tableName}" requires a prior validated CHECK ("${colName}" IS NOT NULL) constraint`
      );
    }
  }

  if (ALTER_TYPE_ACTION_RE.test(action)) {
    violations.push(
      `${migrationName}: forbids ALTER COLUMN ... TYPE on existing table "${tableName}" (use expand/contract instead)`
    );
  }

  return violations;
};

const collectNoTransactionActionViolations = (
  migrationName: string,
  tableName: string,
  action: string
) => {
  const violations: string[] = [];
  const addColumnMatch = ADD_COLUMN_ACTION_RE.exec(action);

  if (
    addColumnMatch !== null &&
    addColumnMatch.groups?.ifNotExists === undefined
  ) {
    violations.push(
      `${migrationName}: ADD COLUMN on "${tableName}" inside ${NO_TRANSACTION_DIRECTIVE} requires IF NOT EXISTS`
    );
  }

  const dropColumnMatch = DROP_COLUMN_ACTION_RE.exec(action);

  if (
    dropColumnMatch !== null &&
    dropColumnMatch.groups?.ifExists === undefined
  ) {
    violations.push(
      `${migrationName}: DROP COLUMN on "${tableName}" inside ${NO_TRANSACTION_DIRECTIVE} requires IF EXISTS`
    );
  }

  const addValidatedMatch = ADD_VALIDATED_CONSTRAINT_RE.exec(action);

  if (
    addValidatedMatch !== null &&
    extractIdentifier(addValidatedMatch.groups) === ""
  ) {
    violations.push(
      `${migrationName}: unnamed ADD constraint on "${tableName}" inside ${NO_TRANSACTION_DIRECTIVE} is not idempotent on retry`
    );
  }

  return violations;
};

const collectAlterTableStrictViolations = (
  migrationName: string,
  tableName: string,
  body: string,
  createdTables: ReadonlySet<string>,
  validatedNotNullColumns: ReadonlySet<string>,
  noTransaction: boolean
) => {
  const violations: string[] = [];
  const actions = splitTopLevel(body, ",");
  const isExistingTable = !createdTables.has(tableName);
  const droppedConstraints = new Set<string>();

  for (const action of actions) {
    const dropConstraintMatch = DROP_CONSTRAINT_ACTION_RE.exec(action);

    if (dropConstraintMatch !== null) {
      const constraintName = extractLowerIdentifier(dropConstraintMatch.groups);

      if (dropConstraintMatch.groups?.ifExists !== undefined) {
        droppedConstraints.add(constraintName);
      } else if (noTransaction) {
        violations.push(
          `${migrationName}: DROP CONSTRAINT "${constraintName}" inside ${NO_TRANSACTION_DIRECTIVE} requires IF EXISTS`
        );
      }
    }

    const addNamedMatch = ADD_NAMED_CONSTRAINT_RE.exec(action);

    if (addNamedMatch !== null) {
      const constraintName = extractIdentifier(addNamedMatch.groups);

      if (isDrizzleHashedFkey(constraintName)) {
        violations.push(
          `${migrationName}: forbids Drizzle-hashed foreign key name "${constraintName}" (specify explicit foreignKey({ name: "..." }) in schema.ts)`
        );
      }

      if (
        noTransaction &&
        !droppedConstraints.has(constraintName.toLowerCase())
      ) {
        violations.push(
          `${migrationName}: ADD CONSTRAINT "${constraintName}" inside ${NO_TRANSACTION_DIRECTIVE} requires preceding DROP CONSTRAINT IF EXISTS "${constraintName}" in the same ALTER TABLE`
        );
      }
    }

    if (isExistingTable) {
      violations.push(
        ...collectExistingTableActionViolations(
          migrationName,
          tableName,
          action,
          validatedNotNullColumns
        )
      );
    }

    if (noTransaction) {
      violations.push(
        ...collectNoTransactionActionViolations(
          migrationName,
          tableName,
          action
        )
      );
    }
  }

  return violations;
};

const collectCreateTableStrictViolations = (
  migrationName: string,
  statement: string,
  noTransaction: boolean
) => {
  const violations: string[] = [];

  if (CREATE_UNLOGGED_TABLE_RE.test(statement)) {
    violations.push(`${migrationName}: forbids CREATE UNLOGGED TABLE`);
  }

  if (noTransaction && !CREATE_TABLE_IF_NOT_EXISTS_RE.test(statement)) {
    violations.push(
      `${migrationName}: CREATE TABLE inside ${NO_TRANSACTION_DIRECTIVE} requires IF NOT EXISTS`
    );
  }

  for (const match of statement.matchAll(CONSTRAINT_DEF_RE)) {
    const constraintName = extractIdentifier(match.groups);

    if (isDrizzleHashedFkey(constraintName)) {
      violations.push(
        `${migrationName}: forbids Drizzle-hashed foreign key name "${constraintName}" (specify explicit foreignKey({ name: "..." }) in schema.ts)`
      );
    }
  }

  return violations;
};

const collectDropIndexStrictViolations = (
  migrationName: string,
  dropIndexMatch: RegExpExecArray,
  createdTables: ReadonlySet<string>,
  catalog: MigrationCatalogContext,
  noTransaction: boolean
) => {
  const violations: string[] = [];
  const isConcurrent = dropIndexMatch.groups?.concurrently !== undefined;
  const hasIfExists = dropIndexMatch.groups?.ifExists !== undefined;

  if (noTransaction && !hasIfExists) {
    violations.push(
      `${migrationName}: DROP INDEX inside ${NO_TRANSACTION_DIRECTIVE} requires IF EXISTS`
    );
  }

  if (isConcurrent) {
    return violations;
  }

  for (const target of splitTopLevel(
    dropIndexMatch.groups?.targets ?? "",
    ","
  )) {
    const indexName = extractLowerIdentifier(
      DROP_INDEX_TARGET_RE.exec(target)?.groups
    );

    const ownerTable = catalog.indexTableByName.get(indexName);

    const exempt =
      ownerTable !== undefined &&
      (createdTables.has(ownerTable) ||
        catalog.partitionedTables.has(ownerTable));

    if (!exempt) {
      const tableNote =
        ownerTable === undefined ? "" : ` on table "${ownerTable}"`;

      violations.push(
        `${migrationName}: forbids non-concurrent DROP INDEX "${indexName}"${tableNote}`
      );
    }
  }

  return violations;
};

const collectStrictStatementViolations = (
  migrationName: string,
  statement: string,
  createdTables: ReadonlySet<string>,
  catalog: MutableMigrationCatalog,
  noTransaction: boolean
) => {
  const violations: string[] = [];

  if (CREATE_FUNCTION_RE.test(statement) || DO_BLOCK_RE.test(statement)) {
    return violations;
  }

  if (CREATE_TABLE_HEAD_RE.test(statement)) {
    violations.push(
      ...collectCreateTableStrictViolations(
        migrationName,
        statement,
        noTransaction
      )
    );
  }

  if (
    noTransaction &&
    CREATE_INDEX_RE.test(statement) &&
    !CREATE_INDEX_IF_NOT_EXISTS_RE.test(statement)
  ) {
    violations.push(
      `${migrationName}: CREATE INDEX inside ${NO_TRANSACTION_DIRECTIVE} requires IF NOT EXISTS`
    );
  }

  const dropIndexMatch = DROP_INDEX_RE.exec(statement);

  if (dropIndexMatch !== null) {
    violations.push(
      ...collectDropIndexStrictViolations(
        migrationName,
        dropIndexMatch,
        createdTables,
        catalog,
        noTransaction
      )
    );
  }

  if (
    noTransaction &&
    ALTER_INDEX_RE.test(statement) &&
    !ALTER_INDEX_IF_EXISTS_RE.test(statement)
  ) {
    violations.push(
      `${migrationName}: ALTER INDEX inside ${NO_TRANSACTION_DIRECTIVE} requires IF EXISTS`
    );
  }

  const alterTableMatch = ALTER_TABLE_RE.exec(statement);

  if (alterTableMatch !== null) {
    const tableName = extractLowerIdentifier(alterTableMatch.groups);
    const body = alterTableMatch.groups?.body ?? "";

    violations.push(
      ...collectAlterTableStrictViolations(
        migrationName,
        tableName,
        body,
        createdTables,
        catalog.validatedNotNullColumns,
        noTransaction
      )
    );
  }

  return violations;
};

const collectBaseStatementViolations = (
  migrationName: string,
  statement: string,
  createdTables: Set<string>
) => {
  const violations: string[] = [];

  if (CREATE_FUNCTION_RE.test(statement)) {
    return violations;
  }

  for (const match of statement.matchAll(CREATE_TABLE_RE)) {
    const tableName = extractLowerIdentifier(match.groups);

    if (tableName !== "") {
      createdTables.add(tableName);
    }
  }

  if (SET_UNLOGGED_RE.test(statement)) {
    violations.push(`${migrationName}: forbids SET UNLOGGED`);
  }

  if (isInsertSelectStatement(statement) && !LIMIT_RE.test(statement)) {
    violations.push(`${migrationName}: forbids unbounded INSERT ... SELECT`);
  }

  if (
    CREATE_INDEX_RE.test(statement) &&
    !CREATE_INDEX_CONCURRENTLY_RE.test(statement)
  ) {
    const tableName = extractLowerIdentifier(
      CREATE_INDEX_TABLE_RE.exec(statement)?.groups
    );

    if (!createdTables.has(tableName)) {
      violations.push(
        `${migrationName}: forbids non-concurrent CREATE INDEX on existing table "${tableName}"`
      );
    }
  }

  return violations;
};

const collectSegmentDirectiveFlags = (statement: string) => {
  if (CREATE_FUNCTION_RE.test(statement)) {
    return { usesConcurrently: false, usesValidateConstraint: false };
  }

  return {
    usesConcurrently: CONCURRENTLY_RE.test(statement),
    usesValidateConstraint: VALIDATE_CONSTRAINT_RE.test(statement),
  };
};

export const collectZeroDowntimeViolations = (
  migrationName: string,
  rawSql: string,
  options?: {
    readonly context?: MigrationCatalogContext;
    readonly strict?: boolean;
  }
) => {
  const violations: string[] = [];
  const strict = options?.strict ?? false;
  const catalog = createMutableCatalog(options?.context);
  const segments = rawSql.split(STATEMENT_BREAKPOINT);
  const noTransaction = hasNoTransactionDirective(segments[0] ?? "");
  const createdTables = new Set<string>();
  let usesConcurrently = false;
  let usesValidateConstraint = false;

  for (const segment of segments) {
    const statements = splitTopLevel(stripSqlComments(segment), ";");

    if (strict && noTransaction && statements.length > 1) {
      violations.push(
        `${migrationName}: each statement inside ${NO_TRANSACTION_DIRECTIVE} must be separated by ${STATEMENT_BREAKPOINT}`
      );
    }

    for (const statement of statements) {
      const flags = collectSegmentDirectiveFlags(statement);

      usesConcurrently ||= flags.usesConcurrently;
      usesValidateConstraint ||= flags.usesValidateConstraint;

      violations.push(
        ...collectBaseStatementViolations(
          migrationName,
          statement,
          createdTables
        )
      );

      if (strict) {
        violations.push(
          ...collectStrictStatementViolations(
            migrationName,
            statement,
            createdTables,
            catalog,
            noTransaction
          )
        );
      }

      recordStatementCatalog(statement, catalog);
    }
  }

  if (usesConcurrently && !noTransaction) {
    violations.push(
      `${migrationName}: CONCURRENTLY requires leading ${NO_TRANSACTION_DIRECTIVE}`
    );
  }

  if (usesValidateConstraint && !noTransaction) {
    violations.push(
      `${migrationName}: VALIDATE CONSTRAINT requires leading ${NO_TRANSACTION_DIRECTIVE}`
    );
  }

  return violations;
};
