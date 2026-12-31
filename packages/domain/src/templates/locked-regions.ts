import { Schema } from "effect";

import { isJsonRecord } from "../shared/no-nul-characters.ts";
import type { TemplateDocumentValue } from "./template-document.ts";

interface ContentLockConfig {
  readonly content?: boolean | undefined;
  readonly design?: boolean | undefined;
}

interface EffectiveContentLock {
  readonly content: boolean;
  readonly design: boolean;
}

/** Block prop keys representing editable content (mirrors `@mailquilt/core/internal`'s `CONTENT_PROP_KEYS`). */
export const LOCK_CONTENT_PROP_KEYS: ReadonlySet<string> = new Set([
  "alt",
  "content",
  "data",
  "decorative",
  "href",
  "html",
  "label",
  "links",
  "playThumbnail",
  "rows",
  "src",
  "thumbnail",
  "url",
]);

const LOCK_IMMUTABLE_BLOCK_PROP_KEYS: ReadonlySet<string> = new Set([
  "condition",
  "customType",
  "showOn",
]);

const LOCK_ROW_CONTROL_PROP_KEYS: ReadonlySet<string> = new Set([
  "condition",
  "loop",
  "showOn",
]);

type PropsMap = TemplateDocumentValue;

type PropValue = TemplateDocumentValue[string];

type VisualDocumentInput =
  | TemplateDocumentValue
  | { readonly rows: readonly { readonly id: string }[] };

interface RawBlock {
  readonly id: string;
  readonly props: PropsMap;
  readonly type: string;
}

interface RawColumn {
  readonly blocks: readonly RawBlock[];
  readonly id: string;
  readonly props: PropsMap;
  readonly width: number;
}

interface RawRow {
  readonly columns: readonly RawColumn[];
  readonly id: string;
  readonly props: PropsMap;
}

const isJsonString = Schema.is(Schema.String);
const isJsonNumber = Schema.is(Schema.Number);

const clonePropValue = (value: PropValue) => {
  let result: PropValue = value;

  if (Array.isArray(value)) {
    const items: PropValue[] = [];

    for (const item of value) {
      items.push(clonePropValue(item));
    }

    result = items;
  } else if (isJsonRecord(value)) {
    const entries: (readonly [string, PropValue])[] = [];

    for (const [key, entry] of Object.entries(value)) {
      entries.push([key, clonePropValue(entry)]);
    }

    result = Object.fromEntries(entries);
  }

  return result;
};

const clonePropsMap = (props: PropsMap) => {
  const entries: (readonly [string, PropValue])[] = [];

  for (const [key, entry] of Object.entries(props)) {
    entries.push([key, clonePropValue(entry)]);
  }

  return Object.fromEntries(entries) satisfies PropsMap;
};

const cloneBlock = (block: RawBlock) =>
  ({
    id: block.id,
    props: clonePropsMap(block.props),
    type: block.type,
  }) satisfies RawBlock;

const cloneColumn = (column: RawColumn) =>
  ({
    blocks: column.blocks.map(cloneBlock),
    id: column.id,
    props: clonePropsMap(column.props),
    width: column.width,
  }) satisfies RawColumn;

const cloneRow = (row: RawRow) =>
  ({
    columns: row.columns.map(cloneColumn),
    id: row.id,
    props: clonePropsMap(row.props),
  }) satisfies RawRow;

const asRecord = (value: PropValue) => (isJsonRecord(value) ? value : null);

const readLockConfig = (props: PropsMap | null) => {
  if (props === null) {
    return null;
  }

  const raw = asRecord(props.lock);

  if (raw === null) {
    return null;
  }

  return {
    content: raw.content === true,
    design: raw.design === true,
  } satisfies ContentLockConfig;
};

const normalizeLockConfig = (lock?: ContentLockConfig | null) =>
  ({
    content: lock?.content === true,
    design: lock?.design === true,
  }) satisfies EffectiveContentLock;

/** Merges a parent Row's lock with an optional Block's own lock (matches `@mailquilt/core`'s `effectiveLock`). */
export const effectiveLockConfig = (
  rowLock?: ContentLockConfig | null,
  blockLock?: ContentLockConfig | null
) =>
  ({
    content: Boolean(rowLock?.content || blockLock?.content),
    design: Boolean(rowLock?.design || blockLock?.design),
  }) satisfies EffectiveContentLock;

const isLocked = (lock: EffectiveContentLock) => lock.content || lock.design;

const locksEqual = (left: EffectiveContentLock, right: EffectiveContentLock) =>
  left.content === right.content && left.design === right.design;

const parseBlock = (value: PropValue) => {
  const rec = asRecord(value);

  if (rec === null || !isJsonString(rec.id) || !isJsonString(rec.type)) {
    return null;
  }

  return {
    id: rec.id,
    props: asRecord(rec.props) ?? {},
    type: rec.type,
  } satisfies RawBlock;
};

const parseColumn = (value: PropValue) => {
  const rec = asRecord(value);

  if (
    rec === null ||
    !isJsonString(rec.id) ||
    !isJsonNumber(rec.width) ||
    !Array.isArray(rec.blocks)
  ) {
    return null;
  }

  const blocks: RawBlock[] = [];

  for (const item of rec.blocks) {
    const parsed = parseBlock(item);

    if (parsed !== null) {
      blocks.push(parsed);
    }
  }

  return {
    blocks,
    id: rec.id,
    props: asRecord(rec.props) ?? {},
    width: rec.width,
  } satisfies RawColumn;
};

const parseRow = (value: PropValue) => {
  const rec = asRecord(value);

  if (rec === null || !isJsonString(rec.id) || !Array.isArray(rec.columns)) {
    return null;
  }

  const columns: RawColumn[] = [];

  for (const item of rec.columns) {
    const parsed = parseColumn(item);

    if (parsed !== null) {
      columns.push(parsed);
    }
  }

  return {
    columns,
    id: rec.id,
    props: asRecord(rec.props) ?? {},
  } satisfies RawRow;
};

const extractRows = (document: VisualDocumentInput | null | undefined) => {
  const rows: RawRow[] = [];

  if (!isJsonRecord(document) || !Array.isArray(document.rows)) {
    return rows;
  }

  for (const item of document.rows) {
    const parsed = parseRow(item);

    if (parsed !== null) {
      rows.push(parsed);
    }
  }

  return rows;
};

