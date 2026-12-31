import { assert, describe, it } from "@effect/vitest";
import {
  CampaignIdSchema,
  ContentBlockIdSchema,
  TemplateIdSchema,
} from "@repo/domain";
import { Effect } from "effect";

import { resolveQueuedRecipientLocale } from "./campaigns/dispatch-methods.ts";
import {
  decodeLocaleVariantContentJson,
  decodeLocaleVariantsSummaryJson,
  decodeStoredLocaleVariantContentSync,
  decodeStoredLocaleVariantsSummarySync,
} from "./campaigns/shared.ts";
import {
  buildSyncedCampaignUpdate,
  buildSyncedTemplateUpdate,
} from "./content-blocks.ts";
import { decodeStoredTemplateLocaleVariantsSync } from "./templates.ts";

const BLOCK_ID = ContentBlockIdSchema.make("blk_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");

const textContent = (text: string) => ({
  content: [
    {
      content: [{ text, type: "text" as const }],
      type: "paragraph" as const,
    },
  ],
  type: "doc" as const,
});

const makeDocWithSyncedRow = () => ({
  kind: "blocks" as const,
  rows: [
    {
      columns: [
        {
          blocks: [
            {
              id: "blk_body_1",
              props: { content: textContent("English body copy") },
              type: "text" as const,
            },
          ],
          id: "col_body_1",
          props: {},
          width: 100,
        },
      ],
      id: "row_body_1",
      props: {},
    },
    {
      columns: [
        {
          blocks: [
            {
              id: "blk_sync_footer",
              props: { content: textContent("Old synced footer") },
              type: "text" as const,
            },
          ],
          id: "col_sync_1",
          props: {},
          width: 100,
        },
      ],
      id: "row_sync_1",
      props: {
        syncedRowId: BLOCK_ID,
        syncedRowName: "Footer",
      },
    },
  ],
  settings: {
    backgroundColor: "#ffffff",
    fontFamily: "Arial, sans-serif",
    width: 600,
  },
  translations: {
    de: {
      blocks: {
        blk_body_1: { content: textContent("Deutscher Haupttext") },
      },
    },
  },
  version: 7,
});

const UPDATED_SYNCED_ROW = {
  columns: [
    {
      blocks: [
        {
          id: "blk_sync_footer",
          props: { content: textContent("Updated synced footer 2027") },
          type: "text" as const,
        },
      ],
      id: "col_sync_1",
      props: {},
      width: 100,
    },
  ],
  id: "row_sync_1",
  props: {
    syncedRowId: BLOCK_ID,
    syncedRowName: "Footer",
  },
};

