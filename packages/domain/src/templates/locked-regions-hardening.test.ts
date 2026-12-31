import { describe, expect, it } from "vitest";

import { isJsonRecord } from "../shared/no-nul-characters.ts";
import {
  restoreLockedRegions,
  validateLockedRegions,
} from "./locked-regions.ts";
import type { TemplateDocumentValue } from "./template-document.ts";

const getFirstRowColumnWidths = (doc: TemplateDocumentValue) => {
  const { rows } = doc;

  if (!Array.isArray(rows) || rows.length === 0) {
    return [];
  }

  const [firstRow] = rows;

  if (!isJsonRecord(firstRow) || !Array.isArray(firstRow.columns)) {
    return [];
  }

  const widths: { readonly id: unknown; readonly width: unknown }[] = [];

  for (const col of firstRow.columns) {
    if (isJsonRecord(col)) {
      widths.push({ id: col.id, width: col.width });
    }
  }

  return widths;
};

describe("locked brand regions hardening", () => {
  it("blocks non-admin visibility/control mutations on unlocked rows containing locked blocks and restores them", () => {
    const mixedRow = {
      columns: [
        {
          blocks: [
            {
              id: "blk-locked",
              props: {
                content: "MANDATORY DISCLOSURE",
                lock: { content: true, design: true },
              },
              type: "text",
            },
            {
              id: "blk-open",
              props: { content: "Editable copy" },
              type: "text",
            },
          ],
          id: "col-1",
          props: {},
          width: 100,
        },
      ],
      id: "row-mixed",
      props: { backgroundColor: "#ffffff" },
    };

    const freeRow = {
      columns: [
        {
          blocks: [
            {
              id: "blk-unlocked-row",
              props: { content: "Free row" },
              type: "text",
            },
          ],
          id: "col-2",
          props: {},
          width: 100,
        },
      ],
      id: "row-free",
      props: { backgroundColor: "#ffffff" },
    };

    const stored: TemplateDocumentValue = {
      kind: "blocks",
      rows: [mixedRow, freeRow],
      settings: { backgroundColor: "#ffffff", width: 600 },
      version: 7,
    };

    const withCondition: TemplateDocumentValue = {
      ...stored,
      rows: [
        {
          ...mixedRow,
          props: {
            backgroundColor: "#ffffff",
            condition: {
              match: "all",
              rules: [{ field: "x_never", operator: "equals", value: "1" }],
            },
          },
        },
        freeRow,
      ],
    };

    const withLoop: TemplateDocumentValue = {
      ...stored,
      rows: [
        {
          ...mixedRow,
          props: {
            backgroundColor: "#ffffff",
            loop: { collection: "empty_items", itemAlias: "item" },
          },
        },
        freeRow,
      ],
    };

    const withShowOn: TemplateDocumentValue = {
      ...stored,
      rows: [
        {
          ...mixedRow,
          props: {
            backgroundColor: "#ffffff",
            showOn: "phone",
          },
        },
        freeRow,
      ],
    };

    const freeRowConditionAllowed: TemplateDocumentValue = {
      ...stored,
      rows: [
        {
          ...mixedRow,
          props: { backgroundColor: "#f4f4f5" },
        },
        {
          ...freeRow,
          props: {
            backgroundColor: "#ffffff",
            condition: {
              match: "all",
              rules: [{ field: "vip", operator: "equals", value: "true" }],
            },
            showOn: "desktop",
          },
        },
      ],
    };

    expect({
      conditionRejected: validateLockedRegions(stored, withCondition).ok,
      freeRowAllowed: validateLockedRegions(stored, freeRowConditionAllowed).ok,
      loopRejected: validateLockedRegions(stored, withLoop).ok,
      showOnRejected: validateLockedRegions(stored, withShowOn).ok,
    }).toStrictEqual({
      conditionRejected: false,
      freeRowAllowed: true,
      loopRejected: false,
      showOnRejected: false,
    });

    const restored = restoreLockedRegions(stored, withCondition);

    expect(validateLockedRegions(stored, restored)).toStrictEqual({ ok: true });
    expect(JSON.stringify(restored)).not.toContain("x_never");
  });

  it("blocks condition, showOn, and customType mutations on content-locked blocks and content-locked rows", () => {
    const firstRow = {
      columns: [
        {
          blocks: [
            {
              id: "blk-content-locked",
              props: {
                color: "#111113",
                content: "MANDATORY DISCLOSURE",
                fontSize: 14,
                lock: { content: true, design: false },
              },
              type: "text",
            },
            {
              id: "blk-custom-locked",
              props: {
                customType: "countdown",
                data: { targetDate: "2026-12-31T00:00:00Z" },
                lock: { content: true, design: false },
              },
              type: "custom",
            },
          ],
          id: "col-1",
          props: {},
          width: 100,
        },
      ],
      id: "row-1",
      props: {},
    };

    const contentLockedRow = {
      columns: [
        {
          blocks: [
            {
              id: "blk-in-content-row",
              props: { color: "#111113", content: "Legal footer" },
              type: "text",
            },
          ],
          id: "col-2",
          props: {},
          width: 100,
        },
      ],
      id: "row-content-locked",
      props: { lock: { content: true, design: false } },
    };

    const stored: TemplateDocumentValue = {
      kind: "blocks",
      rows: [firstRow, contentLockedRow],
      settings: { backgroundColor: "#ffffff", width: 600 },
      version: 7,
    };

    const withBlockCondition: TemplateDocumentValue = {
      ...stored,
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-content-locked",
                  props: {
                    color: "#111113",
                    condition: {
                      match: "all",
                      rules: [
                        { field: "x_never", operator: "equals", value: "1" },
                      ],
                    },
                    content: "MANDATORY DISCLOSURE",
                    fontSize: 14,
                    lock: { content: true, design: false },
                  },
                  type: "text",
                },
                {
                  id: "blk-custom-locked",
                  props: {
                    customType: "countdown",
                    data: { targetDate: "2026-12-31T00:00:00Z" },
                    lock: { content: true, design: false },
                  },
                  type: "custom",
                },
              ],
              id: "col-1",
              props: {},
              width: 100,
            },
          ],
          id: "row-1",
          props: {},
        },
        contentLockedRow,
      ],
    };

    const withBlockShowOn: TemplateDocumentValue = {
      ...stored,
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-content-locked",
                  props: {
                    color: "#111113",
                    content: "MANDATORY DISCLOSURE",
                    fontSize: 14,
                    lock: { content: true, design: false },
                    showOn: "desktop",
                  },
                  type: "text",
                },
                {
                  id: "blk-custom-locked",
                  props: {
                    customType: "countdown",
                    data: { targetDate: "2026-12-31T00:00:00Z" },
                    lock: { content: true, design: false },
                  },
                  type: "custom",
                },
              ],
              id: "col-1",
              props: {},
              width: 100,
            },
          ],
          id: "row-1",
          props: {},
        },
        contentLockedRow,
      ],
    };

    const withTamperedCustomType: TemplateDocumentValue = {
      ...stored,
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-content-locked",
                  props: {
                    color: "#111113",
                    content: "MANDATORY DISCLOSURE",
                    fontSize: 14,
                    lock: { content: true, design: false },
                  },
                  type: "text",
                },
                {
                  id: "blk-custom-locked",
                  props: {
                    customType: "x_removed",
                    data: { targetDate: "2026-12-31T00:00:00Z" },
                    lock: { content: true, design: false },
                  },
                  type: "custom",
                },
              ],
              id: "col-1",
              props: {},
              width: 100,
            },
          ],
          id: "row-1",
          props: {},
        },
        contentLockedRow,
      ],
    };

    const withContentRowCondition: TemplateDocumentValue = {
      ...stored,
      rows: [
        firstRow,
        {
          ...contentLockedRow,
          props: {
            condition: {
              match: "all",
              rules: [{ field: "x_never", operator: "equals", value: "1" }],
            },
            lock: { content: true, design: false },
          },
        },
      ],
    };

    const allowedDesignEdit: TemplateDocumentValue = {
      ...stored,
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-content-locked",
                  props: {
                    color: "#2563eb",
                    content: "MANDATORY DISCLOSURE",
                    fontSize: 16,
                    lock: { content: true, design: false },
                  },
                  type: "text",
                },
                {
                  id: "blk-custom-locked",
                  props: {
                    customType: "countdown",
                    data: { targetDate: "2026-12-31T00:00:00Z" },
                    lock: { content: true, design: false },
                  },
                  type: "custom",
                },
              ],
              id: "col-1",
              props: {},
              width: 100,
            },
          ],
          id: "row-1",
          props: {},
        },
        contentLockedRow,
      ],
    };

    expect({
      allowedDesign: validateLockedRegions(stored, allowedDesignEdit).ok,
      blockConditionRejected: validateLockedRegions(stored, withBlockCondition)
        .ok,
      blockShowOnRejected: validateLockedRegions(stored, withBlockShowOn).ok,
      contentRowConditionRejected: validateLockedRegions(
        stored,
        withContentRowCondition
      ).ok,
      customTypeRejected: validateLockedRegions(stored, withTamperedCustomType)
        .ok,
    }).toStrictEqual({
      allowedDesign: true,
      blockConditionRejected: false,
      blockShowOnRejected: false,
      contentRowConditionRejected: false,
      customTypeRejected: false,
    });

    const restoredCustom = restoreLockedRegions(stored, withTamperedCustomType);
    const restoredCond = restoreLockedRegions(stored, withBlockCondition);

    expect({
      condRestoredValid: validateLockedRegions(stored, restoredCond).ok,
      customRestoredValid: validateLockedRegions(stored, restoredCustom).ok,
      customTypeRestored: JSON.stringify(restoredCustom).includes(
        '"customType":"countdown"'
      ),
    }).toStrictEqual({
      condRestoredValid: true,
      customRestoredValid: true,
      customTypeRestored: true,
    });
  });

  it("protects column width, props, and column order for columns holding locked blocks inside unlocked rows", () => {
    const stored: TemplateDocumentValue = {
      kind: "blocks",
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-locked",
                  props: {
                    content: "Brand logo",
                    lock: { content: true, design: true },
                  },
                  type: "text",
                },
              ],
              id: "col-locked",
              props: { backgroundColor: "#ffffff", paddingTop: 12 },
              width: 50,
            },
            {
              blocks: [
                {
                  id: "blk-unlocked",
                  props: { content: "Editable blurb" },
                  type: "text",
                },
              ],
              id: "col-open",
              props: { backgroundColor: "#ffffff" },
              width: 50,
            },
          ],
          id: "row-two-col",
          props: {},
        },
      ],
      settings: { backgroundColor: "#ffffff", width: 600 },
      version: 7,
    };

    const shrunkWidth: TemplateDocumentValue = {
      ...stored,
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-locked",
                  props: {
                    content: "Brand logo",
                    lock: { content: true, design: true },
                  },
                  type: "text",
                },
              ],
              id: "col-locked",
              props: { backgroundColor: "#ffffff", paddingTop: 12 },
              width: 1,
            },
            {
              blocks: [
                {
                  id: "blk-unlocked",
                  props: { content: "Editable blurb" },
                  type: "text",
                },
              ],
              id: "col-open",
              props: { backgroundColor: "#ffffff" },
              width: 99,
            },
          ],
          id: "row-two-col",
          props: {},
        },
      ],
    };

    const alteredColumnProps: TemplateDocumentValue = {
      ...stored,
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-locked",
                  props: {
                    content: "Brand logo",
                    lock: { content: true, design: true },
                  },
                  type: "text",
                },
              ],
              id: "col-locked",
              props: { backgroundColor: "#000000", paddingTop: 0 },
              width: 50,
            },
            {
              blocks: [
                {
                  id: "blk-unlocked",
                  props: { content: "Editable blurb" },
                  type: "text",
                },
              ],
              id: "col-open",
              props: { backgroundColor: "#ffffff" },
              width: 50,
            },
          ],
          id: "row-two-col",
          props: {},
        },
      ],
    };

    const reorderedColumns: TemplateDocumentValue = {
      ...stored,
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-unlocked",
                  props: { content: "Editable blurb" },
                  type: "text",
                },
              ],
              id: "col-open",
              props: { backgroundColor: "#ffffff" },
              width: 50,
            },
            {
              blocks: [
                {
                  id: "blk-locked",
                  props: {
                    content: "Brand logo",
                    lock: { content: true, design: true },
                  },
                  type: "text",
                },
              ],
              id: "col-locked",
              props: { backgroundColor: "#ffffff", paddingTop: 12 },
              width: 50,
            },
          ],
          id: "row-two-col",
          props: {},
        },
      ],
    };

    expect({
      propsRejected: validateLockedRegions(stored, alteredColumnProps).ok,
      reorderRejected: validateLockedRegions(stored, reorderedColumns).ok,
      widthRejected: validateLockedRegions(stored, shrunkWidth).ok,
    }).toStrictEqual({
      propsRejected: false,
      reorderRejected: false,
      widthRejected: false,
    });

    const restoredWidth = restoreLockedRegions(stored, shrunkWidth);
    const restoredProps = restoreLockedRegions(stored, alteredColumnProps);
    const restoredOrder = restoreLockedRegions(stored, reorderedColumns);

    expect({
      orderValid: validateLockedRegions(stored, restoredOrder).ok,
      propsValid: validateLockedRegions(stored, restoredProps).ok,
      restoredWidths: getFirstRowColumnWidths(restoredWidth),
      widthValid: validateLockedRegions(stored, restoredWidth).ok,
    }).toStrictEqual({
      orderValid: true,
      propsValid: true,
      restoredWidths: [
        { id: "col-locked", width: 50 },
        { id: "col-open", width: 50 },
      ],
      widthValid: true,
    });
  });

  it("rebalances unlocked column widths to sum to 100 and falls back to stored layout when columns exceed 4 or cannot fit >= 1", () => {
    const storedTwoCol: TemplateDocumentValue = {
      kind: "blocks",
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-locked",
                  props: {
                    content: "Brand logo",
                    lock: { content: true, design: true },
                  },
                  type: "text",
                },
              ],
              id: "col-locked",
              props: {},
              width: 50,
            },
            {
              blocks: [
                {
                  id: "blk-open",
                  props: { content: "Original copy" },
                  type: "text",
                },
              ],
              id: "col-open",
              props: {},
              width: 50,
            },
          ],
          id: "row-two-col",
          props: {},
        },
      ],
      settings: { backgroundColor: "#ffffff", width: 600 },
      version: 7,
    };

    const deletedLockedAndAddedOne: TemplateDocumentValue = {
      ...storedTwoCol,
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-open",
                  props: { content: "Member edited copy" },
                  type: "text",
                },
              ],
              id: "col-open",
              props: {},
              width: 1,
            },
            {
              blocks: [
                {
                  id: "blk-extra",
                  props: { content: "Added column" },
                  type: "text",
                },
              ],
              id: "col-new",
              props: {},
              width: 99,
            },
          ],
          id: "row-two-col",
          props: {},
        },
      ],
    };

    const deletedLockedAndAddedThree: TemplateDocumentValue = {
      ...storedTwoCol,
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-open",
                  props: { content: "Kept edit on fallback" },
                  type: "text",
                },
              ],
              id: "col-open",
              props: {},
              width: 25,
            },
            { blocks: [], id: "col-extra-1", props: {}, width: 25 },
            { blocks: [], id: "col-extra-2", props: {}, width: 25 },
            { blocks: [], id: "col-extra-3", props: {}, width: 25 },
          ],
          id: "row-two-col",
          props: {},
        },
      ],
    };

    const deletedAllUnlocked: TemplateDocumentValue = {
      ...storedTwoCol,
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-locked",
                  props: {
                    content: "Brand logo",
                    lock: { content: true, design: true },
                  },
                  type: "text",
                },
              ],
              id: "col-locked",
              props: {},
              width: 100,
            },
          ],
          id: "row-two-col",
          props: {},
        },
      ],
    };

    const storedTightLocked: TemplateDocumentValue = {
      kind: "blocks",
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-locked",
                  props: {
                    content: "Wide locked banner",
                    lock: { content: true, design: true },
                  },
                  type: "text",
                },
              ],
              id: "col-locked",
              props: {},
              width: 99,
            },
            {
              blocks: [
                {
                  id: "blk-open",
                  props: { content: "Tiny unlocked note" },
                  type: "text",
                },
              ],
              id: "col-open",
              props: {},
              width: 1,
            },
          ],
          id: "row-tight",
          props: {},
        },
      ],
      settings: { backgroundColor: "#ffffff", width: 600 },
      version: 7,
    };

    const tightWithExtraCol: TemplateDocumentValue = {
      ...storedTightLocked,
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-locked",
                  props: {
                    content: "Wide locked banner",
                    lock: { content: true, design: true },
                  },
                  type: "text",
                },
              ],
              id: "col-locked",
              props: {},
              width: 50,
            },
            {
              blocks: [
                {
                  id: "blk-open",
                  props: { content: "Updated tiny note" },
                  type: "text",
                },
              ],
              id: "col-open",
              props: {},
              width: 25,
            },
            { blocks: [], id: "col-extra", props: {}, width: 25 },
          ],
          id: "row-tight",
          props: {},
        },
      ],
    };

    const restoredSkewed = restoreLockedRegions(
      storedTwoCol,
      deletedLockedAndAddedOne
    );

    const restoredTooMany = restoreLockedRegions(
      storedTwoCol,
      deletedLockedAndAddedThree
    );

    const restoredNoUnlocked = restoreLockedRegions(
      storedTwoCol,
      deletedAllUnlocked
    );

    const restoredTight = restoreLockedRegions(
      storedTightLocked,
      tightWithExtraCol
    );

    expect({
      noUnlockedWidths: getFirstRowColumnWidths(restoredNoUnlocked),
      skewedValid: validateLockedRegions(storedTwoCol, restoredSkewed).ok,
      skewedWidths: getFirstRowColumnWidths(restoredSkewed),
      tightEditPreserved:
        JSON.stringify(restoredTight).includes("Updated tiny note"),
      tightValid: validateLockedRegions(storedTightLocked, restoredTight).ok,
      tightWidths: getFirstRowColumnWidths(restoredTight),
      tooManyEditPreserved: JSON.stringify(restoredTooMany).includes(
        "Kept edit on fallback"
      ),
      tooManyValid: validateLockedRegions(storedTwoCol, restoredTooMany).ok,
      tooManyWidths: getFirstRowColumnWidths(restoredTooMany),
    }).toStrictEqual({
      noUnlockedWidths: [
        { id: "col-locked", width: 50 },
        { id: "col-open", width: 50 },
      ],
      skewedValid: true,
      skewedWidths: [
        { id: "col-locked", width: 50 },
        { id: "col-open", width: 1 },
        { id: "col-new", width: 49 },
      ],
      tightEditPreserved: true,
      tightValid: true,
      tightWidths: [
        { id: "col-locked", width: 99 },
        { id: "col-open", width: 1 },
      ],
      tooManyEditPreserved: true,
      tooManyValid: true,
      tooManyWidths: [
        { id: "col-locked", width: 50 },
        { id: "col-open", width: 50 },
      ],
    });
  });

  it("blocks non-admin modifications to settings.plainText and translations[locale].plainText on locked documents and restores them", () => {
    const stored: TemplateDocumentValue = {
      kind: "blocks",
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-locked",
                  props: { content: "Official header" },
                  type: "heading",
                },
              ],
              id: "col-1",
              props: {},
              width: 100,
            },
          ],
          id: "row-header",
          props: {
            lock: { content: false, design: true },
            syncedRowName: "Header",
          },
        },
      ],
      settings: { backgroundColor: "#ffffff", width: 600 },
      translations: {
        fr: {
          plainText: "Version officielle",
        },
      },
      version: 7,
    };

    const spoofedSettingsPlainText: TemplateDocumentValue = {
      ...stored,
      settings: {
        backgroundColor: "#ffffff",
        plainText: "SPOOFED PLAIN TEXT",
        width: 600,
      },
    };

    const spoofedLocalePlainText: TemplateDocumentValue = {
      ...stored,
      translations: {
        de: { plainText: "SPOOFED DE" },
        fr: { plainText: "Version officielle" },
      },
    };

    const deletedLocalePlainText: TemplateDocumentValue = {
      ...stored,
      translations: {
        fr: {},
      },
    };

    const unlockedDoc: TemplateDocumentValue = {
      kind: "blocks",
      rows: [
        {
          columns: [
            {
              blocks: [
                {
                  id: "blk-free",
                  props: { content: "Hello" },
                  type: "text",
                },
              ],
              id: "col-1",
              props: {},
              width: 100,
            },
          ],
          id: "row-1",
          props: {},
        },
      ],
      settings: { backgroundColor: "#ffffff", width: 600 },
      version: 7,
    };

    const unlockedWithPlainText: TemplateDocumentValue = {
      ...unlockedDoc,
      settings: {
        backgroundColor: "#ffffff",
        plainText: "Allowed on unlocked doc",
        width: 600,
      },
    };

    expect({
      deletedLocaleRejected: validateLockedRegions(
        stored,
        deletedLocalePlainText
      ).ok,
      spoofedLocaleRejected: validateLockedRegions(
        stored,
        spoofedLocalePlainText
      ).ok,
      spoofedSettingsRejected: validateLockedRegions(
        stored,
        spoofedSettingsPlainText
      ),
      unlockedAllowed: validateLockedRegions(unlockedDoc, unlockedWithPlainText)
        .ok,
    }).toStrictEqual({
      deletedLocaleRejected: false,
      spoofedLocaleRejected: false,
      spoofedSettingsRejected: {
        detail: "Row 1 (Header) is locked by an organization admin.",
        lockedRows: ["Row 1 (Header)"],
        ok: false,
      },
      unlockedAllowed: true,
    });

    const restoredSettings = restoreLockedRegions(
      stored,
      spoofedSettingsPlainText
    );

    const restoredLocale = restoreLockedRegions(stored, spoofedLocalePlainText);

    const restoredDeleted = restoreLockedRegions(
      stored,
      deletedLocalePlainText
    );

    expect({
      deletedRestoredOk: validateLockedRegions(stored, restoredDeleted).ok,
      localeRestoredOk: validateLockedRegions(stored, restoredLocale).ok,
      settingsRestoredOk: validateLockedRegions(stored, restoredSettings).ok,
      spoofedDeRemoved: !JSON.stringify(restoredLocale).includes("SPOOFED DE"),
      spoofedSettingsRemoved:
        !JSON.stringify(restoredSettings).includes("SPOOFED PLAIN TEXT"),
    }).toStrictEqual({
      deletedRestoredOk: true,
      localeRestoredOk: true,
      settingsRestoredOk: true,
      spoofedDeRemoved: true,
      spoofedSettingsRemoved: true,
    });
  });
});