const deepEqualValues = (left: PropValue, right: PropValue) => {
  const stack: (readonly [PropValue, PropValue])[] = [[left, right]];

  while (stack.length > 0) {
    const pair = stack.pop();

    if (pair === undefined) {
      continue;
    }

    const [a, b] = pair;

    if (Object.is(a, b)) {
      continue;
    }

    if (Array.isArray(a) || Array.isArray(b)) {
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
        return false;
      }

      for (let index = 0; index < a.length; index += 1) {
        stack.push([a[index], b[index]]);
      }

      continue;
    }

    if (!isJsonRecord(a) || !isJsonRecord(b)) {
      return false;
    }

    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);

    for (const key of keys) {
      stack.push([a[key], b[key]]);
    }
  }

  return true;
};

const lockModeLabel = (lock: EffectiveContentLock) => {
  if (lock.content && lock.design) {
    return "All";
  }

  if (lock.design) {
    return "Design";
  }

  return "Content";
};

const rowHasBlockLock = (row: RawRow) => {
  for (const column of row.columns) {
    for (const block of column.blocks) {
      if (isLocked(normalizeLockConfig(readLockConfig(block.props)))) {
        return true;
      }
    }
  }

  return false;
};

const rowHasAnyLock = (row: RawRow) =>
  isLocked(normalizeLockConfig(readLockConfig(row.props))) ||
  rowHasBlockLock(row);

const formatLockedRowLabel = (
  row: { readonly props?: PropsMap | undefined },
  rowIndex: number
) => {
  const syncedName =
    row.props !== undefined && isJsonString(row.props.syncedRowName)
      ? row.props.syncedRowName.trim()
      : "";

  return syncedName === ""
    ? `Row ${rowIndex + 1}`
    : `Row ${rowIndex + 1} (${syncedName})`;
};

/** Counts how many rows in a visual `BlocksDocument` carry a row-level or block-level lock. */
export const countLockedRegions = (
  document: VisualDocumentInput | null | undefined
) => {
  let count = 0;

  for (const row of extractRows(document)) {
    if (rowHasAnyLock(row)) {
      count += 1;
    }
  }

  return count;
};

/** Lists human-readable summaries of locked rows (e.g. `Row 1 (All)`). */
export const describeLockedRows = (
  document: VisualDocumentInput | null | undefined
) => {
  const summaries: string[] = [];

  for (const [rowIndex, row] of extractRows(document).entries()) {
    const rowLock = normalizeLockConfig(readLockConfig(row.props));

    if (isLocked(rowLock)) {
      const label = formatLockedRowLabel(row, rowIndex);
      summaries.push(`${label} (${lockModeLabel(rowLock)})`);
      continue;
    }

    if (rowHasBlockLock(row)) {
      const label = formatLockedRowLabel(row, rowIndex);
      summaries.push(`${label} (Locked blocks)`);
    }
  }

  return summaries;
};

const compareBlockPropsAgainstLock = (
  storedBlock: RawBlock,
  incomingBlock: RawBlock,
  effective: EffectiveContentLock
) => {
  if (storedBlock.type !== incomingBlock.type) {
    return false;
  }

  const keys = new Set([
    ...Object.keys(storedBlock.props),
    ...Object.keys(incomingBlock.props),
  ]);

  for (const key of keys) {
    if (key === "lock") {
      continue;
    }

    if (deepEqualValues(storedBlock.props[key], incomingBlock.props[key])) {
      continue;
    }

    if (LOCK_IMMUTABLE_BLOCK_PROP_KEYS.has(key) && isLocked(effective)) {
      return false;
    }

    const isContentKey = LOCK_CONTENT_PROP_KEYS.has(key);

    if (isContentKey && effective.content) {
      return false;
    }

    if (!isContentKey && effective.design) {
      return false;
    }
  }

  return true;
};

const compareRowPropsUnchanged = (
  storedProps: PropsMap,
  incomingProps: PropsMap
) => {
  const keys = new Set([
    ...Object.keys(storedProps),
    ...Object.keys(incomingProps),
  ]);

  for (const key of keys) {
    if (key === "lock") {
      continue;
    }

    if (!deepEqualValues(storedProps[key], incomingProps[key])) {
      return false;
    }
  }

  return true;
};

const checkRelativeOrderPreserved = (
  storedIds: readonly string[],
  incomingIds: readonly string[],
  lockedIds: ReadonlySet<string>
) => {
  const incomingIndexById = new Map<string, number>();

  for (const [index, id] of incomingIds.entries()) {
    incomingIndexById.set(id, index);
  }

  const surviving: readonly {
    readonly id: string;
    readonly incomingIndex: number;
  }[] = storedIds.flatMap((id) => {
    const incomingIndex = incomingIndexById.get(id);

    return incomingIndex === undefined ? [] : [{ id, incomingIndex }];
  });

  const violated = new Set<string>();

  for (let i = 0; i < surviving.length; i += 1) {
    const left = surviving[i];

    if (left === undefined) {
      continue;
    }

    for (let j = i + 1; j < surviving.length; j += 1) {
      const right = surviving[j];

      if (right === undefined) {
        continue;
      }

      if (left.incomingIndex > right.incomingIndex) {
        if (lockedIds.has(left.id)) {
          violated.add(left.id);
        }

        if (lockedIds.has(right.id)) {
          violated.add(right.id);
        }
      }
    }
  }

  return violated;
};

const validateLockedRowColumns = (
  storedRow: RawRow,
  incomingRow: RawRow,
  rowLock: EffectiveContentLock
) => {
  if (storedRow.columns.length !== incomingRow.columns.length) {
    return false;
  }

  for (const [colIndex, storedCol] of storedRow.columns.entries()) {
    const incomingCol = incomingRow.columns[colIndex];

    if (
      incomingCol === undefined ||
      incomingCol.id !== storedCol.id ||
      incomingCol.width !== storedCol.width ||
      !deepEqualValues(storedCol.props, incomingCol.props) ||
      storedCol.blocks.length !== incomingCol.blocks.length
    ) {
      return false;
    }

    for (const [blockIndex, storedBlock] of storedCol.blocks.entries()) {
      const incomingBlock = incomingCol.blocks[blockIndex];

      if (incomingBlock === undefined || incomingBlock.id !== storedBlock.id) {
        return false;
      }

      const storedBlockLock = normalizeLockConfig(
        readLockConfig(storedBlock.props)
      );

      const incomingBlockLock = normalizeLockConfig(
        readLockConfig(incomingBlock.props)
      );

      if (!locksEqual(storedBlockLock, incomingBlockLock)) {
        return false;
      }

      const effective = effectiveLockConfig(rowLock, storedBlockLock);

      if (
        !compareBlockPropsAgainstLock(storedBlock, incomingBlock, effective)
      ) {
        return false;
      }
    }
  }

  return true;
};

