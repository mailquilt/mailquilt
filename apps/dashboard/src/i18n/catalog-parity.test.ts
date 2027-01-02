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

  it("keeps French suppression terminology distinct from deletion false friends across all namespaces", async () => {
    resetLocaleLoaderCache();

    const loadedFrench = await Promise.all(
      I18N_NAMESPACES.map(async (namespace) => ({
        catalog: await loadLocaleNamespace("fr", namespace),
        namespace,
      }))
    );

    const frenchByNamespace = new Map(
      loadedFrench.map(({ catalog, namespace }) => [
        namespace,
        new Map<string, string>(Object.entries(catalog)),
      ])
    );

    const falseFriends: string[] = [];

    for (const namespace of I18N_NAMESPACES) {
      const frCatalog = frenchByNamespace.get(namespace);
      const sourceEntries = Object.entries(EN_BASE_CATALOGS[namespace]);

      for (const [key, sourceValue] of sourceEntries) {
        const isSuppressionKey =
          /suppress/iu.test(key) || /suppress/iu.test(sourceValue);

        if (!isSuppressionKey) {
          continue;
        }

        const frValue = frCatalog?.get(key) ?? "";
        const visibleText = frValue.replaceAll(/\{[^}]+\}/gu, "");

        if (/supprim|suppres/iu.test(visibleText)) {
          falseFriends.push(`fr.${namespace}.${key}: ${frValue}`);
        }
      }
    }

    expect({
      actionDeleteContact: frenchByNamespace
        .get("audience")
        ?.get("actionDeleteContact"),
      commonDelete: frenchByNamespace.get("common")?.get("delete"),
      falseFriends,
      orgTransactionalImmediateRedact: frenchByNamespace
        .get("settings")
        ?.get("orgTransactionalImmediateRedact"),
    }).toStrictEqual({
      actionDeleteContact: "Supprimer le contact",
      commonDelete: "Supprimer",
      falseFriends: [],
      orgTransactionalImmediateRedact: "Suppression immédiate à la livraison",
    });
  });

  it("preserves the elapsed-waits warning clause in automationsPausedNotice across all shipped locales", async () => {
    resetLocaleLoaderCache();

    const elapsedWaitClauseByLocale = {
      de: /abgelaufene wartezeiten/iu,
      en: /elapsed waits/iu,
      es: /esperas transcurridas/iu,
      fr: /délais écoulés/iu,
      it: /attese trascorse/iu,
      pt: /esperas decorridas/iu,
    } as const;

    const sendingCatalogs = await Promise.all(
      DASHBOARD_UI_LOCALES.map(async (locale) => ({
        catalog: await loadLocaleNamespace(locale, "sending"),
        locale,
      }))
    );

    const missingElapsedWaitClause: string[] = [];

    for (const { catalog, locale } of sendingCatalogs) {
      const notice = catalog.automationsPausedNotice ?? "";

      const sentenceCount = notice
        .split(".")
        .map((part) => part.trim())
        .filter((part) => part !== "").length;

      const clausePattern = elapsedWaitClauseByLocale[locale];

      if (sentenceCount < 2 || !clausePattern.test(notice)) {
        missingElapsedWaitClause.push(`${locale}: ${notice}`);
      }
    }

    expect(missingElapsedWaitClause).toStrictEqual([]);
  });
});
