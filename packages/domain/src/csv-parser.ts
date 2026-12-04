import {
  MAX_CSV_IMPORT_CELL_LENGTH,
  MAX_CSV_IMPORT_COLUMNS,
} from "./contact-import.ts";

export interface CsvParseFailure {
  readonly ok: false;
  readonly detail: string;
}

export interface CsvParseRows {
  readonly ok: true;
  readonly rows: readonly (readonly string[])[];
}

export type CsvParseResult = CsvParseRows | CsvParseFailure;

export interface CsvStreamParser {
  readonly push: (chunk: string) => CsvParseResult;
  readonly finish: () => CsvParseResult;
}

type ParserState =
  | "start_of_field"
  | "unquoted"
  | "quoted"
  | "after_quote"
  | "after_cr";

const fail = (detail: string) =>
  ({ detail, ok: false }) satisfies CsvParseFailure;

/**
 * Incremental RFC 4180 CSV parser that processes arbitrary UTF-8 text chunks
 * without buffering the entire file. Strips a leading UTF-8 BOM, supports
 * `\r\n`, `\n`, and bare `\r` line endings, quoted fields with `""` escapes
 * and embedded newlines, skips blank lines, and enforces per-cell and
 * per-row structural limits.
 */
export const createCsvStreamParser = () => {
  let state: ParserState = "start_of_field";
  let seenFirstChar = false;
  let cell = "";
  let currentRow: string[] = [];
  let hasContentOnLine = false;

  const commitCell = () => {
    if (currentRow.length >= MAX_CSV_IMPORT_COLUMNS) {
      return fail(
        `CSV has more than the maximum of ${MAX_CSV_IMPORT_COLUMNS} columns.`
      );
    }

    currentRow.push(cell);
    cell = "";

    return null;
  };

  const commitRow = (rows: string[][]) => {
    if (!hasContentOnLine && currentRow.length === 0 && cell.length === 0) {
      return null;
    }

    const error = commitCell();

    if (error !== null) {
      return error;
    }

    rows.push(currentRow);
    currentRow = [];
    hasContentOnLine = false;

    return null;
  };

  const appendChar = (char: string) => {
    if (cell.length >= MAX_CSV_IMPORT_CELL_LENGTH) {
      return fail(
        `A CSV cell exceeds the maximum length of ${MAX_CSV_IMPORT_CELL_LENGTH} characters.`
      );
    }

    cell += char;
    hasContentOnLine = true;

    return null;
  };

  const processChar = (char: string, rows: string[][]) => {
    if (char === "\0") {
      return fail("CSV cannot contain NUL characters.");
    }

    if (state === "after_cr") {
      state = "start_of_field";

      if (char === "\n") {
        return null;
      }
    }

    if (state === "start_of_field") {
      if (char === '"') {
        state = "quoted";
        hasContentOnLine = true;

        return null;
      }

      if (char === ",") {
        hasContentOnLine = true;

        return commitCell();
      }

      if (char === "\r") {
        state = "after_cr";

        return commitRow(rows);
      }

      if (char === "\n") {
        return commitRow(rows);
      }

      state = "unquoted";

      return appendChar(char);
    }

    if (state === "unquoted") {
      if (char === ",") {
        state = "start_of_field";

        return commitCell();
      }

      if (char === "\r") {
        state = "after_cr";

        return commitRow(rows);
      }

      if (char === "\n") {
        state = "start_of_field";

        return commitRow(rows);
      }

      if (char === '"') {
        return fail("Unexpected quote inside an unquoted CSV field.");
      }

      return appendChar(char);
    }

    if (state === "quoted") {
      if (char === '"') {
        state = "after_quote";

        return null;
      }

      return appendChar(char);
    }

    if (char === '"') {
      state = "quoted";

      return appendChar('"');
    }

    if (char === ",") {
      state = "start_of_field";

      return commitCell();
    }

    if (char === "\r") {
      state = "after_cr";

      return commitRow(rows);
    }

    if (char === "\n") {
      state = "start_of_field";

      return commitRow(rows);
    }

    return fail("Unexpected character after closing quote in CSV field.");
  };

  return {
    finish: () => {
      if (state === "quoted") {
        return fail("CSV contains an unclosed quoted field.");
      }

      const rows: string[][] = [];
      const error = commitRow(rows);

      if (error !== null) {
        return error;
      }

      state = "start_of_field";

      return { ok: true, rows } satisfies CsvParseResult;
    },

    push: (chunk: string) => {
      const rows: string[][] = [];
      let index = 0;

      if (!seenFirstChar && chunk.length > 0) {
        seenFirstChar = true;

        if (chunk.codePointAt(0) === 0xfe_ff) {
          index = 1;
        }
      }

      for (; index < chunk.length; index += 1) {
        const char = chunk[index];

        if (char === undefined) {
          continue;
        }

        const error = processChar(char, rows);

        if (error !== null) {
          return error;
        }
      }

      return { ok: true, rows } satisfies CsvParseResult;
    },
  } satisfies CsvStreamParser;
};

/** Parses a complete CSV string using the same streaming RFC 4180 parser. */
export const parseCsvText = (text: string) => {
  const parser = createCsvStreamParser();
  const pushed = parser.push(text);

  if (!pushed.ok) {
    return pushed;
  }

  const finished = parser.finish();

  if (!finished.ok) {
    return finished;
  }

  return {
    ok: true,
    rows: [...pushed.rows, ...finished.rows],
  } satisfies CsvParseResult;
};