const compareRowControlPropsUnchanged = (
  storedProps: PropsMap,
  incomingProps: PropsMap
) => {
  for (const key of LOCK_ROW_CONTROL_PROP_KEYS) {
    if (!deepEqualValues(storedProps[key], incomingProps[key])) {
      return false;
    }
  }

  return true;
};

const validateUnlockedRowColumn = (
  storedCol: RawColumn,
  incomingCol: RawColumn | undefined,
  storedBlockLocksById: Map<string, EffectiveContentLock>
) => {
  const lockedBlockIds = new Set<string>();
  const incomingBlocksById = new Map<string, RawBlock>();

  if (incomingCol !== undefined) {
    for (const block of incomingCol.blocks) {
      incomingBlocksById.set(block.id, block);
    }
  }

  for (const storedBlock of storedCol.blocks) {
    const blockLock = normalizeLockConfig(readLockConfig(storedBlock.props));
    storedBlockLocksById.set(storedBlock.id, blockLock);

    if (!isLocked(blockLock)) {
      continue;
    }

    lockedBlockIds.add(storedBlock.id);

    const incomingBlock = incomingBlocksById.get(storedBlock.id);

    if (incomingBlock === undefined) {
      return { hasLockedBlocks: true, ok: false } as const;
    }

    const incomingBlockLock = normalizeLockConfig(
      readLockConfig(incomingBlock.props)
    );

    if (
      !locksEqual(blockLock, incomingBlockLock) ||
      !compareBlockPropsAgainstLock(storedBlock, incomingBlock, blockLock)
    ) {
      return { hasLockedBlocks: true, ok: false } as const;
    }
  }

  if (lockedBlockIds.size === 0) {
    return { hasLockedBlocks: false, ok: true } as const;
  }

  if (
    incomingCol === undefined ||
    incomingCol.width !== storedCol.width ||
    !deepEqualValues(storedCol.props, incomingCol.props)
  ) {
    return { hasLockedBlocks: true, ok: false } as const;
  }

  const orderViolations = checkRelativeOrderPreserved(
    storedCol.blocks.map((block) => block.id),
    incomingCol.blocks.map((block) => block.id),
    lockedBlockIds
  );

  return {
    hasLockedBlocks: true,
    ok: orderViolations.size === 0,
  } as const;
};

const validateNoIncomingBlockLockEscalation = (
  incomingRow: RawRow,
  storedBlockLocksById: ReadonlyMap<string, EffectiveContentLock>
) => {
  for (const incomingCol of incomingRow.columns) {
    for (const incomingBlock of incomingCol.blocks) {
      const incomingBlockLock = normalizeLockConfig(
        readLockConfig(incomingBlock.props)
      );

      const storedBlockLock = storedBlockLocksById.get(incomingBlock.id) ?? {
        content: false,
        design: false,
      };

      if (!locksEqual(storedBlockLock, incomingBlockLock)) {
        return false;
      }
    }
  }

  return true;
};

const validateUnlockedRowBlockLocks = (
  storedRow: RawRow,
  incomingRow: RawRow
) => {
  if (
    rowHasBlockLock(storedRow) &&
    !compareRowControlPropsUnchanged(storedRow.props, incomingRow.props)
  ) {
    return false;
  }

  const incomingColsById = new Map<string, RawColumn>();

  for (const col of incomingRow.columns) {
    incomingColsById.set(col.id, col);
  }

  const storedBlockLocksById = new Map<string, EffectiveContentLock>();
  const lockedColumnIds = new Set<string>();

  for (const storedCol of storedRow.columns) {
    const colResult = validateUnlockedRowColumn(
      storedCol,
      incomingColsById.get(storedCol.id),
      storedBlockLocksById
    );

    if (!colResult.ok) {
      return false;
    }

    if (colResult.hasLockedBlocks) {
      lockedColumnIds.add(storedCol.id);
    }
  }

  if (lockedColumnIds.size > 0) {
    const columnOrderViolations = checkRelativeOrderPreserved(
      storedRow.columns.map((col) => col.id),
      incomingRow.columns.map((col) => col.id),
      lockedColumnIds
    );

    if (columnOrderViolations.size > 0) {
      return false;
    }
  }

  return validateNoIncomingBlockLockEscalation(
    incomingRow,
    storedBlockLocksById
  );
};

const formatLockedRowsDetail = (lockedRows: readonly string[]) => {
  if (lockedRows.length === 1) {
    return `${lockedRows[0]} is locked by an organization admin.`;
  }

  if (lockedRows.length === 2) {
    return `${lockedRows[0]} and ${lockedRows[1]} are locked by an organization admin.`;
  }

  const head = lockedRows.slice(0, -1).join(", ");
  const tail = lockedRows.at(-1) ?? "";

  return `${head}, and ${tail} are locked by an organization admin.`;
};

type LockedRegionValidationResult =
  | { readonly ok: true }
  | {
      readonly detail: string;
      readonly lockedRows: readonly string[];
      readonly ok: false;
    };

const validateSingleStoredRow = (
  storedRow: RawRow,
  incomingRow: RawRow | undefined,
  hasAnyLock: boolean
) => {
  if (incomingRow === undefined) {
    return !hasAnyLock;
  }

  const storedRowLock = normalizeLockConfig(readLockConfig(storedRow.props));

  const incomingRowLock = normalizeLockConfig(
    readLockConfig(incomingRow.props)
  );

  if (!locksEqual(storedRowLock, incomingRowLock)) {
    return false;
  }

  if (isLocked(storedRowLock)) {
    return (
      compareRowPropsUnchanged(storedRow.props, incomingRow.props) &&
      validateLockedRowColumns(storedRow, incomingRow, storedRowLock)
    );
  }

  return validateUnlockedRowBlockLocks(storedRow, incomingRow);
};

