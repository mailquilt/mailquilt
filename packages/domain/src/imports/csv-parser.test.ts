import { describe, expect, it } from "vitest";

import {
  MAX_CONTACT_FIELD_TEXT_LENGTH,
  MAX_CSV_IMPORT_CELL_LENGTH,
  MAX_CSV_IMPORT_COLUMNS,
  parseCsvFieldValue,
} from "../index.ts";
import { createCsvStreamParser } from "./csv-parser.ts";

const parseCsvText = (text: string) => {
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
    ok: true as const,
    rows: [...pushed.rows, ...finished.rows],
  };
};

describe("CSV stream parser", () => {
  it("parses RFC 4180 CSV with BOM, CRLF, quoted commas, escaped quotes, and embedded newlines", () => {
    const csv =
      '\uFEFFemail,company,notes\r\n"ada@example.com","Analytical ""Engines"", Ltd.","Line 1\nLine 2"\r\ngrace@example.com,Navy,\r\n';

    const result = parseCsvText(csv);

    expect(result).toStrictEqual({
      ok: true,
      rows: [
        ["email", "company", "notes"],
        ["ada@example.com", 'Analytical "Engines", Ltd.', "Line 1\nLine 2"],
        ["grace@example.com", "Navy", ""],
      ],
    });
  });

  it("produces identical rows when streamed one character at a time across chunk boundaries", () => {
    const csv =
      '\uFEFFemail,name\r\n"a@example.com","A ""B""\r\nC"\r\nb@example.com,Plain\r';

    const parser = createCsvStreamParser();
    const collected: (readonly string[])[] = [];

    for (const char of csv) {
      const pushed = parser.push(char);
      expect(pushed.ok).toBeTruthy();

      if (pushed.ok) {
        collected.push(...pushed.rows);
      }
    }

    const finished = parser.finish();
    expect(finished.ok).toBeTruthy();

    if (finished.ok) {
      collected.push(...finished.rows);
    }

    expect(collected).toStrictEqual([
      ["email", "name"],
      ["a@example.com", 'A "B"\r\nC'],
      ["b@example.com", "Plain"],
    ]);
  });

  it("rejects malformed quotes and NUL bytes", () => {
    expect(parseCsvText('email\n"unclosed@example.com').ok).toBeFalsy();
    expect(parseCsvText('email\n"a@example.com"extra').ok).toBeFalsy();
    expect(parseCsvText('email\na"b@example.com').ok).toBeFalsy();
    expect(parseCsvText("email\na\0@example.com").ok).toBeFalsy();
  });

  it("rejects CSVs exceeding column or cell length limits", () => {
    const tooManyColumns = Array.from(
      { length: MAX_CSV_IMPORT_COLUMNS + 1 },
      (_, index) => `c${index}`
    ).join(",");

    expect(parseCsvText(tooManyColumns).ok).toBeFalsy();

    const hugeCell = `email\n${"a".repeat(MAX_CSV_IMPORT_CELL_LENGTH + 1)}`;
    expect(parseCsvText(hugeCell).ok).toBeFalsy();
  });
});

describe("CSV field value parsing", () => {
  it("parses valid text, number, date, and boolean CSV values", () => {
    expect(parseCsvFieldValue("text", "  Acme Corp  ")).toStrictEqual({
      ok: true,
      value: { type: "text", value: "Acme Corp" },
    });

    expect(parseCsvFieldValue("number", " 42.5 ")).toStrictEqual({
      ok: true,
      value: { type: "number", value: 42.5 },
    });

    expect(parseCsvFieldValue("date", " 2026-02-28 ")).toStrictEqual({
      ok: true,
      value: { type: "date", value: "2026-02-28" },
    });

    expect(parseCsvFieldValue("boolean", "YES")).toStrictEqual({
      ok: true,
      value: { type: "boolean", value: true },
    });

    expect(parseCsvFieldValue("boolean", "0")).toStrictEqual({
      ok: true,
      value: { type: "boolean", value: false },
    });
  });

  it("rejects invalid text, number, date, and boolean CSV values", () => {
    expect(
      parseCsvFieldValue("text", "x".repeat(MAX_CONTACT_FIELD_TEXT_LENGTH + 1))
        .ok
    ).toBeFalsy();
    expect(parseCsvFieldValue("number", "not-a-number").ok).toBeFalsy();
    expect(parseCsvFieldValue("number", "Infinity").ok).toBeFalsy();
    expect(parseCsvFieldValue("date", "2026-02-29").ok).toBeFalsy();
    expect(parseCsvFieldValue("boolean", "maybe").ok).toBeFalsy();
  });
});
