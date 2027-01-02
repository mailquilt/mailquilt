import { DASHBOARD_UI_LOCALES } from "@repo/domain";
import { describe, expect, it } from "vitest";

import { loadLocaleNamespace, resetLocaleLoaderCache } from "./loader.ts";
import {
  EN_BASE_CATALOGS,
  extractPlaceholderNames,
  I18N_NAMESPACES,
} from "./namespaces.ts";

describe("dashboard i18n catalog key and placeholder parity", () => {
  it("enforces 100% key parity, non-empty values, and matching {placeholders} across all 6 shipped locales and every namespace", async () => {
    resetLocaleLoaderCache();

    const pairs = I18N_NAMESPACES.flatMap((namespace) =>
      DASHBOARD_UI_LOCALES.map((locale) => ({ locale, namespace }))
    );

    const loadedPairs = await Promise.all(
      pairs.map(async ({ locale, namespace }) => ({
        catalog: await loadLocaleNamespace(locale, namespace),
        locale,
        namespace,
      }))
    );

    const missingKeys: string[] = [];
    const extraKeys: string[] = [];
    const emptyValues: string[] = [];
    const placeholderMismatches: string[] = [];

    for (const namespace of I18N_NAMESPACES) {
      const sourceEntries = Object.entries(EN_BASE_CATALOGS[namespace]);

      for (const [key, value] of sourceEntries) {
        if (value.trim() === "") {
          emptyValues.push(`en.${namespace}.${key}`);
        }
      }
    }

    for (const { catalog, locale, namespace } of loadedPairs) {
      const sourceMap = new Map<string, string>(
        Object.entries(EN_BASE_CATALOGS[namespace])
      );

      const loadedMap = new Map<string, string>(Object.entries(catalog));

      for (const [key, sourceValue] of sourceMap) {
        const value = loadedMap.get(key);

        if (value === undefined) {
          missingKeys.push(`${locale}.${namespace}.${key}`);
          continue;
        }

        if (value.trim() === "") {
          emptyValues.push(`${locale}.${namespace}.${key}`);
        }

        const expectedPlaceholders = extractPlaceholderNames(sourceValue);
        const actualPlaceholders = extractPlaceholderNames(value);

        const mismatch =
          expectedPlaceholders.size !== actualPlaceholders.size ||
          [...expectedPlaceholders].some(
            (placeholder) => !actualPlaceholders.has(placeholder)
          );

        if (mismatch) {
          placeholderMismatches.push(
            `${locale}.${namespace}.${key}: expected [${[...expectedPlaceholders].join(", ")}], got [${[...actualPlaceholders].join(", ")}]`
          );
        }
      }

      for (const key of loadedMap.keys()) {
        if (!sourceMap.has(key)) {
          extraKeys.push(`${locale}.${namespace}.${key}`);
        }
      }
    }

    expect({
      emptyValues,
      extraKeys,
      missingKeys,
      placeholderMismatches,
    }).toStrictEqual({
      emptyValues: [],
      extraKeys: [],
      missingKeys: [],
      placeholderMismatches: [],
    });
  });
});