const collectLockedRowViolations = (
  storedRows: readonly RawRow[],
  incomingRows: readonly RawRow[],
  lockedRowIds: ReadonlySet<string>,
  rowLabelById: ReadonlyMap<string, string>
) => {
  const incomingRowsById = new Map<string, RawRow>();

  for (const row of incomingRows) {
    incomingRowsById.set(row.id, row);
  }

  const violatedLabels: string[] = [];
  const seenLabels = new Set<string>();

  const recordViolation = (label: string) => {
    if (!seenLabels.has(label)) {
      seenLabels.add(label);
      violatedLabels.push(label);
    }
  };

  if (lockedRowIds.size > 0) {
    const reorderedIds = checkRelativeOrderPreserved(
      storedRows.map((row) => row.id),
      incomingRows.map((row) => row.id),
      lockedRowIds
    );

    for (const rowId of reorderedIds) {
      const label = rowLabelById.get(rowId);

      if (label !== undefined) {
        recordViolation(label);
      }
    }
  }

  for (const [index, storedRow] of storedRows.entries()) {
    const label = formatLockedRowLabel(storedRow, index);

    if (
      !validateSingleStoredRow(
        storedRow,
        incomingRowsById.get(storedRow.id),
        lockedRowIds.has(storedRow.id)
      )
    ) {
      recordViolation(label);
    }
  }

  const storedRowIds = new Set(storedRows.map((row) => row.id));

  for (const [index, incomingRow] of incomingRows.entries()) {
    if (!storedRowIds.has(incomingRow.id) && rowHasAnyLock(incomingRow)) {
      recordViolation(formatLockedRowLabel(incomingRow, index));
    }
  }

  return violatedLabels;
};

const collectContentLockedBlockLabels = (storedRows: readonly RawRow[]) => {
  const lockedBlockLabels = new Map<string, string>();

  for (const [rowIndex, row] of storedRows.entries()) {
    const label = formatLockedRowLabel(row, rowIndex);
    const rowLock = normalizeLockConfig(readLockConfig(row.props));

    for (const column of row.columns) {
      for (const block of column.blocks) {
        const blockLock = normalizeLockConfig(readLockConfig(block.props));
        const effective = effectiveLockConfig(rowLock, blockLock);

        if (effective.content) {
          lockedBlockLabels.set(block.id, label);
        }
      }
    }
  }

  return lockedBlockLabels;
};

const extractTranslationsRecord = (
  document: VisualDocumentInput | null | undefined
) => {
  if (!isJsonRecord(document)) {
    return null;
  }

  const record: Record<string, PropValue> = document;

  return asRecord(record.translations);
};

const extractTranslationBlocks = (variantValue: PropValue) => {
  const variantRecord = asRecord(variantValue);

  if (variantRecord === null) {
    return null;
  }

  return asRecord(variantRecord.blocks);
};

const collectTranslationLockedViolations = (
  stored: VisualDocumentInput | null | undefined,
  incoming: VisualDocumentInput | null | undefined,
  contentLockedBlockLabels: ReadonlyMap<string, string>
) => {
  const violated: string[] = [];

  if (contentLockedBlockLabels.size === 0) {
    return violated;
  }

  const storedTranslations = extractTranslationsRecord(stored);
  const incomingTranslations = extractTranslationsRecord(incoming);

  if (storedTranslations === null && incomingTranslations === null) {
    return violated;
  }

  const locales = new Set([
    ...(storedTranslations === null ? [] : Object.keys(storedTranslations)),
    ...(incomingTranslations === null ? [] : Object.keys(incomingTranslations)),
  ]);

  const seen = new Set<string>();

  for (const locale of locales) {
    const storedBlocks = extractTranslationBlocks(
      storedTranslations?.[locale] ?? null
    );

    const incomingBlocks = extractTranslationBlocks(
      incomingTranslations?.[locale] ?? null
    );

    for (const [blockId, label] of contentLockedBlockLabels) {
      if (
        !deepEqualValues(storedBlocks?.[blockId], incomingBlocks?.[blockId]) &&
        !seen.has(label)
      ) {
        seen.add(label);
        violated.push(label);
      }
    }
  }

  return violated;
};

const extractSettingsPlainText = (
  document: VisualDocumentInput | null | undefined
) => {
  if (!isJsonRecord(document)) {
    return;
  }

  const record: Record<string, PropValue> = document;
  const settings = asRecord(record.settings);

  if (settings === null) {
    return;
  }

  return settings.plainText;
};

const collectPlainTextLockedViolations = (
  stored: VisualDocumentInput | null | undefined,
  incoming: VisualDocumentInput | null | undefined,
  storedLockedRowLabels: readonly string[]
) => {
  if (storedLockedRowLabels.length === 0) {
    return [];
  }

  if (
    !deepEqualValues(
      extractSettingsPlainText(stored),
      extractSettingsPlainText(incoming)
    )
  ) {
    return storedLockedRowLabels;
  }

  const storedTranslations = extractTranslationsRecord(stored);
  const incomingTranslations = extractTranslationsRecord(incoming);

  if (storedTranslations === null && incomingTranslations === null) {
    return [];
  }

  const locales = new Set([
    ...(storedTranslations === null ? [] : Object.keys(storedTranslations)),
    ...(incomingTranslations === null ? [] : Object.keys(incomingTranslations)),
  ]);

  for (const locale of locales) {
    const storedVariant = asRecord(storedTranslations?.[locale] ?? null);
    const incomingVariant = asRecord(incomingTranslations?.[locale] ?? null);

    if (
      !deepEqualValues(storedVariant?.plainText, incomingVariant?.plainText)
    ) {
      return storedLockedRowLabels;
    }
  }

  return [];
};

const restoreLocaleBlockOverrides = (
  storedBlocks: PropsMap | null,
  incomingBlocks: PropsMap | null,
  contentLockedBlockLabels: ReadonlyMap<string, string>
) => {
  const nextBlocksEntries = new Map<string, PropValue>();

  if (incomingBlocks !== null) {
    for (const [blockId, value] of Object.entries(incomingBlocks)) {
      if (!contentLockedBlockLabels.has(blockId)) {
        nextBlocksEntries.set(blockId, clonePropValue(value));
      }
    }
  }

  for (const blockId of contentLockedBlockLabels.keys()) {
    if (storedBlocks !== null && Object.hasOwn(storedBlocks, blockId)) {
      nextBlocksEntries.set(blockId, clonePropValue(storedBlocks[blockId]));
    }
  }

  return nextBlocksEntries.size > 0
    ? (Object.fromEntries(nextBlocksEntries) satisfies PropsMap)
    : null;
};

