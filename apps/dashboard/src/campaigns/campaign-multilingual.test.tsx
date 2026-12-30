import { createEmail } from "@mailquilt/core";
import type { SegmentDefinition } from "@repo/domain";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  compileDraftRule,
  definitionToDraft,
  summarizeSegmentDefinition,
} from "../audience/segments/segment-summary.ts";
import { LocaleMultilingualBar } from "../i18n/locale-ui.tsx";
import {
  addCampaignLocaleVariant,
  removeCampaignLocaleVariant,
  setCampaignDefaultLocale,
  validateStudioFields,
} from "./campaign-studio-state.ts";
import type { CampaignStudioDraft } from "./campaign-studio-state.ts";

const makeDraft = (overrides: Partial<CampaignStudioDraft> = {}) =>
  ({
    abAxis: "subject_preheader",
    abEnabled: false,
    abEvaluationWindowHours: 4,
    abExtraVariants: [],
    abSamplePercent: 20,
    abVariantBDocument: createEmail(),
    abVariantBFormat: "visual",
    abVariantBHtml: "",
    abVariantBMarkdown: "",
    abVariantBPreheader: "",
    abVariantBSubject: "",
    abWinningMetric: "manual",
    defaultLocale: "en",
    document: createEmail(),
    excludedListIds: [],
    excludedSegmentIds: [],
    format: "html",
    fromEmail: "hello@fernhill.example",
    fromName: "Fernhill Coffee",
    html: "<p>Hello world</p>",
    listIds: [],
    localeVariants: [],
    markdown: "",
    preheader: "",
    providerConnectionId: null,
    replyTo: "",
    sampleFirst: false,
    segmentIds: [],
    subject: "Autumn harvest",
    trackClicks: false,
    trackOpens: false,
    utmCampaign: "",
    utmContent: "",
    utmEnabled: false,
    utmMedium: "email",
    utmOverwriteExisting: false,
    utmSource: "mailquilt",
    utmTerm: "",
    warmupCustomLimits: "",
    warmupEnabled: false,
    warmupIntervalHours: "24",
    warmupPreset: "standard",
    ...overrides,
  }) satisfies CampaignStudioDraft;

describe("multilingual campaign studio state and UI", () => {
  it("adds, promotes to default, and removes locale variants while validating mutual exclusion with A/B tests", () => {
    const withDe = addCampaignLocaleVariant(makeDraft(), "de");

    const errorsMissingSubject = validateStudioFields(withDe);

    const conflictErrors = validateStudioFields({
      ...withDe,
      abEnabled: true,
      abVariantBSubject: "Variant B",
    });

    expect({
      hasConflict: conflictErrors.localeConflict !== undefined,
      hasMissingSubject:
        errorsMissingSubject.localeVariants?.de?.subject !== undefined,
      locales: withDe.localeVariants.map((variant) => variant.locale),
    }).toStrictEqual({
      hasConflict: true,
      hasMissingSubject: true,
      locales: ["de"],
    });

    const withDeFilled: CampaignStudioDraft = {
      ...withDe,
      localeVariants: [
        {
          html: "<p>Hallo</p>",
          locale: "de",
          markdown: "",
          preheader: "Frisch",
          subject: "Herbsternte",
        },
      ],
    };

    const promoted = setCampaignDefaultLocale(withDeFilled, "de");
    const removed = removeCampaignLocaleVariant(promoted, "en");

    expect({
      promotedDefault: promoted.defaultLocale,
      promotedSubject: promoted.subject,
      promotedVariantLocales: promoted.localeVariants.map(
        (variant) => variant.locale
      ),
      promotedVariantSubject: promoted.localeVariants[0]?.subject,
      remainingAfterRemove: removed.localeVariants.length,
    }).toStrictEqual({
      promotedDefault: "de",
      promotedSubject: "Herbsternte",
      promotedVariantLocales: ["en"],
      promotedVariantSubject: "Autumn harvest",
      remainingAfterRemove: 0,
    });
  });

  it("renders locale tabs with <bdi dir='rtl'> isolation for RTL languages and invokes onSelectLocale", () => {
    const onSelectLocale = vi.fn<() => void>();
    const onAddLocale = vi.fn<() => void>();

    render(
      <LocaleMultilingualBar
        activeLocale="en"
        defaultLocale="en"
        entries={[
          { isDefault: true, locale: "en", ready: true },
          { isDefault: false, locale: "de", ready: true },
          { isDefault: false, locale: "ar", ready: true },
        ]}
        onAddLocale={onAddLocale}
        onSelectLocale={onSelectLocale}
      />
    );

    const tablist = screen.getByRole("tablist", { name: "Language variants" });
    const arTab = within(tablist).getByRole("tab", { name: /ar/iu });
    const bdi = arTab.querySelector("bdi");

    expect(bdi).not.toBeNull();
    expect(bdi?.getAttribute("dir")).toBe("rtl");
    expect(bdi?.getAttribute("lang")).toBe("ar");

    fireEvent.click(arTab);

    expect(onSelectLocale).toHaveBeenCalledWith("ar");
  });

  it("round-trips and summarizes locale segment predicates", () => {
    const definition: SegmentDefinition = {
      match: "all",
      rules: [
        {
          kind: "locale",
          operator: "is_one_of",
          values: ["de", "fr", "ar"],
        },
        {
          kind: "locale",
          operator: "starts_with",
          value: "es",
        },
        {
          kind: "locale",
          operator: "is_unset",
        },
      ],
    };

    const context = {
      campaigns: [],
      fields: [],
      lists: [],
      tags: [],
    };

    const draft = definitionToDraft(definition);

    expect(draft.rules).toHaveLength(3);

    const compiledResults = draft.rules
      .filter((item) => item.kind === "rule")
      .map((item) => compileDraftRule(item, context).ok);

    expect(compiledResults).toStrictEqual([true, true, true]);

    const summary = summarizeSegmentDefinition(definition, context);

    expect(summary).toContain("Locale in de, fr, ar");
    expect(summary).toContain("Locale starts with es");
    expect(summary).toContain("Locale is unset");
  });
});
