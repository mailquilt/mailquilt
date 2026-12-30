import { describe, expect, it } from "vitest";

import {
  countLockedRegions,
  describeLockedRows,
  restoreLockedRegions,
  stripSyncedRowReferences,
  validateLockedRegions,
} from "./locked-regions.ts";
import type { TemplateDocumentValue } from "./template-document.ts";

interface TestBlock {
  readonly id: string;
  readonly props: {
    readonly backgroundColor?: string;
    readonly color?: string;
    readonly content?: string;
    readonly fontSize?: number;
    readonly href?: string;
    readonly label?: string;
    readonly lock?: {
      readonly content?: boolean;
      readonly design?: boolean;
    };
  };
  readonly type: string;
}

interface TestRow {
  readonly columns: readonly {
    readonly blocks: readonly TestBlock[];
    readonly id: string;
    readonly props: TemplateDocumentValue;
    readonly width: number;
  }[];
  readonly id: string;
  readonly props: {
    readonly backgroundColor?: string;
    readonly lock?: {
      readonly content?: boolean;
      readonly design?: boolean;
    };
    readonly syncedRowId?: string;
    readonly syncedRowName?: string;
  };
}

interface TestVisualDoc {
  readonly kind: "blocks";
  readonly rows: readonly TestRow[];
  readonly settings: {
    readonly backgroundColor: string;
    readonly width: number;
  };
  readonly version: number;
}

const makeDoc = (rows: readonly TestRow[]) =>
  ({
    kind: "blocks",
    rows,
    settings: { backgroundColor: "#ffffff", width: 600 },
    version: 7,
  }) satisfies TestVisualDoc;

const headerRow = (
  lock?: {
    readonly content?: boolean;
    readonly design?: boolean;
  },
  blockOverrides?: {
    readonly content?: string;
    readonly fontSize?: number;
  }
) =>
  ({
    columns: [
      {
        blocks: [
          {
            id: "blk-header",
            props: {
              color: "#ffffff",
              content: blockOverrides?.content ?? "FERNHILL COFFEE",
              fontSize: blockOverrides?.fontSize ?? 18,
            },
            type: "heading",
          },
        ],
        id: "col-header",
        props: {},
        width: 100,
      },
    ],
    id: "row-header",
    props:
      lock === undefined
        ? { backgroundColor: "#111113", syncedRowName: "Header" }
        : { backgroundColor: "#111113", lock, syncedRowName: "Header" },
  }) satisfies TestRow;

const bodyRow = (
  blockLock?: { readonly content?: boolean; readonly design?: boolean },
  text = "Spring harvest"
) =>
  ({
    columns: [
      {
        blocks: [
          {
            id: "blk-body",
            props:
              blockLock === undefined
                ? { color: "#3f3f46", content: text, fontSize: 15 }
                : {
                    color: "#3f3f46",
                    content: text,
                    fontSize: 15,
                    lock: blockLock,
                  },
            type: "text",
          },
          {
            id: "blk-cta",
            props: {
              backgroundColor: "#d4380f",
              href: "https://fernhill.example",
              label: "Shop now",
            },
            type: "button",
          },
        ],
        id: "col-body",
        props: {},
        width: 100,
      },
    ],
    id: "row-body",
    props: { backgroundColor: "#ffffff" },
  }) satisfies TestRow;

const footerRow = (lock?: {
  readonly content?: boolean;
  readonly design?: boolean;
}) =>
  ({
    columns: [
      {
        blocks: [
          {
            id: "blk-footer",
            props: {
              color: "#52525b",
              content: "418 SE Alder St",
              fontSize: 12,
            },
            type: "text",
          },
        ],
        id: "col-footer",
        props: {},
        width: 100,
      },
    ],
    id: "row-footer",
    props:
      lock === undefined
        ? { backgroundColor: "#f4f4f5", syncedRowName: "Footer" }
        : { backgroundColor: "#f4f4f5", lock, syncedRowName: "Footer" },
  }) satisfies TestRow;