const restoreOneLocaleTranslation = (
  storedVariant: PropsMap | null,
  incomingVariant: PropsMap | null,
  contentLockedBlockLabels: ReadonlyMap<string, string>,
  protectPlainText: boolean
) => {
  const storedBlocks = extractTranslationBlocks(storedVariant);
  const incomingBlocks = extractTranslationBlocks(incomingVariant);

  const hasStoredLocked = [...contentLockedBlockLabels.keys()].some(
    (blockId) => storedBlocks !== null && Object.hasOwn(storedBlocks, blockId)
  );

  const hasStoredLockedPlainText =
    protectPlainText &&
    storedVariant !== null &&
    Object.hasOwn(storedVariant, "plainText") &&
    storedVariant.plainText !== undefined;

  if (
    incomingVariant === null &&
    !hasStoredLocked &&
    !hasStoredLockedPlainText
  ) {
    return null;
  }

  const baseVariant =
    incomingVariant === null
      ? clonePropsMap(storedVariant ?? {})
      : clonePropsMap(incomingVariant);

  if (contentLockedBlockLabels.size > 0) {
    const restoredBlocks = restoreLocaleBlockOverrides(
      storedBlocks,
      incomingBlocks,
      contentLockedBlockLabels
    );

    if (restoredBlocks === null) {
      delete baseVariant.blocks;
    } else {
      baseVariant.blocks = restoredBlocks;
    }
  }

  if (protectPlainText) {
    if (hasStoredLockedPlainText && storedVariant !== null) {
      baseVariant.plainText = clonePropValue(storedVariant.plainText);
    } else {
      delete baseVariant.plainText;
    }
  }

  if (storedVariant === null && Object.keys(baseVariant).length === 0) {
    return null;
  }

  return baseVariant;
};

const restoreLockedTranslations = (
  stored: VisualDocumentInput | null | undefined,
  incomingClone: PropsMap,
  contentLockedBlockLabels: ReadonlyMap<string, string>,
  protectPlainText: boolean
) => {
  if (contentLockedBlockLabels.size === 0 && !protectPlainText) {
    return incomingClone;
  }

  const result = clonePropsMap(incomingClone);

  if (protectPlainText) {
    const storedPlainText = extractSettingsPlainText(stored);
    const incomingSettings = asRecord(result.settings);

    if (storedPlainText !== undefined) {
      const nextSettings =
        incomingSettings === null ? {} : clonePropsMap(incomingSettings);

      nextSettings.plainText = clonePropValue(storedPlainText);
      result.settings = nextSettings;
    } else if (
      incomingSettings !== null &&
      Object.hasOwn(incomingSettings, "plainText")
    ) {
      const nextSettings = clonePropsMap(incomingSettings);
      delete nextSettings.plainText;
      result.settings = nextSettings;
    }
  }

  const storedTranslations = extractTranslationsRecord(stored);
  const incomingTranslations = extractTranslationsRecord(result);

  if (storedTranslations === null && incomingTranslations === null) {
    return result;
  }

  const nextTranslations = new Map<string, PropValue>();

  const locales = new Set([
    ...(incomingTranslations === null ? [] : Object.keys(incomingTranslations)),
    ...(storedTranslations === null ? [] : Object.keys(storedTranslations)),
  ]);

  for (const locale of locales) {
    const restored = restoreOneLocaleTranslation(
      asRecord(storedTranslations?.[locale] ?? null),
      asRecord(incomingTranslations?.[locale] ?? null),
      contentLockedBlockLabels,
      protectPlainText
    );

    if (restored !== null) {
      nextTranslations.set(locale, restored);
    }
  }

  if (nextTranslations.size > 0) {
    result.translations = Object.fromEntries(nextTranslations);
  } else {
    delete result.translations;
  }

  return result satisfies PropsMap;
};

/**
 * Compares `incoming` against `stored` for non-privileged callers (`member`
 * sessions and API keys). Rejects lock-flag mutations on any row or block,
 * deletions or reordering of locked rows/blocks, design changes when
 * `lock.design` is set, content changes when `lock.content` is set (including
 * translated block overrides inside `document.translations`), and format
 * switches away from a locked visual document.
 */
export const validateLockedRegions = (
  stored: VisualDocumentInput | null | undefined,
  incoming: VisualDocumentInput | null | undefined
) => {
  const storedRows = extractRows(stored);
  const incomingRows = extractRows(incoming);
  const storedLockedRowLabels: string[] = [];
  const lockedRowIds = new Set<string>();
  const rowLabelById = new Map<string, string>();

  for (const [index, row] of storedRows.entries()) {
    const label = formatLockedRowLabel(row, index);
    rowLabelById.set(row.id, label);

    if (rowHasAnyLock(row)) {
      lockedRowIds.add(row.id);
      storedLockedRowLabels.push(label);
    }
  }

  if (
    (incoming === null || incoming === undefined) &&
    storedLockedRowLabels.length > 0
  ) {
    return {
      detail: formatLockedRowsDetail(storedLockedRowLabels),
      lockedRows: storedLockedRowLabels,
      ok: false,
    } satisfies LockedRegionValidationResult;
  }

  const violatedLabels = collectLockedRowViolations(
    storedRows,
    incomingRows,
    lockedRowIds,
    rowLabelById
  );

  const contentLockedBlockLabels = collectContentLockedBlockLabels(storedRows);

  const translationViolations = collectTranslationLockedViolations(
    stored,
    incoming,
    contentLockedBlockLabels
  );

  const plainTextViolations = collectPlainTextLockedViolations(
    stored,
    incoming,
    storedLockedRowLabels
  );

  const combinedViolations = [
    ...new Set([
      ...violatedLabels,
      ...translationViolations,
      ...plainTextViolations,
    ]),
  ];

  if (combinedViolations.length > 0) {
    return {
      detail: formatLockedRowsDetail(combinedViolations),
      lockedRows: combinedViolations,
      ok: false,
    } satisfies LockedRegionValidationResult;
  }

  return { ok: true } satisfies LockedRegionValidationResult;
};

const stripLockFromProps = (props: PropsMap) => {
  if (!Object.hasOwn(props, "lock")) {
    return props;
  }

  const entries = Object.entries(props).filter(([key]) => key !== "lock");

  return Object.fromEntries(entries) satisfies PropsMap;
};