describe("multilingual DB repository helpers", () => {
  it.effect(
    "re-renders non-default localeVariants when syncing a visual content block into a Campaign",
    () =>
      Effect.gen(function* testSyncedBlockCampaignLocaleRerender() {
        const doc = makeDocWithSyncedRow();

        const campaignUpdate = yield* buildSyncedCampaignUpdate(
          {
            abVariantContentJson: null,
            document: doc,
            format: "visual",
            id: CAMPAIGN_ID,
            localeVariantContentJson: [
              {
                html: "<p>Stale German HTML</p>",
                locale: "de",
                markdown: null,
              },
            ],
          },
          BLOCK_ID,
          UPDATED_SYNCED_ROW,
          true
        );

        assert.isDefined(campaignUpdate);
        assert.include(
          campaignUpdate?.html ?? "",
          "Updated synced footer 2027"
        );
        assert.include(campaignUpdate?.html ?? "", "English body copy");
        assert.isDefined(campaignUpdate?.localeVariantContentJson);

        const updatedCampaignLocales = decodeStoredLocaleVariantContentSync(
          campaignUpdate?.localeVariantContentJson
        );

        assert.strictEqual(updatedCampaignLocales.length, 1);
        assert.strictEqual(updatedCampaignLocales[0]?.locale, "de");
        assert.include(
          updatedCampaignLocales[0]?.html ?? "",
          "Updated synced footer 2027"
        );
        assert.include(
          updatedCampaignLocales[0]?.html ?? "",
          "Deutscher Haupttext"
        );
      })
  );

  it.effect(
    "re-renders non-default localeVariants when syncing a visual content block into a Template",
    () =>
      Effect.gen(function* testSyncedBlockTemplateLocaleRerender() {
        const doc = makeDocWithSyncedRow();

        const templateUpdate = yield* buildSyncedTemplateUpdate(
          {
            document: doc,
            id: TEMPLATE_ID,
            localeVariantsJson: [
              {
                html: "<p>Stale German Template HTML</p>",
                locale: "de",
                markdown: null,
                mjml: null,
                preheader: null,
                subject: "Deutsche Vorlage",
                text: "Stale German Template Text",
              },
            ],
          },
          BLOCK_ID,
          UPDATED_SYNCED_ROW,
          true
        );

        assert.include(templateUpdate.html, "Updated synced footer 2027");
        assert.include(templateUpdate.text, "Updated synced footer 2027");
        assert.isDefined(templateUpdate.localeVariantsJson);

        const updatedTemplateLocales = decodeStoredTemplateLocaleVariantsSync(
          templateUpdate.localeVariantsJson
        );

        assert.strictEqual(updatedTemplateLocales.length, 1);
        assert.strictEqual(updatedTemplateLocales[0]?.locale, "de");
        assert.strictEqual(
          updatedTemplateLocales[0]?.subject,
          "Deutsche Vorlage"
        );
        assert.include(
          updatedTemplateLocales[0]?.html ?? "",
          "Updated synced footer 2027"
        );
        assert.include(
          updatedTemplateLocales[0]?.html ?? "",
          "Deutscher Haupttext"
        );
        assert.include(
          updatedTemplateLocales[0]?.text ?? "",
          "Updated synced footer 2027"
        );
        assert.include(
          updatedTemplateLocales[0]?.text ?? "",
          "Deutscher Haupttext"
        );
      })
  );

  it.effect(
    "skips unrecognized future locale keys during rolling-downgrade DB reads",
    () =>
      Effect.gen(function* testRollingDowngradeUnknownLocales() {
        const summaryRaw = [
          { locale: "de", preheader: "Hallo", subject: "Deutsch" },
          { locale: "xx-FUTURE", preheader: null, subject: "Future" },
        ];

        const contentRaw = [
          { html: "<p>Hallo</p>", locale: "de", markdown: null },
          { html: "<p>Future</p>", locale: "xx-FUTURE", markdown: null },
        ];

        const templateRaw = [
          {
            html: "<p>Hallo</p>",
            locale: "de",
            markdown: null,
            mjml: null,
            preheader: null,
            subject: "Deutsch",
            text: "Hallo",
          },
          {
            html: "<p>Future</p>",
            locale: "xx-FUTURE",
            markdown: null,
            mjml: null,
            preheader: null,
            subject: "Future",
            text: "Future",
          },
        ];

        const syncSummary = decodeStoredLocaleVariantsSummarySync(summaryRaw);
        const asyncSummary = yield* decodeLocaleVariantsSummaryJson(summaryRaw);
        const syncContent = decodeStoredLocaleVariantContentSync(contentRaw);
        const asyncContent = yield* decodeLocaleVariantContentJson(contentRaw);

        const syncTemplates =
          decodeStoredTemplateLocaleVariantsSync(templateRaw);

        assert.deepStrictEqual(
          syncSummary.map((item) => item.locale),
          ["de"]
        );
        assert.deepStrictEqual(
          asyncSummary.map((item) => item.locale),
          ["de"]
        );
        assert.deepStrictEqual(
          syncContent.map((item) => item.locale),
          ["de"]
        );
        assert.deepStrictEqual(
          asyncContent.map((item) => item.locale),
          ["de"]
        );
        assert.deepStrictEqual(
          syncTemplates.map((item) => item.locale),
          ["de"]
        );
      })
  );

  it("preserves explicit single-locale Campaign defaultLocale 'en' without falling back to org locale", () => {
    assert.strictEqual(
      resolveQueuedRecipientLocale([], "en", null, "de"),
      "en"
    );
    assert.strictEqual(
      resolveQueuedRecipientLocale([], "en", null, null),
      "en"
    );
    assert.strictEqual(
      resolveQueuedRecipientLocale([], "de", null, null),
      "de"
    );
    assert.strictEqual(
      resolveQueuedRecipientLocale(["de", "ar"], "en", "de", "ar"),
      "de"
    );
    assert.strictEqual(
      resolveQueuedRecipientLocale(["de", "ar"], "en", null, "de-AT"),
      "de"
    );
    assert.strictEqual(
      resolveQueuedRecipientLocale(["de", "ar"], "en", null, "ja"),
      "en"
    );
  });
});