describe("locked brand regions validator", () => {
  it("counts and describes row-level and block-level locks", () => {
    const doc = makeDoc([
      headerRow({ content: true, design: true }),
      bodyRow({ design: true }),
      footerRow({ content: false, design: true }),
    ]);

    expect(countLockedRegions(doc)).toBe(3);
    expect(describeLockedRows(doc)).toStrictEqual([
      "Row 1 (Header) (All)",
      "Row 2 (Locked blocks)",
      "Row 3 (Footer) (Design)",
    ]);
  });

  it("allows editing unlocked rows while locked rows remain intact", () => {
    const stored = makeDoc([
      headerRow({ content: true, design: true }),
      bodyRow(undefined, "Original copy"),
      footerRow({ content: true, design: true }),
    ]);

    const incoming = makeDoc([
      headerRow({ content: true, design: true }),
      bodyRow(undefined, "Updated campaign copy"),
      footerRow({ content: true, design: true }),
    ]);

    expect(validateLockedRegions(stored, incoming)).toStrictEqual({ ok: true });
  });

  it("allows content edits inside Design-locked rows but rejects design edits", () => {
    const stored = makeDoc([
      headerRow({ content: false, design: true }),
      bodyRow(),
    ]);

    const contentChanged = makeDoc([
      headerRow({ content: false, design: true }, { content: "FALL EDITION" }),
      bodyRow(),
    ]);

    expect(validateLockedRegions(stored, contentChanged)).toStrictEqual({
      ok: true,
    });

    const designChanged = makeDoc([
      headerRow({ content: false, design: true }, { fontSize: 32 }),
      bodyRow(),
    ]);

    expect(validateLockedRegions(stored, designChanged)).toStrictEqual({
      detail: "Row 1 (Header) is locked by an organization admin.",
      lockedRows: ["Row 1 (Header)"],
      ok: false,
    });
  });

  it("rejects content edits, row deletion, and row reordering on All-locked rows", () => {
    const stored = makeDoc([
      headerRow({ content: true, design: true }),
      bodyRow(),
      footerRow({ content: true, design: true }),
    ]);

    const editedHeader = makeDoc([
      headerRow({ content: true, design: true }, { content: "HACKED BRAND" }),
      bodyRow(),
      footerRow({ content: true, design: true }),
    ]);

    const deletedFooter = makeDoc([
      headerRow({ content: true, design: true }),
      bodyRow(),
    ]);

    const reordered = makeDoc([
      footerRow({ content: true, design: true }),
      bodyRow(),
      headerRow({ content: true, design: true }),
    ]);

    expect({
      deleted: validateLockedRegions(stored, deletedFooter),
      edited: validateLockedRegions(stored, editedHeader),
      reordered: validateLockedRegions(stored, reordered).ok,
    }).toStrictEqual({
      deleted: {
        detail: "Row 3 (Footer) is locked by an organization admin.",
        lockedRows: ["Row 3 (Footer)"],
        ok: false,
      },
      edited: {
        detail: "Row 1 (Header) is locked by an organization admin.",
        lockedRows: ["Row 1 (Header)"],
        ok: false,
      },
      reordered: false,
    });
  });

  it("rejects lock escalation, lock downgrade, and block-level tampering", () => {
    const stored = makeDoc([
      headerRow({ content: true, design: true }),
      bodyRow({ content: true, design: true }),
    ]);

    const downgraded = makeDoc([
      headerRow({ content: false, design: false }),
      bodyRow({ content: true, design: true }),
    ]);

    const escalatedNewRow = makeDoc([
      headerRow({ content: true, design: true }),
      bodyRow({ content: true, design: true }),
      footerRow({ content: true, design: true }),
    ]);

    const tamperedBlock = makeDoc([
      headerRow({ content: true, design: true }),
      bodyRow({ content: true, design: true }, "Tampered locked block"),
    ]);

    expect({
      downgraded: validateLockedRegions(stored, downgraded).ok,
      escalated: validateLockedRegions(stored, escalatedNewRow).ok,
      tamperedBlock: validateLockedRegions(stored, tamperedBlock),
    }).toStrictEqual({
      downgraded: false,
      escalated: false,
      tamperedBlock: {
        detail: "Row 2 is locked by an organization admin.",
        lockedRows: ["Row 2"],
        ok: false,
      },
    });
  });

  it("rejects format switches (incoming null) when stored visual document has locks", () => {
    const stored = makeDoc([headerRow({ content: true, design: true })]);

    expect(validateLockedRegions(stored, null)).toStrictEqual({
      detail: "Row 1 (Header) is locked by an organization admin.",
      lockedRows: ["Row 1 (Header)"],
      ok: false,
    });
  });

  it("restores locked rows while preserving edits to unlocked rows", () => {
    const stored = makeDoc([
      headerRow({ content: true, design: true }),
      bodyRow(undefined, "Original unlocked copy"),
      footerRow({ content: true, design: true }),
    ]);

    const incoming = makeDoc([
      headerRow({ content: true, design: true }, { content: "TAMPERED" }),
      bodyRow(undefined, "Member edited unlocked copy"),
    ]);

    const restored = restoreLockedRegions(stored, incoming);

    expect({
      body: restored.rows[1]?.columns[0]?.blocks[0]?.props.content,
      footer: restored.rows[2]?.columns[0]?.blocks[0]?.props.content,
      header: restored.rows[0]?.columns[0]?.blocks[0]?.props.content,
      validation: validateLockedRegions(stored, restored),
    }).toStrictEqual({
      body: "Member edited unlocked copy",
      footer: "418 SE Alder St",
      header: "FERNHILL COFFEE",
      validation: { ok: true },
    });
  });

  it("strips syncedRowId and syncedRowName while preserving lock configs", () => {
    const doc = {
      kind: "blocks",
      rows: [
        {
          columns: [],
          id: "row-header",
          props: {
            backgroundColor: "#111113",
            lock: { content: true, design: true },
            syncedRowId: "blk_01h455vb4pex5vsknk084sn02q",
            syncedRowName: "Header",
          },
        },
      ],
      settings: { backgroundColor: "#ffffff", width: 600 },
      version: 7,
    } satisfies TemplateDocumentValue;

    const stripped = stripSyncedRowReferences(doc);
    const serialized = JSON.stringify(stripped);

    expect({
      hasLock: serialized.includes('"lock":{"content":true,"design":true}'),
      hasSyncedId: serialized.includes("syncedRowId"),
      hasSyncedName: serialized.includes("syncedRowName"),
    }).toStrictEqual({
      hasLock: true,
      hasSyncedId: false,
      hasSyncedName: false,
    });
  });

  it("blocks non-admin mutations to content-locked blocks inside document.translations and restores them while keeping unlocked translations", () => {
    const stored: TemplateDocumentValue = {
      kind: "blocks",
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-locked",
                  props: { content: "Brand header" },
                  type: "heading",
                },
              ],
              id: "col-1",
              props: {},
              width: 100,
            },
          ],
          id: "row-header",
          props: { lock: { content: true, design: true } },
        },
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-body",
                  props: { content: "Body copy" },
                  type: "text",
                },
              ],
              id: "col-2",
              props: {},
              width: 100,
            },
          ],
          id: "row-body",
          props: {},
        },
      ],
      settings: { backgroundColor: "#ffffff", width: 600 },
      translations: {
        de: {
          blocks: {
            "blk-body": { label: "Alt" },
            "blk-locked": { label: "Marken-Kopfzeile" },
          },
        },
      },
      version: 7,
    };

    const allowedEdit: TemplateDocumentValue = {
      ...stored,
      translations: {
        de: {
          blocks: {
            "blk-body": { label: "Neu" },
            "blk-locked": { label: "Marken-Kopfzeile" },
          },
        },
      },
    };

    expect(validateLockedRegions(stored, allowedEdit).ok).toBeTruthy();

    const tamperedTranslation: TemplateDocumentValue = {
      ...stored,
      translations: {
        de: {
          blocks: {
            "blk-body": { label: "Neu" },
            "blk-locked": { label: "Manipuliert" },
          },
        },
      },
    };

    const rejected = validateLockedRegions(stored, tamperedTranslation);

    expect(rejected.ok).toBeFalsy();

    const restored = restoreLockedRegions(stored, tamperedTranslation);
    const serializedRestored = JSON.stringify(restored);

    expect({
      containsRestoredLocked: serializedRestored.includes("Marken-Kopfzeile"),
      containsTampered: serializedRestored.includes("Manipuliert"),
      containsUnlockedEdit: serializedRestored.includes('"label":"Neu"'),
      valid: validateLockedRegions(stored, restored).ok,
    }).toStrictEqual({
      containsRestoredLocked: true,
      containsTampered: false,
      containsUnlockedEdit: true,
      valid: true,
    });
  });
});