const mergeLockedBlock = (
  storedBlock: RawBlock,
  incomingBlock: RawBlock | undefined,
  effective: EffectiveContentLock
) => {
  if (incomingBlock === undefined || incomingBlock.type !== storedBlock.type) {
    return cloneBlock(storedBlock);
  }

  if (effective.content && effective.design) {
    return cloneBlock(storedBlock);
  }

  if (effective.design) {
    const entries: (readonly [string, PropValue])[] = [];

    for (const [key, value] of Object.entries(storedBlock.props)) {
      if (!LOCK_CONTENT_PROP_KEYS.has(key)) {
        entries.push([key, clonePropValue(value)]);
      }
    }

    for (const key of LOCK_CONTENT_PROP_KEYS) {
      if (Object.hasOwn(incomingBlock.props, key)) {
        entries.push([key, clonePropValue(incomingBlock.props[key])]);
      }
    }

    return {
      id: storedBlock.id,
      props: Object.fromEntries(entries),
      type: storedBlock.type,
    } satisfies RawBlock;
  }

  const entries: (readonly [string, PropValue])[] = [];

  for (const [key, value] of Object.entries(incomingBlock.props)) {
    if (
      !LOCK_CONTENT_PROP_KEYS.has(key) &&
      !LOCK_IMMUTABLE_BLOCK_PROP_KEYS.has(key) &&
      key !== "lock"
    ) {
      entries.push([key, clonePropValue(value)]);
    }
  }

  for (const key of LOCK_CONTENT_PROP_KEYS) {
    if (Object.hasOwn(storedBlock.props, key)) {
      entries.push([key, clonePropValue(storedBlock.props[key])]);
    }
  }

  for (const key of LOCK_IMMUTABLE_BLOCK_PROP_KEYS) {
    if (Object.hasOwn(storedBlock.props, key)) {
      entries.push([key, clonePropValue(storedBlock.props[key])]);
    }
  }

  if (Object.hasOwn(storedBlock.props, "lock")) {
    entries.push(["lock", clonePropValue(storedBlock.props.lock)]);
  }

  return {
    id: storedBlock.id,
    props: Object.fromEntries(entries),
    type: storedBlock.type,
  } satisfies RawBlock;
};

const restoreUnlockedRowColumn = (
  storedCol: RawColumn,
  incomingCol: RawColumn
) => {
  const storedBlockById = new Map<string, RawBlock>();
  const lockedBlockIds = new Set<string>();

  for (const block of storedCol.blocks) {
    storedBlockById.set(block.id, block);

    if (isLocked(normalizeLockConfig(readLockConfig(block.props)))) {
      lockedBlockIds.add(block.id);
    }
  }

  const incomingBlockById = new Map<string, RawBlock>();

  for (const block of incomingCol.blocks) {
    incomingBlockById.set(block.id, block);
  }

  const cleanedIncoming = incomingCol.blocks.map((block) => {
    const storedBlock = storedBlockById.get(block.id);

    if (storedBlock !== undefined && lockedBlockIds.has(block.id)) {
      return mergeLockedBlock(
        storedBlock,
        block,
        normalizeLockConfig(readLockConfig(storedBlock.props))
      );
    }

    return {
      ...cloneBlock(block),
      props: stripLockFromProps(clonePropsMap(block.props)),
    };
  });

  const missingLocked = storedCol.blocks
    .filter(
      (block) =>
        lockedBlockIds.has(block.id) && !incomingBlockById.has(block.id)
    )
    .map(cloneBlock);

  let nextBlocks = [...cleanedIncoming, ...missingLocked];

  if (lockedBlockIds.size > 0) {
    const orderViolations = checkRelativeOrderPreserved(
      storedCol.blocks.map((block) => block.id),
      nextBlocks.map((block) => block.id),
      lockedBlockIds
    );

    if (orderViolations.size > 0) {
      const storedOrder = storedCol.blocks
        .map((storedBlock) => {
          const existing = nextBlocks.find((b) => b.id === storedBlock.id);

          return (
            existing ??
            (lockedBlockIds.has(storedBlock.id)
              ? cloneBlock(storedBlock)
              : null)
          );
        })
        .filter((block): block is RawBlock => block !== null);

      const storedIds = new Set(storedCol.blocks.map((b) => b.id));
      const extraNew = nextBlocks.filter((b) => !storedIds.has(b.id));
      nextBlocks = [...storedOrder, ...extraNew];
    }
  }

  return {
    blocks: nextBlocks,
    id: incomingCol.id,
    props:
      lockedBlockIds.size > 0
        ? clonePropsMap(storedCol.props)
        : clonePropsMap(incomingCol.props),
    width: lockedBlockIds.size > 0 ? storedCol.width : incomingCol.width,
  } satisfies RawColumn;
};

const COLUMN_WIDTH_EPSILON = 1e-6;
const MAX_ROW_COLUMNS = 4;
const MIN_COLUMN_WIDTH = 1;
const TOTAL_ROW_WIDTH = 100;

const columnHasLockedBlock = (column: RawColumn) =>
  column.blocks.some((block) =>
    isLocked(normalizeLockConfig(readLockConfig(block.props)))
  );

const areRestoredColumnWidthsValid = (columns: readonly RawColumn[]) => {
  if (columns.length < 1 || columns.length > MAX_ROW_COLUMNS) {
    return false;
  }

  let sum = 0;

  for (const col of columns) {
    if (
      !Number.isFinite(col.width) ||
      col.width < MIN_COLUMN_WIDTH ||
      col.width > TOTAL_ROW_WIDTH
    ) {
      return false;
    }

    sum += col.width;
  }

  return Math.abs(sum - TOTAL_ROW_WIDTH) <= COLUMN_WIDTH_EPSILON;
};

const fallbackToStoredColumnsLayout = (
  storedRow: RawRow,
  incomingColsById: ReadonlyMap<string, RawColumn>
) =>
  storedRow.columns.map((storedCol) => {
    const incomingCol = incomingColsById.get(storedCol.id);

    if (incomingCol === undefined) {
      return cloneColumn(storedCol);
    }

    const restored = restoreUnlockedRowColumn(storedCol, incomingCol);

    return {
      ...restored,
      width: storedCol.width,
    } satisfies RawColumn;
  });

const assignFinalProportionalWidths = (
  allocated: number[],
  freeList: readonly number[],
  weights: readonly number[],
  initialRemaining: number,
  initialWeightSum: number
) => {
  let remaining = initialRemaining;
  let weightSum = initialWeightSum;

  for (const [pos, index] of freeList.entries()) {
    const isLast = pos === freeList.length - 1;

    if (isLast) {
      allocated[index] = Number(remaining.toFixed(8));
      continue;
    }

    const weight = weights[index] ?? 1;
    const share = (remaining * weight) / weightSum;
    const remainingAfter = freeList.length - 1 - pos;
    const maxAllowed = remaining - remainingAfter * MIN_COLUMN_WIDTH;
    const rounded = Math.round(share * 100) / 100;

    const assigned = Math.min(maxAllowed, Math.max(MIN_COLUMN_WIDTH, rounded));

    allocated[index] = assigned;
    remaining -= assigned;
    weightSum -= weight;
  }
};

const allocateProportionalWidths = (
  weights: readonly number[],
  targetSum: number
) => {
  const allocated = weights.map(() => 0);
  const free = new Set<number>(weights.map((_weight, index) => index));
  let remaining = targetSum;

  while (free.size > 0) {
    let freeWeightSum = 0;

    for (const index of free) {
      freeWeightSum += weights[index] ?? 1;
    }

    const passRemaining = remaining;
    let clampedAny = false;

    for (const index of free) {
      const share = (passRemaining * (weights[index] ?? 1)) / freeWeightSum;

      if (share < MIN_COLUMN_WIDTH) {
        allocated[index] = MIN_COLUMN_WIDTH;
        remaining -= MIN_COLUMN_WIDTH;
        free.delete(index);
        clampedAny = true;
      }
    }

    if (!clampedAny) {
      assignFinalProportionalWidths(
        allocated,
        [...free],
        weights,
        remaining,
        freeWeightSum
      );
      break;
    }
  }

  return allocated;
};

const normalizeRestoredUnlockedRowColumns = (
  storedRow: RawRow,
  incomingColsById: ReadonlyMap<string, RawColumn>,
  restoredColumns: readonly RawColumn[],
  lockedColIds: ReadonlySet<string>
) => {
  if (areRestoredColumnWidthsValid(restoredColumns)) {
    return restoredColumns;
  }

  if (restoredColumns.length < 1 || restoredColumns.length > MAX_ROW_COLUMNS) {
    return fallbackToStoredColumnsLayout(storedRow, incomingColsById);
  }

  let sumLocked = 0;
  const unlockedIndices: number[] = [];

  for (const [index, col] of restoredColumns.entries()) {
    if (lockedColIds.has(col.id)) {
      if (
        !Number.isFinite(col.width) ||
        col.width < MIN_COLUMN_WIDTH ||
        col.width > TOTAL_ROW_WIDTH
      ) {
        return fallbackToStoredColumnsLayout(storedRow, incomingColsById);
      }

      sumLocked += col.width;
    } else {
      unlockedIndices.push(index);
    }
  }

  const remaining = TOTAL_ROW_WIDTH - sumLocked;

  if (
    unlockedIndices.length === 0 ||
    remaining < unlockedIndices.length * MIN_COLUMN_WIDTH
  ) {
    return fallbackToStoredColumnsLayout(storedRow, incomingColsById);
  }

  const weights = unlockedIndices.map((index) => {
    const width = restoredColumns[index]?.width;

    return width !== undefined && Number.isFinite(width) && width > 0
      ? width
      : 1;
  });

  const allocated = allocateProportionalWidths(weights, remaining);
  const widthByIndex = new Map<number, number>();

  for (const [pos, colIndex] of unlockedIndices.entries()) {
    const width = allocated[pos];

    if (width !== undefined) {
      widthByIndex.set(colIndex, width);
    }
  }

  const rebalanced = restoredColumns.map((col, index) => {
    const nextWidth = widthByIndex.get(index);

    return nextWidth === undefined
      ? col
      : ({ ...col, width: nextWidth } satisfies RawColumn);
  });

  return areRestoredColumnWidthsValid(rebalanced)
    ? rebalanced
    : fallbackToStoredColumnsLayout(storedRow, incomingColsById);
};

const restoreLockedRow = (
  storedRow: RawRow,
  incomingRow: RawRow | undefined
) => {
  const rowLock = normalizeLockConfig(readLockConfig(storedRow.props));

  if (isLocked(rowLock)) {
    const incomingBlocksById = new Map<string, RawBlock>();

    if (incomingRow !== undefined) {
      for (const col of incomingRow.columns) {
        for (const block of col.blocks) {
          incomingBlocksById.set(block.id, block);
        }
      }
    }

    return {
      columns: storedRow.columns.map((storedCol) => ({
        blocks: storedCol.blocks.map((storedBlock) => {
          const blockLock = normalizeLockConfig(
            readLockConfig(storedBlock.props)
          );

          const effective = effectiveLockConfig(rowLock, blockLock);

          return mergeLockedBlock(
            storedBlock,
            incomingBlocksById.get(storedBlock.id),
            effective
          );
        }),
        id: storedCol.id,
        props: clonePropsMap(storedCol.props),
        width: storedCol.width,
      })),
      id: storedRow.id,
      props: clonePropsMap(storedRow.props),
    } satisfies RawRow;
  }

  if (incomingRow === undefined) {
    return cloneRow(storedRow);
  }

  const incomingColsById = new Map<string, RawColumn>();

  for (const col of incomingRow.columns) {
    incomingColsById.set(col.id, col);
  }

  const lockedColIds = new Set<string>();

  for (const storedCol of storedRow.columns) {
    if (columnHasLockedBlock(storedCol)) {
      lockedColIds.add(storedCol.id);
    }
  }

  const restoredColumns: RawColumn[] = [];

  for (const storedCol of storedRow.columns) {
    const incomingCol = incomingColsById.get(storedCol.id);

    if (incomingCol === undefined) {
      if (lockedColIds.has(storedCol.id)) {
        restoredColumns.push(cloneColumn(storedCol));
      }

      continue;
    }

    restoredColumns.push(restoreUnlockedRowColumn(storedCol, incomingCol));
  }

  const storedColIds = new Set(storedRow.columns.map((c) => c.id));

  for (const incomingCol of incomingRow.columns) {
    if (!storedColIds.has(incomingCol.id)) {
      restoredColumns.push({
        blocks: incomingCol.blocks.map((block) => ({
          ...cloneBlock(block),
          props: stripLockFromProps(clonePropsMap(block.props)),
        })),
        id: incomingCol.id,
        props: clonePropsMap(incomingCol.props),
        width: incomingCol.width,
      });
    }
  }

  const normalizedColumns =
    lockedColIds.size > 0
      ? normalizeRestoredUnlockedRowColumns(
          storedRow,
          incomingColsById,
          restoredColumns,
          lockedColIds
        )
      : restoredColumns;

  const baseRowProps = stripLockFromProps(clonePropsMap(incomingRow.props));

  let restoredRowProps: PropsMap = baseRowProps;

  if (lockedColIds.size > 0) {
    const entries: (readonly [string, PropValue])[] = [];

    for (const [key, value] of Object.entries(baseRowProps)) {
      if (!LOCK_ROW_CONTROL_PROP_KEYS.has(key)) {
        entries.push([key, value]);
      }
    }

    for (const key of LOCK_ROW_CONTROL_PROP_KEYS) {
      if (Object.hasOwn(storedRow.props, key)) {
        entries.push([key, clonePropValue(storedRow.props[key])]);
      }
    }

    restoredRowProps = Object.fromEntries(entries);
  }

  return {
    columns: normalizedColumns,
    id: incomingRow.id,
    props: restoredRowProps,
  } satisfies RawRow;
};

const stripAllLocksFromRow = (row: RawRow) =>
  ({
    columns: row.columns.map((col) => ({
      blocks: col.blocks.map((block) => ({
        ...cloneBlock(block),
        props: stripLockFromProps(clonePropsMap(block.props)),
      })),
      id: col.id,
      props: clonePropsMap(col.props),
      width: col.width,
    })),
    id: row.id,
    props: stripLockFromProps(clonePropsMap(row.props)),
  }) satisfies RawRow;

const orderRestoredRowIds = (
  storedRows: readonly RawRow[],
  incomingRows: readonly RawRow[],
  lockedRowIds: ReadonlySet<string>,
  restoredById: ReadonlyMap<string, RawRow>
) => {
  const candidateIds: string[] = [];
  const added = new Set<string>();

  for (const row of incomingRows) {
    candidateIds.push(row.id);
    added.add(row.id);
  }

  for (const [storedIndex, storedRow] of storedRows.entries()) {
    if (added.has(storedRow.id)) {
      continue;
    }

    let insertAt = candidateIds.length;

    for (
      let nextIndex = storedIndex + 1;
      nextIndex < storedRows.length;
      nextIndex += 1
    ) {
      const nextStored = storedRows[nextIndex];

      if (nextStored === undefined) {
        continue;
      }

      const pos = candidateIds.indexOf(nextStored.id);

      if (pos !== -1) {
        insertAt = pos;
        break;
      }
    }

    candidateIds.splice(insertAt, 0, storedRow.id);
    added.add(storedRow.id);
  }

  const orderViolations = checkRelativeOrderPreserved(
    storedRows.map((row) => row.id),
    candidateIds,
    lockedRowIds
  );

  if (orderViolations.size === 0) {
    return candidateIds;
  }

  const storedIdSet = new Set(storedRows.map((row) => row.id));
  const ordered: string[] = [];
  const emitted = new Set<string>();

  for (const storedRow of storedRows) {
    if (restoredById.has(storedRow.id)) {
      ordered.push(storedRow.id);
      emitted.add(storedRow.id);
    }
  }

  for (const id of candidateIds) {
    if (!storedIdSet.has(id) && !emitted.has(id)) {
      ordered.push(id);
      emitted.add(id);
    }
  }

  return ordered;
};

/**
 * Restores all locked rows and blocks in `incoming` from `stored` while
 * keeping the member's edits to unlocked rows (and content edits inside
 * `Design`-only locked rows) intact.
 */
export const restoreLockedRegions = <T extends VisualDocumentInput>(
  stored: VisualDocumentInput | null | undefined,
  incoming: T
) => {
  const storedRows = extractRows(stored);
  const incomingRows = extractRows(incoming);
  const storedById = new Map<string, RawRow>();
  const lockedRowIds = new Set<string>();

  for (const row of storedRows) {
    storedById.set(row.id, row);

    if (rowHasAnyLock(row)) {
      lockedRowIds.add(row.id);
    }
  }

  const restoredById = new Map<string, RawRow>();

  for (const row of incomingRows) {
    const storedRow = storedById.get(row.id);

    if (storedRow !== undefined && lockedRowIds.has(row.id)) {
      restoredById.set(row.id, restoreLockedRow(storedRow, row));
    } else {
      restoredById.set(row.id, stripAllLocksFromRow(row));
    }
  }

  for (const storedRow of storedRows) {
    if (lockedRowIds.has(storedRow.id) && !restoredById.has(storedRow.id)) {
      restoredById.set(storedRow.id, cloneRow(storedRow));
    }
  }

  const finalIds = orderRestoredRowIds(
    storedRows,
    incomingRows,
    lockedRowIds,
    restoredById
  );

  const nextRows = finalIds
    .map((id) => restoredById.get(id))
    .filter((row): row is RawRow => row !== undefined);

  const incomingClone = isJsonRecord(incoming)
    ? restoreLockedTranslations(
        stored,
        clonePropsMap(incoming),
        collectContentLockedBlockLabels(storedRows),
        lockedRowIds.size > 0
      )
    : incoming;

  // SAFETY: `incoming` is a visual BlocksDocument object whose `rows` array is replaced with restored rows of identical schema.
  return {
    ...incomingClone,
    rows: nextRows,
  } as T;
};

/**
 * Strips Organization-scoped `syncedRowId` and `syncedRowName` props from a
 * visual `BlocksDocument` before cloning across Organizations while preserving
 * all `lock` configs intact.
 */
export const stripSyncedRowReferences = (document: TemplateDocumentValue) => {
  const cloned = clonePropsMap(document);

  if (!Array.isArray(cloned.rows)) {
    return cloned;
  }

  const nextRows = cloned.rows.map((row) => {
    const rowRecord = asRecord(row);

    if (rowRecord === null) {
      return row;
    }

    const rowProps = asRecord(rowRecord.props);

    if (
      rowProps === null ||
      (!Object.hasOwn(rowProps, "syncedRowId") &&
        !Object.hasOwn(rowProps, "syncedRowName"))
    ) {
      return row;
    }

    const nextProps = Object.fromEntries(
      Object.entries(rowProps).filter(
        ([key]) => key !== "syncedRowId" && key !== "syncedRowName"
      )
    );

    return {
      ...rowRecord,
      props: nextProps,
    };
  });

  return {
    ...cloned,
    rows: nextRows,
  } satisfies TemplateDocumentValue;
};
